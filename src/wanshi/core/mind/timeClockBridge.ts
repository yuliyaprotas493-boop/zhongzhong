// 时间账本与权威世界时钟对账桥（REPORT-159）：生产已有
// history/clock 权威时钟（pending/flush/storage 已接线、
// 分支隔离、授权跨度、基线未知显式 unknown）与
// history/due 到期判定（到期只产重评估意图、automatic
// 恒 false）。150 的 MIND 时间账本自带单调 tick，若宿主
// 直接拿它推进/触发，就是第二块表：两处时间各走各的、
// 长程必漂，且绕过授权跨度与分支口径。
//
// 本桥定接线口径（四裁决中的单位换算一项落为显式入参）：
// - 到期判定只认权威时钟：逐条转 DeterministicDueItem
//   交 judgeDeterministicDue，本层不推进时钟、不写事实。
// - atTick 是抽象单位：换算成时钟刻度（1e-6 世界日）须
//   宿主显式声明 ticksPerMindTick；无声明该条 unknown，
//   绝不静默假设 1:1 称到期。换算溢出安全整数同样
//   unknown，不回绕。
// - 可见性归 MIND：public 或 knownBy∩在场才进结果，
//   秘密期限整条不出现（连 id 都不露）；未知可见性
//   fail-closed。终态（fired/cancelled）不判定。
// - 坏入参（坏时钟/坏换算/坏名单）整单显式拒绝，与
//   「判定为 unknown」分开，宿主分得清是接线错还是
//   时间真未知。
// settleTimeHostTurn 的自有推进在正式接线前仍是预演：
// 宿主接线时推进须走 advanceWorldClock 授权跨度，
// 本桥只读判定，不给第二条推进通道。
import type { WorldClockState } from '../history/clock';
import {
  judgeDeterministicDue,
  type CommittedFacts, type DeterministicDueItem,
} from '../history/due';
import { known, unknown } from '../history/types';
import type { WorldDeadline } from './timeWire';

export interface MindClockBridgeOptions {
  presentAgents: readonly string[];
  /** 每个 MIND tick 等于多少时钟刻度（1e-6 世界日）。
   * 缺省=未声明换算，全部 unknown；声明须正安全整数。 */
  ticksPerMindTick?: number;
  /** mind tick 0 对应的时钟 elapsedTicks（REPORT-167）。
   * undefined=调用方声明原点 0（159 直调口径）；null=
   * 未锚定，判定 unknown 不假设原点；数值须非负安全整数。 */
  originTicks?: number | null;
}

export interface MindDeadlineJudgement {
  id: string;
  text: string;
  status: 'due' | 'not-due' | 'unknown';
  /** 距到期剩余时钟刻度（到期为负）；未知为 null。 */
  remainingTicks: number | null;
  /** 恒 false：到期只提示重评估，不自动执行。 */
  automatic: false;
  reason: string;
}

export interface MindClockBridgeResult {
  ok: boolean;
  judgements: MindDeadlineJudgement[];
  reason?: string;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const oneLine = (v: string): string => v.replace(/\s+/g, ' ').trim();

function validClock(c: unknown): c is WorldClockState {
  return isObj(c)
    && typeof c.branchId === 'string' && !!c.branchId.trim()
    && Number.isSafeInteger(c.revision) && (c.revision as number) >= 0
    && (c.elapsedTicks === null
      || (Number.isSafeInteger(c.elapsedTicks)
        && (c.elapsedTicks as number) >= 0));
}

function validDeadline(d: unknown): d is WorldDeadline {
  return isObj(d)
    && typeof d.id === 'string' && !!d.id.trim() && d.id.length <= 128
    && typeof d.text === 'string' && !!d.text.trim()
    && d.text.length <= 200
    && Number.isSafeInteger(d.atTick) && (d.atTick as number) >= 0
    && (d.public === undefined || typeof d.public === 'boolean')
    && (d.knownBy === undefined || (Array.isArray(d.knownBy)
      && d.knownBy.length <= 64
      && d.knownBy.every(x => typeof x === 'string' && !!x.trim())))
    && (d.status === 'pending' || d.status === 'fired'
      || d.status === 'cancelled');
}

/** 期限对权威时钟判定：只读、可见性门、换算显式声明。 */
export function judgeMindDeadlinesAgainstClock(
  deadlines: readonly WorldDeadline[],
  clock: WorldClockState,
  opts: MindClockBridgeOptions,
): MindClockBridgeResult {
  const no = (reason: string): MindClockBridgeResult =>
    ({ ok: false, judgements: [], reason });
  if (!Array.isArray(deadlines) || deadlines.length > 10000
    || !deadlines.every(validDeadline)
    // REPORT-160：重复 id 不产两条到期意图，整单拒绝。
    || new Set(deadlines.map(d => d.id)).size !== deadlines.length)
    return no('bad-deadlines');
  if (!validClock(clock)) return no('bad-clock');
  if (!isObj(opts) || !Array.isArray(opts.presentAgents)
    || opts.presentAgents.length > 256
    || !opts.presentAgents.every(
      x => typeof x === 'string' && !!x.trim()))
    return no('bad-present-agents');
  const scale = opts.ticksPerMindTick;
  if (scale !== undefined
    && !(Number.isSafeInteger(scale) && scale > 0))
    return no('bad-ticks-per-mind-tick');
  const origin = opts.originTicks;
  if (origin !== undefined && origin !== null
    && !(Number.isSafeInteger(origin) && origin >= 0))
    return no('bad-origin-ticks');

  const present = new Set(opts.presentAgents);
  const facts: CommittedFacts = {
    branchId: clock.branchId, clock,
    revision: clock.revision, facts: {},
  };
  const judgements: MindDeadlineJudgement[] = [];
  for (const d of deadlines) {
    if (d.status !== 'pending') continue;
    const visible = d.public === true
      || (d.knownBy?.some(x => present.has(x)) ?? false);
    if (!visible) continue;
    const converted = scale === undefined || origin === null
      ? null
      : (origin ?? 0) + d.atTick * scale;
    const deadlineTicks = converted !== null
      && Number.isSafeInteger(converted)
      ? known(converted)
      : unknown<number>(scale === undefined
        ? 'mind tick unit conversion not declared by host'
        : origin === null
          ? 'mind tick origin not anchored to world clock'
          : 'deadline conversion exceeds exact integer range');
    const item: DeterministicDueItem = {
      id: d.id, branchId: clock.branchId, deadlineTicks,
      status: 'open', sourceRefs: [],
      dueClass: 'deterministic',
      arrangement: oneLine(d.text), scheduledBy: 'mind-time-ledger',
    };
    const j = judgeDeterministicDue(item, facts);
    judgements.push({
      id: d.id, text: oneLine(d.text), status: j.status,
      remainingTicks: deadlineTicks.known
        && clock.elapsedTicks !== null
        ? deadlineTicks.value - clock.elapsedTicks : null,
      automatic: false, reason: j.reason,
    });
  }
  return { ok: true, judgements };
}
