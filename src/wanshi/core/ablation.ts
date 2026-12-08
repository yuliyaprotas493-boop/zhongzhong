// v1.3.132 提示词消融实验（绽 2026-12-06 18:31 定：从加提示词转向做减法）。
// 把 v1.3.130 的四项改动各做成一个开关，E0 恢复 69 分基线的实际提示词组装方式作对照。
// 129 版文本逐字取自回归基线存档（work/regression/results/1.3.129/*-system.md），
// 即 1.3.129 实际发给模型的系统提示词，不是凭记忆复写。
// 边界：消融只管提示词组装。130 在 engine.ts 里删掉的五处补选项机制（OPTIONS_REGEN_NOTE、
// fallbackDirectionOptions、optionsRegenNote、requiredBase 注入、repair-options）没有恢复——
// 那些是模型 0 选项时的兜底流程，不进提示词；这是 E0 与真 1.3.129 唯一的已知差别。
// 132 P0 的提示词项（沉默句、[账]结算句、沉默守卫）已按 factAnchor 开关隔离：E0–E5 不带，
// E6 与生产默认带（绽 2026-12-06 19:05 定：E0 必须是真正的基线，E0–E5 不混入 E6 修复，
// 最终上线版必须包含 P0 修复）。ledger 的方向校验是解析器校验（只拦矛盾入账），
// 不进提示词、跨组恒定，不混淆组间比较。directorCompliance.ts 的选项检查口径（审计用，不进生成）也不动。
import { CORE_RULES } from '../text/coreRules';
import { OPENING_MODULE } from '../text/openingBook';
import { SETTLEMENT_EXPERIMENT_KEY } from '../text/storageKeys';
import type { StorageLike } from './kernel/adapters/browserEventStore';

export interface AblationConfig {
  /** 130-01：选项机制（合同选项节 + 极简合同首行/[选]格式行） */
  options130: boolean;
  /** 130-02：修仙长期主线规则句（genres.ts 仙侠 rules 首句） */
  genre130: boolean;
  /** 130-03：开局第 1 轮问答规则（openingBook.ts 第 12 行） */
  opening130: boolean;
  /** 130-04：三层加载（L0 总则三句 + L1 情境注入 + L2 目录索引） */
  layers130: boolean;
  /** E5：精简文学核心——只保留必要创作原则（总则原文三句进极简合同），不带 130 其余改动 */
  literaryCore: boolean;
  /** E6：首轮事实锚定 + 稳定性修复（v1.3.132 P0 已落地，生产默认开）。
      同时是 P0 提示词项的开关：沉默句、[账]结算句、沉默守卫只在 factAnchor 开时出现，
      E0–E5 不混入 E6 的稳定性修复（绽 2026-12-06 19:05 定）。 */
  factAnchor: boolean;
  /** E7：极简小说创作架构（五部分，见 core/minimalPrompt.ts；不走 requestContext，harness 单独组装） */
  minimal: boolean;
  /** E8/E9：四行计划（[计]）是否要求生成。false 时 coreRules 与极简合同里不再要求写 [计]；
      解析器照旧解析 [计] 行（旧档兼容），裸标签行由解析器兜底隔离。生产默认 true。 */
  planLines: boolean;
  /** E10：本轮不供给任何工具（只发系统提示词 + 玩家输入，模型直接写正文）。生产默认 false。 */
  noTools: boolean;
  /** E11：只供给读工具（5 个），不给 tool_search；每轮工具调用预算 2 次，用完强制无工具续写。生产默认 false。 */
  limitedTools: boolean;
  /** E12：极简路径额外注入程序组装的结构化事实卡（见 core/factCards.ts）。生产默认 false。 */
  factCards: boolean;
  /** E9：弱化章节细纲强制性——卷宗里的章节条目只是方向参考，不必逐条兑现。生产默认 false。 */
  weakOutline: boolean;
  /** E13：启用流式轮次结算；缺省关闭。 */
  settlement?: boolean;
}

/** E13：极简 + 结算。提示词与保存管线共用这一判定（TurnOptions.ablation 的唯一来源）；
    与 minimalPrompt.ts 里的内联判定（minimal + factAnchor + !planLines + weakOutline + noTools
    + !factCards + !limitedTools）对全部现有预设同值——只有 E13 预设同时满足两边。 */
export function isE13Ablation(ablation: AblationConfig): boolean {
  return ablation.minimal && ablation.settlement === true;
}

function resolveSwitchStorage(provided?: StorageLike | null): StorageLike | null {
  if (provided) return provided;
  try {
    const ls = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') return ls;
  } catch { /* 取不到就当没有开关记录 */ }
  return null;
}

/**
 * 078b-3 E13 实验开关（设置「功能试用」页）。没存过 = 关（默认关）；只认 '1' 为开。
 * 口径沿用挂起开关（turnSuspension.ts 的 isSuspendResumeEnabled），默认方向相反。
 */
export function isSettlementExperimentEnabled(storage?: StorageLike | null): boolean {
  const store = resolveSwitchStorage(storage);
  if (!store) return false;
  try {
    return store.getItem(SETTLEMENT_EXPERIMENT_KEY) === '1';
  } catch {
    return false;
  }
}

/** 写 E13 实验开关（'1' 开 / '0' 关，立即落盘）。 */
export function setSettlementExperimentEnabled(enabled: boolean, storage?: StorageLike | null): void {
  const store = resolveSwitchStorage(storage);
  if (!store) return;
  try {
    store.setItem(SETTLEMENT_EXPERIMENT_KEY, enabled ? '1' : '0');
  } catch { /* 写不进去就当没存过，下次读回默认关 */ }
}

/** 生产默认：130 四项全开，文学核心与事实锚定关（与 v1.3.131 行为一致，文风默认 off 另管）。 */
export const ABLATION_DEFAULT: AblationConfig = {
  options130: true, genre130: true, opening130: true, layers130: true,
  literaryCore: false, factAnchor: true, minimal: false, // v1.3.132 P0：事实锚定生产默认开（E0–E5 关，E6/E7 开）
  planLines: true, noTools: false, limitedTools: false, factCards: false, weakOutline: false,
};

const OFF: AblationConfig = {
  options130: false, genre130: false, opening130: false, layers130: false,
  literaryCore: false, factAnchor: false, minimal: false,
  planLines: true, noTools: false, limitedTools: false, factCards: false, weakOutline: false,
};

export type AblationPreset = 'E0' | 'E1' | 'E2' | 'E3' | 'E4' | 'E5' | 'E6' | 'E7' | 'E8' | 'E9' | 'E10' | 'E11' | 'E12' | 'E13';
export const ABLATION_PRESETS: Record<AblationPreset, AblationConfig> = {
  E0: { ...OFF },
  E1: { ...OFF, options130: true },
  E2: { ...OFF, genre130: true },
  E3: { ...OFF, opening130: true },
  E4: { ...OFF, layers130: true },
  E5: { ...OFF, literaryCore: true },
  E6: { ...OFF, factAnchor: true },
  E7: { ...OFF, factAnchor: true, minimal: true },
  // v1.3.134 E8–E12（绽 2026-12-06 21:34 定）：E8 = E0 仅取消 [计]；E9 = E7 取消 [计] + 弱化章节细纲；
  // E10 = E0 仅取消工具供给；E11 = E7 恢复有限工具调用；E12 = E7 + 结构化事实卡。
  E8: { ...OFF, planLines: false },
  E9: { ...OFF, factAnchor: true, minimal: true, planLines: false, weakOutline: true },
  E10: { ...OFF, noTools: true },
  E11: { ...OFF, factAnchor: true, minimal: true, limitedTools: true },
  E12: { ...OFF, factAnchor: true, minimal: true, factCards: true },
  E13: { ...OFF, factAnchor: true, minimal: true, planLines: false, weakOutline: true, noTools: true, settlement: true },
};

// —— 130-01 合同选项节：§二-5 尾句与 §三整段（129 版取自基线 s01-inner-system.md 第 57、63–66 行；130 版跟当前 CORE_RULES） ——
const CORE_RULES_OPTIONS_130_SECTION_2 = '除真正终局外，仅在真实分岔点交还玩家决定；不为制造选项硬添冲突。';
const CORE_RULES_OPTIONS_129_SECTION_2 = '除真正终局外，每轮按既有协议给选项。';
const CORE_RULES_OPTIONS_130_SECTION_3 = `只在剧情抵达需要玩家决定的真实分岔点时，\`[选]\` 给 **5–7 个**有实质区别的行动方向，并保留自由输入；若合理方向不足，不得为满足数量而编造选项。选项服务于玩家自主权，不决定小说的叙事节奏。在既有授权足以继续推进时，完整展开当前剧情，不为提供选项提前截断人物交流、情绪发展或事件过程。没有重大决定需要交还时，允许自然收束或提供继续入口。禁止擅自替玩家作出重大决定。仅 \`[终]\` 真正终局时不出选项。方向是往哪走，不是一个孤立动作；选中后沿该方向多走几步，推到下一个有分量局面再交还选择。每项须有场景依据，写清角色可知的取舍与可能后果，不承诺未知结果。关系、情感、态度、价值与生活方向也可构成实质选择；有意义的等待、拒绝或暂不表态可以成立，不强求资源收益或风险。避免虚假分支、无意义微动作及硬凑选项。方向由目标、人物动机与处境生长，可偏离细纲但不得越权。`;
const CORE_RULES_OPTIONS_129_SECTION_3 = `每轮 \`[选]\` 给 **5–7 个**主角能执行的方向，并保留自由输入；仅 \`[终]\` 真正终局时不出选项。方向是往哪走，不是一个孤立动作；选中后沿该方向多走几步，推到下一个有分量局面再交还选择。每项须有场景依据，写清角色可知的取舍与可能后果，不承诺未知结果。关系、情感、态度、价值与生活方向也可构成实质选择；有意义的等待、拒绝或暂不表态可以成立，不强求资源收益或风险。避免虚假分支、无意义微动作及硬凑选项。方向由目标、人物动机与处境生长，可偏离细纲但不得越权。`;

// 132 P0 两句协议句（绽定 E0–E5 不混入 E6 修复；生产默认开，最终上线版包含）。
// 沉默句是 coreRules.ts 授权节末尾追加的；结算句是 [账] 行末尾追加的；去掉即还原 129 原文。
export const P0_SILENCE_SENTENCE = '玩家沉默、只看、等待不构成新授权：不因此让主角离场、交易、撒谎、承诺或采取重大行动；只写观察、反应与等待本身。';
export const P0_SETTLEMENT_SENTENCE = '交易写清买方、卖方、物品、付款方、收款方、金额、币种；卖出记收、买入记支，方向与依据一致，矛盾的不入账（进待核对）。';

// —— E8/E9：取消四行 [计]（绽 2026-12-06 21:34 定，待废弃机制，不是优化） ——
// 合同里要求写 [计] 的是三处：§二-2 四行计划、§五输出顺序、§五 [计] 格式行。
// planLines 关时：§二-2 换成一句“不写计划”（显式否定，比只删更干净——模型按别的文本仍可能照习惯写）；
// 顺序行去掉“四行 [计] →”；格式行整行删掉。导演手册与组件书里的 [计] 条目不动：
// 它们是协议说明（解析器仍解析 [计]，旧档兼容），不是“写”的指令；若 E8 仍漏 [计]，
// 再查是不是模型读了手册跟去的。解析器兜底见 parser.ts（裸标签行并进计划块）。
function stripPlanLines(text: string): string {
  return text.split('\n').map(line => {
    if (line.startsWith('2. **四行计划**：')) return '2. **不写计划**：直接写正文，不先列经营、篇幅、人物、主角所知；不写 `[计]` 行。';
    if (line.includes('通常顺序：四行 `[计]` → ')) return line.replace('通常顺序：四行 `[计]` → ', '通常顺序：');
    if (line.startsWith('- `[计] 经营')) return '';
    return line;
  }).join('\n');
}

export function coreRulesFor(ablation: AblationConfig, source = CORE_RULES): string {
  let text = ablation.options130 ? source : source
    .replace(CORE_RULES_OPTIONS_130_SECTION_2, CORE_RULES_OPTIONS_129_SECTION_2)
    .replace(CORE_RULES_OPTIONS_130_SECTION_3, CORE_RULES_OPTIONS_129_SECTION_3);
  if (!ablation.planLines) text = stripPlanLines(text);
  if (!ablation.factAnchor) {
    text = text.replace(P0_SILENCE_SENTENCE, '').replace(P0_SETTLEMENT_SENTENCE, '');
  }
  return text;
}

// —— 130-02 仙侠 rules 首句（129 版取自基线 s01-inner-system.md 第 104 行） ——
const GENRE_RULES_XIANXIA_130 = '仙侠世界有境界（引气→化神）、灵根灵石、寿元上限与飞升传说；宗门、坊市、世家是背景，修仙规则约束能力与资源，但不预设角色必以修炼或治理为主线。人物可为亲情、友情、恩怨、求生、师承、情感、信念或世俗责任行动，这些也能推动长篇；不要求每章获得修为、资源或能力进展。修行进入剧情时遵守境界、功法、条件、耗时、消耗与风险，允许受阻、无进展或暂缓；突破与代价依本局因果，不套固定失去、背叛、断念或顿悟流程。机缘有来路、条件、时限与代价，人物选择会改变关系和处境。';
export const GENRE_RULES_XIANXIA_129 = '仙侠就是修仙：有境界（引气→化神）、有灵根灵石、有寿元上限，化神之上可飞升；宗门、坊市、世家是背景，每章都要有修仙的进展（境界、灵根、灵石、寿元、机缘）。机缘有来源、时限和代价；救人也会改变此后谁肯为你说话。';

export function genreRulesFor(rules: string, ablation: AblationConfig): string {
  if (ablation.genre130) return rules;
  return rules.replace(GENRE_RULES_XIANXIA_130, GENRE_RULES_XIANXIA_129);
}

// —— 130-03 开局问答规则（R13：openingBook.ts 开局写法末段问答句；129 版取自基线 s06-opening-system.md 第 104 行） ——
const OPENING_MODULE_LINE_130 = '可答之事按人物所知、现实条件、意愿和因果处理；未知可暂存，但不可为悬念藏起当前理解必需信息。';
export const OPENING_MODULE_LINE_129 = '- 第 1 轮主角问出口的问题，当轮就要给一个能算账的回答：不许用“现在报不出数”“眼下不能作准”“等回话”这类话把答案推到以后；回答要让玩家能掂量轻重、算清利害。';

export function openingModuleFor(ablation: AblationConfig): string {
  if (ablation.opening130) return OPENING_MODULE;
  return OPENING_MODULE.replace(OPENING_MODULE_LINE_130, OPENING_MODULE_LINE_129);
}

// L0 总则原文三句（逐字照抄 coreRules.ts 总则原文；与 fallbackPrompt.ts 两份极简合同第 2 行同一文本）。
export const LITERARY_CORE_SENTENCES = "玩家授权决定行动边界；主持写人物驱动、因果连贯的互动长篇，而非任务回执。关键言行由该人物实际相信的证据、局部知识、当前计划或关系史中真正起作用的一两项生成；若换个名字仍可互换，就回到其依据重写，不靠口头禅或完整主题句区分人物。 主持还须主动生成有因果的戏剧进展，不只等待玩家提供事件：从已确立的欲求、阻力、规则与利益中选出最值得展开的一条，使人物行动改变局势并留下后果；不要求每轮高潮或固定节拍。反转须有可信前因并留有可辨认的依据；不要求固定数量的伏笔；伏笔兑现须能回指前证；无前证的转折如实作为新信息/意外，不事后伪造铺垫。授权按对象/材料、目的、接收者/受众、渠道/媒介、操作类型（讨论、邀请、播放、引用、复制、转发、张贴、公开等）及条件核验；讨论是否公开不等于公开发布、张贴、招募、扩大受众或实际播放/分发；扩展前须说明具体对象和材料并取得授权，不得事后追认；只暂停越界一步，其余授权内行动继续。权限判断留在后台，不让角色复述玩家指令或规则、不列未发生的越界动作；[计]与[摘要]只记本轮实际变化，稳定边界沿用。场景已由行动、对白、取舍或后果表达的情绪/关系，不另加换词解释；只有新事实、因果、认知或后续影响才保留阐释，强落点后不加释义尾声；若有新段，须带来新行动、信息、选择或后果。场景已完成离场、交接、决定或自然收束后，不重复同一场景的第二次告别/收尾，也不倒回已结束时点；重新起段须有独立新事件及其因果。每章只留一个最有力的叙事落点；强落点后停止正文，不叠加第二段余波、象征、消息或总结。协议块照常输出，不算第二个叙事结尾。未决事项后台记录当前状态及下次可改变状态的条件；仅在证据、代价、立场、期限或决定条件实质变化时重提，未变则让其静默推进，不在章尾、[计]或[摘要]重述。同一旧问题不循环充当章末钩子；章末随本章新行动、后果或自然收束落点。只删解释回声，不删人物行动、对白、阻碍、取舍、线索、因果和后果。长篇承接仍生效的目标、关系、承诺、处境或后果；玩家改向或阶段自然收束时清楚换挡，目标解决后由真实余波开启下一步，不硬拖旧线、不跳成事项清单。核验、登记、复议只在改变选择、关系或现实代价时入戏；文风自然，不强造冲突或替玩家决定重大立场。\nR18 v35补充：配角有自己的目标、限制、关系与行动，不按主角需要自动配合；世界在镜头外继续，但只在影响选择、信息、关系、风险、资源或生活质感时进入当前场景，不按频率打断或开支线。广义利己主义、独立判断与人物差异是全篇默认；极端冷酷利己人格、规则博弈、多视角与紧凑白描按题材/用户设定选择，不是默认要求；启用博弈时，提前建立规则、情报来路、筹码、成本和对手反制，所有破局回指已有铺垫。重大冲突可从环境、规则、伏笔、反制或多方行动中自主取用合适机制；它们不是触发条件或必走清单，可组合、改造或不用。紧凑档压缩纯冗余而不删人物、情绪、因果与有效氛围。独占式恋爱 AIRP 仅在用户明确选择时加载，遵守指定关系边界，不用第三方制造嫉妒或无因打断亲密场景。";
