// 存档的 IndexedDB 后端（142 号，绽定：对照 DeepSeek chat-demo，把存档槽搬出 localStorage）。
// 只存一件东西：全部存档槽拼成的那份 JSON（与 localStorage 的 wanshi.saves.v1 同款内容）。
// 零依赖，只用浏览器原生 IndexedDB API；Bun 测试环境没有 indexedDB，调用方回退到 localStorage。
const DB_NAME = 'wanshi';
const STORE_NAME = 'kv';
const SAVES_KEY = 'saves';

/** 当前环境能不能用 IndexedDB（隐私模式、被禁、Bun 测试都没有）。 */
export function idbSupported(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && !!indexedDB;
  } catch {
    return false;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    let req: IDBOpenDBRequest;
    try {
      req = indexedDB.open(DB_NAME, 1);
    } catch (e) {
      reject(e instanceof Error ? e : new Error('indexedDB open failed'));
      return;
    }
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
    req.onblocked = () => reject(new Error('indexedDB open blocked'));
  });
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexedDB request failed'));
  });
}

async function withStore<T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    const tx = db.transaction(STORE_NAME, mode);
    const result = await requestToPromise(fn(tx.objectStore(STORE_NAME)));
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('indexedDB transaction failed'));
      tx.onabort = () => reject(tx.error ?? new Error('indexedDB transaction aborted'));
    });
    return result;
  } finally {
    db.close();
  }
}

/** 读存档 JSON；没有返回 null。 */
export function readSavesJson(): Promise<string | null> {
  return withStore('readonly', store => store.get(SAVES_KEY)).then(v => (typeof v === 'string' ? v : null));
}

/** 写存档 JSON。 */
export function writeSavesJson(json: string): Promise<void> {
  return withStore('readwrite', store => store.put(json, SAVES_KEY)).then(() => undefined);
}

/** 删存档记录（迁移失败回滚、或清理时用）。 */
export function deleteSavesJson(): Promise<void> {
  return withStore('readwrite', store => store.delete(SAVES_KEY)).then(() => undefined);
}
