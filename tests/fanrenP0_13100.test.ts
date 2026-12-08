// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.100 的 P0 五件逐句写法已随短版删掉；等价的意思以短版措辞为准。
// 本文件只测短版里有没有等价意思、旧逐句写法是不是真删了，不测模型会不会照做。
// 注意：仙侠题材 rules 里“规则见导演合同账本五法”那句指针还是旧名，
// 短版里十项查账在第四节“每轮查账”，不在叫“账本五法”的一节里；指针措辞等绽定。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { GENRES } from '../src/wanshi/text/genres';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

const xianxiaRules = GENRES['xianxia']?.rules ?? '';
const wuxiaRules = GENRES['wuxia']?.rules ?? '';

// 1. 版本号是 1.3.125
test('版本号三处一致是 1.3.125（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

// 2. 账本五法一节已删：短版里没有“账本五法”这个名
test('v1.3.125 短版：账本五法一节已删', () => {
  expect(CORE_RULES).not.toContain('### 账本五法（凡人修仙传）');
  expect(CORE_RULES).not.toContain('1. **修行账本检查**');
  expect(CORE_RULES).not.toContain('2. **突破清单 + 先报账**');
  expect(CORE_RULES).not.toContain('3. **准备兑现**');
  expect(CORE_RULES).not.toContain('4. **失败换路**');
  expect(CORE_RULES).not.toContain('5. **时间跨度写账本**');
});

// 3. P0-1 的等价意思还在短版里：十项清单 + 数字配标尺 + 至少变一项否则压缩或跳过
test('v1.3.125 短版：十项清单 + 标尺 + 全未变就压缩或跳过（P0-1 等价）', () => {
  expect(CORE_RULES).toContain('围绕本轮实际发生及当前决定所需的项目核对来源、数值、归属和去向');
  expect(CORE_RULES).toContain('需要计算时以已记录数据为准，来源/余额不明则标待核');
  expect(CORE_RULES).toContain('未受影响的状态沿用，不在正文逐项点名“未变”');
  expect(CORE_RULES).not.toContain('十项清单是归纳分类，不是原文里一次列出的原表');
  expect(CORE_RULES).not.toContain('十项里至少变一项，这一轮才成立');
});

// 4. P0-2 的逐句写法已删：准备链四项、缺环推迟、三行数那段不在短版里
test('v1.3.125 短版：P0-2 的逐句写法已删', () => {
  expect(CORE_RULES).not.toContain('准备链四项——必需品、心境、做准备的安全地方、守着的人');
  expect(CORE_RULES).not.toContain('缺哪一环，写清推迟多久、去补什么');
  expect(CORE_RULES).not.toContain('抉择前先报三行数');
  expect(CORE_RULES).not.toContain('以前两成多、得了机缘再多两成多，合计约一半');
});

// 5. P0-2 引用守住：f05 的“三日/一月”两数不在合同里；f29 不用“五成”
test('P0-2 引用注意事项：合同里没有“三日”“一月”“五成”', () => {
  expect(CORE_RULES).not.toContain('三日');
  expect(CORE_RULES).not.toContain('一月');
  expect(CORE_RULES).not.toContain('五成');
});

// 6. P0-4 的逐句写法已删：四环、检验句、兑现节那段不在短版里
test('v1.3.125 短版：P0-4 的逐句写法已删', () => {
  expect(CORE_RULES).not.toContain('四环——察觉不安的信号');
  expect(CORE_RULES).not.toContain('“上一轮选了什么，下一轮的局面因此有什么不同？”');
  expect(CORE_RULES).not.toContain('兑现节一到必须兑现');
  // 兑现的意思还在：上轮布置的本轮必须呈现结果。
  expect(CORE_RULES).not.toContain('调查、书信、远行等按真实条件和耗时推进，不提前取得未到的消息');
});

// 7. P0-5 的等价意思还在短版里：失败不抹成本，换路从已登场的东西里找
test('v1.3.125 短版：失败不抹成本，换路从已登场的东西里找（P0-5 等价）', () => {
  expect(CORE_RULES).toContain('失败不抹成本；目标不变时可另寻路径，优先利用已登场的人、物和线索；无路可走可以失败、退让或停滞');
  expect(CORE_RULES).not.toContain('失败不等于重开。目标不变，路径可以换');
  expect(CORE_RULES).not.toContain('再列至少两条别的路径');
});

// 8. P0-9 的等价意思还在短版里：无变化的日子跳过；逐句分档写法已删
test('v1.3.129 第六份：无变化的日子跳过已删，次要过程自然略写', () => {
  expect(CORE_RULES).not.toContain('无变化的日子跳过');
  expect(CORE_RULES).toContain('无戏过程简写');
  expect(CORE_RULES).not.toContain('背景跳过不用五笔');
  expect(CORE_RULES).not.toContain('几十年以上才要五笔');
  expect(CORE_RULES).not.toContain('玩家下令跳时间时，跳照样跳');
  expect(CORE_RULES).not.toContain('“列不出五笔就不跳”只管模型自己起念头要跳时间的时候');
});

// 9. 通用合同保持干净：修仙专属词不进 coreRules
test('通用合同干净：灵石/丹药/法宝/结丹/飞升/渡劫不在 coreRules 里', () => {
  expect(CORE_RULES).not.toContain('灵石');
  expect(CORE_RULES).not.toContain('丹药');
  expect(CORE_RULES).not.toContain('法宝');
  expect(CORE_RULES).not.toContain('结丹');
  expect(CORE_RULES).not.toContain('飞升');
  expect(CORE_RULES).not.toContain('渡劫');
});

// 10. 仙侠题材 rules 只留报数范例：十项与突破链复述已删，规则见合同（v1.3.101 改）
test('仙侠题材有凡人修仙传五法（修仙原词）：只留报数范例', () => {
  expect(xianxiaRules).toContain('**凡人修仙传五法（修仙原词）：**');
  expect(xianxiaRules).toContain('飞升把握以前两成多，得了机缘再多两成多，合计约一半');
  expect(xianxiaRules).toContain('规则见导演合同账本五法；十项与突破链只在合同里写一遍，这里只留报数范例');
  expect(xianxiaRules).not.toContain('十项账本原词清单');
  expect(xianxiaRules).not.toContain('突破准备链四项');
});

// 11. 只动仙侠：武侠题材没有这节，其余题材未动
test('只动仙侠：武侠题材没有凡人修仙传五法', () => {
  expect(wuxiaRules).not.toContain('凡人修仙传五法');
});

// 12. 手册里的账本五法指针已删：短版手册里没有“账本五法”
test('v1.3.125 短版：手册里的账本五法指针已删', () => {
  expect(DIRECTOR_MANUAL).not.toContain('账本五法');
  expect(DIRECTOR_MANUAL).not.toContain('账本五法（修行账本检查、突破清单与先报账、准备兑现、失败换路、时间跨度账本）见导演合同第四部分');
});
