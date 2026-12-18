// S2 · 状态层接节点房：createLocalState 在拿到 S1 CompositionIndex 时改走
// isolation/rooms.ts 的 createRoomState（每节点门面只含其引用键）；不传 index
// 时仍走旧扁平实现，一字不动，保证旧调用方与旧草稿全程兼容。
// S3 才由 renderer 传 index 进来；本文件不碰 renderer。
import { reactive } from 'vue';
import { compositionDraftKey, loadBlockState, saveBlockState, type InteractionStorage } from '../interactionStore';
import { createRoomState, type RoomState } from '../isolation/rooms';
import { STATE_KEY_PATTERN, type StateValue } from '../schema';
import { validValue } from './value';
import type { CompositionIndex } from './scope';
import { ROOT_ADDR } from './keys';
import { createSnapshotSignal } from './changeSignal';
import { parsePanelId } from '../k3Kernel';

export interface Scope { saveId: string; messageId: string; fenceIndex: number }
export const validKey = (key: unknown): key is string => typeof key === 'string' && new RegExp(STATE_KEY_PATTERN).test(key) && !['__proto__', 'prototype', 'constructor'].includes(key);
/** 组件 id：普通键，或 K3 版本化面板 id（panel.v2，延续逻辑认此形，校验须同认）。 */
export const validComponentId = (id: unknown): id is string => {
 if (typeof id !== 'string') return false;
 const parsed = parsePanelId(id);
 return !!parsed && validKey(parsed.base);
};
export { validValue } from './value';
export function sameType(a: StateValue, b: StateValue): boolean {
 return a === null ? b === null : Array.isArray(a) ? Array.isArray(b) : b !== null && !Array.isArray(b) && typeof a === typeof b;
}
const copy = (v: StateValue): StateValue => Array.isArray(v) ? [...v] : v;
function stable(scope?: Scope): scope is Scope {
 return !!scope && typeof scope.saveId === 'string' && !!scope.saveId.trim() && typeof scope.messageId === 'string' && !!scope.messageId.trim() && Number.isSafeInteger(scope.fenceIndex) && scope.fenceIndex >= 0;
}

/** 四方法最小面：renderer / binding / actions / submit / validation 只依赖这四个。 */
export interface LocalState {
 get(key: string): StateValue | undefined;
 set(key: string, value: unknown): boolean;
 has(key: string): boolean;
 snapshot(): Record<string, StateValue>;
 /** Presentation only. No additional keys, writer type or permissions. */
 canAdjustNumber?(key: string): boolean;
 /** Presentation only: a visible, single-choice input has no player answer. */
 pendingChoice?(key: string): boolean;
 /** Declared scalar choice type, even while the local answer is blank. */
 scalarChoiceKind?(key: string): 'number' | 'boolean' | undefined;
 /** Present only on a validated calculated Button's scoped view. */
 commitStep?(values: import('../actions/step').LocalWrites): boolean;
 /** Optional: host can cache snapshots only while subscribed to mutations. */
 onSnapshotChange?(listener: () => void): () => void;
}

/** S2 · 节点房状态：LocalState + 完整房间面（viewFor / snapshotRooms / 脏节点等）。 */
export type RoomLocalState = RoomState;

export function isRoomLocalState(state: LocalState): state is RoomLocalState {
 return typeof (state as Partial<RoomLocalState>).viewFor === 'function';
}

export interface CreateLocalStateOptions {
 /** S1 索引：传了就走节点房，不传走旧扁平实现。 */
 index?: CompositionIndex;
 /** 整树内容指纹；缺省由 createRoomState 按房间声明结构自算。 */
 specHash?: string;
 /** 回执快照：addr -> key -> value；只有 restoreHash 与 specHash 一致时才用。 */
 restore?: Record<string, Record<string, StateValue>>;
 restoreHash?: string;
 /** 默认 true；false 时不读写草稿。 */
 persist?: boolean;
 /** 默认 true；仅 persist 且 scope/storage 稳定时生效。 */
 loadDraft?: boolean;
 preferDraft?: boolean;
 liveDraftRows?: boolean;
 localUndo?: boolean;
}

function createRoomBackedState(initial: Record<string, StateValue>, index: CompositionIndex, scope?: Scope, storage?: InteractionStorage, options?: CreateLocalStateOptions): RoomLocalState {
 const root = index.byAddr.get(ROOT_ADDR);
 if (!root) throw new Error('Invalid initial state');
 // initial 是信封根 state：每键必须在根房间里声明、且与房间初值同类型；
 // 否则大声报错，绝不静默丢键。根节点自身 state 声明的键不在 initial 里也行，
 // 索引是权威，门面会把它们一并暴露。
 // S3 决议（留着，不修）：根房间就是根节点本身——信封 state 与根节点自身
 // state 都声明进同一间房（scope.ts），所以根门面比旧扁平 initial 多出的键
 // 正是根节点自己的键；拿掉它们，根节点绑自己的键时索引就找不到归属。
 for (const [key, value] of Object.entries(initial)) {
  const declared = root.keys.get(key);
  if (declared === undefined || !sameType(declared, value)) throw new Error('Invalid initial state');
 }
 return createRoomState(index, { specHash: options?.specHash, scope, storage, persist: options?.persist, loadDraft: options?.loadDraft, preferDraft: options?.preferDraft, liveDraftRows: options?.liveDraftRows, localUndo:options?.localUndo, restore: options?.restore, restoreHash: options?.restoreHash });
}

/** Per-envelope state. Stable identities share persisted drafts, never live mutable objects. */
export function createLocalState(initial: Record<string, StateValue>, scope?: Scope, storage?: InteractionStorage, options?: CreateLocalStateOptions): LocalState {
 if (options?.index) return createRoomBackedState(initial, options.index, scope, storage, options);
 if (!initial || typeof initial !== 'object' || Array.isArray(initial) || !Object.entries(initial).every(([k,v]) => validKey(k) && validValue(v))) throw new Error('Invalid initial state');
 const signal = createSnapshotSignal();
 const defaults: Record<string, StateValue> = Object.create(null);
 const values = reactive<Record<string, StateValue>>(Object.create(null));
 const blockKey = stable(scope) ? compositionDraftKey(scope.saveId, scope.messageId, scope.fenceIndex) : null;
 const saved = blockKey ? loadBlockState(blockKey, storage)?.fields : undefined;
 for (const [key, initialValue] of Object.entries(initial)) {
  defaults[key] = copy(initialValue);
  let value = initialValue;
  if (blockKey && saved && typeof saved === 'object') {
   const fieldKey = JSON.stringify([scope!.saveId, scope!.messageId, scope!.fenceIndex, key]);
   try { const restored: unknown = JSON.parse(saved[fieldKey]); if (validValue(restored) && sameType(initialValue, restored)) value = restored; } catch { /* corrupt or missing draft */ }
  }
  values[key] = copy(value);
 }
 function get(key: string): StateValue | undefined { return Object.hasOwn(values, key) ? copy(values[key]) : undefined; }
 function set(key: string, value: unknown): boolean {
  if (!Object.hasOwn(defaults, key) || !validValue(value) || !sameType(defaults[key], value)) return false;
  values[key] = copy(value);
  signal.changed();
  if (blockKey && stable(scope)) {
   const fields: Record<string, string> = Object.create(null);
   for (const k of Object.keys(defaults)) fields[JSON.stringify([scope.saveId, scope.messageId, scope.fenceIndex, k])] = JSON.stringify(values[k]);
   saveBlockState(blockKey, { fields }, storage);
  }
  return true;
 }
 return { get, set, onSnapshotChange: signal.subscribe, has: (key: string) => Object.hasOwn(defaults, key), snapshot: () => Object.fromEntries(Object.keys(defaults).map(k => [k, get(k)])) as Record<string, StateValue> };
}
