// C15 · S7 端到端自检：把索引、分房、越级拒绝、脏节点隔离、回放确定性串成一份可断言的报告。
// 设计里的 S7 是“全量回归与构建”，那一步由流水线统一跑；这里提供同一套机制的可复现纯函数自检。
import { indexComposition } from '../state/scope';
import type { CompositionIndex } from '../state/scope';
import type { RoomStateOptions } from './rooms';
import { createRoomState } from './rooms';
import { createReceipt, replayTwice } from './replay';
import { isWithin, resolveOwner } from './ownership';
import type { IsolationCode } from './types';

export interface SelfCheckStage {
  stage: string;
  ok: boolean;
  detail: string;
}

export interface SelfCheckReport {
  ok: boolean;
  stages: SelfCheckStage[];
  denials: { addr: string; key: string; code: IsolationCode }[];
  dirty: string[];
  replayEqual: boolean;
}

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function runIsolationSelfCheck(envelope: unknown, options: RoomStateOptions = {}): SelfCheckReport {
  const stages: SelfCheckStage[] = [];
  let index: CompositionIndex;
  try {
    index = indexComposition(envelope);
    stages.push({ stage: 'index', ok: true, detail: `${index.rooms.length} rooms indexed` });
  } catch (error) {
    return {
      ok: false,
      stages: [{ stage: 'index', ok: false, detail: error instanceof Error ? error.message : 'invalid composition' }],
      denials: [],
      dirty: [],
      replayEqual: false,
    };
  }

  // 自检不读草稿、不写存储，只验机制。
  const state = createRoomState(index, { ...options, persist: false, loadDraft: false });

  const nodes: object[] = [];
  const seen = new WeakSet<object>();
  const visit = (node: unknown): void => {
    if (!record(node) || seen.has(node)) return;
    seen.add(node);
    nodes.push(node);
    if (Array.isArray(node.children)) for (const child of node.children) visit(child);
  };
  visit(record(envelope) ? envelope.root : undefined);

  // 每一级：自己的声明由自己的房间拥有。
  const ownershipOk = index.rooms.every(room => [...room.keys.keys()].every(key => resolveOwner(index, room.addr, key) === room.addr));
  stages.push({ stage: 'room-ownership', ok: ownershipOk, detail: ownershipOk ? 'every declaration resolves to its own room' : 'a declaration resolved elsewhere' });

  // 每一级：引用只沿祖先链解析。
  let ancestorOk = true;
  for (const node of nodes) {
    const addr = index.addrOf.get(node);
    if (addr === undefined) continue;
    for (const owner of (index.visible.get(node) ?? new Map<string, string>()).values()) {
      if (!isWithin(index, owner, addr)) ancestorOk = false;
    }
  }
  stages.push({ stage: 'ancestor-only-resolution', ok: ancestorOk, detail: ancestorOk ? 'every reference resolves upward' : 'a reference escaped its ancestor chain' });

  // 每一级：越级写入必须显式拒绝，且不能改变任何房间。
  const before = JSON.stringify(state.snapshotRooms());
  const roomValues = state.snapshotRooms();
  const denials: { addr: string; key: string; code: IsolationCode }[] = [];
  let unexpected = 0;
  for (const node of nodes) {
    const view = state.viewFor(node);
    if (!view.addr) continue;
    for (const room of index.rooms) {
      for (const key of room.keys.keys()) {
        if (view.has(key)) continue;
        const decision = view.attemptSet(key, roomValues[room.addr]?.[key] ?? null);
        if (decision.ok) unexpected += 1;
        else denials.push({ addr: view.addr, key, code: decision.code });
      }
    }
  }
  const after = JSON.stringify(state.snapshotRooms());
  stages.push({ stage: 'no-cross-room-write', ok: before === after, detail: before === after ? 'all room snapshots unchanged' : 'a denied write changed a room' });
  stages.push({ stage: 'explicit-denials', ok: unexpected === 0, detail: `${denials.length} denials, ${unexpected} unexpected writes` });

  const dirty = state.dirtyAddrs();
  const expectedDirty = [...new Set(denials.map(denial => denial.addr))].sort();
  const dirtyOk = expectedDirty.every(addr => dirty.includes(addr));
  stages.push({ stage: 'dirty-isolation', ok: dirtyOk, detail: dirtyOk ? `${expectedDirty.length} denied nodes marked dirty, others untouched` : 'a denied node was not marked dirty' });

  const receipt = createReceipt(state);
  const replayed = replayTwice(index, receipt.receipt, { specHash: state.specHash });
  stages.push({ stage: 'replay-determinism', ok: replayed.equal, detail: receipt.stored ? `receipt ${receipt.bytes}B replayed twice identically` : receipt.reason ?? 'no receipt snapshot' });

  return { ok: stages.every(stage => stage.ok), stages, denials, dirty, replayEqual: replayed.equal };
}
