import { expect, test} from 'bun:test';
import { requestContext} from '../src/wanshi/core/prompt';
import { budgetRequest, REQUEST_TEXT_LIMIT} from '../src/wanshi/core/requestBudget';
import { newGameState} from '../src/wanshi/types';
import { STORY_BOOK} from '../src/wanshi/text/storyBook';
import { STORY_SECTIONS} from '../src/wanshi/text/storySections';

// v1.3.14 中等档：拍卖行细则移出常驻合同，进 story 书「拍卖与竞价」按需查阅；
// 常驻只留一行指针，设定卡原文跟着细则一起进了章节，不再每轮常驻。
// v1.3.125 绽的短版：指针改成通用的“按需查对应章节”，细则措辞按她的新版改。
test('拍卖行细则按需查阅：指针每轮常驻，细则在 story 书章节里，设定照常注入', () => {
for (const phase of ['character', 'life'] as const) {
for (const full of [false, true]) {
for (const workflow of ['A', 'B'] as const) {
const state = {...newGameState(), phase};
const context = requestContext(state, full, workflow, '继续', '', []);
const build = (content: string, tiers = context.tiers) =>
budgetRequest({}, {...context, tiers}, [{ role: 'user', content}], []);
const requiredOnly = build('', []);
const limited = build('字'.repeat(REQUEST_TEXT_LIMIT - requiredOnly.total.chars - 12));
expect(limited.rejected.proseReminder).toEqual(['大胆写，写具体。']);
for (const { systemText} of [build('继续'), limited]) {
expect(systemText).toContain('按需查对应章节');
expect(systemText).not.toContain('拍品登台先报计价单位、底价与最低加价');
expect(systemText).not.toContain('大城拍卖行：由大商盟开设');
}
}
}
}
expect(STORY_SECTIONS).toContain('拍卖与竞价');
const chapter = STORY_BOOK['拍卖与竞价']?? '';
expect(chapter).toContain('已有坊市、商盟、店铺沿用登记正名');
expect(chapter).toContain('登台报计价单位、底价、最低加价');
expect(chapter).toContain('落槌写得主/成交价，一次交割');
expect(chapter).toContain('大城拍卖行由大商盟开设');
});
