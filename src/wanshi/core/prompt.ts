import { isStoryMessage } from './turnKind';
// 从 v59 移植：系统提示词组装与用户上下文
import { CORE_CONTRACT } from '../text/coreContract';
import { BARE_RETRY_CONTRACT, CORE_CONTRACT_FINAL_VIEW, FALLBACK_PROMPT, fallbackPromptFor, minimalContractFor, OPENING_CONTRACT } from '../text/fallbackPrompt';
import { STORY_BOOK } from '../text/storyBook';
import { STORY_SECTIONS } from '../text/storySections';
import { STORY_PLOT } from '../text/plotBook';
import { firstScene as mortalFirst, lifeProtocol as mortalLife, relation as mortalRelation, reminder as mortalReminder } from '../text/worlds/mortal';
import { WORLD_LOGIC_BOOK } from '../text/worlds/mortalLogic';
import { mortalContract } from '../text/worlds/mortalContract';
import { COMPONENTS_BOOK, COMPONENTS_BOOK as COMPONENTS } from '../text/componentsBook';
import { DIRECTOR_MANUAL } from '../text/directorManual';
import { getGenre, isXianxia } from '../text/genres';
import { getIdentityPool } from '../text/identityPools';
import { genreWorldLogic } from '../text/genreHost';
import { mechanismRules } from '../text/mechanisms';
import { timelineContext, timelineInstructions, timelineMode } from './timeline';
import { hasCrisisDeclaration } from './crisis';
import { decisionText } from './storyDetails';
import { CONSEQUENCE_RULES } from '../text/consequenceRules';
import { OPENING_METHODS } from '../text/openingScenes';
import { OPENING_MODULE } from '../text/openingBook';
import { CREATION_RULES } from '../text/creationRules';
import { creationRequestContract } from './creationRequestContract';
import { renderEventCard, renderEventLine, sceneEventEvidence } from './eventLog';
import { buildEventContext, buildFactContext, buildCharacterDigest, detectConflicts, renderPendingConflict } from './factCheck';
import { buildGcContext } from './gc';
import { buildPulseContext } from './pulse';
import { HISTORY_SUMMARY_HEADING, HISTORY_SUMMARY_MAX_BLOCK, historySummaryLines, lifeRoundCount } from './historySummary';
import { OPEN_ITEMS_HEADING, OPEN_ITEMS_MAX_BLOCK, openItemTier } from './openItems';
import { DIRECTOR_HANDOFF_RULES, readDirectorHandoff } from './directorHandoff';
import { modelHistoryText } from './kernel/proseFraming';
import { buildHookContext, proseLines } from './hookWorklist';
import { bookIndexLines, scenarioTier, type ScenarioSignals } from './scenarioInjection';
import { ABLATION_DEFAULT, coreRulesFor, isE13Ablation, P0_SETTLEMENT_SENTENCE, type AblationConfig } from './ablation';
import { buildFactAnchor } from './factAnchor';
import { hostDataShape } from '../genui/host/facts';
// REPORT-077 MIND 接线预演（fresh 合流副本，默认关）：投影块经
// hostWire 门控供数，关时 block=null、tiers 与未接线逐字一致。
import {
  buildMindHostProjectionBlocks,
  MIND_ASSET_PROJECTION_DEFAULT_BUDGET_CHARS,
  MIND_DESIRE_PROJECTION_DEFAULT_BUDGET_CHARS,
  MIND_PROMISE_BREACH_NOTICE_BUDGET_CHARS,
  MIND_PROMISE_PROJECTION_DEFAULT_BUDGET_CHARS,
  MIND_SETTLEMENT_OVERFLOW_BUDGET_CHARS,
  MIND_SUPPLY_OMITTED_BUDGET_CHARS,
} from './mind/projectionHost';
import { MIND_PROJECTION_DEFAULT_BUDGET_CHARS } from './mind/projectionWire';
import { MIND_TIME_PROJECTION_DEFAULT_BUDGET_CHARS } from './mind/timeHost';
import { MIND_SETTLEMENT_CONTRACT_TEXT } from './mind/sceneGateWire';
import { shouldRetireOpenItemPromises } from './mind/retireHost';
import { cappedLines, excerptNote, isOmittedNote, omittedNote, omittedReserve, truncExcerpt } from './mind/omittedNote';
// 提示词缩减实验开关（2026-12-12 生产切换前置，默认关）：开时 required
// 经适配器缩减（门控/单份化/压缩/程序化/toolGuide/genui），关时恒等
// 逐字不变=回滚。承重创作口径不在缩减面内。创角/E13 早返不接。
import { dedupeContractFinal, shrinkPromptRequired, shrinkTierHeadings } from './experiment/promptShrink';
export { dedupeContractFinal };
import type { MindSceneCapabilityProfile } from './mind/types';
import type { WorldClockState } from './history/clock';
/** MIND 宿主开关（REPORT-077）：只有显式 enabled===true 才开；
 * 能力档案缺失按 weak（投影空，fail-closed）。开关持久化与
 * 设置 UI、结算行格式进哪份合同，归合流裁决（文学框定归绽）。 */
export interface MindPromptHostOptions {
  enabled?: boolean;
  capabilityProfile?: MindSceneCapabilityProfile | null;
  /** 世界 kind 注册表（REPORT-090 透传）；未供给欲望块 fail-closed。 */
  knownKinds?: readonly string[];
  deadAgents?: readonly string[];
  /** 权威世界时钟（REPORT-161 透传投影对账桥）；未供给
   *  undefined=旧口径，显式 null=只缺时间块不回退。 */
  worldClock?: WorldClockState | null;
  ticksPerMindTick?: number;
  /** REPORT-233：供给未列数透传投影回响（只报数）。 */
  knownAgentsOmitted?: number;
  deadAgentsOmitted?: number;
  knownKindsOmitted?: number;
  /** 主角名（违约通知当事人判定透传）。 */
  protagonist?: string;
}
import { isObservationOnlyInput, OBSERVATION_GUARD_TEXT } from './observationGuard';
import { buildStyleTier, type StyleMode } from './styleEngine';
import type { ChoiceAuthorization, GameState } from '../types';
import { chapterContext, GENRE_LIFE_STAGE, isLifeStage, LIFE_STAGE } from './chapters';
import { LORE_BUDGET, loreLines, type LoreInput } from './loreContext';
import { stateAnchor } from './stateAnchor';
import { powerLines } from './powerTable';
import { characterCoreRows, peekTujian, type TujianRegistry } from './tujian';
import { formatWorldSchemaLines } from './worldSchema';
import { inspirationLines } from './inspiration';
import { defaultCurrencyFor, ledgerCurrencyNames, ledgerMentionCurrencies, readLedgerAccount } from './ledger';
import { withTransactionRules } from '../text/transactionRules';
import { withOptionalModules } from '../text/optionalModules';
import { collectTransactionItemNames, detectTransactionSignal, transactionSignalInputFromState } from './transactionGate';
import { measureText, type ContextSize } from './requestBudget';
import { WORLD_STATE_STABLE_SECTIONS, worldStateSectionHash } from './kernel/worldState';
import { detectRiskSignal } from './riskSignal';
import { detectAIRPSignal, detectStrategySignal } from './optionalModuleSignal';
import { AIRP_RULES } from '../text/airpRules';
import { STRATEGY_RULES } from '../text/strategyRules';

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

function buildRegisteredWorldLines(reg: TujianRegistry): string[] {
  return Object.values(reg.entries)
    .filter(({ kind }) => kind !== '人物')
    .map(({ kind, name, desc, aliases }) => {
      const intro = desc.replace(/\{([^{}|]+)\|[^{}]+\}/gu, '$1').trim().match(/^[^\r\n。！？!?]+[。！？!?]?/u)?.[0] ?? '';
      const alternate = aliases?.length ? `（别名：${aliases.join('、')}）` : '';
      return `【${kind}】${name}${alternate}：${intro}`;
    });
}

function buildRegisteredCharacterCores(reg: TujianRegistry): string {
  const lines = Object.values(reg.entries).flatMap(({ kind, name, aliases, core }) => {
    if (kind !== '人物' || !core) return [];
    const layers = [['已知', characterCoreRows(core.known)], ['隐藏', characterCoreRows(core.hidden)]] as const;
    const facts = layers.filter(([, rows]) => rows.length).map(([label, rows]) =>
      `${label}：${rows.map(([field, value]) => `${field}=${value}`).join('；')}`);
    const names = [name, ...(aliases ?? [])].join('／');
    return facts.length ? [`${names}｜${facts.join('｜')}`.replace(/\s*\r?\n\s*/gu, ' ')] : [];
  });
  return lines.length ? '# 人物内核（仅供主持，写人物前先读。隐藏事实用来推演言行，主角发现后才公开）\n' + lines.join('\n') : '';
}

/* —— 第 37 模块 Q1：图鉴投影按版本缓存 ——
 * 版本 = 条目指纹向量（条目对象引用 + kind/desc/aliases/core/archived/grade/personId）；
 * 注册表对象为键（WeakMap），每次使用前逐条核对指纹。tujian.ts 内变异（upsert/archive/
 * link）与 toolRegistry 同名回架直接改写（e.desc/e.aliases/e.core/e.archived）都会被
 * 指纹抓住 → 重建；条目增删（数量变）同样重建。peekTujian 在无注册表时每次返回新空
 * 对象，缓存自然不命中（空投影本身无成本）。世界行返回副本，调用方改不动缓存。
 */
type TujianEntryFingerprint = [object, string, string, readonly string[] | undefined, unknown, boolean, string, unknown];
interface TujianProjectionCache {
  fp: Map<string, TujianEntryFingerprint>;
  worldLines: string[];
  characterCores: string;
}
const tujianProjectionCaches = new WeakMap<object, TujianProjectionCache>();

function getTujianProjectionCache(reg: TujianRegistry): TujianProjectionCache {
  const cached = tujianProjectionCaches.get(reg);
  if (cached) {
    const entries = reg.entries;
    const names = Object.keys(entries);
    let valid = names.length === cached.fp.size;
    if (valid) {
      for (const name of names) {
        const e = entries[name]!;
        const f = cached.fp.get(name);
        if (!f || f[0] !== e || f[1] !== e.kind || f[2] !== e.desc || f[3] !== e.aliases
          || f[4] !== e.core || f[5] !== !!e.archived || f[6] !== e.grade || f[7] !== e.personId) {
          valid = false;
          break;
        }
      }
    }
    if (valid) return cached;
  }
  const fp = new Map<string, TujianEntryFingerprint>();
  for (const [name, e] of Object.entries(reg.entries)) {
    fp.set(name, [e, e.kind, e.desc, e.aliases, e.core, !!e.archived, e.grade, e.personId]);
  }
  const fresh: TujianProjectionCache = {
    fp, worldLines: buildRegisteredWorldLines(reg), characterCores: buildRegisteredCharacterCores(reg),
  };
  tujianProjectionCaches.set(reg, fresh);
  return fresh;
}

export function registeredWorldEntries(st: GameState): string[] {
  return getTujianProjectionCache(peekTujian(st)).worldLines.slice();
}

export function registeredCharacterCores(st: GameState): string {
  return getTujianProjectionCache(peekTujian(st)).characterCores;
}

/** 图鉴投影全量版（验证基准）：每次重算，不读缓存。 */
export function registeredWorldEntriesFullScan(st: GameState): string[] {
  return buildRegisteredWorldLines(peekTujian(st));
}

/** 图鉴投影全量版（验证基准）：每次重算，不读缓存。 */
export function registeredCharacterCoresFullScan(st: GameState): string {
  return buildRegisteredCharacterCores(peekTujian(st));
}

// 花费未见账的待核对提示：币种来自本局世界定义（题材币种 + [货币] 已声明币种），
// 不写死仙侠灵石——非仙侠付银两/文钱/声明币种同样要提示主持核对。仙侠保留裸字
// 「灵石」与品级写法（下品灵石等已在币种表内，裸字靠下面的通用形）。
const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

function unsettledCostPattern(st: GameState): RegExp | undefined {
  const currencies = ledgerCurrencyNames(st).sort((left, right) => right.length - left.length);
  const units = [...currencies.map(escapeRegExp), ...(isXianxia(st.genre) ? [String.raw`(?:[下中上]品)?\s*灵石`] : [])];
  if (!units.length) return undefined;
  const amount = String.raw`(?:\d+(?:\.\d+)?|[一二三四五六七八九十百千万两]+)\s*[块枚个张]?\s*(?:${units.join('|')})`;
  return new RegExp([
    String.raw`(?:付|花费|给|交给|交付|交纳)[^，。！？；,.!?;\n]*${amount}`,
    String.raw`[花交]\s*${amount}`,
    String.raw`${amount}\s*(?:付|花费|花掉|给|交)`,
  ].join('|'), 'u');
}

function unsettledCostLines(st: GameState): string[] {
  const messages = st.messages;
  const user = messages.at(-1);
  const assistant = messages.slice(0, -1).reverse().find(message => message.turnKind !== 'meta');
  if (user?.role !== 'user' || assistant?.role !== 'assistant' || /^[ \t]*\[账\]/mu.test(modelHistoryText(assistant))) return [];

  let selected = user.content;
  try {
    const input = JSON.parse(selected)?.玩家输入;
    selected = typeof input === 'string' ? input : '';
  } catch {}
  if (!unsettledCostPattern(st)?.test(selected)) return [];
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
  /** 第 37 模块 Q2：稳定段的段级 measureText 结果缓存（命中时由 buildNamedSections 填入；易变段不填）。
      只作诊断与复用依据，不进预算裁剪——budgetRequest 仍按原口径重算（内核侧消费是下一波的活）。 */
  measured?: ContextSize;
}

/* —— 第 37 模块 Q2：提示词稳定段按内容哈希缓存 ——
 * 背景（P0 清点）：每 attempt 从零重建整份 system prompt，合同等稳定段每遍重算，
 * 同一份文本还被 measureText 完整序列化 2–4 次；WorldStateTracker 的稳定段/易变段划分
 * 与 djb2 指纹只记日志，未复用。本块把“只记日志”升级为“复用依据”，只改“怎么算出来”，
 * 不改输出：同一状态下组装出的提示词文本必须与缓存前逐字相同。
 *
 * 三层缓存，粒度都是“命名段”：
 * ① 合同段（contract / genreRules / contractFinal / openingModule）：纯函数，只依赖
 *    消融开关 + 全量/题材/交易信号 + 工作流 + 题材规则——全是小输入，键是这些值的拼串，
 *    不对 18,000 字合同本身做全量哈希（Q4 的教训：逐字 JS 哈希追不上原生 stringify，
 *    整段重哈希比 join 重建还贵）。值被原地破坏时靠“长度 + 首尾 256 字采样指纹”失配发现。
 * ② 世界设定 / 已载入规则（budgetPromptPrelude 的两半）：各按输入指纹缓存——世界按
 *    (name, content, enabled) 逐项比对，规则按 (section, content) 逐项比对（Q1 同款口径：
 *    引用相等即命中，不同对象同内容也按值比对）；结果数组直接复用，调用方不得原地改写
 *    （requestContext / buildSystemPrompt 只读：join、flatMap、迭代，不 push 不改写）。
 *    结果完整性另有采样指纹兜底：返回前核对各块“长度 + 首尾采样”指纹，失配即重建。
 * ③ 段级 measureText 结果：按 (段名 + 全文 djb2 指纹) 缓存，随段复用；只给稳定段填
 *    PromptSection.measured，易变段不填（不给每轮都变的文本加哈希成本）。
 * tier 行拼接（buildNamedSections）按 lines 数组引用缓存：世界/规则两段的 lines 就是
 * ② 返回的同一数组，probe 与 final 两遍组装只拼一次。
 *
 * 失效口径：键/指纹变了才重算；指纹失配（缓存损坏）失败闭合回全量重算，不猜不补。
 * 命中条件全是“内容相等”，与对象引用无关——消融配置原地改字段、worlds 数组重建、
 * loadedRules 原地 push/改写都会被抓住。E13 早返不走这里（极简合同另有路径）。
 * 计数器供测试钉住复用率；损坏钩子只供测试用。
 */
export interface PromptCacheStats {
  contractRecomputes: number; contractHits: number;
  worldRecomputes: number; worldHits: number;
  rulesRecomputes: number; rulesHits: number;
  stableJoinRecomputes: number; stableJoinHits: number;
  measureRecomputes: number; measureHits: number;
  damagedFallbacks: number;
}
const promptCacheStats: PromptCacheStats = {
  contractRecomputes: 0, contractHits: 0,
  worldRecomputes: 0, worldHits: 0,
  rulesRecomputes: 0, rulesHits: 0,
  stableJoinRecomputes: 0, stableJoinHits: 0,
  measureRecomputes: 0, measureHits: 0,
  damagedFallbacks: 0,
};
export function getPromptCacheStats(): PromptCacheStats { return { ...promptCacheStats }; }

/** 采样指纹：长度 + 首尾各 256 字 djb2。整段重哈希比 join 重建还贵（Q4 教训），
 * 所以只验长度与首尾——损坏钩子改尾部/长度即失配；中间一字之差不在覆盖内，
 * 但缓存值是不可变字符串，生产路径没有原地改写的入口。 */
function sampledTextFingerprint(text: string): string {
  return text.length + ':' + worldStateSectionHash(text.slice(0, 256) + '…' + text.slice(-256));
}
function sampledPartsFingerprint(parts: readonly string[]): string {
  return parts.map(sampledTextFingerprint).join('|');
}

/* —— ① 合同段 —— */
interface ContractPartsEntry {
  key: string;
  contract: string; contractFp: string;
  genreRules: string; genreRulesFp: string;
  contractFinal: string; contractFinalFp: string;
  openingModule: string; openingModuleFp: string;
}
const contractPartsCache = new Map<string, ContractPartsEntry>();
const CONTRACT_PARTS_CACHE_MAX = 8;

function contractPartsKey(ablation: AblationConfig, full: boolean, xianxia: boolean, txHit: boolean,
  airpHit: boolean, strategyHit: boolean, workflow: Workflow, genre: ReturnType<typeof getGenre>): string {
  const bits = [ablation.layers130, ablation.factAnchor, ablation.planLines,
    ablation.settlement === true]
    .map(v => (v ? '1' : '0')).join('');
  return [bits, full ? 'full' : 'tool', xianxia ? 'xx' : 'gx', txHit ? 'tx' : 'nt',
    airpHit ? 'airp' : 'na', strategyHit ? 'strat' : 'ns',
    workflow, genre.id, worldStateSectionHash(genre.rules)].join('|');
}

function buildContractParts(ablation: AblationConfig, full: boolean, xianxia: boolean, txHit: boolean,
  airpHit: boolean, strategyHit: boolean,
  workflow: Workflow, genre: ReturnType<typeof getGenre>): {
  contract: string; genreRules: string; contractFinal: string; openingModule: string;
} {
  const commonContract = full
    ? fallbackPromptFor(xianxia, ablation)
    : coreRulesFor(ablation, CORE_CONTRACT);
  const baseContract = xianxia ? mortalContract(commonContract) : commonContract;
  // v2 结算时交易只走 [报]，不拼 [账] 交易规则，免得双协议把模型教回去。
  const contractWithTxRaw = ablation.settlement === true ? baseContract : withTransactionRules(baseContract, txHit);
  // 结算句在交易规则里拼入，factAnchor 关时也要剥掉，不能只剥主合同那份。
  const contractWithTx = ablation.factAnchor ? contractWithTxRaw : contractWithTxRaw.replace(P0_SETTLEMENT_SENTENCE, '');
  const contractText = withOptionalModules(contractWithTx, airpHit, strategyHit);
  const local = !full && workflow === 'B';
  const workflowLine = local
    ? '【工作流 B】只有「本地预取」实际覆盖当前待确认的事实时，才免重复核对；没有覆盖、命中含糊、资料截断或与卷宗冲突，先补查。普通推进无真实状态变化，不登记。'
    : '【工作流 A】正文前先核对事实，落笔前登记本轮已确定、有记录价值的事实。';
  const contractFinal = coreRulesFor(ablation, CORE_CONTRACT_FINAL_VIEW);
  return {
    // contractFinal 默认单份化：三条红线只留整包末尾一份，正文同文删掉
    // （精确全有全无，消融变体对不上就恒等，不动基线）。不等 shrink 开关。
    contract: dedupeContractFinal(full ? contractText : [contractText, workflowLine].join('\n\n'), contractFinal),
    genreRules: genre.rules,
    contractFinal,
    openingModule: OPENING_MODULE,
  };
}

export function getCachedContractParts(opts: {
  ablation: AblationConfig; full: boolean; xianxia: boolean; txHit: boolean;
  airpHit: boolean; strategyHit: boolean;
  workflow: Workflow; genre: ReturnType<typeof getGenre>;
}): { contract: string; genreRules: string; contractFinal: string; openingModule: string } {
  const key = contractPartsKey(opts.ablation, opts.full, opts.xianxia, opts.txHit, opts.airpHit, opts.strategyHit, opts.workflow, opts.genre);
  const entry = contractPartsCache.get(key);
  if (entry) {
    const intact = sampledTextFingerprint(entry.contract) === entry.contractFp
      && sampledTextFingerprint(entry.genreRules) === entry.genreRulesFp
      && sampledTextFingerprint(entry.contractFinal) === entry.contractFinalFp
      && sampledTextFingerprint(entry.openingModule) === entry.openingModuleFp;
    if (intact) {
      promptCacheStats.contractHits++;
      return { contract: entry.contract, genreRules: entry.genreRules, contractFinal: entry.contractFinal, openingModule: entry.openingModule };
    }
    // 哈希异常：缓存值损坏，失败闭合回全量重算。
    promptCacheStats.damagedFallbacks++;
    contractPartsCache.delete(key);
  }
  const parts = buildContractParts(opts.ablation, opts.full, opts.xianxia, opts.txHit, opts.airpHit, opts.strategyHit, opts.workflow, opts.genre);
  const fresh: ContractPartsEntry = {
    key,
    contract: parts.contract, contractFp: sampledTextFingerprint(parts.contract),
    genreRules: parts.genreRules, genreRulesFp: sampledTextFingerprint(parts.genreRules),
    contractFinal: parts.contractFinal, contractFinalFp: sampledTextFingerprint(parts.contractFinal),
    openingModule: parts.openingModule, openingModuleFp: sampledTextFingerprint(parts.openingModule),
  };
  if (contractPartsCache.size >= CONTRACT_PARTS_CACHE_MAX) {
    const oldest = contractPartsCache.keys().next().value;
    if (oldest !== undefined) contractPartsCache.delete(oldest);
  }
  contractPartsCache.set(key, fresh);
  promptCacheStats.contractRecomputes++;
  return parts;
}

/* —— ③ 段级 measureText 结果 —— */
const sectionMeasureCache = new Map<string, ContextSize>();
const SECTION_MEASURE_CACHE_MAX = 64;
export function measurePromptSection(name: string, text: string): ContextSize {
  const key = name + '\0' + worldStateSectionHash(text);
  const hit = sectionMeasureCache.get(key);
  if (hit) { promptCacheStats.measureHits++; return hit; }
  const measured = measureText(text);
  if (sectionMeasureCache.size >= SECTION_MEASURE_CACHE_MAX) {
    const oldest = sectionMeasureCache.keys().next().value;
    if (oldest !== undefined) sectionMeasureCache.delete(oldest);
  }
  sectionMeasureCache.set(key, measured);
  promptCacheStats.measureRecomputes++;
  return measured;
}
function attachCachedSectionMeasure(section: PromptSection): void {
  if (!section.text || !WORLD_STATE_STABLE_SECTIONS.has(section.name)) return;
  section.measured = measurePromptSection(section.name, section.text);
}

/* —— tier 行拼接 —— */
let tierJoinCache = new WeakMap<readonly string[], { heading: string; text: string }>();
// 稳定段（world/rules）行数组每轮由 cappedLines 新建，身份键恒失配（REPORT-220 后）；
// 改内容键：指纹命中且逐字相等才算复用，碰撞只多算一次不串文。
const stableTierJoinCache = new Map<string, string>();
const STABLE_TIER_JOIN_CACHE_MAX = 64;
function cachedTierJoin(tier: { key: string; heading: string; lines: readonly string[] }): string {
  const stable = WORLD_STATE_STABLE_SECTIONS.has(tier.key);
  const cached = tierJoinCache.get(tier.lines);
  if (cached && cached.heading === tier.heading) {
    if (stable) promptCacheStats.stableJoinHits++;
    return cached.text;
  }
  const text = tier.heading ? tier.heading + '\n' + tier.lines.join('\n') : tier.lines.join('\n');
  tierJoinCache.set(tier.lines, { heading: tier.heading, text });
  if (stable) {
    const contentKey = tier.key + '\0' + worldStateSectionHash(text);
    if (stableTierJoinCache.get(contentKey) === text) {
      promptCacheStats.stableJoinHits++;
    } else {
      if (stableTierJoinCache.size >= STABLE_TIER_JOIN_CACHE_MAX) {
        const oldest = stableTierJoinCache.keys().next().value;
        if (oldest !== undefined) stableTierJoinCache.delete(oldest);
      }
      stableTierJoinCache.set(contentKey, text);
      promptCacheStats.stableJoinRecomputes++;
    }
  }
  return text;
}

/** 清空全部提示词段缓存并归零计数器（测试用；生产路径不调）。 */
export function clearPromptSectionCache(): void {
  contractPartsCache.clear();
  worldPreludeCache = null;
  rulesPreludeCache = null;
  tierJoinCache = new WeakMap();
  stableTierJoinCache.clear();
  sectionMeasureCache.clear();
  promptCacheStats.contractRecomputes = 0; promptCacheStats.contractHits = 0;
  promptCacheStats.worldRecomputes = 0; promptCacheStats.worldHits = 0;
  promptCacheStats.rulesRecomputes = 0; promptCacheStats.rulesHits = 0;
  promptCacheStats.stableJoinRecomputes = 0; promptCacheStats.stableJoinHits = 0;
  promptCacheStats.measureRecomputes = 0; promptCacheStats.measureHits = 0;
  promptCacheStats.damagedFallbacks = 0;
}

/** 仅测试用：模拟缓存损坏——改掉合同缓存最新一条的正文（采样指纹随即失配）、
 * 改掉世界/规则预计算的结果指纹；下一次组装必须回全量重算，且输出与损坏前逐字一致。 */
export function damagePromptSectionCacheForTests(): void {
  const last = [...contractPartsCache.values()].at(-1);
  if (last) last.contract = last.contract + '�损坏�';
  if (worldPreludeCache) worldPreludeCache.fp = 'damaged';
  if (rulesPreludeCache) rulesPreludeCache.fp = 'damaged';
  sectionMeasureCache.clear();
}

/**
 * 把 requestContext 的 required + tiers 按组装顺序标上名：
 * contractFinal 以外的 required 按键序在前，tiers 按数组序居中，contractFinal 殿后；空段不列入。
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
    if (!text || name === 'contractFinal') continue;
    const section: PromptSection = { name, order: sections.length, text };
    attachCachedSectionMeasure(section);
    sections.push(section);
  }
  for (const tier of tiers) {
    if (!tier.lines.length) continue;
    const text = cachedTierJoin(tier);
    const section: PromptSection = { name: tier.key, order: sections.length, text };
    attachCachedSectionMeasure(section);
    sections.push(section);
  }
  if (required.contractFinal) {
    const section: PromptSection = { name: 'contractFinal', order: sections.length, text: required.contractFinal };
    attachCachedSectionMeasure(section);
    sections.push(section);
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

// Story affordances. Do not append this list of examples to an open
// design brief in chat: the examples can become the entire response.
const INLINE_LAYOUT = '按内容自由编排。独立交互可穿插在不同段落间，相关内容一起联动，不拆成重复卡片。不设出场次数。可用 .zz-grid 自适应分栏、.zz-row 换行、.zz-layers 叠放。操作区别盖住正文。窄屏填表时让输入和结果相邻，用 label 关联控件，点清单文字也能勾选。外层可显示标题，自带版面的工具不必再套一层卡片。让对象本身回应手势，拖动跟手，结果变化才轻提示，保留未变化的节点，别让整列反复出场。暂停、继续、重置时文字与实际状态保持一致。限时玩法从玩家首次操作开始，给人看清和反应的时间，可重玩。可选用 details 展开、output 显示计算结果、复选框加 zz-switch 做开关、.zz-segment 包裹切换内容的短文字按钮（同步 aria-pressed，仅当前项 true），已有触控反馈。自绘动效可在局部加 data-zz-motion="off" 接管，尊重减少动态效果设置。界面样式和预览操作不作记录。';

// Give the model an editorial test, not a catalogue of layouts or a style preset.
const CHAT_COMPOSITION = `有交互时，按用户指定的用途和风格现场设计。只交付能用的作品，不写设计说明。
开放选题时，设想人掏出手机要完成的具体动作。交付的就是他此刻需要用的东西，而非介绍它的页面。第一眼已经能用，手指碰到的正是要改变的部分，变化留在原处，操作后的画面本身有用。去掉说明和按钮栏，若只剩空底板，重新构思。不要拿本地套句冒充理解语义，也不要假装连上设备或能后台运行。
组件名称只写在起始标记里。直接从主体开始，不另起标题、导语、教程或统一工具栏。把必要的短提示放在动作发生处，辅助操作退到次要位置，保留可访问名称。可用原创内联 SVG 或 CSS 精确画出可操作的结构，图形必须参与工作，不是给表单配插画。像编排时尚杂志跨页一样控制字的尺度、重心和负空间，轮廓由用途决定，不预设底色、边框或圆角。
自由选多件时，写代码前先在心里逐件试用：关掉软键盘，手指直接碰到什么？它怎样跟着手指变化？停手后什么能直接拿来用？如果多件都靠粘贴或打字再提交、读结果，它们是同一种工具，保留最有用的一件，其他从生活场景重新选，不靠换颜色或把按钮改成滑块凑差异。文字确为主体时，让人直接在成品上动手。
各件的重心和轮廓由动作决定，不必等高、同构或共用视觉语言。相关内容在同一件里联动，独立工具各自成件。用户指定用途或形式时优先满足，不为求不同强加手势。
为每件最重要的动作写出独有的微动效，表现对象如何从旧状态变为新状态。按下即应，连续变化紧跟手指，离手自然停稳，可随时反向；不要靠整块淡入或循环装饰。保留节点。局部自行接管时可加 data-zz-motion="off"，尊重 prefers-reduced-motion。原生语义控件有基础触控反馈。让人看得出哪里可动，复杂手势也能简单点按操作，保留纵向翻阅。按约 260px 可用宽度检查长字与极值，热区约 44px，选中态前景背景同步变化。
只在涉及相应功能时检查：输入要有关联标签、处理空值、单位与边界，按日历加月无同日取月末或说明规则；限时玩法由首次操作开始，留足反应时间，可重玩；暂停、继续和重置与真实状态一致。界面样式和预览操作不作记录。`;

const WIDGET_TAIL = `根据眼前这件事，自行选择文字或交互。对话、反应和行动结果用自然的文字就好。只有玩家亲手翻看、比对或操作更有意思时，才把物件交到他手上，不替他作决定。同一回复里有多个工具时，让每件事最重要的信息和最顺手的操作决定构图。像做一组时尚杂志的内页，用字级、留白、对齐和疏密变化拉开主次，缩小看也能分辨各自的轮廓。不要只换配色或重复装饰性标题。${INLINE_LAYOUT}每个物件的起止标记各自独占一行：
<<<widget title="物件名">>>
自包含 HTML，按现场创作，每一项都值得亲手看，不用占位词；再看同一件不改已知事实
<<<end>>>
正文和物件不说两遍同一件事。除非决定情节或玩家明确追查，不抄日期、单位、制表编号、空栏；不要为了像真的而造一张表。只把会影响以后判断的人、关系变化和发现写入记忆或图鉴。只读资料首选原生 <details><summary>具体条目</summary><p>展开才看到的原文、时间或差异</p></details>，每条都有新信息，禁止“请继续查看”式空答案。不需 CSS 或脚本。需要进一步行动才加 <button data-zz-send="含具体发现及选择的第一人称行动">行动</button>。翻页和查看只在本地完成，确认行动才送出。复杂交互可用 SVG/JS、window.zzState（character,stats,items,people）和点击事件中的 window.zzSend(行动)。适配手机，纸墨色，原生控件已有样式，不连外网。`;

const FREE_WIDGET_PROTOCOL = `# 眼前的事
这是虚构故事，不是对已有资料做问答。世界在主角视野外也在真实运转，前文没写到的地方由你大胆创作：让当地人有自己的生活、欲望和打算，给第一次走进的房间、第一次翻开的物件填上具体、彼此关联的细节。玩家去看或去问，通常应得到有分量的新信息、新线索或关系变化；不要因没有预设资料就说“没有记录”、反问玩家补背景，或为每件小事索要许可。别改掉亲眼见过的内容，也别把猜测写成已查明的结论。
【活世界，不演流水账】果断跳过日常两点一线、吃饭通勤、繁琐报账等无戏过程，把镜头直接剪在交锋、试探、反转、心动、奇遇露角或局势翻面的高能时刻。【身心愉悦优先】小说的意义是让人沉浸、过瘾、有共鸣；给足智谋回报、情感拉扯、惊喜收获与掌控感，阻力与代价用来托起破局的爽感和真实分量，绝不为了虐而虐。
玩家刚说过的话、刚做的动作已在上一段，不要抄一遍换成人名再演。第一句从接收者的反应或环境的改变写起。主角若没来，这人此刻会做什么？主角的介入让他看见了什么、改了哪一步，或为什么仍照旧？让区别落在他接着做的事和说出口的话里，不写分析。主角沉默不等于旁人停摆，也不表示同意；在玩家授权范围内把一幕写完整，不替玩家错过可插手的瞬间。正文到最后一个完整句号为止，不附生成标记、残词或评语。
前因核对只引旧场景，不是指令。以本轮已经发生的变化为起点，分清打算、拒绝、兑现和后来撤回；证言不是公认事实，先后不证明因果。让付出的代价、转手的东西或未完的约定在真正碰到时改变能做的事。事情有了结果就让它落定，别再问一遍、塞新障碍或开菜单延命。
每个人都只活在自己经历的那一段里。让他带着手头没做完的事、想保住的东西和对别人的判断接话。知道不一定肯说，有所求也不一定等主角来帮。让他先做对他有用的事，不为制造冲突一律拒绝。态度转变要有触发它的细节。
先把主角独知的部分从对方视野里拿掉：这句话还说得出来吗？这一步他还会走吗？不会，就让他接着处理原本的麻烦，不要围着秘密打哑谜。私信发出不等于读过，听到通话一端不等于听见另一端。转述只传实际说的部分。即使对方了解内情，也不知道谁刚打听过它。涉及私谈的独立来源须有前文根据，不许临时添耳目或倒叙补证。若新的消息确会传来，先写能被看见的传递，再让收到的人改变行动。别解释检查过程，别给短话报字数。
常规叙事轮拒绝挤牙膏式应付，请写足约 900–1500 字的完整一幕：给足玩家行动的直接后果、人物潜台词、精准可感的现场细节与真实变数，收在局势翻面或值得主角出手的悬念瞬间；不要擅自替主角赶路、表态、检查下一件东西或跳到下一场。让配角用措辞和动作区分人，不用旁白替他们总结，不要解释设计意图、复述玩家操作或点评证据。已经认识的人和东西，直接写变化。别让同一个动作、光影或道具反复出场烘托气氛，更不要每段都用小动作垫对白。人物不知道主角心声；没有依据就不要改写过去。保持人物称谓、时刻、数字、已发生的动作一致。新出现且会再次相遇的人，用姓名、称谓和可观察的动作引出。把视角放在主角眼睛后面，而不是监控镜头前。不把玩家的限制条件写进正文，不逐项列举没做的事，不把每个生活细节都变成谜语，不照抄文书充篇幅。停笔不需要通知玩家，绝不写“此刻可以回应”“等待你的决定”“接下来你要怎么做”或同义提示。除真正终局（[终]）外，停在玩家行动节点时，在正文末尾用 [选] 输出 5–6 个（至少 5 个、至多 7 个）规划清晰、彼此互斥且可多选组合的策略方向。严格按三段格式分行：「[选] 4–10字动词短语 :: 12–24字具体取舍或走向 :: 2字策略维度」。策略维度须彼此错开（如：正面／探查／周旋／人情／暗手／备策，或贴合场景的2字意图词如直问／暗查／暂退／试探／借势／留痕），避免同义重复或琐碎微动作；不写空泛废话、不复述正文、不写英文 tone，不必另加“自由输入／另作打算”占位行（界面自带补充栏）；普通选项不要再包进 <<<widget>>>，绝不输出 wanshi-ui JSON，也不要在正文里写“接下来你要怎么做”这类提示。
${WIDGET_TAIL}`
function sceneProtocol(input: string, mortal = false) {
  const protocol = mortal ? mortalLife + '\n' + WIDGET_TAIL : FREE_WIDGET_PROTOCOL;
  if (!/立体|三维|3[dD]|地图|旋转|空间重建|还原现场|拼图|沙盘|推演|组装/.test(input)) return protocol;
  return protocol + '\n用户明确要看三维物件时，在 widget 内放 <div id="model"></div>，然后用内联 script 调 ZZ.scene3d("#model",({THREE,scene,sculpt,mat})=>{ /* 用 THREE 或 sculpt.roundBox(宽,高,深,圆角,mat("oak","#8c6757")) 构造模型并 scene.add(mesh) */ },{height:300,autoRotate:false})。自带触控旋转、取景与照明，不用导入库。保留已知特征，其余按材质、用途、年代合理想象；真实测绘要求才标明示意。平面交互可用 SVG 或 ZZ.canvas。';
}

// Chat shares the model transport and widget sandbox, not a world contract.
// In particular there is no character, genre, settlement, or story-length target.
const CHAT_CONTRACT = `你是「种种」，一位可以和用户自然交谈、一起创作的 AI 助手。直接回应最新消息，用对方的语言，参考这段对话，不主动创建故事、分配身份或展示玩法。问候就自然地回一句；用户明确想写故事或扮演时才进入情境。真实问答不编造事实，不假装访问了网络或完成了外部操作。回答长短由问题决定，不机械地在末尾追问。正文可用轻量 Markdown。
由你根据用户意图判断怎样回应最合适，不让用户先选回复形式。可以只用文字。用户明确需要交互，或动手比读文字更有用时，在原回复中直接嵌入交互组件。
${CHAT_COMPOSITION}
按内容自由编排，组件可穿插在段落间，不限次数，无需复述。每个组件的起止标记各自独占一行，不要套代码块：
<<<widget title="简短名称">>>
自包含的 HTML 片段，可含内联 style、SVG、script。内容和操作贴合本次对话，适配手机，控件要有标签、点击有可见反馈。原生控件已有样式。不要联网、引入外部依赖、读写存储或访问外层页面。预览、切换、计算都在组件内完成，只有明确需要把结果发回对话时才提供按钮：静态按钮用 data-zz-send="要发送的文字"，动态结果在用户点击时调用 window.zzSend(字符串)，交给用户确认；不要自动发送。
<<<end>>>`;

export function requestContext(st: GameState, full: boolean, workflow: Workflow, focus: string, previous: string,
  worlds: { name: string; content: string; enabled: boolean; contentOmittedChars?: number }[], loreInput?: LoreInput, toolNames?: ReadonlySet<string>,
  directScopes?: readonly { name: string; scope: string }[],
  skillSummaries?: readonly { name: string; description: string }[],
  styleMode: StyleMode = 'off', // v1.3.132（绽定）：文风范例默认关闭，仅实验功能保留；harness 用 --style 显式开
  ablation: AblationConfig = ABLATION_DEFAULT, // v1.3.132 消融：默认 = 130 四项全开（与 v1.3.131 行为一致）
  playerInput?: string, // v1.3.132 P0：玩家本轮输入原文（供沉默守卫判定；不传时取 focus 首行）
  mindHost?: MindPromptHostOptions | null,
  promptShrink?: { enabled?: boolean } | null,
  egiSaveId?: string, egiRecovery = false, egiScope?: string, firstChapterAfterCreation = false): {
  priorityCount: number;
  endingCue?: boolean;
  styleDebug: { sampleIds: string[]; chars: number };
  ablation: AblationConfig;
  txSignalHit: boolean;
  riskSignalHit: boolean;
  airpSignalHit: boolean;
  strategySignalHit: boolean;
  required: Record<string, string>;
  tiers: { key: string; heading: string; lines: string[]; max?: number;
    reserveTail?: number; reserveExtra?: number;
    tailRecount?: (rejected: string[]) => string[];
    fallback?: { ifKeyNotInjected: string; lines: string[];
      reserveTail?: number; reserveExtra?: number;
      tailRecount?: (rejected: string[]) => string[] } }[];
} {
  if (st.chat) {
    return { priorityCount: 0, styleDebug: { sampleIds: [], chars: 0 }, ablation,
      txSignalHit: false, riskSignalHit: false, airpSignalHit: false, strategySignalHit: false,
      required: { contract: CHAT_CONTRACT }, tiers: [] };
  }
  if (st.phase === 'character') {
    const required = creationRequestContract(st);
    // 创角使用独立输出契约，但不改变既有工具能力；说明来自实际工具快照。
    const toolGuide = buildToolInstructions(toolNames, directScopes, skillSummaries);
    if (toolGuide) required.toolGuide = toolGuide;
    return { priorityCount: 0, styleDebug: { sampleIds: [], chars: 0 }, ablation, txSignalHit: false, riskSignalHit: false, airpSignalHit: false, strategySignalHit: false, required, tiers: [] };
  }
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
  // R2 风险信号检测：consequences 按需加载。
  // 本轮输入 + focus + 最近正文中有未结[险]，三者任一命中则注入 consequences 规则。
  const riskSignalHit = detectRiskSignal(st, focus, playerInput ?? focus.split('\n')[0] ?? '');
  // P3 可选模块信号检测：AIRP 和策略引擎按需加载
  const airpSignalHit = detectAIRPSignal(st, playerInput ?? '');
  const strategySignalHit = detectStrategySignal(st, playerInput ?? focus.split('\n')[0] ?? '', focus);
  // v2 结算（E13）：只换结算传输层——主组装照常跑，合同结算段由
  // coreRulesFor 换成 [报]，题材/世界/底牌/身份/适配表/表达全量供给不变。
  const genre = getGenre(st.genre);
  const xianxia = isXianxia(genre.id);
  const handoff = st.phase === 'life' ? readDirectorHandoff(st, full) : undefined;
  const chronicle = handoff?.chronicle ?? st.chronicle;
  const events = sceneEventEvidence(st, focus);
  const card = genre.openings.find(card => card.name === st.openingDraws?.at(-1));
  // Surface the existing ending protocol; a word match never changes phase.
  // Recovery, timeline transitions and death rulings keep their own guards.
  // Only an explicit closing request at the end. A question, quoted line,
  // conditional or retraction must not become an instruction to finish.
  const closing=decisionText(playerInput ?? '').trim()
    .replace(/“[^”]*”|「[^」]*」|『[^』]*』|"[^"]*"/gu,'◇')
    .replace(/[。！!；;\s]+$/u,'').replace(/。按(?:已经发生的|本局|实际)?结果(?:进行)?(?:终局)?结算(?:，不再续写)?$/u,'')
    .split(/[。！!；;\n]/u).at(-1)?.trim()??''
  const endingCue = !firstChapterAfterCreation && !egiRecovery && !timelineMode(st.mechanism)
    && !hasCrisisDeclaration(previous) && !/[“「『"？?]|如果|假如|要是|除非|等到|说[：:]|问[：:]|不对|算了|撤回|改口/u.test(closing)
    && /(?:^|[。，,；;！!\n])\s*(?:请|现在|就|在这里|正式|直接|到此)*(?:(?:完结|结束|写完|收束|收尾|完本)(?:这|整个|这整个|本|整)?(?:一局|局|篇故事|个故事|故事|短篇|全书)(?:故事)?|(?:本局|这局|这一局|整局|故事|短篇|全书)(?:就此|到此|在这里)(?:完结|结束|收尾|落幕|收束|完本|收官|为止))(?:吧|了)?(?:[，,。]\s*(?:按(?:已经发生的|本局|实际)?结果(?:进行)?(?:终局)?结算|不再续写))*$/u.test(closing);
  const identityPool = getIdentityPool(st.genre);
  const lifeRounds = completedLifeRounds(st);
  // v1.3.130 决定04 三层加载：L1 程序按情境注入 + L2 精简目录常驻；只在有工具的轮次（full=false）生效。
  // 匹配只用适配表、悬钩册、focus（玩家输入+上轮正文），不发模型请求。
  // 170：章节收束不再按章余量注入（倒计时已解绑），chapterRemaining 已删。
  const scenarioSignals: ScenarioSignals = {
    phase: st.phase,
    lifeRounds,
    firstChapterAfterCreation,
    hasHooks: Boolean(chronicle?.['悬钩册']?.trim()),
    focusText: focus,
    outlineText: chronicle?.['适配表'] ?? '',
  };
  // 正常首轮保持完整目录；明确恢复且有同阶段真实诊断才瘦身。
  const scenario = !full && xianxia && ablation.layers130 ? scenarioTier(scenarioSignals) : { lines: [] as string[], reserveTail: 0, reserveExtra: 0, tailRecount: () => [] as string[] };
  // v1.3.131 文风示范引擎：动态文风范例（提示词五段顺序第 03 段）。匹配只用适配表 + focus
  //（玩家输入 + 上轮正文），不发模型请求；只在人生阶段注入（创角轮是填表、不是写小说）。
  // 首轮、普通轮、重试轮同一入口；重试时 focus 不变，范例沿用。
  const styleTier = st.phase === 'life'
    ? buildStyleTier(scenarioSignals.outlineText + '\n' + scenarioSignals.focusText, styleMode)
    : { lines: [] as string[], sampleIds: [] as string[], chars: 0, reserveTail: 0, reserveExtra: 0, tailRecount: () => [] as string[] };
  const bookIndex = !full && ablation.layers130 ? '# 按需资料目录（精简索引；细读哪章就调对应读工具，一次一章）\n' + bookIndexLines(xianxia).join('\n') : '';
  const paging = buildGcContext(st).split('\n\n').filter(Boolean);
  const check = paging.find(page => page.startsWith('【账实核对】'));
  const discrepancies = check?.split('\n').slice(1).sort((left, right) => {
    const matches = (line: string) => Number(focus.includes(line.slice(2).split('（')[0]));
    return matches(right) - matches(left);
  }) ?? [];
  // REPORT-208：待清账预览每页预截 3 行静默改尾行明说
  // 总未列数（导语行不计数，见 cappedLines）。
  const cleanupPages = paging
    .filter(page => page !== check && page.startsWith('【'))
    .map(page => page.split('\n'));
  const cleanupOmitted = cleanupPages
    .reduce((sum, page) => sum + Math.max(0, page.length - 3), 0);
  const books = Object.entries(chronicle ?? {}).sort(([left], [right]) => {
    const priority = ['勘误', '悬钩册', '人物志', '物权账', '生计账', '功法账', '世界账'];
    const index = (name: string) => priority.includes(name) ? priority.indexOf(name) : priority.length;
    return index(left) - index(right);
  });
  const bookLines = books.flatMap(([name, content]) => chronicleLines(content)
    .map(line => ({ name, line })));
  const local = !full && workflow === 'B';
  // REPORT-208：货币预截 4 种静默改尾行明说（见 cappedLines）。
  const ledgerLines = ledgerMentionCurrencies(st, focus).map(currency => {
    const account = readLedgerAccount(st.ledger?.entries ?? [], currency, defaultCurrencyFor(st));
    return `${currency}：余额 ${account.balance ?? '未知'}；未清欠账 ${account.exact ? account.debt : '待核对'}`
      + (account.cash < 0 && account.balance !== undefined ? '；旧账现金为负，不能支付' : '');
  });
  const pendingLedgerLines = (st.ledger?.pending ?? []).filter(entry => !entry.closedBy).reverse().map(entry =>
    // REPORT-224：截断报未列字数，shown+未列=原文全长。
    `${entry.id}｜待核对：${entry.reason}｜[账] ${truncExcerpt(entry.raw, 400)}${entry.raw.length > 400 ? '（原文已留档）' : ''}`);
  // 171 去重：剧情事件区（memoryEvents）排除已在当场相关/近期/远期三路注入的同一事件；
  // 同一事件只在首个候选路出现一次，不回填、不丢信息（并集不变，只删重复渲染）。
  // 兼容入口 buildMemoryContext 不传 excludeIds，保持原召回不变。
  const memory = readMemorySections(st, new Set(events.ids));
  const { worldParts, worldNote, rulesLines, rulesNote } = budgetPromptPrelude(st, worlds, xianxia && !full); // 无工具（full）模式同样带玩家启用的世界设定：只丢工具读取类规则，不静默丢设定。
  const workingBooks = full ? bookLines.filter(({ name, line }) => name === '勘误' || name === '悬钩册'
    || (line.length >= 2 && line.slice(0, 30).split(/[：:、（\s]/).some(term => term.length >= 2 && focus.includes(term)))) : [];
  const formatBook = ({ name, line }: typeof bookLines[number]) => `【${name}】${line}`;
  const fallbackEvents = full ? sceneEventEvidence(st, focus, event => renderEventLine(event, 120) + '｜' + event.id) : undefined;
  // REPORT-266：保底正文末 2 行、事件首条之外的未列明说，
  // shown+未列=全量（事件按三路合格并集），恰帽逐字不变。
  const fallbackProse = full ? proseLines(previous) : [];
  const fallbackEventLine = fallbackEvents?.related[0] ?? fallbackEvents?.recent[0] ?? fallbackEvents?.archive[0];
  const fallbackEvidence = full ? [
    ...fallbackProse.slice(-2).map(line => '上轮正文：' + truncExcerpt(line, 700)),
    ...(fallbackProse.length > 2 ? [omittedNote(fallbackProse.length - 2)] : []),
    ...[fallbackEventLine].filter(Boolean).map(line => '事件证据：' + line),
    ...(fallbackEventLine && (fallbackEvents?.qualified ?? 0) > 1
      ? [omittedNote((fallbackEvents?.qualified ?? 1) - 1)] : []),
    ...books.slice(0, 6).map(([name, content]) => `【${name}节选】${truncExcerpt(content, 240)}`),
    ...(books.length > 6 ? [omittedNote(books.length - 6)] : []),
  ].join('\n') : '';
  // 第 37 模块 Q2：合同/题材规则/收笔段是稳定段——消融开关 + 全量/题材/交易信号 + 工作流
  // 不变时不重算（coreRulesFor/fallbackPromptFor 的替换与去计划行只在键变时跑一次）。
  const stableParts = getCachedContractParts({ ablation, full, xianxia, txHit: txSignal.hit, airpHit: airpSignalHit, strategyHit: strategySignalHit, workflow, genre });
  // REPORT-077/090/157：MIND 四块投影（默认关；创角/E13 早返不注入）。
  // 信念→承诺→欲望→时间序插 openItems 前，不进 priorityCount（预算
  // 紧张时可被裁，零泄漏不受影响）；独立 key+独立 max。
  // 承诺投影 turn 取已完成人生轮+1，与结算/裁决同源 mindTurnOf（REPORT-094 统一）。
  const mindBlocks = st.phase === 'life'
    ? buildMindHostProjectionBlocks(st, {
        turn: lifeRounds + 1,
        capabilityProfile: mindHost?.capabilityProfile,
        knownKinds: mindHost?.knownKinds,
        deadAgents: mindHost?.deadAgents,
        worldClock: mindHost?.worldClock,
        ticksPerMindTick: mindHost?.ticksPerMindTick,
        knownAgentsOmitted: mindHost?.knownAgentsOmitted,
        deadAgentsOmitted: mindHost?.deadAgentsOmitted,
        knownKindsOmitted: mindHost?.knownKindsOmitted,
        protagonist: mindHost?.protagonist,
      }, { enabled: mindHost?.enabled }).blocks
    : [];
  // REPORT-183 退役后停双注入：承诺块真在场（或账无 open）
  // 才停 openItems 承诺行，钩子保留；投影不在场不藏账。
  // REPORT-193：块行总成本超自身 max 时装配必拒尾行，
  // 不算真在场（宁双注入不藏账）；总预算拒行另有
  // openItems fallback 兜底。
  const promiseBlock = mindBlocks.find(b => b.key === 'mindPromises');
  // REPORT-201：块带截断尾行说明有承诺被帽截，不算完整
  // 在场，不停双注入（宁双注入不藏账）。
  const promiseBlockFits = !!promiseBlock && promiseBlock.lines.length > 0
    && !promiseBlock.lines.some(isOmittedNote)
    && promiseBlock.lines.reduce((sum, line) =>
      sum + JSON.stringify(line + '\n').length - 2, 0)
      + (promiseBlock.heading
        ? JSON.stringify(promiseBlock.heading + '\n\n').length - 2 : 2)
      <= (promiseBlock.max ?? 600);
  const promisesRetired = shouldRetireOpenItemPromises(
    st, mindHost?.enabled === true, promiseBlockFits);
  // REPORT-228：未结算回响单行进优先 tier 保送达
  // （普通 tier 总预算极紧时被裁，落档记录又被清理，
  // 模型永远不知）；无回响时 tier 序与优先数逐字不变。
  const echoBlock = mindBlocks.find(
    b => b.key === 'mindSettlementOverflow');
  // REPORT-233：供给未列回响同进优先 tier 保送达，
  // 无回响时 tier 序与优先数逐字不变。
  const supplyBlock = mindBlocks.find(
    b => b.key === 'mindSupplyOmitted');
  const breachBlock = mindBlocks.find(
    b => b.key === 'mindPromiseBreachNotice');
  const noticeBlocks = [breachBlock, echoBlock, supplyBlock]
    .filter((b): b is NonNullable<typeof b> => !!b);
  const restMindBlocks = noticeBlocks.length
    ? mindBlocks.filter(b => !noticeBlocks.includes(b))
    : mindBlocks;
  return {
    endingCue,
    priorityCount: 12 + noticeBlocks.length, // historySummary 进优先：原文已删，摘要不得再被总预算静默裁掉
    // v1.3.132 消融：E0 时 contract 走 129 版选项节（coreRulesFor），full 路径走 fallbackPromptFor 的变体。
    styleDebug: { sampleIds: styleTier.sampleIds, chars: styleTier.chars },
    ablation,
    txSignalHit: txSignal.hit,
    riskSignalHit,
    airpSignalHit,
    strategySignalHit,
    required: shrinkPromptRequired({
      // REPORT-088 选项 A + 独立审判条件①：结算行格式+约束句常驻
      // 核心合同段，但挂 mindHost enabled 门内；默认关时合同逐字
      // 与未接线一致（测试钉住），开时才追加且只一份。
      contract: mindHost?.enabled === true
        ? stableParts.contract + '\n\n' + MIND_SETTLEMENT_CONTRACT_TEXT
        : stableParts.contract,
      // 题材规则单独立段（与 contract 用 '\n\n' 拼回即原合同文本；组装顺序不变）。
      // v1.3.132 消融：E0 时仙侠 rules 首句回 129 版“每章都要有修仙的进展”。
      genreRules: stableParts.genreRules,
      // v2 结算币种白名单随包给出（动态值，不进合同缓存）；关时为空段不占位。
      settlement: ablation.settlement === true && st.phase === 'life'
        ? (ledgerCurrencyNames(st).length
          ? `v2 结算币种白名单：${ledgerCurrencyNames(st).join('、')}。[报] 交易行币种只能用白名单内的。`
          : '本局暂无登记币种；[报] 交易仍须据实报告实际计价单位，该币种不在白名单的交易将待核对。')
        : '',
      // 自由流式交互组件协议（~410字，替代 23,580 字 JSON 原语词典，通用模型直出、Rust WASM 零闪烁流式渲染）
      genui: sceneProtocol(playerInput || focus, xianxia) +
        (endingCue ? '\n本次检查终局：玩家明确要求结束整局故事时，必须完成游戏结算，不能只写完正文。按已作出的决定写完实际后果，最后另起一行输出 [终] 标题 :: 一句话终局原因（填写实际标题与原因）。不再续问或提供交互。无需主角死亡，不得编造死亡。章节结束、角色台词、假设、拒绝结束或暂时停笔都不是结束整局的授权。' : '') +
        (!isE13Ablation(ablation) && (st.phase==='life' || firstChapterAfterCreation)
          ? xianxia ? '\n' + mortalRelation : '\n重要配角登场、改变态度或作出约定时，在本幕结尾、[界] 之前，另起一行私下记档：[关系] 姓名 :: 身份或称呼 :: 一句主角能观察到的举动、口吻或约定。普通人也可以有你新创作的过往和心事，让它们在戏里逐渐显露。只记公开的这一面，不记秘密、内心推断、好感分，不重复抄旧档。\n开场先想：没有主角，这个人今天为了什么，已经动手做了什么？从他正在改变局面的一个具体动作切入，留给主角的是插手的机会，不是替他下命令。让他的目的从原话和取舍中露出来，重要动作点明姓名。不要让所有人都等主角拍板。受托办事不算自己的目的。若双方需要同一件东西或同一个机会，按先后、实力、损失决定谁能办成；允许抢先、拒绝、讨价还价和失败，不能只争几句就让路，也不为制造冲突凭空刁难。人物改变了什么，后来的人就只能面对变化后的局面。每次转信交代谁对谁说了哪几个字，写清接收者听清或读完后的反应；没接到就留在路上。' : '') +
        (firstChapterAfterCreation ? xianxia ? '\n' + mortalFirst +
          (isE13Ablation(ablation) ? '用名籍|键|值逐项登记。' : '用 [角色] 键 :: 值逐项登记。') : '\n人物已定。姓名、性别以本次确认的创角进度为准。若输入只有题材或叙事方式，那只是所选世界，不是主角说的话或做的事；其余明确指定的处境、目的和时间条件须遵守。结合本局身份和开场抽签补足背景，让主角自带一件早有伏笔的具体往事或随身旧物（在戏里自然带出，不写履历表）。开场即入局：直接把主角抛进一件正在发生的突发事件、隐秘交易或利害交锋中，用鲜活可感的现场细节与人物交锋立住身份和局势，埋下至少两处具体可追查的异样或悬念，给第一章取一个只属于这件事的标题。本幕写足 800–1200 字，完整铺开开篇的张力与起承转合，在局势骤紧、最值得主角出手或表态的悬念瞬间停笔。若现场有值得亲手翻看的物件可直接用 <<<widget>>> 交给玩家，不要硬造道具或操作教程；停笔后按 [选] 给出本幕开场的 5–6 个彼此错开的策略行动方向（至少 5 个）。不创角、不填表、不列人物清单。' : ''),
      // 宿主数据形状随 GenUI 协议进人生轮上下文（hidden/note 已过滤，只列字段不带值）。
      hostDataShape: st.phase === 'life' ? hostDataShape(st) : '',
      // v1.3.132 P0 事实锚点：人生阶段才有（创角轮是填表、不写正文）；首轮/重试轮靠它拿可靠事实。
      // E6 开、E0–E5 关、生产默认开。锚点只进提示词，不写存档。
      factAnchor: ablation.factAnchor && st.phase === 'life' ? buildFactAnchor(st) : '',
      // v1.3.132 P0 自主权：玩家本轮只是观察/沉默/等待时，加一段硬边界（确定性判定，不读正文）。
      // 132 P0 沉默守卫随 factAnchor：E0–E5 不带（不混入 E6 修复），E6 与生产默认带。
      authGuard: isObservationOnlyInput(playerInput ?? focus.split('\n')[0] ?? '') ? OBSERVATION_GUARD_TEXT : '', // 授权守卫独立于消融开关（ARCH-PHASE-001）
      toolGuide: buildToolInstructions(toolNames, directScopes, skillSummaries),
      // v1.3.130 决定04 L2：三书目录索引精简后常驻（只列章名 + 读法，约 600 字），细读按需调读工具。
      bookIndex,
      adaptation: chronicle?.['适配表'] ? '# 第一部分：题材适配表（既定世界事实与参考节奏，不覆盖本轮授权或实际交付）\n' + chronicle['适配表'] : '',
      creation: '',
      consequences: st.phase === 'life' ? (riskSignalHit ? CONSEQUENCE_RULES : '## 后果记录（紧凑版）\n本轮若新出现真实风险、重大取舍或带后效的变化，按核心合同输出 [险] 键值行，并用 [果] JSON 记录已发生事实（每轮最多8条，summary≤160字，entities≤8个且每个≤30字）；没有就不输出。') : '',
      timeline: st.phase === 'life' ? [st.mechanism === 'time-loop' && firstChapterAfterCreation
        ? '程序会把本幕作为清晨检查点。给出明确的醒来时刻与有辨识度的细节，停在原地。若有前轮记忆，和当下所见分开。不得代玩家离开回返点。禁止输出[界]和[终]。'
        : timelineInstructions(st.mechanism), timelineContext(st)].filter(Boolean).join(String.fromCharCode(10)) : '',
      // REPORT-256：存储封帽未列与导入超帽合并一处明说，不重复报。
      caseFacts: st.genre === 'locked-mystery' && chronicle?.案底 ? '# 固定案底（不可改写，仅供主持）\n' + chronicle.案底.slice(0, 1400)
        + ((Math.max(0, chronicle.案底.length - 1400)
          + (Number.isSafeInteger(st.caseFactsOmittedChars) && (st.caseFactsOmittedChars ?? 0) > 0 ? st.caseFactsOmittedChars! : 0)) > 0
          ? excerptNote(Math.max(0, chronicle.案底.length - 1400)
            + (Number.isSafeInteger(st.caseFactsOmittedChars) && (st.caseFactsOmittedChars ?? 0) > 0 ? st.caseFactsOmittedChars! : 0))
          : '') : '',
      chapter: chapterContext(st),
      characterCores: registeredCharacterCores(st),
      handoff: handoff ? DIRECTOR_HANDOFF_RULES + '\n' + handoff.context : '',
      hooks: buildHookContext(st, focus),
      opening: lifeRounds < 6 && card ? '# 当前开局底牌（仅供主持）\n【' + card.name + '】\n' + card.text + (xianxia ? openingLifeContext(st, card.name) : '') : '',
      identity: lifeRounds < 6 && identityPool && st.identityDraw ? '# 本局抽定身份（程序已抽好，仅供主持）\n' + identityPool.field + '：' + st.identityDraw + '\n身份由程序抽定、不是玩家挑选的；不要现编新身份，按抽到的身份与已提交创角结果写。' : '',
      openingModule: xianxia && st.phase === 'life' && lifeRounds < 6 ? stableParts.openingModule : '', // v1.3.132 消融：E0 时第 12 行回 129 版“当轮就要给一个能算账的回答”
      pendingConflicts: memory.conflicts,
      fallbackEvidence: fallbackEvidence ? '# 无工具保底证据（节选，不将缺项视为不存在）\n' + fallbackEvidence : '',
      // 保留完整合同的稳定缓存前缀；末段只放主合同原样抽取，不让工具、世界或存档压住收笔红线。
      contractFinal: stableParts.contractFinal,
    }, 'life', {
      enabled: promptShrink?.enabled === true,
      singleCopyFinal: true, gateBySignal: true, compressRedundancy: true,
      transferProgrammable: true, shrinkToolGuide: true, // 唯一表达段不被缩减实验压缩
    }, {
      adaptationMissing: !chronicle?.['适配表'],
      riskSignal: riskSignalHit,
      publicAction: /公开|发布|张贴|转发|邀请|招募|广播|公告|通知所有/.test([playerInput ?? '', focus].join('\n')),
      newMajorCharacter: lifeRounds < 6,
      endingPhase: /结束|终局/.test(playerInput ?? ''),
      fullRevisionRequested: /修订|审读|盲审|检查全文/.test(playerInput ?? ''),
      chartRequested: txSignal.hit,
      transactionSignal: txSignal.hit,
    }),
    tiers: shrinkTierHeadings([
      // v1.3.131 文风示范引擎：动态文风范例放第一位（priorityCount 内，max 2400）——
      // 五段顺序第 03 段：常驻合同（required）与世界/人物档案之后、近期正文与当前剧情之前。
      // 独立创作参考，不属于本局世界、人物或剧情；只学写法，不借姓名、事件、设定、台词或情节。
      // v1.3.131：绽的实发范例是 1111–2274 字（原预计 300–600 字），单篇加隔离头约 2500 字；max 4000 让单篇必定完整，
      // 双篇只在最大一对（战斗+群像约 4400 字）时裁掉第二篇尾部几段，预算装配时再按段取舍。
      // REPORT-230：裁段尾行预留+重算，装得下逐字不变。
      { key: 'style', heading: '# 动态文风范例（独立创作参考，不属于本局世界、人物或剧情）', lines: styleTier.lines, max: 4000, reserveTail: styleTier.reserveTail, reserveExtra: styleTier.reserveExtra, tailRecount: styleTier.tailRecount },
      // v1.3.130 决定04 L1：本轮情境资料放第二位（priorityCount 内，max 3000），程序按情境注入的相关章节。
      { key: 'scenario', heading: '# 本轮情境资料（程序按情境注入的相关章节，只读）', max: 3000, ...scenario },
      { key: 'proseReminder', heading: '', lines: [xianxia ? mortalReminder : '本轮请写出精品长篇小说的扎实沉浸感（常规叙事轮约 900–1500 字）：把这一幕的冲突拉扯、人物潜台词、现场细节与局势转折写透，每轮给出实打实的新信息、新变数或新钩子，拒绝挤牙膏式的干瘪短句。'] },
      ...noticeBlocks,
      // REPORT-217/218：事实 tier 裸 lines/整段一行总预算拒行静默，
      // 接 cappedLines 尾行预留+拒行重算（打算/待核对/
      // 卷宗节选/图鉴/灵感）；装得下逐字不变。
      { key: 'modelPlan', heading: '# 上一轮的打算（仅供主持参考，不是既定剧情或玩家授权；处境变了就放弃旧打算）', ...cappedLines((st.modelPlan ?? []).map(item => item.status + '：' + item.content), Number.POSITIVE_INFINITY) },
      { key: 'pendingLedger', heading: xianxia ? '# 灵石待核对（不计入确认余额，由主持决定改付、赊欠或取消）' : '# 钱款待核对', ...cappedLines(pendingLedgerLines, Number.POSITIVE_INFINITY) },
      { key: 'unsettledCost', heading: xianxia ? '# 灵石待核对（花费未见账目）' : '# 钱款待核对（花费未见账目）', ...cappedLines(unsettledCostLines(st), Number.POSITIVE_INFINITY) },
      { key: 'ledger', heading: xianxia ? '# 本轮相关灵石（仅据结构账；未知不作零）' : '# 本轮相关钱款（仅据结构账；未知不作零）', ...cappedLines(ledgerLines, 4) },
      { key: local ? 'prefetch' : 'sceneEvidence', heading: local ? '# 本地预取（事件卡片，细节按 event_id 查；未命中不等于不存在）' : '# 当场相关事件（不代替查证）', ...cappedLines(events.related, Number.POSITIVE_INFINITY, events.omitted.related) },
      { key: 'workingBooks', heading: '# 与本轮有关的卷宗与勘误（资料节选）', ...cappedLines(workingBooks.map(formatBook), Number.POSITIVE_INFINITY) },
      { key: 'discrepancies', heading: '# 清账日：优先核对影响本轮选择的账实差异，不把待核查当结论', ...cappedLines(discrepancies, 8) },
      { key: 'historySummary', max: HISTORY_SUMMARY_MAX_BLOCK, heading: HISTORY_SUMMARY_HEADING, ...cappedLines(historySummaryLines(st), Number.POSITIVE_INFINITY) },
      { key: 'recentEvents', heading: '# 近期事件（核对已保存正文）', ...cappedLines(events.recent, Number.POSITIVE_INFINITY, events.omitted.recent) },
      // 171 去重收口：剧情事件区按卡片逐行装配（原 [memory.events] 整段一行，超 cap 整段丢）；max 收为 4000，
      // 与内部 EVENT_INJECT_MAX_CHARS 对齐；逐行装配后预算不足只丢尾部卡片，不丢整段。
      // REPORT-237：事实投影已逐主题原子计价闭合 3000 帽
      // （提示/异常/回响预留），块总长恒不超帽；tier 仍
      // Infinity 免 reserveExtra 误裁，总预算裁行走尾行重算。
      { key: 'memoryEvents', heading: '', max: PROMPT_BUDGETS.event, ...cappedLines(memory.events.split('\n').filter(Boolean), Number.POSITIVE_INFINITY, 0, 1) },
      { key: 'memoryFacts', heading: '', max: Infinity, ...cappedLines(memory.facts.split('\n').filter(Boolean), Number.POSITIVE_INFINITY, 0, 1) },
      { key: 'memoryDigest', heading: '', ...cappedLines(memory.digest.split('\n').filter(Boolean), Number.POSITIVE_INFINITY, 0, 1) },
      // REPORT-219：anchor/power/pulse 单行整段拒静默，
      // 拆行接 cappedLines 尾行预留+拒行重算，装得下
      // join 还原逐字不变。
      { key: 'anchor', heading: '# 当前状态锚点', ...cappedLines([stateAnchor(st, handoff?.confirmedGoals)].filter(Boolean), Number.POSITIVE_INFINITY) },
      { key: 'power', heading: '# 本轮境界战力（仅供参考，不作结算）', max: 240, ...cappedLines(xianxia ? powerLines(st, loreInput ?? { player: '', selectedTitles: [], previousAssistant: previous }).filter(Boolean) : [], Number.POSITIVE_INFINITY) },
      { key: 'registeredWorld', heading: '# 本局图鉴（沿用登记正名；别名指同一条目，不另起名、不另开卡；节选缺项不等于未登记）', ...cappedLines(registeredWorldEntries(st), Number.POSITIVE_INFINITY) },
      { key: 'worldSchema', heading: '# 本局世界词表（可每轮用 world_define_schema 随剧情自由演化）', ...cappedLines(formatWorldSchemaLines(st), Number.POSITIVE_INFINITY) },
      { key: 'inspirations', heading: '# 灵感库（未用的在前；有合用的就用，用完标已用）', ...cappedLines(inspirationLines(st), Number.POSITIVE_INFINITY) },
      // REPORT-231：lore 裸 lines max 320 裁卡静默，接
      // cappedLines 尾行预留+拒卡重算，装得下逐字不变。
      { key: 'lore', heading: '# 内置设定参考（非本局事实，以勘误及已确认事实为准）', max: LORE_BUDGET, ...cappedLines(xianxia ? loreLines(st, loreInput) : [], Number.POSITIVE_INFINITY) },
      // REPORT-216：完整卷宗 tier 超帽拒行尾行重算未列册数，
      // 不只靠标题「缺失不代表不存在」；索引路每册已报条数不动。
      { key: 'chronicle', max: PROMPT_BUDGETS.chronicle, heading: full ? '# 剧情卷宗（按预算节选，缺失不代表不存在）' : (toolNames === undefined || toolNames.has('read_chronicle') ? '# 剧情卷宗索引（相关细节用 read_chronicle 按需核对）' : '# 剧情卷宗索引'), ...(full
        ? cappedLines(bookLines.map(formatBook), Number.POSITIVE_INFINITY)
        : cappedLines(chronicleIndex(chronicle ?? {}).split('\n').filter(Boolean), Number.POSITIVE_INFINITY)) },
      ...restMindBlocks,
      // REPORT-193：承诺块装配前在场才停双注入；总预算拒行时
      // fallback 恢复承诺行，宁双注入不藏账。默认关无 fallback。
      // REPORT-204：尾行预留+拒行重算，总预算极紧尾行必进、
      // 未列数真；fallback 同口径。装得下逐字不变。
      { key: 'openItems', max: OPEN_ITEMS_MAX_BLOCK, heading: OPEN_ITEMS_HEADING, ...openItemTier(st, { promisesRetired }),
        ...(promisesRetired ? { fallback: { ifKeyNotInjected: 'mindPromises', ...openItemTier(st) } } : {}) },
      { key: 'pulse', heading: '', ...cappedLines(xianxia && buildPulseContext(st) ? buildPulseContext(st).split('\n') : [], Number.POSITIVE_INFINITY) },
      { key: 'archive', heading: '# 远期事件及已结档案', ...cappedLines(events.archive, Number.POSITIVE_INFINITY, events.omitted.archive) },
      // REPORT-220：world/mechanism/rules 裸 lines/整段一行
      // 总预算拒行静默，拆行接 cappedLines 尾行预留+拒行
      // 重算，装得下 join 还原逐字不变。
      { key: 'world', heading: '# 世界设定（玩家启用）', max: Infinity, ...cappedLines([...worldParts.flatMap(part => part.split('\n')), ...(worldNote ? [worldNote] : [])], Number.POSITIVE_INFINITY) },
      { key: 'mechanism', heading: '# 本局玩法（世界之外，故事按什么结构走；没选玩法就没有这一节）', ...cappedLines(mechanismRules(st.mechanism) ? mechanismRules(st.mechanism).split('\n') : [], Number.POSITIVE_INFINITY) },
      { key: 'rules', heading: '# 已载入规则（旧菜单和调度条款以导演合同为准）', max: Infinity, ...cappedLines([...rulesLines.flatMap(line => line.split('\n')), ...(rulesNote ? [rulesNote] : [])], Number.POSITIVE_INFINITY) },
      { key: 'cleanup', heading: full ? '# 待清账资料（仅供核对，不声称已调用工具处理）' : (toolNames === undefined || toolNames.has('read_cleanup') ? '# 待清账预览（非紧急事项用 read_cleanup 分页核对）' : '# 待清账预览'), ...(paging.length ? cappedLines([
        ...(full ? ['账实差异优先；其余仅在相关时处理。'] : (toolNames === undefined || toolNames.has('read_cleanup') ? ['清账清单可用 read_cleanup 分页查阅，不必为整批清账阻塞本轮。'] : [])),
        ...cleanupPages.flatMap(page => page.slice(0, 3)),
      ], Number.POSITIVE_INFINITY, cleanupOmitted, 1) : { lines: [] }) },
    ], promptShrink?.enabled === true),
  };
}


/** 已完成人生轮数（全量版，验证基准）。 */
export function completedLifeRoundsFullScan(st: GameState): number {
  let completed = 0;
  for (let index = st.messages.length - 1; index > 0; index--) {
    const message = st.messages[index];
    const input = st.messages[index - 1];
    if (message.role !== 'assistant' || !message.content.trim() || input.role !== 'user' || !isStoryMessage(message) || !isStoryMessage(input)) continue;
    try {
      if (isLifeStage(JSON.parse(input.content)?.当前阶段)) completed++;
    } catch { continue; }
  }
  return completed;
}

/** 已完成人生轮数（增量版：第 37 模块 Q1 消息索引游标，只算新增消息；同一状态下输出与全量版相同）。 */
export function completedLifeRounds(st: GameState): number {
  return lifeRoundCount(st);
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
  coreContractWarn: 3000, worldTotal: 5000, worldItem: 4000,
  rules: 10000, chronicle: 4000, event: 4000, fact: 3000,
} as const;
export const PROMPT_TOTAL_BUDGET = 35000; // v2.0（2026-12-02）：统一合同比修仙版长约 3.3K 字，28K 不够用；仍远低于每轮上限（四档 35,000 / 50,000 / 80,000 / 100,000）。
// P2-9（2026-12-09）：32K → 35K。底子提示词自 12-02 后长了（R18 v35 + 贴近意识旁白/进行感/情绪体验优先/推进与描写取舍四段），
// 全量规则轮实测 33,527 字，32K 已装不下；35K 仍是最低一档每轮上限，不是放宽上限本身。想降回去得先缩提示词，别只改数字。
export function estimateChars(s: string): number { return s.length; }
const HIGH_PRIORITY_RULE_SECTIONS = ['主持总则', '行动选择', '总责', '卷宗心法', '叙事调度', '输出协议'];
function clipByParagraph(text: string, max: number): { text: string; clipped: boolean } {
  if (estimateChars(text) <= max) return { text, clipped: false };
  // REPORT-223：截断明说未列字数；后缀按全长位数预留，
  // 总长仍不超 max。shown+未列=全量。
  const suffixFor = (omitted: number) =>
    '\n…（超出单份预算，已按段落截断；另有' + omitted + '字未列，勿当不存在）';
  const available = Math.max(0, max - estimateChars(suffixFor(text.length)));
  const paras = text.split('\n');
  let out = '';
  for (const p of paras) {
    if (estimateChars(out) + Number(!!out) + estimateChars(p) > available) break;
    out = out ? out + '\n' + p : p;
  }
  if (!out) out = paras[0].slice(0, available);
  return { text: out + suffixFor(text.length - out.length), clipped: true };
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

function readMemorySections(st: GameState, excludeEventIds?: ReadonlySet<string>) {
  const pending = detectConflicts(st).pending;
  return {
    events: buildEventContext(st, renderEventCard, excludeEventIds), facts: buildFactContext(st), digest: buildCharacterDigest(st),
    conflicts: pending.length ? '# 待确认冲突（勿当作事实）\n' + pending.map(renderPendingConflict).join('\n') : '',
  };
}

export function accountPromptRequest(text: string, injected: Record<string, string>, rejected: Record<string, string[]>,
  style?: { sampleIds: string[]; chars: number; path: string }): PromptBudgetReport | null {
  if (!lastPromptReport) return null;
  const report = lastPromptReport;
  const groups = [
    { name: 'CORE_CONTRACT', keys: ['contract', 'genreRules', 'toolGuide', 'contractFinal'], budget: null },
    { name: '世界设定', keys: ['world'], budget: PROMPT_BUDGETS.worldTotal },
    { name: '已载入规则', keys: ['rules'], budget: PROMPT_BUDGETS.rules },
    { name: '剧情卷宗', keys: ['chronicle'], budget: PROMPT_BUDGETS.chronicle },
    { name: '剧情事件', keys: ['memoryEvents'], budget: PROMPT_BUDGETS.event },
    { name: '事实投影', keys: ['memoryFacts'], budget: PROMPT_BUDGETS.fact },
    { name: '人物记忆', keys: ['memoryDigest'], budget: null },
    { name: '状态锚点', keys: ['anchor'], budget: null },
    { name: '内置设定卡', keys: ['lore'], budget: LORE_BUDGET },
    // 默认关零变化（JUDGE-PACK-063-077 探针 D3）：投影块未出现
    // （未注入也未被裁）时不登记分组，诊断面与未接线逐字一致。
    ...('mindBeliefs' in injected || 'mindBeliefs' in rejected
      ? [{ name: '人物认知投影', keys: ['mindBeliefs'], budget: MIND_PROJECTION_DEFAULT_BUDGET_CHARS }]
      : []),
    ...('mindPromises' in injected || 'mindPromises' in rejected
      ? [{ name: '人物承诺投影', keys: ['mindPromises'], budget: MIND_PROMISE_PROJECTION_DEFAULT_BUDGET_CHARS }]
      : []),
    ...('mindDesires' in injected || 'mindDesires' in rejected
      ? [{ name: '人物欲望投影', keys: ['mindDesires'], budget: MIND_DESIRE_PROJECTION_DEFAULT_BUDGET_CHARS }]
      : []),
    // REPORT-158：157 时间块进 tiers 后补登记分组，未出现
    // 不登记（默认关诊断面逐字不变）；预算沿时间块默认帽。
    ...('mindWorldTime' in injected || 'mindWorldTime' in rejected
      ? [{ name: '世界时间投影', keys: ['mindWorldTime'], budget: MIND_TIME_PROJECTION_DEFAULT_BUDGET_CHARS }]
      : []),
    // REPORT-178：资产块同口径登记，未出现不登记。
    ...('mindAssets' in injected || 'mindAssets' in rejected
      ? [{ name: '实物资产投影', keys: ['mindAssets'], budget: MIND_ASSET_PROJECTION_DEFAULT_BUDGET_CHARS }]
      : []),
    // REPORT-227：未结算回响同口径登记，未出现不登记。
    ...('mindSettlementOverflow' in injected
      || 'mindSettlementOverflow' in rejected
      ? [{ name: '未结算回响', keys: ['mindSettlementOverflow'], budget: MIND_SETTLEMENT_OVERFLOW_BUDGET_CHARS }]
      : []),
    // REPORT-233：供给未列回响同口径登记，未出现不登记。
    ...('mindSupplyOmitted' in injected
      || 'mindSupplyOmitted' in rejected
      ? [{ name: '供给未列回响', keys: ['mindSupplyOmitted'], budget: MIND_SUPPLY_OMITTED_BUDGET_CHARS }]
      : []),
    ...('mindPromiseBreachNotice' in injected
      || 'mindPromiseBreachNotice' in rejected
      ? [{ name: '违约通知', keys: ['mindPromiseBreachNotice'], budget: MIND_PROMISE_BREACH_NOTICE_BUDGET_CHARS }]
      : []),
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
      const preview = truncExcerpt(line, CHRONICLE_INDEX_LINE_CHARS); // REPORT-222：报未列字数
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
      const keys = Object.keys(ch);
      // REPORT-216：丢册尾行预留在预算内，模型面明说未列册数，
      // 不只记诊断 dropped；全装得下不预留逐字不变。
      const totalCost = keys.reduce((sum, k) => sum + estimateChars('【' + k + '】\n' + ch[k]) + 2, estimateChars(header));
      let size = estimateChars(header) + (totalCost > PROMPT_BUDGETS.chronicle ? omittedReserve(keys.length) : 0);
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
      const droppedCount = keys.length - kept.length;
      if (kept.length || droppedCount) mem += '\n\n' + header
        + (kept.length ? '\n' + kept.map(k => '【' + k + '】\n' + ch[k]).join('\n\n') : '')
        + (droppedCount ? '\n' + omittedNote(droppedCount) : '');
    } else {
      mem += '\n\n# 剧情卷宗索引（用 read_chronicle 按册名和行范围核对细节）\n' + chronicleIndex(ch);
    }
    const since = (st.messages ?? []).slice(st.chronicleTurns || 0).filter(message => message.turnKind !== 'meta').length;
    if (since >= 20) mem += '\n\n【卷宗提醒】卷宗已 ' + Math.floor(since / 2) + ' 轮未更新：检查是否有该收束而未收束的线，大事记只增不改，只提交新增的一行；不要重发整册，若这幕回返，不另写卷宗。该了结的在剧情里给个说法。';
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

/* —— ② 世界设定 / 已载入规则：budgetPromptPrelude 的两半各按输入指纹缓存 ——
 * 世界与规则互相独立，改一边只重算一边；报告对象每调用一次新组装一份
 * （buildSystemPrompt 会往 report.sections 里 push，绝不能 push 进缓存的报告）。 */
const RULES_HEADER = '# 已载入规则（read_rule 结果；自由修仙的旧菜单和调度条款以导演合同为准）';

interface CachedWorldPrelude {
  fields: [string, string, boolean, number][];
  parts: string[]; clipped: string[]; excluded: PromptExclusion[]; chars: number;
  /** REPORT-223：整份排除的模型面明说行（无排除为空串）。 */
  note: string;
  fp: string;
}
let worldPreludeCache: CachedWorldPrelude | null = null;

// REPORT-224：排除明说名称有界——单名截 40 字报未列
// 字数，最多列 8 名，余下报未列份数；shown+未列=总数。
// 名称空白压一行防伪造行。正常短名少份逐字不变。
function excludedNamesText(names: readonly string[], unit: string): string {
  const shown = names.slice(0, 8).map(name => truncExcerpt(name.replace(/\s+/g, ' '), 40));
  const rest = names.length - shown.length;
  return shown.join('、') + (rest > 0 ? `、等${rest}${unit}名称未列` : '');
}

function buildWorldPrelude(worlds: { name: string; content: string; enabled: boolean; contentOmittedChars?: number }[]): {
  parts: string[]; clipped: string[]; excluded: PromptExclusion[]; chars: number; note: string;
} {
  const on = worlds.filter(w => w.enabled && w.content.trim());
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
    // REPORT-255：存储层超帽未保存字数随块明说，只报数不报内容；
    // 坏计数按 0 不猜。整份被总预算排除时由排除明说覆盖，不重复报。
    const omitted = Number.isSafeInteger(w.contentOmittedChars) && (w.contentOmittedChars as number) > 0
      ? (w.contentOmittedChars as number) : 0;
    const block = '【' + w.name + '】\n' + body
      + (omitted ? '\n（本设定另有' + omitted + '字未保存，勿当不存在）' : '');
    const cost = estimateChars(block) + 2;
    if (worldChars + cost > PROMPT_BUDGETS.worldTotal) {
      excludedWorlds.push({ name: w.name, reason: '世界设定总预算（' + PROMPT_BUDGETS.worldTotal + ' 字符）装不下：本设定需 ' + cost + ' 字符，已装 ' + worldChars + ' 字符（未截断，整份未注入）' });
      continue;
    }
    worldParts.push(block); worldChars += cost;
  }
  // REPORT-223：整份排除此前只记诊断报告，模型面静默，
  // 易当设定不存在。明说份数与名称；无排除逐字不变。
  const note = excludedWorlds.length
    ? '（另有' + excludedWorlds.length + '份世界设定未注入：'
      + excludedNamesText(excludedWorlds.map(e => e.name), '份') + '，勿当不存在）' : '';
  return { parts: worldParts, clipped: clippedWorlds, excluded: excludedWorlds, chars: worldChars, note };
}

function getCachedWorldPrelude(worlds: { name: string; content: string; enabled: boolean; contentOmittedChars?: number }[]): CachedWorldPrelude {
  const fields = worlds.map(w => [w.name, w.content, w.enabled, w.contentOmittedChars ?? 0] as [string, string, boolean, number]);
  const cached = worldPreludeCache;
  if (cached && cached.fields.length === fields.length
    && cached.fields.every((f, i) => f[0] === fields[i][0] && f[1] === fields[i][1] && f[2] === fields[i][2] && f[3] === fields[i][3])) {
    if (sampledPartsFingerprint(cached.parts) === cached.fp) {
      promptCacheStats.worldHits++;
      return cached;
    }
    // 输入未变但结果指纹失配：缓存值损坏，失败闭合回全量重算。
    promptCacheStats.damagedFallbacks++;
  }
  const built = buildWorldPrelude(worlds);
  worldPreludeCache = { fields, ...built, fp: sampledPartsFingerprint(built.parts) };
  promptCacheStats.worldRecomputes++;
  return worldPreludeCache;
}

interface CachedRulesPrelude {
  fields: [string, string][];
  kept: string[]; excluded: PromptExclusion[]; chars: number;
  /** REPORT-223：整章排除的模型面明说行（无排除为空串）。 */
  note: string;
  /** 规则段 tier 的行数组：keptRules 按行拆平后的结果，与 kept 同源、只算一次。
      requestContext 的 rules tier 直接用它，buildNamedSections 的行拼接缓存才能按数组引用命中。 */
  lines: string[];
  fp: string;
}
let rulesPreludeCache: CachedRulesPrelude | null = null;

function buildRulesPrelude(lr: LoadedRule[]): {
  kept: string[]; excluded: PromptExclusion[]; chars: number; lines: string[]; note: string;
} {
  const seen = new Set<string>();
  const valid: LoadedRule[] = [];
  for (const r of lr) {
    if (!r || typeof r.section !== 'string' || !r.section.trim() || typeof r.content !== 'string' || !r.content.trim()) continue;
    if (seen.has(r.section)) continue;
    seen.add(r.section); valid.push(r);
  }
  const isHigh = (r: LoadedRule) => HIGH_PRIORITY_RULE_SECTIONS.indexOf(r.section) >= 0;
  const ordered = [...valid.filter(isHigh), ...valid.filter(r => !isHigh(r))];
  let rulesChars = estimateChars(RULES_HEADER);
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
  // REPORT-223：整章排除此前只记诊断报告，模型面静默。
  // 明说章数与名称；无排除逐字不变。
  const note = excludedRules.length
    ? '（另有' + excludedRules.length + '章已载入规则未注入：'
      + excludedNamesText(excludedRules.map(e => e.name), '章')
      + '，勿当不存在；需要时可用 read_story/read_components/read_plot/read_world_logic 按需重读）' : '';
  return { kept: keptRules, excluded: excludedRules, chars: rulesChars, note,
    lines: keptRules.flatMap(block => block.split('\n').filter(line => line.trim() !== '')) };
}

function getCachedRulesPrelude(st: GameState, loadRules: boolean): CachedRulesPrelude {
  const lr = loadRules ? (st as GameState & { loadedRules?: LoadedRule[] }).loadedRules || [] : [];
  const fields = lr.map(r => [r?.section ?? '', r?.content ?? ''] as [string, string]);
  const cached = rulesPreludeCache;
  if (cached && cached.fields.length === fields.length
    && cached.fields.every((f, i) => f[0] === fields[i][0] && f[1] === fields[i][1])) {
    if (sampledPartsFingerprint(cached.kept) === cached.fp) {
      promptCacheStats.rulesHits++;
      return cached;
    }
    // 输入未变但结果指纹失配：缓存值损坏，失败闭合回全量重算。
    promptCacheStats.damagedFallbacks++;
  }
  const built = buildRulesPrelude(lr);
  rulesPreludeCache = { fields, ...built, fp: sampledPartsFingerprint(built.kept) };
  promptCacheStats.rulesRecomputes++;
  return rulesPreludeCache;
}

function budgetPromptPrelude(st: GameState, worlds: { name: string; content: string; enabled: boolean; contentOmittedChars?: number }[], loadRules = true) {
  const coreChars = estimateChars(CORE_CONTRACT);
  const world = getCachedWorldPrelude(worlds);
  const rules = getCachedRulesPrelude(st, loadRules);
  const sections: PromptSectionStat[] = [
    { name: 'CORE_CONTRACT', chars: coreChars, budget: null, ...(coreChars > PROMPT_BUDGETS.coreContractWarn ? { over: true } : {}) },
    { name: '世界设定', chars: world.chars, budget: PROMPT_BUDGETS.worldTotal },
    { name: '已载入规则', chars: rules.kept.length ? rules.chars : 0, budget: PROMPT_BUDGETS.rules },
  ];
  lastPromptReport = {
    sections, excludedRules: rules.excluded.slice(), excludedWorlds: world.excluded.slice(),
    excludedChronicle: [], clippedWorlds: world.clipped.slice(), totalChars: 0, totalBudget: PROMPT_TOTAL_BUDGET,
  };
  return { worldParts: world.parts, worldNote: world.note, rulesHeader: RULES_HEADER, keptRules: rules.kept, rulesLines: rules.lines, rulesNote: rules.note, report: lastPromptReport };
}

export function buildSystemPrompt(st: GameState, worlds: { name: string; content: string; enabled: boolean; contentOmittedChars?: number }[]): string {
  const context = requestContext(st, false, 'A', '', '', worlds);
  const contractFinal = context.required.contractFinal ?? '';
  return [
    ...Object.entries(context.required).filter(([key]) => key !== 'contractFinal').map(([, text]) => text),
    ...context.tiers.filter(tier => tier.lines.length).map(tier => [tier.heading, ...tier.lines].join('\n')),
    contractFinal,
  ].filter(Boolean).join('\n\n');
}

export { BARE_RETRY_CONTRACT, FALLBACK_PROMPT, OPENING_CONTRACT, STORY_SECTIONS };
export { ABLATION_PRESETS } from './ablation'; // v1.3.132 消融：harness 用 --ablation 取预设
export { minimalContractFor }; // v1.3.132 消融：harness 用它换首轮/重试合同（已从 fallbackPrompt 导入）

export { buildUserContext } from './userContext';
export { endpoint, modelsEndpoint } from './modelUrls';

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
