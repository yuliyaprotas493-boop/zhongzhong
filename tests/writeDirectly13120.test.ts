// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.120 “只想本轮这一个场景”那句逐字写法四处全删；意思只留在故事书“世界构建”里
// （短版措辞“现编现写，只想眼前场景；不提前算整章债、钩子、选项、下一轮、人物小传、线索链、五维/适配表/主债结构/大纲”）。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

const TEXTS: Array<[string, string]> = [
  ['coreRules', CORE_RULES],
  ['directorManual', DIRECTOR_MANUAL],
  ['storyBook', Object.values(STORY_BOOK).join('\n')],
  ['plotBook', Object.values(STORY_PLOT).join('\n')],
];

// 0. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.132');
});

test('v1.3.125 短版：只想本轮只在故事书世界构建里（短版措辞）', () => {
  expect(STORY_BOOK['世界构建'] ?? '').toContain('每次只补眼前所需');
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('只想本轮这一个场景');
  }
});

test('v1.3.125 短版：提前想的逐项砍掉那句已删，意思在世界构建里', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('不许想下一轮，不许列人物小传，不许排线索链，不许先算五维');
  }
  expect(STORY_BOOK['世界构建'] ?? '').toContain('新地点或势力只补当前场景所需设定');
});

test('v1.3.125 短版：现编现立、写出来再进台账那句已删，意思在世界构建里', () => {
  for (const [name, text] of TEXTS) {
    expect(text, name).not.toContain('人物、线索、数字在写正文的时候现编现立，写出来再进台账');
    expect(text, name).not.toContain('先把这轮的正文写出来，别的以后再说');
  }
  expect(STORY_BOOK['世界构建'] ?? '').toContain('创作写真实行动及后果，记录只收录已发生事实');
});
