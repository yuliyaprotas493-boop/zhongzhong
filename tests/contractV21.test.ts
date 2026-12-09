// 通用导演合同 v2.2（v1.3.48）：每轮发给模型的那份（9129 字）；v2.0.1 是参考手册，按需查。
import { expect, test } from 'bun:test';
import { CORE_PROMPT } from '../src/wanshi/text/corePrompt';
import { CORE_RULES, CORE_RULES_VERSION } from '../src/wanshi/text/coreRules';
import { TRANSACTION_RULES } from '../src/wanshi/text/transactionRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { COMPONENTS_BOOK } from '../src/wanshi/text/componentsBook';
import { FALLBACK_PROMPT, fallbackPromptFor } from '../src/wanshi/text/fallbackPrompt';
import { booksFor, buildToolInstructions, requestContext } from '../src/wanshi/core/prompt';
import { directToolScopes, execTool, getTools, searchTools } from '../src/wanshi/core/tools';
import { chapterSize, readChapters } from '../src/wanshi/core/chapters';
import { newCtx, parseLine } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';

test('v1.3.125 短版：合同版本仍 2.2.1，旧逐句写法已删，禁词口径仍在', () => {
  expect(CORE_RULES_VERSION).toBe('2.2.1');
  // 短版新措辞还在：底牌三条、账目异常只标待核、摘要字段固定、[境] 格式、行动来自欲望、感情、信念、习惯、缺陷、所知与处境。
  expect(CORE_RULES).toContain('底牌不得无意外泄');
  // 154：“账目异常只标待核”在钱物条里，已随交易记账规则抽到 TRANSACTION_RULES，按需加载。
  expect(TRANSACTION_RULES).toContain('账目异常只标待核');
  expect(CORE_RULES).toContain('摘要字段固定');
  expect(CORE_RULES).toContain('[境] 阶位·阶段 :: 年岁/状态/突破');
  expect(CORE_RULES).toContain('行动来自其欲望、感情、信念、习惯、缺陷、所知与处境');
  expect(CORE_RULES).toContain('[摘要] 决定 ::');
  // 旧逐句写法已不在。
  for (const phrase of [
    '导演合同正文（每轮必守）',
    '藏牌另有三条',
    '效果（带数字）',
    '使用条件',
    '主营方向',
    '账目异常只提示',
    '摘要四项',
    '人物有自己的日子',
    '拍卖竞价的细则不在常驻里',
    '你不是在聊天，你在主持一个有账本、有记忆、有后果的世界。',
    '动笔前先在心里做五步回锚',
    '景别三法',
    '张力升高的信号',
    '钩子还可用',
    '情节形状按需用一个',
    '三个深分支胜过十二个薄分支',
    '三重标注',
    '有没有 AI 腔',
    '正式人物心里再记七笔',
    '代价累加成人格',
  ]) {
    expect(CORE_RULES).not.toContain(phrase);
  }
  expect(CORE_RULES).not.toContain('功效、品阶、来源、代价');
  expect(CORE_RULES).not.toContain('通用货币不入册');
  expect(CORE_RULES).not.toContain('自由修仙导演合同');
  expect(CORE_RULES).not.toContain('灵石');
  expect(CORE_RULES).not.toContain('NPC');
  expect(CORE_RULES).not.toContain('第 0 节');
  expect(CORE_RULES).not.toContain('张力 0 到 100');
  expect(CORE_RULES).not.toContain('工作单');
  expect(CORE_RULES).not.toContain('锁选项');
  expect(CORE_RULES).not.toContain('lorebook');
  expect(CORE_RULES).not.toContain('inspire 工具');
  // v1.3.65：inspire 不在合同里，只在紧凑清单里列名与权限范围。
  expect(buildToolInstructions(new Set(['tool_search']), directToolScopes('xianxia', 'character'))).toContain('inspire');
  // CORE_PROMPT 没动：第一部分与债拆分还在。
  expect(CORE_PROMPT).toContain('开局可从真实存在的资源缺口、身份/关系摩擦、债务/承诺、稀缺条件或正在发生的具体事情进入');
  expect(CORE_PROMPT).toContain('[本局持续压力/主债] | 真实存在的压力或目标；若有债务，记债权人、原因、证据、期限与后果；无债可写“无”');
});

test('第一部分题材适配表在宪法里：开局现填，写进 [卷宗] 适配表，例子不许照抄', () => {
  expect(CORE_PROMPT).toContain('第一部分：题材适配表');
  expect(CORE_PROMPT).toContain('[卷宗] 适配表');
  expect(CORE_PROMPT).toContain('表里例子不许照抄');
  expect(CORE_PROMPT).toContain('导演合同参考手册');
  expect(CORE_PROMPT).not.toContain('退婚');
});

test('v1.3.125 短版：非修仙题材也用统一合同（短版章节名，括注以外无修仙词）', () => {
  const st = newGameState('wuxia');
  // 154：[货币] 声明行在 [账] 格式行里，已随交易记账规则按需加载；focus 带交易信号才出现。
  const ctx = requestContext(st, false, 'A', '买一把剑', '', []);
  // 162：中间 1/3 已换 v3，“## 一、优先级与授权边界”被 v3 的“## 08 优先级与授权”替换。
  expect(ctx.required.contract).toContain('## 08 优先级与授权');
  expect(ctx.required.contract).toContain('## 二、每轮执行');
  expect(ctx.required.contract).toContain('[货币] 名字 :: 汇率与说明');
  const stripped = ctx.required.contract.replace(/（修仙局[^）]*）/g, '');
  expect(stripped).not.toMatch(/自由修仙导演合同|起始灵石|境界战力|测灵台/);
});

test('适配表已填就每轮注入，没填就不注入', () => {
  const table = '| [题材] | 武侠 |';
  const filled = newGameState('wuxia');
  filled.chronicle = { '适配表': table };
  const withTable = requestContext(filled, false, 'A', '', '', []);
  expect(withTable.required.adaptation).toContain('# 第一部分：题材适配表');
  expect(withTable.required.adaptation).toContain(table);
  const empty = newGameState('wuxia');
  expect(requestContext(empty, false, 'A', '', '', []).required.adaptation).toBe('');
});

test('[卷宗] 适配表写入卷宗：任意册名都收，不用白名单', () => {
  const st = newGameState('wuxia');
  const ctx = newCtx(st);
  parseLine('[卷宗] 适配表 :: | [题材] | 武侠 |', ctx);
  expect(st.chronicle['适配表']).toContain('| [题材] | 武侠 |');
});

test('无工具降级提示词按题材取：非修仙不含测灵台与灵根卡，修仙原样', () => {
  // R18 的 §7 与 §13 开头四段不同，因此不要求严格相等。
  expect(fallbackPromptFor(true)).toContain('终稿时间线' + FALLBACK_PROMPT.split('终稿时间线')[1]);
  const nonXianxia = fallbackPromptFor(false);
  expect(nonXianxia).toContain('第一部分');
  expect(nonXianxia).not.toContain('导演合同正文');
  // 合同里的修仙专属写法只留在“（修仙局：……）”括注里，括注以外不许出现
  expect(nonXianxia.replace(/（修仙局[^）]*）/g, '')).not.toMatch(/测灵台|灵根卡|自由修仙/);
});

test('[摘要] 块不显示、不入状态：解析器直接吞掉', () => {
  const st = newGameState('wuxia');
  const ctx = newCtx(st);
  parseLine('[摘要] 决定 :: 去山门 | 承诺 :: 三日后还药 | 钩子 :: 无 | 变化 :: 张飞好感上升', ctx);
  expect(ctx.blocks.length).toBe(0);
  expect(st.historySummaries).toBeUndefined();
});

test('[境] 通用于所有题材：武侠写阶位也入档', () => {
  const st = newGameState('wuxia');
  const ctx = newCtx(st);
  parseLine('[境] 掌门·初期 :: 年岁25', ctx);
  expect(st.cultivation?.realm).toBe('掌门');
  expect(st.cultivation?.realmTier).toBe('初期');
  expect(ctx.registration?.cultivation.join(' ')).toContain('掌门·初期');
});

test('章节长度读表：填 1500 就按 1500 分章，没填、填错、越界都回 2000', () => {
  const table = (text: string) => {
    const st = newGameState('wuxia');
    st.phase = 'life';
    st.chronicle = { '适配表': text };
    st.messages = [
      { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由行动', 玩家输入: 'x' }) },
      { role: 'assistant', content: '山'.repeat(3200) },
    ];
    return st;
  };
  expect(chapterSize(table('| [章节长度] | 1500 字 |'))).toBe(1500);
  expect(readChapters(table('| [章节长度] | 1500 字 |')).chapters.length).toBe(3);
  expect(chapterSize(table('| [章节长度] | 3000 字 |'))).toBe(3000);
  expect(readChapters(table('| [题材] | 武侠 |')).chapters.length).toBe(2);
  expect(chapterSize(table('| [章节长度] | 短篇 |'))).toBe(2000);
  expect(chapterSize(table('| [章节长度] | 50 字 |'))).toBe(2000);
});

test('v1.3.129 手册统一成绽第五份：组件书手册项 = 模式入口块 + DIRECTOR_MANUAL 全文（2026-12-07 绽改）', () => {
  // R13 单模式：小说模式已删，“模式入口”块随之作废；组件书手册项 = 开头说明段 + DIRECTOR_MANUAL 全文
  expect(COMPONENTS_BOOK['导演合同参考手册']).not.toContain('### 模式入口与权限');
  expect(COMPONENTS_BOOK['导演合同参考手册']).toContain('本册是专题与界面组件补充，不另起一套写前核验或叙事节拍。');
  expect(COMPONENTS_BOOK['导演合同参考手册'].endsWith(DIRECTOR_MANUAL)).toBe(true);
  expect(COMPONENTS_BOOK['导演合同参考手册']).toContain('优先级、写作授权及资料核验依 CORE_RULES；本手册补充导演职责和专题规则。');
  expect(COMPONENTS_BOOK['导演合同参考手册']).toContain('人物的所求、所爱、所怕、所信与处境决定言行');
  // 仙侠局经 read_components 读到组件书这份
  expect(booksFor('xianxia').read_components?.['导演合同参考手册']).toContain('人物的所求、所爱、所怕、所信与处境决定言行');
  // DIRECTOR_MANUAL 本身已是绽第五份的手册全文
  expect(DIRECTOR_MANUAL).not.toContain('v2.0.1');
  expect(DIRECTOR_MANUAL).toContain('摘要记忆按上述四项');
  expect(DIRECTOR_MANUAL).not.toContain('先调对应章节（取名／诗／态度对照／争抢与结盟／拍卖与竞价）');
  expect(DIRECTOR_MANUAL).not.toContain('不另调未附的章节');
  expect(Object.keys(booksFor('wuxia').read_components ?? {})).toEqual(['导演合同参考手册']);
  // v1.3.65：direct 工具须搜后加载；先搜 read_components，再进请求。
  const loaded = new Set<string>();
  expect(searchTools('read_components', loaded, 'wuxia')).toContain('read_components');
  const tools = getTools(loaded, 'wuxia');
  const readComponents = tools.find(t => t.function.name === 'read_components');
  expect(readComponents).toBeDefined();
  expect(readComponents!.function.parameters.properties.section.enum).toEqual(['导演合同参考手册']);
  const st = newGameState('wuxia');
  expect(execTool(st, 'read_components', { section: '导演合同参考手册' })).toContain('摘要记忆按上述四项');
  expect(execTool(st, 'read_components', { section: '输出协议' })).toMatch(/章节不存在/);
});
