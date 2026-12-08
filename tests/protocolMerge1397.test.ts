// v1.3.125：绽亲手把合同压成核心短版（2026-12-06）。
// v1.3.97 总协议合并的逐句写法已随短版删掉或改写；等价的意思以短版措辞为准。
// 本文件只测短版里有没有等价意思、旧逐句写法是不是真删了，不测模型会不会照做。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';

const chapter = (name: keyof typeof STORY_BOOK) => STORY_BOOK[name] ?? '';

// 1. 三条最高原则：短版第一句就是三条原则，措辞是“胜过”不是“优先于”
test('v1.3.125 短版：三条原则在合同最前面，措辞是“胜过”', () => {
  expect(CORE_RULES).toContain('人物真实胜过情节便利');
  expect(CORE_RULES).toContain('读者代入与追读胜过炫技');
  expect(CORE_RULES).toContain('长篇事实一致胜过局部即兴');
  expect(CORE_RULES).toContain('若人物没有理由这样做，就改情节，不强改人物');
  expect(CORE_RULES).not.toContain('### 三条最高原则');
  expect(CORE_RULES).not.toContain('人物真实优先于情节便利');
  expect(CORE_RULES).not.toContain('绝不为推进剧情让角色降智或违背本性');
  expect(CORE_RULES).not.toContain('只记得本局里那个活人');
  expect(CORE_RULES).not.toContain('写到第 30 章也不会忘记第 1 章埋的物件、伤势、时间与承诺');
  expect(DIRECTOR_MANUAL).not.toContain('三条最高原则见通用导演合同最前面');
});

// 2. 叙事人格卡：短版 storyBook 主持总则里有，措辞改成一句话
test('v1.3.125 短版：叙事人格卡在 storyBook 主持总则，措辞改成一句话', () => {
  const host = chapter('主持总则');
  expect(host).toContain('叙述约定');
  expect(host).toContain('第一章记录本局叙述约定并记卷宗大事记');
  expect(host).toContain('依作者/玩家指定的文体、题材和人物选择叙述声音、距离与介入程度');
  expect(host).toContain('未指定时由故事内容自然形成');
  expect(host).toContain('该约定只帮助全书保持基本连贯，不限制单场表达与剧情需要');
  expect(host).toContain('不从固定菜单选型或强行禁用某种腔调');
  expect(host).not.toContain('第一章开局时定一张');
  expect(host).not.toContain('写进 [卷宗] 大事记，本局不改');
  expect(host).not.toContain('冷峻克制 / 温暖细腻 / 冷幽默 / 凌厉干脆 / 厚重沉郁 / 荒诞讽刺');
  expect(CORE_RULES).not.toContain('叙事人格卡');
});

// 3. 开机三问已删：短版合同里没有开机三问
test('v1.3.125 短版：开机三问已删', () => {
  expect(CORE_RULES).not.toContain('开机三问');
  expect(CORE_RULES).not.toContain('我现在是导演，还是主持人？');
  expect(CORE_RULES).not.toContain('这轮要写的是正文吗？');
  expect(CORE_RULES).not.toContain('我接下来要做的事，是用户要求的，还是我自己想加的？');
  expect(CORE_RULES).not.toContain('三问答不清，先停，别写');
  expect(CORE_RULES).not.toContain('只在心里过一遍，不写出来');
  expect(CORE_RULES).not.toContain('思考块 · 五行锁死');
});

// 4. 宗门黑名单：12 个名全在 storyBook 取名节，措辞是“禁用组织名”
test('v1.3.125 短版：宗门黑名单 12 个名全在 storyBook 取名节', () => {
  const naming = chapter('取名');
  for (const name of ['天机阁', '万剑宗', '玄天宗', '灵剑山', '圣火教', '神武门', '青云门', '紫霄宫', '苍穹殿', '无双城', '至尊盟', '霸天帮']) {
    expect(naming).toContain(name);
  }
  expect(naming).toContain('禁用组织名');
  expect(naming).not.toContain('黑名单，禁用');
});

// 5. 人物姓氏分布：关键句在，措辞按短版改
test('v1.3.125 短版：人物姓氏分布关键句在 storyBook 取名节', () => {
  const naming = chapter('取名');
  expect(naming).toContain('姓氏按现实人口分布');
  expect(naming).toContain('现实/历史/都市优先常见');
  expect(naming).toContain('矿工/司机/小商贩不因求新用冷僻雅姓');
  expect(naming).toContain('避「冷僻雅姓+双字雅名」套式');
  expect(naming).toContain('四查年代感、阶层适配、热门作品撞名、本局角色同字音形近');
  expect(naming).toContain('人物可有全名、外号、职称、小名、背后骂称');
  expect(naming).not.toContain('姓氏按题材遵循真实人口分布');
  expect(naming).not.toContain('绝不为求“不俗”给矿工、卡车司机、小商贩起冷僻雅姓');
});

// 6. 功法 / 招式 / 关键物品命名：禁用招牌在，措辞按短版改
test('v1.3.125 短版：功法命名禁用现成招牌在 storyBook 取名节', () => {
  const naming = chapter('取名');
  expect(naming).toContain('功法/招式/关键物可据意境、工艺、出处');
  expect(naming).toContain('禁用九天玄雷诀、万剑归宗、降龙十八掌、九阳神功等招牌');
  expect(naming).toContain('关键物名与功能旧事绑定');
  expect(naming).toContain('断水须确有断水来历');
  expect(naming).not.toContain('禁用现成招牌：九天玄雷诀');
  expect(naming).not.toContain('关键物品名必须与功能和旧事绑定');
});

// 7. 命名核验表在，措辞按短版改
test('v1.3.125 短版：命名核验表在 storyBook 取名节，第一章定', () => {
  const naming = chapter('取名');
  expect(naming).toContain('命名核验表');
  expect(naming).toContain('名称/类型/来历含义/撞名音形自查');
  expect(naming).toContain('撞名或近音形当场换');
  expect(naming).toContain('第一章定命名核验表并记世界账');
  expect(naming).not.toContain('单列名称 / 类型 / 来历或含义 / 撞名与音形近自查结果');
});

// 8. 句法第 4 条已删：短版合同里没有句法节
test('v1.3.125 短版：句法第 4 条拆书面关联词已删', () => {
  expect(CORE_RULES).not.toContain('拆掉书面关联词');
  expect(CORE_RULES).not.toContain('“不仅……而且”“虽然……但是”“正是因为……”');
});

// 9. 句法第 10 条已删：短版合同里没有对话与描写配比
test('v1.3.125 短版：句法第 10 条对话与描写配比已删', () => {
  expect(CORE_RULES).not.toContain('对话与描写配比');
  expect(CORE_RULES).not.toContain('不许连续 2000 字纯对话');
  expect(CORE_RULES).not.toContain('对峙、审讯、谈判 60%–70%');
});

// 10. 下游扫描：短版合同里叫“[勘误] + 向后扫描 10 轮”，不叫“下游扫描”
test('v1.3.125 短版：纠错用 [勘误] + 向后扫描 10 轮，不叫“下游扫描”', () => {
  expect(CORE_RULES).toContain('已发布内容用[勘误]保留旧记、写清更正与影响，并检查所有受影响处，不暗改');
  expect(CORE_RULES).not.toContain('下游扫描（账本维护规则）');
  expect(CORE_RULES).not.toContain('三级修改必须做“下游扫描”');
  expect(STORY_BOOK['结算'] ?? '').not.toContain('下游扫描');
});

// 11. 两套转场已删：v1.3.129 手册里转场那句已删，合同里只留“无戏手续、重复练习和过场压缩”
test('v1.3.125 短版：两套转场已删，只留一句话', () => {
  expect(DIRECTOR_MANUAL).not.toContain('转场从动作、物件、声音或因果自然带过');
  expect(CORE_RULES).toContain('无戏手续、重复练习和过场压缩');
  expect(CORE_RULES).not.toContain('转场四法（转场用什么桥接场景）');
  expect(CORE_RULES).not.toContain('转场要短四条（转场要短、别炫技）');
  expect(CORE_RULES).not.toContain('直接转场：一两句话就跳过去，不拖沓');
  expect(CORE_RULES).not.toContain('懒蛋法：直接 --- 跳过，不写也行');
  expect(DIRECTOR_MANUAL).not.toContain('转场四法（转场用什么桥接场景）');
  expect(DIRECTOR_MANUAL).not.toContain('转场要短四条（转场要短、别炫技）');
});
