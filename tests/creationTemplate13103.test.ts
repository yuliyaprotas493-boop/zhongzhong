// v1.3.103：创角轮固定模板（绽 2026-12-05 14:54 令“改”）。
// 只测规则文本与解析配合本身在不在、对不对，不测模型会不会照做。
// 来源：任务文件 work/kernel-creation-template-13103-task.md。
import { expect, test } from 'bun:test';
import { BlockParser, newCtx, readNarrativeBlocks } from '../src/wanshi/protocol/parser';
import { newGameState } from '../src/wanshi/types';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

// 两处同文的模板一节（合同末尾 = 手册“阶段与记账”节后）。
const TEMPLATE_SECTION = `### 创角轮固定模板（只填内容，不现定格式）
创角轮按下面这个顺序写，一样不多、一样不少；格式已经定死，照着填内容：
- [计] 经营 :: 出创角，一轮问完，轮末 [定] 提交。
- [计] 篇幅 :: 引子 2–3 行 + 创角块。
- [计] 人物 :: 暂无。
- [计] 主角所知 :: 按底牌与出身，主角知道自己是谁、家里什么样；不知道还没定下来的事。
- 五步回锚只在心里做，不输出思考行。
- 底牌已定：程序在创角轮发请求前已从开局底牌池抽好（opening_draw 首抽，至多 3 抽，只用最新一张），提示词里以「当前开局底牌（仅供主持）」发过来；创角轮只用这张牌，不在思考里现设计藏法、不推演怎么藏；牌面与玩家所选冲突时以玩家所选为准。
- 身份已抽定：程序在创角轮发请求前已从本局题材的身份池里随机抽好，提示词里以「本局抽定身份（仅供主持）」发过来；身份是随机抽的，不是玩家选的；只展示、不做单选、不让玩家挑、不现编新身份；按抽到的身份写第一章；身份与玩家所选其他项冲突时以身份为准改写（性别与身份冲突时以性别为准，见输入不符条）。
- 正文：世界引子 2–3 行，把本局局势摆进来（眼下在发生什么、期限、关键人在干什么）。
- 创角块，顺序固定：身份：〈本局抽定身份〉（纯展示行，不是表单块） | [单选] 字段（只出题材 fields 里有的：仙侠出 [单选] 灵根（至少 8 项，含自定义灵根）与 [单选] 天赋（六项固定：悟性 / 根骨 / 神识 / 气运 / 膂力 / 心性）；武侠出 [单选] 已有身手；其他题材按 fields 出，fields 里没有的字段不出现、不现编） | [输入] 姓名 :: 占位示例 | [输入] 性别 :: 占位示例 | [输入] 年龄 :: 占位示例 | [输入] 容貌特征 :: 占位示例。字段名用题材给的原名；每个选项写成 名字 :: 一句话描述，选项之间用 | 分开；括号和分隔符用英文半角。
- 格式定完即出表单：选项数量或字段类型拿不准时，按模板默认值填，不再想，不再多绕一圈。
- [定] 落笔定命。
- [状] 身体:0 财产:0 心性:0 见识:0 关系:0。
- [时] 推进0天。
- [摘要] 决定 :: 无 | 承诺 :: 无 | 钩子 :: 无 | 变化 :: 无。创角轮决定一律写「无」：填表不是选方向，通用规则里「决定写玩家原句」那条创角轮不适用，不用纠结。
- 创角轮只写上面这些；[选]、[账]、[章]、[卷宗] 适配表这轮不写，适配表下一轮先补表再写。
- read 工具：创角轮不调 read_story / read_components / read_plot，格式已在提示词里写全。`;

// 一轮按模板写的创角轮（newGameState 默认 phase 就是 character）。
const ROUND = `[计] 经营 :: 出创角，一轮问完，轮末 [定] 提交。
[计] 篇幅 :: 引子 2–3 行 + 创角块。
[计] 人物 :: 暂无。
[计] 主角所知 :: 按底牌与出身，主角知道自己是谁、家里什么样；不知道还没定下来的事。
> 契约：无偏离
> 落点：接续
> 伏笔：无
> 钩子：无
> 台账：无冲突
北洲修真界，练气筑基是门槛，灵石比命硬。三十年前魔道大魁与正道七宗火并后兵解，七宗至今悬赏搜捕魔宗余孽。眼下青阳城坊市正开春拍，各路人马进城，你也在城里。
身份：散修
[单选] 灵根 :: 天灵根·金 :: 万中无一|地灵根·火 :: 上等资质|玄灵根·水 :: 中上|黄灵根·土 :: 下等资质|伪灵根·杂 :: 五行混杂|变异灵根·风雷 :: 罕见变异|残灵根·伤脉 :: 经脉受过损|自定义灵根 :: 自己填
[单选] 天赋 :: 丹道嗅觉 :: 闻香辨药|炼体粗坯 :: 皮糙肉厚|过目不忘 :: 功法玉简看一遍就记得|血脉直觉 :: 没学过的招式看着看着手就会动|铜钱眼 :: 对灵石丹药法器的价钱特别敏感|命硬 :: 大病大伤总能拖回来
[输入] 姓名 :: 你的名字
[输入] 性别 :: 男/女
[输入] 年龄 :: 16
[输入] 容貌特征 :: 一句话写长相
[定] 落笔定命
[状] 身体:0 财产:0 心性:0 见识:0 关系:0
[时] 推进0天
[摘要] 决定 :: 无 | 承诺 :: 无 | 钩子 :: 无 | 变化 :: 无`;

function parse(content: string, replayTurn?: number) {
  const state = newGameState();
  state.messages.push({ role: 'user', content: '继续' });
  const ctx = newCtx(state, replayTurn);
  const parser = new BlockParser(ctx);
  parser.push(content, true);
  parser.commitTx();
  return { state, blocks: ctx.blocks };
}

// 1. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

// 2. v1.3.125 短版：创角轮完整模板已删，只剩 [定] 一句（合同）与创角一段（手册）
test('v1.3.125 短版：创角轮完整模板已删，只剩 [定] 一句与创角一段', () => {
  expect(CORE_RULES).not.toContain(TEMPLATE_SECTION);
  expect(DIRECTOR_MANUAL).not.toContain(TEMPLATE_SECTION);
  expect(CORE_RULES).toContain('`[定] 创角字段 :: 已确认值`：仅创角轮末统一提交；未答项下一轮在剧情中继续问，不另开填表轮。创角字段、底牌和身份按程序给定信息及对应题材字段执行，不在此展开模板');
  expect(DIRECTOR_MANUAL).toContain('创角信息一次问齐，以 [定] 统一提交；只展示本题材规定的字段，不自造字段。按程序已给的底牌与随机身份开局');
  expect(DIRECTOR_MANUAL).toContain('创角后接写第一章，不另开企划轮');
});

// 3. 模板是模板，不是硬规则：一节里没有“必须 / 不许”
test('模板一节里没有必须/不许硬约束句', () => {
  expect(TEMPLATE_SECTION).not.toContain('必须');
  expect(TEMPLATE_SECTION).not.toContain('不许');
});

// 4. v1.3.125 短版：五步回锚只在心里做（短版措辞）
test('v1.3.125 短版：思考块已取消，五步回锚只在心里做', () => {
  expect(CORE_RULES).toContain('只用本轮输入、最近相关原文及实际提供的档案，恢复影响当前行动的最小事实锚');
  expect(CORE_RULES).not.toContain('只核对与本轮有关的内容，不排演未来、不算未发生的账、不循环查规则，不输出思考块');
  expect(CORE_RULES).not.toContain('动笔前先在心里做五步回锚（不写出来）');
  expect(CORE_RULES).not.toContain('回锚只在心里做，不输出思考块；想完直接写正文');
  expect(CORE_RULES).not.toContain('动笔前只输出下列五行');
  expect(CORE_RULES).not.toContain('思考块不设第六行');
  expect(CORE_RULES).not.toContain('思考块 · 五行锁死');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(DIRECTOR_MANUAL).not.toContain('思考块 · 五行锁死');
});

// 5. [计] 四行按短版措辞在
test('v1.3.125 短版：[计] 四行按短版措辞在', () => {
  expect(CORE_RULES).toContain('2. **四行计划**：正文前按协议写 `[计]` 经营、篇幅、人物、主角所知各一句，只提示本轮');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(CORE_RULES).not.toContain('[计] 经营 :: 这轮的戏是什么，要立什么、翻什么、兑现什么。');
  expect(DIRECTOR_MANUAL).not.toContain('[计] 主角所知 :: 主角这轮知道什么、不知道什么，只按那个身份能知道的行动，不是什么都知道。');
});

// 6. 企划轮已删（v1.3.110）：短版手册说“创角后接写第一章，不另开企划轮”
test('v1.3.125 短版：企划轮已删（创角后接写第一章，不另开企划轮）', () => {
  expect(DIRECTOR_MANUAL).toContain('创角后接写第一章，不另开企划轮');
  expect(DIRECTOR_MANUAL).not.toContain('创角定案后直接写第一章正文，不停、不等拍板');
  expect(DIRECTOR_MANUAL).not.toContain('开局的人物、世界、方向在第一章正文里立起来，卷宗由每轮结算落册');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮输出后立即停顿，等用户审阅、修改或拍板');
  expect(DIRECTOR_MANUAL).not.toContain('企划轮单独计数，与正文轮分开');
  expect(DIRECTOR_MANUAL).not.toContain('只出第 1、5、6、7、8、9、10、11 项');
});

// 7. 解析：旧档里带思考五行的创角轮仍能解析（parser 未动，回放兼容）
test('解析旧档：带思考五行的创角轮仍能解析', () => {
  const { blocks } = parse(ROUND);
  const plans = blocks.filter(b => b.type === 'plan') as { lines: string[] }[];
  expect(plans.length).toBe(1);
  expect(plans[0].lines.length).toBe(4);
  expect(plans[0].lines[0]).toContain('出创角');
  expect(plans[0].lines[2]).toContain('暂无');
  const thinks = blocks.filter(b => b.type === 'think') as { text: string }[];
  expect(thinks.length).toBe(1);
  expect(thinks[0].text.split('\n').length).toBe(5);
  const narrative = readNarrativeBlocks(ROUND);
  expect(narrative.filter(b => b.kind === 'prose').map(b => b.text).join('\n')).toContain('北洲修真界');
});

// 8. 解析：创角块顺序与数量对——2 个 [单选]、4 个 [输入]、[定] 是提交按钮；
// 身份是纯展示行（「身份：散修」），不是表单块，解析器不收进表单。
test('创角块顺序与数量对', () => {
  const { blocks } = parse(ROUND);
  const forms = blocks.filter(b => b.type === 'form') as any[];
  expect(forms.map(f => f.kind)).toEqual([
    'schoice', 'schoice',
    'inputline', 'inputline', 'inputline', 'inputline',
    'finalize',
  ]);
  expect(forms[0].title).toBe('灵根');
  expect(forms[0].payload.options.length).toBe(8);
  expect(forms[0].payload.options).toContain('自定义灵根::自己填');
  expect(forms[1].title).toBe('天赋');
  expect(forms[1].payload.options.length).toBe(6);
  expect(forms.slice(2, 6).map(f => f.title)).toEqual(['姓名', '性别', '年龄', '容貌特征']);
  expect(forms[6].payload.label).toBe('落笔定命');
  expect(forms.map(f => f.title)).not.toContain('出身');
  expect(forms.map(f => f.title)).not.toContain('身份');
  const narrative = readNarrativeBlocks(ROUND);
  expect(narrative.filter(b => b.kind === 'prose').map(b => b.text).join('\n')).toContain('身份：散修');
});

// 9. 解析：[状] 全 0、[时] 0 天，状态与天数不动；没有 [选]、没有账、没有适配表
test('[状] 全 0、[时] 0 天：状态天数不动，无选项无账无适配表', () => {
  const fresh = newGameState();
  const { state, blocks } = parse(ROUND);
  expect(state.stats).toEqual(fresh.stats);
  expect(state.gameTime?.day ?? 0).toBe(0);
  expect(state.ledger?.entries ?? []).toEqual([]);
  expect(state.chronicle['适配表']).toBeUndefined();
  expect(blocks.filter(b => b.type === 'choices').length).toBe(0);
});

// 10. 回放幂等：回放再解析一次，块相同，状态仍不动
test('创角轮回放幂等：重解析块相同、状态不动', () => {
  const first = parse(ROUND);
  const second = parse(ROUND, 0);
  expect(second.blocks.map(b => b.type)).toEqual(first.blocks.map(b => b.type));
  expect(second.state.stats).toEqual(first.state.stats);
  expect(second.state.ledger?.entries ?? []).toEqual([]);
});

// 11. 底牌是给定的输入：来源是开局底牌池的 opening_draw，不是企划台账
// （企划轮已删，创角时底牌不可能从企划来；来源以代码为准：
// engine.ts 创角阶段没抽过就程序补首抽 openingDraw，prompt.ts buildMemoryContext
// 以「# 当前开局底牌（仅供主持，以最近一次抽中为准）」注入提示词，至多 3 抽只用最新一张）
test('底牌已定：来源是 opening_draw 首抽，只用不设计', () => {
  expect(TEMPLATE_SECTION).toContain('底牌已定');
  expect(TEMPLATE_SECTION).toContain('opening_draw 首抽，至多 3 抽，只用最新一张');
  expect(TEMPLATE_SECTION).toContain('当前开局底牌（仅供主持）');
  expect(TEMPLATE_SECTION).toContain('不在思考里现设计藏法、不推演怎么藏');
  expect(TEMPLATE_SECTION).toContain('牌面与玩家所选冲突时以玩家所选为准');
  expect(TEMPLATE_SECTION).not.toContain('企划');
});

// 12. 身份已抽定（v1.3.114）：来源是程序随机抽，只展示不做单选
test('身份已抽定：来源是程序随机抽，只展示不做单选', () => {
  expect(TEMPLATE_SECTION).toContain('身份已抽定');
  expect(TEMPLATE_SECTION).toContain('从本局题材的身份池里随机抽好');
  expect(TEMPLATE_SECTION).toContain('本局抽定身份（仅供主持）');
  expect(TEMPLATE_SECTION).toContain('身份是随机抽的，不是玩家选的');
  expect(TEMPLATE_SECTION).toContain('只展示、不做单选、不让玩家挑、不现编新身份');
  expect(TEMPLATE_SECTION).toContain('按抽到的身份写第一章');
  expect(TEMPLATE_SECTION).toContain('身份：〈本局抽定身份〉（纯展示行，不是表单块）');
  expect(TEMPLATE_SECTION).not.toContain('[单选] 出身');
});

// 13. 创角轮出口：格式定完即出表单，拿不准按默认值填，不再想、不再多绕一圈
test('创角轮出口：格式定完即出表单，拿不准按默认值填', () => {
  expect(TEMPLATE_SECTION).toContain('格式定完即出表单');
  expect(TEMPLATE_SECTION).toContain('选项数量或字段类型拿不准时，按模板默认值填，不再想，不再多绕一圈');
});
