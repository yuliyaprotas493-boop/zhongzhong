// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.110 的企划轮删除 + 六条结论逐句写法已随短版删掉或改写；等价的意思以短版措辞为准。
// 本文件只测规则文本与章节计数，不测模型会不会照做、不发真实请求。
import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { newGameState } from '../src/wanshi/types';
import { readChapters, chapterContext } from '../src/wanshi/core/chapters';

// 1. 企划轮代码已删：engine / App.vue 里不再有企划轮调用
test('企划轮代码已删（engine 与 App.vue 里无企划轮调用）', () => {
  const engineSrc = readFileSync('src/wanshi/core/engine.ts', 'utf-8');
  expect(engineSrc).not.toContain('requestPlanningRound');
  expect(engineSrc).not.toContain('planningRound');
  expect(engineSrc).not.toContain('PLANNING_TIMEOUT_MS');
  const appSrc = readFileSync('src/wanshi/App.vue', 'utf-8');
  expect(appSrc).not.toContain('shouldRunPlanningRound');
  expect(appSrc).not.toContain('isPlanningAwaitingApproval');
  expect(appSrc).not.toContain('approvePlanningRound');
  expect(appSrc).not.toContain('requestPlanningRound');
  expect(appSrc).not.toContain('planningRound');
  // 存档里也不再有 planning 字段（旧档 planning:true 展示消息仍由 chapters.ts 跳过章节计数）
  const st = newGameState('xianxia');
  expect('planning' in st).toBe(false);
});

// 2. 开局节：创角后接写第一章，不另开企划轮（短版措辞）
test('v1.3.125 短版：开局节在手册里（创角后接写第一章，不另开企划轮）', () => {
  expect(DIRECTOR_MANUAL).toContain('创角后接写第一章，不另开企划轮');
  expect(DIRECTOR_MANUAL).not.toContain('创角定案后直接写第一章正文，不停、不等拍板');
  expect(DIRECTOR_MANUAL).not.toContain('开局的人物、世界、方向在第一章正文里立起来，卷宗由每轮结算落册，不靠企划轮预填');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮输出后立即停顿，等用户审阅、修改或拍板');
  expect(DIRECTOR_MANUAL).not.toContain('企划案全文 ≤1500 字');
  expect(DIRECTOR_MANUAL).not.toContain('第 5 项：人物表');
  expect(DIRECTOR_MANUAL).not.toContain('第 9 项：分章细纲');
  expect(DIRECTOR_MANUAL).not.toContain('第 11 项：待确认事项');
});

// 3. 开局人物表已删：短版手册里没有“主角 + 最多 3 人，每人五项”
test('v1.3.125 短版：开局人物表已删', () => {
  expect(DIRECTOR_MANUAL).not.toContain('只列开局就登场的人（主角 + 最多 3 人），每人五项');
  expect(DIRECTOR_MANUAL).not.toContain('姓名、身份、核心欲望、与主角关系、两人之间“不能提的那件事”');
  expect(DIRECTOR_MANUAL).not.toContain('冲突只写不可调和的那一点');
});

// 4. 开局世界观卡与命名表已删：短版手册里没有“≤200 字六件事”“最多 5 个名”
test('v1.3.125 短版：开局世界观卡与命名表已删', () => {
  expect(DIRECTOR_MANUAL).not.toContain('世界观卡（≤200 字）：六件事各一句话');
  expect(DIRECTOR_MANUAL).not.toContain('④ 地理（只列开局要去的 2–3 个地方，不画全图）');
  expect(DIRECTOR_MANUAL).not.toContain('命名：只列开局要用的名，最多 5 个');
});

// 5. 开局总大纲与细纲已删：短版手册里没有“四段 ≤80 字”“前 3 章每条 ≤60 字”
test('v1.3.125 短版：开局总大纲与细纲已删', () => {
  expect(DIRECTOR_MANUAL).not.toContain('总大纲（起承转合四段，每段 ≤80 字）');
  expect(DIRECTOR_MANUAL).not.toContain('分章细纲（只出前 3 章，一章一条，每条 ≤60 字）');
  expect(DIRECTOR_MANUAL).not.toContain('钩子、伏笔都可选：开局有需要就记，没有就留空，不为凑数硬造');
  expect(DIRECTOR_MANUAL).not.toContain('总大纲与叙事人格卡写进 [卷宗] 大事记；分章细纲写进 [卷宗] 章节索引');
});

// 6. 回锚：短版只说“检查既有伏笔、钩子是否冲突”，不逐句列“卷宗里已有的伏笔有没有被新剧情矛盾掉”
test('v1.3.125 短版：回锚只说检查既有伏笔钩子是否冲突', () => {
  expect(CORE_RULES).toContain('持续核对既有时间、地点、物件、伤势、关系与承诺');
  // v1.3.129 绽第五份：手册回锚只剩指回 CORE_RULES 的一句话；检查句只在合同里。
  // R13：手册回锚句已删，合同静默回锚是“只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块”。
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  expect(CORE_RULES).not.toContain('卷宗里已有的伏笔有没有被新剧情矛盾掉');
  expect(CORE_RULES).not.toContain('卷宗里已有的钩子有没有被新剧情矛盾掉');
  expect(CORE_RULES).not.toContain('连贯只靠三样：上章落点接上、状态不冲突、动机站得住');
  expect(CORE_RULES).not.toContain('钩子：前两章类型 → 本章换型');
  // R13：“只保持落点、状态、动机连贯”已删且无替代（R13 .md 与 src 里都没有），旧细则作废；
  // 连贯的意思只在合同静默回锚的检查句里（上面已断言），世界构建只剩指回核心合同的一句。
  expect(STORY_BOOK['世界构建'] ?? '').not.toContain('只保持落点、状态、动机连贯');
  expect(STORY_BOOK['世界构建'] ?? '').toContain('授权、限知、既有事实和冲突按核心合同处理；本分支不再复制逐轮回锚与结算流程。');
});

// 7. 自检五项已删：短版合同里没有五项自检清单
test('v1.3.125 短版：自检五项已删', () => {
  expect(CORE_RULES).not.toContain('这轮戏一句话能说清吗、核心进展变了吗、时间地点伤势装备物件有没有冲突、新登场的重要人物/物件登记了吗、有没有 AI 腔');
  expect(CORE_RULES).not.toContain('钩子跟前两章换型了吗');
  expect(DIRECTOR_MANUAL).not.toContain('这轮戏一句话能说清吗');
  // 自检只剩一句“正文自检（不输出、不另起流程）”——R13 合同写法底线。
  // 注：任务书说的“内部思考与自检不输出。”只在 R13 .md 第 628 行（组件书输出协议），src 里没有，改用 src 合同里实际的这句。
  expect(CORE_RULES).toContain('正文自检（不输出、不另起流程）');
});

// 8. 结算映射：短版合同里有映射，措辞是“结算映射：[状]→人物志……”
test('v1.3.125 短版：结算映射在合同里（短版措辞），手册里没有', () => {
  expect(CORE_RULES).toContain('结算映射：`[状]`→人物志；`[账]`→世界账；`[时]` 与摘要→大事记；新人物→人物志；新地点／物品／规则→世界账；待回应事项→悬钩册；章节信息→章节索引');
  expect(CORE_RULES).toContain('悬钩册只记真正待回应事项，可空');
  expect(CORE_RULES).not.toContain('结算落册映射：[状] 五维变化落人物志');
  expect(CORE_RULES).not.toContain('悬钩册只是普通记录册，不强制填');
  expect(CORE_RULES).not.toContain('空册不报错、不补条目');
  expect(DIRECTOR_MANUAL).not.toContain('结算落册映射');
});

// 9. 字数口径：短版合同里有，措辞是“只计正文去空白后的汉字与标点”
test('v1.3.125 短版：字数口径在合同里（短版措辞），手册里没有', () => {
  expect(CORE_RULES).toContain('正文每章默认 **2000 字**，允许 **1800–2400**；只计正文去空白后的汉字与标点，章名、选项、协议块及行内标记不计');
  expect(CORE_RULES).not.toContain('字数只计正文汉字与标点，[计]、[选]、结算块不计入章长；每章默认 2000 字，允许 1800–2400 字');
  expect(DIRECTOR_MANUAL).not.toContain('字数只计正文汉字与标点');
});

// 10. [计] 与选项：方向由目标、人物动机与处境生长（短版措辞）
test('v1.3.125 短版：[计] 与选项在合同里（短版措辞）', () => {
  expect(CORE_RULES).toContain('方向由目标、人物动机与处境生长，可偏离细纲但不得越权');
  expect(CORE_RULES).not.toContain('总大纲与分章细纲在第一章正文里立起来、随正文轮续写');
  expect(CORE_RULES).not.toContain('方向从本轮处境与人物动机里长出来，角色可以走出原定框架');
  expect(CORE_RULES).not.toContain('企划轮管整局走向');
  expect(DIRECTOR_MANUAL).toContain('选项源于人物真实处境、目标和关系，不从场景小物件随手拼凑');
});

// 11. 续写骨架已删：v1.3.129 只留“沿当前章细纲及本轮授权自然推进，不越过指定停点”
test('v1.3.125 短版：续写骨架已删，只留沿细纲推进', () => {
  expect(CORE_RULES).not.toContain('第一章没有现成细纲，开局的人物、世界、方向在第一章正文里立起来');
  expect(CORE_RULES).not.toContain('续细纲由正文轮自己出，不另发请求');
  expect(CORE_RULES).toContain('沿当前章细纲及本轮授权自然推进，不越过指定停点');
});

// 12. 开机三问已删：短版合同里没有开机三问
test('v1.3.125 短版：开机三问已删', () => {
  expect(CORE_RULES).not.toContain('这轮要写的是正文吗？');
  expect(CORE_RULES).not.toContain('游戏的轮只有正文轮');
  expect(CORE_RULES).not.toContain('游戏的轮只有企划轮和正文轮');
});

// 13. 边界：旧档企划案展示消息（planning:true）仍不计入正文章节号
test('旧档企划案展示消息仍不计入正文章节号', () => {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.step = 8;
  st.character = { 姓名: '张飞', 年龄: '十六', 出身: '药童', 灵根: '火灵根', 天赋: ['耐药'] };
  st.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由修仙' }) },
    { role: 'assistant', content: '第 1 项：缺省补全与篇幅说明\n补了人物表、世界观卡。', planning: true },
  ];
  expect(readChapters(st).total).toBe(0);
  expect(chapterContext(st)).toContain('第 1 章');
  expect(chapterContext(st)).toContain('本章已写 0 字');
  // 对照：同一段文字没标 planning 就是正文，会进章节计数
  const prose = newGameState('xianxia');
  prose.phase = 'life'; // 没设 life 阶段时 readChapters 直接回 0，对照就测不到正文
  prose.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由修仙' }) },
    { role: 'assistant', content: '山门前站着一个人，风很大，他手里攥着一张卖身契。' },
  ];
  expect(readChapters(prose).total).toBeGreaterThan(0);
});

// 14. 三书同步：叙事人格卡与命名核验表第一章定（短版措辞）
test('v1.3.125 短版：三书同步（叙事人格卡与命名核验表第一章定）', () => {
  const story = Object.values(STORY_BOOK).join('\n');
  expect(story).toContain('第一章记录本局叙述约定并记卷宗大事记');
  expect(story).toContain('第一章定命名核验表并记世界账');
  expect(story).not.toContain('叙事人格卡（第一章开局时定一张，写进 [卷宗] 大事记，本局不改');
  expect(story).not.toContain('命名核验表（第一章开局时定，结算时写进 [卷宗] 世界账）');
  expect(story).not.toContain('写进企划案第 1 项');
  expect(story).not.toContain('在企划轮里定');
});
