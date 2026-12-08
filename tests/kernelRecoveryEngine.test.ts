// v1.3.95 第 14/15 项引擎集成测试（mock fetch SSE + 内存 localStorage，直接驱动 Engine）。
// 验收 14：工具轮中途点停止，只停工具、已采正文保住、本轮照常收尾保存；
// 验收 15：按同一 turnId 恢复挂起的轮，挂起前已执行过的调用不再重调。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { kernelEventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import { buildSuspendedTurn, saveSuspendedTurn, loadSuspendedTurn } from '../src/wanshi/core/kernel/turnSuspension';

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
(globalThis as unknown as Record<string, unknown>).fetch = async () => responder(fetchCalls++);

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

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

function makeEngine(onAttemptId: (id: string) => void, errors: string[], onDoneCount: { n: number }, hooks?: { onPhase?: (p: string) => void }) {
  const engine = new Engine({
    onAttempt(a) { onAttemptId(a.attemptId); },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase(p) { hooks?.onPhase?.(p); }, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      onDoneCount.n++;
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];
  return engine;
}

test('验收 14：工具轮中途点停止，只停工具、正文保住、本轮照常保存', async () => {
  let engine!: Engine;
  // 第 1 圈调一个写工具（不提前执行），在批量开始（onPhase('read')）时点停止；
  // 第 2 圈出正文。写工具必须一次都没执行。
  responder = (index: number) => (index === 0
    ? sseToolCalls([{ name: 'ev_record', args: { kind: 'promise', summary: '约定一' } }])
    : sseText(PROSE));
  const st = newGameState();
  st.phase = 'life';
  const errors: string[] = [];
  const doneCount = { n: 0 };
  let attemptId = '';
  let stopped = false;
  engine = makeEngine(id => { attemptId = id; }, errors, doneCount, {
    onPhase(p) {
      // 批量开始时点停止：已有工具在途，默认只停工具，不硬停整轮。
      if (p === 'read' && !stopped) { stopped = true; engine.stop(); }
    },
  });
  fetchCalls = 0;
  await engine.send(st, '继续', { slotId: 'kernel-stop-tools', logicalId: Symbol() });
  expect(stopped).toBe(true);
  expect(errors).toEqual([]);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  expect(doneCount.n).toBe(1);
  expect(st.eventLog?.events.length ?? 0).toBe(0); // 写工具一次都没执行
  const events = await kernelEventStore.read('kernel-stop-tools', attemptId);
  // 工具调用记过 requested（流中露头就记），被停的调用没开始执行（无 started），
  // 只记一条 interrupted 回执，不是执行失败。
  expect(events.some(e => e.type === 'tool-call' && (e.data as { phase?: string }).phase === 'requested')).toBe(true);
  expect(events.some(e => e.type === 'tool-call' && (e.data as { phase?: string }).phase === 'started')).toBe(false);
  const results = events.filter(e => e.type === 'tool-result');
  expect(results.length).toBe(1);
  expect((results[0]?.data as { interrupted?: boolean }).interrupted).toBe(true);
  expect((results[0]?.data as { name?: string }).name).toBe('ev_record');
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
}, 10000);

test('验收 15：按同一 turnId 恢复挂起的轮，已执行过的调用不再重调', async () => {
  saveSuspendedTurn(buildSuspendedTurn({
    turnId: 'Rold', slotId: 'kernel-resume', reason: 'pagehide', inputText: '继续',
    sampledProse: '', executedCallIds: ['c0'], unclaimedInputs: [], step: 1,
  }));
  // 第 1 圈模型又调了同一个调用 c0（挂起前已执行过），第 2 圈出正文。
  responder = (index: number) => (index === 0
    ? sseToolCalls([{ name: 'tool_search', args: { query: 'ev_record' } }])
    : sseText(PROSE));
  const st = newGameState();
  st.phase = 'life';
  // 挂起的轮开始时已把用户消息推入历史（真实挂起流就是这样），恢复时不再重复推。
  st.messages.push({ role: 'user', content: '继续' });
  const errors: string[] = [];
  const doneCount = { n: 0 };
  let attemptId = '';
  const engine = makeEngine(id => { attemptId = id; }, errors, doneCount);
  fetchCalls = 0;
  await engine.resumeSuspendedTurn(st, 'kernel-resume');
  expect(errors).toEqual([]);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  expect(doneCount.n).toBe(1);
  // 记录已被新 worker 接手，清掉了。
  expect(loadSuspendedTurn()).toBe(null);
  const events = await kernelEventStore.read('kernel-resume', attemptId);
  const start = events.find(e => e.type === 'attempt-start');
  expect((start?.data as { resumedTurnId?: string }).resumedTurnId).toBe('Rold');
  // c0 只记了一条“已执行过、不再重调”的回执，没有真实执行过的 tool-result。
  const results = events.filter(e => e.type === 'tool-result');
  expect(results.length).toBe(1);
  expect((results[0]?.data as { resumedSkipped?: boolean }).resumedSkipped).toBe(true);
  expect((results[0]?.data as { callId?: string }).callId).toBe('c0');
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
}, 10000);

test('验收 15：槽对不上不恢复，不开轮、不清记录', async () => {
  saveSuspendedTurn(buildSuspendedTurn({
    turnId: 'Rold2', slotId: 'kernel-resume-other', reason: 'pagehide', inputText: '继续',
    executedCallIds: [], unclaimedInputs: [], step: 0,
  }));
  const st = newGameState();
  st.phase = 'life';
  const engine = makeEngine(() => {}, [], { n: 0 });
  const ret = engine.resumeSuspendedTurn(st, 'kernel-resume');
  expect(ret).toBeUndefined();
  expect(loadSuspendedTurn()?.turnId).toBe('Rold2');
});

/** 推理想很久才出正文：推理帧之间各隔 400ms，挂起有足够窗口在流中途落下。 */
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

test('验收 15：挂起正在跑的轮——先落盘再取消，不发终结事件；再按同一 turnId 恢复', async () => {
  responder = () => sseReasoningThenProse();
  const st = newGameState();
  st.phase = 'life';
  const errors: string[] = [];
  const doneCount = { n: 0 };
  let attemptId = '';
  const engine = makeEngine(id => { attemptId = id; }, errors, doneCount);
  fetchCalls = 0;
  const turnPromise = engine.send(st, '继续', { slotId: 'kernel-suspend', logicalId: Symbol() });
  // 150ms 后还在等第二帧推理：挂起落下。
  await new Promise(r => setTimeout(r, 150));
  const outcome = engine.suspendCurrentTurn('manual');
  expect(outcome?.status).toBe('suspended');
  await turnPromise;
  expect(errors).toEqual([]);
  expect(doneCount.n).toBe(0); // 挂起的轮不收尾，onDone 不走
  const record = loadSuspendedTurn();
  const suspendedAttemptId = attemptId;
  expect(record?.turnId).toBe(suspendedAttemptId);
  expect(record?.inputText).toBe('继续');
  // 挂起的轮没有 attempt-end（正常停机会记一条终结事件，恢复就接不回来了）。
  const suspendedEvents = await kernelEventStore.read('kernel-suspend', suspendedAttemptId);
  expect(suspendedEvents.some(e => e.type === 'attempt-end')).toBe(false);
  expect(suspendedEvents.some(e => e.type === 'attempt-start')).toBe(true);
  // 再按同一 turnId 恢复：同一份输入重跑，用户消息不重复推，正文照常保存。
  responder = () => sseText(PROSE);
  fetchCalls = 0;
  await engine.resumeSuspendedTurn(st, 'kernel-suspend');
  expect(errors).toEqual([]);
  expect(st.messages.length).toBe(2); // 用户消息 1 条 + 正文 1 条，没重复推
  expect(st.messages[1].role).toBe('assistant');
  expect(doneCount.n).toBe(1);
  expect(loadSuspendedTurn()).toBe(null);
  const resumedEvents = await kernelEventStore.readAll();
  const resumedStart = resumedEvents.find(e => e.type === 'attempt-start'
    && (e.data as { resumedTurnId?: string }).resumedTurnId === suspendedAttemptId);
  expect(resumedStart).toBeDefined();
}, 15000);
