// GenUI 内核 · 交互草稿持久化
// 原样复用 DSH GenUI v0.13.0 `src/client/interaction-store.ts` 的存储结构
// （按键做 LRU、损坏数据不致命），键前缀改为 `wanshi.genui.v1`。
// 分工：这里存“还没提交的草稿”；已提交事实仍由主持消息的 interactive 回执保存（forms.ts），两边不混。
// 无 localStorage（测试/隐私模式/导出页）时全部降级为内存空操作，不抛错。

export interface BlockInteractionState {
  answers?: Record<string, string>;
  multiAnswers?: Record<string, string[]>;
  locked?: boolean;
  fields?: Record<string, string>;
  /** S2 · 节点房整树内容指纹（createRoomState 的 specHash）。缺省 = 旧扁平草稿，读时一律接受，不作 spec 比对。 */
  specHash?: string;
  /** 未绑定 state 的弹层已被用户关闭（按存档+消息+组件记，刷新不复活）。 */
  dismissed?: boolean;
}

export interface InteractionStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

const STORE_KEY = 'wanshi.genui.v1';
const MAX_BLOCKS = 200;

interface StoreShape {
  order: string[];
  blocks: Record<string, BlockInteractionState>;
}

function emptyStore(): StoreShape {
  return { order: [], blocks: {} };
}

function storageOf(injected?: InteractionStorage): InteractionStorage | null {
  if (injected) return injected;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readStore(storage: InteractionStorage | null): StoreShape {
  if (storage === null) return emptyStore();
  try {
    const raw = storage.getItem(STORE_KEY);
    if (raw === null) return emptyStore();
    const parsed = JSON.parse(raw) as Partial<StoreShape>;
    if (!Array.isArray(parsed.order) || typeof parsed.blocks !== 'object' || parsed.blocks === null) return emptyStore();
    return {
      order: parsed.order.filter(key => typeof key === 'string'),
      blocks: parsed.blocks as Record<string, BlockInteractionState>,
    };
  } catch {
    return emptyStore();
  }
}

// v2 stores each draft separately. Legacy values migrate on first write only.
// Index updates are limited to LRU changes; typing in the same field writes
// only the current envelope. Keys contain the full slot/message identity.
const INDEX='wanshi.genui.v2.order'
const itemKey=(key:string)=>'wanshi.genui.v2.block:'+key
function orderOf(target:InteractionStorage):string[]{
  const order=JSON.parse(target.getItem(INDEX)??'[]')
  return Array.isArray(order)?order.filter(k=>typeof k==='string'):[]
}
function retire(target:InteractionStorage,key:string){
  const raw=target.getItem(STORE_KEY)
  if(!raw)return
  const old=readStore(target)
  if(!Object.hasOwn(old.blocks,key))return
  delete old.blocks[key]
  old.order=old.order.filter(k=>k!==key)
  if(old.order.length)target.setItem(STORE_KEY,JSON.stringify(old))
  else target.removeItem(STORE_KEY)
}
export function loadBlockState(key:string,storage?:InteractionStorage):BlockInteractionState|null{
  const target=storageOf(storage)
  if(!target||!key)return null
  try{
    const value=target.getItem(itemKey(key))
    if(value===null){
      const legacy=readStore(target).blocks
      return Object.hasOwn(legacy,key)?legacy[key]:null
    }
    const parsed=JSON.parse(value)
    return parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?parsed:null
  }catch{return null}
}
export function saveBlockState(key:string,state:BlockInteractionState,storage?:InteractionStorage){
  const target=storageOf(storage)
  if(!target||!key)return
  try{
    const value=JSON.stringify(state)
    const prior=target.getItem(itemKey(key))
    if(prior===value)return
    target.setItem(itemKey(key),value)
    if(prior===null)retire(target,key)
    const order=orderOf(target)
    if(order[0]===key)return
    const next=[key,...order.filter(k=>k!==key)]
    target.setItem(INDEX,JSON.stringify(next.slice(0,MAX_BLOCKS)))
    for(const evicted of next.slice(MAX_BLOCKS))target.removeItem(itemKey(evicted))
  }catch{ /* in-memory state stays available even in private mode */ }
}
export function clearBlockState(key:string,storage?:InteractionStorage){
  const target=storageOf(storage)
  if(!target||!key)return
  try{
    retire(target,key)
    target.removeItem(itemKey(key))
    const order=orderOf(target)
    if(order.includes(key))target.setItem(INDEX,JSON.stringify(order.filter(k=>k!==key)))
  }catch{ /* storage unavailable */ }
}

/** 确定性内容指纹（djb2），只做身份/相等判断，不是安全哈希。 */
export function fingerprint(raw: string): string {
  let h = 5381;
  for (let i = 0; i < raw.length; i++) {
    h = ((h << 5) + h + raw.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

/** 组合草稿键：存档槽 + 消息 + 围栏序号。读写清三处共用，防止键漂移导致草稿存了读不回。 */
export function compositionDraftKey(saveId: string, messageId: string, fenceIndex: number): string {
  return JSON.stringify(['composition-v1', saveId, messageId, fenceIndex]);
}

/** 未绑定弹层关闭键：存档槽 + 消息 + 围栏序号 + 组件身份（节点 id 或树地址）。 */
export function popupDismissKey(saveId: string, messageId: string, fenceIndex: number, componentId: string): string {
  return JSON.stringify(['popup-dismissed-v1', saveId, messageId, fenceIndex, componentId]);
}

/**
 * 浏览器默认存储适配器；无 localStorage（测试/隐私模式）返回 undefined，
 * 调用方据此保持内存模式，不假装已持久化。
 */
export function defaultInteractionStorage(): InteractionStorage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** 块草稿键：存档槽 + 块位置 + 内容指纹。 */
export function fenceStateKey(slotId: string, fenceKey: number | string, raw: string): string {
  return `f:${slotId || 'noslot'}:${String(fenceKey)}:${fingerprint(raw)}`;
}
