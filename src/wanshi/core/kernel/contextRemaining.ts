// 模型自查剩余额度（v1.3.93，第 10 项）
// ── 来源与口径 ──
// OpenAI Codex `codex-rs/core/src/tools/handlers/get_context_remaining.rs` +
// `context/token_budget_context.rs` 的 TokenBudgetRemainingContext 的同步移植：
// 模型可调工具查本轮还剩多少 token；算得出来返回数字，算不出来明确返回 unknown，
// 不编数字。Codex 的渲染文本是 "You have {n} tokens left in this context window."
// / "You have unknown tokens left in this context window."，这里是中文转译。
// 计量口径与窗口剩余门（budget.ts WindowRemainingGate）同一套：上限是当前档字数上限，
// 已用是本圈组装的未裁剪总量（probe.unfittedTotal.chars）；引擎每轮尝试开始时把门
// 登记进来，工具处理函数只读这个提供方，不直接碰引擎实例（注册表不 import 引擎，
// 避免循环依赖）。没有登记提供方时返回 unknown——工具照常可用，只是答不上来。

/** 剩余额度提供方：返回本轮还剩多少（与窗口门同一单位：字），算不出来返回 null。 */
export type ContextRemainingProvider = () => number | null;

let provider: ContextRemainingProvider | null = null;

/** 引擎在每轮尝试开始时登记（门建好后）；传 null 清掉。 */
export function setContextRemainingProvider(next: ContextRemainingProvider | null): void {
  provider = next;
}

/** 读当前剩余额度：提供方未登记、返回 null / 非有限数 / 负数时一律算 unknown。 */
export function readContextRemainingTokens(): number | null {
  if (!provider) return null;
  let value: number | null;
  try {
    value = provider();
  } catch {
    return null;
  }
  if (value === null || value === undefined || !Number.isFinite(value) || value < 0) return null;
  return Math.floor(value);
}

/** Codex TokenBudgetRemainingContext 的渲染文本（中文转译）。 */
export function formatContextRemaining(tokensLeft: number | null): string {
  return tokensLeft === null
    ? '本轮上下文剩余额度未知（unknown）。'
    : `本轮上下文预算还剩约 ${tokensLeft} 字（请求字数档口径，不是模型窗口 token）。`;
}

/** 工具处理函数用的唯一入口：读提供方并渲染成回执。 */
export function getContextRemainingText(): string {
  return formatContextRemaining(readContextRemainingTokens());
}
