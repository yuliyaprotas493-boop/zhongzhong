// 时间账写入方（REPORT-165 整链）：此前时间账有机制/落档/
// 投影/对账桥，唯独没有写入方——模型写什么都进不了账。
// 本层把既有协议行接成写入链，与四账本同轮结算：
// - [时] 推进N天（既有协议行，模型每轮已在写）驱动推进：
//   1 刻 = 半天，deltaTicks = round(N*2)；首条有效行生效，
//   多条只取首条防双计（合同口径一轮一行）。
// - [期] 内容|后:N天|知情:甲,乙 或 |公开：登记期限，
//   atTick = 推进后 tick + round(N*2)；无知情/公开标记的
//   期限未知可见性，投影 fail-closed 不展示（timeWire 口径）。
// - 换算声明：权威时钟刻度 1e-6 世界日，1 刻=半天 =>
//   ticksPerMindTick = 500000（MIND_TICKS_PER_HALF_DAY），
//   appSupply 默认供给，对账桥不再 unknown。
// 回放幂等：推进 id/期限 id 由 turnId+内容哈希确定性生成，
// 同轮逐字重放整单拒绝零增量（settleTimeHostTurn 原子口径）。
// 坏行跳过不入账不抛；无时间行同引用零变化，不建空账。
import { parseDurationDays } from '../chineseNumber';
import { TICKS_PER_DAY as CLOCK_TICKS_PER_DAY } from '../history/clock';
import { settleTimeHostTurn } from './timeHost';
import { createWorldTime, type WorldDeadline } from './timeWire';
import { SUPPORTED_MIND_VERSION, type MindBundleData } from './types';

/** 1 MIND 刻 = 半天 = 500000 时钟刻度（1e-6 世界日）。 */
export const MIND_TICKS_PER_MIND_TICK = CLOCK_TICKS_PER_DAY / 2;
const TICKS_PER_DAY = 2;

const hash = (s: string): string => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
};

export interface TimeSettlementResult<T> {
  state: T;
  applied: boolean;
  crossed: WorldDeadline[];
  reason?: string;
  /** REPORT-226/270/280：未结算的时间行数——超 64 帽
   * （含知情人超 64 整行未登记），及正文超 200 字/
   * 天数缺失或超范围/第二条推进行等拒登行。 */
  omittedLines?: number;
  /** REPORT-280：omittedLines 中格式/范围拒登的子集
   * （重发原行仍进不了，须改对格式；与超帽腾位分开）。 */
  omittedInvalidLines?: number;
  /** REPORT-288：omittedLines 中时长>0 但小于半天刻度
   * 取整为零的子集（推进一时辰/后:一时辰/推进0.1天）；
   * 此前推进静默丢、期限整单拒。须按半天或整天重发。 */
  omittedSubTickLines?: number;
}

/** 解析并结算本轮时间行。state.mind 可缺（首轮建账）。 */
export function settleTimeSettlementLines<T extends { mind?: MindBundleData }>(
  state: T,
  text: string,
  turnId: number,
  /** 本轮供给的权威时钟 elapsedTicks（REPORT-167 锚定
   * 原点用）；缺失/坏值不锚定，桥判定 unknown。 */
  worldClockElapsedTicks?: number | null,
): TimeSettlementResult<T> {
  const none: TimeSettlementResult<T> = { state, applied: false, crossed: [] };
  if (!state || typeof state !== 'object' || typeof text !== 'string'
    || !Number.isInteger(turnId) || turnId < 0) return none;
  let advanceDays: number | null = null;
  const schedules: { text: string; days: number; knownBy?: string[]; public?: boolean }[] = [];
  const cancelTexts: string[] = [];
  let omittedLines = 0;
  let omittedInvalidLines = 0;
  let omittedSubTickLines = 0;
  const countInvalid = () => { omittedLines++; omittedInvalidLines++; };
  const countSubTick = () => { omittedLines++; omittedSubTickLines++; };
  const omittedSpread = () => omittedLines ? { omittedLines,
    ...(omittedInvalidLines ? { omittedInvalidLines } : {}),
    ...(omittedSubTickLines ? { omittedSubTickLines } : {}) } : {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    // REPORT-284：中文数字天数宽容接住（推进三天/半天/
    // 三天半）；推进不可识别行计 invalid 回响，不静默丢。
    // REPORT-287：单位日/周/旬同路（推进三日/一周/两旬），
    // REPORT-288：时辰/小时同路（推进六时辰/十二小时）。
    // 月/年历法不定不猜计 invalid。
    const adv = line.match(
      /^\[时\]\s*推进\s*(.+?)\s*[。．.]?\s*$/);
    if (adv) {
      const parsed = parseDurationDays(adv[1]);
      const days = parsed === undefined ? NaN : parsed;
      // REPORT-280：超范围/第二条推进行此前静默跳过，
      // 模型当已推进；计 omittedLines 回响明说，不双计。
      if (advanceDays === null && Number.isFinite(days)
        && days >= 0 && days <= 36500) {
        // REPORT-288：时长>0 但取整零刻此前静默丢
        // （empty-turn 无回响）；计 subTick 明说，不占
        // 首条推进位，后续合法推进行仍可生效。
        if (days > 0 && Math.round(days * TICKS_PER_DAY) === 0)
          countSubTick();
        else advanceDays = days;
      } else countInvalid();
      continue;
    }
    // REPORT-284：[时]推进…无天数收尾同样可识别意图，
    // 计 invalid；[时]非推进文本（日期展示）不计。
    if (/^\[时\]\s*推进/.test(line)) { countInvalid(); continue; }
    const cx = line.match(/^\[期取消\]\s*(.+)$/);
    if (cx) {
      const body = cx[1].replace(/\s+/g, ' ').trim();
      if (body && body.length <= 200) {
        if (cancelTexts.length < 64) cancelTexts.push(body);
        else omittedLines++;
      } else if (body) countInvalid();
      continue;
    }
    const q = line.match(/^\[期\]\s*(.+)$/);
    if (!q) continue;
    const parts = q[1].split('|').map((p) => p.trim());
    const body = (parts[0] ?? '').replace(/\s+/g, ' ').trim();
    let days: number | null = null;
    let knownBy: string[] | undefined;
    let pub: boolean | undefined;
    for (const part of parts.slice(1)) {
      const dm = part.match(/^后[:：]\s*(.+?)$/);
      if (dm) {
        const parsed = parseDurationDays(dm[1]);
        days = parsed === undefined ? null : parsed;
      }
      else if (part === '公开') pub = true;
      else if (/^知情[:：]/.test(part)) {
        // REPORT-270：多段知情并集去重，不后段覆盖前段；
        // 不先 slice 截断绕过 timeWire 超限拒绝（152）。
        const seg = part.replace(/^知情[:：]/, '')
          .split(/[,，、]/).map((n) => n.trim()).filter(Boolean);
        knownBy = [...new Set([...(knownBy ?? []), ...seg])];
      }
    }
    // REPORT-280：正文超 200 字/天数缺失或超范围此前
    // 静默跳过，模型当已登记；计 omittedLines 回响。
    if (!body || body.length > 200 || days === null
      || !Number.isFinite(days) || days <= 0 || days > 36500) {
      countInvalid(); continue;
    }
    // REPORT-270：唯一知情人超 64 整行不登记并计
    // omittedLines 回响明说，不静默丢第 65 位知情人
    // 让投影对他隐藏期限。恰 64 照常。
    if (knownBy && knownBy.length > 64) { omittedLines++; continue; }
    if (schedules.length >= 64) { omittedLines++; continue; }
    schedules.push({ text: body, days, knownBy, public: pub });
  }
  // REPORT-288：期限自身取整为零时 atTick=推进后 tick，
  // 整单被 past-deadline 拒、连同轮推进一起丢；只摘该
  // 期限计 subTick，其余照常结算。
  for (let i = schedules.length - 1; i >= 0; i--) {
    if (Math.round(schedules[i].days * TICKS_PER_DAY) === 0) {
      schedules.splice(i, 1); countSubTick();
    }
  }
  if ((advanceDays === null || advanceDays === 0) && !schedules.length
    && !cancelTexts.length)
    return omittedLines ? { ...none, ...omittedSpread() } : none;
  // 首轮无 mind 包时建完整包（version/turn/ledger），
  // 只塞 worldTime 的残包读档会被 migrate 整包隔离。
  const mind = state.mind ?? {
    version: SUPPORTED_MIND_VERSION, turn: turnId,
    ledger: { facts: [], beliefs: [] },
  };
  let wt = mind.worldTime ?? createWorldTime(0);
  // REPORT-167 原点锚定：未锚定且本轮有时钟读数时，
  // anchor = elapsed - tick*换算（读数为轮前快照，对应
  // 推进前 tick）；只锚一次，之后不随读数漂移重锚。
  if (wt.clockAnchorTicks === undefined
    && Number.isSafeInteger(worldClockElapsedTicks)
    && (worldClockElapsedTicks as number) >= 0) {
    const anchor = (worldClockElapsedTicks as number)
      - wt.tick * MIND_TICKS_PER_MIND_TICK;
    if (Number.isSafeInteger(anchor) && anchor >= 0)
      wt = { ...wt, clockAnchorTicks: anchor };
  }
  const deltaTicks = Math.round((advanceDays ?? 0) * TICKS_PER_DAY);
  const base: T = { ...state, mind: { ...mind, worldTime: wt } };
  // REPORT-166 [期取消] 按内容精确匹配待定期限（同文全取消）；
  // 无匹配不入单，取消先于推进（timeHost 顺序），本轮取消的
  // 期限不因本轮推进触发。
  const cancelIds = wt.deadlines
    .filter(d => d.status === 'pending' && cancelTexts.includes(d.text))
    .map(d => d.id);
  if (!cancelIds.length && (advanceDays === null || advanceDays === 0)
    && !schedules.length)
    return omittedLines ? { ...none, ...omittedSpread() } : none;
  const r = settleTimeHostTurn(base, {
    ...(cancelIds.length ? { cancelIds } : {}),
    ...(deltaTicks > 0 ? {
      advance: {
        id: `t${turnId}-adv-${hash(`${turnId}:${advanceDays}`)}`,
        deltaTicks,
        fromTick: wt.tick,
      },
    } : {}),
    schedule: schedules.map((s, i) => ({
      id: `t${turnId}-dl-${i}-${hash(`${turnId}:${s.text}:${s.days}`)}`,
      text: s.text,
      atTick: wt.tick + deltaTicks + Math.round(s.days * TICKS_PER_DAY),
      ...(s.public ? { public: true } : {}),
      ...(s.knownBy?.length ? { knownBy: s.knownBy } : {}),
    })),
  }, { enabled: true });
  if (!r.applied) return { ...none, reason: r.reason,
    ...omittedSpread() };
  return { state: r.state, applied: true, crossed: r.crossed,
    ...omittedSpread() };
}
