// v1.3.78 异步压缩：压缩改后台跑，不挡本轮写正文。
// 验收：同一尝试里，模型先走工具圈，后面的圈就能用上后台压好的摘要；
// 跨尝试时，压好的摘要经检查点交接，下一轮请求直接带上（见 kernelCompaction.test.ts 的两轮验收）。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { COMPACTION_SUMMARY_PREFIX } from '../src/wanshi/core/kernel/compaction';
import { saveApiProfile, setBudgetMode } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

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

test('同尝试内接上：第 1 圈请求不等压缩先出，后面的圈就带上后台压好的摘要', async () => {
  setBudgetMode('35k');
  const encoder = new TextEncoder();
  const requestBodies: string[] = [];
  let summaryCalls = 0;
  let summaryPrompt = '';
  let generationCalls = 0;
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  const sseText = (text: string): unknown => {
    const payload = frame({ delta: { content: text }, index: 0 }) + frame({ delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n';
    return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
  };
  const sseToolCalls = (calls: { name: string; args: Record<string, unknown> }[]): unknown => {
    const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
    const payload = frame({ delta: { tool_calls: tcs }, index: 0 }) + frame({ delta: {}, finish_reason: 'tool_calls' }) + 'data: [DONE]\n\n';
    return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
  };
  (globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    if (body.stream === false) {
      summaryCalls++;
      summaryPrompt = body.messages[0].content;
      return { ok: true, status: 200, body: null, text: async () => '', json: async () => ({ choices: [{ message: { content: '沈衡在山门前对峙，拿到了盐册，守门人答应三日内放行。' } }] }) };
    }
    generationCalls++;
    // 生成请求故意慢 100ms：后台压缩（摘要 mock 立即回，但检查点读/存要做两次 SHA-256，
    // 长历史 JSON 序列化也不便宜）有足够时间先压好；真接口一次生成要几秒，100ms 仍远短于实际。
    await new Promise(r => setTimeout(r, 100));
    requestBodies.push(init?.body as string);
    if (generationCalls === 1) return sseToolCalls([{ name: 'tool_search', args: { query: 'ev_record' } }]);
    if (generationCalls === 2) return sseToolCalls([{ name: 'ev_record', args: { kind: 'promise', summary: '约定一' } }]);
    return sseText(PROSE);
  };
  const st = stateWithLongHistory(8);
  st.compactionFocus = '和师父的约定、欠的灵石';
  const errors: string[] = [];
  let done = false;
  const compactionReasons: (string | undefined)[] = [];
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { if (complete) { done = true; noteSaved?.(); } },
    onPlanChange() {},
    onMetrics(m) { compactionReasons.push(...m.requests.filter(r => r.purpose === 'generation').map(r => r.compaction?.reason)); },
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  await eng.send(st, '继续', { slotId: 'kernel-async-compaction', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(done).toBe(true);
  expect(summaryCalls).toBe(1); // 摘要只调一次（后台）
  expect(summaryPrompt).toContain('本轮焦点：和师父的约定、欠的灵石');
  expect(requestBodies).toHaveLength(3); // 3 圈生成请求
  const historyOf = (index: number) => (JSON.parse(requestBodies[index]).messages as { role: string; content: string }[]).slice(1);
  // 第 1 圈：正文不等压缩，先用未压缩历史发出去。
  expect(historyOf(0)[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(false);
  expect(compactionReasons[0]).toBeUndefined();
  // 第 2 圈：后台已压好，请求里带上摘要，历史头是摘要前缀。
  expect(historyOf(1)[0].content.startsWith(COMPACTION_SUMMARY_PREFIX)).toBe(true);
  expect(historyOf(1)[0].content).toContain('沈衡在山门前对峙');
  expect(compactionReasons[1]).toBe('attempt-reused');
  // 第 3 圈出正文，照常保存；原档里没有摘要。
  expect(st.messages[st.messages.length - 1].role).toBe('assistant');
  expect(st.messages[st.messages.length - 1].content).toContain('山风吹过');
  expect(st.messages.some(m => m.content.includes(COMPACTION_SUMMARY_PREFIX))).toBe(false);
  setBudgetMode('50k');
}, 30000);
