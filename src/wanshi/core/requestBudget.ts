export const REQUEST_TEXT_LIMIT = 50_000;

/** 交接摘要的固定前缀（压缩模块的摘要消息以它开头；budgetRequest 认它保证摘要不可丢，见下）。 */
export const COMPACTION_SUMMARY_PREFIX = '【上下文交接摘要】以下是一段较早剧情的摘要（由前一个模型交接），供接着往下写，不是本轮正文：';

/** 每轮上限四档（v1.3.28 三档 5 万 / 8 万 / 10 万字；v1.3.29 绽令在 5 万下再加一档 3.5 万）。旧的 standard 48,000 改成 5 万，adaptive（窗口一半）撤掉。 */
export type BudgetMode = '35k' | '50k' | '80k' | '100k';
export const BUDGET_LIMITS: Record<BudgetMode, number> = { '35k': 35_000, '50k': 50_000, '80k': 80_000, '100k': 100_000 };
export function requestTextLimit(mode: BudgetMode): number {
  return BUDGET_LIMITS[mode] ?? REQUEST_TEXT_LIMIT;
}
const encoder = new TextEncoder();
const omitted = '（此回执超出本轮上下文预算；必要时按更窄范围重查，不将缺失视为事实。）';

export function measureText(value: unknown) {
  let imageBytes = 0;
  const text = JSON.stringify(value, (key, item) => {
    if (key === 'image_url' && typeof item?.url === 'string') {
      imageBytes += encoder.encode(item.url).length;
      return { ...item, url: '[image]' };
    }
    return item;
  }) ?? '';
  const ascii = text.replace(/[^\x00-\x7f]/gu, '').length;
  return { chars: text.length, bytes: encoder.encode(text).length, imageBytes, estimatedTokens: Math.ceil(ascii / 4 + text.length - ascii) };
}

export type ContextSize = ReturnType<typeof measureText>;
export type ToolRound = { call: { role: string; content: string; tool_calls: unknown[] }; replies: { role: string; tool_call_id: string; content: string }[]; /** v1.3.93 第 11 项：随本批结果带到下一请求的 user 消息（deferContext / 重复提醒），只在回执之后追加，不插队。 */ deferred?: { role: string; content: string }[] };

export function budgetRequest(base: object, context: {
  priorityCount?: number;
  required: Record<string, string>;
  tiers: { key: string; heading: string; lines: string[]; max?: number }[];
}, history: object[], rounds: ToolRound[], limit = REQUEST_TEXT_LIMIT) {
  const current = history.at(-1)!;
  const system: string[] = [];
  const olderHistory: object[] = [];
  const toolMessages: object[][] = [];
  const sections: Record<string, ContextSize> = {};
  const injected: Record<string, string> = {};
  const rejected: Record<string, string[]> = {};
  let remaining = limit - measureText({ ...base, messages: [{ role: 'system', content: '' }, current] }).chars;
  sections.requestMetadata = measureText(base);
  sections.authorization = measureText(current);

  const addSection = (key: string, text: string) => {
    if (!text) return true;
    const cost = JSON.stringify(text + '\n\n').length - 2;
    if (cost > remaining) return false;
    remaining -= cost;
    sections[key] = measureText(text);
    injected[key] = text;
    system.push(text);
    return true;
  };
  const addMessages = (messages: object[], target: object[]) => {
    const cost = messages.reduce((sum, message) => sum + measureText(message).chars + 1, 0);
    if (cost > remaining) return false;
    remaining -= cost;
    target.unshift(...messages);
    return true;
  };
  const addRound = (round: ToolRound, keepReplies: boolean) => {
    const batch: object[] = [];
    const call = { ...round.call, content: '' };
    const minimal = round.replies.map(reply => ({ ...reply, content: omitted }));
    // v1.3.93 第 11 项：defer 的话跟在回执后面进同一批（只在结果之后追加，不插队）；
    // 与回执一起算进本批预算，放不下时整批不进（与回执同一口径）。
    const deferred = round.deferred ?? [];
    if (!addMessages([call, ...minimal, ...deferred], batch)) return;
    if (keepReplies) {
      round.replies.forEach((reply, index) => {
        const stub = minimal[index];
        if (reply.content.length <= omitted.length || measureText(reply).chars - measureText(stub).chars <= remaining) {
          remaining -= measureText(reply).chars - measureText(stub).chars;
          batch[index + 1] = reply;
          return;
        }
        const lines = reply.content.split('\n');
        let excerpt = omitted;
        for (const line of lines) {
          const next = excerpt + '\n' + line;
          if (measureText({ ...stub, content: next }).chars - measureText(stub).chars > remaining) break;
          excerpt = next;
        }
        const fitted = { ...stub, content: excerpt };
        remaining -= measureText(fitted).chars - measureText(stub).chars;
        batch[index + 1] = fitted;
      });
    }
    toolMessages.unshift(batch);
  };
  const addTier = ({ key, heading, lines, max }: typeof context.tiers[number], defaultMax = 5_000) => {
    const picked: string[] = [];
    const header = heading ? heading + '\n' : '';
    let available = Math.min(remaining, max ?? defaultMax) - (JSON.stringify(header + '\n\n').length - 2);
    for (const line of lines) {
      const cost = JSON.stringify(line + '\n').length - 2;
      if (cost > available) { (rejected[key] ??= []).push(line); continue; }
      picked.push(line);
      available -= cost;
    }
    if (picked.length) addSection(key, header + picked.join('\n'));
  };

  if (remaining < 0 || Object.entries(context.required).some(([key, text]) => !addSection(key, text))) {
    throw new Error('本轮授权与必备上下文超过单次请求预算；请缩短本轮输入后重试。');
  }
  if (rounds.length) {
    addRound(rounds.at(-1)!, true);
    if (!toolMessages.length) throw new Error('最新工具调用无法在上下文预算内完整配对；本轮已停止。');
  }
  const priorityCount = context.priorityCount ?? 4;
  context.tiers.slice(0, priorityCount).forEach(tier => addTier(tier, 4_000));
  for (let index = history.length - 2; index >= 0; index--) {
    if (remaining < 7_000) break;
    const message = history[index];
    if (measureText(message).chars > Math.min(remaining - 7_000, 8_000)) break;
    addMessages([message], olderHistory);
  }
  // v1.3.92 第 8 项：压缩摘要是 history 里唯一不可丢的一条——丢了它，整轮压缩就白压了
  // （请求里既没摘要、又没旧原文，模型直接丢了整段旧剧情）；原话保留把历史撑长后，
  // 摘要正好会被上面 7000 字保留线裁掉。循环后补一次：只要总预算还装得下就放进来
  // （addMessages 的 cost 检查仍是硬上限，装不下就不进、引擎照常回退到未压缩请求）；
  // 位置仍在最前（它是 history[0]），其余旧消息的裁剪口径不动。
  const first = history.length > 1 ? history[0] : undefined;
  if (first && typeof (first as { content?: unknown }).content === 'string'
    && ((first as { content: string }).content.startsWith(COMPACTION_SUMMARY_PREFIX))
    && !olderHistory.includes(first)) {
    addMessages([first], olderHistory);
  }
  rounds.slice(0, -1).reverse().forEach(round => addRound(round, true));
  context.tiers.slice(priorityCount).forEach(tier => addTier(tier));
  sections.history = measureText(olderHistory);
  sections.toolReplies = measureText(toolMessages.flat().filter(message => 'tool_call_id' in message));
  sections.toolCalls = measureText(toolMessages.map(batch => batch[0]));
  const systemText = system.join('\n\n');
  const body = { ...base, messages: [{ role: 'system', content: systemText }, ...olderHistory, current, ...toolMessages.flat()] };
  return { body, sections, total: measureText(body), injected, rejected, systemText };
}
