// v1.3.81 思考诊断：把模型每轮的思考内容（reasoning_content 全文）存进独立键
// wanshi.reasoning-diag.v1（只存最近 3 轮），导演日志页加“思考诊断”区显示。
// 验收：mock 一轮，模型先发一段思考内容再出正文，诊断键里有该轮记录
// （思考全文与字数对上、正文产出标记为是）。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { appendReasoningDiag, readReasoningDiag, REASONING_DIAG_KEY } from '../src/wanshi/core/kernel/adapters/reasoningDiag';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
const goodLs = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = goodLs;

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

const base = (seq: number) => ({
  startedAt: '2026-12-04T21:00:00.000Z',
  endedAt: '2026-12-04T21:01:00.000Z',
  durationMs: 60000,
  reasoningChars: 3,
  reasoningText: '想一想',
  proseProduced: true,
  toolCalls: 0,
  seq,
});

test('适配器：只存最近 3 轮，序号单调递增', () => {
  mem.delete(REASONING_DIAG_KEY);
  appendReasoningDiag({ ...base(0), reasoningText: '第一轮想的' });
  appendReasoningDiag({ ...base(0), reasoningText: '第二轮想的' });
  appendReasoningDiag({ ...base(0), reasoningText: '第三轮想的' });
  appendReasoningDiag({ ...base(0), reasoningText: '第四轮想的' });
  const records = readReasoningDiag();
  expect(records).toHaveLength(3);
  expect(records.map(r => r.seq)).toEqual([2, 3, 4]);
  expect(records.map(r => r.reasoningText)).toEqual(['第二轮想的', '第三轮想的', '第四轮想的']);
});

test('适配器：键不存在读空，内容坏了读空，不抛错', () => {
  mem.delete(REASONING_DIAG_KEY);
  expect(readReasoningDiag()).toEqual([]);
  mem.set(REASONING_DIAG_KEY, '不是 json{');
  expect(readReasoningDiag()).toEqual([]);
  mem.set(REASONING_DIAG_KEY, JSON.stringify({ 不是: '数组' }));
  expect(readReasoningDiag()).toEqual([]);
});

test('适配器：写失败只记 error、不影响游戏，返回 null', () => {
  mem.delete(REASONING_DIAG_KEY);
  (globalThis as unknown as Record<string, unknown>).localStorage = {
    ...goodLs,
    setItem: () => { throw new Error('QuotaExceededError'); },
  };
  expect(appendReasoningDiag({ ...base(0) })).toBeNull();
  (globalThis as unknown as Record<string, unknown>).localStorage = goodLs;
  expect(readReasoningDiag()).toEqual([]);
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
function sseReasoningThenProse(reasoning: string[], prose: string): unknown {
  const payload = reasoning.map(r => frame({ delta: { reasoning_content: r }, index: 0 })).join('')
    + frame({ delta: { content: prose }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function sseToolCalls(calls: { name: string; args: Record<string, unknown> }[], reasoning?: string): unknown {
  const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
  const payload = (reasoning ? frame({ delta: { reasoning_content: reasoning }, index: 0 }) : '')
    + frame({ delta: { tool_calls: tcs }, index: 0 })
    + frame({ delta: {}, finish_reason: 'tool_calls' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';

async function runTurn(state: GameState, text: string, slotId: string): Promise<{ errors: string[]; doneCalls: number }> {
  const errors: string[] = [];
  let doneCalls = 0;
  const engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCalls++;
      if (complete) noteSaved?.();
    },
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  await engine.send(state, text, { slotId, logicalId: Symbol() });
  return { errors, doneCalls };
}

test('验收：mock 一轮，模型先发一段思考内容再出正文，诊断键里有该轮记录', async () => {
  mem.delete(REASONING_DIAG_KEY);
  const thinking = ['先想想局势，', '再想想盐册的来路。'];
  responder = () => sseReasoningThenProse(thinking, PROSE);
  const st = newGameState();
  st.phase = 'life';
  const r = await runTurn(st, '继续', 'kernel-reasoning-diag');
  expect(r.errors).toEqual([]);
  expect(r.doneCalls).toBe(1);
  expect(st.messages.length).toBe(2);
  const records = readReasoningDiag();
  expect(records).toHaveLength(1);
  const rec = records[0];
  expect(rec.seq).toBe(1);
  expect(rec.reasoningText).toBe('先想想局势，再想想盐册的来路。');
  expect(rec.reasoningChars).toBe('先想想局势，再想想盐册的来路。'.length);
  expect(rec.proseProduced).toBe(true);
  expect(rec.toolCalls).toBe(0);
  expect(rec.durationMs).toBeGreaterThanOrEqual(0);
  expect(new Date(rec.startedAt).getTime()).toBeLessThanOrEqual(new Date(rec.endedAt).getTime());
}, 30000);

test('验收：带工具圈的一轮，思考全文照存，工具调用数记上', async () => {
  mem.delete(REASONING_DIAG_KEY);
  responder = index => {
    if (index === 0) return sseToolCalls([{ name: 'tool_search', args: { query: 'ev_record' } }], '先想想该搜什么。');
    if (index === 1) return sseToolCalls([{ name: 'ev_record', args: { kind: 'promise', summary: '约定一' } }]);
    return sseText(PROSE);
  };
  const st = newGameState();
  st.phase = 'life';
  const r = await runTurn(st, '继续', 'kernel-reasoning-diag-tools');
  expect(r.errors).toEqual([]);
  expect(st.messages.length).toBe(2);
  const records = readReasoningDiag();
  expect(records).toHaveLength(1);
  expect(records[0].reasoningText).toBe('先想想该搜什么。');
  expect(records[0].reasoningChars).toBe('先想想该搜什么。'.length);
  expect(records[0].proseProduced).toBe(true);
  expect(records[0].toolCalls).toBe(2);
}, 30000);
