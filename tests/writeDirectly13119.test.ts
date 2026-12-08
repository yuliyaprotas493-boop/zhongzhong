// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.119 “现编现写，不提前想细”那句逐字写法在合同与手册里已删；意思只留在故事书“世界构建”里
// （短版措辞“现编现写，只想眼前场景”），情节书“卷宗心法”只剩指回句。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

// 0. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

test('v1.3.125 短版：现编现写只在故事书世界构建里（短版措辞）', () => {
  // 故事书“世界构建”里还在：现编现写，只想眼前场景；不提前算整章债、钩子、选项……
  expect(STORY_BOOK['世界构建'] ?? '').toContain('创作写真实行动及后果，记录只收录已发生事实');
  // 情节书“卷宗心法”只剩指回句标题。
  expect(STORY_PLOT['卷宗心法'] ?? '').toContain('回锚、限知、据实登记/勘误见①“每轮执行/状态与记忆”');
  // 合同与手册里没有“现编现写”四个字；旧逐句写法四处全不在。
  expect(CORE_RULES).not.toContain('现编现写');
  expect(DIRECTOR_MANUAL).not.toContain('现编现写');
  for (const text of [
    CORE_RULES,
    DIRECTOR_MANUAL,
    Object.values(STORY_BOOK).join('\n'),
    Object.values(STORY_PLOT).join('\n'),
  ]) {
    expect(text).not.toContain('现编现写，不提前想细');
    expect(text).not.toContain('先写正文，结算按写出来的正文填，选项按写出来的处境给，都不提前算');
  }
  // 意思在合同与手册里还在：不排演未来 / 不提前决定后续剧情。
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
});
