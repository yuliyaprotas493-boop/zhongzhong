// 三层加载 L1/L2（v1.3.130 决定04）：
// L0 常驻核心合同（文学总则）在 CORE_RULES 里；首轮/重试轮的极简合同放总则原文三句核心句（fallbackPrompt.ts）。
// L1 程序按情境注入：下面 12 类情境 → 对应三书章节。只用章节细纲（适配表）、剧情状态（悬钩册、章余量）、
//   玩家输入与上轮正文（focus）做轻量关键词匹配，绝不为选书再发一次大模型请求。
//   每轮至多注入 2 个章节；段落级裁剪由 tier 的 max（3000 字）管。
// L2 三书目录索引精简后常驻（BOOK_INDEX_LINES）：只列章名 + 读法，详细内容按需读读工具。
//   故事书/情节书的读工具只在仙侠局提供（题材作用域），非仙侠局的索引里不列这两本，L1 也不注这两本的章节。
import { STORY_BOOK } from '../text/storyBook';
import { STORY_PLOT } from '../text/plotBook';

export interface ScenarioSignals {
  phase: 'character' | 'life' | 'ended';
  lifeRounds: number;
  /** 本章还差多少字满章；非人生阶段为 Infinity。 */
  chapterRemaining: number;
  /** 悬钩册有内容。 */
  hasHooks: boolean;
  /** 玩家输入 + 上轮正文后三行。 */
  focusText: string;
  /** 适配表（章节细纲/剧情状态）。 */
  outlineText: string;
}

type StoryChapter = keyof typeof STORY_BOOK;
type PlotChapter = keyof typeof STORY_PLOT;
type SectionRef = { book: '故事书'; chapter: StoryChapter } | { book: '情节书'; chapter: PlotChapter };

/** L2：三书目录索引（精简后常驻）。xianxia=false 时不列故事书/情节书（其读工具不在该题材提供）。 */
export function bookIndexLines(xianxia: boolean): string[] {
  const lines: string[] = [];
  if (xianxia) {
    lines.push('故事书（15 章）：主持总则 / 每轮流程 / 授权与暂停 / 行动选择 / 正文与人物 / 结算 / 写法 / 开局与创角 / 世界构建 / 设定特化区 / 取名 / 争抢与结盟 / 态度对照 / 诗 / 拍卖与竞价');
    lines.push('情节书（17 章）：总责 / 故事线账 / 钩子埋用收 / 新人物 / 新事物与消息 / 意外剧情 / 关系与物品归属 / 比重回看 / 卷宗心法 / 世界事件账 / 收获与反馈 / 人物驱动 / 阶段大纲 / 叙事调度 / 战斗与善后 / 主动履职 / 自动办理边界');
  }
  lines.push('组件书（4 章）：导演合同参考手册 / 图鉴注册 / 输出协议 / 界面适配');
  lines.push('世界逻辑书（16 章）：天赋与灵根 / 境界差与越阶 / 异象与异常 / 灵石与购买力 / 功法 / 跟随、收徒与结盟 / 宗门与势力 / 人物内核→行为 / 时间尺度 / 资源与代价 / 态度对照 / 信息与误判 / 斗法与克制 / 禁制与险地 / 名声与传言 / 术语表');
  lines.push(xianxia
    ? '读法：要细读哪章，就调对应工具一次读一章——故事书用 read_story（参数 section=章名），情节书用 read_plot，组件书用 read_components，世界逻辑书用 read_world_logic；技能正文用 read_skill（参数 name=技能名）。'
    : '读法：要细读哪章，就调对应工具一次读一章——组件书用 read_components（参数 section=章名），世界逻辑书用 read_world_logic；技能正文用 read_skill（参数 name=技能名）。');
  return lines;
}

const has = (text: string, words: readonly string[]): boolean => words.some(word => text.includes(word));

/**
 * L1：12 类情境 → 三书章节。顺序即优先级；每轮至多 2 个章节。
 * 创角/开局规则按阶段与轮数判；其余按 focus+适配表的关键词判；章节收束按章余量判；连续性检查按悬钩册判。
 */
export function matchScenarioSections(sig: ScenarioSignals): SectionRef[] {
  const text = sig.focusText + '\n' + sig.outlineText;
  const hits: SectionRef[] = [];
  const push = (sections: readonly SectionRef[]) => {
    for (const s of sections) if (!hits.some(h => h.book === s.book && h.chapter === s.chapter)) hits.push(s);
  };
  // 1 创角
  if (sig.phase === 'character') push([{ book: '故事书', chapter: '开局与创角' }]);
  // 2 开局规则
  if (sig.phase === 'life' && sig.lifeRounds === 0) push([{ book: '故事书', chapter: '世界构建' }]);
  // 10 专项规则（按关键词分章）
  if (has(text, ['取名', '起名'])) push([{ book: '故事书', chapter: '取名' }]);
  if (has(text, ['作诗'])) push([{ book: '故事书', chapter: '诗' }]);
  if (has(text, ['拍卖', '竞价'])) push([{ book: '故事书', chapter: '拍卖与竞价' }]);
  if (has(text, ['结盟', '争抢'])) push([{ book: '故事书', chapter: '争抢与结盟' }]);
  // 9 战斗突破
  if (has(text, ['战斗', '比试', '斗法', '突破', '闭关', '动手', '交手', '拼杀', '厮杀', '法术', '剑气', '刀光'])) push([{ book: '情节书', chapter: '战斗与善后' }]);
  // 5 重大冲突
  if (has(text, ['决裂', '背叛', '翻脸', '反目', '断绝', '报复'])) push([{ book: '情节书', chapter: '意外剧情' }, { book: '情节书', chapter: '钩子埋用收' }]);
  // 3 人物交锋
  if (has(text, ['交锋', '对峙', '谈判', '博弈', '算计', '试探', '争执', '争吵', '对质', '施压', '威胁', '逼问'])) push([{ book: '情节书', chapter: '人物驱动' }]);
  // 6 情节与博弈
  if (has(text, ['谋划', '布局', '设局', '筹码', '借力', '交易', '阴谋'])) push([{ book: '情节书', chapter: '叙事调度' }]);
  // 7 情感场景
  if (has(text, ['亲情', '友情', '爱情', '喜欢', '婚嫁', '恩怨', '相爱', '情意', '情义', '动情', '心意'])) push([{ book: '情节书', chapter: '关系与物品归属' }]);
  // 8 心理与关系
  if (has(text, ['心事', '心理', '情绪', '心境', '信任', '关系', '担忧', '犹豫', '害怕', '想念', '愧疚', '内疚'])) push([{ book: '故事书', chapter: '正文与人物' }]);
  // 4 人物塑造
  if (has(text, ['认识', '遇见', '新来', '初见', '登场', '新人', '陌生', '第一次见'])) push([{ book: '情节书', chapter: '新人物' }]);
  // 11 章节收束（本章快满时）
  if (sig.phase === 'life' && sig.chapterRemaining < 300) push([{ book: '情节书', chapter: '比重回看' }, { book: '情节书', chapter: '阶段大纲' }]);
  // 12 连续性检查（有未了结的钩子时）
  if (sig.hasHooks) push([{ book: '情节书', chapter: '卷宗心法' }]);
  return hits.slice(0, 2);
}

/** L1 tier 的行：每章按段落拆行，首行带【书·章】标记；裁剪由 tier max 管。 */
export function scenarioTierLines(sig: ScenarioSignals): string[] {
  const lines: string[] = [];
  for (const section of matchScenarioSections(sig)) {
    const text = section.book === '故事书' ? STORY_BOOK[section.chapter] : STORY_PLOT[section.chapter];
    if (!text) continue;
    const paras = text.split('\n').map(line => line.trim()).filter(Boolean);
    paras.forEach((para, index) => lines.push(index === 0 ? '【' + section.book + '·' + section.chapter + '】' + para : para));
  }
  return lines;
}
