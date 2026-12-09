import { TurnLoop, type StepOutcome, type NextStep } from './kernel/loop';
import { GameInbox, type InboxInput, type InboxEvent } from './kernel/inbox';
import { loadCheckpoint, saveCheckpoint } from './kernel/adapters/summaryCheckpoint';
// 从 v59 移植：流式对话引擎（SSE、工具调用轮、暂停/继续、超时看门狗）
import { accountPromptRequest, BARE_RETRY_CONTRACT, buildNamedSections, buildUserContext, completedLifeRounds, endpoint, OPENING_CONTRACT, requestContext, withChoiceAuthorization, type Workflow } from './prompt';
import { ABLATION_DEFAULT, isE13Ablation, type AblationConfig } from './ablation';
import { settleTurn } from './settlement';
import { assembleContext, measureUnfitted, type AssembleContextInput, type AssembledContext } from './kernel/context';
import { WorldStateTracker } from './kernel/worldState';
import { computePreTurnWindow, preserveFreshInput } from './kernel/preTurnCompaction';
import { getCompactionThreshold } from './compactionSettings';
import { isMinimalModeEnabled, minimalModeContract } from './minimalMode';
import { withTransactionRules } from '../text/transactionRules';
import { COMPACTION_FAILURE_MESSAGES, COMPACTION_RETAIN_MARKER, COMPACTION_SUMMARY_PROMPT, CompactionLedger, compactionHistoryDigest, ManualCompactionError, mapCompactionFailure, measureRetainedPrice, selectCompressibleRange, tryCompactHistory, type CompactionFailureCode, type CompactionTrigger } from './kernel/compaction';
import { recordPromptTokens, type MeterBreakdown } from './kernel/meter';
import { beginEventRequest, endEventRequest, markInterruptedEvents } from './eventLog';
import { getLastRecallReport, getLastFactDiagnostic, getLastDigestDiagnostic } from './factCheck';
import { beginMemoryDiagnostic, isMemoryDiagnosticEnabled, markMemoryDiagnosticAborted, recordMemoryDiagnostic } from './memoryDiagnostic';
import { installMemoryDiagnosticConsole } from './memoryDiagnosticConsole';
import { markGcDone } from './gc';
import { isProseLine, readHookSummary } from './hookWorklist';
import { measureText, requestTextLimit, type ContextSize, type ToolRound } from './requestBudget';
import { getTurnTools, directToolScopes, createGameToolPipeline, openingDraw, identityDraw, READ_TOOL_NAMES, TOOL_SEARCH_NAME, type ToolGuardDenial } from './tools';
import { listSkillSummaries } from './kernel/skills';
import { createHookBus, type HookBus } from './kernel/hooks';
import { createStreamDispatcher, ToolCallAccumulator, decideEndTurn, type StreamEvent } from './kernel/stream';
import type { ToolPipeline } from './kernel/toolPipeline';
import { activeApi, getApis, getBudgetMode, resolveRequestModel, type ThinkingStrength } from './storage';
import { AttemptLog, describeAttemptEnd, type AttemptEventInput } from './kernel/events';
import { SessionLog } from './kernel/sessionLog';
import { kernelEventStore } from './kernel/adapters/browserEventStore';
import { AttemptBudget, BudgetStopError, BUDGET_REASON_TEXT, CumulativeBudgetGate, WindowRemainingGate, shouldAllowWindowFallback, resolveStepResult, MAX_REASONING_CHARS_PER_STEP, type BudgetConfig, type BudgetReason, type StepResultKind, type UsageDelta } from './kernel/budget';
import { ReasoningEffortPin } from './kernel/reasoningEffortPin';
import { setContextRemainingProvider } from './kernel/contextRemaining';
import { fetchWithRetry, isTransientError, MAX_RETRIES, RETRY_DELAYS_MS, sleepForRetry } from './kernel/retry';
import { appendReasoningDiag } from './kernel/adapters/reasoningDiag';
import { AttemptPlan, planItem, type ModelPlanItem, type PlanEndStatus, type PlanSnapshot } from './kernel/plan';
import { TurnTiming } from './kernel/turnTiming';
import { ImplicitSkillTrigger, renderSkillHint } from './kernel/skillTrigger';
import { SamplingInterrupt, samplingInterruptEnabled } from './kernel/samplingInterrupt';
import { buildSuspendedTurn, clearSuspendedTurn, isSuspendResumeEnabled, loadSuspendedTurn, suspendTurn, type SuspendReason, type SuspendTurnOutcome } from './kernel/turnSuspension';
import { safeParse } from './storage';
import { commitTimeline, currentWorld } from './timeline';
import { coveredAssistantIndices } from './historySummary';
import { findGenre, getGenre } from '../text/genres';
import { CORE_RULES_VERSION } from '../text/coreRules';
import { approachPrompt, commitConsequences, crisisFingerprint, crisisProtagonistNames, hasCrisisDeclaration, lockRuling, readApproach, readCrisis, rulingContext, settleCrisis, wanshiCheckAbort, type CrisisReceipt } from './crisis';
import type { ChoiceAuthorization, GameState } from '../types';

installMemoryDiagnosticConsole();

const IMG_NOTE = '请结合本条消息所附图片内容';
/** P2-4：图片窗口口径（对齐 v59 的 toApiMessages）——最近带图的 MAX_IMAGE_MESSAGES 条消息保留附图，
 * 其余旧消息的附图提示换成“原图已随对话历史省略”；每条保留的消息最多 MAX_CONTENT_PARTS 个 content part
 *（1 段文字 + 其余为图），图放不下时末尾加一段文字“其余图片已省略”，不静默丢图。 */
export const MAX_IMAGE_MESSAGES = 2;
export const MAX_CONTENT_PARTS = 5;
export const msgImgs = (m: { images?: string[]; image?: string }): string[] => Array.isArray(m.images) ? m.images : (m.image ? [m.image] : []);

export function toApiMessages(history: { role: string; content: string; images?: string[]; image?: string }[]) {
  const keep = new Set<number>();
  let n = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    if (msgImgs(history[i]).length) { if (n < MAX_IMAGE_MESSAGES) keep.add(i); n++; }
  }
  return history.map((m, i) => {
    if (m.role !== 'user') return m;
    const imgs = msgImgs(m);
    if (!imgs.length) return m;
    if (keep.has(i)) {
      // 1 段文字 + 图；图超了就给末尾的“其余图片已省略”留一个位置，总 part 数不超过上限。
      const maxImgs = MAX_CONTENT_PARTS - 1;
      const overflow = imgs.length > maxImgs;
      const shown = overflow ? imgs.slice(0, maxImgs - 1) : imgs.slice(0, maxImgs);
      const parts: ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[] = [
        { type: 'text', text: m.content },
        ...shown.map(u => ({ type: 'image_url' as const, image_url: { url: u } })),
      ];
      if (overflow) parts.push({ type: 'text', text: '其余图片已省略' });
      return { role: 'user', content: parts };
    }
    // 超出最近带图窗口的旧消息：附图提示替换为省略说明（对齐 v59 toApiMessages）
    return { role: 'user', content: String(m.content).replace(IMG_NOTE, '原图已随对话历史省略') };
  });
}

export function friendlyError(err: unknown): string {
  const msg = String((err as Error)?.message || err);
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) return '无法连接接口。请检查地址、网络及服务端 CORS 设置；浏览器直连模式需要接口允许跨域请求。';
  if (msg.includes('401') || msg.includes('403')) return '接口拒绝了请求，请核对 API Key、模型权限与接口地址。';
  if (msg.includes('404')) return '找不到接口地址，请确认 API 根地址或 chat/completions 路径。';
  if (msg.includes('429')) return '请求太频繁或额度不足，稍后再试。';
  return '接口出错：' + msg.slice(0, 160);
}

/** onError 附带的中断上下文（v1.3.111）：熔断/超时那一下模型刚在想什么的末尾一段。 */
export interface EngineErrorDetail {
  reasoningTail?: string;
}

export interface EngineHooks {
  onAttempt?(attempt: TurnAttempt): void;
  onDelta(raw: string): void;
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
  onDone(raw: string, complete: boolean, assistantIndex?: number, noteSaved?: () => void, attempt?: TurnAttempt, audit?: TurnAuditContext): void | Promise<void>;
  onDiscardDraft?(): void;
  onMetrics?(metrics: TurnMetrics): void;
  /** 内核打算清单变化（Stage 1）：界面只听它更新清单。 */
  onPlanChange?(snapshot: PlanSnapshot): void;
}

export type TurnOptions = { images?: string[]; silent?: boolean; choice?: ChoiceAuthorization; workflow?: Workflow; logicalId?: symbol; allowRetry?: boolean; slotId?: string; skipUserMessagePush?: boolean; /** 078c E11 工具预算开关：开时读工具调用满 2 次后 tool_choice 置 none；默认关。 */ limitedTools?: boolean; /** 078b-3 E13 消融配置：同一份配置同时管提示词与保存管线；不传时取 ABLATION_DEFAULT（生产默认）。 */ ablation?: AblationConfig };
export type TurnAttempt = { logicalId?: symbol; attemptId: string; canRetry: boolean; toolWrites: boolean };
const READ_ONLY_TOOLS = new Set(['read_story', 'read_plot', 'read_components', 'read_world_logic', 'read_chronicle', 'read_cleanup', 'ev_query', 'ev_conflict', 'get_context_remaining', TOOL_SEARCH_NAME]);

function hasFilteredResult(results: unknown): boolean {
  return !!results && typeof results === 'object' && Object.values(results).some(
    result => (result as { filtered?: boolean } | null)?.filtered === true,
  );
}

type Usage = { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; /** v1.3.133 缓存读数：已命中提示词缓存的输入 token（OpenAI 兼容 prompt_tokens_details.cached_tokens / Anthropic 式 cache_read_input_tokens）。 */ cachedInputTokens?: number };
export type TurnAuditContext = {
  systemPrompt: string;
  contractVersion: string;
  model: string;
  temperature: number | null;
  /** 批 C（v1.3.59）：本轮发给模型的工具集快照（读批 A 的注册表快照，不重算）。 */
  tools?: readonly string[];
  usage?: Usage;
  toolDenials?: readonly ToolGuardDenial[];
};
type CompactionInfo = { applied: boolean; replacedChars: number; reason: string; beforeChars?: number; afterChars?: number; trigger?: CompactionTrigger; failureCode?: CompactionFailureCode; retainedChars?: number; retainedUserChars?: number };
type RequestMetrics = { purpose?: 'compaction' | 'generation'; reason?: string; fallback: boolean; context: Record<string, ContextSize>; total: ContextSize; httpMs: number; receiveWaitMs?: number; usage?: Usage; breakdown?: MeterBreakdown; retries?: number; compaction?: { applied: boolean; replacedChars: number; reason: string; beforeChars?: number; afterChars?: number; trigger?: CompactionTrigger; failureCode?: CompactionFailureCode; retainedChars?: number; retainedUserChars?: number }; /** v1.3.92 第 5 项：本步世界状态差量（变化的 section 名；full 为新窗口整量渲染）。 */ worldState?: { full: boolean; changed: string[] } };
export type TurnMetrics = {
  workflow: Workflow; httpRequests: number; toolRounds: number; toolCalls: number; toolMs: number;
  /** v1.3.77 重试退避：本轮自动重发的总次数（429 / 5xx / 网络断开）。 */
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

// 方向选项关卡：只数非 input 的 [选] 行（与导演合规 options 检查同口径，不含自由输入）。
export function countDirectionOptions(raw: string): number {
  let count = 0;
  for (const line of raw.split('\n')) {
    const s = line.trim();
    if (!s.startsWith('[选]')) continue;
    const parts = s.slice(3).trim().split('::').map(part => part.trim());
    if (parts[3] !== 'input') count++;
  }
  return count;
}

// v1.3.95 第 14 项：玩家停工具后，本批剩下没执行的调用收到的回执——
// 不是执行失败，是玩家叫停；模型不许把它当成“工具坏了”去重试。
const TOOLS_STOPPED_NOTICE = '【工具已停止】玩家停止了本轮的工具调用，这次调用没有执行。已写出的正文不受影响，继续往下写；不要重调这个工具。';
// v1.3.95 第 15 项：挂起恢复后，已执行过的调用收到的回执——不重调，
// 想要它的结果先去台账/图鉴里核对，不要盲目再调一次。
const RESUMED_CALL_SKIPPED_NOTICE = '【已执行过】这次工具调用在挂起前已经执行过了，恢复后不再重复执行。如需它的结果，先核对台账/图鉴里的记录再定，不要重调。';

export class Engine {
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
  private activeTurnMeta: { turnId: string; slotId: string; inputText: string } | null = null;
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
    const prompt = COMPACTION_SUMMARY_PROMPT + (focus ? '\n\n本轮焦点：' + focus.slice(0, 500) : '') + '\n\n---\n' + texts.join('\n\n');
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
  stop() {
    if (!this.streaming) return;
    // v1.3.95 第 14 项：采样中断——本轮已有工具在途（调用项已采到或正在执行）
    // 且还没停过工具时，点停止默认只停工具：已写出的正文保住，本轮照常收尾保存。
    // 纯正文轮（没工具在途）、或已经停过工具（再点一次），走整轮硬停。
    const intr = this.samplingInterrupt;
    if (intr && intr.isRegistered && this.toolsInFlight && !intr.isToolsStopRequested) {
      intr.requestToolsStop();
      return;
    }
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
  suspendCurrentTurn(reason: SuspendReason = 'pagehide'): SuspendTurnOutcome | null {
    if (!this.streaming || !this.activeTurnMeta) return null;
    const meta = this.activeTurnMeta;
    return suspendTurn({
      flush: () => { void this.sessionLog?.flush(); void this.kernelLog?.flush(); },
      snapshot: () => buildSuspendedTurn({
        turnId: meta.turnId,
        slotId: meta.slotId,
        reason,
        inputText: meta.inputText,
        sampledProse: this.activeTurnProse,
        executedCallIds: [...this.activeTurnExecutedCallIds],
        unclaimedInputs: this.inbox.nextTurnItems.map(item => item.text),
        step: this.activeTurnStep,
      }),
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
    if (this.streaming) return undefined;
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
    if (this.streaming) return undefined;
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
    return this.runAttempt(st, text, opts, false, { injectedContext, claimed });
  }

  /** 批 D：本轮尝试结束，收件箱里若还有排队的输入，接着开下一轮（DSH 的 driver 排空）。 */
  private drainInbox(): void {
    if (this.streaming || !this.inbox.hasPending) return;
    void this.startClaimedTurn();
  }

  retry(st: GameState, text: string, opts: TurnOptions) {
    if (this.streaming || !opts.logicalId || opts.logicalId !== this.retryableTurn || st.phase !== 'life' || st.ended) return;
    this.retryableTurn = undefined;
    // 批 D：重试不走收件箱（直接重跑本轮输入），但 pre-step 决策要一份输入——
    // 用一份合成的单项 batch（不进收件箱、不发 splice 事件），enter 一定非空。
    return this.runAttempt(st, text, opts, true, { injectedContext: [], claimed: [this.makeInboxInput(st, text, opts)] });
  }

  private async executeCompaction(input: {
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
        checkpoint?: { end: number; summary: string } | null;
  }, deps: { slotId: string; requestModel: string; genre: GameState['genre']; started: number; signal: AbortSignal; cfg: { url: string; key: string }; metrics: TurnMetrics }): Promise<{ history: object[] | null; info: CompactionInfo; assembled: AssembledContext | null }> {
        const { slotId, requestModel, genre, started, signal, cfg, metrics } = deps;
        let summaryMetrics: RequestMetrics | undefined;
        let summaryCancelled = false;
        this.kernelHookBus.emitPreCompact({ phase: 'before' });
        const ledger = new CompactionLedger(this.sessionLog);
        let compactionId: string | null = null;
        let failureCode: CompactionFailureCode | undefined;
        let info: CompactionInfo | undefined;
        try {
          compactionId = ledger.begin({ turn: input.round, historyDigest: compactionHistoryDigest(input.history) });
          const range = selectCompressibleRange(input.history);
          const checkpoint = input.checkpoint !== undefined
            ? input.checkpoint
            : (range ? await loadCheckpoint(slotId, requestModel, genre, input.history, range.end) : null);
          const result = await tryCompactHistory({
            history: input.history,
            checkpointEnd: checkpoint?.end,
            focus: input.focus,
            limit: input.thresholdChars,
            trigger: input.trigger,
            measureHistory: candidate => measureUnfitted({ sections: input.sections, base: input.base, history: candidate, rounds: input.rounds }),
            summarize: async ({ texts, focus: summaryFocus }) => {
              if (checkpoint) return checkpoint.summary;
              const now = performance.now();
              const timeoutMs = Math.max(0, Math.min(30_000, 360_000 - (now - started)));
              if (signal.aborted || timeoutMs <= 0) { summaryCancelled = true; return null; }
              const summaryPrompt = COMPACTION_SUMMARY_PROMPT + (summaryFocus ? '\n\n本轮焦点：' + summaryFocus.slice(0, 500) : '') + '\n\n---\n' + texts.join('\n\n');
              const summaryBody = { model: requestModel, stream: false, messages: [{ role: 'user', content: summaryPrompt }] };
              summaryMetrics = { purpose: 'compaction', fallback: false, context: {}, total: measureText(summaryBody), httpMs: 0 };
              metrics.requests.push(summaryMetrics);
              metrics.httpRequests++;
              try {
                return await this.summarizeHistory(texts, summaryFocus, cfg, requestModel, signal, timeoutMs,
                  usage => { if (summaryMetrics) summaryMetrics.usage = usage; });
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
              const candidate = assembleContext({
                sections: input.sections,
                context: input.context,
                base: input.base, history: result.history, rounds: input.rounds, limit: input.limit, compacted: true,
              });
              const admitted = candidate.messages.includes(result.history[0]);
              if (admitted) {
                const saved = range && result.summary && !checkpoint
                  ? await saveCheckpoint(slotId, requestModel, genre, input.history, range.end, result.summary)
                  : true;
                if (!saved) failureCode = 'persistence';
                info = { applied: true, replacedChars: result.replacedChars, reason: checkpoint ? 'checkpoint-reused' : 'applied', trigger: input.trigger, retainedChars: result.retainedChars, retainedUserChars: result.retainedUserChars, beforeChars: input.beforeChars, afterChars: candidate.unfittedTotal.chars, ...(saved ? {} : { failureCode: 'persistence' as const }) };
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
          this.kernelHookBus.emitPostCompact({ phase: 'after' });
        }
  }

  private async runAttempt(st: GameState, text: string, opts: TurnOptions, isRetry: boolean, inboxInput?: { injectedContext: readonly string[]; claimed: readonly InboxInput[] }) {
    const started = performance.now();
    // v1.3.81 思考诊断：本轮收到的思考内容全文（reasoning_content），尝试结束时写进诊断键。
    let attemptReasoningText = '';
    let attemptReasoningChars = 0;
    const attemptStartedAt = new Date().toISOString();
    text = (text || '').trim();
    // 批 D：收件箱认领的输入（pre-step 决策用）与注入的上下文（进本轮用户内容）。
    // 没传时（只有直接调用的旧路径）都为空；空 claimed 在首步 enter 时按 completed 结束，不调模型。
    const injectedContext = inboxInput?.injectedContext ?? [];
    const claimedMessages = inboxInput?.claimed ?? [];
    if (!findGenre(st.genre)) { this.hooks.onNotice('当前版本不认识这个题材，可在存档管理导出。'); return; }
    if (st.ended) { this.hooks.onNotice('此生已终。点「重新开始」或到存档管理开新人生'); return; }
    const reqId = 'R' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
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
    let saveConfirmed = false;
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
      this.sessionLog?.appendKernel({ type: 'step-end', data: { step: stepIndex, result: effectiveResult, outcome, next: decision.action === 'stop' ? 'budget-stop' : next, toolCalls: stepToolCalls, proseChars: stepProseChars, reasoningChars: stepReasoningChars, ms: Math.round(now - stepStartMs) } });
      stepOpen = false;
      if (decision.action === 'stop') budgetStop(decision.reason);
      // P1-6：单圈思考上限补回（绽 2026-12-05 定，从未撤销；重构时丢了触发点）。
      // 圈结束时判，不在流式中途硬拦：本圈推理超 10000 字且没写出正文行、没调工具 → 空转，停轮。
      // 只看“没写正文”：推理超了但写出正文的长思考（实打实干活）不拦；调过工具的圈也不拦
      //（工具是实打实的进展，留给三圈无进展熔断）。流重试的圈不拦——那是传输失败要重发，不是空转。
      if (outcome !== 'stream-retry' && stepReasoningChars > MAX_REASONING_CHARS_PER_STEP && stepProseLineAt === null && stepToolCalls === 0) {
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
    const eligible = !isRetry && !!opts.logicalId && opts.allowRetry === true && st.phase === 'life';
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
    if (!cfg?.url || !cfg.key || !cfg.model) {
      if (eligible) { this.retryableTurn = opts.logicalId; attempt.canRetry = true; }
      this.hooks.onError('尚未配置接口。请打开设置，填写兼容接口地址、API Key 与模型名称。本轮未保存。');
      await this.hooks.onDone('', false, undefined, undefined, attempt);
      await finishKernelAttempt('no-api', false);
      return;
    }
    // 预置接口锁死（v1.3.45）：本轮发请求用的模型以预置档为准，档里配了别的模型也忽略。
    const requestModel = resolveRequestModel(cfg);
    this.lockStaleForms?.();
    const userContent = buildUserContext(text, st, hasImgs, injectedContext);
    const requestContent = choice ? withChoiceAuthorization(userContent, choice) : userContent;
    // v1.3.95 第 15 项：恢复挂起的轮时，用户消息挂起前已推过，不重复推
    //（否则同一份输入在消息历史里出现两次；请求历史直接取 st.messages，跳过即与正常轮一致）。
    if (!opts.skipUserMessagePush) st.messages.push({ role: 'user', content: userContent, ...(hasImgs ? { images: imgs } : {}), ...(opts.silent ? { silent: true } : {}) });
    this.hooks.onThinking();
    this.hooks.onPhase('think');
    this.controller = new AbortController();
    const { signal } = this.controller;
    this.streaming = true; this.paused = false;
    this.hooks.onStatus('running');
    this.lastProgressAt = performance.now();
    let timedOut = false;
    let totalTimedOut = false;
    // v1.3.82：流中途断开的重发次数（同一条请求连断连重最多 3 次；读完一圈正常请求后清零）。
    let streamRetries = 0;
    // v1.3.133 缓存读数：本圈是否已因 stream_options 被 400 打回重发过（每圈只重发一次，发请求前清零）。
    let streamOptionsRetried = false;
    const wd = setInterval(() => {
      if (!this.paused && !signal.aborted && performance.now() - this.lastProgressAt >= 120000) { recordStop('timeout-120'); timedOut = true; this.stop(); }
      // v1.3.29 总时间上限：一轮总共超过 6 分钟没写完就停下。工具轮每轮都会重置 120 秒无响应计时，
      // 单靠它拦不住一轮轮查下去的长轮（实测 8 分钟没回）；暂停时不计。
      if (!this.paused && !signal.aborted && performance.now() - started >= 360000) { recordStop('timeout-total'); totalTimedOut = true; this.stop(); }
      // v1.3.64：单圈墙钟已按 Codex run_turn 去掉，这道定时检查只剩 120 秒静默表与 6 分钟总表。
    }, 4000);
    let raw = '';
    // v1.3.93 第 11 项：本圈工具成功结果 concludeTurn 且已写出正文时，本轮到此为止。
    let toolConcludedTurn = false;
    let lastRequestAudit: TurnAuditContext | undefined;
    const toolDenials: ToolGuardDenial[] = [];
    let streamedToolDraft = false;
    let complete = false;
    let sawEnding = false;
    let externalToolWrite = false;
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
    const prior = st.messages.slice(boundary ? boundary + 1 : 0, -1).reverse().find(message => message.role === 'assistant')?.content ?? '';
    const declaredCrisis = st.phase === 'life' && hasCrisisDeclaration(prior);
    const names = declaredCrisis ? crisisProtagonistNames(st) : [];
    const loreInput = { player: choice ? choice.freeText : text, selectedTitles: choice?.selected.map(item => item.title) ?? [], previousAssistant: prior };
    const focus = [text, choice?.freeText, ...choice?.selected.map(item => item.title + ' ' + item.detail) ?? [],
      ...prior.split('\n').filter(isProseLine).slice(-3)].join('\n');
    // v1.3.94 第 12 项：技能隐式触发（Codex skills selection/invocation 的口径）——
    // 按本轮玩家输入 + 选项 + 上轮正文的场景，挑出还没触发过的技能；只提醒模型有这个
    // 技能可用，用不用由模型决定；去重按会话 + 存档槽记，不跨存档、不进存档。
    // 这里只挑、不记：提示真正进了请求，才在下面记去重（交付确认口径）。
    let pendingSkillHint: string | null = null;
    let pendingSkillNames: string[] = [];
    {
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
      let useTools = !isRetry && !e13, toolRounds = 0, transient: ToolRound[] = []; // E13 预设 noTools（设计 §4：默认不给工具，事实供给与校验收归程序）。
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
        const head = await crisisFingerprint([st.updatedAt, st.messages.length, health, prior]);
        // 纯自由输入无论来自选项卡还是底栏，都是同一份授权。
        const action = [choice?.selected.length ? text : choice?.freeText || text,
          choice?.selected.length ? choice.selected : null, choice?.advanceOnly === true, imgs];
        const items = st.dash.items;
        const settle = (approach: NonNullable<ReturnType<typeof readApproach>>) => settleCrisis(scene, health, approach, items, names);
        receipt = await lockRuling(opts.slotId, head, action, signal, async () => {
          // v1.3.77 重试退避：裁决请求也一样，429 / 5xx / 网络断开自动重发，最多 3 次。
          const { response } = await fetchWithRetry(() => fetch(endpoint(cfg.url), {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key }, signal,
            body: JSON.stringify({ model: requestModel, stream: false, messages: approachPrompt(scene, prior, requestContent, st.dash.items) }),
          }), { signal, deadlineMs: started + 360000 });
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
      if (st.phase === 'character' && !st.openingDraws?.length) { attempt.toolWrites = true; openingDraw(st); }
      if (st.phase === 'character' && !st.identityDraw) { attempt.toolWrites = true; identityDraw(st); }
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
        const profile = getApis().items.find(item => item.id === cfg.id);
        if (!profile?.enabled || profile.url !== cfg.url || profile.key !== cfg.key || !profile.models.some(model => model.enabled && model.id === requestModel)) {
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
        const windowStart = Math.max(boundary ? boundary + 1 : 0, st.messages.length - 24);
        const messageWindow = st.messages.slice(windowStart);
        if (choice && choice.sourceIndex >= windowStart) {
          const sourceOffset = choice.sourceIndex - windowStart;
          const source = messageWindow[sourceOffset];
          messageWindow[sourceOffset] = { ...source, content: source.content.split('\n').filter(line => !line.trimStart().startsWith('[选]')).join('\n') };
          const latestOffset = messageWindow.length - 1;
          messageWindow[latestOffset] = { ...messageWindow[latestOffset], content: requestContent };
        }
        // 历史摘要：已有 4 个更新人生轮、且摘要有效的旧轮，原文不进本轮请求（摘要行在 system 里），
        // 同一请求内摘要与原文二选一；最新一轮与所选来源永远不在覆盖之列。
        const coveredOffsets = new Set(coveredAssistantIndices(st).map(index => index - windowStart));
        const history = toApiMessages(messageWindow.filter((_, offset) =>
          !coveredOffsets.has(offset) && !coveredOffsets.has(offset + 1)));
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
        const base = { model: requestModel, stream: true, stream_options: { include_usage: true }, reasoning_effort: requestThinking, max_tokens: 32768, ...(useTools ? { tools: Object.freeze(turnTools.tools), tool_choice: limitedToolsExhausted ? 'none' : 'auto' } : { temperature: 0.9 }) };
        // 内核第二步第四批：上下文组装唯一入口——每次发请求前调一次，直接发它返回的 messages 与 tools；
        // 降级时下一圈用降级后的输入重新组装，统计与实际请求对得上。
        // 078b-3 E13：同一份 ablation 同时传给 requestContext（提示词）与结算 gating（保存管线），
        // 不许两边各用默认（078b 的根子）。styleMode 与改前一致（'off'），playerInput 传本轮输入原文。
        const context = requestContext(currentWorld(st), !useTools, workflow, focus, prior, this.getWorlds(), loreInput, turnToolNames, directScopes, skillSummaries, 'off', ablation, text);
        // 078b-3 E13：重试/开局换合同会把 [报] 丢掉——先把 E13 系统存下来，换完再换回来。
        // 开局分支在 E13 里本就到不了（useTools 为假）；重试分支到得了，必须换回来。
        const e13Contract = e13 ? context.required.contract : '';
        // v1.3.121 兜底：重试时合同换成极简版，只给输出格式 + 一句指令。
        // 首轮没出正文才重试；重试时模型不用再啃一万多字的完整合同，保证正文能出来。
        // 题材规则、卷宗、历史仍由 tiers 按预算带上；只在 isRetry 时换，首轮与无工具降级不动。
        // 回放幂等不受影响：重试的输出仍走同一套 parser 与结算写入，不新增写入路径。
        // 158：三份合同的 [账] 行已拆出、无信号时不出现；有信号时按 154 同一套口径拼回
        // （信号是 requestContext 入口算好的同一份，context.txSignalHit，不另算第二套）。
        if (isRetry) context.required.contract = withTransactionRules(BARE_RETRY_CONTRACT, context.txSignalHit);
        // v1.3.124 开局：第一章首轮也用极简合同（OPENING_CONTRACT）。
        // 第 1 章首轮是整局最重的一轮（创角刚定，立世界、立人物、填适配表、写正文全挤在一起），
        // 模型常在思考里把整章排演一遍、撞上 10000 字上限，一行正文没出（2026-12-06 第 24 轮：10002 字 / 128.7 秒 / 未出正文）。
        // 首轮就只发极简合同，让它直接写正文；不填适配表、不做 [定] 确认（创角程序已登记）。
        // 只在首轮且非重试、有工具（正常模式）时换：重试仍走 BARE_RETRY_CONTRACT，
        // 无工具降级仍走 FALLBACK_PROMPT（降级提示词里的无工具说明不能丢），后面的轮次仍走完整合同。
        // 回放幂等不受影响：首轮的输出仍走同一套 parser 与结算写入，不新增写入路径。
        if (!isRetry && useTools && st.phase === 'life' && completedLifeRounds(st) === 0) context.required.contract = withTransactionRules(OPENING_CONTRACT, context.txSignalHit);
        // 148 极简模式开关：只在有工具时换；无工具降级仍走 FALLBACK_PROMPT（无工具说明不能丢）。
        // 158：minimalModeContract 只返回两份极简合同原文（本分支守卫已保证不是 current），结果同样按信号拼回交易记账规则。
        if (isMinimalModeEnabled() && useTools && st.phase === 'life') {
          context.required.contract = withTransactionRules(minimalModeContract(context.required.contract, st.phase, isRetry, completedLifeRounds(st), true), context.txSignalHit);
        }
        // 078b-3 E13：重试换走的 [报] 协议换回来（E13 系统本身就是极简合同，不需要 BARE）。
        if (e13) context.required.contract = e13Contract;
        // 批 F（v1.3.62）：阈值提醒——按累计门剩余量算，越过 50%/20% 档才给一句，不每轮念叨；
        // 提醒是 required 段里的一行（短、条件触发、必须让模型看到）。
        const budgetReminder = this.kernelCumulativeBudget?.pendingReminder() ?? null;
        const textLimit = requestTextLimit(getBudgetMode());
        // v1.3.92 第 7 项：压缩触发线提到轮前算（下面的轮前压缩与触发分支共用同一条线）。
        const compactionThresholdChars = Math.floor(textLimit * getCompactionThreshold());
        // E13 时不并预算提醒与技能提示：系统提示词就是极简五部分，多一段就不是 E13 系统。
        // ruling（险境裁决）是程序已定的事实、非提示词段，空时不占段，保留。
        const requiredBase = { ruling: rulingText, ...context.required, ...(!e13 && budgetReminder ? { budgetReminder: budgetReminder.text } : {}), ...(!e13 && pendingSkillHint ? { skillHint: pendingSkillHint } : {}) };
        // 窗口剩余按「不带本窗提醒」的组装结果算：提醒本身会占字符，先定再重组装一次
        // （与下面压缩候选重组装同一形状）。
        const probeSections = buildNamedSections(requiredBase, context.tiers);
        // v1.3.92 第 7 项：轮前压缩（Codex run_pre_sampling_compact 的形状）——
        // 第一圈第一次采样前先算窗口（measureUnfitted，不组装 probe），超限先压；
        // 有检查点就同步压（本轮请求直接带上摘要），没检查点走下面现有的后台压缩；
        // 已有后台压好的结果先接上（Codex take_ready）。同步压失败时，先把未落盘的新输入
        // 记进会话日志（preserveFreshInput），再让失败按六码往下走。
        let preTurnAssembled: AssembledContext | null = null;
        // 轮前同步压好的标记：复用分支不改写它的原因（见下）。
        let preTurnCompactionApplied = false;
        if (round === 0 && !compactionAttempted) {
          const preTurn = computePreTurnWindow({ sections: probeSections, base, history: roundHistory, rounds: transient, limit: textLimit });
          if (preTurn.trigger !== null) {
            if (backgroundCompactionResult) {
              compactedHistory = backgroundCompactionResult.history;
              compactionInfo = backgroundCompactionResult.info;
              backgroundCompactionResult = null;
            } else {
              const preRange = selectCompressibleRange(roundHistory);
              const preCheckpoint = preRange ? await loadCheckpoint(slotId, requestModel, st.genre, roundHistory, preRange.end) : null;
              if (preCheckpoint) {
                compactionAttempted = true;
                // v1.3.94 第 9 项：同步压缩进压缩段（后台压缩与采样并行，不占轮内段）。
                const preCompactionGuard = this.kernelTurnTiming?.beginCompaction(performance.now());
                const outcome = await this.executeCompaction({
                  history: roundHistory,
                  sections: probeSections,
                  context: { priorityCount: context.priorityCount, required: requiredBase, tiers: context.tiers },
                  base, rounds: [...transient], limit: textLimit, thresholdChars: compactionThresholdChars, focus: st.compactionFocus,
                  trigger: preTurn.trigger, round, beforeChars: preTurn.total.chars,
                  checkpoint: preCheckpoint,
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
          context: { priorityCount: context.priorityCount, required: requiredBase, tiers: context.tiers },
          base, history: compactedHistory ?? roundHistory, rounds: transient, limit: textLimit,
        });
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
          // E13 时不并窗口提醒与收束提示：同上，极简五部分之外不加段（窗口滚动仍由压缩机制管）。
          ...(!e13 && windowReminder ? { windowReminder: windowReminder.text } : {}),
          ...(!e13 && windowFallback ? { windowFallback: windowFallback.text } : {}),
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
          context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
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
        if (!compactionAttempted && compactionTrigger !== null) {
          compactionAttempted = true;
          // 发请求前只判断要不要压：先查上一轮后台压好存下的检查点，有就直接用
          // （只读本地 + 验指纹，不调模型），本轮请求就带上摘要；没有才交给后台去压，
          // 本轮正文先用未压缩的历史发出去，不等它。
          const range = selectCompressibleRange(roundHistory);
          const checkpoint = range ? await loadCheckpoint(slotId, requestModel, st.genre, roundHistory, range.end) : null;
          if (checkpoint) {
            // v1.3.94 第 9 项：同步压缩进压缩段（后台压缩与采样并行，不占轮内段）。
            const compactionGuard = this.kernelTurnTiming?.beginCompaction(performance.now());
            const outcome = await this.executeCompaction({
              history: roundHistory,
              sections: namedSections,
              context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
              base, rounds: [...transient], limit: textLimit, thresholdChars: compactionThresholdChars, focus: st.compactionFocus,
              trigger: compactionTrigger, round, beforeChars: assembled.unfittedTotal.chars,
              checkpoint,
            }, { slotId, requestModel, genre: st.genre, started, signal, cfg, metrics });
            compactionGuard?.end(performance.now());
            compactionInfo = outcome.info;
            if (outcome.history && outcome.assembled) {
              compactedHistory = outcome.history;
              assembled = outcome.assembled;
            }
          } else if (!backgroundCompactionRunning) {
            backgroundCompactionRunning = true;
            void this.executeCompaction({
              history: roundHistory,
              sections: namedSections,
              context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
              base, rounds: [...transient], limit: textLimit, thresholdChars: compactionThresholdChars, focus: st.compactionFocus,
              trigger: compactionTrigger, round, beforeChars: assembled.unfittedTotal.chars,
            }, { slotId, requestModel, genre: st.genre, started, signal, cfg, metrics }).then(outcome => {
              if (outcome.history) backgroundCompactionResult = { history: outcome.history, info: outcome.info };
            }).catch(err => {
              // 后台压缩失败不影响游戏（记账里已按六码归类；这里只防未处理 rejection）。
              console.warn('[compaction] 后台压缩失败，已跳过：', err);
            }).finally(() => {
              backgroundCompactionRunning = false;
            });
          }
        }
        else if (compactedHistory && compactionInfo) {
          const candidate = assembleContext({
            sections: namedSections, context: { priorityCount: context.priorityCount, required, tiers: context.tiers },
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
          this.stop();
          wanshiCheckAbort(signal);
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
        const payloadBody = JSON.stringify(body);
        activeMetrics = { purpose: 'generation', fallback: !useTools, context: sections, total: assembled.total, httpMs: 0, breakdown: assembled.breakdown, ...(compactionInfo ? { compaction: compactionInfo } : {}), ...(worldStateDiff ? { worldState: { full: worldStateDiff.full, changed: worldStateDiff.changed.map(section => section.name) } } : {}) };
        metrics.requests.push(activeMetrics);
        metrics.httpRequests++;
        lastRequestAudit = {
          systemPrompt: systemText, contractVersion: CORE_RULES_VERSION,
          model: base.model, temperature: 'temperature' in base ? base.temperature : null,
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
        // v1.3.77 重试退避：429 / 5xx / 网络断开自动重发，最多 3 次（1 秒、2 秒、4 秒），
        // 仍受整轮 6 分钟兜底约束；4xx（除 429）与停用/变更不重发，直接走下面的处理。
        // v1.3.133 缓存读数：本圈是否已因 stream_options 被 400 打回重发过（每圈只重发一次）。
        streamOptionsRetried = false;
        let { response, retries } = await fetchWithRetry(() => fetch(endpoint(cfg.url), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
          body: payloadBody,
          signal,
        }), { signal, deadlineMs: started + 360000 });
        if (retries > 0) {
          metrics.retries += retries;
          if (activeMetrics) activeMetrics.retries = (activeMetrics.retries ?? 0) + retries;
          this.kernelTurnTiming?.recordSamplingRetries(retries);
        }
        wanshiCheckAbort(signal);
        if (!response.ok) {
          let detail = ''; try { detail = (await response.text()).slice(0, 500); } catch {}
          wanshiCheckAbort(signal);
          // v1.3.133 缓存读数：中转站不认 stream_options 时 400 只重发一次不带它；
          // 报错没提 stream_options / include_usage 的其他 400 不走这条重试。
          // 匹配口径只认字段名，不认裸 "usage"——免得带 "usage" 字样的其他 400 被误判。
          if (response.status === 400 && !streamOptionsRetried && /stream_options|include_usage/i.test(detail)) {
            streamOptionsRetried = true;
            const retryResult = await fetchWithRetry(() => fetch(endpoint(cfg.url), {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.key },
              body: JSON.stringify({ ...body, stream_options: undefined }),
              signal,
            }), { signal, deadlineMs: started + 360000 });
            response = retryResult.response;
            if (retryResult.retries > 0) {
              metrics.retries += retryResult.retries;
              if (activeMetrics) activeMetrics.retries = (activeMetrics.retries ?? 0) + retryResult.retries;
              this.kernelTurnTiming?.recordSamplingRetries(retryResult.retries);
            }
            if (!response.ok) {
              detail = ''; try { detail = (await response.text()).slice(0, 500); } catch {}
              wanshiCheckAbort(signal);
            }
          }
          if (!response.ok) {
            samplingGuard?.end(performance.now());
            activeMetrics.httpMs = performance.now() - requestStarted;
            activeMetrics = undefined;
            if (useTools && [400, 404, 415, 422].indexOf(response.status) >= 0) { useTools = false; transient = []; this.hooks.onNotice('此接口不支持工具调用，已退回完整提示词模式'); finishStep('protocol-downgrade', 'downgrade'); continue; }
            throw new Error('接口返回 ' + response.status + (detail ? '：' + detail : ''));
          }
        }
        if (!response.body) { samplingGuard?.end(performance.now()); throw new Error('此浏览器未提供流式响应能力。'); }
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let sseBuffer = ''; raw = ''; toolConcludedTurn = false; let streamStopReason = ''; let eof = false, receivedDone = false, wrote = false;
        let proseTail = '', tailAt = 0, firstAt: number | null = null, lastAt: number | null = null;
        const noteProse = (line: string, at: number) => {
          if (!isProseLine(line)) return;
          firstAt ??= at;
          lastAt = Math.max(lastAt ?? 0, at);
          stepProseLineAt = at;
        };
        // 批 G（v1.3.63）：流式事件分层——SSE 收到的增量先收成统一内部事件
        // （文本 delta / 思考 delta / 工具参数 delta / 调用项完成 / 完成），再分发；
        // 文本与工具各走一路，不再是两条临时逻辑。工具调用项的累积改走累积器（旧 tcMap）。
        const streamAcc = new ToolCallAccumulator();
        // 流中提前执行的只读调用结果（按流序号记）：流后批量不再重跑，记账只走一遍。
        const earlyResults = new Map<number, { result: string; denial: ToolGuardDenial | undefined; invalidOutput: boolean; ms: number; reminder?: string; deferredContexts: readonly string[]; concludesTurn: boolean }>();
        // v1.3.95 第 13 项：本圈已记过 requested 的调用序号（流中露头就记，流后不再重复记）。
        const requestedToolCallIndices = new Set<number>();
        // completed 事件的信号（盒子，避免 TS 把闭包内赋值窄化成 never）。
        const completedSignalBox: { current: { endTurn: boolean; finishReason: string | null } | null } = { current: null };
        // 工具执行本体（批 B 的管线包装，原在流后批量里定义；提前执行与批量共用同一份）。
        const executeCall = (call: { id: string; name: string; args: string }, loadedNames?: Set<string>) => {
          let denial: ToolGuardDenial | undefined;
          let invalidOutput = false;
          try {
            // 批 B（v1.3.58）：工具调用改走管线（pre → execute → post 三段）。
            // 管线返回的 denial / invalidOutput 与原来 execTool 的回调语义一致；
            // 处理函数抛错仍由这里的 catch 变成“工具参数解析失败”。
            const out = this.toolPipeline.run({
              state: st, name: call.name, args: safeParse<unknown>(call.args),
              callId: call.id, loadedNames, allowedNames: turnToolNames,
            });
            denial = out.denied;
            invalidOutput = out.invalidOutput;
            return { result: out.receipt, denial, invalidOutput, reminder: out.reminder, deferredContexts: out.deferredContexts, concludesTurn: out.concludesTurn };
          } catch { return { result: '工具参数解析失败', denial, invalidOutput, deferredContexts: [] as readonly string[], concludesTurn: false }; }
        };
        const dispatchStream = createStreamDispatcher({
          onReasoningDelta: (text) => {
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
            const at = this.lastProgressAt = performance.now();
            // v1.3.94 第 9 项：首 token（TTFT）与首条正文（TTFM）各记一次。
            this.kernelTurnTiming?.recordFirstToken(at);
            this.kernelTurnTiming?.recordFirstMessage(at);
            const lines = (proseTail + text).split('\n');
            const tail = lines.pop()!;
            const firstChunkLine = text.split('\n', 1)[0];
            lines.forEach((line, index) => noteProse(line, index === 0 && !firstChunkLine.trim() && tailAt ? tailAt : at));
            if (tail !== proseTail || lines.length) tailAt = at;
            proseTail = tail;
            raw += text;
            // v1.3.95 第 15 项：本圈正文随流式增量同步镜像，供挂起快照用。
            this.activeTurnProse = raw;
            stepProseChars += text.length;
            // Stage 1 内核：首段正文一到，本圈即算产出。
            observeBudget({ kind: 'prose', chars: text.length });
            sawEnding ||= /(?:^|\n)\s*\[终\]/.test(proseTail) || lines.some(line => line.trimStart().startsWith('[终]'));
            if (!wrote) { wrote = true; this.hooks.onPhase('write'); }
            this.hooks.onDelta(text);
          },
          onToolArgDelta: (delta) => {
            // 新序号开始时累积器先产出前面调用的 tool-call-done，再拼本片。
            for (const ev of streamAcc.add(delta)) dispatchStream(ev);
            // v1.3.95 第 13 项：工具调用项刚露头（已有真实 id 与名字）就记 requested——
            // 流中途崩了也能认出“未开始”的调用；第 14 项：模型正在发工具调用，
            // 采样中断进入“有工具在途”状态（单调用轮的 tool-call-done 要等流结束才来，
            // 只认它的话，流中途点停止会误走整轮硬停）。
            const inFlight = streamAcc.completedCalls.find(c => c.index === delta.index && c.id && c.name);
            if (inFlight && !requestedToolCallIndices.has(delta.index)) {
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
              this.sessionLog?.appendKernel({ type: 'tool-call', data: { step: round, name: call.name, callId: call.id || ('call_early_' + call.index), phase: 'requested' } });
            }
            this.toolsInFlight = true;
            // v1.3.95 第 14 项：工具已停时，不再提前执行只读调用（流后批量会记一条“已被停止”的回执）。
            if (this.samplingInterrupt?.isToolsStopRequested) return;
            // v1.3.95 第 15 项：挂起前已执行过的调用，恢复后不提前执行（流后批量会记一条“已执行过”的回执）。
            if (this.resumedExecutedCallIds.has(call.id || ('call_early_' + call.index))) return;
            // 红线：写/注册工具不早执行，等正文写完再调（绽 2026-12-01 定）。
            // 只读工具（读类、查询类）才在调用项完成时先执行；记账仍留给流后批量。
            if (!READ_ONLY_TOOLS.has(call.name)) return;
            if (earlyResults.has(call.index)) return;
            // 打算清单：首个工具批出现，把“执行工具”插进清单（与流后批量同一段逻辑，幂等）。
            if (this.kernelPlan && !this.kernelPlan.insertBefore('tools', 'save', 'in_progress')) this.kernelPlan.mark('tools', 'in_progress');
            this.emitPlan('active');
            const callStart = performance.now();
            const out = executeCall({ id: call.id || ('call_early_' + call.index), name: call.name, args: call.args }, loadedToolNames);
            earlyResults.set(call.index, { result: out.result, denial: out.denial, invalidOutput: out.invalidOutput, reminder: out.reminder, deferredContexts: out.deferredContexts, concludesTurn: out.concludesTurn, ms: performance.now() - callStart });
            // v1.3.95 第 13/15 项：提前执行的调用记 started（崩溃尾修复的“已开始”口径），
            // 并记进本轮已执行调用（挂起快照与恢复后跳过重调用得到它）。
            this.sessionLog?.appendKernel({ type: 'tool-call', data: { step: round, name: call.name, callId: call.id || ('call_early_' + call.index), phase: 'started' } });
            this.activeTurnExecutedCallIds.add(call.id || ('call_early_' + call.index));
            this.hooks.onStreamToolEarly?.(call.name, call.index);
          },
          onCompleted: (info) => {
            completedSignalBox.current = info;
          },
        }).emit;
        // Codex turn.rs: receive_started.elapsed(); sum browser stream read waits per request.
        let receiveWaitMs = 0;
        const cancelReader = () => { void reader.cancel().catch(() => {}); };
        signal.addEventListener('abort', cancelReader, { once: true });
        // v1.3.82：流中途断开也要自动重发（切后台回来连接死了：reader.read() 抛 network error；
        // 77 号只包初始 fetch，不包流中途断开）。整轮没保存，重发安全，与手动「重试本轮」同口径
        // （流中只读工具可能已提前执行，写工具要等正文写完才调，所以重发没有已写的变更要回滚）。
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
            eof = chunk.done;
            sseBuffer += eof ? decoder.decode() : decoder.decode(chunk.value, { stream: true });
            let idx: number;
            while ((idx = sseBuffer.indexOf('\n')) >= 0) {
              const line = sseBuffer.slice(0, idx).replace(/\r$/, '');
              sseBuffer = sseBuffer.slice(idx + 1);
              if (!line.startsWith('data:')) continue;
              const payload = line.slice(5).trim();
              if (!payload) continue;
              if (payload === '[DONE]') { receivedDone = true; break; }
              const packet = safeParse<any>(payload);
              if (!packet) throw new Error('接口流包含不完整的数据帧，本轮未保存。');
              if (packet?.error) throw new Error(typeof packet.error.message === 'string' ? packet.error.message : '接口流返回错误。');
              const usage = readUsage(packet?.usage);
              if (usage) {
                activeMetrics.usage = { ...activeMetrics.usage, ...usage };
                if (activeMetrics.breakdown) recordPromptTokens(activeMetrics.breakdown, usage);
              }
              const choice = packet && packet.choices ? packet.choices[0] : null;
              const delta = !streamStopReason ? choice?.delta : null;
              if (choice?.delta?.refusal || choice?.finish_reason === 'content_filter' || hasFilteredResult(choice?.content_filter_results)
                || (Array.isArray(packet.prompt_filter_results) && packet.prompt_filter_results.some(
                  (result: { content_filter_results?: unknown } | null) => hasFilteredResult(result?.content_filter_results),
                ))) throw new Error('输出被接口拒绝或过滤，本轮未保存。');
              if (delta) {
                if (!wrote && typeof delta.reasoning_content === 'string' && delta.reasoning_content) {
                  dispatchStream({ kind: 'reasoning-delta', text: delta.reasoning_content });
                }
                if (typeof delta.content === 'string' && delta.content) {
                  dispatchStream({ kind: 'text-delta', text: delta.content });
                }
                if (delta.tool_calls) for (const tc of delta.tool_calls) {
                  dispatchStream({ kind: 'tool-arg-delta', index: tc.index ?? 0, id: tc.id, name: tc.function?.name, args: tc.function?.arguments });
                }
              }
              if (!streamStopReason && choice?.finish_reason) streamStopReason = choice.finish_reason;
            }
          }
        } finally {
          signal.removeEventListener('abort', cancelReader);
          if (!eof && !signal.aborted) cancelReader();
          reader.releaseLock();
        }
        activeMetrics.httpMs = performance.now() - requestStarted;
        const roundHttpMs = activeMetrics.httpMs;
        const roundUsage = activeMetrics.usage;
        activeMetrics = undefined;
        wanshiCheckAbort(signal);
        toolCalls = streamAcc.completedCalls.map(c => ({ index: c.index, id: c.id, name: c.name, args: c.args }));
        if (streamStopReason === 'length') {
          // 批 D：max-tokens 粘性——记下本轮撞过长度上限；后续轮次正常完成也不许把结束种类降级（loop 层）。
          loop.noteMaxTokens();
          throw new Error('输出达到长度上限，本轮未保存。');
        }
        if (streamStopReason === 'content_filter') throw new Error('输出被接口过滤，本轮未保存。');
        if (!receivedDone && !streamStopReason) throw new Error('连接已结束，但未收到结束帧，本轮未保存。');
        // v1.3.91：响应侧用量记账（Codex rollout_budget.rs:record_usage 的移植）——
        // 有服务端 usage 按 usage 记，没有回退 output 字数（正文 + 思考）×权重。
        // 失败轮（撞长度上限/被过滤/截断）上面已抛，不到这里；流重试后成功读完只记这一次。
        // 记账失败（非法用量值/溢出）只记日志、不断轮：坏价格不抹掉本轮已成功的响应。
        // 门被响应侧记满时也不在这里停轮——Codex 是停新工作，本轮账已入，下一圈发请求前才拦。
        try {
          this.kernelCumulativeBudget?.recordResponseUsage({
            outputTokens: roundUsage?.completion_tokens,
            inputTokens: roundUsage?.prompt_tokens,
            // v1.3.133 缓存读数：流尾 usage 里的 cached_tokens 进记账口径——P2-10 起按折扣计（默认一折），不再按 0 算。
            cachedInputTokens: roundUsage?.cachedInputTokens,
            outputChars: raw.length + stepReasoningChars,
          });
        } catch (err) {
          console.warn('[budget] 响应用量记账失败：', err);
        }
        } catch (err) {
          // v1.3.94 第 9 项：流没读完就断了，采样段到此为止（重发是下一圈的新采样）。
          samplingGuard?.end(performance.now());
          // 流没读完就断了：瞬时网络错才重发；AbortError（用户停 / 看门狗停）与长度、过滤、
          // 截断（连接已结束但没收到结束帧，turnCommit 定的是直接失败、不重发）等错直接抛。
          if (!isTransientError(err)) throw err;
          if (streamRetries >= MAX_RETRIES) throw err;
          const delay = RETRY_DELAYS_MS[Math.min(streamRetries, RETRY_DELAYS_MS.length - 1)];
          if (performance.now() + delay > started + 360000) throw err;
          if (raw && this.hooks.onDiscardDraft) this.hooks.onDiscardDraft();
          sawEnding = false;
          await sleepForRetry(delay, signal);
          streamRetries++;
          metrics.retries++;
          this.kernelTurnTiming?.recordSamplingRetry();
          finishStep('stream-retry', 'failed');
          this.hooks.onThinking();
          this.hooks.onPhase('think');
          continue;
        }
        streamRetries = 0;
        samplingGuard?.end(performance.now());
        // 批 G（v1.3.63）：流式收尾——先刷出剩余调用项（tool-call-done），再发 completed 事件；
        // 收尾用双重判定（decideEndTurn），不只信模型说没说完。
        for (const ev of streamAcc.finish()) dispatchStream(ev);
        dispatchStream({ kind: 'completed', endTurn: streamStopReason === 'stop', finishReason: streamStopReason || null });
        const endDecision = decideEndTurn({ endTurn: completedSignalBox.current?.endTurn ?? false, hasFinalAnswer: raw.trim() !== '', hasPendingTools: toolCalls.length > 0 });
        if (endDecision === 'run-tools' && useTools) {
          if (raw && this.hooks.onDiscardDraft) this.hooks.onDiscardDraft();
          else streamedToolDraft ||= !!raw;
          toolRounds++;
          metrics.toolRounds++;
          metrics.toolCalls += toolCalls.length;
          const calls = toolCalls.map((t, i) => ({ id: t.id || ('call_' + toolRounds + '_' + i), name: t.name as string, args: t.args || '{}', index: t.index }));
          const batch: ToolRound = { call: { role: 'assistant', content: raw || '', tool_calls: calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: c.args } })) }, replies: [] };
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
            // 批 G（v1.3.63）：流中已提前执行的只读调用直接用早执行的结果，不重跑；记账只走一遍（下面）。
            const early = earlyResults.get(c.index);
            if (!early) {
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
              // 提前执行过的调用在流里已记过，不重复记。
              this.sessionLog?.appendKernel({ type: 'tool-call', data: { step: round, name: c.name, callId: c.id, phase: 'started' } });
            }
            const callStart = performance.now();
            const { result, denial, invalidOutput, reminder, deferredContexts, concludesTurn } = early ?? executeCall(c, loadedToolNames);
            // v1.3.95 第 15 项：执行过的调用记下来（挂起快照与恢复后跳过重调用得到它）。
            this.activeTurnExecutedCallIds.add(c.id);
            const callMs = early ? early.ms : performance.now() - callStart;
            stepToolCalls++;
            if (denial) toolDenials.push(denial);
            const denied = !!denial;
            if (!denied && !invalidOutput && result !== '工具参数解析失败') batchHadProgress = true;
            if (!denied && !invalidOutput) {
              attempt.toolWrites ||= !READ_ONLY_TOOLS.has(c.name);
              externalToolWrite ||= c.name === 'tj_generate_image' || c.name === 'opening_draw';
            }
            // Stage 1 内核：逐个记工具结果（供重复查询判定与日志）。
            observeBudget({ kind: 'tool-result', name: c.name, args: c.args, result });
            this.sessionLog?.appendKernel({ type: 'tool-result', data: { step: round, name: c.name, denied, invalidOutput, ...(concludesTurn ? { concludesTurn: true } : {}), ...(deferredContexts.length ? { deferred: deferredContexts.length } : {}), ms: Math.round(callMs) } });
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
          if (batchConcludesTurn && raw.trim()) {
            toolConcludedTurn = true;
          } else if (this.samplingInterrupt?.isToolsStopRequested && raw.trim()) {
            // v1.3.95 第 14 项：工具已停、但本圈已写出正文——不再多调一圈，直接收尾保存。
            toolConcludedTurn = true;
          } else {
            this.hooks.onThinking();
            this.hooks.onPhase('think');
            continue;
          }
        }
        if (endDecision === 'run-tools' && !toolConcludedTurn) throw new Error('接口没有正常结束正文，本轮未保存。');
        if (endDecision === 'error-no-answer') throw new Error('接口未返回正文，本轮未保存。');
        if (streamStopReason && streamStopReason !== 'stop' && !toolConcludedTurn) throw new Error('接口没有正常结束正文，本轮未保存。');
        if (!raw.trim()) throw new Error('接口未返回正文，本轮未保存。');
        noteProse(proseTail, tailAt);
        if (st.phase === 'life' && lastAt === null && !/^\s*\[(?:选|输入|议|终)\][^\S\r\n]*\S/m.test(raw)) {
          throw new Error('接口未返回正文或可用行动，本轮未保存。');
        }
        const ruling = receipt?.ruling;
        if (isRetry && sawEnding && ruling !== 'fatal') throw new Error('本轮生成了终局，不能通过重试提交。');
        if (ruling && lastAt === null) throw new Error('主持未写出本轮裁决的后果，本轮未保存。');
        if (st.phase !== 'character') {
          commitConsequences(st, raw, st.messages.length, { ruling, declaredCrisis, reqId, names });
          commitTimeline(st, raw, st.messages.length);
        }
        // 078b-3 E13 结算挂接：commitConsequences / commitTimeline 之后、消息入列之前调一次 settleTurn。
        // 开关关时不调（e13 为假直接跳过）；创角轮不结算。顺序是先 commit、再 settle、再合并回 st、再保存，
        // 结算行的卷宗追加不被 commit 在前的写盘覆盖。
        // 回放幂等：结算只在流式轮次跑；结算块随正文保存，回放靠 checkedFromTurn 与操作号去重，不重复入账。
        if (e13 && st.phase !== 'character') {
          const turn = st.messages.length;
          // 同轮只结算一次：以 opts.logicalId 为键守卫；重试重跑同一 logicalId 不再结算。
          if (!opts.logicalId || !this.settledLogicalIds.has(opts.logicalId)) {
            if (opts.logicalId) this.settledLogicalIds.add(opts.logicalId);
            const result = settleTurn(st, raw, { turn, now: Date.now(), isSilentInput: opts.silent });
            // 待核对逐条映射进 ledger.pending（PendingLedgerEntry 形状，id 稳定可去重，同 id 不重复进）。
            const led = result.candidate.ledger ??= { entries: [] };
            led.pending ??= [];
            result.pending.forEach((item, i) => {
              const id = `settle:T${turn}:${i}`;
              if (!led.pending!.some(entry => entry.id === id)) {
                led.pending!.push({ id, raw: item.raw, reason: item.reason });
              }
            });
            // checkedFromTurn 按 parser 现有口径置位（首个现代账行那轮），回放不重算已结算流水。
            led.checkedFromTurn ??= turn;
            // 合并回 st（保住对象身份：先清键再 assign，沿用跑批器做法）。
            for (const k of Object.keys(st)) delete (st as unknown as Record<string, unknown>)[k];
            Object.assign(st, result.candidate);
            // 结算块追加到 raw 之后再 push（本轮提交不重算它——流式解析已结束，结算行不再进解析器）。
            raw += '\n' + result.settlementText;
          }
        }
        if (receipt) st.lastCrisis = { ...receipt, turn: st.messages.length };
        if (ruling === 'fatal') { st.ended = true; st.phase = 'ended'; }
        if (firstAt !== null) metrics.firstProseMs = firstAt - started;
        lastProseAt = lastAt;
        gcDue = useTools && !!sections.cleanup;
        if (lastAt === null) {
          for (const event of st.eventLog?.events ?? []) {
            if (event.reqId === reqId && readHookSummary(event.summary).update) event.interrupted = true;
          }
        }
        st.messages.push({ role: 'assistant', content: raw });
        complete = true;
        if (gcDue) markGcDone(st); // P0-FIX-02：清单实际注入过的请求提交后才推进清账周期
        finishStep('delivered', 'delivered');
        this.kernelPlan?.mark(st.phase === 'character' ? 'creation-form' : 'prose', 'complete');
        this.emitPlan('active');
      }
    } catch (err: any) {
      // P1-6：单圈思考上限补回——异常结束的圈也判（空转的圈多半在这里结束：无正文抛错时 stepOpen 仍为真）。
      // 本圈推理超 10000 字且没写出正文行、没调工具 → 空转，置 reasoning-cap，走下面 1743 现有报错。
      // 只看“没写正文”：推理超了但写出正文的长思考不拦；调过工具的圈不拦。
      // recordStop 只记首因：已有停因（超时/熔断）时不动，超时与熔断的报错优先。
      if (stepOpen && stepReasoningChars > MAX_REASONING_CHARS_PER_STEP && stepProseLineAt === null && stepToolCalls === 0) {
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
      if (stopReason === 'budget-no-progress') this.hooks.onError('连续多圈没有推进，已停止，本轮未保存。', { reasoningTail });
      // P2-1：'budget-tool-limit' 没有运行时生产者（reserveTools 只记数、不设上限），
      // 但这句报错被 showThinking13111.test.ts 钉住（源码断言六处熔断/超时报错都带尾巴），删了会破测试，故保留分支。
      else if (stopReason === 'budget-tool-limit') this.hooks.onError('本圈工具调用过多，已停止，本轮未保存。', { reasoningTail });
      else if (stopReason === 'reasoning-cap') this.hooks.onError('这一圈想得太久了，还没写出正文，已自动停止。本轮未保存，点一下重新发就行。', { reasoningTail });
      else if (err instanceof BudgetStopError) this.hooks.onError(BUDGET_REASON_TEXT[err.reason] + '，已停止，本轮未保存。', { reasoningTail });
      else if (totalTimedOut) this.hooks.onError('这一轮已经超过 6 分钟还没写完，已自动停止。本轮未保存，点一下重新发就行。', { reasoningTail });
      else if (timedOut) this.hooks.onError('接口超过 120 秒没有任何回应，已自动停止。本轮未保存。', { reasoningTail });
      else if (err?.name === 'AbortError') { if (!raw.trim()) this.hooks.onNotice('本次生成已停止。'); }
      else this.hooks.onError(friendlyError(err));
      endReason = stopReason ?? (err?.name === 'AbortError' ? 'cancelled' : 'failed');
    } finally {
      if (activeMetrics) activeMetrics.httpMs = performance.now() - requestStarted;
      this.hooks.onClearThinking();
      clearInterval(wd);
      this.streaming = false; this.paused = false;
      this.hooks.onStatus('idle');
      this.controller = null; this.resumeResolve = null;
      // EVENT-FIX-04：未正常结束的请求（abort/超时/异常/工具轮次超限）——本轮事件打中断标记：
      // 不删除、不改幕序（工具状态变更真实），仅使「正文未持久化而事件已落条」的差异可追踪。
      if (reqId && !this.suspendedTurn) {
        if (!complete) markInterruptedEvents(st, reqId);
        if (!complete) markMemoryDiagnosticAborted(reqId);
      }
      st.updatedAt = new Date().toISOString();
      // 已核对的险境沿用锁定裁决。无效险境声明也可重写正文，但不能提交终局。
      attempt.canRetry = !complete && eligible && (receipt
        ? !externalToolWrite : !attempt.toolWrites && (!sawEnding || declaredCrisis));
      // v1.3.95 第 15 项：挂起的轮不是失败轮，不留“可重试”——它由新 worker 按同一 turnId 恢复。
      if (attempt.canRetry && !this.suspendedTurn) this.retryableTurn = opts.logicalId;
      const audit = (complete || toolDenials.length) ? lastRequestAudit : undefined;
      if (audit) {
        audit.usage = metrics.requests.at(-1)?.usage;
        if (toolDenials.length) audit.toolDenials = toolDenials;
      }
      try {
        // v1.3.95 第 15 项：挂起的轮不发终结（onDone 会写“本轮未保存”一类收尾；
        // 挂起的轮由新 worker 按同一 turnId 恢复，不在这里收尾）。
        // 142b：等 onDone resolve 再往下走——页面在里面等存档落袋，落袋前引擎不记保存成功。
        if (!this.suspendedTurn) await this.hooks.onDone(raw, complete, complete && !streamedToolDraft ? st.messages.length - 1 : undefined, () => {
          if (!complete && raw.trim()) saveConfirmed = true;
          if (complete && lastProseAt !== null && metrics.lastProseToSaveMs === null) {
            metrics.lastProseToSaveMs = performance.now() - lastProseAt;
          }
          // Stage 1 内核：存储层确认保存成功，保存项才完成（只看进 onDone 不算）。
          if (complete) {
            saveConfirmed = true;
            this.kernelPlan?.mark('save', 'complete');
            this.sessionLog?.appendKernel({ type: 'save', data: { confirmed: true, ms: metrics.lastProseToSaveMs } });
          }
        }, attempt, audit);
      } finally {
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
      this.kernelLog = null;
      this.sessionLog = null;
      this.kernelBudget = null;
      this.kernelCumulativeBudget = null;
      // v1.3.93 第 10 项：尝试结束，提供方清掉（下一轮没建门之前读到 unknown）。
      setContextRemainingProvider(null);
      this.kernelReasoningEffortPin = null;
      this.kernelTurnTiming = null;
      this.kernelPlan = null;
      this.lastPlanSnapshotKey = null;
      // 批 D：本轮尝试结束，收件箱里若还有排队的输入，接着开下一轮（DSH 的 driver 排空）。
      // v1.3.95 第 15 项：挂起的轮不排空——未认领的输入已存进挂起记录，由新 worker 恢复时接手。
      // 注意：先判 suspendedTurn 再清掉它（清掉后判断恒为真）。
      const wasSuspended = this.suspendedTurn;
      // v1.3.95 第 14/15 项：尝试结束，中断与挂起快照清掉（下一轮重建）。
      this.samplingInterrupt = null;
      this.toolsInFlight = false;
      this.activeTurnMeta = null;
      this.activeTurnProse = '';
      this.activeTurnStep = 0;
      this.activeTurnExecutedCallIds = new Set();
      this.resumedExecutedCallIds = new Set();
      this.suspendedTurn = false;
      // v1.3.110：正文轮兜底 2 次——本轮没出有效正文、不是用户主动停（cancelled）、
      // 不是挂起、且不是手动重试时，自动再跑一次（同一轮最多 2 次尝试）。注意放在
      // 本段重置行之后：重试是全新一次尝试，不能带着上一轮的快照跑（已执行工具 id、
      // activeTurnStep、activeTurnMeta 都已清掉）。重试前回滚第一轮的半成品解析
      // 写入（onDiscardDraft：卷宗 / 五维 / 账目回滚 + 解析器重建），用户消息不
      // 重复推（skipUserMessagePush）。两次都没出就中断，本轮不保存，下一轮从已有
      // 卷宗和最近原文接续，不重写已交付章节。await 住重试，send 的 promise 在
      // 重试跑完后才算完；中途别的轮已开起来（streaming 又被置起）时不抢跑，照常排空。
      // 重试自己的 finally 里会排空收件箱，这里不再另调 drainInbox。
      // P1-2：预算熔断（budget-* / reasoning-cap）与整轮 6 分钟超时停轮后不再自动整轮重跑——
      // 熔断门已关，重跑只会再撞门（双倍计费且与“本轮未保存，点一下重新发”自相矛盾）。
      // 注意：stopReason 只经 recordStop 闭包赋值，TS 的控制流分析在 finally 里把它收窄成 null，
      // 直接写 stopReason?.startsWith 会报 never；String(...) 不走收窄，运行时语义不变
      //（null → 'null'，不命中 'budget-' 前缀；'reasoning-cap' 由前一半单独判）。
      const budgetStopped = stopReason === 'reasoning-cap' || String(stopReason).startsWith('budget-');
      if (!wasSuspended && !this.streaming && !complete && !saveConfirmed && !isRetry && endReason !== 'cancelled' && !budgetStopped && !totalTimedOut) {
        this.hooks.onDiscardDraft?.();
        await this.runAttempt(st, text, { ...opts, skipUserMessagePush: true }, true, { injectedContext, claimed: claimedMessages });
      } else if (!wasSuspended) {
        this.drainInbox();
      }
    }
  }

  lockStaleForms?: () => void;
  getWorlds: () => { name: string; content: string; enabled: boolean }[] = () => [];
}
