// MIND 冷段持久化事务编排（REPORT-128，127 计划派生的下一环）：
// planColdSplit 只出计划、splitColdHot 只出段，此前无人保证
// 「段真落盘了才丢热层条目」。本层注入式存储接口（宿主接
// IDB 时实现 put/get/delete），事务顺序钉死：
//   计划→分层→逐段 put→逐段回读核 id/校验和/条数→全过才
//   交热层状态；任一步失败/抛错/回读不符，原状态同引用
//   返回（条目一条不丢），已写段保留，禁止未证明无引用时删除。
// 读档：按 manifest 逐段 get，缺段/坏段/get 抛错都交
// mergeCold 的 assess 判 degraded 可玩，不因存储抖动拒档。
// 不改状态形状、不接生产开关——宿主接线仍归宿主裁决。
import {
  assessCold, mergeCold, sameColdSegment, splitColdHot,
  type MergeColdResult, type MindColdSegment,
} from './coldHotWire';
import { planColdSplit, type ColdPlanOptions } from './coldPlan';
import type { MindBundleData, SceneSnapshot } from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

/** 宿主冷段存储（IDB 独立 store 实现此三法即可）。 */
export interface MindColdStore {
  put(seg: MindColdSegment): Promise<void>;
  get(id: string): Promise<MindColdSegment | null | undefined>;
  delete?(id: string): Promise<void>;
}

export interface PersistColdResult<T extends S> {
  ok: boolean;
  /** true=已分层且段落盘校验通过，state 为热层；false=未分层。 */
  split: boolean;
  reason: string;
  state: T;
  segments: number;
}

const isStore = (v: unknown): v is MindColdStore =>
  !!v && typeof v === 'object'
  && typeof (v as MindColdStore).put === 'function'
  && typeof (v as MindColdStore).get === 'function';

export async function persistColdSplit<T extends S>(
  state: T,
  store: MindColdStore,
  opts: ColdPlanOptions = {},
): Promise<PersistColdResult<T>> {
  const fail = (reason: string): PersistColdResult<T> => ({
    ok: false, split: false, reason, state, segments: 0,
  });
  if (!isStore(store)) return fail('bad-store');
  const plan = planColdSplit(state, opts);
  if (!plan.needed)
    return { ok: true, split: false, reason: plan.reason, state, segments: 0 };
  const r = splitColdHot(state, plan.splitOptions);
  if (!r.ok) return fail(r.reason ?? 'split-failed');
  if (!r.segments.length)
    return { ok: true, split: false, reason: 'no-segments', state, segments: 0 };

  // Content-addressed segments can already be referenced by another tab.
  // A failed attempt must not delete them. Orphan GC needs a separate proof
  // of reachability, not a per-attempt rollback list.
  try {
    for (const seg of r.segments) await store.put(seg);
    const readback: MindColdSegment[] = [];
    for (const seg of r.segments) {
      const back = await store.get(seg.id);
      if (!back || !sameColdSegment(back, seg)) {
        return fail(`readback-mismatch:${seg.id}`);
      }
      readback.push(back);
    }
    // Recompute the checksum from the actual stored content, validate shape
    // and counts against the manifest; a copied checksum field is not proof.
    const assessed = assessCold(r.state, readback);
    if (assessed.mode !== 'full' || assessed.unknown.length || assessed.okSegments.length !== r.segments.length) {
      return fail('readback-integrity');
    }
  } catch (e) {
    return fail(`store-error:${e instanceof Error ? e.message : 'unknown'}`);
  }
  return {
    ok: true, split: true, reason: plan.reason,
    state: r.state, segments: r.segments.length,
  };
}

export async function loadColdFromStore<T extends S>(
  state: T,
  store: MindColdStore,
): Promise<MergeColdResult<T>> {
  if (!isStore(store))
    return {
      mode: 'reject', playable: false, missing: [], corrupt: [],
      okSegments: [], unknown: [], notice: null,
      reason: 'bad-store', ok: false, state, conflicts: 0,
    };
  const metas = state?.mind?.coldManifest?.segments;
  if (!Array.isArray(metas) || !metas.length)
    return mergeCold(state, []);
  const segments: MindColdSegment[] = [];
  for (const meta of metas) {
    if (!meta || typeof meta.id !== 'string') continue;
    try {
      const seg = await store.get(meta.id);
      if (seg) segments.push(seg);
    } catch { /* get 抛错按缺段处理，assess 判 degraded */ }
  }
  return mergeCold(state, segments);
}
