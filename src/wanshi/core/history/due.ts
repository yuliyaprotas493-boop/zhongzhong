// 到期事项三类分法：确定性 / 概率 / 条件，各一个纯判定入口。
// 输入只信任已提交时钟与已提交事实；到期只产生“重新评估”候选，绝不自动执行、绝不自动成为事件。
import { canonicalJson } from './canonical';
import type { WorldClockState } from './clock';
import type { MaybeKnown, SourceRef } from './types';

export type DueClass = 'deterministic' | 'probabilistic' | 'conditional';

export interface DueItemBase {
  readonly id: string;
  readonly branchId: string;
  /** 绝对世界日刻度（1e-6 日）；未知不推算。 */
  readonly deadlineTicks: MaybeKnown<number>;
  readonly status: 'open' | 'fulfilled' | 'cancelled' | 'expired';
  readonly sourceRefs: readonly SourceRef[];
}

/** 已确定的未来安排（到期只是提醒/重评估节点，不证明事情发生）。 */
export interface DeterministicDueItem extends DueItemBase {
  readonly dueClass: 'deterministic';
  readonly arrangement: string;
  readonly scheduledBy: string;
  readonly expectedAction?: string;
}

/** 未定的概率事项（到期只提示重评估，绝不按概率自动触发）。 */
export interface ProbabilisticDueItem extends DueItemBase {
  readonly dueClass: 'probabilistic';
  readonly proposition: string;
  readonly likelihood: MaybeKnown<number>;
}

/** 条件事项（到期只检查已提交事实是否满足条件，满足也不自动成为事件）。 */
export interface ConditionalDueItem extends DueItemBase {
  readonly dueClass: 'conditional';
  readonly condition: { readonly factKey: string; readonly expected: unknown };
  readonly speculation: string;
}

export type DueItem = DeterministicDueItem | ProbabilisticDueItem | ConditionalDueItem;

/** 已提交事实快照：同一分支的时钟与事实键值；不是模型自由文本。 */
export interface CommittedFacts {
  readonly branchId: string;
  readonly clock: WorldClockState;
  readonly revision: number;
  readonly facts: Readonly<Record<string, unknown>>;
}

export type DueJudgementStatus = 'due' | 'not-due' | 'unknown';

export interface DueJudgementBase {
  readonly itemId: string;
  readonly dueClass: DueClass;
  readonly status: DueJudgementStatus;
  readonly reason: string;
  readonly clockTicks: MaybeKnown<number>;
  readonly deadlineTicks: MaybeKnown<number>;
  /** 恒为 false：任何到期判定都不携带执行权。 */
  readonly automatic: false;
}

export interface DeterministicJudgement extends DueJudgementBase {
  readonly dueClass: 'deterministic';
  readonly action: 'reevaluate';
  readonly expectedAction: MaybeKnown<string>;
}

export interface ProbabilisticJudgement extends DueJudgementBase {
  readonly dueClass: 'probabilistic';
  readonly action: 'reevaluate';
  readonly likelihood: MaybeKnown<number>;
  readonly autoTriggered: false;
}

export interface ConditionalJudgement extends DueJudgementBase {
  readonly dueClass: 'conditional';
  readonly action: 'reevaluate';
  readonly conditionMet: MaybeKnown<boolean>;
}

export type DueJudgement = DeterministicJudgement | ProbabilisticJudgement | ConditionalJudgement;

type Precheck =
  | { readonly ready: true; readonly clockTicks: number; readonly deadlineTicks: number }
  | { readonly ready: false; readonly status: DueJudgementStatus; readonly reason: string };

function precheck(item: DueItem, facts: CommittedFacts): Precheck {
  if (item.status !== 'open') return { ready: false, status: 'not-due', reason: 'item is ' + item.status + '; nothing to evaluate' };
  if (item.branchId !== facts.branchId || facts.clock.branchId !== facts.branchId) {
    return { ready: false, status: 'unknown', reason: 'cross-branch clock or facts cannot be mixed' };
  }
  if (!item.deadlineTicks.known) return { ready: false, status: 'unknown', reason: 'deadline is unknown: ' + item.deadlineTicks.reason };
  if (facts.clock.elapsedTicks === null) return { ready: false, status: 'unknown', reason: 'no trusted world-clock baseline' };
  const clockTicks = facts.clock.elapsedTicks;
  if (clockTicks < item.deadlineTicks.value) return { ready: false, status: 'not-due', reason: 'before deadline' };
  return { ready: true, clockTicks, deadlineTicks: item.deadlineTicks.value };
}

function baseOf(item: DueItem, facts: CommittedFacts, status: DueJudgementStatus, reason: string): DueJudgementBase {
  return {
    itemId: item.id,
    dueClass: item.dueClass,
    status,
    reason,
    clockTicks: facts.clock.elapsedTicks === null ? { known: false, reason: 'no trusted world-clock baseline' } : { known: true, value: facts.clock.elapsedTicks },
    deadlineTicks: item.deadlineTicks,
    automatic: false,
  };
}

export function judgeDeterministicDue(item: DeterministicDueItem, facts: CommittedFacts): DeterministicJudgement {
  const pre = precheck(item, facts);
  const expectedAction: MaybeKnown<string> = item.expectedAction ? { known: true, value: item.expectedAction } : { known: false, reason: 'expected action not recorded' };
  if (!pre.ready) return { ...baseOf(item, facts, pre.status, pre.reason), dueClass: 'deterministic', action: 'reevaluate', expectedAction };
  // 到期只说明“该重新评估这条安排”，不说明安排已经发生。
  return { ...baseOf(item, facts, 'due', 'at or after deadline; re-evaluate the arrangement'), dueClass: 'deterministic', action: 'reevaluate', expectedAction };
}

export function judgeProbabilisticDue(item: ProbabilisticDueItem, facts: CommittedFacts): ProbabilisticJudgement {
  const pre = precheck(item, facts);
  if (!pre.ready) return { ...baseOf(item, facts, pre.status, pre.reason), dueClass: 'probabilistic', action: 'reevaluate', likelihood: item.likelihood, autoTriggered: false };
  return { ...baseOf(item, facts, 'due', 'at or after deadline; re-evaluate the uncertain proposition'), dueClass: 'probabilistic', action: 'reevaluate', likelihood: item.likelihood, autoTriggered: false };
}

export function judgeConditionalDue(item: ConditionalDueItem, facts: CommittedFacts): ConditionalJudgement {
  const pre = precheck(item, facts);
  if (!pre.ready) return { ...baseOf(item, facts, pre.status, pre.reason), dueClass: 'conditional', action: 'reevaluate', conditionMet: { known: false, reason: 'not evaluated: ' + pre.reason } };
  const key = item.condition.factKey;
  if (!Object.prototype.hasOwnProperty.call(facts.facts, key)) {
    return { ...baseOf(item, facts, 'unknown', 'condition fact is not committed'), dueClass: 'conditional', action: 'reevaluate', conditionMet: { known: false, reason: 'fact ' + key + ' is not committed' } };
  }
  const actual = facts.facts[key];
  const met = canonicalJson(actual) === canonicalJson(item.condition.expected);
  if (!met) return { ...baseOf(item, facts, 'not-due', 'condition not met'), dueClass: 'conditional', action: 'reevaluate', conditionMet: { known: true, value: false } };
  // 条件满足也只是“可以重评估”，不自动把推测变成事件。
  return { ...baseOf(item, facts, 'due', 'condition met at or after deadline; re-evaluate the speculation'), dueClass: 'conditional', action: 'reevaluate', conditionMet: { known: true, value: true } };
}

/** 按类别分派到三个纯入口之一。 */
export function judgeDueItem(item: DueItem, facts: CommittedFacts): DueJudgement {
  switch (item.dueClass) {
    case 'deterministic': return judgeDeterministicDue(item, facts);
    case 'probabilistic': return judgeProbabilisticDue(item, facts);
    case 'conditional': return judgeConditionalDue(item, facts);
  }
}
