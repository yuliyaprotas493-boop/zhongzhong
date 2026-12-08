// 批 F（v1.3.62）：累计预算门 + 阈值提醒。
// 验收：门触发时停轮且原因正确；未触发时不拦；阈值提醒只在越过阈值时出现一次；提醒只进提示词。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile, setBudgetMode } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import {
  CumulativeBudgetGate,
  cumulativeReminderText,
  BUDGET_REASON_TEXT,
} from '../src/wanshi/core/kernel/budget';
import { kernelEventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { deriveAttemptSummaries } from '../src/wanshi/core/kernel/sessionLog';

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
const LONG = '很长的一段旧剧情，沈衡在山门前与守门人对峙。'.repeat(120);

function stateWithLongHistory(rounds: number): GameState {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.messages.push(
    { role: 'user', content: JSON.stringify({ 玩家输入: '第一轮' }) },
    { role: 'assistant', content: '第一轮正文。\n[选] 继续 :: 往前走 :: steady' },
  );
  for (let i = 0; i < rounds; i++) {
    st.messages.push(
      { role: 'user', content: JSON.stringify({ 玩家输入: '第' + i + '轮' }) },
      { role: 'assistant', content: LONG + '\n[选] 继续 :: 往前走 :: steady' },
    );
  }
  return st;
}

const encoder = new TextEncoder();
const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
function sseText(text: string): unknown {
  const payload = frame({ delta: { content: text }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseToolCalls(calls: { name: string; args: Record<string, unknown> }[]): unknown {
  const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
  const payload = frame({ delta: { tool_calls: tcs }, index: 0 })
    + frame({ delta: {}, finish_reason: 'tool_calls' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

test('累计门未触发时不拦：累加在上限内，门开着', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(400);
  gate.recordUsage(400);
  expect(gate.isStopped).toBe(false);
  expect(gate.checkStart()).toBe(true);
  expect(gate.used).toBe(800);
  expect(gate.remainingChars).toBe(200);
  expect(gate.snapshot).toEqual({ usedChars: 800, remainingChars: 200, limitChars: 1000, stopped: false, deliveredReminderIndex: 0, responseUnits: 0, hookUsedChars: 0 });
});

test('累计门触发时停轮且一次关死：超上限就关，再记也不恢复', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(600);
  expect(gate.isStopped).toBe(false);
  gate.recordUsage(500);
  expect(gate.used).toBe(1100);
  expect(gate.isStopped).toBe(true);
  expect(gate.checkStart()).toBe(false);
  expect(gate.remainingChars).toBe(0);
  gate.recordUsage(10);
  expect(gate.isStopped).toBe(true);
});

test('恰好等于上限不触发：Codex 的 posted > limit 才关门', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(1000);
  expect(gate.isStopped).toBe(false);
  expect(gate.checkStart()).toBe(true);
  gate.recordUsage(1);
  expect(gate.isStopped).toBe(true);
});

test('无效用量不计入：NaN、负数、零都不累加、不炸', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(NaN);
  gate.recordUsage(-5);
  gate.recordUsage(0);
  expect(gate.used).toBe(0);
  expect(gate.isStopped).toBe(false);
});

test('构造函数校验：上限非正数、阈值不在 (0, 1) 内或超过两档就抛错', () => {
  expect(() => new CumulativeBudgetGate({ limitChars: 0 })).toThrow();
  expect(() => new CumulativeBudgetGate({ limitChars: -1 })).toThrow();
  expect(() => new CumulativeBudgetGate({ limitChars: 1000, thresholds: [] })).toThrow();
  expect(() => new CumulativeBudgetGate({ limitChars: 1000, thresholds: [0.5, 0.2, 0.1] })).toThrow();
  expect(() => new CumulativeBudgetGate({ limitChars: 1000, thresholds: [1.5] })).toThrow();
  expect(() => new CumulativeBudgetGate({ limitChars: 1000, thresholds: [0.5, 0.2] })).not.toThrow();
});

test('提醒文本两档：50% 档与 20% 档各一句，都带已用与剩余数字', () => {
  const half = cumulativeReminderText(1, 550, 450);
  expect(half).toContain('用量提醒');
  expect(half).toContain('550');
  expect(half).toContain('450');
  const fifth = cumulativeReminderText(2, 850, 150);
  expect(fifth).toContain('用量提醒');
  expect(fifth).toContain('850');
  expect(fifth).toContain('150');
  expect(fifth).toContain('不足两成');
  expect(BUDGET_REASON_TEXT.cumulative).toBe('累计用量超预算');
});

test('阈值提醒 50%：越过才出现，交付后不再重复', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(400);
  expect(gate.pendingReminder()).toBeNull();
  gate.recordUsage(150);
  const first = gate.pendingReminder();
  expect(first).not.toBeNull();
  expect(first!.index).toBe(1);
  expect(first!.level).toBe(1);
  expect(first!.usedChars).toBe(550);
  expect(first!.remainingChars).toBe(450);
  expect(first!.text).toContain('用量提醒');
  // 未标记交付前，再问还是同一档（Codex：插入历史后才确认交付）。
  expect(gate.pendingReminder()?.index).toBe(1);
  gate.markReminderDelivered(first!);
  expect(gate.pendingReminder()).toBeNull();
});

test('阈值提醒 20%：继续用、越过第二档才出现第二句，交付后不再重复', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(550);
  const first = gate.pendingReminder();
  expect(first?.level).toBe(1);
  gate.markReminderDelivered(first!);
  expect(gate.pendingReminder()).toBeNull();
  gate.recordUsage(300);
  const second = gate.pendingReminder();
  expect(second).not.toBeNull();
  expect(second!.index).toBe(2);
  expect(second!.level).toBe(2);
  expect(second!.usedChars).toBe(850);
  expect(second!.remainingChars).toBe(150);
  gate.markReminderDelivered(second!);
  expect(gate.pendingReminder()).toBeNull();
});

test('一次越过两档只提醒一次：直接给 20% 档那句，不补 50% 档', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  gate.recordUsage(900);
  const only = gate.pendingReminder();
  expect(only).not.toBeNull();
  expect(only!.index).toBe(2);
  expect(only!.level).toBe(2);
  gate.markReminderDelivered(only!);
  expect(gate.pendingReminder()).toBeNull();
});

test('引擎：默认门下正常轮次无提醒、无拦截', async () => {
  setBudgetMode('35k');
  const bodies: string[] = [];
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    bodies.push(init?.body as string);
    return sseText(PROSE);
  };
  const st = stateWithLongHistory(1);
  const errors: string[] = [];
  let done = false;
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  await eng.send(st, '继续', { slotId: 'kernel-cumulative-normal', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(done).toBe(true);
  expect(bodies).toHaveLength(1);
  const sent = JSON.parse(bodies[0]);
  const system = (sent.messages as { role: string; content: string }[]).find(m => m.role === 'system')!.content;
  expect(system.includes('用量提醒')).toBe(false);
  setBudgetMode('50k');
}, 15000);

test('引擎：累计用量超过阈值仍可发请求', async () => {
  setBudgetMode('35k');
  let fetchCalls = 0;
  (globalThis as unknown as Record<string, unknown>).fetch = async () => {
    fetchCalls++;
    return sseText(PROSE);
  };
  const st = stateWithLongHistory(1);
  let done = false;
  const eng = new Engine({
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError() {}, onNotice() {}, onDone(_raw, complete) { done = complete; }, onPlanChange() {},
  }, { budgetConfig: LOOSE, cumulativeLimitChars: 1000 });
  eng.getWorlds = () => [];
  await eng.send(st, '继续', { slotId: 'kernel-cumulative-trip', logicalId: Symbol() });
  expect(fetchCalls).toBe(1);
  expect(done).toBe(true);
  setBudgetMode('50k');
}, 15000);

test('引擎：越过 50% 阈值后下一圈提醒只出现一次，且只进提示词不改工具与存档', async () => {
  setBudgetMode('35k');
  const stripReminder = (system: string) => system.split('\n').filter(line => !line.startsWith('用量提醒')).join('\n').replace(/\n{3,}/g, '\n\n');
  // 注意：提醒是一整段（前后各空一行），只删提醒行会留一个多余空行；两侧都按同一口径归一化再比。
  const runScenario = async (cumulativeLimitChars: number | undefined, slotId: string) => {
    const bodies: string[] = [];
    let generationCalls = 0;
    (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      if (body.stream === false) {
        return { ok: true, status: 200, body: null, text: async () => '', json: async () => ({ choices: [{ message: { content: '沈衡在山门前对峙，拿到了盐册，守门人答应三日内放行。' } }] }) };
      }
      bodies.push(init?.body as string);
      const index = generationCalls++;
      if (index < 13) return sseToolCalls([{ name: 'tool_search', args: { query: 'q' + index } }]);
      return sseText(PROSE);
    };
    const st = stateWithLongHistory(8);
    const errors: string[] = [];
    let done = false;
    const eng = new Engine({
      onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
      onError(t) { errors.push(t); }, onNotice() {},
      onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
      onPlanChange() {},
    }, { budgetConfig: LOOSE, ...(cumulativeLimitChars === undefined ? {} : { cumulativeLimitChars }) });
    eng.getWorlds = () => [];
    await eng.send(st, '继续', { slotId, logicalId: Symbol() });
    const parsed = bodies.map(b => JSON.parse(b));
    const systems = parsed.map(b => (b.messages as { role: string; content: string }[]).find(m => m.role === 'system')!.content as string);
    const tools = parsed.map(b => ((b.tools as { function?: { name: string } }[] | undefined) ?? []).map(t => t.function?.name ?? '').sort());
    return { errors, done, systems, tools, state: st, bodies: parsed };
  };
  const withGate = await runScenario(undefined, 'kernel-cumulative-remind');
  const withoutGate = await runScenario(10_000_000, 'kernel-cumulative-noremind');
  expect(withGate.errors).toEqual([]);
  expect(withGate.done).toBe(true);
  expect(withoutGate.errors).toEqual([]);
  expect(withoutGate.done).toBe(true);
  // 提醒恰好出现一次（在越过阈值后的下一圈请求里）。
  const reminded = withGate.systems.filter(s => s.includes('用量提醒'));
  expect(reminded).toHaveLength(1);
  expect(withoutGate.systems.filter(s => s.includes('用量提醒'))).toHaveLength(0);
  // 提醒只进提示词：逐圈工具清单与无提醒那次完全一致。
  expect(withGate.tools).toEqual(withoutGate.tools);
  // 除提醒行外，逐圈 system 文本与无提醒那次完全一致（两侧都按同一口径归一化）。
  expect(withGate.systems.map(stripReminder)).toEqual(withoutGate.systems.map(stripReminder));
  // 提醒不进存档正文。
  expect(withGate.state.messages.some(m => m.content.includes('用量提醒'))).toBe(false);
  setBudgetMode('50k');
}, 30000);
