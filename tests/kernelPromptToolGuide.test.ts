// Stage 2 第三批：工具说明段只列本圈快照里实际提供的工具。
// 验收口径只查「# 本圈工具调用」到下一个「# 」标题之间，不断言整份请求不能出现某个名字。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { execTool } from '../src/wanshi/core/tools';
import { saveApiProfile } from '../src/wanshi/core/storage';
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

const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchCalls = 0;
const requestBodies: string[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
  fetchCalls++;
  if (typeof init?.body === 'string') requestBodies.push(init.body);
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
const err400 = (): unknown => ({ ok: false, status: 400, body: null, text: async () => 'no tools' });

function parsed(body: string): { tools?: { function?: { name?: string } }[]; messages?: { role?: string; content?: string }[] } {
  return JSON.parse(body);
}
function systemText(body: string): string {
  return parsed(body).messages?.[0]?.content ?? '';
}
function toolNames(body: string): string[] {
  return (parsed(body).tools ?? []).map(t => t.function?.name ?? '').filter(Boolean);
}
function toolContents(body: string): string[] {
  return (parsed(body).messages ?? []).filter(m => m.role === 'tool').map(m => m.content ?? '');
}
/** 说明段：从标题到下一个「# 」标题（不含）。没有这段就返回空串。 */
function toolGuide(text: string): string {
  const start = text.indexOf('# 本圈工具调用');
  if (start < 0) return '';
  const rest = text.slice(start + 1);
  const next = rest.search(/\n# /);
  return next < 0 ? text.slice(start) : text.slice(start, start + 1 + next);
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

function engine() {
  const errors: string[] = [];
  const done = { calls: 0 };
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { done.calls++; if (complete) noteSaved?.(); },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  return { eng, errors, done };
}

test('三请求：创角未搜、搜成功后下一圈、进人生后说明段与快照同步', async () => {
  const st: GameState = newGameState();
  st.phase = 'character';
  fetchCalls = 0;
  requestBodies.length = 0;
  responder = (i: number) => {
    if (i === 0) return sseToolCalls([{ name: 'tool_search', args: { query: 'opening_draw' } }]);
    if (i === 1) return sseToolCalls([{ name: 'opening_draw', args: {} }]);
    return sseText(PROSE);
  };
  const first = engine();
  await first.eng.send(st, '我叫沈衡，想入灯城盐行', { slotId: 'kernel-guide', logicalId: Symbol() });
  expect(first.errors).toEqual([]);
  expect(fetchCalls).toBe(3);

  // v1.3.65：说明段是紧凑清单（direct 工具名 + 权限范围），deferred 工具不在清单里。
  const guide1 = toolGuide(systemText(requestBodies[0]));
  expect(guide1).toContain('read_story：');
  expect(guide1).toContain('直接按名调就行');
  expect(guide1).not.toContain('opening_draw');
  expect(toolNames(requestBodies[0])).not.toContain('opening_draw');
  const contract1 = systemText(requestBodies[0]);
  expect(contract1).toContain('底牌');
  // v1.3.125 绽的短版：创角不演底牌那句改成“底牌不得无意外泄”。
  expect(contract1).toContain('底牌不得无意外泄');

  // 搜成功后下一圈：opening_draw 进请求（完整 schema），但仍不在紧凑清单里（用法在描述里）。
  const guideAfterSearch = toolGuide(systemText(requestBodies[1]));
  expect(toolNames(requestBodies[1])).toContain('opening_draw');
  expect(guideAfterSearch).not.toContain('opening_draw');
  expect(toolContents(requestBodies[1]).some(r => r.includes('opening_draw'))).toBe(true);

  st.phase = 'life';
  expect(execTool(st, 'ev_record', { kind: 'promise', summary: '与赵继安约定三日后交货' }).startsWith('已记')).toBe(true);
  expect(execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' })).toContain('已立档位');
  fetchCalls = 0;
  requestBodies.length = 0;
  // v1.3.65：direct 工具也要先搜后调；第 0 圈搜 ev_query 与 tj_upsert_entry，第 1 圈再调，第 2 圈出正文。
  responder = (i: number) => i === 0 ? sseToolCalls([
    { name: 'tool_search', args: { query: 'ev_query' } },
    { name: 'tool_search', args: { query: 'tj_upsert_entry' } },
  ]) : i === 1 ? sseToolCalls([
    { name: 'ev_query', args: {} },
    { name: 'tj_upsert_entry', args: { name: '游方郎中', kind: '人物', grade: '凡品', desc: '山门外遇到的游方郎中，背着药箱' } },
  ]) : sseText(PROSE);
  const third = engine();
  await third.eng.send(st, '继续赶路', { slotId: 'kernel-guide', logicalId: Symbol() });
  expect(third.errors).toEqual([]);
  expect(third.done.calls).toBe(1);
  expect(fetchCalls).toBe(3);
  expect(toolNames(requestBodies[0])).not.toContain('opening_draw');
  expect(toolGuide(systemText(requestBodies[0]))).not.toContain('opening_draw');
  const replies = toolContents(requestBodies[2]);
  expect(replies.some(r => r.includes('赵继安'))).toBe(true);
  expect(replies.some(r => r.startsWith('已注册'))).toBe(true);
  expect(st.messages.at(-1)?.content).toContain('山风吹过');
}, 15000);

test('工具模式：说明段是紧凑清单——只列 direct 工具的名与权限范围，请求里带 tool_search + 5 个读工具', async () => {
  const st: GameState = newGameState();
  st.phase = 'character';
  fetchCalls = 0;
  requestBodies.length = 0;
  responder = () => sseText(PROSE);
  const run = engine();
  await run.eng.send(st, '继续', { slotId: 'kernel-guide', logicalId: Symbol() });
  expect(run.errors).toEqual([]);
  const names = toolNames(requestBodies[0]);
  // v1.3.130 决定04：读工具只读、无副作用，首轮即预加载，完整 schema 随第一圈请求发给模型。
  expect([...names].sort()).toEqual(['read_components', 'read_plot', 'read_skill', 'read_story', 'read_world_logic', 'tool_search']);
  const guide = toolGuide(systemText(requestBodies[0]));
  expect(guide.startsWith('# 本圈工具调用')).toBe(true);
  // 清单里的 12 个名都是 direct 工具，每行有名 + 一句权限范围。
  for (const name of ['read_story', 'read_plot', 'read_components', 'read_world_logic', 'ev_query', 'ev_record', 'tj_upsert_entry', 'tj_upsert_state', 'inspire', 'tool_search', 'read_skill', 'plan_update']) {
    expect(guide).toContain(name + '：');
  }
  // 清单不抄描述：不含完整 schema 里的长描述词。
  expect(guide).not.toContain('按需查阅');
  expect(guide).not.toContain('parameters');
  // 未加载的 deferred 工具不在清单里。
  for (const name of ['opening_draw', 'read_chronicle', 'read_cleanup', 'ev_close']) {
    expect(guide).not.toContain(name);
  }
  // v1.3.68：没有先搜后调的死规矩——直接按名调，系统自动加载。
  expect(guide).toContain('直接按名调就行');
  expect(guide).not.toContain('下一圈再调');
  expect(guide).not.toContain('会被拒绝');
}, 10000);

test('无工具降级：下一圈没有 tools、说明段为空，正文表单记账行动规则仍在', async () => {
  const st: GameState = newGameState();
  st.phase = 'life';
  fetchCalls = 0;
  requestBodies.length = 0;
  responder = (i: number) => i === 0 ? err400() : sseText(PROSE);
  const run = engine();
  await run.eng.send(st, '继续', { slotId: 'kernel-guide', logicalId: Symbol() });
  expect(run.errors).toEqual([]);
  expect(fetchCalls).toBe(2);
  expect(parsed(requestBodies[1]).tools).toBeUndefined();
  const text = systemText(requestBodies[1]);
  expect(toolGuide(text)).toBe('');
  expect(text).not.toContain('# 本圈工具调用');
  expect(text).toContain('[选]');
  expect(text).toContain('[账]');
  expect(text).toContain('[定]');
  expect(text).not.toMatch(/调用 \w+/);
}, 10000);
