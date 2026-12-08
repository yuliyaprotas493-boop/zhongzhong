// v1.3.98：十二类型硬手法（§9.3）进题材适配表（绽 2026-12-05 03:11 令，第二批）。
// 只测规则文本本身在不在、对不对，不测模型会不会照做。
// 原句逐字抄任务文件第一部分；三处 [改] 只有“全书→本局”。
import { expect, test } from 'bun:test';
import { GENRES } from '../src/wanshi/text/genres';
import { mechanismRules } from '../src/wanshi/text/mechanisms';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { STORY_BOOK } from '../src/wanshi/text/storyBook';
import { STORY_PLOT } from '../src/wanshi/text/plotBook';
import { DIRECTOR_MANUAL } from '../src/wanshi/text/directorManual';

const rules = (id: string) => GENRES[id]?.rules ?? '';
const storyBookAll = Object.values(STORY_BOOK).join('\n');
const plotBookAll = Object.values(STORY_PLOT).join('\n');

const SEVEN = ['**世界骨架：**', '**追踪台账：**', '**货币锚点：**', '**事件种子：**', '**势力原型：**', '**人物原型：**', '**冲突升级：**'];

// 1. 悬疑 / 推理：6 个题材，关键句与引用都在
test('悬疑/推理在 6 个题材里（公平线索、红鲱鱼、§4.11 引用原样保留）', () => {
  for (const id of ['criminal-investigation', 'social-mystery', 'psychological-mystery', 'forensics', 'espionage', 'treasure-expedition']) {
    expect(rules(id)).toContain('**悬疑 / 推理：**结构“误导—反转—再反转”');
    expect(rules(id)).toContain('公平线索：真相一直在读者眼前，只是被引开视线；不许隐瞒 POV 已见的物证');
    expect(rules(id)).toContain('配 1–2 个合理红鲱鱼');
    expect(rules(id)).toContain('反转前两处伏笔（§4.11）');
    expect(rules(id)).toContain('结局主谜团必解，可留一处人性灰区');
  }
});

// 2. 言情：4 个题材，[改] 后的措辞在，原句“全书”不在
test('言情在 4 个题材里（本局可塑名场面、不设最低数量 [改]）', () => {
  for (const id of ['modern-romance', 'historical-romance', 'youth-romance', 'marriage']) {
    expect(rules(id)).toContain('**言情：**先排事件时间轴，再写情绪曲线');
    expect(rules(id)).toContain('本局可在合适情境中塑造有独特空间或道具记忆点的场面；不设最低数量。[改：全书→本局]');
    expect(rules(id)).toContain('攥住手腕又松开的力道胜过廉价吻戏');
    expect(rules(id)).not.toContain('全书至少两个有独特空间与道具记忆点的名场面');
  }
});

// 3. 奇幻 / 玄幻：2 个题材，规则四问与 [改] 在（v1.3.115 砍东方玄幻，3→2）
test('奇幻/玄幻在 2 个题材里（规则四问、贯穿本局 [改]）', () => {
  for (const id of ['east-myth', 'east-city-abilities']) {
    expect(rules(id)).toContain('**奇幻 / 玄幻：**规则四问：力量从哪来、天花板在哪、使用代价是什么、谁不能修或为何反噬');
    expect(rules(id)).toContain('设计一个贯穿本局的核心意象或物件，在起承转合各阶段赋予新含义。[改：全书→本局]');
    expect(rules(id)).toContain('禁止照搬西幻精灵矮人巨龙、东方宗门大比退婚流拍卖会捡漏');
    expect(rules(id)).not.toContain('贯穿全书的核心意象');
  }
});

// 4. 历史：9 个题材，考据底线与 [改] 在
test('历史在 9 个题材里（考据是底线、本局统一语感 [改]）', () => {
  for (const id of ['history-farming', 'history-imagined-dynasty', 'history-court-politics', 'history-court-drama', 'history-military', 'history-commerce', 'history-household-drama', 'historical-romance']) {
    expect(rules(id)).toContain('**历史：**考据是底线：服饰形制、饮食作物、称谓避讳、货币购买力、官制律法、建筑格局、疫病医疗、交通耗时');
    expect(rules(id)).toContain('本局统一语感。[改：全书→本局]');
    expect(rules(id)).toContain('不篡改定论性史实');
    expect(rules(id)).not.toContain('全书统一语感');
  }
});

// 5. 现实 / 都市：5 个题材
test('现实/都市在 5 个题材里（小切口、生活账本）', () => {
  for (const id of ['business', 'entertainment', 'campus', 'marriage', 'modern-romance']) {
    expect(rules(id)).toContain('**现实 / 都市：**小切口、深挖掘');
    expect(rules(id)).toContain('生活账本（房租、社保、KPI、医药费、人情）必须扎实');
    expect(rules(id)).toContain('社会议题不站队、不说教，把复杂交给不同立场的命运碰撞');
  }
});

// 6. 恐怖 / 惊悚：3 个题材
test('恐怖/惊悚在 3 个题材里（未知比已知可怕、走廊尽头）', () => {
  for (const id of ['east-rule-horror', 'east-haunted-tales', 'east-folklore']) {
    expect(rules(id)).toContain('**恐怖 / 惊悚：**心理压迫起势，再推生理寒意');
    expect(rules(id)).toContain('未知永远比已知可怕，前期不许把怪物全貌推到强光下');
    expect(rules(id)).toContain('他明知走廊尽头有东西，却因为不得不去的理由，必须一步步走过去');
    expect(rules(id)).toContain('他怕的不是鬼，是自己埋过的东西');
  }
});

// 7. 仙侠 / 武侠：v1.3.115 拆开，各写各的，不再共用「武侠 / 仙侠」一节
test('仙侠与武侠分开写（仙侠只写修仙、武侠只写江湖，共用标题没了）', () => {
  expect(rules('xianxia')).toContain('**仙侠：**仙法体系明确来源、层级、修习条件、消耗与边界');
  expect(rules('xianxia')).toContain('斗法呈现境界差、流派特点');
  expect(rules('xianxia')).toContain('不强制苦难、背叛、断念或走火入魔');
  expect(rules('xianxia')).not.toContain('**武侠 / 仙侠：**');
  expect(rules('wuxia')).toContain('**武侠：**武学体系明确来源、层级、修习条件、消耗、相生相克');
  expect(rules('wuxia')).toContain('打斗打出流派特点');
  expect(rules('wuxia')).toContain('武功精进必经失去、背叛、断念或走火入魔的真实关隘');
  expect(rules('wuxia')).not.toContain('**武侠 / 仙侠：**');
  expect(rules('wuxia')).not.toContain('境界差');
  expect(rules('wuxia')).not.toContain('仙法');
});

// 8. 末世 / 生存：2 个题材
test('末世/生存在 2 个题材里（生存硬逻辑、丢掉一点东西）', () => {
  for (const id of ['apocalypse-survival', 'post-apocalyptic-rebuilding']) {
    expect(rules(id)).toContain('**末世 / 生存：**生存硬逻辑高于一切');
    expect(rules(id)).toContain('拒绝无敌外挂，每次从死人堆爬出来都要丢掉一点东西');
  }
});

// 9. 机制型：4 个题材
test('通用玩法规矩在玩法里（因果、取舍、按自身逻辑行动）', () => {
  // v1.3.117 玩法从题材里剥离：机制型三句是玩法的通用规矩，搬进 mechanisms.ts，
  // 选了任何玩法都贴；网游题材的规则里原来那段原样留着（题材规则不动）。
  // R13：通用规矩改成妄想目标+不可妥协规则+验收标准；“不可降维碾压”仍在穿越玩法自己的规则里，
  // 网游题材规则里的“不许一路降维碾压”原句仍在。
  expect(mechanismRules('rebirth')).toContain('因果可回看');
  expect(mechanismRules('system')).toContain('每人按自身逻辑行动');
  expect(mechanismRules('time-travel')).toContain('不可降维碾压');
  for (const id of ['infinite', 'transmigration', 'time-loop', 'time-travel', 'rebirth', 'system', 'harem'] as const) {
    expect(mechanismRules(id)).toContain('尊重设定与承诺');
  }
  expect(rules('online-game')).toContain('**机制型（穿越 / 重生 / 系统 / 快穿，可叠加）：**动笔前三问：为什么偏偏选中他、使用的真实代价是什么、规则边界与失效条件在哪');
  expect(rules('online-game')).toContain('限制比能力精彩：写清系统不能干什么、何时失灵、任务误判或违约有何不可逆惩罚');
  expect(rules('online-game')).toContain('不许一路降维碾压');
});

// 10. 一个题材对上多个类型时，各类型全文都贴，不许只贴一个（v1.3.115：东方玄幻已删，
// 东方玄幻曾是唯一同时对上奇幻/玄幻与武侠/仙侠的题材；现仙侠/武侠各只有自己一节）
test('多类型题材各类型全文都贴（古代言情、现代言情、婚恋家庭；东玄已删）', () => {
  expect(rules('east-myth')).toContain('**奇幻 / 玄幻：**规则四问');
  expect(rules('xianxia')).toContain('**仙侠：**仙法体系明确来源');
  expect(rules('wuxia')).toContain('**武侠：**武学体系明确来源');
  expect(rules('historical-romance')).toContain('**言情：**先排事件时间轴');
  expect(rules('historical-romance')).toContain('**历史：**考据是底线');
  expect(rules('modern-romance')).toContain('**言情：**先排事件时间轴');
  expect(rules('modern-romance')).toContain('**现实 / 都市：**小切口、深挖掘');
  expect(rules('marriage')).toContain('**言情：**先排事件时间轴');
  expect(rules('marriage')).toContain('**现实 / 都市：**小切口、深挖掘');
});

// 11. 子类型映射：只贴与该题材有关的那一行；电竞只有行、没有母类型全文
test('子类型映射行在对应题材里（竞技/职场/种田/宫斗）', () => {
  expect(rules('esports')).toContain('子类型映射：竞技 → 武侠 / 都市的“体系 + 对手 + 赛制”变体；核心是训练账、规则漏洞、临场判断；专项手法见 §12.19。');
  expect(rules('esports')).not.toContain('**武侠 / 仙侠：**武学或仙法体系明确来源');
  expect(rules('business')).toContain('子类型映射：职场 → 现实都市；核心是利益链、汇报线、背锅与晋升路径。');
  expect(rules('history-farming')).toContain('子类型映射：种田 → 末世 / 历史 / 奇幻的“资源积累”变体；核心是账本、时间、天灾与人情。');
  expect(rules('post-apocalyptic-rebuilding')).toContain('子类型映射：种田 → 末世 / 历史 / 奇幻的“资源积累”变体；核心是账本、时间、天灾与人情。');
  // v1.3.117：后宫已从题材里剥离成玩法，“宫斗 → 历史 / 女频”那行跟着题材一起撤了
  // v1.3.117：无限流已从题材里剥离成玩法，“无限流 → 机制型”那行跟着题材一起撤了
  expect(rules('xianxia')).not.toContain('子类型映射：');
  expect(rules('campus')).not.toContain('子类型映射：');
});

// 12. 跨类型融合：三条都没有题材同时对上两个母类型，一条不贴
test('跨类型融合三条不在任何题材里', () => {
  for (const id of Object.keys(GENRES)) {
    expect(rules(id)).not.toContain('爱意本身是调查的最大障碍');
    expect(rules(id)).not.toContain('笑点从极端稀缺下的荒诞求生规则里长出来');
    expect(rules(id)).not.toContain('技术冲击必须被当时的制度与人心消化，不许一键现代化');
  }
});

// 13. 通用合同四份文件里一个题材专属词都没新增（grep 断言）
test('通用合同四份文件不含本批题材专属句', () => {
  for (const phrase of ['公平线索', '红鲱鱼', '核心科技假说', '考据是底线', '规则四问', '生存硬逻辑', '动笔前三问', '专项手法见 §12.19', '反转前两处伏笔', '类型硬手法', '爱意本身是调查的最大障碍', '相生相克']) {
    expect(CORE_RULES).not.toContain(phrase);
    expect(storyBookAll).not.toContain(phrase);
    expect(plotBookAll).not.toContain(phrase);
    expect(DIRECTOR_MANUAL).not.toContain(phrase);
  }
});

// 14. 31 个题材 id 全在 genres.ts 里；每题材恰好一节，在末尾，旧七节都在
test('31 个题材全在，类型硬手法每题材恰好一节、在末尾、旧七节未动（仙侠追踪台账改名后台状态锚）', () => {
  const ids = ['xianxia', 'east-rule-horror', 'history-farming', 'modern-romance', 'historical-romance', 'youth-romance', 'apocalypse-survival', 'criminal-investigation', 'east-city-abilities', 'history-imagined-dynasty', 'east-haunted-tales', 'east-folklore', 'post-apocalyptic-rebuilding', 'history-court-politics', 'entertainment', 'marriage', 'business', 'history-court-drama', 'wuxia', 'east-myth', 'campus', 'espionage', 'social-mystery', 'psychological-mystery', 'history-military', 'history-commerce', 'history-household-drama', 'forensics', 'online-game', 'esports', 'treasure-expedition'];
  expect(Object.keys(GENRES).sort()).toEqual(ids.sort());
  expect(Object.keys(GENRES).length).toBe(31);
  for (const id of ids) {
    const r = rules(id);
    expect(r.split('**类型硬手法：**').length - 1).toBe(1);
    expect(r.indexOf('**类型硬手法：**')).toBeGreaterThan(r.indexOf('**冲突升级：**'));
    for (const s of SEVEN) {
      // R13：只有仙侠把“追踪台账”改名“后台状态锚（按需维护）”，其余 30 个题材仍是追踪台账。
      if (s === '**追踪台账：**' && id === 'xianxia') expect(r).toContain('**后台状态锚（按需维护）：**');
      else expect(r).toContain(s);
    }
  }
});

// 15. 科幻 / 喜剧 / 同人三个类型的全文不在任何题材里（31 题材里无对应题材，先空着）
test('科幻/喜剧/同人全文不在任何题材里', () => {
  for (const id of Object.keys(GENRES)) {
    expect(rules(id)).not.toContain('**科幻：**先立一个核心科技或法则假说');
    expect(rules(id)).not.toContain('**喜剧：**笑点从人物偏执的执念');
    expect(rules(id)).not.toContain('**同人 / 衍生：**先划两条线');
  }
});
