// 内核借鉴落地 · 批 G：流式事件分层（v1.3.63）。
// 验收：统一事件枚举分发；工具调用项完成即执行（非注册类）；注册工具仍等正文写完；
// 收尾双重判定；同存档同输入下正文、工具调用、保存结果与 v1.3.62 逐项相同。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import { createStreamDispatcher, ToolCallAccumulator, decideEndTurn, type StreamEvent } from '../src/wanshi/core/kernel/stream';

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

function lifeState(): GameState {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.messages.push(
    { role: 'user', content: JSON.stringify({ 玩家输入: '第一轮' }) },
    { role: 'assistant', content: '第一轮正文。\n[选] 继续 :: 往前走 :: steady' },
  );
  return st;
}

test('统一事件枚举分发：文本 delta / 工具参数 delta / 完成各走一路，没配的 handler 静默跳过', () => {
  const seen: string[] = [];
  const { emit } = createStreamDispatcher({
    onTextDelta: (t) => { seen.push('text:' + t); },
    onToolArgDelta: (d) => { seen.push('tool-arg:' + d.index); },
    onCompleted: (info) => { seen.push('completed:' + info.endTurn); },
  });
  emit({ kind: 'text-delta', text: '你好' });
  emit({ kind: 'reasoning-delta', text: '想想' }); // 没配 handler，不炸
  emit({ kind: 'tool-arg-delta', index: 0, name: 'ev_query', args: '{}' });
  emit({ kind: 'tool-call-done', index: 0, name: 'ev_query', args: '{}' }); // 没配 handler，不炸
  emit({ kind: 'completed', endTurn: true, finishReason: 'stop' });
  expect(seen).toEqual(['text:你好', 'tool-arg:0', 'completed:true']);
});

test('累积器：参数片按序号拼；新序号开始时前一个调用完成；finish 刷出剩余；无名字的不产出', () => {
  const acc = new ToolCallAccumulator();
  expect(acc.add({ index: 0, id: 'c0', name: 'tool_', args: '{"qu' })).toEqual([]);
  expect(acc.add({ index: 0, name: 'search', args: 'ery":"图鉴"}' })).toEqual([]);
  const done = acc.add({ index: 1, id: 'c1', name: 'tj_upsert_entry', args: '{}' });
  expect(done).toHaveLength(1);
  expect(done[0]).toEqual({ kind: 'tool-call-done', index: 0, id: 'c0', name: 'tool_search', args: '{"query":"图鉴"}' });
  expect(acc.add({ index: 2, args: '{}' })).toEqual([{ kind: 'tool-call-done', index: 1, id: 'c1', name: 'tj_upsert_entry', args: '{}' }]);
  expect(acc.finish()).toEqual([]); // 序号 2 没名字，不产出
  expect(acc.completedCalls.map((c) => c.name)).toEqual(['tool_search', 'tj_upsert_entry']);
});

test('收尾双重判定：有待执行工具就先跑工具，不管模型说没说完；两样都没有才报错', () => {
  expect(decideEndTurn({ endTurn: true, hasFinalAnswer: true, hasPendingTools: false })).toBe('end');
  // 模型说完了、也有正文，但有待执行工具 → 不收尾，先跑工具（Codex end_turn 的教训）。
  expect(decideEndTurn({ endTurn: true, hasFinalAnswer: true, hasPendingTools: true })).toBe('run-tools');
  expect(decideEndTurn({ endTurn: false, hasFinalAnswer: false, hasPendingTools: true })).toBe('run-tools');
  expect(decideEndTurn({ endTurn: false, hasFinalAnswer: true, hasPendingTools: false })).toBe('end');
  expect(decideEndTurn({ endTurn: true, hasFinalAnswer: false, hasPendingTools: false })).toBe('error-no-answer');
  expect(decideEndTurn({ endTurn: false, hasFinalAnswer: false, hasPendingTools: false })).toBe('error-no-answer');
});

test('引擎：只读调用项完成即执行（流还没收完），注册工具仍等正文写完', async () => {
  const encoder = new TextEncoder();
  const order: string[] = [];
  const requestBodies: string[] = [];
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const toolFrame = (index: number, id: string, name: string, args: string) =>
    frame({ delta: { tool_calls: [{ index, id, function: { name, arguments: args } }] } });
  // 第一块：只读调用 tool_search（序号 0，参数已拼完）+ 注册调用 tj_upsert_entry（序号 1，刚开始）。
  // 序号 1 一出现，序号 0 即完成 → 早执行；第二块随后才到。
  const chunk1 = toolFrame(0, 'call_0', 'tool_search', '{"query":"图鉴"}')
    + toolFrame(1, 'call_1', 'tj_upsert_entry', '{"name":"测试');
  const chunk2 = toolFrame(1, 'call_1', '', '人物","kind":"人物","grade":"凡品","desc":"一把来路不明的旧剑，剑身刻满细纹。"}')
    + frame({ delta: {}, finish_reason: 'tool_calls' }) + 'data: [DONE]\n\n';
  const prosePayload = frame({ delta: { content: PROSE }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
  const streamOf = (first: string, second?: string) => new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(encoder.encode(first));
      if (second !== undefined) {
        setTimeout(() => { order.push('chunk2-enqueued'); c.enqueue(encoder.encode(second)); c.close(); }, 0);
      } else c.close();
    },
  });
  let requests = 0;
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    requests++;
    requestBodies.push(init?.body as string);
    if (requests === 1) return { ok: true, status: 200, body: streamOf(chunk1, chunk2), text: async () => '' };
    return { ok: true, status: 200, body: streamOf(prosePayload), text: async () => '' };
  };
  const st = lifeState();
  const errors: string[] = [];
  const early: string[] = [];
  let done = false;
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onStreamToolEarly(name, index) { order.push('early:' + name); early.push(name + ':' + index); },
    onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  await eng.send(st, '继续', { slotId: 'kernel-stream', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(done).toBe(true);
  // 只读调用在第二块到达之前就已执行；注册调用全程没早执行。
  expect(early).toEqual(['tool_search:0']);
  expect(order.indexOf('early:tool_search')).toBeGreaterThan(-1);
  expect(order.indexOf('early:tool_search')).toBeLessThan(order.indexOf('chunk2-enqueued'));
  expect(order.some((o) => o.startsWith('early:tj_upsert_entry'))).toBe(false);
  // 两轮请求都发出去了；第二轮请求里带齐两条工具回执（早执行的没丢、注册的也执行了）。
  expect(requests).toBe(2);
  expect(requestBodies[1]).toContain('"role":"tool"');
  expect(requestBodies[1]).toContain('tj_upsert_entry');
  // 正文已保存。
  expect(st.messages[st.messages.length - 1].content).toContain('山风吹过');
}, 15000);

test('引擎：模型说完了但有待执行工具时不收尾，先跑工具再写正文', async () => {
  const encoder = new TextEncoder();
  const requestBodies: string[] = [];
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  const toolPayload = frame({ delta: { tool_calls: [{ index: 0, id: 'call_0', function: { name: 'ev_query', arguments: '{}' } }] } })
    + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
  const prosePayload = frame({ delta: { content: PROSE }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
  let requests = 0;
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    requests++;
    requestBodies.push(init?.body as string);
    if (requests === 1) return { ok: true, status: 200, body: streamOf(toolPayload), text: async () => '' };
    return { ok: true, status: 200, body: streamOf(prosePayload), text: async () => '' };
  };
  const st = lifeState();
  const errors: string[] = [];
  let done = false;
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  await eng.send(st, '继续', { slotId: 'kernel-stream-dual', logicalId: Symbol() });
  // 旧行为会报“接口没有正常结束正文”；新行为跑工具、再写正文、正常保存。
  expect(errors).toEqual([]);
  expect(done).toBe(true);
  expect(requests).toBe(2);
  expect(requestBodies[1]).toContain('"role":"tool"');
  expect(st.messages[st.messages.length - 1].content).toContain('山风吹过');
}, 15000);
