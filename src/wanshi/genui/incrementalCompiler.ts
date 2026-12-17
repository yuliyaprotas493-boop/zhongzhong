// S1+S2 · 流式界面增量编译器：只重编译脊柱，子树缓存复用
//
// 目标：151 节点大树每帧从 3.18ms 降到亚毫秒级，取消降频攒帧；
// 占位同构 morph，骨架按类型轮廓，同槽逐行浮现替换。
//
// 核心：
// - 以节点路径为键缓存已编译子树（normalize 结果 + 类型/identityKey）
// - 每帧只重编译最右脊柱（未闭合路径）及其祖先
// - 已闭合子树引用复用，structuredClone 只在闭合时做一次
// - 占位与真组件同槽 identityKey，按 nodeType 同构轮廓
import { equal } from './validation/data';
import type { CompositionSpec } from './schema';
import { normalizeCompositionSpec, normalizeNodeShallow } from './normalizeComposition';
import type { VNode } from 'vue';
import { skeletonProfileFor } from './streamRegistry';

type CachedNode = {
  /** 已规范化的节点快照（闭合时 structuredClone 一次） */
  normalized: CompositionSpec['root'];
  /** 节点类型（骨架用） */
  nodeType: string;
  /** 该节点的 identityKey（槽位复用） */
  identityKey?: string;
  /** 子节点路径→缓存映射 */
  children: Map<string, CachedNode>;
};

/** 路径哈希：root.children[0].children[1] -> "root.0.1" */
function pathKey(path: string): string {
  return path.replace(/children\[/g, '').replace(/\]/g, '.').replace(/^\./, '');
}

/** 判断路径是否在脊柱上（pending 路径前缀） */
function isOnSpine(path: string, pendingPaths: readonly string[]): boolean {
  if (pendingPaths.length === 0) return false;
  const key = pathKey(path);
  return pendingPaths.some(p => {
    const pk = pathKey(p);
    return pk.startsWith(key) || key.startsWith(pk);
  });
}

/** 从路径提取父路径 */
function parentPath(path: string): string | null {
  const match = path.match(/^(.*?)(?:\.children\[\d+\])?$/);
  return match?.[1] || null;
}

/** 从对象按路径读取节点 */
function getAtPath(root: unknown, path: string): unknown {
  if (path === 'root' || path === '$') return root;
  const segments = path.split(/\.|\[|\]/).filter(Boolean);
  let current: any = root;
  for (const seg of segments) {
    if (current && typeof current === 'object') {
      current = (current as any)[seg];
    } else {
      return undefined;
    }
  }
  return current;
}

/** 节点是否为对象且有 type */
function isNode(value: unknown): value is { type: string; [k: string]: unknown } {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && typeof (value as any).type === 'string';
}

/**
 * S1 · 增量编译核心：脊柱识别 + 子树复用
 *
 * @param currentValue - 本帧 LiveEnvelope.take() 的 value（已闭合前缀）
 * @param pendingPaths - 本帧未闭合路径（LiveEnvelope 返回）
 * @param cache - 累积缓存树（调用方保持，每帧传入同一引用）
 * @param identities - 身份注册表（K3 identityKey 生成器）
 * @returns 编译后的 spec（已规范化）+ 是否有变化
 */
export function incrementalCompile(
  currentValue: CompositionSpec | null,
  pendingPaths: readonly string[],
  cache: { stateSnapshot?: Record<string, unknown>; root?: CachedNode; nodes?: Map<string, { fp: string; normalized: CompositionSpec['root'] }> },
  identities: { issue: (scope: string) => string }
): { spec: CompositionSpec; changed: boolean } {
  if (!currentValue || !currentValue.root) {
    return {
      spec: { schema: 'wanshi-composition', version: 1, root: { type: 'Column', children: [] } },
      changed: false
    };
  }
  // 指纹脏子树编译：已闭合未变子树同引用复用（不重 normalize、不重建 spec 节点），
  // 只有指纹变了的脊柱节点逐个浅规范化。落定走全量 normalize，语义不打折。
  if (!cache.nodes) cache.nodes = new Map();
  const nodes = cache.nodes;
  const state = (currentValue.state && typeof currentValue.state === 'object' ? currentValue.state : {}) as Record<string, unknown>;
  // 浅规范化读取绑定值（如 Checkbox 遇单值变 Radio）。state 可能晚于 root，
  // 同一信封仅保留一份独立快照，值相同或仅键序变化时沿用闭合子树。
  if (!equal(cache.stateSnapshot, state)) {
    cache.stateSnapshot = structuredClone(state);
    nodes.clear();
  }
  let compiled = 0, reused = 0;
  const visited = new Set<string>();
  // 自底向上指纹：只 stringify 本节点浅层 + 子指纹哈希，不再每节点
  // stringify 整棵子树（深树 O(n²)）。双种子 cyrb53，预览专用；
  // 落定走全量 normalize，碰撞至多让预览少更新一帧，不进授权/存档。
  const hash = (text: string, seed: number): number => {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < text.length; i++) {
      const ch = text.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  function compileNode(path: string, value: unknown): { node: CompositionSpec['root']; fp: string } {
    if (!isNode(value)) return { node: { type: 'Column', children: [] }, fp: 'empty' };
    visited.add(path);
    const node = value as { type: string; children?: unknown[]; [k: string]: unknown };
    const { children: rawChildren, ...own } = node;
    const childResults = Array.isArray(rawChildren)
      ? rawChildren.map((child, idx) => compileNode(`${path}.children[${idx}]`, child))
      : undefined;
    const ownText = JSON.stringify(own);
    const fpText = childResults ? `${ownText}|${childResults.map(c => c.fp).join(',')}` : ownText;
    const fp = `${hash(fpText, 0).toString(36)}.${hash(fpText, 97).toString(36)}.${fpText.length}`;
    const hit = nodes.get(path);
    if (hit && hit.fp === fp) { reused++; return { node: hit.normalized, fp }; }
    compiled++;
    const normalized = normalizeNodeShallow(structuredClone(own), structuredClone(state)) as unknown as CompositionSpec['root'];
    if (childResults) (normalized as any).children = childResults.map(c => c.node);
    nodes.set(path, { fp, normalized });
    return { node: normalized, fp };
  }
  const root = compileNode('root', currentValue.root).node;
  // 流式注册表修剪：本帧没访问到的路径是已消失槽位，缓存立即释放，
  // 长流/反复改写不累积陈旧子树（此前 nodes 只增不减）。
  let pruned = 0;
  for (const path of nodes.keys()) if (!visited.has(path)) { nodes.delete(path); pruned++; }
  (cache as any).stats = { compiled, reused, pruned };
  return {
    spec: {
      schema: 'wanshi-composition',
      version: 1,
      ...(currentValue.state ? { state: currentValue.state } : {}),
      root
    },
    changed: compiled > 0
  };
}

/**
 * S2 · 占位同构骨架：按节点类型返回同构轮廓的骨架 spec
 *
 * @param nodeType - 节点类型（LiveEnvelope skeletons 提供）
 * @param identityKey - 槽位身份键
 * @returns 占位骨架 spec（与真组件同构）
 */
export function skeletonForType(nodeType: string | null, identityKey: string): CompositionSpec['root'] {
  if (!nodeType) {
    // 未知类型：通用两行灰条占位
    return {
      type: 'Column',
      id: `skeleton-${identityKey}`,
      props: { gap: 1 },
      children: [
        { type: 'Container', props: { padding: 2, surface: 'muted' }, children: [
          { type: 'Text', props: { text: '　' } }
        ]},
        { type: 'Container', props: { padding: 1, surface: 'muted' }, children: [
          { type: 'Text', props: { text: '　' } }
        ]}
      ]
    };
  }

  // 骨架轮廓由流式注册表单源派生（streamRegistry.skeletonProfileFor），
  // 新增原语自动有轮廓，不再在此维护类型 switch。
  switch (skeletonProfileFor(nodeType)) {
    case 'field':
    case 'button':
    case 'leaf':
      return {
        type: 'Container',
        id: `skeleton-${identityKey}`,
        props: { padding: 2, surface: 'muted' },
        children: [{ type: 'Text', props: { text: '　' } }]
      };
    case 'choice':
      return {
        type: 'Column',
        id: `skeleton-${identityKey}`,
        props: { gap: 1 },
        children: Array.from({ length: 3 }, () => ({
          type: 'Container',
          props: { padding: 1, surface: 'muted' },
          children: [{ type: 'Text', props: { text: '　' } }]
        }))
      };
    case 'table':
      return {
        type: 'Column',
        id: `skeleton-${identityKey}`,
        props: { gap: 0 },
        children: [
          { type: 'Container', props: { padding: 2, surface: 'surface' }, children: [{ type: 'Text', props: { text: '　　　' } }] },
          { type: 'Container', props: { padding: 1, surface: 'muted' }, children: [{ type: 'Text', props: { text: '　　　' } }] },
          { type: 'Container', props: { padding: 1, surface: 'muted' }, children: [{ type: 'Text', props: { text: '　　　' } }] }
        ]
      };
    case 'chart':
      return {
        type: 'Container',
        id: `skeleton-${identityKey}`,
        props: { padding: 4, surface: 'muted' },
        children: [
          { type: 'Text', props: { text: '　　　　　' } },
          { type: 'Text', props: { text: '　　　　　' } }
        ]
      };
    case 'card':
      return {
        type: 'Container',
        id: `skeleton-${identityKey}`,
        props: { padding: 3, surface: 'surface' },
        children: [
          { type: 'Text', props: { text: '　　' } },
          { type: 'Text', props: { text: '　' } }
        ]
      };
    default: // layout
      return {
        type: 'Column',
        id: `skeleton-${identityKey}`,
        props: { gap: 1 },
        children: [
          { type: 'Container', props: { padding: 2, surface: 'muted' }, children: [{ type: 'Text', props: { text: '　' } }] },
          { type: 'Container', props: { padding: 1, surface: 'muted' }, children: [{ type: 'Text', props: { text: '　' } }] }
        ]
      };
  }
}
