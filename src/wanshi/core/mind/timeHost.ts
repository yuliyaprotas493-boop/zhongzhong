// 时间账本宿主接线预演（REPORT-155，默认关）：150–154 把
// 世界时间账本机制做完（单调 tick/期限恰好一次/重放防线/
// 退役环），但只有纯函数、无宿主调用面。本层照 hostWire/
// projectionHost 既有口径编排两个入口，合流时宿主只加调用：
// - settleTimeHostTurn：轮末一单结算。顺序定死
//   取消→推进→登记：取消先于推进（本轮取消的期限不因本轮
//   推进触发），登记后于推进（新期限 atTick 须大于推进后
//   tick，不回头触发）。整单原子：任一步失败同引用回滚、
//   crossed 清空，不半结算（推进已触发却因坏登记丢弃的
//   触发意图不会静默消失——整单拒绝宿主可改单重交）。
// - 触发期限只回意图（crossed），本层不写世界事实、不发
//   知识：到期后果（事实登记/承诺违约/欲望 shock）归宿主
//   按既有账本入口裁决，秘密期限触发也不因回意图泄漏到
//   投影（投影另走可见性门）。
// - buildTimeHostProjectionBlock：独立 key mindWorldTime +
//   独立 max（默认 400，未校准），grade 非 confirmed 不出
//   块（weak 名单不可信，与 projectionHost 三块同口径），
//   空账/无账零占位，坏预算不出块（097 口径）。
// - 默认关：显式 enabled===true 才开（复用 hostWire 判定），
//   关时同引用、不读账本、零新增键。
//
// worldTime 存档形状已正式落档（REPORT-164）：
// MindBundleData.worldTime 可选字段 + migrate 白名单
// 深校验，坏形状只隔离该字段。结算行协议（模型
// 如何声明推进/登记）、与承诺 dueTurn 双轨、tick 单位
// 换算同属接线四裁决（REPORT-150），本层只吃宿主结构化
// 入参，不解析模型文本。
//
// 回放幂等声明：整单逐字重放零增量——取消已终态/
// 推进 id 已应用/登记重名任一命中即整单拒绝同引用。
import {
  resolveMindHostWireEnabled,
  type MindHostProjectionBlock,
  type MindHostWireOptions,
} from './hostWire';
import {
  advanceWorldTime,
  cancelDeadline,
  projectWorldTimeDetailed,
  scheduleDeadline,
  type WorldDeadline,
  type WorldTimeState,
} from './timeWire';
import type { MindBundleData, MindSceneGrade } from './types';
import {
  mindBlockTierFields, omittedNote, omittedReserve,
} from './omittedNote';

export const MIND_TIME_BLOCK_KEY = 'mindWorldTime';
/** 时间投影默认帽（工程初始值，未校准）。 */
export const MIND_TIME_PROJECTION_DEFAULT_BUDGET_CHARS = 400;
/** 单轮取消/登记条数帽（REPORT-156，工程初始值未校准）：
 * 无帽时一单可塞任意多条、每条跑一遍账本深校验放大
 * 成本；超限整单 bad-input 拒绝，宿主分单重交。 */
export const MIND_TIME_TURN_ITEMS_CAP = 64;
/** 投影在场名单帽（与 appSupply knownAgents 256 同口径）：
 * 超限不出块 fail-closed，不截名单伪造在场面。 */
export const MIND_TIME_PRESENT_CAP = 256;

/** REPORT-191：投影行按给定优先级逐行选取进预算。
 * 超预算行跳过续选短行，不整块不出、不截行造假；
 * 单行本身超全预算不投。入参顺序即优先级，输出保序。 */
const pickLineIdx = (
  lines: readonly string[], budget: number,
  priority?: readonly number[],
): number[] => {
  // REPORT-199：priority 给选取序（行下标），输出仍保
  // 原序；未给时入参顺序即优先级（191 口径不变）。
  const order = priority && priority.length === lines.length
    ? priority : lines.map((_, i) => i);
  const pickedIdx: number[] = [];
  let used = 0;
  for (const i of order) {
    const line = lines[i];
    if (line === undefined) continue;
    const cost = line.length + (pickedIdx.length ? 1 : 0);
    if (used + cost > budget) continue;
    pickedIdx.push(i);
    used += cost;
  }
  return pickedIdx.sort((a, b) => a - b);
};

export function pickLinesWithinBudget(
  lines: readonly string[], budget: number,
  priority?: readonly number[],
): string {
  return pickLineIdx(lines, budget, priority)
    .map(i => lines[i]).join('\n');
}

/** REPORT-201：同上，另在超帽时尾行明说未列条数。
 * omittedBase 是入参行之外已被条数帽截掉的可见条数；
 * countableFrom 之前的行（如时间头）不计入未列数。
 * 装得下且 omittedBase=0 时与 pickLinesWithinBudget
 * 逐字一致。 */
export function pickLinesWithOmittedNote(
  lines: readonly string[], budget: number,
  priority?: readonly number[],
  opts?: { omittedBase?: number; countableFrom?: number },
): string {
  const omittedBase = Math.max(0, opts?.omittedBase ?? 0);
  const countableFrom = Math.max(0, opts?.countableFrom ?? 0);
  const total = lines.reduce((s, l) => s + l.length + 1, -1);
  const reserve = (omittedBase > 0 || total > budget)
    && budget > omittedReserve(omittedBase + lines.length)
    ? omittedReserve(omittedBase + lines.length) : 0;
  const pickedIdx = pickLineIdx(lines, budget - reserve, priority);
  const picked = pickedIdx.map(i => lines[i]).join('\n');
  const countable = Math.max(0, lines.length - countableFrom);
  const pickedCountable =
    pickedIdx.filter(i => i >= countableFrom).length;
  const omitted = omittedBase + countable - pickedCountable;
  if (omitted <= 0) return picked;
  const note = omittedNote(omitted);
  if (picked.length + (picked ? 1 : 0) + note.length > budget)
    return picked;
  return (picked ? picked + '\n' : '') + note;
}

/** worldTime 已是 MindBundleData 正式可选字段（164）；
 * 交叉类型保留兼容既有调用面。 */
export type MindBundleWithTime = MindBundleData & {
  worldTime?: WorldTimeState;
};
type S = { mind?: MindBundleWithTime };

export interface TimeHostTurnInput {
  cancelIds?: readonly string[];
  advance?: {
    id: string; deltaTicks?: number; toTick?: number;
    fromTick?: number;
  };
  schedule?: readonly {
    id: string; text: string; atTick: number;
    public?: boolean; knownBy?: string[];
  }[];
}

export interface TimeHostTurnResult<T extends S> {
  state: T;
  enabled: boolean;
  applied: boolean;
  /** 本单触发的期限意图（宿主裁决后果，本层不写事实）。 */
  crossed: WorldDeadline[];
  reason?: string;
}

/** 轮末时间结算：取消→推进→登记，整单原子。 */
export function settleTimeHostTurn<T extends S>(
  state: T,
  input: TimeHostTurnInput,
  opts?: MindHostWireOptions | null,
): TimeHostTurnResult<T> {
  if (!resolveMindHostWireEnabled(opts))
    return { state, enabled: false, applied: false, crossed: [],
      reason: 'host-wire-disabled' };
  const no = (reason: string): TimeHostTurnResult<T> =>
    ({ state, enabled: true, applied: false, crossed: [], reason });
  if (!state || typeof state !== 'object'
    || !input || typeof input !== 'object')
    return no('bad-input');
  const wt0 = state.mind?.worldTime;
  if (!wt0) return no('no-world-time');
  if ((input.cancelIds !== undefined
      && (!Array.isArray(input.cancelIds)
        || input.cancelIds.length > MIND_TIME_TURN_ITEMS_CAP))
    || (input.schedule !== undefined
      && (!Array.isArray(input.schedule)
        || input.schedule.length > MIND_TIME_TURN_ITEMS_CAP)))
    return no('bad-input');
  let wt = wt0;
  for (const id of input.cancelIds ?? []) {
    const r = cancelDeadline(wt, id);
    if (!r.ok) return no(`cancel:${r.reason ?? 'failed'}`);
    wt = r.state;
  }
  let crossed: WorldDeadline[] = [];
  if (input.advance !== undefined) {
    const r = advanceWorldTime(wt, input.advance);
    if (!r.applied) return no(`advance:${r.reason ?? 'failed'}`);
    wt = r.state;
    crossed = r.crossed;
  }
  for (const item of input.schedule ?? []) {
    const r = scheduleDeadline(wt, item);
    if (!r.ok) return no(`schedule:${r.reason ?? 'failed'}`);
    wt = r.state;
  }
  if (wt === wt0)
    return { state, enabled: true, applied: false, crossed: [],
      reason: 'empty-turn' };
  return {
    state: { ...state, mind: { ...state.mind, worldTime: wt } },
    enabled: true, applied: true, crossed,
  };
}

export interface TimeHostProjectionInput {
  grade?: MindSceneGrade;
  presentAgents: readonly string[];
  horizonTicks?: number;
  maxItems?: number;
  budgetChars?: number;
}

export interface TimeHostProjectionResult {
  enabled: boolean;
  block: MindHostProjectionBlock | null;
}

/** 时间投影块：confirmed 才出，独立 key/max，零占位。 */
export function buildTimeHostProjectionBlock<T extends S>(
  state: T,
  input: TimeHostProjectionInput,
  opts?: MindHostWireOptions | null,
): TimeHostProjectionResult {
  if (!resolveMindHostWireEnabled(opts))
    return { enabled: false, block: null };
  const none: TimeHostProjectionResult = { enabled: true, block: null };
  if (!state || typeof state !== 'object'
    || !input || typeof input !== 'object'
    || input.grade !== 'confirmed'
    || !Array.isArray(input.presentAgents)
    || input.presentAgents.length > MIND_TIME_PRESENT_CAP)
    return none;
  const budget = input.budgetChars === undefined
    ? MIND_TIME_PROJECTION_DEFAULT_BUDGET_CHARS
    : Number.isInteger(input.budgetChars) && input.budgetChars > 0
      ? input.budgetChars : 0;
  if (!budget) return none;
  const wt = state.mind?.worldTime;
  if (!wt) return none;
  const detail = projectWorldTimeDetailed(wt, {
    presentAgents: [...input.presentAgents],
    horizonTicks: input.horizonTicks,
    maxItems: input.maxItems,
  });
  if (!detail.lines.length) return none;
  // REPORT-191/199：超预算逐行选取（时间头最先，未结
  // 期限先于到期回响），长行跳过不带没整块。
  const picked = pickLinesWithOmittedNote(
    detail.lines, budget, detail.priority,
    { omittedBase: detail.omitted, countableFrom: 1 });
  if (!picked) return none;
  return { enabled: true, block: {
    key: MIND_TIME_BLOCK_KEY, heading: '', lines: picked.split('\n'),
    max: budget,
    ...mindBlockTierFields(picked.split('\n'),
      { nonCountableFirst: 1 }),
  } };
}
