// v1.3.134 E8–E12 对照实验（绽 2026-12-06 21:34 定）。
// E8 = E0 仅取消 [计]；E9 = E7 取消 [计] + 弱化章节细纲；E10 = E0 仅取消工具供给；
// E11 = E7 恢复有限工具调用；E12 = E7 + 结构化事实卡。
import { expect, test } from 'bun:test';
import { ABLATION_DEFAULT, ABLATION_PRESETS, coreRulesFor } from '../src/wanshi/core/ablation';
import { BARE_RETRY_CONTRACT, minimalContractFor, OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';
import { buildMinimalSystem, E9_WEAK_OUTLINE_LINE } from '../src/wanshi/core/minimalPrompt';
import { buildFactCards } from '../src/wanshi/core/factCards';
import { getReadOnlyTools, READ_TOOL_NAMES } from '../src/wanshi/core/tools';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

const E0 = ABLATION_PRESETS.E0;
const E8 = ABLATION_PRESETS.E8;
const E9 = ABLATION_PRESETS.E9;
const E10 = ABLATION_PRESETS.E10;
const E11 = ABLATION_PRESETS.E11;
const E12 = ABLATION_PRESETS.E12;

// —— 预设形状：E8–E12 各只动自己那一项；生产默认 [计] 仍开、工具仍给 ——
test('预设：E8–E12 各只动自己那一项；生产默认 [计] 仍开、工具仍给', () => {
  expect(E8).toEqual({ ...E0, planLines: false });
  expect(E9).toEqual({ ...E0, factAnchor: true, minimal: true, planLines: false, weakOutline: true });
  expect(E10).toEqual({ ...E0, noTools: true });
  expect(E11).toEqual({ ...E0, factAnchor: true, minimal: true, limitedTools: true });
  expect(E12).toEqual({ ...E0, factAnchor: true, minimal: true, factCards: true });
  expect(ABLATION_DEFAULT.planLines).toBe(true);
  expect(ABLATION_DEFAULT.noTools).toBe(false);
  expect(ABLATION_DEFAULT.limitedTools).toBe(false);
  expect(ABLATION_DEFAULT.factCards).toBe(false);
  expect(ABLATION_DEFAULT.weakOutline).toBe(false);
});

// —— E8：合同里不再要求写 [计] ——
test('E8：coreRules 不再要求四行 [计]；E0 照旧', () => {
  const e8 = coreRulesFor(E8);
  expect(e8).not.toContain('四行计划');
  expect(e8).not.toContain('[计] 经营');
  expect(e8).toContain('不写计划');
  expect(e8).not.toContain('通常顺序：四行');
  const e0 = coreRulesFor(E0);
  expect(e0).toContain('四行计划');
  expect(e0).toContain('[计] 经营／篇幅／人物／主角所知');
  expect(e0).toContain('通常顺序：四行 `[计]`');
});

test('E8：两份极简合同的 [计] 格式行删掉；E0 照旧', () => {
  for (const kind of ['opening', 'retry'] as const) {
    expect(minimalContractFor(kind, E8)).not.toContain('[计] 经营 :: 本轮叙事重心');
    expect(minimalContractFor(kind, E0)).toContain('[计] 经营 :: 本轮叙事重心');
  }
  expect(OPENING_CONTRACT).toContain('[计] 经营');
  expect(BARE_RETRY_CONTRACT).toContain('[计] 经营');
});

// —— E9/E12：极简提示词 ——
function fixtureState() {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.character = { 姓名: '张飞', 性别: '男', 灵根: '火灵根', 天赋: '过目不忘', 出身: '凡俗入道', 底牌: '陨落天骄' };
  st.openingDraws = ['陨落天骄'];
  st.identityDraw = '外门杂役';
  st.chronicle = {
    '世界账': '山门：宗门山门，进内门十块灵石。坊市：山下坊市，贺四的铺子收灵药。',
    '大事记': '第1章：张飞奉二叔之命带包裹进山门，身上三块灵石。',
    '悬钩册': '二叔的灵石去向未明；老赵会不会帮张飞带信。',
    '章节索引': '第 1 章《山门问价》',
  };
  return st;
}

test('E9：极简提示词加弱化细纲行；E7 没有', () => {
  const st = fixtureState();
  expect(buildMinimalSystem(st, [], '进山门', E9)).toContain(E9_WEAK_OUTLINE_LINE);
  expect(buildMinimalSystem(st, [], '进山门', ABLATION_PRESETS.E7)).not.toContain(E9_WEAK_OUTLINE_LINE);
});

test('E12：极简提示词加结构化事实卡；E7 没有', () => {
  const st = fixtureState();
  const e12 = buildMinimalSystem(st, [], '进山门', E12);
  expect(e12).toContain('# 结构化事实卡');
  expect(e12).toContain('陨落天骄');
  expect(e12).toContain('外门杂役');
  expect(e12).toContain('二叔的灵石去向未明');
  expect(buildMinimalSystem(st, [], '进山门', ABLATION_PRESETS.E7)).not.toContain('# 结构化事实卡');
});

test('E12 事实卡：只列已存事实，不编；空档不写人', () => {
  const st = fixtureState();
  const cards = buildFactCards(st);
  expect(cards).toContain('[人物] 张飞，男，火灵根，过目不忘，凡俗入道；抽定身份：外门杂役；底牌：陨落天骄');
  expect(cards).toContain('[世界] 山门：宗门山门，进内门十块灵石。坊市：山下坊市，贺四的铺子收灵药。');
  expect(cards).toContain('[近况] 未了的事：二叔的灵石去向未明；老赵会不会帮张飞带信');
  expect(cards).not.toContain('老赵（'); // 行囊/图鉴没登记的人不进关系行
  const bare = newGameState('xianxia');
  bare.phase = 'life';
  const bareCards = buildFactCards(bare);
  expect(bareCards).toContain('[人物] 未知');
  expect(bareCards).not.toContain('张飞');
});

// —— E11：只给读工具 ——
test('E11：读工具只有 5 个，不含 tool_search', () => {
  const { tools, names } = getReadOnlyTools('xianxia', 'life');
  expect([...names].sort()).toEqual([...READ_TOOL_NAMES].sort());
  expect(names.has('tool_search')).toBe(false);
  expect(tools.length).toBe(5);
});

// —— 解析器兜底：裸计划标签行并进计划块，不漏进正文 ——
function parseBlocks(content: string) {
  const st = newGameState('xianxia');
  st.phase = 'life';
  const ctx = newCtx(st);
  const p = new BlockParser(ctx);
  p.push(content, true);
  return ctx.blocks ?? [];
}

function proseText(blocks: ReturnType<typeof parseBlocks>): string {
  return blocks.filter(b => b.type === 'prose').map(b => (b as { text: string }).text).join('\n');
}

test('解析器：[计] 首行 + 三行裸标签 → 计划块 4 行，正文干净', () => {
  const blocks = parseBlocks('[计] 经营 :: 送包裹进山门\n篇幅：山门展开，坊市略写\n人物：老赵话少手稳\n主角所知：只知道三块灵石\n张飞提着包裹站在石阶下。\n');
  const plan = blocks.find(b => b.type === 'plan');
  expect(plan).toBeDefined();
  expect((plan as { lines: string[] }).lines.length).toBe(4);
  const prose = proseText(blocks);
  expect(prose).toContain('张飞提着包裹站在石阶下。');
  expect(prose).not.toContain('篇幅');
  expect(prose).not.toContain('主角所知');
});

test('解析器：正文出现后的同形行不动（仍是正文）', () => {
  const blocks = parseBlocks('张飞提着包裹站在石阶下。\n人物：老赵还在扫地。\n');
  expect(blocks.some(b => b.type === 'plan')).toBe(false);
  expect(proseText(blocks)).toContain('人物：老赵还在扫地。');
});

test('解析器：[计] 四行旧写法照旧解析（兼容）', () => {
  const blocks = parseBlocks('[计] 经营 :: 送包裹\n[计] 篇幅 :: 山门展开\n[计] 人物 :: 老赵\n[计] 主角所知 :: 三块灵石\n张飞提着包裹站在石阶下。\n');
  const plan = blocks.find(b => b.type === 'plan');
  expect((plan as { lines: string[] }).lines.length).toBe(4);
});
