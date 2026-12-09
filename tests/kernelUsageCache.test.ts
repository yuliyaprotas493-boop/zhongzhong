// v1.3.133 缓存读数：流尾 usage 里的 cached_tokens 要能被读到、进记账，
// 主生成请求要带 stream_options.include_usage，中转站不认时 400 只重发一次不带它。
import { expect, test } from 'bun:test';
import { Engine, type TurnAuditContext, type TurnMetrics } from '../src/wanshi/core/engine';
import { CumulativeBudgetGate } from '../src/wanshi/core/kernel/budget';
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

/* —— mock fetch：记下每发请求的 body —— */
const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchBodies: string[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
  fetchBodies.push(String(init?.body ?? ''));
  return responder(fetchBodies.length - 1);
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
/** 流尾单独一帧带 usage（中转站开 stream_options.include_usage 后的形状：choices 为空）。 */
function sseTextWithUsage(text: string, usage: Record<string, unknown>): unknown {
  const payload = frame({ delta: { content: text }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + `data: ${JSON.stringify({ choices: [], usage })}\n\n`
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function http400(detail: string): unknown {
  return { ok: false, status: 400, body: null, text: async () => detail };
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

async function runTurn(state: GameState, text: string): Promise<{
  errors: string[]; doneCalls: number; metrics: TurnMetrics | null; audit: TurnAuditContext | undefined;
}> {
  const errors: string[] = [];
  let doneCalls = 0;
  let metrics: TurnMetrics | null = null;
  let audit: TurnAuditContext | undefined;
  const engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved, _attempt, auditCtx) {
      doneCalls++;
      audit = auditCtx;
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
    onMetrics(m) { metrics = m; },
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];
  fetchBodies = [];
  await engine.send(state, text, { slotId: 'test-slot', logicalId: Symbol() });
  return { errors, doneCalls, metrics, audit };
}

test('cached_tokens 有值时记账走缓存口径：非缓存输入按 prefill 权重，缓存输入按折扣计', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100000 });
  const result = gate.recordResponseUsage(
    { outputTokens: 10, inputTokens: 100, cachedInputTokens: 60 },
    { samplingTokenWeight: 1.0, prefillTokenWeight: 0.1 },
  );
  // P2-10：缓存命中不再按 0 算，按一折计——10×1.0 + (100−60)×0.1 + 60×0.1×0.1 = 14.6
  expect(result.source).toBe('token-fallback');
  expect(result.providerUnits).toBeCloseTo(14.6);
  expect(gate.used).toBeCloseTo(14.6);
});

test('cached_tokens 无值时按 0 算：不传与传 0 同口径', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100000 });
  const noField = gate.recordResponseUsage(
    { outputTokens: 10, inputTokens: 100 },
    { samplingTokenWeight: 1.0, prefillTokenWeight: 0.1 },
  );
  // 10×1.0 + 100×0.1 = 20
  expect(noField.providerUnits).toBeCloseTo(20);
  const zero = gate.recordResponseUsage(
    { outputTokens: 10, inputTokens: 100, cachedInputTokens: 0 },
    { samplingTokenWeight: 1.0, prefillTokenWeight: 0.1 },
  );
  expect(zero.providerUnits).toBeCloseTo(20);
  expect(gate.used).toBeCloseTo(40);
});

test('流式 usage 能被读到：主请求带 stream_options，cached_tokens 进 metrics 与 audit', async () => {
  responder = () => sseTextWithUsage(PROSE, {
    prompt_tokens: 100, completion_tokens: 10, total_tokens: 110,
    prompt_tokens_details: { cached_tokens: 60 },
  });
  const st = newGameState();
  const { errors, doneCalls, metrics, audit } = await runTurn(st, '继续赶路');
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(fetchBodies.length).toBe(1);
  expect(JSON.parse(fetchBodies[0]).stream_options).toEqual({ include_usage: true });
  const usage = metrics?.requests[0]?.usage;
  expect(usage?.prompt_tokens).toBe(100);
  expect(usage?.completion_tokens).toBe(10);
  expect(usage?.cachedInputTokens).toBe(60);
  expect(audit?.usage?.cachedInputTokens).toBe(60);
});

test('Anthropic 式 cache_read_input_tokens 也能读到', async () => {
  responder = () => sseTextWithUsage(PROSE, {
    prompt_tokens: 50, completion_tokens: 5, total_tokens: 55, cache_read_input_tokens: 20,
  });
  const st = newGameState();
  const { errors, doneCalls, metrics } = await runTurn(st, '继续赶路');
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(metrics?.requests[0]?.usage?.cachedInputTokens).toBe(20);
});

test('usage 里没 cached 字段时 cachedInputTokens 不出现（记账层按 0 算）', async () => {
  responder = () => sseTextWithUsage(PROSE, { prompt_tokens: 50, completion_tokens: 5, total_tokens: 55 });
  const st = newGameState();
  const { errors, doneCalls, metrics } = await runTurn(st, '继续赶路');
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(metrics?.requests[0]?.usage?.prompt_tokens).toBe(50);
  expect(metrics?.requests[0]?.usage?.cachedInputTokens).toBeUndefined();
});

test('中转站 400 提到 stream_options：只重发一次不带它，轮次照常完成', async () => {
  let calls = 0;
  responder = () => {
    calls++;
    if (calls === 1) return http400("Invalid request: 'stream_options' is not supported by this model");
    return sseText(PROSE);
  };
  const st = newGameState();
  const { errors, doneCalls } = await runTurn(st, '继续赶路');
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(fetchBodies.length).toBe(2);
  expect(JSON.parse(fetchBodies[0]).stream_options).toEqual({ include_usage: true });
  expect('stream_options' in JSON.parse(fetchBodies[1])).toBe(false);
});

test('其他 400 不走剥离重试：降级重发仍带 stream_options', async () => {
  let calls = 0;
  responder = () => {
    calls++;
    if (calls === 1) return http400('model not found');
    return sseText(PROSE);
  };
  const st = newGameState();
  const { errors, doneCalls } = await runTurn(st, '继续赶路');
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  // 第一发 400 走无工具降级重发（不是 stream_options 剥离），两发都带 stream_options。
  expect(fetchBodies.length).toBe(2);
  expect(JSON.parse(fetchBodies[0]).stream_options).toEqual({ include_usage: true });
  expect(JSON.parse(fetchBodies[1]).stream_options).toEqual({ include_usage: true });
});
