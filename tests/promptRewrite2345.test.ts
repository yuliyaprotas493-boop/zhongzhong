// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.85 的第二到第五步逐句写法在合同与手册里已改成短版措辞或删掉；五步回锚细则只在故事书“世界构建”里，
// 心理分轨只在故事书“正文与人物”里，结算模板只在故事书“结算”里；自检清单与转场四条整段已删。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';

const chapter = (name: keyof typeof STORY_BOOK) => STORY_BOOK[name] ?? '';
const plot = (name: keyof typeof STORY_PLOT) => STORY_PLOT[name] ?? '';

// 第二步：五步回锚只在心里做（短版措辞；细则在故事书“世界构建”）
test('R13：第二步五步回锚只在心里做（旧细则已删，世界构建只剩指回句）', () => {
  expect(CORE_RULES).toContain('只用本轮输入、最近相关原文及实际提供的档案，恢复影响当前行动的最小事实锚');
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('动笔前先在心里做五步回锚（不写出来）');
    expect(text).not.toContain('回锚只在心里做，不输出思考块');
    expect(text).not.toContain('思考块 · 五行锁死');
    expect(text).not.toContain('动笔前只输出下列五行');
    expect(text).not.toContain('不写理由、不排演场景、不推演选项后果、不折算账目、不回查规则清单');
    expect(text).not.toContain('逐条一行，不展开');
    expect(text).not.toContain('不在思考里起草正文');
    expect(text).not.toContain('思考只回答“本章接得上吗、有没有冲突”');
  }
  // 故事书“每轮流程”里回锚只剩一句指针（R13：世界构建不再复制逐轮回锚细则）。
  expect(chapter('每轮流程')).toContain('依核心合同处理输入、授权与必要事实锚，本节不另设一套回锚或逐项检查流程');
  // R13：下句已删且无替代（R13 .md 与 src 里都没有），旧细则作废；世界构建只剩指回核心合同的一句。
  expect(chapter('世界构建')).not.toContain('每项仅一句结论，不写理由，不排演场景/选项后果、不折账、不查规则清单');
  expect(chapter('世界构建')).toContain('授权、限知、既有事实和冲突按核心合同处理；本分支不再复制逐轮回锚与结算流程。');
});

// 三书：故事书“世界构建”有五步细则，情节书“卷宗心法”只剩指回句
test('v1.3.125 短版：第二步三书（世界构建有细则，卷宗心法只剩指回句）', () => {
  expect(chapter('每轮流程')).toContain('依核心合同处理输入、授权与必要事实锚，本节不另设一套回锚或逐项检查流程');
  expect(plot('卷宗心法')).toContain('回锚、限知、据实登记/勘误见①“每轮执行/状态与记忆”、②“每轮执行/档案与记忆”、③“世界构建”；下列为本册卷宗操作。');
  expect(plot('卷宗心法')).toContain('本册不设额外的动笔前回锚；只在①②③所述条件下查询、校正或更新，不增加另一套核验步骤。');
  for (const text of [chapter('世界构建'), plot('卷宗心法')]) {
    expect(text).not.toContain('动笔前先在心里做五步回锚（不写出来）');
    expect(text).not.toContain('动笔前思考只做五步回锚');
    expect(text).not.toContain('思考块 · 五行锁死');
    expect(text).not.toContain('动笔前只输出下列五行');
  }
});

// 第三步：规则检查后置与自检清单已删，只剩“内部思考与自检不输出”
test('v1.3.125 短版：第三步规则检查后置与自检清单已删', () => {
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('规则检查后置');
    expect(text).not.toContain('下列清单不在正文写作当下逐条回查，写完在心里过一遍对照');
    expect(text).not.toContain('正文写完、交稿之前，自己在心里过一遍');
    expect(text).not.toContain('只动问题段落，保留前后衔接');
    expect(text).not.toContain('自检只在心里做，不写进回复；回复只含任务卡、暗线、正文、字数、状态同步');
    expect(text).not.toContain('章后自检流程');
    expect(text).not.toContain('统一放到章后自检');
  }
  // R13：自检只剩合同写法底线的“正文自检（不输出、不另起流程）”。
  // 注：任务书说的“内部思考与自检不输出。”只在 R13 .md 第 628 行，src 里没有，改用 src 合同里实际的这句。
  expect(CORE_RULES).toContain('正文自检（不输出、不另起流程）');
});

// 第四步：结算模板只在故事书“结算”里（短版措辞），合同手册没有旧句
test('v1.3.125 短版：第四步结算模板在故事书结算里', () => {
  const settlement = chapter('结算');
  expect(settlement).toContain('结算遵循 CORE_RULES 的输出协议，不另起一份重复台账模板');
  expect(settlement).toContain('每轮必填字段照协议；余额、物权、人物与关系档案只在新增、变化、交接或当前决定确需核对时更新，不重复抄录稳定状态');
  expect(settlement).toContain('每笔真实交易仍须可追溯，异常标待核；正文不因结算要求复述账目或事实分类');
  expect(settlement).toContain('[险] 仅在核心协议要求且确有真实取舍时结算，使用唯一键值行；风险线索须先出现在可见正文');
  expect(settlement).toContain('长期行动先定目标、投入、联络、停止条件，推进到最近期限/资源耗尽/需决定节点；结算已发生部分，条件变化就停或重组后续');
  expect(settlement).toContain('纠错据证据记纠正及影响，防重复扣/发/推进；不确定处留缺口');
  expect(settlement).toContain('钱、时间、人情、伤势、失误照实记；主角占便宜、欠情、得罪人、错时机等记悬钩册/人物志，按利益逻辑回收，NPC记仇记情、往来兑现');
  expect(settlement).toContain('重要反转应有可指认前因，前证数量由因果决定，不强制定额；巧合（偶遇、故障、救命物）先埋过一次，可制造麻烦，核心矛盾靠人物选择解决');
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('结算填空式落台账');
    expect(text).not.toContain('结算不进创作思考');
    expect(text).not.toContain('不在思考里推演账目平衡或注册必要性');
    expect(text).not.toContain('台账追加完成后再结束本章');
  }
  // 合同里结算的意思还在：先完成本轮有分量的叙事，再按输出合同填必需字段；只登记正文已发生的事（R13 第五步措辞）。
  expect(CORE_RULES).toContain('先完成本轮有分量的叙事，再按输出合同填写每轮必需字段');
  expect(CORE_RULES).toContain('只登记正文已发生的事');
});

// 第五步：心理分轨只在故事书“正文与人物”里（短版措辞），合同手册没有
test('v1.3.125 短版：第五步心理分轨在故事书正文与人物里', () => {
  const prose = chapter('正文与人物');
  expect(prose).toContain('心理与表达随人物和场景选择；关键时刻把其所知、所信、计划或关系史中的真实一项写进判断因果，不用说明性台词代替');
  expect(prose).toContain('正文可以直接进入人物内心，叙述其情感、记忆、判断与思想，也可以借对白、行为、关系反差和生活细节让读者体会；不将可观察言行设为唯一写法');
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('心理描写分轨');
    expect(text).not.toContain('默认轨 · 外化');
    expect(text).not.toContain('独白轨 · 第一人称');
    expect(text).not.toContain('必须带偏见、侥幸、自我欺骗');
    expect(text).not.toContain('不许写成冷静客观的心理分析报告');
    expect(text).not.toContain('混用禁令');
    expect(text).not.toContain('需要长篇心理时独立成段，用第一人称一次写完四层');
  }
  expect(prose).not.toContain('心理描写两条轨');
  expect(prose).not.toContain('不写大段内心独白');
});

// 第一步接口已删（v1.3.110）：企划轮已删，短版手册说“创角后接写第一章，不另开企划轮”
test('v1.3.125 短版：第一步接口已删（创角后接写第一章，不另开企划轮）', () => {
  expect(DIRECTOR_MANUAL).toContain('创角后接写第一章，不另开企划轮');
  expect(DIRECTOR_MANUAL).not.toContain('## 开局：创角定案后直接写第一章');
  expect(DIRECTOR_MANUAL).not.toContain('创角定案后直接写第一章正文，不停、不等拍板');
  expect(DIRECTOR_MANUAL).not.toContain('第一章立开局，写进结算');
  expect(DIRECTOR_MANUAL).not.toContain('第一章启动时只读卷宗与最近原文');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮（v1.3.99 引擎已接入');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮接口（待引擎接入，当前不生效）');
  expect(DIRECTOR_MANUAL).not.toContain('触发时机：创角结束后、第一章正文之前');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮单独计数，与正文轮分开');
  expect(CORE_RULES).not.toContain('企划轮接口');
  expect(CORE_RULES).not.toContain('企划案十一项');
});

// 转场四条已删：R13 合同只剩“无戏手续、重复练习和过场压缩”，手册里转场那句也已删
test('v1.3.125 短版：转场四条已删', () => {
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('转场不是为了把世界观补全、把话说圆，是为了让读者赶紧看到下一个人要干什么');
    expect(text).not.toContain('转场要短四条');
    expect(text).not.toContain('直接转场：一两句话就跳过去，不拖沓');
    expect(text).not.toContain('先写结果，后找补：结局先亮出来，再倒回去写');
    expect(text).not.toContain('物品锚点：同一件东西，不同时候意思不一样');
    expect(text).not.toContain('懒蛋法：直接 --- 跳过，不写也行');
  }
  expect(CORE_RULES).toContain('无戏手续、重复练习和过场压缩');
  expect(DIRECTOR_MANUAL).not.toContain('转场从动作、物件、声音或因果自然带过');
});
