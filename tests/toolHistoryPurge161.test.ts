// 161：空圈自动清本轮工具输出历史（模型 0 工具 + 没正文的圈，下一圈从干净的开始）
// 复现路径：空正文直接返回会走 decideEndTurn → 'error-no-answer' 抛错，不进 finishStep，
// 所以空圈用流重试路径复现（第 1 圈调工具攒 batch，第 2 圈流中瞬时错中断 →
// finishStep('stream-retry','failed') → 触发清空，第 3 圈请求不再含被清批次）。
// harness 仿 tests/kernelEngine.test.ts（mock fetch SSE + 内存 localStorage + kernelEventStore）。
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

/* —— mock fetch：抓每次请求的 body（断言下一圈请求里还有没有工具批次） —— */
const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchCalls = 0;
let bodies: Array<{ messages?: Array<Record<string, unknown>> }> = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
  fetchCalls++;
  if (typeof init?.body === 'string') {
    try { bodies.push(JSON.parse(init.body) as { messages?: Array<Record<string, unknown>> }); } catch { /* 非 JSON 体不记 */ }
  }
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
/** 流读到一半断开（TypeError，瞬时错），走流重试：finishStep('stream-retry','failed') 后 continue。 */
function sseThrowingStream(): unknown {
  const stream = new ReadableStream<Uint8Array>({
    async pull() { throw new TypeError('Failed to fetch'); },
  });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';

/** 请求 messages 里是否还带有工具往返（assistant 的 tool_calls 或 role 为 tool 的回执）。 */
function hasToolTraffic(messages: Array<Record<string, unknown>> | undefined): boolean {
  if (!messages) return false;
  return messages.some(m => m.role === 'tool'
    || (Array.isArray(m.tool_calls) && (m.tool_calls as unknown[]).length > 0));
}

async function runTurn(state: GameState, text: string, opts: { slotId: string }): Promise<{ errors: string[]; doneCalls: number; attemptId: string; state: GameState }> {
  const errors: string[] = [];
  let doneCalls = 0;
  let attemptId = '';
  const engine = new Engine({
    onAttempt(a) { attemptId = a.attemptId; },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCalls++;
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  bodies = [];
  await engine.send(state, text, { slotId: opts.slotId, logicalId: Symbol() });
  return { errors, doneCalls, attemptId, state };
}

test('161：空圈清掉本轮工具输出历史，下一圈请求不再含被清批次', async () => {
  // 第 1 圈调工具攒 batch，第 2 圈流中断（空圈）触发清空，第 3 圈出正文收尾。
  responder = i => i === 0
    ? sseToolCalls([{ name: 'tool_search', args: { query: 'ev_record' } }])
    : i === 1 ? sseThrowingStream() : sseText(PROSE);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'purge-161-empty' });
  expect(r.errors).toEqual([]);
  expect(fetchCalls).toBe(3);
  expect(r.doneCalls).toBe(1);
  expect(st.messages.at(-1)?.role).toBe('assistant');
  // 清空前那圈的请求里还有工具批次（证明 batch 确实攒下了、进过请求）。
  expect(hasToolTraffic(bodies[1]?.messages)).toBe(true);
  // 清空后下一圈的请求里不再有工具批次。
  expect(hasToolTraffic(bodies[2]?.messages)).toBe(false);
  // 诊断留痕：transient-purge 事件，step / batches / chars 齐全。
  const events = await kernelEventStore.read('purge-161-empty', r.attemptId);
  const purges = events.filter(e => e.type === 'transient-purge');
  expect(purges.length).toBe(1);
  const d = purges[0]?.data as { step?: number; batches?: number; chars?: number; reason?: string };
  expect(d.step).toBe(1);
  expect(d.batches).toBe(1);
  expect(d.chars).toBeGreaterThan(0);
  expect(d.reason).toBe('no-progress');
  // 圈尾判定本身没变：空圈仍记 no-progress，熔断计数不受影响（只 1 圈，不熔断）。
  const stepEnds = events.filter(e => e.type === 'step-end');
  expect(stepEnds.map(e => (e.data as { result?: string }).result)).toEqual(['progress', 'no-progress', 'delivered']);
}, 30000);

test('161：只调工具没写正文的圈不触发清空，下一圈请求仍含该批', async () => {
  // 第 1 圈调工具（没写正文是正常查资料），第 2 圈出正文收尾。
  responder = i => i === 0
    ? sseToolCalls([{ name: 'tool_search', args: { query: 'ev_record' } }])
    : sseText(PROSE);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'purge-161-toolonly' });
  expect(r.errors).toEqual([]);
  expect(fetchCalls).toBe(2);
  expect(r.doneCalls).toBe(1);
  // 没有清空事件。
  const events = await kernelEventStore.read('purge-161-toolonly', r.attemptId);
  expect(events.filter(e => e.type === 'transient-purge').length).toBe(0);
  // 下一圈请求仍含工具批次（没被清掉）。
  expect(hasToolTraffic(bodies[1]?.messages)).toBe(true);
}, 30000);
