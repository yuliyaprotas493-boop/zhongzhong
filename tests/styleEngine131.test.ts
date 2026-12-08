// v1.3.131 文风示范引擎：绽 2026-12-06 16:44 定——程序架构归我，文风范例由她创作和审核；不再重写核心合同。
// 2026-12-06 纠正：上个任务给的三篇示范（陈平、许怀安、陆远）只是格式示例，不是库内容，已全部撤掉；
// 库里只放绽一篇一篇亲自写好发来的范例。第一批五篇定稿（绽 17:37 口径）：STYLE_01 · 人心有私、
// STYLE_02 · 各有所图、STYLE_04 · 故人来、STYLE_05 · 一身胆气、STYLE_06 · 众生相；原文件在 work/style-samples/ 下，
// 此处一字不改。STYLE_03 旧版不进库，修订版以后再说，缺的那一篇不许自己编、也不许拿示范充数。
// 注入模型时只保留小说正文，不附带 .md 里的创作要点与绽的说明（要点只存文件里做记录，绝不进提示词）。
import { expect, test } from 'bun:test';
import { STYLE_BOOK } from '../src/wanshi/text/styleBook';
import { buildStylePrompt, buildStyleTier, rankStyleSamples, selectStyleSamples } from '../src/wanshi/core/styleEngine';
import { accountPromptRequest, buildNamedSections, requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest } from '../src/wanshi/core/requestBudget';
import { newGameState } from '../src/wanshi/types';

function lifeState(focus: string) {
  const st = newGameState();
  st.genre = 'xianxia';
  st.phase = 'life';
  st.chronicle = { '适配表': '世界：仙侠。主角张飞，外门杂役。' };
  st.messages = [
    { role: 'user', content: JSON.stringify({ 玩家输入: '进山门', 当前阶段: '人生 · 自由行动' }) },
    { role: 'assistant', content: '张飞站在山门前，心里盘算着三块灵石够不够。\n[选] 进山 :: 往里走 :: steady' },
  ];
  return { st, focus };
}


// —— 文风库：只有绽发来的 STYLE_01，一字不改 ——
test('文风库：第一批五篇定稿（绽 17:37 口径），ID/类别/标签按绽给的来，正文与原文件逐字一致', () => {
  expect(STYLE_BOOK).toHaveLength(5);
  expect(STYLE_BOOK.map(s => s.id)).toEqual(['psychology_01', 'strategy_01', 'human_world_01', 'battle_01', 'ensemble_01']);
  expect(STYLE_BOOK.map(s => s.category)).toEqual(['人物心理', '谋略博弈', '人情世故', '战斗高潮', '群像叙事']);
  const [one, two, four, five, six] = STYLE_BOOK;
  expect(one.tags).toEqual(['亲情', '兄弟', '争执', '利益冲突', '信任动摇', '内心挣扎', '委屈', '愧疚']);
  expect(two.tags).toEqual(['谈判', '利益交换', '试探', '人情世故', '家族', '父子']);
  expect(four.tags).toEqual(['仙凡之别', '故友', '身份变化', '尊卑', '人情世故']);
  expect(five.tags).toEqual(['强敌压迫', '绝境反击', '以弱胜强', '生死决断', '实力差距']);
  expect(six.tags).toEqual(['宗门议事', '多方立场', '利益分配', '阶层差异', '群像']);
  expect(one.text.startsWith('陆衡回到家中，已经是九月初六了。')).toBe(true);
  expect(one.text.endsWith('「嫂子，妞儿的病可好全了？」')).toBe(true);
  expect(one.text).toContain('亲兄弟之间，许多事情便是如此。受过的恩情是真的，眼下的委屈也是真的。');
  expect(one.text).toContain('他竟很少再想起，大哥当年也是想读书的。');
  expect(one.text.length).toBe(1111);
  expect(two.text.startsWith('沈良此次下山，本是为了求取一株百年黄精。')).toBe(true);
  expect(two.text.endsWith('只是当年的何家，没有人为他另寻一条路。')).toBe(true);
  expect(two.text).toContain('「一百二十块灵石，少一块也不行。」');
  expect(two.text).toContain('「修仙有什么好的？」');
  expect(two.text.length).toBe(1329);
  expect(four.text.startsWith('许青回乡的第三日，县令亲自登门拜访。')).toBe(true);
  expect(four.text.endsWith('至少今日这顿酒，两人喝得还算尽兴。')).toBe(true);
  expect(four.text).toContain('「小人见过许仙师。」');
  expect(four.text).toContain('直到许青离去，他也没有再喊过一声阿青。');
  expect(four.text.length).toBe(1659);
  expect(five.text.startsWith('林照已经记不清自己中了几剑。')).toBe(true);
  expect(five.text.endsWith('今日这一剑，他记下了。')).toBe(true);
  expect(five.text).toContain('「赤火珠？！你疯了！」');
  expect(five.text.length).toBe(1918);
  expect(six.text.startsWith('青河宗的金丹老祖坐化了。')).toBe(true);
  expect(six.text.endsWith('而这天下，从来不是只有大人物才有自己的难处。')).toBe(true);
  expect(six.text).toContain('少了两块。');
  expect(six.text.length).toBe(2274);
  const all = STYLE_BOOK.map(s => s.text).join('\n');
  expect(all).not.toMatch(/张飞|周仲坤|陈平|许怀安/);
  // 创作要点只存 .md 文件里做记录，绝不进库、不进提示词
  expect(all).not.toMatch(/创作要点|谋略写到深处|分析报告/);
});

// —— 匹配：标签计数，不发模型请求 ——
test('匹配：亲情/兄弟/争执/愧疚命中 STYLE_01，谈判/利益交换/试探命中 STYLE_02', () => {
  expect(rankStyleSamples('张飞怀疑二叔，心里愧疚')[0].sample.id).toBe('psychology_01');
  expect(rankStyleSamples('兄弟争执，为利益冲突信任动摇')[0].sample.id).toBe('psychology_01');
  expect(rankStyleSamples('亲情兄弟争执利益冲突信任动摇内心挣扎委屈愧疚')[0].score).toBe(8);
  expect(rankStyleSamples('贺四谈判，利益交换试探')[0].sample.id).toBe('strategy_01');
  expect(rankStyleSamples('谈判利益交换试探人情世故家族父子')[0].score).toBe(6);
  expect(rankStyleSamples('故友重逢，仙凡之别，身份变化尊卑')[0].sample.id).toBe('human_world_01');
  expect(rankStyleSamples('仙凡之别故友身份变化尊卑人情世故')[0].score).toBe(5);
  expect(rankStyleSamples('强敌压迫，绝境反击，以弱胜强')[0].sample.id).toBe('battle_01');
  expect(rankStyleSamples('宗门议事，多方立场，利益分配，阶层差异，群像')[0].sample.id).toBe('ensemble_01');
});

test('匹配：默认一篇；复杂场景（两类标签各 ≥2 命中）最多两篇', () => {
  expect(selectStyleSamples('怀疑愧疚')).toHaveLength(1);
  expect(selectStyleSamples('怀疑愧疚', 'single')).toHaveLength(1);
  // 两类各 ≥2 命中才升到两篇（同分按库内顺序）
  expect(selectStyleSamples('亲情愧疚，谈判试探', 'auto').map(s => s.id)).toEqual(['psychology_01', 'strategy_01']);
  expect(selectStyleSamples('亲情愧疚，谈判试探', 'single').map(s => s.id)).toEqual(['psychology_01']);
  expect(selectStyleSamples('亲情愧疚，谈判试探', 'double').map(s => s.id)).toEqual(['psychology_01', 'strategy_01']);
  // 第二篇只有 1 个命中时不升到两篇
  expect(selectStyleSamples('谈判试探，亲情', 'auto').map(s => s.id)).toEqual(['strategy_01']);
  // 三类各 ≥2 命中时仍最多两篇，同分按库内顺序
  expect(selectStyleSamples('亲情愧疚，谈判试探，仙凡之别故友', 'auto').map(s => s.id)).toEqual(['psychology_01', 'strategy_01']);
  expect(selectStyleSamples('仙凡之别故友身份变化', 'double').map(s => s.id)).toEqual(['human_world_01']);
});

test('匹配：无命中用库里第一篇通用范例；off 不注入', () => {
  expect(selectStyleSamples('今天天气不错').map(s => s.id)).toEqual(['psychology_01']);
  expect(selectStyleSamples('怀疑愧疚', 'off')).toEqual([]);
  expect(buildStylePrompt('今天天气不错')).toContain('陆衡回到家中，已经是九月初六了。');
  expect(buildStylePrompt('谈判试探')).toContain('沈良此次下山，本是为了求取一株百年黄精。');
});

test('范例文本：明确隔离——不属于当前世界/人物/剧情，只学写法，不借姓名事件设定', () => {
  const text = buildStylePrompt('怀疑愧疚');
  expect(text).toContain('以下为独立创作范例，不属于当前世界、人物或剧情。');
  expect(text).toContain('不得照搬其姓名、事件、设定、台词或情节。');
  expect(text).toContain('参考结束。依据当前真实剧情独立创作。');
});

// —— 注入：五段顺序第 03 段，首轮/普通轮/重试轮同一入口 ——
test('注入：style tier 在 tiers 首位（required 合同与世界档案之后、情境资料之前），max 4000', () => {
  // v1.3.132：默认 off，注入机制的用例显式传 'auto'
  const { st, focus } = lifeState('张飞怀疑二叔偷了灵石，心里愧疚');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'auto');
  expect(context.tiers[0].key).toBe('style');
  expect(context.tiers[0].max).toBe(4000);
  expect(context.tiers[1].key).toBe('scenario');
  expect(context.styleDebug.sampleIds).toEqual(['psychology_01']);
  expect(context.styleDebug.chars).toBe(1223);
  const names = buildNamedSections(context.required as Record<string, string>, context.tiers).map(s => s.name);
  expect(names.indexOf('style')).toBeGreaterThan(names.indexOf('contract'));
  expect(names.indexOf('style')).toBeLessThan(names.indexOf('scenario'));
  expect(names.indexOf('style')).toBeLessThan(names.indexOf('chronicle'));
});

test('注入：v1.3.132 默认关闭（不传 styleMode 即 off）；创角轮不注范例（填表不是写小说）；off 模式不注', () => {
  const { st: defSt, focus: defFocus } = lifeState('怀疑愧疚');
  const def = requestContext(defSt, false, 'A', defFocus, '', []);
  expect(def.tiers[0].lines).toEqual([]);
  expect(def.styleDebug).toEqual({ sampleIds: [], chars: 0 });
  const creating = newGameState();
  creating.genre = 'xianxia';
  creating.phase = 'character';
  const created = requestContext(creating, false, 'A', '创角', '', []);
  expect(created.tiers[0].key).toBe('style');
  expect(created.tiers[0].lines).toEqual([]);
  expect(created.styleDebug).toEqual({ sampleIds: [], chars: 0 });
  const { st, focus } = lifeState('怀疑愧疚');
  const off = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'off');
  expect(off.tiers[0].lines).toEqual([]);
  expect(off.styleDebug).toEqual({ sampleIds: [], chars: 0 });
});

test('注入：同一 focus 两次组装，范例相同（重试沿用相同范例）', () => {
  const { st, focus } = lifeState('兄弟争执，利益冲突，信任动摇');
  const first = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'auto');
  const second = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'auto');
  expect(first.styleDebug).toEqual(second.styleDebug);
  expect(first.tiers[0].lines).toEqual(second.tiers[0].lines);
});

// —— 不进存档：范例只在 system 里，不进消息历史 ——
test('隔离：范例进 system，不进存档消息；组装后存档里没有范例人名', () => {
  const { st, focus } = lifeState('张飞怀疑二叔，心里愧疚');
  const context = requestContext(st, false, 'A', focus, '', [], undefined, undefined, undefined, undefined, 'auto');
  const history = st.messages.map(m => ({ role: m.role, content: m.content }));
  const assembled = budgetRequest({ model: 'm', stream: false }, context, history, [], 50000);
  const system = assembled.body.messages[0].content as string;
  expect(system).toContain('# 动态文风范例');
  expect(system).toContain('陆衡回到家中，已经是九月初六了。');
  const rest = assembled.body.messages.slice(1).map(m => String((m as { content?: unknown }).content ?? '')).join('\n');
  expect(rest).not.toContain('陆衡');
  expect(rest).not.toContain('陆丰');
  expect(rest).not.toContain('妞儿');
  expect(rest).not.toContain('沈良');
  expect(rest).not.toContain('何文远');
  expect(rest).not.toContain('许青');
  expect(rest).not.toContain('孙茂');
  expect(rest).not.toContain('林照');
  expect(rest).not.toContain('顾玄明');
  expect(JSON.stringify(st)).not.toContain('陆衡');
  expect(JSON.stringify(st)).not.toContain('沈良');
  expect(JSON.stringify(st)).not.toContain('许青');
  expect(JSON.stringify(st)).not.toContain('林照');
});

// —— 调试信息：范例 ID、注入字符数、生成路径、最终提示词体积 ——
test('调试信息：accountPromptRequest 报告里有 style（范例 ID、字符数、路径），totalChars 是最终提示词体积', () => {
  const { st, focus } = lifeState('怀疑愧疚');
  requestContext(st, false, 'A', focus, '', []);
  const text = 'x'.repeat(100);
  const report = accountPromptRequest(text, { style: 'style-text' }, {}, { sampleIds: ['psychology_01'], chars: 1223, path: 'normal' });
  expect(report?.style).toEqual({ sampleIds: ['psychology_01'], chars: 1223, path: 'normal' });
  expect(report?.totalChars).toBe(100);
  const noStyle = accountPromptRequest(text, {}, {});
  expect(noStyle?.style).toBeUndefined();
});
