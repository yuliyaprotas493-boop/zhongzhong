// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.69 新增的写作手艺与 v1.3.75 插件优化第一批的逐句写法，在故事书/合同/手册里已改成短版措辞或删掉；
// 情节书（STORY_PLOT）里 B/C 组大部分还在（反派账本、合理失败、欲望换挡、跃迁四件事）。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';

const chapter = (name: keyof typeof STORY_BOOK) => STORY_BOOK[name] ?? '';
const plot = (name: keyof typeof STORY_PLOT) => STORY_PLOT[name] ?? '';

// 剧情规则书：v1.3.69 的逐句写法已改成短版措辞，意思还在
test('v1.3.125 短版：剧情规则书写作手艺（短版措辞）', () => {
  // 每轮流程：五步回锚细则还在，措辞是“动笔前做五步回锚（世界构建项），只在心里想结论”。
  expect(chapter('每轮流程')).toContain('依核心合同处理输入、授权与必要事实锚，本节不另设一套回锚或逐项检查流程');
  expect(chapter('世界构建')).not.toContain('动笔前先在心里做五步回锚（不写出来）');
  // 开局与创角：开篇千字办三件事 / 三种开场还在，措辞改了。
  expect(chapter('开局与创角')).toContain('首章尽早让读者理解主角处境、当前牵引与继续阅读的理由');
  expect(chapter('开局与创角')).toContain('热/冷/悬疑仅作灵感，不是三选一模板');
  expect(chapter('开局与创角')).not.toContain('开篇一千字办三件事');
  expect(chapter('开局与创角')).not.toContain('三种开场');
  // 主持总则：2026-12-07 绽改——不预设主角必付代价、不设松戏篇幅上限；重大转折须由人物挣来仍在。
  expect(chapter('主持总则')).toContain('不预设每次选择必受罚，也不强制主角犯错或出现某种损失');
  expect(chapter('主持总则')).toContain('重大转折须由人物行动、舍弃或余难题挣来');
  expect(chapter('主持总则')).toContain('不要求每场都暗中推进，也不强制舒缓场比例或紧接着安排新事');
  expect(chapter('主持总则')).not.toContain('结局与重大转折由人物挣来');
  expect(chapter('主持总则')).not.toContain('允许松，不许空');
  // 每轮流程：2026-12-07 绽改——场景不以状态变化为唯一保留标准，只有缺乏文学或因果价值的重复场景才合并或压缩。
  expect(chapter('每轮流程')).toContain('场景可以承接、停留或深化，不要求每场改变局势');
  expect(chapter('每轮流程')).not.toContain('每场结束至少变一样');
  // 行动选择：选项跟着本轮变了的因素开——旧句不在，意思在“选项依据本轮变化的……”里。
  expect(chapter('行动选择')).toContain('选项依据本轮变化的天赋、性格、经历、处境、能力差、资源、时间、代价、关系、传言而变化');
  expect(chapter('行动选择')).not.toContain('选项跟着本轮变了的因素开');
  // 正文与人物：人物圆的四条硬标准 / 弧光五步 / 关系三次位移等旧句不在；心理分轨改成“内心描写与外在描写并重”。
  expect(chapter('正文与人物')).toContain('心理与表达随人物和场景选择');
  expect(chapter('正文与人物')).not.toContain('人物圆的四条硬标准');
  expect(chapter('正文与人物')).not.toContain('配角去工具化');
  expect(chapter('正文与人物')).not.toContain('对手有自洽的逻辑');
  expect(chapter('正文与人物')).not.toContain('人物弧光五步');
  expect(chapter('正文与人物')).not.toContain('欲望驱动行动');
  expect(chapter('正文与人物')).not.toContain('情绪有惯性');
  expect(chapter('正文与人物')).not.toContain('人物关系三次位移');
  expect(chapter('正文与人物')).not.toContain('心理描写分轨');
  // 结算：反转靠回收 / 巧合必有前置改成新措辞。
  expect(chapter('结算')).toContain('重要反转应有可指认前因，前证数量由因果决定，不强制定额；巧合（偶遇、故障、救命物）先埋过一次');
  expect(chapter('结算')).not.toContain('反转靠回收');
  expect(chapter('结算')).not.toContain('巧合必有前置');
  // 写法：句句有功 / 转场四法 / 场景五要素等旧名不在，意思在新措辞里。
  expect(chapter('写法')).toContain('正文不要求每句话都独立推进');
  expect(chapter('写法')).toContain('生活细节与闲笔按场景需要出现，不规定每场数量或以其填篇幅');
  expect(chapter('写法')).toContain('转场可借动作、物件、声音或因果自然衔接');
  expect(chapter('写法')).toContain('章节作为阅读单元须承接全书的真实处境，但不设事件、决定、线索或关系变化的数量门槛');
  expect(chapter('写法')).toContain('一场持续的对话、行动或余波可以支撑一章');
  expect(chapter('写法')).toContain('不使用固定开场、场景顺序或总结结构');
  expect(chapter('写法')).toContain('平静章节可深化人物、氛围或前事，不必强埋伏笔、加压或制造转折');
  expect(chapter('写法')).toContain('环境、感官、动作和叙述方式依本场需要选择');
  expect(chapter('写法')).toContain('叔父见晚归的侄儿，先因平安而宽慰，又因孩子擅自犯险而动怒');
  expect(chapter('写法')).toContain('不得泄露人物未知、作者保密或玩家独有选择');
  expect(chapter('写法')).toContain('独立场景开头尽早提供读者理解所需的空间、时间、视角或进场目的，不设固定字数、感官数量或清单');
  expect(chapter('写法')).toContain('打斗/追逃/潜入/搜查/多人对峙仍须先交代关键方位、出口、距离、可用物件与退路');
  expect(chapter('写法')).not.toContain('句句有功');
  expect(chapter('写法')).not.toContain('具体压过抽象');
  expect(chapter('写法')).not.toContain('钩子长在处境里');
  expect(chapter('写法')).not.toContain('环境即内心外化');
  expect(chapter('写法')).not.toContain('场景五要素');
  expect(chapter('写法')).not.toContain('动作戏的空间几何');
  expect(chapter('写法')).not.toContain('转场四法');
  expect(chapter('写法')).not.toContain('限知视角铁闸');
  expect(chapter('写法')).not.toContain('每章三处牵引点');
  expect(chapter('写法')).not.toContain('每章二到三个实质推进');
  expect(chapter('写法')).not.toContain('张弛波浪');
  // 取名 / 争抢与结盟 / 态度对照：旧句不在。
  expect(chapter('取名')).not.toContain('每人多套称呼');
  expect(chapter('取名')).not.toContain('高频套字限用');
  expect(chapter('争抢与结盟')).not.toContain('谈判是话语权博弈');
  expect(chapter('态度对照')).not.toContain('情绪有惯性');
  expect(chapter('态度对照')).not.toContain('能力、身份一变');
});

// 导演合同：v1.3.69 的逐句写法已随短版删掉；禁词口径仍在
test('v1.3.125 短版：导演合同写作手艺已删，禁词口径仍在', () => {
  for (const phrase of [
    '开篇一千字办三件事',
    '心理描写分轨',
    '给主角第一个真正需要选的选择，选完立刻付小代价',
    '锁死全书核心矛盾，主角做出一个不可逆的动作',
    '没有代价的选择不给',
    '每个反转前至少两处合理伏笔',
    '10. **巧合必有前置**',
    '### 对话七法',
    '潜台词优先',
    '话语权博弈',
    '沉默也是台词',
    '### 句法与感官',
    '主语能省就省',
    '比喻要有出身',
    '每章三处牵引点',
    '每章二到三个实质推进',
    '呼吸与余波',
    '### 章节钩子（13 选 1，相邻三章换型）',
    '13. 身份反转',
    '### 规则检查后置',
    '正文写完、交稿之前，自己在心里过一遍',
    '人物圆的四条硬标准',
    '人物弧光五步',
    '人物关系三次位移',
    '有没有 AI 腔',
    '三重标注',
    '景别三法',
    '钩子还可用',
    '三个深分支胜过十二个薄分支',
    '正式人物心里再记七笔',
  ]) {
    expect(CORE_RULES).not.toContain(phrase);
  }
  // 意思还在：反转至少两处合理伏笔；删模板、空话、万能比喻、无意义动作拆解与重复总结。
  expect(CORE_RULES).toContain('重要反转揭开此前未知、但有可指认前因的变化；前证数量与显著度由因果决定');
  expect(CORE_RULES).not.toContain('删模板、空话、万能比喻、无意义动作拆解与重复总结');
  // 合同禁词口径仍在
  expect(CORE_RULES).not.toContain('灵石');
  expect(CORE_RULES).not.toContain('NPC');
  expect(CORE_RULES).not.toContain('工作单');
});

// 参考手册同步改动：旧句全删，只剩“内部思考与自检不输出”
test('v1.3.125 短版：参考手册写作手艺已删', () => {
  for (const phrase of [
    '15. **句句有功**',
    '16. **巧合必有前置**',
    '### 对话七法',
    '### 句法与感官',
    '### 章节钩子（章尾 13 选 1，相邻三章换型）',
    '自检只在心里做，不写进回复',
    '人物圆的四条硬标准',
    '人物弧光五步',
    '心理描写分轨',
  ]) {
    expect(DIRECTOR_MANUAL).not.toContain(phrase);
  }
  expect(CORE_RULES).toContain('正文自检（不输出、不另起流程）');
});

// 未动章节：设定特化区（世界正典）与拍卖与竞价（机制章）没有新增写作手艺
test('未动章节：世界正典与拍卖章不在本次优化范围', () => {
  expect(chapter('设定特化区')).not.toContain('句句有功');
  expect(chapter('设定特化区')).not.toContain('人物弧光五步');
  expect(chapter('拍卖与竞价')).not.toContain('句句有功');
});

// v1.3.75：插件优化第一批 20 项——A 组去 AI 腔逐句已删，B/C 组情节书里还在
test('v1.3.125 短版：插件优化第一批（A 组已删，B/C 组情节书里还在）', () => {
  // A 组：去 AI 腔（导演合同）逐句已删。
  for (const phrase of [
    '### 去 AI 腔（10 条',
    '只清 AI 腔词句，其余表达自由',
    '姿态体：只表态、不推进的句子是姿态',
    '删掉它，读者会漏掉什么？',
    '开场先写景后写人、人物出场附简历',
    '全员聪明体面、因果过于顺滑',
    '反向纠偏',
    '70% 的句子朴素顺畅',
    '连续三句以“他 / 她”开头就重写',
    '这轮戏一句话能说清吗、核心进展变了吗、时间地点伤势装备物件有没有冲突、新登场的重要人物/物件登记了吗、有没有 AI 腔',
  ]) {
    expect(CORE_RULES).not.toContain(phrase);
  }
  // B 组：人物——故事书“正文与人物”旧句已删，情节书里还在。
  expect(chapter('正文与人物')).not.toContain('四维建模');
  expect(chapter('正文与人物')).not.toContain('不能提的那件事');
  expect(plot('人物驱动')).toContain('反派账本五栏');
  expect(plot('人物驱动')).toContain('反派所有权阶梯');
  expect(plot('人物驱动')).toContain('游说型反派');
  expect(plot('人物驱动')).toContain('暴君腐化链');
  expect(plot('人物驱动')).toContain('功能位群像');
  expect(plot('人物驱动')).toContain('项目经理型主角');
  expect(plot('新人物')).toContain('带罪入队');
  expect(plot('收获与反馈')).toContain('贵人成本');
  expect(plot('关系与物品归属')).toContain('亲情 / 师门冲突');
  expect(plot('关系与物品归属')).toContain('关系按经历记：双方做过什么、各自知道什么、是否存在承诺或误会，好感度只记一个数');
  // C 组：主角与失败——合同里“主角只要不死”已删，情节书里还在。
  expect(CORE_RULES).not.toContain('主角只要不死');
  expect(plot('战斗与善后')).toContain('合理失败');
  expect(plot('阶段大纲')).toContain('欲望变化');
  expect(plot('阶段大纲')).toContain('境界跃迁');
  // 打架项与未定项未搬
  expect(CORE_RULES).not.toContain('关卡远征');
  expect(plot('人物驱动')).not.toContain('关卡远征');
});
