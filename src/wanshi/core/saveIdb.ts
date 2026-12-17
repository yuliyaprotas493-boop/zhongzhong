// 存档的 IndexedDB 后端（142 号，绽定：对照 DeepSeek chat-demo，把存档槽搬出 localStorage）。
// v1：只存一件东西：全部存档槽拼成的那份 JSON（与 localStorage 的 wanshi.saves.v1 同款内容）。
// v2（C1-W1，第 33 模块迁移策略 §1.2）：新增 slots / tx / outbox / meta / backups 五个 store；
//   slots=每槽一条记录（信封 + state），tx=幂等记录与提交结果，outbox=未提交草稿/批，
//   meta=storeId 与 schema/迁移版本登记，backups=迁移前快照。
// v3（C10-wire，第 24 模块接线）：新增 history_events / history_hot 两个 store；
//   history_events=按事件 ID@版本分键的归档记录（含旧 eventLog id 回查），
//   history_hot=每槽每分支一条热投影记录（热区 + 已提交世界时钟 + 待核对跨度 + 归档计数）。
//   归档 + 热投影 + revision + 时钟 + 待核对跨度在同一 readwrite 事务提交；
//   只有事务 oncomplete 后才报成功，归档失败禁裁剪（热区原样保留）。
// v4（S01-R05）：kv/saves 单一根记录 + 槽头/消息页，旧串可读，下一次变更事务原子迁移。
// v5（S01-R06）：根记录增加事务 generation，保持逻辑 JSON 及 Store 不变。
// localStorage 的 wanshi.saves.v1 在 v2 落成后只作迁移源，不再是写目标。
// 零依赖，只用浏览器原生 IndexedDB API；Bun 测试环境没有 indexedDB，调用方回退到 localStorage。
// v2 层另留一个后端注入缝（仅测试用）：测试注入内存后端，生产永远走真实 IDB；
// 无 IDB 又无注入后端时 v2 调用直接失败（fail closed），绝不静默落内存。
import { emptyHotProjection, verifyEventFingerprint, versionKey, type ArchiveIndex, type ArchivedEvent, type HistoryCommitResult, type HistoryWriteSet, type HotProjection } from './history';
import type { WorldClockState } from './history/clock';
import type { PendingSpanVerdict } from './history/pending';
import { readSnapshotInTx, replaceSnapshotInTx, isSnapshotKey, preparePageChange, applyPageChangeInTx, salvageSnapshotInTx, sameSalvageScene, type Manifest, type Snapshot, type SnapshotSalvage } from './saveSnapshotRecords';
export { snapshotSalvageBundle, type SnapshotSalvage, type SalvagedSlot } from './saveSnapshotRecords';

const DB_NAME = 'wanshi';
// v5 fences v4 writers that do not maintain generation. No Store schema change.
// Legacy roots remain readable; first changed CAS stamps a generation.
const DB_VERSION = 5; // fence v4 writers that do not maintain generation
/** 库常量：单机单库，不另造安装 UUID（策略 §1.1）。 */
export const STORE_ID = 'wanshi';
const STORE_NAME = 'kv';
const SAVES_KEY = 'saves';
/** v2 新增的五个 store。 */
export const V2_STORES = ['slots', 'tx', 'outbox', 'meta', 'backups'] as const;
export type V2StoreName = (typeof V2_STORES)[number];

/** v1 存档 JSON 后端（仅测试用）：钉 idbSupported 与 saves 读写，替代 mock.module。
 *  mock.module 是进程级活替换：已加载的 storage 也会被换掉绑定，且永不复位，
 *  后跑文件 bootSaves 会读到 mock 的盘（冻结5 / 反序全量实据）。注入缝可复位。 */
export interface SavesJsonBackendForTests {
  supported: boolean;
  readSavesJson(): Promise<string | null>;
  writeSavesJson(json: string): Promise<void>;
  writeSavesJsonIfChanged(json: string): Promise<boolean>;
  deleteSavesJson(): Promise<void>;
  compareAndSwapSavesJson?(expected: string | null, json: string): Promise<boolean>;
}
let injectedSavesJsonBackend: SavesJsonBackendForTests | null = null;
/** 仅测试用：给 v1 存档 JSON 层注入后端；传 null 复位。生产代码永不调用。 */
export function setSavesJsonBackendForTests(backend: SavesJsonBackendForTests | null): void {
  injectedSavesJsonBackend = backend;
  resetVerifiedHead();
}

/** 当前环境能不能用 IndexedDB（隐私模式、被禁、Bun 测试都没有）。 */
export function idbSupported(): boolean {
  if (injectedSavesJsonBackend) return injectedSavesJsonBackend.supported;
  try {
    return typeof indexedDB !== 'undefined' && !!indexedDB;
  } catch {
    return false;
  }
}

/** v2 事务内可用的 store 操作。回调里只许 await 这些 IDB 请求——
//  await 别的异步工作（crypto.subtle、定时器等）会让事务失活；
//  哈希、回填等异步准备必须在开事务之前做完（策略 §6.2 第 8 条的约束）。 */
export interface V2StoreTx {
  get(store: string, key: string): Promise<unknown>;
  put(store: string, value: unknown, key?: string): Promise<void>;
  delete(store: string, key: string): Promise<void>;
  getAll(store: string): Promise<unknown[]>;
  /** 键枚举（快照抢救扫残存记录用）；旧注入桩可不提供，抢救退回按目录读。 */
  getAllKeys?(store: string): Promise<string[]>;
}

/** v2 后端：一次多 store 事务。fn 抛错则事务 abort，已发写入全回滚。 */
export interface V2Backend {
  runTransaction(
    storeNames: readonly string[],
    mode: IDBTransactionMode,
    fn: (tx: V2StoreTx) => Promise<void> | void,
  ): Promise<void>;
}

let injectedBackend: V2Backend | null = null;
/** 仅测试用：给 v2 层注入内存后端（Bun 没有 indexedDB）。生产代码永不调用。 */
export function setV2BackendForTests(backend: V2Backend | null): void {
  injectedBackend = backend;
  resetVerifiedHead();
}

/** v2 层能不能跑：注入后端在，或浏览器真有 IDB。 */
export function v2Available(): boolean {
  return injectedBackend !== null || idbSupported();
}

export const IDB_OPEN_TIMEOUT_MS = 8000;
export const IDB_TX_TIMEOUT_MS = 30000;
export class IdbTimeoutError extends Error {
  constructor(label: string, ms: number) {
    super(`indexedDB ${label} timeout after ${ms}ms`);
    this.name = 'TimeoutError';
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (e) {
      reject(e instanceof Error ? e : new Error('indexedDB open failed'));
      return;
    }
    // 打开挂起（旧标签占着版本升级、浏览器 IDB 卡死）不能让 boot 永久等：
    // 超时明确失败走恢复路径；迟到的连接立刻关掉，不留着堵后续升级。
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new IdbTimeoutError('open', IDB_OPEN_TIMEOUT_MS));
    }, IDB_OPEN_TIMEOUT_MS);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME);
      if (!db.objectStoreNames.contains('slots')) db.createObjectStore('slots', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('tx')) {
        const txStore = db.createObjectStore('tx', { keyPath: 'batchId' });
        // (storeId, batchId) 唯一索引：跨标签并发同批第二次写直接报约束错（策略 §4.2）。
        txStore.createIndex('storeBatch', ['storeId', 'batchId'], { unique: true });
      }
      if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'batchId' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('backups')) db.createObjectStore('backups', { keyPath: 'slotId' });
      if (!db.objectStoreNames.contains('history_events')) {
        const historyEvents = db.createObjectStore('history_events', { keyPath: 'key' });
        historyEvents.createIndex('byScope', ['slotId', 'branchId'], { unique: false });
        historyEvents.createIndex('byBranchSeq', ['branchId', 'sequence'], { unique: false });
      }
      if (!db.objectStoreNames.contains('history_hot')) db.createObjectStore('history_hot', { keyPath: 'id' });
    };
    let blocked = false;
    req.onsuccess = () => {
      if (blocked || settled) { req.result.close(); return; }
      settled = true;
      clearTimeout(timer);
      // 别的标签要升级版本时主动让路，不堵死对方的 open。
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(req.error ?? new Error('indexedDB open failed'));
    };
    req.onblocked = () => {
      blocked = true;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('indexedDB open blocked'));
    };
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB request failed'));
  });
}

/** 真实 IDB 后端：一次事务内可读写多个 store；回调抛错即 abort。 */
async function realBackendRunTransaction(
  storeNames: readonly string[],
  mode: IDBTransactionMode,
  fn: (tx: V2StoreTx) => Promise<void> | void,
): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(storeNames as string[], mode, mode === 'readwrite' ? { durability: 'strict' } : undefined);
    const proxy: V2StoreTx = {
      get: (store, key) => requestToPromise(tx.objectStore(store).get(key)),
      put: (store, value, key) => requestToPromise(key === undefined ? tx.objectStore(store).put(value) : tx.objectStore(store).put(value, key)).then(() => undefined),
      delete: (store, key) => requestToPromise(tx.objectStore(store).delete(key)).then(() => undefined),
      getAll: store => requestToPromise(tx.objectStore(store).getAll()),
      getAllKeys: store => requestToPromise(tx.objectStore(store).getAllKeys()).then(keys => keys.filter((k): k is string => typeof k === 'string')),
    };
    if (storeNames.includes(HISTORY_EVENTS_STORE)) nativeHistory.set(proxy, tx.objectStore(HISTORY_EVENTS_STORE));
    let txTimer: ReturnType<typeof setTimeout> | undefined;
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => { clearTimeout(txTimer); resolve(); };
      tx.onerror = () => { clearTimeout(txTimer); reject(tx.error ?? new Error('indexedDB transaction failed')); };
      tx.onabort = () => { clearTimeout(txTimer); reject(tx.error ?? new Error('indexedDB transaction aborted')); };
      // 事务挂起看门狗：超时 abort 整批回滚并明确报错，不让写队列永久堵死。
      // 回滚是安全的——未 committed 的批本来就不算落盘，调用方按失败处理。
      txTimer = setTimeout(() => {
        try { tx.abort(); } catch { /* 已结束 */ }
        reject(new IdbTimeoutError('transaction', IDB_TX_TIMEOUT_MS));
      }, IDB_TX_TIMEOUT_MS);
    });
    void done.catch(() => undefined);
    try {
      await fn(proxy);
    } catch (e) {
      try { tx.abort(); } catch { /* 已结束的事务 abort 会抛，忽略 */ }
      await done.catch(() => undefined);
      throw e;
    }
    await done;
  } finally {
    db.close();
  }
}

/**
 * v2 多 store 事务入口：迁移与 execute 的提交都走这里，同一事务写状态 + revision +
 * 操作记录 + 结果 + 备份（策略 §4.1）。无后端时抛错，调用方按 STORAGE_UNAVAILABLE 处理。
 */
/** A generic transaction cannot write the snapshot namespace. The codec is
 * the only holder of the raw transaction capability. Staged proof is private
 * to this transaction and is published only after the backend completes.
 * This is an application ownership boundary, not an external tamper barrier. */
interface SnapshotTxContext {
  raw: V2StoreTx;
  mode: IDBTransactionMode;
  attempted: boolean;
  committedProof?: SnapshotProof | null;
}
const snapshotContexts = new WeakMap<V2StoreTx, SnapshotTxContext>();
function snapshotWriter(tx: V2StoreTx): SnapshotTxContext {
  const ctx = snapshotContexts.get(tx);
  if (!ctx || ctx.mode !== 'readwrite' || ctx.attempted) throw new Error('snapshot write requires one owned readwrite transaction');
  ctx.attempted = true;
  return ctx;
}
function rejectReserved(store: string, key: string | undefined) {
  if (store === STORE_NAME && key !== undefined && isSnapshotKey(key)) throw new Error('reserved snapshot key: use snapshot CAS');
}
export async function runV2Transaction(
  storeNames: readonly string[],
  mode: IDBTransactionMode,
  fn: (tx: V2StoreTx) => Promise<void> | void,
): Promise<void> {
  const backend = injectedBackend;
  if (!backend && !idbSupported()) throw new Error('IDB v2 unavailable: no indexedDB and no injected backend');
  const backendVersion = proofBackendVersion;
  let staged: SnapshotTxContext | undefined;
  const guarded = async (raw: V2StoreTx) => {
    const tx: V2StoreTx = {
      get: (store, key) => raw.get(store, key),
      getAll: store => raw.getAll(store),
      ...(raw.getAllKeys ? { getAllKeys: (store: string) => raw.getAllKeys!(store) } : {}),
      put: async (store, value, key) => { rejectReserved(store, key); await raw.put(store, value, key); },
      delete: async (store, key) => { rejectReserved(store, key); await raw.delete(store, key); },
    };
    const ctx: SnapshotTxContext = { raw, mode, attempted: false };
    staged = ctx;
    snapshotContexts.set(tx, ctx);
    try { await fn(tx); } finally { snapshotContexts.delete(tx); }
  };
  if (backend) await backend.runTransaction(storeNames, mode, guarded);
  else await realBackendRunTransaction(storeNames, mode, guarded);
  // Snapshot writes share the same IDB store and complete in its serialized
  // order. A read finishing before this commit must not suppress its proof.
  // Only a test-backend reset invalidates an in-flight publication.
  if (staged?.committedProof !== undefined && proofBackendVersion === backendVersion) publishVerified(staged.committedProof);
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, mode);
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        try { tx.abort(); } catch { /* 已结束 */ }
        reject(new IdbTimeoutError('transaction', IDB_TX_TIMEOUT_MS));
      }, IDB_TX_TIMEOUT_MS);
      tx.oncomplete = () => { clearTimeout(timer); resolve(); };
      tx.onerror = () => { clearTimeout(timer); reject(tx.error ?? new Error('indexedDB transaction failed')); };
      tx.onabort = () => { clearTimeout(timer); reject(tx.error ?? new Error('indexedDB transaction aborted')); };
    });
    void done.catch(() => undefined);
    const result = await requestToPromise(fn(tx.objectStore(STORE_NAME)));
    await done;
    return result;
  } finally {
    db.close();
  }
}

/** Single committed proof, not a second disk authority. A generic export read
 * never rebases it. A failed/aborted transaction cannot publish or erase it.
 * Explicit verified read at boot is the only read-side rebase. */
interface SnapshotProof { json: string; manifest: Manifest }
let verifiedHead: SnapshotProof | null = null;
// Read-only identity for a same-tab stop checkpoint. Never mint or rebase a proof.
export function verifiedSnapshotGeneration(expected: string | null | undefined): string | undefined {
  return verifiedHead && verifiedHead.json === expected ? verifiedHead.manifest.generation : undefined;
}
let proofEpoch = 0;
let proofBackendVersion = 0;
function publishVerified(proof: SnapshotProof | null) {
  verifiedHead = proof;
  proofEpoch++;
}
function resetVerifiedHead() { proofBackendVersion++; publishVerified(null); }
function proofOf(snapshot: Snapshot): SnapshotProof | null {
  return snapshot.json !== null && snapshot.root && typeof snapshot.root !== 'string' && snapshot.root.generation
    ? {json:snapshot.json, manifest:snapshot.root} : null;
}
export async function readVerifiedSavesJson(): Promise<string | null> {
  const epoch = proofEpoch;
  if (injectedSavesJsonBackend) return injectedSavesJsonBackend.readSavesJson();
  const result: {snapshot?: Snapshot} = {};
  await runV2Transaction([STORE_NAME], 'readonly', async tx => { result.snapshot = await readSnapshotInTx(tx); });
  if (result.snapshot && proofEpoch === epoch) publishVerified(proofOf(result.snapshot));
  return result.snapshot?.json ?? null;
}
/** Logical JSON interface; the physical representation is private to the codec. */
export async function readSavesJson(): Promise<string | null> {
  if (injectedSavesJsonBackend) return injectedSavesJsonBackend.readSavesJson();
  let json: string | null = null;
  await runV2Transaction([STORE_NAME], 'readonly', async tx => { json = (await readSnapshotInTx(tx)).json; });
  return json;
}

/** 快照抢救只读枚举：严格读失败后逐槽重构 + 残存原文。
 * 注入的 v1 测试后端没有物理记录，返回 null（抢救不适用）。 */
export async function readSnapshotSalvage(): Promise<SnapshotSalvage | null> {
  if (injectedSavesJsonBackend) return null;
  let salvage: SnapshotSalvage | null = null;
  await runV2Transaction([STORE_NAME], 'readonly', async tx => { salvage = await salvageSnapshotInTx(tx); });
  return salvage;
}

/** 抢救恢复写：物理现场（root+全部记录）逐字未变才替换，变了拒绝，
 * 不拿抢救结果盖掉另一标签刚推进的盘。json=null 表示放弃损坏现场清根。 */
export async function compareAndReplaceSalvage(expected: SnapshotSalvage, json: string | null): Promise<boolean> {
  if (injectedSavesJsonBackend) return false;
  let matched = false;
  await runV2Transaction([STORE_NAME], 'readwrite', async tx => {
    const current = await salvageSnapshotInTx(tx);
    if (!sameSalvageScene(expected, current)) return;
    const ctx = snapshotWriter(tx);
    let sentinel = '\u0000wanshi-salvage-scene\u0000' + current.records.size;
    if (json === sentinel) sentinel += 'x';
    const previous: Snapshot = {
      json: sentinel,
      root: (current.rootRaw ?? null) as Snapshot['root'],
      records: current.records as Map<string, string>,
    };
    ctx.committedProof = proofOf(await replaceSnapshotInTx(ctx.raw, previous, json));
    matched = true;
  });
  return matched;
}

/** Compatibility API; no application writer uses this unconditional entry. */
export async function writeSavesJson(json: string): Promise<void> {
  if (injectedSavesJsonBackend) return injectedSavesJsonBackend.writeSavesJson(json);
  await runV2Transaction([STORE_NAME], 'readwrite', async tx => {
    const ctx = snapshotWriter(tx);
    ctx.committedProof = proofOf(await replaceSnapshotInTx(ctx.raw, await readSnapshotInTx(tx), json));
  });
}

export async function writeSavesJsonIfChanged(json: string): Promise<boolean> {
  if (injectedSavesJsonBackend) return injectedSavesJsonBackend.writeSavesJsonIfChanged(json);
  let changed = false;
  await runV2Transaction([STORE_NAME], 'readwrite', async tx => {
    const ctx = snapshotWriter(tx);
    const previous = await readSnapshotInTx(tx);
    changed = previous.json !== json;
    // A no-op maintenance call must not silently rebase a live writer.
    if (changed) ctx.committedProof = proofOf(await replaceSnapshotInTx(ctx.raw, previous, json));
  });
  return changed;
}

/** Host snapshot compare/write inside the caller's multi-store transaction.
 * Stage the proof here, publish it exclusively in runV2Transaction after commit. */
export const SAVES_SNAPSHOT_STORE = STORE_NAME;
export async function compareAndSwapSavesJsonInTx(tx: V2StoreTx, expected: string | null, json: string): Promise<boolean> {
  const ctx = snapshotWriter(tx);
  const proof = verifiedHead;
  if (injectedSavesJsonBackend) {
    const raw = await tx.get(STORE_NAME, SAVES_KEY);
    const current = raw === undefined ? null : raw;
    if (current !== expected) return false;
    if (current !== json) await ctx.raw.put(STORE_NAME, json, SAVES_KEY);
    return true;
  }
  const previous = await readSnapshotInTx(tx);
  if (previous.json !== expected || (proof?.json === expected && JSON.stringify(previous.root) !== JSON.stringify(proof.manifest))) return false;
  ctx.committedProof = proofOf(await replaceSnapshotInTx(ctx.raw, previous, json));
  return true;
}


/** 统一权威同步：kv 快照是读权威，slots 记录是门内基线——裸 CAS 保存时
 * 同事务把 slots 跟上快照（原生槽首次保存即入册，改过的槽 state 全量同步、
 * revision+1，删掉的槽同事务删记录），门内基线不再是越跑越旧的子集投影。
 * 迁移记录与种子镜像保留原记录的；解析不了的快照不猜、跳过同步（CAS 本身照常）。 */
export async function syncSlotRecordsFromSnapshotInTx(tx: V2StoreTx, prevJson: string | null, nextJson: string): Promise<void> {
  type SlotLike = { id?: unknown; name?: unknown; state?: unknown; savedAt?: unknown; storeId?: unknown; branchId?: unknown; revision?: unknown; canonicalSaveId?: unknown; migrationVersion?: unknown };
  const parseSlots = (json: string | null): Map<string, SlotLike> => {
    const map = new Map<string, SlotLike>();
    if (!json) return map;
    try {
      const parsed = JSON.parse(json) as { slots?: unknown };
      if (Array.isArray(parsed.slots)) {
        for (const s of parsed.slots as SlotLike[]) if (s && typeof s.id === 'string') map.set(s.id, s);
      }
    } catch { /* 解析不了不猜 */ }
    return map;
  };
  const prev = parseSlots(prevJson);
  const next = parseSlots(nextJson);
  if (!next.size && !prev.size) return;
  for (const [id, slot] of next) {
    if (JSON.stringify(prev.get(id)) === JSON.stringify(slot)) continue;
    const existing = await tx.get('slots', id) as Record<string, unknown> | undefined;
    const state = (slot.state ?? null) as { worldSeed?: unknown; updatedAt?: unknown } | null;
    await tx.put('slots', {
      ...(existing ?? {}),
      id,
      name: typeof slot.name === 'string' ? slot.name : (existing?.name ?? '存档'),
      state: slot.state ?? null,
      savedAt: typeof slot.savedAt === 'string' ? slot.savedAt : new Date().toISOString(),
      storeId: typeof slot.storeId === 'string' ? slot.storeId : STORE_ID,
      branchId: typeof slot.branchId === 'string' ? slot.branchId : 'main',
      revision: existing ? (typeof existing.revision === 'number' ? existing.revision + 1 : 1)
        : (typeof slot.revision === 'number' ? slot.revision : 0),
      canonicalSaveId: typeof slot.canonicalSaveId === 'string' ? slot.canonicalSaveId : id,
      ...(typeof slot.migrationVersion === 'string' ? { migrationVersion: slot.migrationVersion } : {}),
      ...(state && typeof state.worldSeed === 'string' ? { worldSeed: state.worldSeed } : {}),
    });
  }
  for (const id of prev.keys()) {
    if (!next.has(id)) await tx.delete('slots', id);
  }
}

/** Ordinary and history-bearing saves use exactly the same CAS authority. */
export async function compareAndSwapSavesJson(expected: string | null, json: string): Promise<boolean> {
  if (injectedSavesJsonBackend) {
    if (!injectedSavesJsonBackend.compareAndSwapSavesJson) throw new Error('CAS test backend not supplied');
    return injectedSavesJsonBackend.compareAndSwapSavesJson(expected, json);
  }
  let matched = false;
  await runV2Transaction([STORE_NAME, 'slots'], 'readwrite', async tx => {
    matched = await compareAndSwapSavesJsonInTx(tx, expected, json);
    if (matched) await syncSlotRecordsFromSnapshotInTx(tx, expected, json);
  });
  return matched;
}

/** Explicit message-page commit; same store, same gate, no stale retry. */
export async function compareAndSwapMessagePage(expected: string | null, json: string, slotId: string, index: number): Promise<boolean> {
  const proof = verifiedHead;
  const change = expected !== null && proof?.json === expected ? preparePageChange(expected, json, proof.manifest, slotId, index) : null;
  if (!change || injectedSavesJsonBackend) return compareAndSwapSavesJson(expected, json);
  let matched = false;
  await runV2Transaction([STORE_NAME, 'slots'], 'readwrite', async tx => {
    const ctx = snapshotWriter(tx);
    matched = await applyPageChangeInTx(ctx.raw, change);
    if (matched) {
      ctx.committedProof = {json, manifest:change.next};
      await syncSlotRecordsFromSnapshotInTx(tx, expected, json);
    }
  });
  return matched;
}

/** kv 通用读（冷段等前缀键记录；无记录返回 null）。 */
export function readKv(key: string): Promise<unknown> {
  return withStore('readonly', store => store.get(key)).then(v => v ?? null);
}

/** kv 通用写（调用方自带前缀隔离，勿与 saves 键冲突）。 */
export function writeKv(key: string, value: unknown): Promise<void> {
  if (isSnapshotKey(key)) return Promise.reject(new Error('reserved snapshot key'));
  return withStore('readwrite', store => store.put(value, key)).then(() => undefined);
}

/** kv 通用删。 */
export function deleteKv(key: string): Promise<void> {
  if (isSnapshotKey(key)) return Promise.reject(new Error('reserved snapshot key'));
  return withStore('readwrite', store => store.delete(key)).then(() => undefined);
}

/** kv 前缀扫描键名（REPORT-130 删档清冷段孤儿；只返字符串键）。 */
export function listKvKeys(prefix: string): Promise<string[]> {
  return withStore('readonly', store =>
    store.getAllKeys(IDBKeyRange.bound(prefix, `${prefix}￿`)),
  ).then(keys => keys.filter((k): k is string => typeof k === 'string'));
}

/** 删存档记录（迁移失败回滚、或清理时用）。 */
export async function deleteSavesJson(): Promise<void> {
  if (injectedSavesJsonBackend) return injectedSavesJsonBackend.deleteSavesJson();
  await runV2Transaction([STORE_NAME], 'readwrite', async tx => {
    const ctx = snapshotWriter(tx);
    ctx.committedProof = proofOf(await replaceSnapshotInTx(ctx.raw, await readSnapshotInTx(tx), null));
  });
}

/* —— 历史与时间持久化（C10-wire，第 24 模块接线） —— */

export const HISTORY_EVENTS_STORE = 'history_events';
export const HISTORY_HOT_STORE = 'history_hot';

// Keep native capabilities private. Injected transaction ports and older
// databases without the exact v3 compound index retain the original scan.
const nativeHistory = new WeakMap<V2StoreTx, IDBObjectStore>();
function scopeIndex(tx: V2StoreTx, scope: HistoryScopeInput): IDBIndex | null {
  const store = nativeHistory.get(snapshotContexts.get(tx)?.raw ?? tx);
  if (!store?.indexNames.contains('byScope') || store.keyPath !== 'key'
      || typeof scope.slotId !== 'string' || typeof scope.branchId !== 'string') return null;
  const index = store.index('byScope');
  const path = index.keyPath;
  return Array.isArray(path) && path.length === 2 && path[0] === 'slotId' && path[1] === 'branchId' ? index : null;
}

export interface HistoryScopeInput {
  readonly storeId: string;
  readonly slotId: string;
  readonly branchId: string;
}

function historyStateKey(scope: HistoryScopeInput): string {
  return scope.slotId + ':' + scope.branchId;
}

/** history_hot 的记录键（门内处理器在同一事务里读写同一条热记录时共用）。 */
export function historyHotKey(scope: HistoryScopeInput): string {
  return historyStateKey(scope);
}

/** history_hot 里一条记录：热投影 + 已提交世界时钟 + 待核对跨度 + 归档计数（缺条检测用）。 */
export interface StoredHistoryState {
  readonly id: string;
  readonly storeId: string;
  readonly slotId: string;
  readonly branchId: string;
  readonly revision: number;
  readonly hot: HotProjection;
  readonly clock: WorldClockState | null;
  readonly archivedCount: number;
  readonly pendingSpans: readonly PendingSpanVerdict[];
}

/** Reading for display/verification needs all versions in this scope. The
 * commit gate only consults duplicate keys and their direct predecessors;
 * validate cardinality independently in that same transaction. */
export async function archiveRowsInTx(tx: V2StoreTx, scope: HistoryScopeInput, keys?: Set<string>) {
  const index = scopeIndex(tx, scope);
  const matches = (raw: unknown): raw is ArchivedEvent => !!raw && typeof raw === 'object'
    && (raw as Record<string, unknown>).slotId === scope.slotId
    && (raw as ArchivedEvent).branchId === scope.branchId;
  if (!index) return (await tx.getAll(HISTORY_EVENTS_STORE)).filter(matches);
  if (!keys) return requestToPromise(index.getAll([scope.slotId, scope.branchId])) as Promise<ArchivedEvent[]>;
  const ids = [...keys], rows: ArchivedEvent[] = [];
  for (let i = 0; i < ids.length; i += 32) {
    const group = await Promise.all(ids.slice(i, i + 32).map(key => tx.get(HISTORY_EVENTS_STORE, key)));
    rows.push(...group.filter(matches));
  }
  return rows;
}

export async function archiveCountInTx(tx: V2StoreTx, scope: HistoryScopeInput): Promise<number> {
  const index = scopeIndex(tx, scope);
  return index ? requestToPromise(index.count([scope.slotId, scope.branchId])) : (await archiveRowsInTx(tx, scope)).length;
}

// Stage each overflow in the caller's atomic transaction before evicting it.
// The final hot projection is written once, not once per event.
export async function stageArchiveInTx(
  tx: V2StoreTx, scope: HistoryScopeInput, records: readonly ArchivedEvent[],
  legacyIds?: Readonly<Record<string, string>>,
): Promise<void> {
  for (const record of records) {
    const existing = await tx.get(HISTORY_EVENTS_STORE, record.key) as ArchivedEvent | undefined;
    if (existing && ((existing as ArchivedEvent & { slotId?: string }).slotId !== scope.slotId || existing.branchId !== scope.branchId)) {
      throw new Error('archive key belongs to another slot or branch: ' + record.key);
    }
    if (existing && existing.fingerprint !== record.fingerprint) {
      throw new Error('archive conflict for ' + record.key + ': same event version with different content');
    }
    const legacyId = legacyIds?.[record.eventId];
    await tx.put(HISTORY_EVENTS_STORE, { ...record, ...(legacyId ? { legacyId } : {}), slotId: scope.slotId });
  }
}

/**
 * 事务内写历史（门内 history.* 处理器与 commitHistoryWriteSet 共用）：
 * 归档记录 + 热投影 + revision + 时钟 + 待核对跨度写进调用方已打开的事务，
 * 与槽 tx 记录同一事务提交、同一事务回滚。归档同 key 异内容直接抛错。
 * legacyIds：eventId → 旧 eventLog id，只挂到本批新归档的记录上，供跨轮修订回查。
 */
export async function commitHistoryWriteSetInTx(
  tx: V2StoreTx,
  scope: HistoryScopeInput,
  writeSet: HistoryWriteSet,
  clock: WorldClockState | null,
  pendingSpans: readonly PendingSpanVerdict[],
  legacyIds?: Readonly<Record<string, string>>,
): Promise<void> {
  if (writeSet.archived.length) await stageArchiveInTx(tx, scope, writeSet.archived, legacyIds);
  const archivedCount = await archiveCountInTx(tx, scope);
  const state: StoredHistoryState = {
    id: historyStateKey(scope),
    storeId: scope.storeId,
    slotId: scope.slotId,
    branchId: scope.branchId,
    revision: writeSet.revision,
    hot: writeSet.hot,
    clock,
    archivedCount,
    pendingSpans,
  };
  await tx.put(HISTORY_HOT_STORE, state);
}

/**
 * HistoryTransactionPort 的 IDB 实现：归档记录 + 热投影 + revision + 时钟 + 待核对跨度
 * 在同一个 readwrite 事务里提交；runV2Transaction 只在事务 oncomplete 后 resolve，
 * 所以返回成功即已落盘。归档同 key 异内容直接抛错（事务 abort，整批回滚，热区原样保留）。
 * 注意：这是端口本身（门内处理器经 commitHistoryWriteSetInTx 复用同一段写逻辑），
 * 生产落盘只许经 execute(batch) 的 history.* 处理器调用它——flush/storage 不再直调。
 */
export async function commitHistoryWriteSet(
  scope: HistoryScopeInput,
  writeSet: HistoryWriteSet,
  clock: WorldClockState | null,
  pendingSpans: readonly PendingSpanVerdict[],
): Promise<HistoryCommitResult> {
  try {
    await runV2Transaction([HISTORY_EVENTS_STORE, HISTORY_HOT_STORE], 'readwrite', async tx => {
      await commitHistoryWriteSetInTx(tx, scope, writeSet, clock, pendingSpans);
    });
    return { ok: true, receipt: { revision: writeSet.revision, hotCount: writeSet.hot.events.length, archivedCount: writeSet.archived.length } };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Header-only reader, never a substitute for restoration or integrity checks. */
export async function readHistoryHot(scope: HistoryScopeInput) {
  let row: StoredHistoryState | undefined;
  try {
    await runV2Transaction([HISTORY_HOT_STORE], 'readonly', async tx => {
      row = await tx.get(HISTORY_HOT_STORE, historyStateKey(scope)) as StoredHistoryState | undefined;
    });
    return { ok: true as const, hot: row?.hot ?? emptyHotProjection(scope), clock: row?.clock ?? null };
  } catch (e) {
    return { ok: false as const, reason: e instanceof Error ? e.message : String(e) };
  }
}

export type ReadHistoryStateResult =
  | {
    readonly ok: true;
    readonly hot: HotProjection;
    readonly archive: ArchiveIndex;
    readonly clock: WorldClockState | null;
    readonly pendingSpans: readonly PendingSpanVerdict[];
    readonly archivedCount: number;
  }
  | { readonly ok: false; readonly reason: string };

/** 读回热投影 + 归档 + 时钟（不验指纹；验指纹是 restoreHistory 的事）。无记录即空历史。 */
export async function readHistoryState(scope: HistoryScopeInput): Promise<ReadHistoryStateResult> {
  try {
    let hotRecord: StoredHistoryState | undefined;
    let all: unknown[] = [];
    await runV2Transaction([HISTORY_EVENTS_STORE, HISTORY_HOT_STORE], 'readonly', async tx => {
      hotRecord = await tx.get(HISTORY_HOT_STORE, historyStateKey(scope)) as StoredHistoryState | undefined;
      all = await archiveRowsInTx(tx, scope);
    });
    const records: Record<string, ArchivedEvent> = {};
    for (const raw of all) {
      if (!raw || typeof raw !== 'object') continue;
      const rec = raw as ArchivedEvent & { slotId?: string };
      if (rec.slotId !== scope.slotId || rec.branchId !== scope.branchId) continue;
      records[rec.key] = {
        eventId: rec.eventId,
        version: rec.version,
        key: rec.key,
        branchId: rec.branchId,
        sequence: rec.sequence,
        fingerprint: rec.fingerprint,
        event: rec.event,
        ...(rec.legacyId ? { legacyId: rec.legacyId } : {}),
      };
    }
    if (!hotRecord) {
      return {
        ok: true,
        hot: emptyHotProjection(scope),
        archive: { ...scope, revision: 0, records },
        clock: null,
        pendingSpans: [],
        archivedCount: Object.keys(records).length,
      };
    }
    return {
      ok: true,
      hot: hotRecord.hot,
      archive: { storeId: scope.storeId, slotId: scope.slotId, branchId: scope.branchId, revision: hotRecord.revision, records },
      clock: hotRecord.clock ?? null,
      pendingSpans: hotRecord.pendingSpans ?? [],
      archivedCount: hotRecord.archivedCount,
    };
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

export type RestoreHistoryResult =
  | {
    readonly ok: true;
    readonly hot: HotProjection;
    readonly archive: ArchiveIndex;
    readonly clock: WorldClockState | null;
    readonly pendingSpans: readonly PendingSpanVerdict[];
  }
  | { readonly ok: false; readonly reason: string; readonly missing?: readonly string[]; readonly tampered?: readonly string[] };

/**
 * 从 IDB 恢复历史：热区与归档逐条重算 SHA-256，缺条（归档计数对不上）或篡改
 * （指纹对不上）都明确报历史不完整，不静默返回空结果。
 */
export async function restoreHistory(scope: HistoryScopeInput): Promise<RestoreHistoryResult> {
  const read = await readHistoryState(scope);
  if (!read.ok) return { ok: false, reason: read.reason };
  const tampered: string[] = [];
  for (const event of read.hot.events) {
    if (!(await verifyEventFingerprint(event))) tampered.push(versionKey(event.eventId, event.revision));
  }
  for (const record of Object.values(read.archive.records)) {
    if (!(await verifyEventFingerprint(record.event))) tampered.push(record.key);
  }
  if (tampered.length) {
    return { ok: false, reason: 'archive integrity check failed; history is incomplete', tampered };
  }
  const actualArchived = Object.keys(read.archive.records).length;
  if (actualArchived !== read.archivedCount) {
    return {
      ok: false,
      reason: 'archive is missing records; history is incomplete',
      missing: ['archived record count mismatch: expected ' + read.archivedCount + ', found ' + actualArchived],
    };
  }
  return { ok: true, hot: read.hot, archive: read.archive, clock: read.clock, pendingSpans: read.pendingSpans };
}
