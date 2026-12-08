// v1.3.130 绽 2026-12-06 16:38 四决定：选项机制 + 修仙主线 + 开局回答 + 三层加载。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { BARE_RETRY_CONTRACT, OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';
import { getGenre } from '../src/wanshi/text/genres';
import { OPENING_MODULE } from '../src/wanshi/text/openingBook';
import { bookIndexLines, matchScenarioSections, scenarioTierLines, type ScenarioSignals } from '../src/wanshi/core/scenarioInjection';
import { requestContext } from '../src/wanshi/core/prompt';
import { getTurnTools, directToolScopes, READ_TOOL_NAMES } from '../src/wanshi/core/tools';
import { Engine } from '../src/wanshi/core/engine';
import { listSkillSummaries } from '../src/wanshi/core/kernel/skills';
import { checkDirectorCompliance } from '../src/wanshi/core/directorCompliance';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

const PRINCIPLE = [
  '正文是一部正在连载的长篇小说。玩家输入决定故事走向，不是正文提纲；主持须把授权行动写成小说，而非逐条复述指令、交接任务、介绍人物属性或记录操作。',
  '优先写透本轮最值得读的部分，不为赶结算或凑选项提前结束；无戏过程简写',
];

function sig(over: Partial<ScenarioSignals> = {}): ScenarioSignals {
  return {
    phase: 'life', lifeRounds: 3, chapterRemaining: 1200, hasHooks: false,
    focusText: '', outlineText: '',
    ...over,
  };
}

function optionsStatus(raw: string) {
  const context = newCtx({ ...newGameState(), phase: 'life' });
  new BlockParser(context).push(raw, true);
  return checkDirectorCompliance({ raw, narrative: readNarrativeBlocks(raw), blocks: context.blocks, roundKind: 'prose' })
    .find(result => result.id === 'options');
}

function choices(count: number) {
  return Array.from({ length: count }, (_, index) => ' [选] 方向' + (index + 1) + ' :: 代价 :: steady').join('\n');
}

// —— 01 选项：取消每轮固定 5–7 个，真实分岔点才给 ——
test('01 合同选项节：只在真实分岔点给 5–7 个方向，禁止擅自替玩家作重大决定', () => {
  expect(CORE_RULES).toContain('只在剧情抵达需要玩家决定的真实分岔点时');
  expect(CORE_RULES).toContain('若合理方向不足，不得为满足数量而编造选项');
  expect(CORE_RULES).toContain('禁止擅自替玩家作出重大决定');
  expect(CORE_RULES).toContain('没有重大决定需要交还时，允许自然收束或提供继续入口');
  expect(CORE_RULES).not.toContain('每轮 `[选]` 给 **5–7 个**');
  expect(CORE_RULES).toContain('除真正终局外，仅在真实分岔点交还玩家决定');
});

test('01 极简合同：选项句已改，不再每轮固定 5 个方向', () => {
  for (const contract of [OPENING_CONTRACT, BARE_RETRY_CONTRACT]) {
    expect(contract).toContain('仅真实分岔，5–7个方向并留自由输入；按需');
    expect(contract).not.toContain('再给 5 个方向选项');
  }
});

test('01 合规检查：0 个方向通过，3 个方向通过，8 个方向失败', () => {
  expect(optionsStatus('沈青把药匣递了出去。')).toMatchObject({
    status: 'passed', reason: '本轮没有需要玩家决定的真实分岔点，未给方向选项',
  });
  expect(optionsStatus('沈青把药匣递了出去。\n' + choices(3)).status).toBe('passed');
  expect(optionsStatus('沈青把药匣递了出去。\n' + choices(8))).toMatchObject({
    status: 'failed', reason: '解析到 8 个方向，要求至多 7 个（不含自由输入）',
  });
});

// —— 02 修仙主线：取消逐章考核 ——
test('02 仙侠规则：修仙是长期主线，不再要求每章有进展', () => {
  const rules = getGenre('xianxia').rules;
  expect(rules).toContain('不预设角色必以修炼或治理为主线');
  expect(rules).toContain('不要求每章获得修为、资源或能力进展');
  expect(rules).toContain('不套固定失去、背叛、断念或顿悟流程');
  expect(rules).not.toContain('每章都要有修仙的进展');
});

// —— 03 开局回答：R13 整体改写开局模块，当轮算账硬要求已删 ——
test('03 开局模块：当轮算账那条已删，悬念可跨轮保留', () => {
  expect(OPENING_MODULE).not.toContain('当轮就要给一个能算账的回答');
  expect(OPENING_MODULE).not.toContain('现在报不出数');
  expect(OPENING_MODULE).toContain('可答之事按人物所知、现实条件、意愿和因果处理');
  expect(OPENING_MODULE).toContain('未知可暂存，但不可为悬念藏起当前理解必需信息');
  expect(OPENING_MODULE).toContain('不强制首段危机、限字数钩子、玩家当场提问或章末悬崖');
});

// —— 04 L0：R13 总则原文改成长文案（玩家授权决定行动边界……），逐字进两份极简合同 ——
test('04 L0：两份极简合同各含总则原文（R13 长文案），v1.3.129 压缩意译句已删', () => {
  // R13 单模式：双模式句（“正文按当前明示模式创作……”）已随小说模式删除而作废；总则首句回到 L0 原文第一句。
  expect(CORE_RULES).toContain(PRINCIPLE[0]);
  for (const sentence of PRINCIPLE.slice(1)) {
    expect(CORE_RULES).toContain(sentence);
  }
  // R13 L0 长文案里的三句 distinctive 短语，两份极简合同逐字含。
  const L0_R13 = [
    '玩家授权决定行动边界；主持写人物驱动、因果连贯的互动长篇，而非任务回执。',
    '章末随本章新行动、后果或自然收束落点，不让同一旧问题循环充当钩子。',
    '只删解释回声，保留人物行动、对白、阻碍、取舍、线索、因果和后果。',
  ];
  for (const sentence of L0_R13) {
    expect(OPENING_CONTRACT).toContain(sentence);
    expect(BARE_RETRY_CONTRACT).toContain(sentence);
  }
  const compressed = '正文是连载长篇小说，不是任务记录：把授权行动写成小说，写人物在乎什么、怎么理解眼前的人与事；重要主戏写透，不为赶结算提前结束；文学性优先于推进效率。';
  expect(OPENING_CONTRACT).not.toContain(compressed);
  expect(BARE_RETRY_CONTRACT).not.toContain(compressed);
});

// —— 04 L1：12 类情境匹配（轻量关键词，不发模型请求） ——
test('04 L1：创角与开局规则按阶段判', () => {
  expect(matchScenarioSections(sig({ phase: 'character' }))).toEqual([{ book: '故事书', chapter: '开局与创角' }]);
  expect(matchScenarioSections(sig({ lifeRounds: 0 }))).toEqual([{ book: '故事书', chapter: '世界构建' }]);
});

test('04 L1：战斗突破 / 心理与关系 / 重大冲突按关键词判', () => {
  expect(matchScenarioSections(sig({ focusText: '张飞决定闭关突破' }))).toEqual([{ book: '情节书', chapter: '战斗与善后' }]);
  expect(matchScenarioSections(sig({ focusText: '张飞的心事一直放不下' }))).toEqual([{ book: '故事书', chapter: '正文与人物' }]);
  expect(matchScenarioSections(sig({ focusText: '两人就此决裂' }))).toEqual([
    { book: '情节书', chapter: '意外剧情' }, { book: '情节书', chapter: '钩子埋用收' },
  ]);
});

test('04 L1：章节收束按章余量判，连续性检查按悬钩册判', () => {
  expect(matchScenarioSections(sig({ chapterRemaining: 100 }))).toEqual([
    { book: '情节书', chapter: '比重回看' }, { book: '情节书', chapter: '阶段大纲' },
  ]);
  expect(matchScenarioSections(sig({ chapterRemaining: 1500 }))).toEqual([]);
  expect(matchScenarioSections(sig({ hasHooks: true }))).toEqual([{ book: '情节书', chapter: '卷宗心法' }]);
});

test('04 L1：每轮至多注入 2 个章节', () => {
  const many = matchScenarioSections(sig({
    focusText: '张飞闭关突破，心事重重，又遇见一个新人，还要跟贺四谈判，谋划布局',
    hasHooks: true, chapterRemaining: 50,
  }));
  expect(many.length).toBeLessThanOrEqual(2);
});

test('04 L1：tier 行首行带【书·章】标记，内容是该章原文', () => {
  const lines = scenarioTierLines(sig({ focusText: '张飞的心事一直放不下' }));
  expect(lines[0].startsWith('【故事书·正文与人物】')).toBe(true);
  expect(lines.join('\n')).toContain('以长篇通俗小说而非行动记录的方式写人');
});

// —— 04 L2：精简目录常驻（题材感知） ——
test('04 L2：仙侠索引含三书 + 世界逻辑书 + 读法；非仙侠不列故事书/情节书', () => {
  const xianxia = bookIndexLines(true).join('\n');
  expect(xianxia).toContain('故事书（15 章）');
  expect(xianxia).toContain('情节书（17 章）');
  expect(xianxia).toContain('组件书（4 章）');
  expect(xianxia).toContain('世界逻辑书（16 章）');
  expect(xianxia).toContain('read_story');
  const other = bookIndexLines(false).join('\n');
  expect(other).not.toContain('故事书');
  expect(other).not.toContain('情节书');
  expect(other).toContain('组件书');
  expect(other).toContain('read_components');
});

// —— 04 组装：requestContext 里 L1 在第一位、L2 在 required ——
test('04 组装：仙侠有工具轮含情境 tier 与目录索引，非仙侠轮情境 tier 为空', () => {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.chronicle = { '适配表': '张飞，外门杂役。', '悬钩册': '二叔的灵石去向未明。' };
  st.messages = [
    { role: 'user', content: '{"当前阶段":"人生","玩家输入":"张飞进山门"}' },
    { role: 'assistant', content: '张飞进了山门。\n[选] 往前走 :: 先办正事 :: steady' },
  ];
  const toolNames = new Set(['tool_search']);
  const context = requestContext(st, false, 'A', '张飞的心事一直放不下', '张飞进了山门。', [], { player: '张飞的心事一直放不下', selectedTitles: [], previousAssistant: '张飞进了山门。' }, toolNames, directToolScopes('xianxia', 'life'), listSkillSummaries());
  expect(context.required.bookIndex).toContain('故事书（15 章）');
  const scenario = context.tiers.find(tier => tier.key === 'scenario');
  expect(scenario).toBeDefined();
  // v1.3.131：文风范例 tier 排第一（五段顺序第 03 段），情境 tier 排第二。
  expect(context.tiers[0].key).toBe('style');
  expect(context.tiers[1].key).toBe('scenario');
  expect(scenario!.lines.join('\n')).toContain('【故事书·正文与人物】');

  const wuxia = newGameState('wuxia');
  wuxia.phase = 'life';
  const contextWuxia = requestContext(wuxia, false, 'A', '张飞的心事一直放不下', '', [], { player: '张飞的心事', selectedTitles: [], previousAssistant: '' }, toolNames, directToolScopes('wuxia', 'life'), listSkillSummaries());
  expect(contextWuxia.tiers.find(tier => tier.key === 'scenario')!.lines).toEqual([]);
  expect(contextWuxia.required.bookIndex).not.toContain('故事书');
});

// —— 04 读工具 schema：首轮即提供完整 schema（题材过滤仍生效） ——
test('04 读工具：仙侠首轮含 5 个读工具，非仙侠不含 read_story/read_plot', () => {
  const noop = () => {};
  const engine = new Engine({ onDelta: noop, onThinkToken: noop, onStatus: noop, onThinking: noop, onClearThinking: noop, onPhase: noop, onError: noop, onNotice: noop, onDone: noop });
  const seeded = (engine as unknown as { loadedToolNames: Set<string> }).loadedToolNames;
  for (const name of ['read_story', 'read_plot', 'read_components', 'read_world_logic', 'read_skill']) {
    expect(seeded.has(name)).toBe(true);
  }
  const xianxiaNames = getTurnTools(new Set(READ_TOOL_NAMES), 'xianxia', 'life').names;
  for (const name of ['read_story', 'read_plot', 'read_components', 'read_world_logic', 'read_skill']) {
    expect(xianxiaNames.has(name)).toBe(true);
  }
  const wuxiaNames = getTurnTools(new Set(READ_TOOL_NAMES), 'wuxia', 'life').names;
  expect(wuxiaNames.has('read_story')).toBe(false);
  expect(wuxiaNames.has('read_plot')).toBe(false);
  expect(wuxiaNames.has('read_components')).toBe(true);
  expect(wuxiaNames.has('read_world_logic')).toBe(true);
  expect(wuxiaNames.has('read_skill')).toBe(true);
});
