// MIND 冷段 IDB 适配器（REPORT-129，128 事务编排的宿主落点）：
// 复用 saveIdb 既有 kv store，前缀键 mind-cold:<scope>:<segId>
// 按存档作用域隔离——段 id 只在单档内唯一，同 id 两档不串读
// 串删。不升 DB 版本、不新建 store（版本升级与并行主线冲突
// 面大，kv 前缀足够）。坏作用域/坏段 fail-closed：put 拒绝
// （128 编排捕获后原状态不动），get 返 null 按缺段降级。
// 存量损坏值（非段形状）同样读作缺段，不抛错不拒档。
// 不接生产开关——settle/读档何时调用仍归宿主裁决。
import { deleteKv, listKvKeys, readKv, runV2Transaction } from '../saveIdb';
import { sameColdSegment, type MindColdSegment } from './coldHotWire';
import type { MindColdStore } from './coldStore';

/** kv 后端缝（测试注入内存 Map，生产走 saveIdb 真 IDB）。 */
export interface MindColdKv {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** 前缀扫描（删档清孤儿用；缺省则 purge fail-closed 返 0）。 */
  keys?(prefix: string): Promise<string[]>;
}

const realKv: MindColdKv = {
  get: (k) => readKv(k),
  // Atomic immutable insertion. A concurrent identical segment is reusable;
  // a different value at the same key is corruption, not permission to heal.
  put: (k, v) => runV2Transaction(['kv'], 'readwrite', async tx => {
    const old = await tx.get('kv', k);
    if (old === undefined) await tx.put('kv', v, k);
    else if (!sameColdSegment(old, v)) throw new Error('mind-cold: immutable key conflict');
  }),
  delete: (k) => deleteKv(k),
  keys: (p) => listKvKeys(p),
};

/**
 * 删档清孤儿（REPORT-130）：按作用域前缀删全部冷段，返删除数。
 * 作用域经 encodeURIComponent 后前缀以 ':' 收尾，'a' 不串清 'a:b'。
 * 坏作用域/无 keys 缝/后端抛错一律返 0 不抛——删档不被清理拖死，
 * 残段只是孤儿占空间，读档按 manifest 忽略。
 */
export async function purgeMindColdScope(
  scopeId: string,
  kv: MindColdKv = realKv,
): Promise<number> {
  const scope = typeof scopeId === 'string' ? scopeId.trim() : '';
  if (!scope || typeof kv?.keys !== 'function') return 0;
  try {
    const prefix = `mind-cold:${encodeURIComponent(scope)}:`;
    const keys = await kv.keys(prefix);
    let n = 0;
    for (const k of keys) {
      if (typeof k !== 'string' || !k.startsWith(prefix)) continue;
      await kv.delete(k);
      n++;
    }
    return n;
  } catch {
    return 0;
  }
}

const isSegment = (v: unknown): v is MindColdSegment =>
  !!v && typeof v === 'object'
  && typeof (v as MindColdSegment).id === 'string'
  && (v as MindColdSegment).id.length > 0
  && typeof (v as MindColdSegment).checksum === 'string'
  && Array.isArray((v as MindColdSegment).beliefs)
  && Array.isArray((v as MindColdSegment).facts);

export function createMindColdIdbStore(
  scopeId: string,
  kv: MindColdKv = realKv,
): MindColdStore {
  const scope = typeof scopeId === 'string' ? scopeId.trim() : '';
  const key = (id: string) =>
    `mind-cold:${encodeURIComponent(scope)}:${id}`;
  return {
    async put(seg) {
      if (!scope) throw new Error('mind-cold: empty scope');
      if (!isSegment(seg)) throw new Error('mind-cold: bad segment');
      await kv.put(key(seg.id), seg);
    },
    async get(id) {
      if (!scope || typeof id !== 'string' || !id) return null;
      const v = await kv.get(key(id));
      return isSegment(v) && v.id === id ? v : null;
    },
    async delete(id) {
      if (!scope || typeof id !== 'string' || !id) return;
      await kv.delete(key(id));
    },
  };
}
