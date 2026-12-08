// v1.3.68：tool_search 放到底——不用先搜，直接调，系统自动加载。
// 同一份存档跑两轮（同一个 Engine）：第一轮直接调 ev_close，当圈就执行成功，不用先搜；
// 第二轮再直接调 ev_query，不用重搜；第一轮调过的 ev_close 在第二轮请求里也有（调过一次一直可用）。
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

test('两轮直接调：第一轮 ev_close 当圈执行，第二轮 ev_query 不用重搜，调过的工具一直可用', async () => {
  // 准备一条尚未关闭的事件（直接调 execTool，不带清单快照——测试准备，不走模型分发）。
  const st: GameState = newGameState();
  st.phase = 'life';
  const receipt = execTool(st, 'ev_record', { kind: 'promise', summary: '约定：三日后交货' });
  expect(receipt.startsWith('已记')).toBe(true);
  const eventId = st.eventLog?.events[0]?.id as string;
  expect(eventId).toBeTruthy();
  expect(st.eventLog?.events[0]?.status).toBe('active');

  let mode: 'close' | 'query' = 'close';
  let step = 0;
  responder = () => {
    step++;
    if (mode === 'close') {
      if (step === 1) return sseToolCalls([{ name: 'ev_close', args: { id: eventId, note: '已了结' } }]);
      return sseText(PROSE);
    }
    if (step === 1) return sseToolCalls([{ name: 'ev_query', args: {} }]);
    return sseText(PROSE);
  };

  const errors: string[] = [];
  let doneCalls = 0;
  const attemptIds: string[] = [];
  const engine = new Engine({
    onAttempt(a) { attemptIds.push(a.attemptId); },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  requestBodies.length = 0;

  // —— 第一轮：不搜，直接调 ev_close ——
  await engine.send(st, '继续', { slotId: 'kernel-searchfree', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(fetchCalls).toBe(2);
  // 第一轮第 0 圈请求：带 tool_search，不带 ev_close（还没调过）
  expect(toolNamesInRequest(requestBodies[0])).toContain('tool_search');
  expect(toolNamesInRequest(requestBodies[0])).not.toContain('ev_close');
  // 事件当圈就已关闭（不用先搜）
  expect(st.eventLog?.events[0]?.status).toBe('closed');
  const events1 = await kernelEventStore.read('kernel-searchfree', attemptIds[0]);
  const closeResult = events1.filter(e => e.type === 'tool-result')
    .find(e => (e.data as { name?: string }).name === 'ev_close');
  expect((closeResult?.data as { denied?: boolean }).denied).toBe(false);
  const end1 = events1.find(e => e.type === 'attempt-end');
  expect((end1?.data as { reason?: string }).reason).toBe('completed');

  // —— 第二轮：再直接调一个从没搜过的 ev_query，不用重搜 ——
  mode = 'query';
  step = 0;
  const send2Start = requestBodies.length;
  await engine.send(st, '继续查', { slotId: 'kernel-searchfree', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(2);
  // 第二轮第 0 圈请求：上一轮调过的 ev_close 还在（调过一次一直可用），不用重搜
  expect(toolNamesInRequest(requestBodies[send2Start])).toContain('tool_search');
  expect(toolNamesInRequest(requestBodies[send2Start])).toContain('ev_close');
  // ev_query 直接调成功
  const events2 = await kernelEventStore.read('kernel-searchfree', attemptIds[1]);
  const queryResult = events2.filter(e => e.type === 'tool-result')
    .find(e => (e.data as { name?: string }).name === 'ev_query');
  expect((queryResult?.data as { denied?: boolean }).denied).toBe(false);
  const end2 = events2.find(e => e.type === 'attempt-end');
  expect((end2?.data as { reason?: string }).reason).toBe('completed');
  expect((end2?.data as { saved?: boolean }).saved).toBe(true);
}, 15000);
