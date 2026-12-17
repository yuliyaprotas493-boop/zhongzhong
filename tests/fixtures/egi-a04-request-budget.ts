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

// Image references are freshly built by toApiMessages. Never retain a slot or
// trust a mutated URL. Most saved data URLs are ASCII and need no byte buffer.
const imageSizes = new WeakMap<object, { url: string; bytes: number }>();
function budgetJSON(value: unknown, images?: { bytes: number }) {
  if (typeof value === 'string') return JSON.stringify(value);
  return JSON.stringify(value, (key, item) => {
    if (key === 'image_url' && typeof item?.url === 'string') {
      if (images) {
        const url: string = item.url;
        let hit = imageSizes.get(item);
        if (!hit || hit.url !== url) {
          hit = { url, bytes: /[^\x00-\x7f]/.test(url) ? encoder.encode(url).length : url.length };
          imageSizes.set(item, hit);
        }
        images.bytes += hit.bytes;
      }
      return { ...item, url: '[image]' };
    }
    return item;
  }) ?? '';
}

// Only full-request measurements opt in; no persistent cache or extra fields in logs.
const exactTokenWeights = new WeakMap<object, number>();
export function measureText(value: unknown, trackReplacement = false) {
  const images = { bytes: 0 };
  const text = budgetJSON(value, images);
  // 每个单元先计一字节；配对代理项共四字节，孤立项按 TextEncoder 的替换字符计三字节。
  // 保留旧的 UTF-16 计价，避免额外生成全长 UTF-8 数组和删除中文后的字符串。
  let ascii = 0, bytes = text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 128) ascii++;
    else if (c < 0x800) bytes++;
    else {
      bytes += 2;
      if (c >= 0xd800 && c <= 0xdbff) {
        const low = text.charCodeAt(i + 1);
        if (low >= 0xdc00 && low <= 0xdfff) i++;
      }
    }
  }
  const quarters = ascii + 4 * (text.length - ascii);
  const size = { chars: text.length, bytes, imageBytes: images.bytes, estimatedTokens: Math.ceil(quarters / 4) };
  if (trackReplacement) exactTokenWeights.set(size, quarters);
  return size;
}

export type ContextSize = ReturnType<typeof measureText>;

/** Exact delta in the existing estimator, NOT the provider tokenizer.
 * Caller proves one JSON string segment is replaced, with unchanged delimiters
 * and all other data. Quoted-string lengths cancel; token rounding happens once.
 * Untracked/serialized measurements cannot establish exact fractional weight.
 */
export function measureStringReplacement(total: ContextSize, before: string, after: string): ContextSize | undefined {
  const weight = exactTokenWeights.get(total);
  if (weight === undefined || Math.ceil(weight / 4) !== total.estimatedTokens) return undefined;
  const a = measureText(before, true), b = measureText(after, true);
  const quarters = weight + exactTokenWeights.get(b)! - exactTokenWeights.get(a)!;
  const chars = total.chars + b.chars - a.chars;
  const bytes = total.bytes + b.bytes - a.bytes;
  if (chars < 0 || bytes < 0 || quarters < 0 || !Number.isSafeInteger(quarters)) return undefined;
  const result = { chars, bytes, imageBytes: total.imageBytes, estimatedTokens: Math.ceil(quarters / 4) };
  exactTokenWeights.set(result, quarters);
  return result;
}
export type ToolRound = { call: { role: string; content: string; tool_calls: unknown[] }; replies: { role: string; tool_call_id: string; content: string }[]; /** v1.3.93 第 11 项：随本批结果带到下一请求的 user 消息（deferContext / 重复提醒），只在回执之后追加，不插队。 */ deferred?: { role: string; content: string }[] };

export function budgetRequest(base: object, context: {
  priorityCount?: number;
  required: Record<string, string>;
  tiers: { key: string; heading: string; lines: string[]; max?: number;
    // REPORT-204：尾行预留——末 reserveTail 行先占预算必进，
    // 正文行被总预算拒后 tailRecount 按拒行重算尾行
    // （未列明说计数真）；reserveExtra 预留尾行补行空间。
    reserveTail?: number; reserveExtra?: number;
    tailRecount?: (rejected: string[]) => string[];
    fallback?: { ifKeyNotInjected: string; lines: string[];
      reserveTail?: number; reserveExtra?: number;
      tailRecount?: (rejected: string[]) => string[] } }[];
}, history: object[], rounds: ToolRound[], limit = REQUEST_TEXT_LIMIT) {
  const current = history.at(-1)!;
  const system: string[] = [];
  const olderHistory: object[] = [];
  const toolMessages: object[][] = [];
  const sections: Record<string, ContextSize> = {};
  const injected: Record<string, string> = {};
  const rejected: Record<string, string[]> = {};
  let remaining = limit - budgetJSON({ ...base, messages: [{ role: 'system', content: '' }, current] }).length;
  sections.requestMetadata = measureText(base);
  sections.authorization = measureText(current);

  const reserveSection = (key: string, text: string) => {
    if (!text) return true;
    const size = measureText(text);
    const cost = size.chars + 2; // two escaped newlines, minus the outer quotes
    if (cost > remaining) return false;
    remaining -= cost;
    sections[key] = size;
    injected[key] = text;
    return true;
  };
  const addSection = (key: string, text: string) => {
    if (!reserveSection(key, text)) return false;
    if (text) system.push(text);
    return true;
  };
  const addMessages = (messages: object[], target: object[]) => {
    const cost = messages.reduce((sum, message) => sum + budgetJSON(message).length + 1, 0);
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
        const fullCost = budgetJSON(reply).length - budgetJSON(stub).length;
        if (reply.content.length <= omitted.length || fullCost <= remaining) {
          remaining -= fullCost;
          batch[index + 1] = reply;
          return;
        }
        // 同一条回执只变 content。JSON 转义后的换行占两格，恰抵单行两端引号；
        // 两行之间有换行，跨行代理项不可能配对。逐行量一次，避免反复复制整段前缀。
        const lines = [omitted];
        for (const line of reply.content.split('\n')) {
          const extra = JSON.stringify(line).length;
          if (extra > remaining) break;
          remaining -= extra;
          lines.push(line);
        }
        const fitted = { ...stub, content: lines.join('\n') };
        batch[index + 1] = fitted;
      });
    }
    toolMessages.unshift(batch);
  };
  const addTier = (tier: typeof context.tiers[number], defaultMax = 5_000) => {
    const { key, heading, max, fallback } = tier;
    let { lines, reserveTail, reserveExtra, tailRecount } = tier;
    // REPORT-193：依赖块被总预算拒行/未注入时恢复 fallback 行
    // （宁双注入不藏账）；依赖块完整注入时逐字不变。
    if (fallback && (!injected[fallback.ifKeyNotInjected]
      || (rejected[fallback.ifKeyNotInjected]?.length ?? 0) > 0)) {
      lines = fallback.lines;
      reserveTail = fallback.reserveTail;
      reserveExtra = fallback.reserveExtra;
      tailRecount = fallback.tailRecount;
    }
    const costOf = (line: string) => JSON.stringify(line).length;
    // REPORT-204：尾行预留先占预算，正文行在剩余内选取；
    // 无预留的 tier 口径逐字不变。
    const tailCount = Math.min(Math.max(0, reserveTail ?? 0), lines.length);
    const bodyLines = tailCount ? lines.slice(0, -tailCount) : lines;
    const tailLines = tailCount ? lines.slice(-tailCount) : [];
    const picked: string[] = [];
    const header = heading ? heading + '\n' : '';
    let available = Math.min(remaining, max ?? defaultMax) - (JSON.stringify(header + '\n\n').length - 2)
      - tailLines.reduce((sum, line) => sum + costOf(line), 0)
      - Math.max(0, reserveExtra ?? 0);
    const tierRejected: string[] = [];
    for (const line of bodyLines) {
      const cost = costOf(line);
      if (cost > available) { tierRejected.push(line); continue; }
      picked.push(line);
      available -= cost;
    }
    const tail = tailCount && tailRecount ? tailRecount(tierRejected) : tailLines;
    const all = [...picked, ...tail];
    const cap = Math.min(remaining, max ?? defaultMax);
    const sectionCost = (text: string) =>
      JSON.stringify(text + '\n\n').length - 2;
    const content = header + all.join('\n');
    if (all.length && sectionCost(content) <= cap && addSection(key, content)) {
      if (tierRejected.length) (rejected[key] ??= []).push(...tierRejected);
      return;
    }
    // REPORT-206：标题+尾行超总预算/块帽时整块静默消失、
    // 尾行不登记，模型当整块不存在。降级只出尾行明说
    // （拒行按全量重算，先带标题、再去标题、再只出重算
    // 新增的明说行）；仍装不下整块不出，但未注入行全
    // 登记，诊断与 fallback 依赖判定可见，不静默。
    // 两档降级各按真展示重算：只出尾行时原尾行算展示；
    // 只出明说时原尾行也被丢、计入未列（不含原明说本身，
    // 其计数已在重算基数内），shown+未列恒等于全量。
    const tailOnly = tailCount && tailRecount
      ? tailRecount(bodyLines) : tailLines;
    const noteOnly = tailCount && tailRecount
      ? tailRecount([...bodyLines, ...tailLines.filter(line =>
        !/^（另有\d+条未列，勿当不存在）$/.test(line.trim()))])
        .filter(line => !tailLines.includes(line))
      : [];
    const candidates: string[][] = [
      tailOnly, noteOnly,
    ].filter(c => c.length);
    for (const cand of candidates) {
      for (const text of [header + cand.join('\n'), cand.join('\n')]) {
        if (sectionCost(text) > cap) continue;
        if (!addSection(key, text)) continue;
        const shown = new Set(cand);
        const missed = lines.filter(line => !shown.has(line));
        if (missed.length) (rejected[key] ??= []).push(...missed);
        return;
      }
    }
    if (lines.length) (rejected[key] ??= []).push(...lines);
  };

  // 末段索引仍是必备上下文：先留预算，最后输出，既不裁掉也不让世界/存档/工具说明压在后面。
  const contractFinal = context.required.contractFinal ?? '';
  if (remaining < 0 || !reserveSection('contractFinal', contractFinal)
    || Object.entries(context.required).some(([key, text]) => key !== 'contractFinal' && !addSection(key, text))) {
    throw new Error('本轮授权与必备上下文超过单次请求预算；请缩短本轮输入后重试。');
  }
  if (rounds.length) {
    addRound(rounds.at(-1)!, true);
    if (!toolMessages.length) throw new Error('最新工具调用无法在上下文预算内完整配对；本轮已停止。');
  }
  const priorityCount = context.priorityCount ?? 4;
  context.tiers.slice(0, priorityCount).forEach(tier => addTier(tier, 4_000));
  // REPORT-207：旧对话/旧工具轮被总预算裁掉此前静默，
  // 模型易把没列的旧事当未发生（201-206 投影/清单
  // 截断明说的历史面）。先按候选全量位数预留明说预算，
  // 历史与旧工具轮选取后按真展示计数出明说；无裁剪时
  // 预留全额释放、文本逐字不变。明说仍装不下（极端
  // 紧）登记 rejected，不静默。
  const omittedNoteText = (hist: number, toolRounds: number) =>
    [
      hist > 0 ? `（另有${hist}条较早消息未列入本轮，勿当未发生）` : '',
      toolRounds > 0
        ? `（另有${toolRounds}轮较早工具回执未列入本轮，勿当未发生）`
        : '',
    ].join('');
  const noteReserveWanted = JSON.stringify(
    omittedNoteText(
      Math.max(0, history.length - 1),
      Math.max(0, rounds.length - 1),
    ) + '\n\n',
  ).length - 2;
  const noteReserve = (history.length > 1 || rounds.length > 1)
    ? Math.min(noteReserveWanted, Math.max(0, remaining)) : 0;
  remaining -= noteReserve;
  for (let index = history.length - 2; index >= 0; index--) {
    if (remaining < 7_000) break;
    const message = history[index];
    const chars = budgetJSON(message).length;
    if (chars > Math.min(remaining - 7_000, 8_000)) break;
    remaining -= chars + 1; // 7000 reserved above already covers the comma.
    olderHistory.unshift(message);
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
  remaining += noteReserve;
  {
    // Each accepted history occurrence comes from the input exactly once,
    // including a pinned first summary even when references are repeated.
    const omittedHist = Math.max(0, history.length - 1 - olderHistory.length);
    const omittedRounds = Math.max(0, rounds.length - 1)
      - Math.max(0, toolMessages.length - (rounds.length ? 1 : 0));
    const note = omittedNoteText(omittedHist, omittedRounds);
    if (note && !addSection('historyOmitted', note))
      (rejected.historyOmitted ??= []).push(note);
  }
  context.tiers.slice(priorityCount).forEach(tier => addTier(tier));
  sections.history = measureText(olderHistory);
  sections.toolReplies = measureText(toolMessages.flat().filter(message => 'tool_call_id' in message));
  sections.toolCalls = measureText(toolMessages.map(batch => batch[0]));
  if (contractFinal) system.push(contractFinal);
  const systemText = system.join('\n\n');
  const body = { ...base, messages: [{ role: 'system', content: systemText }, ...olderHistory, current, ...toolMessages.flat()] };
  return { body, sections, total: measureText(body, true), injected, rejected, systemText };
}
