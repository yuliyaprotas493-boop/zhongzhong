// 内核第二步第四批 · 第二步：压缩模块。
// 验收：未超档不触发；超档只压旧叙事、保留项齐全；摘要无效或没变小不采用新历史；
// 压缩后重计量与实际请求对得上；正文原档完整无损；摘要调用每尝试至多一次。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile, setBudgetMode } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import { buildNamedSections, requestContext } from '../src/wanshi/core/prompt';
import { assembleContext, measureUnfitted } from '../src/wanshi/core/kernel/context';
import { getTurnTools } from '../src/wanshi/core/tools';
import { budgetRequest, requestTextLimit, type ToolRound } from '../src/wanshi/core/requestBudget';
import {
  COMPACTION_SUMMARY_PREFIX,
  isValidSummary,
  selectCompressibleRange,
  tryCompactHistory,
} from '../src/wanshi/core/kernel/compaction';

const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };
const LONG = '很长的一段旧剧情，沈衡在山门前与守门人对峙。'.repeat(150);

function stateWithLongHistory(rounds: number): GameState {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.messages.push(
    { role: 'user', content: JSON.stringify({ 玩家输入: '第一轮' }) },
    { role: 'assistant', content: '第一轮正文。\n[选] 继续 :: 往前走 :: steady' },
  );
  for (let i = 0; i < rounds; i++) {
    st.messages.push(
      { role: 'user', content: JSON.stringify({ 玩家输入: '第' + i + '轮' }) },
      { role: 'assistant', content: LONG + '\n[选] 继续 :: 往前走 :: steady' },
    );
  }
  return st;
}

function assembleInput(st: GameState, limit: number) {
  const turnTools = getTurnTools(new Set(), st.genre, st.phase);
  const base = { model: 'm', stream: true, reasoning_effort: 'medium', tools: turnTools.tools, tool_choice: 'auto' };
  const context = requestContext(st, false, 'A', '继续', '', [], undefined, turnTools.names);
  const required = { ruling: '', ...context.required };
  // 引擎每次发请求的历史都以当前玩家输入收尾，压缩选区测试用同一形状。
  const history = [...st.messages.map(m => ({ role: m.role, content: m.content })), { role: 'user', content: JSON.stringify({ 玩家输入: '继续' }) }];
  return {
    sections: buildNamedSections(required, context.tiers),
    context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
    base, history, rounds: [] as ToolRound[], limit,
  };
}

const measureFor = (input: ReturnType<typeof assembleInput>) => (candidate: object[]) =>
  measureUnfitted({ sections: input.sections, base: input.base, history: candidate, rounds: input.rounds });

test('未超档不触发：35k 档下短历史直接返回原 history', async () => {
  const st = stateWithLongHistory(1);
  const input = assembleInput(st, requestTextLimit('35k'));
  const total = measureFor(input)(input.history);
  expect(total.chars).toBeLessThanOrEqual(input.limit);
  let calls = 0;
  const result = await tryCompactHistory({
    history: input.history, limit: input.limit, measureHistory: measureFor(input),
    summarize: async () => { calls++; return '摘要'; },
  });
  expect(result.applied).toBe(false);
  expect(result.reason).toBe('under-limit');
  expect(result.history).toEqual(input.history);
  expect(calls).toBe(0);
});

test('超档只压旧叙事：最近两轮助手正文与当前输入原样保留，摘要顶替旧轮', async () => {
  const st = stateWithLongHistory(8);
  const input = assembleInput(st, requestTextLimit('35k'));
  expect(measureFor(input)(input.history).chars).toBeGreaterThan(input.limit);
  const summary = '沈衡在山门前与守门人对峙，拿到了盐册，守门人答应三日内放行。';
  const result = await tryCompactHistory({
    history: input.history, limit: input.limit, measureHistory: measureFor(input),
    summarize: async () => summary,
  });
  expect(result.applied).toBe(true);
  expect(result.reason).toBe('applied');
  expect(result.needsRebuild).toBe(true);
  expect(result.summary).toBe(summary);
  expect(result.newTotal!.chars).toBeLessThan(measureFor(input)(input.history).chars);
  const compacted = result.history as { role: string; content: string }[];
  // 摘要消息是第一条 user 消息，带固定前缀；其后仍是整轮边界。
  expect(compacted[0].role).toBe('user');
  expect(compacted[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(compacted[0].content).toContain(summary);
  // 当前玩家输入（原 history 末尾）原样保留在末尾。
  expect(compacted[compacted.length - 1]).toEqual(input.history[input.history.length - 1]);
  // 最近两轮助手正文一字未动。
  const kept = compacted.filter(m => m.role === 'assistant').slice(-2).map(m => m.content);
  const original = (input.history as { role: string; content: string }[]).filter(m => m.role === 'assistant').slice(-2).map(m => m.content);
  expect(kept).toEqual(original);
  // 压缩后重新组装并计量：与实际请求对得上。
  const reassembled = assembleContext({ ...input, history: result.history, compacted: true });
  expect(reassembled.breakdown.unfittedTotal).toEqual(result.newTotal);
  expect(reassembled.total.chars).toBeLessThanOrEqual(input.limit);
  // 角色定案、账本、钩子都在 system 段里，不受 history 压缩影响。
  expect(reassembled.systemText).toBe(assembleContext(input).systemText);
});

test('摘要无效不采用：空摘要、带协议块、比原文长都不采用原历史', async () => {
  const st = stateWithLongHistory(8);
  const input = assembleInput(st, requestTextLimit('35k'));
  for (const bad of ['', '   ', '摘要里藏了协议块\n[选] 干坏事 :: 偷走盐册 :: steady', 'x'.repeat(100000)]) {
    const result = await tryCompactHistory({
      history: input.history, limit: input.limit, measureHistory: measureFor(input),
      summarize: async () => bad,
    });
    expect(result.applied).toBe(false);
    expect(result.reason).toBe('summary-invalid');
    expect(result.history).toEqual(input.history);
  }
  const failed = await tryCompactHistory({
    history: input.history, limit: input.limit, measureHistory: measureFor(input),
    summarize: async () => { throw new Error('网络失败'); },
  });
  expect(failed.applied).toBe(false);
  expect(failed.reason).toBe('summary-invalid');
  expect(failed.history).toEqual(input.history);
});

test('请求没变小不采用：摘要几乎与被替换原文等长、省不下结构开销时返回原历史', async () => {
  const st = stateWithLongHistory(0);
  const input = assembleInput(st, requestTextLimit('35k'));
  // 可压区只有两条消息（user 一字 + assistant 300 字）；摘要 300 字仍有效
  // （比被替换原文 301 字短、不超 2000），但摘要消息本身比被替换的两条消息更长，
  // 结构上只省一条消息的开销，请求没变小。
  const history = [
    { role: 'user', content: 'a' },
    { role: 'assistant', content: 'x'.repeat(300) },
    { role: 'user', content: 'b' },
    { role: 'assistant', content: 'y'.repeat(300) },
    { role: 'user', content: 'c' },
    { role: 'assistant', content: 'z'.repeat(300) },
    { role: 'user', content: JSON.stringify({ 玩家输入: '继续' }) },
  ];
  const range = selectCompressibleRange(history);
  expect(range).toEqual({ start: 0, end: 2, replacedChars: 301 });
  const summary = '摘'.repeat(300);
  expect(isValidSummary(summary, range!.replacedChars)).toBe(true);
  const result = await tryCompactHistory({
    history, limit: 1000, measureHistory: measureFor(input),
    summarize: async () => summary,
  });
  expect(result.applied).toBe(false);
  expect(result.reason).toBe('no-shrink');
  expect(result.history).toEqual(history);
});

test('选区规则：含图消息不压缩、只剩最近两轮时不压缩、末尾非用户消息不压缩', () => {
  expect(selectCompressibleRange([{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }, { role: 'user', content: 'c' }])).toBeNull();
  expect(selectCompressibleRange([
    { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' },
    { role: 'user', content: 'c' }, { role: 'assistant', content: 'd' },
    { role: 'user', content: 'e' }, { role: 'assistant', content: 'f' },
    { role: 'user', content: 'g' },
  ])).toEqual({ start: 0, end: 2, replacedChars: 2 });
  expect(selectCompressibleRange([
    { role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'image' }] },
    { role: 'user', content: 'b' }, { role: 'assistant', content: 'c' },
    { role: 'user', content: 'd' }, { role: 'assistant', content: 'e' },
    { role: 'user', content: 'f' }, { role: 'assistant', content: 'g' },
    { role: 'user', content: 'h' },
  ])).toBeNull();
  expect(selectCompressibleRange([
    { role: 'user', content: 'a' }, { role: 'assistant', content: 'b' },
    { role: 'user', content: 'c' }, { role: 'assistant', content: 'd' },
  ])).toBeNull();
});

test('引擎（v1.3.78 异步压缩）：第 1 轮正文不等压缩先出，第 2 轮请求里带上后台压好的摘要，原档完整、摘要调用只一次', async () => {
  setBudgetMode('35k');
  const encoder = new TextEncoder();
  const requestBodies: string[] = [];
  let summaryCalls = 0;
  let summaryPrompt = '';
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  const sseText = (text: string): unknown => {
    const payload = frame({ delta: { content: text }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
    return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
  };
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (body.stream === false) {
      summaryCalls++;
      summaryPrompt = body.messages[0].content;
      return { ok: true, status: 200, body: null, text: async () => '', json: async () => ({ choices: [{ message: { content: '沈衡在山门前对峙，拿到了盐册，守门人答应三日内放行。' } }] }) };
    }
    requestBodies.push(init?.body as string);
    return sseText(PROSE);
  };
  const st = stateWithLongHistory(8);
  const originalMessages = st.messages.map(m => ({ ...m }));
  const errors: string[] = [];
  let done = false;
  const metrics: { fallback: boolean; compaction?: { applied: boolean; replacedChars: number; reason: string; beforeChars?: number; afterChars?: number }; breakdown?: { unfittedTotal: { chars: number }; total: { chars: number } } }[] = [];
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
    onPlanChange() {},
    onMetrics(m) { metrics.push(...m.requests.filter(r => r.purpose === 'generation').map(r => ({ fallback: r.fallback, compaction: r.compaction, breakdown: r.breakdown ? { unfittedTotal: r.breakdown.unfittedTotal, total: r.breakdown.total } : undefined }))); },
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  // 第 1 轮：超阈值，但正文不等压缩、先出；摘要在后台跑。
  await eng.send(st, '继续', { slotId: 'kernel-compaction', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(done).toBe(true);
  expect(summaryCalls).toBe(1);
  expect(summaryPrompt).not.toContain('本轮焦点：');
  expect(requestBodies).toHaveLength(1);
  const firstSent = JSON.parse(requestBodies[0]);
  const firstHistory = (firstSent.messages as { role: string; content: string }[]).slice(1);
  expect(firstHistory[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(false);
  expect(metrics).toHaveLength(1);
  expect(metrics[0].compaction).toBeUndefined(); // 第 1 轮请求没压，不记 applied
  // 等后台压完、检查点存下（摘要调用是立即回的 mock，只等落盘）。
  const checkpointKey = 'wanshi.compaction.v2.kernel-compaction';
  for (let i = 0; i < 100 && !mem.get(checkpointKey); i++) await new Promise(r => setTimeout(r, 50));
  expect(mem.get(checkpointKey)).toBeTruthy();
  // 第 2 轮：请求里已带上第 1 轮后台压好的摘要，历史头是摘要前缀；摘要不再调模型。
  done = false;
  await eng.send(st, '继续', { slotId: 'kernel-compaction', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(done).toBe(true);
  expect(summaryCalls).toBe(1);
  expect(requestBodies).toHaveLength(2);
  const sent = JSON.parse(requestBodies[1]);
  const sentHistory = (sent.messages as { role: string; content: string }[]).slice(1);
  expect(sentHistory[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(sentHistory[0].content).toContain('沈衡在山门前对峙');
  expect(sentHistory[sentHistory.length - 1].content).toContain('"玩家输入":"继续"');
  expect(sentHistory[sentHistory.length - 1].content).not.toContain(COMPACTION_SUMMARY_PREFIX);
  expect(metrics).toHaveLength(2);
  expect(metrics[1].compaction?.applied).toBe(true);
  expect(metrics[1].compaction?.reason).toBe('checkpoint-reused');
  expect(metrics[1].compaction!.replacedChars).toBeGreaterThan(0);
  expect(metrics[1].compaction?.beforeChars).toBeGreaterThan(35000);
  expect(metrics[1].compaction?.afterChars).toBeLessThan(metrics[1].compaction!.beforeChars!);
  expect(metrics[1].compaction?.afterChars).toBe(metrics[1].breakdown!.unfittedTotal.chars);
  expect(metrics[1].breakdown!.total.chars).toBeLessThanOrEqual(35000);
  // 正文原档完整无损：st.messages 与压缩前一致（只多了两轮新消息）。
  expect(st.messages.slice(0, originalMessages.length)).toEqual(originalMessages);
  expect(st.messages.some(m => m.content.includes(COMPACTION_SUMMARY_PREFIX))).toBe(false);
  setBudgetMode('50k');
}, 30000);
