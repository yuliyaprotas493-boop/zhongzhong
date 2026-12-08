// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.109 的思考块取消逐句写法在合同与手册里已改成短版措辞；五步回锚的细则只留在故事书“世界构建”里，
// 情节书“卷宗心法”只剩指回句；组件书“输出协议”那句还在。
// R13：五步回锚细则已删且无替代（“每项仅一句结论……”“回锚完立即写正文……”在 R13 .md 与 src 里都没有）；
// 合同改叫“静默回锚”，故事书“世界构建”只剩指回核心合同的一句，不再复制细则。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test} from 'bun:test';
import { CORE_RULES} from '../src/wanshi/text/coreRules';
import { STORY_BOOK} from '../src/wanshi/text/storyBook';
import { STORY_PLOT} from '../src/wanshi/text/plotBook';
import { DIRECTOR_MANUAL} from '../src/wanshi/text/directorManual';
import { COMPONENTS_BOOK} from '../src/wanshi/text/componentsBook';

const chapter = (name: keyof typeof STORY_BOOK) => STORY_BOOK[name]?? '';
const plot = (name: keyof typeof STORY_PLOT) => STORY_PLOT[name]?? '';
const components = (name: keyof typeof COMPONENTS_BOOK) => COMPONENTS_BOOK[name]?? '';

// 五步回锚只在心里做：合同与手册是短版措辞，细则只在故事书“世界构建”里
test('R13：五步回锚只在心里做（合同静默回锚短版措辞，故事书不再复制细则）', () => {
// 合同：静默回锚简短核对已知结论，不排演未来，不输出思考块。
expect(CORE_RULES).not.toContain('1. **静默回锚**：简短核对已知结论——关键人物的欲望、缺陷、声音、视角、当前心事与关系');
expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
expect(CORE_RULES).not.toContain('动笔前先在心里做五步回锚（不写出来）');
expect(CORE_RULES).not.toContain('1. 契约：主角欲望 / 缺陷 / 语言指纹 / 视角 / 声音，本章有无偏离');
expect(CORE_RULES).not.toContain('回锚只在心里做，不输出思考块；想完直接写正文');
// 手册：回锚是连续性保障，只核对已知事实和当前约束，不为人物预设固定情绪转折，不提前决定玩家行动或后续剧情，不输出思考过程。
// R13：手册这句已删，合同静默回锚是“只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块”。
expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
expect(DIRECTOR_MANUAL).not.toContain('动笔前先在心里做五步回锚（不写出来）');
// 故事书“每轮流程”里回锚只剩一句指针（R13：世界构建不再复制逐轮回锚细则，见“本分支不再复制逐轮回锚与结算流程”）。
const world = chapter('每轮流程');
expect(world).toContain('依核心合同处理输入、授权与必要事实锚，本节不另设一套回锚或逐项检查流程');
// R13：逐句细则已删且无替代——“每项仅一句结论……”“只保持落点、状态、动机连贯”在 R13 .md 与 src 里都没有，旧细则作废。
expect(world).not.toContain('每项仅一句结论，不写理由，不排演场景/选项后果、不折账、不查规则清单');
expect(world).not.toContain('只保持落点、状态、动机连贯');
// R13 新措辞：世界构建只剩指回核心合同的一句，不再复制逐轮回锚细则。
expect(chapter('世界构建')).toContain('授权、限知、既有事实和冲突按核心合同处理；本分支不再复制逐轮回锚与结算流程。');
// 两处都没有旧的“思考块 · 五行锁死”写法。
for (const text of [CORE_RULES, DIRECTOR_MANUAL, world]) {
expect(text).not.toContain('思考块 · 五行锁死');
expect(text).not.toContain('动笔前只输出下列五行');
expect(text).not.toContain('思考块不设第六行');
}
});

// 三书：故事书“世界构建”有五步细则，情节书“卷宗心法”只剩指回句，组件书“输出协议”那句还在
test('v1.3.125 短版：三书回锚（世界构建有细则，卷宗心法只剩指回句）', () => {
expect(chapter('每轮流程')).toContain('依核心合同处理输入、授权与必要事实锚，本节不另设一套回锚或逐项检查流程');
expect(plot('卷宗心法')).toContain('回锚、限知、据实登记/勘误见①“每轮执行/状态与记忆”、②“每轮执行/档案与记忆”、③“世界构建”；下列为本册卷宗操作。');
expect(plot('卷宗心法')).not.toContain('动笔前先在心里做五步回锚（不写出来）');
expect(plot('卷宗心法')).not.toContain('回锚只在心里做，不输出思考块；想完直接写正文');
expect(components('输出协议')).toContain('思考块已取消：五步回锚只在心里做，不输出 `> 思考` 行');
expect(components('输出协议')).not.toContain('思考块 · 五行锁死');
});

// [险]裁决在结算步：合同是短版措辞，故事书“结算”有细则，手册里没有
test('v1.3.125 短版：[险]裁决在结算步（合同短版措辞，结算有细则，手册无）', () => {
expect(CORE_RULES).toContain('`[险]` 仅在真实风险或取舍确需结算时输出一次，且仅用键值行：`danger=ordinary|grave|lethal retreat=open|closed|prepared leverage=...`。');
expect(CORE_RULES).not.toContain('[险]裁决也在结算步填空，不放在思考环节');
expect(CORE_RULES).not.toContain('判定一次填完，不在思考里辩论等级，不循环权衡');
expect(chapter('结算')).toContain('[险] 仅在核心协议要求且确有真实取舍时结算，使用唯一键值行；风险线索须先出现在可见正文。');
expect(DIRECTOR_MANUAL).not.toContain('[险]裁决也在结算步填空，不放在思考环节');
expect(DIRECTOR_MANUAL).not.toContain('danger：ordinary');
});

// 账目结算模板填空：故事书“结算”有“账目填空，不折算收支、不算余额平衡”，合同手册没有旧句
test('v1.3.125 短版：账目结算（结算有填空句，合同手册无旧句）', () => {
expect(chapter('结算')).toContain('结算遵循 CORE_RULES 的输出协议，不另起一份重复台账模板');
expect(CORE_RULES).not.toContain('账目结算按模板填空：五维、钱物收支、图鉴、关系变动逐项填写');
expect(CORE_RULES).not.toContain('思考里不做收支折算、不算余额平衡、不权衡注册必要性');
expect(DIRECTOR_MANUAL).not.toContain('账目结算按模板填空');
});

// R13：回锚出口旧句“回锚完立即写正文……”已删且无替代；世界构建只剩指回核心合同的一句。
test('R13：回锚出口旧句已删（世界构建不再复制逐轮回锚流程）', () => {
expect(chapter('世界构建')).not.toContain('回锚完立即写正文；不循环裁决/核规/推账，未写正文视作流程中断并回查卡点');
expect(chapter('世界构建')).toContain('授权、限知、既有事实和冲突按核心合同处理；本分支不再复制逐轮回锚与结算流程。');
expect(CORE_RULES).not.toContain('回锚结束即进入正文');
expect(CORE_RULES).not.toContain('内部裁决、规则核对、账目推演不得在动笔前循环多圈');
expect(CORE_RULES).not.toContain('未产出正文的轮次视为流程中断，需回查卡在哪个内部环节');
expect(DIRECTOR_MANUAL).not.toContain('回锚结束即进入正文');
expect(plot('卷宗心法')).not.toContain('回锚结束即进入正文');
expect(plot('卷宗心法')).not.toContain('五步回锚结束即进入正文');
});

// 旧句已不在：v1.3.85 的逐条展开写法与旧禁令句式全清掉，不许两套并存
test('旧句已不在：逐条展开与旧禁令句式全清', () => {
for (const text of [CORE_RULES, chapter('世界构建'), plot('卷宗心法'), DIRECTOR_MANUAL, components('输出协议')]) {
expect(text).not.toContain('逐条一行，不展开');
expect(text).not.toContain('不在思考里起草正文');
expect(text).not.toContain('思考只回答“本章接得上吗、有没有冲突”');
expect(text).not.toContain('不预演本章情节走向');
}
});
