// Stage 2 第二批：23 个工具的阶段权限——opening_draw 仅创角可用，其余 22 项创角与人生都可达。
// 验收：创角首抽恰好一次、可合法重抽、上限 3 次有效；人生阶段按名和描述都搜不到 opening_draw、
// 直接调用被拒、抽数与浏览器最近记录未变；已发现集合预含 opening_draw 时人生阶段请求与快照都不含它；
// 正常人生轮查旧承诺、登记新人物、正文提交仍成功；ev_close 跨圈用例继续通过（上一批测试）。
// 阶段曝光差异相对 v1.3.51 只有人生阶段的 opening_draw 一项（本文件末尾的差异测试）。
// ended 阶段不跑轮次，权限表不列它，不另加处理。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import {
  execTool, getTurnTools, searchTools, TOOL_DEFINITIONS, TOOL_STAGE_PHASES, isToolAllowedInPhase,
} from '../src/wanshi/core/tools';
import { kernelEventStore } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位；开局抽牌走 window.localStorage，存档/内核日志走 globalThis.localStorage） —— */
const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* —— mock fetch：记录每次请求的 body，返回预设的 SSE —— */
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

/** 从请求 body 里取本圈发给模型的工具名。 */
function toolNamesInRequest(body: string): string[] {
  const parsed = JSON.parse(body) as { tools?: { function?: { name?: string } }[] };
  return (parsed.tools ?? []).map(t => t.function?.name ?? '').filter(Boolean);
}

/** 从请求 body 里取 role 为 tool 的消息内容（上一圈的工具回执，随下一圈请求发出）。 */
function toolContentsInRequest(body: string): string[] {
  const parsed = JSON.parse(body) as { messages?: { role?: string; content?: string }[] };
  return (parsed.messages ?? []).filter(m => m.role === 'tool').map(m => m.content ?? '');
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

test('阶段权限表覆盖全部已注册工具，opening_draw 是唯一仅创角的工具', () => {
  const registered = TOOL_DEFINITIONS.map(d => d.name).sort();
  const tabled = Object.keys(TOOL_STAGE_PHASES).sort();
  // 新增工具漏配时这里就失败，不静默放行；表里多出已删的工具名时也失败。
  expect(tabled).toEqual(registered);
  expect(TOOL_STAGE_PHASES['opening_draw']).toEqual(['character']);
  for (const name of registered) {
    if (name === 'opening_draw') continue;
    expect([...TOOL_STAGE_PHASES[name]].sort()).toEqual(['character', 'life']);
    expect(TOOL_STAGE_PHASES[name]).not.toContain('ended');
  }
  expect(TOOL_STAGE_PHASES['opening_draw']).not.toContain('ended');
  // 共享判断本身
  expect(isToolAllowedInPhase('opening_draw', 'character')).toBe(true);
  expect(isToolAllowedInPhase('opening_draw', 'life')).toBe(false);
  expect(isToolAllowedInPhase('opening_draw', 'ended')).toBe(false);
  expect(isToolAllowedInPhase('ev_record', 'life')).toBe(true);
  expect(isToolAllowedInPhase('ev_record', 'ended')).toBe(false);
  expect(isToolAllowedInPhase('not-a-tool', 'life')).toBe(false);
  expect(isToolAllowedInPhase('opening_draw', undefined)).toBe(true);
});

test('getTurnTools：人生阶段不含 opening_draw，即使已发现集合里有它；创角阶段含它', () => {
  // v1.3.65：direct 工具也要先加载才进清单；本测意在阶段过滤，故把全部工具都加载。
  const loaded = new Set(TOOL_DEFINITIONS.map(d => d.name));
  const base = getTurnTools(loaded, 'xianxia').names; // 不传阶段 = v1.3.51 行为
  expect(base.has('opening_draw')).toBe(true);
  const charNames = getTurnTools(loaded, 'xianxia', 'character').names;
  expect([...charNames].sort()).toEqual([...base].sort());
  const lifeNames = getTurnTools(loaded, 'xianxia', 'life').names;
  expect(lifeNames.has('opening_draw')).toBe(false);
  expect([...base].filter(n => !lifeNames.has(n))).toEqual(['opening_draw']);
  // 其余工具在人生阶段都在（ev_record 与 tj_upsert_* 不收紧、不发明新阶段）
  for (const n of ['read_story', 'ev_query', 'ev_record', 'tj_upsert_entry', 'tj_upsert_state', 'ev_close', 'tool_search', 'inspire']) {
    expect(lifeNames.has(n)).toBe(true);
  }
  // 空已发现集合：两阶段一致（opening_draw 本来就不在）
  expect([...getTurnTools(new Set(), 'xianxia', 'character').names].sort())
    .toEqual([...getTurnTools(new Set(), 'xianxia', 'life').names].sort());
});

test('searchTools：人生阶段按名和描述都搜不到 opening_draw；创角阶段能搜到', () => {
  const namesOf = (json: string) => (JSON.parse(json) as { function: { name: string } }[]).map(t => t.function.name);
  const charState = newGameState(); // phase 'character'
  const lifeState = newGameState();
  lifeState.phase = 'life';
  // 按名搜
  expect(namesOf(execTool(charState, 'tool_search', { query: 'opening_draw' }, new Set()))).toEqual(['opening_draw']);
  expect(namesOf(execTool(lifeState, 'tool_search', { query: 'opening_draw' }, new Set()))).toEqual([]);
  // 按描述搜（“重抽”在 opening_draw 的描述里）
  expect(namesOf(execTool(charState, 'tool_search', { query: '重抽' }, new Set()))).toEqual(['opening_draw']);
  expect(namesOf(execTool(lifeState, 'tool_search', { query: '重抽' }, new Set()))).toEqual([]);
  // v1.3.65：ev_record 按名能搜到（direct 也可搜）；opening_draw 只在创角出现
  expect(namesOf(execTool(charState, 'tool_search', { query: 'ev_record' }, new Set()))).toEqual(['opening_draw', 'ev_record']);
  expect(namesOf(execTool(lifeState, 'tool_search', { query: 'ev_record' }, new Set()))).toEqual(['ev_record']);
});

test('同一存档从创角切到人生：首抽恰好一次、可合法重抽、上限有效；切到人生后搜不到、直接调被拒、抽数与最近记录未变', async () => {
  const st: GameState = newGameState(); // phase 'character'
  // 请求序号：0 搜 opening_draw；1 重抽（第 2 抽）；2 重抽（第 3 抽）；3 重抽（封顶）；4 正文；
  // 5 人生轮：搜名 + 搜描述 + 直接调；6 正文。
  fetchCalls = 0;
  requestBodies.length = 0;
  responder = (i: number) => {
    if (i === 0) return sseToolCalls([{ name: 'tool_search', args: { query: 'opening_draw' } }]);
    if (i === 1 || i === 2 || i === 3) return sseToolCalls([{ name: 'opening_draw', args: {} }]);
    if (i === 5) {
      return sseToolCalls([
        { name: 'tool_search', args: { query: 'opening_draw' } },
        { name: 'tool_search', args: { query: '重抽' } },
        { name: 'opening_draw', args: {} },
      ]);
    }
    return sseText(PROSE);
  };

  const errors: string[] = [];
  let doneCalls = 0;
  const attemptIds: string[] = [];
  const engine = new Engine({
    onAttempt(a) { attemptIds.push(a.attemptId); },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];

  // —— 创角轮：程序已补首抽（第 1 抽），模型搜完重抽两次到第 3 抽，第 4 次封顶 ——
  await engine.send(st, '继续创角', { slotId: 'kernel-stage', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(fetchCalls).toBe(5);
  expect(st.openingDraws?.length).toBe(3);
  // 第 0 圈请求不带 opening_draw（还没搜到），第 1 圈带上（搜完下一圈生效）
  expect(toolNamesInRequest(requestBodies[0])).toContain('tool_search');
  expect(toolNamesInRequest(requestBodies[0])).not.toContain('opening_draw');
  expect(toolNamesInRequest(requestBodies[1])).toContain('opening_draw');
  const recentAfterChar = mem.get('wanshi_opening_last_card') as string;
  const recentList = JSON.parse(recentAfterChar) as string[];
  expect(recentList.length).toBe(3);
  expect([...recentList].sort()).toEqual([...(st.openingDraws as string[])].sort());

  // —— 同一份存档切到人生阶段 ——
  st.phase = 'life';
  const send2Start = requestBodies.length;
  await engine.send(st, '继续人生', { slotId: 'kernel-stage', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(2);
  expect(fetchCalls).toBe(7);
  // 下一次实际请求：schema 不含 opening_draw（创角阶段发现过也不残留）
  expect(toolNamesInRequest(requestBodies[send2Start])).toContain('tool_search');
  expect(toolNamesInRequest(requestBodies[send2Start])).not.toContain('opening_draw');
  // 上一圈的工具回执随下一圈请求发出：两次搜索都是空结果，直接调用被拒
  const round0Replies = toolContentsInRequest(requestBodies[send2Start + 1]);
  expect(round0Replies.length).toBe(3);
  expect(round0Replies[0]).toBe('[]');
  expect(round0Replies[1]).toBe('[]');
  expect(round0Replies[2]).toContain('本阶段不提供此工具：opening_draw');
  // 内核日志：两次搜索成功（denied=false），直接调用被拒（denied=true）
  const events2 = await kernelEventStore.read('kernel-stage', attemptIds[1]);
  const toolResults2 = events2.filter(e => e.type === 'tool-result');
  const of2 = (name: string) => toolResults2.find(e => (e.data as { name?: string }).name === name);
  expect((of2('tool_search')?.data as { denied?: boolean }).denied).toBe(false);
  expect((of2('opening_draw')?.data as { denied?: boolean }).denied).toBe(true);
  // 抽数与浏览器最近抽牌记录均未变
  expect(st.openingDraws?.length).toBe(3);
  expect(mem.get('wanshi_opening_last_card')).toBe(recentAfterChar);
}, 15000);

test('正常人生轮：查旧承诺、登记新人物、正文提交仍成功', async () => {
  const st: GameState = newGameState();
  st.phase = 'life';
  // 准备：一条未结承诺 + 人物类别已立档（直接调，不走模型分发）。
  const receipt = execTool(st, 'ev_record', { kind: 'promise', summary: '与赵继安约定三日后交货' });
  expect(receipt.startsWith('已记')).toBe(true);
  expect(execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' })).toContain('已立档位');

  fetchCalls = 0;
  requestBodies.length = 0;
  // v1.3.65：direct 工具先搜后调；第 0 圈搜，第 1 圈调，第 2 圈出正文。
  responder = (i: number) => {
    if (i === 0) {
      return sseToolCalls([
        { name: 'tool_search', args: { query: 'ev_query' } },
        { name: 'tool_search', args: { query: 'tj_upsert_entry' } },
      ]);
    }
    if (i === 1) {
      return sseToolCalls([
        { name: 'ev_query', args: {} },
        { name: 'tj_upsert_entry', args: { name: '游方郎中', kind: '人物', grade: '凡品', desc: '山门外遇到的游方郎中，背着药箱' } },
      ]);
    }
    return sseText(PROSE);
  };

  const errors: string[] = [];
  let doneCalls = 0;
  const engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];

  await engine.send(st, '继续赶路', { slotId: 'kernel-stage', logicalId: Symbol() });
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(fetchCalls).toBe(3);
  // 第 0 圈请求里有搜的入口 + 预加载的 5 个读工具（v1.3.130）；搜到的查询、登记在第 1 圈请求里；opening_draw 不在（人生阶段）
  const round0Tools = toolNamesInRequest(requestBodies[0]);
  expect([...round0Tools].sort()).toEqual(['read_components', 'read_plot', 'read_skill', 'read_story', 'read_world_logic', 'tool_search']);
  const round1Tools = toolNamesInRequest(requestBodies[1]);
  for (const n of ['ev_query', 'tj_upsert_entry', 'tool_search']) expect(round1Tools).toContain(n);
  expect(round1Tools).not.toContain('opening_draw');
  // 回执：查到旧承诺、新人物已登记；正文已提交
  const replies = toolContentsInRequest(requestBodies[2]);
  expect(replies.some(r => r.includes('赵继安'))).toBe(true);
  expect(replies.some(r => r.startsWith('已注册'))).toBe(true);
  expect(st.tujian?.entries['游方郎中']?.name).toBe('游方郎中');
  expect(st.messages.at(-1)?.content).toContain('山风吹过');
}, 10000);

test('阶段曝光差异（相对 v1.3.51）：只有人生阶段的 opening_draw 一项变化', () => {
  // 同题材（修仙）、同接口配置（同一进程、同一 localStorage mock）下对比；
  // “不传阶段”就是 v1.3.51 的行为（不筛阶段）。
  const allDeferred = TOOL_DEFINITIONS.filter(d => d.defer_loading).map(d => d.name);
  const loaded = new Set(allDeferred);
  const base = getTurnTools(loaded, 'xianxia').names;
  const charNames = getTurnTools(loaded, 'xianxia', 'character').names;
  const lifeNames = getTurnTools(loaded, 'xianxia', 'life').names;
  expect([...charNames].sort()).toEqual([...base].sort());
  expect([...base].filter(n => !lifeNames.has(n))).toEqual(['opening_draw']);
  expect([...lifeNames].sort()).toEqual([...base].filter(n => n !== 'opening_draw').sort());
  // 空已发现集合：两阶段一致
  const emptyBase = getTurnTools(new Set(), 'xianxia').names;
  expect([...getTurnTools(new Set(), 'xianxia', 'character').names].sort()).toEqual([...emptyBase].sort());
  expect([...getTurnTools(new Set(), 'xianxia', 'life').names].sort()).toEqual([...emptyBase].sort());
  // 搜索的差异同样只有 opening_draw
  const searchNames = (query: string, phase: GameState['phase'] | undefined) =>
    (JSON.parse(searchTools(query, new Set(), 'xianxia', phase)) as { function: { name: string } }[]).map(t => t.function.name);
  expect(searchNames('opening_draw', 'character')).toEqual(['opening_draw']);
  expect(searchNames('opening_draw', 'life')).toEqual([]);
  expect(searchNames('opening_draw', undefined)).toEqual(['opening_draw']);
});
