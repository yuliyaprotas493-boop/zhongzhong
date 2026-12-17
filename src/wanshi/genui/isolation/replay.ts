// C15 · S5 回执快照与回放：回执是已提交表单的权威节点快照，回放只读回执、不读写草稿。
import type { CompositionIndex } from '../state/scope';
import { MAX_RECEIPT_BYTES } from '../state/keys';
import { validValue } from '../state';
import type { StateValue } from '../schema';
import { createRoomState, type RestoreReport, type RoomState, type RoomStateOptions } from './rooms';

export interface CompositionReceipt {
  at: number;
  /** 提交时的节点房快照：addr -> key -> value。 */
  state?: Record<string, Record<string, StateValue>>;
  /** 生成快照时的 specHash，防树变化后错位。 */
  stateHash?: string;
}

export interface ReceiptResult {
  receipt: CompositionReceipt;
  bytes: number;
  stored: boolean;
  reason?: string;
}

/** 超过 4KB 就不写快照；回执本身仍存在，回放退回初值。 */
export function createReceipt(state: RoomState, at = 0): ReceiptResult {
  const snapshot = state.snapshotRooms();
  const bytes = new TextEncoder().encode(JSON.stringify(snapshot)).length;
  if (bytes > MAX_RECEIPT_BYTES) {
    return {
      receipt: { at, stateHash: state.specHash },
      bytes,
      stored: false,
      reason: `receipt budget ${bytes} > ${MAX_RECEIPT_BYTES}`,
    };
  }
  return { receipt: { at, state: snapshot, stateHash: state.specHash }, bytes, stored: true };
}

export type ReplayOptions = Omit<RoomStateOptions, 'restore' | 'restoreHash' | 'persist' | 'loadDraft'>;

/** 只按回执回放：不读草稿、不写存储、不触发任何宿主回调。 */
export function replay(index: CompositionIndex, receipt: CompositionReceipt, options: ReplayOptions = {}): { state: RoomState; report: RestoreReport } {
  const state = createRoomState(index, {
    ...options,
    persist: false,
    loadDraft: false,
    restore: receipt.state,
    restoreHash: receipt.stateHash,
  });
  return { state, report: state.restoreReport };
}

/** 同一内容 + 同一回执回放两次，快照必须逐字节一致。 */
export function replayTwice(index: CompositionIndex, receipt: CompositionReceipt, options: ReplayOptions = {}): { equal: boolean; first: string; second: string } {
  const first = JSON.stringify(replay(index, receipt, options).state.snapshotRooms());
  const second = JSON.stringify(replay(index, receipt, options).state.snapshotRooms());
  return { equal: first === second, first, second };
}

// ---- S5 接线 · 存档回执桥 ----
// 主持消息上的 compositions 回执（types.ts 的 CompositionReceipt）只有
// validated/submitted/at，没有 state/stateHash；types.ts 不在 S5 划界内，
// 这里用结构桥接：读写都在这三个小函数里，不改类型文件、不散落类型断言。
/** 存档里主持消息上的一条回执：校验/提交标记 + S5 状态快照（state 缺席 = 超限未存）。 */
export interface StoredCompositionReceipt {
  validated: boolean;
  submitted?: string;
  at: number;
  state?: Record<string, Record<string, StateValue>>;
  stateHash?: string;
}

/** 把一次渲染/提交的快照盖到已校验回执上：只加 state/stateHash 两字段，其余原样。 */
export function stampStoredReceipt(base: { validated: boolean; submitted?: string; at: number }, receipt: CompositionReceipt): StoredCompositionReceipt {
  const out: StoredCompositionReceipt = { ...base };
  if (receipt.state !== undefined) out.state = receipt.state;
  if (receipt.stateHash !== undefined) out.stateHash = receipt.stateHash;
  return out;
}

/** 提交时刷新已存回执的快照；提交快照无 state（超限未存）时保留挂载时的旧快照，不清空。 */
export function refreshStoredReceipt(stored: unknown, receipt: CompositionReceipt): boolean {
  if (!stored || typeof stored !== 'object') return false;
  const record = stored as Record<string, unknown>;
  if (receipt.state !== undefined) record.state = receipt.state;
  if (receipt.stateHash !== undefined) record.stateHash = receipt.stateHash;
  return true;
}

export type StoredReceiptRead =
  | { kind: 'none' }
  | { kind: 'ok'; receipt: CompositionReceipt }
  | { kind: 'corrupt'; reason: string };

/**
 * 读存档里的回执：既无 state 又无 stateHash = 旧消息（走旧路，不拒不崩）；
 * 有 state 却无可用 stateHash、形状非法、值非法、超限 = 损坏（调用方失败闭合）。
 * 只有 stateHash 没有 state 是超限未存的合法形状（createReceipt stored:false 的写法），读作 ok、应用时无快照可贴。
 */
export function readStoredReceipt(stored: unknown): StoredReceiptRead {
  if (stored === null || stored === undefined || typeof stored !== 'object') return { kind: 'none' };
  const record = stored as Record<string, unknown>;
  const hasState = record.state !== undefined;
  const hasHash = record.stateHash !== undefined;
  if (!hasState && !hasHash) return { kind: 'none' };
  if (typeof record.stateHash !== 'string' || record.stateHash.length === 0) {
    return { kind: 'corrupt', reason: 'receipt stateHash missing or invalid' };
  }
  if (hasState) {
    if (!record.state || typeof record.state !== 'object' || Array.isArray(record.state)) {
      return { kind: 'corrupt', reason: 'receipt state is not a room snapshot' };
    }
    for (const [addr, values] of Object.entries(record.state as Record<string, unknown>)) {
      if (!values || typeof values !== 'object' || Array.isArray(values)) {
        return { kind: 'corrupt', reason: `receipt room ${addr} is not a key map` };
      }
      for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
        if (!validValue(value)) return { kind: 'corrupt', reason: `receipt value ${addr}/${key} is not a state value` };
      }
    }
    const bytes = new TextEncoder().encode(JSON.stringify(record.state)).length;
    if (bytes > MAX_RECEIPT_BYTES) {
      return { kind: 'corrupt', reason: `receipt budget ${bytes} > ${MAX_RECEIPT_BYTES}` };
    }
  }
  return {
    kind: 'ok',
    receipt: {
      at: typeof record.at === 'number' ? record.at : 0,
      ...(hasState ? { state: record.state as Record<string, Record<string, StateValue>> } : {}),
      stateHash: record.stateHash as string,
    },
  };
}

export interface ApplyReceiptResult {
  ok: boolean;
  applied: number;
  /** spec-mismatch：树变了，回执不对位——不应用、走初值，不猜不补；no-state：超限未存快照——同样走初值。 */
  skipped?: 'spec-mismatch' | 'no-state';
  reason?: string;
}

/**
 * 把回执值贴进已渲染的房状态（S5 回放接线用，renderer 不在划界内所以不在构造时传 restore）。
 * 先全量预校验、再逐个写：任一值非法即整单失败、不写一半；hash 不符/无快照时不应用、走初值。
 * 只在回放 runtime（空存储适配器，不读草稿、不写存储）下调用；写路径经节点门面，值仍受类型校验。
 */
export function applyReceiptToState(state: RoomState, receipt: CompositionReceipt): ApplyReceiptResult {
  if (receipt.state === undefined) return { ok: true, applied: 0, skipped: 'no-state' };
  const bytes = new TextEncoder().encode(JSON.stringify(receipt.state)).length;
  if (bytes > MAX_RECEIPT_BYTES) {
    return { ok: false, applied: 0, reason: `receipt budget ${bytes} > ${MAX_RECEIPT_BYTES}` };
  }
  if (receipt.stateHash !== state.specHash) {
    return { ok: true, applied: 0, skipped: 'spec-mismatch' };
  }
  for (const [addr, values] of Object.entries(receipt.state)) {
    const view = state.roomView(addr);
    for (const [key, value] of Object.entries(values)) {
      const current = view.get(key);
      if (current === undefined) return { ok: false, applied: 0, reason: `unknown receipt key ${addr}/${key}` };
      if (!state.acceptsValue(addr, key, value)) return { ok: false, applied: 0, reason: `invalid receipt value ${addr}/${key}` };
    }
  }
  let applied = 0;
  for (const [addr, values] of Object.entries(receipt.state)) {
    const view = state.roomView(addr);
    for (const [key, value] of Object.entries(values)) {
      if (!view.set(key, value)) return { ok: false, applied, reason: `receipt apply failed ${addr}/${key}` };
      applied += 1;
    }
  }
  return { ok: true, applied };
}
