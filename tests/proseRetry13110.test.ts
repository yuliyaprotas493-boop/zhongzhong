// v1.3.110：正文轮兜底 2 次（绽 2026-12-05 17:05 第五条：正文轮同样兜底 2 次；
// 两次都没出有效正文，本轮中断，卷宗不追加半成品；下一轮从已有卷宗和最近原文接续）。
// mock fetch SSE + 内存 localStorage，直接驱动 Engine。不发真实请求。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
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

/* —— mock fetch —— */
const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchCalls = 0;
(globalThis as unknown as Record<string, unknown>).fetch = async () => {
  fetchCalls++;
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
/** 只有思考、没有正文的流：单圈记 no-progress，3 圈连起来触发熔断。 */
function sseReasoningOnly(chars: number): unknown {
  const payload = frame({ delta: { reasoning_content: '想'.repeat(chars) }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

interface RunResult {
  errors: string[];
  doneCalls: number;
  attemptId: string;
  state: GameState;
}

function newEngine(onDoneExtra?: () => void): { engine: Engine; result: RunResult } {
  const result: RunResult = { errors: [], doneCalls: 0, attemptId: '', state: null as unknown as GameState };
  const engine = new Engine({
    onAttempt(a) { result.attemptId = a.attemptId; },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { result.errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      result.doneCalls++;
      if (complete) noteSaved?.();
      onDoneExtra?.();
    },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];
  return { engine, result };
}

test('v1.3.110：第一次没出正文，自动再跑一次，出正文并保存（用户消息只推一次）', async () => {
  // 第 1 次请求只有思考、没正文（抛“接口未返回正文”结束尝试）；第 2 次出正文。
  responder = (i) => (i < 1 ? sseReasoningOnly(100) : sseText(PROSE));
  const st = newGameState();
  const { engine, result } = newEngine();
  result.state = st;
  fetchCalls = 0;
  await engine.send(st, '继续', { slotId: 'prose-retry-once', logicalId: Symbol(), allowRetry: true });
  expect(fetchCalls).toBe(2); // 首轮 1 圈 + 自动重试 1 圈
  expect(result.doneCalls).toBe(2); // 首轮收尾一次 + 重试收尾一次
  expect(result.errors.some(e => e.includes('未返回正文'))).toBe(true);
  expect(st.messages.length).toBe(2); // 用户消息只推一次 + 正文
  expect(st.messages[0].role).toBe('user');
  expect(st.messages[1].role).toBe('assistant');
  expect(st.messages[1].content).toContain('山风吹过');
  const events = await kernelEventStore.read('prose-retry-once', result.attemptId);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
}, 30000);

test('v1.3.110：两次都没出有效正文，本轮中断，不保存（用户消息只推一次）', async () => {
  responder = () => sseReasoningOnly(100);
  const st = newGameState();
  const { engine, result } = newEngine();
  result.state = st;
  fetchCalls = 0;
  await engine.send(st, '继续', { slotId: 'prose-retry-twice', logicalId: Symbol(), allowRetry: true });
  expect(fetchCalls).toBe(2); // 首轮 1 圈 + 自动重试 1 圈，不再有第 3 次
  expect(result.doneCalls).toBe(2);
  expect(result.errors.some(e => e.includes('未返回正文'))).toBe(true);
  expect(st.messages.length).toBe(1); // 只有用户消息，正文没保存
  expect(st.messages[0].role).toBe('user');
  const events = await kernelEventStore.read('prose-retry-twice', result.attemptId);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('failed');
  expect((end?.data as { saved?: boolean }).saved).toBe(false);
}, 30000);

test('v1.3.110：手动重试不自动再试（每用户动作最多 2 次尝试）', async () => {
  responder = () => sseReasoningOnly(100);
  const st = newGameState();
  st.phase = 'life';
  const { engine, result } = newEngine();
  result.state = st;
  fetchCalls = 0;
  const logicalId = Symbol();
  await engine.send(st, '继续', { slotId: 'prose-retry-manual', logicalId, allowRetry: true });
  expect(fetchCalls).toBe(2); // 首轮 1 圈 + 自动重试 1 圈
  expect(result.doneCalls).toBe(2);
  // 用户再点一次重试：手动重试只跑一次，不自动再试
  await engine.retry(st, '继续', { slotId: 'prose-retry-manual', logicalId, allowRetry: true });
  expect(fetchCalls).toBe(3); // 手动重试 1 圈，没再自动加一次
  expect(result.doneCalls).toBe(3);
  // 手动重试会重推一次用户消息（旧行为：生产里失败的候选会被丢弃，重试从已保存状态重发，所以不重复）
  expect(st.messages.length).toBe(2);
}, 30000);
