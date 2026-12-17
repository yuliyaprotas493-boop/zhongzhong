// 窗口守卫：发之前按模型窗口拦。已知窗口才拦；未知窗口返回 undefined，
// 跳过、走预算档，不编窗口数（设置页文案同步明说留空不拦截）。
// 输入上限 = 窗口 - 输出预留：预留取 min(32768, max(1024, 窗口/4))，
// 贴线时留 0.95 余量。返回 undefined = 直接发；数字 = 以该字符 limit 重组装。
export function windowOutputReserve(windowTokens: number): number {
  return Math.min(32_768, Math.max(1_024, Math.floor(windowTokens / 4)));
}
export function windowGuardShrinkLimit(
  inputTokens: number,
  windowTokens: number | undefined,
  totalChars: number,
): number | undefined {
  if (windowTokens === undefined) return undefined;
  const inputCap = Math.max(1_024, windowTokens - windowOutputReserve(windowTokens));
  if (inputTokens <= inputCap) return undefined;
  if (inputTokens <= 0) return undefined;
  return Math.max(0, Math.floor(((totalChars * inputCap) / inputTokens) * 0.95));
}
