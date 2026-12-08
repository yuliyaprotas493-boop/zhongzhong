// v1.3.67：tj_upsert_state 简化验收——登五维与境界，修行页立刻变新值；旧 status/tasks 不再新增。
// mock fetch SSE + 内存 localStorage，直接驱动 Engine（套路与 kernelEngine.test.ts 验收 6 相同）。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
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

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

interface RunResult {
  errors: string[];
  doneCalls: number;
  lastPlan: PlanSnapshot | null;
  attemptId: string;
  state: GameState;
}

async function runTurn(state: GameState, text: string, opts: {
  slotId: string; budget: { maxToolCallsPerStep: number; maxNoProgressSteps: number };
  callNoteSaved: boolean; phase?: 'character' | 'life';
}): Promise<RunResult> {
  const errors: string[] = [];
  let doneCalls = 0;
  let lastPlan: PlanSnapshot | null = null;
  let attemptId = '';
  if (opts.phase) state.phase = opts.phase;
  const engine = new Engine({
    onAttempt(a) { attemptId = a.attemptId; },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCalls++;
      if (complete && opts.callNoteSaved) noteSaved?.();
    },
    onPlanChange(s) { lastPlan = s; },
  }, { budgetConfig: opts.budget });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  await engine.send(state, text, { slotId: opts.slotId, logicalId: Symbol() });
  return { errors, doneCalls, lastPlan, attemptId, state };
}

test('登五维与境界：修行页立刻变新值，旧 status/tasks 不新增', async () => {
  // v1.3.65：direct 工具须先搜后调；第 1 圈搜 tj_upsert_state，第 2 圈连登两项，第 3 圈出正文。
  let round = 0;
  responder = () => {
    round++;
    if (round === 1) return sseToolCalls([{ name: 'tool_search', args: { query: 'tj_upsert_state' } }]);
    return round === 2
      ? sseToolCalls([
        { name: 'tj_upsert_state', args: { name: '身体', value: '62' } },
        { name: 'tj_upsert_state', args: { name: '境界', value: '筑基·中期' } },
      ])
      : sseText(PROSE);
  };
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'kernel-state-tool', budget: LOOSE, callNoteSaved: true, phase: 'life' });
  expect(r.errors).toEqual([]);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  // 修行页实际读的那份数据立刻变了（五维从 stats 读，境界从 cultivation 读）。
  expect(st.stats.health).toBe(62);
  expect(st.cultivation?.realm).toBe('筑基');
  expect(st.cultivation?.realmTier).toBe('中期');
  // 旧的 status/tasks 不再新增。
  expect(st.tujian?.status ?? {}).toEqual({});
  expect(st.tujian?.tasks ?? {}).toEqual({});
  expect(r.doneCalls).toBe(1);
  const events = await kernelEventStore.read('kernel-state-tool', r.attemptId);
  const stepEnds = events.filter(e => e.type === 'step-end');
  expect(stepEnds.map(e => (e.data as { result?: string }).result)).toEqual(['progress', 'progress', 'delivered']);
  expect(events.filter(e => e.type === 'tool-result').length).toBe(3); // 搜 1 次 + 登记 2 次
  const end = events.find(e => e.type === 'attempt-end');
  expect((end?.data as { reason?: string }).reason).toBe('completed');
  expect((end?.data as { saved?: boolean }).saved).toBe(true);
}, 10000);
