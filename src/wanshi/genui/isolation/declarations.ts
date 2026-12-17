// C15 · S6 声明审计与提示词接线点：只审计“状态声明在哪”，不改任何提示词文件。
// 设计 §5.1 风险 1 的审计指标在这里落成纯函数；DECLARATION_GUIDANCE 供未来提示词接线使用。
import { indexComposition, type CompositionIndex } from '../state/scope';
import { MAX_INITIAL_BYTES, MAX_KEYS_PER_FENCE, MAX_KEYS_PER_ROOM, ROOT_ADDR } from '../state/keys';
import { ancestorsOf } from './ownership';

/** 设计 §3.7 建议文案原文；本模块只导出，未接进 creationRules。 */
export const DECLARATION_GUIDANCE =
  '- 状态就近声明：只给一个控件用的状态，写在节点自己的 state 里（如 {"type":"Slider","state":{"value":5},"bind":{"value":{"state":"value"}}}）；多个节点要共享同一值时，把 state 声明在它们最低的公共容器上。绑定只认最近的祖先声明，旁支节点看不到别人的私有状态；兄弟节点不要依赖同名私有键。';

export type DeclarationCode =
  | 'index-rejected'
  | 'root-only-reference'
  | 'shared-name'
  | 'unreferenced-declaration'
  | 'no-id-stateful'
  | 'room-limit-near'
  | 'fence-limit-near'
  | 'initial-budget-near';

export type DeclarationSeverity = 'error' | 'warn' | 'info';

export interface DeclarationIssue {
  code: DeclarationCode;
  severity: DeclarationSeverity;
  addr: string;
  key?: string;
  detail: string;
}

export interface DeclarationAudit {
  ok: boolean;
  issues: DeclarationIssue[];
  metrics: {
    rooms: number;
    keys: number;
    rootKeys: number;
    nodeKeys: number;
    initialBytes: number;
    maxRoomKeys: number;
    duplicateKeys: string[];
  };
}

const emptyMetrics = { rooms: 0, keys: 0, rootKeys: 0, nodeKeys: 0, initialBytes: 0, maxRoomKeys: 0, duplicateKeys: [] as string[] };

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function auditDeclarations(envelope: unknown, index?: CompositionIndex): DeclarationAudit {
  let tree: CompositionIndex;
  if (index) tree = index;
  else {
    try {
      tree = indexComposition(envelope);
    } catch (error) {
      return {
        ok: false,
        issues: [{ code: 'index-rejected', severity: 'error', addr: ROOT_ADDR, detail: error instanceof Error ? error.message : 'invalid composition' }],
        metrics: emptyMetrics,
      };
    }
  }

  const issues: DeclarationIssue[] = [];
  const nodes: Record<string, unknown>[] = [];
  const seen = new WeakSet<object>();
  const visit = (node: unknown): void => {
    if (!record(node) || seen.has(node)) return;
    seen.add(node);
    nodes.push(node);
    if (Array.isArray(node.children)) for (const child of node.children) visit(child);
  };
  visit(record(envelope) ? envelope.root : undefined);

  const referenced = new Set<string>();
  const rootBranches = new Map<string, Set<string>>();
  for (const node of nodes) {
    const addr = tree.addrOf.get(node);
    if (addr === undefined) continue;
    const chain = ancestorsOf(tree, addr);
    const branch = chain.length > 1 ? chain[1] : addr;
    for (const [key, owner] of tree.visible.get(node) ?? []) {
      referenced.add(key);
      if (owner === ROOT_ADDR) {
        const branches = rootBranches.get(key) ?? new Set<string>();
        branches.add(branch);
        rootBranches.set(key, branches);
      }
    }
    if (node !== (record(envelope) ? envelope.root : undefined) && record(node.state) && Object.keys(node.state).length > 0 && node.id === undefined && addr !== ROOT_ADDR) {
      issues.push({ code: 'no-id-stateful', severity: 'info', addr, detail: 'stateful node has no stable id; address may drift when the tree is edited' });
    }
  }

  const roomsByKey = new Map<string, string[]>();
  let maxRoomKeys = 0;
  for (const room of tree.rooms) {
    maxRoomKeys = Math.max(maxRoomKeys, room.keys.size);
    if (room.keys.size >= MAX_KEYS_PER_ROOM) {
      issues.push({ code: 'room-limit-near', severity: 'warn', addr: room.addr, detail: `${room.keys.size}/${MAX_KEYS_PER_ROOM} keys declared` });
    }
    for (const key of room.keys.keys()) {
      const rooms = roomsByKey.get(key) ?? [];
      rooms.push(room.addr);
      roomsByKey.set(key, rooms);
    }
  }
  const totalKeys = [...roomsByKey.values()].reduce((sum, rooms) => sum + rooms.length, 0);
  if (totalKeys >= MAX_KEYS_PER_FENCE - 8) {
    issues.push({ code: 'fence-limit-near', severity: 'warn', addr: ROOT_ADDR, detail: `${totalKeys}/${MAX_KEYS_PER_FENCE} keys declared across the fence` });
  }
  if (tree.initialBytes > MAX_INITIAL_BYTES * 0.75) {
    issues.push({ code: 'initial-budget-near', severity: 'warn', addr: ROOT_ADDR, detail: `${tree.initialBytes}/${MAX_INITIAL_BYTES} initial bytes` });
  }

  const duplicateKeys: string[] = [];
  for (const [key, rooms] of roomsByKey) {
    if (rooms.length > 1) {
      duplicateKeys.push(key);
      issues.push({ code: 'shared-name', severity: 'warn', addr: rooms[0], key, detail: `'${key}' declared in ${rooms.join(', ')}; flat submission cannot pick one` });
    }
  }

  const rootRoom = tree.byAddr.get(ROOT_ADDR);
  for (const key of rootRoom?.keys.keys() ?? []) {
    const branches = rootBranches.get(key);
    if (branches && branches.size === 1 && !branches.has(ROOT_ADDR)) {
      issues.push({ code: 'root-only-reference', severity: 'info', addr: ROOT_ADDR, key, detail: `'${key}' is root-declared but only ${[...branches][0]} references it; consider declaring it on that subtree` });
    }
  }
  for (const [key, rooms] of roomsByKey) {
    if (rooms.length === 1 && !referenced.has(key)) {
      issues.push({ code: 'unreferenced-declaration', severity: 'info', addr: rooms[0], key, detail: `'${key}' is declared but never referenced` });
    }
  }

  return {
    ok: issues.every(issue => issue.severity !== 'error'),
    issues,
    metrics: {
      rooms: tree.rooms.length,
      keys: totalKeys,
      rootKeys: rootRoom?.keys.size ?? 0,
      nodeKeys: totalKeys - (rootRoom?.keys.size ?? 0),
      initialBytes: tree.initialBytes,
      maxRoomKeys,
      duplicateKeys,
    },
  };
}
