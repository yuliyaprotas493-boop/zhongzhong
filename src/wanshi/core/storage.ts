import { stopSnapshot } from './stopSnapshot';
import { evictDisposable, isQuotaError, mergeById } from './storageResilience';
import { safeClone } from './safeClone';
// 从 v59 移植：本地存储包装与多存档槽管理
import { COMPOSER_DRAFT_PREFIX, COMPOSER_HISTORY_PREFIX, KEY, READING_POSITION_PREFIX, SIDEBAR_OVERVIEW_PREF_PREFIX } from '../text/storageKeys';
import { invalidateApiRoute } from './routeGeneration';
// Cross-tab route edits also fence existing requests, including clear().
if (typeof globalThis.addEventListener === 'function') globalThis.addEventListener('storage', (event: StorageEvent) => {
  if (event.key === KEY.apis || event.key === null) invalidateApiRoute();
  // 跨标签设置同步：另一标签改了接口/世界设定，本页内存跟着更新，
  // 不再拿旧整表盖掉对方。本页有未落盘脏值时不覆盖（脏值更新）。
  try {
    if (event.key === KEY.apis && event.newValue && !(KEY.apis in memStore)) {
      const saved = safeParse<ApiProfiles>(event.newValue);
      if (saved && Array.isArray(saved.items) && saved.items.length) {
        apis = normalizeProfiles(saved);
        lastApisJson = event.newValue;
      }
    }
    if (event.key === KEY.worlds && event.newValue && !(KEY.worlds in memStore)) {
      const saved = safeParse<{ items: WorldItem[] }>(event.newValue);
      if (saved && Array.isArray(saved.items)) {
        worlds.items = sanitizeWorldItems(saved.items);
        lastWorldsJson = event.newValue;
      }
    }
  } catch { /* 坏串不进内存，盘上原样保留 */ }
});
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI, DEFAULT_IMAGE_CFG, DISABLED_PRESET_IMAGE_MODEL } from '../text/defaultCfg';
import type { BudgetMode } from './requestBudget';
import type { CompositionReceipt, GameState, QuarantinedRecord, SaveSlotEnvelope } from '../types';
import { createStableId } from './ids/id';
import { ensureTujian } from './tujian';
import { isPendingLedgerEntry, validLedgerBoundary } from './ledger';
import { ensureEventLog } from './eventLog';
import { compareAndSwapSavesJson, compareAndSwapMessagePage, compareAndReplaceSalvage, idbSupported, readHistoryState, readHistoryHot, readSavesJson, readSnapshotSalvage, readVerifiedSavesJson, restoreHistory, snapshotSalvageBundle, STORE_ID, type HistoryScopeInput, type SnapshotSalvage } from './saveIdb';
import { branchIdForState, peekPendingHistory, purgePendingHistory, queueMissingHistoryDrafts, takePendingHistory, HISTORY_RULES_VERSION } from './history/pending';
import { emptyLoadedHistory, flushHistory, type FlushHistoryResult, type HistoryGateCommitInput } from './history/flush';
import { executeImportSnapshot, executeMigrateSnapshot, executeTurnHistory, executeTurnSnapshot, hasStagedTurn, purgeSlotV2Records, type Batch, type TurnSnapshotAttachment } from './transaction';
import { secureToken } from './random/secure';
import { bindSlotSeed, clearSlotSeedBinding, deriveSlotSeed, mintFreshWorldSeed } from './random/worldSeed';
import { sanitizeHistoricalMessages } from '../protocol/legacyReadonly';
import { currentSaveEnvelope, inspectSaveEnvelope } from './saveEnvelope';
import { applyMindSceneMigration } from './mind/migrate';
import type { WorldClockState } from './history/clock';
import { remapAfterMessageRemoval } from './messageIdentity';
import { repairImportedBoundary } from './timelineWire';
import { lifeRoundCount, roundPairs } from './historySummary';
import { OPEN_ITEM_ID_MAX, trimTerminalOpenItems } from './openItems';
import { MAX_INFERENCE_ANNOTATIONS, normalizeInferenceAnnotation, scrubAnnotationText } from './awareness/annotations';

const memStore: Record<string, string> = {};
let storageWarned = false;
export let storageWarning: string | null = null;

/* —— 存档后端（142 号）：'local'＝localStorage（默认，测试与回退）；'idb'＝IndexedDB（浏览器已迁移）。
   bootSaves() 在启动时定好，之后不再换。后端只管存档槽，别的键一律走 localStorage。 */
let savesBackend: 'local' | 'idb' = 'local';
export function getSavesBackend(): 'local' | 'idb' { return savesBackend; }
/* 上一次成功写盘的存档 JSON 快照（IDB 后端的盘头；local 后端直接读 localStorage，不用它）。 */
let lastPersistedJson: string | null | undefined = undefined;
/* IDB 写队列：写盘按入队顺序落袋，队尾永不 reject；lastEnqueued 是最近一次入队的写盘结果。 */
let writeTail: Promise<boolean> = Promise.resolve(true);
let lastEnqueued: Promise<boolean> | null = null;
let lastEnqueuedJson: string | undefined;

/* S01-A: a rejected head must fence all later writes from this tab.
 * A queued snapshot may contain an earlier rejected change; never rebase
 * it implicitly. Recovery requires export/reload and explicit reconciliation.
 */
let scopedEditInFlight = false;
let saveWriteBlock: 'conflict' | 'unavailable' | 'detached' | null = null;
export function getSaveWriteBlockReason(): string | null {
  if (saveWriteBlock === 'conflict') return '另一标签页已提交更新。本页已停止写入，请先导出未保存内容，再重新载入存档。';
  if (saveWriteBlock === 'detached') return '原存档已提交，但页面状态已变化。本页已停止写入，请先备份未保存内容，再重新载入。';
  if (saveWriteBlock === 'unavailable') return '存档数据库不可用或提交失败。本页已停止写入，请先备份当前内容，再重新载入。';
  return null;
}
function blockSaveWrites(reason: 'conflict' | 'unavailable' | 'detached'): void {
  if (!saveWriteBlock) saveWriteBlock = reason;
  storageWarning = getSaveWriteBlockReason();
}
function enqueueSavesJson(json: string, turn?: { state: GameState; slotId: string; branchId?: string } | { archive: Batch; savedAt: string }, page?: {slotId: string; index: number}): Promise<boolean> {
  const p = writeTail.then(async () => {
    if (saveWriteBlock || lastPersistedJson === undefined) return false;
    try {
      // Read expected head at execution time, after our preceding successful
      // writes; the database performs the actual cross-tab comparison.
      if (turn && 'archive' in turn) {
        const run = turn.archive.commands[0]?.kind === 'archive.migrate' ? executeMigrateSnapshot : executeImportSnapshot;
        const result = await run(turn.archive, { expected: lastPersistedJson, json }, turn.savedAt);
        if (result.status !== 'committed' && result.status !== 'duplicate') {
          blockSaveWrites(result.status === 'rejected' && result.code === 'CONFLICT' ? 'conflict' : 'unavailable');
          return false;
        }
      } else if (turn) {
        const pending = peekPendingHistory(turn.state);
        // 事实门可能清掉最后一条草案。没有历史要附带 ≠ 已提交快照；
        // 只有实际同事务写盘才可跳过下面的快照/结算 CAS。
        const result = pending && (pending.drafts.length || pending.spans.length)
          ? await commitTurnHistory(turn.state, turn.slotId, turn.branchId, { expected: lastPersistedJson, json })
          : null;
        if (result) {
          if (!result.ok) {
            const conflict = result.reason.startsWith('CONFLICT ') || result.reason.startsWith('IDEMPOTENCY_CONFLICT ');
            blockSaveWrites(conflict ? 'conflict' : 'unavailable');
            return false;
          }
        } else if (!(await (hasStagedTurn(turn.state)
          ? executeTurnSnapshot(turn.state, turn.slotId, { expected: lastPersistedJson, json })
          : compareAndSwapSavesJson(lastPersistedJson, json)))) {
          blockSaveWrites('conflict'); return false;
        } else if (pending) {
          // Notes have never been a durable history record. Do not clear until
          // the containing snapshot has actually committed.
          takePendingHistory(turn.state);
        }
      } else if (!(await (page ? compareAndSwapMessagePage(lastPersistedJson, json, page.slotId, page.index) : compareAndSwapSavesJson(lastPersistedJson, json)))) {
        blockSaveWrites('conflict');
        return false;
      }
      lastPersistedJson = json;
      return true;
    } catch {
      blockSaveWrites('unavailable');
      return false;
    }
  });
  writeTail = p.then(() => true, () => true);
  lastEnqueued = p;
  lastEnqueuedJson = json;
  return p;
}

/** Wait for the actual commit; queued is not durable. */
export function flushSaves(): Promise<boolean> {
  if (saveWriteBlock || savesCorrupt) return Promise.resolve(false);
  return lastEnqueued ?? Promise.resolve(true);
}

function storageWarn() {
  if (!storageWarned) { storageWarned = true; storageWarning = '当前环境无法保存数据，本次游玩不会留存存档'; }
}

export const store = {
  get(k: string): string | null {
    // 写失败进内存的值比盘上旧值新，先认内存脏值，否则损坏备份会读回旧串。
    if (k in memStore) return memStore[k];
    try { return localStorage.getItem(k); } catch { return memStore[k] ?? null; }
  },
  set(k: string, v: string): boolean {
    try { localStorage.setItem(k, v); delete memStore[k]; return true; } catch (e) {
      // 配额自救：先清可弃诊断/日志/阅读位置再重试一次；玩家数据一律不动。
      if (isQuotaError(e)) {
        try {
          evictDisposable(localStorage, k);
          localStorage.setItem(k, v);
          delete memStore[k];
          return true;
        } catch { /* 清完仍不够，走内存脏值+明示 */ }
      }
      memStore[k] = v; storageWarn(); return false;
    }
  },
  del(k: string): void { try { localStorage.removeItem(k); } catch {} delete memStore[k]; },
};

export const safeParse = <T = any>(v: string | null, fallback: T | null = null): T | null => {
  try { return JSON.parse(v as string) as T; } catch { return fallback; }
};

export interface SaveSlot extends SaveSlotEnvelope { id: string; name: string; state: GameState | null; savedAt: string }
export interface SavesData { slots: SaveSlot[]; activeId: string | null }

/**
 * C2-W2 种子回填（确定性，不编随机数）：
 * state 缺 worldSeed 时按槽身份派生填入（deriveSlotSeed）；已有值一律保留——
 * 导入带来的种子也保留，种子跟着命走、不跟着槽号走。回填值只管回填后的抽取，
 * 不冒充旧档原有种子。回填本身不写盘（只填内存），落盘在下一次
 * saveState/saveTurnCandidate 时自然发生；回填时写盘会打乱 IDB 盘头快照，
 * saveTurnCandidate 靠它判冲突。
 */
export function backfillStateSeed(state: GameState, slotId: string): string {
  if (!state.worldSeed || typeof state.worldSeed !== 'string' || !state.worldSeed) {
    // 新世界（尚无消息）现掷独立熵种子，不再由槽号派生；有历史的旧档
    // 缺种子才走确定性派生回填（不冒充原有种子、保证可复现）。
    state.worldSeed = state.messages.length === 0 ? mintFreshWorldSeed() : deriveSlotSeed(slotId);
    // 真写了字段：该槽 state 内容已变，序列化缓存作废（见 Q4 注释的失效点）。
    dropSlotJsonCache(slotId);
  }
  return state.worldSeed;
}

/** 回填 + 把该槽的种子绑成当前活动种子（之后抽取即走它）。 */
export function ensureStateSeed(state: GameState, slotId: string): string {
  const seed = backfillStateSeed(state, slotId);
  bindSlotSeed(slotId, seed);
  return seed;
}

/** 激活一个槽的种子：有 state 就回填并绑定它；空槽先绑按槽号派生的种子，state 建好后回填同一值。 */
function activateSlotSeed(slot: SaveSlot): string {
  if (slot.state) return ensureStateSeed(slot.state, slot.id);
  // 空槽不预绑派生种子：state 诞生时现掷独立熵；空槽期抽取走全局兜底。
  clearSlotSeedBinding();
  return '';
}

let saves: SavesData = { slots: [], activeId: null };

/** 存档损坏保护态（P1-5）：存档 JSON 不可解析时不静默丢档——保留原串、停止写入、由界面提示用户先导出/备份。 */
export const CORRUPT_SAVES_KEY = 'wanshi.saves.corrupt.v1';
/** 迁移/深层修复前的原文备份键：有隔离条目时写入，清洗落盘后原文仍可查。 */
export const PRE_MIGRATION_SAVES_KEY = 'wanshi.saves.pre-migration.v1';
export function getPreMigrationBackup(): string | null { return store.get(PRE_MIGRATION_SAVES_KEY); }
let savesCorrupt = false;
let corruptSavesRaw: string | null = null;
let corruptBackupPersisted = false;
/** 保护态成因：真损坏与未来版本必须分开——未来档只需升级应用，绝不诱导放弃。 */
export type SavesCorruptReason = 'corrupt' | 'newer' | 'invalid-envelope';
let corruptReason: SavesCorruptReason = 'corrupt';
let corruptDetail = '';
export function getSavesCorruptInfo(): { reason: SavesCorruptReason; detail: string; backupPersisted: boolean } | null {
  return savesCorrupt ? { reason: corruptReason, detail: corruptDetail, backupPersisted: corruptBackupPersisted } : null;
}
/** 存档是否处于损坏保护态（读不出来、已停止写入）。 */
export function isSavesCorrupt(): boolean { return savesCorrupt; }
/** 损坏存档的原始串备份（存在 CORRUPT_SAVES_KEY 下，供导出/诊断）。 */
export function getSavesCorruptBackup(): string | null { return corruptSavesRaw ?? store.get(CORRUPT_SAVES_KEY); }
export function isCorruptBackupPersisted(): boolean { return corruptBackupPersisted; }

/** 快照物理层损坏时的逐槽抢救现场（boot 时枚举；恢复/放弃都以它为 CAS 基线）。 */
let snapshotSalvage: SnapshotSalvage | null = null;
export interface SnapshotSalvageInfo {
  rootKind: SnapshotSalvage['rootKind'];
  recoverableSlots: number;
  completeSlots: number;
  damagedRecords: number;
  slots: Array<{ id: string; name: string; complete: boolean; salvagedMessages: number; expectedMessages: number | null; problems: string[] }>;
}
export function getSnapshotSalvageInfo(): SnapshotSalvageInfo | null {
  if (!snapshotSalvage) return null;
  return {
    rootKind: snapshotSalvage.rootKind,
    recoverableSlots: snapshotSalvage.slots.filter(x => x.slot).length,
    completeSlots: snapshotSalvage.slots.filter(x => x.complete).length,
    damagedRecords: snapshotSalvage.damagedRecords.length,
    slots: snapshotSalvage.slots.map(x => ({
      id: x.id,
      name: typeof x.slot?.name === 'string' && x.slot.name ? x.slot.name : '（槽头损坏）',
      complete: x.complete,
      salvagedMessages: x.salvagedMessages,
      expectedMessages: x.expectedMessages,
      problems: [...x.problems],
    })),
  };
}
export function getSnapshotSalvageBundle(): string | null {
  return snapshotSalvage ? snapshotSalvageBundle(snapshotSalvage) : null;
}
function enterSalvageProtection(salvage: SnapshotSalvage): void {
  snapshotSalvage = salvage;
  savesCorrupt = true;
  corruptReason = 'corrupt';
  corruptDetail = '存档快照记录损坏，已逐槽抢救';
  corruptSavesRaw = snapshotSalvageBundle(salvage);
  corruptBackupPersisted = store.set(CORRUPT_SAVES_KEY, corruptSavesRaw);
  lastPersistedJson = undefined;
  saves.slots = [{ id: secureToken('s'), name: '存档一', state: null, savedAt: new Date().toISOString() }];
  saves.activeId = saves.slots[0].id;
  activateSlotSeed(saves.slots[0]);
}
/** 把抢救出的槽恢复为正式存档：物理现场未变才写，不完整槽明示「抢救」后缀，
 * 消息只到完整前缀；槽头损坏的槽不拼假槽，残存原文留在导出包里。 */
export async function restoreSnapshotSalvage(): Promise<{ ok: boolean; error?: string; restored?: number; incomplete?: number }> {
  if (!savesCorrupt || !snapshotSalvage) return { ok: false, error: '没有可恢复的抢救现场' };
  const slots: SaveSlot[] = [];
  let incomplete = 0;
  for (const entry of snapshotSalvage.slots) {
    if (!entry.slot) continue;
    const raw = entry.slot as unknown as SaveSlot;
    if (typeof raw.id !== 'string' || !raw.id) continue;
    if (raw.state !== null && (typeof raw.state !== 'object' || Array.isArray(raw.state))) continue;
    if (!entry.complete) incomplete++;
    slots.push({
      ...raw,
      name: (typeof raw.name === 'string' && raw.name ? raw.name : '抢救存档') + (entry.complete ? '' : '（抢救）'),
      savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : new Date().toISOString(),
    });
  }
  if (!slots.length) return { ok: false, error: '没有抢救出完整槽头，只能下载残存导出包' };
  const headerActive = snapshotSalvage.documentHeader?.activeId;
  const data: SavesData = {
    slots,
    activeId: typeof headerActive === 'string' && slots.some(x => x.id === headerActive) ? headerActive : slots[0].id,
  };
  const json = buildSavesPayload(data).json;
  if (!(await compareAndReplaceSalvage(snapshotSalvage, json))) {
    return { ok: false, error: '盘上现场已变化（可能另一标签页已推进），未覆盖，请刷新后重新确认' };
  }
  lastPersistedJson = json;
  snapshotSalvage = null;
  savesCorrupt = false;
  corruptSavesRaw = null;
  corruptBackupPersisted = false;
  corruptReason = 'corrupt';
  corruptDetail = '';
  applySavesJson(json);
  return { ok: true, restored: slots.length, incomplete };
}

/**
 * 损坏保护态出路（二次确认由界面做）：放弃读不出的盘上文档、以空槽重新开始。
 * 损坏原文备份键原样保留不删；IDB 侧用 CAS 只替换仍等于损坏原文（或为空）的
 * 盘头，另一标签已推进则拒绝、不盖对方的新档。成功后清保护态，界面应刷新重进。
 */
export async function abandonCorruptSaves(): Promise<boolean> {
  if (!savesCorrupt) return false;
  const fresh: SavesData = {
    slots: [{ id: secureToken('s'), name: '存档一', state: null, savedAt: new Date().toISOString() }],
    activeId: null,
  };
  fresh.activeId = fresh.slots[0].id;
  const json = buildSavesPayload(fresh).json;
  if (savesBackend === 'idb' && snapshotSalvage) {
    // 快照物理损坏：严格读必然失败，改以抢救现场为 CAS 基线清根。
    if (!(await compareAndReplaceSalvage(snapshotSalvage, json))) return false;
    lastPersistedJson = json;
  } else if (savesBackend === 'idb') {
    let head: string | null;
    try { head = await readVerifiedSavesJson(); } catch { return false; }
    if (head !== null && head !== corruptSavesRaw) return false;
    if (!(await compareAndSwapSavesJson(head, json))) return false;
    lastPersistedJson = json;
    if (store.get(KEY.saves) === corruptSavesRaw) store.del(KEY.saves);
  } else {
    if (!store.set(KEY.saves, json)) return false;
    lastPersistedJson = json;
  }
  saves = fresh;
  savesCorrupt = false;
  snapshotSalvage = null;
  corruptSavesRaw = null;
  corruptBackupPersisted = false;
  corruptReason = 'corrupt';
  corruptDetail = '';
  activateSlotSeed(fresh.slots[0]);
  return true;
}

/** 最近一次信封迁移（legacy 读入）的留痕：剥了多少历史授权、隔离多少坏条目。 */
export interface EnvelopeMigrationReport {
  from: 'legacy';
  detail: string;
  strippedAuthority: number;
  quarantined: QuarantinedRecord[];
  /** 迁移前原文是否已另存成功（无隔离时为 true，不需要备份）。 */
  backupPersisted: boolean;
}
let lastEnvelopeMigration: EnvelopeMigrationReport | null = null;
export function getLastEnvelopeMigration(): EnvelopeMigrationReport | null { return lastEnvelopeMigration; }

/* —— 增量保存（第 37 模块 Q4）：只序列化变脏的槽、只在内容变了时写盘 ——
   盘上格式不变：仍是整份 { slots, activeId } JSON（localStorage wanshi.saves.v1 /
   IDB kv/saves 单键），不做迁移。省的是每轮重复做的序列化工作：
   - saveTurnCandidate / persistSaves 的全槽 stringify → 按槽缓存，未变槽复用上次的 JSON；
   - IDB 写盘在事务内先读后写（writeSavesJsonIfChanged），内容没变跳过 put。
   本地后端不跳过无变化的写盘：4a 契约要求 persistSaves 每次都真实尝试
   写盘、写失败必须返回 false，跳过会把配额失败藏起来。
   R05：逻辑文档仍为整份 JSON；saveIdb v4 在同一事务中按槽头和消息页进行物理脏写。
   这里的全量 stringify/clone 和盘头读仍未消除，不能把 R05 视为端到端增量保存。
   turnHeadMatches 的整串比对没有改：实测内容指纹（逐字 JS 哈希）对 80 万字
   的槽要 31ms，是原生 stringify（8ms）的 4 倍，换指纹反而更慢，故保留
   stringify 比对——它只跟活动槽走，不随总存档变大。
   槽缓存的有效性靠“引用 + 失效点”，不逐内容比对（逐内容比对就是上面
   那个 31ms 的指纹，一样慢）。缓存命中的条件：槽对象字段（name/savedAt/
   信封字段/键集合）与快照一致，且 state 引用一致。原地改动 state 内容的
   全部入口都在本文件内，改动时丢缓存：saveState（同对象重存是常态，
   如待核对关闭/工具写态/设置页保存）、loadState（migrateState 原地补字段）、
   backfillStateSeed（实际写 worldSeed 时）。除此之外，生产代码只替换
   slot.state（新引用）或改槽字段（name/savedAt/增删槽），都会被引用/
   字段检查抓住。未来若新增原地改动 state 内容的入口，必须同步丢缓存，
   否则会把旧内容写回盘上——这条写进报告“尚未解决的问题”。 */

/** 单槽序列化缓存条目：存上次序列化时的槽字段快照 + 该槽 state 的引用 + 产出的 JSON。 */
interface SlotJsonCacheEntry {
  state: GameState | null;
  savedAt: string;
  name: string;
  revision: number | undefined;
  storeId: string | undefined;
  branchId: string | undefined;
  canonicalSaveId: string | undefined;
  migrationVersion: string | undefined;
  keys: string;
  json: string;
}

const slotJsonCache = new Map<string, SlotJsonCacheEntry>();

/** 丢掉某槽的序列化缓存（原地改动该槽 state 内容后调）。 */
function dropSlotJsonCache(slotId: string): void {
  slotJsonCache.delete(slotId);
}

export interface SavesPayloadResult {
  /** 整份文档：{ envelope, slots, activeId }（信封见 saveEnvelope.ts）。 */
  json: string;
  /** 本次重新序列化的槽 id（变脏的槽）。 */
  serializedSlotIds: string[];
  /** 本次复用缓存 JSON 的槽 id（未变的槽）。 */
  reusedSlotIds: string[];
}

let lastPayloadStats: SavesPayloadResult | null = null;
/** 最近一次 payload 构建的统计（诊断/测试用）：哪些槽重新序列化、哪些复用了缓存。 */
export function getLastPayloadStats(): SavesPayloadResult | null {
  return lastPayloadStats;
}

/**
 * 增量构建存档文档：只序列化变脏的槽，未变槽复用上次的 JSON。
 * 缓存有效的条件（缺一不可）：槽对象字段（name/savedAt/信封字段/键集合）与缓存快照一致，
 * 且 state 引用一致。原地改动 state 内容的入口（saveState/loadState/种子回填）会丢缓存，
 * 其余入口只替换 state 引用或改槽字段，都会被这组检查抓住。
 * 返回的 json 与 JSON.stringify({ envelope, slots, activeId }) 逐字相同（等价性测试锁定）。
 */
export function buildSavesPayload(data: SavesData): SavesPayloadResult {
  const serializedSlotIds: string[] = [];
  const reusedSlotIds: string[] = [];
  const parts: string[] = [];
  const liveIds = new Set<string>();
  for (const slot of data.slots) {
    liveIds.add(slot.id);
    const entry = slotJsonCache.get(slot.id);
    let json: string | null = null;
    if (entry
      && slot.state === entry.state
      && slot.savedAt === entry.savedAt
      && slot.name === entry.name
      && slot.revision === entry.revision
      && slot.storeId === entry.storeId
      && slot.branchId === entry.branchId
      && slot.canonicalSaveId === entry.canonicalSaveId
      && slot.migrationVersion === entry.migrationVersion
      && Object.keys(slot).join('|') === entry.keys) {
      json = entry.json;
    }
    if (json === null) {
      json = JSON.stringify(slot);
      slotJsonCache.set(slot.id, {
        state: slot.state, savedAt: slot.savedAt, name: slot.name,
        revision: slot.revision, storeId: slot.storeId, branchId: slot.branchId,
        canonicalSaveId: slot.canonicalSaveId, migrationVersion: slot.migrationVersion,
        keys: Object.keys(slot).join('|'), json,
      });
      serializedSlotIds.push(slot.id);
    } else {
      reusedSlotIds.push(slot.id);
    }
    parts.push(json);
  }
  // 删掉已不在槽列表里的缓存条目（删槽后不留垃圾引用）。
  for (const id of [...slotJsonCache.keys()]) if (!liveIds.has(id)) slotJsonCache.delete(id);
  // U05-FAST 信封自描述：文档盖 { envelope, slots, activeId }，envelope 为
  // 兄弟键——旧代码读新档仍拿得到 slots/activeId；无信封旧档读入判 legacy，
  // 下一次落盘经此自动盖当前信封（迁移升级点，见 applySavesJson）。
  const envelope = currentSaveEnvelope(data.slots, data.activeId ?? null);
  const result: SavesPayloadResult = {
    json: '{"envelope":' + JSON.stringify(envelope) + ',"slots":[' + parts.join(',') + ']'
      + (data.activeId === undefined ? '' : ',"activeId":' + JSON.stringify(data.activeId)) + '}',
    serializedSlotIds,
    reusedSlotIds,
  };
  lastPayloadStats = result;
  return result;
}

/**
 * 仅测试用：复位存档模块级状态（损坏保护态、后端、盘头快照、内存槽、写盘警告）。
 * 生产永不调用：浏览器每次加载页面模块状态本来就是新的；Bun 全量测试是同一进程
 * 按字母序跑几百个文件，损坏保护态（savesCorrupt）一旦置位永不复位，会把之后所有
 * 文件的 persistSaves() 全拦住——C1-W1 的 W1-12/15/16 就是这么翻的（见
 * tests/migrationC1W1.test.ts 头注释）。与 saveIdb.ts 的 setV2BackendForTests
 * 同一类测试缝：只给测试复位用，不改生产行为。
 */
export function resetSavesForTests(): void {
  savesCorrupt = false;
  corruptSavesRaw = null; corruptBackupPersisted = false; corruptReason = 'corrupt'; corruptDetail = ''; snapshotSalvage = null;
  scopedEditInFlight = false;
  saveWriteBlock = null;
  savesBackend = 'local';
  lastPersistedJson = undefined;
  lastEnqueuedJson = undefined;
  lastEnqueued = null;
  saves = { slots: [], activeId: null };
  storageWarned = false;
  storageWarning = null;
  // 槽 JSON 缓存也是模块级状态：不清会漏给后跑的文件（旧槽 id 撞上新 state 引用不同会重算，
  // 不会错，但不清会让“只写变脏槽”的断言在跨文件复用 id 时失效）。
  slotJsonCache.clear();
  lastPayloadStats = null;
  lastEnvelopeMigration = null;
  // 槽种子绑定也是模块级状态：不清会漏给后跑的文件，抽取走错槽的种子。
  clearSlotSeedBinding();
}

export function persistSaves(): boolean {
  // P1-5：损坏保护态下不写盘——原串已备份，写盘只会把空槽盖上去。
  if (savesCorrupt || saveWriteBlock || scopedEditInFlight) return false;
  const { json } = buildSavesPayload(saves);
  if (savesBackend === 'idb') {
    // IDB 写盘是异步的：先排队、立即返回“已排队”，落袋与否由 flushSaves() 或 saveTurnCandidate 确认。
    void enqueueSavesJson(json);
    return true;
  }
  // 不跳过无变化的写盘：4a 契约（tests/saveAcceptance.test.ts）要求 persistSaves
  // 每次都真实尝试写盘、写失败必须返回 false 让调用方知道。跳过写盘会把配额
  // 失败藏起来（内容没变时返回 true，调用方以为后端还活着）。省写盘的活只
  // 放在 IDB 事务内的 writeSavesJsonIfChanged（先读后写、读得到才跳过）。
  const ok = store.set(KEY.saves, json);
  if (ok) lastPersistedJson = json;
  else storageWarn();
  return ok;
}

export function activeSlot(): SaveSlot | null {
  return saves.slots.find(x => x.id === saves.activeId) || saves.slots[0] || null;
}

export function getSaves(): SavesData { return saves; }

/**
 * 只读快照（策略 A-8 的 W1 落点）：深拷贝，与内存态脱钩，改它不影响持久状态。
 * getSaves() 本体仍返回活引用——SavesPage.vue 用 reactive(getSaves()) 绑界面、
 * saveIo 的回滚直接改 saves.slots，整段改只读要动 W2d 的文件（不在本波划界），
 * 故 W1 只加新 API、不改本体；新代码（迁移/execute）一律读快照，不拿活引用。
 */
export function getSavesSnapshot(): SavesData {
  return safeClone(saves);
}

/**
 * 读盘上原始槽 JSON（迁移 M0 用）：读档时 migrateState 已清过内存态，
 * 直接拿内存态算指纹会漏掉已被隔离的坏条目，所以指纹与备份都以盘上原文为准。
 * 读不到返回 null（调用方退回内存态序列化，并记一笔）。
 */
export async function getRawSlotJson(slotId: string): Promise<string | null> {
  let json: string | null | undefined;
  if (savesBackend === 'idb') {
    try { json = await readSavesJson(); } catch { return null; }
  } else {
    json = lastPersistedJson ?? store.get(KEY.saves);
  }
  if (!json) return null;
  const parsed = safeParse<SavesData>(json, null);
  const slot = parsed?.slots?.find(s => s.id === slotId);
  return slot ? JSON.stringify(slot) : null;
}

/** 把一份存档 JSON 读进内存（纯同步；json 为 null 时走旧单档迁移或建空槽）。
    返回旧单档是否被迁入、以及那次落盘调用是否成功；旧单档键 KEY.save 由调用方在确认落袋后删。
    P1-5：区分三态——null（真没有）、可解析（正常）、不可解析的字符串（损坏，进保护态）。 */
function applySavesJson(json: string | null): { legacy: boolean; persisted: boolean; corrupt?: boolean } {
  // 读进来的槽是全新对象，旧的槽 JSON 缓存全部作废。
  slotJsonCache.clear();
  lastPayloadStats = null;
  const s = safeParse<SavesData>(json, null);
  // 信封门：未来版本（newer）/信封损坏（invalid）不硬读、不覆盖——落入下方
  // 损坏保护态保留原串；legacy（无信封旧档）迁移读入，见下。
  const inspection = s ? inspectSaveEnvelope(s) : null;
  const slotsValid = !!s && Array.isArray(s.slots) && s.slots.length > 0
    && s.slots.every(slot => !!slot && typeof slot === 'object'
      && typeof slot.id === 'string' && !!slot.id
      && typeof slot.name === 'string'
      && (slot.state === null || (!!slot.state && typeof slot.state === 'object' && !Array.isArray(slot.state)))
      && (slot.savedAt === undefined || typeof slot.savedAt === 'string'))
    && new Set(s.slots.map(slot => slot.id)).size === s.slots.length;
  if (s && slotsValid
    && inspection && (inspection.kind === 'current' || inspection.kind === 'legacy')) {
    saves.slots = s.slots;
    saves.activeId = s.slots.find(slot => slot.id === s.activeId)?.id ?? s.slots[0].id;
    // 深层形状修复对全部槽一律跑（不只 legacy、不只活动槽）：信封 checksum
    // 只盖元数据，深层字段坏了照样能过信封；非活动槽不修，切槽/persist 时才爆。
    // 修复抛错不许拖死启动——落入下方保护态保留原文（json 非空时）。
    try {
      const quarantined: QuarantinedRecord[] = [];
      for (const slot of saves.slots) {
        if (slot.state && typeof slot.state === 'object') {
          quarantined.push(...migrateStateDetailed(slot.state).quarantined);
        }
      }
      if (inspection.kind === 'legacy') {
        // 信封迁移 0→1：历史授权字段全剥除（旧授权全过期），坏条目隔离留痕；
        // 有隔离时先把迁移前原文另存，清洗结果下一次落盘覆盖前原文可查。
        let backupPersisted = true;
        if (quarantined.length && json !== null) backupPersisted = store.set(PRE_MIGRATION_SAVES_KEY, json);
        lastEnvelopeMigration = {
          from: 'legacy', detail: inspection.detail,
          strippedAuthority: quarantined.filter(q => q.kind === 'historical-authority').length,
          quarantined, backupPersisted,
        };
      } else if (quarantined.length) {
        // current 档深层修复同样留痕：原文另存 + 报告可查，不静默改写。
        let backupPersisted = true;
        if (json !== null) backupPersisted = store.set(PRE_MIGRATION_SAVES_KEY, json);
        lastEnvelopeMigration = {
          from: 'legacy', detail: '当前信封档深层形状修复',
          strippedAuthority: quarantined.filter(q => q.kind === 'historical-authority').length,
          quarantined, backupPersisted,
        };
      }
    } catch {
      if (json === null) throw new Error('存档深层修复失败');
      savesCorrupt = true; corruptReason = 'corrupt'; corruptDetail = '存档深层结构损坏，修复时失败';
      corruptSavesRaw = json;
      corruptBackupPersisted = store.set(CORRUPT_SAVES_KEY, json);
      saves.slots = [{ id: secureToken('s'), name: '存档一', state: null, savedAt: new Date().toISOString() }];
      saves.activeId = saves.slots[0].id;
      activateSlotSeed(saves.slots[0]);
      return { legacy: false, persisted: false, corrupt: true };
    }
    // C2-W2：读盘即回填各槽缺失的种子（只填内存，不写盘），再激活当前槽的种子。
    for (const slot of saves.slots) if (slot.state) backfillStateSeed(slot.state, slot.id);
    const active = activeSlot();
    if (active) activateSlotSeed(active);
    return { legacy: false, persisted: true };
  }
  // P1-5：json 是字符串但解析失败/结构不对 = 存档损坏（不是“本来就没有”）——
  // 保留原串备份、进只读保护，不写盘、不覆盖；内存里只放一个空槽让界面能跑。
  if (json !== null) {
    savesCorrupt = true;
    corruptReason = inspection?.kind === 'newer' ? 'newer'
      : inspection?.kind === 'invalid' ? 'invalid-envelope' : 'corrupt';
    corruptDetail = inspection && inspection.kind !== 'current' ? inspection.detail : '存档结构不合法';
    corruptSavesRaw = json;
    corruptBackupPersisted = store.set(CORRUPT_SAVES_KEY, json);
    saves.slots = [{
      id: secureToken('s'),
      name: '存档一', state: null,
      savedAt: new Date().toISOString(),
    }];
    saves.activeId = saves.slots[0].id;
    activateSlotSeed(saves.slots[0]);
    return { legacy: false, persisted: false, corrupt: true };
  }
  const legacy = safeParse<GameState>(store.get(KEY.save), null);
  const ok = !!(legacy && (legacy as GameState).stats && Array.isArray((legacy as GameState).messages));
  const slot: SaveSlot = {
    id: secureToken('s'),
    name: '存档一', state: ok ? legacy : null,
    savedAt: (legacy && (legacy as GameState).updatedAt) || new Date().toISOString(),
  };
  saves.slots = [slot];
  saves.activeId = slot.id;
  activateSlotSeed(slot);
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
 * S01-A: IndexedDB is the only writable browser save backend after boot.
 * Legacy localStorage is a migration source, never a silent failover.
 * If IDB is unavailable, expose local data read-only for rescue.
 */

/** 原生槽入册：有 state 但没有 v2 slots 记录的槽，启动时逐个补迁
 * （人物登记/结算门才有基线，不再恒失败）。失败只记警告不拦启动；
 * 空槽（state=null）等首次保存由裸 CAS 同步入册。 */
export async function enrollMissingSlotRecords(): Promise<number> {
  if (savesBackend !== 'idb' || savesCorrupt || saveWriteBlock) return 0;
  let enrolled = 0;
  try {
    const { migrateSlotFromMemory, readV2SlotRecord } = await import('./migration/migrateSlot');
    for (const slot of [...saves.slots]) {
      if (!slot.state) continue;
      const existing = await readV2SlotRecord(slot.id).catch(() => undefined);
      if (existing) continue;
      const result = await migrateSlotFromMemory(slot.id).catch(() => null);
      if (result && (result.status === 'committed' || result.status === 'duplicate')) enrolled++;
    }
  } catch { /* 入册失败不拦启动，裸 CAS 同步仍会兜底入册 */ }
  return enrolled;
}

export async function bootSaves(): Promise<void> {
  savesBackend = 'idb';
  const rescue = () => {
    blockSaveWrites('unavailable');
    // Do not delete local keys, write an empty save or claim this is current.
    applySavesJson(store.get(KEY.saves));
  };
  if (!idbSupported()) { rescue(); return; }
  try {
    const idbJson = await readVerifiedSavesJson();
    lastPersistedJson = idbJson;
    if (idbJson === null) {
      // root 没了但槽记录还在：不是空盘，进抢救保护，不许建新档盖掉残存。
      const salvage = await readSnapshotSalvage().catch(() => null);
      if (salvage && (salvage.rootRaw !== undefined || salvage.records.size > 0)) {
        enterSalvageProtection(salvage);
        return;
      }
    }
    if (idbJson !== null) {
      applySavesJson(idbJson);
      await enrollMissingSlotRecords();
      return;
    }
    const localJson = store.get(KEY.saves);
    if (localJson !== null) {
      // Validate/load first; corrupt or future envelopes must never be copied.
      const r = applySavesJson(localJson);
      if (r.corrupt) return;
      if (!(await compareAndSwapSavesJson(null, localJson))) {
        // Another boot won. Preserve the legacy source and use the real head.
        const winner = await readVerifiedSavesJson();
        if (winner === null) { blockSaveWrites('conflict'); return; }
        lastPersistedJson = winner;
        applySavesJson(winner);
        return;
      }
      lastPersistedJson = localJson;
      // Migration is confirmed. If the old key changed, preserve it.
      if (store.get(KEY.saves) === localJson) store.del(KEY.saves);
      await enrollMissingSlotRecords();
      return;
    }
    const r = applySavesJson(null);
    if (!(await flushSaves())) return;
    if (r.legacy) store.del(KEY.save);
  } catch {
    // 严格读失败先抢救：逐槽重构 + 残存导出，进保护态停写；
    // 抢救也读不出（IDB 不可用等）才走 local 只读救援。
    const salvage = await readSnapshotSalvage().catch(() => null);
    if (salvage && (salvage.rootRaw !== undefined || salvage.records.size > 0)) {
      enterSalvageProtection(salvage);
      return;
    }
    rescue();
  }
}

/**
 * 旧档形状迁移 + 坏条目隔离（A-9，翻转前置）：
 * 形状兜底（缺字段补空）保留；坏条目不再静默丢弃，改记进 quarantined 返回，
 * 由迁移模块写进持久化迁移报告（策略 §1.4 底线）。原位修改 s 并返回它。
 * migrateState 是旧读路径的兼容壳：行为与改前一致（只做形状修复），隔离明细要走本函数。
 */
export function migrateStateDetailed(s: GameState): { state: GameState; quarantined: QuarantinedRecord[]; mindFlags?: string[] } {
  const quarantined: QuarantinedRecord[] = [];
  const quarantine = (kind: string, position: string[], reason: string, raw: unknown) => {
    quarantined.push({ kind, position, reason, raw });
  };

  /* —— 深层形状修复（load 与 import 共用）：信封 checksum 只盖元数据，
     深层字段坏了必须在这里接住，不许拖到启动/生成/切页才崩，也不许
     loadState 返 null 后被新档顶替覆盖。坏条目逐条隔离留痕，好内容保留。 */
  const plain = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  const raw = s as unknown as Record<string, unknown>;
  if (raw.chat !== true && (typeof raw.genre !== 'string' || !raw.genre)) raw.genre = 'xianxia';
  if (raw.mechanism !== undefined && typeof raw.mechanism !== 'string') {
    quarantine('mechanism', ['mechanism'], '玩法字段类型非法，已清除', raw.mechanism);
    delete raw.mechanism;
  }
  if (raw.phase !== 'character' && raw.phase !== 'life' && raw.phase !== 'ended') {
    quarantine('phase', ['phase'], '阶段字段非法，已按角色资料推定', raw.phase ?? null);
    const ch = plain(raw.character) ? raw.character : {};
    raw.phase = typeof ch['姓名'] === 'string' && (ch['姓名'] as string).trim() ? 'life' : 'character';
  }
  if (typeof raw.ended !== 'boolean') raw.ended = raw.phase === 'ended';
  if (!finite(raw.step) || (raw.step as number) < 0) raw.step = 0;
  if (raw.updatedAt !== null && typeof raw.updatedAt !== 'string') raw.updatedAt = null;
  if (!plain(raw.stats)) {
    if (raw.stats !== undefined) quarantine('stats', ['stats'], '五维容器损坏，已重置为空（界面按初始值回落）', raw.stats);
    raw.stats = {};
  } else {
    for (const k of Object.keys(raw.stats)) {
      if (!finite(raw.stats[k])) {
        quarantine('stats', ['stats', k], '五维数值非法（含 Infinity），已隔离', raw.stats[k] ?? null);
        delete raw.stats[k];
      }
    }
  }
  if (!plain(raw.character)) {
    if (raw.character !== undefined) quarantine('character', ['character'], '角色资料容器损坏，已重置为空', raw.character);
    raw.character = {};
  }
  if (Array.isArray(raw.messages)) {
    const kept: unknown[] = [];
    const removed = new Set<number>();
    raw.messages.forEach((m, i) => {
      if (!plain(m) || (m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') {
        quarantine('message', ['messages', String(i)], '消息条目形状非法，已隔离', m ?? null);
        removed.add(i);
        return;
      }
      if (m.images !== undefined && !(Array.isArray(m.images) && m.images.every(x => typeof x === 'string'))) delete m.images;
      if (m.image !== undefined && typeof m.image !== 'string') delete m.image;
      kept.push(m);
    });
    raw.messages = kept;
    if (removed.size) remapAfterMessageRemoval(raw as unknown as GameState, removed);
  }
  if (Array.isArray(raw.decisions)) {
    const kept: unknown[] = [];
    raw.decisions.forEach((d, i) => {
      if (plain(d) && typeof d.type === 'string' && typeof d.text === 'string' && finite(d.at)) kept.push(d);
      else quarantine('decision', ['decisions', String(i)], '决策记录形状非法，已隔离', d ?? null);
    });
    raw.decisions = kept;
  }
  if (raw.dash !== undefined && !plain(raw.dash)) {
    quarantine('dash', ['dash'], '行囊/人物容器损坏，已重置为空', raw.dash);
    raw.dash = { items: [], people: [] };
  }
  if (plain(raw.dash)) {
    const dash = raw.dash;
    if (Array.isArray(dash.items)) {
      const kept: unknown[] = [];
      dash.items.forEach((it, i) => {
        if (!plain(it) || typeof it.name !== 'string' || !it.name) {
          quarantine('dash-item', ['dash', 'items', String(i)], '行囊条目形状非法，已隔离', it ?? null); return;
        }
        if (!finite(it.qty)) it.qty = 1;
        if (typeof it.desc !== 'string') it.desc = '';
        if (it.price !== undefined && !(finite(it.price) && it.price >= 0)) delete it.price;
        if (it.priceCurrency !== undefined && typeof it.priceCurrency !== 'string') delete it.priceCurrency;
        kept.push(it);
      });
      dash.items = kept;
    }
    if (Array.isArray(dash.people)) {
      const kept: unknown[] = [];
      dash.people.forEach((pp, i) => {
        if (!plain(pp) || typeof pp.name !== 'string' || !pp.name) {
          quarantine('dash-person', ['dash', 'people', String(i)], '人物条目形状非法，已隔离', pp ?? null); return;
        }
        if (typeof pp.role !== 'string') pp.role = '';
        if (pp.val !== undefined && !finite(pp.val)) delete pp.val;
        if (typeof pp.note !== 'string') pp.note = '';
        kept.push(pp);
      });
      dash.people = kept;
    }
  }
  if (plain(raw.chronicle)) {
    for (const k of Object.keys(raw.chronicle)) {
      if (typeof raw.chronicle[k] !== 'string') {
        quarantine('chronicle', ['chronicle', k], '卷宗条目非文本，已隔离', raw.chronicle[k] ?? null);
        delete raw.chronicle[k];
      }
    }
  }
  if (!finite(raw.chronicleTurns)) raw.chronicleTurns = 0;
  if (raw.lastDeltas !== undefined) {
    if (!plain(raw.lastDeltas)) { quarantine('lastDeltas', ['lastDeltas'], '五维浮动容器损坏，已清除', raw.lastDeltas); delete raw.lastDeltas; }
    else for (const k of Object.keys(raw.lastDeltas)) if (!finite(raw.lastDeltas[k])) delete raw.lastDeltas[k];
  }
  if (raw.gcTurn !== undefined && !finite(raw.gcTurn)) delete raw.gcTurn;
  for (const key of ['openingDraws', 'openingRecent'] as const) {
    if (raw[key] !== undefined && !(Array.isArray(raw[key]) && (raw[key] as unknown[]).every(x => typeof x === 'string'))) {
      quarantine(key, [key], '开局底牌记录形状非法，已清除', raw[key]);
      delete raw[key];
    }
  }
  if (raw.identityDraw !== undefined && typeof raw.identityDraw !== 'string') delete raw.identityDraw;
  if (raw.worldSeed !== undefined && typeof raw.worldSeed !== 'string') delete raw.worldSeed;
  if (raw.modelPlan !== undefined) {
    if (!Array.isArray(raw.modelPlan)) {
      quarantine('modelPlan', ['modelPlan'], '打算清单容器损坏，已清除', raw.modelPlan);
      delete raw.modelPlan;
    } else {
      const kept: unknown[] = [];
      raw.modelPlan.forEach((it, i) => {
        if (plain(it) && typeof it.content === 'string' && typeof it.status === 'string') kept.push(it);
        else quarantine('modelPlan', ['modelPlan', String(i)], '打算条目形状非法，已隔离', it ?? null);
      });
      raw.modelPlan = kept;
    }
  }
  if (raw.timeline !== undefined) {
    const tl = raw.timeline;
    if (!plain(tl) || !Array.isArray(tl.memory) || !tl.memory.every(x => typeof x === 'string')
      || !finite(tl.checkpointTurn) || !finite(tl.boundary) || !finite(tl.iteration)) {
      quarantine('timeline', ['timeline'], '时间线记录形状非法，已清除（正文与状态不受影响）', tl);
      delete raw.timeline;
    }
  }
  if (raw.inspirations !== undefined) {
    const lib = raw.inspirations;
    if (!plain(lib) || !plain(lib.entries)) {
      quarantine('inspirations', ['inspirations'], '灵感库容器损坏，已清除', lib);
      delete raw.inspirations;
    } else {
      for (const k of Object.keys(lib.entries)) {
        const e = (lib.entries as Record<string, unknown>)[k];
        if (!plain(e) || typeof e.name !== 'string' || typeof e.text !== 'string'
          || typeof e.usableAt !== 'string' || (e.status !== '未用' && e.status !== '已用')) {
          quarantine('inspiration', ['inspirations', k], '灵感条目形状非法，已隔离', e ?? null);
          delete (lib.entries as Record<string, unknown>)[k];
        }
      }
    }
  }
  if (plain(raw.historySummaries)) {
    for (const k of Object.keys(raw.historySummaries)) {
      const v = raw.historySummaries[k];
      if (!plain(v)) {
        quarantine('historySummaries', ['historySummaries', k], '历史摘要条目形状非法，已隔离', v ?? null);
        delete raw.historySummaries[k];
      }
    }
  }
  if (!s.chat && s.genre === undefined) s.genre = 'xianxia';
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
  repairImportedBoundary(s);
  if (!Array.isArray((s as GameState & { loadedRules?: unknown }).loadedRules)) (s as GameState & { loadedRules?: unknown[] }).loadedRules = [];
  if (!s.dash || typeof s.dash !== 'object' || Array.isArray(s.dash)) s.dash = { items: [], people: [] };
  if (!Array.isArray(s.dash.items)) s.dash.items = [];
  if (!Array.isArray(s.dash.people)) s.dash.people = [];
  if (!Array.isArray(s.decisions)) s.decisions = [];
  if (!s.character || typeof s.character !== 'object' || Array.isArray(s.character)) s.character = {};
  // 缺字段 / null / 非对象 / 数组一律兜底成空对象：旧档与裁剪版导入档都不能留 null 哨兵，
  // 否则解析器 st.chronicle[book] = txt 与结算器 candidate.chronicle['大事记'] 会直接抛 TypeError（P0）
  if (!s.chronicle || typeof s.chronicle !== 'object' || Array.isArray(s.chronicle)) s.chronicle = {};
  if (!Number.isFinite(s.chronicleTurns)) s.chronicleTurns = 0;
  // REPORT-256：坏计数删字段不猜数，案底正文原样保留。
  if (s.caseFactsOmittedChars !== undefined
    && !(Number.isSafeInteger(s.caseFactsOmittedChars) && s.caseFactsOmittedChars > 0)) delete s.caseFactsOmittedChars;
  /* —— 修行系统字段（A02）：缺省兜底 + 损坏安全降级；只清不合法数据，不无故重置已有内容 —— */
  if (!s.ledger || typeof s.ledger !== 'object' || Array.isArray(s.ledger) || !Array.isArray(s.ledger.entries)) {
    if (s.ledger !== undefined && s.ledger !== null) quarantine('ledger', ['ledger'], '账本容器损坏，已重置为空（原容器见 raw）', s.ledger);
    s.ledger = { entries: [] };
  } else {
    // 条目级降级：剔除缺 kind(string)/amount(number) 的坏条目，隔离留档，其余原样保留
    const kept: typeof s.ledger.entries = [];
    const LEDGER_KINDS = new Set(['income', 'expense', 'debt', 'credit', 'repay', 'adjust']);
    const seenLedgerIds = new Set<string>();
    s.ledger.entries.forEach((e, i) => {
      if (!e || typeof e !== 'object' || typeof e.kind !== 'string' || !LEDGER_KINDS.has(e.kind)
        || !Number.isFinite(e.amount)) {
        quarantine('ledger', ['ledger', String(i)], '账目条目类型/金额非法（含未知 kind、Infinity），已隔离不入账', e ?? null);
      } else if (e.kind !== 'adjust' && e.amount < 0) {
        quarantine('ledger', ['ledger', String(i)], '账目金额为负数，方向应由类型表达，已隔离不入账', e);
      } else if (typeof e.id === 'string' && e.id && seenLedgerIds.has(e.id)) {
        quarantine('ledger', ['ledger', String(i)], '账目 id 重复（幂等键撞车），只保留第一条，此条已隔离', e);
      } else {
        if (typeof e.id === 'string' && e.id) seenLedgerIds.add(e.id);
        kept.push(e);
      }
    });
    s.ledger.entries = kept;
    if (s.ledger.pending !== undefined) {
      if (!Array.isArray(s.ledger.pending)) {
        quarantine('ledger-pending', ['ledger', 'pending'], '待核对账目容器不是数组，已重置为空（原容器见 raw）', s.ledger.pending);
        s.ledger.pending = [];
      } else {
        const keptPending: typeof s.ledger.pending = [];
        s.ledger.pending.forEach((e, i) => {
          if (isPendingLedgerEntry(e)) keptPending.push(e);
          else quarantine('ledger-pending', ['ledger', 'pending', String(i)], '待核对账目条目形状非法，已隔离', e ?? null);
        });
        s.ledger.pending = keptPending;
      }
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
  // C10 接线：gameTime 只做形状检查——day 是“旧记录值、可信度未确定”，
  // 不证明数值或来源可靠，绝不当已验证的世界时钟基线（第 24 模块 P1 §三）。
  // 读 day 一律走 readLegacyGameTime（带 trust 标注），不要直接拿 day 当时钟。
  if (s.gameTime !== undefined && (typeof s.gameTime !== 'object' || !s.gameTime || Array.isArray(s.gameTime))) s.gameTime = undefined;
  // EVENT-02：旧档补事件日志容器；被 ensureEventLog 剔掉的坏事件逐条隔离（引用比对，sanitize 只原地改字段不换对象）
  const rawEventLog = s.eventLog;
  const rawEvents = rawEventLog && typeof rawEventLog === 'object' && Array.isArray((rawEventLog as { events?: unknown }).events)
    ? [...((rawEventLog as { events: unknown[] }).events)] : null;
  ensureEventLog(s); // EVENT-02：旧档补事件日志容器并剔除坏条目（kind 不做枚举收紧，口径见 core/eventLog.ts）
  if (rawEvents === null) {
    if (rawEventLog !== undefined && rawEventLog !== null) quarantine('eventLog', ['eventLog'], '事件日志容器损坏，已重建空表（原容器见 raw）', rawEventLog);
  } else {
    const keptEvents = new Set<unknown>(s.eventLog?.events ?? []);
    rawEvents.forEach((e, i) => {
      if (!keptEvents.has(e)) quarantine('event', ['eventLog', String(i)], '事件记录形状非法，已隔离', e ?? null);
    });
  }
  ensureTujian(s);
  // 旧档缺省即未设置；损坏或空白备注清除，不生成默认值。
  if (s.compactionFocus !== undefined && (typeof s.compactionFocus !== 'string' || !s.compactionFocus.trim())) delete s.compactionFocus;
  // 历史摘要（v1.3.19）：坏记录整个隔离（字段损坏不影响旧档，其余轮次照常积累）
  if (s.historySummaries !== undefined && (typeof s.historySummaries !== 'object' || s.historySummaries === null || Array.isArray(s.historySummaries))) {
    quarantine('historySummaries', ['historySummaries'], '历史摘要容器损坏，已清除（原容器见 raw）', s.historySummaries);
    delete s.historySummaries;
  }
  // 版本锚点形状清洗：origin 伪造/损坏只删 origin 不删消息，
  // anchorTurnId 非 w1:turn: 格式只删锚点、旧下标认版回退仍可用。
  if (s.messageOrigin !== undefined) {
    const o = s.messageOrigin as unknown as Record<string, unknown> | null;
    if (!o || typeof o !== 'object' || typeof o.parent !== 'string' || !o.parent
      || !Number.isSafeInteger(o.index) || (o.index as number) < -1
      || ((o.index as number) === -1
        && !(typeof o.anchorTurnId === 'string'
          && /^w1:turn:[0-9a-f-]{36}$/i.test(o.anchorTurnId)))) {
      quarantine('messageOrigin', ['messageOrigin'], '版本锚点形状非法，已清除（消息保留）', s.messageOrigin ?? null);
      delete s.messageOrigin;
    } else if (o.anchorTurnId !== undefined
      && !(typeof o.anchorTurnId === 'string' && /^w1:turn:[0-9a-f-]{36}$/i.test(o.anchorTurnId))) {
      quarantine('messageOrigin', ['messageOrigin', 'anchorTurnId'], '版本锚点 turnId 非法，已清除锚点', o.anchorTurnId ?? null);
      delete o.anchorTurnId;
    }
  }
  // 未了结号回填下限先抓清洗前 raw 最大 id（将被隔离的坏条目
  // 可能带最大号，清洗后按 kept 算会复用）。
  let rawOpenItemMaxId = 0;
  if (Array.isArray(s.openItems)) {
    for (const item of s.openItems) {
      if (item && typeof item === 'object' && Number.isSafeInteger(item.id)
        && item.id > 0) rawOpenItemMaxId = Math.max(rawOpenItemMaxId, item.id);
    }
  }
  // 未了结的钩子与承诺（v1.3.25）：坏条目逐条隔离（字段损坏不影响旧档，其余条目照常记）
  if (s.openItems !== undefined) {
    if (!Array.isArray(s.openItems)) {
      quarantine('openItems', ['openItems'], '未了结事项容器不是数组，已清除（原容器见 raw）', s.openItems);
      delete s.openItems;
    } else {
      const keptItems: NonNullable<(typeof s.openItems)[number]>[] = [];
      const seenItemIds = new Set<number>();
      // 存量 [报] 立账曾把消息下标当人生轮落账：createdRound 远超当前
      // 人生轮的条目永不逾期、镜像 buriedTurn 超界被隔离、退场对账恒脏。
      // 读档钳回：先用大事记 T{turn}·[报] 行反推真实轮，对不上才钳到
      // 当前人生轮；deadline 同步平移同一差值保期限长度。钳回留痕
      // （quarantine 触发原文备份），幂等：钳后 createdRound 不再超界。
      let currentLife = 0;
      try { currentLife = lifeRoundCount(s); } catch { currentLife = 0; }
      const chronicleRows = typeof s.chronicle?.['大事记'] === 'string'
        ? s.chronicle['大事记'].split('\n') : [];
      s.openItems.forEach((item, i) => {
        const shapeOk = !!item && typeof item === 'object'
          && Number.isSafeInteger(item.id) && item.id > 0 && !seenItemIds.has(item.id)
          && (item.kind === 'hook' || item.kind === 'promise')
          && typeof item.text === 'string' && item.text.trim() !== ''
          && (item.deadlineRound === null || (Number.isSafeInteger(item.deadlineRound) && item.deadlineRound >= 0))
          && Number.isSafeInteger(item.createdRound) && item.createdRound >= 0
          && (item.status === 'open' || item.status === 'done' || item.status === 'void');
        if (!shapeOk) {
          quarantine('openItems', ['openItems', String(i)], '未了结事项条目形状非法，已隔离', item ?? null);
          return;
        }
        seenItemIds.add(item.id);
        if (item.closedRound !== undefined
          && !(Number.isSafeInteger(item.closedRound) && item.closedRound >= 0)) delete item.closedRound;
        if (currentLife > 0 && item.createdRound > currentLife) {
          const label = item.kind === 'promise' ? '承诺' : '钩子';
          const core = item.text.replace(/\s+/gu, ' ').trim().slice(0, 12);
          let repaired: number | undefined;
          for (const row of chronicleRows) {
            const m = row.match(new RegExp(`^T(\\d+)·\\[报\\] ${label}\\|(.*)$`));
            if (!m || !m[2].replace(/\s+/gu, ' ').includes(core)) continue;
            const turn = Number(m[1]);
            try {
              repaired = Math.min(currentLife,
                roundPairs(s).filter(pair => pair.assistantIndex < turn).length + 1);
            } catch { repaired = undefined; }
            break;
          }
          const target = repaired !== undefined && repaired >= 1 && repaired < item.createdRound
            ? repaired : currentLife;
          const delta = item.createdRound - target;
          quarantine('openItems-round-clamp', ['openItems', String(i)],
            `未了结事项立账轮 ${item.createdRound} 超当前人生轮 ${currentLife}（旧下标尺度），已钳回 ${target}，期限同步平移`,
            { ...item });
          item.createdRound = target;
          if (item.deadlineRound !== null) {
            item.deadlineRound = Math.max(target, item.deadlineRound - delta);
          }
        }
        keptItems.push(item);
      });
      s.openItems = keptItems;
    }
  }
  // openItemsNextId 回填/修复 + 终态帽存量裁剪：旧档无计数器时
  // 下限取四源最大值+1（raw 条目/账本 hook 镜像号/大事记 [报]
  // 兑现作废行/历史摘要 #N 标记），清副本删掉的最大号尽量不复用；
  // 坏计数器不删字段退回 max+1，隔离留痕后修复到下限。
  {
    let floor = rawOpenItemMaxId;
    const promises = (s.mind as { promises?: unknown } | undefined)?.promises;
    if (Array.isArray(promises)) {
      for (const entry of promises) {
        const m = entry && typeof entry === 'object'
          && typeof (entry as { id?: unknown }).id === 'string'
          ? /^hook#(\d+)$/.exec((entry as { id: string }).id) : null;
        if (m) floor = Math.max(floor, Number(m[1]));
      }
    }
    const chronicleText = typeof s.chronicle?.['大事记'] === 'string'
      ? s.chronicle['大事记'] : '';
    for (const m of chronicleText.matchAll(/\[报\] (?:兑现|作废)\|(?:承诺|钩子)#(\d+)/g))
      floor = Math.max(floor, Number(m[1]));
    if (s.historySummaries && typeof s.historySummaries === 'object') {
      for (const summary of Object.values(s.historySummaries)) {
        for (const field of [summary?.promise, summary?.hook]) {
          if (typeof field !== 'string') continue;
          for (const m of field.matchAll(/[#＃](\d+)\s*已(?:兑现|还|放弃|失效|作废)/g))
            floor = Math.max(floor, Number(m[1]));
        }
      }
    }
    const persisted = s.openItemsNextId;
    const persistedOk = Number.isSafeInteger(persisted)
      && (persisted as number) > 0 && (persisted as number) <= OPEN_ITEM_ID_MAX;
    if (persisted !== undefined && !persistedOk) {
      quarantine('openItemsNextId', ['openItemsNextId'],
        '未了结号计数器形状非法，已修复到回填下限（不退回 max+1 复用）',
        persisted ?? null);
    }
    const nextId = Math.max(persistedOk ? persisted as number : 1, floor + 1);
    if (nextId > 1 || persisted !== undefined) s.openItemsNextId = nextId;
    if (s.openItemsEvicted !== undefined
      && !(Number.isSafeInteger(s.openItemsEvicted)
        && (s.openItemsEvicted as number) > 0)) {
      if (s.openItemsEvicted !== 0) {
        quarantine('openItemsEvicted', ['openItemsEvicted'],
          '终态淘汰计数形状非法，已清除该计数', s.openItemsEvicted ?? null);
      }
      delete s.openItemsEvicted;
    }
    if (Array.isArray(s.openItems)) trimTerminalOpenItems(s);
  }
  // 抵押登记（102 货物交割 P0）：坏条目逐条隔离；旧档无此字段，按空处理，不补空数组。
  if (s.pledges !== undefined) {
    if (!Array.isArray(s.pledges)) {
      quarantine('pledges', ['pledges'], '抵押登记容器不是数组，已清除（原容器见 raw）', s.pledges);
      delete s.pledges;
    } else {
      const keptPledges: NonNullable<(typeof s.pledges)[number]>[] = [];
      s.pledges.forEach((p, i) => {
        if (!!p && typeof p === 'object' && typeof p.id === 'string' && p.id !== ''
          && typeof p.item === 'string' && p.item.trim() !== '' && Number.isSafeInteger(p.qty) && p.qty > 0
          && typeof p.party === 'string' && p.party.trim() !== ''
          && Number.isSafeInteger(p.amount) && p.amount >= 0 && typeof p.currency === 'string' && p.currency !== ''
          && Number.isSafeInteger(p.turn) && p.turn >= 0
          && Number.isSafeInteger(p.releasedQty) && p.releasedQty >= 0 && p.releasedQty <= p.qty
          && Array.isArray(p.redeemIds) && p.redeemIds.every(id => typeof id === 'string')) keptPledges.push(p);
        else quarantine('pledges', ['pledges', String(i)], '抵押登记条目形状非法，已隔离', p ?? null);
      });
      s.pledges = keptPledges;
    }
  }
  // 推断标注出处账：坏条目逐条隔离、重复 id 只留第一条、参数
  // 再脱敏限额（导入夹带凭证形文本不落盘）；超帽淘汰最旧计 omitted。
  if (s.inferenceAnnotations !== undefined) {
    if (!Array.isArray(s.inferenceAnnotations)) {
      quarantine('inferenceAnnotations', ['inferenceAnnotations'],
        '推断标注容器不是数组，已清除',
        scrubAnnotationText(JSON.stringify(s.inferenceAnnotations) ?? '').text.slice(0, 500));
      delete s.inferenceAnnotations;
    } else {
      const kept: NonNullable<GameState['inferenceAnnotations']> = [];
      const seenAnn = new Set<string>();
      s.inferenceAnnotations.forEach((rawAnn, i) => {
        const ann = normalizeInferenceAnnotation(rawAnn);
        if (!ann || seenAnn.has(ann.id)) {
          quarantine('inferenceAnnotations', ['inferenceAnnotations', String(i)],
            '推断标注条目形状非法或 id 重复，已隔离',
            scrubAnnotationText(JSON.stringify(rawAnn ?? null) ?? '').text.slice(0, 500));
          return;
        }
        seenAnn.add(ann.id);
        kept.push(ann);
      });
      if (kept.length > MAX_INFERENCE_ANNOTATIONS) {
        const evicted = kept.length - MAX_INFERENCE_ANNOTATIONS;
        kept.splice(0, evicted);
        s.inferenceAnnotationsOmitted =
          (Number.isSafeInteger(s.inferenceAnnotationsOmitted)
            && (s.inferenceAnnotationsOmitted as number) > 0
            ? s.inferenceAnnotationsOmitted as number : 0) + evicted;
      }
      if (kept.length) s.inferenceAnnotations = kept;
      else delete s.inferenceAnnotations;
    }
  }
  if (s.inferenceAnnotationsOmitted !== undefined
    && !(Number.isSafeInteger(s.inferenceAnnotationsOmitted)
      && (s.inferenceAnnotationsOmitted as number) > 0)) {
    if (s.inferenceAnnotationsOmitted !== 0) {
      quarantine('inferenceAnnotationsOmitted', ['inferenceAnnotationsOmitted'],
        '推断标注淘汰计数形状非法，已清除该计数',
        s.inferenceAnnotationsOmitted ?? null);
    }
    delete s.inferenceAnnotationsOmitted;
  }
  // MIND-01：mind/scene 形状校验。旧档无此两字段零迁移、零新增键；
  // 坏字段/坏条目只隔离该部分进 quarantine，不整档拒、不静默丢；
  // 未知 bundle version 隔离不读。语义见 core/mind/migrate.ts。
  const mindFlags = applyMindSceneMigration(s, quarantine);
  // U05-FAST 迁移：历史回执不复活权限。读档/导入共用此路——剥除消息与回执里
  // 夹带的授权字段、隔离形状非法的回执条目；原文逐字保留，隔离明细不静默丢弃。
  const legacy = sanitizeHistoricalMessages(s);
  quarantined.push(...legacy.quarantined);
  return mindFlags.length ? { state: s, quarantined, mindFlags } : { state: s, quarantined };
}

/** 旧读路径兼容壳：行为与改前一致（只做形状修复）；隔离明细要走 migrateStateDetailed。 */
export function migrateState(s: GameState): GameState {
  return migrateStateDetailed(s).state;
}

export function loadState(): GameState | null {
  const slot = activeSlot();
  const s = slot?.state;
  if (!s || !s.stats || !Array.isArray(s.messages)) return null;
  if (slot) activateSlotSeed(slot);
  const migrated = migrateState(s);
  // migrateState 原地补字段：缓存里的旧 JSON 已过期，丢掉，下一轮保存时重算。
  if (slot) dropSlotJsonCache(slot.id);
  return migrated;
}

export function saveState(state: GameState) {
  if (scopedEditInFlight) return false;
  const slot = activeSlot();
  if (state && slot) {
    ensureStateSeed(state, slot.id);
    slot.state = state;
    slot.savedAt = state.updatedAt || new Date().toISOString();
    // 同对象重存是常态（待核对关闭、工具写态、设置页保存都是原地改完再调
    // saveState）：引用没变不代表内容没变，先丢缓存，强制重序列化该槽。
    dropSlotJsonCache(slot.id);
    return persistSaves();
  }
  return false;
}

/** Actual receipt for a state write; callers must await it before claiming success. */
export async function saveStateConfirmed(state: GameState): Promise<boolean> {
  if (!saveState(state)) return false;
  return flushSaves();
}

function readDiskHead() {
  // local 后端：直接读 localStorage（与改前一致，测试也靠它）；IDB 后端：读上一次成功写盘的快照。
  if (savesBackend === 'idb') return lastPersistedJson;
  try { return localStorage.getItem(KEY.saves); } catch { return undefined; }
}

/* perf：baseline 指纹——只做快速否决，不替代精确比对。指纹字段全是
   baseline JSON 的确定函数，指纹不同 ⇒ 内容必不同，可免全量 stringify；
   指纹相同仍走整串比对（原地改深层字段必须被抓，见 s01_scoped_record
   的 intervening-edit 用例），不拿哈希信任换正确性。 */
function stateFingerprint(state: GameState, baselineLength: number) {
  const tail = state.messages?.at(-1);
  return {
    len: baselineLength,
    messages: state.messages?.length ?? -1,
    decisions: state.decisions?.length ?? -1,
    updatedAt: state.updatedAt,
    tailRole: tail?.role,
    tailLen: typeof tail?.content === 'string' ? tail.content.length : -1,
    ledger: state.ledger?.entries?.length ?? -1,
  };
}
type StateFingerprint = ReturnType<typeof stateFingerprint>;
function fingerprintDiffers(fp: StateFingerprint, state: GameState): boolean {
  const tail = state.messages?.at(-1);
  return fp.messages !== (state.messages?.length ?? -1)
    || fp.decisions !== (state.decisions?.length ?? -1)
    || fp.updatedAt !== state.updatedAt
    || fp.tailRole !== tail?.role
    || fp.tailLen !== (typeof tail?.content === 'string' ? tail.content.length : -1)
    || fp.ledger !== (state.ledger?.entries?.length ?? -1);
}
/** obj 与 head.baseline 是否逐字相同：指纹先否决，相同再整串确认。 */
function baselineEquals(head: { baseline: string; fingerprint: StateFingerprint; state: GameState }, obj: GameState): boolean {
  if (obj === head.state && fingerprintDiffers(head.fingerprint, obj)) return false;
  return JSON.stringify(obj) === head.baseline;
}

/* perf：用刚算好的 baseline 拼接播种槽 JSON 缓存，buildSavesPayload
   不再把同一份 state 第二次全量 stringify。哨兵探针只序列化槽的其余
   小字段；哨兵不唯一/无 state 键就放弃播种，走原路径。拼接结果与
   JSON.stringify(slot) 逐字相同（键序不变、state 段即 baseline）。 */
function seedSlotJsonCache(slot: SaveSlot, stateJson: string): void {
  const sentinel = '__wanshi_state_json_sentinel_9f3c__';
  const probe = JSON.stringify({ ...slot, state: sentinel });
  const needle = '"state":' + JSON.stringify(sentinel);
  const at = probe.indexOf(needle);
  if (at < 0 || probe.indexOf(needle, at + 1) >= 0) return;
  slotJsonCache.set(slot.id, {
    state: slot.state, savedAt: slot.savedAt, name: slot.name,
    revision: slot.revision, storeId: slot.storeId, branchId: slot.branchId,
    canonicalSaveId: slot.canonicalSaveId, migrationVersion: slot.migrationVersion,
    keys: Object.keys(slot).join('|'),
    json: probe.slice(0, at) + '"state":' + stateJson + probe.slice(at + needle.length),
  });
}

export function captureTurnHead(state: GameState) {
  const slot = activeSlot();
  if (savesCorrupt || saveWriteBlock || !slot || saves.activeId !== slot.id) return null;
  const baseline = JSON.stringify(state);
  if (slot.state === state) seedSlotJsonCache(slot, baseline);
  const queuedJson = savesBackend === 'idb' && lastEnqueuedJson === buildSavesPayload(saves).json ? lastEnqueuedJson : undefined;
  return { slot, state, slotState: slot.state, savedAt: slot.savedAt, baseline, fingerprint: stateFingerprint(state, baseline.length), disk: readDiskHead(), queuedJson, queuedWrite: queuedJson ? lastEnqueued : null };
}

export type TurnHead = NonNullable<ReturnType<typeof captureTurnHead>>;

export function turnHeadMatches(head: TurnHead, state: GameState, purpose?: 'stop' | 'save-retry') {
  // save-retry：写盘失败封写后判「还是不是同一盘头」不能被封写本身
  // 否决，否则保存失败会被误报成存档已变化、重试入口永远不出现。
  return !savesCorrupt && (purpose === 'save-retry' || !saveWriteBlock) && state === head.state && saves.activeId === head.slot.id && activeSlot() === head.slot
    && head.slot.state === head.slotState && head.slot.savedAt === head.savedAt
    && (purpose === 'stop'
      ? JSON.stringify(stopSnapshot(state)) === head.baseline
      : baselineEquals(head, state))
    && (readDiskHead() === head.disk || (head.queuedJson !== undefined && readDiskHead() === head.queuedJson));
}

export async function saveTurnCandidate(head: TurnHead, current: GameState, candidate: GameState): Promise<'saved' | 'conflict' | 'failed'> {
  // 保存重试对盘：上次写盘抛错进 unavailable 封写后，只许同一候选
  // 先读真盘头再决定——盘上已是候选快照 = 上次其实落了，认保存；
  // 盘上仍是预期旧头 = 上次没落，解封后原样重写同一候选（含暂存
  // 结算/登记/发布守卫，同事务）；盘上是别的版本 = 真冲突，继续封写。
  // conflict/detached 不走这里，不拿重试盖另一标签页的新档。
  if (saveWriteBlock === 'unavailable' && savesBackend === 'idb'
      && !scopedEditInFlight && current !== candidate
      && current === head.state && saves.activeId === head.slot.id
      && activeSlot() === head.slot && head.slot.state === head.slotState
      && head.slot.savedAt === head.savedAt && baselineEquals(head, current)
      && head.disk !== undefined) {
    await writeTail;
    ensureStateSeed(candidate, head.slot.id);
    const savedAt = candidate.updatedAt || head.savedAt;
    const slots = saves.slots.map(slot => slot === head.slot ? { ...slot, state: candidate, savedAt } : slot);
    const { json } = buildSavesPayload({ slots, activeId: head.slot.id });
    let disk: string | null;
    try { disk = await readVerifiedSavesJson(); } catch { return 'failed'; }
    if (disk === json) {
      lastPersistedJson = json;
      saveWriteBlock = null; storageWarning = null;
      head.slot.state = candidate; head.slot.savedAt = savedAt;
      return 'saved';
    }
    if (disk !== lastPersistedJson) return 'conflict';
    saveWriteBlock = null; storageWarning = null;
    // 解封后落回下方正常路径重写；head.disk 与 lastPersistedJson
    // 同为预期旧头，turnHeadMatches 照常把关。
  }
  if (scopedEditInFlight || !turnHeadMatches(head, current) || current === candidate) return 'conflict';
  // perf：无排队写盘就没有 await 间隙，第二次全量比对是纯重复，只在真等过才复查。
  if (head.queuedWrite) {
    if (!(await head.queuedWrite)) return 'failed';
    if (scopedEditInFlight || !turnHeadMatches(head, current)) return 'conflict';
  }
  if (head.disk === undefined) return 'failed';
  // C2-W2：候选态缺种子时按槽号回填（已有值保留），回填值随本轮一起落盘。
  ensureStateSeed(candidate, head.slot.id);
  const savedAt = candidate.updatedAt || new Date().toISOString();
  const slots = saves.slots.map(slot => slot === head.slot ? { ...slot, state: candidate, savedAt } : slot);
  const { json } = buildSavesPayload({ slots, activeId: head.slot.id });
  if (savesBackend === 'idb') {
    // 先改内存再排队写盘：这样排队期间再有写盘，写的是含本轮的新状态，不会把旧状态盖回来；
    // 写盘失败则回滚内存，内存与盘上保持一致。
    const prevState = head.slot.state;
    const prevSavedAt = head.slot.savedAt;
    head.slot.state = candidate;
    head.slot.savedAt = savedAt;
    if (!(await enqueueSavesJson(json, { state: candidate, slotId: head.slot.id, branchId: head.slot.branchId }))) {
      head.slot.state = prevState;
      head.slot.savedAt = prevSavedAt;
      return saveWriteBlock === 'conflict' ? 'conflict' : 'failed';
    }
    return 'saved';
  }
  // Local compatibility is only for non-browser test callers. A history-bearing
  // turn cannot claim atomic persistence without IndexedDB.
  if (hasStagedTurn(candidate)) return 'failed';
  const pending = peekPendingHistory(candidate);
  if (pending && (pending.drafts.length || pending.spans.length)) return 'failed';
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

function captureSlotGuard() {
  const slotList = saves.slots.slice();
  const slotMetadata = slotList.map(slot => ({ id: slot.id, name: slot.name, state: slot.state, savedAt: slot.savedAt,
    branchId: slot.branchId, revision: slot.revision, canonicalSaveId: slot.canonicalSaveId, storeId: slot.storeId }));
  return () => saves.slots.length === slotList.length && saves.slots.every((slot, i) => {
    const m = slotMetadata[i]!;
    return slot === slotList[i] && slot.id === m.id && slot.name === m.name && slot.state === m.state && slot.savedAt === m.savedAt &&
      slot.branchId === m.branchId && slot.revision === m.revision && slot.canonicalSaveId === m.canonicalSaveId && slot.storeId === m.storeId;
  });
}

/** A new import must not become current while a separate disk write can still fail. */
export async function commitImportedSlot(slot: SaveSlot, archive: Batch): Promise<ScopedEditResult> {
  if (scopedEditInFlight) return 'busy';
  if (savesBackend !== 'idb' || savesCorrupt || saveWriteBlock) return 'failed';
  const payload = archive.commands[0]?.payload as { state?: GameState; slotName?: string } | undefined;
  if (!slot.state || slot.id !== archive.slotId || slot.name !== payload?.slotName || slot.state !== payload.state ||
      saves.slots.some(s => s.id === slot.id || s.name === slot.name)) return 'conflict';
  const previous = saves.activeId, slotsStillCurrent = captureSlotGuard();
  scopedEditInFlight = true;
  let committed = false;
  try {
    await writeTail;
    if (previous !== saves.activeId || !slotsStillCurrent()) return 'conflict';
    const { json } = buildSavesPayload({ slots: [...saves.slots, slot], activeId: slot.id });
    committed = await enqueueSavesJson(json, { archive, savedAt: slot.savedAt });
    if (!committed) return 'failed';
    if (previous !== saves.activeId || !slotsStillCurrent()) {
      blockSaveWrites('detached'); return 'detached';
    }
    saves.slots.push(slot);
    saves.activeId = slot.id;
    // 导入档种子立即绑定，避免窗口内抽取用上一槽/派生种子。
    activateSlotSeed(slot);
    return 'saved';
  } catch {
    blockSaveWrites(committed ? 'detached' : 'unavailable');
    return committed ? 'detached' : 'failed';
  } finally {
    if (!committed) dropSlotJsonCache(slot.id);
    scopedEditInFlight = false;
  }
}

/** archive.migrate 与 kv 快照同事务：迁移后的槽信封/state 进快照，
 * v2 记录同批落盘，消除只写 v2 的双权威。槽必须已在内存目录里。 */
export async function commitMigratedSlot(slot: SaveSlot, archive: Batch): Promise<ScopedEditResult> {
  if (scopedEditInFlight) return 'busy';
  if (savesBackend !== 'idb' || savesCorrupt || saveWriteBlock) return 'failed';
  const payload = archive.commands[0]?.payload as { state?: GameState; slotName?: string; canonicalSaveId?: string } | undefined;
  if (archive.commands[0]?.kind !== 'archive.migrate' || !payload?.state || slot.id !== archive.slotId
      || !saves.slots.some(x => x === slot)) return 'conflict';
  const slotsStillCurrent = captureSlotGuard();
  const replacement: SaveSlot = {
    ...slot,
    name: payload.slotName || slot.name,
    state: payload.state,
    savedAt: (payload.state.updatedAt as string | null) ?? slot.savedAt,
    storeId: STORE_ID, branchId: 'main', revision: 0,
    canonicalSaveId: (payload.canonicalSaveId as SaveSlot['canonicalSaveId']) ?? slot.canonicalSaveId,
    migrationVersion: 'mig-v1',
  };
  scopedEditInFlight = true;
  let committed = false;
  try {
    await writeTail;
    if (!slotsStillCurrent()) return 'conflict';
    const slots = saves.slots.map(x => x === slot ? replacement : x);
    // 启动时内存已对所有槽做过修复。此处只迁一个槽，不能把尚未备份的
    // 兄弟槽也覆盖成修复后的副本，否则第二槽的来源指纹与原始备份就错了。
    let diskSlots = slots;
    if (slots.length > 1 && lastPersistedJson) {
      const prior = safeParse<SavesData>(lastPersistedJson, null);
      if (!prior || prior.slots.length !== slots.length || prior.slots.some((x, i) => x.id !== slots[i].id)) return 'conflict';
      diskSlots = prior.slots.map(x => x.id === slot.id ? replacement : x);
    }
    const { json } = buildSavesPayload({ slots: diskSlots, activeId: saves.activeId });
    committed = await enqueueSavesJson(json, { archive, savedAt: replacement.savedAt });
    if (!committed) return 'failed';
    if (!slotsStillCurrent()) { blockSaveWrites('detached'); return 'detached'; }
    saves.slots = slots;
    if (saves.activeId === replacement.id) activateSlotSeed(replacement);
    return 'saved';
  } catch {
    blockSaveWrites(committed ? 'detached' : 'unavailable');
    return committed ? 'detached' : 'failed';
  } finally {
    scopedEditInFlight = false;
  }
}

/** Clear is a world replacement, not a write into an existing history scope.
 * Preserve the visible slot name/position; mint a fresh slot identity so history,
 * drafts, reading anchors and cold segments cannot collide with the previous world.
 * Only publish the replacement after the durable CAS receipt. No cleanup here.
 */
export async function replaceWorldConfirmed(head: TurnHead, current: GameState, fresh: GameState | null, isCurrent: () => boolean): Promise<ScopedEditResult> {
  if (scopedEditInFlight) return 'busy';
  if (fresh === current || (fresh !== null && fresh.messages.length > 0) || (fresh === null && saves.slots.length !== 1) || !isCurrent() || !turnHeadMatches(head, current)) return 'conflict';
  const slotsStillCurrent = captureSlotGuard();
  scopedEditInFlight = true;
  let committed = false;
  try {
    await writeTail;
    if (!isCurrent() || !slotsStillCurrent() || !turnHeadMatches(head, current) || head.disk === undefined) return 'conflict';
    const id = createStableId('save');
    if (fresh) fresh.worldSeed = mintFreshWorldSeed();
    const replacement: SaveSlot = { id, name: head.slot.name, state: fresh, savedAt: new Date().toISOString(),
      storeId: STORE_ID, branchId: 'main', revision: 0, canonicalSaveId: id };
    const slots = saves.slots.map(slot => slot === head.slot ? replacement : slot);
    const { json } = buildSavesPayload({ slots, activeId: id });
    let ok: boolean;
    if (savesBackend === 'idb') ok = await enqueueSavesJson(json);
    else {
      ok = readDiskHead() === head.disk && store.set(KEY.saves, json);
      if (ok) lastPersistedJson = json;
    }
    if (!ok) return saveWriteBlock === 'conflict' ? 'conflict' : 'failed';
    committed = true;
    if (!isCurrent() || !slotsStillCurrent() || activeSlot() !== head.slot || saves.activeId !== head.slot.id ||
        head.slot.state !== head.slotState || head.slot.savedAt !== head.savedAt || !baselineEquals(head, current)) {
      blockSaveWrites('detached'); return 'detached';
    }
    saves.slots = slots;
    saves.activeId = id;
    activateSlotSeed(replacement);
    return 'saved';
  } catch {
    blockSaveWrites(committed ? 'detached' : 'unavailable');
    return committed ? 'detached' : 'failed';
  } finally {
    dropSlotJsonCache(head.slot.id);
    scopedEditInFlight = false;
  }
}

/** Scoped metadata edits share the existing snapshot CAS queue. Never publish
 * a release/settlement to live UI before the exact write is durable. Preserve
 * message and record identities (live GenUI visibility closures depend on them).
 * This is not a general state mutation API or a new persistence engine.
 */
export type ScopedEditResult = 'saved' | 'conflict' | 'failed' | 'detached' | 'unchanged' | 'busy';
async function commitScopedRecordInternal<T extends object>(
  head: TurnHead, current: GameState,
  select: (state: GameState) => T | null | undefined,
  edit: (record: T, candidate: GameState) => boolean,
  isCurrent: () => boolean,
  page?: {index: number; fenceIndex: number},
): Promise<ScopedEditResult> {
  if (scopedEditInFlight) return 'busy';
  if (!isCurrent() || !turnHeadMatches(head, current) || !head.slot.state
      || !baselineEquals(head, head.slot.state as GameState)) return 'conflict';
  scopedEditInFlight = true;
  let committed = false;
  try {
    // Drain earlier work without implicitly rebasing a stale user confirmation.
    await writeTail;
    if (!isCurrent() || !turnHeadMatches(head, current) || head.disk === undefined) return 'conflict';
    const target = select(current);
    if (!target) return 'unchanged';
    // Only the explicit composition API may use this structural copy. Its
    // callback receives the private receipt, never the shared candidate.
    let candidate: GameState;
    if (page) {
      const message = current.messages[page.index];
      if (!message?.compositions || message.compositions[page.fenceIndex] !== target) return 'conflict';
      const compositions = message.compositions.slice();
      compositions[page.fenceIndex] = safeClone(compositions[page.fenceIndex]);
      const messages = current.messages.slice();
      messages[page.index] = {...message, compositions};
      candidate = {...current, messages};
    } else candidate = safeClone(current);
    const replacement = select(candidate);
    if (!replacement || !edit(replacement, candidate)) return 'unchanged';
    backfillStateSeed(candidate, head.slot.id);
    const savedAt = candidate.updatedAt || new Date().toISOString();
    const slots = saves.slots.map(slot => slot === head.slot ? { ...slot, state: candidate, savedAt } : slot);
    const { json } = buildSavesPayload({ slots, activeId: head.slot.id });
    let ok: boolean;
    if (savesBackend === 'idb') ok = await enqueueSavesJson(json, undefined, page && {slotId:head.slot.id, index:page.index});
    else {
      ok = readDiskHead() === head.disk && store.set(KEY.saves, json);
      if (ok) lastPersistedJson = json;
    }
    if (!ok) return saveWriteBlock === 'conflict' ? 'conflict' : 'failed';
    committed = true;
    // A late durable receipt must not mutate a newly loaded state, nor permit
    // a stale live snapshot to subsequently overwrite the committed record.
    if (!isCurrent() || activeSlot() !== head.slot || saves.activeId !== head.slot.id
        || head.slot.state !== head.slotState || head.slot.savedAt !== head.savedAt
        || !baselineEquals(head, current) || select(current) !== target) {
      blockSaveWrites('detached');
      return 'detached';
    }
    // Apply only changed keys; preserve unchanged nested live component data.
    const live = target as Record<string, unknown>;
    const next = replacement as Record<string, unknown>;
    for (const key of Object.keys(live)) if (!Object.hasOwn(next, key)) delete live[key];
    for (const key of Object.keys(next)) {
      if (!Object.hasOwn(live, key) || JSON.stringify(live[key]) !== JSON.stringify(next[key])) live[key] = next[key];
    }
    if (!current.worldSeed) current.worldSeed = candidate.worldSeed;
    head.slot.state = current;
    head.slot.savedAt = savedAt;
    return 'saved';
  } catch {
    blockSaveWrites(committed ? 'detached' : 'unavailable');
    return committed ? 'detached' : 'failed';
  } finally {
    dropSlotJsonCache(head.slot.id);
    scopedEditInFlight = false;
  }
}

export function commitScopedRecord<T extends object>(head: TurnHead, current: GameState, select: (state: GameState) => T | null | undefined, edit: (record: T, candidate: GameState) => boolean, isCurrent: () => boolean): Promise<ScopedEditResult> {
  return commitScopedRecordInternal(head, current, select, edit, isCurrent);
}
/** Coordinate-bound production life-action edit. No arbitrary candidate access. */
export function commitCompositionRecord(head: TurnHead, current: GameState, index: number, fenceIndex: number, edit: (receipt: CompositionReceipt) => boolean, isCurrent: () => boolean): Promise<ScopedEditResult> {
  if (!Number.isSafeInteger(index) || index < 0 || !Number.isSafeInteger(fenceIndex) || fenceIndex < 0) return Promise.resolve('conflict');
  return commitScopedRecordInternal(head, current, state => state.messages[index]?.compositions?.[fenceIndex], receipt => edit(receipt), isCurrent, {index, fenceIndex});
}

/* —— 历史与时间落盘（C10-wire，第 24 模块接线） —— */

/** 槽 + 分支作用域：分支由 timeline.iteration 派生（iteration 1 即槽主分支）。 */
export function historyScopeForState(state: GameState, slotId: string, slotBranchId?: string): HistoryScopeInput {
  return { storeId: STORE_ID, slotId, branchId: branchIdForState(state, slotBranchId ?? 'main') };
}

export type HistoryFlushResult = FlushHistoryResult;

let lastHistoryFlush: FlushHistoryResult | null = null;
/** 最近一次历史落盘结果（供诊断；失败拒绝本轮存档）。 */
export function getLastHistoryFlush(): FlushHistoryResult | null {
  return lastHistoryFlush;
}

/** Internal turn commit: only called from the serialized save queue.
 * History drafts remain available after failure; no independent production
 * history flush is allowed after the snapshot has already been committed.
 */
async function commitTurnHistory(state: GameState, slotId: string, slotBranchId: string | undefined, snapshot: TurnSnapshotAttachment): Promise<FlushHistoryResult | null> {
  const scope = historyScopeForState(state, slotId, slotBranchId);
  // 落盘前最后一道对账：任何路径回滚掉的事件，残留草案不许 flush 复活。
  purgePendingHistory(state);
  let pending = peekPendingHistory(state);
  // 补攒扫描：待办为空但旧 eventLog 有事件时，先与已提交 history 差集补攒
  // （刷新丢待办/旁路落盘的缺口在此补回）；差集为空才走空 flush。
  if ((!pending || (!pending.drafts.length && !pending.spans.length)) && state.eventLog?.events?.length) {
    const committed = await readHistoryState(scope);
    if (committed.ok) {
      const legacyIds = new Set<string>();
      const triples = new Set<string>();
      const collect = (event: { turn: number; kind: string; fact: { summary: string }; sourceRefs: readonly { kind: string; ref: string }[] }, legacyId?: string) => {
        if (legacyId) legacyIds.add(legacyId);
        for (const ref of event.sourceRefs) if (ref.kind === 'event') legacyIds.add(ref.ref);
        triples.add(event.turn + '|' + event.kind + '|' + event.fact.summary);
      };
      for (const event of committed.hot.events) collect(event);
      for (const record of Object.values(committed.archive.records)) collect(record.event, record.legacyId);
      if (queueMissingHistoryDrafts(state, legacyIds, triples) > 0) pending = peekPendingHistory(state);
    }
  }
  if (!pending || (!pending.drafts.length && !pending.spans.length)) {
    lastHistoryFlush = null;
    return null;
  }
  // A span-only checkpoint consumes the clock and revision, not event bodies.
  // The transaction still counts all archived versions and rejects any deficit.
  let loaded = pending.drafts.length ? await readHistoryState(scope) : await readHistoryHot(scope);
  // peekPendingHistory exposes live arrays. A draft can arrive during the await.
  if (loaded.ok && !('archive' in loaded) && pending.drafts.length) loaded = await readHistoryState(scope);
  if (!loaded.ok) {
    const failed: FlushHistoryResult = { ok: false, reason: 'cannot load committed history: ' + loaded.reason };
    lastHistoryFlush = failed;
    return failed;
  }
  // await 间隙迟到/被回滚的草案，flush 前再对账一次。
  purgePendingHistory(state);
  pending = peekPendingHistory(state);
  if (!pending || (!pending.drafts.length && !pending.spans.length)) {
    // 读盘期间候选已撤销；旧快照不再代表当前候选，不能再写。
    const failed: FlushHistoryResult = { ok: false, reason: 'CONFLICT history changed during read' };
    lastHistoryFlush = failed;
    return failed;
  }
  const result = await flushHistory({
    scope,
    pending,
    state,
    loaded: { hot: loaded.hot, archive: 'archive' in loaded ? loaded.archive : emptyLoadedHistory(scope).archive, clock: loaded.clock },
    commit: async (input: HistoryGateCommitInput) => {
      const batch: Batch = {
        schemaVersion: 1,
        rulesVersion: HISTORY_RULES_VERSION,
        storeId: scope.storeId,
        slotId: scope.slotId,
        branchId: scope.branchId,
        baseRevision: input.baseRevision,
        batchId: input.batchId,
        actor: 'host',
        cause: 'turn-save',
        commands: input.commands.map(cmd => ({
          kind: cmd.kind,
          commandId: cmd.commandId,
          payload: cmd.payload,
          ...(cmd.dependsOn ? { dependsOn: [...cmd.dependsOn] } : {}),
        })),
        historyClock: input.clock,
        historyPendingSpans: input.spans,
        historyLegacyIds: input.legacyIds,
        ...(input.checkpoint ? { historyCheckpoint: true } : {}),
      };
      const res = await executeTurnHistory(batch, snapshot, state);
      if (res.status === 'rejected') return { ok: false, reason: res.code + ' ' + res.details };
      // The attachment is non-replayable; a committed result carries its
      // receipt from the same transaction, with no post-commit database read.
      if (!res.historyReceipt) throw new Error('attached history commit missing receipt');
      return { ok: true, receipt: res.historyReceipt };
    },
  });
  if (result.ok) takePendingHistory(state);
  lastHistoryFlush = result;
  return result;
}

/** 恢复并验指纹的历史（诊断/开档用）：缺条或篡改报历史不完整。 */
export async function restoreHistoryForSlot(slotId: string, slotBranchId?: string, state?: GameState) {
  const scope: HistoryScopeInput = state
    ? historyScopeForState(state, slotId, slotBranchId)
    : { storeId: STORE_ID, slotId, branchId: slotBranchId ?? 'main' };
  return restoreHistory(scope);
}

/**
 * 读某槽某分支已提交的权威世界时钟（REPORT-162，MIND
 * 时间块供给来源）：只读 history_hot 热记录的 clock，
 * 不验指纹（判定面只读，完整性归 restoreHistory）。
 * 无记录/读失败/时钟分支与作用域不符一律 null——供给
 * 面显式 null 即投影只缺时间块，绝不拿别的分支的表
 * 冒充本分支时间。
 */
export async function readWorldClockForSlot(
  state: GameState, slotId: string, slotBranchId?: string,
): Promise<WorldClockState | null> {
  const scope = historyScopeForState(state, slotId, slotBranchId);
  const read = await readHistoryHot(scope);
  if (!read.ok || !read.clock) return null;
  return read.clock.branchId === scope.branchId ? read.clock : null;
}

/**
 * 旧 gameTime.day 的唯一可信读法：它只是“旧记录值、可信度未确定”，
 * 绝不是已验证的世界时钟基线（第 24 模块 P1 §三；旧档迁移未做之前尤其如此）。
 */
export function readLegacyGameTime(state: GameState): { day: number | null; anchor: string | undefined; trust: 'legacy-unverified' } | null {
  const gt = state.gameTime;
  if (gt === undefined) return null;
  return { day: typeof gt.day === 'number' && Number.isFinite(gt.day) ? gt.day : null, anchor: gt.anchor, trust: 'legacy-unverified' };
}

/* P2-6：默认仍立即写盘；导入路径传 { persist: false }，先在内存里把状态填好、只写一次，
   不让一个 state:null 的空槽先落盘（旧行为是 newSlot 写一次、填好再写一次、回滚又写一次）。
   C1-W1：新建槽直接带身份信封（w1:save:<uuid>、storeId=wanshi、branchId=main、revision=0），
   生来就是已迁移槽；损坏保护空槽（:103）与旧单档槽（:113）仍是祖父格式，等迁移时再 mint。 */
export function newSlot(name: string, opts?: { persist?: boolean }): SaveSlot {
  const id = createStableId('save');
  const slot: SaveSlot = {
    id, name, state: null, savedAt: new Date().toISOString(),
    storeId: 'wanshi', branchId: 'main', revision: 0, canonicalSaveId: id,
  };
  saves.slots.push(slot);
  saves.activeId = slot.id;
  // C2-W2：新槽生来就绑按槽号派生的种子，创角抽取即走它；state 建好后回填同一值。
  activateSlotSeed(slot);
  if (opts?.persist !== false) persistSaves();
  return slot;
}

/**
 * REPORT-141：清某槽 MIND 冷段的统一入口，删档与清空共用。
 * 清空是同槽重置 state，不清则冷段信念残留 IDB 成孤儿——
 * 玩家以为清空了，人物记忆还在本机。mind 默认关时通常无段，
 * 前缀扫描零命中即无事；清理失败返 0 不抛，不拖死删档/清空。
 * kv 仅测试注入，生产走真 IDB。
 */
export async function purgeSlotColdSegments(
  slotId: string,
  kv?: import('./mind/coldIdb').MindColdKv,
): Promise<number> {
  if (typeof slotId !== 'string' || !slotId.trim()) return 0;
  if(!kv)void import("./seedStore").then(m=>m.forgetSeeds(slotId)).catch(() => undefined)
  if(!kv)void import('./messageHistory').then(m=>m.forgetPoints(slotId)).catch(() => undefined)
  // 按槽 localStorage 键同清：草稿/输入历史/阅读位置/侧栏偏好不串到新槽。
  for (const prefix of [COMPOSER_DRAFT_PREFIX, COMPOSER_HISTORY_PREFIX, READING_POSITION_PREFIX, SIDEBAR_OVERVIEW_PREF_PREFIX]) {
    store.del(prefix + slotId);
    store.del(prefix + encodeURIComponent(slotId));
  }
  // 压缩检查点同清：删槽/清空后旧摘要不许复活到新局。
  store.del('wanshi.compaction.v2.' + slotId);
  store.del('wanshi.compaction.v3.' + slotId);
  store.del('wanshi.compaction.fail.v1.' + slotId);
  // v2/history 孤儿同清（删槽/换世界落盘后才调到这里）；kv 注入的测试不碰真 IDB。
  if (!kv) { try { await purgeSlotV2Records(slotId); } catch { /* 存量清扫下次再扫 */ } }
  try {
    const m = await import('./mind/coldIdb');
    return await m.purgeMindColdScope(slotId, kv);
  } catch { return 0; }
}

export function deleteSlot(slot: SaveSlot, opts?: { purgeCold?: boolean; persist?: boolean }) {
  // REPORT-130：删档清该槽 MIND 冷段孤儿。REPORT-142：带回滚的
  // 调用方传 purgeCold:false，落盘确认成功后自行清理——先清
  // 再回滚会恢复槽却丢冷段记忆，不可逆。
  const present = saves.slots.some(x => x.id === slot.id);
  if (!present) return;
  saves.slots = saves.slots.filter(x => x.id !== slot.id);
  if (saves.activeId === slot.id) saves.activeId = saves.slots[0]?.id || null;
  const next = activeSlot();
  if (next) activateSlotSeed(next);
  // No destructive cleanup on a queued or failed write. Non-persisting
  // callers must arrange cleanup only after their own durable receipt.
  if (opts?.persist !== false && persistSaves() && opts?.purgeCold !== false) {
    void flushSaves().then(ok => {
      if (ok && !saves.slots.some(x => x.id === slot.id)) void purgeSlotColdSegments(slot.id);
    });
  }
}

export function switchSlot(slot: SaveSlot, opts?: { persist?: boolean }) {
  saves.activeId = slot.id;
  activateSlotSeed(slot);
  return opts?.persist === false ? true : persistSaves();
}

export function renameSlot(slot: SaveSlot, name: string, opts?: { persist?: boolean }) {
  if (name.trim()) slot.name = name.trim();
  if (opts?.persist !== false) persistSaves();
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
/* 本页上次确认的盘上整表快照，跨标签三方合并的 base。 */
let lastApisJson: string | undefined;
let lastImageApisJson: string | undefined;
let lastWorldsJson: string | undefined;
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
      // 能力档案三态：true=声明支持，false=声明不支持（必须留住，否则适配层分不清
      // 「明确不支持」与「没声明」，会每轮白探针），缺省=未知。
      if (typeof entry.vision === 'boolean') kept.vision = entry.vision;
      if (typeof entry.toolUse === 'boolean') kept.toolUse = entry.toolUse;
      if (typeof entry.reasoning === 'boolean') kept.reasoning = entry.reasoning;
      models.set(model, kept);
    }
  }
  if (lock && !models.has(lock.model)) models.set(lock.model, { id: lock.model, enabled: true });
  const list = [...models.values()];
  const str = (v: unknown) => typeof v === 'string' ? v : '';
  return { ...cfg, id, name: str(cfg.name) || '我的接口', url: str(cfg.url), key: str(cfg.key),
    enabled: cfg.enabled !== false, models: list,
    model: enabledModel(list, str(cfg.model)), model2: enabledModel(list, str(cfg.model2), false),
    thinking: normalizeThinkingStrength(cfg.thinking) };
}

function activeProfile(profiles: ApiProfiles): ApiProfile | null {
  return profiles.items.find(item => item.enabled && item.id === profiles.activeId)
    ?? profiles.items.find(item => item.enabled) ?? null;
}

function normalizeProfiles(data: { items: ApiProfile[]; activeId: string }): ApiProfiles {
  const seen = new Set<string>();
  const profiles = { items: data.items
    .filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id && !seen.has(item.id) && (seen.add(item.id), true))
    .map(item => normalizeApi(item, item.id)), activeId: data.activeId };
  profiles.activeId = activeProfile(profiles)?.id ?? '';
  return profiles;
}

export function isSiliconFlowImageUrl(url: string): boolean {
  return /^https:\/\/api\.siliconflow\.cn(?:\/|$)/i.test(url);
}

function legacyImageProfile(saved: Partial<ApiProfileInput> | null): ApiProfile {
  const defaults = DEFAULT_IMAGE_CFG;
  const url = (typeof saved?.url === 'string' ? saved.url.trim() : '') || defaults.url;
  const siliconFlow = isSiliconFlowImageUrl(url);
  const primary = (typeof saved?.model === 'string' && saved.model) || defaults.model;
  const model = siliconFlow && primary === DISABLED_PRESET_IMAGE_MODEL ? defaults.model : primary;
  const model2 = saved && typeof saved.model2 === 'string' ? saved.model2 : defaults.model2;
  const models = [model, model2].filter((entry): entry is string => !!entry && (!siliconFlow || entry !== DISABLED_PRESET_IMAGE_MODEL))
    .map(id => ({ id, enabled: true }));
  if (siliconFlow) models.push({ id: DISABLED_PRESET_IMAGE_MODEL, enabled: false });
  return normalizeApi({ name: (typeof saved?.name === 'string' && saved.name) || (siliconFlow ? '预置接口' : '我的接口'), url, key: (typeof saved?.key === 'string' && saved.key) || (siliconFlow ? defaults.key : ''),
    model, model2, models, size: saved?.size ? (IMAGE_SIZES.includes(saved.size) ? saved.size : '800x800') : defaults.size }, 'image-default');
}

export function hostSeedProfile(role: 'image'): ApiProfile | null {
  if (typeof document === 'undefined' || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return null;
  if (!hostModel()) return null;
  const model = document.head?.querySelector<HTMLMetaElement>('meta[name="zz-seed-' + role + '"]')?.content.trim() ?? '';
  if (!model) return null;
  return { id: 'local-host-image', name: '种子绘图', url: location.origin + '/api/seed/image', key: 'same-origin', model, enabled: true, models: [{ id: model, enabled: true }], size: '1024x1024' };
}

export function getApis(image = false): ApiProfiles {
  if (!image) return apis;
  const host = hostSeedProfile('image');
  if (host) {
    const saved = safeParse<ApiProfiles & Partial<ApiProfileInput>>(store.get(IMAGE_CFG_KEY));
    const rest = saved && Array.isArray(saved.items) ? normalizeProfiles(saved).items.filter(p => p.id !== host.id) : [legacyImageProfile(saved)];
    return { items: [host, ...rest], activeId: host.id };
  }
  const saved = safeParse<ApiProfiles & Partial<ApiProfileInput>>(store.get(IMAGE_CFG_KEY));
  if (saved && Array.isArray(saved.items)) return normalizeProfiles(saved);
  const profile = legacyImageProfile(saved);
  return { items: [profile], activeId: profile.id };
}

function persistProfiles(profiles: ApiProfiles, image: boolean): boolean {
  const key = image ? IMAGE_CFG_KEY : KEY.apis;
  const snapshot = image ? lastImageApisJson : lastApisJson;
  // 跨标签三方合并：盘上已被另一标签改过时，只把本页真改的条目并进去，
  // 不拿旧整表盖掉对方的新增/修改。盘上坏串不合并（原样走旧路，备份已另存）。
  try {
    const diskRaw = localStorage.getItem(key);
    if (diskRaw && snapshot !== undefined && diskRaw !== snapshot && !(key in memStore)) {
      const base = safeParse<ApiProfiles>(snapshot);
      const disk = safeParse<ApiProfiles>(diskRaw);
      if (base && Array.isArray(base.items) && disk && Array.isArray(disk.items) && disk.items.length) {
        const diskNorm = normalizeProfiles(disk);
        profiles.items = mergeById(base.items, profiles.items, diskNorm.items);
        if (profiles.activeId === base.activeId && diskNorm.activeId) profiles.activeId = diskNorm.activeId;
        if (!image) apis = profiles;
      }
    }
  } catch { /* 合并失败不拦保存 */ }
  profiles.activeId = activeProfile(profiles)?.id ?? '';
  // Fence even a failed text-profile persistence: in-memory configuration changed.
  if (!image) invalidateApiRoute();
  const json = JSON.stringify(profiles);
  const persisted = store.set(key, json);
  if (persisted) {
    if (image) lastImageApisJson = json; else lastApisJson = json;
  }
  return persisted;
}

// 私有宿主只认 HTML 头部显式声明；它不属于本地可编辑档，也不能触发预置切换。
function hostModel(): string {
  if (typeof document === 'undefined' || typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return '';
  return document.head?.querySelector<HTMLMetaElement>('meta[name="zz-model"]')?.content.trim() ?? '';
}

export function activeApi(image = false): ApiProfile | null {
  if (image) { const host = hostSeedProfile('image'); if (host) return host; }
  const model = !image && hostModel();
  if (model) return { id: 'local-host', name: '私有接口', url: location.origin + '/api', key: 'same-origin', model, enabled: true, models: [{ id: model, enabled: true }] };
  return activeProfile(getApis(image));
}

export function isHostProfile(profile: ApiProfile | null | undefined): boolean {
  if (profile?.id === 'local-host-image') { const host = hostSeedProfile('image'); return !!host && profile.model === host.model && profile.url === host.url && profile.key === 'same-origin'; }
  return profile?.id === 'local-host' && !!profile.model && profile.model === hostModel()
    && profile.url === location.origin + '/api' && profile.key === 'same-origin';
}

export function isApiConfigured(profile: ApiProfile | null | undefined): profile is ApiProfile {
  if (!profile?.enabled || ![profile.url, profile.key, profile.model].every(v => typeof v === 'string' && v.trim())) return false;
  if ((profile.id === 'local-host' || profile.id === 'local-host-image' || profile.key === 'same-origin') && !isHostProfile(profile)) return false;
  return Array.isArray(profile.models) && profile.models.some(m => m?.enabled && m.id === resolveRequestModel(profile));
}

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

/** Only a genuinely configured managed preset can lock a model. An ID alone
 * is not authority: personal profiles can inherit historical preset IDs. */
export function isPresetApiProfileId(id: string | null | undefined): boolean {
  return isPresetApiProfile(apis.items.find(item => item.id === id));
}
export function isPresetApiProfile(profile: ApiProfile | null | undefined): boolean {
  return !!profile && !!presetLockFor(profile.id, profile.url, profile.key);
}
export function presetOwnModelId(id: string | null | undefined): string | undefined {
  return presetOwnModel(apis.items.find(item => item.id === id));
}
export function presetOwnModel(profile: ApiProfile | null | undefined): string | undefined {
  return profile ? presetLockFor(profile.id, profile.url, profile.key)?.model : undefined;
}
export function presetLockFor(id: string, url: string, key: string): ConnectionConfig | undefined {
  if (id === 'api-default' && DEFAULT_CFG.key.trim() && url === DEFAULT_CFG.url && key === DEFAULT_CFG.key) return DEFAULT_CFG;
  if (id === PRESET_GEMINI_ID && DEFAULT_CFG_GEMINI.key.trim() && url === DEFAULT_CFG_GEMINI.url && key === DEFAULT_CFG_GEMINI.key) return DEFAULT_CFG_GEMINI;
  return undefined;
}
export function resolveRequestModel(profile: ApiProfile | null | undefined): string {
  return profile ? presetOwnModel(profile) ?? profile.model : '';
}
/** Do not switch a personal profile to another endpoint just because the model ID matches. */
export function presetProfileForModel(model: string): ApiProfile | undefined {
  return apis.items.find(item => isApiConfigured(item) && presetOwnModel(item) === model);
}

// 旧档可能把自加接口记作 api-default。不能只凭 id 就改写路由或把请求送到另一家。
function matchesPreset(profile: ApiProfile): boolean {
  return isPresetApiProfile(profile);
}

function usablePreset(profile: ApiProfile | null | undefined): profile is ApiProfile {
  return isApiConfigured(profile) && matchesPreset(profile);
}

export function fallbackPresetProfile(currentId: string | null | undefined): ApiProfile | undefined {
  const current = activeApi();
  if (!usablePreset(current) || current.id !== currentId) return;
  const other = apis.items.find(item => item.id !== currentId && usablePreset(item));
  if (!other || other.url !== current.url || other.model === current.model) return;
  if (apis.items.filter(item => item.id === currentId || item.id === other.id).length !== 2) return;
  return other;
}

// 自动换路不得用旧标签的缓存把已撤销的备用档写回来。只承认持久层的
// 完整配置仍与本页一致；读取/保存失败不切，手动选择与主请求不走此处。
export function activateFallbackPreset(id: string): ApiProfile | undefined {
  const backup = fallbackPresetProfile(activeApi()?.id);
  if (!backup || backup.id !== id) return;
  try {
    if (localStorage.getItem(KEY.apis) !== JSON.stringify(apis)) return;
    localStorage.setItem(KEY.apis, JSON.stringify({ ...apis, activeId: id }));
  } catch { return; }
  apis.activeId = id;
  invalidateApiRoute();
  return backup;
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
    // 已存的同模型条目必须排在裸条目前面：normalizeApi 同 id 先到先得，
    // 裸条目在前会顶掉自填的能力勾选/上下文窗口/显示名，刷新一次全丢。
    models: [...keptModels, { id: cfg.model, enabled: true }],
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
    if (isPresetApiProfile(item)) item.thinking = 'low';
  }
  store.set(KEY.presetThinkingLow, '1');
}

export function loadApis(defaultCfg: ConnectionConfig, altCfg?: ConnectionConfig) {
  const rawApis = store.get(KEY.apis);
  const saved = safeParse<ApiProfiles>(rawApis);
  const apisCorrupt = !!rawApis && !(saved && Array.isArray(saved.items) && saved.items.length);
  if (apisCorrupt) store.set(`${KEY.apis}.corrupt`, rawApis);
  if (saved && Array.isArray(saved.items) && saved.items.length) {
    apis = normalizeProfiles(saved);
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
    const main = defaultCfg.key.trim() ? adoptPreset('api-default', ['预置接口'], defaultCfg.url) : undefined;
    if (main && main.id !== 'api-default') { if (apis.activeId === main.id) apis.activeId = 'api-default'; main.id = 'api-default'; }
    if (main && defaultCfg.key && presetDiffers(main, defaultCfg, '预置接口')) {
      apis.items[apis.items.indexOf(main)] = refreshPreset(main, defaultCfg, '预置接口');
    } else if (!main && defaultCfg.key.trim()) {
      apis.items.unshift(normalizeApi({ ...defaultCfg, name: '预置接口' }, 'api-default'));
      const cur = apis.items.find(i => i.id === apis.activeId);
      if (!cur || !cur.key.trim()) apis.activeId = 'api-default';
    }
    if (altCfg) {
      const gem = altCfg.key.trim() ? adoptPreset(PRESET_GEMINI_ID, [PRESET_GEMINI_NAME, '预置接口 · Gemini'], altCfg.url) : apis.items.find(item => item.id === PRESET_GEMINI_ID);
      if (gem) {
        if (altCfg.key && presetDiffers(gem, altCfg, PRESET_GEMINI_NAME)) apis.items[apis.items.indexOf(gem)] = refreshPreset(gem, altCfg, PRESET_GEMINI_NAME);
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
  // 只补确有配置的预置档；绝不拿空密钥或同源占位符冒充已配置，也不替换自加接口。
  if (defaultCfg.key?.trim() && !apis.items.some(item => item.id === 'api-default'))
    apis.items.unshift(normalizeApi({ ...defaultCfg, name: '预置接口' }, 'api-default'));
  const current = apis.items.find(item => item.id === apis.activeId);
  if (current && defaultCfg.key?.trim() && (current.url === defaultCfg.url || current.name === '预置接口')
      && !(current.id === 'api-default' && current.key === defaultCfg.key && current.model === defaultCfg.model)) {
    const preset = apis.items.find(item => item.id === 'api-default' && usablePreset(item));
    if (preset) apis.activeId = preset.id;
  }
  if ((!current || matchesPreset(current)) && !isApiConfigured(current)) {
    const ready = apis.items.find(usablePreset);
    if (ready) apis.activeId = ready.id;
  }
  // v1.3.84：预置思考一次性强制改低（只跑一次，见 migratePresetThinkingLow）。
  migratePresetThinkingLow();
  // 原串损坏时保留原键供抢救，只在内存用预置，不拿默认值盖掉自加接口。
  if (!apisCorrupt) persistProfiles(apis, false);
}

/**
 * 只把思考强度写盘（设置页思考强度「应用」按钮，v1.3.84）：芯片只改草稿，不点保存就不落盘，
 * 她点了芯片以为生效了就退出来，结果没存上。拿已存档的原样，只改 thinking，草稿里别的字段不动。
 */
export function applyThinkingStrength(id: string, thinking: ThinkingStrength): (ApiProfile & { persisted: boolean }) | null {
  const profiles = getApis()
  const index = profiles.items.findIndex(item => item.id === id)
  if (index < 0) return null
  // 这里只改一项。saveApiProfile 还会切换当前接口，不能用它更新后台档。
  const updated = { ...profiles.items[index], thinking: normalizeThinkingStrength(thinking) }
  profiles.items[index] = updated
  return { ...updated, persisted: persistProfiles(profiles, false) }
}

export function saveApiProfile(
  cfg: ApiProfileInput,
  editingId?: string | null,
  image = false,
  opts?: { activate?: boolean },
): ApiProfile & { persisted: boolean } {
  const profiles = getApis(image);
  const index = profiles.items.findIndex(item => item.id === editingId);
  const previous = profiles.items[index];
  // 导入附带接口默认停用且不切换：文件里的 enabled 不能替玩家做决定。
  // 只有显式 activate 才启用并切为当前；普通设置页保存保持原语义。
  const enabled = opts?.activate === false ? false
    : opts?.activate === true ? true
      : previous?.enabled ?? cfg.enabled;
  const profile = normalizeApi({ ...cfg, enabled }, previous?.id ?? secureToken('a'));
  if (previous) profiles.items[index] = profile;
  else profiles.items.push(profile);
  if (opts?.activate === true || (opts?.activate === undefined && profile.enabled)) profiles.activeId = profile.id;
  const persisted = persistProfiles(profiles, image);
  return { ...profile, persisted };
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
  if (isApiConfigured(p)) return { url: p.url, key: p.key, model: p.model };
  return { url: '', key: '', model: '' };
}

/* —— 世界设定 —— */
export interface WorldItem { id: string; name: string; content: string; enabled: boolean;
  /** REPORT-255：原文超帽未保存字数；无截断不带字段，旧档缺省合法。 */
  contentOmittedChars?: number }
export const WORLD_CONTENT_CAP = 20000;
let worlds: { items: WorldItem[] } = { items: [] };
export function persistWorlds(): boolean {
  try {
    const diskRaw = localStorage.getItem(KEY.worlds);
    if (diskRaw && lastWorldsJson !== undefined && diskRaw !== lastWorldsJson && !(KEY.worlds in memStore)) {
      const base = safeParse<{ items: WorldItem[] }>(lastWorldsJson);
      const disk = safeParse<{ items: WorldItem[] }>(diskRaw);
      if (base && Array.isArray(base.items) && disk && Array.isArray(disk.items)) {
        worlds.items = mergeById(base.items, worlds.items, disk.items);
      }
    }
  } catch { /* 合并失败不拦保存 */ }
  const json = JSON.stringify(worlds);
  const persisted = store.set(KEY.worlds, json);
  if (persisted) lastWorldsJson = json;
  return persisted;
}
export function getWorlds() { return worlds; }
function sanitizeWorldItems(items: unknown[]): WorldItem[] {
  const seen = new Set<string>();
  const out: WorldItem[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const w = item as WorldItem;
    if (typeof w.id !== 'string' || !w.id || seen.has(w.id)) continue;
    if (typeof w.name !== 'string' || typeof w.content !== 'string') continue;
    seen.add(w.id);
    // REPORT-255：坏计数整字段删除不猜数。
    const n = w.contentOmittedChars;
    if (n !== undefined && !(Number.isSafeInteger(n) && (n as number) > 0)) delete w.contentOmittedChars;
    if (w.content.length > WORLD_CONTENT_CAP) {
      w.contentOmittedChars = (w.contentOmittedChars ?? 0) + (w.content.length - WORLD_CONTENT_CAP);
      w.content = w.content.slice(0, WORLD_CONTENT_CAP);
    }
    w.enabled = w.enabled !== false;
    out.push(w);
  }
  return out;
}
export function loadWorlds() {
  const rawWorlds = store.get(KEY.worlds);
  const w = safeParse<{ items: WorldItem[] }>(rawWorlds, null);
  if (w && Array.isArray(w.items)) {
    worlds.items = sanitizeWorldItems(w.items);
    lastWorldsJson = rawWorlds ?? undefined;
  }
  else { worlds.items = []; if (rawWorlds) store.set(`${KEY.worlds}.corrupt`, rawWorlds); else persistWorlds(); }
}
export function addWorld(
  name: string,
  content: string,
  priorOmittedChars = 0,
  opts?: { enabled?: boolean },
): boolean {
  // REPORT-255：导入回填已截断设定时旧未列数与本轮超帽相加，不丢计数；坏旧数按 0。
  const prior = Number.isSafeInteger(priorOmittedChars) && priorOmittedChars > 0 ? priorOmittedChars : 0;
  const omitted = prior + Math.max(0, content.length - WORLD_CONTENT_CAP);
  worlds.items.push({ id: secureToken('w'), name, content: content.slice(0, WORLD_CONTENT_CAP), enabled: opts?.enabled ?? true,
    ...(omitted > 0 ? { contentOmittedChars: omitted } : {}) });
  return persistWorlds();
}
export function removeWorld(id: string) {
  worlds.items = worlds.items.filter(x => x.id !== id);
  persistWorlds();
}
export function toggleWorld(id: string) {
  const w = worlds.items.find(x => x.id === id);
  if (w) { w.enabled = !w.enabled; persistWorlds(); }
}
