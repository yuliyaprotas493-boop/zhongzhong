// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.101 的并掉 5 项、放软 8 项、续写骨架五步等逐句写法已随短版删掉，
// 短版只留每轮必需的原则与输出格式；等价的意思以短版措辞为准。
// 本文件只测短版里有没有等价意思、旧逐句写法是不是真删了，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { GENRES } from '../src/wanshi/text/genres';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

const xianxiaRules = GENRES['xianxia']?.rules ?? '';

// 1. 版本号是 1.3.125
test('版本号三处一致是 1.3.125（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.132');
});

// 2. v1.3.101 的逐句写法已删：并掉①的检验句原话、并掉②的兑现节落点句都不在
test('v1.3.125 短版：并掉①②的逐句写法已删', () => {
  expect(CORE_RULES).not.toContain('上一轮选了什么，下一轮的局面因此有什么不同');
  expect(CORE_RULES).not.toContain('准备的兑现节记在伏笔台账/悬钩册里，当一条伏笔记，计划回收章就是兑现节');
  expect(CORE_RULES).not.toContain('不另造兑现表');
  expect(DIRECTOR_MANUAL).not.toContain('检验句见导演合同账本五法第 3 条');
});

// 3. v1.3.101 的逐句写法已删：并掉③的手册判据、并掉⑤的习惯/账本分工句都不在
test('v1.3.125 短版：并掉③⑤的逐句写法已删', () => {
  expect(DIRECTOR_MANUAL).not.toContain('先过修行账本检查：这一轮下来，十项里至少变一项');
  expect(CORE_RULES).not.toContain('写习惯是跳时间的“人味”');
  expect(CORE_RULES).not.toContain('分工见账本五法第 5 条');
});

// 4. 并掉④：仙侠题材版只留报数范例（题材规则没动，仍在）
test('并掉④：仙侠题材版只留报数范例，十项与突破链复述已删', () => {
  expect(xianxiaRules).toContain('**凡人修仙传五法（修仙原词）：**');
  expect(xianxiaRules).toContain('飞升把握以前两成多，得了机缘再多两成多，合计约一半');
  expect(xianxiaRules).not.toContain('十项账本原词清单');
  expect(xianxiaRules).not.toContain('突破准备链四项');
});

// 5. 放软①的等价意思还在短版里：纯心理/关系戏不强套十项
test('v1.3.125 短版：纯心理/关系戏不强套十项（放软①等价）', () => {
  expect(CORE_RULES).toContain('单轮可推进事件、关系、认知、情绪积累、人物揭示或选择，不强求资源变化或新冲突');
  expect(CORE_RULES).toContain('也不为结算编造得失');
  expect(CORE_RULES).not.toContain('纯写人物心情、关系变化、没有账可报的轮次，不走十项检验');
  expect(CORE_RULES).not.toContain('十项检验是独立的一步');
});

// 6. 放软②的逐句写法已删：缺环硬上是赌那段不在短版里
test('v1.3.125 短版：放软②的逐句写法已删', () => {
  expect(CORE_RULES).not.toContain('例外：玩家下令硬上时，硬上是赌');
  expect(CORE_RULES).not.toContain('缺环的写法是推迟，不是硬上');
  expect(CORE_RULES).not.toContain('链上某一环在突破中途断掉，本身就是一种关隘');
});

// 7. 放软③④的逐句写法已删：报数分工、玩家警觉那段不在短版里
test('v1.3.125 短版：放软③④的逐句写法已删', () => {
  expect(CORE_RULES).not.toContain('报数是算账语言，进抉择与结算，不进画面描写');
  expect(CORE_RULES).not.toContain('玩家自己要求布防、或选了布防的方向，玩家的警觉本身就是信号');
  expect(CORE_RULES).not.toContain('短局里（这局只走几十轮），准备的兑现节就定在当场或下一节');
});

// 8. 放软⑤的等价意思还在短版里：死路可成立，备选从已登场的东西里找
test('v1.3.125 短版：死路可成立，备选从已登场的东西里找（放软⑤等价）', () => {
  expect(CORE_RULES).toContain('失败不抹成本；目标不变时可另寻路径，优先利用已登场的人、物和线索；无路可走可以失败、退让或停滞');
  expect(CORE_RULES).not.toContain('死路本身可以成立，不硬配一条路');
  expect(CORE_RULES).not.toContain('备选路径必须从前面已有的东西里找');
});

// 9. 放软⑥的等价意思还在短版里：无变化的日子跳过，十项全未变就压缩或跳过
test('v1.3.129 第六份：无变化的日子跳过已删，十项全未变正常结算零变化', () => {
  expect(CORE_RULES).not.toContain('无变化的日子跳过');
  expect(CORE_RULES).toContain('未受影响的状态沿用，不在正文逐项点名“未变”');
  expect(CORE_RULES).toContain('无戏过程简写');
  expect(CORE_RULES).not.toContain('跳过分两种：背景跳过');
  expect(CORE_RULES).not.toContain('列不出五笔就不跳');
});

// 10. 放软⑧的逐句写法已删：突破章细纲准备链那段不在短版里
test('v1.3.125 短版：放软⑧的逐句写法已删', () => {
  expect(DIRECTOR_MANUAL).not.toContain('写重大晋升那章时，细纲可加一项可选的准备链');
  expect(DIRECTOR_MANUAL).not.toContain('没有准备链的，正文轮按已确认的设定现搭');
});

// 11. 通用骨架漏词：短版合同里没有修仙词
test('通用骨架漏词：短版合同里没有闭关地/护法/闭关/封洞/开阵', () => {
  expect(CORE_RULES).not.toContain('闭关地');
  expect(CORE_RULES).not.toContain('护法');
  expect(CORE_RULES).not.toContain('闭关');
  expect(CORE_RULES).not.toContain('封洞');
  expect(CORE_RULES).not.toContain('开阵');
  expect(CORE_RULES).not.toContain('准备链四项——必需品、心境、做准备的安全地方、守着的人');
});

// 12. 大纲续写骨架五步已删：短版只留“沿当前章细纲推进到指定停点”
test('v1.3.125 短版：续写骨架五步已删，只留沿细纲推进', () => {
  expect(CORE_RULES).not.toContain('### 续写骨架');
  expect(CORE_RULES).not.toContain('每轮先找本章那条细纲');
  expect(CORE_RULES).not.toContain('细纲用完了再续');
  expect(CORE_RULES).toContain('沿当前章细纲及本轮授权自然推进，不越过指定停点');
  expect(DIRECTOR_MANUAL).not.toContain('正文轮按细纲续写的五步，见导演合同“续写骨架”一节');
});

// 13. 账本五法一节已删：短版里没有“账本五法”这个名，但十项查账还在
test('v1.3.125 短版：账本五法一节已删，十项查账还在', () => {
  expect(CORE_RULES).not.toContain('账本五法');
  expect(DIRECTOR_MANUAL).not.toContain('账本五法');
  expect(CORE_RULES).toContain('状态与账目按变化维护');
  expect(CORE_RULES).toContain('围绕本轮实际发生及当前决定所需的项目核对来源、数值、归属和去向');
});
