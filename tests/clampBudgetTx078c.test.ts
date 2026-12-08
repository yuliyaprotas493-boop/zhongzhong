// 078c 钳制 + 工具预算 + TX 回归测试（bun:test 风格）
// 覆盖：tj_upsert_state 单次 ±15 钳制（与 [状] 同口径）、engine.ts 执行层工具预算
// （limitedTools 开时读工具满 2 次后 tool_choice 置 none）、流式终态 = 回放重建态
// （快照逐字段比对，含 tujian）与事务回滚重建。
// 回放幂等声明：流式解析写状态、回放只按原文重建界面块；回放不重调工具、不重算
// [状]、不重复入账（账目按操作号去重、货币按已在册跳过），故回放后状态与流式终态一致。
import { expect, test } from 'bun:test';
import { execTool } from '../src/wanshi/core/tools';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { PLOT_SECTIONS } from '../src/wanshi/core/prompt';
import { STORY_SECTIONS } from '../src/wanshi/text/storySections';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* ================= 1. tj_upsert_state 单次 ±15 钳制 ================= */

test('078c 钳制：上跳超 15 钳到上一值 +15，回执写明原值与钳后值', () => {
  const st = newGameState(); // 身体 60
  const r = execTool(st, 'tj_upsert_state', { name: '身体', value: '90' });
  expect(st.stats.health).toBe(75);
  expect(r).toBe('已登记：身体 = 75（上一值 60，要改成 90，单次变化超 ±15，已钳制；修行页五维已更新）');
});

test('078c 钳制：下跳超 15 钳到上一值 -15', () => {
  const st = newGameState();
  const r = execTool(st, 'tj_upsert_state', { name: '身体', value: '20' });
  expect(st.stats.health).toBe(45);
  expect(r).toContain('已钳制');
  expect(r).toContain('要改成 20');
});

test('078c 钳制：边界 15 不动，回执与改前一字相同', () => {
  const st = newGameState();
  const r = execTool(st, 'tj_upsert_state', { name: '身体', value: '75' });
  expect(st.stats.health).toBe(75);
  expect(r).toBe('已登记：身体 = 75（修行页五维已更新）');
});

test('078c 钳制：15 内不动，回执与改前一字相同（回归）', () => {
  const st = newGameState();
  const r = execTool(st, 'tj_upsert_state', { name: '身体', value: '62' });
  expect(st.stats.health).toBe(62);
  expect(r).toBe('已登记：身体 = 62（修行页五维已更新）');
});

test('078c 钳制：0–100 与 ±15 叠加，先钳 0–100 再钳跳变', () => {
  const over = newGameState();
  execTool(over, 'tj_upsert_state', { name: '身体', value: '200' });
  expect(over.stats.health).toBe(75); // 想要 100，跳变 40 → 钳到 75
  const under = newGameState();
  execTool(under, 'tj_upsert_state', { name: '身体', value: '-50' });
  expect(under.stats.health).toBe(45); // 想要 0，跳变 -60 → 钳到 45
});

test('078c 钳制：非五维登记不受影响（回归）', () => {
  const st = newGameState();
  const r = execTool(st, 'tj_upsert_state', { name: '境界', value: '筑基·中期' });
  expect(r).toBe('已登记：境界 = 筑基·中期（修行页已更新）');
  expect(st.cultivation?.realm).toBe('筑基');
  expect(st.cultivation?.realmTier).toBe('中期');
});

/* ================= 2. 执行层工具预算 ================= */

/* —— mock fetch：记下每次请求的 tool_choice —— */
const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText(PROSE);
let fetchCalls = 0;
const requestBodies: Record<string, unknown>[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init: { body?: unknown }) => {
  fetchCalls++;
  try { requestBodies.push(JSON.parse(String(init?.body ?? '{}'))); } catch { requestBodies.push({}); }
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

async function runTurn(state: GameState, text: string, opts: { slotId: string; limitedTools?: boolean }) {
  const errors: string[] = [];
  let doneCalls = 0;
  state.phase = 'life';
  const engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCalls++;
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
  }, { budgetConfig: LOOSE });
  engine.getWorlds = () => [];
  fetchCalls = 0;
  requestBodies.length = 0;
  await engine.send(state, text, { slotId: opts.slotId, logicalId: Symbol(), limitedTools: opts.limitedTools });
  return { errors, doneCalls };
}

test('078c 预算：limitedTools 开时，第 3 次调用前 tool_choice 已是 none', async () => {
  // 第 1 圈读 read_story，第 2 圈读 read_plot（累计 2 次），第 3 圈必须无工具续写正文。
  let round = 0;
  responder = () => {
    round++;
    if (round === 1) return sseToolCalls([{ name: 'read_story', args: { section: STORY_SECTIONS[0] } }]);
    if (round === 2) return sseToolCalls([{ name: 'read_plot', args: { section: PLOT_SECTIONS[0] } }]);
    return sseText(PROSE);
  };
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'budget-078c', limitedTools: true });
  expect(r.errors).toEqual([]);
  expect(fetchCalls).toBe(3);
  expect(requestBodies[0].tool_choice).toBe('auto');
  expect(requestBodies[1].tool_choice).toBe('auto');
  expect(requestBodies[2].tool_choice).toBe('none');
  expect(r.doneCalls).toBe(1);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
}, 15000);

test('078c 预算：limitedTools 关时，3 圈 tool_choice 全是 auto（默认行为不变）', async () => {
  let round = 0;
  responder = () => {
    round++;
    if (round === 1) return sseToolCalls([{ name: 'read_story', args: { section: STORY_SECTIONS[0] } }]);
    if (round === 2) return sseToolCalls([{ name: 'read_plot', args: { section: PLOT_SECTIONS[0] } }]);
    return sseText(PROSE);
  };
  const st = newGameState();
  const r = await runTurn(st, '继续', { slotId: 'budget-078c-off' });
  expect(r.errors).toEqual([]);
  expect(fetchCalls).toBe(3);
  expect(requestBodies.map(b => b.tool_choice)).toEqual(['auto', 'auto', 'auto']);
  expect(r.doneCalls).toBe(1);
  expect(st.messages.length).toBe(2);
}, 15000);

/* ================= 3. TX：流式终态 = 回放重建态 ================= */

// parser.ts TX_FIELDS 原样照抄（078 在此补了 tujian）：快照逐字段比对就按这 14 个字段。
const TX_FIELDS = [
  'stats', 'lastDeltas', 'decisions', 'dash', 'chronicle', 'chronicleTurns',
  'ended', 'phase', 'cultivation', 'character', 'ledger', 'eventLog', 'gameTime', 'tujian',
] as const;

function txSnapshot(st: GameState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of TX_FIELDS) out[k] = JSON.parse(JSON.stringify((st as unknown as Record<string, unknown>)[k] ?? null));
  return out;
}

const TURN0 = '[货币] 下品灵石 :: 本局主币\n[状] 身体+2\n[账] 收 5 :: 工钱\n[卷宗] 大事记 :: 初入山门，拜入青松院';
const TURN1 = '山风吹过，沈衡握紧了盐册。\n[状] 身体+3 财产-2\n[账] 收 3 :: 卖药\n[卷宗] 大事记 :: 得止血丹三枚\n[货币] 上品灵石 :: 高阶货币，可兑一百下品灵石\n[选] 继续赶路 :: 往灯城去 :: steady';

/** 含图鉴条目、五维、账目、卷宗、事件的基础局：先流式结算第 0 轮，再记一条事件。 */
function baseState(): GameState {
  const st = newGameState();
  st.phase = 'life';
  st.messages.push({ role: 'user', content: '继续' });
  const p0 = new BlockParser(newCtx(st));
  p0.push(TURN0, true);
  st.messages.push({ role: 'assistant', content: TURN0 });
  p0.commitTx();
  appendEvent(st, { kind: 'relief', summary: '王管事赠止血丹', turn: 0, source: 'ai', entities: ['王管事'], importance: 2 });
  return st;
}

function cloneState(st: GameState): GameState {
  return JSON.parse(JSON.stringify(st)) as GameState;
}

/** 按 rebuildFeed 的口径重放全部主持消息（回放 ctx 带消息下标）。 */
function replayAll(st: GameState) {
  for (let i = 0; i < st.messages.length; i++) {
    if (st.messages[i].role !== 'assistant') continue;
    new BlockParser(newCtx(st, i)).push(st.messages[i].content, true);
  }
}

test('078c TX：流式终态 = 回放重建态，快照逐字段一致（含 tujian）', () => {
  // 流式路径：第 1 轮走 BlockParser 流式解析 + commitTx。
  const streamed = cloneState(baseState());
  streamed.messages.push({ role: 'user', content: '继续' });
  const p1 = new BlockParser(newCtx(streamed));
  p1.push(TURN1, true);
  streamed.messages.push({ role: 'assistant', content: TURN1 });
  p1.commitTx();
  const settled = txSnapshot(streamed);
  // 流式终态本身：五维已结算、账已入、图鉴两枚货币都在。
  expect(streamed.stats).toEqual({ health: 65, wealth: 28, mood: 60, wisdom: 30, bond: 30 });
  expect(streamed.tujian?.entries['下品灵石']).toBeDefined();
  expect(streamed.tujian?.entries['上品灵石']).toBeDefined();
  expect(streamed.ledger?.entries.length).toBe(2);
  expect(streamed.chronicle['大事记']).toBe('得止血丹三枚');

  // 回放路径：在流式终态上按 rebuildFeed 口径重放全部主持消息，重放两次也不变。
  const rebuilt = cloneState(streamed);
  replayAll(rebuilt);
  expect(txSnapshot(rebuilt)).toEqual(settled);
  replayAll(rebuilt);
  expect(txSnapshot(rebuilt)).toEqual(settled);
  // 重建后 tujian 条目仍在。
  expect(rebuilt.tujian?.entries['下品灵石']).toBeDefined();
  expect(rebuilt.tujian?.entries['上品灵石']).toBeDefined();
  expect(rebuilt.tujian?.entries['上品灵石']?.desc).toBe('高阶货币，可兑一百下品灵石');
});

test('078c TX：回滚重建——流式解析后 rollbackTx，状态逐字段回到轮前（含 tujian）', () => {
  const st = cloneState(baseState());
  const before = txSnapshot(st);
  st.messages.push({ role: 'user', content: '继续' });
  const p = new BlockParser(newCtx(st));
  p.push(TURN1, true); // 流式解析：[状] 改五维、[账] 入账、[货币] 新注册上品灵石
  expect(st.stats.health).toBe(65);
  expect(st.tujian?.entries['上品灵石']).toBeDefined();
  p.rollbackTx();
  expect(txSnapshot(st)).toEqual(before);
  expect(st.tujian?.entries['上品灵石']).toBeUndefined();
  expect(st.tujian?.entries['下品灵石']).toBeDefined();
});
