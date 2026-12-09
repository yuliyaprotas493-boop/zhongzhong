// 从 v59 移植：系统提示词组装与用户上下文
import { CORE_PROMPT } from '../text/corePrompt';
import { CORE_MIDDLE_V3 } from '../text/coreMiddleV3';
import { CORE_RULES } from '../text/coreRules';
import { BARE_RETRY_CONTRACT, FALLBACK_PROMPT, fallbackPromptFor, minimalContractFor, OPENING_CONTRACT } from '../text/fallbackPrompt';
import { STORY_BOOK } from '../text/storyBook';
import { STORY_SECTIONS } from '../text/storySections';
import { STORY_PLOT } from '../text/plotBook';
import { WORLD_LOGIC_BOOK } from '../text/worldLogicBook';
import { COMPONENTS_BOOK, COMPONENTS_BOOK as COMPONENTS } from '../text/componentsBook';
import { DIRECTOR_MANUAL } from '../text/directorManual';
import { STEPS } from '../text/steps';
import { getGenre, isXianxia } from '../text/genres';
import { getIdentityPool } from '../text/identityPools';
import { genreWorldLogic } from '../text/genreHost';
import { mechanismRules } from '../text/mechanisms';
import { timelineContext, timelineInstructions } from './timeline';
import { CONSEQUENCE_RULES } from '../text/consequenceRules';
import { OPENING_METHODS } from '../text/openingScenes';
import { OPENING_MODULE } from '../text/openingBook';
import { CREATION_RULES } from '../text/creationRules';
import { renderEventCard, renderEventLine, sceneEventEvidence } from './eventLog';
import { buildEventContext, buildFactContext, buildCharacterDigest, detectConflicts, renderPendingConflict } from './factCheck';
import { buildGcContext } from './gc';
import { buildPulseContext } from './pulse';
import { HISTORY_SUMMARY_HEADING, HISTORY_SUMMARY_MAX_BLOCK, historySummaryLines } from './historySummary';
import { OPEN_ITEMS_HEADING, OPEN_ITEMS_MAX_BLOCK, openItemLines } from './openItems';
import { DIRECTOR_HANDOFF_RULES, readDirectorHandoff } from './directorHandoff';
import { buildHookContext, isProseLine } from './hookWorklist';
import { bookIndexLines, scenarioTierLines, type ScenarioSignals } from './scenarioInjection';
import { ABLATION_DEFAULT, coreRulesFor, genreRulesFor, isE13Ablation, openingModuleFor, type AblationConfig } from './ablation';
import { buildMinimalSystem } from './minimalPrompt';
import { buildFactAnchor } from './factAnchor';
import { isObservationOnlyInput, OBSERVATION_GUARD_TEXT } from './observationGuard';
import { buildStyleTier, type StyleMode } from './styleEngine';
import type { ChoiceAuthorization, GameState } from '../types';
import { chapterContext, chapterSize, GENRE_LIFE_STAGE, isLifeStage, LIFE_STAGE, readChapters } from './chapters';
import { LORE_BUDGET, loreLines, type LoreInput } from './loreContext';
import { stateAnchor } from './stateAnchor';
import { powerLines } from './powerTable';
import { characterCoreRows, peekTujian } from './tujian';
import { inspirationLines } from './inspiration';
import { defaultCurrencyFor, ledgerMentionCurrencies, readLedgerAccount } from './ledger';
import { withTransactionRules } from '../text/transactionRules';
import { collectTransactionItemNames, detectTransactionSignal, transactionSignalInputFromState } from './transactionGate';

export const COMPONENT_SECTIONS = ['输出协议', '界面适配', '图鉴注册', '导演合同参考手册'];
export const PLOT_SECTIONS = Object.keys(STORY_PLOT);
export const WORLD_LOGIC_SECTIONS = Object.keys(WORLD_LOGIC_BOOK);
export const BOOKS: Record<string, Record<string, string>> = {
  read_story: STORY_BOOK,
  read_components: COMPONENTS,
  read_plot: STORY_PLOT,
  read_world_logic: WORLD_LOGIC_BOOK,
};

export function booksFor(genre: ReturnType<typeof getGenre>['id']): Record<string, Record<string, string>> {
  // v2.1：非修仙题材也读得到手册（只有手册一章；输出协议/界面适配/图鉴注册是修仙界面专属）。
  return isXianxia(genre) ? BOOKS : {
    read_components: { '导演合同参考手册': DIRECTOR_MANUAL },
    read_world_logic: genreWorldLogic(genre),
  };
}

export interface LoadedRule { section: string; content: string }

export type Workflow = 'A' | 'B';

function registeredWorldEntries(st: GameState): string[] {
  return Object.values(peekTujian(st).entries)
    .filter(({ kind }) => kind === '宗门' || kind === '地点' || kind === '功法')
    .map(({ kind, name, desc, aliases }) => {
      const intro = desc.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1').trim().match(/^[^\r\n。！？!?]+[。！？!?]?/u)?.[0] ?? '';
      const alternate = aliases?.length ? `（别名：${aliases.join('、')}）` : '';
      return `【${kind}】${name}${alternate}：${intro}`;
    });
}

function registeredCharacterCores(st: GameState): string {
  const lines = Object.values(peekTujian(st).entries).flatMap(({ kind, name, aliases, core }) => {
    if (kind !== '人物' || !core) return [];
    const layers = [['已知', characterCoreRows(core.known)], ['隐藏', characterCoreRows(core.hidden)]] as const;
    const facts = layers.filter(([, rows]) => rows.length).map(([label, rows]) =>
      `${label}：${rows.map(([field, value]) => `${field}=${value}`).join('；')}`);
    const names = [name, ...(aliases ?? [])].join('／');
    return facts.length ? [`${names}｜${facts.join('｜')}`.replace(/\s*\r?\n\s*/gu, ' ')] : [];
  });
  return lines.length ? '# 人物内核（仅供主持，写人物前先读。隐藏事实用来推演言行，主角发现后才公开）\n' + lines.join('\n') : '';
}

const spiritStoneAmount = String.raw`(?:\d+(?:\.\d+)?|[一二三四五六七八九十两]+)\s*[块枚]?\s*(?:[下中上]品)?\s*灵石`;
const spiritStoneCost = new RegExp([
  String.raw`(?:付|花费|给|交给|交付|交纳)[^，。！？；,.!?;\n]*${spiritStoneAmount}`,
  String.raw`[花交]\s*${spiritStoneAmount}`,
  String.raw`${spiritStoneAmount}\s*(?:付|花费|花掉|给|交)`,
].join('|'), 'u');

function unsettledCostLines(messages: GameState['messages']): string[] {
  const user = messages.at(-1);
  const assistant = messages.at(-2);
  if (user?.role !== 'user' || assistant?.role !== 'assistant' || /^[ \t]*\[账\]/mu.test(assistant.content)) return [];

  let selected = user.content;
  try {
    const input = JSON.parse(selected)?.玩家输入;
    selected = typeof input === 'string' ? input : '';
  } catch {}
  if (!spiritStoneCost.test(selected)) return [];
  return [`${selected.replace(/\s*\r?\n\s*/gu, '｜')}｜本轮正文未见相应 [账]，由主持决定改付、赊欠或取消`];
}

/** 命名段（内核第二步第四批）：提示词里的一段，交给上下文组装器。
    DeepSeek Harness 的 CommittedSection 正是 name、order、text 三个字段；
    needsRebuild 是压缩后标记的接点（压缩模块在 kernel/compaction.ts 置位）。 */
export interface PromptSection {
  name: string;
  order: number;
  text: string;
  needsRebuild?: boolean;
}

/**
 * 把 requestContext 的 required + tiers 按组装顺序标上名（沿用已有组装顺序：
 * required 按键序在前，tiers 按数组序在后；空段不列入）。
 * 五组归属（只作归类说明，不另建结构）：
 * - 通用合同：contract
 * - 题材规则：genreRules、adaptation、world、rules
 * - 阶段规则：creation、consequences、timeline、chapter、openingModule
 * - 工具说明：toolGuide
 * - 本轮事实：其余 required 与 tiers
 * required 与 tiers 的键名不得重名（现行无重名）。
 */
export function buildNamedSections(
  required: Record<string, string>,
  tiers: { key: string; heading: string; lines: string[]; max?: number }[],
): PromptSection[] {
  const sections: PromptSection[] = [];
  for (const [name, text] of Object.entries(required)) {
    if (!text) continue;
    sections.push({ name, order: sections.length, text });
  }
  for (const tier of tiers) {
    if (!tier.lines.length) continue;
    const text = tier.heading ? tier.heading + '\n' + tier.lines.join('\n') : tier.lines.join('\n');
    sections.push({ name: tier.key, order: sections.length, text });
  }
  return sections;
}

/** v1.3.65 提示词缩小：本圈工具说明段改成紧凑清单。只列 direct 工具的名 + 一句权限范围
 *（只读/写到哪、哪个阶段能用、关键约束），不抄描述、不抄参数；具体用法用的时候走 tool_search
 * 按名查、下一圈再调。清单由引擎从注册表派生后注入（directScopes）；没传清单或本圈无工具时返回空串。
 * 旧的工作流 A/B 行与 deferred 工具行随旧版撤掉：工作流的核对/登记要求仍在合同里，deferred
 * 工具的用法在搜到的完整描述里。v1.3.71：段末附技能名录（只列名与一句话描述，正文不进提示词）。 */
export function buildToolInstructions(
  toolNames: ReadonlySet<string> | undefined,
  directScopes?: readonly { name: string; scope: string }[],
  skillSummaries?: readonly { name: string; description: string }[],
): string {
  if (!toolNames || toolNames.size === 0) return '';
  if (!directScopes || directScopes.length === 0) return '';
  const lines = ['# 本圈工具调用（只列名与权限范围；想用哪个直接按名调，系统自动加载）'];
  for (const scope of directScopes) lines.push(`${scope.name}：${scope.scope}`);
  // v1.3.71 skills：技能名录附在工具说明段里——只列名与一句话描述，正文不进提示词；
  // 用普通行（不另起 # 标题），说明段切片口径不变。想用哪个技能，用 read_skill 按名读正文。
  if (skillSummaries && skillSummaries.length > 0) {
    lines.push('技能（只列名与一句话描述；正文按需加载，不常驻）：');
    for (const skill of skillSummaries) lines.push(`${skill.name}：${skill.description}`);
    lines.push('想用哪个技能，用 read_skill 按名读正文，当轮有效。');
  }
  lines.push('想用哪个工具，直接按名调就行，系统收到就自动加载、当圈执行；tool_search 只是按描述找工具的办法，不用它也能调。');
  return lines.join('\n');
}

/** 162（2026-12-09）：系统提示词 contract 的中间 1/3 换 v3 纯摘录版（绽亲手改好）。
    中间 1/3 按“无交易信号轮”的 contract（CORE_PROMPT + CORE_RULES + 工作流行）三等分定义，切点固定。
    有交易信号时交易规则拼在 CORE_RULES 末尾，只 lengthen 尾部，不移动切点——否则切点右移会吞掉
    紧贴其后的 P0 规则句（沉默守卫句、目标授权句）。baseLength 省略时默认用 contract 自身长度
    （无交易信号轮与之一致）。v3 文本见 text/coreMiddleV3.ts，一字未改。 */
export function replaceContractMiddleThird(contract: string, baseLength: number = contract.length): string {
  const start = Math.floor(baseLength / 3);
  const end = Math.floor((2 * baseLength) / 3);
  return contract.slice(0, start) + '\n\n' + CORE_MIDDLE_V3 + '\n\n' + contract.slice(end);
}

export function requestContext(st: GameState, full: boolean, workflow: Workflow, focus: string, previous: string,
  worlds: { name: string; content: string; enabled: boolean }[], loreInput?: LoreInput, toolNames?: ReadonlySet<string>,
  directScopes?: readonly { name: string; scope: string }[],
  skillSummaries?: readonly { name: string; description: string }[],
  styleMode: StyleMode = 'off', // v1.3.132（绽定）：文风范例默认关闭，仅实验功能保留；harness 用 --style 显式开
  ablation: AblationConfig = ABLATION_DEFAULT, // v1.3.132 消融：默认 = 130 四项全开（与 v1.3.131 行为一致）
  playerInput?: string): { // v1.3.132 P0：玩家本轮输入原文（供沉默守卫判定；不传时取 focus 首行）
  priorityCount: number;
  styleDebug: { sampleIds: string[]; chars: number };
  ablation: AblationConfig;
  txSignalHit: boolean;
  required: Record<string, string>;
  tiers: { key: string; heading: string; lines: string[]; max?: number }[];
} {
  // 154 交易记账规则按需加载（158：信号放函数入口算一次，E13 早返与主路径共用同一口径）：
  // 本轮输入（玩家输入原文、focus、上轮正文）+ 待核对账目 + 在册物品名，按 105 判定表扫一遍；
  // 有信号才把交易记账规则拼进合同，无信号的轮次不出现。模型现编出来的交易由 105 门控调用兜底，不归这一刀管。
  const txSignal = detectTransactionSignal({
    playerInput: playerInput ?? focus.split('\n')[0] ?? '',
    contextText: [focus, previous].filter(Boolean).join('\n'),
    ledgerText: (st.ledger?.pending ?? []).filter(entry => !entry.closedBy)
      .map(entry => `${entry.reason} ${entry.raw}`).join('\n'),
    itemNames: collectTransactionItemNames(st),
  });
  // 078b-3 E13：极简 + 结算时，系统提示词就是 buildMinimalSystem 的 E13 五部分结构
  //（#05 是 E13_PROTOCOL，含 [报]、不含 [账][状][背包][关系][境][角色][卷宗][时] 的格式要求），
  // 不走完整合同组装。生产此前从不发 E13 提示词（ablation.minimal 无人读、引擎也不传 ablation），
  // 模型在生产路径写旧协议的根因之一就是这个——挂接本身就是修法。
  // 近期正文取法与跑批器同口径：上轮正文里不以 [ 开头的行，末 3 行。
  if (isE13Ablation(ablation)) {
    const priorProse = previous.split('\n').filter(line => line.trim() && !line.trimStart().startsWith('[')).slice(-3);
    const inputText = playerInput ?? focus.split('\n')[0] ?? '';
    return {
      priorityCount: 0,
      styleDebug: { sampleIds: [], chars: 0 },
      ablation,
      txSignalHit: txSignal.hit,
      required: { contract: buildMinimalSystem(st, priorProse, inputText, ablation) },
      tiers: [],
    };
  }
  const genre = getGenre(st.genre);
  const xianxia = isXianxia(genre.id);
  const handoff = st.phase === 'life' ? readDirectorHandoff(st, full) : undefined;
  const chronicle = handoff?.chronicle ?? st.chronicle;
  const events = sceneEventEvidence(st, focus);
  const card = genre.openings.find(card => card.name === st.openingDraws?.at(-1));
  const identityPool = getIdentityPool(st.genre);
  const lifeRounds = completedLifeRounds(st);
  // v1.3.130 决定04 三层加载：L1 程序按情境注入 + L2 精简目录常驻；只在有工具的轮次（full=false）生效。
  // 匹配只用适配表、悬钩册、章余量、focus（玩家输入+上轮正文），不发模型请求。
  const chapterSizeValue = chapterSize(st);
  const chapterRemaining = st.phase === 'life' ? chapterSizeValue - (readChapters(st).total % chapterSizeValue) : Infinity;
  const scenarioSignals: ScenarioSignals = {
    phase: st.phase,
    lifeRounds,
    chapterRemaining,
    hasHooks: Boolean(chronicle?.['悬钩册']?.trim()),
    focusText: focus,
    outlineText: chronicle?.['适配表'] ?? '',
  };
  const scenarioLines = !full && xianxia && ablation.layers130 ? scenarioTierLines(scenarioSignals) : [];
  // v1.3.131 文风示范引擎：动态文风范例（提示词五段顺序第 03 段）。匹配只用适配表 + focus
  //（玩家输入 + 上轮正文），不发模型请求；只在人生阶段注入（创角轮是填表、不是写小说）。
  // 首轮、普通轮、重试轮同一入口；重试时 focus 不变，范例沿用。
  const styleTier = st.phase === 'life'
    ? buildStyleTier(scenarioSignals.outlineText + '\n' + scenarioSignals.focusText, styleMode)
    : { lines: [] as string[], sampleIds: [] as string[], chars: 0 };
  const bookIndex = !full && ablation.layers130 ? '# 按需资料目录（精简索引；细读哪章就调对应读工具，一次一章）\n' + bookIndexLines(xianxia).join('\n') : '';
  const paging = buildGcContext(st).split('\n\n').filter(Boolean);
  const check = paging.find(page => page.startsWith('【账实核对】'));
  const discrepancies = check?.split('\n').slice(1).sort((left, right) => {
    const matches = (line: string) => Number(focus.includes(line.slice(2).split('（')[0]));
    return matches(right) - matches(left);
  }) ?? [];
  const books = Object.entries(chronicle ?? {}).sort(([left], [right]) => {
    const priority = ['勘误', '悬钩册', '人物志', '物权账', '生计账', '功法账', '世界账'];
    const index = (name: string) => priority.includes(name) ? priority.indexOf(name) : priority.length;
    return index(left) - index(right);
  });
  const bookLines = books.flatMap(([name, content]) => chronicleLines(content)
    .map(line => ({ name, line })));
  const local = !full && workflow === 'B';
  const ledgerLines = ledgerMentionCurrencies(st, focus).slice(0, 4).map(currency => {
    const account = readLedgerAccount(st.ledger?.entries ?? [], currency, defaultCurrencyFor(st));
    return `${currency}：余额 ${account.balance ?? '未知'}；未清欠账 ${account.exact ? account.debt : '待核对'}`
      + (account.cash < 0 && account.balance !== undefined ? '；旧账现金为负，不能支付' : '');
  });
  const pendingLedgerLines = (st.ledger?.pending ?? []).filter(entry => !entry.closedBy).reverse().map(entry =>
    `${entry.id}｜待核对：${entry.reason}｜[账] ${entry.raw.slice(0, 400)}${entry.raw.length > 400 ? '…（原文已留档）' : ''}`);
  const memory = readMemorySections(st);
  const { worldParts, keptRules } = budgetPromptPrelude(st, full ? [] : worlds, xianxia && !full);
  const workingBooks = full ? bookLines.filter(({ name, line }) => name === '勘误' || name === '悬钩册'
    || (line.length >= 2 && line.slice(0, 30).split(/[：:、（\s]/).some(term => term.length >= 2 && focus.includes(term)))) : [];
  const formatBook = ({ name, line }: typeof bookLines[number]) => `【${name}】${line}`;
  const fallbackEvents = full ? sceneEventEvidence(st, focus, event => renderEventLine(event, 120) + '｜' + event.id) : undefined;
  const fallbackEvidence = full ? [
    ...previous.split('\n').filter(isProseLine).slice(-2).map(line => '上轮正文：' + line.slice(0, 700)),
    ...[fallbackEvents?.related[0] ?? fallbackEvents?.recent[0] ?? fallbackEvents?.archive[0]].filter(Boolean).map(line => '事件证据：' + line),
    ...books.slice(0, 6).map(([name, content]) => `【${name}节选】${content.slice(0, 240)}`),
  ].join('\n') : '';
  // 162：中间 1/3 的切点按无交易信号轮的 contract 定（固定）；有信号时交易规则拼在 CORE_RULES 末尾，
  // 只 lengthen 尾部，切点不动，P0 沉默守卫句等不被吞掉。
  const workflowLine = local
    ? '【工作流 B】只有「本地预取」实际覆盖当前待确认的事实时，才免重复核对；没有覆盖、命中含糊、资料截断或与卷宗冲突，先补查。普通推进无真实状态变化，不登记。'
    : '【工作流 A】正文前先核对事实，落笔前登记本轮已确定、有记录价值的事实。';
  const coreRulesText = coreRulesFor(ablation);
  const contractBaseLength = CORE_PROMPT.length + 2 + coreRulesText.length + 2 + workflowLine.length;
  return {
    priorityCount: 11,
    // v1.3.132 消融：E0 时 contract 走 129 版选项节（coreRulesFor），full 路径走 fallbackPromptFor 的变体。
    styleDebug: { sampleIds: styleTier.sampleIds, chars: styleTier.chars },
    ablation,
    txSignalHit: txSignal.hit,
    required: {
      // 162：非 full 路径的 contract 中间 1/3 换 v3（动态三分法，切点按无信号轮定）；full 路径走 fallback 短合同，不动。
      contract: (full ? withTransactionRules(fallbackPromptFor(xianxia, ablation), txSignal.hit) : replaceContractMiddleThird([CORE_PROMPT, withTransactionRules(coreRulesText, txSignal.hit), workflowLine].join('\n\n'), contractBaseLength)),
      // 题材规则单独立段（与 contract 用 '\n\n' 拼回即原合同文本；组装顺序不变）。
      // v1.3.132 消融：E0 时仙侠 rules 首句回 129 版“每章都要有修仙的进展”。
      genreRules: genreRulesFor(genre.rules, ablation),
      // v1.3.132 P0 事实锚点：人生阶段才有（创角轮是填表、不写正文）；首轮/重试轮靠它拿可靠事实。
      // E6 开、E0–E5 关、生产默认开。锚点只进提示词，不写存档。
      factAnchor: ablation.factAnchor && st.phase === 'life' ? buildFactAnchor(st) : '',
      // v1.3.132 P0 自主权：玩家本轮只是观察/沉默/等待时，加一段硬边界（确定性判定，不读正文）。
      // 132 P0 沉默守卫随 factAnchor：E0–E5 不带（不混入 E6 修复），E6 与生产默认带。
      authGuard: (ablation.factAnchor && isObservationOnlyInput(playerInput ?? focus.split('\n')[0] ?? '')) ? OBSERVATION_GUARD_TEXT : '',
      toolGuide: buildToolInstructions(toolNames, directScopes, skillSummaries),
      // v1.3.130 决定04 L2：三书目录索引精简后常驻（只列章名 + 读法，约 600 字），细读按需调读工具。
      bookIndex,
      adaptation: chronicle?.['适配表'] ? '# 第一部分：题材适配表（开局已填，本局规则，照表走）\n' + chronicle['适配表'] : '',
      creation: st.phase === 'character' ? CREATION_RULES : '',
      consequences: st.phase === 'life' ? CONSEQUENCE_RULES : '',
      timeline: st.phase === 'life' ? [timelineInstructions(st.mechanism), timelineContext(st)].filter(Boolean).join(String.fromCharCode(10)) : '',
      caseFacts: st.genre === 'locked-mystery' && chronicle?.案底 ? '# 固定案底（不可改写，仅供主持）\n' + chronicle.案底.slice(0, 1400) : '',
      chapter: chapterContext(st),
      characterCores: registeredCharacterCores(st),
      handoff: handoff ? DIRECTOR_HANDOFF_RULES + '\n' + handoff.context : '',
      hooks: buildHookContext(st, focus),
      opening: lifeRounds < 6 && card ? '# 当前开局底牌（仅供主持）\n【' + card.name + '】\n' + card.text + (xianxia ? openingLifeContext(st, card.name) : '') : '',
      identity: lifeRounds < 6 && identityPool && st.identityDraw ? '# 本局抽定身份（程序已抽好，仅供主持）\n' + identityPool.field + '：' + st.identityDraw + '\n身份是随机抽的，不是玩家选的；创角表单里只展示、不做单选、不让玩家挑、不现编新身份；按抽到的身份写第一章。' : '',
      openingModule: xianxia && st.phase === 'life' && lifeRounds < 6 ? openingModuleFor(ablation) : '', // v1.3.132 消融：E0 时第 12 行回 129 版“当轮就要给一个能算账的回答”
      pendingConflicts: memory.conflicts,
      fallbackEvidence: fallbackEvidence ? '# 无工具保底证据（节选，不将缺项视为不存在）\n' + fallbackEvidence : '',
    },
    tiers: [
      // v1.3.131 文风示范引擎：动态文风范例放第一位（priorityCount 内，max 2400）——
      // 五段顺序第 03 段：常驻合同（required）与世界/人物档案之后、近期正文与当前剧情之前。
      // 独立创作参考，不属于本局世界、人物或剧情；只学写法，不借姓名、事件、设定、台词或情节。
      // v1.3.131：绽的实发范例是 1111–2274 字（原预计 300–600 字），单篇加隔离头约 2500 字；max 4000 让单篇必定完整，
      // 双篇只在最大一对（战斗+群像约 4400 字）时裁掉第二篇尾部几段，预算装配时再按段取舍。
      { key: 'style', heading: '# 动态文风范例（独立创作参考，不属于本局世界、人物或剧情）', lines: styleTier.lines, max: 4000 },
      // v1.3.130 决定04 L1：本轮情境资料放第二位（priorityCount 内，max 3000），程序按情境注入的相关章节。
      { key: 'scenario', heading: '# 本轮情境资料（程序按情境注入的相关章节，只读）', lines: scenarioLines, max: 3000 },
      { key: 'proseReminder', heading: '', lines: ['大胆写，写具体。'] },
      { key: 'modelPlan', heading: '# 上一轮的打算（模型自己列的备忘，照着推进）', lines: (st.modelPlan ?? []).map(item => item.status + '：' + item.content) },
      { key: 'pendingLedger', heading: xianxia ? '# 灵石待核对（不计入确认余额，由主持决定改付、赊欠或取消）' : '# 钱款待核对', lines: pendingLedgerLines },
      { key: 'unsettledCost', heading: '# 灵石待核对（花费未见账目）', lines: xianxia ? unsettledCostLines(st.messages) : [] },
      { key: 'ledger', heading: xianxia ? '# 本轮相关灵石（仅据结构账；未知不作零）' : '# 本轮相关钱款（仅据结构账；未知不作零）', lines: ledgerLines },
      { key: local ? 'prefetch' : 'sceneEvidence', heading: local ? '# 本地预取（事件卡片，细节按 event_id 查；未命中不等于不存在）' : '# 当场相关事件（不代替查证）', lines: events.related },
      { key: 'workingBooks', heading: '# 与本轮有关的卷宗与勘误（资料节选）', lines: workingBooks.map(formatBook) },
      { key: 'discrepancies', heading: '# 清账日：优先核对影响本轮选择的账实差异，不把待核查当结论', lines: discrepancies.slice(0, 8) },
      { key: 'recentEvents', heading: '# 近期事件（核对已保存正文）', lines: events.recent },
      { key: 'memoryEvents', heading: '', lines: [memory.events].filter(Boolean), max: Infinity },
      { key: 'memoryFacts', heading: '', lines: [memory.facts].filter(Boolean), max: Infinity },
      { key: 'memoryDigest', heading: '', lines: [memory.digest].filter(Boolean) },
      { key: 'anchor', heading: '# 当前状态锚点', lines: [stateAnchor(st, handoff?.confirmedGoals)].filter(Boolean) },
      { key: 'power', heading: '# 本轮境界战力（仅供参考，不作结算）', lines: xianxia ? [powerLines(st, loreInput ?? { player: '', selectedTitles: [], previousAssistant: previous }).join('\n')].filter(Boolean) : [], max: 240 },
      { key: 'registeredWorld', heading: '# 本局图鉴（沿用登记正名；别名指同一条目，不另起名、不另开卡；节选缺项不等于未登记）', lines: registeredWorldEntries(st) },
      { key: 'inspirations', heading: '# 灵感库（未用的在前；有合用的就用，用完标已用）', lines: inspirationLines(st) },
      { key: 'lore', heading: '# 内置设定参考（非本局事实，以勘误及已确认事实为准）', lines: xianxia ? loreLines(st, loreInput) : [], max: LORE_BUDGET },
      { key: 'chronicle', max: PROMPT_BUDGETS.chronicle, heading: full ? '# 剧情卷宗（按预算节选，缺失不代表不存在）' : (toolNames === undefined || toolNames.has('read_chronicle') ? '# 剧情卷宗索引（相关细节用 read_chronicle 按需核对）' : '# 剧情卷宗索引'), lines: full
        ? bookLines.map(formatBook) : chronicleIndex(chronicle ?? {}).split('\n').filter(Boolean) },
      { key: 'historySummary', max: HISTORY_SUMMARY_MAX_BLOCK, heading: HISTORY_SUMMARY_HEADING, lines: historySummaryLines(st) },
      { key: 'openItems', max: OPEN_ITEMS_MAX_BLOCK, heading: OPEN_ITEMS_HEADING, lines: openItemLines(st) },
      { key: 'pulse', heading: '', lines: xianxia ? [buildPulseContext(st)].filter(Boolean) : [] },
      { key: 'archive', heading: '# 远期事件及已结档案', lines: events.archive },
      { key: 'world', heading: '# 世界设定（玩家启用）', lines: worldParts, max: Infinity },
      { key: 'mechanism', heading: '# 本局玩法（世界之外，故事按什么结构走；没选玩法就没有这一节）', lines: mechanismRules(st.mechanism) ? [mechanismRules(st.mechanism)] : [] },
      { key: 'rules', heading: '# 已载入规则（旧菜单和调度条款以导演合同为准）', lines: keptRules.flatMap(block => block.split('\n').filter(line => line.trim() !== '')), max: Infinity },
      { key: 'cleanup', heading: full ? '# 待清账资料（仅供核对，不声称已调用工具处理）' : (toolNames === undefined || toolNames.has('read_cleanup') ? '# 待清账预览（非紧急事项用 read_cleanup 分页核对）' : '# 待清账预览'), lines: paging.length ? [
        ...(full ? ['账实差异优先；其余仅在相关时处理。'] : (toolNames === undefined || toolNames.has('read_cleanup') ? ['清账清单可用 read_cleanup 分页查阅，不必为整批清账阻塞本轮。'] : [])),
        ...paging.filter(page => page !== check && page.startsWith('【')).flatMap(page => page.split('\n').slice(0, 3)),
      ] : [] },
    ],
  };
}


export function completedLifeRounds(st: GameState): number {
  let completed = 0;
  for (let index = st.messages.length - 1; index > 0; index--) {
    const message = st.messages[index];
    const input = st.messages[index - 1];
    if (message.role !== 'assistant' || !message.content.trim() || input.role !== 'user') continue;
    try {
      if (isLifeStage(JSON.parse(input.content)?.当前阶段)) completed++;
    } catch { continue; }
  }
  return completed;
}

function openingLifeContext(st: GameState, cardName: string): string {
  if (st.phase !== 'life') return '';
  const completed = completedLifeRounds(st);
  if (completed >= 6) return '';
  const method = OPENING_METHODS[cardName];
  if (!method) return '';
  const instruction = completed === 0
    ? '按开法现编一个开场，场景、地点、人物、道具每局都不一样；只借开法的结构，不借任何现成的情节。'
    : '从上一轮实际发生的局面接续，不重演起手，不把其他分支记成事实。';
  return '\n\n# 本轮开局开法（只说要做到什么，场景现编）\n' + instruction + '\n' + method;
}

/* —— 分区上下文预算报告（MEMORY-2.1-04）：只统计不改写注入内容，
   保留新 main 的卷宗索引 / GC / 脉冲机制；字符数 ≠ token 数，estimateChars 预留替换接口。 */
export const PROMPT_BUDGETS = {
  corePromptWarn: 3000, worldTotal: 5000, worldItem: 4000,
  rules: 10000, chronicle: 4000, event: 4000, fact: 3000,
} as const;
export const PROMPT_TOTAL_BUDGET = 35000; // v2.0（2026-12-02）：统一合同比修仙版长约 3.3K 字，28K 不够用；仍远低于每轮上限（四档 35,000 / 50,000 / 80,000 / 100,000）。
// P2-9（2026-12-09）：32K → 35K。底子提示词自 12-02 后长了（R18 v35 + 贴近意识旁白/进行感/情绪体验优先/推进与描写取舍四段），
// 全量规则轮实测 33,527 字，32K 已装不下；35K 仍是最低一档每轮上限，不是放宽上限本身。想降回去得先缩提示词，别只改数字。
export function estimateChars(s: string): number { return s.length; }
const HIGH_PRIORITY_RULE_SECTIONS = ['主持总则', '行动选择', '总责', '卷宗心法', '叙事调度', '输出协议'];
function clipByParagraph(text: string, max: number): { text: string; clipped: boolean } {
  if (estimateChars(text) <= max) return { text, clipped: false };
  const suffix = '\n…（超出单份预算，已按段落截断）';
  const available = Math.max(0, max - estimateChars(suffix));
  const paras = text.split('\n');
  let out = '';
  for (const p of paras) {
    if (estimateChars(out) + Number(!!out) + estimateChars(p) > available) break;
    out = out ? out + '\n' + p : p;
  }
  if (!out) out = paras[0].slice(0, available);
  return { text: out + suffix, clipped: true };
}
export interface PromptSectionStat { name: string; chars: number; budget: number | null; over?: boolean }
export interface PromptExclusion { name: string; reason: string }
export interface PromptBudgetReport {
  sections: PromptSectionStat[];
  excludedRules: PromptExclusion[];
  excludedWorlds: PromptExclusion[];
  excludedChronicle: PromptExclusion[];
  clippedWorlds: string[];
  totalChars: number;
  totalBudget: number;
  lore?: { matchedIds: string[]; budgetDroppedIds: string[] };
  /** v1.3.131 文风调试信息：实际匹配的范例 ID、注入字符数、生成路径（normal/opening/retry/fallback）。 */
  style?: { sampleIds: string[]; chars: number; path: string };
}
let lastPromptReport: PromptBudgetReport | null = null;
export function getLastPromptReport(): PromptBudgetReport | null { return lastPromptReport; }

function readMemorySections(st: GameState) {
  const pending = detectConflicts(st).pending;
  return {
    events: buildEventContext(st, renderEventCard), facts: buildFactContext(st), digest: buildCharacterDigest(st),
    conflicts: pending.length ? '# 待确认冲突（勿当作事实）\n' + pending.map(renderPendingConflict).join('\n') : '',
  };
}

export function accountPromptRequest(text: string, injected: Record<string, string>, rejected: Record<string, string[]>,
  style?: { sampleIds: string[]; chars: number; path: string }): PromptBudgetReport | null {
  if (!lastPromptReport) return null;
  const report = lastPromptReport;
  const groups = [
    { name: 'CORE_PROMPT', keys: ['contract', 'genreRules', 'toolGuide'], budget: null },
    { name: '世界设定', keys: ['world'], budget: PROMPT_BUDGETS.worldTotal },
    { name: '已载入规则', keys: ['rules'], budget: PROMPT_BUDGETS.rules },
    { name: '剧情卷宗', keys: ['chronicle'], budget: PROMPT_BUDGETS.chronicle },
    { name: '剧情事件', keys: ['memoryEvents'], budget: PROMPT_BUDGETS.event },
    { name: '事实投影', keys: ['memoryFacts'], budget: PROMPT_BUDGETS.fact },
    { name: '人物记忆', keys: ['memoryDigest'], budget: null },
    { name: '状态锚点', keys: ['anchor'], budget: null },
    { name: '内置设定卡', keys: ['lore'], budget: LORE_BUDGET },
  ];
  const excluded = (key: string) => (rejected[key] ?? []).map(line => ({ name: /^【([^】]+)】/.exec(line)?.[1] ?? key, reason: '请求总预算不足，未注入' }));
  const loreIds = (lines: string[]) => lines.flatMap(line => /^【([a-z0-9-]+)】/.exec(line)?.[1] ?? []);
  const budgetDroppedIds = loreIds(rejected.lore ?? []);
  return lastPromptReport = {
    ...report, totalChars: estimateChars(text),
    // 本次没传 style 就清掉上一次的（与 lore 每轮重算同一口径，不让旧范例 ID 滞留在新报告里）。
    style,
    lore: { matchedIds: [...loreIds((injected.lore ?? '').split('\n')), ...budgetDroppedIds], budgetDroppedIds },
    sections: groups.map(({ name, keys, budget }) => {
      const chars = keys.reduce((total, key) => total + estimateChars(injected[key] ?? ''), 0);
      return { name, chars, budget, over: budget !== null && chars > budget };
    }),
    excludedRules: [...report.excludedRules, ...excluded('rules')],
    excludedWorlds: [...report.excludedWorlds, ...excluded('world')],
    excludedChronicle: [...report.excludedChronicle, ...excluded('chronicle')],
  };
}


export const CHRONICLE_INDEX_LINE_CHARS = 40;
export const CHRONICLE_INDEX_MAX_LINES = 30;

export function chronicleLines(content: string): string[] {
  return content.split(/\n|｜/u).map(line => line.trim()).filter(Boolean);
}

function chronicleIndex(ch: Record<string, string>): string {
  return Object.entries(ch).flatMap(([book, content]) => {
    const lines = chronicleLines(content);
    if (!lines.length) return [];
    const head = lines.slice(0, CHRONICLE_INDEX_MAX_LINES).map((line, index) => {
      const preview = line.slice(0, CHRONICLE_INDEX_LINE_CHARS) + (line.length > CHRONICLE_INDEX_LINE_CHARS ? '…' : '');
      return `· 【${book}】第 ${index + 1} 行｜${preview}`;
    });
    const more = lines.length > CHRONICLE_INDEX_MAX_LINES
      ? [`· 【${book}】另有 ${lines.length - CHRONICLE_INDEX_MAX_LINES} 条（第 ${CHRONICLE_INDEX_MAX_LINES + 1}–${lines.length} 行）`] : [];
    return [`【${book}】${lines.length} 条`, ...head, ...more];
  }).join('\n');
}

/** 记忆上下文（EVENT-FIX-03）：卷宗 + 事件两层的共用构造。
    正常模式与 fallback 模式共享此构造，保证接口不支持工具时也不丢历史记忆；
    卷宗默认注入带行指针的索引（full=false），详情由 read_chronicle 按需读取；
    fallback 模式无工具可用，须传 full=true 注入全册全文。
    各段自带 '\n\n' 前缀，无可注入内容返回 ''（对上下文零改动）。 */
export function buildMemoryContext(st: GameState, full: boolean | { chronicleDropped?: PromptExclusion[] } = false): string {
  const fullMode = full === true || (typeof full === 'object' && full !== null);
  const dropped = typeof full === 'object' && full !== null ? (full.chronicleDropped || []) : [];
  let mem = '';
  const drawn = st.openingDraws || [];
  const card = getGenre(st.genre).openings.find(card => card.name === drawn[drawn.length - 1]);
  if (card) {
    mem += '\n\n# 当前开局底牌（仅供主持，以最近一次抽中为准）\n【' + card.name + '】\n' + card.text;
    if (isXianxia(st.genre)) mem += openingLifeContext(st, card.name);
  }
  const identityPool = getIdentityPool(st.genre);
  if (identityPool && st.identityDraw && (st.phase === 'character' || completedLifeRounds(st) < 6)) {
    mem += '\n\n# 本局抽定身份（程序已抽好，仅供主持）\n' + identityPool.field + '：' + st.identityDraw;
  }
  let ch = st.chronicle;
  if (st.phase === 'life') {
    const handoff = readDirectorHandoff(st, fullMode);
    ch = handoff.chronicle;
    mem += '\n\n' + DIRECTOR_HANDOFF_RULES + '\n' + handoff.context;
  }
  if (ch && Object.keys(ch).length) {
    if (fullMode) {
      // 完整卷宗注入：按预算整主题取舍（保最新，丢最旧，排除有记录）
      const header = '# 剧情卷宗（剧情数据；冲突时核对已保存事实与勘误，不把未确认条目当事实）';
      let size = estimateChars(header);
      const keys = Object.keys(ch);
      const kept: string[] = [];
      for (let i = keys.length - 1; i >= 0; i--) {
        const k = keys[i];
        const block = '【' + k + '】\n' + ch[k];
        const cost = estimateChars(block) + 2;
        if (size + cost > PROMPT_BUDGETS.chronicle) {
          dropped.push({ name: k, reason: '卷宗预算（' + PROMPT_BUDGETS.chronicle + ' 字符）超限：主题需 ' + cost + ' 字符（保最新主题）' });
          continue;
        }
        size += cost; kept.push(k);
      }
      kept.reverse();
      if (kept.length) mem += '\n\n' + header + '\n' + kept.map(k => '【' + k + '】\n' + ch[k]).join('\n\n');
    } else {
      mem += '\n\n# 剧情卷宗索引（用 read_chronicle 按册名和行范围核对细节）\n' + chronicleIndex(ch);
    }
    const since = (st.messages ? st.messages.length : 0) - (st.chronicleTurns || 0);
    if (since >= 20) mem += '\n\n【卷宗提醒】卷宗已 ' + Math.floor(since / 2) + ' 轮未更新：检查是否有该收束而未收束的线，该记的用 [卷宗] 入册，该了结的在剧情里给个说法。';
  }
  // EVENT-05：剧情事件区——与卷宗（当前态快照）、decisions（数值流水）分层，不重复注入既有层内容；
  // 注入 system prompt（每轮临时构建）而非 user context，避免事件快照随消息固化进存档（审计 F5 的教训）。
  // 无事件/旧档/全被预算裁掉时返回 ''，对既有上下文零改动。
  const { events: ev, facts, digest, conflicts } = readMemorySections(st);
  if (conflicts) mem += '\n\n' + conflicts;
  if (ev) mem += '\n\n' + ev;
  // 清账日：每 20 幕自动生成待清清单（死卡/完结任务/账实出入/未入册名字/归档唤醒），AI 用既有工具裁定
  const gc = buildGcContext(st);
  if (gc) mem += '\n\n' + gc;
  // 剧情脉搏：主线停摆/心愿未推进/新面孔断档三查（与清账日互补，管剧情质量不管账实）
  const pulse = buildPulseContext(st);
  if (pulse) mem += '\n\n' + pulse;
  // 记忆系统线：事实投影 + 人物摘要（带旁路报告，供诊断快照读取）
  if (facts) mem += '\n\n' + facts;
  if (digest) mem += '\n\n' + digest;
  return mem;
}

function budgetPromptPrelude(st: GameState, worlds: { name: string; content: string; enabled: boolean }[], loadRules = true) {
  const on = worlds.filter(w => w.enabled && w.content.trim());
  const coreChars = estimateChars(CORE_PROMPT);
  const sections: PromptSectionStat[] = [{ name: 'CORE_PROMPT', chars: coreChars, budget: null, ...(coreChars > PROMPT_BUDGETS.corePromptWarn ? { over: true } : {}) }];
  const excludedWorlds: PromptExclusion[] = [];
  const clippedWorlds: string[] = [];
  const worldParts: string[] = [];
  let worldChars = 0;
  for (const w of on) {
    let body = w.content.trim();
    if (estimateChars(body) > PROMPT_BUDGETS.worldItem) {
      const c = clipByParagraph(body, PROMPT_BUDGETS.worldItem);
      body = c.text;
      if (c.clipped) clippedWorlds.push(w.name);
    }
    const block = '【' + w.name + '】\n' + body;
    const cost = estimateChars(block) + 2;
    if (worldChars + cost > PROMPT_BUDGETS.worldTotal) {
      excludedWorlds.push({ name: w.name, reason: '世界设定总预算（' + PROMPT_BUDGETS.worldTotal + ' 字符）装不下：本设定需 ' + cost + ' 字符，已装 ' + worldChars + ' 字符（未截断，整份未注入）' });
      continue;
    }
    worldParts.push(block); worldChars += cost;
  }
  sections.push({ name: '世界设定', chars: worldChars, budget: PROMPT_BUDGETS.worldTotal });

  const lr = loadRules ? (st as GameState & { loadedRules?: LoadedRule[] }).loadedRules || [] : [];
  const seen = new Set<string>();
  const valid: LoadedRule[] = [];
  for (const r of lr) {
    if (!r || typeof r.section !== 'string' || !r.section.trim() || typeof r.content !== 'string' || !r.content.trim()) continue;
    if (seen.has(r.section)) continue;
    seen.add(r.section); valid.push(r);
  }
  const isHigh = (r: LoadedRule) => HIGH_PRIORITY_RULE_SECTIONS.indexOf(r.section) >= 0;
  const ordered = [...valid.filter(isHigh), ...valid.filter(r => !isHigh(r))];
  const rulesHeader = '# 已载入规则（read_rule 结果；自由修仙的旧菜单和调度条款以导演合同为准）';
  let rulesChars = estimateChars(rulesHeader);
  const excludedRules: PromptExclusion[] = [];
  const keptRules: string[] = [];
  for (const r of ordered) {
    const block = '【' + r.section + '】\n' + r.content;
    const cost = estimateChars(block) + 2;
    if (isHigh(r)) { keptRules.push(block); rulesChars += cost; continue; }
    if (rulesChars + cost > PROMPT_BUDGETS.rules) {
      const book = COMPONENT_SECTIONS.indexOf(r.section) >= 0 ? 'read_components' : (PLOT_SECTIONS.indexOf(r.section) >= 0 ? 'read_plot' : (WORLD_LOGIC_SECTIONS.indexOf(r.section) >= 0 ? 'read_world_logic' : 'read_story'));
      excludedRules.push({ name: r.section, reason: '规则预算（' + PROMPT_BUDGETS.rules + ' 字符）超限：本章需 ' + cost + ' 字符，已装 ' + rulesChars + ' 字符（整章未注入，不截断；需要时可用 ' + book + ' 按需重读）' });
      continue;
    }
    keptRules.push(block); rulesChars += cost;
  }
  sections.push({ name: '已载入规则', chars: keptRules.length ? rulesChars : 0, budget: PROMPT_BUDGETS.rules });
  lastPromptReport = { sections, excludedRules, excludedWorlds, excludedChronicle: [], clippedWorlds, totalChars: 0, totalBudget: PROMPT_TOTAL_BUDGET };
  return { worldParts, rulesHeader, keptRules, report: lastPromptReport };
}

export function buildSystemPrompt(st: GameState, worlds: { name: string; content: string; enabled: boolean }[]): string {
  if (!isXianxia(st.genre)) {
    const context = requestContext(st, false, 'A', '', '', worlds);
    return [...Object.values(context.required), ...context.tiers.filter(tier => tier.lines.length).map(tier => [tier.heading, ...tier.lines].join('\n'))].filter(Boolean).join('\n\n');
  }
  const { worldParts, rulesHeader, keptRules, report } = budgetPromptPrelude(st, worlds);
  // 154 交易记账规则按需加载（与 requestContext 同一口径；本函数是旧组装入口，测试与兼容用，
  // 生产由 engine.ts 经 requestContext 组装）。
  // 162：contract 只指 CORE_PROMPT + CORE_RULES 核心（与 requestContext 的 contract 同一口径；
  // 世界设定与已载入规则在 requestContext 里是独立 tiers，不在 contract 内，这里同样不进替换范围）。
  // 切点按无交易信号轮的 core 定（固定），交易规则拼在 CORE_RULES 末尾只 lengthen 尾部，不移动切点。
  // 替换后世界/规则段接在 v3 与后 1/3 之间（原 CORE_PROMPT/CORE_RULES 交界处），内容与顺序不变。
  const txRulesText = withTransactionRules(CORE_RULES, detectTransactionSignal(transactionSignalInputFromState(st)).hit);
  const baseCoreLength = CORE_PROMPT.length + 2 + CORE_RULES.length;
  const fullCore = CORE_PROMPT + '\n\n' + txRulesText;
  const replacedCore = replaceContractMiddleThird(fullCore, baseCoreLength);
  const coreStart = Math.floor(baseCoreLength / 3);
  const v3End = coreStart + 2 + CORE_MIDDLE_V3.length; // v3 块末尾（后 1/3 之前）
  let sc = replacedCore.slice(0, v3End);
  if (worldParts.length) sc += '\n\n# 世界设定（玩家自定义；与本宪法冲突时，以启用的设定为准）\n' + worldParts.join('\n\n');
  if (keptRules.length) sc += '\n\n' + rulesHeader + '\n' + keptRules.join('\n\n');
  sc += replacedCore.slice(v3End);
  if (st.phase === 'character') sc += '\n\n' + CREATION_RULES;
  const chapter = chapterContext(st);
  if (chapter) sc += '\n\n' + chapter;
  const before = sc.length;
  sc += buildMemoryContext(st);
  report.sections.push({ name: '卷宗+事件+事实+人物记忆', chars: sc.length - before, budget: PROMPT_BUDGETS.chronicle + PROMPT_BUDGETS.event + PROMPT_BUDGETS.fact });
  report.totalChars = sc.length;
  return sc;
}

export { BARE_RETRY_CONTRACT, FALLBACK_PROMPT, OPENING_CONTRACT, STORY_SECTIONS };
export { ABLATION_PRESETS } from './ablation'; // v1.3.132 消融：harness 用 --ablation 取预设
export { minimalContractFor }; // v1.3.132 消融：harness 用它换首轮/重试合同（已从 fallbackPrompt 导入）

export function buildUserContext(text: string, st: GameState, img: unknown = null, injected: readonly string[] = []): string {
  const genre = getGenre(st.genre);
  const step = st.phase === 'character' && isXianxia(genre.id) ? STEPS[st.step] : null;
  return JSON.stringify({
    ...(isXianxia(genre.id) ? {} : { 本局题材: genre.label }),
    当前阶段: st.phase === 'character' ? '创角 · ' + (step?.title || (isXianxia(genre.id) ? '完成' : '名籍'))
      : isXianxia(genre.id) ? LIFE_STAGE : GENRE_LIFE_STAGE,
    创角进度: st.phase === 'character' ? { 当前项目: step?.title, 已确定: st.character, 当前项目参考方案: step?.choices?.map(x => x[0]) } : st.character,
    五维状态: st.stats,
    最近决定: st.decisions.slice(-12),
    玩家输入: text,
    // 批 D（v1.3.60）：收件箱里排给下一次 pre-step 的注入上下文（inject/steer 的文本）；
    // 没有注入时不出现这个字段，本轮请求与原来逐字相同。
    ...(injected.length ? { 注入上下文: injected } : {}),
    ...(img ? { 玩家附图: '有，请结合本条消息所附图片内容' } : {}),
  });
}

export function endpoint(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (/\/chat\/completions(?:\?.*)?$/.test(u)) return u;
  return u + '/chat/completions';
}

/** 拉取模型列表的地址：先去掉末尾的 /chat/completions 再拼 /models（v1.3.9，G1）。 */
export function modelsEndpoint(url: string): string {
  let u = url.trim().replace(/\/+$/, '');
  if (!u) return '';
  u = u.replace(/\/chat\/completions(?:\?.*)?$/, '');
  return u + '/models';
}

export function withChoiceAuthorization(content: string, choice: ChoiceAuthorization): string {
  return JSON.stringify({
    ...JSON.parse(content),
    本轮已确认选择: choice.selected.map(({ title, detail }, index) => ({ 勾选顺序: index + 1, 方向: title, 已展示的条件: detail })),
    玩家补充: choice.freeText,
    本轮授权边界: choice.advanceOnly
      ? '空推进：只沿既有授权和世界因果推进，不授权主角采取新的重大行动。'
      : '仅执行确认方向和玩家补充所明确授权的行动，补充限制优先；预计耗时、收益和风险不是既成事实，勾选顺序不裁决实质冲突。',
  });
}
