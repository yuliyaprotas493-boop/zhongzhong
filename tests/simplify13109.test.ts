// v1.3.109：取消思考块五行输出要求 + 自检简化成心里过一遍（绽 2026-12-05 16:35 令：
// 创作核心保留，引擎格式规则别混进写作要求里）。
// 只测提示词文本本身在不在、对不对，不测模型会不会照做。
// 来源：任务文件 work/kernel-simplify-13109-task.md。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';
import { APP_VERSION } from '../src/wanshi/text/versionNotes';

// 1. 版本号是 1.3.121
test('版本号是 1.3.121（APP_VERSION）', () => {
  expect(APP_VERSION).toBe('1.3.133');
});

// 2. 思考块输出要求已取消：合同与手册里没有五行输出要求；“思考块”只剩合同里 1 处否定句、手册里 0 处
test('v1.3.125 短版：思考块输出要求已取消（合同 1 处否定句，手册 0 处）', () => {
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('只输出下列五行');
    expect(text).not.toContain('思考块不设第六行');
    expect(text).not.toContain('思考块 · 五行锁死');
    expect(text).not.toContain('只输出五行');
    expect(text).not.toContain('写在思考块之前');
    expect(text).not.toContain('思考块仍是');
    expect(text).not.toContain('思考块五行');
    expect(text).not.toContain('> 思考 ——');
    expect(text).not.toContain('思考块已取消：五步回锚只在心里做');
    expect(text).not.toContain('回锚只在心里做，不输出思考块；想完直接写正文');
  }
  // 合同里只剩静默回锚那句“不输出思考块”；手册里一个“思考块”也没有。
  expect(CORE_RULES.split('思考块').length - 1).toBe(0);
  expect(CORE_RULES).not.toContain('不输出思考块');
  expect(DIRECTOR_MANUAL.split('思考块').length - 1).toBe(0);
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
});

// 3. 自检段已删：11 问 / 15 问 / 章后自检流程 / 心里过一遍那句全不在，只剩“内部思考与自检不输出”
test('v1.3.125 短版：自检已删，只剩“内部思考与自检不输出”', () => {
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('11 问');
    expect(text).not.toContain('15 问');
    expect(text).not.toContain('章后自检流程');
    expect(text).not.toContain('统一放到章后自检');
    expect(text).not.toContain('交稿前自检');
    expect(text).not.toContain('正文写完、交稿之前，自己在心里过一遍');
    expect(text).not.toContain('自检只在心里做，不写进回复；回复只含任务卡、暗线、正文、字数、状态同步');
  }
  expect(CORE_RULES).toContain('正文自检（不输出、不另起流程）');
});

// 4. 「思考块」三个字：合同 1 处、手册 0 处，全是否定语境
test('v1.3.125 短版：思考块只剩合同 1 处、手册 0 处', () => {
  expect(CORE_RULES.split('思考块').length - 1).toBe(0);
  expect(DIRECTOR_MANUAL.split('思考块').length - 1).toBe(0);
  expect(CORE_RULES).not.toContain('思考块 · 五行锁死');
  expect(DIRECTOR_MANUAL).not.toContain('思考块 · 五行锁死');
});

// 5. [计] 四行、选项、结算都按短版措辞在
test('v1.3.125 短版：[计] 四行与选项、结算按短版措辞在', () => {
  expect(CORE_RULES).toContain('[计] 经营／篇幅／人物／主角所知 :: 一句话');
  expect(DIRECTOR_MANUAL).toContain('输出标记、字段、顺序、字数和结算规则均以 CORE_RULES「五、输出协议」为唯一准则；本手册不重复协议或另设记账流程。');
  expect(CORE_RULES).toContain('只在剧情抵达需要玩家决定的真实分岔点时，`[选]` 给 **5–7 个**有实质区别的行动方向');
  expect(DIRECTOR_MANUAL).toContain('需要交还决定时给具体、彼此不同的行动方向，说明角色已知的取舍、风险、代价、合理预计耗时及可能回报');
  expect(CORE_RULES).toContain('先完成本轮有分量的叙事，再按输出合同填写每轮必需字段');
  expect(CORE_RULES).toContain('只登记正文已发生的事');
  expect(DIRECTOR_MANUAL).toContain('各字段只按实际发生填写，格式之外的正文仍以小说为主');
  for (const text of [CORE_RULES, DIRECTOR_MANUAL]) {
    expect(text).not.toContain('[计] 经营 :: 这轮的戏是什么，要立什么、翻什么、兑现什么。');
    expect(text).not.toContain('结算填空式落台账');
  }
});
