// Adapted from OpenAI Codex (Apache-2.0), a83c6dd5, core/src/session/turn.rs:
// run_turn checks needs_follow_up after sampling and tools before finishing.
// This TypeScript version uses the game's reasons; v1.3.70 起无圈数上限，循环跑到模型交出正文为止
// （安全网是 6 分钟兜底、连续无进展熔断、单圈 10 工具上限与累计预算门）。
//
// 批 D（v1.3.60）：加 DeepSeek Harness 的 turn/step 硬规则（MIT，见
// work/dsh-harness-kernel-notes.md 的 B12），照抄判断：
//   - pre-step 拒绝 → turn 以 blocked 结束；
//   - 首步 enter 被改写为空 → turn 以 completed 结束且不调模型；
//   - max-tokens 粘性：撞过上限的轮次，后续正常完成也不许把结束种类降级；
//   - 状态只有 idle | running（DSH 的 AgentStatus）。
// 状态映射（不另造状态名）：NextStep 的 request = running（轮次进行中），
// complete = idle（轮次已结束）。turn 怎么结束的另记在 turnEndKind 里
// （DSH 的 turnEnds），不另造状态；先结束的原因说了算（first end wins），
// 已经结束的 turn 再调 decidePreStep / finish 不会翻回去。

import type { InboxInput } from './inbox';

export type StepOutcome = 'tool-results' | 'protocol-downgrade' | 'repair-options' | 'delivered' | 'stream-retry';
export type NextStep = 'request' | 'complete';

/** 轮次结束种类（DSH 的 turnEnds）：completed 正常完成、blocked 预步拒绝、max-tokens 撞长度上限。 */
export type TurnEndKind = 'completed' | 'blocked' | 'max-tokens';

/** pre-step 决策（DSH B12 的 enter 决策）：enter 带本步的输入；reject 拒绝本步。 */
export type PreStepDecision =
  | { kind: 'enter'; messages: readonly InboxInput[] }
  | { kind: 'reject'; reason: string };

export class TurnLoop {
  round = 0;
  state: NextStep = 'request';
  /** 轮次结束种类；turn 还没结束时为 null。 */
  turnEndKind: TurnEndKind | null = null;
  /** max-tokens 粘性（DSH B12）：一旦某圈撞上长度上限，后续圈正常完成也不许把结束种类降级。 */
  private maxTokensHit = false;

  /** DSH 的 AgentStatus：request = running，complete = idle。 */
  get status(): 'idle' | 'running' {
    return this.state === 'request' ? 'running' : 'idle';
  }

  /** max-tokens 粘性是否已置位。 */
  get hitMaxTokens(): boolean {
    return this.maxTokensHit;
  }

  /** 记录某圈撞上长度上限（max-tokens）：粘性，一旦置位就不再放宽。 */
  noteMaxTokens(): void {
    this.maxTokensHit = true;
  }

  /**
   * pre-step 决策（DSH B12）：
   * - reject → turn 以 blocked 结束，不调模型；
   * - 首步（round 0）enter 被改写为空（messages 为空）→ turn 以 completed 结束，不调模型；
   * - 否则继续（state 保持 request）。
   * 已经结束的 turn 再调本方法不会翻回去。
   */
  decidePreStep(decision: PreStepDecision): NextStep {
    if (this.state !== 'request') return this.state;
    if (decision.kind === 'reject') {
      this.state = 'complete';
      this.turnEndKind = 'blocked';
      return this.state;
    }
    if (this.round === 0 && decision.messages.length === 0) {
      this.state = 'complete';
      this.turnEndKind = 'completed';
      return this.state;
    }
    return this.state;
  }

  finish(outcome: StepOutcome): NextStep {
    if (this.state !== 'request') return this.state;
    if (outcome === 'delivered') {
      this.state = 'complete';
      // max-tokens 粘性：撞过上限的轮次，后续正常完成也不许把结束种类降级为 completed。
      this.turnEndKind = this.maxTokensHit ? 'max-tokens' : 'completed';
    } else {
      // v1.3.70：无圈数上限——没交出正文就继续下一圈，直到交出正文或被安全网拦住
      // （6 分钟兜底、连续无进展熔断、单圈 10 工具上限、累计预算门）。
      this.round++;
    }
    return this.state;
  }
}
