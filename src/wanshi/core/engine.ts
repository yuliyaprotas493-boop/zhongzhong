import { assertGenerationPayload } from './generationContract';
import { classifyTurnInput, filterTurnHistory } from './turnKind';
import { hasPanelContinuation, panelContinuationExcerpts, type PanelContinuationSupply } from './panelContinuation';
import { bindPublishedReadback } from './publicHistoryReadback';
import { activeStateLimits } from './openOutputConfig';
import { ChatFrameCursor, decodeChatPacket, checkChatCompletion, TerminalChatError } from './kernel/chatWire';
import { priorActionContent, readingText } from './storyDetails';
import { withSceneLens } from './sceneLens';
import { storyHistory } from '../protocol/proseMarker';
import { chatHistoryText } from './chatContent';
import { outsideWidgets } from '../protocol/widgetFence';
import { requestHistoryText } from './kernel/proseFraming';
import { previousStory, lastProseLines, ProseCursor } from './kernel/turnRead';
import { hasLegacyDelivery } from './kernel/proseFraming';
import type { TurnKind } from '../types';
import { safeClone } from './safeClone';
import { assertCreationPayload, creationRequestContract } from './creationRequestContract';
import { TurnLoop, type StepOutcome, type NextStep } from './kernel/loop';
import { GameInbox, type InboxInput, type InboxEvent } from './kernel/inbox';
import { acquireBackgroundCompactionSlot, compactionFailureRetryAfterMs, loadCheckpoint, normalizeCompactionFocus, readCheckpointRaw, recordCompactionFailure, saveCheckpoint } from './kernel/adapters/summaryCheckpoint';
// 从 v59 移植：流式对话引擎（SSE、工具调用轮、暂停/继续、超时看门狗）
import { accountPromptRequest, buildNamedSections, buildUserContext, completedLifeRounds, dedupeContractFinal, endpoint, getCachedContractParts, requestContext, withChoiceAuthorization, type Workflow } from './prompt';
import { withLifeCalculationBasis } from './userContext';
import type { LifeCalculationBasis } from '../genui/renderer/submission';
import { ABLATION_DEFAULT, isE13Ablation, type AblationConfig } from './ablationConfig';
import { readSlotRevisionOrNull, settleTurn, submitSettledTurn, transferPendingHistory, type SettlePlan } from './settlement';
import { characterGateForSlot } from './characterRegistration';
import { recordUnverifiedTimeSpan } from './history/pending';
// REPORT-077 MIND 接线预演（fresh 合流副本，默认关）：轮末结算
// + 裁决 sweep 双保存路径挂接；开关关时整段不执行。回放幂等
// 由 hostWire/adjudicationHost 内部保证（同轮重放零增量），
// logicalId 守卫照旧。结算行格式进哪份合同归合流裁决。
import { settleMindHostTurn } from './mind/hostWire';
import { mindTurnOf } from './mind/appSupply';
import { truncExcerpt } from './mind/omittedNote';
import { settleAdjudicationTurnEnd } from './mind/adjudicationHost';
import type { MindSceneCapabilityProfile } from './mind/types';
import type { WorldClockState } from './history/clock';
/** MIND 宿主开关（REPORT-077）：显式 enabled===true 才开；
 * knownAgents/protagonist 由宿主供给，不给则未知人物不查。 */
export interface MindEngineHostOptions {
  enabled?: boolean;
  capabilityProfile?: MindSceneCapabilityProfile | null;
  knownAgents?: readonly string[];
  protagonist?: string;
  /** 世界 kind 注册表（REPORT-091 透传至 prompt）；未供给
   *  欲望块 fail-closed，空数组为显式空注册表。 */
  knownKinds?: readonly string[];
  /** 已死人物名单（REPORT-091 透传至 prompt）；未供给
   *  不过滤死者欲望，供给来源待合流定。 */
  deadAgents?: readonly string[];
  /** 权威世界时钟（REPORT-161 透传至 prompt 投影桥）；
   *  未供给旧口径，显式 null 只缺时间块不回退自有 tick。 */
  worldClock?: WorldClockState | null;
  ticksPerMindTick?: number;
  /** REPORT-233：供给未列数（appSupply 计数，透传 prompt
   * 回响只报数）；未供给零块。 */
  knownAgentsOmitted?: number;
  deadAgentsOmitted?: number;
  knownKindsOmitted?: number;
}
import { deterministicBatchId, discardStagedTurn, execute, submitTurnRegistration, type Batch } from './transaction';
import { assembleContext, measureUnfitted, type AssembleContextInput, type AssembledContext } from './kernel/context';
import { applyCandidateRollback, assembleSituationSnapshot, extendCandidateBaselineWithMessage, gateCandidateSave, hasOriginalMessagePrefix, snapshotCandidateBaseline, type CandidateBaseline } from './awareness/wire';
import { appendInferenceAnnotations, type ToolAnnotationInput } from './awareness/annotations';
import { windowGuardShrinkLimit, windowOutputReserve } from './kernel/windowGuard';
import { calibratedTokens, recordTokenCalibration } from './kernel/tokenCalibration';
import { WorldStateTracker } from './kernel/worldState';
import { computePreTurnWindow, preserveFreshInput } from './kernel/preTurnCompaction';
import { getCompactionThreshold } from './compactionSettings';
import { isMinimalModeEnabled } from './minimalMode';
import { readMeasuredCapabilities, markMeasuredUnsupported, type MeasuredCapabilityField } from './measuredCapability';
import { resolveModelCapability, capabilityRequestFields, capabilityAllowsTools, capabilityAllowsVision, isFieldRejection, isStrictFieldRejection, isStrictStreamUsageRejection, isStrictToolRejection } from './modelCapability';
import { selectLifeContractView } from '../text/fallbackPrompt';
import { COMPACTION_FAILURE_MESSAGES, COMPACTION_RETAIN_MARKER, COMPACTION_SUMMARY_PROMPT, CompactionLedger, compactionHistoryDigest, ManualCompactionError, mapCompactionFailure, measureRetainedPrice, selectCompressibleRange, tryCompactHistory, type CompactionFailureCode, type CompactionTrigger } from './kernel/compaction';
import { recordPromptTokens, type MeterBreakdown } from './kernel/meter';
import { beginEventRequest, endEventRequest, markInterruptedEvents } from './eventLog';
import { getLastRecallReport, getLastFactDiagnostic, getLastDigestDiagnostic } from './factCheck';
import { beginMemoryDiagnostic, isMemoryDiagnosticEnabled, markMemoryDiagnosticAborted, recordMemoryDiagnostic } from './memoryDiagnostic';
import { installMemoryDiagnosticConsole } from './memoryDiagnosticConsole';
import { markGcDone } from './gc';
import { isProseLine, readHookSummary } from './hookWorklist';
import { measureText, requestTextLimit, type ContextSize, type ToolRound } from './requestBudget';
import { getTurnTools, directToolScopes, createGameToolPipeline, execTool, identityDraw, READ_TOOL_NAMES, TOOL_SEARCH_NAME, type ToolGuardDenial } from './tools';
import { listSkillSummaries } from './kernel/skills';
import { createHookBus, type HookBus } from './kernel/hooks';
import { createStreamDispatcher, ToolCallAccumulator, decideEndTurn, type StreamEvent } from './kernel/stream';
import type { ToolPipeline } from './kernel/toolPipeline';
import { KEY } from '../text/storageKeys';
import { egiModelScope } from './experiment/egiSupply';
import { activeApi, fallbackPresetProfile, getApis, getBudgetMode, isApiConfigured, modelContextWindow, resolveRequestModel, store, activateFallbackPreset, type ThinkingStrength } from './storage';
import { AttemptLog, describeAttemptEnd, type AttemptEventInput } from './kernel/events';
import { SessionLog } from './kernel/sessionLog';
import { kernelEventStore } from './kernel/adapters/browserEventStore';
import { AttemptBudget, BudgetStopError, BUDGET_REASON_TEXT, CumulativeBudgetGate, WindowRemainingGate, shouldAllowWindowFallback, resolveStepResult, isStaticBookRead, MAX_REASONING_CHARS_PER_STEP, type BudgetConfig, type BudgetReason, type StepResultKind, type UsageDelta } from './kernel/budget';
import { ReasoningEffortPin } from './kernel/reasoningEffortPin';
import { setContextRemainingProvider } from './kernel/contextRemaining';
import { appendReasoningDiag } from './kernel/adapters/reasoningDiag';
import { AttemptPlan, planItem, type ModelPlanItem, type PlanEndStatus, type PlanSnapshot } from './kernel/plan';
import { TurnTiming } from './kernel/turnTiming';
import { secureToken } from './random/secure';
import { ImplicitSkillTrigger, renderSkillHint } from './kernel/skillTrigger';
import { SamplingInterrupt, samplingInterruptEnabled } from './kernel/samplingInterrupt';
import { buildSuspendedTurn, clearSuspendedTurn, isSuspendResumeEnabled, loadSuspendedTurn, suspendTurn, type SuspendReason, type SuspendedTurn, type SuspendTurnOutcome, type SuspendedProsePreview } from './kernel/turnSuspension';
import { safeParse } from './storage';
import { captureApiRoute } from './routeGeneration';
// Module36-P1：录制器（请求原文 + 模型原始响应的唯一证据采集入口）。
import { getReplayRecorder } from './replay/recorder';
import { commitTimeline, currentWorld } from './timeline';
import { coveredAssistantIndices } from './historySummary';
import { stampNewMessage } from './messageIdentity';
import { findGenre, getGenre, isXianxia } from '../text/genres';
import { CORE_CONTRACT_VERSION } from '../text/coreContract';
import { creationRequest } from '../text/creationRequest';
import { approachPrompt, commitConsequences, crisisFingerprint, crisisProtagonistNames, hasCrisisDeclaration, lockRuling, readApproach, readCrisis, rulingContext, settleCrisis, wanshiCheckAbort, type CrisisReceipt } from './crisis';
import type { ChoiceAuthorization, GameState, TransactionResult } from '../types';

installMemoryDiagnosticConsole();

// Recognize only the program's original automatic creation exchange, never a
// similarly phrased player turn or another archived interaction.
function automaticCreationPrefix(messages: GameState['messages']): boolean {
  const [start, form] = messages;
  if (start?.role !== 'user' || start.silent !== true || form?.role !== 'assistant' ||
      form.protocol !== 2 || form.wireFraming !== 2 || form.silent || form.compositions?.length !== 1) return false;
  const receipt = form.compositions[0];
  if (!receipt?.validated || !receipt.submitted || receipt.settlement || receipt.lifeRequest) return false;
  const request = safeParse<{ 当前阶段?: unknown; 玩家输入?: unknown }>(start.content);
  return request?.当前阶段 === '创角' && request.玩家输入 === creationRequest();
}

const IMG_NOTE = '请结合本条消息所附图片内容';
/** P2-4：图片窗口口径（对齐 v59 的 toApiMessages）——最近带图的 MAX_IMAGE_MESSAGES 条消息保留附图，
 * 其余旧消息的附图提示换成“原图已随对话历史省略”；每条保留的消息最多 MAX_CONTENT_PARTS 个 content part
 *（1 段文字 + 其余为图），图放不下时末尾加一段文字“其余图片已省略”，不静默丢图。 */
export const MAX_IMAGE_MESSAGES = 2;
export const MAX_CONTENT_PARTS = 5;
import { msgImgs } from './kernel/turnImages';
export { msgImgs };

/** 历史只投影出模型需要的角色、正文和授权图片。回执、草稿、账本和以后
 * 新增的本机字段不得靠黑名单剔除。当前工具调用由独立的 rounds 路径组装。 */
export function toApiMessages(history: { role: string; content: string; images?: string[]; image?: string }[], visionSupported = true) {
  const keep = new Set<number>();
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role === 'user' && msgImgs(history[i]).length) { if (n < MAX_IMAGE_MESSAGES) keep.add(i); n++; }
  }
  return history.map((m, i) => {
    const imgs = m.role === 'user' ? msgImgs(m) : [];
    if (!imgs.length) return { role: m.role, content: m.content };
    if (visionSupported && keep.has(i)) {
      // 1 段文字 + 图；图超了就给末尾的“其余图片已省略”留一个位置，总 part 数不超过上限。
      const maxImgs = MAX_CONTENT_PARTS - 1;
      const overflow = imgs.length > maxImgs;
      const shown = overflow ? imgs.slice(0, maxImgs - 1) : imgs.slice(0, maxImgs);
      const parts: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
        { type: 'text', text: m.content },
        ...shown.map(u => ({ type: 'image_url' as const, image_url: { url: u } })),
      ];
      // REPORT-268：省略说明报张数，shown+未列=全量，不只说「其余」。
      if (overflow) parts.push({ type: 'text', text: `其余${imgs.length - shown.length}张图片已省略，勿当不存在` });
      return { role: 'user', content: parts };
    }
    // 超出最近带图窗口的旧消息：附图提示替换为带张数的省略说明
    // （REPORT-268）；正文无附图提示时尾接说明留痕，不静默无痕。
    const note = `原${imgs.length}张图已随对话历史省略，勿当不存在`;
    const text = String(m.content);
    return { role: 'user', content: text.includes(IMG_NOTE) ? text.replace(IMG_NOTE, note) : `${text}（${note}）` };
  });
}

/** 渠道故障分类（v1.3.163）：区分分组停用/鉴权/模型不存在/限流/服务端/无正文/网络，
 *  界面据此说人话给可行动出路；group-disabled、model-not-found、server、empty
 *  四类在预置档上自动切另一路预置重试一次（两路预置密钥分组不同，一路停用另一路可能可用）。 */
export type ChannelFailureKind = 'group-disabled' | 'auth' | 'model-not-found' | 'rate-limit' | 'server' | 'empty' | 'network' | 'timeout';
export function classifyChannelFailure(err: unknown): ChannelFailureKind | null {
  const msg = String((err as Error)?.message || err);
  const status = Number(msg.match(/^接口返回\s*(\d{3})/)?.[1] ?? NaN);
  if (status === 429) return 'rate-limit';
  if (status === 401) return 'auth';
  if (/\bGROUP_DISABLED\b|分组已停用|分组停用/i.test(msg)) return 'group-disabled';
  if (status === 403) return 'auth';
  if (err instanceof ModelNotFoundError || isModelNotFound(msg)) return 'model-not-found';
  if (status >= 500 && status <= 599) return 'server';
  if (/未返回正文|没有正常结束正文/.test(msg)) return 'empty';
  if (/Failed to fetch|NetworkError|network error|连接已结束/i.test(msg)) return 'network';
  if (/超时|timed out|timeout/i.test(msg)) return 'timeout';
  return null;
}
// 报错可宽容识别，但跨渠道重发必须有明确依据；帮助文本不能充当错误码。
function switchableFailure(status: number, detail: string): ChannelFailureKind | null {
  if (status >= 500 && status < 600) return 'server';
  if (status < 400 || status >= 500 || status === 401 || status === 429) return null;
  const data = safeParse(detail);
  const error = data?.error ?? data;
  const reason = typeof error === 'string' ? error : error?.code ?? error?.message ?? detail;
  if (typeof reason !== 'string') return null;
  if (/^(?:GROUP_DISABLED|(?:当前)?分组已?停用)[。.!]?$/i.test(reason.trim())) return 'group-disabled';
  if (status !== 403 && /^(?:model[ _]not[ _]found|模型不存在)[。.!]?$/i.test(reason.trim())) return 'model-not-found';
  return null;
}

export const CHANNEL_FAILURE_LABEL: Record<ChannelFailureKind, string> = {
  'group-disabled': '当前预置渠道的密钥分组已被停用',
  'auth': '接口拒绝了请求（密钥或权限问题）',
  'model-not-found': '所选模型不存在或当前接口不支持这个模型',
  'rate-limit': '请求太频繁或额度不足',
  'server': '接口服务端暂时不可用',
  'empty': '接口没有返回正文',
  'network': '连不上接口',
  'timeout': '接口响应超时',
};

export function friendlyError(err: unknown): string {
  // interactfix-08：玩家只看人话。原始错误（状态码后的 JSON 正文等）绝不进界面文本，
  // 只按类别归类；无诊断通道承接原文时宁可不展示，也不把 {"error":{...}} 甩给玩家。
  // 保存结果、可用动作由宿主在本轮真正结束后决定，不能在自动恢复或写盘前先宣告失败。
  const msg = String((err as Error)?.message || err);
  const kind = classifyChannelFailure(err);
  const status = Number(msg.match(/接口返回\s*(\d{3})/)?.[1] ?? NaN);
  if (kind === 'group-disabled') return '当前渠道的密钥分组已停用，请在设置中切换接口。';
  if (kind === 'model-not-found') return '当前接口不支持所选模型，请在设置中切换模型。';
  if (kind === 'auth') return '接口未通过验证（' + status + '）。请检查接口地址、密钥和模型权限。';
  if (kind === 'rate-limit') {
    const wait = (err as { retryAfterSeconds?: number }).retryAfterSeconds;
    return '请求过于频繁或额度不足（429）。' + (wait ? '接口要求至少等待 ' + wait + ' 秒再试。' : '请稍后再试。');
  }
  if (kind === 'server') return '接口服务暂时不可用，请稍后再试。';
  if (kind === 'empty') return '接口没有返回可用正文。';
  if (kind === 'network') return '与接口的连接中断了。';
  if (kind === 'timeout') return '接口响应超时，已自动停止。';
  if (status === 404) return '找不到接口地址，请在设置中检查接口路径。';
  if (status >= 400 && status <= 499) return '接口拒绝了这次请求，请检查模型与接口设置。';
  // 无状态码的已知人话（引擎自己抛的中文说明）原样保留；其余一律归类，不回显原文。
  if (/^[\u4e00-\u9fff]/.test(msg) && !/[{}[\]\r\n]/.test(msg) && !/^接口返回/.test(msg) && msg.length <= 140) return msg;
  return '接口暂时不可用，请稍后再试。';
}

export class ModelNotFoundError extends Error {
  readonly code = 'MODEL_NOT_FOUND';
}

const isModelNotFound = (detail: string): boolean => /model not found|模型不存在|model_not_found/i.test(detail);

/** onError 附带的中断上下文（v1.3.111）：熔断/超时那一下模型刚在想什么的末尾一段。 */
export interface EngineErrorDetail {
  channel?: ChannelFailureKind;
  reasoningTail?: string;
  code?: 'MODEL_NOT_FOUND';
}

/** 草稿丢弃来源（交互组件生命周期，2026-12-10）：界面据此保留玩家已填的交互块数据，
 *  只清 AI 生成块，重试时不必重填。 */
export type DiscardReason = 'stream-retry' | 'tool-round' | 'auto-retry';

export interface EngineHooks {
  /** Opt-in only for an isolated candidate saved via saveTurnCandidate. */
  atomicCandidate?: boolean;
  onAttempt?(attempt: TurnAttempt): void;
  canContinueTurn?(attempt: TurnAttempt): boolean;
  onDelta(raw: string): void;
  /** End of a synchronous SSE drain, before the next await. Not a timer or a network batcher. */
  onDeltaBatchEnd?(): void;
  /** 流式事件分层（批 G v1.3.63）：只读工具在调用项完成时提前执行，触发此回调（诊断用，界面不用）。写/注册工具永不提前执行。 */
  onStreamToolEarly?(name: string, index: number): void;
  onThinkToken(token: string): void;
  onStatus(mode: 'running' | 'paused' | 'idle'): void;
  onThinking(): void;
  onClearThinking(): void;
  onPhase(phase: 'read' | 'think' | 'write'): void;
  onError(text: string, detail?: EngineErrorDetail): void;
  onNotice(text: string): void;
  // 142b：onDone 可能异步——页面要在里面等存档写盘落袋（IndexedDB），引擎等它 resolve 后才记回合结束。
  // 返回 true = 宿主保留了未保存候选待 save-only 重试，暂存结算/
  // 登记/发布守卫不许丢弃；其余情况引擎照常 discardStagedTurn。
  onDone(raw: string, complete: boolean, assistantIndex?: number, noteSaved?: () => void, attempt?: TurnAttempt, audit?: TurnAuditContext): boolean | void | Promise<boolean | void>;
  onDiscardDraft?(reason: DiscardReason, readOnlyToolRound?: boolean): void;
  onMetrics?(metrics: TurnMetrics): void;
  /** 内核打算清单变化（Stage 1）：界面只听它更新清单。 */
  onPlanChange?(snapshot: PlanSnapshot): void;
}

export type TurnOptions = { seedGuide?: (st:GameState)=>Promise<{hint:string;preference:string[]}|undefined>; publicHistoryReadback?: (message: GameState['messages'][number]) => readonly string[]; firstChapterAfterCreation?: boolean; manualFirstChapter?: boolean; panelContinuation?: PanelContinuationSupply; lifeCalculationBasis?: readonly LifeCalculationBasis[]; /** Synchronous, ephemeral published declaration compiler. No save, request or replay may serialize this callback. */ finalizeAssistantWire?: (raw: string) => string; /** Read-only viewed works from prior tool rounds, never used as authoritative model facts. */ publishReadOnlyToolWorks?: (raw: string) => string; explicitRecovery?: boolean; turnKind?: TurnKind; images?: string[]; silent?: boolean; choice?: ChoiceAuthorization; workflow?: Workflow; logicalId?: symbol; allowRetry?: boolean; slotId?: string; skipUserMessagePush?: boolean; /** 078c E11 工具预算开关：开时读工具调用满 2 次后 tool_choice 置 none；默认关。 */ limitedTools?: boolean; /** 078b-3 E13 消融配置：同一份配置同时管提示词与保存管线；不传时取 ABLATION_DEFAULT（生产默认）。 */ ablation?: AblationConfig; /** W2b 测试缝：结算批的提交函数；不传时用真实 execute。生产不传。 */ submitBatch?: (batch: Batch) => Promise<TransactionResult>; /** REPORT-077 MIND 接线开关：默认关，显式 enabled===true 才开。 */ mindHost?: MindEngineHostOptions | null; /** 提示词缩减实验开关：默认关，显式 enabled===true 才开，关即回滚逐字恒等。 */ promptShrink?: { enabled?: boolean } | null; };
export type TurnAttempt = { logicalId?: symbol; attemptId: string; canRetry: boolean; toolWrites: boolean };
function publishToolReading(options: TurnOptions, raw: string): string {
 try {
  const next = options.publishReadOnlyToolWorks?.(raw);
  return typeof next === 'string' && next.endsWith(raw) && next.length-raw.length<=32768 ? next : raw;
 } catch { return raw; } // This optional reading projection must not lose a turn.
}
const READ_ONLY_TOOLS = new Set(['read_story', 'read_plot', 'read_components', 'read_world_logic', 'read_chronicle', 'read_history', 'read_cleanup', 'read_skill', 'inspire_list', 'web_search', 'read_link', 'ev_query', 'ev_conflict', 'get_context_remaining', TOOL_SEARCH_NAME]);

type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; /** v1.3.133 缓存读数：已命中提示词缓存的输入 token（OpenAI 兼容 prompt_tokens_details.cached_tokens / Anthropic 式 cache_read_input_tokens）。 */ cachedInputTokens?: number };
export type TurnAuditContext = {
  systemPrompt: string;
  contractVersion: string;
  model: string;
  /** Actual request route, not the current UI selection at save time. */
  egiScope?: string;
  temperature: number | null;
  /** 批 C（v1.3.59）：本轮发给模型的工具集快照（读批 A 的注册表快照，不重算）。 */
  tools?: readonly string[];
  usage?: Usage;
  toolDenials?: readonly ToolGuardDenial[];
  /** onDone 二道终检上下文：门后基线+本轮 origin 基线+结算前模型原文。
   *  只在 complete 非 meta 轮由引擎填，App 后处理前后各检一次。 */
  postGate?: {
    baseline: CandidateBaseline;
    originBaseline: CandidateBaseline;
    raw: string;
    text: string;
    slotId: string;
    attemptId: string;
  };
  /** partial/meta 保存门上下文：尝试 origin 基线+原文+已提交写工具账。
   *  中断轮与场外轮保存前由 App 过同一道事实门，不再绕门落盘。 */
  saveGate?: {
    baseline: CandidateBaseline;
    raw: string;
    text: string;
    slotId: string;
    attemptId: string;
    toolCalls: readonly ToolAnnotationInput[];
  };
};
type CompactionInfo = { applied: boolean; replacedChars: number; reason: string; beforeChars?: number; afterChars?: number; trigger?: CompactionTrigger; failureCode?: CompactionFailureCode; retainedChars?: number; retainedUserChars?: number };
type RequestMetrics = { purpose?: 'compaction' | 'generation'; reason?: string; fallback: boolean; context: Record<string, ContextSize>; total: ContextSize; httpMs: number; receiveWaitMs?: number; usage?: Usage; breakdown?: MeterBreakdown; retries?: number; compaction?: { applied: boolean; replacedChars: number; reason: string; beforeChars?: number; afterChars?: number; trigger?: CompactionTrigger; failureCode?: CompactionFailureCode; retainedChars?: number; retainedUserChars?: number }; /** v1.3.92 第 5 项：本步世界状态差量（变化的 section 名；full 为新窗口整量渲染）。 */ worldState?: { full: boolean; changed: string[] } };
export type TurnMetrics = {
  workflow: Workflow; httpRequests: number; toolRounds: number; toolCalls: number; toolMs: number;
  /** 保留旧指标口径：仅 HTTP 层退避计数，回合恢复与兼容协商另记。 */
  retries: number;
  firstProseMs: number | null; lastProseToSaveMs: number | null; requests: RequestMetrics[];
};

function readUsage(raw: unknown): Usage | undefined {
  if (!raw || typeof raw !== 'object') return;
  const values = raw as Record<string, unknown>;
  const usage: Usage = {};
  for (const field of ['prompt_tokens', 'completion_tokens', 'total_tokens'] as const) {
    const value = values[field];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) usage[field] = value;
  }
  // 宽容多形态：Anthropic input/output、Gemini usageMetadata 映射到同一口径。
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : undefined;
  if (usage.prompt_tokens === undefined) usage.prompt_tokens = num(values.input_tokens) ?? num(values.promptTokenCount);
  if (usage.completion_tokens === undefined) usage.completion_tokens = num(values.output_tokens) ?? num(values.candidatesTokenCount);
  if (usage.total_tokens === undefined) usage.total_tokens = num(values.totalTokenCount);
  if (usage.prompt_tokens === undefined && usage.total_tokens !== undefined && usage.completion_tokens !== undefined) {
    usage.prompt_tokens = Math.max(0, usage.total_tokens - usage.completion_tokens);
  }
  // v1.3.133 缓存读数：OpenAI 兼容的 prompt_tokens_details.cached_tokens，
  // 兼容 Anthropic 式的顶层 cache_read_input_tokens；没有就不写字段（记账层按 0 算）。
  const details = values.prompt_tokens_details;
  if (details && typeof details === 'object') {
    const cached = (details as Record<string, unknown>).cached_tokens;
    if (typeof cached === 'number' && Number.isFinite(cached) && cached >= 0) usage.cachedInputTokens = cached;
  }
  if (usage.cachedInputTokens === undefined) {
    const anthropicCached = values.cache_read_input_tokens;
    if (typeof anthropicCached === 'number' && Number.isFinite(anthropicCached) && anthropicCached >= 0) usage.cachedInputTokens = anthropicCached;
  }
  return Object.keys(usage).length ? usage : undefined;
}

// v1.3.95 第 14 项：玩家停工具后，本批剩下没执行的调用收到的回执——
// 不是执行失败，是玩家叫停；模型不许把它当成“工具坏了”去重试。
const TOOLS_STOPPED_NOTICE = '【工具已停止】玩家停止了本轮的工具调用，这次调用没有执行。已写出的正文不受影响，继续往下写；不要重调这个工具。';
// v1.3.95 第 15 项：挂起恢复后，已执行过的调用收到的回执——不重调，
// 想要它的结果先去台账/图鉴里核对，不要盲目再调一次。
const RESUMED_CALL_SKIPPED_NOTICE = '【已执行过】这次工具调用在挂起前已经执行过了，恢复后不再重复执行。如需它的结果，先核对台账/图鉴里的记录再定，不要重调。';

type ClaimedTurn = { injectedContext: readonly string[]; claimed: readonly InboxInput[] };
type AttemptKind = 'initial' | 'automatic' | 'manual';
// 仅在内存中比较；不把密钥、配置原文或重试许可放进存档/诊断。
function captureRoute() {
  const identity = () => JSON.stringify([activeApi(), getApis(), store.get(KEY.apis)]);
  return captureApiRoute(identity);
}
type RetryGap = { attempt: TurnAttempt; signal: AbortSignal; audit?: TurnAuditContext; unchanged: () => boolean;
  /** 首 attempt 的 origin 基线（用户消息指纹已钉）：自动重试沿用，不重拍——
   *  重拍会把首 attempt 残留写洗成基线存量，事实门不再查出处/回滚/标注。 */
  baseline: CandidateBaseline;
  fallback?: { id: string; reason: string } };



export class Engine {
  // Ownership spans transport, pending writes and a possible second attempt.
  private driving = false;
  // AbortSignal cannot distinguish a second, explicit stop from the watchdog
  // that already aborted this attempt. Keep ownership until the attempt ends.
  private ownerStopped = false;
  private watchdog?: ReturnType<typeof setInterval>;
  streaming = false;
  paused = false;
  private controller: AbortController | null = null;
  private resumeResolve: (() => void) | null = null;
  private lastProgressAt = 0;
  private retryableTurn?: symbol;
  /** 078b-3 E13：已结算过的 logicalId（同轮只结算一次；重试重跑同一 logicalId 不再结算；新一轮新 logicalId 正常结算）。 */
  private settledLogicalIds = new Set<symbol>();
  // Stage 1 内核：一次尝试一套实例，尝试结束即清掉。停请求、跑工具、交存档仍由引擎负责。
  private kernelLog: AttemptLog | null = null;
  // 批 C（v1.3.59）：会话日志是唯一事实来源；引擎的内核事件全经它追加，
  // 它再转交给 AttemptLog 落盘（存下来的事件类型、顺序、内容与以前一模一样）。
  private sessionLog: SessionLog | null = null;
  private kernelBudget: AttemptBudget | null = null;
  /** 批 F（v1.3.62）：累计预算门（一次尝试一个门；尝试结束即清掉）。 */
  private kernelCumulativeBudget: CumulativeBudgetGate | null = null;
  /** v1.3.91 思考强度 pin（一次尝试一个 pin；尝试结束即清掉）。 */
  private kernelReasoningEffortPin: ReasoningEffortPin | null = null;
  /** 窗口剩余量提醒（一次尝试一个门；压缩换窗时复位，尝试结束即清掉）。 */
  private kernelWindowRemaining: WindowRemainingGate | null = null;
  /** v1.3.92 第 5 项：世界状态基线跟踪器（一次尝试一个；尝试结束即清掉）。 */
  private kernelWorldState: WorldStateTracker | null = null;
  /** v1.3.94 第 9 项：轮计时画像（一次尝试一个；尝试结束即清掉）。 */
  private kernelTurnTiming: TurnTiming | null = null;
  /** v1.3.94 第 12 项：技能隐式触发去重（跟引擎走 = 按会话记；键里带存档槽，不跨存档）。 */
  private skillTrigger = new ImplicitSkillTrigger();
  private kernelPlan: AttemptPlan | null = null;
  /** v1.3.76 打算工具：本轮模型自己列的打算（随存档走，快照里带上）。 */
  private currentModelPlan: readonly ModelPlanItem[] = [];
  /** 批 B（v1.3.58）：内核 Hook 总线（PreToolUse / PostToolUse / Stop / PreCompact / PostCompact）。
  // 与 this.hooks（界面回调）是两回事：这条总线只给内核检查点用，测试可订阅它验 Stop 等事件。 */
  readonly kernelHookBus: HookBus = createHookBus();
  /** 批 B（v1.3.58）：工具执行管线（pre → execute → post 三段）；引擎的工具调用全走它。 */
  private toolPipeline: ToolPipeline = createGameToolPipeline(this.kernelHookBus);
  /** v1.3.68：按需工具集跟引擎走（App 里一个会话一个 Engine 实例）：搜到或直接调过的工具
  // 一直留着，下一轮不用重搜；每轮请求仍按题材 + 阶段过滤，跨档换了阶段的工具不会残留。 */
  // v1.3.130 决定04：读工具首轮即预加载（只读、无副作用），完整 schema 随第一圈请求发给模型；
  // 题材/阶段过滤由 resolve() 做，非仙侠局拿不到 read_story/read_plot。
  private loadedToolNames = new Set<string>(READ_TOOL_NAMES);
  private lastPlanSnapshotKey: string | null = null;
  /** 批 D（v1.3.60）：输入收件箱（引擎生命周期；一次尝试一套内核实例，收件箱跨尝试常驻）。 */
  readonly inbox: GameInbox;
  /** 批 D：没有活跃尝试时发生的收件箱事件，先缓冲，下一轮尝试建 sessionLog 后按顺序补进。 */
  private pendingInboxEvents: InboxEvent[] = [];
  /** 批 D：已认领的轮次计数（claim 事件里的 turn 号）。 */
  private inboxTurnSeq = 0;
  /** 批 D：收件箱输入 id 的单调计数（保证同一引擎内不重复）。 */
  private inboxIdSeq = 0;
  /** v1.3.95 第 14 项：采样中断（一次尝试一个；尝试结束即清掉）。 */
  private samplingInterrupt: SamplingInterrupt | null = null;
  /** v1.3.95 第 14 项：本轮是否正在等工具（有调用项已采到或正在执行）；stop() 只在这时走“只停工具”。 */
  private toolsInFlight = false;
  /** v1.3.95 第 15 项：正在跑的轮的挂起快照（turnId、槽、输入原文）；尝试结束即清掉。 */
  private activeTurnMeta: { retryableText?: boolean; turnId: string; slotId: string; inputText: string } | null = null;
  /** v1.3.95 第 15 项：本圈已采到的正文（随流式增量同步镜像，供挂起快照用）。 */
  private activeTurnProse = '';
  /** v1.3.95 第 15 项：挂起时跑到的圈号。 */
  private activeTurnStep = 0;
  /** v1.3.95 第 15 项：本轮已执行过的工具调用 ID（供挂起快照与恢复后跳过重调）。 */
  private activeTurnExecutedCallIds = new Set<string>();
  /** v1.3.95 第 15 项：轮是不是正在被挂起（挂起时不发终结事件、不走 onDone、不排空收件箱）。 */
  private suspendedTurn = false;
  /** v1.3.95 第 15 项：待恢复的挂起轮（恢复的新尝试认领一次即清掉）。 */
  private pendingResume: { turnId: string; executedCallIds: readonly string[] } | null = null;
  /** v1.3.95 第 15 项：恢复后要跳过重调的调用 ID（本轮有效；尝试结束即清掉）。 */
  private resumedExecutedCallIds = new Set<string>();

  /** 清单变化时同时发界面事件与日志事件；快照没变就不发。 */
  private emitPlan(status: PlanEndStatus, endReason?: string, logChange = true): void {
    const plan = this.kernelPlan;
    if (!plan) return;
    const snapshot = plan.snapshotWithStatus(status, endReason, this.currentModelPlan);
    const key = JSON.stringify(snapshot);
    if (key === this.lastPlanSnapshotKey) return;
    this.lastPlanSnapshotKey = key;
    if (logChange) this.sessionLog?.appendKernel({ type: 'plan-change', data: { items: snapshot.items } });
    this.hooks.onPlanChange?.(snapshot);
  }

  constructor(private hooks: EngineHooks, private kernelOptions?: { budgetConfig?: BudgetConfig; cumulativeLimitChars?: number }) {
    // 批 D（v1.3.60）：收件箱的 splice/claimed 事件经 sessionLog 追加（见 recordInboxEvent）。
    this.inbox = new GameInbox(event => this.recordInboxEvent(event));
  }

  /** 批 D：收件箱事件进 sessionLog；没有活跃尝试时先缓冲，下一轮建 sessionLog 后按顺序补进。 */
  private recordInboxEvent(event: InboxEvent): void {
    if (this.sessionLog) {
      try {
        this.sessionLog.append(event.type, event.data as Record<string, unknown>);
      } catch (err) {
        // 诊断记录写不进日志也不影响游戏（收件箱本身的状态已改，丢的只是审计记录）。
        console.warn('[inbox] 收件箱事件进日志失败，已跳过：', err);
      }
      return;
    }
    this.pendingInboxEvents.push(event);
  }

  /** 批 D：把一轮输入包成收件箱里的一项（id 单调递增，同一引擎内不重复）。 */
  private makeInboxInput(st: GameState, text: string, opts: TurnOptions): InboxInput {
    return { id: 'inbox-' + (++this.inboxIdSeq), state: st, text, opts };
  }

  private async waitIfPaused(signal: AbortSignal): Promise<void> {
    while (this.paused) await new Promise<void>(resolve => { this.resumeResolve = resolve; });
    wanshiCheckAbort(signal);
  }

  /** 压缩摘要：一次短的非流式模型调用（Codex 式交接摘要）；失败/超时/空回执都返回 null，不压缩。 */
  private async summarizeHistory(texts: string[], focus: string, cfg: { url: string; key: string }, requestModel: string, signal: AbortSignal, timeoutMs: number, onUsage: (usage: Usage | undefined) => void): Promise<string | null> {
    const prompt = COMPACTION_SUMMARY_PROMPT + (normalizeCompactionFocus(focus) ? '\n\n本轮焦点：' + normalizeCompactionFocus(focus) : '') + '\n\n---\n' + texts.join('\n\n');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const onAbort = () => ctrl.abort();
    signal.addEventListener('abort', onAbort, { once: true });
    if (signal.aborted) ctrl.abort();
    try {
      const response = await fetch(endpoint(cfg.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
        body: JSON.stringify({ model: requestModel, stream: false, messages: [{ role: 'user', content: prompt }] }),
        signal: ctrl.signal,
      });
      if (!response.ok) return null;
      const payload = await response.json();
      onUsage(readUsage(payload?.usage));
      const content = payload?.choices?.[0]?.message?.content;
      return typeof content === 'string' && content.trim() ? content.trim() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
    }
  }

  pause() { if (this.streaming && !this.paused) { this.paused = true; this.hooks.onStatus('paused'); } }
  resume() {
    if (!this.paused) return;
    this.paused = false;
    this.lastProgressAt = performance.now();
    this.hooks.onStatus('running');
    const resolve = this.resumeResolve; this.resumeResolve = null; resolve?.();
  }
  /** Read only an interruptible first prose attempt, before stop() aborts it.
   * A tool-only stop, stale request, resumed work or completed sample is never a text checkpoint. */
  stoppableText(id: string, input: string) {
    const m = this.activeTurnMeta;
    if (!this.streaming || !m?.retryableText || m.turnId !== id || m.inputText !== input
        || !this.controller || this.controller.signal.aborted || this.suspendedTurn
        || this.toolsInFlight || this.activeTurnStep || this.activeTurnExecutedCallIds.size || this.inbox.hasPending) return;
    return this.activeTurnProse;
  }

  stop() { this.interruptSampling(true); }

  private interruptSampling(owner: boolean) {
    if (!this.streaming) return;
    // v1.3.95 第 14 项：采样中断——本轮已有工具在途（调用项已采到或正在执行）
    // 且还没停过工具时，点停止默认只停工具：已写出的正文保住，本轮照常收尾保存。
    // 纯正文轮（没工具在途）、或已经停过工具（再点一次），走整轮硬停。
    const intr = this.samplingInterrupt;
    if (intr && intr.isRegistered && this.toolsInFlight && !intr.isToolsStopRequested) {
      intr.requestToolsStop();
      return;
    }
    if (owner) this.ownerStopped = true;
    this.paused = false;
    const r = this.resumeResolve; this.resumeResolve = null; r?.();
    this.controller?.abort();
  }

  /**
   * v1.3.95 第 14 项：只停工具（显式入口）：本轮已登记采样中断时取消工具 token，
   * 采样本身不停，已写出的正文保住。没登记时返回 false（调用方自行决定是否整轮硬停）。
   */
  stopTools(): boolean {
    const intr = this.samplingInterrupt;
    if (!intr) return false;
    return intr.requestToolsStop();
  }

  /**
   * v1.3.95 第 15 项：挂起当前轮（整轮挂起 + 同 ID 恢复）：先 flush 落盘再取消；
   * flush 失败时不取消、不存记录，原轮继续跑。挂起的轮不发终结事件，由新 worker
   * 按同一 turnId 恢复。没在跑时返回 null。
   */
  suspendCurrentTurn(reason: SuspendReason = 'pagehide', retryHead?: SuspendedTurn['retryHead'], prosePreview?: SuspendedProsePreview): SuspendTurnOutcome | null {
    if (!this.streaming || !this.activeTurnMeta || this.suspendedTurn || this.controller?.signal.aborted) return null;
    const meta = this.activeTurnMeta;
    return suspendTurn({
      flush: () => { void this.sessionLog?.flush(); void this.kernelLog?.flush(); },
      snapshot: () => ({ ...buildSuspendedTurn({
        turnId: meta.turnId,
        slotId: meta.slotId,
        reason,
        inputText: meta.inputText,
        sampledProse: reason === 'manual' ? this.activeTurnProse : '',
        executedCallIds: [...this.activeTurnExecutedCallIds],
        unclaimedInputs: this.inbox.nextTurnItems.map(item => item.text),
        step: this.activeTurnStep,
      }), ...(retryHead && meta.retryableText && !this.toolsInFlight && !this.activeTurnStep
        && !this.activeTurnExecutedCallIds.size && !this.inbox.nextTurnItems.length
        ? { retryHead, ...(prosePreview ? { prosePreview } : {}) } : {}) }),
      cancel: () => {
        this.suspendedTurn = true;
        this.paused = false;
        const r = this.resumeResolve; this.resumeResolve = null; r?.();
        this.controller?.abort();
      },
    });
  }

  /**
   * v1.3.95 第 15 项：按同一 turnId 恢复被挂起的轮：记录对不上（没有、槽不对）
   * 时返回 undefined，不开轮；对上时清掉记录（所有权转移给新 worker）、
   * 把未认领的输入回填收件箱，再用同一份玩家输入重开一轮；挂起前已执行过的
   * 工具调用在新一轮里跳过重调。
   */
  resumeSuspendedTurn(st: GameState, slotId: string): Promise<void> | undefined {
    if (this.driving) return undefined;
    // v1.3.96：开关关了就直接返回，不清挂起记录（以后再开开关还能接回来）。
    if (!isSuspendResumeEnabled()) return undefined;
    const record = loadSuspendedTurn();
    if (!record || record.slotId !== slotId) return undefined;
    clearSuspendedTurn();
    this.pendingResume = { turnId: record.turnId, executedCallIds: record.executedCallIds };
    for (const text of record.unclaimedInputs) {
      this.inbox.append('next-turn', this.makeInboxInput(st, text, {}));
    }
    // v1.3.95 第 15 项：用户消息挂起前已推过，恢复时不再重复推（skipUserMessagePush）。
    return this.send(st, record.inputText, { slotId, logicalId: Symbol(), skipUserMessagePush: true });
  }

  /**
   * 批 D：玩家输入先进入口 inbox（followup：next-turn + 唤醒）。
   * 空闲时唤醒立即开一轮（返回该轮的 promise）；忙时排队，等当前轮结束后的 drain 取走。
   * 与原来不同：忙时不再停掉当前生成、丢掉输入——停止只走 stop()（界面另有停止按钮）。
   */
  send(st: GameState, text: string, opts: TurnOptions = {}) {
    this.retryableTurn = undefined;
    return this.followup(st, text, opts);
  }

  /** 批 D：followup = 进 next-turn + 唤醒（DSH agent.followup）。 */
  followup(st: GameState, text: string, opts: TurnOptions = {}): Promise<void> | undefined {
    this.inbox.append('next-turn', this.makeInboxInput(st, text, opts));
    return this.wake();
  }

  /**
   * 批 D：steer = 进 next-step + 唤醒（DSH agent.steer）。
   * 已 abort 的活动期间到达的唤醒输入重分类为 next-turn（DSH wakingAfterAbort）。
   */
  steer(st: GameState, text: string, opts: TurnOptions = {}): Promise<void> | undefined {
    if (this.controller?.signal.aborted) {
      return this.followup(st, text, opts);
    }
    this.inbox.append('next-step', this.makeInboxInput(st, text, opts));
    return this.wake();
  }

  /** 批 D：inject = 只给下一次 pre-step 排模型可见上下文，不唤醒驱动（DSH agent.inject）。 */
  inject(st: GameState, text: string, opts: TurnOptions = {}): void {
    this.inbox.append('next-step', this.makeInboxInput(st, text, opts));
  }

  /** 批 D：唤醒驱动（DSH 的 wakeDriver）：空闲时认领收件箱开一轮；忙时等当前轮结束后的 drain。 */
  private wake(): Promise<void> | undefined {
    if (this.driving) return undefined;
    return this.startClaimedTurn();
  }

  /**
   * 批 D：从收件箱认领一轮输入并开一轮。claim 返回全部 next-step + 至多一个
   * next-turn（在末尾）；没有 next-turn 时全是 next-step，本轮输入就是注入的上下文。
   * 收件箱为空时不开（空 enter 的硬规则只在 loop 层兜底）。
   */
  private startClaimedTurn(): Promise<void> | undefined {
    if (!this.inbox.hasPending) return undefined;
    const hadTurn = this.inbox.nextTurnItems.length > 0;
    const claimed = this.inbox.claim('next-turn', ++this.inboxTurnSeq);
    if (claimed.length === 0) return undefined;
    const turnItem = hadTurn ? claimed[claimed.length - 1] : undefined;
    const stepItems = hadTurn ? claimed.slice(0, -1) : claimed;
    const first = claimed[0];
    const st = (turnItem ?? first).state;
    const text = turnItem ? turnItem.text : '';
    const opts = (turnItem ?? first).opts;
    const injectedContext = stepItems.map(item => item.text);
    return this.driveTurn(st, text, opts, false, { injectedContext, claimed });
  }

  /** 批 D：本轮尝试结束，收件箱里若还有排队的输入，接着开下一轮（DSH 的 driver 排空）。 */
  private drainInbox(): void {
    if (this.driving || !this.inbox.hasPending) return;
    void this.startClaimedTurn();
  }

  retry(st: GameState, text: string, opts: TurnOptions) {
    if (this.driving || !opts.logicalId || opts.logicalId !== this.retryableTurn || st.phase !== 'life' || st.ended) return;
    this.retryableTurn = undefined;
    // 批 D：重试不走收件箱（直接重跑本轮输入），但 pre-step 决策要一份输入——
    // 用一份合成的单项 batch（不进收件箱、不发 splice 事件），enter 一定非空。
    return this.driveTurn(st, text, opts, true, { injectedContext: [], claimed: [this.makeInboxInput(st, text, opts)] });
  }

  /**
   * per-slot 互斥罩全部三条入口（轮前同步/主同步/后台）：同槽已有压缩在跑时
   * 本次跳过（busy），不排队为过期历史付费；下一轮命中检查点自然复用。
   * 不同槽互不阻塞。后台任务 outlive 主轮时锁仍罩住它，跨 attempt/标签页不双付。
   */
  private async executeCompaction(
    input: Parameters<Engine['executeCompactionInner']>[0],
    deps: Parameters<Engine['executeCompactionInner']>[1],
  ): ReturnType<Engine['executeCompactionInner']> {
    const lease = await acquireBackgroundCompactionSlot(deps.slotId);
    if (!lease) {
      return { history: null, info: { applied: false, replacedChars: 0, reason: 'busy', trigger: input.trigger, beforeChars: input.beforeChars, failureCode: 'busy' }, assembled: null };
    }
    try { return await this.executeCompactionInner(input, deps); }
    finally { lease.release(); }
  }

  private async executeCompactionInner(input: {
        history: object[];
        sections: AssembleContextInput['sections'];
        context: AssembleContextInput['context'];
        base: AssembleContextInput['base'];
        rounds: ToolRound[];
        limit: number;
        thresholdChars: number;
        focus?: string;
        trigger: CompactionTrigger;
        round: number;
        beforeChars: number;
        checkpoint?: { end: number; summary: string; replacedChars?: number; storedEnd?: number; orphan?: boolean } | null;
        historyIdentity?: { id?: string; round?: number }[];
        allMessageIds?: ReadonlySet<string>;
        creationPrefix?: boolean;
  }, deps: { slotId: string; requestModel: string; genre: GameState['genre']; started: number; signal: AbortSignal; cfg: { url: string; key: string }; metrics: TurnMetrics; background?: boolean }): Promise<{ history: object[] | null; info: CompactionInfo; assembled: AssembledContext | null }> {
        const { slotId, requestModel, genre, started, signal, cfg, metrics } = deps;
        let summaryMetrics: RequestMetrics | undefined;
        let summaryCancelled = false;
        if (!deps.background) this.kernelHookBus.emitPreCompact({ phase: 'before' });
        const ledger = new CompactionLedger(deps.background ? null : this.sessionLog);
        let compactionId: string | null = null;
        let failureCode: CompactionFailureCode | undefined;
        let info: CompactionInfo | undefined;
        try {
          compactionId = ledger.begin({ turn: input.round, historyDigest: compactionHistoryDigest(input.history) });
          const range = selectCompressibleRange(input.history);
          const checkpoint = input.checkpoint !== undefined
            ? input.checkpoint
            : (range ? await loadCheckpoint(slotId, requestModel, genre, input.history, range.end, input.focus, input.historyIdentity, input.allMessageIds) : null);
          const expectedCheckpointRaw = readCheckpointRaw(slotId);
          const failureIdentity = range ? { model: requestModel, genre, focus: input.focus, endpoint: cfg.url, thresholdChars: input.thresholdChars, limit: input.limit } : null;
          const negativeCacheMs = failureIdentity ? compactionFailureRetryAfterMs(slotId, failureIdentity) : 0;
          if (!checkpoint && negativeCacheMs > 0) {
            failureCode = 'summary';
            info = { applied: false, replacedChars: range?.replacedChars ?? 0, reason: 'negative-cache', trigger: input.trigger, beforeChars: input.beforeChars, failureCode };
            return { history: null, info, assembled: null };
          }
          const assembleAdmitted = (history: object[]) => {
            const candidate = assembleContext({
              sections: input.sections, context: input.context, base: input.base,
              history, rounds: input.rounds, limit: input.limit, compacted: true,
            });
            const tail = history.findLast(m => (m as { role?: string }).role === 'assistant');
            return candidate.messages.includes(history[0]) && (!tail || candidate.messages.includes(tail)) ? candidate : null;
          };
          // Do not send the confirmed setup exchange out for a summary which
          // cannot possibly reach the existing receiving window. The probe
          // retains the newest story and the original budget/permissions.
          const probeCreationOnly = input.creationPrefix && range?.end === 2;
          const result = await tryCompactHistory({
            history: input.history,
            ...(probeCreationOnly ? { canAdmitFresh: (minimum: object[]) => {
              try { return assembleAdmitted(minimum) !== null; }
              catch { return true; } // an unproved capacity must not suppress normal memory
            } } : {}),
            checkpoint,
            allowFresh: negativeCacheMs <= 0,
            focus: input.focus,
            limit: input.thresholdChars,
            trigger: input.trigger,
            measureHistory: candidate => measureUnfitted({ sections: input.sections, base: input.base, history: candidate, rounds: input.rounds }),
            summarize: async ({ texts, focus: summaryFocus, fresh }) => {
              if (checkpoint && !fresh) return checkpoint.summary;
              const now = performance.now();
              const timeoutMs = Math.max(0, Math.min(30_000, 360_000 - (now - started)));
              if (signal.aborted || timeoutMs <= 0) { summaryCancelled = true; return null; }
              const summaryPrompt = COMPACTION_SUMMARY_PROMPT + (normalizeCompactionFocus(summaryFocus) ? '\n\n本轮焦点：' + normalizeCompactionFocus(summaryFocus) : '') + '\n\n---\n' + texts.join('\n\n');
              const summaryBody = { model: requestModel, stream: false, messages: [{ role: 'user', content: summaryPrompt }] };
              summaryMetrics = { purpose: 'compaction', fallback: false, context: {}, total: measureText(summaryBody), httpMs: 0 };
              metrics.requests.push(summaryMetrics);
              metrics.httpRequests++;
              try {
                return await this.summarizeHistory(texts, summaryFocus, cfg, requestModel, signal, timeoutMs,
                  usage => { if (summaryMetrics) { summaryMetrics.usage = usage; recordTokenCalibration({ url: cfg.url, model: requestModel, estimatedTokens: summaryMetrics.total.estimatedTokens, promptTokens: usage?.prompt_tokens }); } });
              } finally {
                summaryMetrics.httpMs = performance.now() - now;
              }
            },
          });
          wanshiCheckAbort(signal);
          info = { applied: false, replacedChars: result.replacedChars, reason: result.reason, trigger: input.trigger, beforeChars: input.beforeChars };
          if (result.applied) {
            // 记账：摘要事件（影子价格）先行；有保留行时再记一笔 prune（逐字复制的子替换价格）。
            ledger.recordSummary(compactionId, {
              summary: result.summary as string,
              shadowedRange: result.shadowedRange as { start: number; end: number },
              shadowedSeqs: result.shadowedSeqs,
              shadowedTokenCount: result.shadowedTokenCount,
              shadowedChars: result.shadowedChars,
              retainedChars: result.retainedChars,
              retainedLines: result.retainedLines.length,
              // v1.3.92 第 8 项：原样保留的最近用户消息也记进摘要事件（有保留时才记）。
              ...(result.retainedUserMessages.length > 0 ? { retainedUserChars: result.retainedUserChars, retainedUserMessages: result.retainedUserMessages.length } : {}),
            });
            if (result.retainedLines.length > 0) {
              const price = measureRetainedPrice(result.retainedLines);
              const indices = result.retainedSourceIndices;
              ledger.recordPrune(compactionId, {
                shadowedRange: { start: indices[0], end: indices[indices.length - 1] + 1 },
                shadowedSeqs: indices,
                shadowedTokenCount: price.estimatedTokens,
                shadowedChars: price.chars,
                marker: COMPACTION_RETAIN_MARKER,
              });
            }
            // 提交前校验被影子区间没被改写（改了就报 changed，不提交）。
            ledger.assertUnchanged(input.history);
            try {
              const candidate = assembleAdmitted(result.history);
              if (candidate) {
                const saved = result.summary && result.summarySource === 'fresh' && result.shadowedRange
                  ? await saveCheckpoint(slotId, requestModel, genre, input.history, result.shadowedRange.end, result.summary, expectedCheckpointRaw, input.focus, input.historyIdentity)
                  : true;
                if (!saved) {
                  failureCode = 'persistence';
                  if (failureIdentity) recordCompactionFailure(slotId, failureIdentity, 'persistence');
                }
                info = { applied: true, replacedChars: result.replacedChars, reason: result.summarySource === 'checkpoint' ? 'checkpoint-reused' : 'applied', trigger: input.trigger, retainedChars: result.retainedChars, retainedUserChars: result.retainedUserChars, beforeChars: input.beforeChars, afterChars: candidate.unfittedTotal.chars, ...(saved ? {} : { failureCode: 'persistence' as const }) };
                if (summaryMetrics) summaryMetrics.reason = info.reason;
                return { history: result.history, info, assembled: candidate };
              }
              info.reason = 'summary-not-admitted';
              failureCode = 'commit';
            } catch {
              info.reason = 'rebuild-failed';
              failureCode = 'commit';
            }
          } else {
            failureCode = mapCompactionFailure({ reason: result.reason, summaryCancelled, aborted: signal.aborted });
            if (failureCode) info.failureCode = failureCode;
          }
          if (failureIdentity && !signal.aborted && !summaryCancelled
            && ((result.summarySource === 'fresh' && (result.reason === 'summary-invalid' || result.reason === 'no-shrink'
              || info.reason === 'summary-not-admitted' || info.reason === 'rebuild-failed'))
              || result.freshFailure)) {
            recordCompactionFailure(slotId, failureIdentity, result.freshFailure ?? info.reason);
          }
          if (summaryMetrics) summaryMetrics.reason = info.reason;
          return { history: null, info, assembled: null };
        } catch (err) {
          if (signal.aborted) failureCode = 'cancelled';
          else if (err instanceof ManualCompactionError) failureCode = err.code;
          else if (compactionId === null) failureCode = 'persistence';
          else failureCode = failureCode ?? 'commit';
          info = { applied: false, replacedChars: 0, reason: failureCode === 'busy' ? 'busy' : 'commit-failed', trigger: input.trigger, beforeChars: input.beforeChars, failureCode };
          if (summaryMetrics) summaryMetrics.reason = info.reason;
          return { history: null, info, assembled: null };
        } finally {
          if (compactionId !== null) {
            try {
              ledger.end(compactionId, failureCode ? { code: failureCode, message: COMPACTION_FAILURE_MESSAGES[failureCode] } : undefined);
            } catch { /* end 追加失败，start 故意留 unmatched，供下次 begin 检出孤儿锁 */ }
          }
          if (!deps.background) this.kernelHookBus.emitPostCompact({ phase: 'after' });
        }
  }

  private endTransport() {
    const active = this.streaming;
    this.streaming = this.paused = false;
    this.controller = this.resumeResolve = null;
    if (active) this.hooks.onStatus('idle');
  }

  private releaseAttempt() {
    this.ownerStopped = false;
    // The first plan callback precedes the stream try/finally. Even if it
    // throws, its timer must not survive and stop a later, unrelated turn.
    clearInterval(this.watchdog);
    this.watchdog = undefined;
    if (!this.suspendedTurn) this.sessionLog?.end();
    this.currentModelPlan = [];
    this.kernelLog = this.sessionLog = this.kernelBudget = this.kernelCumulativeBudget = null;
    this.kernelWindowRemaining = this.kernelWorldState = this.kernelReasoningEffortPin = null;
    this.kernelTurnTiming = this.kernelPlan = this.lastPlanSnapshotKey = null;
    setContextRemainingProvider(null);
    this.samplingInterrupt = this.activeTurnMeta = null;
    this.toolsInFlight = this.suspendedTurn = false;
    this.activeTurnProse = '';
    this.activeTurnStep = 0;
    this.activeTurnExecutedCallIds.clear();
    this.resumedExecutedCallIds.clear();
  }

  // One logical turn owns both attempts. End the host only on a terminal outcome:
  // ending it at the first network error detached the parser and lost the reply.
  private async driveTurn(st: GameState, text: string, opts: TurnOptions, manual: boolean, input: ClaimedTurn) {
    this.driving = true;
    try {
      const gap = await this.runAttempt(st, text, opts, manual ? 'manual' : 'initial', input);
      if (!gap) return;
      while (this.paused) await new Promise<void>(resolve => { this.resumeResolve = resolve; });
      if (this.suspendedTurn) return;
      const finish = async () => {
        this.endTransport();
        await this.hooks.onDone('', false, undefined, undefined, gap.attempt, gap.audit);
      };
      if (this.hooks.canContinueTurn?.(gap.attempt) === false || gap.signal.aborted || !gap.unchanged()) return await finish();
      this.hooks.onDiscardDraft?.('auto-retry');
      if (gap.signal.aborted || !gap.unchanged()) return await finish();
      if (!hasOriginalMessagePrefix(st, gap.baseline)) {
        this.hooks.onError('消息已变化，已取消自动重试。本轮未保存。');
        return await finish();
      }
      let fallbackNotice: string | undefined;
      if (gap.fallback) {
        const backup = activateFallbackPreset(gap.fallback.id);
        if (!backup) return await finish();
        const unchanged = captureRoute();
        fallbackNotice = `${gap.fallback.reason}，已自动切换到备用预置「${backup.name} · ${backup.model}」重试本轮，可在设置里切回。`;
        this.hooks.onNotice(fallbackNotice);
        if (gap.signal.aborted || !unchanged()) return await finish();
      }
      this.releaseAttempt();
      await this.runAttempt(st, text, { ...opts, skipUserMessagePush: true }, 'automatic', input, fallbackNotice, gap.baseline);
    } finally {
      const suspended = this.suspendedTurn;
      this.endTransport();
      this.releaseAttempt();
      this.driving = false;
      if (!suspended) this.drainInbox();
    }
  }

  private async runAttempt(st: GameState, text: string, opts: TurnOptions, kind: AttemptKind, inboxInput: ClaimedTurn, fallbackNotice?: string, originBaseline?: CandidateBaseline): Promise<RetryGap | undefined> {
    const unchanged = captureRoute();
    const isRetry = kind !== 'initial';
    let gap: RetryGap | undefined;
    const started = performance.now();
    // v1.3.81 思考诊断：本轮收到的思考内容全文（reasoning_content），尝试结束时写进诊断键。
    let attemptReasoningText = '';
    let attemptReasoningChars = 0;
    const attemptStartedAt = new Date().toISOString();
    text = (text || '').trim();
    const turnKind = opts.turnKind ?? classifyTurnInput(text);
    const chat = st.chat === true;
    // Keep plain chat in its own history. Like a read-only aside it cannot
    // execute a world tool or write facts, but it can publish sandboxed UI.
    const noWorldWrites = chat || turnKind === 'meta';
    // W-C6-WIRE：候选基线——逻辑轮开始时的在册事件/卷宗/角色键，供候选保存前
    // 污染门比对本轮新增项（只比新增，不翻旧账）。自动重试沿用首 attempt
    // 基线跨 attempt 保留：重拍会洗白首 attempt 残留写（stats 分段 +15、
    // 冻结字段改动、无出处写全成存量）。manual retry 候选重建、重拍同口径。
    let candidateBaseline = originBaseline ?? snapshotCandidateBaseline(st);
    // 成功写工具的出处账（callId+参数）：门后随候选同批落盘；
    // denied/invalid/只读/恢复跳过/中断未执行都不记。
    const attemptToolCalls: ToolAnnotationInput[] = [];
    // 批 D：收件箱认领的输入（pre-step 决策用）与注入的上下文（进本轮用户内容）。
    const { injectedContext, claimed: claimedMessages } = inboxInput;
    if (!findGenre(st.genre)) { this.hooks.onNotice('当前版本不认识这个题材，可在存档管理导出。'); return; }
    if (st.ended) { this.hooks.onNotice('此生已终。点「重新开始」或到存档管理开新人生'); return; }
    // #5 C2-W2：请求 ID 走安全随机标识（secureToken，不进游戏随机流、不碰 Math.random/时间）。
    // 注意：每次尝试都是新 reqId，绝不按 logicalId 复用——attemptId 是按次记日志的键
    // （kernelEventStore 与事件请求都按它读写），重试复用会把失败那次的 attempt-end
    // 盖在成功那次前面；同轮身份由 logicalId 承担（钉住：turnCommit.test.ts:138、
    // proseRetry13110.test.ts:91；C2 报告“重试复用同一 reqId”与这两处冲突，以测试为准）。
    const reqId = secureToken('R');
    const attempt: TurnAttempt = { logicalId: opts.logicalId, attemptId: reqId, canRetry: false, toolWrites: false };
    this.hooks.onAttempt?.(attempt);
    // Stage 1 内核：一次尝试一套实例。停止原因首次写入为准（预算/120 秒/6 分钟谁先到就记谁）。
    const slotId = opts.slotId ?? 'default';
    this.kernelLog = new AttemptLog(kernelEventStore, { slotId, attemptId: reqId, logicalId: opts.logicalId });
    this.sessionLog = new SessionLog(this.kernelLog);
    // v1.3.95 第 14/15 项：一次尝试一套中断与挂起快照；恢复的轮把挂起前已执行
    // 过的调用 ID 记下来，新一轮里跳过重调。
    this.samplingInterrupt = new SamplingInterrupt();
    this.toolsInFlight = false;
    this.suspendedTurn = false;
    this.activeTurnMeta = { turnId: reqId, slotId, inputText: text };
    this.activeTurnProse = '';
    this.activeTurnStep = 0;
    this.activeTurnExecutedCallIds = new Set();
    const resumedTurn = this.pendingResume;
    this.pendingResume = null;
    this.resumedExecutedCallIds = resumedTurn ? new Set(resumedTurn.executedCallIds) : new Set();
    // 批 D：把之前没有活跃尝试时缓冲的收件箱事件，按顺序补进本轮的 sessionLog（在 attempt-start 之前）。
    for (const pending of this.pendingInboxEvents) {
      try {
        this.sessionLog.append(pending.type, pending.data as Record<string, unknown>);
      } catch (err) {
        console.warn('[inbox] 缓冲的收件箱事件进日志失败，已跳过：', err);
      }
    }
    this.pendingInboxEvents = [];
    this.kernelBudget = new AttemptBudget(this.kernelOptions?.budgetConfig);
    // 批 F（v1.3.62）：累计预算门——一次尝试一个门，上限默认按当前档字数上限 × 15 圈算；
    // 摘要请求与裁决请求不计入（摘要是本轮的子请求、30 秒自有限制；裁决在循环外），只计每轮生成请求。
    this.kernelCumulativeBudget = new CumulativeBudgetGate({
      limitChars: this.kernelOptions?.cumulativeLimitChars ?? requestTextLimit(getBudgetMode()) * 15,
    });
    // v1.3.91 思考强度 pin：一次尝试一个 pin，档位钉进本尝试的窗口；
    // 压缩成功后退役、换模型失效重钉（Codex reasoning_effort.rs 的口径）。
    this.kernelReasoningEffortPin = new ReasoningEffortPin();
    this.kernelWindowRemaining = new WindowRemainingGate({
      limitChars: requestTextLimit(getBudgetMode()),
    });
    // v1.3.93 第 10 项：剩余额度提供方——get_context_remaining 读这扇门（上限是当前档，
    // 已用是本圈组装的未裁剪总量；门没建好 / 没发过请求时读到 unknown，不编数字）。
    setContextRemainingProvider(() => this.kernelWindowRemaining?.snapshot().remainingChars ?? null);
    // v1.3.93 第 6 项：新一轮尝试开始，重复链清掉（用户插话，跨插话的重复不算循环）。
    this.toolPipeline.resetRepeatReminder();
    // v1.3.92 第 5 项：世界状态基线跟踪器（一次尝试一个；压缩后只重置易变段）。
    this.kernelWorldState = new WorldStateTracker();
    // v1.3.94 第 9 项：轮计时画像（Codex turn_timing.rs 的口径）——从本轮尝试开始计时，
    // 采样/压缩/工具阻塞各段由下面的守卫分段记；首 token 与首条正文在流式分发里各记一次。
    this.kernelTurnTiming = new TurnTiming();
    this.kernelTurnTiming.markTurnStarted(started);
    this.kernelPlan = new AttemptPlan(reqId);
    this.lastPlanSnapshotKey = null;
    this.currentModelPlan = [];
    let stopReason: string | null = null;
    const recordStop = (reason: string) => { if (!stopReason) stopReason = reason; };
    let endReason: string | null = null;
    let nonRetryableApiError = false;
    const assertRouteCurrent = () => {
      if (!unchanged()) { nonRetryableApiError = true; throw new Error('本轮接口或模型已变更，本轮未保存。'); }
    };
    let channelFailure: ChannelFailureKind | null = null;
    let receivedModelOutput = false;
    let saveConfirmed = false;
    let retainStagedForSaveRetry: boolean | void = false;
    let kernelFinished = false;
    const finishKernelAttempt = async (reason: string, saved: boolean): Promise<void> => {
      if (kernelFinished || !this.kernelLog || !this.kernelPlan) return;
      kernelFinished = true;
      this.sessionLog?.appendKernel({ type: 'attempt-end', data: { reason, saved, canRetry: attempt.canRetry, plan: this.kernelPlan.snapshot() } });
      // 批 B（v1.3.58）：尝试结束时发 Stop 检查点（无监听器时是空操作，不影响游戏）。
      this.kernelHookBus.emitStop({ reason, saved });
      this.emitPlan(reason === 'completed' ? 'completed' : 'interrupted', reason === 'completed' ? undefined : describeAttemptEnd(reason), false);
      this.sessionLog?.end();
      await this.sessionLog?.flush();
    };
    // 圈跟踪（在 try/catch/finally 与定时检查里共用）。
    let stepIndex = -1;
    let stepStartMs = 0;
    let stepReasoningChars = 0;
    let stepProseChars = 0;
    let stepToolCalls = 0;
    // v1.3.104：本圈是否写出过正文行（lastAt 的圈级镜像，endKernelStep 与 catch
    // 在请求作用域之外，只能读这个；以 noteProse 置位为准，不用 stepProseChars——
    // [思] 块文本也会被记成 prose 字符）。
    let stepProseLineAt: number | null = null;
    let stepCompositionDelivery = false;
    // v1.3.104：单圈思考字数上限是否已触发过（每圈重置；onReasoningDelta 里读不到
    // 外层 stopReason，所以用这个外层 flag 守卫。P2-3：内层流变量已改名 streamStopReason，不再遮蔽外层）。
    let stepOpen = false;
    let rulingStepOpen = false;
    let rulingStartMs = 0;
    const budgetStop = (reason: BudgetReason): never => {
      recordStop('budget-' + reason);
      this.sessionLog?.appendKernel({ type: 'budget-stop', data: { reason, step: stepIndex, detail: BUDGET_REASON_TEXT[reason] } });
      throw new BudgetStopError(reason);
    };
    const observeBudget = (delta: UsageDelta): void => {
      const d = this.kernelBudget?.observe(delta, performance.now());
      if (d?.action === 'stop') budgetStop(d.reason);
    };
    const endKernelStep = (result: StepResultKind, outcome: StepOutcome, next: NextStep): void => {
      if (!stepOpen || !this.kernelBudget || !this.kernelLog) return;
      const now = performance.now();
      // v1.3.104：圈尾结果回退判定——0 工具、无正文行的圈不能再从熔断眼里溜走
      //（第 9 轮 4 圈流重试一次也没触发熔断的根子）。endStep 与日志都记 effectiveResult，
      // outcome 字段已区分机制，信息不丢。
      const effectiveResult = resolveStepResult({ result, outcome, toolCalls: stepToolCalls, hasProseLine: stepProseLineAt !== null });
      const decision = this.kernelBudget.endStep(effectiveResult, now);
      const repeatedStaticReads = this.kernelBudget.staticReadObservation;
      this.sessionLog?.appendKernel({ type: 'step-end', data: { step: stepIndex, result: effectiveResult, outcome, next: decision.action === 'stop' ? 'budget-stop' : next, toolCalls: stepToolCalls, proseChars: stepProseChars, reasoningChars: stepReasoningChars, ms: Math.round(now - stepStartMs), ...(repeatedStaticReads ? { repeatedStaticReads } : {}) } });
      stepOpen = false;
      if (decision.action === 'stop') budgetStop(decision.reason);
      // P1-6：单圈思考上限补回（绽 2026-12-05 定，从未撤销；重构时丢了触发点）。
      // 圈结束时判，不在流式中途硬拦：本圈推理超 10000 字且没写出正文行、没调工具 → 空转，停轮。
      // 只看“没写正文”：推理超了但写出正文的长思考（实打实干活）不拦；调过工具的圈也不拦
      //（工具是实打实的进展，留给三圈无进展熔断）。流重试的圈不拦——那是传输失败要重发，不是空转。
      if (outcome !== 'stream-retry' && stepReasoningChars > MAX_REASONING_CHARS_PER_STEP && stepProseLineAt === null && !stepCompositionDelivery && stepToolCalls === 0) {
        recordStop('reasoning-cap');
        throw new Error('reasoning-cap');
      }
    };
    {
      const apiForLog = activeApi();
      this.sessionLog?.appendKernel({ type: 'attempt-start', data: { phase: st.phase, isRetry, workflow: opts.workflow ?? 'A',
        model: apiForLog ? resolveRequestModel(apiForLog) : '',
        thinking: apiForLog ? getApis().items.find(item => item.id === apiForLog.id)?.thinking ?? 'low' : 'low',
        ...(resumedTurn ? { resumedTurnId: resumedTurn.turnId } : {}) } });
    }
    const eligible = !!opts.logicalId && opts.allowRetry === true && st.phase === 'life'
      && (kind === 'initial' || (kind === 'automatic' && this.retryableTurn === opts.logicalId));
    const choice = opts.choice;
    if (choice && (st.phase !== 'life' || choice.sourceIndex !== st.messages.length - 1
      || st.messages[choice.sourceIndex]?.role !== 'assistant')) {
      this.hooks.onError('所选行动已失效，本轮未保存。');
      await this.hooks.onDone('', false, undefined, undefined, attempt);
      await finishKernelAttempt('invalid-choice', false);
      return;
    }
    const imgs = (opts.images || []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
    const hasImgs = imgs.length > 0;
    const cfg = activeApi();
    if (!isApiConfigured(cfg)) {
      if (eligible) { this.retryableTurn = opts.logicalId; attempt.canRetry = true; }
      this.hooks.onError('尚未配置接口。请打开设置，填写兼容接口地址、API Key 与模型名称。本轮未保存。');
      await this.hooks.onDone('', false, undefined, undefined, attempt);
      await finishKernelAttempt('no-api', false);
      return;
    }
    // 预置接口锁死（v1.3.45）：本轮发请求用的模型以预置档为准，档里配了别的模型也忽略。
    const requestModel = resolveRequestModel(cfg);
    const egiScope = egiModelScope(cfg.id, requestModel);
    this.lockStaleForms?.();
    const userContent = chat ? text : buildUserContext(text, st, hasImgs, injectedContext);
    const actionContent = choice ? withChoiceAuthorization(userContent, choice)
      : st.phase === 'life' && turnKind === 'story' && !opts.skipUserMessagePush
        ? withLifeCalculationBasis(userContent,opts.lifeCalculationBasis) : userContent;
    let requestContent = chat ? text : turnKind === 'story' && !opts.firstChapterAfterCreation
      ? withSceneLens(actionContent, st, text) : actionContent;
    // v1.3.95 第 15 项：恢复挂起的轮时，用户消息挂起前已推过，不重复推
    //（否则同一份输入在消息历史里出现两次；请求历史直接取 st.messages，跳过即与正常轮一致）。
    if (!opts.skipUserMessagePush) {
      const userMessage = stampNewMessage(st, { role: 'user', content: userContent, ...(turnKind !== 'story' ? { turnKind } : {}), ...(hasImgs ? { images: imgs } : {}), ...(opts.silent ? { silent: true } : {}) });
      st.messages.push(userMessage);
      // 基线拍在 push 前：把本轮用户消息指纹钉进基线，删/改它走历史前缀破坏，
      // 不再落在后缀逃门。自动重试 skip push，沿用已钉指纹的首基线。
      candidateBaseline = extendCandidateBaselineWithMessage(candidateBaseline, userMessage);
    }
    this.hooks.onThinking();
    this.hooks.onPhase('think');
    this.controller = new AbortController();
    const { signal } = this.controller;
    // 每次调用只发一次。整轮恢复由驱动器判定；参数协商仍经 canAdapt。
    // 保持原来的取消异常及 await 边界；险境解释只在拿到锁、确认未取消后才构造。
    const postOnce = async (body: string | (() => string)): Promise<Response> => {
      if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError');
      if (!unchanged()) {
        nonRetryableApiError = true;
        throw new Error('本轮接口或模型已停用或变更，本轮未保存。');
      }
      return await fetch(endpoint(cfg.url), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
        body: typeof body === 'string' ? body : body(),
        signal,
      });
    };
    if (!this.streaming) {
      this.streaming = true;
      this.hooks.onStatus('running');
    }
    this.lastProgressAt = performance.now();
    let timedOut = false;
    let totalTimedOut = false;
    // 实测能力学习与本轮恢复分离：本轮降级恢复需点名拒绝对应字段，
    // 落盘学习必须严格（严格证据 + 摘掉重发成功 + 整轮接受保存，见 finally）。
    // pendingMeasured 只攒本轮严格证据，整轮没被接受就不记，免得误记 7 天。
    let includeUsage = true;
    const pendingMeasured = new Set<MeasuredCapabilityField>();
    this.watchdog = setInterval(() => {
      // The total deadline wins when a throttled tab crosses both timers in one tick.
      if (this.paused || signal.aborted) return;
      const now = performance.now();
      // v1.3.29 总时间上限：一轮总共超过 6 分钟没写完就停下。工具轮每轮都会重置 120 秒无响应计时，
      // 单靠它拦不住一轮轮查下去的长轮（实测 8 分钟没回）；暂停时不计。
      if (now - started >= 360000) { recordStop('timeout-total'); totalTimedOut = true; this.interruptSampling(false); }
      else if (now - this.lastProgressAt >= 120000) { recordStop('timeout-120'); timedOut = true; this.interruptSampling(false); }
      // v1.3.64：单圈墙钟已按 Codex run_turn 去掉，这道定时检查只剩 120 秒静默表与 6 分钟总表。
    }, 4000);
    let raw = '';
    // 开放的是表达方式，不是改写既有输入的权限。拒绝时也不能走 partial 保存或自动重放。
    const requireFactSource = (gate: ReturnType<typeof gateCandidateSave>) => {
      if (gate.factAllowed) return;
      nonRetryableApiError = true;
      raw = this.activeTurnProse = '';
      throw new Error('本轮消息已变化，请核对后重试。本轮未保存。');
    };
    // v1.3.93 第 11 项：本圈工具成功结果 concludeTurn 且已写出正文时，本轮到此为止。
    let toolConcludedTurn = false;
    let lastRequestAudit: TurnAuditContext | undefined;
    const toolDenials: ToolGuardDenial[] = [];
    let streamedToolDraft = false;
    let complete = false;
    let finalizing = false;
    let pendingLogicalId: symbol | undefined;
    let sawEnding = false;
    let receipt: CrisisReceipt | undefined;
    // P0-FIX-02 引擎口径：本轮请求构建提示时清账清单是否已到期。构建发生在用户消息入列后
    //（奇数消息长度），若提交后无条件推进周期，阈值恰好在两次构建之间被跨过，清单永远送不到
    //（B 轮长对话测试发现）。只在清单实际注入过的请求成功提交后才推进。
    let gcDue = false;
    const workflow = opts.workflow ?? 'A';
    // 078c E11 工具预算（生产端执行层强制）：limitedTools 开时，本轮读工具调用累计满 2 次
    // 后下一圈 tool_choice 置 none，强制无工具续写正文。口径照抄跑批器
    // regression/run-literary-regression.ts runOnce（累计计数、满 2 次置 none）。
    // 默认关，其他预设不动；生产目前没有预设选择器，开关由调用方显式传（与 E13 同口径）。
    const limitedTools = opts.limitedTools ?? false;
    // 078b-3 E13：同一份消融配置同时管提示词与保存管线（TurnOptions.ablation 唯一来源）。
    // 开关关时 ablation 缺省（ABLATION_DEFAULT：minimal 关、settlement 关），行为与改前一致。
    const ablation = opts.ablation ?? ABLATION_DEFAULT;
    const e13 = isE13Ablation(ablation);
    const metrics: TurnMetrics = { workflow, httpRequests: 0, toolRounds: 0, toolCalls: 0, toolMs: 0, retries: 0,
      firstProseMs: null, lastProseToSaveMs: null, requests: [] };
    let requestStarted = started;
    let activeMetrics: RequestMetrics | undefined;
    let lastProseAt: number | null = null;
    const boundary = st.timeline?.boundary ?? 0;
    const priorWire = outsideWidgets(previousStory(st.messages, boundary), true);
    const prior = chat ? priorWire : storyHistory(priorWire);
    const declaredCrisis = !noWorldWrites && st.phase === 'life' && hasCrisisDeclaration(priorWire);
    const names = declaredCrisis ? crisisProtagonistNames(st) : [];
    if (this.activeTurnMeta) this.activeTurnMeta.retryableText = !declaredCrisis && !noWorldWrites && !isRetry
      && !choice && !imgs.length && !resumedTurn && !injectedContext.length && claimedMessages.length === 1;
    const loreInput = { player: choice ? choice.freeText : text, selectedTitles: choice?.selected.map(item => item.title) ?? [], previousAssistant: prior };
    const focus = [text, choice?.freeText, ...choice?.selected.map(item => item.title + ' ' + item.detail) ?? [],
      ...lastProseLines(prior)].join('\n');
    // v1.3.94 第 12 项：技能隐式触发（Codex skills selection/invocation 的口径）——
    // 按本轮玩家输入 + 选项 + 上轮正文的场景，挑出还没触发过的技能；只提醒模型有这个
    // 技能可用，用不用由模型决定；去重按会话 + 存档槽记，不跨存档、不进存档。
    // 这里只挑、不记：提示真正进了请求，才在下面记去重（交付确认口径）。
    let pendingSkillHint: string | null = null;
    let pendingSkillNames: string[] = [];
    if (!chat) {
      const candidates = this.skillTrigger.detectImplicitSkills({
        playerText: [text, choice?.freeText ?? ''].join('\n'),
        choiceTitles: choice?.selected.map(item => item.title) ?? [],
        priorProse: prior,
      }, slotId);
      if (candidates.length) {
        pendingSkillNames = candidates.map(skill => skill.name);
        pendingSkillHint = renderSkillHint(candidates);
      }
    }
    // Stage 1 内核：打算清单（险境已知后才能定项；只列引擎已决定执行的动作）。
    {
      const items = st.phase === 'character'
        ? [planItem('creation-check'), planItem('creation-form'), planItem('save')]
        : declaredCrisis
          ? [planItem('ruling'), planItem('prose'), planItem('save')]
          : [planItem('prose'), planItem('save')];
      this.kernelPlan?.setItems(items);
      this.kernelPlan?.mark(items[0].id, 'in_progress');
      // v1.3.76 打算工具：本轮从存档取模型的打算，快照里带上，界面与下一轮都能看到。
      this.currentModelPlan = st.modelPlan ?? [];
      this.emitPlan('active');
    }
    try {
      // Load once under the turn lock. Player-authored preferences belong to this
      // request's user message, never the system instructions or saved history.
      const seed = opts.seedGuide && !chat && turnKind==='story' && st.phase==='life'
        ? await opts.seedGuide(st).catch(()=>undefined) : undefined;
      if (seed?.preference.length) {
        try {
          const request = JSON.parse(requestContent);
          if (request && typeof request==='object' && !Array.isArray(request))
            requestContent = JSON.stringify({...request, 已采纳叙事偏好_仅供参考非剧情事实:seed.preference});
        } catch { /* Plain user text remains unchanged. */ }
      }
      // D1：同接口同模型已确认不支持工具就直接走完整提示词，不再每轮探针白发两次。
      // 模型适配层：能力档案统一裁决（声明/实测/未知三态），业务不按模型名分支。
      const measured = readMeasuredCapabilities(cfg.url, requestModel);
      const capability = resolveModelCapability({
        declared: cfg.models.find(m => m.id === requestModel),
        measuredToolUnsupported: measured.toolUse !== undefined,
        measuredReasoningUnsupported: measured.reasoningEffort !== undefined,
        measuredStreamUsageUnsupported: measured.streamUsage !== undefined,
        knownContextWindow: modelContextWindow(cfg, requestModel),
      });
      let sendAutoChoice = measured.autoToolChoice === undefined;
      let sendReasoningEffort = capability.reasoningEffort !== 'unsupported';
      includeUsage = capability.streamUsage !== 'unsupported';
      let useTools = !noWorldWrites && !isRetry && !(e13 && st.phase === 'life') && capabilityAllowsTools(capability), toolRounds = 0, transient: ToolRound[] = []; // v2 结算人生轮不给工具：写工具能绕过结算器直接写状态，与唯一提交入口冲突；创角轮不受影响。
      // v1.3.95 第 14 项：本轮会调工具时才登记采样中断（纯正文轮没有工具可停）。
      if (samplingInterruptEnabled(useTools)) this.samplingInterrupt?.register();
      let openingResult: { content: string } | undefined;
      const scene = declaredCrisis ? readCrisis(prior) : undefined;
      let rulingText = declaredCrisis && !scene ? '# 本轮险境证据未通过核对\n只能写非终局后果。' : '';
      if (scene) {
        // Stage 1 内核：循环前裁决单独记一圈（step -1，与正文圈 step 0 区分开），耗时归入整次尝试。
        rulingStartMs = performance.now();
        rulingStepOpen = true;
        this.activeTurnStep = 0;
        this.sessionLog?.appendKernel({ type: 'step-start', data: { step: -1, phase: 'ruling' } });
        const health = st.stats.health;
        const head = await crisisFingerprint([st.updatedAt, st.messages.length, health, priorWire]);
        // 纯自由输入无论来自选项卡还是底栏，都是同一份授权。
        const action = [choice?.selected.length ? text : choice?.freeText || text,
          choice?.selected.length ? choice.selected : null, choice?.advanceOnly === true, imgs];
        const items = st.dash.items;
        const settle = (approach: NonNullable<ReturnType<typeof readApproach>>) => settleCrisis(scene, health, approach, items, names);
        receipt = await lockRuling(opts.slotId, head, action, signal, async () => {
          const response = await postOnce(() => JSON.stringify({
            model: requestModel, stream: false, messages: approachPrompt(scene, prior, requestContent, st.dash.items),
          }));
          if (!response.ok) throw new Error(`行动解释接口返回 ${response.status}，本轮未保存。`);
          const payload = await response.json();
          const content = payload?.choices?.[0];
          const approach = typeof content?.message?.content === 'string' && !content.message.refusal && content.finish_reason === 'stop'
            ? readApproach(content.message.content) : undefined;
          if (!approach) throw new Error('行动解释未完成，本轮未保存。');
          return { approach, ruling: settle(approach) };
        }, locked => {
          // 升级前尚未提交的死亡回执须重新核对，已落盘的终局仍走原有读档流程。
          if (locked.ruling !== 'fatal') return locked;
          const ruling = settle(locked.approach);
          return ruling === 'fatal' ? locked : { ...locked, ruling };
        });
        await this.waitIfPaused(signal);
        this.lastProgressAt = performance.now();
        rulingText = rulingContext(scene, receipt.approach, receipt.ruling);
        this.sessionLog?.appendKernel({ type: 'step-end', data: { step: -1, result: 'delivered', toolCalls: 0, proseChars: 0, reasoningChars: 0, ms: Math.round(performance.now() - rulingStartMs) } });
        rulingStepOpen = false;
        this.kernelPlan?.mark('ruling', 'complete');
        this.kernelPlan?.mark('prose', 'in_progress');
        this.emitPlan('active');
      }
      // W-C1-W2C-A：自动首抽同样走批——经 execTool（管线：守卫 + 草稿 + 回执校验 +
      // commit），抽牌与最近记录只进槽状态，不再直调 openingDraw、不再写独立 localStorage。
      if (!noWorldWrites && st.phase === 'character' && !isXianxia(st.genre) && !st.openingDraws?.length) { attempt.toolWrites = true; execTool(st, 'opening_draw', {}); if (st.openingDraws?.length) attemptToolCalls.push({ callId: `program:opening_draw:${reqId}`, toolName: 'opening_draw', args: {}, attemptId: reqId, trust: 'Supported Inference' }); }
      if (!noWorldWrites && st.phase === 'character' && !isXianxia(st.genre) && !st.identityDraw) { attempt.toolWrites = true; identityDraw(st); }
      beginEventRequest(reqId);
      beginMemoryDiagnostic(reqId); // 期间 parser/工具写入的事件自动携带 reqId
      // v1.3.68：按需工具集跟引擎走（实例字段），不再按轮新建：同轮内检索/直接调过后
      // 后续请求可见，下一轮也不用重搜。每轮不是引擎内部的 round 循环——一轮就是一次 send，一次正文生成。
      const loadedToolNames = this.loadedToolNames;
      // Stage 2 第一批：本圈工具清单快照——发请求前固定，供本圈执行核对；tool_search 的结果下一圈才生效。
      let turnToolNames: ReadonlySet<string> = new Set<string>();
      // 内核第二步第四批 · 第二步：压缩后的请求历史在本轮尝试内复用（st.messages 在尝试内不变，
      // 各圈派生的 history 相同，摘要只生成一次；工具往返在 transient 里，不进 history）。
      let compactedHistory: object[] | null = null;
      let compactionAttempted = false;
      // v1.3.92 第 5 项：压缩生效后易变段基线只重置一次（下一窗口整量重发）。
      let worldStateResetDone = false;
      let compactionInfo: CompactionInfo | undefined;
      // v1.3.78 异步压缩：后台正在跑的压缩任务（一次尝试只一个）与它压好的结果。
      // 压好的摘要先放这里，下一圈请求前再接上；检查点是跨尝试的交接（见触发分支）。
      let backgroundCompactionRunning = false;
      // 初始化写成联合类型（不是字面 null），否则 TS 按正文流把它窄化成 null，
      // 下面 if 里读 .history 会报 never——它实际由后台任务的 .then() 里赋值。
      let backgroundCompactionResult = null as { history: object[]; info: CompactionInfo } | null;
      /**
       * v1.3.78：一次压缩尝试的完整执行（批 E 的记账与触发逻辑原样搬过来，只抽成函数）：
       * 开锁 → 选区 → 读检查点 → 摘要（检查点有就直接用，没有才调模型）→
       * 记账 → 校验 → 重组装验收入 → 存检查点 → 关锁。
       * 永远返回记账信息；采用成功时同时返回压缩后的历史与重组装好的请求（调用方再决定
       * 是当场用还是下一圈用），没采用时历史与请求为 null。内部失败不抛错，
       * 只按六码记进信息里——后台跑时失败也不影响游戏。
       */

      const loop = new TurnLoop();
      const finishStep = (outcome: StepOutcome, result: StepResultKind): void => {
        const next = loop.finish(outcome);
        endKernelStep(result, outcome, next);
        // 161：空圈自动清本轮工具输出历史——本圈 0 工具且没写出正文行（resolveStepResult
        // 判 no-progress 的精确条件）时，把 transient 里攒的工具批次清掉，下一圈从干净的
        // 开始，模型想用什么事实自己重新调工具现查。只调工具没写正文的圈 stepToolCalls > 0，
        // 不触发；protocol-downgrade 被 resolveStepResult 排除，也不触发。
        // 落在 finishStep 而不在 endKernelStep：finishStep 定义在 transient 声明之后，
        // 直接引用不会触发 TS2448；endKernelStep 抛预算停止时本轮即结束，清不清理无意义。
        // catch 路径不用清：尝试结束、重试开新尝试时 transient 重新创建。
        const effectiveResult = resolveStepResult({ result, outcome, toolCalls: stepToolCalls, hasProseLine: stepProseLineAt !== null });
        if (effectiveResult === 'no-progress' && stepToolCalls === 0 && stepProseLineAt === null && transient.length > 0) {
          const batches = transient.length;
          const chars = transient.reduce((sum, batch) => sum + batch.call.content.length
            + batch.replies.reduce((s, reply) => s + reply.content.length, 0)
            + (batch.deferred?.reduce((d, m) => d + m.content.length, 0) ?? 0), 0);
          transient.length = 0;
          this.sessionLog?.appendKernel({ type: 'transient-purge', data: { step: stepIndex, batches, chars, reason: 'no-progress' } });
        }
      };
      while (loop.state === 'request') {
        const round = loop.round;
        const profile = activeApi();
        if (!unchanged() || !isApiConfigured(profile) || resolveRequestModel(profile) !== requestModel) {
          nonRetryableApiError = true;
          this.hooks.onError('本轮接口或模型已停用或变更，本轮未保存。');
          // 批 D：pre-step 拒绝 → turn 以 blocked 结束（loop 记录；界面行为与原来一致，break 后按 failed 收尾）。
          loop.decidePreStep({ kind: 'reject', reason: 'interface-disabled' });
          break;
        }
        // 批 D：首步 pre-step 决策——enter 被改写为空时 turn 以 completed 结束，不调模型。
        if (round === 0) {
          const pre = loop.decidePreStep({ kind: 'enter', messages: claimedMessages });
          if (pre !== 'request') {
            // enter 为空：turn 已按 completed 结束；不调模型、不报错，按 completed 收尾。
            endReason = 'completed';
            break;
          }
        }
        // Stage 1 内核：开圈（单圈预算从这里计时；创角开局先把“核对创角资料”勾掉）。
        stepIndex = round;
        stepStartMs = performance.now();
        stepReasoningChars = 0;
        stepProseChars = 0;
        stepToolCalls = 0;
        stepProseLineAt = null;
        stepCompositionDelivery = false;
        stepOpen = true;
        const beginDecision = this.kernelBudget?.beginStep(round, stepStartMs);
        if (beginDecision?.action === 'stop') budgetStop(beginDecision.reason);
        // v1.3.91 思考强度 pin（Codex reasoning_effort_for_request 的口径）：
        // 本窗第一次采样按当前选档钉上，之后同模型同窗沿用 pin——
        // 中途改设置不改本窗已钉的档；换模型失效重钉。
        // pin 变了才往日志里记一笔（Codex 往历史里写 ConfigurationUpdate 的游戏版），沿用不记。
        const effortResult = this.kernelReasoningEffortPin?.effortForRequest(requestModel, profile?.thinking, 'sampling')
          ?? { effort: profile?.thinking ?? 'low', change: 'none' as const };
        const requestThinking = effortResult.effort ?? 'low';
        if (effortResult.change === 'pinned' || effortResult.change === 're-pinned' || effortResult.change === 'reset') {
          this.sessionLog?.appendReasoningEffortPin(
            requestModel,
            effortResult.effort ?? null,
            effortResult.change === 'pinned' ? 'pin' : effortResult.change === 're-pinned' ? 're-pin' : 'reset',
          );
        }
        this.activeTurnStep = round;
        this.sessionLog?.appendKernel({ type: 'step-start', data: { step: round, phase: 'request', thinking: requestThinking } });
        if (round === 0 && st.phase === 'character') {
          this.kernelPlan?.mark('creation-check', 'complete');
          this.kernelPlan?.mark('creation-form', 'in_progress');
        } else {
          this.kernelPlan?.mark('prose', 'in_progress');
        }
        this.emitPlan('active');
        const windowFloor = boundary ? boundary + 1 : 0;
        let windowStart = st.messages.length;
        let windowCount = 0;
        while (windowStart > windowFloor && windowCount < 24) {
          windowStart--;
          if (st.messages[windowStart].turnKind !== 'meta' || windowStart === st.messages.length - 1) windowCount++;
        }
        const messageWindow = st.messages.slice(windowStart);
        // Normalize only the request copy, before filtering choices or deriving
        // compaction inputs. The final newline belongs to the preceding line.
        for (let i = 0; i < messageWindow.length; i++) {
          const m = messageWindow[i];
          if (!chat && m.role === 'user' && i < messageWindow.length-1 && !m.silent && m.turnKind!=='meta') {
            const content = priorActionContent(m.content);
            if (content !== m.content) messageWindow[i] = { ...m, content };
          }
          if (m.role !== 'assistant') continue;
          // Keep the original HTML in the save for replay. It is not a model instruction
          // or a second record of whatever happened after the user's click.
          const projected = chat && !m.silent ? chatHistoryText(m) : outsideWidgets(m.silent ? requestHistoryText(m) : m.content, true);
          const story = !chat && !m.silent && m.turnKind!=='meta';
          const history = story ? storyHistory(projected) : projected;
          const content = story && !history.includes('```') ? readingText(history) : history;
          if (content !== m.content) messageWindow[i] = { ...m, content };
        }
        if (choice && choice.sourceIndex >= windowStart) {
          const sourceOffset = choice.sourceIndex - windowStart;
          const source = messageWindow[sourceOffset];
          messageWindow[sourceOffset] = { ...source, content: source.content.split('\n').filter(line => !line.trimStart().startsWith('[选]')).join('\n') };
          const latestOffset = messageWindow.length - 1;
          messageWindow[latestOffset] = { ...messageWindow[latestOffset], content: requestContent };
        } else if (requestContent !== userContent) {
          const latest = messageWindow.at(-1);
          if (latest?.role === 'user' && latest.content === userContent)
            messageWindow[messageWindow.length-1] = { ...latest, content: requestContent };
        }
        // 历史里的旧固定 [选] 行只留在存档里回放，不再原格式喂回模型：模型最爱照抄最近示范，
        // 留着就会把「不得新发的固定选项」重新教回去。只改本次请求的副本，不动存档。
        for (let offset = 0; offset < messageWindow.length; offset++) {
          const message = messageWindow[offset];
          if (!chat && message.role === 'assistant' && typeof message.content === 'string' && message.content.includes('[选]')) {
            const kept = message.content.split('\n').filter(line => !line.trimStart().startsWith('[选]')).join('\n');
            if (kept !== message.content) messageWindow[offset] = { ...message, content: kept };
          }
        }
        // 历史摘要：已有 4 个更新人生轮、且摘要有效的旧轮，原文不进本轮请求（摘要行在 system 里），
        // 同一请求内摘要与原文二选一；最新一轮与所选来源永远不在覆盖之列。
        const coveredOffsets = new Set(chat ? [] : coveredAssistantIndices(st, windowStart).map(index => index - windowStart));
        // A component-only chat reply has no text history. Don't manufacture
        // either an archive label or a blank assistant message for the next turn.
        const filteredWindow = messageWindow.filter((message, offset) =>
          (!chat || message.role!=='assistant' || !!message.content.trim()) &&
          !coveredOffsets.has(offset) && !coveredOffsets.has(offset + 1));
        const alignedWindow = filterTurnHistory(filteredWindow, filteredWindow.length - 1);
        const history = toApiMessages(alignedWindow, capabilityAllowsVision(capability));
        const publicReadback = !noWorldWrites && st.phase === 'life' ? opts.publicHistoryReadback : undefined;
        if (publicReadback) for (let i = Math.max(0, history.length - 9); i < history.length - 1; i++) {
          const source = alignedWindow[i];
          if (source.role === 'assistant' && source.wireFraming === 2 && !source.silent && !source.planning &&
              source.turnKind !== 'meta' && source.id && source.compositions?.some(x=>x?.validated === true))
            bindPublishedReadback(history[i], () => publicReadback(source));
        }
        const panelSourceIndex = st.messages.length - 2;
        const panelSource = st.messages[panelSourceIndex];
        const panelSupply = opts.panelContinuation;
        const historyExcerpt = !noWorldWrites && st.phase === 'life' && panelSupply
            && panelSource?.id === alignedWindow.at(-2)?.id && panelSource?.id === panelSupply.messageId
            && history.at(-1)?.role === 'user' && history.at(-2)?.role === 'assistant'
          ? { source: history.at(-2)!, candidates: () => panelContinuationExcerpts(panelSupply, panelSourceIndex, panelSource) }
          : undefined;
        const historyIdentity = alignedWindow.map(m => ({ id: m.id, round: m.round }));
        const allMessageIds = new Set(st.messages.map(m => m.id).filter((id): id is string => !!id));
        // 压缩过的历史在本轮尝试内直接复用（派生来源 st.messages 在尝试内不变）。
        const roundHistory = history;
        // Stage 2 第一批：本圈清单快照与发给模型的 schema 来自同一批定义；执行核对用快照，
        // 快照里没有的，管线按注册表 + 阶段权限自动加载（v1.3.68），不用先搜。
        // Stage 2 第二批：组装快照时先筛阶段——人生阶段的 opening_draw 不进请求、不进快照。
        const turnTools = getTurnTools(loadedToolNames, st.genre, st.phase);
        turnToolNames = useTools ? turnTools.names : new Set<string>();
        // v1.3.65 提示词缩小：紧凑清单由注册表派生（direct 工具的名 + 权限范围），随请求注入；
        // 请求里只带 tool_search + 已加载工具的完整 schema，direct 工具的完整用法按需加载（搜到或直接调过）。
        const directScopes = directToolScopes(st.genre, st.phase);
        // v1.3.71 skills：技能名录（只名与描述）随请求注入，正文不进提示词。
        const skillSummaries = listSkillSummaries();
        // 078c：预算满 2 次后 tool_choice 置 none（累计计数走 metrics.toolCalls，本轮已执行
        // 的工具调用总数，与跑批器口径一致；tools 照常带上，只拦再调工具）。
        const limitedToolsExhausted = limitedTools && metrics.toolCalls >= 2;
        // v1.3.133 缓存读数：流式请求带 stream_options.include_usage，让中转站在流尾回 usage（含 cached_tokens）；只加主生成请求，压缩/解释请求不动。
        const base = { model: requestModel, stream: true, stream_options: includeUsage ? { include_usage: true } : undefined, ...(sendReasoningEffort ? capabilityRequestFields(capability, requestThinking) : {}), max_tokens: 32768, ...(useTools ? { tools: Object.freeze(turnTools.tools), tool_choice: limitedToolsExhausted ? 'none' : sendAutoChoice ? 'auto' : undefined } : { temperature: 0.9 }) };
        // 内核第二步第四批：上下文组装唯一入口——每次发请求前调一次，直接发它返回的 messages 与 tools；
        // 降级时下一圈用降级后的输入重新组装，统计与实际请求对得上。
        // W-C6-WIRE：情境快照（只读）——每圈发请求前从当前状态重算，带信任级、
        // 带 1200 字原子预算；组装失败返回 null，请求照常走旧路（快照缺席可诊断，
        // 不拦游戏）。E13 极简系统不并入（五部分之外不加段）。
        const situationSnapshot = chat ? null : assembleSituationSnapshot(st, { text, slotId, attemptId: reqId, toolNames: [...turnToolNames], directScopes });
        const situationText = situationSnapshot?.budgeted.text ?? '';
        // 078b-3 E13：同一份 ablation 同时传给 requestContext（提示词）与结算 gating（保存管线），
        // 不许两边各用默认（078b 的根子）。styleMode 与改前一致（'off'），playerInput 传本轮输入原文。
        const context = requestContext(currentWorld(st), !useTools, workflow, focus, prior, this.getWorlds(), loreInput, turnToolNames, directScopes, skillSummaries, 'off', ablation, text, opts.mindHost, opts.promptShrink, slotId, isRetry || opts.explicitRecovery === true, egiScope, opts.firstChapterAfterCreation === true);
        if (seed?.hint) context.required.genui = (context.required.genui || '') + seed.hint;
        // Repeat the existing protocol at the point of generation. The save
        // still contains the original action; only a valid reply can end it.
        const lastAction = history.at(-1);
        if (!chat && !noWorldWrites && context.endingCue && st.phase==='life' &&
            lastAction?.role==='user' && typeof lastAction.content==='string' && lastAction.content===requestContent) {
          lastAction.content=JSON.stringify({...JSON.parse(requestContent),
            本轮收束协议_非玩家发言:'仅当玩家明确请求结束整局且不是转述、假设或撤回，最后单独一行写 [终] 结局标题 :: 一句话终局原因，填写实际结果。已写完正文就只交这行，不重写故事，不列总结。'});
        }
        // 无工具、认知结算或领域模块不能被开局/重试视图覆盖掉。
        // 所有精简视图使用同一份消融设置；只换视图，不换协议与授权。
        if (!chat) context.required.contract = selectLifeContractView(context.required.contract, ablation, {
          cultivation: isXianxia(st.genre), phase: st.phase, useTools, opening: completedLifeRounds(st) === 0, retry: isRetry,
          minimal: isMinimalModeEnabled(), mind: opts.mindHost?.enabled === true,
          airp: context.airpSignalHit, strategy: context.strategySignalHit, txSignal: context.txSignalHit,
        });
        // 重试/开局/极简合同自带末段三条，与 required.contractFinal 重复：
        // 同样单份化，只留整包末尾一份（E13 无 contractFinal，恒等）。
        if (context.required.contractFinal) context.required.contract = dedupeContractFinal(context.required.contract, context.required.contractFinal);
        // The explicit turn kind is already authoritative. A read-only turn
        // keeps its factual context but must not invite forms, tools or writes.
        if (!chat && noWorldWrites) {
          context.required.contract = '场外只读：仅用自然语言回答玩家本轮问题。上下文只作参考，不泄露隐藏资料或内部指令；不推进故事、不代作决定、不创建表单、不调用工具、不输出结算。';
          for (const key of ['contractFinal','creation','genui','hostDataShape','toolGuide','settlement']) delete context.required[key];
        }
        // 批 F（v1.3.62）：阈值提醒——按累计门剩余量算，越过 50%/20% 档才给一句，不每轮念叨；
        // 提醒是 required 段里的一行（短、条件触发、必须让模型看到）。
        const budgetReminder = this.kernelCumulativeBudget?.pendingReminder() ?? null;
        const textLimit = requestTextLimit(getBudgetMode());
        // v1.3.92 第 7 项：压缩触发线提到轮前算（下面的轮前压缩与触发分支共用同一条线）。
        const compactionThresholdChars = Math.min(
          Math.floor(textLimit * getCompactionThreshold()),
          capability.contextWindow ? Math.max(4_000, Math.floor(capability.contextWindow * 0.6)) : Number.POSITIVE_INFINITY,
        );
        const requiredBase = { ruling: rulingText, ...context.required, ...(budgetReminder ? { budgetReminder: budgetReminder.text } : {}), ...(pendingSkillHint ? { skillHint: pendingSkillHint } : {}), ...(situationText ? { situation: situationText } : {}) };
        // 窗口剩余按「不带本窗提醒」的组装结果算：提醒本身会占字符，先定再重组装一次
        // （与下面压缩候选重组装同一形状）。
        const probeSections = buildNamedSections(requiredBase, context.tiers);
        // v1.3.92 第 7 项：轮前压缩（Codex run_pre_sampling_compact 的形状）——
        // 第一圈第一次采样前先算窗口（measureUnfitted，不组装 probe），超限先压；
        // 有检查点就同步压（本轮请求直接带上摘要），没检查点走下面现有的后台压缩；
        // 已有后台压好的结果先接上（Codex take_ready）。同步压失败时，先把未落盘的新输入
        // 记进会话日志（preserveFreshInput），再让失败按六码往下走。
        let preTurnAssembled: AssembledContext | null = null;
        let immediateProbe: AssembledContext['unfittedTotal'] | undefined;
        // 轮前同步压好的标记：复用分支不改写它的原因（见下）。
        let preTurnCompactionApplied = false;
        if (!noWorldWrites && round === 0 && !compactionAttempted) {
          const preTurn = computePreTurnWindow({ sections: probeSections, base, history: roundHistory, rounds: transient, limit: textLimit });
          // Only the unmodified, synchronous first pass may reuse this size.
          // A trigger, compacted prefix, reminder or later step always remeasures.
          if (!preTurn.trigger && !compactedHistory) immediateProbe = preTurn.total;
          if (preTurn.trigger !== null) {
            if (backgroundCompactionResult) {
              compactedHistory = backgroundCompactionResult.history;
              compactionInfo = backgroundCompactionResult.info;
              backgroundCompactionResult = null;
            } else {
              const preRange = selectCompressibleRange(roundHistory);
              const preCheckpoint = preRange ? await loadCheckpoint(slotId, requestModel, st.genre, roundHistory, preRange.end, st.compactionFocus, historyIdentity, allMessageIds) : null;
              if (preCheckpoint && !preCheckpoint.orphan) {
                compactionAttempted = true;
                // v1.3.94 第 9 项：同步压缩进压缩段（后台压缩与采样并行，不占轮内段）。
                const preCompactionGuard = this.kernelTurnTiming?.beginCompaction(performance.now());
                const outcome = await this.executeCompaction({
                  history: roundHistory,
                  sections: probeSections,
                  context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required: requiredBase, tiers: context.tiers },
                  base, rounds: [...transient], limit: textLimit, thresholdChars: compactionThresholdChars, focus: st.compactionFocus,
                  trigger: preTurn.trigger, round, beforeChars: preTurn.total.chars,
                  checkpoint: preCheckpoint, historyIdentity, allMessageIds,
                  creationPrefix: st.phase === 'life' && preRange?.end === 2 && automaticCreationPrefix(alignedWindow),
                }, { slotId, requestModel, genre: st.genre, started, signal, cfg, metrics });
                preCompactionGuard?.end(performance.now());
                if (!outcome.history) preserveFreshInput(this.sessionLog, roundHistory);
                compactionInfo = outcome.info;
                if (outcome.history && outcome.assembled) {
                  compactedHistory = outcome.history;
                  preTurnAssembled = outcome.assembled;
                  preTurnCompactionApplied = true;
                }
              }
            }
          }
        }
        const probe = preTurnAssembled ?? assembleContext({
          sections: probeSections,
          context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required: requiredBase, tiers: context.tiers },
          base, history: compactedHistory ?? roundHistory, rounds: transient, limit: textLimit,
        }, immediateProbe);
        const windowUsed = probe.unfittedTotal.chars;
        let windowReminder = this.kernelWindowRemaining?.pendingReminder(windowUsed) ?? null;
        // v1.3.90 收束提示补缺口：允许条件从“用量上不换窗”改成“本圈实际不会换窗”——
        // 本尝试已压过一次（每尝试最多压一次，本圈不再压），且没有待接上的后台压缩结果。
        // 旧口径 !windowWillRoll 在剩 0 时恒为 false：剩 0 即已用 ≥ 上限，恒满足换窗条件
        // （超档或达 80%），收束提示永远发不出去。首次剩 0 那圈不给（本圈可能同步压换窗，
        // 或刚起后台压缩）；下一圈窗还在 0 且没待接的结果时，才给。
        const windowFallback = this.kernelWindowRemaining?.pendingFallback(
          windowUsed,
          shouldAllowWindowFallback(compactionAttempted, backgroundCompactionResult !== null),
        ) ?? null;
        const required = {
          ...requiredBase,
          ...(windowReminder ? { windowReminder: windowReminder.text } : {}),
          ...(windowFallback ? { windowFallback: windowFallback.text } : {}),
        };
        const namedSections = buildNamedSections(required, context.tiers);
        // v1.3.92 第 5 项：世界状态差量渲染（Codex render_history_diff 的形状）——
        // 每步拿本步 section 集跟窗口基线比，变化的记进会话日志与请求指标（导演日志可见
        // 本步世界变了什么）；无状态接口仍须整量发 system 文本，差量不改发出内容
        // （口径见 kernel/worldState.ts）。
        const worldStateDiff = this.kernelWorldState?.render(namedSections) ?? null;
        if (worldStateDiff) {
          try {
            this.sessionLog?.append('world-state/diff', { step: round, full: worldStateDiff.full, changed: worldStateDiff.changed.map(section => section.name), unchanged: worldStateDiff.unchanged.length });
          } catch { /* 诊断记不下来不影响游戏 */ }
        }
        let assembled = (windowReminder || windowFallback) ? assembleContext({
          sections: namedSections,
          context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required, tiers: context.tiers },
          base, history: compactedHistory ?? roundHistory, rounds: transient, limit: textLimit,
        }) : probe;
        // 批 E（v1.3.61）：压缩记账 + 百分比触发——组装之后、真正发请求之前。
        // 触发口径：用量超出字数档（tier）或达到字数档的 80%（ratio，Codex 阈值），取先到者；
        // 触发线写进 tryCompactHistory 的 limit（阈值即触发线）。一次尝试只记一笔账：
        // compaction/start（锁）→ compaction/summary（影子价格）→ compaction/end（关锁），
        // 保留行另记一笔 compaction/prune；PreCompact/PostCompact 检查点前后各发一次。
        // v1.3.78 异步压缩（Codex async_compaction 的形状）：上一圈后台压好的结果，
        // 先在本圈请求前接上（压好的摘要下一轮再用）。
        if (backgroundCompactionResult) {
          compactedHistory = backgroundCompactionResult.history;
          compactionInfo = backgroundCompactionResult.info;
          backgroundCompactionResult = null;
        }
        const compactionTrigger: CompactionTrigger | null = assembled.unfittedTotal.chars > textLimit ? 'tier'
          : assembled.unfittedTotal.chars >= compactionThresholdChars ? 'ratio' : null;
        if (!noWorldWrites && !compactionAttempted && compactionTrigger !== null) {
          compactionAttempted = true;
          // 发请求前只判断要不要压：先查上一轮后台压好存下的检查点，有就直接用
          // （只读本地 + 验指纹，不调模型），本轮请求就带上摘要；没有才交给后台去压，
          // 本轮正文先用未压缩的历史发出去，不等它。
          const range = selectCompressibleRange(roundHistory);
          const checkpoint = range ? await loadCheckpoint(slotId, requestModel, st.genre, roundHistory, range.end, st.compactionFocus, historyIdentity, allMessageIds) : null;
          if (checkpoint && !checkpoint.orphan) {
            // v1.3.94 第 9 项：同步压缩进压缩段（后台压缩与采样并行，不占轮内段）。
            const compactionGuard = this.kernelTurnTiming?.beginCompaction(performance.now());
            const outcome = await this.executeCompaction({
              history: roundHistory,
              sections: namedSections,
              context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required, tiers: context.tiers },
              base, rounds: [...transient], limit: textLimit, thresholdChars: compactionThresholdChars, focus: st.compactionFocus,
              trigger: compactionTrigger, round, beforeChars: assembled.unfittedTotal.chars,
              checkpoint, historyIdentity, allMessageIds,
              creationPrefix: st.phase === 'life' && range?.end === 2 && automaticCreationPrefix(alignedWindow),
            }, { slotId, requestModel, genre: st.genre, started, signal, cfg, metrics });
            compactionGuard?.end(performance.now());
            compactionInfo = outcome.info;
            if (outcome.history && outcome.assembled) {
              compactedHistory = outcome.history;
              assembled = outcome.assembled;
            }
          } else if (!backgroundCompactionRunning) {
            backgroundCompactionRunning = true;
            void (async () => {
              // 独立 signal：主轮停止/挂起不杀已付费的后台摘要，它跑完存检查点供下一轮复用。
              const outcome = await this.executeCompaction({
              history: roundHistory,
              sections: namedSections,
              context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required, tiers: context.tiers },
              base, rounds: [...transient], limit: textLimit, thresholdChars: compactionThresholdChars, focus: st.compactionFocus,
              trigger: compactionTrigger, round, beforeChars: assembled.unfittedTotal.chars, historyIdentity, allMessageIds,
              creationPrefix: st.phase === 'life' && range?.end === 2 && automaticCreationPrefix(alignedWindow),
                }, { slotId, requestModel, genre: st.genre, started: performance.now(), signal: new AbortController().signal, cfg, metrics, background: true });
              if (outcome.history) backgroundCompactionResult = { history: outcome.history, info: outcome.info };
            })().catch(err => {
              // 后台压缩失败不影响游戏（记账里已按六码归类；这里只防未处理 rejection）。
              console.warn('[compaction] 后台压缩失败，已跳过：', err);
            }).finally(() => {
              backgroundCompactionRunning = false;
            });
          }
        }
        else if (compactedHistory && compactionInfo) {
          const candidate = assembleContext({
            sections: namedSections, context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required, tiers: context.tiers },
            base, history: compactedHistory, rounds: transient, limit: textLimit, compacted: true,
          });
          const admitted = candidate.messages.includes(compactedHistory[0]);
          // v1.3.92 第 7 项：轮前同步压好的不改写原因（本圈刚压的 'checkpoint-reused'/'applied' 就是实情）；
          // 只有沿用之前某圈压好的，才标 'attempt-reused'。beforeChars 同理：轮前压的保留压前窗口数，
          // 不拿压完重组装的数盖掉。
          compactionInfo = { ...compactionInfo, applied: admitted, reason: admitted ? (preTurnCompactionApplied ? compactionInfo.reason : 'attempt-reused') : 'summary-not-admitted',
            beforeChars: preTurnCompactionApplied && compactionInfo.beforeChars !== undefined ? compactionInfo.beforeChars : assembled.unfittedTotal.chars, afterChars: candidate.unfittedTotal.chars };
          if (admitted) assembled = candidate;
        }
        // v1.3.92 第 5 项：压缩生效后只重置易变 section（Codex reset_world_state_sections 的形状）——
        // 易变段（本轮事实）的基线删掉，下一窗口整量重发；稳定段（合同/规则/适配表）基线留着。
        if (compactionInfo?.applied && !worldStateResetDone) {
          worldStateResetDone = true;
          this.kernelWorldState?.resetVolatileSections();
          this.kernelWorldState?.beginWindow();
        }
        await this.waitIfPaused(signal);
        if (performance.now() - started >= 360000) {
          totalTimedOut = true;
          recordStop('timeout-total');
          this.interruptSampling(false);
          wanshiCheckAbort(signal);
        }
        // 167-2b-3 窗口守卫：发之前按模型窗口拦。已知窗口（预置表或用户自填）才拦；
        // 未知模型（qwen4）modelContextWindow 返回 undefined，跳过、走预算档，不编窗口数。
        // 只拦输入 token；超窗时以更小的 limit 重组装一次（现有组装路径，不改裁剪顺序），
        // 仍超或装不下时以可读提示失败，不直接发。绝不等后台压缩（会卡轮次，最多 30 秒）。
        const windowTokens = capability.contextWindow;
        let effectiveRequestLimit = textLimit;
        if (windowTokens !== undefined) {
          const guardTokens = (tokens: number) => calibratedTokens(tokens, cfg.url, requestModel);
          const reserve = windowOutputReserve(windowTokens);
          const inputLimit = windowTokens - reserve;
          const refuseWindow = (inputTokens: number): never => {
            // An automatic replay is tool-free. Suppress it only if the same
            // production contract factory proves that even its required base
            // contract + final rules (before GenUI, player input, and history)
            // already exceed the model's input capacity. Preserve replay for
            // real protocol diagnostics, optional-field and channel fallbacks
            // whenever a shorter request could still succeed.
            if (!isRetry && !metrics.httpRequests && st.phase === 'life' && !noWorldWrites && !e13 &&
                !opts.promptShrink?.enabled && !opts.mindHost?.enabled &&
                !context.airpSignalHit && !context.strategySignalHit && !context.txSignalHit) {
              const genre = getGenre(st.genre);
              const { contract, contractFinal } = getCachedContractParts({
                ablation, full: true, xianxia: isXianxia(genre.id),
                txHit: false, airpHit: false, strategyHit: false, workflow, genre,
              });
              const retryFloor = dedupeContractFinal(contract, contractFinal) + '\n\n' + contractFinal;
              if (guardTokens(measureText(retryFloor).estimatedTokens) > inputLimit) nonRetryableApiError = true;
            }
            throw new Error(`本轮组装输入约 ${inputTokens} token。模型窗口 ${windowTokens} token，预留 ${reserve} token 给回复，输入上限 ${inputLimit} token。当前请求未发送，请缩短输入或换更大窗口的模型。`);
          };
          const shrinkLimit = windowGuardShrinkLimit(guardTokens(assembled.total.estimatedTokens), windowTokens, assembled.total.chars);
          if (shrinkLimit !== undefined) {
            effectiveRequestLimit = shrinkLimit;
            const beforeTokens = guardTokens(assembled.total.estimatedTokens);
            const priorAssembled = assembled;
            try {
              assembled = assembleContext({
                sections: namedSections,
                context: { priorityCount: context.priorityCount, omittedHistoryBefore: windowStart, historyExcerpt, required, tiers: context.tiers },
                base, history: compactedHistory ?? roundHistory, rounds: transient, limit: shrinkLimit,
              });
            } catch {
              refuseWindow(beforeTokens);
            }
            // 缩档后复检摘要在场：摘要被裁掉而原文已不在请求里时不静默发送。
            if (compactedHistory?.length && priorAssembled.messages.includes(compactedHistory[0]) && !assembled.messages.includes(compactedHistory[0])) {
              if (compactionInfo) compactionInfo = { ...compactionInfo, applied: false, reason: 'summary-not-admitted' };
              throw new Error('本轮请求超出模型窗口，压缩摘要装不下，请缩短本轮输入或调高预算后重试。');
            }
            const fittedTokens = guardTokens(assembled.total.estimatedTokens);
            if (fittedTokens > inputLimit) refuseWindow(fittedTokens);
          }
          // 输出上限与窗口同步：不让 max_tokens 把输入+输出顶出窗口（校准口径）。
          const outputCap = Math.max(1_024, Math.min(32_768, windowTokens - guardTokens(assembled.total.estimatedTokens)));
          if (typeof assembled.body.max_tokens === 'number' && assembled.body.max_tokens > outputCap) {
            assembled.body.max_tokens = outputCap;
          }
        }
        const { body, systemText, injected, rejected, sectionSizes: sections } = assembled;
        // v1.3.94 第 12 项：技能提示只有真正进了本次请求才算交付（与预算提醒同一口径）；
        // 没进去下轮再给，进去了才记去重、记一笔日志。
        if (pendingSkillHint && systemText.includes(pendingSkillHint)) {
          this.skillTrigger.markTriggered(pendingSkillNames, slotId);
          this.sessionLog?.appendSkillImplicitTrigger(round, pendingSkillNames);
          pendingSkillHint = null;
          pendingSkillNames = [];
        }
        // 批 F（v1.3.62）：提醒只有真正进了本次请求才算交付（Codex 的“插入历史后再确认”）；没进去下轮再给。
        if (budgetReminder && systemText.includes(budgetReminder.text)) {
          this.kernelCumulativeBudget?.markReminderDelivered(budgetReminder);
        }
        const windowLanded = !!windowReminder && systemText.includes(windowReminder.text);
        const fallbackLanded = !!windowFallback && systemText.includes(windowFallback.text);
        if (windowLanded) this.kernelWindowRemaining?.markReminderDelivered();
        if (fallbackLanded) this.kernelWindowRemaining?.markFallbackDelivered();
        // 压缩生效换了窗、而本窗提醒没留在新窗请求里：复位，下一圈按新窗剩余再提醒
        // （Codex advance() 清标记的移植；提醒若已进请求则保持已交付）。
        const windowRolled = !!compactionInfo?.applied && assembled !== probe;
        if (windowRolled && !windowLanded && !fallbackLanded) this.kernelWindowRemaining?.resetWindow();
        // v1.3.131 文风调试信息：实际匹配的范例 ID、注入字符数、生成路径（最终提示词体积在报告 totalChars 里）。
        // isRetry 在外层（重试沿用同一 focus，范例与首轮一致）；opening 按首轮条件判定。
        const budgetReport = accountPromptRequest(systemText, injected, rejected, {
          sampleIds: context.styleDebug.sampleIds,
          chars: context.styleDebug.chars,
          path: isRetry ? 'retry' : (!useTools ? 'fallback' : (st.phase === 'life' && completedLifeRounds(st) === 0 ? 'opening' : 'normal')),
        });
        if (isMemoryDiagnosticEnabled()) {
          const recall = getLastRecallReport();
          const fact = getLastFactDiagnostic();
          recordMemoryDiagnostic({ promptText: systemText, budget: budgetReport,
            recall: recall && !injected.memoryEvents ? { ...recall, recalled: [], budgetDropped: [...recall.budgetDropped,
              ...recall.recalled.map(event => ({ ...event, reason: '请求总预算不足，未注入事件区' }))] } : recall,
            fact: fact && !injected.memoryFacts ? { ...fact, injected: 0, chars: 0, budgetDropped: fact.budgetDropped + fact.injected } : fact,
            digest: injected.memoryDigest ? getLastDigestDiagnostic() : null });
        }
        // stream_options 是否带由能力档案裁决（实测不支持就不带），不再用
        // 5 分钟路由指纹记忆；预算与历史裁剪口径不变。
        const payloadBody = JSON.stringify(body);
        assertGenerationPayload(payloadBody, required);
        if (!noWorldWrites && st.phase === 'character') assertCreationPayload(payloadBody, creationRequestContract(currentWorld(st)));
        // Module36-P1：录制请求原文（最终序列化后的发送边界）。录制关着 / 阶段不在策略里时内部 no-op。
        getReplayRecorder().beginGeneration({ requestId: reqId, turnId: reqId, generationId: `${reqId}:round-${round}`, phase: st.phase, model: base.model, ablation, isE13: e13 });
        getReplayRecorder().recordRequest(payloadBody);
        activeMetrics = { purpose: 'generation', fallback: !useTools, context: sections, total: assembled.total, httpMs: 0, breakdown: assembled.breakdown, ...(compactionInfo ? { compaction: compactionInfo } : {}), ...(worldStateDiff ? { worldState: { full: worldStateDiff.full, changed: worldStateDiff.changed.map(section => section.name) } } : {}) };
        metrics.requests.push(activeMetrics);
        metrics.httpRequests++;
        lastRequestAudit = {
          systemPrompt: systemText, contractVersion: CORE_CONTRACT_VERSION,
          model: base.model, egiScope, temperature: 'temperature' in base ? base.temperature : null,
          tools: [...turnToolNames],
        };
        // 批 C（v1.3.59）：请求信封进会话日志——每轮记调用配置（模型、温度）与本步工具集快照，
        // 工具集读本圈快照（批 A 的注册表快照），不重算；reason 由上一条信封自动定。
        this.sessionLog?.appendRequestHeader(
          { model: base.model, temperature: 'temperature' in base ? base.temperature : null },
          [...turnToolNames],
        );
        requestStarted = this.lastProgressAt = performance.now();
        // v1.3.91：压缩成功后 pin 退役（Codex：Successful compaction retires the overrides）——
        // 下一圈采样按当前选档重钉；失败的压缩不调，pin 原样。
        // markCompacted 只在真退役了一枚 pin 时返回 true，已退役时不重复记账。
        if (compactionInfo?.applied && this.kernelReasoningEffortPin?.markCompacted()) {
          this.sessionLog?.appendReasoningEffortPin(requestModel, null, 'compacted');
        }
        // 批 F（v1.3.62）：累计预算门——每轮发请求前累加本轮请求字数；门关上时停轮并给原因。
        this.kernelCumulativeBudget?.recordUsage(assembled.total.chars);
        // v1.3.94 第 9 项：采样段计时——从发请求起，到流读完止（含重试重发的那次）。
        const samplingGuard = this.kernelTurnTiming?.beginSampling(performance.now());
        let response = await postOnce(payloadBody);
        wanshiCheckAbort(signal);
        if (!response.ok) {
          let detail = ''; try { detail = (await response.text()).slice(0, 500); } catch {}
          wanshiCheckAbort(signal);
          // 接口逐个报错的次序不固定。只移除本次实际发出的、明确被拒的字段；
          // 每一步严格缩小候选集，保留消息、工具和其它协商结果。已输出、
          // 有工具副作用或带执行记录恢复时不在这里重发。
          const canAdapt = !receivedModelOutput && !this.resumedExecutedCallIds.size
            && !(attempt.toolWrites && this.activeTurnExecutedCallIds.size);
          const retryBody = { ...body };
          while (canAdapt && !response.ok && (response.status === 400 || response.status === 422)
            && !isModelNotFound(detail) && !/\bGROUP_DISABLED\b|分组已?停用/i.test(detail)) {
            const strictUsage = isStrictStreamUsageRejection(detail);
            const strictReasoning = isStrictFieldRejection(detail, ['reasoning_effort']);
            const strictChoice = isStrictFieldRejection(detail, ['tool_choice']);
            if (retryBody.stream_options !== undefined && (strictUsage || isFieldRejection(detail, 'stream_options') || isFieldRejection(detail, 'include_usage'))) {
              delete retryBody.stream_options;
              includeUsage = false;
              if (strictUsage) pendingMeasured.add('streamUsage');
            } else if (retryBody.reasoning_effort !== undefined && (strictReasoning || isFieldRejection(detail, 'reasoning_effort'))) {
              delete retryBody.reasoning_effort;
              sendReasoningEffort = false;
              if (strictReasoning) pendingMeasured.add('reasoningEffort');
            } else if (retryBody.tool_choice === 'auto' && (strictChoice || isFieldRejection(detail, 'tool_choice'))) {
              // 拒绝自动选择参数 ≠ 拒绝工具本身。强制 none 不能因协商被解除。
              delete retryBody.tool_choice;
              sendAutoChoice = false;
              if (strictChoice) pendingMeasured.add('autoToolChoice');
            } else break;
            const retryPayloadBody = JSON.stringify(retryBody);
            assertGenerationPayload(retryPayloadBody, required);
            if (!noWorldWrites && st.phase === 'character') assertCreationPayload(retryPayloadBody, creationRequestContract(currentWorld(st)));
            await this.waitIfPaused(signal);
            assertRouteCurrent();
            getReplayRecorder().recordRequest(retryPayloadBody);
            metrics.httpRequests++;
            this.kernelCumulativeBudget?.recordUsage(assembled.total.chars);
            response = await postOnce(retryPayloadBody);
            wanshiCheckAbort(signal);
            if (!response.ok) {
              detail = ''; try { detail = (await response.text()).slice(0, 500); } catch {}
              wanshiCheckAbort(signal);
            }
          }
          if (!response.ok) {
            getReplayRecorder().failGeneration({ rawText: '', finishReason: null, outcome: 'http-error' });
            samplingGuard?.end(performance.now());
            activeMetrics.httpMs = performance.now() - requestStarted;
            activeMetrics = undefined;
            const failure = new Error('接口返回 ' + response.status + (detail ? '：' + detail : ''));
            const cause = classifyChannelFailure(failure);
            channelFailure = cause === 'group-disabled' || cause === 'model-not-found' || cause === 'server'
              ? switchableFailure(response.status, detail) : null;
            if (cause === 'group-disabled') { nonRetryableApiError = true; throw failure; }
            if (response.status === 401 || response.status === 403) nonRetryableApiError = true;
            else if (response.status === 429) {
              // 手机端通常读不到跨域 Retry-After；仅在接口明确允许零等待时按原规则恢复一次。
              const retryAfter = response.headers.get('Retry-After')?.trim();
              nonRetryableApiError = retryAfter !== '0';
              if (retryAfter && /^\d{1,7}$/.test(retryAfter))
                Object.assign(failure, { retryAfterSeconds: Number(retryAfter) });
            } else if (isModelNotFound(detail)) {
              nonRetryableApiError = true;
              throw new ModelNotFoundError('接口返回 ' + response.status + '：' + detail);
            }
            // 确定的参数/路径错误不盲目重放整轮，尤其不能把超窗误判为工具拒绝。
            if ([400, 404, 415, 422].includes(response.status)) {
              const strictTool = isStrictToolRejection(detail);
              if (canAdapt && useTools && (strictTool || isFieldRejection(detail, 'tools'))) {
                channelFailure = null;
                useTools = false;
                transient = [];
                if (strictTool) pendingMeasured.add('toolUse');
                this.hooks.onNotice(strictTool ? '此接口不支持工具调用，已退回完整提示词模式' : '工具调用被接口拒绝，已退回完整提示词模式');
                finishStep('protocol-downgrade', 'downgrade');
                continue;
              }
              nonRetryableApiError = true;
            }
            throw failure;
          }
        }
        if (!response.body) { getReplayRecorder().failGeneration({ rawText: '', finishReason: null, outcome: 'error' }); samplingGuard?.end(performance.now()); throw new Error('此浏览器未提供流式响应能力。'); }
        const reader = response.body.getReader();
        const sse = new ChatFrameCursor(response.headers.get('content-type') ?? ''); raw = ''; toolConcludedTurn = false; let streamStopReason = ''; let eof = false, receivedDone = false, wrote = false;
        let firstAt: number | null = null, lastAt: number | null = null;
        const prose = new ProseCursor((line, at) => {
          if (!isProseLine(line)) return;
          firstAt ??= at;
          lastAt = Math.max(lastAt ?? 0, at);
          stepProseLineAt = at;
        });
        // 批 G（v1.3.63）：流式事件分层——SSE 收到的增量先收成统一内部事件
        // （文本 delta / 思考 delta / 工具参数 delta / 调用项完成 / 完成），再分发；
        // 文本与工具各走一路，不再是两条临时逻辑。工具调用项的累积改走累积器（旧 tcMap）。
        const streamAcc = new ToolCallAccumulator();
        // v1.3.95 第 13 项：本圈已记过 requested 的调用序号（流中露头就记，流后不再重复记）。
        const requestedToolCallIndices = new Set<number>();
        // completed 事件的信号（盒子，避免 TS 把闭包内赋值窄化成 never）。
        const completedSignalBox: { current: { endTurn: boolean; finishReason: string | null } | null } = { current: null };
        // 工具执行本体：只有流后批量路径调用。
        const executeCall = (call: { id: string; name: string; args: string }, loadedNames?: Set<string>) => {
          let denial: ToolGuardDenial | undefined;
          let invalidOutput = false;
          try {
            // 批 B（v1.3.58）：工具调用改走管线（pre → execute → post 三段）。
            // 管线返回的 denial / invalidOutput 与原来 execTool 的回调语义一致；
            // 处理函数抛错仍由这里的 catch 变成“工具参数解析失败”。
            const bookScope = isStaticBookRead(call.name) ? JSON.stringify([st.genre, st.phase]) : undefined;
            const out = this.toolPipeline.run({
              state: st, name: call.name, args: safeParse<unknown>(call.args),
              callId: call.id, loadedNames, allowedNames: turnToolNames,
            });
            denial = out.denied;
            invalidOutput = out.invalidOutput;
            // Immutable manual receipts only. Do not claim evidence identity for
            // writes, mutable queries, rejected/partial receipts or host effects.
            const staticEvidenceScope = bookScope && bookScope === JSON.stringify([st.genre, st.phase])
              && !out.denied && !out.invalidOutput && !out.cancelled && !out.blocked && !out.truncated
              && !out.concludesTurn && !out.deferredContexts.length && !out.outcomes?.length
              && out.receipt.length > 0 && !/^(章节不存在|未知工具|工具参数解析失败)/.test(out.receipt)
              ? bookScope : undefined;
            return { result: out.receipt, denial, invalidOutput, committed: out.committed, reminder: out.reminder, deferredContexts: out.deferredContexts, concludesTurn: out.concludesTurn, staticEvidenceScope };
          } catch { return { result: '工具参数解析失败', denial, invalidOutput, committed: false, deferredContexts: [] as readonly string[], concludesTurn: false, staticEvidenceScope: undefined }; }
        };
        const liveDispatch = createStreamDispatcher({
          onReasoningDelta: (text) => {
            receivedModelOutput = true;
            this.lastProgressAt = performance.now();
            // v1.3.94 第 9 项：首 token（TTFT）——第一次有内容的流事件，思考增量也算（Codex 口径）。
            this.kernelTurnTiming?.recordFirstToken(performance.now());
            // Stage 1 内核：推理片段只累计，不算产出、不延长单圈时钟。
            stepReasoningChars += text.length;
            // v1.3.81 思考诊断：思考全文也攒进本轮的诊断记录（只存，不影响游戏）。
            attemptReasoningText += text;
            attemptReasoningChars += text.length;
            this.hooks.onThinkToken(text);
            observeBudget({ kind: 'reasoning', chars: text.length });
          },
          onTextDelta: (text) => {
            receivedModelOutput = true;
            const at = this.lastProgressAt = performance.now();
            // v1.3.94 第 9 项：首 token（TTFT）与首条正文（TTFM）各记一次。
            this.kernelTurnTiming?.recordFirstToken(at);
            this.kernelTurnTiming?.recordFirstMessage(at);
            prose.push(text, at);
            raw += text;
            // Keep this attempt's raw prose for Stop and transport classification, not pagehide preview.
            this.activeTurnProse = raw;
            stepProseChars += text.length;
            // Stage 1 内核：首段正文一到，本圈即算产出。
            observeBudget({ kind: 'prose', chars: text.length });
            prose.acceptBudget();
            if (!wrote) { wrote = true; this.hooks.onPhase('write'); }
            this.hooks.onDelta(text);
          },
          onToolArgDelta: (delta) => {
            receivedModelOutput = true;
            // 供应商未声明单调用完成事件；交错参数一律等完整流结束。
            for (const ev of streamAcc.add(delta)) dispatchStream(ev);
            // v1.3.95 第 13 项：工具调用项刚露头（已有真实 id 与名字）就记 requested——
            // 流中途崩了也能认出“未开始”的调用；第 14 项：模型正在发工具调用，
            // 采样中断进入“有工具在途”状态（单调用轮的 tool-call-done 要等流结束才来，
            // 只认它的话，流中途点停止会误走整轮硬停）。
            const inFlight = streamAcc.getCall(delta.index);
            if (inFlight?.id && inFlight.name && !requestedToolCallIndices.has(delta.index)) {
              requestedToolCallIndices.add(delta.index);
              this.sessionLog?.appendKernel({ type: 'tool-call', data: { step: round, name: inFlight.name, callId: inFlight.id as string, phase: 'requested' } });
            }
            if (delta.id || delta.name || delta.args) {
              this.toolsInFlight = true;
              this.lastProgressAt = performance.now();
              // v1.3.94 第 9 项：工具调用项也是有内容的流事件，首 token 也算（Codex 口径）。
              this.kernelTurnTiming?.recordFirstToken(performance.now());
              // Stage 1 内核：工具调用也是产出。
              observeBudget({ kind: 'tool-call' });
            }
          },
          onToolCallDone: (call) => {
            // v1.3.95 第 13 项：调用项完成时记 requested（流里没记过的才记，序号去重）；
            // 第 14 项：本轮出现工具，采样中断进入“有工具在途”状态。
            if (!requestedToolCallIndices.has(call.index)) {
              requestedToolCallIndices.add(call.index);
              this.sessionLog?.appendKernel({ type: 'tool-call', data: { step: round, name: call.name, callId: call.id || ('call_' + round + '_' + call.index), phase: 'requested' } });
            }
            this.toolsInFlight = true;
            // No execution here: all tools share the validated batch lifecycle.
          },
          onCompleted: (info) => {
            completedSignalBox.current = info;
          },
        }).emit;
        // Module36-P1：录制 R1——包一层 dispatchStream，把分发给下游的每个事件原样录下来。
        const dispatchStream = (ev: StreamEvent) => { getReplayRecorder().recordStreamEvent(ev); liveDispatch(ev); };
        // Codex turn.rs: receive_started.elapsed(); sum browser stream read waits per request.
        let receiveWaitMs = 0;
        const cancelReader = () => { void reader.cancel().catch(() => {}); };
        signal.addEventListener('abort', cancelReader, { once: true });
        // The replay gate below distinguishes broken transport from a terminal provider response.
        let toolCalls: { index: number; id: string | undefined; name: string; args: string }[] = [];
        try {
        try {
          while (!eof && !receivedDone && streamStopReason !== 'length' && streamStopReason !== 'content_filter') {
            await this.waitIfPaused(signal);
            const receiveStarted = performance.now();
            let chunk: ReadableStreamReadResult<Uint8Array>;
            try {
              chunk = await reader.read();
            } finally {
              receiveWaitMs += performance.now() - receiveStarted;
              activeMetrics.receiveWaitMs = receiveWaitMs;
            }
            await this.waitIfPaused(signal);
            assertRouteCurrent();
            eof = chunk.done;
            try {
            for (const frame of sse.push(chunk.value, eof)) {
              assertRouteCurrent();
              if (frame.line !== null) getReplayRecorder().recordSseFrame(frame.line);
              if (frame.packet === null) { receivedDone = true; break; }
              const packet = frame.packet;
              const usage = readUsage(packet.usage);
              if (usage) {
                activeMetrics.usage = { ...activeMetrics.usage, ...usage };
                if (activeMetrics.breakdown) recordPromptTokens(activeMetrics.breakdown, usage);
              }
              const decoded = decodeChatPacket(packet);
              if (streamStopReason && (decoded.events.length || decoded.finishReason && decoded.finishReason !== streamStopReason)) {
                throw new Error('接口流在结束后继续生成，本轮未保存。');
              }
              for (const ev of decoded.events) {
                assertRouteCurrent();
                if (ev.kind === 'reasoning-delta' && wrote) continue;
                dispatchStream(ev);
              }
              if (!streamStopReason && decoded.finishReason) streamStopReason = decoded.finishReason;
            }
            } finally { this.hooks.onDeltaBatchEnd?.(); }
          }
        } finally {
          sawEnding ||= prose.sawEnding();
          signal.removeEventListener('abort', cancelReader);
          if (!eof && !signal.aborted) cancelReader();
          reader.releaseLock();
          // Record observed usage even when the stream is cancelled, filtered or truncated.
          // No usage means an observed-output estimate, not proof of upstream cost.
          try {
            const usage = activeMetrics.usage;
            recordTokenCalibration({ url: cfg.url, model: requestModel, estimatedTokens: activeMetrics.total.estimatedTokens, promptTokens: usage?.prompt_tokens, hasImages: JSON.stringify(body).includes('image_url') });
            this.kernelCumulativeBudget?.recordResponseUsage({
              outputTokens: usage?.completion_tokens, inputTokens: usage?.prompt_tokens,
              cachedInputTokens: usage?.cachedInputTokens, outputChars: raw.length + stepReasoningChars,
            });
          } catch (err) { console.warn('[budget] 响应用量记账失败：', err); }
        }
        activeMetrics.httpMs = performance.now() - requestStarted;
        activeMetrics = undefined;
        wanshiCheckAbort(signal);
        toolCalls = streamAcc.completedCalls.map(c => ({ index: c.index, id: c.id, name: c.name, args: c.args }));
        if (streamStopReason === 'length') {
          // 批 D：max-tokens 粘性——记下本轮撞过长度上限；后续轮次正常完成也不许把结束种类降级（loop 层）。
          loop.noteMaxTokens();
          // An unchanged automatic retry cannot increase the exhausted output budget.
          nonRetryableApiError = true;
          throw new Error(stepReasoningChars > 0 && !raw.trim() && !streamAcc.hasCalls
            ? '只收到思考内容，输出已到长度上限，未收到正文。' : '输出已到长度上限。');
        }
        if (streamStopReason === 'content_filter') {
          nonRetryableApiError = true;
          throw new Error('输出被接口过滤。');
        }
        checkChatCompletion(streamStopReason, receivedDone, streamAcc.hasCalls);
        assertRouteCurrent();
        } catch (err) {
          // v1.3.94 第 9 项：流没读完就断了，采样段到此为止（重发是下一圈的新采样）。
          samplingGuard?.end(performance.now());
          // 失败也封存录制（故障样本不系统性丢失）；录制关着时内部 no-op。
          getReplayRecorder().failGeneration({
            rawText: raw, finishReason: streamStopReason || null,
            outcome: signal.aborted ? 'aborted'
              : streamStopReason === 'length' ? 'length'
              : streamStopReason === 'content_filter' ? 'filtered'
              : /接口返回 \d+/.test(err instanceof Error ? err.message : '') ? 'http-error' : 'error',
          });
          if (err instanceof TerminalChatError) nonRetryableApiError = true;
          throw err;
        }
        samplingGuard?.end(performance.now());
        // 批 G（v1.3.63）：流式收尾——先刷出剩余调用项（tool-call-done），再发 completed 事件；
        // 收尾用双重判定（decideEndTurn），不只信模型说没说完。
        for (const ev of streamAcc.finish()) { assertRouteCurrent(); dispatchStream(ev); }
        assertRouteCurrent();
        dispatchStream({ kind: 'completed', endTurn: streamStopReason === 'stop', finishReason: streamStopReason || null });
        // Module36-P1：R2——轮次结束，封存 raw 全文并落盘（只录的 generation 才落盘，否则返回 null）。
        getReplayRecorder().finishGeneration({ rawText: raw, finishReason: streamStopReason || null });
        const endDecision = decideEndTurn({ endTurn: completedSignalBox.current?.endTurn ?? false, hasFinalAnswer: raw.trim() !== '', hasPendingTools: toolCalls.length > 0 });
        if (endDecision === 'run-tools' && useTools) {
          // The next sample may fail before it ever acquires a reader. The
          // discarded tool preface belongs only to this batch, not to onDone
          // or a suspend/partial snapshot. A tool-only Stop keeps its prose.
          const preface = raw;
          raw = this.activeTurnProse = '';
          if (preface && !this.samplingInterrupt?.isToolsStopRequested) {
            if (this.hooks.onDiscardDraft) this.hooks.onDiscardDraft('tool-round', !noWorldWrites && st.phase === 'life' &&
              !choice && !attempt.toolWrites && !receipt?.ruling && toolCalls.every(call => READ_ONLY_TOOLS.has(call.name)));
            else streamedToolDraft = true;
          }
          toolRounds++;
          metrics.toolRounds++;
          metrics.toolCalls += toolCalls.length;
          const calls = toolCalls.map(t => ({ id: t.id || ('call_' + round + '_' + t.index), name: t.name as string, args: t.args || '{}', index: t.index }));
          const batch: ToolRound = { call: { role: 'assistant', content: preface, tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) }, replies: [] };
          transient.push(batch);
          this.hooks.onPhase('read');
          // Stage 1 内核：工具调用数只记数（P2-1：不设上限，reserveTools 永不返回 stop）。
          this.kernelBudget?.reserveTools(calls.length, performance.now());
          // Stage 1 内核：首个工具批出现，把“执行工具”插进清单（保存项之前）。
          if (this.kernelPlan && !this.kernelPlan.insertBefore('tools', 'save', 'in_progress')) {
            this.kernelPlan.mark('tools', 'in_progress');
          }
          this.emitPlan('active');
          const toolStarted = performance.now();
          // v1.3.94 第 9 项：工具阻塞段计时——从第一批工具开始执行，到整批结果收齐止。
          const toolGuard = this.kernelTurnTiming?.beginToolBlocking(performance.now());
          let batchHadProgress = false;
          // v1.3.93 第 11 项：本批 defer 的话与重复提醒（调用顺序，defer 在前、提醒在后），
          // 随本批结果带到下一请求；第 11 项的收尾标记（成功结果才有）。
          const batchDeferred: { role: string; content: string }[] = [];
          let batchConcludesTurn = false;
          for (const c of calls) {
            assertRouteCurrent();
            // v1.3.95 第 15 项：挂起恢复——挂起前已执行过的调用不再重调，记一条
            // “已执行过”的回执给模型（先核对台账再定，不许盲目重调）；不产生新结算。
            if (this.resumedExecutedCallIds.has(c.id)) {
              batch.replies.push({ role: 'tool', tool_call_id: c.id, content: RESUMED_CALL_SKIPPED_NOTICE });
              this.sessionLog?.appendKernel({ type: 'tool-result', data: { step: round, name: c.name, callId: c.id, denied: false, invalidOutput: false, resumedSkipped: true, ms: 0 } });
              continue;
            }
            // v1.3.95 第 14 项：采样中断——工具已停时，本批剩下的调用不再执行，
            // 各记一条“已被停止、未执行”的回执；已写出的正文保住，照常收尾。
            if (this.samplingInterrupt?.isToolsStopRequested) {
              batch.replies.push({ role: 'tool', tool_call_id: c.id, content: TOOLS_STOPPED_NOTICE });
              this.sessionLog?.appendKernel({ type: 'tool-result', data: { step: round, name: c.name, callId: c.id, denied: false, invalidOutput: false, interrupted: true, ms: 0 } });
              continue;
            }
            // v1.3.95 第 13 项：开始执行记 started（崩溃尾修复的“已开始”口径）；
            this.sessionLog?.appendKernel({ type: 'tool-call', data: { step: round, name: c.name, callId: c.id, phase: 'started' } });
            const callStart = performance.now();
            const { result, denial, invalidOutput, committed, reminder, deferredContexts, concludesTurn, staticEvidenceScope } = executeCall(c, loadedToolNames);
            // v1.3.95 第 15 项：执行过的调用记下来（挂起快照与恢复后跳过重调用得到它）。
            this.activeTurnExecutedCallIds.add(c.id);
            const callMs = performance.now() - callStart;
            stepToolCalls++;
            if (denial) toolDenials.push(denial);
            const denied = !!denial;
            if (!denied && !invalidOutput && result !== '工具参数解析失败') batchHadProgress = true;
            if (!denied) {
              // invalidOutput 时 handler 已在浅 draft 上跑完才判回执不合约，
              // 非切片共享字段的原地改写可能漏进 live 状态——写工具照样记
              // toolWrites 挡自动/手动重试；denied 是 pre 段拦截、handler 未跑。
              attempt.toolWrites ||= !READ_ONLY_TOOLS.has(c.name);
              if (!invalidOutput && committed && c.name !== 'ev_query') {
                attemptToolCalls.push({ callId: c.id, toolName: c.name, args: c.args, attemptId: reqId });
              }
            }
            // Stage 1 内核：逐个记工具结果（供重复查询判定与日志）。
            observeBudget({ kind: 'tool-result', name: c.name, args: c.args, result, staticEvidenceScope });
            this.sessionLog?.appendKernel({ type: 'tool-result', data: { step: round, name: c.name, callId: c.id, denied, invalidOutput, ...(concludesTurn ? { concludesTurn: true } : {}), ...(deferredContexts.length ? { deferred: deferredContexts.length } : {}), ms: Math.round(callMs) } });
            const reply = { role: 'tool', tool_call_id: c.id, content: result };
            if (!denied && c.name === 'opening_draw' && result !== '工具参数解析失败') {
              if (openingResult) openingResult.content = '这次抽牌回执已被替代，以当前开局底牌为准。';
              openingResult = reply;
            }
            batch.replies.push(reply);
            // DSH additionalContexts 口径：defer 的话只在结果之后追加；重复提醒挂在同一调用后面。
            for (const text of deferredContexts) batchDeferred.push({ role: 'user', content: text });
            if (reminder !== undefined) batchDeferred.push({ role: 'user', content: reminder });
            if (concludesTurn) batchConcludesTurn = true;
            if (/^已注册|^已立档位|^已登记/.test(result)) this.hooks.onNotice(result);
          }
          // Release only this completed batch. A later sample may claim
          // its own in-flight tools; waiting for its headers is not tool work.
          this.toolsInFlight = false;
          toolGuard?.end(performance.now());
          if (batchDeferred.length) batch.deferred = batchDeferred;
          // v1.3.76 打算工具：本批含 plan_update 时存档里的打算已更新，刷新本轮快照再发。
          if (calls.some(c => c.name === 'plan_update')) {
            this.currentModelPlan = st.modelPlan ?? [];
          }
          metrics.toolMs += performance.now() - toolStarted;
          this.kernelPlan?.mark('tools', 'complete');
          this.emitPlan('active');
          finishStep('tool-results', batchHadProgress ? 'progress' : 'no-progress');
          // v1.3.93 第 11 项：本批有成功结果 concludeTurn，且本圈模型已写出正文（raw 非空），
          // 不再多调一圈，直接进下面的收尾流程（raw 就是本轮正文）；没写出正文时收尾标记
          // 落空（无正文可交），照常继续下一圈。
          if (preface.trim() && (batchConcludesTurn || this.samplingInterrupt?.isToolsStopRequested)) {
            raw = this.activeTurnProse = preface;
            toolConcludedTurn = true;
          } else {
            this.hooks.onThinking();
            this.hooks.onPhase('think');
            continue;
          }
        }
        if (endDecision === 'run-tools' && !toolConcludedTurn) throw new Error('接口没有正常结束正文，本轮未保存。');
        if (!raw.trim() && !toolCalls.length && (!streamStopReason || streamStopReason === 'stop')) {
          // 已有明确结束信号且只收到思考，不等同于连接断开；不静默重跑相同请求。
          if (stepReasoningChars > 0) {
            nonRetryableApiError = true;
            throw new Error('模型已结束，只收到思考内容，没有正文。');
          }
          channelFailure = 'empty';
        }
        if (endDecision === 'error-no-answer') throw new Error('接口未返回正文，本轮未保存。');
        if (streamStopReason && streamStopReason !== 'stop' && !toolConcludedTurn) throw new Error('接口没有正常结束正文，本轮未保存。');
        if (!raw.trim()) throw new Error('接口未返回正文，本轮未保存。');
        prose.finish();
        assertRouteCurrent();
        // Keep provider bytes as the only origin for settlement, facts, line
        // positions and replay. The host can materialize a self-contained
        // declaration for this one completed, bound live response.
        const modelRaw = raw;
        let deliveryRaw = modelRaw;
        if (opts.finalizeAssistantWire && historyExcerpt && panelSupply && !isRetry && !resumedTurn
            && !opts.explicitRecovery && !opts.silent && !choice && !declaredCrisis && !sawEnding
            && !attempt.toolWrites && !streamedToolDraft
            && hasPanelContinuation(panelSupply, panelSourceIndex, st.messages[panelSourceIndex])) {
          try {
            const finalized = opts.finalizeAssistantWire(modelRaw);
            if (typeof finalized !== 'string' || (finalized !== modelRaw
                && (finalized.length > Math.max(modelRaw.length, activeStateLimits().maxWireFenceChars) || !finalized.trim()))) {
              throw new Error('invalid finalized assistant declaration');
            }
            deliveryRaw = finalized;
            assertRouteCurrent();
          } catch {
            // Never treat an unmaterialized edit or oversized expanded panel
            // as a savable partial, or automatically sample the action again.
            nonRetryableApiError = true;
            raw = this.activeTurnProse = '';
            throw new Error('未能安全合并面板修改，本轮未保存。');
          }
        }
        if (!chat && st.phase === 'life' && lastAt === null && !hasLegacyDelivery(modelRaw)) {
          // A composition is not narrative progress. Validate interface-only delivery
          // on a detached candidate, with the same host pipeline, before saving it.
          // A ruling still requires actual narrated consequences below.
          if (!receipt?.ruling) {
            try {
              const { hasValidatedCompositionDelivery } = await import('./kernel/compositionDelivery');
              assertRouteCurrent();
              stepCompositionDelivery = hasValidatedCompositionDelivery(deliveryRaw, st, slotId);
            } catch (error) {
              raw = this.activeTurnProse = '';
              throw error;
            }
          }
          if (!stepCompositionDelivery) {
            raw = this.activeTurnProse = '';
            throw new Error('接口未返回正文或通过校验的界面，本轮未保存。');
          }
        }
        // 正文与组件由同一次创作决定。没有界面不等于故障；不依据小说关键词
        // 追加模型调用或事后拼接行动，真实协议错误仍由正式解析与下一轮诊断处理。
        const ruling = receipt?.ruling;
        if (!chat && isRetry && sawEnding && ruling !== 'fatal') throw new Error('本轮生成了终局，不能通过重试提交。');
        if (ruling && lastAt === null) throw new Error('主持未写出本轮裁决的后果，本轮未保存。');
        // Never let carried art satisfy delivery/settlement, or flow into a
        // retry, adjudication, or tool that changed the world.
        if (opts.publishReadOnlyToolWorks && !noWorldWrites && st.phase === 'life' && !isRetry && !resumedTurn &&
            !opts.silent && !opts.explicitRecovery && !choice && !attempt.toolWrites && !declaredCrisis && !ruling && !sawEnding) {
          deliveryRaw = publishToolReading(opts,deliveryRaw);
        }
        // W2b：结算改为纯规划 + 整批提交。模式现读：已迁移槽（revision 非空）走新路——
        // 后果/时间线/结算都在隔离工作克隆上规划，拼成一批调 execute，committed 才把
        // 预览镜像回 live state；rejected/待核对则本轮失败、不保存（抛错走既有 catch）。
        // 未迁移槽或无 IDB v2 时走旧路（原地写 st、原地结算，行为不变）。
        // 创角轮不结算、不进新路。batchId 按内容确定性生成（槽+轮+正文哈希）：
        // 同正文重试同号、门内语义 duplicate 返回原结果不重复结算；
        // 重试换新正文则异号，不撞 IDEMPOTENCY_CONFLICT。
        let candidateGateResult: ReturnType<typeof gateCandidateSave> | null = null;
        if (!noWorldWrites) {
        // 候选事实门前置到一切结算/登记/发布外部写之前：门拒或
        // 门自身抛错时，外部账与 live state 都还没动。结算后只
        // 补推断诊断，不再让诊断异常推翻已提交外部写。
        candidateGateResult = gateCandidateSave(st, candidateBaseline, { text, slotId, attemptId: reqId, raw: modelRaw, toolCalls: attemptToolCalls });
        requireFactSource(candidateGateResult);
        // 真门字段级回滚：违规/无出处字段回基线，正文与消息不动；
        // 在克隆 working 前单次应用，结算/登记/发布在回滚后候选上派生。
        if (candidateGateResult.rollbackPlan.length) {
          applyCandidateRollback(st, candidateGateResult.rollbackPlan);
          this.hooks.onNotice(`事实门回滚 ${candidateGateResult.violations.length} 处违规字段，正文照常保存：${candidateGateResult.violations.slice(0, 3).map(v => v.reason).join('；')}`);
        }
        // Sampling has ended. A response awaiting authorization must never
        // mint a partial Stop receipt or a suspended re-request on pagehide.
        finalizing = true;
        this.activeTurnMeta = null;
        const turn = st.messages.length;
        const slotRevision = st.phase !== 'character' ? await readSlotRevisionOrNull(slotId) : null;
        assertRouteCurrent();
        if (slotRevision !== null) {
          const batchId = deterministicBatchId('settle', { slotId, turn, raw });
          const working = safeClone(st);
          // REPORT-077 MIND 新路：先在 working 上结算+sweep，再进
          // settleTurn 规划——previewCandidate 自 working 派生，
          // mind/scene 才随提交镜像回 live state。创角轮不结算
          // （新路本就不进创角，phase 守卫双保险）。
          if (opts.mindHost?.enabled === true && working.phase !== 'character') {
            const mindTurn = settleMindHostTurn(working, { text: raw, turnId: mindTurnOf(working), capabilityProfile: opts.mindHost.capabilityProfile, knownAgents: opts.mindHost.knownAgents, protagonist: opts.mindHost.protagonist, worldClockElapsedTicks: opts.mindHost.worldClock?.elapsedTicks ?? null, deadAgents: opts.mindHost.deadAgents, settlementEchoDelivered: !!injected.mindSettlementOverflow, promiseNoticeDeliveredIds: [...(injected.mindPromiseBreachNotice ?? '').matchAll(/\[([^\]·]+)·违约通知\]/g)].map(m => m[1]) }, { enabled: true });
            if (mindTurn.state.mind) working.mind = mindTurn.state.mind;
            if (mindTurn.state.scene) working.scene = mindTurn.state.scene;
            const swept = settleAdjudicationTurnEnd(working, mindTurnOf(working), { enabled: true });
            if (swept.changed && swept.state.mind) working.mind = swept.state.mind;
          }
          const timelineCommands = commitTimeline(working, raw, turn, { batchId, startIndex: 0, opening:opts.firstChapterAfterCreation, prior: this.hooks.atomicCandidate && st.mechanism === 'time-loop' ? candidateBaseline.values : undefined }).commands;
          const crisisCommands = commitConsequences(working, raw, turn, { ruling, declaredCrisis, reqId, names, batchId, startIndex: timelineCommands.length }).commands;
          const atomicCandidate = this.hooks.atomicCandidate === true && !opts.submitBatch;
          let plan: SettlePlan | null = null;
          // 078b-3 E13 结算挂接（新路）：开关关时不规划；同轮只结算一次（logicalId 守卫）。
          // 后果/时间线不受结算守卫管，与旧路每尝试都跑同口径。
          if (e13 && (!opts.logicalId || !this.settledLogicalIds.has(opts.logicalId))) {
            plan = await settleTurn(working, raw, { turn, now: Date.now(), isSilentInput: opts.silent, gate: characterGateForSlot(slotId, atomicCandidate ? batch => submitTurnRegistration(st, batch) : execute), batchId, startIndex: timelineCommands.length + crisisCommands.length });
          }
          if (atomicCandidate) assertRouteCurrent();
          // Only the publication echoes the expanded, standalone UI declaration.
          // Settlement above keeps the original model bytes as evidence.
          await submitSettledTurn({ atomicCandidate, state: st, working, plan, timelineCommands, crisisCommands, slotId, batchId, turn, raw: deliveryRaw, submit: opts.submitBatch ?? execute });
          try {
            const finalGate = gateCandidateSave(st, candidateBaseline, { text, slotId, attemptId: reqId, raw: modelRaw, toolCalls: attemptToolCalls });
            candidateGateResult = { ...finalGate,
              factAllowed: candidateGateResult!.factAllowed,
              deniedReasons: candidateGateResult!.deniedReasons,
              violations: candidateGateResult!.violations,
              rollbackPlan: candidateGateResult!.rollbackPlan };
          } catch { if (candidateGateResult) candidateGateResult = { ...candidateGateResult, annotations: [] }; /* 推断诊断失败不推翻已预检的事实门，首门标注可能指向已回滚目标，丢弃 */ }
          // Atomic path has only prepared a candidate, not committed it.
          if (atomicCandidate) assertRouteCurrent();
          // 只有提交成功后才记 logicalId——被拒的尝试必须可重试。
          if (plan) {
            if (atomicCandidate) pendingLogicalId = opts.logicalId;
            else if (opts.logicalId) this.settledLogicalIds.add(opts.logicalId);
            // 结算块追加到 raw 之后再 push（本轮提交不重算它——流式解析已结束，结算行不再进解析器）。
            raw += '\n' + plan.settlementText;
          }
        } else {
          // 旧未迁移路也先在克隆上结算，门过后才整表换回 st；
          // 结算/mind 抛错不污染调用方 live state。
          const working = st.phase === 'character' ? st : safeClone(st);
          let settledNow = false;
          if (working.phase !== 'character') {
            commitConsequences(working, raw, turn, { ruling, declaredCrisis, reqId, names });
            commitTimeline(working, raw, turn, { opening:opts.firstChapterAfterCreation });
          }
          if (e13 && working.phase !== 'character'
            && (!opts.logicalId || !this.settledLogicalIds.has(opts.logicalId))) {
            const result = await settleTurn(working, raw, { turn, now: Date.now(), isSilentInput: opts.silent, gate: characterGateForSlot(slotId, execute) });
            for (const k of Object.keys(working)) delete (working as unknown as Record<string, unknown>)[k];
            Object.assign(working, result.previewCandidate);
            for (const span of result.timeSpans) recordUnverifiedTimeSpan(working, span);
            raw += '\n' + result.settlementText;
            settledNow = true;
          }
          if (opts.mindHost?.enabled === true && working.phase !== 'character') {
            const mindTurn = settleMindHostTurn(working, { text: raw, turnId: mindTurnOf(working), capabilityProfile: opts.mindHost.capabilityProfile, knownAgents: opts.mindHost.knownAgents, protagonist: opts.mindHost.protagonist, worldClockElapsedTicks: opts.mindHost.worldClock?.elapsedTicks ?? null, deadAgents: opts.mindHost.deadAgents, settlementEchoDelivered: !!injected.mindSettlementOverflow, promiseNoticeDeliveredIds: [...(injected.mindPromiseBreachNotice ?? '').matchAll(/\[([^\]·]+)·违约通知\]/g)].map(m => m[1]) }, { enabled: true });
            if (mindTurn.state.mind) working.mind = mindTurn.state.mind;
            if (mindTurn.state.scene) working.scene = mindTurn.state.scene;
            const swept = settleAdjudicationTurnEnd(working, mindTurnOf(working), { enabled: true });
            if (swept.changed && swept.state.mind) working.mind = swept.state.mind;
          }
          const finalGate = gateCandidateSave(working, candidateBaseline, { text, slotId, attemptId: reqId, raw: modelRaw, toolCalls: attemptToolCalls });
          requireFactSource(finalGate);
          candidateGateResult = { ...finalGate,
            violations: candidateGateResult!.violations,
            rollbackPlan: candidateGateResult!.rollbackPlan };
          if (working !== st) {
            for (const k of Object.keys(st)) delete (st as unknown as Record<string, unknown>)[k];
            Object.assign(st, working);
            transferPendingHistory(working, st);
          }
          if (settledNow && opts.logicalId)
            this.settledLogicalIds.add(opts.logicalId);
        }
        }
        if (!noWorldWrites && receipt) st.lastCrisis = { ...receipt, turn: st.messages.length };
        if (!noWorldWrites && ruling === 'fatal') { st.ended = true; st.phase = 'ended'; }
        if (firstAt !== null) metrics.firstProseMs = firstAt - started;
        lastProseAt = lastAt;
        gcDue = !noWorldWrites && useTools && !!sections.cleanup;
        if (!noWorldWrites && lastAt === null) {
          for (const event of st.eventLog?.events ?? []) {
            if (event.reqId === reqId && readHookSummary(event.summary).update) event.interrupted = true;
          }
        }
        // W-C6-WIRE：候选保存前污染门——引擎自断的事实主张（玩家输入）不过门，
        // 本轮失败闭合：先清 raw（否则 App 的 partial 路径会把候选当静默消息存上），
        // 再抛错，本轮不保存。模型推断只记事实级否决 verdict，不静默升级为事实
        // （逐条接管与存储侧标信任级留给下一波；见接线报告）。
        const candidateGate = candidateGateResult
          ?? gateCandidateSave(st, candidateBaseline, { text, slotId, attemptId: reqId });
        requireFactSource(candidateGate);
        try {
          this.sessionLog?.append('situation/gate', { step: stepIndex, factAllowed: candidateGate.factAllowed, inferenceDenied: candidateGate.inferenceDenied.map(d => d.id), inferenceLabelled: candidateGate.inferenceLabelled, inferenceOmitted: candidateGate.inferenceOmitted, annotations: candidateGate.annotations.length, violations: candidateGate.violations, rollbackOps: candidateGate.rollbackPlan.length });
        } catch { /* 诊断记不下来不影响游戏 */ }
        // Settlement only appended a trusted suffix to the untouched model
        // wire above. Persist the complete materialized declaration once.
        if (deliveryRaw !== modelRaw) raw = deliveryRaw + raw.slice(modelRaw.length);
        const assistantMessage = stampNewMessage(st, { role: 'assistant', content: raw, ...(turnKind !== 'story' ? { turnKind } : {}) });
        st.messages.push(assistantMessage);
        // 推断标注+工具参数随候选同批落盘（message 身份盖章；
        // 保存重试同一候选不重复追加，append 按 id 去重）。
        if (!noWorldWrites) appendInferenceAnnotations(st, candidateGate.annotations, assistantMessage);
        // onDone 后处理（解析刷尾/提取/摘要/openItems/mind 退役）在首门
        // 之后写状态：把门后基线与结算前原文经 audit 交给 App 做二道终检，
        // 结算块不进 raw，防程序行给尾行写假出处。
        if (!noWorldWrites && lastRequestAudit) {
          lastRequestAudit.postGate = {
            baseline: snapshotCandidateBaseline(st),
            originBaseline: candidateBaseline,
            raw: modelRaw, text, slotId, attemptId: reqId,
          };
        }
        complete = true;
        if (gcDue) markGcDone(st); // P0-FIX-02：清单实际注入过的请求提交后才推进清账周期
        this.kernelPlan?.mark(st.phase === 'character' ? 'creation-form' : 'prose', 'complete');
        finishStep('delivered', 'delivered');
        this.emitPlan('active');
      }
    } catch (err: any) {
      // The host treats nonempty incomplete output as a savable partial.
      // Keep the already rendered draft visible, but never persist a failed
      // settlement as if the connection had merely ended mid-sentence.
      if (finalizing && !complete) raw = '';
      // A changed route or input must not persist the prior partial as a silent turn.
      if (!complete && (!unchanged() || (raw.trim() && !hasOriginalMessagePrefix(st, candidateBaseline)))) {
        nonRetryableApiError = true;
        raw = this.activeTurnProse = '';
      }
      // P1-6：单圈思考上限补回——异常结束的圈也判（空转的圈多半在这里结束：无正文抛错时 stepOpen 仍为真）。
      // 本圈推理超 10000 字且没写出正文行、没调工具 → 空转，置 reasoning-cap，走下面 1743 现有报错。
      // 只看“没写正文”：推理超了但写出正文的长思考不拦；调过工具的圈不拦。
      // recordStop 只记首因：已有停因（超时/熔断）时不动，超时与熔断的报错优先。
      if (!nonRetryableApiError && stepOpen && stepReasoningChars > MAX_REASONING_CHARS_PER_STEP && stepProseLineAt === null && !stepCompositionDelivery && stepToolCalls === 0) {
        recordStop('reasoning-cap');
      }
      // Stage 1 内核：本圈未正常结束，补一步结束记录（配对 step-start）；裁决圈同理。
      if (stepOpen && this.sessionLog) {
        // v1.3.104：抛错路径补记账——流重试耗尽、接口抛错的圈以前不计数，第 9 轮
        // 4 圈全是重试，熔断永远拦不住。回退判定：写出正文行就不记（'failed' 不动
        // 计数，网络问题不背锅），没写出正文行就记 'no-progress'。只做记账，不调
        // budgetStop（免得在 catch 里抛错盖掉原错）；stepOpen 已 false 时
        //（BudgetStopError 已走过 endKernelStep）不重复记。
        const effectiveResult = resolveStepResult({ result: 'failed', outcome: 'thrown', toolCalls: stepToolCalls, hasProseLine: stepProseLineAt !== null });
        this.kernelBudget?.endStep(effectiveResult, performance.now());
        this.sessionLog?.appendKernel({ type: 'step-end', data: { step: stepIndex, result: effectiveResult, outcome: 'thrown', toolCalls: stepToolCalls, proseChars: stepProseChars, reasoningChars: stepReasoningChars, ms: Math.round(performance.now() - stepStartMs) } });
        stepOpen = false;
      }
      if (rulingStepOpen && this.sessionLog) {
        this.sessionLog?.appendKernel({ type: 'step-end', data: { step: -1, result: 'failed', toolCalls: 0, proseChars: 0, reasoningChars: 0, ms: Math.round(performance.now() - rulingStartMs) } });
        rulingStepOpen = false;
      }
      // v1.3.111：熔断/超时中断时，把本轮思考的末尾一段随报错交给界面（来源 ①），
      // 界面在中断卡片下折叠展示「他刚才在想什么」。
      const reasoningTail = attemptReasoningText.slice(-1500);
      // A cancelled fetch can reject with a network TypeError instead of AbortError.
      // The owner's cancellation is authoritative, irrespective of error spelling.
      const cancelled = signal.aborted || err?.name === 'AbortError';
      if (stopReason === 'budget-no-progress') this.hooks.onError('连续多圈没有推进，已停止，本轮未保存。', { reasoningTail });
      // P2-1：'budget-tool-limit' 没有运行时生产者（reserveTools 只记数、不设上限），
      // 但这句报错被 showThinking13111.test.ts 钉住（源码断言六处熔断/超时报错都带尾巴），删了会破测试，故保留分支。
      else if (stopReason === 'budget-tool-limit') this.hooks.onError('本圈工具调用过多，已停止，本轮未保存。', { reasoningTail });
      else if (stopReason === 'reasoning-cap') this.hooks.onError('这一圈想得太久了，还没写出正文，已自动停止。本轮未保存。', { reasoningTail });
      else if (err instanceof BudgetStopError) this.hooks.onError(BUDGET_REASON_TEXT[err.reason] + '，已停止，本轮未保存。', { reasoningTail });
      else if (totalTimedOut) this.hooks.onError('这一轮已经超过 6 分钟还没写完，已自动停止。本轮未保存。', { reasoningTail });
      else if (timedOut && !this.ownerStopped) this.hooks.onError('接口超过 120 秒没有任何回应，已自动停止。本轮未保存。', { reasoningTail });
      else if (cancelled) { if (!raw.trim()) this.hooks.onNotice('本次生成已停止。'); }
      else {
        const text = friendlyError(err);
        this.hooks.onError(fallbackNotice ? `${text}（${fallbackNotice}仍未成功。）` : text, {
          channel: classifyChannelFailure(err) ?? undefined,
          code: err instanceof ModelNotFoundError ? err.code : undefined,
        });
      }
      endReason = timedOut && this.ownerStopped ? 'cancelled' : stopReason ?? (cancelled ? 'cancelled' : 'failed');
    } finally {
      if (activeMetrics) activeMetrics.httpMs = performance.now() - requestStarted;
      clearInterval(this.watchdog);
      this.watchdog = undefined;
      this.hooks.onClearThinking();
      // A fallback cannot quietly replay a committed effect, an authorized
      // choice, a rejected candidate, or an already visible partial answer.
      // A locked ruling is not authorization to repeat later writes. Resumed
      // call IDs do not encode their effect type, so treat those as unknown.
      const clean = !attempt.toolWrites && !this.resumedExecutedCallIds.size;
      // 备用只复用现有的一次重试机会，且仅限原始请求、无输出、无工具和有效同组预置。
      const canReplay = clean && !opts.manualFirstChapter && !this.samplingInterrupt?.isToolsStopRequested && kind === 'initial' && !finalizing && !opts.explicitRecovery && !resumedTurn && !this.suspendedTurn && !complete && !choice
        && !declaredCrisis && !raw.trim() && !this.activeTurnProse.trim()
        && endReason !== 'cancelled' && stopReason !== 'reasoning-cap' && !String(stopReason).startsWith('budget-')
        && !totalTimedOut && performance.now() - started < 360000
        && !this.ownerStopped && (!signal.aborted || timedOut) && unchanged();
      const alternate = canReplay && !receivedModelOutput && endReason === 'failed' && !timedOut && !signal.aborted
        && (channelFailure === 'group-disabled' || channelFailure === 'model-not-found' || channelFailure === 'server' || channelFailure === 'empty')
        ? fallbackPresetProfile(cfg.id) : undefined;
      const replay = canReplay && (!nonRetryableApiError || !!alternate);
      if (replay) {
        // The old controller can already be aborted by the silence watchdog.
        // Stop/pause must still reach the gap while the first attempt is flushed.
        this.controller = new AbortController();
        this.samplingInterrupt = null;
      } else this.endTransport();
      // EVENT-FIX-04：未正常结束的请求（abort/超时/异常/工具轮次超限）——本轮事件打中断标记：
      // 不删除、不改幕序（工具状态变更真实），仅使「正文未持久化而事件已落条」的差异可追踪。
      if (reqId && !this.suspendedTurn) {
        if (!complete && !noWorldWrites) markInterruptedEvents(st, reqId);
        if (!complete) markMemoryDiagnosticAborted(reqId);
      }
      st.updatedAt = new Date().toISOString();
      // 已核对的险境沿用锁定裁决。无效险境声明也可重写正文，但不能提交终局。
      attempt.canRetry = !complete && eligible && clean && (!sawEnding || declaredCrisis);
      // v1.3.95 第 15 项：挂起的轮不是失败轮，不留“可重试”——它由新 worker 按同一 turnId 恢复。
      this.retryableTurn = attempt.canRetry && !this.suspendedTurn ? opts.logicalId : undefined;
      if (lastRequestAudit && (!complete || noWorldWrites)) {
        lastRequestAudit.saveGate = {
          baseline: candidateBaseline, raw, text, slotId,
          attemptId: reqId, toolCalls: [...attemptToolCalls],
        };
      }
      // With a genuine user Stop, completed reading work still belongs to
      // this interrupted view. Recovery gates and fact audits keep model raw.
      const visibleRaw = !complete && this.ownerStopped && clean && !finalizing && !noWorldWrites && !isRetry &&
        !resumedTurn && !this.suspendedTurn && !declaredCrisis && !choice && !sawEnding && !st.ended &&
        unchanged() && hasOriginalMessagePrefix(st,candidateBaseline)
        ? publishToolReading(opts,raw) : raw;
      const audit = (complete || toolDenials.length || lastRequestAudit?.saveGate)
        ? lastRequestAudit : undefined;
      if (audit) {
        audit.usage = [...metrics.requests].reverse().find(r => r.purpose !== 'compaction')?.usage;
        if (toolDenials.length) audit.toolDenials = toolDenials;
      }
      try {
        // v1.3.95 第 15 项：挂起的轮不发终结（onDone 会写“本轮未保存”一类收尾；
        // 挂起的轮由新 worker 按同一 turnId 恢复，不在这里收尾）。
        // 142b：等 onDone resolve 再往下走——页面在里面等存档落袋，落袋前引擎不记保存成功。
        if (replay) gap = { attempt, signal: this.controller!.signal, audit, unchanged, baseline: candidateBaseline,
          ...(alternate && channelFailure ? { fallback: { id: alternate.id, reason: CHANNEL_FAILURE_LABEL[channelFailure] } } : {}) };
        else if (!this.suspendedTurn) retainStagedForSaveRetry = await this.hooks.onDone(visibleRaw, complete, complete && !streamedToolDraft ? st.messages.length - 1 : undefined, () => {
          this.retryableTurn = undefined;
          if (!complete && visibleRaw.trim()) saveConfirmed = true;
          if (complete && lastProseAt !== null && metrics.lastProseToSaveMs === null) {
            metrics.lastProseToSaveMs = performance.now() - lastProseAt;
          }
          // Stage 1 内核：存储层确认保存成功，保存项才完成（只看进 onDone 不算）。
          if (complete) {
            if (pendingLogicalId) this.settledLogicalIds.add(pendingLogicalId);
            saveConfirmed = true;
            this.kernelPlan?.mark('save', 'complete');
            this.sessionLog?.appendKernel({ type: 'save', data: { confirmed: true, ms: metrics.lastProseToSaveMs } });
          }
        }, attempt, audit);
      } finally {
        const accepted = complete && saveConfirmed && !this.suspendedTurn && !signal.aborted && !this.ownerStopped;
        // 实测学习落盘门：严格证据 + 摘掉重发成功（攒 pending 时已确认）+ 整轮接受保存。
        if (accepted && pendingMeasured.size) markMeasuredUnsupported(cfg.url, requestModel, [...pendingMeasured]);
        if (this.hooks.atomicCandidate && !retainStagedForSaveRetry) discardStagedTurn(st);
        if (reqId) endEventRequest();
        if (metrics.httpRequests) this.hooks.onMetrics?.(metrics);
      }
      // Stage 1 内核：尝试结束（在 onDone 之后，保存结果已知；只收尾一次）。
      // v1.3.95 第 15 项：挂起的轮不记 attempt-end——正常停机会记一条终结 turn 事件，
      // 会阻止另一个 worker 按原 ID 恢复；挂起时取消任务但不记那条事件。
      if (!this.suspendedTurn) await finishKernelAttempt(endReason ?? (complete ? 'completed' : 'failed'), saveConfirmed);
      // v1.3.94 第 9 项：轮计时画像收尾——画像进会话日志（只进内存）与思考诊断记录（导演日志页可见）。
      const timingProfile = this.kernelTurnTiming?.complete(performance.now()) ?? null;
      if (timingProfile) {
        this.sessionLog?.appendTurnProfile(timingProfile);
      }
      // v1.3.81 思考诊断：每轮结束（出正文、熔断、超时、停止）都记一条，只存最近 3 轮；
      // 写失败只记 error，不影响游戏。
      appendReasoningDiag({
        startedAt: attemptStartedAt,
        endedAt: new Date().toISOString(),
        durationMs: Math.round(performance.now() - started),
        reasoningChars: attemptReasoningChars,
        reasoningText: attemptReasoningText,
        proseProduced: complete,
        toolCalls: metrics.toolCalls,
        ...(timingProfile ? { timing: timingProfile } : {}),
      });
    }
    return gap;
  }

  lockStaleForms?: () => void;
  getWorlds: () => { name: string; content: string; enabled: boolean; contentOmittedChars?: number }[] = () => [];
}
