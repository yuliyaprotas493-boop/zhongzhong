// 世界时间账本（REPORT-150，新领域开辟）：承诺/欲望此前
// 只按轮计时（dueTurn/bornTurn），故事内时间跳跃无账可算，
// 期限只能靠模型记忆——长程必漂。本层给宿主一本确定性
// 时间账：单调 tick（抽象单位，纪元标签与单位换算由世界
// 定义/宿主注入，引擎不认题材词）、期限登记/取消、推进
// 跨越恰好一次触发、推进 id 幂等、投影可见性门
// （public 或 knownBy∩在场，未知可见性 fail-closed）。
// 纯函数不改入参；坏入参同引用拒绝。未接生产 bundle：
// 存档形状、结算行协议、与承诺 dueTurn 的关系待审判裁决
// 后再接线，本文件只证机制。参数帽为工程初始值未校准。

export interface WorldDeadline {
  id: string;
  text: string;
  atTick: number;
  /** 公开期限（人人可知）；与 knownBy 都缺=未知可见性，
   * 投影 fail-closed 不展示，触发本身不受影响。 */
  public?: boolean;
  knownBy?: string[];
  status: 'pending' | 'fired' | 'cancelled';
}

export interface WorldTimeState {
  tick: number;
  /** 纪元/历法标签，宿主注入的展示文本，引擎不解释。 */
  label?: string;
  deadlines: WorldDeadline[];
  /** 已应用推进 id（幂等去重，环形帽）。 */
  appliedAdvanceIds: string[];
  /** 历史剪除的终态期限 id（退役环，帽同推进 id）：
   * 剪除后复用同 id 登记显式拒绝，防旧登记重放复活
   * 再触发（REPORT-154）。可选字段，旧档零迁移。 */
  retiredDeadlineIds?: string[];
  /** REPORT-279：推进 id 环超帽裁剪累计（shown+trimmed=
   * 曾入册全量）；>0 才带键，恰帽/旧档无键不猜数。 */
  appliedAdvanceIdsTrimmed?: number;
  /** REPORT-279：退役环超帽裁剪累计，同上口径；被裁
   * 退役 id 复用防线已缩水，计数明说不假装还在。 */
  retiredDeadlineIdsTrimmed?: number;
  /** tick 0 对应的权威时钟 elapsedTicks（REPORT-167 原点
   * 对齐）：tick 自首轮结算起算、时钟 elapsed 自分支锚点
   * 起算，两原点不同。结算时以供给时钟锚定一次落档，
   * 对账桥换算加此原点；缺失=未锚定，桥判定 unknown
   * 不假设原点 0。可选字段，旧档零迁移。 */
  clockAnchorTicks?: number;
}

export const MIND_DEADLINE_CAP = 500;
/** 终态期限历史保留上限：帽只算 pending，历史超限时
 * 登记新期限顺带剪最旧终态，长程不被历史堵死。 */
export const MIND_DEADLINE_HISTORY_CAP = 1000;
export const MIND_ADVANCE_ID_CAP = 1000;

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const isTick = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const oneLine = (v: string): string => v.replace(/\s+/g, ' ').trim();
const isId = (v: unknown): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= 128;
// 返回账本/触发意图与入参不共享期限对象与 knownBy 数组
// （REPORT-156）：浅拷贝下宿主改意图 knownBy 会串改账本、
// 把秘密期限知情面扩给外人，纯函数口径须深到这一层。
const cloneDeadline = (d: WorldDeadline): WorldDeadline =>
  ({ ...d, ...(d.knownBy ? { knownBy: [...d.knownBy] } : {}) });

const bumpTrimmed = (prev: number | undefined, add: number): number =>
  (Number.isSafeInteger(prev) && (prev as number) > 0 ? prev as number : 0)
  + add;

const validDeadline = (d: unknown): d is WorldDeadline =>
  isObj(d) && isId(d.id) && d.id === (d.id as string).trim()
  && typeof d.text === 'string' && !!d.text.trim()
  && d.text.length <= 200 && isTick(d.atTick)
  && (d.public === undefined || typeof d.public === 'boolean')
  && (d.knownBy === undefined || (Array.isArray(d.knownBy)
    && d.knownBy.length <= 64 && d.knownBy.every(isId)
    && new Set(d.knownBy).size === d.knownBy.length))
  && (d.status === 'pending' || d.status === 'fired'
    || d.status === 'cancelled');

// 状态深校验（REPORT-151）：存档恢复的坏形状（null 条目、
// 重复 id、坏 status、坏标签）一律整账拒绝，不抛错、
// 不重复触发；投影对坏账空串 fail-closed。
const validState = (s: unknown): s is WorldTimeState =>
  isObj(s) && isTick(s.tick)
  && (s.label === undefined
    || (typeof s.label === 'string' && !!s.label.trim()
      && s.label.length <= 64))
  && Array.isArray(s.deadlines) && s.deadlines.length <= 10000
  && s.deadlines.every(validDeadline)
  && new Set(s.deadlines.map(d => d.id)).size === s.deadlines.length
  && Array.isArray(s.appliedAdvanceIds)
  && s.appliedAdvanceIds.length <= MIND_ADVANCE_ID_CAP
  && s.appliedAdvanceIds.every(isId)
  && new Set(s.appliedAdvanceIds).size === s.appliedAdvanceIds.length
  && (s.retiredDeadlineIds === undefined
    || (Array.isArray(s.retiredDeadlineIds)
      && s.retiredDeadlineIds.length <= MIND_ADVANCE_ID_CAP
      && s.retiredDeadlineIds.every(isId)
      && new Set(s.retiredDeadlineIds).size
        === s.retiredDeadlineIds.length))
  && (s.appliedAdvanceIdsTrimmed === undefined
    || (Number.isSafeInteger(s.appliedAdvanceIdsTrimmed)
      && (s.appliedAdvanceIdsTrimmed as number) > 0))
  && (s.retiredDeadlineIdsTrimmed === undefined
    || (Number.isSafeInteger(s.retiredDeadlineIdsTrimmed)
      && (s.retiredDeadlineIdsTrimmed as number) > 0))
  && (s.clockAnchorTicks === undefined || isTick(s.clockAnchorTicks));

/** 存档形状深校验（REPORT-164）：migrate 落档白名单与
 * 本层入口共用同一判据，不另抄一份形状规则防漂移。 */
export const isValidWorldTimeState = validState;

export function createWorldTime(
  tick = 0, label?: string,
): WorldTimeState {
  return {
    tick: isTick(tick) ? tick : 0,
    // label 超 64 宁缺不截（REPORT-154，清 152 登记）：
    // 静默 slice 会让纪元标签尾部语义无声消失，构造器
    // 无拒绝通道，超限整标签不收，宿主自查。
    ...(typeof label === 'string' && oneLine(label)
      && oneLine(label).length <= 64
      ? { label: oneLine(label) } : {}),
    deadlines: [],
    appliedAdvanceIds: [],
  };
}

export interface ScheduleResult {
  ok: boolean;
  state: WorldTimeState;
  reason?: string;
}

export function scheduleDeadline(
  state: WorldTimeState,
  input: { id: string; text: string; atTick: number;
    public?: boolean; knownBy?: string[] },
): ScheduleResult {
  const no = (reason: string): ScheduleResult =>
    ({ ok: false, state, reason });
  if (!validState(state) || !isObj(input)) return no('bad-input');
  if (!isId(input.id)) return no('bad-id');
  if (typeof input.text !== 'string' || !input.text.trim())
    return no('bad-text');
  if (!isTick(input.atTick)) return no('bad-tick');
  // 过去/当前期限显式拒绝，不静默补触发（宿主须改期重登）。
  if (input.atTick <= state.tick) return no('past-deadline');
  const id = input.id.trim();
  if (state.deadlines.some(d => d.id === id))
    return no('duplicate-id');
  if ((state.retiredDeadlineIds ?? []).includes(id))
    return no('retired-id');
  if (state.deadlines.filter(d => d.status === 'pending').length
    >= MIND_DEADLINE_CAP) return no('cap');
  if (input.public !== undefined && typeof input.public !== 'boolean')
    return no('bad-public');
  if (input.knownBy !== undefined
    && (!Array.isArray(input.knownBy)
      || !input.knownBy.every(isId))) return no('bad-knownby');
  // 超限显式拒绝不静默截断（REPORT-152）：knownBy 第 65
  // 个知情人被 slice 丢弃会让投影对他隐藏期限，text 尾部
  // 被截语义无声消失——与 151 坏形状显式拒绝同口径。
  const knownBy = Array.isArray(input.knownBy)
    ? [...new Set(input.knownBy.map(k => k.trim()))]
    : undefined;
  if (knownBy && knownBy.length > 64) return no('bad-knownby');
  const text = oneLine(input.text);
  if (text.length > 200) return no('bad-text');
  const deadline: WorldDeadline = {
    id,
    text,
    atTick: input.atTick,
    ...(input.public === true ? { public: true } : {}),
    ...(knownBy && knownBy.length ? { knownBy } : {}),
    status: 'pending',
  };
  let deadlines = [...state.deadlines.map(cloneDeadline), deadline];
  let retiredDeadlineIds = state.retiredDeadlineIds;
  let retiredTrimmed = state.retiredDeadlineIdsTrimmed;
  if (deadlines.length > MIND_DEADLINE_HISTORY_CAP) {
    let excess = deadlines.length - MIND_DEADLINE_HISTORY_CAP;
    const pruned: string[] = [];
    deadlines = deadlines.filter(d => {
      if (excess > 0 && d.status !== 'pending') {
        excess--; pruned.push(d.id); return false;
      }
      return true;
    });
    if (pruned.length) {
      const merged = [...(retiredDeadlineIds ?? []), ...pruned];
      retiredDeadlineIds = merged.slice(-MIND_ADVANCE_ID_CAP);
      // REPORT-279：退役环挤出最旧计数落档，不静默忘。
      const dropped = merged.length - retiredDeadlineIds.length;
      if (dropped > 0) retiredTrimmed =
        bumpTrimmed(state.retiredDeadlineIdsTrimmed, dropped);
    }
  }
  return { ok: true, state: { ...state, deadlines,
    appliedAdvanceIds: [...state.appliedAdvanceIds],
    ...(retiredDeadlineIds
      ? { retiredDeadlineIds: [...retiredDeadlineIds] } : {}),
    ...(retiredTrimmed
      ? { retiredDeadlineIdsTrimmed: retiredTrimmed }
      : {}) } };
}

export function cancelDeadline(
  state: WorldTimeState, id: string,
): ScheduleResult {
  if (!validState(state) || !isId(id)
    || !state.deadlines.some(
      d => d.id === id.trim() && d.status === 'pending'))
    return { ok: false, state, reason: 'not-pending' };
  return { ok: true, state: { ...state,
    appliedAdvanceIds: [...state.appliedAdvanceIds],
    ...(state.retiredDeadlineIds
      ? { retiredDeadlineIds: [...state.retiredDeadlineIds] } : {}),
    deadlines: state.deadlines.map(d => d.id === id.trim()
      ? { ...cloneDeadline(d), status: 'cancelled' as const }
      : cloneDeadline(d)) } };
}

export interface AdvanceResult {
  applied: boolean;
  state: WorldTimeState;
  /** 本次跨越触发的期限（atTick 升序，恰好一次）。 */
  crossed: WorldDeadline[];
  reason?: string;
}

export function advanceWorldTime(
  state: WorldTimeState,
  input: { id: string; deltaTicks?: number; toTick?: number;
    fromTick?: number },
): AdvanceResult {
  const no = (reason: string): AdvanceResult =>
    ({ applied: false, state, crossed: [], reason });
  if (!validState(state) || !isObj(input) || !isId(input.id))
    return no('bad-input');
  if (input.deltaTicks !== undefined && input.toTick !== undefined)
    return no('ambiguous-advance');
  if (state.appliedAdvanceIds.includes(input.id.trim()))
    return no('duplicate-advance');
  // 重放防线（REPORT-153，清 151 登记）：推进 id 环形帽
  // 淘汰后逐字重放旧 delta 会二次跳跃。delta 必须带
  // fromTick 且与当前 tick 对齐，重放的 fromTick 已过期
  // 恒拒绝，与 id 是否还在环内无关。toTick 绝对目标本身
  // 重放安全（倒流拒绝），fromTick 给了则同样须对齐。
  // 宿主伪造当前 fromTick 配旧 id 属新推进，须自铸新 id。
  if (input.fromTick !== undefined
    && (!isTick(input.fromTick) || input.fromTick !== state.tick))
    return no('stale-advance');
  if (input.deltaTicks !== undefined && input.fromTick === undefined)
    return no('stale-advance');
  let target: number;
  if (input.toTick !== undefined) {
    if (!isTick(input.toTick)) return no('bad-tick');
    target = input.toTick;
  } else if (input.deltaTicks !== undefined) {
    if (!isTick(input.deltaTicks)) return no('bad-delta');
    target = state.tick + input.deltaTicks;
  } else return no('bad-input');
  if (!isTick(target)) return no('overflow');
  // 时间不倒流：回到过去显式拒绝，状态同引用。
  if (target < state.tick) return no('backwards');
  const crossed = state.deadlines
    .filter(d => d.status === 'pending' && d.atTick <= target)
    .sort((a, b) => a.atTick - b.atTick
      || (a.id < b.id ? -1 : 1));
  const firedIds = new Set(crossed.map(d => d.id));
  const mergedAdvanceIds = [...state.appliedAdvanceIds, input.id.trim()];
  const appliedAdvanceIds = mergedAdvanceIds.slice(-MIND_ADVANCE_ID_CAP);
  // REPORT-279：推进 id 环挤出最旧计数落档，幂等窗缩水明说。
  const advanceDropped = mergedAdvanceIds.length - appliedAdvanceIds.length;
  const appliedTrimmed = advanceDropped > 0
    ? bumpTrimmed(state.appliedAdvanceIdsTrimmed, advanceDropped)
    : state.appliedAdvanceIdsTrimmed;
  return {
    applied: true,
    crossed: crossed.map(d =>
      ({ ...cloneDeadline(d), status: 'fired' as const })),
    state: { ...state, tick: target, appliedAdvanceIds,
      ...(appliedTrimmed
        ? { appliedAdvanceIdsTrimmed: appliedTrimmed } : {}),
      ...(state.retiredDeadlineIds
        ? { retiredDeadlineIds: [...state.retiredDeadlineIds] }
        : {}),
      deadlines: state.deadlines.map(d => firedIds.has(d.id)
        ? { ...cloneDeadline(d), status: 'fired' as const }
        : cloneDeadline(d)) },
  };
}

export interface ProjectTimeOptions {
  presentAgents: string[];
  /** 只投影此 tick 距离内的期限（默认 100）。 */
  horizonTicks?: number;
  maxItems?: number;
}

/** 时间投影：当前 tick + 时距内可见的待定期限。
 * 可见=public 或 knownBy∩在场；未知可见性不投影
 * （秘密期限不因投影泄漏）。坏入参空串 fail-closed。 */
export function projectWorldTime(
  state: WorldTimeState, opts: ProjectTimeOptions,
): string {
  return projectWorldTimeDetailed(state, opts).lines.join('\n');
}

/** REPORT-199：同 projectWorldTime，另给选取优先级
 * （行下标序）：时间头最先，未结期限（逾期/临近序）
 * 先于到期回响——回响占满条数帽/预算时临近期限不被
 * 挤掉。lines 输出序不变，装得下时文本逐字不变。 */
export function projectWorldTimeDetailed(
  state: WorldTimeState, opts: ProjectTimeOptions,
): { lines: string[]; priority: number[]; omitted: number } {
  const empty = { lines: [] as string[], priority: [] as number[],
    omitted: 0 };
  if (!validState(state) || !isObj(opts)
    || !Array.isArray(opts.presentAgents)) return empty;
  const horizon = opts.horizonTicks ?? 100;
  const maxItems = opts.maxItems ?? 8;
  if (!isTick(horizon) || !Number.isInteger(maxItems)
    || maxItems <= 0) return empty;
  const present = new Set(opts.presentAgents.filter(isId).map(k => k.trim()));
  // REPORT-166 到期回响：crossed 意图在 engine 两路被丢弃，
  // fired 若不进投影模型永远不知道期限已到。视界内 fired
  // 同可见性门回响「已到期」，超视界自然退场不永久复读。
  const visible = (d: WorldDeadline) => d.public === true
    || (d.knownBy ?? []).some(k => present.has(k));
  const fired = state.deadlines
    .filter(d => d.status === 'fired'
      && state.tick - d.atTick <= horizon && visible(d))
    .sort((a, b) => b.atTick - a.atTick || (a.id < b.id ? -1 : 1));
  const pending = state.deadlines
    .filter(d => d.status === 'pending'
      && d.atTick - state.tick <= horizon && visible(d))
    .sort((a, b) => a.atTick - b.atTick
      || (a.id < b.id ? -1 : 1));
  // REPORT-199：条数帽按未结优先选取，输出仍回响在前。
  const cap = Math.min(maxItems, 32);
  const pickedSet = new Set([...pending, ...fired].slice(0, cap));
  const upcoming = [...fired, ...pending]
    .filter(d => pickedSet.has(d));
  const head = state.label
    ? `时间：${oneLine(state.label)}（第${state.tick}刻）`
    : `时间：第${state.tick}刻`;
  // REPORT-201：omitted 只计视界内可见期限被条数帽截数，
  // 秘密/超视界不计数。
  const omitted = fired.length + pending.length - upcoming.length;
  if (!upcoming.length)
    return { lines: [head], priority: [0], omitted };
  const lines = upcoming.map(d => {
    const left = d.atTick - state.tick;
    const when = d.status === 'fired' || left === 0 ? '已到期'
      : left > 0 ? `还剩${left}刻` : `已逾期${-left}刻`;
    return `期限：${oneLine(d.text)}（${when}）`;
  });
  const idxOf = new Map(upcoming.map((d, i) => [d, i + 1]));
  const priority = [0,
    ...pending.filter(d => pickedSet.has(d)).map(d => idxOf.get(d)!),
    ...fired.filter(d => pickedSet.has(d)).map(d => idxOf.get(d)!)];
  return { lines: [head, ...lines], priority, omitted };
}
