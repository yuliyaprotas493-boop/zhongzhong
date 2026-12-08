// v1.3.122：创角轮模板打架两处修死。
// 绽 2026-12-06 01:52 在主对话贴了一轮卡死的创角轮思考：她填完表交上来
// （张飞、男、17、家传刀法），模型要出确认，结果一个字没写就到顶了。
// 思考里卡在格式上，两处：
// ① [摘要] 决定打架：模板写 [摘要] 决定 :: 无，通用规则写“决定：玩家当时选的那句话原样”，
//    模型来回纠结、数了一遍字数才定下来跟模板写“无”，光这一处就磨了半天。
// ② 天赋选项要现编：模板要 [单选] 天赋六项，模型现场编铁骨、神力、神行、心定……，
//    编到第四个就断了。这是 12 月 5 号第 10 轮的老毛病：创角轮格式规矩最多，
//    合同通用条和创角专条顶着，模型逐条对规矩、不敢下笔；v1.3.103 的模板没彻底修好，
//    模板自己里面就有打架的。
// 改法：① [摘要] 决定创角轮写死一律“无”，一句话定死，别让模型自己选；
// ② 天赋六项模板里直接给死（仙侠：悟性 / 根骨 / 神识 / 气运 / 膂力 / 心性），
//    且 [单选] 字段只出题材 fields 里有的——天赋只是仙侠字段，武侠没有，
//    武侠出 [单选] 已有身手，其他题材按 fields 出，fields 里没有的字段不出现、不现编。
// 创角轮只出确认，别让它再现场发明东西。模板只在 coreRules 与 directorManual 两处，
// storyBook / plotBook 里没有创角轮固定模板，不用改。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

const TEXTS: Array<[string, string]> = [
  ['coreRules', CORE_RULES],
  ['directorManual', DIRECTOR_MANUAL],
];

// 0. 版本号是 1.3.122
test('版本号是 1.3.122（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

test('v1.3.125 短版：创角轮模板整段已删，[摘要] 决定创角例外不在了', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('创角轮决定一律写「无」：填表不是选方向，通用规则里「决定写玩家原句」那条创角轮不适用，不用纠结');
  }
  // 通用规则还在：[摘要] 决定写玩家原句，无项写“无”。
  expect(CORE_RULES).toContain('[摘要] 决定 :: 玩家选择原句（超200字截断加…）');
  expect(DIRECTOR_MANUAL).toContain('摘要记忆按上述四项');
});

test('v1.3.125 短版：天赋六项模板已删（天赋字段本身还在仙侠 fields 里）', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('[单选] 天赋（六项固定：悟性 / 根骨 / 神识 / 气运 / 膂力 / 心性）');
  }
});

test('v1.3.125 短版：[单选] 只出 fields 里有的那句已删（行为在代码里，不在合同文字里）', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('只出题材 fields 里有的');
    expect(text, name).not.toContain('武侠出 [单选] 已有身手');
    expect(text, name).not.toContain('fields 里没有的字段不出现、不现编');
  }
  // 手册创角段还在：只展示本题材规定的字段，不自造字段。
  expect(DIRECTOR_MANUAL).toContain('只展示本题材规定的字段，不自造字段');
});

test('旧的无条件“[单选] 天赋 :: 至少 6 项”已不在模板里', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('[单选] 天赋 :: 至少 6 项');
  }
});
