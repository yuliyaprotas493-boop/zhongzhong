// 从 v59 移植：本地存储包装与多存档槽管理
import { KEY } from '../text/storageKeys';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI, DEFAULT_IMAGE_CFG, DISABLED_PRESET_IMAGE_MODEL } from '../text/defaultCfg';
import type { BudgetMode } from './requestBudget';
import type { GameState } from '../types';
import { ensureTujian } from './tujian';
import { isPendingLedgerEntry, validLedgerBoundary } from './ledger';
import { ensureEventLog } from './eventLog';
import { deleteSavesJson, idbSupported, readSavesJson, writeSavesJson } from './saveIdb';

const memStore: Record<string, string> = {};
let storageWarned = false;
export let storageWarning: string | null = null;

/* —— 存档后端（142 号）：'local'＝localStorage（默认，测试与回退）；'idb'＝IndexedDB（浏览器已迁移）。
   bootSaves() 在启动时定好，之后不再换。后端只管存档槽，别的键一律走 localStorage。 */
let savesBackend: 'local' | 'idb' = 'local';
/* 上一次成功写盘的存档 JSON 快照（IDB 后端的盘头；local 后端直接读 localStorage，不用它）。 */
let lastPersistedJson: string | null | undefined = undefined;
/* IDB 写队列：写盘按入队顺序落袋，队尾永不 reject；lastEnqueued 是最近一次入队的写盘结果。 */
let writeTail: Promise<boolean> = Promise.resolve(true);
let lastEnqueued: Promise<boolean> | null = null;

/** 把一份存档 JSON 排进 IDB 写队列，返回这次写盘是否落袋。 */
function enqueueSavesJson(json: string): Promise<boolean> {
  const p = writeTail.then(() =>
    writeSavesJson(json).then(() => { lastPersistedJson = json; return true; }).catch(() => { storageWarn(); return false; }));
  writeTail = p.then(() => true, () => true);
  lastEnqueued = p;
  return p;
}

/** 等最近一次入队的写盘落袋（没入队过即返回 true；local 后端写盘本就是同步的）。 */
export function flushSaves(): Promise<boolean> {
  return lastEnqueued ?? Promise.resolve(true);
}

function storageWarn() {
  if (!storageWarned) { storageWarned = true; storageWarning = '当前环境无法保存数据，本次游玩不会留存存档'; }
}

export const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return memStore[k] ?? null; } },
  set(k: string, v: string): boolean { try { localStorage.setItem(k, v); return true; } catch { memStore[k] = v; storageWarn(); return false; } },
  del(k: string): void { try { localStorage.removeItem(k); } catch {} delete memStore[k]; },
};

export const safeParse = <T = any>(v: string | null, fallback: T | null = null): T | null => {
  try { return JSON.parse(v as string) as T; } catch { return fallback; }
};

export interface SaveSlot { id: string; name: string; state: GameState | null; savedAt: string }
export interface SavesData { slots: SaveSlot[]; activeId: string | null }

let saves: SavesData = { slots: [], activeId: null };

/** 存档损坏保护态（P1-5）：存档 JSON 不可解析时不静默丢档——保留原串、停止写入、由界面提示用户先导出/备份。 */
export const CORRUPT_SAVES_KEY = 'wanshi.saves.corrupt.v1';
let savesCorrupt = false;
/** 存档是否处于损坏保护态（读不出来、已停止写入）。 */
export function isSavesCorrupt(): boolean { return savesCorrupt; }
/** 损坏存档的原始串备份（存在 CORRUPT_SAVES_KEY 下，供导出/诊断）。 */
export function getSavesCorruptBackup(): string | null { return store.get(CORRUPT_SAVES_KEY); }

export function persistSaves(): boolean {
  // P1-5：损坏保护态下不写盘——原串已备份，写盘只会把空槽盖上去。
  if (savesCorrupt) return false;
  const json = JSON.stringify(saves);
  if (savesBackend === 'idb') {
    // IDB 写盘是异步的：先排队、立即返回“已排队”，落袋与否由 flushSaves() 或 saveTurnCandidate 确认。
    void enqueueSavesJson(json);
    return true;
  }
  const ok = store.set(KEY.saves, json);
  if (ok) lastPersistedJson = json;
  else storageWarn();
  return ok;
}

export function activeSlot(): SaveSlot | null {
  return saves.slots.find(x => x.id === saves.activeId) || saves.slots[0] || null;
}

export function getSaves(): SavesData { return saves; }

/** 把一份存档 JSON 读进内存（纯同步；json 为 null 时走旧单档迁移或建空槽）。
    返回旧单档是否被迁入、以及那次落盘调用是否成功；旧单档键 KEY.save 由调用方在确认落袋后删。
    P1-5：区分三态——null（真没有）、可解析（正常）、不可解析的字符串（损坏，进保护态）。 */
function applySavesJson(json: string | null): { legacy: boolean; persisted: boolean; corrupt?: boolean } {
  const s = safeParse<SavesData>(json, null);
  if (s && Array.isArray(s.slots) && s.slots.length) {
    saves.slots = s.slots;
    saves.activeId = s.slots.find(slot => slot.id === s.activeId)?.id ?? s.slots[0].id;
    return { legacy: false, persisted: true };
  }
  // P1-5：json 是字符串但解析失败/结构不对 = 存档损坏（不是“本来就没有”）——
  // 保留原串备份、进只读保护，不写盘、不覆盖；内存里只放一个空槽让界面能跑。
  if (json !== null) {
    savesCorrupt = true;
    store.set(CORRUPT_SAVES_KEY, json);
    saves.slots = [{
      id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
      name: '存档一', state: null,
      savedAt: new Date().toISOString(),
    }];
    saves.activeId = saves.slots[0].id;
    return { legacy: false, persisted: false, corrupt: true };
  }
  const legacy = safeParse<GameState>(store.get(KEY.save), null);
  const ok = !!(legacy && (legacy as GameState).stats && Array.isArray((legacy as GameState).messages));
  const slot: SaveSlot = {
    id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    name: '存档一', state: ok ? legacy : null,
    savedAt: (legacy && (legacy as GameState).updatedAt) || new Date().toISOString(),
  };
  saves.slots = [slot];
  saves.activeId = slot.id;
  return { legacy: ok, persisted: persistSaves() };
}

export function loadSaves() {
  // IDB 后端：内存已由 bootSaves() 从 IDB 载入，这里不再读 localStorage（旧键已删，读了会把档清掉）。
  if (savesBackend === 'idb') return;
  lastPersistedJson = store.get(KEY.saves);
  const r = applySavesJson(lastPersistedJson);
  if (r.legacy && r.persisted) store.del(KEY.save);
}

/**
 * 启动时定存档后端并载入（App.vue boot 里 await 它）：
 * IDB 有档直接用；IDB 为空、localStorage 有旧档就搬过去（写 IDB、读回逐字对上才删旧键）；
 * 两边都没档就走 IDB（旧单档照常迁）；IDB 不可用或哪步失败，整个回退到 localStorage。
 */
export async function bootSaves(): Promise<void> {
  if (!idbSupported()) { savesBackend = 'local'; loadSaves(); return; }
  try {
    const idbJson = await readSavesJson();
    if (idbJson) {
      savesBackend = 'idb';
      // P1-5：先 safeParse 一次——解析失败走保护态（applySavesJson 内区分三态），
      // 而不是把损坏串当成空槽写盘覆盖；损坏时不把 lastPersistedJson 记成损坏串。
      const r = applySavesJson(idbJson);
      if (!r.corrupt) lastPersistedJson = idbJson;
      return;
    }
    const localJson = store.get(KEY.saves);
    if (localJson) {
      const parsed = safeParse<SavesData>(localJson, null);
      if (parsed && Array.isArray(parsed.slots) && parsed.slots.length) {
        await writeSavesJson(localJson);
        const back = await readSavesJson();
        if (back === localJson) {
          savesBackend = 'idb';
          applySavesJson(localJson);
          lastPersistedJson = localJson;
          store.del(KEY.saves);
          return;
        }
        await deleteSavesJson().catch(() => {});
      } else {
        // P1-5：localStorage 里的旧档也损坏了——同样进保护态，不静默丢档。
        savesBackend = 'idb';
        applySavesJson(localJson);
        return;
      }
    }
    savesBackend = 'idb';
    const r = applySavesJson(null);
    if (!(await flushSaves())) { savesBackend = 'local'; loadSaves(); return; }
    if (r.legacy) store.del(KEY.save);
    lastPersistedJson = JSON.stringify(saves);
  } catch {
    savesBackend = 'local';
    loadSaves();
  }
}

export function migrateState(s: GameState): GameState {
  if (s.genre === undefined) s.genre = 'xianxia';
  // 旧预设题材迁移（v1.3.117 世界和玩法分开选）：旧预设题材是“世界 + 玩法”的组合，
  // 拆回世界 + 玩法两样；旧 presetSwitches 字段读档时直接丢掉
  if (s.genre === 'preset-history-travel') { s.genre = 'history-court-drama'; s.mechanism = 'time-travel'; }
  else if (s.genre === 'preset-farm-management') { s.genre = 'xianxia'; s.mechanism = 'system'; }
  // 旧机制题材迁移（v1.3.117 玩法从题材里剥离）：无限流/快穿/时间循环/穿越/重生/系统
  // 不再是题材，改成玩法；世界落回默认仙侠，玩法保留，故事在完整的仙侠世界里按原玩法走
  else if (s.genre === 'infinite') { s.genre = 'xianxia'; s.mechanism = 'infinite'; }
  else if (s.genre === 'transmigration') { s.genre = 'xianxia'; s.mechanism = 'transmigration'; }
  else if (s.genre === 'time-loop') { s.genre = 'xianxia'; s.mechanism = 'time-loop'; }
  else if (s.genre === 'time-travel') { s.genre = 'xianxia'; s.mechanism = 'time-travel'; }
  else if (s.genre === 'rebirth') { s.genre = 'xianxia'; s.mechanism = 'rebirth'; }
  else if (s.genre === 'system') { s.genre = 'xianxia'; s.mechanism = 'system'; }
  // 旧后宫题材迁移：后宫不再是题材，改成玩法；世界落回默认仙侠，玩法保留。
  else if (s.genre === 'palace') { s.genre = 'xianxia'; s.mechanism = 'harem'; }
  delete (s as GameState & { presetSwitches?: unknown }).presetSwitches;
  if (!Array.isArray(s.messages)) s.messages = [];
  if (!Array.isArray((s as GameState & { loadedRules?: unknown }).loadedRules)) (s as GameState & { loadedRules?: unknown[] }).loadedRules = [];
  if (!s.dash || typeof s.dash !== 'object') s.dash = { items: [], people: [] };
  if (!Array.isArray(s.dash.items)) s.dash.items = [];
  if (!Array.isArray(s.dash.people)) s.dash.people = [];
  if (!Array.isArray(s.decisions)) s.decisions = [];
  if (!s.character || typeof s.character !== 'object') s.character = {};
  // 缺字段 / null / 非对象 / 数组一律兜底成空对象：旧档与裁剪版导入档都不能留 null 哨兵，
  // 否则解析器 st.chronicle[book] = txt 与结算器 candidate.chronicle['大事记'] 会直接抛 TypeError（P0）
  if (!s.chronicle || typeof s.chronicle !== 'object' || Array.isArray(s.chronicle)) s.chronicle = {};
  if (typeof s.chronicleTurns !== 'number') s.chronicleTurns = 0;
  /* —— 修行系统字段（A02）：缺省兜底 + 损坏安全降级；只清不合法数据，不无故重置已有内容 —— */
  if (!s.ledger || typeof s.ledger !== 'object' || Array.isArray(s.ledger) || !Array.isArray(s.ledger.entries)) {
    s.ledger = { entries: [] };
  } else {
    // 条目级降级：剔除缺 kind(string)/amount(number) 的坏条目，其余原样保留
    s.ledger.entries = s.ledger.entries.filter(e => !!e && typeof e === 'object' && typeof e.kind === 'string' && typeof e.amount === 'number');
    if (s.ledger.pending !== undefined) {
      s.ledger.pending = Array.isArray(s.ledger.pending) ? s.ledger.pending.filter(isPendingLedgerEntry) : [];
    }
    if (s.ledger.checkedFromTurn !== undefined && !validLedgerBoundary(s.ledger.checkedFromTurn)) s.ledger.checkedFromTurn = 0;
  }
  if (s.cultivation == null) s.cultivation = undefined;
  else {
    const cul = s.cultivation;
    if (typeof cul !== 'object' || Array.isArray(cul) || typeof cul.realm !== 'string' || !cul.realm.trim()) s.cultivation = undefined;
    else {
      if (typeof cul.updatedAtTurn !== 'number') cul.updatedAtTurn = 0; // 缺幕序 → 合理默认 0
      if (cul.lifespan !== undefined && (typeof cul.lifespan !== 'object' || Array.isArray(cul.lifespan))) delete cul.lifespan;
      if (cul.breakthrough != null && (typeof cul.breakthrough !== 'object' || Array.isArray(cul.breakthrough) || typeof cul.breakthrough.target !== 'string')) cul.breakthrough = null;
    }
  }
  if (s.gameTime !== undefined && (typeof s.gameTime !== 'object' || !s.gameTime || Array.isArray(s.gameTime))) s.gameTime = undefined;
  ensureEventLog(s); // EVENT-02：旧档补事件日志容器并剔除坏条目（kind 不做枚举收紧，口径见 core/eventLog.ts）
  ensureTujian(s);
  // 旧档缺省即未设置；损坏或空白备注清除，不生成默认值。
  if (s.compactionFocus !== undefined && (typeof s.compactionFocus !== 'string' || !s.compactionFocus.trim())) delete s.compactionFocus;
  // 历史摘要（v1.3.19）：坏记录整个丢弃（字段损坏不影响旧档，其余轮次照常积累）
  if (s.historySummaries !== undefined && (typeof s.historySummaries !== 'object' || s.historySummaries === null || Array.isArray(s.historySummaries))) delete s.historySummaries;
  // 未了结的钩子与承诺（v1.3.25）：坏条目逐条丢弃（字段损坏不影响旧档，其余条目照常记）
  if (s.openItems !== undefined) {
    if (!Array.isArray(s.openItems)) delete s.openItems;
    else {
      s.openItems = s.openItems.filter((item): item is NonNullable<typeof item> =>
        !!item && typeof item === 'object' && typeof item.id === 'number' && (item.kind === 'hook' || item.kind === 'promise')
        && typeof item.text === 'string' && item.text.trim() !== ''
        && (item.deadlineRound === null || typeof item.deadlineRound === 'number')
        && typeof item.createdRound === 'number' && (item.status === 'open' || item.status === 'done'));
    }
  }
  // 抵押登记（102 货物交割 P0）：坏条目逐条丢弃；旧档无此字段，按空处理，不补空数组。
  if (s.pledges !== undefined) {
    if (!Array.isArray(s.pledges)) delete s.pledges;
    else {
      s.pledges = s.pledges.filter((p): p is NonNullable<typeof p> =>
        !!p && typeof p === 'object' && typeof p.id === 'string' && p.id !== ''
        && typeof p.item === 'string' && p.item.trim() !== '' && Number.isSafeInteger(p.qty) && p.qty > 0
        && typeof p.party === 'string' && p.party.trim() !== ''
        && Number.isSafeInteger(p.amount) && p.amount >= 0 && typeof p.currency === 'string' && p.currency !== ''
        && Number.isSafeInteger(p.turn) && p.turn >= 0
        && Number.isSafeInteger(p.releasedQty) && p.releasedQty >= 0 && p.releasedQty <= p.qty
        && Array.isArray(p.redeemIds) && p.redeemIds.every(id => typeof id === 'string'));
    }
  }
  return s;
}

export function loadState(): GameState | null {
  const slot = activeSlot();
  const s = slot?.state;
  if (!s || !s.stats || !Array.isArray(s.messages)) return null;
  return migrateState(s);
}

export function saveState(state: GameState) {
  const slot = activeSlot();
  if (state && slot) {
    pruneHistoricalImages(state);
    slot.state = state;
    slot.savedAt = state.updatedAt || new Date().toISOString();
    return persistSaves();
  }
  return false;
}

function pruneHistoricalImages(state: GameState) {
  state.messages.forEach((message, index, messages) => {
    if ((message.image || message.images) && index < messages.length - 6) {
      message.content = String(message.content).replace('请结合本条消息所附图片内容', '原图已随历史清理');
      delete message.image; delete message.images;
    }
  });
}

function readDiskHead() {
  // local 后端：直接读 localStorage（与改前一致，测试也靠它）；IDB 后端：读上一次成功写盘的快照。
  if (savesBackend === 'idb') return lastPersistedJson;
  try { return localStorage.getItem(KEY.saves); } catch { return undefined; }
}

export function captureTurnHead(state: GameState) {
  const slot = activeSlot();
  if (!slot || saves.activeId !== slot.id) return null;
  return { slot, state, slotState: slot.state, savedAt: slot.savedAt, baseline: JSON.stringify(state), disk: readDiskHead() };
}

export type TurnHead = NonNullable<ReturnType<typeof captureTurnHead>>;

export function turnHeadMatches(head: TurnHead, state: GameState) {
  return state === head.state && saves.activeId === head.slot.id && activeSlot() === head.slot
    && head.slot.state === head.slotState && head.slot.savedAt === head.savedAt
    && JSON.stringify(state) === head.baseline && readDiskHead() === head.disk;
}

export async function saveTurnCandidate(head: TurnHead, current: GameState, candidate: GameState): Promise<'saved' | 'conflict' | 'failed'> {
  if (!turnHeadMatches(head, current) || current === candidate) return 'conflict';
  if (head.disk === undefined) return 'failed';
  const savedAt = candidate.updatedAt || new Date().toISOString();
  pruneHistoricalImages(candidate);
  const slots = saves.slots.map(slot => slot === head.slot ? { ...slot, state: candidate, savedAt } : slot);
  const json = JSON.stringify({ slots, activeId: head.slot.id });
  if (savesBackend === 'idb') {
    // 先改内存再排队写盘：这样排队期间再有写盘，写的是含本轮的新状态，不会把旧状态盖回来；
    // 写盘失败则回滚内存，内存与盘上保持一致。
    const prevState = head.slot.state;
    const prevSavedAt = head.slot.savedAt;
    head.slot.state = candidate;
    head.slot.savedAt = savedAt;
    if (!(await enqueueSavesJson(json))) {
      head.slot.state = prevState;
      head.slot.savedAt = prevSavedAt;
      return 'failed';
    }
    return 'saved';
  }
  try {
    localStorage.setItem(KEY.saves, json);
  } catch {
    return 'failed';
  }
  lastPersistedJson = json;
  head.slot.state = candidate;
  head.slot.savedAt = savedAt;
  return 'saved';
}

/* P2-6：默认仍立即写盘；导入路径传 { persist: false }，先在内存里把状态填好、只写一次，
   不让一个 state:null 的空槽先落盘（旧行为是 newSlot 写一次、填好再写一次、回滚又写一次）。 */
export function newSlot(name: string, opts?: { persist?: boolean }): SaveSlot {
  const slot: SaveSlot = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, state: null, savedAt: new Date().toISOString() };
  saves.slots.push(slot);
  saves.activeId = slot.id;
  if (opts?.persist !== false) persistSaves();
  return slot;
}

export function deleteSlot(slot: SaveSlot) {
  saves.slots = saves.slots.filter(x => x.id !== slot.id);
  if (saves.activeId === slot.id) saves.activeId = saves.slots[0]?.id || null;
  persistSaves();
}

export function switchSlot(slot: SaveSlot) {
  saves.activeId = slot.id;
  persistSaves();
}

export function renameSlot(slot: SaveSlot, name: string) {
  if (name.trim()) slot.name = name.trim();
  persistSaves();
}

/* —— 接口配置 —— */
export interface ApiModel {
  id: string; enabled: boolean;
  /** 显示名：只改列表里显示的名字，不改实际请求的 id（v1.3.9，G5）。 */
  displayName?: string;
  /** 分组：只存起来，模型页的子分组以后再用它显示（v1.3.9，G5）。 */
  group?: string;
  /** 上下文窗口：空＝跟随默认（v1.3.9，G5）。 */
  contextWindow?: number;
  /** 能力勾选：只记模型本身有没有这些本事，勾了也不会让模型多出本事（v1.3.9，G5）。 */
  vision?: boolean; toolUse?: boolean; reasoning?: boolean;
}
interface ConnectionConfig { url: string; key: string; model: string }
export interface ApiProfileInput extends ConnectionConfig {
  name: string; models?: ApiModel[]; enabled?: boolean; model2?: string; size?: string; thinking?: ThinkingStrength;
}

/** 思考强度：传给接口的 reasoning_effort，低想得少回得快，高想得多回得慢。 */
export type ThinkingStrength = 'low' | 'medium' | 'high';
export const THINKING_STRENGTH_LABELS: Record<ThinkingStrength, string> = { low: '低', medium: '中', high: '高' };
export function normalizeThinkingStrength(value: unknown): ThinkingStrength {
  return value === 'medium' || value === 'high' ? value : 'low';
}
export interface ApiProfile extends ApiProfileInput { id: string; models: ApiModel[]; enabled: boolean }
interface ApiProfiles { items: ApiProfile[]; activeId: string }
let apis: ApiProfiles = { items: [], activeId: '' };
const IMAGE_CFG_KEY = 'wanshi_image_cfg';
export const IMAGE_SIZES = ['800x800', '860x860', '1024x1024'];

export function enabledModel(models: ApiModel[], preferred: string, fallback = true): string {
  const enabled = models.filter(model => model.enabled);
  return enabled.find(model => model.id === preferred)?.id ?? (fallback ? enabled[0]?.id ?? '' : '');
}

/** 已知预置模型的上下文窗口（token 数；两把预置模型官方都是 1,048,576）。模型详情里自填的窗口优先于这张表。 */
export const KNOWN_MODEL_CONTEXT_WINDOWS: Record<string, number> = {
  'glm-5.3-flash': 1_048_576,
  'gemini-3.8-flash': 1_048_576,
};

/** 当前模型的上下文窗口（token 数）：模型详情里自填的优先，其次是已知预置表，都没有就是未知。 */
export function modelContextWindow(profile: ApiProfile | undefined | null, modelId: string): number | undefined {
  const entry = profile?.models.find(model => model.id === modelId);
  if (entry?.contextWindow) return entry.contextWindow;
  return KNOWN_MODEL_CONTEXT_WINDOWS[modelId];
}

/** 每轮上限模式：四档 3.5 万 / 5 万 / 8 万 / 10 万字，默认 5 万。旧档 standard（48,000）与 adaptive（窗口一半）都按 5 万读。 */
export function getBudgetMode(): BudgetMode {
  const raw = store.get(KEY.budget);
  if (raw === '35k' || raw === '50k' || raw === '80k' || raw === '100k') return raw;
  return '50k';
}
export function setBudgetMode(mode: BudgetMode): void {
  store.set(KEY.budget, mode);
}

function normalizeApi(cfg: ApiProfileInput, id: string): ApiProfile {
  // 预置接口锁死（v1.3.45）：地址与密钥就是预置那套时，模型只能是预置那个，别的写进来也直接丢掉。
  // 只认地址与密钥，不只认 id——测试用的 mock 档 id 也是 api-default，但地址不是预置地址，不锁。
  const lock = presetLockFor(id, cfg.url ?? '', cfg.key ?? '');
  const models = new Map<string, ApiModel>();
  const entries: ApiModel[] = Array.isArray(cfg.models) ? cfg.models : [cfg.model, cfg.model2 ?? ''].map(id => ({ id, enabled: true }));
  for (const entry of entries) {
    const model = typeof entry?.id === 'string' ? entry.id.trim() : '';
    if (lock && model !== lock.model) continue;
    if (model && !models.has(model)) {
      // 模型参数字段原样保留（v1.3.9，G5）：只收合法值，脏数据丢掉不进档。
      const kept: ApiModel = { id: model, enabled: lock ? true : entry.enabled !== false };
      if (typeof entry.displayName === 'string' && entry.displayName.trim()) kept.displayName = entry.displayName.trim();
      if (typeof entry.group === 'string' && entry.group.trim()) kept.group = entry.group.trim();
      if (typeof entry.contextWindow === 'number' && Number.isFinite(entry.contextWindow) && entry.contextWindow > 0) kept.contextWindow = Math.floor(entry.contextWindow);
      if (entry.vision === true) kept.vision = true;
      if (entry.toolUse === true) kept.toolUse = true;
      if (entry.reasoning === true) kept.reasoning = true;
      models.set(model, kept);
    }
  }
  if (lock && !models.has(lock.model)) models.set(lock.model, { id: lock.model, enabled: true });
  const list = [...models.values()];
  return { ...cfg, id, enabled: cfg.enabled !== false, models: list, model: enabledModel(list, cfg.model), model2: enabledModel(list, cfg.model2 ?? '', false), thinking: normalizeThinkingStrength(cfg.thinking) };
}

function activeProfile(profiles: ApiProfiles): ApiProfile | null {
  return profiles.items.find(item => item.enabled && item.id === profiles.activeId)
    ?? profiles.items.find(item => item.enabled) ?? null;
}

function normalizeProfiles(data: { items: ApiProfile[]; activeId: string }): ApiProfiles {
  const profiles = { items: data.items.filter(item => item && typeof item.id === 'string').map(item => normalizeApi(item, item.id)), activeId: data.activeId };
  profiles.activeId = activeProfile(profiles)?.id ?? '';
  return profiles;
}

export function isSiliconFlowImageUrl(url: string): boolean {
  return /^https:\/\/api\.siliconflow\.cn(?:\/|$)/i.test(url);
}

function legacyImageProfile(saved: Partial<ApiProfileInput> | null): ApiProfile {
  const defaults = DEFAULT_IMAGE_CFG;
  const url = saved?.url?.trim() || defaults.url;
  const siliconFlow = isSiliconFlowImageUrl(url);
  const primary = saved?.model || defaults.model;
  const model = siliconFlow && primary === DISABLED_PRESET_IMAGE_MODEL ? defaults.model : primary;
  const model2 = saved ? saved.model2 : defaults.model2;
  const models = [model, model2].filter((entry): entry is string => !!entry && (!siliconFlow || entry !== DISABLED_PRESET_IMAGE_MODEL))
    .map(id => ({ id, enabled: true }));
  if (siliconFlow) models.push({ id: DISABLED_PRESET_IMAGE_MODEL, enabled: false });
  return normalizeApi({ name: saved?.name || (siliconFlow ? '预置接口' : '我的接口'), url, key: saved?.key || (siliconFlow ? defaults.key : ''),
    model, model2, models, size: saved?.size ? (IMAGE_SIZES.includes(saved.size) ? saved.size : '800x800') : defaults.size }, 'image-default');
}

export function getApis(image = false): ApiProfiles {
  if (!image) return apis;
  const saved = safeParse<ApiProfiles & Partial<ApiProfileInput>>(store.get(IMAGE_CFG_KEY));
  if (saved && Array.isArray(saved.items)) return normalizeProfiles(saved);
  const profile = legacyImageProfile(saved);
  return { items: [profile], activeId: profile.id };
}

function persistProfiles(profiles: ApiProfiles, image: boolean) {
  profiles.activeId = activeProfile(profiles)?.id ?? '';
  store.set(image ? IMAGE_CFG_KEY : KEY.apis, JSON.stringify(profiles));
}

export function activeApi(image = false): ApiProfile | null { return activeProfile(getApis(image)); }

// 两路预置：默认走 glm（新密钥），另一路走 gemini（旧密钥）；两把密钥属于不同账号组，
// 一把跑不了另一路的模型，所以各路由各的密钥、模型列表也不串。
// 刷新只认预置档的 id：api-default 跟默认预设走，api-default-gemini 跟 gemini 预设走；
// 同地址自加的档不动（以前会连自加档一起刷掉密钥）；预置档里只留它自己的模型，别的都去掉。
// 模型显示名：界面上只出现厂商的产品名，原始 id 只留在接口详情页的输入框里。
// （照 OpenCode 的 name/id 分离与 Claude Code 的别名层；不认识的 id 直接显示 id 本身。）
const MODEL_DISPLAY_NAMES: Record<string, string> = {
  'qwen4-35b-a3b': 'Qwen4 35B',
  'glm-5.3-flash': 'GLM 5.3 Flash',
  'gemini-3.8-flash': 'Gemini 3.8 Flash',
};
export function modelDisplayName(id: string, displayName?: string): string {
  return displayName?.trim() || MODEL_DISPLAY_NAMES[id.trim()] || id;
}
/** 模型在列表里显示的名字：填了显示名就用它，否则沿用厂商映射，否则显示 id 本身（v1.3.9，G5）。 */
export function displayNameOf(model: ApiModel): string {
  return modelDisplayName(model.id, model.displayName);
}
/** 拉取的模型里只列聊天模型：含这些词的 id 不列出（v1.3.9，G1；CC Switch 同款过滤）。 */
export function isChatModelId(id: string): boolean {
  return !/embedding|rerank|image|video|audio|tts|whisper/i.test(id);
}

const PRESET_GEMINI_ID = 'api-default-gemini';
const PRESET_GEMINI_NAME = '预置接口 · 备用';

const PRESET_API_IDS = new Set(['api-default', PRESET_GEMINI_ID]);
/** 是不是预置接口的 id（只认 id；发请求与落盘时的硬锁另要地址与密钥对得上，见 presetLockFor）。 */
export function isPresetApiProfileId(id: string | null | undefined): boolean {
  return !!id && PRESET_API_IDS.has(id);
}
export function isPresetApiProfile(profile: ApiProfile | null | undefined): boolean {
  return !!profile && PRESET_API_IDS.has(profile.id);
}
/** 预置接口自己的模型（按 id 认，取值自 defaultCfg.ts 的预置档，不写死字面值）。 */
export function presetOwnModelId(id: string | null | undefined): string | undefined {
  if (id === 'api-default') return DEFAULT_CFG.model;
  if (id === PRESET_GEMINI_ID) return DEFAULT_CFG_GEMINI.model;
  return undefined;
}
export function presetOwnModel(profile: ApiProfile | null | undefined): string | undefined {
  return presetOwnModelId(profile?.id);
}
/**
 * 预置接口的硬锁（v1.3.45）：id 是预置 id，且地址与密钥就是 defaultCfg.ts 里那套预置档时，
 * 返回预置档（发请求与落盘都以它为准）。只认 id 不够——测试用的 mock 档 id 也是 api-default，
 * 但地址不是预置地址，不锁。自加接口的 id 不是预置 id，也不锁。
 */
export function presetLockFor(id: string, url: string, key: string): ConnectionConfig | undefined {
  if (id === 'api-default' && url === DEFAULT_CFG.url && key === DEFAULT_CFG.key) return DEFAULT_CFG;
  if (id === PRESET_GEMINI_ID && url === DEFAULT_CFG_GEMINI.url && key === DEFAULT_CFG_GEMINI.key) return DEFAULT_CFG_GEMINI;
  return undefined;
}
/**
 * 发请求时真正用的模型（v1.3.45）：走预置接口一律用预置的那个模型，档里配了别的模型也忽略；
 * 自加接口与测试用的 mock 接口原样用档里的模型。
 */
export function resolveRequestModel(profile: ApiProfile | null | undefined): string {
  if (!profile) return '';
  const lock = presetLockFor(profile.id, profile.url, profile.key);
  return lock ? lock.model : profile.model;
}
/** 按模型找预置接口：qwen4-35b-a3b 在 api-default 上，gemini-3.8-flash 在 api-default-gemini 上；别的模型没有。 */
export function presetProfileForModel(model: string): ApiProfile | undefined {
  const id = model === DEFAULT_CFG.model ? 'api-default'
    : model === DEFAULT_CFG_GEMINI.model ? PRESET_GEMINI_ID : undefined;
  if (!id) return undefined;
  return getApis().items.find(item => item.id === id);
}

function presetDiffers(item: ApiProfile, cfg: ConnectionConfig, presetName: string): boolean {
  if (item.url !== cfg.url || item.key !== cfg.key || item.model !== cfg.model || item.name !== presetName) return true;
  // 预置档里只能有它自己的模型（v1.3.45）：别的模型一律算“变了”，重载时纠回。
  if (item.models.some(m => m.id !== cfg.model)) return true;
  return Boolean(item.model2 && item.model2 !== cfg.model);
}

function refreshPreset(item: ApiProfile, cfg: ConnectionConfig, presetName: string): ApiProfile {
  const keptModels = item.models.filter(m => m.id === cfg.model);
  return normalizeApi({
    ...item, name: presetName, url: cfg.url, key: cfg.key, model: cfg.model,
    model2: item.model2 === cfg.model ? item.model2 : undefined,
    models: [{ id: cfg.model, enabled: true }, ...keptModels],
  }, item.id);
}

/**
 * 预置接口思考一次性强制改低（v1.3.84，根子修法）：诊断实锤 23:35 那轮想了 18712 字、318 秒，
 * 根子是预置档里早已显式存了中/高，v1.3.83 只改“没存过值时默认低”碰不到它。只跑一次——
 * 跑完立标记，以后她在编辑页里自己改成中/高，标记在就不再强制改回去（她的明确选择要留着）。
 * 只动两个预置接口（api-default、api-default-gemini），自加接口不动。
 */
export function migratePresetThinkingLow(): void {
  if (store.get(KEY.presetThinkingLow)) return;
  for (const item of apis.items) {
    if (PRESET_API_IDS.has(item.id)) item.thinking = 'low';
  }
  store.set(KEY.presetThinkingLow, '1');
}

export function loadApis(defaultCfg: ConnectionConfig, altCfg?: ConnectionConfig) {
  const saved = safeParse<ApiProfiles>(store.get(KEY.apis));
  if (saved && Array.isArray(saved.items) && saved.items.length) {
    apis = normalizeProfiles(saved);
    const active = activeApi();
    if (active && !active.key && active.url === defaultCfg.url && active.model === defaultCfg.model && defaultCfg.key) active.key = defaultCfg.key;
    // 预置档按 id 认，认不到再按“名字 + 地址”认：老档的预置接口可能是生成 id（'a…'），
    // 只认 id 会漏掉它，旧模型就一直显示（绽手机就是这例：id 不是 api-default，刷新没命中，
    // 备用档却正常新建）。认到就把 id 收成标准 id（activeId 跟着改），再走原有刷新。
    // 名字与地址都对上才认——同名不同地址是自加档，同地址不同名也是自加档，都不动。
    const adoptPreset = (presetId: string, names: string[], url: string): ApiProfile | undefined => {
      const found = apis.items.find(item => item.id === presetId);
      if (found) return found;
      const stray = apis.items.find(item => names.includes(item.name) && item.url === url);
      if (!stray) return undefined;
      if (apis.activeId === stray.id) apis.activeId = presetId;
      stray.id = presetId;
      return stray;
    };
    const main = adoptPreset('api-default', ['预置接口'], defaultCfg.url);
    if (main && presetDiffers(main, defaultCfg, '预置接口')) {
      apis.items[apis.items.indexOf(main)] = refreshPreset(main, defaultCfg, '预置接口');
    }
    if (altCfg) {
      const gem = adoptPreset(PRESET_GEMINI_ID, [PRESET_GEMINI_NAME, '预置接口 · Gemini'], altCfg.url);
      if (gem) {
        if (presetDiffers(gem, altCfg, PRESET_GEMINI_NAME)) apis.items[apis.items.indexOf(gem)] = refreshPreset(gem, altCfg, PRESET_GEMINI_NAME);
      } else {
        apis.items.push(normalizeApi({ ...altCfg, name: PRESET_GEMINI_NAME }, PRESET_GEMINI_ID));
      }
    }
  } else {
    const legacy = safeParse<ConnectionConfig>(store.get(KEY.settings));
    const cfg = legacy?.url && legacy.key && legacy.model ? legacy : defaultCfg;
    const preset = cfg.url === defaultCfg.url && cfg.key === defaultCfg.key && cfg.model === defaultCfg.model;
    apis = { items: [normalizeApi({ ...cfg, name: preset ? '预置接口' : '我的接口' }, 'api-default')], activeId: 'api-default' };
    if (altCfg) apis.items.push(normalizeApi({ ...altCfg, name: PRESET_GEMINI_NAME }, PRESET_GEMINI_ID));
  }
  // v1.3.84：预置思考一次性强制改低（只跑一次，见 migratePresetThinkingLow）。
  migratePresetThinkingLow();
  persistProfiles(apis, false);
}

/**
 * 只把思考强度写盘（设置页思考强度「应用」按钮，v1.3.84）：芯片只改草稿，不点保存就不落盘，
 * 她点了芯片以为生效了就退出来，结果没存上。拿已存档的原样，只改 thinking，草稿里别的字段不动。
 */
export function applyThinkingStrength(id: string, thinking: ThinkingStrength): ApiProfile | null {
  const profile = getApis().items.find(item => item.id === id);
  if (!profile) return null;
  return saveApiProfile({ ...profile, thinking }, profile.id);
}

export function saveApiProfile(cfg: ApiProfileInput, editingId?: string | null, image = false): ApiProfile {
  const profiles = getApis(image);
  const index = profiles.items.findIndex(item => item.id === editingId);
  const previous = profiles.items[index];
  const profile = normalizeApi({ ...cfg, enabled: previous?.enabled ?? cfg.enabled }, previous?.id ?? 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
  if (previous) profiles.items[index] = profile;
  else profiles.items.push(profile);
  if (profile.enabled) profiles.activeId = profile.id;
  persistProfiles(profiles, image);
  return profile;
}

export function canDisableApi(profiles: ApiProfiles, profile: ApiProfile): boolean {
  return !profile.enabled || profiles.items.some(item => item.id !== profile.id && item.enabled);
}

export function toggleApi(id: string, image = false) {
  const profiles = getApis(image);
  const profile = profiles.items.find(item => item.id === id);
  if (!profile || !canDisableApi(profiles, profile)) return;
  profile.enabled = !profile.enabled;
  persistProfiles(profiles, image);
}

export function deleteApiProfile(id: string, image = false): boolean {
  const profiles = getApis(image);
  const profile = profiles.items.find(item => item.id === id);
  if (!profile || !canDisableApi(profiles, profile) || profiles.items.length <= 1) return false;
  profiles.items = profiles.items.filter(item => item.id !== id);
  persistProfiles(profiles, image);
  return true;
}

export function switchApi(id: string, image = false): boolean {
  const profiles = getApis(image);
  if (!profiles.items.some(item => item.id === id && item.enabled)) return false;
  profiles.activeId = id;
  persistProfiles(profiles, image);
  return true;
}

export function restoreImagePreset() {
  const profiles = getApis(true);
  const preset = legacyImageProfile(null);
  const index = profiles.items.findIndex(item => item.url === preset.url && item.key === preset.key);
  if (index < 0) saveApiProfile(preset, null, true);
  else {
    const previous = profiles.items[index];
    profiles.items[index] = { ...preset, id: previous.id };
    profiles.activeId = previous.id;
    persistProfiles(profiles, true);
  }
}

export function loadSettings(): { url: string; key: string; model: string } {
  const p = activeApi();
  if (p && p.url && p.key && p.model) return { url: p.url, key: p.key, model: p.model };
  return { url: '', key: '', model: '' };
}

/* —— 世界设定 —— */
export interface WorldItem { id: string; name: string; content: string; enabled: boolean }
let worlds: { items: WorldItem[] } = { items: [] };
export function persistWorlds() { store.set(KEY.worlds, JSON.stringify(worlds)); }
export function getWorlds() { return worlds; }
export function loadWorlds() {
  const w = safeParse<{ items: WorldItem[] }>(store.get(KEY.worlds), null);
  if (w && Array.isArray(w.items)) worlds.items = w.items;
  else { worlds.items = []; persistWorlds(); }
}
export function addWorld(name: string, content: string) {
  worlds.items.push({ id: 'w' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, content: content.slice(0, 20000), enabled: true });
  persistWorlds();
}
export function removeWorld(id: string) {
  worlds.items = worlds.items.filter(x => x.id !== id);
  persistWorlds();
}
export function toggleWorld(id: string) {
  const w = worlds.items.find(x => x.id === id);
  if (w) { w.enabled = !w.enabled; persistWorlds(); }
}
