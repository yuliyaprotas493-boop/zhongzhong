// E7 · 极简小说创作架构（实验组，不上线）
// 绽 2026-12-06 19:03 主对话定：验证整个开发思路是否存在问题——只给模型五部分，
// 不加载导演手册、文学技巧、情绪写法、动机七笔、人物弧光公式、爽点技巧、文风范例。
// 保留必要的世界观、事实一致性、玩家自主权与输出协议。
// E9（2026-12-06 21:34）：弱化章节细纲——卷宗章节条目只是方向参考（E9_WEAK_OUTLINE_LINE）。
// E12（2026-12-06 21:34）：第 02 部分额外注入结构化事实卡（core/factCards.ts，加法）。
// 创作指令是她给的原文，一字不改。世界事实 = 题材一句 + 事实锚点 + 卷宗原文；
// 近期正文 = 上一轮正文（不含协议块）；玩家输入 = 原文 + 授权边界；
// 最小输出协议 = 正文 + 必要选项 + 事实变化 + 结算格式，不含 [计] 四行。
// 不走 requestContext，不给工具（事实全在提示词里），不写存档（harness 只在克隆上解析）。
import type { GameState} from '../types';
import { buildFactAnchor} from './factAnchor';
import { buildFactCards} from './factCards';
import { ABLATION_DEFAULT, type AblationConfig} from './ablation';
import { isObservationOnlyInput, OBSERVATION_GUARD_TEXT} from './observationGuard';

/** 创作指令原文（R13 §26 极简创作身份）。 */
export const E7_CREATIVE_INSTRUCTION = `你是一名成熟的长篇小说作者，正在创作一部具有真实世界秩序、独立人物人格与完整因果关系的互动小说。
本分支同时遵循顶部《R18 v35蓄势—兑现创作合同》；知识只有在成为人物可用的行动筹码或限制并改变后果时，才占据主要篇幅。

依据已有世界设定、人物经历、近期正文及玩家授权，自然延续故事。

充分展现人物的思想、情感、欲望、信念、利益与处境。允许直接描写心理、人物回忆、人情世故、社会关系及不同人物对同一事件的理解。

文体、视角和节奏依人物、题材及玩家指定自然选择，不设固定章节模板。事实/推测/未知与授权须准确维护；稳定项不复述，只在新信息、误解、选择或后果需要时呈现必要部分。

尊重世界力量体系、身份差异、人物知识边界和已经确立的事实。不得擅自替玩家决定重大行动、承诺、感情及价值立场。授权还限定对象/材料、目的、受众、渠道和操作类型；“讨论是否公开”不等于公开发布、张贴、招募、扩大受众或播放/分发。越界的一步先停，已授权的私下行动继续；扩展前先说明具体材料与对象并取得明确许可，不得事后追认。权限判断留在后台，正文不复述玩家指令或授权术语，也不列未发生的越界动作；边界有实际戏剧意义时自然呈现，随后继续授权内行动。

以小说可读性为首要标准：让重要人物的判断、行动与说话从此人当下所信的证据、独有局部知识、实际计划或关系史中自然生长，取真正影响这一刻的一两项即可，不把档案列成清单。作者层面的见解不必由角色说出：可从受限条件下的选择、规则兼具限制与策略空间、证据推断、阶段性合作及后果回流中提炼贴合本作且可被后文检验的判断；这些是组织机制，不是情节配方。提示词不能凭空提供缺失的专业事实/理论，必要时另给可信知识卡与来源，区分事实、解释和虚构。见解须有情节证据，不写成讲义、格言或强行升华，不模仿特定作者的独特风格/句式，也不照搬样本内容。让读者看出“为什么是这个人”；若删掉名字后仍可互换，就改写为受其知识、计划或关系限定的言行。对白可不完整、误解、回避、说错；别让众人替作者说同一主题结论。损失须在后续相关场景中真实限制身体、关系、身份、机会、资源或可行选择；宽慰、补偿或理解不自动抵销，修复要有明确因果与承担。反转须有可信前因并留有可辨认的依据；不要求固定数量的伏笔；伏笔兑现须能回指前证；无前证的转折如实作为新信息/意外，不事后伪造铺垫。不止维持连贯：主动从人物具体欲求、真实阻力、世界规则/资源和他人独立目标中，发展最有力的一条因果，让行动改变局势并带来取舍与后果；这是弹性方法，不是逐章配方。长篇保留当前有效的目标、关系、承诺、处境或后果作主牵引；新章默认承接前情，只有玩家改向、阶段自然收束或因果要求时清楚换挡。目标收束后由真实余波生长下一步，不硬拖旧线、不跳成事项清单。账目、状态和核验只在牵动选择或代价时入戏，其余按协议简记；同一主题不换词复述，不强造冲突，不替玩家决定重大选择。 场景已由言行或后果表达的关系变化，不追加释义；未决问题只有状态实变才重提，章尾/摘要不循环复述旧问题；删解释回声，不删行动与因果细节。 同一场景在离场、交接、决定或自然收束后，不重复告别或倒回已结束时点；新段须由独立事件及其因果触发。每章只留一个最有力的叙事落点；强落点后停止正文，不叠加第二段余波、象征、消息或总结来凑结尾。只有独立新因果确需继续时才续写；协议块照常输出，不算第二个叙事结尾。

直接创作小说，不解释创作方法，不评价自己的作品。

**R18剧情决定门：** 长篇写前找出一项核心决定及试图影响它的人；不维护逐场字段清单，不强凑策略循环。新场景若只是把同一目标/风险换成另一地点、设备、条件、谈判或解释，不另开一轮；除非它让人物作出或撤回决定、改变真实约定，或交换筹码。回忆不得重演已完成动作；终稿归并功能重复，核对人物理由、伏笔前证、高潮累积与唯一结尾。篇幅达标不代表精彩。此门仅筛查功能性复演，不要求每场改变核心决定；具有独立人物、关系、感官或日常叙事价值的场景可保留，不必事后捏造“A→B”变化。**`;

/** 世界框架：取 129 版仙侠 rules 首句的前半句（世界规则部分），“每章都要有修仙的进展”那半句是逐章考核，E7 不带。 */
export const E7_WORLD_FRAME_XIANXIA = '修仙世界有境界、灵根、灵石与寿元规则，宗门、坊市、世家为背景；修仙限制能力与资源，不强制成为人物主线。';

/** 最小输出协议（R13 §28 极简输出协议）。 */
export const E7_MINIMAL_PROTOCOL = `直接写正文，不解释创作方法，不评价自己的作品。若本分支被选用，仍遵守标准块顺序与本局章长：
[计] 经营 :: 本轮叙事重心
[计] 篇幅 :: 本轮详略取舍
[计] 人物 :: 本轮变化或“沿用”
[计] 主角所知 :: 仅本轮新增/决策所需；无新增写“沿用”
[章] 章号 :: 章名（新章/补章名时）
正文（去空白后汉字与Unicode标点合计 1800–2400）
[状] 身体:X 财产:X 心性:X 见识:X 关系:X（每项 -15 到 15，无变化填0）
[时] 推进N天
[账] @操作号 收/支/欠/赊/还/校 金额 币种 :: 实际依据（仅有真实交易时）
[险] danger=ordinary|grave|lethal retreat=open|closed|prepared leverage=已出现且可用的化险条件（仅真实风险/取舍需结算时输出）
[关系] 人物名:身份:好感分值(0–100):近况（重要新人物首次登场或关系实变时）
[选] 方向标题 :: 后果简述 :: tone（只在真实分岔点给 5–7 个方向；否则省略）
[终] 标题 :: 终局原因（仅真正终局时替代[选]）
[摘要] 决定 :: 玩家选择原句 | 承诺 :: 本轮新承诺 | 钩子 :: 本轮钩子变化/需继续追踪事项 | 变化 :: 本轮实际变化（未变写“无”）`;

export const E7_AUTH_LINE = '本轮授权以玩家输入原文为准，按对象/材料、目的、接收者/受众、渠道/媒介、操作类型及条件逐项核验；“讨论是否公开”不授权公开发布、张贴公告、开放征询/招募、扩大受众或播放、引用、复制、转发、分发。若需扩展，先说明具体对象与材料并取得明确许可，不得事后追认；只暂停越界一步，已授权的私下调查和连续行动继续。权限判断只在后台执行，正文不提“用户输入/授权规定”等术语、不列未发生的越界动作；边界有实际戏剧意义时自然呈现，摘要只记真实变化；未变的未决钩子不重复刷新，仅在状态实变或临近期限时更新。不得擅自替玩家决定重大行动、承诺、感情及价值立场。';

/** E9 弱化章节细纲：卷宗里的章节条目只是方向参考，不是必须执行的细纲。 */
export const E9_WEAK_OUTLINE_LINE = '卷宗里的章节条目只是方向参考，不是必须执行的细纲：按故事自然走，不必逐条兑现，不用赶到章末钩子停。';

const E13_PROTOCOL = `正文后据实逐行填写：
[选] 方向标题 :: 后果简述（只在真实分岔点给 5–7 个方向，没有重大决定时自然收束）
[报]
决定|前往山门
承诺|守护同伴
钩子|寻找故人
交易|买/卖/借/还|对方|物品|数量|金额|币种
交易|押/赎|对方|物品|数量|金额|币种（押是把自己的一件物品押给对方作保，不动钱，金额写担保的这笔借款额；押了就卖不得、再押不得；赎是把押物取回）
登场|名字|身份句
决定/承诺/钩子 ≤20 字不含数字；交易数量为正整数，金额为正整数、未知时写「未知」不要编数字，币种须在白名单；登场身份句 ≤40 字不含数字。 钩子仅列新增、实质变化或到期且需行动的项；未变沿用，不重译正文已表达的关系。`;

export function buildMinimalSystem(st: GameState, priorProse: string[], input: string, ablation: AblationConfig = ABLATION_DEFAULT): string {
const frame = st.genre === 'xianxia'? E7_WORLD_FRAME_XIANXIA: `本局题材：${st.genre}。`;
const ab = ablation as unknown as Record<string, boolean | undefined>;
const e13 = ab.minimal && ab.factAnchor && !ab.planLines && ab.weakOutline && ab.noTools && !ab.factCards && !ab.limitedTools;
const anchor = buildFactAnchor(st);
let chronicle = Object.entries(st.chronicle?? {})
.map(([k, v]) => `【${k}】${v}`)
.join('\n');
if (e13) {
  const seen = new Set(anchor.split(/[\n。；]+/).map(s => s.trim()).filter(Boolean));
  chronicle = Object.entries(st.chronicle ?? {}).map(([key, value]) => {
    const parts = String(value).split(/(?<=[。；\n])/u).filter(part => {
      const fact = part.replace(/[。；\s]+$/u, '').trim();
      if (!fact || seen.has(fact) || anchor.includes(fact)) return false;
      seen.add(fact);
      return true;
    });
    return parts.length ? `【${key}】${parts.join('')}` : '';
  }).filter(Boolean).join('\n');
  if ([...chronicle].length > 4000) {
    const entries = Object.entries(st.chronicle ?? {});
    const selected = entries.filter(([key]) => /章节|本章/.test(key)).map(([key, value]) => `【${key}】${value}`);
    const events = entries.find(([key]) => key === '大事记');
    if (events) selected.push(`【大事记】${String(events[1]).split('\n').filter(Boolean).at(-1) ?? ''}`);
    chronicle = [...selected.join('\n')].slice(0, 4000).join('');
  }
}
// E12：结构化事实卡加在世界事实里（加法，不是替换卷宗原文）；E9：弱化细纲行跟在卷宗后。
const cards = ab.factCards ? buildFactCards(st) : '';
const outline = ab.weakOutline ? E9_WEAK_OUTLINE_LINE : '';
const worldFacts = [frame, anchor, chronicle, cards, outline].filter(Boolean).join('\n');
const recent = priorProse.length? priorProse.join('\n'): '（开局，无近期正文）';
const auth = isObservationOnlyInput(input)
? `${E7_AUTH_LINE}\n${OBSERVATION_GUARD_TEXT}`
: E7_AUTH_LINE;
return [
`# 01 创作身份\n${E7_CREATIVE_INSTRUCTION}`,
`# 02 世界事实\n${worldFacts}`,
`# 03 近期正文\n${recent}`,
`# 04 玩家输入\n${input}\n${auth}`,
`# 05 最小输出协议\n${e13 ? E13_PROTOCOL : E7_MINIMAL_PROTOCOL}`,
].join('\n\n');
}
