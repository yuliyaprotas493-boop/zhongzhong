// v1.3.77 重试退避：接口失败自动重发（只对 transient 失败：429、5xx、网络超时/断开；
// 最多 3 次，间隔 1 秒、2 秒、4 秒；每次重发记进 metrics；仍受 6 分钟整轮兜底约束；
// 用户手动重试 retry() 不动）。
import { expect, test } from 'bun:test';
import { Engine, type TurnMetrics } from '../src/wanshi/core/engine';
import { fetchWithRetry, isTransientError, isTransientStatus, MAX_RETRIES, RETRY_DELAYS_MS } from '../src/wanshi/core/kernel/retry';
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

/* —— 单元：分类 —— */
test('分类：429 与 5xx 才重发，4xx（除 429）不重发', () => {
  expect(isTransientStatus(429)).toBe(true);
  expect(isTransientStatus(500)).toBe(true);
  expect(isTransientStatus(502)).toBe(true);
  expect(isTransientStatus(503)).toBe(true);
  expect(isTransientStatus(400)).toBe(false);
  expect(isTransientStatus(401)).toBe(false);
  expect(isTransientStatus(403)).toBe(false);
  expect(isTransientStatus(404)).toBe(false);
  expect(isTransientStatus(415)).toBe(false);
  expect(isTransientStatus(422)).toBe(false);
  expect(MAX_RETRIES).toBe(3);
  expect([...RETRY_DELAYS_MS]).toEqual([1000, 2000, 4000]);
});

test('分类：网络断开算 transient，AbortError（用户停 / 看门狗停）不算', () => {
  expect(isTransientError(new Error('Failed to fetch'))).toBe(true);
  expect(isTransientError(new Error('NetworkError when attempting to fetch resource.'))).toBe(true);
  expect(isTransientError(new TypeError('Failed to fetch'))).toBe(true);
  expect(isTransientError(new Error('socket hang up'))).toBe(true);
  expect(isTransientError(new DOMException('The operation was aborted.', 'AbortError'))).toBe(false);
  expect(isTransientError(new Error('接口返回 401'))).toBe(false);
  expect(isTransientError(new Error('输出被接口拒绝或过滤，本轮未保存。'))).toBe(false);
});

/* —— 单元：fetchWithRetry（假时钟，不等真时间） —— */
function fakeResponse(status: number): Response {
  return { ok: status >= 200 && status < 300, status, body: { cancel: async () => {} } } as unknown as Response;
}

test('重发：429 两次后成功，返回 retries=2，等待 1 秒、2 秒', async () => {
  const delays: number[] = [];
  let calls = 0;
  const { response, retries } = await fetchWithRetry(async () => {
    calls++;
    return calls <= 2 ? fakeResponse(429) : fakeResponse(200);
  }, { sleep: async ms => { delays.push(ms); } });
  expect(response.status).toBe(200);
  expect(retries).toBe(2);
  expect(calls).toBe(3);
  expect(delays).toEqual([1000, 2000]);
});

test('重发：网络抛错一次后成功，记 1 次重发', async () => {
  const delays: number[] = [];
  let calls = 0;
  const { response, retries } = await fetchWithRetry(async () => {
    calls++;
    if (calls === 1) throw new Error('Failed to fetch');
    return fakeResponse(200);
  }, { sleep: async ms => { delays.push(ms); } });
  expect(response.status).toBe(200);
  expect(retries).toBe(1);
  expect(calls).toBe(2);
  expect(delays).toEqual([1000]);
});

test('重发：一直 429，最多重发 3 次就停（共 4 次尝试），不无限重发', async () => {
  const delays: number[] = [];
  let calls = 0;
  const { response, retries } = await fetchWithRetry(async () => {
    calls++;
    return fakeResponse(429);
  }, { sleep: async ms => { delays.push(ms); } });
  expect(response.status).toBe(429);
  expect(retries).toBe(3);
  expect(calls).toBe(4);
  expect(delays).toEqual([1000, 2000, 4000]);
});

test('不重发：400 一次就返回；AbortError 一次就抛', async () => {
  let calls = 0;
  const r400 = await fetchWithRetry(async () => { calls++; return fakeResponse(400); }, { sleep: async () => {} });
  expect(r400.response.status).toBe(400);
  expect(r400.retries).toBe(0);
  expect(calls).toBe(1);
  await expect(fetchWithRetry(async () => {
    throw new DOMException('The operation was aborted.', 'AbortError');
  }, { sleep: async () => {} })).rejects.toThrow('aborted');
});

test('兜底：等完这一下会超过 deadline，就不重发', async () => {
  const delays: number[] = [];
  let calls = 0;
  const { response, retries } = await fetchWithRetry(async () => {
    calls++;
    return fakeResponse(503);
  }, { deadlineMs: 500, now: () => 0, sleep: async ms => { delays.push(ms); } });
  expect(response.status).toBe(503);
  expect(retries).toBe(0);
  expect(calls).toBe(1);
  expect(delays).toEqual([]);
});

test('等待中被 abort，停下不重发', async () => {
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), 5);
  await expect(fetchWithRetry(async () => fakeResponse(429), { signal: ctrl.signal }))
    .rejects.toMatchObject({ name: 'AbortError' });
});

/* —— 引擎级：mock fetch —— */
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
function httpError(status: number): unknown {
  return { ok: false, status, body: null, text: async () => 'Too Many Requests' };
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';

async function runTurn(state: GameState, text: string, slotId: string): Promise<{ errors: string[]; doneCalls: number; metrics: TurnMetrics | null; state: GameState }> {
  const errors: string[] = [];
  let doneCalls = 0;
  let metrics: TurnMetrics | null = null;
  const engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCalls++;
      if (complete) noteSaved?.();
    },
    onMetrics(m) { metrics = m; },
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  await engine.send(state, text, { slotId, logicalId: Symbol() });
  return { errors, doneCalls, metrics, state };
}

test('验收：mock 接口连续失败 2 次（429）、第 3 次成功，正文照常出并保存，metrics 记 2 次重发', async () => {
  responder = index => (index < 2 ? httpError(429) : sseText(PROSE));
  const st = newGameState();
  st.phase = 'life';
  const r = await runTurn(st, '继续', 'kernel-retry-success');
  expect(r.errors).toEqual([]);
  expect(fetchCalls).toBe(3);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  expect(st.messages[1].content).toContain('山风吹过');
  expect(r.doneCalls).toBe(1);
  expect(r.metrics?.retries).toBe(2);
  expect(r.metrics?.requests.at(-1)?.retries).toBe(2);
}, 30000);

test('验收：mock 接口一直 429，第 3 次重发后仍失败，停下并给用户文案，不无限重发', async () => {
  responder = () => httpError(429);
  const st = newGameState();
  st.phase = 'life';
  const r = await runTurn(st, '继续', 'kernel-retry-exhausted');
  // v1.3.110：首轮 4 次（1 次 + 3 次重发）都 429，自动重试一次又 4 次，还是 429 才停；有界，不无限重发。
  expect(fetchCalls).toBe(8);
  expect(r.errors).toEqual(['请求太频繁或额度不足，稍后再试。', '请求太频繁或额度不足，稍后再试。']);
  expect(st.messages.length).toBe(1); // 只有用户消息，正文没保存
  expect(r.doneCalls).toBe(2);
  expect(r.metrics?.retries).toBe(3);
}, 30000);

test('验收：网络断开抛错一次后成功，正文照常出，metrics 记 1 次重发', async () => {
  responder = index => {
    if (index === 0) throw new Error('Failed to fetch');
    return sseText(PROSE);
  };
  const st = newGameState();
  st.phase = 'life';
  const r = await runTurn(st, '继续', 'kernel-retry-network');
  expect(r.errors).toEqual([]);
  expect(fetchCalls).toBe(2);
  expect(st.messages.length).toBe(2);
  expect(r.metrics?.retries).toBe(1);
}, 30000);
