// MIND 冷热分层纯函数隔离预演（REPORT-071，合流前不接生产 IDB
// 写入路径、不推站；纯函数零模型调用、不改入参）。
//
// 为什么是它：四账本+退役门隔离层已齐（REPORT-070），千轮长档下
// 认知账本全量随槽读写是体积瓶颈；热层保留活动集、冷段独立存储
// +manifest 配对，缺段降级可玩、后到补合并，合流只剩接线裁决。
//
// 口径对实验室 tier.js/coldpack.js/coldDegrade.js/hotpack.js 与
// REPORT-018/019 体积门，不自创：
// - 热层上限 400 信念；archivable 先冷存，仍超界按
//   conf×(1+显著) 升序驱逐；高显著(≥0.8)永不驱逐，超界如实报
//   overflow 不静默丢。appliedIds 永留热层。
// - 冷段独立校验和 + 热层 manifest 配对，错配/篡改明确隔离该段。
// - manifest 在而冷段缺失：热层可玩+明确提示+缺失登记随档，
//   不静默、不拒档；坏段只隔离该段；manifest 本身坏才拒绝
//   （无法知道缺什么，继续=静默丢记忆）。冷段后到补合并，
//   校验和对上才接受，补齐登记清零。
// - 体积门：单档 mind 明文 ≤1MB、整包 ≤4MB（REPORT-019），
//   超限显式报错、不半写（分层失败回原状态）。
// 与实验室的差异（登记，不静默）：
// 1. 生产 bundle 无 decay 层：显著度 salience 与 archivable 名单
//    由宿主注入（键=条目 id，缺 id 用 text），引擎不自算衰减；
//    未注入时显著度按 0、archivable 为空。承诺（含誓言类）/欲望/
//    隔离/裁决/退役/appliedIds 整本留热，只分层认知账本
//    facts/beliefs——誓言永不驱逐由此结构保证，不靠名单。
// 2. 事实另加留热上限（默认同 400）：实验室事实随信念引用冷存，
//    生产信念无事实引用字段；此处被欲望/隔离条目引用的事实与
//    显著≥0.3 的事实留热，其余超界才冷存，引用事实超界报
//    overflowFacts 不静默丢。
// 3. 校验和为同步纯 JS 双种子哈希（浏览器无 node:crypto 同步
//    sha256），只防损坏/错配，不作安全签名；实验室 sha256 截 16。
// 4. 冷段本体为明文 JSON 分段，不搬 coldpack 字典+gzip codec：
//    压缩属 IDB/导出落盘层，合流时在段边界套 codec 即可，
//    manifest/校验和口径不变（实验室打包比 26%/28.1% 为代理值）。
// 5. 段 id=mind-cold:{turn}:{序号}:{校验和}，无 slotId（纯函数
//    不知槽位，宿主落 IDB 时前缀 slotId，同评审稿口径）；
//    重复分层同输入同 id 同校验和（确定性幂等）。
// 6. 已有 manifest 时拒绝再分层（先合并/补齐再分，防孤儿段）；
//    导出包 parseColdHot 严格整档拒绝（缺段/坏段/未知版本），
//    与 IDB 读档的缺段降级是两条路径，不混用。
// 参数（400/0.8/0.3/段 200 条/1MB/4MB）为实验室初始值+工程
// 参数，未经真千轮长档校准。
import {
  MIND_COLD_SEGMENT_ITEMS,
  MIND_FACT_HOT_SALIENCE,
  MIND_MAX_BYTES,
  MIND_MAX_HOT_BELIEFS,
  MIND_MAX_TOTAL_BYTES,
  MIND_SALIENCE_PROTECT,
  SUPPORTED_COLD_MANIFEST_VERSION,
  type MindBelief,
  type MindBundleData,
  type MindColdManifest,
  type MindFact,
  type SceneSnapshot,
} from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

/** 冷段本体（合流时进 IDB 独立 store，热层只留 manifest 登记）。 */
export interface MindColdSegment {
  version: number;
  id: string;
  beliefs: MindBelief[];
  facts: MindFact[];
  checksum: string;
}

export interface SplitColdHotOptions {
  maxHotBeliefs?: number;
  maxHotFacts?: number;
  maxSegmentItems?: number;
  /** 显著度注入：键=条目 id（缺 id 用 text），值 [0,1]。 */
  salience?: Record<string, number>;
  /** 可冷存名单（键同 salience）；高显著者名单内也不驱逐。 */
  archivable?: string[];
  maxMindBytes?: number;
  maxTotalBytes?: number;
  otherBytes?: number;
}

export interface SplitColdHotResult<T extends S> {
  ok: boolean;
  reason?: string;
  state: T;
  segments: MindColdSegment[];
  overflow: number;
  overflowFacts: number;
  hotBeliefs: number;
  coldBeliefs: number;
  coldFacts: number;
}

export type ColdMode = 'no-cold' | 'full' | 'degraded' | 'reject';

export interface AssessColdResult {
  mode: ColdMode;
  playable: boolean;
  missing: string[];
  corrupt: string[];
  okSegments: string[];
  unknown: string[];
  notice: string | null;
  reason?: string;
}

export interface MergeColdResult<T extends S> extends AssessColdResult {
  ok: boolean;
  state: T;
  conflicts: number;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
// 非收窄版：对已类型化入参做坏形状检查时用，避免交集污染类型。
const isRec = (v: unknown): boolean => isObj(v);

// 账本条目形状（REPORT-101）：校验和只防损坏/错配，坏条目段
// 自洽校验和也能过 assess 后在 merge 抛错；条目形状与校验和
// 同查，坏段隔离、坏导出包整档拒绝。
const isFactEntry = (v: unknown): boolean =>
  isObj(v) && typeof v.text === 'string'
  && (v.id === undefined || typeof v.id === 'string')
  && (v.source === undefined || typeof v.source === 'string')
  && (v.turn === undefined || Number.isFinite(v.turn));
const isBeliefEntry = (v: unknown): boolean =>
  isObj(v) && typeof v.text === 'string'
  && typeof v.conf === 'number' && Number.isFinite(v.conf)
  && v.conf >= 0 && v.conf <= 1
  && (v.id === undefined || typeof v.id === 'string')
  && (v.holder === undefined || typeof v.holder === 'string')
  && (v.turn === undefined || Number.isFinite(v.turn));

const canon = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    isObj(x)
      ? Object.fromEntries(
          Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x) ?? '';

/** Exact canonical content equality, not hash equality. JSON object key
 * insertion order is not part of a segment's identity. */
export function sameColdSegment(a: unknown, b: unknown): boolean {
  return canon(a) === canon(b);
}

/** 双种子 cyrb53，输出 16 位 hex；只防损坏/错配，非安全签名。 */
export function coldChecksum(v: unknown): string {
  const s = canon(v);
  const hash = (seed: number): number => {
    let h1 = 0xdeadbeef ^ seed;
    let h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < s.length; i++) {
      const ch = s.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
      ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
      ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return 4294967296 * (2097151 & h2) + (h1 >>> 0);
  };
  return hash(0).toString(16).padStart(14, '0').slice(-8)
    + hash(1).toString(16).padStart(14, '0').slice(-8);
}

const utf8Bytes = (v: unknown): number =>
  new TextEncoder().encode(JSON.stringify(v) ?? '').length;

const beliefKey = (b: MindBelief): string =>
  b.id ?? `${b.holder ?? ''}\0${b.text}`;
const factKey = (f: MindFact): string => f.id ?? f.text;
const salienceOf = (
  salience: Record<string, number>,
  id: string | undefined,
  text: string,
): number => salience[id ?? text] ?? salience[text] ?? 0;

const segmentChecksum = (seg: {
  version: number; beliefs: MindBelief[]; facts: MindFact[];
}): string => coldChecksum({
  version: seg.version, beliefs: seg.beliefs, facts: seg.facts,
});

/** manifest 形状校验：返回错误原因，合法为 null。migrate 与本层共用
 * 同一口径，防两处判定漂移。 */
export function validateColdManifest(raw: unknown): string | null {
  if (!isObj(raw)) return 'coldManifest形状非法';
  if (Object.keys(raw).some((k) => k !== 'version' && k !== 'segments'))
    return 'coldManifest含非白名单字段';
  if (raw.version !== SUPPORTED_COLD_MANIFEST_VERSION)
    return `coldManifest未知版本${String(raw.version)}`;
  if (!Array.isArray(raw.segments) || raw.segments.length === 0
    || raw.segments.length > 1000)
    return 'coldManifest.segments形状非法';
  const ids = new Set<string>();
  for (const m of raw.segments) {
    if (!isObj(m)) return 'coldManifest段登记非对象';
    if (Object.keys(m).some((k) => !['id', 'checksum', 'beliefs',
      'facts', 'bytes'].includes(k)))
      return 'coldManifest段登记含非白名单字段';
    if (typeof m.id !== 'string' || !m.id.trim() || m.id !== m.id.trim()
      || m.id.length > 128)
      return 'coldManifest段id非法';
    if (ids.has(m.id)) return 'coldManifest段id重复';
    ids.add(m.id);
    if (typeof m.checksum !== 'string' || !/^[0-9a-f]{16}$/.test(m.checksum))
      return 'coldManifest段校验和非法';
    if (!Number.isInteger(m.beliefs) || (m.beliefs as number) < 0
      || !Number.isInteger(m.facts) || (m.facts as number) < 0
      || (m.beliefs as number) + (m.facts as number) === 0)
      return 'coldManifest段条数非法';
    if (!Number.isInteger(m.bytes) || (m.bytes as number) <= 0)
      return 'coldManifest段字节数非法';
  }
  return null;
}

export interface MindVolumeResult {
  ok: boolean;
  reason?: string;
  mindBytes: number;
  coldBytes: number;
  totalBytes: number;
}

/** 体积门：单档 mind 明文与整包（mind+冷段+宿主其他字节）双查，
 * 超限显式报错；调用方据此不写，不半写。 */
export function checkMindVolume(
  mind: MindBundleData | undefined,
  segments: readonly MindColdSegment[] = [],
  opts: { maxMindBytes?: number; maxTotalBytes?: number;
    otherBytes?: number } = {},
): MindVolumeResult {
  const maxMind = opts?.maxMindBytes ?? MIND_MAX_BYTES;
  const maxTotal = opts?.maxTotalBytes ?? MIND_MAX_TOTAL_BYTES;
  const other = opts?.otherBytes ?? 0;
  const mindBytes = mind ? utf8Bytes(mind) : 0;
  const coldBytes = Array.isArray(segments)
    ? segments.reduce((a, s) => a + utf8Bytes(s), 0) : 0;
  const totalBytes = mindBytes + coldBytes + other;
  const base = { mindBytes, coldBytes, totalBytes };
  if (!Array.isArray(segments) || (opts != null && !isObj(opts))
    || ![maxMind, maxTotal, other].every(
    (x) => Number.isFinite(x) && x >= 0) || maxMind === 0 || maxTotal === 0)
    return { ok: false, reason: '体积门参数非法', ...base };
  if (mindBytes > maxMind)
    return { ok: false,
      reason: `单档mind超限${mindBytes}>${maxMind}字节，请导出后清理`,
      ...base };
  if (totalBytes > maxTotal)
    return { ok: false,
      reason: `整包超限${totalBytes}>${maxTotal}字节，请导出后清理`,
      ...base };
  return { ok: true, ...base };
}

/** 热冷分层：只分认知账本，其余账本整本留热。无冷存需求时原样
 * 返回入参引用（零迁移）；失败回原状态不半写。 */
export function splitColdHot<T extends S>(
  state: T,
  opts: SplitColdHotOptions = {},
): SplitColdHotResult<T> {
  const fail = (reason: string): SplitColdHotResult<T> => ({
    ok: false, reason, state, segments: [], overflow: 0,
    overflowFacts: 0,
    hotBeliefs: Array.isArray(
      (state as S | null)?.mind?.ledger?.beliefs)
      ? (state as S).mind!.ledger.beliefs.length : 0,
    coldBeliefs: 0, coldFacts: 0,
  });
  if (!isRec(state) || !isRec(opts))
    return fail('分层参数非法：state/opts须为对象');
  const maxHot = opts.maxHotBeliefs ?? MIND_MAX_HOT_BELIEFS;
  const maxHotFacts = opts.maxHotFacts ?? MIND_MAX_HOT_BELIEFS;
  const maxSeg = opts.maxSegmentItems ?? MIND_COLD_SEGMENT_ITEMS;
  const salience = opts.salience ?? {};
  if (!Number.isInteger(maxHot) || maxHot < 0
    || !Number.isInteger(maxHotFacts) || maxHotFacts < 0
    || !Number.isInteger(maxSeg) || maxSeg <= 0)
    return fail('分层参数非法：上限须为界内整数');
  if (!isRec(salience) || Object.values(salience).some(
    (v) => !Number.isFinite(v) || v < 0 || v > 1))
    return fail('分层参数非法：显著度须在[0,1]');
  if (opts.archivable !== undefined
    && (!Array.isArray(opts.archivable)
      || opts.archivable.some((x) => typeof x !== 'string' || !x)))
    return fail('分层参数非法：archivable须为字符串名单');
  const mind = state.mind;
  if (mind !== undefined && (!isRec(mind) || !isRec(mind.ledger)
    || !Array.isArray(mind.ledger.facts)
    || !Array.isArray(mind.ledger.beliefs)
    || !mind.ledger.facts.every(isFactEntry)
    || !mind.ledger.beliefs.every(isBeliefEntry)
    || !Number.isInteger(mind.turn) || mind.turn < 0
    || (mind.desires !== undefined && (!Array.isArray(mind.desires)
      || mind.desires.some((d) => !isRec(d)
        || (d.premiseFacts !== undefined
          && !Array.isArray(d.premiseFacts)))))
    || (mind.held !== undefined && (!Array.isArray(mind.held)
      || mind.held.some((h) => !isRec(h))))))
    return fail('mind形状非法：账本/条目/turn坏形状不分层');
  if (!mind)
    return { ok: true, state, segments: [], overflow: 0,
      overflowFacts: 0, hotBeliefs: 0, coldBeliefs: 0, coldFacts: 0 };
  if (mind.coldManifest)
    return fail('已有冷段登记，先合并补齐再分层（防孤儿段）');

  const beliefs = mind.ledger.beliefs;
  const archivable = new Set(opts.archivable ?? []);
  const salB = (b: MindBelief) => salienceOf(salience, b.id, b.text);
  const protectedB = (b: MindBelief) => salB(b) >= MIND_SALIENCE_PROTECT;
  const coldKeys = new Set<string>();
  for (const b of beliefs)
    if (!protectedB(b)
      && (archivable.has(b.id ?? b.text) || archivable.has(b.text)))
      coldKeys.add(beliefKey(b));
  let hot = beliefs.filter((b) => !coldKeys.has(beliefKey(b)));
  if (hot.length > maxHot) {
    const evictable = hot.filter((b) => !protectedB(b)).sort((a, b) =>
      a.conf * (1 + salB(a)) - b.conf * (1 + salB(b))
      || (a.turn ?? 0) - (b.turn ?? 0)
      || beliefKey(a).localeCompare(beliefKey(b)));
    for (const b of evictable) {
      if (hot.length <= maxHot) break;
      coldKeys.add(beliefKey(b));
      hot = hot.filter((x) => beliefKey(x) !== beliefKey(b));
    }
  }
  const overflow = Math.max(0, hot.length - maxHot);
  const coldBeliefs = beliefs.filter((b) => coldKeys.has(beliefKey(b)));

  // 事实：被欲望/隔离条目引用或显著达线留热，其余超界才冷存
  const referenced = new Set<string>();
  for (const d of mind.desires ?? []) {
    if (d.targetFact) referenced.add(d.targetFact);
    for (const p of d.premiseFacts ?? []) referenced.add(p);
  }
  for (const h of mind.held ?? []) {
    if (h.existingFactId) referenced.add(h.existingFactId);
    if (h.incomingFactId) referenced.add(h.incomingFactId);
  }
  const hotBeliefIds = new Set(hot.map((b) => b.id).filter(Boolean));
  const salF = (f: MindFact) => salienceOf(salience, f.id, f.text);
  const protectedF = (f: MindFact) =>
    (f.id !== undefined && (referenced.has(f.id) || hotBeliefIds.has(f.id)))
    || salF(f) >= MIND_FACT_HOT_SALIENCE;
  const facts = mind.ledger.facts;
  const coldFactKeys = new Set<string>();
  let hotFacts = [...facts];
  if (hotFacts.length > maxHotFacts) {
    const evictable = hotFacts.filter((f) => !protectedF(f)).sort((a, b) =>
      salF(a) - salF(b) || (a.turn ?? 0) - (b.turn ?? 0)
      || factKey(a).localeCompare(factKey(b)));
    for (const f of evictable) {
      if (hotFacts.length <= maxHotFacts) break;
      coldFactKeys.add(factKey(f));
      hotFacts = hotFacts.filter((x) => factKey(x) !== factKey(f));
    }
  }
  const overflowFacts = Math.max(0, hotFacts.length - maxHotFacts);
  const coldFacts = facts.filter((f) => coldFactKeys.has(factKey(f)));

  if (coldBeliefs.length === 0 && coldFacts.length === 0)
    return { ok: true, state, segments: [], overflow, overflowFacts,
      hotBeliefs: hot.length, coldBeliefs: 0, coldFacts: 0 };

  // 分段打包：信念与事实合流按条数帽切段，段 id 确定性
  const items: ({ b: MindBelief } | { f: MindFact })[] = [
    ...coldBeliefs.map((b) => ({ b })),
    ...coldFacts.map((f) => ({ f })),
  ];
  const segments: MindColdSegment[] = [];
  for (let i = 0; i < items.length; i += maxSeg) {
    const chunk = items.slice(i, i + maxSeg);
    const segBeliefs = chunk.flatMap((x) => ('b' in x ? [x.b] : []));
    const segFacts = chunk.flatMap((x) => ('f' in x ? [x.f] : []));
    const checksum = segmentChecksum({
      version: SUPPORTED_COLD_MANIFEST_VERSION,
      beliefs: segBeliefs, facts: segFacts,
    });
    segments.push({
      version: SUPPORTED_COLD_MANIFEST_VERSION,
      id: `mind-cold:${mind.turn}:${segments.length}:${checksum}`,
      beliefs: segBeliefs, facts: segFacts, checksum,
    });
  }
  const manifest: MindColdManifest = {
    version: SUPPORTED_COLD_MANIFEST_VERSION,
    segments: segments.map((s) => ({
      id: s.id, checksum: s.checksum, beliefs: s.beliefs.length,
      facts: s.facts.length, bytes: utf8Bytes(s),
    })),
  };
  const hotMind: MindBundleData = JSON.parse(JSON.stringify(mind));
  hotMind.ledger = { facts: hotFacts, beliefs: hot };
  hotMind.coldManifest = manifest;
  delete hotMind.coldDegrade;
  const volume = checkMindVolume(hotMind, segments, opts);
  if (!volume.ok) return fail(volume.reason ?? '体积门超限');
  return {
    ok: true, state: { ...state, mind: hotMind }, segments,
    overflow, overflowFacts, hotBeliefs: hot.length,
    coldBeliefs: coldBeliefs.length, coldFacts: coldFacts.length,
  };
}

/** 冷段评估（实验室 coldDegrade.assessCold 口径）：无 manifest =
 * 未分层；manifest 坏 = 拒绝；缺段/坏段 = 降级可玩。 */
export function assessCold(
  state: S,
  segments: readonly MindColdSegment[] = [],
): AssessColdResult {
  if (!isRec(state) || !Array.isArray(segments))
    return { mode: 'reject', playable: false, missing: [], corrupt: [],
      okSegments: [], unknown: [], notice: null,
      reason: 'coldSegments形状非法' };
  const manifest = state.mind?.coldManifest;
  const unknownOf = (known: Set<string>) =>
    [...new Set(segments.map((s) => s?.id)
      .filter((id): id is string => typeof id === 'string' && !known.has(id)))];
  if (!manifest)
    return { mode: 'no-cold', playable: true, missing: [], corrupt: [],
      okSegments: [], unknown: unknownOf(new Set()), notice: null };
  const bad = validateColdManifest(manifest);
  if (bad)
    return { mode: 'reject', playable: false, missing: [], corrupt: [],
      okSegments: [], unknown: [], notice: null, reason: bad };
  const byId = new Map<string, MindColdSegment[]>();
  for (const s of segments) {
    if (!isRec(s) || typeof s.id !== 'string') continue;
    byId.set(s.id, [...(byId.get(s.id) ?? []), s]);
  }
  const missing: string[] = [];
  const corrupt: string[] = [];
  const ok: string[] = [];
  for (const m of manifest.segments) {
    const cands = byId.get(m.id);
    if (!cands?.length) { missing.push(m.id); continue; }
    // 校验和对上但 manifest 条数与段本体不一致 = manifest 登记
    // 本身坏（段内容已被校验和证明），拒绝而非隔离该段
    const countMismatch = cands.some((s) =>
      s.version === SUPPORTED_COLD_MANIFEST_VERSION
      && Array.isArray(s.beliefs) && Array.isArray(s.facts)
      && s.beliefs.every(isBeliefEntry) && s.facts.every(isFactEntry)
      && s.checksum === m.checksum
      && segmentChecksum(s) === m.checksum
      && (s.beliefs.length !== m.beliefs || s.facts.length !== m.facts));
    if (countMismatch)
      return { mode: 'reject', playable: false, missing: [],
        corrupt: [], okSegments: [], unknown: [], notice: null,
        reason: 'coldManifest段条数与段本体不一致' };
    const valid = cands.some((s) =>
      s.version === SUPPORTED_COLD_MANIFEST_VERSION
      && Array.isArray(s.beliefs) && Array.isArray(s.facts)
      && s.beliefs.every(isBeliefEntry) && s.facts.every(isFactEntry)
      && s.beliefs.length === m.beliefs && s.facts.length === m.facts
      && s.checksum === m.checksum
      && segmentChecksum(s) === m.checksum);
    // 同 id 出现异校验和版本 = 冲突，整段隔离不猜哪份真
    const conflicted = new Set(cands.map((s) => s.checksum)).size > 1;
    if (valid && !conflicted) ok.push(m.id);
    else corrupt.push(m.id);
  }
  const unknown = unknownOf(new Set(manifest.segments.map((m) => m.id)));
  if (missing.length === 0 && corrupt.length === 0)
    return { mode: 'full', playable: true, missing, corrupt, okSegments: ok,
      unknown, notice: null };
  return {
    mode: 'degraded', playable: true, missing, corrupt, okSegments: ok, unknown,
    notice: `冷记忆缺失 ${missing.length} 段、损坏隔离 ${corrupt.length} 段，热层可继续游玩，旧记忆暂不可见。`,
  };
}

/** 冷段合并/后到补合并：只合并 manifest 登记且校验和对上的段；
 * 同键同内容跳过（重复合并幂等），同键异内容保留热层并计数；
 * 全量补齐清 manifest 与降级登记，降级态登记随档。 */
export function mergeCold<T extends S>(
  state: T,
  segments: readonly MindColdSegment[] = [],
): MergeColdResult<T> {
  const a = assessCold(state, segments);
  if (a.mode === 'no-cold' || a.mode === 'reject' || !state.mind)
    return { ...a, ok: a.mode !== 'reject', state, conflicts: 0 };
  if (!isRec(state.mind.ledger)
    || !Array.isArray(state.mind.ledger.facts)
    || !Array.isArray(state.mind.ledger.beliefs)
    || !state.mind.ledger.facts.every(isFactEntry)
    || !state.mind.ledger.beliefs.every(isBeliefEntry))
    return { ...a, ok: false, state, conflicts: 0,
      reason: 'mind账本条目形状非法' };
  const okIds = new Set(a.okSegments);
  const seenSeg = new Set<string>();
  const mind: MindBundleData = JSON.parse(JSON.stringify(state.mind));
  const beliefByKey = new Map(mind.ledger.beliefs.map(
    (b) => [beliefKey(b), b]));
  const factByKey = new Map(mind.ledger.facts.map((f) => [factKey(f), f]));
  let conflicts = 0;
  for (const seg of segments) {
    if (!okIds.has(seg.id) || seenSeg.has(seg.id)) continue;
    seenSeg.add(seg.id);
    for (const b of seg.beliefs) {
      const k = beliefKey(b);
      const prev = beliefByKey.get(k);
      if (!prev) {
        mind.ledger.beliefs.push(b);
        beliefByKey.set(k, b);
      } else if (canon(prev) !== canon(b)) conflicts++;
    }
    for (const f of seg.facts) {
      const k = factKey(f);
      const prev = factByKey.get(k);
      if (!prev) {
        mind.ledger.facts.push(f);
        factByKey.set(k, f);
      } else if (canon(prev) !== canon(f)) conflicts++;
    }
  }
  if (a.mode === 'full') {
    delete mind.coldManifest;
    delete mind.coldDegrade;
  } else {
    const prev = state.mind.coldDegrade;
    const same = prev
      && canon(prev.missing) === canon(a.missing)
      && canon(prev.corrupt) === canon(a.corrupt);
    // REPORT-260：既有未列计数不静默丢弃（累计口径，
    // manifest 权威集合照常更新名单本身）。
    mind.coldDegrade = {
      missing: a.missing, corrupt: a.corrupt,
      ...(prev?.missingOmitted
        ? { missingOmitted: prev.missingOmitted } : {}),
      ...(prev?.corruptOmitted
        ? { corruptOmitted: prev.corruptOmitted } : {}),
      atTurn: mind.turn,
      acknowledged: same ? prev.acknowledged : false,
    };
  }
  return {
    ...a, ok: true,
    notice: conflicts > 0
      ? `${a.notice ?? ''}冷段同键异内容 ${conflicts} 条已保留热层版本。`
      : a.notice,
    state: { ...state, mind }, conflicts,
  };
}

/** 导出包序列化（热层+冷段一体）：往返一致性由 parseColdHot 验。 */
export function serializeColdHot(
  state: S,
  segments: readonly MindColdSegment[] = [],
): string {
  return JSON.stringify({
    version: SUPPORTED_COLD_MANIFEST_VERSION,
    ...(state.mind ? { mind: state.mind } : {}),
    ...(state.scene ? { scene: state.scene } : {}),
    segments,
  });
}

export interface ParseColdHotResult {
  ok: boolean;
  reason?: string;
  state?: S;
  segments: MindColdSegment[];
}

/** 导出包解析：严格整档拒绝（坏 JSON/未知版本/manifest 坏/缺段/
 * 坏段/未登记段），不半恢复；与 IDB 缺段降级路径分开。 */
export function parseColdHot(text: string): ParseColdHotResult {
  const fail = (reason: string): ParseColdHotResult =>
    ({ ok: false, reason, segments: [] });
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return fail('导出包JSON损坏'); }
  if (!isObj(raw)) return fail('导出包形状非法');
  if (Object.keys(raw).some(
    (k) => !['version', 'mind', 'scene', 'segments'].includes(k)))
    return fail('导出包含非白名单字段');
  if (raw.version !== SUPPORTED_COLD_MANIFEST_VERSION)
    return fail(`导出包未知版本${String(raw.version)}`);
  if (!Array.isArray(raw.segments)) return fail('导出包segments形状非法');
  const segments = raw.segments as MindColdSegment[];
  const state: S = {
    ...(raw.mind !== undefined
      ? { mind: raw.mind as MindBundleData } : {}),
    ...(raw.scene !== undefined
      ? { scene: raw.scene as SceneSnapshot } : {}),
  };
  if (state.mind !== undefined
    && (!isObj(state.mind) || !isObj(state.mind.ledger)
      || !Array.isArray(state.mind.ledger.facts)
      || !Array.isArray(state.mind.ledger.beliefs)
      || !state.mind.ledger.facts.every(isFactEntry)
      || !state.mind.ledger.beliefs.every(isBeliefEntry)))
    return fail('导出包mind形状非法');
  const a = assessCold(state, segments);
  if (a.mode === 'reject') return fail(a.reason ?? 'coldManifest损坏');
  if (a.mode === 'degraded')
    return fail(`导出包冷段不完整：缺失${a.missing.length}段、损坏${a.corrupt.length}段`);
  if (a.unknown.length > 0)
    return fail(`导出包含未登记冷段${a.unknown.length}段`);
  if (a.mode === 'no-cold' && segments.length > 0)
    return fail('导出包无manifest却带冷段');
  return { ok: true, state, segments };
}
