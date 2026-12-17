// MIND 冷段宿主接线编排（REPORT-131，130 删档清理的下一环）：
// settle 后落盘分层、读档后合并此前无人调用——128 事务与
// 129 IDB 适配器就绪但悬空。本层是 App 唯一调用面：
//   coldHostPersist：轮末保存后调，达哨兵才分层落盘；
//   coldHostLoad：开机/切档/接续后调，有 manifest 才合并。
// 默认关零行为变化（同引用返回、零写入）；坏作用域/无 mind
// fail-closed 同引用。scopeId 取存档槽 id（129 登记）。
// 开关开但模型未登记（weak）时账本照常记账分层，投影仍
// fail-closed（115 结论），本层不改变该口径。
import { createMindColdIdbStore, type MindColdKv } from './coldIdb';
import {
  loadColdFromStore, persistColdSplit, type PersistColdResult,
} from './coldStore';
import type { MergeColdResult } from './coldHotWire';
import type { MindBundleData, SceneSnapshot } from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

export interface ColdHostOptions {
  enabled: boolean;
  /** 测试注入内存 kv；生产缺省走 saveIdb 真 IDB。 */
  kv?: MindColdKv;
}

const scopeOf = (slotId: unknown): string =>
  typeof slotId === 'string' ? slotId.trim() : '';

export async function coldHostPersist<T extends S>(
  state: T,
  slotId: string,
  opts: ColdHostOptions,
): Promise<PersistColdResult<T>> {
  const idle = (reason: string): PersistColdResult<T> => ({
    ok: true, split: false, reason, state, segments: 0,
  });
  if (!opts?.enabled) return idle('disabled');
  const scope = scopeOf(slotId);
  if (!scope) return idle('bad-scope');
  if (!state?.mind) return idle('no-mind');
  return persistColdSplit(state, createMindColdIdbStore(scope, opts.kv));
}

export async function coldHostLoad<T extends S>(
  state: T,
  slotId: string,
  opts: ColdHostOptions,
): Promise<MergeColdResult<T>> {
  const idle = (reason: string): MergeColdResult<T> => ({
    mode: 'full', playable: true, missing: [], corrupt: [],
    okSegments: [], unknown: [], notice: null,
    reason, ok: true, state, conflicts: 0,
  });
  if (!opts?.enabled) return idle('disabled');
  const scope = scopeOf(slotId);
  if (!scope) return idle('bad-scope');
  const metas = state?.mind?.coldManifest?.segments;
  if (!Array.isArray(metas) || !metas.length) return idle('no-manifest');
  const r = await loadColdFromStore(
    state, createMindColdIdbStore(scope, opts.kv));
  // reject（坏 store 等）不换状态：原档照常可玩，冷段下次再试。
  return r.ok || r.playable ? r : { ...r, state };
}

/** manifest 登记段 id 集合（REPORT-146）：reject 时 assess 不
 * 给 missing，整批段都不可见，以登记集合为去重键。任一 id
 * 形状坏/重复/超帽则回空集（登记落盘会被 migrate 隔离，
 * 宁可重复通知也不建坏登记）。 */
const manifestSegIds = (state: S | null | undefined): string[] => {
  const segs = state?.mind?.coldManifest?.segments;
  if (!Array.isArray(segs) || segs.length > 1000) return [];
  const ids: string[] = [];
  for (const s of segs) {
    const id = (s as { id?: unknown } | null)?.id;
    if (typeof id !== 'string' || !id || id !== id.trim()
      || id.length > 128 || ids.includes(id)) return [];
    ids.push(id);
  }
  return ids;
};

/** REPORT-147：manifest 在而段 id 形状坏时 146 登记回空集，
 * 确认后同空集永久静默、manifest 再变化测不出。坏 manifest
 * 以内容指纹进 corrupt 作去重键：同内容不再弹，内容变化
 * 指纹变再通知。指纹只作登记键，不冒充真实段 id。 */
const manifestFingerprint = (
  state: S | null | undefined): string | null => {
  const manifest = state?.mind?.coldManifest;
  if (!manifest || typeof manifest !== 'object') return null;
  const segs = (manifest as { segments?: unknown }).segments;
  if (Array.isArray(segs) && segs.length
    && manifestSegIds(state).length === segs.length) return null;
  let raw: string;
  try { raw = JSON.stringify(manifest) ?? ''; } catch { raw = ''; }
  const sample = raw.length > 200000
    ? `${raw.slice(0, 100000)}${raw.slice(-100000)}` : raw;
  let h = 0x811c9dc5;
  for (let i = 0; i < sample.length; i++) {
    h ^= sample.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `manifest-invalid-${raw.length}-${h.toString(16)}`;
};

/** 登记 id 清洗（REPORT-147）：坏条目/重复/超帽不进登记，
 * 免 migrate 隔离 coldDegrade 后每次读档重复通知。 */
const cleanDegradeIds = (
  v: unknown, exclude: readonly string[] = [],
): { ids: string[]; omitted: number } => {
  if (!Array.isArray(v)) return { ids: [], omitted: 0 };
  const out: string[] = [];
  const seen = new Set<string>();
  let omitted = 0;
  for (const x of v) {
    if (typeof x !== 'string' || !x || x !== x.trim()
      || x.length > 128 || exclude.includes(x)
      || seen.has(x)) continue;
    seen.add(x);
    // REPORT-260：超帽不再 break 静默丢弃，未列计数
    // 落档守恒 shown+omitted=合法 distinct 全量。
    if (out.length >= 1000) { omitted++; continue; }
    out.push(x);
  }
  return { ids: out, omitted };
};

/** 当前集合清洗成登记字段（REPORT-260）：未列数取
 * 既有登记与本轮截断较大者（累计不回退、不重复计
 * 同一批超帽），>0 才带键，恰帽无新字段。 */
const degradeFields = (
  cur: { missing: string[]; corrupt: string[] },
  prev?: { missingOmitted?: number; corruptOmitted?: number },
) => {
  const m = cleanDegradeIds(cur.missing);
  const c = cleanDegradeIds(cur.corrupt, m.ids);
  const missingOmitted = Math.max(prev?.missingOmitted ?? 0, m.omitted);
  const corruptOmitted = Math.max(prev?.corruptOmitted ?? 0, c.omitted);
  return {
    missing: m.ids, corrupt: c.ids,
    ...(missingOmitted ? { missingOmitted } : {}),
    ...(corruptOmitted ? { corruptOmitted } : {}),
  };
};

/** 判定/确认共用的当前降级集合（REPORT-148 抽出）：reject
 * 无 missing 以 manifest 段集合为准，坏 manifest 带指纹进
 * corrupt。两处同口径，免确认登记与去重键漂移。 */
const degradeSets = (
  r: MergeColdResult<S>, state: S | null | undefined,
): { missing: string[]; corrupt: string[] } => {
  const rawMissing = Array.isArray(r.missing) ? r.missing : [];
  const missing = r.mode === 'reject' && !rawMissing.length
    ? manifestSegIds(state) : rawMissing;
  const rawCorrupt = Array.isArray(r.corrupt) ? r.corrupt : [];
  const fp = r.mode === 'reject' && !rawMissing.length
    ? manifestFingerprint(state) : null;
  const corrupt = fp && !rawCorrupt.includes(fp)
    ? [...rawCorrupt, fp] : rawCorrupt;
  return { missing, corrupt };
};

const sameIdSet = (a: readonly string[] | undefined,
  b: readonly string[]): boolean => Array.isArray(a)
  && a.length === b.length
  && [...a].sort().join('\n') === [...b].sort().join('\n');

/** REPORT-144：冷段降级玩家通知判定。applyColdLoad 此前不读
 * r.notice，缺段/坏段记忆损失对玩家静默。宿主拿到 load 结果后
 * 调本函数，非空即 notify 明说；同缺段集合已确认过
 * （coldDegrade.acknowledged）不再重复打扰，新缺段再通知。
 * 全量/无 manifest/坏入参一律 null。REPORT-145 App 已接线：
 * notify 后经 acknowledgeColdDegrade 置 acknowledged 并落盘。
 * REPORT-146：reject 无 missing，以 manifest 段集合去重。 */
export function coldHostLoadNotice(
  r: MergeColdResult<S> | null | undefined,
  before: S | null | undefined,
): string | null {
  if (!r || typeof r !== 'object') return null;
  if (r.mode !== 'degraded' && r.mode !== 'reject') return null;
  const cur = degradeSets(r, before);
  if (r.mode === 'degraded' && !cur.missing.length
    && !cur.corrupt.length) return null;
  const prev = before?.mind?.coldDegrade;
  // REPORT-260：去重比清洗后展示集合+未列计数——展示
  // 不变但未列变大是新损失，须再通知；同集合已确认
  // 不重复弹（此前展示帽 1000 与全量比对恒不等）。
  const fields = degradeFields(cur, prev);
  if (prev?.acknowledged
    && sameIdSet(prev.missing, fields.missing)
    && sameIdSet(prev.corrupt, fields.corrupt)
    && (prev.missingOmitted ?? 0) === (fields.missingOmitted ?? 0)
    && (prev.corruptOmitted ?? 0) === (fields.corruptOmitted ?? 0))
    return null;
  const base = typeof r.notice === 'string' && r.notice
    ? r.notice
    : '人物记忆冷段读取异常，热层可继续游玩，旧记忆暂不可见。';
  const omittedTotal = (fields.missingOmitted ?? 0)
    + (fields.corruptOmitted ?? 0);
  return omittedTotal && !base.includes('未列')
    ? `${base}另有 ${omittedTotal} 段登记超上限未列，勿当不存在。`
    : base;
}

/** REPORT-145：玩家已看到降级通知的确认写入面。只置
 * coldDegrade.acknowledged，不清登记（后到补合并据登记清零）；
 * 已确认/坏入参同引用返回，宿主据引用变化决定落盘。
 * 不改原状态（App 里 before 可能就是当前 state 引用）。
 * REPORT-146：reject 且无登记时确认无处落、每次读档重复
 * 通知——带 load 结果调用则建登记（missing=manifest 段
 * 集合，与判定侧去重键一致）；非 reject/无结果不建登记，
 * 无 mind/turn 坏同引用不建坏登记。 */
export function acknowledgeColdDegrade<T extends S>(
  state: T,
  r?: MergeColdResult<S> | null,
): T {
  const deg = state?.mind?.coldDegrade;
  const turn = state?.mind?.turn;
  const turnOk = Number.isInteger(turn) && (turn as number) >= 0;
  if (deg) {
    // REPORT-148：旧登记已确认但集合已变化（reject 时 merge
    // 不更新登记）——只置 acknowledged 会同引用返回，通知
    // 每次读档重复弹。带结果确认须把登记更新到当前集合；
    // 集合未变且已确认才同引用。
    if (r && (r.mode === 'degraded' || r.mode === 'reject')) {
      const fields = degradeFields(degradeSets(r, state), deg);
      if (deg.acknowledged
        && sameIdSet(deg.missing, fields.missing)
        && sameIdSet(deg.corrupt, fields.corrupt)
        && (deg.missingOmitted ?? 0) === (fields.missingOmitted ?? 0)
        && (deg.corruptOmitted ?? 0) === (fields.corruptOmitted ?? 0))
        return state;
      return {
        ...state,
        mind: {
          ...state.mind,
          coldDegrade: {
            ...fields,
            atTurn: turnOk ? turn as number : deg.atTurn,
            acknowledged: true,
          },
        },
      };
    }
    if (deg.acknowledged) return state;
    return {
      ...state,
      mind: {
        ...state.mind,
        coldDegrade: { ...deg, acknowledged: true },
      },
    };
  }
  if (r?.mode !== 'reject' || !state?.mind || !turnOk) return state;
  const fields = degradeFields(degradeSets(r, state));
  return {
    ...state,
    mind: {
      ...state.mind,
      coldDegrade: {
        ...fields, atTurn: turn as number, acknowledged: true,
      },
    },
  };
}
