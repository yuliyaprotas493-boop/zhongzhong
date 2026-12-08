// 内核第二步第四批 · 第一步：上下文组装与计量。
// 验收：组装输出与现在实际发出的请求一致；计量分项之和与实际请求大小对得上；
// 降级重组装后无 tools、正文表单记账行动规则仍在。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import { buildNamedSections, requestContext } from '../src/wanshi/core/prompt';
import { assembleContext, measureUnfitted } from '../src/wanshi/core/kernel/context';
import { measureRequest, recordPromptTokens } from '../src/wanshi/core/kernel/meter';
import { budgetRequest, measureText, requestTextLimit, type ToolRound } from '../src/wanshi/core/requestBudget';
import { directToolScopes, getTurnTools } from '../src/wanshi/core/tools';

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

function stateWithHistory(): GameState {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.messages.push(
    { role: 'user', content: JSON.stringify({ 玩家输入: '第一轮' }) },
    { role: 'assistant', content: '第一轮正文。\n[选] 继续 :: 往前走 :: steady' },
    { role: 'user', content: JSON.stringify({ 玩家输入: '第二轮' }) },
    { role: 'assistant', content: '第二轮正文。\n[选] 继续 :: 往前走 :: steady' },
  );
  return st;
}

function assembleInput(st: GameState, useTools = true) {
  const turnTools = getTurnTools(new Set(), st.genre, st.phase);
  const turnToolNames = useTools ? turnTools.names : new Set<string>();
  const base = { model: 'm', stream: true, reasoning_effort: 'medium', ...(useTools ? { tools: turnTools.tools, tool_choice: 'auto' } : { temperature: 0.9 }) };
  const context = requestContext(st, !useTools, 'A', '第二轮', '', [], undefined, turnToolNames, directToolScopes(st.genre, st.phase));
  const required = { ruling: '', ...context.required };
  const history = st.messages.map(m => ({ role: m.role, content: m.content }));
  return {
    sections: buildNamedSections(required, context.tiers),
    context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
    base, history, rounds: [] as ToolRound[], limit: requestTextLimit('50k'),
  };
}

test('命名段：顺序与组装一致，contract + genreRules 拼回即原合同文本', () => {
  const st = stateWithHistory();
  const context = requestContext(st, false, 'A', '第二轮', '', [], undefined, new Set(['tool_search', 'ev_query', 'ev_record']), directToolScopes(st.genre, st.phase));
  const required = { ruling: '本轮险境裁决', ...context.required };
  const sections = buildNamedSections(required, context.tiers);
  expect(sections.length).toBeGreaterThan(0);
  sections.forEach((section, index) => expect(section.order).toBe(index));
  expect(new Set(sections.map(s => s.name)).size).toBe(sections.length);
  expect(sections[0].name).toBe('ruling');
  const contractIndex = sections.findIndex(s => s.name === 'contract');
  const genreIndex = sections.findIndex(s => s.name === 'genreRules');
  expect(contractIndex).toBeGreaterThanOrEqual(0);
  expect(genreIndex).toBe(contractIndex + 1);
  expect(sections[contractIndex].text + '\n\n' + sections[genreIndex].text).toContain('正文前先核对事实');
  expect(sections[genreIndex].text).toContain('机缘有来路、条件、时限与代价');
  expect(sections.find(s => s.name === 'toolGuide')?.text).toContain('本圈工具调用');
  expect(sections.some(s => s.name === 'proseReminder')).toBe(true);
  expect(sections.every(s => s.text.length > 0)).toBe(true);
});

test('组装入口与现有 budgetRequest 同输入下输出一致', () => {
  const st = stateWithHistory();
  const input = assembleInput(st);
  const assembled = assembleContext(input);
  const legacy = budgetRequest(input.base,
    { priorityCount: input.context.priorityCount, required: input.context.required, tiers: input.context.tiers },
    input.history, input.rounds, input.limit);
  expect(assembled.messages).toEqual((legacy.body as { messages: object[] }).messages);
  expect(assembled.tools).toEqual((legacy.body as { tools?: unknown[] }).tools);
  expect(assembled.systemText).toBe(legacy.systemText);
  expect(assembled.total).toEqual(legacy.total);
  expect(assembled.sectionSizes).toEqual(legacy.sections);
  expect(assembled.compacted).toBe(false);
  // 无工具模式同样一致。
  const noTools = assembleInput(st, false);
  const assembledNoTools = assembleContext(noTools);
  const legacyNoTools = budgetRequest(noTools.base,
    { priorityCount: noTools.context.priorityCount, required: noTools.context.required, tiers: noTools.context.tiers },
    noTools.history, noTools.rounds, noTools.limit);
  expect(assembledNoTools.messages).toEqual((legacyNoTools.body as { messages: object[] }).messages);
  expect(assembledNoTools.tools).toBeUndefined();
  expect(assembledNoTools.systemText).toBe(legacyNoTools.systemText);
});

test('计量：分项之和等于实际请求大小，工具 schema 单列，prompt_tokens 单列', () => {
  const st = stateWithHistory();
  const input = assembleInput(st);
  const assembled = assembleContext(input);
  const b = assembled.breakdown;
  const sum = (sizes: { chars: number; bytes: number; estimatedTokens: number }[]) =>
    sizes.reduce((acc, s) => ({ chars: acc.chars + s.chars, bytes: acc.bytes + s.bytes, estimatedTokens: acc.estimatedTokens + s.estimatedTokens }),
      { chars: 0, bytes: 0, estimatedTokens: 0 });
  const parts = [...Object.values(b.sections), b.history, b.currentInput, b.toolCalls, b.toolReplies, b.toolSchemas, b.envelope];
  const total = sum(parts);
  expect(total.chars).toBe(b.total.chars);
  expect(total.bytes).toBe(b.total.bytes);
  expect(total.estimatedTokens).toBe(b.total.estimatedTokens);
  expect(b.envelope.chars).toBeGreaterThanOrEqual(0);
  expect(b.toolSchemas.chars).toBeGreaterThan(0);
  expect(b.toolSchemas.chars).toBe(measureText((assembled.body as { tools: unknown[] }).tools).chars);
  expect(b.currentInput.chars).toBeGreaterThan(0);
  expect(b.promptTokens).toBeUndefined();
  recordPromptTokens(b, { prompt_tokens: 12345 });
  expect(b.promptTokens).toBe(12345);
  // 无工具模式：工具 schema 为零，工具调用与回执为零。
  const noTools = assembleContext(assembleInput(st, false));
  expect(noTools.breakdown.toolSchemas.chars).toBe(0);
  expect(noTools.breakdown.toolCalls.chars).toBe(measureText([]).chars);
  expect(noTools.tools).toBeUndefined();
  // 计量与实际发出的 body 对得上。
  expect(measureText(assembled.body)).toEqual(assembled.total);
});

test('未裁剪总量：长历史下超过字数档且大于裁剪后总量', () => {
  const st = stateWithHistory();
  const long = '很长的一段旧剧情。'.repeat(600);
  for (let i = 0; i < 10; i++) {
    st.messages.push(
      { role: 'user', content: JSON.stringify({ 玩家输入: '第' + i + '轮' }) },
      { role: 'assistant', content: long + '\n[选] 继续 :: 往前走 :: steady' },
    );
  }
  const input = assembleInput(st);
  const unfitted = measureUnfitted(input);
  const assembled = assembleContext(input);
  expect(unfitted.chars).toBeGreaterThan(input.limit);
  expect(unfitted.chars).toBeGreaterThan(assembled.total.chars);
  expect(assembled.breakdown.unfittedTotal).toEqual(unfitted);
});

test('降级重组装：第二请求无 tools、计量工具 schema 为零，正文表单记账行动规则仍在', async () => {
  const encoder = new TextEncoder();
  let fetchCalls = 0;
  const requestBodies: string[] = [];
  const metrics: { fallback: boolean; breakdown?: { toolSchemas: { chars: number }; promptTokens?: number } }[] = [];
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  const sseText = (text: string): unknown => {
    const payload = frame({ delta: { content: text }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
    return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
  };
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    fetchCalls++;
    if (typeof init?.body === 'string') requestBodies.push(init.body);
    if (fetchCalls === 1) return { ok: false, status: 400, body: null, text: async () => 'no tools' };
    return sseText(PROSE);
  };
  const st = newGameState();
  st.phase = 'life';
  const errors: string[] = [];
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { if (complete) noteSaved?.(); },
    onPlanChange() {},
    onMetrics(m) { metrics.push(...m.requests.map(r => ({ fallback: r.fallback, breakdown: r.breakdown ? { toolSchemas: r.breakdown.toolSchemas, promptTokens: r.breakdown.promptTokens } : undefined }))); },
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  await eng.send(st, '继续', { slotId: 'kernel-meter', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(fetchCalls).toBe(2);
  expect(JSON.parse(requestBodies[1]).tools).toBeUndefined();
  const system2 = (JSON.parse(requestBodies[1]).messages as { role: string; content: string }[])[0].content;
  expect(system2).toContain('[选]');
  expect(system2).toContain('[账]');
  expect(system2).toContain('[定]');
  expect(metrics).toHaveLength(2);
  expect(metrics[0].fallback).toBe(false);
  expect(metrics[1].fallback).toBe(true);
  expect(metrics[1].breakdown?.toolSchemas.chars).toBe(0);
}, 15000);
