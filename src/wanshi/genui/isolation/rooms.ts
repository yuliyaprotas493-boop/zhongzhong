import { stepValue, type LocalWrites } from '../actions/step';
// C15 · S2 分房状态与存储：在 S1 的 CompositionIndex 之上物化“节点房”。
// 每个节点拿到只含自己引用键的门面；门面之外一律显式拒绝并标脏，绝不影响其他节点。
import { reactive } from 'vue';
import {
  fingerprint,
  compositionDraftKey,
  loadBlockState,
  saveBlockState,
  type InteractionStorage,
} from '../interactionStore';
import type { CompositionIndex } from '../state/scope';
import { isLocalRowSeed, type DraftRowToggle, type LocalRowSeed } from '../state/draftRows';
import { fieldKey, MAX_PERSIST_BYTES, ROOT_ADDR } from '../state/keys';
import { sameType, validValue, type LocalState, type Scope } from '../state';
import type { StateValue } from '../schema';
import { allowed, denied, type IsolationCode, type IsolationDecision } from './types';
import { explainOwnership } from './ownership';
import { createSnapshotSignal } from '../state/changeSignal';
import { createFieldObservations, type FieldObservation } from '../state/fieldObservation';

export type RestoreOrigin = 'initial' | 'receipt' | 'draft' | 'legacy' | 'local';

export interface RestoreIssue {
  addr: string;
  key: string;
  code: IsolationCode;
  reason: string;
}

export interface RestoreReport {
  applied: number;
  ignored: RestoreIssue[];
  receipt: 'none' | 'applied' | 'spec-mismatch';
  draft: 'none' | 'applied' | 'spec-mismatch';
}

export interface RoomStateOptions {
  /** 整树内容指纹；缺省用房间声明结构自算。 */
  specHash?: string;
  scope?: Scope;
  storage?: InteractionStorage;
  /** 默认 true；false 时不读写草稿。 */
  persist?: boolean;
  /** 默认 true；仅 persist 且 scope/storage 稳定时生效。 */
  loadDraft?: boolean;
  /** Live reopen: user draft wins; saved receipt supplies missing fields. */
  preferDraft?: boolean;
  /** Settled live life panel, explicitly supplied by the host. */
  liveDraftRows?: boolean;
  localUndo?: boolean;
  /** 回执快照：addr -> key -> value。 */
  restore?: Record<string, Record<string, StateValue>>;
  restoreHash?: string;
}

export interface NodeView extends LocalState {
  readonly addr: string;
  attemptGet(key: string): { decision: IsolationDecision; value?: StateValue };
  attemptSet(key: string, value: unknown): IsolationDecision;
  visibleKeys(): string[];
  originOf(key: string): RestoreOrigin | undefined;
}

export interface FlatSnapshot {
  values: Record<string, StateValue>;
  duplicates: { key: string; rooms: string[] }[];
}

interface LocalUndo {
  capture(node:object,keys:readonly string[],gesture?:symbol): (()=>void) | undefined;
  shown(): boolean;
  available(): boolean;
  apply(verify:()=>boolean): boolean;
}
export interface RoomState extends LocalState {
  readonly localUndo?:LocalUndo;
  readonly specHash: string;
  readonly restoreReport: RestoreReport;
  viewFor(node: object): NodeView;
  roomView(addr: string): NodeView;
  readonly hasDraftRows?: true;
  applyAdmittedDraftRows?(seed:LocalRowSeed):boolean;
  liveDraftLease?(node: object): (()=>boolean)|undefined;
  roomAddrs(): string[];
  /** Type-only check; does not grant write authority or mutate state. */
  acceptsValue(addr: string, key: string, value: unknown): boolean;
  /** Experimental read-only observation; resolves refs with this state's own
   * index. Does not replace the legacy snapshot signal or grant write access. */
  observeReferences(refs: readonly {node:object;key:string}[]): FieldObservation;
  snapshotRooms(): Record<string, Record<string, StateValue>>;
  snapshotFlat(): FlatSnapshot;
  resetToInitials(): void;
  dirtyAddrs(): string[];
  clearDirty(addr?: string): void;
  fields(): Record<string, string>;
  byteSize(): number;
  persist(): IsolationDecision;
  origins(): Record<string, Record<string, RestoreOrigin>>;
}

interface RoomCell {
  defaults: Record<string, StateValue>;
  values: Record<string, StateValue>;
  origins: Record<string, RestoreOrigin>;
}

// Empty rooms still have an address and can reference ancestors. They own no
// writable fields: share immutable storage only, never a view or permission.
const emptyFields = Object.freeze(Object.create(null));
const emptyCell: RoomCell = Object.freeze({ defaults: emptyFields, values: emptyFields, origins: emptyFields });

const copy = (value: StateValue): StateValue => (Array.isArray(value) ? [...value] : value);

function stable(scope?: Scope): scope is Scope {
  return (
    !!scope &&
    typeof scope.saveId === 'string' &&
    !!scope.saveId.trim() &&
    typeof scope.messageId === 'string' &&
    !!scope.messageId.trim() &&
    Number.isSafeInteger(scope.fenceIndex) &&
    scope.fenceIndex >= 0
  );
}

function structuralHash(index: CompositionIndex): string {
  const rooms=index.rooms.map(room => [room.addr, [...room.keys.entries()]]);
  return fingerprint(JSON.stringify(index.draftRows ? [rooms,[...index.draftRows.fields]] : rooms));
}

export function createRoomState(index: CompositionIndex, options: RoomStateOptions = {}): RoomState {
  const specHash = options.specHash ?? structuralHash(index);
  const scope = options.scope;
  const storage = options.storage;
  const persistEnabled = options.persist !== false;
  const signal = createSnapshotSignal();
  let observations: ReturnType<typeof createFieldObservations> | undefined;
  const cells = new Map<string, RoomCell>();
  const dirty = new Set<string>();
  const views = new WeakMap<object, NodeView>();
  const draftRows=index.draftRows;
  const draftEpoch=new Map<string,symbol>();
  let carried=false;
  const roomViews = new Map<string, NodeView>();
  const restoreReport: RestoreReport = { applied: 0, ignored: [], receipt: 'none', draft: 'none' };

  const scalarChoiceKind = (addr: string, key: string): 'number' | 'boolean' | undefined => {
    if (index.choices?.get(addr)?.has(key) !== true) return;
    const kind = typeof index.byAddr.get(addr)?.keys.get(key);
    if (kind === 'number' || kind === 'boolean') return kind;
  };
  for (const room of index.rooms) {
    if (room.keys.size === 0) { cells.set(room.addr, emptyCell); continue; }
    const defaults: Record<string, StateValue> = Object.create(null);
    const values = reactive<Record<string, StateValue>>(Object.create(null));
    const origins: Record<string, RestoreOrigin> = Object.create(null);
    for (const [key, value] of room.keys) {
      defaults[key] = copy(value);
      values[key] = scalarChoiceKind(room.addr, key) ? '' : copy(value);
      origins[key] = 'initial';
    }
    cells.set(room.addr, { defaults, values, origins });
  }

  const markDirty = (addr: string): void => {
    if (addr) dirty.add(addr);
  };

  const issue = (addr: string, key: string, code: IsolationCode, reason: string): void => {
    restoreReport.ignored.push({ addr, key, code, reason });
  };

  function acceptsValue(addr: string, key: string, value: unknown): boolean {
    const cell = cells.get(addr);
    if (!cell || !Object.hasOwn(cell.defaults, key) || !validValue(value)) return false;
    if (index.numericInputKeys?.get(addr)?.has(key)) return value === '' || typeof value === 'number';
    if (value === '' && scalarChoiceKind(addr, key)) return true;
    return sameType(cell.defaults[key], value);
  }

  const applyValue = (addr: string, key: string, value: unknown, origin: RestoreOrigin): boolean => {
    const cell = cells.get(addr);
    if (!cell || !Object.hasOwn(cell.defaults, key)) {
      issue(addr, key, cell ? 'unknown-key' : 'unknown-room', cell ? 'key not declared in room' : 'room not indexed');
      return false;
    }
    if (!validValue(value)) {
      issue(addr, key, 'invalid-value', 'value does not match state value contract');
      return false;
    }
    if (!acceptsValue(addr, key, value)) {
      issue(addr, key, 'type-mismatch', `expected ${Array.isArray(cell.defaults[key]) ? 'array' : typeof cell.defaults[key]}`);
      return false;
    }
    cell.values[key] = copy(value);
    cell.origins[key] = origin;
    restoreReport.applied += 1;
    return true;
  };

  // ---- 草稿（本机 LRU）：五元字段优先，旧四元只落根房间 ----
  const draft = new Map<string, Map<string, { raw: string; origin: RestoreOrigin }>>();
  if (stable(scope) && persistEnabled && options.loadDraft !== false) {
    const blockKey = compositionDraftKey(scope.saveId, scope.messageId, scope.fenceIndex);
    const saved = loadBlockState(blockKey, storage);
    const savedHash = saved?.specHash;
    if (saved && typeof savedHash === 'string' && savedHash !== specHash) {
      restoreReport.draft = 'spec-mismatch';
    } else if (saved && saved.fields && typeof saved.fields === 'object') {
      restoreReport.draft = 'applied';
      for (const [rawKey, rawValue] of Object.entries(saved.fields)) {
        if (typeof rawValue !== 'string') continue;
        let tuple: unknown;
        try {
          tuple = JSON.parse(rawKey);
        } catch {
          continue;
        }
        if (!Array.isArray(tuple)) continue;
        const [saveId, messageId, fenceIndex, fourth, fifth] = tuple;
        if (saveId !== scope.saveId || messageId !== scope.messageId || fenceIndex !== scope.fenceIndex) continue;
        let addr: string;
        let key: string;
        let origin: RestoreOrigin;
        if (tuple.length === 5 && typeof fourth === 'string' && typeof fifth === 'string') {
          addr = fourth;
          key = fifth;
          origin = 'draft';
        } else if (tuple.length === 4 && typeof fourth === 'string') {
          addr = ROOT_ADDR;
          key = fourth;
          origin = 'legacy';
        } else {
          continue;
        }
        const roomDraft = draft.get(addr) ?? new Map<string, { raw: string; origin: RestoreOrigin }>();
        const existing = roomDraft.get(key);
        // 新五元永远压过旧四元，与字段在对象里的先后无关。
        if (!existing || existing.origin === 'legacy') roomDraft.set(key, { raw: rawValue, origin });
        draft.set(addr, roomDraft);
      }
    }
  }

  // ---- 回执优先，其次草稿；逐房先序、逐键声明序 ----
  const receiptUsable = options.restore !== undefined && options.restoreHash === specHash;
  if (options.restore !== undefined) restoreReport.receipt = receiptUsable ? 'applied' : 'spec-mismatch';

  for (const room of index.rooms) {
    for (const key of room.keys.keys()) {
      const restored = receiptUsable ? options.restore?.[room.addr]?.[key] : undefined;
      if (!options.preferDraft && restored !== undefined) {
        applyValue(room.addr, key, restored, 'receipt');
        continue;
      }
      const draftEntry = draft.get(room.addr)?.get(key);
      if (draftEntry) {
        let parsed: unknown;
        try { parsed = JSON.parse(draftEntry.raw); }
        catch { issue(room.addr, key, 'corrupt-draft', 'draft value is not valid JSON'); }
        if (parsed !== undefined && applyValue(room.addr, key, parsed, draftEntry.origin)) continue;
      }
      if (restored !== undefined) applyValue(room.addr, key, restored, 'receipt');
    }
  }

  // A dormant row must never expose values from a mismatched older draft.
  if (draftRows) for (const [flag,def] of draftRows.fields) {
    if (cells.get(def.addr)!.values[flag]!==true) for (const f of def.fields) {
      const cell=cells.get(f.addr)!;cell.values[f.key]='';cell.origins[f.key]='initial';
    }
  }

  // ---- 读写 ----
  function read(addr: string, key: string): StateValue | undefined {
    const cell = cells.get(addr);
    if (!cell || !Object.hasOwn(cell.defaults, key)) return undefined;
    return copy(cell.values[key]);
  }

  function fields(): Record<string, string> {
    const out: Record<string, string> = Object.create(null);
    if (!stable(scope)) return out;
    for (const room of index.rooms) {
      const cell = cells.get(room.addr)!;
      for (const key of room.keys.keys()) out[fieldKey(scope, room.addr, key)] = JSON.stringify(cell.values[key]);
    }
    return out;
  }

  function byteSize(): number {
    return new TextEncoder().encode(JSON.stringify(fields())).length;
  }

  let budgetNotified = false;
  function persist(): IsolationDecision {
    if (!stable(scope)) return denied('no-scope', ROOT_ADDR, 'no stable save/message/fence scope');
    if (!storage) return denied('memory-only', ROOT_ADDR, 'no storage adapter; state stays in memory');
    const payload = fields();
    const size = new TextEncoder().encode(JSON.stringify(payload)).length;
    if (size > MAX_PERSIST_BYTES) {
      // 超限只留内存、刷新即丢：不能再静默。每个作用域只提示一次，由宿主 UI 接事件显示。
      if (!budgetNotified) {
        budgetNotified = true;
        try { if (typeof globalThis.dispatchEvent === 'function' && typeof CustomEvent === 'function') globalThis.dispatchEvent(new CustomEvent('wanshi:state-budget-exceeded', { detail: { size, limit: MAX_PERSIST_BYTES } })); } catch { /* 无 DOM 环境 */ }
      }
      return denied('budget-exceeded', ROOT_ADDR, `persist budget ${size} > ${MAX_PERSIST_BYTES}; memory kept`);
    }
    const blockKey = compositionDraftKey(scope.saveId, scope.messageId, scope.fenceIndex);
    saveBlockState(blockKey, { fields: payload, specHash }, storage);
    return allowed(ROOT_ADDR);
  }

  function write(addr: string, key: string, value: unknown): IsolationDecision {
    const cell = cells.get(addr);
    if (!cell) return denied('unknown-room', addr, 'room not indexed', key);
    if (!Object.hasOwn(cell.defaults, key)) return denied('unknown-key', addr, 'key not declared in room', key);
    if (!validValue(value)) return denied('invalid-value', addr, 'value does not match state value contract', key);
    if (!acceptsValue(addr, key, value)) {
      return denied('type-mismatch', addr, `expected ${Array.isArray(cell.defaults[key]) ? 'array' : typeof cell.defaults[key]}`, key);
    }
    cell.values[key] = copy(value);
    cell.origins[key] = 'local';
    observations?.touch(addr,key);
    signal.changed();
    if (persistEnabled) {
      const persisted = persist();
      if (!persisted.ok && persisted.code === 'budget-exceeded') markDirty(addr);
    }
    return allowed(addr, key);
  }

  // ---- 门面 ----
  function makeView(addr: string, visible: ReadonlyMap<string, string> | null, targets?:readonly string[], rowButton?:DraftRowToggle): NodeView {
    const owner = (key: string): string | undefined => visible?.get(key);

    const denyUnknown = (key: string): IsolationDecision => {
      const resolution = explainOwnership(index, addr, key);
      const code: IsolationCode =
        resolution.reason === 'unknown-room' ? 'unknown-room' : resolution.reason === 'unknown-key' ? 'unknown-key' : 'not-visible';
      return denied(code, addr, `${resolution.reason} access to '${key}' is denied`, key);
    };

    const attemptGet = (key: string): { decision: IsolationDecision; value?: StateValue } => {
      const target = owner(key);
      if (target === undefined) return { decision: denyUnknown(key) };
      const value = read(target, key);
      if (value === undefined) return { decision: denied('unknown-key', addr, `owner '${target}' has no value for '${key}'`, key) };
      return { decision: allowed(addr, key), value };
    };

    const attemptSet = (key: string, value: unknown): IsolationDecision => {
      const target = owner(key);
      if (target === undefined) {
        markDirty(addr);
        return denyUnknown(key);
      }
      const reset=draftRows?.fields.get(key);
      if (reset?.addr===target) {
        if (options.liveDraftRows!==true||rowButton?.key!==key||rowButton.value!==value||typeof value!=='boolean')
          return denied('not-visible',addr,'draft row requires its bound live button',key);
        const control=cells.get(target)!;
        if (control.values[key]===value) return allowed(addr,key);
        // All reset values and their exact room addresses were validated.
        control.values[key]=value;
        control.origins[key]='local';
        draftEpoch.set(key,Symbol());
        for (const f of reset.fields) {const cell=cells.get(f.addr)!;cell.values[f.key]='';cell.origins[f.key]='local';}
        observations?.touch(target,key);
        for (const f of reset.fields) observations?.touch(f.addr,f.key);
        signal.changed();
        if(persistEnabled) {
          const persisted=persist();
          if(!persisted.ok&&persisted.code==='budget-exceeded')markDirty(addr);
        }
        return allowed(addr,key);
      }
      const decision = write(target, key, value);
      if (!decision.ok) markDirty(addr);
      return decision;
    };

    // No live writes, notifications or storage effects until every field
    // passed validation. No blanket batch method on root or ordinary controls.
    const commitStep = (values: LocalWrites) => {
      if (!targets || values.size !== targets.length) return false;
      const pending: [string, string, number | boolean][] = [];
      for (const key of targets) {
        const target = owner(key), value = values.get(key);
        if (target === undefined || !stepValue(value) || !acceptsValue(target, key, value)) return false;
        pending.push([target, key, value]);
      }
      for (const [target,key,value] of pending) {
        const cell = cells.get(target)!;
        cell.values[key] = value;
        cell.origins[key] = 'local';
      }
      for (const [target,key] of pending) observations?.touch(target,key);
      signal.changed();
      if (persistEnabled) {
        const persisted = persist();
        if (!persisted.ok && persisted.code === 'budget-exceeded') markDirty(addr);
      }
      return true;
    };
    return {
      addr,
      ...(targets ? {commitStep} : {}),
      attemptGet,
      attemptSet,
      visibleKeys: () => (visible ? [...visible.keys()] : []),
      originOf: key => {
        const target = owner(key);
        return target === undefined ? undefined : cells.get(target)?.origins[key];
      },
      pendingChoice: index.choices && (key => {
        const target = owner(key);
        return target !== undefined && index.choices!.get(target)?.has(key) === true && read(target,key) === '';
      }),
      canAdjustNumber: key => {
        const target = owner(key);
        return target !== undefined && (index.adjustable?.get(target)?.has(key) === true ||
          index.byAddr.get(target)?.keys.get(key) === 0);
      },
      scalarChoiceKind: key => {
        const target = owner(key);
        return target === undefined ? undefined : scalarChoiceKind(target, key);
      },
      has: key => owner(key) !== undefined,
      get: key => attemptGet(key).value,
      set: (key, value) => attemptSet(key, value).ok,
      snapshot: () => {
        const out: Record<string, StateValue> = Object.create(null);
        if (visible) {
          for (const key of visible.keys()) {
            const value = read(visible.get(key)!, key);
            if (value !== undefined) out[key] = value;
          }
        }
        return out;
      },
    };
  }

  function viewFor(node: object): NodeView {
    const cached = views.get(node);
    if (cached) return cached;
    const addr = index.addrOf.get(node);
    const view = addr === undefined ? makeView('', null) : makeView(addr, index.visible.get(node) ?? new Map(), index.steps?.get(node),draftRows?.toggles.get(node));
    views.set(node, view);
    return view;
  }

  function roomView(addr: string): NodeView {
    const cached = roomViews.get(addr);
    if (cached) return cached;
    const room = index.byAddr.get(addr);
    const view = room
      ? makeView(addr, new Map([...room.keys.keys()].map(key => [key, addr] as const)))
      : makeView('', null);
    roomViews.set(addr, view);
    return view;
  }

  function snapshotRooms(): Record<string, Record<string, StateValue>> {
    const out: Record<string, Record<string, StateValue>> = {};
    for (const room of index.rooms) {
      if (room.keys.size === 0) continue;
      const cell = cells.get(room.addr)!;
      const values: Record<string, StateValue> = {};
      for (const key of room.keys.keys()) values[key] = copy(cell.values[key]);
      out[room.addr] = values;
    }
    return out;
  }

  function snapshotFlat(): FlatSnapshot {
    const values: Record<string, StateValue> = {};
    const roomsByKey = new Map<string, string[]>();
    for (const room of index.rooms) {
      const cell = cells.get(room.addr)!;
      for (const key of room.keys.keys()) {
        const rooms = roomsByKey.get(key) ?? [];
        rooms.push(room.addr);
        roomsByKey.set(key, rooms);
        if (!Object.hasOwn(values, key)) values[key] = copy(cell.values[key]);
      }
    }
    const duplicates = [...roomsByKey.entries()]
      .filter(([, rooms]) => rooms.length > 1)
      .map(([key, rooms]) => ({ key, rooms }));
    return { values, duplicates };
  }

  function resetToInitials(): void {
    if (draftRows) for(const k of draftRows.fields.keys())draftEpoch.set(k,Symbol());
    for (const room of index.rooms) {
      const cell = cells.get(room.addr)!;
      for (const key of room.keys.keys()) {
        cell.values[key] = scalarChoiceKind(room.addr, key) ? '' : copy(cell.defaults[key]);
        cell.origins[key] = 'initial';
        observations?.touch(room.addr,key);
      }
    }
    dirty.clear();
    signal.changed();
  }

  function origins(): Record<string, Record<string, RestoreOrigin>> {
    const out: Record<string, Record<string, RestoreOrigin>> = {};
    for (const room of index.rooms) {
      if (room.keys.size === 0) continue;
      const cell = cells.get(room.addr)!;
      const entries: Record<string, RestoreOrigin> = {};
      for (const key of room.keys.keys()) entries[key] = cell.origins[key];
      out[room.addr] = entries;
    }
    return out;
  }

  // A single latest operation, kept in this mounted document's memory.
  // Patches hold only keys the already-authorized native event can write.
  type CellValue={value:StateValue;origin:RestoreOrigin};
  type UndoItem={addr:string;key:string;before:CellValue;after:CellValue};
  const same=(a:StateValue,b:StateValue)=>Array.isArray(a)&&Array.isArray(b)
    ? a.length===b.length&&a.every((x,i)=>x===b[i]) : a===b;
  let journal:{items:UndoItem[];gesture?:symbol}|undefined;
  let interacted=false;
  const snap=(addr:string,key:string):CellValue=>{
    const c=cells.get(addr)!;
    return {value:copy(c.values[key]!),origin:c.origins[key]!};
  };
  const available=()=>journal!==undefined&&journal.items.every(({addr,key,after})=>{
    const current=snap(addr,key);
    return same(current.value,after.value)&&current.origin===after.origin;
  });
  const localUndo:LocalUndo|undefined=options.localUndo===true&&!draftRows ? {
    capture(node,keys,gesture){
      if(!keys.length)return;
      const visible=index.visible.get(node);
      const coords=keys.map(key=>({key,addr:visible?.get(key)}));
      if(coords.some(c=>c.addr===undefined||!cells.get(c.addr)||!cells.get(c.addr)!.origins[c.key]))return;
      const before=coords.map(({key,addr})=>({key,addr:addr!,before:snap(addr!,key)}));
      const extend=gesture!==undefined&&available()&&journal?.gesture===gesture &&
        journal.items.length===before.length&&before.every((t,i)=>t.key===journal!.items[i]!.key&&t.addr===journal!.items[i]!.addr);
      const previous=extend?journal:undefined;
      return ()=>{
        const items=before.map((t,i)=>({...t,before:previous?.items[i]?.before??t.before,after:snap(t.addr,t.key)}));
        if(items.every(t=>same(t.before.value,t.after.value))){
          if(previous)journal=undefined;
          return;
        }
        interacted=true;
        // Retain every position in one atomic swap, even a position whose
        // value coincidentally matches. No partial or cross-room restore.
        journal={items,gesture};
      };
    },
    shown:()=>interacted,
    available,
    apply(verify){
      if(!journal||!available())return false;
      const items=journal.items;
      const assign=(label:'before'|'after')=>{
        for(const {addr,key,...parts} of items){
          const cell=cells.get(addr)!;
          const v=parts[label];
          cell.values[key]=copy(v.value);cell.origins[key]=v.origin;
        }
      };
      assign('before');
      try{if(!verify()){assign('after');return false;}}catch{assign('after');return false;}
      journal=undefined;
      for(const {addr,key} of items)observations?.touch(addr,key);
      signal.changed();
      if(persistEnabled)persist();
      return true;
    },
  } : undefined;
  const root = roomView(ROOT_ADDR);

  return {
    specHash,
    ...(localUndo?{localUndo}:{}),
    onSnapshotChange: signal.subscribe,
    restoreReport,
    viewFor,
    roomView,
    roomAddrs: () => index.rooms.map(room => room.addr),
    acceptsValue,
    observeReferences(refs) {
      // Resolve ALL coordinates before subscribing. Never guess ownership by
      // matching names across rooms, and never accept externally supplied addr.
      const coords = refs.map(({node,key}) => {
        const addr = index.visible.get(node)?.get(key);
        if(addr === undefined || !index.byAddr.get(addr)?.keys.has(key)) throw Error('Unobservable node reference');
        return {addr,key};
      });
      return (observations ??= createFieldObservations(read)).observe(coords);
    },
    ...(draftRows ? { hasDraftRows:true as const, applyAdmittedDraftRows(seed:LocalRowSeed) {
      // Not a room writer or button action. The existing finalized-edit
      // buffer invokes this after the candidate saves; saved receipts and
      // other state always win. The previous panel and history are untouched.
      if (carried||options.liveDraftRows!==true||!stable(scope)||!isLocalRowSeed(seed)||
          seed.stateHash!==specHash||restoreReport.applied>0)return false;
      const writes:{addr:string;key:string;v:StateValue}[]=[];
      const selected=(addr:string,key:string,v:unknown):boolean=>{
        if(!validValue(v)||!acceptsValue(addr,key,v))return false;
        writes.push({addr,key,v});return true;
      };
      for(const [k,row]of draftRows.fields){
        const present=seed.state[row.addr]?.[k];
        if(typeof present!=='boolean'||!selected(row.addr,k,present))return false;
        for(const f of row.fields)if(!selected(f.addr,f.key,present ? seed.state[f.addr]?.[f.key] : ''))return false;
      }
      for(const {addr,key,v}of writes){
        const cell=cells.get(addr)!;cell.values[key]=copy(v);cell.origins[key]='local';
      }
      carried=true;
      for(const k of draftRows.fields.keys())draftEpoch.set(k,Symbol());
      for(const {addr,key}of writes)observations?.touch(addr,key);
      signal.changed();return true;
    }, liveDraftLease(node:object) {
      const k=draftRows.member.get(node);
      if(k===undefined)return;
      const epoch=draftEpoch.get(k);
      return ()=>draftEpoch.get(k)===epoch;
    }} : {}),
    snapshotRooms,
    snapshotFlat,
    resetToInitials,
    dirtyAddrs: () => [...dirty].sort(),
    clearDirty: addr => {
      if (addr === undefined) dirty.clear();
      else dirty.delete(addr);
    },
    fields,
    byteSize,
    persist,
    origins,
    get: key => root.get(key),
    set: (key, value) => root.set(key, value),
    scalarChoiceKind: key => root.scalarChoiceKind?.(key),
    has: key => root.has(key),
    snapshot: () => root.snapshot(),
  };
}
