// v1.3.68：不用先搜，直接调——ev_close 端到端验收
// 同一批直接调 ev_close → 当圈就执行成功、事件当圈关闭；下一圈请求带上 ev_close（自动加载进 loadedNames）。
// 覆盖：直接调用、自动加载、请求、分发、实际状态变更（单测数组是否冻结验不到这些）。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { execTool } from '../src/wanshi/core/tools';
import { kernelEventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* —— mock fetch：记录每次请求的 body，返回预设的 SSE —— */
const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchCalls = 0;
const requestBodies: string[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
  fetchCalls++;
  if (typeof init?.body === 'string') requestBodies.push(init.body);
  return responder(fetchCalls - 1);
};

const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
function streamOf(payload: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
}
function sseText(text: string): unknown {
  const payload = frame({ delta: { content: text }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseToolCalls(calls: { name: string; args: Record<string, unknown> }[]): unknown {
  const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
  const payload = frame({ delta: { tool_calls: tcs }, index: 0 })
    + frame({ delta: {}, finish_reason: 'tool_calls' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

/** 从请求 body 里取本圈发给模型的工具名。 */
function toolNamesInRequest(body: string): string[] {
  const parsed = JSON.parse(body) as { tools?: { function?: { name?: string } }[] };
  return (parsed.tools ?? []).map(t => t.function?.name ?? '').filter(Boolean);
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

test('ev_close：不用先搜，直接调当圈就执行；调过一次后下一圈请求里也有它', async () => {
  // 准备一条尚未关闭的事件（直接调 execTool，不带清单快照——测试准备，不走模型分发）。
  const st: GameState = newGameState();
  st.phase = 'life';
  const receipt = execTool(st, 'ev_record', { kind: 'promise', summary: '约定：三日后交货' });
  expect(receipt.startsWith('已记')).toBe(true);
  const eventId = st.eventLog?.events[0]?.id as string;
  expect(eventId).toBeTruthy();
  expect(st.eventLog?.events[0]?.status).toBe('active');

  // 第 0 圈：不搜，直接调 ev_close。第 1 圈：出正文。
  let round = 0;
  responder = () => {
    round++;
    if (round === 1) {
      return sseToolCalls([
        { name: 'ev_close', args: { id: eventId, note: '已了结' } },
      ]);
    }
    return sseText(PROSE);
  };

  const errors: string[] = [];
  let doneCalls = 0;
  let attemptId = '';
  const engine = new Engine({
    onAttempt(a) { attemptId = a.attemptId; },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  requestBodies.length = 0;
  await engine.send(st, '继续', { slotId: 'kernel-toollist', logicalId: Symbol() });

  // 整轮跑完，无报错
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(fetchCalls).toBe(2);

  // 第 0 圈请求：带 tool_search，不带 ev_close（还没调过）
  const round0Tools = toolNamesInRequest(requestBodies[0]);
  expect(round0Tools).toContain('tool_search');
  expect(round0Tools).not.toContain('ev_close');
  // 第 1 圈请求：带上 ev_close（直接调过一次，自动加载进 loadedNames）
  const round1Tools = toolNamesInRequest(requestBodies[1]);
  expect(round1Tools).toContain('ev_close');

  // 内核日志逐个工具结果
  const events = await kernelEventStore.read('kernel-toollist', attemptId);
  const toolResults = events.filter(e => e.type === 'tool-result');
  const of = (step: number, name: string) =>
    toolResults.find(e => (e.data as { step?: number; name?: string }).step === step
      && (e.data as { name?: string }).name === name);
  // 第 0 圈：ev_close 直接调成功（不用先搜）
  expect((of(0, 'ev_close')?.data as { denied?: boolean }).denied).toBe(false);

  // 事件当圈就已关闭
  expect(st.eventLog?.events[0]?.status).toBe('closed');
}, 10000);

test('getTurnTools：schema 与 names 来自同一批定义', async () => {
  const { getTurnTools } = await import('../src/wanshi/core/tools');
  const { tools, names } = getTurnTools(new Set(), 'xianxia');
  // schema 里的名字与 names 集合一致
  expect(tools.map(t => t.function.name).sort()).toEqual([...names].sort());
  // ev_close 按需：没搜过就不在清单里；搜过才在
  expect(names.has('ev_close')).toBe(false);
  expect(names.has('tool_search')).toBe(true);
  const loaded = new Set(['ev_close']);
  expect(getTurnTools(loaded, 'xianxia').names.has('ev_close')).toBe(true);
});

test('execTool：没传清单时不核对（直接调用的旧行为不变）', () => {
  const st: GameState = newGameState();
  st.phase = 'life';
  // 不带 allowedNames，直接调 ev_close（事件不存在 → 走原有处理，报“事件不存在”而不是“本圈未提供”）
  const r = execTool(st, 'ev_close', { id: 'no-such-event' });
  expect(r).toContain('事件不存在');
});
