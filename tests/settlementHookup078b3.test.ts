// 078b-3 E13 一次打通回归测试（bun:test 风格）
// 覆盖：开关（默认关、持久化）、传参（同一份 ablation 进提示词与结算 gating）、
// 提示词（生产 requestContext + E13 含 [报]、不含旧结算块格式要求，与跑批器 E13 系统结构一致）、
// 挂接（同轮只结算一次、开关关时 0 调用、沉默轮报行全作废、待核对落盘且下一轮提示词带回、
// 结算块随正文保存且回放不重复入账、卷宗追加落盘、真实时间戳）、
// 解析器 E13 只渲染不写状态。
// 回放幂等声明：E13 轮次旧结算块只渲染不写状态，结算只走 settleTurn 的 candidate；
// 结算块随正文保存，回放靠 checkedFromTurn 与操作号去重，不重复入账；
// 流式终态 = 回放重建态，快照逐字段比对。
import { expect, test } from 'bun:test';
import { ABLATION_PRESETS, isE13Ablation, isSettlementExperimentEnabled, setSettlementExperimentEnabled } from '../src/wanshi/core/ablation';
import { buildMinimalSystem } from '../src/wanshi/core/minimalPrompt';
import { requestContext } from '../src/wanshi/core/prompt';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { BlockParser, isSettlementMessage, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
const fakeStore = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* ================= 1. 开关 ================= */

test('078b-3 开关：默认关（没存过读到关）', () => {
  mem.delete('wanshi.settlement-experiment.v1');
  expect(isSettlementExperimentEnabled(fakeStore)).toBe(false);
  expect(isSettlementExperimentEnabled()).toBe(false);
});

test('078b-3 开关：写盘持久化，只认 1 为开', () => {
  setSettlementExperimentEnabled(true, fakeStore);
  expect(mem.get('wanshi.settlement-experiment.v1')).toBe('1');
  expect(isSettlementExperimentEnabled(fakeStore)).toBe(true);
  setSettlementExperimentEnabled(false, fakeStore);
  expect(mem.get('wanshi.settlement-experiment.v1')).toBe('0');
  expect(isSettlementExperimentEnabled(fakeStore)).toBe(false);
  mem.set('wanshi.settlement-experiment.v1', 'yes');
  expect(isSettlementExperimentEnabled(fakeStore)).toBe(false);
  mem.delete('wanshi.settlement-experiment.v1');
});

test('078b-3 开关：E13 判定只认 minimal + settlement', () => {
  expect(isE13Ablation(ABLATION_PRESETS.E13)).toBe(true);
  for (const name of ['E0', 'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7', 'E8', 'E9', 'E10', 'E11', 'E12'] as const) {
    expect(isE13Ablation(ABLATION_PRESETS[name])).toBe(false);
  }
});

/* ================= 2. 提示词 ================= */

const PREV = [
  '老赵还在扫地。扫帚一下一下地划过青石板。',
  '[状] 身体+0 财产+0 心性-1 见识+0 关系+0',
  '[账] 收 5 :: 工钱',
  '张飞深吸一口气，朝老赵走了过去。',
].join('\n');
const PRIOR_PROSE = [
  '老赵还在扫地。扫帚一下一下地划过青石板。',
  '张飞深吸一口气，朝老赵走了过去。',
];
const INPUT = '张飞把信递过去，请老赵一定帮忙带到。';

function e13State(): GameState {
  const st = newGameState();
  st.phase = 'life';
  st.chronicle = {
    '适配表': '世界：仙侠（山门/坊市/世家）。主角张飞，外门杂役，火灵根。',
    '大事记': '第1章：张飞奉二叔之命带包裹进山门，身上三块灵石。',
  };
  st.messages.push(
    { role: 'user', content: '张飞提着包裹走进山门。' },
    { role: 'assistant', content: PREV },
  );
  return st;
}

test('078b-3 提示词：生产 requestContext + E13 就是跑批器 E13 系统（同状态同输入逐字一致）', () => {
  const st = e13State();
  const focus = [INPUT, ...PRIOR_PROSE].join('\n');
  for (const full of [true, false]) {
    const ctx = requestContext(st, full, 'A', focus, PREV, [], undefined, undefined, undefined, undefined, 'off', ABLATION_PRESETS.E13, INPUT);
    expect(ctx.required.contract).toBe(buildMinimalSystem(st, PRIOR_PROSE, INPUT, ABLATION_PRESETS.E13));
    expect(Object.keys(ctx.required)).toEqual(['contract']);
    expect(ctx.tiers).toEqual([]);
  }
});

test('078b-3 提示词：E13 系统含 [报]、不含旧结算块格式要求', () => {
  const st = e13State();
  const ctx = requestContext(st, true, 'A', INPUT, PREV, [], undefined, undefined, undefined, undefined, 'off', ABLATION_PRESETS.E13, INPUT);
  const sys = ctx.required.contract;
  expect(sys).toContain('[报]');
  expect(sys).toContain('决定|前往山门');
  expect(sys).toContain('交易|买/卖/借/还|对方|物品|数量|金额|币种');
  expect(sys).toContain('[选]');
  for (const old of ['[账]', '[状]', '[时]', '[摘要]', '[背包]', '[关系]', '[境]', '[角色]', '[卷宗]']) {
    expect(sys).not.toContain(old);
  }
  // 五部分齐全
  for (const part of ['# 01 创作身份', '# 02 世界事实', '# 03 近期正文', '# 04 玩家输入', '# 05 最小输出协议']) {
    expect(sys).toContain(part);
  }
});

test('078b-3 提示词：开关关时（生产默认）不含 [报]、走完整合同', () => {
  const st = e13State();
  const ctx = requestContext(st, false, 'A', INPUT, PREV, [], undefined, undefined, undefined, undefined, 'off', undefined, INPUT);
  const sys = Object.values(ctx.required).join('\n\n');
  expect(sys).not.toContain('[报]');
  expect(sys).toContain('[账]');
  expect(ctx.required.contract).not.toBe(buildMinimalSystem(st, PRIOR_PROSE, INPUT, ABLATION_PRESETS.E13));
});

test('078b-3 提示词：E9（极简但不结算）不走 E13 分支', () => {
  // 生产此前从不发跑批器极简系统（requestContext 正常路只组装完整合同，buildMinimalSystem 只被跑批器与 E13 分支用），
  // E7–E12 同理——这是既有分歧，与本次 E13 打通无关；本测试只钉住“E13 分支只认 settlement”。
  const st = e13State();
  const ctx = requestContext(st, true, 'A', INPUT, PREV, [], undefined, undefined, undefined, undefined, 'off', ABLATION_PRESETS.E9, INPUT);
  expect(ctx.required.contract).not.toContain('[报]');
  expect(ctx.required.contract).not.toBe(buildMinimalSystem(st, PRIOR_PROSE, INPUT, ABLATION_PRESETS.E9));
});

/* ================= 3. 解析器 E13 只渲染不写状态 ================= */

test('078b-3 解析：E13 轮次旧结算块只渲染、不写状态', () => {
  const st = newGameState();
  st.phase = 'life';
  const ctx = newCtx(st, undefined, true);
  const p = new BlockParser(ctx);
  p.push([
    '山风吹过。',
    '[状] 身体+5 财产+5',
    '[账] 收 5 :: 工钱',
    '[时] 推进3天',
    '[境] 境界::筑基·中期',
    '[角色] 道号::青松',
    '[卷宗] 大事记 :: 得止血丹三枚',
    '[背包] 行囊 :: 灵草:3',
    '[关系] 老赵:扫山杂役:80',
  ].join('\n'), true);
  p.commitTx();
  // 状态一字未动
  expect(st.stats).toEqual({ health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 });
  expect(st.ledger?.entries.length ?? 0).toBe(0);
  expect(st.ledger?.pending?.length ?? 0).toBe(0);
  expect(st.gameTime).toBeUndefined();
  expect(st.cultivation).toBeUndefined();
  expect(st.character).toEqual({});
  expect(st.chronicle).toEqual({});
  expect(st.dash.items).toEqual([]);
  expect(st.dash.people).toEqual([]);
  // 但块都渲染出来了（[账][时][境][角色][卷宗] 进结算行，[背包][关系] 成表单块；
  // 结算行只保留正文，不带 [账] 标记前缀）
  const texts = JSON.stringify(ctx.blocks);
  expect(texts).toContain('收 5 :: 工钱');
  expect(texts).toContain('推进3天');
  expect(ctx.blocks.some(b => b.type === 'form' && (b as { kind: string }).kind === 'inventory')).toBe(true);
  expect(ctx.blocks.some(b => b.type === 'form' && (b as { kind: string }).kind === 'relations')).toBe(true);
});

test('078b-3 解析：非 E13 时旧结算块照常写状态（回归）', () => {
  const st = newGameState();
  st.phase = 'life';
  const p = new BlockParser(newCtx(st));
  p.push('[状] 身体+5\n[账] 收 5 :: 工钱', true);
  p.commitTx();
  expect(st.stats.health).toBe(65);
  expect(st.ledger?.entries.length).toBe(1);
});

test('078b-3 解析：isSettlementMessage 只认结算器渲染的结算块', () => {
  expect(isSettlementMessage('正文。\n结算：本轮无收支\n[状] 未动')).toBe(true);
  expect(isSettlementMessage('正文。\n[账] expense 10 下品灵石 :: 向贺四买灵草x1\n[状] 财产-1')).toBe(true);
  expect(isSettlementMessage('正文。\n[账] 收 5 :: 工钱\n[状] 身体+5')).toBe(false);
  expect(isSettlementMessage('正文只有散文，没有块。')).toBe(false);
});

/* ================= 4. 引擎挂接 ================= */

const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText(PROSE_E13);
let fetchCalls = 0;
const requestBodies: Record<string, unknown>[] = [];
const requestSystems: string[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init: { body?: unknown }) => {
  fetchCalls++;
  try {
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    requestBodies.push(body);
    const messages = (body.messages ?? []) as { role?: string; content?: string }[];
    requestSystems.push(messages.find(m => m.role === 'system')?.content ?? '');
  } catch { requestBodies.push({}); requestSystems.push(''); }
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

const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };
// 卖 5 下品灵石给贺四：收入，无需余额；决定一行进卷宗大事记。
const PROSE_E13 = [
  '山风吹过，沈衡把一株灵草递给贺四，换了五块下品灵石。',
  '[选] 继续赶路 :: 往灯城去 :: steady',
  '[报]',
  '决定|前往山门',
  '交易|卖|贺四|灵草|1|5|下品灵石',
].join('\n');
const PROSE_E13_NO_REPORT = [
  '山风吹过，沈衡握紧了盐册。',
  '[选] 继续赶路 :: 往灯城去 :: steady',
].join('\n');
const PROSE_E13_OLD_BLOCKS = [
  '山风吹过，沈衡握紧了盐册。',
  '[状] 身体+5 财产+5',
  '[账] 收 5 :: 工钱',
  '[选] 继续赶路 :: 往灯城去 :: steady',
].join('\n');

function e13TurnState(): GameState {
  const st = newGameState();
  st.phase = 'life';
  // R2：卖出的灵草须在册——行囊里本来就有这株灵草（只补 setup，不改断言）。
  // 102：行囊两株——本文件“同轮只结算一次”一测里同一段正文跑两轮、卖两次，
  // 一株会被 102 的防重复出售拦下（同一株不能卖两遍）；两株是两次合法的卖，断言不动。
  st.dash.items = [{ name: '灵草', qty: 2, desc: '山中采的灵草' }];
  // 注册主币（[货币] 声明，不走 E13 结算，照常登记）。
  const p = new BlockParser(newCtx(st));
  p.push('[货币] 下品灵石 :: 本局主币', true);
  p.commitTx();
  return st;
}

interface EngineHandle { engine: Engine; errors: string[]; doneCalls: number; savedRaw: string; }
function makeEngine(): EngineHandle {
  const h: EngineHandle = { engine: null as unknown as Engine, errors: [], doneCalls: 0, savedRaw: '' };
  h.engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { h.errors.push(t); }, onNotice() {},
    onDone(raw, complete, _idx, noteSaved) {
      h.doneCalls++;
      if (complete) { h.savedRaw = raw; noteSaved?.(); }
    },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  h.engine.getWorlds = () => [];
  return h;
}

async function runEngineTurn(state: GameState, text: string, opts: { slotId: string; logicalId?: symbol; ablation?: (typeof ABLATION_PRESETS)['E13']; silent?: boolean; allowRetry?: boolean }, handle = makeEngine()) {
  fetchCalls = 0;
  requestBodies.length = 0;
  requestSystems.length = 0;
  await handle.engine.send(state, text, { slotId: opts.slotId, logicalId: opts.logicalId ?? Symbol(), ablation: opts.ablation, silent: opts.silent, allowRetry: opts.allowRetry });
  return handle;
}

test('078b-3 挂接：E13 开时提示词与结算同走一份配置——系统是 E13 五部分、无工具、[报] 卖出入账', async () => {
  responder = () => sseText(PROSE_E13);
  const st = e13TurnState();
  const r = await runEngineTurn(st, '继续', { slotId: 'e13-on', ablation: ABLATION_PRESETS.E13 });
  expect(r.errors).toEqual([]);
  expect(r.doneCalls).toBe(1);
  expect(fetchCalls).toBe(1);
  expect(requestBodies[0].tools).toBeUndefined();
  expect(requestSystems[0]).toContain('[报]');
  expect(requestSystems[0]).not.toContain('[账]');
  // 结算：卖出 5 下品灵石入账一笔，决定进卷宗大事记，财产维 +1
  expect(st.ledger?.entries.length).toBe(1);
  expect(st.ledger?.entries[0]).toMatchObject({ kind: 'income', amount: 5, currency: '下品灵石', turn: 1 });
  expect(st.ledger?.entries[0]?.at).not.toBe(1);
  expect(Math.abs((st.ledger?.entries[0]?.at ?? 0) - Date.now())).toBeLessThan(60_000);
  expect(st.chronicle['大事记']).toContain('T1·[报] 决定|前往山门');
  expect(st.stats.wealth).toBe(31);
  expect(st.ledger?.checkedFromTurn).toBe(1);
  // 结算块随正文保存（结算块用英文维名：[状] wealth +1）
  expect(r.savedRaw).toContain('[账] income 5 下品灵石');
  expect(st.messages.at(-1)?.content).toContain('[账] income 5 下品灵石');
  expect(st.messages.at(-1)?.content).toContain('[状] wealth +1');
}, 15000);

test('078b-3 挂接：开关关时 0 调用结算器——[报] 行不入账，系统是旧合同', async () => {
  responder = () => sseText(PROSE_E13);
  const st = e13TurnState();
  const r = await runEngineTurn(st, '继续', { slotId: 'e13-off' });
  expect(r.errors).toEqual([]);
  expect(r.doneCalls).toBe(1);
  expect(requestSystems[0]).not.toContain('[报]');
  // 158：旧合同（首轮 OPENING_CONTRACT）的 [账] 行已按需加载，本轮输入“继续”无交易信号所以不含 [账]；
  // “是旧合同”改凭首轮合同自己的标志句断言，不再拿 [账] 当旧合同的代用标记。
  expect(requestSystems[0]).toContain('写本局第 1 章正文');
  // settleTurn 一次没调：ledger 根本没被建出来（newGameState 默认无 ledger）
  expect(st.ledger?.entries.length ?? 0).toBe(0);
  expect(st.ledger?.pending?.length ?? 0).toBe(0);
  expect(st.chronicle['大事记']).toBeUndefined();
  expect(r.savedRaw).not.toContain('[账] income');
}, 15000);

test('078b-3 挂接：同轮只结算一次——同一 logicalId 再跑一轮不重复入账，新 logicalId 正常结算', async () => {
  responder = () => sseText(PROSE_E13);
  const st = e13TurnState();
  // 同一个 Engine 实例（生产 App.vue 也是单例 Engine 长驻）：守卫是按实例记的。
  const h = makeEngine();
  const logicalId = Symbol();
  const first = await runEngineTurn(st, '继续', { slotId: 'e13-once', logicalId, ablation: ABLATION_PRESETS.E13 }, h);
  expect(first.errors).toEqual([]);
  expect(st.ledger?.entries.length).toBe(1);
  // 同一 logicalId 再跑：请求照常发、正文照常出，但结算器不再调、不再入账。
  const second = await runEngineTurn(st, '继续', { slotId: 'e13-once', logicalId, ablation: ABLATION_PRESETS.E13 }, h);
  expect(second.errors).toEqual([]);
  expect(st.ledger?.entries.length).toBe(1);
  expect(st.chronicle['大事记']?.split('\n').filter(l => l.includes('T1·[报]')).length).toBe(1);
  // 新 logicalId：正常结算，第二笔入账。
  const third = await runEngineTurn(st, '继续', { slotId: 'e13-once', logicalId: Symbol(), ablation: ABLATION_PRESETS.E13 }, h);
  expect(third.errors).toEqual([]);
  expect(st.ledger?.entries.length).toBe(2);
}, 30000);

test('078b-3 挂接：沉默轮 [报] 行全作废进待核对，candidate 不写报行事实', async () => {
  responder = () => sseText(PROSE_E13);
  const st = e13TurnState();
  const r = await runEngineTurn(st, '继续', { slotId: 'e13-silent', ablation: ABLATION_PRESETS.E13, silent: true });
  expect(r.errors).toEqual([]);
  expect(st.ledger?.entries.length).toBe(0);
  expect(st.chronicle['大事记']).toBeUndefined();
  const pending = st.ledger?.pending ?? [];
  expect(pending.length).toBeGreaterThan(0);
  expect(pending.some(e => e.reason.includes('沉默输入不许报新行动'))).toBe(true);
  expect(pending.every(e => e.id.startsWith('settle:T1:'))).toBe(true);
}, 15000);

test('078b-3 挂接：缺 [报] 时状态不变，但待核对里有一条“本轮事实未知”', async () => {
  responder = () => sseText(PROSE_E13_NO_REPORT);
  const st = e13TurnState();
  const r = await runEngineTurn(st, '继续', { slotId: 'e13-unknown', ablation: ABLATION_PRESETS.E13 });
  expect(r.errors).toEqual([]);
  expect(st.ledger?.entries.length).toBe(0);
  expect(st.stats).toEqual({ health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 });
  const pending = st.ledger?.pending ?? [];
  expect(pending.some(e => e.id === 'settle:T1:0' && e.reason === '缺少[报]，本轮事实未知')).toBe(true);
  expect(r.savedRaw).toContain('结算：本轮无收支');
}, 15000);

test('078b-3 挂接：待核对落盘后，下一轮（旧路）提示词带回', async () => {
  responder = () => sseText(PROSE_E13_NO_REPORT);
  const st = e13TurnState();
  await runEngineTurn(st, '继续', { slotId: 'e13-pending', ablation: ABLATION_PRESETS.E13 });
  expect(st.ledger?.pending?.length).toBe(1);
  // 下一轮走旧路：requestContext 的 pendingLedger tier 带回这条待核对。
  const ctx = requestContext(st, false, 'A', '继续', '', [], undefined, undefined, undefined, undefined, 'off', undefined, '继续');
  const tier = ctx.tiers.find(t => t.key === 'pendingLedger');
  expect(tier).toBeDefined();
  expect(tier!.lines.some(l => l.includes('settle:T1:0') && l.includes('缺少[报]，本轮事实未知'))).toBe(true);
}, 15000);

test('078b-3 挂接：E13 重试不丢 [报]——首轮失败自动重试时，换走的 BARE 合同换回来，照常结算', async () => {
  // 首轮 fetch 抛错（接口异常）→ 引擎自动重试一次（v1.3.110 兜底，isRetry=true）；
  // 重试走 BARE 覆盖分支，E13 必须把系统换回来，否则 [报] 丢了、结算认不到事实。
  let calls = 0;
  responder = () => {
    calls++;
    if (calls === 1) throw new Error('接口异常');
    return sseText(PROSE_E13);
  };
  const st = e13TurnState();
  const h = makeEngine();
  const r = await runEngineTurn(st, '继续', { slotId: 'e13-retry', logicalId: Symbol(), ablation: ABLATION_PRESETS.E13, allowRetry: true }, h);
  expect(r.errors.length).toBeGreaterThan(0);
  expect(fetchCalls).toBe(2);
  expect(requestSystems.length).toBe(2);
  // 重试那次请求仍是 E13 系统，不是 BARE 合同。
  expect(requestSystems[1]).toContain('[报]');
  expect(requestSystems[1]).not.toContain('只在抵达需要玩家决定的真实分岔点时给 5–7 个方向选项');
  expect(st.ledger?.entries.length).toBe(1);
  // onDone 每轮尝试各调一次：失败那次 complete=false，重试那次 complete=true。
  expect(r.doneCalls).toBe(2);
  expect(r.savedRaw).toContain('[账] income 5 下品灵石');
}, 30000);

test('078b-3 挂接：E13 轮模型写旧块——流式不写状态，结算只认 [报]', async () => {
  responder = () => sseText(PROSE_E13_OLD_BLOCKS);
  const st = e13TurnState();
  const r = await runEngineTurn(st, '继续', { slotId: 'e13-oldblocks', ablation: ABLATION_PRESETS.E13 });
  expect(r.errors).toEqual([]);
  // 旧 [状][账] 没写状态（解析器只渲染）；缺 [报] 记未知。
  expect(st.stats).toEqual({ health: 60, wealth: 30, mood: 60, wisdom: 30, bond: 30 });
  expect(st.ledger?.entries.length).toBe(0);
  expect(st.ledger?.pending?.some(e => e.reason === '缺少[报]，本轮事实未知')).toBe(true);
}, 15000);

/* ================= 5. 回放幂等 ================= */

const TX_FIELDS = [
  'stats', 'lastDeltas', 'decisions', 'dash', 'chronicle', 'chronicleTurns',
  'ended', 'phase', 'cultivation', 'character', 'ledger', 'eventLog', 'gameTime', 'tujian',
] as const;

function txSnapshot(st: GameState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of TX_FIELDS) out[k] = JSON.parse(JSON.stringify((st as unknown as Record<string, unknown>)[k] ?? null));
  return out;
}

/** 按 rebuildFeed 的口径重放全部主持消息（回放 ctx 带消息下标 + 结算块判定）。 */
function replayAll(st: GameState) {
  for (let i = 0; i < st.messages.length; i++) {
    if (st.messages[i].role !== 'assistant') continue;
    new BlockParser(newCtx(st, i, isSettlementMessage(st.messages[i].content))).push(st.messages[i].content, true);
  }
}

test('078b-3 回放：结算块随正文保存后，回放不重复入账、不重复写卷宗', async () => {
  responder = () => sseText(PROSE_E13);
  const st = e13TurnState();
  await runEngineTurn(st, '继续', { slotId: 'e13-replay', ablation: ABLATION_PRESETS.E13 });
  const settled = txSnapshot(st);
  expect(st.ledger?.entries.length).toBe(1);
  const rebuilt = JSON.parse(JSON.stringify(st)) as GameState;
  replayAll(rebuilt);
  expect(txSnapshot(rebuilt)).toEqual(settled);
  replayAll(rebuilt);
  expect(txSnapshot(rebuilt)).toEqual(settled);
  expect(rebuilt.ledger?.entries.length).toBe(1);
  expect(rebuilt.chronicle['大事记']?.split('\n').filter(l => l.includes('T1·[报]')).length).toBe(1);
}, 15000);

test('078b-3 回放：缺 [报] 的 E13 轮回放后状态一致（结算块只渲染）', async () => {
  responder = () => sseText(PROSE_E13_NO_REPORT);
  const st = e13TurnState();
  await runEngineTurn(st, '继续', { slotId: 'e13-replay2', ablation: ABLATION_PRESETS.E13 });
  const settled = txSnapshot(st);
  const rebuilt = JSON.parse(JSON.stringify(st)) as GameState;
  replayAll(rebuilt);
  expect(txSnapshot(rebuilt)).toEqual(settled);
  replayAll(rebuilt);
  expect(txSnapshot(rebuilt)).toEqual(settled);
}, 15000);
