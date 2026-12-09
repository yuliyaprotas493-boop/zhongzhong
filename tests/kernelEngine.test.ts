// Stage 1 内核：引擎集成测试（mock fetch SSE + 内存 localStorage，直接驱动 Engine）
// 覆盖验收 5（v1.3.64 改：照 Codex run_turn，推理想很久也不停轮，正文照常出并保存）、
// 6（合法多工具圈跑完）、7（超额工具批零执行）、
// 8（只收尾一次）、11（保存项只在 noteSaved 后完成）。
// 预算用小阈值配置（只影响测试，生产走默认每圈 10 个/3 圈熔断）。
import { expect, test } from 'bun:test';
import { Engine, type EngineErrorDetail } from '../src/wanshi/core/engine';
import { kernelEventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import type { PlanSnapshot } from '../src/wanshi/core/kernel/plan';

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
function sseToolCalls(calls: { name: string; args: Record<string, unknown> }[]): unknown {
  const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
  const payload = frame({ delta: { tool_calls: tcs }, index: 0 })
    + frame({ delta: {}, finish_reason: 'tool_calls' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
/** 推理想很久才出正文：推理帧之间各隔 400ms（旧 150ms 单圈预算下会被掐断），最后出正文。 */
function sseReasoningThenProse(): unknown {
  const f1 = frame({ delta: { reasoning_content: '想一想' }, index: 0 });
  const f2 = frame({ delta: { reasoning_content: '再想一想' }, index: 0 });
  const f3 = frame({ delta: { content: PROSE }, index: 0 });
  const done = frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (sent === 0) { c.enqueue(encoder.encode(f1)); sent++; }
      else if (sent === 1) { await new Promise(r => setTimeout(r, 400)); c.enqueue(encoder.encode(f2)); sent++; }
      else if (sent === 2) { await new Promise(r => setTimeout(r, 400)); c.enqueue(encoder.encode(f3)); sent++; }
      else { c.enqueue(encoder.encode(done)); c.close(); }
    },
  });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';

interface RunResult {
  errors: string[];
  errorDetails: (EngineErrorDetail | undefined)[];
  doneCalls: number;
  lastPlan: PlanSnapshot | null;
  attemptId: string;
  attemptIds: string[];
  state: GameState;
}

async function runTurn(state: GameState, text: string, opts: {
  slotId: string; budget: { maxToolCallsPerStep: number; maxNoProgressSteps: number };
  callNoteSaved: boolean; phase?: 'character' | 'life';
}): Promise<RunResult> {
  const errors: string[] = [];
  const errorDetails: (EngineErrorDetail | undefined)[] = [];
  let doneCalls = 0;
  let lastPlan: PlanSnapshot | null = null;
  let attemptId = '';
  const attemptIds: string[] = [];
  if (opts.phase) state.phase = opts.phase;
  const engine = new Engine({
    onAttempt(a) { attemptId = a.attemptId; attemptIds.push(a.attemptId); },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t, detail) { errors.push(t); errorDetails.push(detail); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCalls++;
      if (complete && opts.callNoteSaved) noteSaved?.();
    },
    onPlanChange(s) { lastPlan = s; },
  }, { budgetConfig: opts.budget });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  await engine.send(state, text, { slotId: opts.slotId, logicalId: Symbol() });
  return { errors, errorDetails, doneCalls, lastPlan, attemptId, attemptIds, state };
}

const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

test('验收 5（v1.3.64）：推理想很久也不停轮，正文照常出并保存', async () => {
  responder = () => sseReasoningThenProse();
  const st = newGameState();
  const r = await runTurn(st, '创角第二轮', { slotId: 'kernel-longthink', budget: LOOSE, callNoteSaved: true, phase: 'character' });
  expect(r.errors).toEqual([]);
  expect(st.messages.length).toBe(2); // 用户消息 + 正文
  expect(st.messages[1].role).toBe('assistant');
  expect(r.doneCalls).toBe(1); // 只收尾一次
  const events = await kernelEventStore.read('kernel-longthink', r.attemptId);
  const types = events.map(e => e.type);
  expect(types).toContain('attempt-start');
  expect(types).toContain('step-start');
  expect(types).not.toContain('budget-stop');
  expect(types).toContain('attempt-end');
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
  expect(events.filter(e => e.type === 'attempt-end').length).toBe(1);
  // 清单走到生成创角表单完成，保存项已勾
  expect(r.lastPlan?.status).toBe('completed');
  const form = r.lastPlan?.items.find(i => i.id === 'creation-form');
  expect(form?.status).toBe('complete');
  expect(r.lastPlan?.items.find(i => i.id === 'save')?.status).toBe('complete');
}, 10000);

test('验收 6：合法多工具圈跑完，不误停；保存项在 noteSaved 后才勾', async () => {
  // v1.3.65：direct 工具须先搜后调；第 1 圈搜 ev_record，第 2 圈三连调，第 3 圈出正文。
  let round = 0;
  responder = () => {
    round++;
    if (round === 1) return sseToolCalls([{ name: 'tool_search', args: { query: 'ev_record' } }]);
    return round === 2
      ? sseToolCalls([
        { name: 'ev_record', args: { kind: 'promise', summary: '约定一' } },
        { name: 'ev_record', args: { kind: 'promise', summary: '约定二' } },
        { name: 'ev_record', args: { kind: 'relief', summary: '赠药' } },
      ])
      : sseText(PROSE);
  };
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-multi', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(r.errors).toEqual([]);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  expect(st.eventLog?.events.length).toBe(3); // 三个工具都执行了
  expect(r.doneCalls).toBe(1);
  const events = await kernelEventStore.read('kernel-multi', r.attemptId);
  const stepEnds = events.filter(e => e.type === 'step-end');
  expect(stepEnds.map(e => (e.data as { result?: string }).result)).toEqual(['progress', 'progress', 'delivered']);
  expect(events.filter(e => e.type === 'tool-result').length).toBe(4); // 搜 1 次 + 登记 3 次
  expect(events.some(e => e.type === 'save')).toBe(true);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
  expect(r.lastPlan?.status).toBe('completed');
  expect(r.lastPlan?.items.find(i => i.id === 'save')?.status).toBe('complete');
});

test('验收 7：超过 10 个工具调用仍执行', async () => {
  responder = i => i === 0 ? sseToolCalls(Array.from({ length: 11 }, (_, n) => (
    { name: 'ev_record', args: { kind: 'promise', summary: '约定' + n } }
  ))) : sseText(PROSE);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-toomany', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  const events = await kernelEventStore.read('kernel-toomany', r.attemptId);
  expect(events.filter(e => e.type === 'tool-result').length).toBe(11);
  expect(events.some(e => e.type === 'budget-stop' && (e.data as { reason?: string }).reason === 'tool-limit')).toBe(false);
  expect(st.messages.at(-1)?.role).toBe('assistant');
});

test('验收 8：连续 3 圈被守卫打回，熔断；每尝试只收尾一次，原因不被后到的 AbortError 改掉', async () => {
  responder = () => sseToolCalls([{ name: 'no_such_tool', args: {} }]);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-noprogress', budget: LOOSE, callNoteSaved: false, phase: 'life' });
  // P1-2：预算熔断停轮后不再自动整轮重跑（旧行为会再跑 1 圈，双倍计费且与“本轮未保存”自相矛盾）。
  expect(fetchCalls).toBe(3); // 首轮 3 圈熔断，不再自动重试
  expect(r.errors).toContain('连续多圈没有推进，已停止，本轮未保存。');
  expect(r.doneCalls).toBe(1);
  expect(r.attemptIds.length).toBe(1);
  const firstEvents = await kernelEventStore.read('kernel-noprogress', r.attemptIds[0]);
  const firstStepEnds = firstEvents.filter(e => e.type === 'step-end');
  expect(firstStepEnds.map(e => (e.data as { result?: string }).result)).toEqual(['no-progress', 'no-progress', 'no-progress']);
  const firstEnd = firstEvents.find(e => e.type === 'attempt-end');
  expect((firstEnd?.data as { reason?: string }).reason).toBe('budget-no-progress');
  expect(firstEvents.filter(e => e.type === 'attempt-end').length).toBe(1);
});

test('验收 11：进了 onDone 但 noteSaved 没调，保存项不勾、attempt-end 记 saved=false', async () => {
  responder = () => sseText(PROSE);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-nosave', budget: LOOSE, callNoteSaved: false, phase: 'life' });
  expect(r.errors).toEqual([]);
  expect(st.messages.length).toBe(2); // 正文已生成
  const events = await kernelEventStore.read('kernel-nosave', r.attemptId);
  expect(events.some(e => e.type === 'save')).toBe(false); // 没调 noteSaved，就没有 save 事件
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(false);
  expect(r.lastPlan?.items.find(i => i.id === 'save')?.status).toBe('pending');
});

test('v1.3.70：无圈数上限，模型第 16 圈及以后仍能继续、直到交出正文', async () => {
  // 旧行为到 15 圈就停并抛“本轮已用完 15 圈”；新行为跑到交出正文为止。
  // 每圈调一次 tool_search，query 各不相同（避免与上一圈全同被判无进展而熔断）。
  let round = 0;
  responder = () => {
    round++;
    if (round <= 17) return sseToolCalls([{ name: 'tool_search', args: { query: 'q' + round } }]);
    return sseText(PROSE);
  };
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-nolimit', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(fetchCalls).toBe(18); // 17 圈工具 + 第 18 圈出正文
  expect(r.errors).toEqual([]);
  expect(r.doneCalls).toBe(1);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  const events = await kernelEventStore.read('kernel-nolimit', r.attemptId);
  const stepEnds = events.filter(e => e.type === 'step-end');
  expect(stepEnds.map(e => (e.data as { result?: string }).result)).toEqual([...Array(17).fill('progress'), 'delivered']);
  expect(events.some(e => e.type === 'budget-stop')).toBe(false);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
}, 30000);

test('P1-6：单圈推理超 10000 字、没正文、没工具 → 停在 reasoning-cap', async () => {
  // 绽 2026-12-05 定的上限补回（圈结束时判，不在流式中途硬拦）。
  // 只看“没写正文”：10500 字推理 + 正文的长思考照常过（见“思考超过 10000 字后仍可交出正文”），这里一字正文没出才是空转。
  responder = () => sseReasoningOnlyChars(10500);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-reasoning-cap-empty', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(r.errors).toEqual(['这一圈想得太久了，还没写出正文，已自动停止。本轮未保存，点一下重新发就行。']);
  expect(r.errorDetails[0]?.reasoningTail?.length).toBe(1500);
  expect(st.messages.length).toBe(1); // 只剩用户消息，本轮没保存
  expect(r.doneCalls).toBe(1);
  expect(fetchCalls).toBe(1); // P1-2：reasoning-cap 停轮后不再自动整轮重跑
  expect(r.attemptIds.length).toBe(1);
  const events = await kernelEventStore.read('kernel-reasoning-cap-empty', r.attemptId);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('reasoning-cap');
  expect((end?.data as { saved?: boolean }).saved).toBe(false);
  expect(events.filter(e => e.type === 'attempt-end').length).toBe(1);
}, 30000);

/** v1.3.104：只有思考、没有正文的流（单条 reasoning delta 指定字数）。 */
function sseReasoningOnly(chars: number): unknown {
  const payload = frame({ delta: { reasoning_content: '想'.repeat(chars) }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

/** v1.3.104：先想指定字数、再出正文的流（边界用：线上指定字数不触发上限）。 */
function sseReasoningThenProseChars(chars: number): unknown {
  const payload = frame({ delta: { reasoning_content: '想'.repeat(chars) }, index: 0 })
    + frame({ delta: { content: PROSE }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

/** P1-6：只想不写——推理超长后直接结束，没正文、没工具（第 9 轮 12005 字空转的形状）。 */
function sseReasoningOnlyChars(chars: number): unknown {
  const payload = frame({ delta: { reasoning_content: '想'.repeat(chars) }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

/** v1.3.104：读到一半就断开的流（第 9 轮的形状：流没读完，TypeError，瞬时错）。 */
function sseThrowingStream(): unknown {
  const stream = new ReadableStream<Uint8Array>({
    async pull() { throw new TypeError('Failed to fetch'); },
  });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}

test('v1.3.104：流重试的圈也过回退判定——连续 3 圈读流断开，第 3 圈熔断', async () => {
  // 第 9 轮的情形：每圈流读到一半断开（TypeError，瞬时错），走流重试；以前重试圈
  // 不计数，4 圈全是重试也拦不住。现在没写出正文行的重试圈记 no-progress。
  responder = () => sseThrowingStream();
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-retry-noprogress', budget: LOOSE, callNoteSaved: false, phase: 'life' });
  expect(fetchCalls).toBe(3); // P1-2：首轮 3 圈熔断，不再自动重试（旧行为会再跑 3 圈，双倍计费）
  expect(r.errors).toContain('连续多圈没有推进，已停止，本轮未保存。');
  expect(r.doneCalls).toBe(1);
  // v1.3.111：这轮没留下思考（流一读就断），熔断报错带的尾巴是空串，界面显示「这轮没留下思考记录」。
  const noProgressAt = r.errors.indexOf('连续多圈没有推进，已停止，本轮未保存。');
  expect(noProgressAt).toBeGreaterThanOrEqual(0);
  expect(r.errorDetails[noProgressAt]?.reasoningTail).toBe('');
  const events = await kernelEventStore.read('kernel-retry-noprogress', r.attemptId);
  const stepEnds = events.filter(e => e.type === 'step-end');
  expect(stepEnds.map(e => (e.data as { result?: string }).result)).toEqual(['no-progress', 'no-progress', 'no-progress']);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('budget-no-progress');
  expect(events.filter(e => e.type === 'attempt-end').length).toBe(1);
}, 30000);

test('思考超过 10000 字后仍可交出正文', async () => {
  responder = () => sseReasoningThenProseChars(10500);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-reasoning-cap', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(r.errors).toEqual([]);
  expect(st.messages.at(-1)?.role).toBe('assistant');
});

test('长思考没有截断正文', async () => {
  responder = () => sseReasoningThenProseChars(15000);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-reasoning-cap-tail', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(r.errors).toEqual([]);
  expect(r.doneCalls).toBe(1);
});

test('v1.3.104：单圈思考正好 10000 字（线上，未超）不触发上限，正文照常出并保存', async () => {
  // 绽的口径是“6000 字以上算异常”，10000 本身是上限线不是异常线；守卫是 > 不是 >=。
  // v1.3.118：上限 6000→10000，边界测试同步改到 10000。
  responder = () => sseReasoningThenProseChars(10000);
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-reasoning-cap-edge', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(r.errors).toEqual([]);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  expect(r.doneCalls).toBe(1);
  const events = await kernelEventStore.read('kernel-reasoning-cap-edge', r.attemptId);
  expect(events.some(e => e.type === 'budget-stop')).toBe(false);
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
}, 30000);
