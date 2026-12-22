<script setup lang="ts">
import { createChoiceGuard, createChoiceWriter } from './ui/choiceWriter';
import { motionClock } from './ui/streamReveal';
import { updateTurnFeedback, visibleTurnStatus, type TurnFeedback, type TurnFeedbackEvent } from './ui/turnFeedback';
import { createLocalMediaPool } from './genui/resources/localMedia';
import { contextPosition } from './ui/floatingPosition';
import { protagonistName } from "./core/imageEligibility";
import { classifyTurnInput } from './core/turnKind';
import { stageStoppedText, releaseStoppedText, recoverStoppedText } from './core/stoppedText';
import { readLifeResponsePreview, saveLifeResponsePreview, clearLifeResponsePreview } from './core/lifeResponsePreview';
import { storyParagraphs, presentationOf, viewingOnly } from './genui/storyPresentation';
import { skeletonPresentationFor } from './genui/streamRegistry';
import { compositionLock, compositionSubmitted, compositionUncertain, isImeComposing, showNoChoiceFallback, canRequestCreationRecovery, creationBlocker } from './interactionGuards';
import { safeClone } from './core/safeClone';
import { createReplaySnapshotFactory } from './core/replaySnapshot';
import { planColdSplit } from './core/mind/coldPlan';
import { commitColdMind } from './core/mind/coldCommit';
// 种种 · Vue 3 版：流式对话 + 存档 + 设置（本轮全链路接通）
import { spacerCssHeight } from './viewport/segments';
import { classifyFeedScroll, hasScrollDrift, isScrollbarPointer, shouldTreatKeyAsFeedScroll } from './viewport/scrollIntent';
import { ReadAhead, nextIndices } from './viewport/readAhead';
import {
  ViewportWindow, computePins, HeightEstimator,
  SHORT_STORY_LIMIT, MAX_ACTIVE, ESTIMATE_HEIGHT,
  type PinInput, type ViewportSegment, type WindowPlan,
} from './viewport/window';
import { createTurnAudit } from './core/sgrAudit';
import { reactive, ref, shallowRef, nextTick, computed, onMounted, onBeforeUpdate, onBeforeUnmount, watch, toRaw, markRaw, h } from 'vue';
import { Expand, Plus, Archive, ArrowDownToLine, BookOpen, BookOpenText, Settings, Gem, Type, MapPin, CirclePlus, Search, PanelLeft, FlaskConical } from './ui/icons';
import { newGameState, type CompositionReceipt, type ChoiceAuthorization, type ChoiceSubmission, type GameBlock, type GameState, type PendingLedgerEntry, type ThinkBlock } from './types';
import { closePendingEntry, reopenPendingEntry } from './core/ledger';
import { ReadOnlyReply, readOnlyReplyText } from './protocol/readOnlyReply';
import { BlockParser, reportCells, isSettlementMessage, newCtx, resetBlockSeq, applyStats, type ParseCtx } from './protocol/parser';
import { resetGenuiBlockSeq } from './genui/toBlocks';
import { GenuiMessageStream, stampProtocol, usesGenuiKernel, parseAssistantV2Compositions, type MessagePart, type TurnParser } from './genui/messageKernel';
import { K3HostSession, sealPublishedPanels, type K3HostStats } from './genui/k3Host';
import { playerChronicleNotes } from './core/playerNotes';
import BlockRenderer from './protocol/BlockRenderer.vue';
import { canOfferCompatibilityDraft, legacyDraftOptions } from './protocol/compatDraft';
import { clearCreationDraft, creationDraftKey, loadCreationDraft, saveCreationDraft } from './genui/creationDraft';
import { CreationCommitGuard } from './genui/creationSubmit';
import { CREATION_INTENT, creationFields, inspectCreation, enrichCreationPlan, recoverCreationOptions, validateCreationFieldValues, collectCreationComposition, type CreationValidationContext } from './genui/creationContract';
import { buildCreationPlan, isCreationContentBlock } from './genui/creationPlan';
// import { hostFillCandidate } from './ui/creationHostFill'; -- removed: 主持代填旁路已撤
import { isPlaceholderValue } from './genui/creationContract';
import { prepareCompositionSubmission, currentCreationReceipt } from './genui/submit';
import { LIFE_INTENT, buildHostContext } from './genui/host/context';
import { IntentNotCommittedError, IntentRouter, intentSeedReceipts, resolveUncertainSettlement, stampUncertainSettlement, type IntentReceipt, type UncertainResolution } from './genui/host/intentRouter';
import { registerLifeHandler, createCreationHandlerFactory } from './genui/host/lifeHandler';
import { lifeIntentText } from './genui/lifeIntent';
import { decisionEcho } from './ui/decisionEcho';
import { analyzeLifeSubmission, lifeSubmissionSnapshot, type LifeCalculationBasis } from './genui/renderer/submission';
import { queueLifeRequest, claimLifeRequest, settleLifeResponse, reviewLifeRequest, pendingLifeRequests, pendingLifeRequest, requestReceipt, type LifeRequestRef } from './core/lifeRequest';
import { secureToken } from './core/random/secure';
import { createReceipt, refreshStoredReceipt, stampStoredReceipt, type CompositionReceipt as IsolationReceipt } from './genui/isolation/replay';
import { isRoomLocalState } from './genui/state';
import type { Scope } from './genui/state';
import { stableTujian } from './protocol/stableTujian';
import { isOpenOutput } from './core/openOutputConfig';
const ShellPaneLoading = { render: () => h('div', { class: 'shell-pane-loading', role: 'status', 'aria-live': 'polite' }, '正在载入…') };
const ShellOverlayLoading = { render: () => h('div', { class: 'shell-overlay-loading', role: 'status', 'aria-live': 'polite' }, '正在载入…') };
// Vue 的 timeout 只置 error 不走用户 onError，挂起型加载会永久空白；
// 给 loader 包超时竞速，让挂起以 reject 进现有重试/回滚路径。
function loaderWithTimeout<T>(loader: () => Promise<T>, ms = 20000): () => Promise<T> {
  return () => Promise.race([loader(), new Promise<T>((_, reject) => setTimeout(() => reject(new Error('chunk load timeout')), ms))]);
}
// 壳稳定性：懒加载页签失败不能永久空白。先自动重试两次；仍失败就卸载该页、
// 回到叙事并明示，visited 同步摘除，下次点页签会重新挂载并重新下载 chunk。
function asyncShellPage(loader: () => Promise<unknown>, tab: 'xiuxian' | 'reader' | 'tujian' | 'more', label: string) {
  return defineAsyncComponent({
    loader: loaderWithTimeout(loader) as never,
    loadingComponent: ShellPaneLoading,
    delay: 150,
    onError(error, retry, fail, attempts) {
      console.error(`[${label}] chunk加载失败 (尝试${attempts}次):`, error);
      if (attempts <= 2) { setTimeout(retry, 400 * attempts); return; }
      fail();
      visited.delete(tab);
      if (activeTab.value === tab) activeTab.value = 'story';
      notify(`${label}载入失败，已回到叙事，请重试。`);
    },
  });
}
const loadSettingsPage = () => import('./ui/SettingsPage.vue');
const SettingsPage = defineAsyncComponent({
  loader: loaderWithTimeout(loadSettingsPage),
  loadingComponent: ShellOverlayLoading,
  delay: 150,
  onError(error, retry, fail, attempts) {
    console.error(`[SettingsPage] chunk加载失败 (尝试${attempts}次):`, error);
    if (attempts <= 2) { setTimeout(retry, 400 * attempts); return; }
    fail();
    settingsOpen.value = false;
    settingsMounted.value = false;
    notify('设置页载入失败，请重试。');
  }
});
// REPORT-078 MIND App 供给（默认关）：开关持久化+供给构造+裁决计数条只读面
import { isMindHostEnabled, mindTurnOf, withMindHostSupply } from './core/mind/appSupply';
import { withPromptShrinkSupply } from './core/experiment/promptShrinkSupply';
import { commitEgiDiagnostics } from './core/experiment/egiSupply';
import { createMindClockCache } from './core/mind/clockSupply';
import {
  acknowledgeColdDegrade, coldHostLoad, coldHostLoadNotice,
  coldHostPersist,
} from './core/mind/coldHost';
import ComposerExpanded from './ui/ComposerExpanded.vue';
import { TabIcon, Cards } from './ui/icons';
import { createOverlayFocus, trapTabKey } from './ui/focusTrap';
import ModelSwitchList from './ui/ModelSwitchList.vue';

const loadXiuxianPage = () => import('./ui/pages/XiuxianPage.vue');
const XiuxianPage = asyncShellPage(loadXiuxianPage, 'xiuxian', '人物页');
const loadReaderPage = () => import('./ui/pages/ReaderPage.vue');
const ReaderPage = asyncShellPage(loadReaderPage, 'reader', '正文页');
import { readChapters } from './core/chapters';
import { readSceneAnchor } from './core/sceneAnchor';
import { readCharacter } from './core/character';
import { hasNewMajorBreakthrough, isBreakthroughEvent, jumpToMilestone, readMilestones, readStoryMilestones, type StoryMilestone } from './core/milestones';
import { playSound, soundEnabled, unlockSound } from './core/sound';
import { setTtsNotifier, speakingId } from './core/tts';
const loadTujianPage = () => import('./ui/pages/TujianPage.vue');
const TujianPage = asyncShellPage(loadTujianPage, 'tujian', '图鉴页');
import SidebarOverview from './ui/SidebarOverview.vue';
import type { SidebarCategory } from './genui/art-policy/sidebar';
const loadMorePage = () => import('./ui/pages/MorePage.vue');
const MorePage = asyncShellPage(loadMorePage, 'more', '更多页');
/* perf：页签/设置 chunk 空闲预取——首次点击不再现下载+解析。loader 与
   defineAsyncComponent 共用同一 import()，模块缓存去重；逐个 idle 加载，
   不与首帧/流式抢主线程；省流量模式不预取。失败静默，点击时照常懒加载。 */
const chunkLoaders: Record<string, () => Promise<unknown>> = {
  xiuxian: loadXiuxianPage, reader: loadReaderPage, tujian: loadTujianPage,
  more: loadMorePage, settings: loadSettingsPage,
};
const prefetchedChunks = new Set<string>();
function prefetchChunk(name: string) {
  if (prefetchedChunks.has(name)) return;
  prefetchedChunks.add(name);
  void chunkLoaders[name]?.().catch(() => { prefetchedChunks.delete(name); });
}
function scheduleChunkPrefetch() {
  const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (conn?.saveData || conn?.effectiveType === '2g' || conn?.effectiveType === 'slow-2g') return;
  const queue = ['xiuxian', 'reader', 'tujian', 'more', 'settings'];
  const step = () => {
    const name = queue.shift();
    if (!name) return;
    prefetchChunk(name);
    if (queue.length) idle(step);
  };
  const idle = (fn: () => void) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 3000 });
    else setTimeout(fn, 800);
  };
  idle(step);
}
import ConfirmDialog from './ui/ConfirmDialog.vue';
import StartPage from './ui/StartPage.vue';
const GenrePicker = defineAsyncComponent({
  loader: loaderWithTimeout(() => import('./ui/GenrePicker.vue')),
  loadingComponent: ShellOverlayLoading,
  delay: 150,
  onError: (_error, retry, fail, attempts) => {
    if (attempts <= 2) { setTimeout(retry, 400 * attempts); return; }
    // 失败态必须卸载：否则 genrePickerMounted 常驻，下次打开还是空白 dialog。
    genrePickerOpen.value = false;
    genrePickerMounted.value = false;
    notify('题材目录载入失败，请重试。');
    fail();
  },
});
import { findGenreMeta, getGenreMeta, isXianxia, type GenreId } from './text/genreMeta';
import type { MechanismId } from './text/mechanisms';
import { creationRequest } from './text/creationRequest';
import { STEPS } from './text/steps';
import { applyReceipts, interactiveOrdinal, isInteractiveBlock, protocolDisplayText, restoreInteractiveDrafts, snapshotInteractiveDrafts, writeReceipt, type InteractiveDraft } from './protocol/forms';
import type { TurnOptions } from './core/engine';
import { expandPanelEdits, hasUnappliedPanelEdit, withoutIncompleteEdits } from './genui/editWire';
import { sealPreviousInputs } from './genui/renderer/carryDraft';
import { canContinuePanel, capturePanelContinuation } from './core/panelContinuation';
import { quotePublishedHistory, type PublicFragment } from './core/publicHistoryReadback';
import { scanFences } from './genui/fenceAlias';
import { ModelPort, prepareModel } from './core/modelPort';
import { readSavesJson } from './core/saveIdb';
import { ABLATION_DEFAULT, ABLATION_PRESETS, isE13Ablation, isSettlementExperimentEnabled } from './core/ablationConfig';
import { auditDirectorTurn } from './core/directorLog';
import type { Launch } from '../main'
import { defineAsyncComponent } from 'vue'
import { loadApis,loadWorlds } from './core/storage'
import { DEFAULT_CFG,DEFAULT_CFG_GEMINI } from './text/defaultCfg'
import { useShellConfirm, useImeComposer, useScrollHeader, CommandPalette } from './shell'
const bootProps=defineProps<{launch?:Launch}>()
loadApis(DEFAULT_CFG,DEFAULT_CFG_GEMINI)
loadWorlds()

// createViewportController 是 2b 集成内容，本轮（2a）只用纯状态机函数
import {
  transitionOnUserScroll,
  transitionOnJumpToBottom,
  transitionOnAnimationEnd,
  shouldAutoJumpOnResize,
  transitionOnUserInterrupt,
  type ScrollMode,
  type StateMachineContext,
  type ScrollMetrics,
} from './viewport/stateMachine';
// 2b：Scroll Anchoring 集成
import {
  ANCHOR_FORMAT,
  captureAnchor,
  hasLiveGlyph,
  rebaseWidthAnchor,
  mountedGroups,
  readingBoundary,
  isAnchorStale,
  restoreAnchor,
  type ScrollAnchor,
} from './viewport/anchoring';
// 2b：阅读位置持久化
import {
  saveReadingPosition,
  loadReadingPosition,
} from './viewport/positionStorage';
import { bindVisibilityAutoPause } from './core/kernel/visibilityPause';
import { boundedSuspendedProse, loadSuspendedTurn, clearSuspendedTurn, hasLegacySuspendedTurn, isSuspendResumeEnabled, type SuspendedProsePreview, type SuspendedTurn } from './core/kernel/turnSuspension';
import { characterCores, peekTujian } from './core/tujian';
import { characterGateForSlot, registerFamilyFromRelations, registerProtagonist } from './core/characterRegistration';
import { discardStagedTurn, submitTurnRegistration } from './core/transaction';
import { validateCreationAnswers, type DrawnIdentity } from './core/creationValidation';
import { getIdentityPool } from './text/identityPools';
import { extractTurnRegistrations } from './core/tujianExtract';
import { backfillHistorySummaries, parseSummaryBlock, writeHistorySummary } from './core/historySummary';
import { stampNewMessage } from './core/messageIdentity';
import { parseOpenItemField, recordMissedOpenItemEcho, trimTerminalOpenItems, updateOpenItems } from './core/openItems';
import { applyCandidateRollback, gateCandidateSave, snapshotCandidateBaseline, type CandidateBaseline } from './core/awareness/wire';
import { appendInferenceAnnotations } from './core/awareness/annotations';
import { carryTurnImages, hasPendingTurnImages } from './core/kernel/turnImages';
import { activeApi, isApiConfigured, isHostProfile, saveApiProfile, bootSaves, loadState, saveState, saveStateConfirmed, replaceWorldConfirmed, commitScopedRecord, commitCompositionRecord, type ScopedEditResult, getSaveWriteBlockReason, getSaves, activeSlot, getRawSlotJson, switchSlot, getWorlds, safeParse, captureTurnHead, turnHeadMatches, saveTurnCandidate, historyScopeForState, readWorldClockForSlot, getApis, switchApi, isPresetApiProfile, presetProfileForModel, presetOwnModel, isSavesCorrupt, getSavesCorruptInfo, purgeSlotColdSegments, type SaveSlot, type TurnHead } from './core/storage';
import { KEY, BACKGROUND_TURN_KEY } from './text/storageKeys';
import { readDraft, saveDraft, draftUnsaved, readHistory, addToHistory } from './core/composerDraft';
import { readEnterPreference, saveEnterPreference, type EnterBehavior } from './core/composerPrefs';
import { readDraftQuote, saveDraftQuote, clearDraftQuote, createBookmarkIndex, bookmarkKeyForSlot, saveBookmark, deleteBookmark, hasBookmark, makeBookmarkId, type MessageQuote, type MessageBookmark } from './core/messageRef';


const state = ref<GameState>(newGameState());
const pendingLifeActions = computed(()=>pendingLifeRequests(state.value));
// Only the caller still dispatching this exact ID may say it is in progress.
// Restarted, detached or failed requests remain subject to manual review.
const currentLifeAction = ref('');
const reviewableLifeActions = computed(()=>pendingLifeActions.value.filter(job=>job.id !== currentLifeAction.value));
const lifeResponsePreviews = computed(() => {
  const slot = activeSlot()?.id;
  return new Map(slot ? reviewableLifeActions.value
    .filter(job => job.record.phase === 'claimed')
    .map(job => [job.id, readLifeResponsePreview(slot, job.id)] as const) : []);
});
function endLifeDispatch(id:string) {
  const clear = () => { if (currentLifeAction.value === id) currentLifeAction.value = ''; };
  if (turnCompletion.value) void turnCompletion.value.then(clear,clear);
  else clear();
}
const lifeActionPending = computed(()=>pendingLifeActions.value.length > 0);
const proseTujian = stableTujian(() => state.value.tujian);
/** P1-5：存档损坏保护态——boot() 里 bootSaves() 之后置位，整个会话不再变。 */
const savesCorrupt = ref(false);
const savesNewer = ref(false);
// boot 未 settle 前不许开局/继续：迟到的 boot 返回会覆盖用户刚开的新局 state/screen。
const bootSettled = ref(false);
const genre = computed(() => getGenreMeta(state.value.genre));
const genreSupported = computed(() => !!findGenreMeta(state.value.genre));
const xianxia = computed(() => isXianxia(genre.value.id));


const genrePickerOpen = ref(false);
const genrePickerMounted = ref(false);
const initialQuery = ref('');
const initialGenre = ref('');
// S2 占位同构：轮廓单源 streamRegistry.skeletonPresentationFor（由静态目录
// 派生，新增原语自动有轮廓），宿主不再维护类型 switch；逐行浮现同槽 morph。
const skeletonShape = skeletonPresentationFor;
// 骨架槽位身份单源：流式注册表 slotId（骨架→真组件同槽），无报告时退回路径。
function skeletonSlotKey(entry: Extract<MessagePart, { kind: 'composition' }>, path: string): string {
  return entry.partial?.stream?.entries.find(e => e.path === path)?.slotId ?? path;
}
async function browse(query='', id='') {
  initialQuery.value = query;
  initialGenre.value = id;
  // Mount on first use only: the picker pulls the full genre catalogue,
  // which must not download on the first screen. Mount closed first so
  // the picker's open watcher fires after the async chunk resolves.
  if (!genrePickerMounted.value) { genrePickerMounted.value = true; await nextTick(); }
  genrePickerOpen.value = true;
}
const HOST_CREATION = Symbol('explicit host creation');
interface PendingTurn { draft?: { text: string; revision: number }; lifeRequest?: LifeRequestRef; head: TurnHead; text: string; options: TurnOptions; userGroup?: Group; group: Group; create?: { answers: Record<string, string>; context?: CreationValidationContext; host?: typeof HOST_CREATION; source?: Group; composition?: { messageIndex: number; fenceIndex: number; submitted: string; /** S5 · 提交那一刻的状态快照回执（state + stateHash），挂载时只写初值、提交时刷新。 */ receipt?: IsolationReceipt } }; /** 开跑时的创角提交 epoch：用于丢弃迟到响应。 */ creationEpoch?: number }
const retryTurn = shallowRef<PendingTurn | null>(null);
// 保存失败保留的完整候选：重试保存只重写同一候选（含暂存结算/登记/
// 发布守卫），不重新请求模型、不重跑 onDone 的提取与摘要。
interface SaveRetryTurn { turn: PendingTurn; candidate: GameState; assistantIndex?: number; partial: boolean; error?: string }
const saveRetryTurn = shallowRef<SaveRetryTurn | null>(null);
const saveRetrying = ref(false);
// Ending the stream does not commit the article. Keep the composer busy through
// validation and the actual storage transaction, including a manual save retry.
const savingFrame = shallowRef<symbol>();
const turnSaving = computed(() => savingFrame.value !== undefined || saveRetrying.value);
const pendingLeave = computed(() => turnSaving.value || !!saveRetryTurn.value);
function guardUnsavedTurn(event: BeforeUnloadEvent) {
  if (!pendingLeave.value) return;
  event.preventDefault();
  event.returnValue = true; // Older browsers. A process kill may still bypass this.
}
watch(pendingLeave, active => {
  if (active) window.addEventListener('beforeunload', guardUnsavedTurn);
  else window.removeEventListener('beforeunload', guardUnsavedTurn);
}, { flush: 'sync' });
onBeforeUnmount(() => window.removeEventListener('beforeunload', guardUnsavedTurn));
const appRoot = ref<HTMLElement | null>(null);
const storyFeed = ref<HTMLElement | null>(null);
const feedInner = ref<HTMLElement | null>(null);
const composerWrap = ref<HTMLElement | null>(null);
const input = ref('');
// 输入框当前内容属于哪个槽：切档时 activeSlot 已是新槽，草稿必须按归属槽落盘，
// 不能按 activeSlot 落（v1.3.149 真机：甲乙切档串草稿，旧话写进新槽再读回）。
let draftSlotId = '';
const inputEl = ref<HTMLTextAreaElement | null>(null);
const choiceWriter = createChoiceWriter(() => draftSlotId, persistDraft, () => {
  closeHistory();
  inputEl.value?.focus({ preventScroll: true });
});
const writing = choiceWriter.active;
const writeGuard = createChoiceGuard();
const editorText = computed({
  get: () => writing.value?.block.freeText ?? input.value,
  set: (v:string) => { if (writing.value) writing.value.block.freeText = v; else if (v !== input.value) editDraft(v); },
});
watch(writing, () => nextTick(resizeInput));
const writeLabel = computed(() => {
  const t = writing.value;
  if (!t) return '';
  const choices = t.block.picked.map(i=>t.block.items[i]?.title).join('、');
  return choices || t.block.items.find(item=>item.opens)?.title || '补充说明';
});
// 01 输入框运行时：中文输入法、草稿、历史、Enter 偏好、恢复、展开编辑
const isComposing = ref(false);
const enterPref = ref<EnterBehavior>('send');
const COMPOSER_TEXT_LIMIT = 2000;
const lastClearedInput = ref('');
const historyVisible = ref(false);
const historyEl = ref<HTMLElement | null>(null);
// Arrow navigation previews an old action. Only an edit or an explicit pick replaces the draft.
let historyPreview: { index: number; draft: string; shown: string } | undefined;
const currentDraft = () => historyPreview?.draft ?? input.value;
const expandedEditorOpen = ref(false);
const settingsOpen = ref(false);
const settingsVisible = ref(false); // 设置页 Transition 完成后为 true
const transport = ref<'running' | 'paused' | 'idle'>('idle');
const recordEditBusy = ref(false);
let recordEditAlive = true;
onBeforeUnmount(() => { recordEditAlive = false; });
const toolsInFlight = ref(false);
// 只标记引擎已确认的重试，不用等待时长猜测；按回复组隔离，不写入存档。
const retryWaitGroup = shallowRef<Group | null>(null);
const toast = ref('');
const toastAction = ref<{ label: string; run: () => void } | null>(null);
const screen = ref<'home' | 'game'>('home');
// 存档已并入设置抽屉的存档子页（唯一存档页），不再有独立存档页；各入口统一打开抽屉存档子页。
const activeTab = ref<'story' | 'xiuxian' | 'reader' | 'tujian' | 'more'>('story');
const visited = reactive(new Set<string>())
watch(activeTab, tab=>visited.add(tab), {flush:'sync'})
/* perf：切页 rise-in 只播首次进入——v-show 切 display 会重启动画，
   复访页签加 .pane-settled 关掉，内容即时到位。 */
const enteredTabs = new Set<string>(['story'])
const settledTabs = reactive(new Set<string>())
watch(activeTab, tab=>{
  if (enteredTabs.has(tab)) settledTabs.add(tab);
  else enteredTabs.add(tab);
}, {flush:'sync'})
/* perf：等当前帧真正画完再跑重活（双 rAF：第二帧回调在首帧绘制之后）。
   发送/选项先上屏气泡+thinking，持久化与开跑延后一帧。 */
function afterPaint(fn: () => void) {
  requestAnimationFrame(() => requestAnimationFrame(fn));
}
const settingsMounted=ref(false)
watch(settingsOpen,open=>{if(open)settingsMounted.value=true})
// 设置页关闭时立即重置 visible 状态，避免下次打开时底栏被提前 inert
watch(settingsOpen, open => { if (!open) settingsVisible.value = false; });

// 看门狗：settingsOpen=true 后 12s 内 settingsVisible 仍 false => 自动回滚并提示（慢网 chunk 不能 800ms 误杀）
let settingsWatchdog: ReturnType<typeof setTimeout> | null = null;
watch(settingsOpen, open => {
  if (open) {
    // 启动看门狗
    settingsWatchdog = setTimeout(() => {
      if (settingsOpen.value && !settingsVisible.value) {
        // 12s 后设置页仍未显示，回滚状态并提示
        console.error('[watchdog] 设置页加载超时，自动回滚');
        settingsOpen.value = false;
        settingsMounted.value = false;
        notify('设置页加载失败，请重试');
      }
    }, 12000);
  } else {
    // 设置页正常关闭，清除看门狗
    if (settingsWatchdog) {
      clearTimeout(settingsWatchdog);
      settingsWatchdog = null;
    }
  }
});

// settingsVisible 变 true 时也清除看门狗（设置页正常显示）
watch(settingsVisible, visible => {
  if (visible && settingsWatchdog) {
    clearTimeout(settingsWatchdog);
    settingsWatchdog = null;
  }
});
const readerImmersive = ref(false);
// The persisted bookmark intentionally stores no DOM nodes. Keep one visible
// word only for this same mounted story view while the reader visits another
// in-app tab; phone rotation/reflow must not reuse the old pixel position.
let offTabStoryWord: { slot: string; anchor: ScrollAnchor } | undefined;

// 2b：切页时保存/恢复阅读位置
watch(activeTab, (newTab, oldTab) => {
  const slot = activeSlot();
  if (!slot) return;

  // Capture before v-show hides the DOM, and while the player really was
  // reading. Following, a stale slot, and a removed paragraph use the old path.
  if (oldTab === 'story') {
    const feed = storyFeed.value;
    const live = feed?.clientHeight && scrollMachine.value.mode === 'reading' ? captureAnchor(feed, true) : null;
    offTabStoryWord = feed && live && hasLiveGlyph(feed, live) ? { slot: slot.id, anchor: live } : undefined;
    if (feed && live) {
      scrollAnchor.value = live;
      // Switching views ends the old reading gesture. Its short grace period
      // must not veto a quick return; a fresh user scroll can still veto it.
      userGestureUntil = 0;
      pendingReaderIntent = false;
      markSelfScroll(feed);
    }
    persistReadingPosition();
  }

  // 进入叙事页时恢复位置（unless following mode）
  if (newTab === 'story') {
    const parked = offTabStoryWord;
    offTabStoryWord = undefined;
    nextTick(() => {
      const feed = storyFeed.value;
      if (!feed?.clientHeight || activeTab.value !== 'story' || activeSlot()?.id !== slot.id) return;

      const sameLiveWord = parked?.slot === slot.id && hasLiveGlyph(feed, parked.anchor);
      const savedAnchor = sameLiveWord ? parked.anchor : loadReadingPosition(slot.id);
      if (savedAnchor) {
        if (sameLiveWord) markSelfScroll(feed);
        scrollAnchor.value = savedAnchor;
        void restoreSavedViewport(feed, savedAnchor);
      }
    });
  }
});
let toastTimer: ReturnType<typeof setTimeout> | null = null;

interface Group { userEcho?: string; apiAction?: boolean; awaitingSave?: readonly Extract<MessagePart, { kind: 'composition' }>[]; interrupted?:boolean; withdrewPanel?:boolean; userIndex?:number; meta?: boolean; id: number; blocks: GameBlock[]; userText: string | null; userImages: string[]; thinking: boolean; feedback?: TurnFeedback; assistantIndex?: number; compositions?: readonly Extract<MessagePart, { kind: 'composition' }>[]; draftKeep?: InteractiveDraft[] }
const groups = reactive<Group[]>([]);
/* K3 宿主三件（延续/归档/虚拟）：跨轮面板播种 + 分段归档计数 + 虚拟守恒核对。
 * 只读登记与已声明键播种，不改存档/渲染；重扫幂等，流式每帧可调。 */
const k3HostStats = shallowRef<K3HostStats | null>(null);
const k3Host = new K3HostSession();
function resetK3() { k3Host.reset(); k3HostStats.value = null; }
// Only the current tail publication can use the append-only contract. All
// removals, rollback and feed rebuild paths reset K3 before touching history.
function syncK3(published?: Group) {
  try { k3HostStats.value = published && groups.at(-1) === published ? k3Host.syncPublishedAppend(groups) : k3Host.syncAppend(groups); }
  catch { resetK3(); /* K3 登记失败不拦叙事 */ }
}
onBeforeUnmount(resetK3);

/* ── U05 窗口化阅读（接入点） ───────────────────────────────────────────────
 * 渲染模型：组 → 段（spacer/group）。活动组有上限（MAX_ACTIVE），短篇（≤ SHORT_STORY_LIMIT）
 * 全渲染与旧路径逐像素等价；锚点由我们托管（.feed overflow-anchor:none，禁掉浏览器原生锚定）。
 * 纯逻辑全在 viewport/window.ts 里，这里只做 DOM 接线。 */
const viewportWindow = new ViewportWindow();
const groupIds=computed(()=>groups.map(g=>g.id))
let indexedIds:readonly number[]|undefined,indexedGap=-1
const basePins=computed(()=>computePins(viewportPinInputs(),{
  liveIndex:groups.length-1,characterPhase:state.value.phase==='character'
}))
const viewportPlan = shallowRef<WindowPlan | null>(null);
const viewportGap = ref(40);
/** 实际渲染的段序列。计划还没算出来时用有界兜底窗口，绝不留空（首屏不闪空）。 */
const viewportSegments = computed<ViewportSegment[]>((previous) => {
  const plan = viewportPlan.value;
  if (!plan || plan.groupCount !== groups.length) return fallbackSegments(groups.length, viewportGap.value);
  // 实组高度归 DOM 管，只有组身份或空档范围/高度变化才需重绘。
  const next = plan.segments;
  return previous && previous.length === next.length && next.every((s,i) => {
    const p = previous[i];
    return s.type === 'group' ? p.type === 'group' && s.index === p.index
      : p.type === 'spacer' && s.start === p.start && s.end === p.end && s.height === p.height;
  }) ? previous : next;
});
let viewportFrame = 0, viewportApplying = false, viewportNeedsMeasure = true;
let viewportDirection = 0, viewportLastTop = 0;
let viewportPinOverflows = 0;
// 用户手势时钟：手指/滚轮动过之后一段时间内，吸底与锚点补偿一律让位。
// 没有它会出现死循环——上滑触发 scheduleViewport，updateViewport 在 following
// 模式把视图吸回底部并续上 120ms 程序滚动窗口，窗口内的用户滚动又不翻
// reading，于是怎么滑都滑不动（创角表单在场、内容频繁重排时最明显）。
let userGestureUntil = 0;
const userGesturing = () => performance.now() <= userGestureUntil;
// D1：自写 scrollTop 的落点登记。scroll 事件位置偏离落点超容差 = 外部滚动
// （键盘/滚动条/程序跳位），不靠时间窗猜，见 viewport/scrollIntent.ts。
let viewportExpectedTop: number | null = null;
// 刷新/载入恢复阅读位置期间：禁止吸底与锚点过期重捕获。开机 feed 先落底
// （following），恢复的 updateViewport 若按当前位置判锚点过期、或贴底翻
// following 清锚，随后吸底就把中段位置冲回卷尾（v1.3.149 真机刷新跳底）。
let restoringViewport = false;
let viewportSettleTimer: ReturnType<typeof setTimeout> | null = null;
function markSelfScroll(feed: HTMLElement) {
  viewportExpectedTop = feed.scrollTop;
}
// 外部/手势滚动期间补偿让位；停稳后补一次 updateViewport 做锚点补偿与窗口收尾。
function scheduleViewportSettle() {
  if (viewportSettleTimer) clearTimeout(viewportSettleTimer);
  const wait = Math.max(50, userGestureUntil - performance.now() + 50);
  viewportSettleTimer = setTimeout(() => {
    viewportSettleTimer = null;
    if (!userGesturing() && !settingsOpen.value && !drawerOpen.value) pinSettledWord();
    scheduleViewport();
  }, wait);
}
let viewportObserver: ResizeObserver | null = null;
const viewportObserved = new Set<HTMLElement>();
/** IME 组字中的组 id → 宽限到期时间戳（组字结束后仍保守 pin 一会儿，等草稿落定）。 */
const composingGroups = new Map<string, number>();
/** 文本高度估算器：按实测样本在线校准，供预热时精修未挂载组的高度。 */
const heightEstimator = new HeightEstimator();

/**
 * 本地预热（read-ahead）：窗口移动方向上相邻未挂载组，按本地已解析内容精修高度估算。
 * 纯本地同步计算，不调模型、不联网；走有界调度（并发上限 + 缓存上限）与过期取消。
 */
const localReadAhead = new ReadAhead<number>((i, { signal }) => {
  if (signal.aborted) return 0;
  const g = groups[i];
  if (!g) return 0;
  const base = g.userText ? 44 : 0;   // 用户气泡的固定部分（padding + 行高）
  return heightEstimator.estimate(groupCharCount(i), base);
}, {
  maxPending: 4,
  maxEntries: 24,
  maxChars: 4344000,
  sizeOf: () => 1,
  onReady: (i, value) => {
    if (value === undefined) return;
    if (viewportWindow.refine(i, value)) scheduleViewport();
  },
});

/**
 * 兜底段序列：计划还没跟上这一帧时用。
 * 短篇全渲染；长篇沿用上一次的挂载集（并补上末组 live），不让画面跳回开头。
 */
function fallbackSegments(count: number, gap: number): ViewportSegment[] {
  if (count <= 0) return [];
  if (count <= SHORT_STORY_LIMIT) return groups.map((_, i) => ({ type: 'group' as const, index: i, height: 0 }));
  const prev = viewportPlan.value?.active ?? [];
  const active = [...new Set([...prev.filter(i => i >= 0 && i < count - 1), count - 1])].sort((a, b) => a - b);
  if (!active.length) {
    for (let i = 0; i < Math.min(MAX_ACTIVE, count - 1); i++) active.push(i);
    active.push(count - 1);
  }
  // 索引还没跟上这一帧，先按估算高度铺占位，下一帧由计划接管。
  const est = ESTIMATE_HEIGHT + gap;
  const segments: ViewportSegment[] = [];
  let cursor = 0;
  for (const i of active) {
    if (i > cursor) { segments.push({ type: 'spacer', start: cursor, end: i, height: (i - cursor) * est }); cursor = i; }
    segments.push({ type: 'group', index: i, height: 0 });
    cursor = i + 1;
  }
  if (cursor < count) segments.push({ type: 'spacer', start: cursor, end: count, height: (count - cursor) * est });
  return segments;
}

function viewportGroupId(target: EventTarget | null) {
  return target instanceof Element ? target.closest<HTMLElement>('[data-group-id]')?.dataset.groupId : undefined;
}
/** 仍在组字宽限内的组 id（组字结束后再保守 pin 一小会儿，等草稿落定）。 */
function activeComposingIds(now: number): Set<string> {
  const live = new Set<string>();
  for (const [id, until] of composingGroups) {
    if (until > now) live.add(id); else composingGroups.delete(id);
  }
  return live;
}
function onFeedComposition(e: CompositionEvent) {
  const id = viewportGroupId(e.target); if (!id) return;
  // 组字结束后也不立刻放掉：宽限期内该组一直 pin，组字与草稿都不会丢。
  composingGroups.set(id, performance.now() + 3000);
  scheduleViewport();
}
/** 组内容字数（估高用；只数本地已解析文本，不调模型）。 */
function groupCharCount(index: number): number {
  const g = groups[index]; if (!g) return 0;
  let chars = (g.userEcho ?? g.userText ?? '').length;
  for (const b of g.blocks) {
    const t = (b as { text?: string }).text;
    if (typeof t === 'string') chars += t.length;
  }
  return chars;
}
/** 组参与 pin 判定所需的最小信息。 */
function viewportPinInputs(): PinInput[] {
  const last = groups.length - 1;
  return groups.map((g, i) => ({
    id: g.id,
    hasDraft: !!g.draftKeep?.length,
    // 历史 composition 是已结算回放（inert），卸载安全；只有近端未结算的才 pin，
    // 否则长篇里每个带组件的组都常驻，活动集上限形同虚设。草稿/焦点/组字仍全程 pin。
    hasComposition: i >= last - 16 && !!g.compositions?.length,
    // 仍未决定的交互块可能攥着组件私有未提交状态：近端一律 pin，历史已结算的卸载安全。
    hasOpenInteraction: i >= last - 16 && g.blocks.some(b => {
      if (b.type !== 'choices' && b.type !== 'proposal' && b.type !== 'form') return false;
      const x = b as { done?: boolean; sent?: string | null };
      return !x.done && !x.sent;
    }),
  }));
}
/** 量已挂载组的盒高（组内首个兄弟节点顶 → 末个兄弟节点底），回填索引并校准估算器。 */
function measureMounted(inner: HTMLElement): boolean {
  const nodes = mountedGroups(inner);
  const boxes = new Map<string, { top: number; bottom: number }>();
  const mounted = new Set(nodes);
  const boundary = readingBoundary(scrollAnchor.value);
  if (boundary && inner.contains(boundary)) {
    mounted.add(boundary);
    if (!viewportObserved.has(boundary)) {
      viewportObserver?.observe(boundary, { box: 'border-box' });
      viewportObserved.add(boundary);
    }
  }
  for (const node of viewportObserved) if (!mounted.has(node)) { viewportObserver?.unobserve(node); viewportObserved.delete(node); }
  for (const node of nodes) {
    if (!viewportObserved.has(node)) { viewportObserver?.observe(node); viewportObserved.add(node); }
    const id = node.dataset.groupId; if (!id) continue;
    const rect = node.getBoundingClientRect();
    // 用户独占一组时，隐藏的空回复 rect.bottom 为 0：不能拿它和负坐标合算数万像素的假高度。
    if (rect.height <= 0) continue;
    const b = boxes.get(id);
    if (b) { if (rect.bottom > b.bottom) b.bottom = rect.bottom; }
    else boxes.set(id, { top: rect.top, bottom: rect.bottom });
  }
  let changed = false;
  for (const [id,box] of boxes) {
    const i = viewportWindow.indexOfId(id);
    if (i < 0 || box.bottom <= box.top) continue;
    const h = box.bottom - box.top;
    if (viewportWindow.measure(i, h)) changed = true;
    heightEstimator.sample(groupCharCount(i), h);
  }
  return changed;
}
/** feed 内容里第一组（索引原点）的位置：视口顶的索引坐标 = scrollTop - base。 */
function viewportContentBase(feed: HTMLElement, inner: HTMLElement): number {
  const first = inner.querySelector<HTMLElement>('[data-group-id], .viewport-spacer');
  if (!first) return 0;
  const feedRect = feed.getBoundingClientRect();
  const innerRect = inner.getBoundingClientRect();
  return feed.scrollTop + (first.getBoundingClientRect().top - innerRect.top) + (innerRect.top - feedRect.top);
}
function setFeedScrollTop(feed: HTMLElement, top: number) {
  const previous = feed.style.scrollBehavior;
  feed.style.scrollBehavior = 'auto';
  feed.scrollTop = Math.max(0, top);
  feed.style.scrollBehavior = previous;
  markSelfScroll(feed);
}
/** 落到真文末（用真实 scrollHeight，不用索引估算）。 */
function scrollFeedToBottom(feed: HTMLElement) {
  const previous = feed.style.scrollBehavior;
  feed.style.scrollBehavior = 'auto';
  feed.scrollTop = feed.scrollHeight;
  feed.style.scrollBehavior = previous;
  markSelfScroll(feed);
}
function scheduleViewport() {
  // 待执行的 rAF 本身就是脏标记；不能在消费它后无条件再排一次。
  if (viewportFrame) return;
  viewportFrame = requestAnimationFrame(() => { viewportFrame = 0; void updateViewport(); });
}
let restoreToken = 0;
async function restoreSavedViewport(feed: HTMLElement, anchor: ScrollAnchor) {
  if (!groups.length) return;
  const token = ++restoreToken;
  restoringViewport = true;
  scrollMachine.value = { ...scrollMachine.value, mode: 'reading' };
  scrollAnchor.value = anchor;
  try {
    await updateViewport();
    // 稳定身份优先认组下标（组 id 是会话序号，载入次数不同会错位）；
    // 旧锚无下标才走 id/绝对位置降级。
    const i = anchor.groupIndex !== undefined && anchor.groupIndex >= 0 && anchor.groupIndex < groups.length
      ? anchor.groupIndex
      : viewportWindow.resolveAnchorIndex(anchor.id, anchor.absoluteTop, (anchor.v ?? 0) >= 2);
    const resolved: ScrollAnchor = { ...anchor, id: String(viewportWindow.idAt(i) ?? anchor.id), groupIndex: i, v: ANCHOR_FORMAT };
    scrollAnchor.value = resolved;
    // 恢复不是一帧的事：窗口换段后实测高回填、spacer 收缩，scrollHeight
    // 会在几帧内塌一截，浏览器把 scrollTop 钳到底，单次落位就被冲掉
    // （v1.3.151 复验：桌面手机中段刷新都跳）。恢复期内逐帧按锚重落，
    // 直到位置与总高连续三帧稳定；用户一动手立刻让位。
    let stable = 0, lastHeight = -1, lastTop = -1;
    for (let frame = 0; frame < 240 && stable < 5; frame++) {
      if (token !== restoreToken || userGesturing()) break;
      setFeedScrollTop(feed, viewportWindow.contentOffsetOf(i));
      await updateViewport();
      if (!restoreAnchor(feed, resolved)) setFeedScrollTop(feed, viewportWindow.contentOffsetOf(i));
      markSelfScroll(feed);
      await new Promise<void>(r => requestAnimationFrame(() => r()));
      const top = feed.scrollTop, height = feed.scrollHeight;
      // 锚点组真到预期位置才算稳定：被 scrollHeight 钳在卷尾时位置也
      // 「稳定」，但那不是恢复成功（估算高塌陷期间最容易误判）。
      const el = feed.querySelector<HTMLElement>(`[data-group-index="${i}"]`);
      const reached = !!el && Math.abs((el.getBoundingClientRect().top - feed.getBoundingClientRect().top) - (resolved.viewportOffset - (resolved.groupOffset ?? 0))) <= 2;
      if (reached && Math.abs(top - lastTop) <= 1 && height === lastHeight) stable++;
      else stable = 0;
      lastTop = top; lastHeight = height;
    }
    if (token !== restoreToken) return;
    // 落位后补上只在本次阅读有效的段落锚。
    scrollAnchor.value = captureAnchor(feed) ?? resolved;
    markSelfScroll(feed);
    // 恢复时忽略程序滚动；落点稳定后可能不再产生 scroll 事件，只同步回底入口。
    if (storyFeed.value === feed && feed.clientHeight && scrollMachine.value.mode === 'reading') {
      showJump.value = distanceFromBottom(feed) > followThreshold;
    }
  } finally { if (token === restoreToken) restoringViewport = false; dockLastScrollY = feed.scrollTop; dockAccum = 0; }
}
// 预绘制补偿与换段补偿共用同一写入口；布局位移不应算成手指下滑收起底栏。
function compensateReading(feed: HTMLElement, anchor: ScrollAnchor) {
  const before = feed.scrollTop;
  if (!restoreAnchor(feed, anchor)) return;
  const amount = Math.abs(feed.scrollTop - before);
  if (!amount) return;
  dockLastScrollY = feed.scrollTop;
  markSelfScroll(feed);
  feed.dataset.viewportCompensation = String(Math.round(amount));
}
function holdPrefix(segments: ViewportSegment[], prior: ViewportSegment[] | undefined, pin: number, shift: number, gap: number) {
  if (Math.abs(shift) <= .5) return;
  const i = segments.findIndex(s => s.type === 'spacer' && s.end <= pin);
  const spacer = segments[i], old = prior?.[i];
  if (spacer?.type !== 'spacer') return;
  // 消除同一空档反复测量的亚像素噪声，避免长按滚动时正文逐帧滑移。
  const size = Math.max(gap, spacer.height + shift);
  spacer.height = old?.type === 'spacer' && old.start === spacer.start && old.end === spacer.end
    && Math.abs(old.height - size) < 1 ? old.height : size;
}
async function updateViewport(forceTail = false) {
  const feed = storyFeed.value, inner = feedInner.value;
  if (!feed || !inner) return;
  if (viewportApplying) { scheduleViewport(); return; }
  if (!groups.length) { viewportPlan.value = null; return; }
  const viewportHeight = feed.clientHeight;
  if (!viewportHeight) return;  // 面板不可见：等可见了再算，别把窗口算塌
  if (!forceTail) { restoreReaderWidth(feed); pauseAutoFollowingField(feed); }
  viewportApplying = true;
  try {
    const gap = parseFloat(getComputedStyle(inner).rowGap) || 0;
    if (gap !== viewportGap.value) viewportGap.value = gap;
    if(indexedIds!==groupIds.value||indexedGap!==gap){
      viewportWindow.setGroups(groupIds.value,gap)
      indexedIds=groupIds.value
      indexedGap=gap
    }
    // 先量旧窗口里已经挂着的组（高度回填后计划才准）。
    if (viewportNeedsMeasure) { measureMounted(inner); viewportNeedsMeasure = false; }
    const pins=basePins.value.slice()
    const dynamic=new Set(activeComposingIds(performance.now()))
    for (const {cue} of currentRevisions.value.values()) if (cue) dynamic.add(String(cue.groupId))
    const focus=viewportGroupId(document.activeElement)
    if(focus)dynamic.add(focus)
    for(const id of dynamic){
      const index=viewportWindow.indexOfId(id)
      if(index>=0&&!pins.includes(index))pins.push(index)
    }
    const reading = !forceTail && (restoringViewport || scrollMachine.value.mode === 'reading');
    // D1：手势/外部滚动进行中（键盘平滑、滚动条拖拽、程序跳位、触摸惯性），
    // 锚点按当前位置现捕获，补偿让位——按旧锚点 restore 会把视图拉回、
    // 还会取消平滑滚动动画。停稳后 scheduleViewportSettle 补补偿。
    const drifted = hasScrollDrift(feed.scrollTop, viewportExpectedTop);
    if (drifted) userGestureUntil = Math.max(userGestureUntil, performance.now() + 400);
    const gesturing = userGesturing();
    let anchor = reading
      ? (restoringViewport ? scrollAnchor.value
        : (viewportPanelAnchor ?? (gesturing ? (captureAnchor(feed) ?? scrollAnchor.value) : (scrollAnchor.value ?? captureAnchor(feed)))))
      : null;
    if (anchor && gesturing) scrollAnchor.value = anchor;
    if (anchor && !restoringViewport && !gesturing && !drifted
      && Math.abs(feed.scrollTop - (anchor.absoluteTop - anchor.viewportOffset)) > 2) {
      const fresh = captureAnchor(feed);
      if (fresh) { anchor = fresh; scrollAnchor.value = fresh; }
      // 停稳时已在底部附近：回 following，按钮藏起，新内容继续吸底。
      if (distanceFromBottom(feed) <= followThreshold) {
        scrollMachine.value = { ...scrollMachine.value, mode: 'following', lastScrollTop: feed.scrollTop };
        scrollAnchor.value = null;
        anchor = null;
        showJump.value = false;
      }
    }
    // 手势内不写 scrollTop。按组锚把上方估高→实高的前缀差暂借给占位，停稳再补偿。
    const pin = anchor ? viewportWindow.indexOfId(anchor.id) : -1;
    if (pin >= 0 && !pins.includes(pin)) pins.push(pin);
    const base = viewportContentBase(feed, inner);
    // 停稳首帧仍按锚点换算索引坐标；归还占位前的 scrollTop 可能偏出一屏，
    // 若按它选窗口，补偿落点旁正在读的几段会被卸载一帧。只有手势中才借占位。
    const anchored = pin >= 0 && !restoringViewport && groups.length > SHORT_STORY_LIMIT
      && anchor!.viewportOffset < viewportHeight;
    const holding = anchored && gesturing;
    const prior = holding ? viewportPlan.value?.segments : undefined;
    const offset = anchored ? anchor!.absoluteTop - (anchor!.groupOffset ?? 0) - base : 0;
    const shift = anchored ? offset - viewportWindow.contentOffsetOf(pin) : 0;
    const beforeTop = anchor && !gesturing ? feed.scrollTop : -1;
    const scrollTop = (forceTail || (!restoringViewport && autoStick.value && !userGesturing()))
      ? Math.max(0, viewportWindow.contentHeight - viewportHeight)
      : Math.max(0, feed.scrollTop - base - shift);
    const plan = viewportWindow.plan({ scrollTop, viewportHeight, direction: viewportDirection, pins });
    if (holding) holdPrefix(plan.segments, prior, pin, shift, gap);
    if (plan.pinOverflow) viewportPinOverflows++;
    viewportPlan.value = plan;
    feed.dataset.viewportActive = String(plan.active.length);
    if (k3HostStats.value) {
      feed.dataset.k3Segments = String(k3HostStats.value.segments);
      feed.dataset.k3Continued = String(k3HostStats.value.continued);
      feed.dataset.k3Rejected = String(k3HostStats.value.rejected);
    }
    feed.dataset.viewportPinOverflows = String(viewportPinOverflows);
    await nextTick();
    // 新挂载的组再量一次；高度变了段高（spacer）跟着重算。
    if (measureMounted(inner)) {
      const segments = viewportWindow.segmentsFor(plan.active);
      if (holding) holdPrefix(segments, prior, pin, offset - viewportWindow.contentOffsetOf(pin), gap);
      viewportPlan.value = { ...plan, segments };
      await nextTick();
      scheduleViewport();
    }
    // D1：外部跳位可能落在未挂载区，换段前捕获的锚点组是错的；
    // 窗口挪过来、量完高之后按当前位置重捕获，停稳补偿才不拉偏。
    if (anchor && gesturing && anchor!==viewportPanelAnchor) {
      const fresh = captureAnchor(feed);
      if (fresh) { anchor = fresh; scrollAnchor.value = fresh; }
    }
    // 换段 / 改高之后按锚点补偿：锚点上方的高度差一并补回，阅读位置不动。
    if (anchor && gesturing) {
      scheduleViewportSettle();
    } else if (anchor && !restoringViewport && isAnchorStale(feed.scrollTop, anchor)
      && !(beforeTop > feed.scrollTop && distanceFromBottom(feed) <= 1 && !isAnchorStale(beforeTop, anchor))) {
      // 过期锚点不恢复（滚轮上翻后被拉回的最后一道门）：按当前位置重捕获。
      const fresh = captureAnchor(feed);
      if (fresh) { anchor = fresh; scrollAnchor.value = fresh; }
    } else if (anchor) {
      compensateReading(feed, anchor);
      scrollAnchor.value = anchor;
    } else if (forceTail || (!restoringViewport && autoStick.value)) {
      if (!forceTail && userGesturing()) scheduleViewportSettle();
      else scrollFeedToBottom(feed);
    }
    markSelfScroll(feed);
    if (!forceTail && scrollMachine.value.mode==='reading') showJump.value=distanceFromBottom(feed)>followThreshold;
    localReadAhead.reconcile(nextIndices(plan.start, plan.end, groups.length, viewportDirection).filter(i => !plan.active.includes(i)));
  } finally {
    viewportApplying = false;
  }
}
const reader = computed(() => readChapters(state.value));
const storyHead = computed(() => {
  const chapters = reader.value.chapters;
  const current = chapters[chapters.length - 1];
  const opening = state.value.phase === 'character';
  const number = opening ? 0 : (current?.number ?? 1);
  return {
    volume: opening ? '序' : '第一卷',
    turn: number ? `第 ${String(number).padStart(2, '0')} 回` : '卷首',
    title: (!opening && current?.title?.trim()) || (xianxia.value ? '山门初启' : genre.value.label),
    trail: xianxia.value ? '青岚山' : genre.value.label,
    trailEnd: xianxia.value ? '山门' : '人生',
  };
});
// 此地：开局为山门（游戏定死的开场地点，不是推测）；此后只用结构化场景锚点的可信地点，
// 无可靠来源就留空、不显示（171 4c：不再从卷宗册名正则猜地名，不臆造）。
const placeText = computed(() => {
  if (xianxia.value && state.value.phase === 'character' && state.value.step === 0) return '青岚山 · 无名山门';
  return readSceneAnchor(state.value).place;
});
// 时辰：无可靠数据源，一律留空（不显「未记」占位）；与事实锚点共用同一只读口径。
const clockText = computed(() => readSceneAnchor(state.value).time);

const storyRail = computed(() => {
  const ch = readCharacter(state.value);
  const dao = typeof ch.道号 === 'string' ? ch.道号.trim() : '';
  const name = typeof ch.姓名 === 'string' ? ch.姓名.trim() : '';
  const realm = typeof state.value.cultivation?.realm === 'string' ? state.value.cultivation.realm.trim() : '';
  const called = dao || name;
  const recent = playerChronicleNotes(state.value.chronicle, state.value.genre, 3);
  return {
    chapter: storyHead.value.title,
    turn: storyHead.value.turn,
    place: placeText.value,
    clock: clockText.value,
    seal: called ? called.slice(0, 1) : '未',
    name: called || '尚未留名',
    meta: dao && name ? name : realm || (called ? '名籍已录' : '名籍未录'),
    recent,
  };
});
// Existing 图鉴 route, with an explicit category request (not a new router).
const pbCatalogFocus = shallowRef<{ category: SidebarCategory; revision: number }>();
let pbCatalogRevision = 0;
function openCatalogCategory(category: SidebarCategory) {
  drawerAction(() => { pbCatalogFocus.value = { category, revision: ++pbCatalogRevision }; activeTab.value = 'tujian'; });
}
const pbRecentOpen = ref(false);
const drawerOpen = ref(false);
let drawerCssWarned = false;
const drawerPage = ref<'main' | 'model'>('main');
const menuButton = ref<HTMLButtonElement | null>(null);
const drawerClose = ref<HTMLButtonElement | null>(null);
const drawerLayer = ref<HTMLElement | null>(null);
const drawerFocus = createOverlayFocus(() => drawerLayer.value);
function onDrawerKey(e: KeyboardEvent) {
  if (!drawerOpen.value) return;
  if (e.key === 'Escape') { e.preventDefault(); closeDrawer(); }
  else trapTabKey(e, drawerLayer.value);
}
const drawerEl = ref<HTMLElement | null>(null);
const drawerShadeEl = ref<HTMLElement | null>(null);
let drawerHistoryToken = 0;
function openDrawer() {
  if (drawerOpen.value) return;
  if (window.matchMedia('(min-width: 1024px)').matches) return; // 桌面侧栏常驻即导航，不再叠抽屉
  void import('./ui/theme/pb-r14.css').catch(() => { if (!drawerCssWarned) { drawerCssWarned = true; notify('抽屉样式载入失败，功能仍可使用，请检查网络后重开。'); } });
  drawerPage.value = 'main';
  history.pushState({ storyDrawer: true, drawerToken: ++drawerHistoryToken }, '');
  drawerOpen.value = true;
  document.addEventListener('keydown', onDrawerKey, true);
  nextTick(() => drawerFocus.activate(drawerClose.value));
}
function closeDrawer(fromHistory = false) {
  if (!drawerOpen.value) return;
  drawerOpen.value = false;
  drawerPage.value = 'main';
  document.removeEventListener('keydown', onDrawerKey, true);
  if (!fromHistory && history.state?.storyDrawer) history.go(history.state?.storyDrawerModel ? -2 : -1);
  // 焦点还给打开前的元素（原输入框等），没了才退菜单钮。
  nextTick(() => drawerFocus.deactivate(menuButton.value));
}
function openModelPage() { if (!drawerOpen.value || drawerPage.value === 'model') return; history.pushState({ storyDrawer: true, storyDrawerModel: true, drawerToken: drawerHistoryToken }, ''); drawerPage.value = 'model'; }
function drawerBack() { if (history.state?.storyDrawerModel) history.back(); else drawerPage.value = 'main'; }
function onDrawerPop() {
  if (!drawerOpen.value) return;
  // 迟到的旧 popstate（关后立刻重开）不能关掉新一代抽屉。
  const token = (history.state as { drawerToken?: number } | null)?.drawerToken;
  if (token !== undefined && token !== drawerHistoryToken && drawerPage.value !== 'model') return;
  if (drawerPage.value === 'model') drawerPage.value = 'main';
  else closeDrawer(true);
}
onMounted(() => window.addEventListener('popstate', onDrawerPop));
onBeforeUnmount(() => window.removeEventListener('popstate', onDrawerPop));
function drawerAction(action: () => void) {
  closeDrawer(); action();
}
function openDrawerTypography() { settingsPage.value = 'reading'; settingsOpen.value = true; }
function selectDrawerModel(model: string) {
  if (isHostProfile(narrativeApi.value)) return;
  selectNarrativeModel(model);
  if (narrativeApi.value?.model === model) notify(`已切换到 ${model}，下一段开始生效`);
}
// 抽屉拖动跟手（P0-2）：pointer 事件 1:1 位移 + 遮罩联动，松手按位移/速度收尾。
// 纵向滚动靠 CSS touch-action: pan-y 分工；横向锁定后才 capture，按钮点击不受影响。
let drawerDrag: { id: number; x0: number; y0: number; x: number; t: number; vx: number; locked: boolean } | undefined;
function drawerDragReset() {
  drawerEl.value?.classList.remove('drawer-dragging');
  drawerShadeEl.value?.classList.remove('drawer-dragging');
  document.body.classList.remove('shell-dragging');
  if (drawerEl.value) drawerEl.value.style.transform = '';
  if (drawerShadeEl.value) drawerShadeEl.value.style.opacity = '';
}
function drawerPointerDown(e: PointerEvent) {
  if (!drawerOpen.value || e.pointerType === 'mouse' || !e.isPrimary) return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  drawerDrag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, t: e.timeStamp, vx: 0, locked: false };
}
function drawerPointerMove(e: PointerEvent) {
  const drag = drawerDrag;
  if (!drag || e.pointerId !== drag.id) return;
  const dx = e.clientX - drag.x0;
  const dy = e.clientY - drag.y0;
  if (!drag.locked) {
    if (Math.abs(dy) > 10 && Math.abs(dy) >= Math.abs(dx)) { drawerDrag = undefined; return; }
    if (dx > -8 || Math.abs(dx) <= Math.abs(dy)) return;
    drag.locked = true;
    drawerLayer.value?.setPointerCapture(e.pointerId);
    drawerEl.value?.classList.add('drawer-dragging');
    drawerShadeEl.value?.classList.add('drawer-dragging');
    document.body.classList.add('shell-dragging');
  }
  const dt = Math.max(1, e.timeStamp - drag.t);
  drag.vx = 0.7 * drag.vx + 0.3 * ((e.clientX - drag.x) / dt);
  drag.x = e.clientX;
  drag.t = e.timeStamp;
  const width = drawerEl.value?.offsetWidth || 1;
  const shift = Math.min(0, Math.max(-width, dx + 8)); // 锁定阈值补偿，锁定瞬间不跳 8px
  if (drawerEl.value) drawerEl.value.style.transform = `translateX(${shift}px)`;
  if (drawerShadeEl.value) drawerShadeEl.value.style.opacity = String(Math.max(0, 1 + shift / width));
}
function drawerPointerEnd(e: PointerEvent) {
  const drag = drawerDrag;
  drawerDrag = undefined;
  if (!drag || e.pointerId !== drag.id || !drag.locked) return;
  const width = drawerEl.value?.offsetWidth || 1;
  const dx = e.clientX - drag.x0;
  const shouldClose = e.type !== 'pointercancel' && (dx < -width * 0.35 || drag.vx < -0.45);
  // 收尾时长按剩余距离比例：拖到 90% 松手不等满程。
  const shiftNow = Math.min(0, Math.max(-width, dx + 8));
  const remaining = shouldClose ? width + shiftNow : -shiftNow;
  const settleMs = Math.round(Math.min(260, Math.max(110, 260 * remaining / width)));
  if (drawerEl.value) drawerEl.value.style.transitionDuration = `${settleMs}ms`;
  if (drawerShadeEl.value) drawerShadeEl.value.style.transitionDuration = `${settleMs}ms`;
  setTimeout(() => { if (drawerEl.value) drawerEl.value.style.transitionDuration = ''; if (drawerShadeEl.value) drawerShadeEl.value.style.transitionDuration = ''; }, settleMs + 60);
  // 先摘 dragging 类恢复 transition，再清内联值：从当前位移处接续动画，可打断。
  drawerEl.value?.classList.remove('drawer-dragging');
  drawerShadeEl.value?.classList.remove('drawer-dragging');
  document.body.classList.remove('shell-dragging');
  if (shouldClose) closeDrawer();
  requestAnimationFrame(drawerDragReset);
}
const readerMilestones = computed(() => activeTab.value === 'reader' ? readMilestones(state.value, reader.value.turns) : []);
const storyMilestones = computed(() => {
  const events = state.value.eventLog?.events;
  return screen.value === 'game' && activeTab.value === 'story' && Array.isArray(events) && events.some(isBreakthroughEvent)
    ? readStoryMilestones(state.value, reader.value.turns)
    : new Map<number, StoryMilestone[]>();
});
function milestonesFor(group: Group): StoryMilestone[] {
  return group.assistantIndex === undefined ? [] : storyMilestones.value.get(group.assistantIndex) ?? [];
}
function onMilestoneClick(event: MouseEvent, milestone: StoryMilestone) {
  const button = event.currentTarget;
  if (!(button instanceof HTMLElement)) return;
  cancelJumpScroll();
  // 2a 状态机集成：点击里程碑时设为 reading 模式
  scrollMachine.value = {
    ...scrollMachine.value,
    mode: 'reading',
  };
  jumpToMilestone(button, milestone);
}
const readerSlotId = computed(() => {
  return state.value.messages.length ? activeSlot()?.id ?? '' : '';
});
/* 创角提交的串行与恢复保护，交互入口由消息中的模型输出提供。 */
const creationGuard = new CreationCommitGuard();
/* U05-FAST 宿主合流：创角/人生意图统一经 IntentRouter（白名单→激活→幂等→版本→过期→校验→执行）。
   点击时重建 host context 取新 grant（防 TTL 过期）；历史已提交回执 seed 进账本防重复结算。 */
registerLifeHandler();
let pendingCreationIntent: { entry: Extract<MessagePart, { kind: 'composition' }>; scope: Scope; slot: SaveSlot; index: number; intent: string } | null = null;
let lastCreationIntentKey = '';
IntentRouter.register(createCreationHandlerFactory<{ snapshot: Record<string, unknown> }, { answers: Record<string, string> }>(
  CREATION_INTENT,
  params => params.snapshot && typeof params.snapshot === 'object' && !Array.isArray(params.snapshot) && Object.keys(params.snapshot).length
    ? { valid: true }
    : { valid: false, code: 'INVALID_PARAMS', message: '创角组件状态为空。' },
  () => {
    const pending = pendingCreationIntent;
    if (!pending?.entry.state) throw new IntentNotCommittedError('创角组件已提交或已过期。');
    const result = prepareCompositionSubmission(pending.entry.spec, pending.entry.state, pending.scope, { ...pending.slot, state: toRaw(state.value) }, getGenreMeta(state.value.genre).id, pending.intent);
    if (!result.ok) throw new IntentNotCommittedError(result.errors.join('；'));
    // S5 · 提交那一刻给状态拍快照：回执随提交一起走，存档里的决定回放时只按它走。
    onCreationSubmit({ text: result.text, answers: result.answers, context: result.context, composition: { messageIndex: pending.index, fenceIndex: pending.scope.fenceIndex, submitted: JSON.stringify(result.answers), ...(isRoomLocalState(pending.entry.state) ? { receipt: createReceipt(pending.entry.state).receipt } : {}) } });
    // onCreationSubmit 未真正受理（忙/校验未过/发送失败/转帮我填写）时抛错，router 不消费幂等键、可重试；
    // 该文案是哨兵：onCreationSubmit 内部已提示，dispatch 失败处理不再重复提示。
    if (!creationSubmitting.value) throw new IntentNotCommittedError('创角未提交，请重试。');
    return { answers: result.answers };
  },
));
/** 切档/读档/新开局/崩溃恢复：清账本后从存档 compositions 回执重建幂等键——submitted 登记 committed、uncertain 登记不确定账本（两种能力都登记，该围栏任一意图不得重提）。 */
function seedIntentLedger() {
  lastCreationIntentKey = '';
  IntentRouter.resetLedger();
  const slot = activeSlot();
  if (!slot) return;
  IntentRouter.seed(intentSeedReceipts(slot.id, state.value.messages, [CREATION_INTENT, LIFE_INTENT]));
}
/** 点击时以当前 state 重建 host context（新 grant 防 TTL），经 router 统一 dispatch。 */
function dispatchCompositionIntent(intent: string, snapshot: Record<string, unknown>, slot: SaveSlot, index: number, fenceIndex: number): IntentReceipt {
  const host = buildHostContext({ save: { ...slot, state: toRaw(state.value) }, genre: getGenreMeta(state.value.genre).id, messageId: String(index), fenceIndex });
  return IntentRouter.dispatch(intent, { snapshot }, { capabilities: host.capabilities, worldVersion: host.worldVersion, userInitiated: true, visible: true, disabled: false }, toRaw(state.value));
}
/** dispatch 返回 uncertain：立刻把不确定标记盖到存档回执并落盘，刷新/崩溃后 seed 恢复阻断（只留内存账本会丢）。落盘失败时内存账本仍阻断本会话，并明示。 */
async function persistUncertain(receipt: { submitted?: string; settlement?: 'uncertain'; uncertainAt?: number } | undefined, dispatched: IntentReceipt) {
  if (dispatched.settlement !== 'uncertain' || !receipt) return;
  if (stampUncertainSettlement(receipt, dispatched.at) && !(await saveStateConfirmed(state.value))) {
    notifyFailure('此操作结果不确定且未能保存阻断标记，请勿重复提交，先检查本机存储空间。');
  }
}
/* uncertain 核对释放（查账后玩家确认）：卡片 inert 阻断不变，玩家核对账目/行囊/
   状态后二选一——已生效落 committed 永久锁定、未生效才释放重试；取消/拿不准
   保持阻断。只对当前最后一张卡开放（旧卡已过期，释放了也提交不了，不误导）。 */
function canResolveUncertain(group: Group, entry: Extract<MessagePart, { kind: 'composition' }>) {
  if (entry.isolatedRecovery) return false;
  const index = group.assistantIndex;
  if (index === undefined || index !== state.value.messages.length - 1 || state.value.ended || transport.value !== 'idle') return false;
  const receipt = state.value.messages[index]?.compositions?.[entry.fenceIndex];
  return compositionUncertain(receipt) && !pendingLifeRequest(receipt);
}
function recordEditAvailable() {
  return recordEditAlive && !recordEditBusy.value && transport.value === 'idle' && !turnCompletion.value && !getSaveWriteBlockReason() && !isSavesCorrupt();
}
async function withScopedRecord<T extends object>(
  head: TurnHead, select: (s: GameState) => T | null | undefined,
  edit: (record: T, candidate: GameState) => boolean,
): Promise<ScopedEditResult> {
  if (!recordEditAvailable()) return 'busy';
  recordEditBusy.value = true;
  try {
    return await commitScopedRecord(head, head.state, select, edit,
      () => recordEditAlive && state.value === head.state && activeSlot() === head.slot);
  } finally { recordEditBusy.value = false; }
}
async function withCompositionRecord(head: TurnHead, index: number, fenceIndex: number, edit: (receipt: CompositionReceipt) => boolean): Promise<ScopedEditResult> {
  if (!recordEditAvailable()) return 'busy';
  recordEditBusy.value = true;
  try {
    return await commitCompositionRecord(head, head.state, index, fenceIndex, edit,
      () => recordEditAlive && state.value === head.state && activeSlot() === head.slot);
  } finally { recordEditBusy.value = false; }
}
function reportRecordFailure(result: ScopedEditResult, fallback: string) {
  notifyFailure(result === 'detached' ? '操作已经写入原存档，但当前页面已变化。请备份并重新载入，勿重复提交。' : getSaveWriteBlockReason() ?? fallback);
}
async function applyResolveUncertain(head: TurnHead, index: number, fenceIndex: number, resolution: UncertainResolution) {
  const select = (s: GameState) => s.messages[index]?.compositions?.[fenceIndex];
  const previewId = select(head.state)?.lifeRequest?.id;
  const result = await withScopedRecord(head, select, (receipt, candidate) => {
    if (candidate.phase === 'character') {
      // Only the exact backed-up receipt may be reviewed. Never promote an old form.
      const lock = creationBlocker(candidate.messages);
      if (candidate.ended || lock?.status !== 'uncertain' || lock.index !== index || lock.fenceIndex !== fenceIndex) return false;
    } else if (index !== candidate.messages.length - 1 && !pendingLifeRequest(receipt)) return false;
    return reviewLifeRequest(receipt, resolution) && resolveUncertainSettlement(receipt, resolution);
  });
  if (result !== 'saved') { reportRecordFailure(result, '核对未完成，仍保持暂停重复提交，请重新核对。'); return; }
  if (previewId) clearLifeResponsePreview(head.slot.id, previewId);
  if (recordEditAlive && state.value === head.state && activeSlot() === head.slot) seedIntentLedger();
  notify(resolution === 'confirmed-committed' ? '已按已生效锁定此卡。' : '已释放，可以重新提交。');
}
function askResolveUncertainAt(index: number, fenceIndex: number, resolution: UncertainResolution) {
  if (!recordEditAvailable()) return;
  const head = captureTurnHead(state.value);
  if (!head || !compositionUncertain(head.state.messages[index]?.compositions?.[fenceIndex])) return;
  const queued = head.state.messages[index]?.compositions?.[fenceIndex]?.lifeRequest?.phase === 'queued';
  if (queued && resolution === 'confirmed-committed') { notify('此行动尚未领取发送，不可标记已生效。'); return; }
  if (queued) {
    askConfirm({ title:'取消未发送的行动？', body:'该行动已保存但尚未领取发送。取消后可重新选择，系统不会自动补发。', confirmText:'取消待发送行动', action:()=>void applyResolveUncertain(head,index,fenceIndex,'confirmed-not-committed') });
    return;
  }
  if (resolution === 'confirmed-committed') {
    askConfirm({
      title: '确认这次操作已生效？',
      body: '请先核对账目、行囊与状态。确认后这张卡按已提交锁定，不能从这张卡再次提交。若其实未生效，这次操作就作废，只能在下方输入框重新说明。拿不准请取消，保持暂停。',
      confirmText: '已生效，锁定',
      action: () => void applyResolveUncertain(head, index, fenceIndex, resolution),
    });
  } else {
    askConfirm({
      title: '确认这次操作未生效？',
      body: '请先关闭其他仍在生成本轮的标签页，再核对账目、行囊与状态，确认没有扣账、没有拿到东西、状态也没变。确认后释放这张卡，可以重新提交。若其实已经生效，重新提交可能重复扣账。拿不准请取消，保持暂停。',
      danger: true, confirmText: '未生效，释放',
      action: () => void applyResolveUncertain(head, index, fenceIndex, resolution),
    });
  }
}
function askResolveUncertain(group: Group, entry: Extract<MessagePart, { kind: 'composition' }>, resolution: UncertainResolution) {
  if (!canResolveUncertain(group, entry) || group.assistantIndex === undefined) return;
  askResolveUncertainAt(group.assistantIndex, entry.fenceIndex, resolution);
}
/* 创角 uncertain 时模型卡不挂载，核对入口在创角提示区（同一裁决路径）。 */
function askResolveCreationUncertain(resolution: UncertainResolution) {
  const lock = creationLock.value;
  if (lock?.status !== 'uncertain' || transport.value !== 'idle' || state.value.ended) return;
  askResolveUncertainAt(lock.index, lock.fenceIndex, resolution);
}
function notifyIntentFailure(receipt: IntentReceipt, expiredText: string) {
  const code = receipt.error?.code;
  if (code === 'DUPLICATE') { notify('此操作已提交过。'); return; }
  if (code === 'UNCERTAIN' || receipt.settlement === 'uncertain') { notifyFailure('此操作结果不确定，已暂停重复提交，请核对账目后在卡片下方确认。'); return; }
  if (code === 'EXPIRED' || code === 'STALE_WORLD' || code === 'NOT_IN_WHITELIST' || code === 'NO_USER_ACTIVATION' || code === 'MAX_USES_EXHAUSTED' || code === 'UNKNOWN_CAPABILITY') { notify(expiredText); return; }
  if (receipt.error?.message && receipt.error.message !== '创角未提交，请重试。') notifyFailure(receipt.error.message);
}
const creationSubmitting = ref(false);
const creationDraftValues = ref<Record<string, string>>({});
let creationDraftContext: CreationValidationContext | undefined;
function onCreationDraft(values: Record<string, string>, context: CreationValidationContext) { creationDraftValues.value = values; creationDraftContext = context; }
// hostFillToken removed: 主持代填旁路已撤
const turnCompletion = shallowRef<Promise<void>>();
// 只允许最后一条已保存主持消息的交互提交；失败组、流式预览和历史回放不能获得提交权限。
const lastAssistantGroup = computed(() => {
  const index = state.value.messages.length - 1;
  for (let i = groups.length - 1; i >= 0; i--) if (groups[i]?.assistantIndex === index) return groups[i]!;
  return null;
});
const creationSlotId = computed(() => { void state.value; return activeSlot()?.id ?? ''; });
watch(creationSlotId,()=>{creationDraftValues.value={};creationDraftContext=undefined})
const currentCreationFields = computed(() => creationFields(state.value.genre));
const creationModelEntry = computed(() => {
  if (state.value.phase !== 'character') return null;
  const group = lastAssistantGroup.value;
  const index = group?.assistantIndex;
  const entries = group?.compositions ?? [];
  if (index === undefined || entries.length !== 1 || !entries[0].state) return null;
  if (!currentCreationReceipt(state.value, index, entries[0].fenceIndex, genre.value.id)) return null;
  // 显示与提交共用业务结构检查；自拟字段仍合法，不用固定骨架。非法卡片转显式恢复入口。
  return !entries[0].isolatedRecovery && inspectCreation(entries[0].spec, genre.value.id).complete ? entries[0] : null;
});
const creationLock = computed(() => state.value.phase === 'character' ? creationBlocker(state.value.messages) : undefined);
const creationBusy = computed(() => recordEditBusy.value || transport.value !== 'idle' || !!turnCompletion.value || creationSubmitting.value);
const creationRecoveryVisible = computed(() => canRequestCreationRecovery({
  phase: state.value.phase, ended: !!state.value.ended,
  idle: !!creationSlotId.value && genreSupported.value && !creationBusy.value && !preparingWrite.value && !saveRetryTurn.value && !retryTurn.value,
  hasPanel: !!creationModelEntry.value || groups.some(g => g.blocks.some(b => b.type === 'widget')), messages: state.value.messages,
}));
// A host draft does not grant a model panel receipt or advance the save.
const manualCreationOpen = ref(false);
const manualCreationValues = ref<Record<string,string>>({});
const manualDraftFailed = ref(false);
const manualDraftKey = computed(() => creationDraftKey(creationSlotId.value, genre.value.id, state.value.mechanism) + ':manual');
const manualCreationPlan = computed(() => buildCreationPlan(currentCreationFields.value, []));
const manualEligible = computed(() => canRequestCreationRecovery({
  phase: state.value.phase, ended: !!state.value.ended,
  idle: !!creationSlotId.value && genreSupported.value && !savesCorrupt.value && !creationBusy.value && !preparingWrite.value && !saveRetryTurn.value,
  hasPanel: !!creationModelEntry.value || groups.some(g => g.blocks.some(b => b.type === 'widget')), messages: state.value.messages,
}));
function closeManualCreation() { manualCreationOpen.value = false; }
watch([manualDraftKey, () => state.value.phase], closeManualCreation);
function openManualCreation(event: MouseEvent) {
  if (!event.isTrusted || !manualEligible.value) return;
  manualCreationValues.value = loadCreationDraft(manualDraftKey.value);
  manualDraftFailed.value = false;
  manualCreationOpen.value = true;
  nextTick(() => document.getElementById('manual-creation-title')?.focus());
}
function updateManualCreation(key: string, event: Event) {
  if (!manualCreationOpen.value || !manualEligible.value) return;
  manualCreationValues.value[key] = (event.target as HTMLInputElement).value;
  manualDraftFailed.value = !saveCreationDraft(manualDraftKey.value, manualCreationValues.value);
}
function submitManualCreation(event: Event) {
  if (!event.isTrusted || !manualCreationOpen.value || !manualEligible.value) return;
  const answers: Record<string,string> = Object.create(null);
  for (const field of manualCreationPlan.value.fields) {
    const value = manualCreationValues.value[field.key]?.trim() || '';
    if (field.required && (!value || isPlaceholderValue(value))) { notifyFailure('请填写「' + field.label + '」。'); return; }
    if (value) answers[field.key] = value;
  }
  onCreationSubmit({ answers, host: HOST_CREATION, context: { allowEmpty: true } });
}
// The router consumes a key synchronously, but the candidate is saved later.
// Every pre-send and completion failure must release the same uncommitted key.
function finishCreationIntent() {
  if (!lastCreationIntentKey) return;
  if (state.value.phase === 'character' && !creationLock.value) IntentRouter.release(lastCreationIntentKey);
  lastCreationIntentKey = '';
}
function retryCreationForm(event: MouseEvent) {
  if (!event.isTrusted || !creationRecoveryVisible.value || preparingWrite.value) return;
  // Check the persisted head even when the engine is warm. A second tab must not
  // recover an old creation after another tab has already advanced it.
  const run = () => {
    if (!creationRecoveryVisible.value || !readyToWrite()) return;
    send('请继续本局创角，保留我已经明确表达的设定。请在一个完整的 wanshi-ui 信封里提供可填写的创角控件及唯一的落笔定命提交动作；不要只写编号正文，不要代我提交。', { silent: true, explicitRecovery: true, turnKind: 'story' });
  };
  if (!deferModelWrite(run, undefined, true)) run();
}
const optionalProseCache = new WeakMap<object, { text: string | null; block: { type: 'prose'; id: number; text: string } | null }>();
function optionalProse(group: Group, entry: Extract<MessagePart, { kind: 'composition' }>) {
  if (entry.isolatedRecovery || state.value.phase !== 'life' || entry.partial && !entry.partial.settled) return null;
  const receipt = group.assistantIndex === undefined ? undefined
    : state.value.messages[group.assistantIndex]?.compositions?.[entry.fenceIndex];
  if (compositionSubmitted(receipt) || compositionUncertain(receipt)) return null;
  // 已发布的 entry 规格不变：段落文本按 entry 缓存，不随每个 delta 重走规格树
  let cached = optionalProseCache.get(entry);
  if (!cached) {
    const text = storyParagraphs(entry.spec.root, '')?.join('\n\n') ?? null;
    cached = { text, block: text ? { type: 'prose', id: -1 - entry.fenceIndex, text } : null };
    optionalProseCache.set(entry, cached);
  }
  return cached.text;
}
function optionalProseBlock(entry: Extract<MessagePart, { kind: 'composition' }>) {
  return optionalProseCache.get(entry)?.block ?? { type: 'prose' as const, id: -1 - entry.fenceIndex, text: '' };
}
function showComposition(group: Group, entry: Extract<MessagePart, { kind: 'composition' }>) {
  if (entry.isolatedRecovery) return state.value.phase === 'life';
  if (state.value.phase !== 'character') {
    const index = group.assistantIndex;
    if (index !== undefined && inspectCreation(entry.spec, genre.value.id).complete) return false;
    return true;
  }
  return (creationBusy.value && group === curGroup && !group.meta)
    || (group === lastAssistantGroup.value && entry === creationModelEntry.value);
}
// Key each fence independently of its neighbours. Finalizing a reply
// reparses the prose and replaces block ids; a panel must not be a child of
// the previous paragraph, or the browser loses the caret and active drag.
type StoryPanel = Extract<MessagePart, {kind:'composition'}>;
type RevisionPair = {owner:Group;entry:StoryPanel;cue?:{original:StoryPanel;location:string;groupId:number}};
const noRevisions = new Map<StoryPanel,RevisionPair>();
const priorOpen = ref('');
const locationOf = (g:Group, p:StoryPanel) => 'genui-' + g.id + '-' + p.fenceIndex;
const currentRevisions = computed(() => {
  // An edit is a fresh lease, drawn in the original slot. Raw history is
  // never touched. Walk only the contiguous tail of adjacent revisions.
  const last = groups.length - 1;
  if (last < 1 || state.value.phase !== 'life') return noRevisions;
  const previous = (i:number) => groups[i-1]?.userText !== null ? i-2 : i-1;
  const panels = (g:Group) => g.awaitingSave ?? g.compositions;
  const map = new Map<StoryPanel,RevisionPair>();
  let at = last;
  if (groups[at].assistantIndex === undefined && !panels(groups[at])?.some(p=>p.revisionOf)) at = previous(at);
  const owner = groups[at];
  if (!owner || owner.interrupted || owner.meta) return noRevisions;
  for (const entry of panels(owner) ?? []) {
    const id = entry.revisionOf;
    if (!id || entry.spec.root.id !== id || entry.isolatedRecovery) continue;
    let spot = at, source = entry;
    const links: Array<{from:StoryPanel; original:StoryPanel}> = [];
    while (spot > 0 && source.revisionOf === id) {
      const prior = previous(spot), group = groups[prior];
      if (!group || group.interrupted || group.meta || group.assistantIndex === undefined) break;
      const matched = panels(group)?.filter(p=>p.spec.root.id===id && !p.isolatedRecovery);
      if (matched?.length !== 1 || !canContinuePanel(state.value.messages[group.assistantIndex], matched[0].fenceIndex)) break;
      links.push({from:source,original:matched[0]});
      spot = prior; source = matched[0];
    }
    if (!links.length || map.has(toRaw(source))) continue;
    const location = locationOf(groups[spot],source);
    map.set(toRaw(source), {owner,entry});
    for (const {from,original} of links) map.set(toRaw(from), {owner,entry:from,cue:{original,location,groupId:groups[spot].id}});
  }
  return map.size ? map : noRevisions;
});
function visitRevision(location: string) {
  const at = document.getElementById(location);
  if (!at) return;
  at.scrollIntoView({block:'center',behavior:'instant'});
  at.focus({preventScroll:true});
}

type StoryRow = {key:string;entry:StoryPanel;owner:Group;source:StoryPanel;cue?:RevisionPair['cue'];block?:never;blockIndex:number}
  | {key:number;block:GameBlock;entry?:never;owner?:never;source?:never;cue?:never;blockIndex:number};
const orderedStories = new WeakMap<Group, {readonly value: StoryRow[]}>();
function storyRows(group: Group): StoryRow[] {
  let order = orderedStories.get(group);
  if (!order) {
    order = computed(() => {
      const rows: StoryRow[] = [], panels = group.awaitingSave ?? group.compositions;
      const blocks = group.blocks;
      let next = 0;
      // The parser publishes fences in wire order; afterBlock counts only
      // materialized blocks, including those the reader may not currently see.
      for (let pos = 0; pos <= blocks.length; pos++) {
        if (pos) {
          const block = blocks[pos - 1];
          rows.push({key:block.id, block, blockIndex:pos - 1});
        }
        while (panels && next < panels.length && panels[next].afterBlock === pos) {
          const entry = panels[next++];
          const projection = currentRevisions.value.get(toRaw(entry));
          rows.push({key:entry.identityKey ?? 'composition-' + entry.fenceIndex, source:entry,
            ...(projection ?? {owner:group,entry}), blockIndex:pos});
        }
      }
      return rows;
    });
    orderedStories.set(group, order);
  }
  return order.value;
}
function busyForPanel(group: Group, entry: StoryPanel) {
  if (!creationBusy.value) return false;
  if ((!entry.partial?.local && !entry.partial?.copyOnly) || group.meta || recordEditBusy.value || creationSubmitting.value ||
      state.value.phase !== 'life' || state.value.ended) return true;
  return entry.partial.settled
    ? group !== groups.at(-1) || group.assistantIndex !== state.value.messages.length - 1
    : group !== curGroup;
}
// Read from the actual saved turn, not the model's narration, a draft or a
// transient transport state. A materialized edit no longer has an edits
// envelope. Store neither this notice nor any old draft in the story.
const revisionNotices = new WeakMap<GameState['messages'][number], {wire:string; unapplied:boolean}>();
function unappliedRevisionFor(group: Group): boolean {
  const index = group.assistantIndex;
  if (index === undefined || group.meta || group.interrupted || state.value.phase !== 'life') return false;
  const message = state.value.messages[index];
  if (!message || message.role !== 'assistant' || message.protocol !== 2 || message.wireFraming !== 2 || message.silent || message.turnKind === 'meta') return false;
  const wire = message.content;
  const cached = revisionNotices.get(message);
  if (cached?.wire === wire) return cached.unapplied;
  const unapplied = hasUnappliedPanelEdit(wire);
  revisionNotices.set(message,{wire,unapplied});
  return unapplied;
}

function showStoryBlock(block: GameBlock) {
  if (block.type === 'think' || block.type === 'plan' || block.type === 'ledger') return false;
  if (block.type === 'choices' && !block.items.length && !block.done) return false;
  return state.value.phase !== 'character' || (!isCreationContentBlock(block, currentCreationFields.value) && block.type !== 'choices' && block.type !== 'proposal');
}
/* 已提交/无提交路径的 composition 锁定口径（interactionGuards 同一份判定）：
   已提交（含刷新回放）inert + 明示「已提交」，选中内容保留在卡上；
   人生轮无行动路径 inert + 就地说明；有路径没填全只就地提示缺项。 */
function compositionLockFor(group: Group, entry: Extract<MessagePart, { kind: 'composition' }>): ReturnType<typeof compositionLock> & { archive?: 'review' | 'receipt' } {
  if (entry.isolatedRecovery) return {inert:state.value.phase !== 'life' || group.assistantIndex !== state.value.messages.length-1 || !!state.value.ended || transport.value !== 'idle',marker:'',notice:''};
  // StreamPartial 未闭合只观察不授权：整棵预览 inert，提交只认完整信封。
  if (entry.partial && !entry.partial.settled) {
    const usable = entry.partial.committed && (entry.partial.local || entry.partial.copyOnly) && group === curGroup &&
      state.value.phase === 'life' && !group.meta && !state.value.ended;
    return { inert: !usable, marker:'', notice:'' };
  }
  const index = group.assistantIndex;
  const receipt = index === undefined ? undefined : state.value.messages[index]?.compositions?.[entry.fenceIndex];
  if (!compositionUncertain(receipt) && !compositionSubmitted(receipt)
    && (index===undefined || index!==state.value.messages.length-1 || state.value.ended)){
    // A historical form is not necessarily a submission. Only the receipt may say 已提交.
    return { inert:true, marker:'', notice:'', archive:
      index !== undefined && state.value.phase==='life' && !receipt?.lifeRequest ? 'review' : undefined };
  }
  if (receipt?.lifeRequest?.id === currentLifeAction.value && pendingLifeRequest(receipt))
    return {inert:true,marker:receipt.lifeRequest.phase === 'queued' ? '正在保存行动' : '正在处理行动',notice:''};
  if (receipt?.lifeRequest?.phase === 'queued') return {inert:true,marker:'已保存 · 未发送',notice:'未自动发送。可在输入框上方取消待发送行动，再重新选择。'};
  if (receipt?.lifeRequest?.phase === 'claimed') return {inert:true,marker:'已领取 · 等待确认',notice:'请求可能已发出。不要重复提交，请在输入框上方核对实际结果。'};
  if (receipt?.lifeRequest?.phase === 'partial-saved') return {inert:true,marker:'正文部分保存',notice:'该轮未完整结束，不代表全部世界结算完成。'};
  const submitted = compositionSubmitted(receipt);
  const lock = compositionLock({
    phase: state.value.phase, submitted,
    uncertain: compositionUncertain(receipt),
    live: index !== undefined && index === state.value.messages.length - 1 && !state.value.ended,
    analysis: analyzeLifeSubmission(toRaw(entry.spec), state.value.phase === 'life' ? entry.state : undefined),
  });
  return submitted && state.value.phase==='life' ? { ...lock, archive:'receipt' } : lock;
}


/** 只有已收尾的交互才允许提交；从第一次点击到首章存盘全程持锁。 */
function onCreationSubmit(payload: { text?: string; answers: Record<string, string>; context?: CreationValidationContext; host?: typeof HOST_CREATION; composition?: { messageIndex: number; fenceIndex: number; submitted: string; receipt?: IsolationReceipt } }) {
  if (state.value.phase !== 'character' || creationBusy.value || !creationSlotId.value) { notify('创角已提交、已过期或正在处理中。'); return; }
  const manual = payload.host === HOST_CREATION;
  if (manual && (!manualCreationOpen.value || !manualEligible.value || payload.composition)) return;
  // hostFillToken++ removed
  const checked = validateCreationFieldValues(genre.value.id, payload.answers, payload.context);
  if (!checked.ok) { notifyFailure(checked.errors.join('；')); return; }
  if (deferModelWrite(() => onCreationSubmit(payload), () => manual ? manualCreationValues.value : creationDraftValues.value) || !readyToWrite()) return;
  creationSubmitting.value = true;
  creationGuard.commit();
  try {
    if (!send(checked.text, manual ? { allowRetry: false } : {}, { answers: checked.answers, context: payload.context, ...(manual ? { host: HOST_CREATION } : { source: lastAssistantGroup.value ?? undefined, composition: payload.composition }) })) creationSubmitting.value = false;
  } catch (error) {
    creationSubmitting.value = false;
    notifyFailure(error instanceof Error ? error.message : '创角未提交');
  }
}
async function onCompositionIntent(intent: string, scope?: Scope) {
  if (deferModelWrite(() => onCompositionIntent(intent, scope), () => {
    const part = scope && lastAssistantGroup.value?.compositions?.find(x => x.fenceIndex === scope.fenceIndex);
    return part?.state && intent === LIFE_INTENT ? lifeSubmissionSnapshot(toRaw(part.spec), toRaw(part.state)) : part?.state?.snapshot();
  })) return;
  if (!readyToWrite()) return;
  if (state.value.phase === 'life') {
    const slot = activeSlot();
    const group = lastAssistantGroup.value;
    const index = Number(scope?.messageId);
    if (intent !== LIFE_INTENT || !scope || !slot || slot.id !== scope.saveId || !group || group.assistantIndex !== index || !choiceActive(group)) { notify('行动组件已过期或当前不能提交。'); return; }
    const receipt = state.value.messages[index]?.compositions?.[scope.fenceIndex];
    const entry = group.compositions?.find(part => part.fenceIndex === scope.fenceIndex);
    if (compositionUncertain(receipt)) { notifyFailure('此操作结果不确定，已暂停重复提交，请核对账目后在卡片下方确认。'); return; }
    if (!receipt?.validated || receipt.submitted || !entry?.state || entry.isolatedRecovery) { notify('行动组件未通过校验或已提交。'); return; }
    let lifeCalculationBasis:readonly LifeCalculationBasis[] | undefined;
    const snapshot = lifeSubmissionSnapshot(toRaw(entry.spec),toRaw(entry.state),basis=>{ lifeCalculationBasis=basis; });
    if (!lifeIntentText(snapshot)) { notify('请先选择行动。'); return; }
    const head = captureTurnHead(state.value);
    if (!head || !recordEditAvailable()) return;
    let requestId: string;
    try { requestId=secureToken('life-'); } catch { notifyFailure('无法生成安全的行动标识，未提交。'); return; }
    const dispatched = dispatchCompositionIntent(intent, snapshot, slot, index, scope.fenceIndex);
    if (dispatched.status !== 'completed') { void persistUncertain(receipt, dispatched); notifyIntentFailure(dispatched, '行动组件已过期或当前不能提交。'); return; }
    const text = requestTextWithQuote((dispatched.result as { text: string }).text);
    const ref: LifeRequestRef = {id:requestId,messageIndex:index,fenceIndex:scope.fenceIndex};
    const localReceipt = isRoomLocalState(entry.state) ? createReceipt(entry.state).receipt : undefined;
    currentLifeAction.value = ref.id;
    try {
      const result = await withCompositionRecord(head, index, scope.fenceIndex, next => {
        if (!queueLifeRequest(next,{id:ref.id,phase:'queued',text,selection:JSON.stringify(snapshot),at:Date.now()})) return false;
        if (localReceipt) refreshStoredReceipt(next, localReceipt);
        return true;
      });
      if (result !== 'saved') {
        if (result !== 'detached') IntentRouter.release(dispatched.idempotencyKey);
        reportRecordFailure(result, '行动未能保存，未发出模型请求。'); return;
      }
      // Only this freshly authorized live invocation can claim the durable intent.
      // Boot/import/replay never call this path with a historical record.
      if (!recordEditAlive || state.value !== head.state || activeSlot() !== head.slot) {
        notifyFailure('行动已保存但尚未发送，请在原档核对。'); return;
      }
      const claimHead = captureTurnHead(state.value);
      if (!claimHead) { notifyFailure('行动已保存但尚未发送，请核对。'); return; }
      const claim = await withCompositionRecord(claimHead, index, scope.fenceIndex, next => claimLifeRequest(next,ref.id));
      if (claim !== 'saved') { reportRecordFailure(claim,'行动未领取发送，请核对。'); return; }
      if (!recordEditAlive || state.value !== head.state || activeSlot() !== head.slot || transport.value !== 'idle' || turnCompletion.value || engine.streaming) {
        notifyFailure('行动已领取但请求结果尚未确认，请核对，勿重复提交。'); return;
      }
      // Claim means the remote outcome may be unknown, not that a network call happened.
      // Never automatically release after an exception or a false send result.
      try { if (!send(text,{allowRetry:false,...(lifeCalculationBasis ? {lifeCalculationBasis} : {})},undefined,ref)) notifyFailure('行动未能确认启动，请核对后处理。'); }
      catch { notifyFailure('行动请求结果不确定，请核对，勿重复提交。'); }
    } finally { endLifeDispatch(ref.id); }
    return;
  }
  if (!scope || creationBusy.value || state.value.phase !== 'character') { notify('创角已提交、已过期或正在处理中。'); return; }
  const slot = activeSlot();
  const group = lastAssistantGroup.value;
  const index = Number(scope.messageId);
  if (!slot || slot.id !== scope.saveId || !group || group.assistantIndex !== index || index !== state.value.messages.length - 1) { notify('创角组件已提交或已过期。'); return; }
  const receipt = state.value.messages[index]?.compositions?.[scope.fenceIndex];
  const entry = group.compositions?.find(part => part.fenceIndex === scope.fenceIndex);
  if (compositionUncertain(receipt)) { notifyFailure('此操作结果不确定，已暂停重复提交，请核对账目后在卡片下方确认。'); return; }
  if (!currentCreationReceipt(state.value, index, scope.fenceIndex, genre.value.id) || !entry?.state || entry !== creationModelEntry.value) { notify('创角组件已提交或已过期。'); return; }
  const snapshot = entry.state.snapshot();
  pendingCreationIntent = { entry, scope, slot, index, intent };
  const dispatched = dispatchCompositionIntent(intent, snapshot, slot, index, scope.fenceIndex);
  pendingCreationIntent = null;
  if (dispatched.status !== 'completed') { void persistUncertain(receipt, dispatched); notifyIntentFailure(dispatched, '创角组件已提交或已过期。'); return; }
  lastCreationIntentKey = dispatched.idempotencyKey;
}
// 进入人生阶段（提交成功）就清掉创角草稿；不依赖子组件卸载时机，避免同一存档开新局时回填旧草稿。
watch(() => state.value.phase, phase => {
  if (phase === 'character') return;
  // hostFillToken++ removed
  clearCreationDraft(creationDraftKey(creationSlotId.value, genre.value.id, state.value.mechanism));
  clearCreationDraft(manualDraftKey.value);
});

let groupSeq = 0;
const pendingImages = ref<string[]>([]);

/* —— 长按/右键消息操作菜单（03 FIS：复制/引用/收藏/线索/导出） —— */
const ctxOpen = ref(false);
const ctxMenuEl = ref<HTMLElement | null>(null);
let ctxText = '', ctxVisible = '';
let ctxGroupId: number | undefined;
let ctxMessageIndex: number | undefined;
let ctxBlockIndex: number | undefined;
let pressTimer: ReturnType<typeof setTimeout> | null = null;
let pressStart: { x: number; y: number } | null = null;
let pressRelease: { x:number; y:number; target:Element; at:number } | undefined;
function dismissByClick(e: MouseEvent) {
 const hold = pressRelease;
 pressRelease = undefined;
 // Some touch browsers emit a click after a stationary long press. Ignore
 // only that release; do not swallow a keyboard click or the next gesture.
 if (hold && e.detail > 0 && performance.now() - hold.at < 650 && e.target instanceof Element &&
     hold.target.contains(e.target) && Math.hypot(e.clientX-hold.x,e.clientY-hold.y) <= 12) return;
 closeCtxMenu();
}
const draftQuote = ref<MessageQuote | null>(null);
// 每次渲染最多读一次存储，跨标签更新不再依赖原先的逐帧轮询。
const readMarks = createBookmarkIndex();
const markVersion = ref(0);
let renderMarks: ReturnType<typeof readMarks> | undefined;
onBeforeUpdate(() => { renderMarks = undefined; });
function refreshMarks(e: StorageEvent) {
  if (e.key === null || e.key === bookmarkKeyForSlot(activeSlot()?.id ?? '')) markVersion.value++;
}
onMounted(() => window.addEventListener('storage', refreshMarks));
// 互动状态超过 32KB 持久化上限时只留在内存，刷新会丢：明说，不静默。
function onStateBudgetExceeded() { notify('这一页的填写内容太多，已超出保存上限；先提交或精简，刷新后未提交部分会丢失。'); }
onMounted(() => window.addEventListener('wanshi:state-budget-exceeded', onStateBudgetExceeded));
onBeforeUnmount(() => window.removeEventListener('wanshi:state-budget-exceeded', onStateBudgetExceeded));
onBeforeUnmount(() => window.removeEventListener('storage', refreshMarks));
function hasBookmarkMark(groupId: number, messageIndex: number | undefined, blockIndex: number | undefined, kind: MessageBookmark['kind']): boolean {
  if (messageIndex === undefined) return false;
  void markVersion.value;
  renderMarks ??= readMarks(activeSlot()?.id ?? '');
  return renderMarks.get(makeBookmarkId(groupId, messageIndex, blockIndex)) === kind;
}
import MessagePartBoundary from './ui/MessagePartBoundary.vue'
import {checkpoint,point,forkMessage} from './core/messageHistory'
import {variantSlots,variantMessageIndex,forkAnchorTurnId} from './core/variantGroups'
import {readNarrativeBlocks} from './protocol/parser'
import {Copy as MsgCopy,Pencil as MsgPen,RefreshCw as MsgRefresh,Volume2 as MsgVoice,Ellipsis as MsgMore} from './ui/icons'
const messageVoice = shallowRef<SpeechSynthesisUtterance | null>(null);
function stopMessageSpeech() {
  window.speechSynthesis?.cancel();
  messageVoice.value = null;
}
watch(activeTab,()=>{closeCtxMenu();stopMessageSpeech()})
const msgIndex=ref(-1),msgMore=ref(false),msgDialog=ref<HTMLDialogElement>(),msgMode=ref(''),msgDraft=ref(''),msgBusy=ref(false)
const messageError=ref('')
let editingOriginal=''
let msgSource:GameState, msgSlot='', targetSlot:SaveSlot|undefined
const msgUser=computed(()=>state.value.messages[msgIndex.value]?.role==='user')
function variants(i?:number){
 if(i===undefined||!state.value.messages[i])return []
 return variantSlots(getSaves().slots,activeSlot()?.id,i)
}
function inspectVersion(i:number,dir:number){
 const list=variants(i),at=list.findIndex(s=>s.id===(msgDialog.value?.open?targetSlot?.id:activeSlot()?.id))
 if(!list.length||at<0)return
 targetSlot=list[(at+dir+list.length)%list.length]
 const active=getSaves().slots.find(s=>s.id===activeSlot()?.id)
 const m=targetSlot&&active?targetSlot.state?.messages[variantMessageIndex(targetSlot,i,active)]:undefined
 if(!m)return
 msgSource=state.value;msgSlot=activeSlot()?.id||'';msgIndex.value=i
 msgDraft.value=m.role==='assistant'?readNarrativeBlocks(m.content).map(b=>b.kind==='heading'?b.title:b.text).join('\n'):protocolDisplayText(safeParse<any>(m.content)?.玩家输入??m.content)
 messageError.value=''
 msgMode.value='历史版本'
 if(msgDialog.value&&!msgDialog.value.open)msgDialog.value.showModal()
}
// This is an explicit new request on a persisted tail, not a transport resume.
function showContinue(group: Group) {
 const i=group.assistantIndex
 if (msgDialog.value?.open || i===undefined || !group.interrupted || !choiceActive(group)) return
 msgIndex.value=i;msgSource=state.value;msgSlot=activeSlot()?.id||''
 messageAction('继续生成')
}
async function continueStory(source: GameState, i: number, slot: string, valid: () => boolean) {
 const last=source.messages[i],owner=activeSlot()
 if (!owner || !last || last.role!=='assistant' || i!==source.messages.length-1 || !valid()) return false
 // Serialize the confirmed action, not UI presentation. The storage CAS still
 // owns publication; this preflight avoids re-sending a reply from a stale tab.
 const issue=async()=>{
  const saved=safeParse<SaveSlot>(await getRawSlotJson(slot) ?? '')
  const m=saved?.state?.messages?.[i]
  if (!valid() || !msgDialog.value?.open || msgSource!==source || activeSlot()!==owner
     || saved?.savedAt!==owner.savedAt || saved?.branchId!==owner.branchId || !m
     || saved?.state?.messages.length!==i+1 || m.role!==last.role || m.content!==last.content
     || m.silent!==last.silent || m.turnKind!==last.turnKind || source.messages[i]!==last) return false
  if (!send('继续',{silent:true,explicitRecovery:true})) return false
  msgDialog.value.close()
  await turnCompletion.value
  return true
 }
 if (!navigator.locks) return issue()
 return navigator.locks.request('wanshi:continue:'+slot,{ifAvailable:true},lock=>lock?issue():false)
}
function messageAction(mode:string){
 closeCtxMenu()
 if(mode==='朗读'){
  if(!window.speechSynthesis)return notify('此设备不支持朗读')
  if(speechSynthesis.speaking){stopMessageSpeech();return}
  const voice=new SpeechSynthesisUtterance(ctxText)
  const clear = () => { if (messageVoice.value === voice) messageVoice.value = null; };
  voice.lang='zh-CN';voice.onend=clear;voice.onerror=()=>{clear();notify('朗读已中止');};
  messageVoice.value=voice;
  try { speechSynthesis.speak(voice); } catch { clear(); notify('朗读已中止'); }
  return
 }
 editingOriginal=ctxText
 if(mode==='编辑'&&!msgUser.value){
   const raw=msgSource.messages[msgIndex.value].content
   const prose=readNarrativeBlocks(raw).filter(b=>b.kind==='prose').map(b=>b.text).join('\n')
   if(prose&&raw.includes(prose))editingOriginal=prose
 }
 messageError.value=''
 msgMode.value=mode;msgDraft.value=mode==='编辑'?editingOriginal:mode==='选择文本'?ctxVisible:ctxText
 if(msgDialog.value&&!msgDialog.value.open)msgDialog.value.showModal()
}
async function applyMessage(){
 if(msgBusy.value)return
 messageError.value=''
 const fail=(msg:string)=>{messageError.value=msg}
 const i=msgIndex.value,mode=msgMode.value,source=msgSource
 const valid=()=>!lifeActionPending.value&&!recordEditBusy.value&&activeSlot()?.id===msgSlot&&source===state.value&&transport.value==='idle'&&!turnCompletion.value
 if(!valid())return fail('消息已变化或正在生成，请稍后重试')
 if ((mode==='继续生成'||mode==='重新生成'||mode==='编辑'&&msgUser.value) &&
     deferModelWrite(applyMessage, () => [msgIndex.value,msgMode.value,msgDraft.value,msgDialog.value?.open])) return
 msgBusy.value=true
 try{
  if(mode==='历史版本'){
   const target=targetSlot
   if(!target||!variants(i).some(s=>s.id===target.id))return fail('该版本已不在版本组中，未切换')
   switchSlot(target);onSavesLoad(true)
  }else if(mode==='继续生成'){
   if(!await continueStory(source,i,msgSlot,valid))return fail('当前进度已变化或正在处理，请核对后重试。')
   return
  }else{
   const regen=mode==='重新生成',edit=mode==='编辑',user=msgUser.value
   if(regen&&i<1)return fail('开场消息没有可重发的输入')
   const n=regen?i-1:user?i:i+1
   const s=await point(msgSlot,toRaw(source),n)
   if(!s||!valid())return fail('缺少对应的剧情快照，原剧情未改变')
   if(s.mind?.coldManifest?.segments?.length)return fail('此处依赖单独归档的记忆，暂不能安全建立新路径。')
   if(s.phase!=='life')return fail('人物建立期间不能更改剧情。')
   let text=msgDraft.value.trim()
   if(edit&&!text)return fail('请填写消息')
   if(regen){
    const prev=source.messages[i-1]
    if(prev?.role!=='user'||prev.silent||prev.turnKind==='meta')return fail('这条消息没有可重发的普通输入')
    text=safeParse<any>(prev.content)?.玩家输入??prev.content
   }
   if(edit&&!user){
    const m=s.messages[i]
    if(!editingOriginal||!m.content.includes(editingOriginal)||m.content.split(editingOriginal).length!==2||/^\s*(?:[>【\[]|```|#(?!#))/m.test(text))return fail('仅支持直接编辑连续纯正文，已保留原文')
    m.content=m.content.replace(editingOriginal,()=>text)
    if(m.id&&s.inferenceAnnotations)s.inferenceAnnotations=s.inferenceAnnotations.filter(a=>a.messageId!==m.id)
    m.id=undefined; stampNewMessage(s,m)
    try{ writeHistorySummary(s,i) }catch{}
   }
   if((regen||user&&edit)&&(!readyToWrite()||s.ended))return fail('当前不能发起新请求。')
   const forked=await forkMessage(s,mode,i,forkAnchorTurnId(toRaw(source),i))
   if(!forked.historyCopied)notify('已建立新路径，但更早的历史点复制失败，此前消息暂不能再改')
   onSavesLoad(true)
   if(regen||user&&edit){await nextTick();send(text)}
  }
  msgDialog.value?.close()
 }catch{fail('操作未完成，请检查本地存储')}
 finally{msgBusy.value=false}
}
let fadeTools:ReturnType<typeof setTimeout>
let contextOwner: 'hover' | 'explicit' | undefined;
function stayTools(){clearTimeout(fadeTools)}
function leaveTools(){if(contextOwner === 'hover' && matchMedia('(hover:hover)').matches)fadeTools=setTimeout(closeCtxMenu,300)}
function hoverMessage(e:MouseEvent){
 if (contextOwner === 'explicit') return;
 clearTimeout(fadeTools)
 if(matchMedia('(hover:hover)').matches&&!msgDialog.value?.open){
  const el=e.currentTarget as HTMLElement
  const rect=el.getBoundingClientRect()
  const g=groups.find(x=>x.id===Number(el.dataset.groupId))
  if(g?.assistantIndex!==undefined)openCtxMenu('',rect.right-238,Math.min(rect.bottom,innerHeight-162),g,undefined,el)
 }
}
let ctxToken = 0;
async function openCtxMenu(text: string, x: number, y: number, group?: Group, block?: GameBlock, hover?: HTMLElement) {
  if(msgDialog.value?.open||!storyVisible()||(hover && contextOwner === 'explicit'))return;
  const i=group?.userIndex??group?.assistantIndex
  if(i===undefined||!group)return
  const token = ++ctxToken;
  clearTimeout(fadeTools);
  // An explicit right-click/long press keeps its original message when the
  // pointer crosses another group's hover tools on its way to this menu.
  contextOwner = hover ? 'hover' : 'explicit';
  msgIndex.value=i;msgSource=state.value;msgSlot=activeSlot()?.id||''
  ctxText=group.userText??Array.from(document.querySelectorAll<HTMLElement>('.assistant-group[data-group-id="'+group.id+'"] .prose')).map(el=>el.innerText.trim()).join('\n')
  if(!ctxText)ctxText=text
  ctxVisible=group.userEcho??ctxText
  msgMore.value=false
  await nextTick()
  if (token !== ctxToken) return;
  const menu = ctxMenuEl.value;
  if (!menu) return closeCtxMenu();
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? document.documentElement.clientWidth;
  const viewportHeight = viewport?.height ?? document.documentElement.clientHeight;
  const edge = 8;
  menu.style.maxWidth = `${Math.max(0, viewportWidth - edge * 2)}px`;
  menu.style.maxHeight = `${Math.max(0, viewportHeight - edge * 2)}px`;
  // Use the final hit target, not the smaller rect in the entrance animation.
  const { offsetWidth:width, offsetHeight:height } = menu;
  const pos = contextPosition(x,y,width,height,{left:viewportLeft,top:viewportTop,width:viewportWidth,height:viewportHeight},edge);
  if (hover) {
    // A message can span the whole screen. A pointer entering by way of
    // prose must never raise a toolbar across the controls it is reaching for.
    const area = storyFeed.value?.getBoundingClientRect();
    const blocks = Array.from(hover.querySelectorAll('.story-composition'), p => p.getBoundingClientRect());
    const hits = (top:number) => blocks.some(p => p.width && p.height &&
      pos.left < p.right + edge && pos.left + width > p.left - edge &&
      top < p.bottom + edge && top + height > p.top - edge);
    if (hits(pos.top)) {
      const bounds = hover.getBoundingClientRect();
      const from = Math.max(viewportTop, area?.top ?? bounds.top, bounds.top) + edge;
      const to = Math.min(viewportTop + viewportHeight, area?.bottom ?? bounds.bottom, bounds.bottom) - height - edge;
      const alternative = blocks.flatMap(p => [p.bottom + edge, p.top - edge - height])
        .filter(t => t >= from && t <= to && !hits(t))
        .sort((a,b) => Math.abs(a - pos.top) - Math.abs(b - pos.top))[0];
      // No space: keep explicit context click / long press instead.
      if (alternative === undefined) return closeCtxMenu();
      pos.top = alternative;
    }
  }
  menu.style.left = `${pos.left}px`;
  menu.style.top = `${pos.top}px`;
  ctxOpen.value = true; // 先量先定位再显形，不闪旧位置
}
function closeCtxMenu() {
  ctxToken++;
  clearTimeout(fadeTools);
  contextOwner = undefined;
  ctxOpen.value = false;
  ctxGroupId = undefined;
  ctxMessageIndex = undefined;
  ctxBlockIndex = undefined;
}
function closeCtxOnEscape(e: KeyboardEvent) {
  // A right click need not focus the app, so listen while mounted rather
  // than assuming Escape will bubble through the floating toolbar.
  if (e.key === 'Escape' && contextOwner !== undefined) closeCtxMenu();
}
onMounted(() => window.addEventListener('keydown', closeCtxOnEscape));
onBeforeUnmount(() => window.removeEventListener('keydown', closeCtxOnEscape));

/* 断点切换：窗口跨越 900px 时，侧栏/底栏与侧记直接换位（摆动入场已按 Emil 标准删掉，不再补入场动画）。
   侧记另有 1100px 与 760px 两处换位。 */

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/* 换页动效：五个页签之间切换原本是硬切，补一次短淡入，让画面不跳。 */
watch(activeTab, () => {
  // 阀门：切页就把底栏弹起来——收纳只许在叙事/正文页滚着收，别带到别的页上去。
  expandDock();
});
// 复制目标：正文、用户消息（图片区域除外）
function ctxTargetOf(t: EventTarget | null): HTMLElement | null {
  const el = t as HTMLElement | null;
  if (!el?.closest) return null;
  if (el.closest('img.user-img,.u-stack')) return null;
  return el.closest('.prose,.user-message');
}
function onFeedContext(e: MouseEvent) {
  const p = ctxTargetOf(e.target);
  if (!p) return;
  e.preventDefault();
  // 找到所属的 group 和 block
  const groupEl = p.closest('[data-group-id]') as HTMLElement | null;
  const blockEl = p.closest('[data-block-id]') as HTMLElement | null;
  const groupId = groupEl ? parseInt(groupEl.dataset.groupId ?? '', 10) : undefined;
  const blockId = blockEl ? parseInt(blockEl.dataset.blockId ?? '', 10) : undefined;
  const group = Number.isFinite(groupId) ? groups.find(g => g.id === groupId) : undefined;
  const block = group && Number.isFinite(blockId) ? group.blocks.find(b => b.id === blockId) : undefined;
  // 复制只取看得见的文字：innerText 不含藏起来的图鉴气泡（.tip-pop），textContent 会把每张卡全带进来。
  openCtxMenu(p.innerText || '', e.clientX, e.clientY, group, block);
}
function onFeedTouchStart(e: TouchEvent) {
  pressRelease = undefined;
  if(pressTimer)clearTimeout(pressTimer)
  userGestureUntil = performance.now() + 400;
  const p = ctxTargetOf(e.target);
  if (!p) return;
  onFeedTouchEnd(); if(e.touches.length!==1)return
  const t = e.touches[0];
  pressStart = { x: t.clientX, y: t.clientY };
  pressTimer = setTimeout(() => {
    if (!pressStart) return;
    const groupEl = p.closest('[data-group-id]') as HTMLElement | null;
    const blockEl = p.closest('[data-block-id]') as HTMLElement | null;
    const groupId = groupEl ? parseInt(groupEl.dataset.groupId ?? '', 10) : undefined;
    const blockId = blockEl ? parseInt(blockEl.dataset.blockId ?? '', 10) : undefined;
    const group = Number.isFinite(groupId) ? groups.find(g => g.id === groupId) : undefined;
    const block = group && Number.isFinite(blockId) ? group.blocks.find(b => b.id === blockId) : undefined;
    pressRelease = { ...pressStart, target:p, at:performance.now() };
    openCtxMenu(p.innerText || '', pressStart.x, pressStart.y, group, block);
    navigator.vibrate?.(8)
  }, 360);
}
function onFeedTouchMove(e: TouchEvent) {
  // 长按容忍手指轻抖：位移超 10px 才取消菜单计时。
  if (pressStart && e.touches.length === 1) {
    const t = e.touches[0];
    if (Math.hypot(t.clientX - pressStart.x, t.clientY - pressStart.y) <= 10) return;
  }
  pressRelease=undefined; onFeedTouchEnd(); onFeedUserScroll();
}
function onFeedTouchEnd(e?:TouchEvent) {
 if (e?.type === 'touchcancel') pressRelease = undefined;
 else if (pressRelease && e?.type === 'touchend') pressRelease.at = performance.now();
 pressStart=null; userGestureUntil = Math.max(userGestureUntil, performance.now() + 600); if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } if (jumpFrame) cancelJumpScroll(); }
function copyCtx() {
  const text = ctxVisible;
  closeCtxMenu();
  if (!text) return;
  const done = () => notify('已复制');
  const fail = () => notify('复制失败');
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy') ? done() : fail(); } catch { fail(); }
    ta.remove();
  };
  if (navigator.clipboard?.writeText) {
    let settled = false;
    navigator.clipboard.writeText(text).then(() => { settled = true; done(); }, () => { settled = true; fallback(); });
    // 个别环境剪贴板承诺不回落：超时走兜底
    setTimeout(() => { if (!settled) fallback(); }, 1200);
  } else fallback();
}

function quoteCtx() {
  closeCtxMenu();
  if (!ctxText || ctxGroupId === undefined) return;
  const slot = activeSlot();
  if (!slot) return;
  const quote: MessageQuote = {
    groupId: ctxGroupId,
    messageIndex: ctxMessageIndex ?? -1,
    blockIndex: ctxBlockIndex,
    excerpt: ctxText.trim().slice(0, 200), // 摘录最多 200 字
    at: Date.now(),
  };
  saveDraftQuote(slot.id, quote);
  draftQuote.value = quote;
  notify('已引用进输入框');
  // 自动切到叙事页并聚焦输入框
  activeTab.value = 'story';
  nextTick(() => inputEl.value?.focus());
}

function favoriteCtx() {
  closeCtxMenu();
  if (!ctxText || ctxGroupId === undefined) return;
  const slot = activeSlot();
  if (!slot) return;
  const bookmarkId = makeBookmarkId(ctxGroupId, ctxMessageIndex ?? -1, ctxBlockIndex);
  if (hasBookmark(slot.id, bookmarkId, 'favorite')) {
    deleteBookmark(slot.id, bookmarkId);
    notify('已取消收藏');
  } else {
    const bookmark: MessageBookmark = {
      id: bookmarkId,
      groupId: ctxGroupId,
      messageIndex: ctxMessageIndex ?? -1,
      blockIndex: ctxBlockIndex,
      excerpt: ctxText.trim().slice(0, 200),
      kind: 'favorite',
      at: Date.now(),
    };
    saveBookmark(slot.id, bookmark);
    notify('已收藏');
  }
}

function markClueCtx() {
  closeCtxMenu();
  if (!ctxText || ctxGroupId === undefined) return;
  const slot = activeSlot();
  if (!slot) return;
  const bookmarkId = makeBookmarkId(ctxGroupId, ctxMessageIndex ?? -1, ctxBlockIndex);
  if (hasBookmark(slot.id, bookmarkId, 'clue')) {
    deleteBookmark(slot.id, bookmarkId);
    notify('已取消标记');
  } else {
    const bookmark: MessageBookmark = {
      id: bookmarkId,
      groupId: ctxGroupId,
      messageIndex: ctxMessageIndex ?? -1,
      blockIndex: ctxBlockIndex,
      excerpt: ctxText.trim().slice(0, 200),
      kind: 'clue',
      at: Date.now(),
    };
    saveBookmark(slot.id, bookmark);
    notify('已标记为线索');
  }
}

function exportCtx() {
  closeCtxMenu();
  if (!ctxText) return;
  askConfirm({
    title: '导出片段',
    body: '将选中内容导出为文本文件？',
    confirmText: '下载文件',
    action() {
      const timestamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
      const filename = `种种-片段-${timestamp}.txt`;
      const blob = new Blob([ctxText], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      notify('片段已导出');
    },
  });
}

function isCtxBookmarked(kind: 'favorite' | 'clue'): boolean {
  if (ctxGroupId === undefined) return false;
  const slot = activeSlot();
  if (!slot) return false;
  const bookmarkId = makeBookmarkId(ctxGroupId, ctxMessageIndex ?? -1, ctxBlockIndex);
  return hasBookmark(slot.id, bookmarkId, kind);
}

function clearQuote() {
  const slot = activeSlot();
  if (!slot) return;
  clearDraftQuote(slot.id);
  draftQuote.value = null;
}

// 恢复草稿引用（切换存档/刷新页面时）
watch(() => activeSlot()?.id, (slotId) => {
  if (!slotId) {
    draftQuote.value = null;
    return;
  }
  draftQuote.value = readDraftQuote(slotId);
}, { immediate: true });

function resumable(slot: SaveSlot | null): slot is SaveSlot {
  return !!slot?.state?.stats && Array.isArray(slot.state.messages)
    && (slot.state.messages.length > 0 || (slot.state.phase === 'character' && !!slot.state.updatedAt));
}

function findResumeSlot(): SaveSlot | null {
  const current = activeSlot();
  if (resumable(current)) return current;
  let latest: SaveSlot | null = null;
  let latestTime = -Infinity;
  for (const slot of getSaves().slots) {
    if (!resumable(slot)) continue;
    const parsed = Date.parse(slot.savedAt);
    const time = Number.isFinite(parsed) ? parsed : -Infinity;
    if (!latest || time > latestTime) {
      latest = slot;
      latestTime = time;
    }
  }
  return latest;
}

const hasAnySave = ref(false);
const resumeCount=ref(0)
const resumeName = ref('');
function refreshResumeAvailability() {
  const target = findResumeSlot();
  hasAnySave.value = !!target;
  resumeCount.value=getSaves().slots.filter(s=>s.state?.messages.length).length
  resumeName.value = target?.name ?? '';
}
watch(screen, () => {
  if (screen.value === 'home') refreshResumeAvailability();
});

/* —— 设置抽屉直达指定子页：存档管理各入口统一打开抽屉存档子页 —— */
const settingsPage = ref<'root' | 'api' | 'model' | 'world' | 'save' | 'reading' | 'external' | 'adjudication' | 'about' | 'playground'>('root');
// REPORT-078：MIND 开关镜像（设置页切换时经 emit 同步）；计数条只读、
// visible=false 不渲染零占位，关时恒不可见。turn 与 engine 一致取 mindTurnOf（人生轮+1，REPORT-094）。
const mindHostEnabled = ref(isMindHostEnabled());
// MIND host modules are send/settle-path only and default-off: load them
// lazily so their wire modules stay out of the first-screen chunk. The
// badge simply appears once loaded; settle preloads at send() below.
type MindHostModules = {
  readAdjudicationBadge: typeof import('./core/mind/adjudicationHost').readAdjudicationBadge;
  settleRetireTurn: typeof import('./core/mind/retireHost').settleRetireTurn;
  shouldRetireOpenItemPromises: typeof import('./core/mind/retireHost').shouldRetireOpenItemPromises;
};
const mindHostModules = shallowRef<MindHostModules | null>(null);
let mindHostLoading: Promise<void> | undefined;
function loadMindHost() {
  mindHostLoading ??= Promise.all([
    import('./core/mind/adjudicationHost'),
    import('./core/mind/retireHost'),
  ]).then(([adjudication, retire]) => {
    mindHostModules.value = {
      readAdjudicationBadge: adjudication.readAdjudicationBadge,
      settleRetireTurn: retire.settleRetireTurn,
      shouldRetireOpenItemPromises: retire.shouldRetireOpenItemPromises,
    };
  }).catch(() => { mindHostLoading = undefined; });
  return mindHostLoading;
}
if (mindHostEnabled.value) void loadMindHost();
watch(mindHostEnabled, enabled => { if (enabled) void loadMindHost(); });
const mindBadge = computed(() => mindHostEnabled.value && mindHostModules.value
  ? mindHostModules.value.readAdjudicationBadge(state.value, mindTurnOf(state.value), { enabled: true })
  : { visible: false, badgeCount: 0 });
// REPORT-162：权威世界时钟供给。send() 同步快照不能 await IDB，
// 读档/切档/开关翻开/轮末历史落盘后异步刷新作用域缓存，send
// 同步取快照显式供给；未读到/失败/分支不符恒 null（投影只缺
// 时间块，不回退自有 tick）。默认关不刷新、供给不进 options。
const mindClockCache = createMindClockCache();
function mindClockScope() {
  const slot = activeSlot();
  if (!slot) return null;
  return {
    slotId: slot.id,
    branchId: historyScopeForState(state.value, slot.id, slot.branchId).branchId,
  };
}
function refreshMindClock() {
  if (!mindHostEnabled.value) return;
  const slot = activeSlot(); const scope = mindClockScope();
  if (!slot || !scope) return;
  const captured = state.value;
  void mindClockCache.refresh(scope,
    () => readWorldClockForSlot(captured, slot.id, slot.branchId));
}
function mindClockSnapshot() {
  const scope = mindClockScope();
  return scope ? mindClockCache.snapshot(scope) : null;
}
// REPORT-131：冷段宿主接线。默认关零行为变化；开时读档后合并、
// 轮末保存后达哨兵才分层。异步结果回来时槽/状态已变则丢弃，
// 绝不把别的档的冷段合进当前档。
let coldPersistTimer: ReturnType<typeof setTimeout> | null = null;
let deferredColdLoad = false;
let coldTaskRunning = false;
let coldReschedule = false;
let coldEpoch = 0;
// Synchronous generation invalidation: even a start/stop or off/on cycle
// which ends in the same apparent state invalidates an outstanding read.
watch([state, transport, mindHostEnabled, lifeActionPending, turnCompletion], () => { coldEpoch++; }, { flush: 'sync' });
function coldIdle() {
  return recordEditAvailable() && mindHostEnabled.value && !lifeActionPending.value && !engine.streaming;
}
function applyColdLoad() {
  if (!mindHostEnabled.value || !activeSlot() || !state.value.mind?.coldManifest?.segments?.length) {
    deferredColdLoad = false; return;
  }
  deferredColdLoad = true;
  if (coldTaskRunning || !coldIdle()) { scheduleColdPersist(); return; }
  deferredColdLoad = false;
  void runColdTask('load');
}
async function runColdTask(mode: 'load' | 'persist') {
  if (coldTaskRunning || !coldIdle()) return;
  const before = state.value;
  if (!before.mind) return;
  let head: TurnHead | null;
  try {
    if (mode === 'persist' && !planColdSplit(before).needed) return;
    head = captureTurnHead(before);
  } catch { return; }
  if (!head) return;
  const epoch = coldEpoch;
  const current = () => recordEditAlive && mindHostEnabled.value && coldEpoch === epoch &&
    state.value === before && activeSlot() === head.slot && !lifeActionPending.value &&
    transport.value === 'idle' && !turnCompletion.value && !engine.streaming;
  coldTaskRunning = true;
  try {
    // Isolate the mind graph before the first asynchronous operation.
    const input = { mind: safeClone(before.mind) };
    let next = input;
    let notice: string | null = null;
    if (mode === 'load') {
      const r = await coldHostLoad(input, head.slot.id, { enabled: true });
      notice = coldHostLoadNotice(r, input);
      next = notice ? acknowledgeColdDegrade(r.state, r) : r.state;
    } else {
      const r = await coldHostPersist(input, head.slot.id, { enabled: true });
      if (!r.split) return;
      next = r.state;
    }
    if (!current() || !coldIdle() || !turnHeadMatches(head, before)) {
      if (mode === 'load' && activeSlot() === head.slot && mindHostEnabled.value && state.value.mind?.coldManifest?.segments?.length) deferredColdLoad = true;
      return;
    }
    if (next === input) { if (notice) notify(notice); return; }
    // Use the existing single-authority CAS. No optimistic publication, no
    // whole-feed rebuild and no new save authority. Only mind keys may change.
    recordEditBusy.value = true;
    let result: ScopedEditResult;
    try {
      result = await commitColdMind(head, before, next.mind, current);
    } finally { recordEditBusy.value = false; }
    if (result === 'saved') {
      if (notice) notify(notice);
      if (mode === 'load') scheduleColdPersist();
    } else if (result === 'failed' || result === 'detached' || getSaveWriteBlockReason()) {
      reportRecordFailure(result, '记忆归档未确认保存，原状态保持不变。');
    } else if (mode === 'load' && activeSlot() === head.slot && mindHostEnabled.value && state.value.mind?.coldManifest?.segments?.length) {
      deferredColdLoad = true;
    }
  } catch { /* No candidate published; leave the original mind intact. */ }
  finally {
    coldTaskRunning = false;
    const rearm = deferredColdLoad || coldReschedule || epoch !== coldEpoch;
    coldReschedule = false;
    if (rearm && recordEditAlive) scheduleColdPersist();
  }
}
function scheduleColdPersist() {
  if (!mindHostEnabled.value || !recordEditAlive || getSaveWriteBlockReason() || isSavesCorrupt()) return;
  if (coldPersistTimer) clearTimeout(coldPersistTimer);
  coldPersistTimer = setTimeout(() => {
    coldPersistTimer = null;
    if (!mindHostEnabled.value || !recordEditAlive || getSaveWriteBlockReason() || isSavesCorrupt()) return;
    if (coldTaskRunning) { coldReschedule = true; return; }
    if (lifeActionPending.value) return; // resumed by journal watcher
    if (!coldIdle()) { scheduleColdPersist(); return; }
    if (deferredColdLoad) applyColdLoad();
    else void runColdTask('persist');
  }, 800);
}
watch(() => state.value.messages.length, () => scheduleColdPersist());
watch(lifeActionPending, pending => { if (!pending) { if (deferredColdLoad) applyColdLoad(); scheduleColdPersist(); } });
watch(mindHostEnabled, (on) => {
  if (on) { applyColdLoad(); scheduleColdPersist(); refreshMindClock(); }
  else { deferredColdLoad = false; if (coldPersistTimer) clearTimeout(coldPersistTimer); coldPersistTimer = null; }
});
onBeforeUnmount(() => { coldEpoch++; deferredColdLoad = false; if (coldPersistTimer) clearTimeout(coldPersistTimer); coldPersistTimer = null; });
function openAdjudication() {
  settingsPage.value = 'adjudication';
  settingsOpen.value = true;
}
const apiRevision = ref(0);
const narrativeApi = computed(() => {
  void apiRevision.value;
  const profile = activeApi();
  return isApiConfigured(profile) ? profile : null;
});
function refreshNarrativeApi() { apiRevision.value++; }
// 预置接口（v1.3.45）：芯片下拉里是两个预置接口各自的模型；自加接口不参与，芯片还是只列它自己的模型。
const chipModelEntries = computed(() => {
  void apiRevision.value;
  const active = activeApi();
  if (!active || !isPresetApiProfile(active)) return null;
  return getApis().items.filter(item => isPresetApiProfile(item) && isApiConfigured(item))
    .flatMap(profile => profile.models
      .filter(model => model.enabled && model.id === presetOwnModel(profile))
      .map(model => ({ profile, model })));
});
function selectNarrativeModel(model: string) {
  // 预置模型：切到它所属的预置接口上（密钥跟着模型变），再设模型。
  const preset = presetProfileForModel(model);
  if (isApiConfigured(preset)) {
    if (preset.id !== activeApi()?.id) switchApi(preset.id);
    const profile = activeApi();
    if (!profile) return;
    if (profile.model !== model) saveApiProfile({ ...profile, model }, profile.id);
    refreshNarrativeApi();
    return;
  }
  const profile = activeApi();
  if (!profile || profile.model === model) return;
  // 预置接口锁死（v1.3.45）：不是预置的那两个模型，这里点不动。
  if (isPresetApiProfile(profile)) return;
  if (!profile.models.some(entry => entry.enabled && entry.id === model)) return;
  saveApiProfile({ ...profile, model }, profile.id);
  refreshNarrativeApi();
}
function openSettingsApi() {
  // 模型页才是「添模型」的去处；接口地址与密钥由该页的链接再进一层。
  settingsPage.value = isApiConfigured(activeApi()) ? 'model' : 'api';
  settingsOpen.value = true;
}
function openSettingsSave() {
  settingsPage.value = 'save';
  settingsOpen.value = true;
}
function openSettingsAt(page: 'root' | 'world' | 'about' | 'api' | 'playground' = 'root') {
  settingsPage.value = page;
  settingsOpen.value = true;
}
function closeSettings() {
  settingsOpen.value = false;
  settingsPage.value = 'root';
  // 设置常从抽屉打开，原焦点是已关闭抽屉里的按钮，还回去等于落空；
  // 叙事页可见时焦点回输入框（绽原场景：Esc 关完回原输入框）。
  nextTick(() => { if (storyVisible() && inputEl.value?.offsetParent && window.matchMedia('(hover:hover) and (pointer:fine)').matches) inputEl.value.focus(); });
}


/* P2-5：notify 支持可选动作（toast 上的按钮）；有动作时多留 6 秒，够点一下。 */
function notify(text: string, action?: { label: string; run: () => void }) {
  toast.value = text;
  toastAction.value = action ?? null;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.value = ''; toastAction.value = null; }, action ? 6000 : 2400);
}

function notifyFailure(text: string) {
  notify(text);
  playSound('failure');
}

/* P2-5：朗读报错接线——TTS 不再 window.alert，改走这里的 toast；缺密钥那条带“去设置”按钮，直达外部能力页。 */
function openSettingsExternal() {
  settingsPage.value = 'external';
  settingsOpen.value = true;
}
setTtsNotifier((text, action) => {
  if (action === 'settings') notify(text, { label: '去设置', run: openSettingsExternal });
  else notify(text);
});

function storyVisible() {
  return screen.value === 'game' && activeTab.value === 'story' && !settingsOpen.value;
}
const mediaPageVisible = ref(document.visibilityState === 'visible');
const updateMediaPageVisibility = () => { mediaPageVisible.value = document.visibilityState === 'visible'; };
const hideMediaPage = () => { mediaPageVisible.value = false; };
document.addEventListener('visibilitychange', updateMediaPageVisibility);
window.addEventListener('pagehide', hideMediaPage);
window.addEventListener('pageshow', updateMediaPageVisibility);
onBeforeUnmount(() => {
  hideMediaPage();
  document.removeEventListener('visibilitychange', updateMediaPageVisibility);
  window.removeEventListener('pagehide', hideMediaPage);
  window.removeEventListener('pageshow', updateMediaPageVisibility);
});
const localMedia = createLocalMediaPool(() => !!speakingId.value || !!messageVoice.value || !!window.speechSynthesis?.speaking);
function storyMediaHost(slotId: string, i: number, source: GameState['messages'][number] | undefined) {
  if (source?.role !== 'assistant' || source.protocol !== 2 || source.wireFraming !== 2 ||
      source.silent || source.turnKind === 'meta') return;
  return localMedia.host(() => {
    if (!mediaPageVisible.value || !storyVisible() || state.value.phase !== 'life' || activeSlot()?.id !== slotId) return false;
    const current = state.value.messages[i];
    return !!current && current.role === 'assistant' && !current.silent && current.protocol === 2 &&
      current.wireFraming === 2 && current.turnKind !== 'meta' && current.id === source.id &&
      current.content === source.content && current.compositions?.some(receipt => receipt?.validated === true) === true;
  });
}

const followThreshold = 64;
const showJump = ref(false);
// 2a 跟随状态机：收敛 autoStick/lastFeedTop 为统一状态机上下文
const scrollMachine = ref<StateMachineContext>({
  mode: 'following',
  lastScrollTop: 0,
  followThreshold,
});
// 计算属性：autoStick 派生自状态机
const autoStick = computed(() => scrollMachine.value.mode === 'following');
// 2b：Scroll Anchoring 状态
const scrollAnchor = ref<ScrollAnchor | null>(null);
// At most one actively used group avoids a temporary intrinsic-size clamp.
// This never makes an offscreen group eligible for editing or save.
const viewportEngagedGroup = ref<string>();
let viewportPanelAnchor: ScrollAnchor | undefined;
// A resize can overtake native scrollend, especially on narrow touch screens.
// The virtualizer is allowed to re-sample coarse group positions while moving;
// retain the last visible word separately, only until that feed reflows.
let widthPin: { width: number; anchor: ScrollAnchor } | undefined;
function rememberReaderWord(feed: HTMLElement) {
  const anchor = captureAnchor(feed, true);
  widthPin = anchor && hasLiveGlyph(feed, anchor) ? { width: feed.clientWidth, anchor } : undefined;
  return anchor;
}
function restoreReaderWidth(feed: HTMLElement) {
  const saved = widthPin;
  if (!saved || !feed.clientWidth || saved.width === feed.clientWidth) return;
  widthPin = undefined;
  const { anchor } = saved;
  // A genuine movement, navigation, or a replaced group always wins. Never
  // cancel an in-progress gesture to repair a shift caused only by wrapping.
  if (activeTab.value !== 'story' || restoringViewport || scrollMachine.value.mode !== 'reading'
    || !rebaseWidthAnchor(feed, anchor)) return;
  compensateReading(feed, anchor);
  scrollAnchor.value = anchor;
  widthPin = { width: feed.clientWidth, anchor };
}
function pinSettledWord(settled = false) {
  if (viewportPanelAnchor) return;
  const feed=storyFeed.value;
  if (!feed?.clientHeight || activeTab.value!=='story' || restoringViewport ||
      scrollMachine.value.mode!=='reading' || hasScrollDrift(feed.scrollTop, viewportExpectedTop)) return;
  // scrollend and an explicit trip to preferences end the old wheel/touch
  // grace period. A new scroll or changed scrollTop still wins immediately.
  restoreReaderWidth(feed);
  const pin = rememberReaderWord(feed);
  if (pin) {
    if (settled) userGestureUntil = 0;
    scrollAnchor.value = pin;
  }
}
watch(settingsOpen,open=>{ if (open) pinSettledWord(true); },{flush:'sync'});
watch(() => scrollMachine.value.mode, mode => {
  if (mode !== 'reading') {
    widthPin = undefined;
    viewportPanelAnchor = undefined;
    viewportEngagedGroup.value = undefined;
  }
}, { flush:'sync' });
let pendingReaderIntent = false;
function finishReaderIntent() {
  if (!pendingReaderIntent) return;
  pendingReaderIntent = false;
  if (!settingsOpen.value && !drawerOpen.value) pinSettledWord(true);
}
// 回到底部钮：按 GPT（ChatGPT 对话里那个回到底部圆钮）的做法，方向式显隐，不要定时器。
// 不在文末时,上滑（离开文末）就出现，下滑（回文末）就藏起；到文末直接藏起；没动就不改。
function distanceFromBottom(feed: HTMLElement) {
  return feed.scrollHeight - feed.clientHeight - feed.scrollTop;
}
/** Sending a visible message is an explicit request to rejoin the story.
 * Reuse the existing window scheduler; any later scroll still wins, including
 * during streaming. Silent jobs and passive receipt mounting never call this. */
function followOwnMessage() {
  const feed = storyFeed.value;
  // A deliberate send supersedes an earlier reading grace period,
  // even when we were already following. A later scroll still takes priority.
  if (!feed || !storyVisible()) return;
  if (restoringViewport) { restoreToken++; restoringViewport = false; }
  cancelJumpScroll();
  userGestureUntil = 0;
  scrollAnchor.value = null;
  markSelfScroll(feed);
  scrollMachine.value = { ...scrollMachine.value, mode:'following', lastScrollTop:feed.scrollTop };
  showJump.value = false;
  scheduleViewport();
}
// A native touch edit can leave focus on body. A real touch/keyboard entry
// into the presented controls hands the viewport to the reader immediately,
// even if the feed has not grown beyond its previous bottom yet. This is
// only a reading anchor, never an input or submission grant.
function holdViewportForPanel(e: FocusEvent | PointerEvent) {
  const feed=storyFeed.value;
  if (!e.isTrusted || !feed?.clientHeight || !storyVisible() || restoringViewport ||
      (transport.value==='idle' && !turnCompletion.value)) return;
  if (e.type==='pointerdown' && (!('isPrimary' in e) || !e.isPrimary || e.button!==0)) return;
  const target=e.target;
  if (!(target instanceof Element)) return;
  const control=target.closest('input:not([type=hidden]),textarea,select,button,[contenteditable=true],.g-mesh-stage.g-mesh-armable,.g-mesh-stage.g-mesh-grab');
  const panel=control?.closest('.story-composition');
  if (!control || !(panel instanceof HTMLElement) || !feed.contains(panel) ||
      control.closest('[inert],[hidden],[aria-hidden=true],:disabled,[aria-disabled=true]') ||
      panel.hasAttribute('data-archive')) return;
  const id=viewportGroupId(control);
  if (!id) return;
  viewportEngagedGroup.value=id;
  if (jumpFrame) cancelJumpScroll();
  scrollMachine.value={...scrollMachine.value,mode:'reading',lastScrollTop:feed.scrollTop};
  widthPin=undefined;
  viewportPanelAnchor=captureAnchor(feed,false,panel) ?? undefined;
  scrollAnchor.value=viewportPanelAnchor ?? captureAnchor(feed);
  showJump.value=distanceFromBottom(feed)>followThreshold;
  scheduleViewport();
}
// Content can keep arriving while a field in the story has the caret.
// Treat that edit as reading the current location, not as a request to
// chase the next paragraph. Actual gestures and explicit jumps still win.
function pauseAutoFollowingField(feed: HTMLElement) {
  if (!autoStick.value || restoringViewport || jumpFrame || distanceFromBottom(feed) <= 1) return;
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || !feed.contains(el)
      || !el.matches('input:not([type=hidden]), textarea, select, [contenteditable=true]')
      || !el.closest('.story-composition') || el.closest('[inert], [hidden]')) return;
  scrollMachine.value = { ...scrollMachine.value, mode: 'reading', lastScrollTop: feed.scrollTop };
  scrollAnchor.value = rememberReaderWord(feed);
  showJump.value = distanceFromBottom(feed) > followThreshold;
}
function syncFeedScroll(feed: HTMLElement, external = false) {
  // 2a 状态机集成：用状态转换函数取代独立判定
  const metrics: ScrollMetrics = {
    scrollTop: Math.max(0, feed.scrollTop),
    distanceFromBottom: distanceFromBottom(feed),
  };

  const transition = transitionOnUserScroll(scrollMachine.value, metrics);

  scrollMachine.value = {
    ...scrollMachine.value,
    mode: transition.mode,
    lastScrollTop: metrics.scrollTop,
  };

  showJump.value = transition.showJumpButton;

  // One capture per actual scroll, replacing the previous pair of group probes.
  if (external && transition.mode === 'reading') {
    scrollAnchor.value = rememberReaderWord(feed);
  } else if (transition.shouldCaptureAnchor) {
    scrollAnchor.value = captureAnchor(feed);
  } else if (transition.shouldClearAnchor) {
    scrollAnchor.value = null;
  }
}
watch(() => {
  const indices = new Set<number>([groups.length - 1]);
  for (const segment of viewportSegments.value) if (segment.type === 'group') indices.add(segment.index);
  return groups.length + ':' + [...indices].map(i => {
    const g = groups[i];
    return g ? [i, g.id, g.draftKeep?.length ?? 0, g.blocks.length, g.compositions?.length ?? 0].join(',') : '';
  }).join(';');
}, () => { viewportNeedsMeasure = true; scheduleViewport(); }, { flush: 'post' });
let readingSaveTimer: ReturnType<typeof setTimeout> | undefined;
function persistReadingPosition(slotId?: string) {
  const slot = slotId ? { id: slotId } : activeSlot();
  if (!slot) return;
  // 在最底（following）刷新应回最后一轮：清掉旧锚点，否则开机按陈旧锚点
  // 恢复、停在离底几百 px 处（v1.3.138 复验第 1 处）。
  if (scrollMachine.value.mode === 'reading' && scrollAnchor.value) {
    saveReadingPosition(slot.id, scrollAnchor.value);
  } else if (scrollMachine.value.mode === 'following') {
    saveReadingPosition(slot.id, null);
  }
}
/** D5：开机/载入时 following 落最新轮。内容异步挂载会撑高，连续两帧重落底；
 *  用户已动手（手势窗内）就让位，不抢滚动。 */
function landOnLatest() {
  let frames = 0;
  const step = () => {
    if (userGesturing() || restoringViewport) return;
    // feed 可能还没挂载、或初始位置判定把模式翻成 reading：重试期内每帧重申 following 并落底，
    // 直到真到底（离底 ≤2px）或重试耗尽。用户手势一来立即让位。
    scrollMachine.value = { ...scrollMachine.value, mode: 'following' };
    scrollAnchor.value = null;
    const feed = storyFeed.value;
    if (feed?.clientHeight) {
      scrollFeedToBottom(feed);
      scheduleViewport();
      if (distanceFromBottom(feed) <= 2 && frames >= 2) return;
    }
    if (++frames < 60) requestAnimationFrame(step);
  };
  nextTick(step);
}
function onFeedScroll() {
  if(ctxOpen.value)closeCtxMenu()
  const feed = storyFeed.value;
  if (feed?.clientHeight) {
    // D1：位置偏离自写落点 = 外部滚动（键盘/滚动条/程序跳位/触摸/滚轮），
    // 一律按用户滚动处理：重捕获锚点、补偿让位到停稳后，绝不拉回旧锚点。
    // 自写落点上的事件（锚点补偿 / 吸底 / 回底动画）不翻 following。
    const origin = classifyFeedScroll({ scrollTop: feed.scrollTop, expectedTop: viewportExpectedTop, applying: viewportApplying });
    if (restoringViewport) { viewportExpectedTop = feed.scrollTop; scheduleViewport(); return; }
    // A native momentum event can arrive before ResizeObserver. Pay the
    // wrapping delta before re-capturing the user's new reading position.
    restoreReaderWidth(feed);
    if (origin === 'external') {
      pendingReaderIntent = true;
      viewportPanelAnchor = undefined;
      userGestureUntil = Math.max(userGestureUntil, performance.now() + 400);
      if (jumpFrame) cancelJumpScroll();
      syncFeedScroll(feed, true);
      if (viewportEngagedGroup.value && scrollAnchor.value?.id && scrollAnchor.value.id!==viewportEngagedGroup.value)
        viewportEngagedGroup.value=undefined;
      viewportExpectedTop = feed.scrollTop;
    }
    else if (scrollMachine.value.mode !== 'navigating') {
      showJump.value = distanceFromBottom(feed) > followThreshold;
      // 滚轮平滑滚动尾段逐帧位移小、被判自写，但位置已离开锚点预期位置：
      // 锚点过期，按当前位置重捕获并续手势窗，停稳补偿才不把视图拉回旧位置
      // （真机 v1.3.146：等回复时桌面滚轮上翻 540px 被拉回底部，触屏无此病）。
      // The end of a glide can advance by 1–2 px per frame. The coarse
      // self-write tolerance is right for following but can skip a whole
      // newly visible line at this boundary. Track actual motion since the
      // last word even if the window has re-sampled its own group position.
      const changedWord = widthPin && isAnchorStale(feed.scrollTop, widthPin.anchor, .5);
      if (scrollMachine.value.mode === 'reading' && (changedWord || isAnchorStale(feed.scrollTop, scrollAnchor.value))) {
        scrollAnchor.value = rememberReaderWord(feed) ?? scrollAnchor.value;
        userGestureUntil = Math.max(userGestureUntil, performance.now() + 400);
        viewportExpectedTop = feed.scrollTop;
      }
    }
    // 自写事件不更新落点：平滑滚动的逐帧小偏差要能累计成漂移被守卫看见。
    viewportDirection = Math.sign(feed.scrollTop - viewportLastTop) || viewportDirection; viewportLastTop = feed.scrollTop; scheduleViewport();
    // following 也要落盘（清旧锚点），只在 reading 存会让底部刷新恢复到旧位置。
    if (readingSaveTimer) clearTimeout(readingSaveTimer);
    readingSaveTimer = setTimeout(persistReadingPosition, 300);
  }
}
// 手指或滚轮一动，就让位给用户，别把翻页动画顶回去。
function onFeedUserScroll(direction = 0) {
  if (direction) viewportPanelAnchor=undefined;
  userGestureUntil = performance.now() + 400;
  const feed = storyFeed.value;
  if (!feed?.clientHeight) return;

  // 2a 状态机集成：用户手势打断（带方向：上滚意图立刻翻 reading，见 stateMachine）
  const metrics: ScrollMetrics = {
    scrollTop: Math.max(0, feed.scrollTop),
    distanceFromBottom: distanceFromBottom(feed),
    scrollableDistance: Math.max(0, feed.scrollHeight - feed.clientHeight),
  };

  const transition = transitionOnUserInterrupt(scrollMachine.value, metrics, direction);

  scrollMachine.value = {
    ...scrollMachine.value,
    mode: transition.mode,
    lastScrollTop: metrics.scrollTop,
  };

  showJump.value = transition.showJumpButton;

  // 2b：锚点捕获 / 清除（上滚意图清旧锚，停稳补偿按新位置重捕获，不拉回文末）
  if (transition.shouldCaptureAnchor) {
    scrollAnchor.value = captureAnchor(feed);
  } else if (transition.shouldClearAnchor) {
    scrollAnchor.value = null;
  }

  if (jumpFrame) cancelJumpScroll();
}
// This floating toolbar is outside the scroll container. Without forwarding,
// a wheel over a short, non-scrolling toolbar strands the reader in place.
function onMessageToolsWheel(e: WheelEvent) {
  const menu = ctxMenuEl.value, feed = storyFeed.value;
  if (!ctxOpen.value || !menu || !feed || !storyVisible() || e.defaultPrevented ||
      e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !Number.isFinite(e.deltaY) ||
      Math.abs(e.deltaY) <= Math.abs(e.deltaX) || menu.scrollHeight > menu.clientHeight ||
      feed.scrollHeight <= feed.clientHeight) return;
  const area = feed.getBoundingClientRect();
  if (e.clientX < area.left || e.clientX > area.right || e.clientY < area.top || e.clientY > area.bottom) return;
  const unit = e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? feed.clientHeight :
    e.deltaMode === WheelEvent.DOM_DELTA_LINE ? parseFloat(getComputedStyle(feed).lineHeight) || 16 : 1;
  if (e.cancelable) e.preventDefault();
  closeCtxMenu();
  onFeedWheel(e);
  feed.scrollBy({top:e.deltaY * unit, behavior:'instant'});
}
function onFeedWheel(e: WheelEvent) {
  onFeedUserScroll(Math.sign(e.deltaY));
  // 桌面滚轮是平滑动画滚动，一次上翻动画可跑数百毫秒，比触摸的持续
  // touchmove 更容易熬过 400ms 手势窗；延长到 800ms，吸底与锚点补偿
  // 在动画停稳前一律让位（触屏 touchend 已有 600ms，口径对齐）。
  userGestureUntil = Math.max(userGestureUntil, performance.now() + 800);
}
// D1：键盘滚动键也置手势窗（平滑滚动动画不被锚点补偿取消）。
// 只在叙事页可见、且按键不是编辑/快捷键时生效，不拦截默认滚动。
function onFeedKeyDown(e: KeyboardEvent) {
  if (!storyVisible()) return;
  const target = e.target instanceof HTMLElement ? e.target : null;
  if (!shouldTreatKeyAsFeedScroll({ key: e.key, target, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey })) return;
  const up = e.key === 'PageUp' || e.key === 'Home' || e.key === 'ArrowUp';
  const down = e.key === 'PageDown' || e.key === 'End' || e.key === 'ArrowDown' || e.key === ' ' || e.key === 'Spacebar';
  onFeedUserScroll(up ? -1 : down ? 1 : 0);
}
// D1：滚动条拖拽置手势窗（落点在滚动条槽内才算，正文点击不算）。
function onFeedPointerDown(e: PointerEvent) {
  holdViewportForPanel(e);
  const feed = storyFeed.value;
  if (!feed?.clientHeight) return;
  const xFromFeedLeft = e.clientX - feed.getBoundingClientRect().left;
  if (isScrollbarPointer({ xFromFeedLeft, clientWidth: feed.clientWidth, offsetWidth: feed.offsetWidth })) {
    viewportPanelAnchor=undefined;
    onFeedUserScroll();
  }
}
/* 回到底部：手动点击时逐帧缓动翻下去，距离越远走得越久（280–520ms），落点逐帧重算（流式增高/键盘/底栏形变不落过期点）；
   自动吸底（输入框长高、内容回流）仍用瞬间对齐，免得每次重排都在动。 */
let jumpFrame = 0;
// 显式回底由本函数逐帧驱动：临时置 auto 并还原原有内联样式，避免叠加浏览器滚动动画。
let jumpPrevBehavior: string | null = null;
function restoreJumpBehavior(feed: HTMLElement) {
  if (jumpPrevBehavior !== null) {
    feed.style.scrollBehavior = jumpPrevBehavior;
    jumpPrevBehavior = null;
  }
}
function cancelJumpScroll() {
  if (jumpFrame) { cancelAnimationFrame(jumpFrame); jumpFrame = 0; }
  const feed = storyFeed.value;
  if (feed) restoreJumpBehavior(feed);
}
async function jumpToBottom(smooth = false) {
  const feed = storyFeed.value;
  if (!feed) return;
  cancelJumpScroll();
  // 先把窗口切到尾部（长篇走窗口化），再落真文末。
  if (groups.length > SHORT_STORY_LIMIT && !viewportApplying) await updateViewport(true);

  // 2a 状态机集成：点击回最新
  const transition = transitionOnJumpToBottom(scrollMachine.value);
  scrollMachine.value = {
    ...scrollMachine.value,
    mode: transition.mode,
  };
  showJump.value = transition.showJumpButton;

  expandDock();
  let target = Math.max(0, feed.scrollHeight - feed.clientHeight);
  const distance = target - feed.scrollTop;
  // 无论外层主题如何，逐帧赋值期间只允许这一套回底动画。
  const settle = () => {
    target = Math.max(0, feed.scrollHeight - feed.clientHeight);
    // 先落到终点再还原 smooth，否则还原瞬间会被 CSS 的 smooth 再带着走一程。
    feed.scrollTop = target;
    markSelfScroll(feed);
    restoreJumpBehavior(feed);

    // 2a 状态机集成：动画结束
    const endTransition = transitionOnAnimationEnd(scrollMachine.value);
    scrollMachine.value = {
      ...scrollMachine.value,
      mode: endTransition.mode,
      lastScrollTop: target,
    };
    showJump.value = endTransition.showJumpButton;

    syncFeedScroll(feed);
    expandDock();
  };
  if (!smooth || prefersReducedMotion() || Math.abs(distance) <= 1) {
    jumpPrevBehavior = feed.style.scrollBehavior;
    feed.style.scrollBehavior = 'auto';
    settle();
    return;
  }
  jumpPrevBehavior = feed.style.scrollBehavior;
  feed.style.scrollBehavior = 'auto';
  const from = feed.scrollTop;
  const duration = Math.min(520, Math.max(280, Math.abs(distance) * 0.35));
  const started = performance.now();
  const ease = (t: number) => 1 - Math.pow(1 - t, 3);
  const step = (now: number) => {
    const t = Math.min(1, (now - started) / duration);
    target = Math.max(0, feed.scrollHeight - feed.clientHeight);
    feed.scrollTop = from + (target - from) * ease(t);
    markSelfScroll(feed);
    if (t < 1) jumpFrame = requestAnimationFrame(step);
    else { jumpFrame = 0; settle(); }
  };
  jumpFrame = requestAnimationFrame(step);
}
watch([storyFeed, feedInner], ([feed, content], _, onCleanup) => {
  if (!feed || !content) return;

  // 2a 状态机集成：初始模式根据当前位置判定
  if (feed.clientHeight > 0) {
    const distance = distanceFromBottom(feed);
    scrollMachine.value = {
      ...scrollMachine.value,
      mode: distance <= followThreshold ? 'following' : 'reading',
      lastScrollTop: feed.scrollTop,
    };
  } else {
    scrollMachine.value = {
      ...scrollMachine.value,
      mode: 'following',
      lastScrollTop: feed.scrollTop,
    };
  }

  // ResizeObserver去抖：同一帧内多次回调合并为一次处理
  let resizePending = false;
  const observer = new ResizeObserver(() => {
    if (!feed.clientHeight) return;
    // ResizeObserver 在绘制前交付；若再等一帧，图片/组件增高会先把正在读的段落顶走。
    restoreReaderWidth(feed);
    const anchor = scrollAnchor.value;
    if (anchor && scrollMachine.value.mode === 'reading' && !restoringViewport && !userGesturing()
      && !hasScrollDrift(feed.scrollTop, viewportExpectedTop) && !isAnchorStale(feed.scrollTop, anchor)) {
      compensateReading(feed, anchor);
    }
    if (resizePending) return;

    resizePending = true;
    requestAnimationFrame(() => {
      resizePending = false;

      pauseAutoFollowingField(feed);
      // 2b：reading 模式下恢复锚点
      const wasReading = scrollMachine.value.mode === 'reading';
      const hadAnchor = scrollAnchor.value !== null;

      // 尺寸变了：已挂载组的高度要重量，窗口要重排。
      viewportNeedsMeasure = true;
      scheduleViewport();

      // 2a 状态机集成：following 才自动吸底。
      // 注意：这里不调 syncFeedScroll —— resize 不是用户滚动，不能把 reading 翻成 following。
      const metrics: ScrollMetrics = {
        scrollTop: Math.max(0, feed.scrollTop),
        distanceFromBottom: distanceFromBottom(feed),
      };

      if (!userGesturing() && shouldAutoJumpOnResize(scrollMachine.value, metrics)) {
        if (metrics.distanceFromBottom > 1) jumpToBottom();
      } else if (wasReading && hadAnchor && (userGesturing() || hasScrollDrift(feed.scrollTop, viewportExpectedTop))) {
        if (hasScrollDrift(feed.scrollTop, viewportExpectedTop)) userGestureUntil = Math.max(userGestureUntil, performance.now() + 400);
        // D1：手势/外部滚动中（键盘平滑、滚动条、程序平滑）写 scrollTop 会
        // 取消浏览器滚动动画——让位，停稳后由 settle 补补偿。
        scheduleViewportSettle();
      } else if (wasReading && hadAnchor && isAnchorStale(feed.scrollTop, scrollAnchor.value)) {
        // 锚点过期（捕获后用户又滚过，如滚轮平滑尾段）：按当前位置重捕获，
        // 绝不按旧锚点恢复——等回复时思考区尺寸变化触发这里就会拉回底部。
        scrollAnchor.value = captureAnchor(feed) ?? scrollAnchor.value;
        viewportExpectedTop = feed.scrollTop;
      }
    });
  });
  viewportObserver = observer;
  observer.observe(feed);
  observer.observe(content);
  viewportNeedsMeasure = true;
  scheduleViewport();
  onCleanup(() => { widthPin = undefined; observer.disconnect(); viewportObserved.clear(); if (viewportObserver === observer) viewportObserver = null; });
});
watch([storyFeed, composerWrap], ([feed, composer], _, onCleanup) => {
  if (!feed || !composer) return;
  let measured = 0;
  const update = () => {
    const height = composer.offsetHeight;
    if (height === measured) return;
    // Keep an already visible ending above a growing draft. Never pull a reader down.
    const growth = height - measured;
    const follow = measured > 0 && growth > 0 && feed.clientHeight > 0 &&
      !restoringViewport && !jumpFrame && distanceFromBottom(feed) <= 1;
    measured = height;
    feed.style.setProperty('--composer-measured-height', height + 'px');
    if (follow) setFeedScrollTop(feed, feed.scrollTop + growth);
  };
  const observer = new ResizeObserver(update);
  observer.observe(composer);
  update();
  onCleanup(() => { observer.disconnect(); feed.style.removeProperty('--composer-measured-height'); });
}, { flush: 'post' });

/* —— 底栏收纳形变（P0-1 重做）——
   几何仍是两套（悬浮胶囊 ↔ 铺满贴底，输入框反之），但切换瞬间完成，
   运动只走 FLIP 的 transform/opacity：量旧位置 → 切 class → 反向位移 → WAAPI 归位。
   不再过渡 width/height/bottom/padding/border-radius，滚动路径零布局动画。
   触发迟滞：向下累计 >24px 才收、向上累计 <-8px 才展，形变期间锁定滚动触发，
   阈值附近慢滚不来回翻。顶部 24px / 滚到底 / 非叙事页 / 生成中 / 点输入框强制展开（不锁定）。 */
let dockCollapsed = false;
let dockHovered = false;
let dockApplied = false;
let dockLastScrollY = 0;
let dockTicking = false;
let dockAccum = 0;
let dockMorphUntil = 0;
const DOCK_MORPH_MS = 320;
let dockFlipToken = 0;
function dockFlip(els: (HTMLElement | null)[]) {
  const token = ++dockFlipToken;
  const targets = els.filter((el): el is HTMLElement => !!el);
  if (!targets.length) return;
  // 先量视觉位置（含上一场未播完的形变），打断时从当前帧接续，不跳。
  const before = targets.map(el => el.getBoundingClientRect());
  for (const el of targets) for (const anim of el.getAnimations()) anim.cancel();
  return () => {
    document.body.classList.add('dock-morphing');
    let pending = 0;
    const done = () => { if (token === dockFlipToken && --pending <= 0) document.body.classList.remove('dock-morphing'); };
    targets.forEach((el, i) => {
      const after = el.getBoundingClientRect();
      const b = before[i]!;
      if (!after.width || !after.height) return;
      const dx = b.left - after.left;
      const dy = b.top - after.top;
      const sx = b.width / after.width;
      const sy = b.height / after.height;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(sx - 1) < 0.005 && Math.abs(sy - 1) < 0.005) return;
      pending++;
      el.style.transformOrigin = '0 0';
      el.style.willChange = 'transform';
      const anim = el.animate(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})` }, { transform: 'none' }],
        { duration: DOCK_MORPH_MS, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' },
      );
      const settle = () => { if (token === dockFlipToken) { el.style.transformOrigin = ''; el.style.willChange = ''; } done(); };
      anim.onfinish = settle;
      anim.oncancel = settle;
    });
    if (!pending) document.body.classList.remove('dock-morphing');
  };
}
function dockSetState() {
  if (transport.value !== 'idle' && window.matchMedia('(max-width: 1023px)').matches) dockCollapsed = false;
  const shouldCollapse = dockCollapsed && !dockHovered;
  if (shouldCollapse === dockApplied) return;
  dockApplied = shouldCollapse;
  dockAccum = 0;
  const root = appRoot.value;
  const flip = root && window.innerWidth < 1024 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? dockFlip([root.querySelector<HTMLElement>('.tabbar'), root.querySelector<HTMLElement>('.tab-pane .composer-wrap')])
    : undefined;
  if (flip) dockMorphUntil = performance.now() + DOCK_MORPH_MS;
  document.body.classList.toggle('dock-collapsed', shouldCollapse);
  root?.classList.toggle('dock-collapsed', shouldCollapse);
  flip?.();
}
watch(transport, () => dockSetState(), { flush: 'sync' });
function expandDock() {
  if (!dockCollapsed) return;
  dockCollapsed = false;
  dockSetState();
}
function dockScrollMetrics(target: EventTarget | null) {
  if (target instanceof HTMLElement) {
    return { y: Math.max(0, target.scrollTop), h: target.clientHeight, total: target.scrollHeight };
  }
  return { y: Math.max(0, window.scrollY || document.documentElement.scrollTop), h: window.innerHeight, total: document.documentElement.scrollHeight };
}
// 迟滞累计：同向滚动攒够阈值才翻转，反向立刻清零重攒。
function dockAccumulate(delta: number) {
  if ((delta > 0) !== (dockAccum > 0)) dockAccum = 0;
  dockAccum += delta;
  if (!dockCollapsed && dockAccum > 24) dockCollapsed = true;
  else if (dockCollapsed && dockAccum < -8) dockCollapsed = false;
}
function handleDockScroll(e: Event) {
  // 修复B（2026-12-11）：阀门精确化 - 只响应storyFeed的滚动，拒绝抽屉/设置等其他容器
  const feed = storyFeed.value;
  const readerScroll = e.target instanceof HTMLElement && e.target.classList.contains('reader-scroll') ? e.target : null;
  if (!readerScroll && (!feed || e.target !== feed)) return;

  if (dockTicking) return;
  dockTicking = true;
  const target = e.target;
  window.requestAnimationFrame(() => {
    const { y, h, total } = dockScrollMetrics(target);
    const delta = y - dockLastScrollY;
    dockLastScrollY = Math.max(0, y);
    // 阀门：只有叙事/正文页才许往下滚收纳；别的页不管怎么滚都强制展开。
    if (activeTab.value !== 'story' && activeTab.value !== 'reader') dockCollapsed = false;
    // 底部保护区：到文末 / 流式滚到底，强制展开
    else if (y + h >= total - 12) dockCollapsed = false;
    else if (y <= 24) dockCollapsed = false;
    // 形变期间锁定：滚动增量不累计，播完再听新的。
    else if (!restoringViewport && !jumpFrame && performance.now() >= dockMorphUntil) dockAccumulate(delta);
    dockSetState();
    dockTicking = false;
  });
}
function handleDockWheel(e: WheelEvent) {
  const feed = storyFeed.value;
  if (!feed || !(e.target instanceof Node) || !feed.contains(e.target)) return;

  const y = Math.max(0, feed.scrollTop);
  const h = feed.clientHeight;
  const total = feed.scrollHeight;

  // 阀门：只有叙事/正文页才许往下滚收纳；别的页不管怎么滚都强制展开。
  if (activeTab.value !== 'story' && activeTab.value !== 'reader') dockCollapsed = false;
  // 底部保护区：与scroll路统一
  else if (y + h >= total - 12) dockCollapsed = false;
  else if (y <= 20) dockCollapsed = false;
  // 位移只由随后 scroll 事件累计一次；wheel 再累计会让迟滞阈值减半。
  dockSetState();
}
// Do not place an invisible hit target above the editor or the reading surface.
function onDockHover(e: MouseEvent) {
  const hovered = e.type !== 'mouseleave' && e.clientY >= window.innerHeight - 28;
  if (hovered === dockHovered) return;
  dockHovered = hovered;
  dockSetState();
}
function setupDockMorph() {
  if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
    window.addEventListener('mousemove', onDockHover, { passive: true });
    document.addEventListener('mouseleave', onDockHover);
  }
  window.addEventListener('scroll', handleDockScroll, { capture: true, passive: true });
  window.addEventListener('wheel', handleDockWheel, { passive: true });
}
function disposeDockMorph() {
  window.removeEventListener('scroll', handleDockScroll, { capture: true });
  window.removeEventListener('wheel', handleDockWheel);
  window.removeEventListener('mousemove', onDockHover);
  document.removeEventListener('mouseleave', onDockHover);
}

// 只在挂载时判断：旧消息已有 userIndex；本次回执补齐索引时不能把动画换回去重播。
const vLocalEcho = {
  beforeMount(el: HTMLElement, { value }: { value: boolean }) {
    if (value) el.style.animationName = 'local-echo';
  },
};

function ensureGroup(userText?: string, userImages: string[] = [], source?: LifeRequestRef | number): Group {
  const g = reactive<Group>({ id: ++groupSeq, blocks: [], userText: userText ?? null, userImages, thinking: false });
  if (userText && !userImages.length && source !== undefined) {
    g.userEcho = decisionEcho(userText, groups.at(-1), state.value.messages, source);
  }
  groups.push(g);
  return g;
}

/* —— 思考状态（计时 + 骨架） —— */
function addThinking(g:Group) { g.thinking=true; }
function clearThinking(g:Group) { g.thinking=false; }
function noteTurnFeedback(g: Group, event: TurnFeedbackEvent) {
  const phase = updateTurnFeedback(g.feedback ?? 'waiting', event);
  if (g.feedback !== phase) g.feedback = phase;
}
function statusFor(g: Group) {
  return g.thinking ? visibleTurnStatus(g.feedback ?? 'waiting', transport.value === 'paused',
    toolsInFlight.value, g === retryWaitGroup.value) : undefined;
}
/* —— 引擎 —— */
let curParser: TurnParser | null = null;
let metaPreview: ReadOnlyReply | undefined;
let curGroup: Group | null = null;
const streamingProse = ref<GameBlock | null>(null);
/* 流式呈现单时钟：写作光标、骨架、等待三点的呼吸都由 motionClock 推进
   （与 BlockRenderer 逐字淡入同一 rAF 循环），不再各自跑 CSS keyframe。 */
let stopStreamPulse: (() => void) | null = null;
// Keep the shared motion clock, but never animate inherited variables on <html>.
// Old paragraphs can outlive the writing class. Release them on the next tick.
let pulseTargets = new Set<HTMLElement>();
function resetStreamPulseVars(next = new Set<HTMLElement>()) {
  for (const el of pulseTargets) if (!next.has(el)) {
    for (const name of ['--stream-cursor-opacity', '--stream-skeleton-opacity', '--stream-wait-a', '--stream-wait-b', '--stream-wait-c']) el.style.removeProperty(name);
  }
  pulseTargets = next;
}
const releasePulseIdle = motionClock.onIdle(resetStreamPulseVars);
onBeforeUnmount(() => { stopStreamPulse?.(); releasePulseIdle(); resetStreamPulseVars(); });
watch(transport, mode => {
  if (mode === 'running' && !stopStreamPulse && !prefersReducedMotion()) {
    let pulseCache:HTMLElement[]=[];let pulseCacheAt=0;
    stopStreamPulse = motionClock.subscribe(now => {
      const wave = (period: number, phase = 0) => 0.5 - 0.5 * Math.cos(((now / period + phase) % 1) * Math.PI * 2);
      const next = new Set<HTMLElement>();
      if(now-pulseCacheAt>250||pulseCache.some(el=>!el.isConnected)){pulseCacheAt=now;pulseCache=[...(storyFeed.value?.querySelectorAll<HTMLElement>('.writing p:last-child,.stream-skeleton,.writing-wait')??[])];}
      pulseCache.forEach(el => {
        next.add(el);
        const style = el.style;
        if (el.classList.contains('writing-wait')) {
          style.setProperty('--stream-wait-a', String(0.4 + 0.6 * wave(1200, 0)));
          style.setProperty('--stream-wait-b', String(0.4 + 0.6 * wave(1200, 0.12)));
          style.setProperty('--stream-wait-c', String(0.4 + 0.6 * wave(1200, 0.24)));
        } else if (el.classList.contains('stream-skeleton')) {
          style.setProperty('--stream-skeleton-opacity', String(0.35 + 0.3 * wave(1600)));
        } else {
          style.setProperty('--stream-cursor-opacity', String(0.28 + 0.62 * wave(2200)));
        }
      });
      resetStreamPulseVars(next);
      return transport.value === 'running';
    });
  } else if (mode !== 'running' && stopStreamPulse) {
    stopStreamPulse(); stopStreamPulse = null; resetStreamPulseVars();
  } else if (mode === 'running') {
    motionClock.wake();
  }
});
// Vue 仅由正在写的 BlockRenderer 订阅末行文字；切组、切块、收尾仍走原有整组更新。
const pendingLine = ref<{groupId:number; block:{type:'prose'; id:number; text:string}} | null>(null);
function liveBlock(b: GameBlock) {
  if (b !== streamingProse.value || b.type !== 'prose' || !pendingLine.value) return b;
  const tail = pendingLine.value.block;
  return { ...b, get text() { return b.text + '\n' + tail.text; } };
}
let thinkSeq = 1e9;
function savedFragmentNotice(error: string) {
  return error.replace(/[，。]?本轮未保存。?/, '。') + '已保存收到的片段。';
}
let runningTurn: { turn: PendingTurn; candidate: GameState; retry: boolean; attemptId?: string; error?: string } | null = null;
let failedTurnGroups: Group[] = [];
// 082：待核对玩家可见面——ledger.pending（E13 结算器 + 旧路 [账] 行写入）只在状态里，界面上看不到。
// 一个折叠区列全部未关闭的条目（带 closedBy 的已解决，不列），照中断卡片的 details 折叠区惯例；
// 纯展示，不碰引擎、不拦保存，生成期间只是多一行折叠标题。
const pendingList = computed(() => (state.value.ledger?.pending ?? []).filter(item => !item.closedBy));
// E1：待核对可处理——生成/保存期间禁用关闭与撤销：本轮候选状态落盘会覆盖
// 此刻对 live state 的标记，关掉的条目会复活；落定后再处理，一次生效。
const pendingActionDisabled = computed(() => recordEditBusy.value || transport.value !== 'idle' || !!turnCompletion.value || savesCorrupt.value);
// 展示层去 ::（同本轮记录 D2 口径），账目原文数据不动。
const pendingRowText = (text: string) => text.replace(/\s*::\s*/g, '：');
// 088：待核对关闭流——玩家点“已解决”，只写该条的 closedBy（'player'），不改已结算状态、
// 不删条目、不碰流水与卷宗；写完立即存盘，折叠区里不再列出。程序侧关闭走同一口子
// closePendingEntry（ledger.ts）。已关闭的重复点按不到（已不在 pendingList 里）。
async function changePending(item: PendingLedgerEntry, close: boolean) {
  if (pendingActionDisabled.value || !recordEditAvailable()) return;
  const head = captureTurnHead(state.value);
  const select = (s: GameState) => s.ledger?.pending?.find(e => e.id === item.id);
  if (!head || select(head.state) !== item) { notifyFailure('待核对条目已变化，请重新选择。'); return; }
  const result = await withScopedRecord(head, select, (_entry, candidate) => close
    ? closePendingEntry(candidate, item.id, 'player') : reopenPendingEntry(candidate, item.id));
  if (result === 'saved') notify(close ? '已标记为已解决' : '已撤销，回到待核对');
  else reportRecordFailure(result, '待核对状态未能保存，原标记保持不变。');
}
function closePending(item: PendingLedgerEntry) { void changePending(item, true); }
const closedPendingList = computed(() => (state.value.ledger?.pending ?? []).filter(item => item.closedBy));
function reopenPending(item: PendingLedgerEntry) { void changePending(item, false); }
let formSendTimer: ReturnType<typeof setInterval> | undefined;

function discardFailedTurn() {
  retryTurn.value = null;
  if (saveRetryTurn.value) { discardStagedTurn(saveRetryTurn.value.candidate); saveRetryTurn.value = null; }
  if (failedTurnGroups.length) resetK3();
  for (const group of failedTurnGroups) {
    const index = groups.indexOf(group);
    if (index >= 0) groups.splice(index, 1);
  }
  failedTurnGroups = [];
}

const turnAudit = createTurnAudit?.();
function invalidateTurn() {
  turnAudit?.stop();
  if (runningTurn) { resetK3(); discardStagedTurn(runningTurn.candidate); }
  discardFailedTurn();
  runningTurn = null;
  curParser = null;
  pendingLine.value = null; streamingProse.value = null;
  curGroup = null;
  clearInterval(formSendTimer);
  engine.stop();

}

// Only source-verified, immutable reading works can outlive a discarded
// tool draft; no local form or intent channel is retained here.
const toolReading = new WeakMap<Group,{entries: StoryPanel[]; published: number}>();
function retainToolReading(group: Group, list: readonly MessagePart[]) {
  const record = toolReading.get(group) ?? {entries:[],published:0};
  let size = record.entries.reduce((n, entry) => n + entry.raw.trim().length + 2, 0);
  for (const part of list) {
    if (part.kind !== 'composition' || !part.partial?.copyOnly || !part.partial.committed ||
        !part.body || !part.raw || record.entries.some(entry => entry.body.trim() === part.body.trim())) continue;
    size += part.raw.trim().length + 2;
    if (record.entries.length >= 2 || size > 32768) break;
    record.entries.push(markRaw({...part, afterBlock:0, fenceIndex:-record.entries.length-1,
      identityKey:'tool-reading-'+group.id+'-'+record.entries.length}));
  }
  if (record.entries.length) toolReading.set(group,record);
}
function completeToolReading(group: Group, raw: string): string {
  const record = toolReading.get(group);
  if (!record?.entries.length) return raw;
  const seen = new Set<string>();
  for (const span of scanFences(raw.split(/\r?\n/))) if (span.envelope && span.closed) seen.add(span.body.trim());
  const retained = record.entries.filter(entry=>!seen.has(entry.body.trim()));
  record.published = retained.length;
  return retained.length ? retained.map(entry=>entry.raw.trim()).join('\n\n')+'\n\n'+raw : raw;
}
function publishCompositions(group: Group, list: MessagePart[]) {
  const present = list.filter((part): part is StoryPanel => part.kind === 'composition').map(part => markRaw(part));
  if (present.length && group === curGroup) noteTurnFeedback(group, 'visible');
  const retained = toolReading.get(group)?.entries;
  group.compositions = retained?.length
    ? [...retained.filter(entry=>!present.some(part=>part.partial?.committed && part.body.trim()===entry.body.trim())),...present]
    : present;
}

// Discarded/retried previews never publish. Save a local, inert snapshot of
// the source inputs only in the candidate that consumes this handoff.
const sealSourceInputs = new WeakMap<GenuiMessageStream, (stopped?: boolean) => void>();
function setTurnParser(candidate: GameState, group: Group, e13 = false) {
  pendingLine.value = null; streamingProse.value = null;
  const ctx = newCtx(candidate, undefined, e13);
  // 新消息走 GenUI 通道（围栏 JSON + 旧行协议双吃）；旧消息的回放另走纯 legacy。
  const parser = new GenuiMessageStream(ctx, undefined, false, true, true, true);
  curParser = parser;
  const owner = activeSlot()?.id;
  let prepare: Pick<TurnOptions,'panelContinuation'|'finalizeAssistantWire'> | undefined;
  if (owner && !group.meta && state.value.phase === 'life') {
    const active = () => curParser === parser && curGroup === group && activeSlot()?.id === owner &&
      state.value.phase === 'life' && !state.value.ended;
    const prior = lastAssistantGroup.value;
    const index = state.value.messages.length - 1;
    const message = state.value.messages[index];
    const panels = prior && !prior.interrupted && !prior.meta && !runningTurn?.turn.lifeRequest &&
      !runningTurn?.turn.create && !runningTurn?.retry && !e13 ? prior.compositions : undefined;
    const outline = panels?.length ? capturePanelContinuation(index, message, panels) : undefined;
    const sources = outline && new Map(outline.panels.map(p => [p.id,p.fenceIndex]));
    const read = (id:string) => {
      if (!sources || state.value.messages.length !== index + 1 || state.value.messages[index] !== message ||
          activeSlot()?.id !== owner || state.value.ended || state.value.phase !== 'life') return;
      const slot = sources.get(id);
      if (slot === undefined || !canContinuePanel(message,slot)) return;
      const entry = panels?.find(p => p.fenceIndex === slot);
      if (entry && entry.spec.root.id === id) return entry;
    };
    const wire = (id:string) => read(id)?.body;
    if (outline) prepare = { panelContinuation: outline, finalizeAssistantWire: raw=>expandPanelEdits(raw,wire) };
    const used = new Set<string>();
    if (panels?.length) sealSourceInputs.set(parser,(stopped = false)=>{
      if ((!stopped && !used.size) || !active() || runningTurn?.candidate !== candidate ||
          state.value.messages.length !== index+1 || state.value.messages[index] !== message) return;
      const target = candidate.messages[index];
      if (!message?.id || target?.id !== message.id || target.content !== message.content || toRaw(target) === toRaw(message)) return;
      // A stopped follow-up may never emit continueFrom. Retain the preceding
      // visible draft for history, but do not grant its old button another send.
      for (const panel of stopped ? panels : [...used].map(read)) {
        if (!panel || panel.isolatedRecovery || (panel.partial && (!panel.partial.committed || !panel.partial.settled)) ||
            !canContinuePanel(message,panel.fenceIndex) || !canContinuePanel(target,panel.fenceIndex)) continue;
        const receipt = target.compositions?.[panel.fenceIndex];
        if (receipt && toRaw(receipt) !== toRaw(message.compositions?.[panel.fenceIndex])) {
          try { sealPreviousInputs({spec:toRaw(panel.spec),state:toRaw(panel.state)},receipt,stopped); }
          catch { /* The existing validated receipt remains the fallback. */ }
        }
      }
    });
    if (!outline) parser.enableLocalEdits(active);
    else {
      parser.enableLocalEdits(active,(id,previewOnly)=>{
        if (!active() || used.has(id)) return;
        const panel = read(id);
        if (!panel) return;
        if (!previewOnly) used.add(id);
        return {spec:toRaw(panel.spec), state:toRaw(panel.state)};
      },wire);
    }
  }
  group.awaitingSave = undefined;
  group.compositions = undefined;
  group.blocks = ctx.blocks;
  return prepare;
}

// 流式思考面板（对齐 v59 pushThinkToken：实时追加，正文到来自动折叠）
function pushThinkToken(t: string) {
  if (!curGroup || curGroup.feedback === 'receiving' || curGroup.feedback === 'visible' || !t.trim()) return;
  noteTurnFeedback(curGroup, 'reasoning');
  let tb = curGroup.blocks.find(b => b.type === 'think' && (b as ThinkBlock).streaming) as ThinkBlock | undefined;
  if (!tb) {
    tb = reactive<ThinkBlock>({ id: thinkSeq++, type: 'think', text: '', streaming: true, open: true });
    curGroup.blocks.push(tb);
  }
  tb.text += t;
}
function collapseThinking() {
  if (!curGroup) return;
  const tb = curGroup.blocks.find(b => b.type === 'think' && (b as ThinkBlock).streaming) as ThinkBlock | undefined;
  if (tb) { tb.streaming = false; tb.open = false; }
}

let previewFlushAt=0;let previewFlushTimer:ReturnType<typeof setTimeout>|undefined;
const engine = new ModelPort({
  atomicCandidate: true,
  onAttempt(attempt) {
    if (!runningTurn || runningTurn.turn.options.logicalId !== attempt.logicalId) return;
    turnAudit?.stop();
    noteTurnFeedback(runningTurn.turn.group, 'attempt');
    runningTurn.attemptId = attempt.attemptId;
    runningTurn.error = undefined;
    runningTurn.turn.group.apiAction = false;
  },
  canContinueTurn(attempt) {
    const active = runningTurn;
    return !!active && active.attemptId === attempt.attemptId && active.turn.options.logicalId === attempt.logicalId
      && !creationGuard.isStale(active.turn.creationEpoch ?? creationGuard.current)
      && turnHeadMatches(active.turn.head, state.value);
  },
  onDeltaBatchEnd() {
    const now=performance.now();
    const flush=()=>{previewFlushAt=performance.now();if(curGroup&&curParser instanceof GenuiMessageStream&&curParser.flushPreview())publishCompositions(curGroup,curParser.compositions);};
    if(now-previewFlushAt>=80){clearTimeout(previewFlushTimer);flush();}
    else if(!previewFlushTimer){previewFlushTimer=setTimeout(()=>{previewFlushTimer=undefined;flush();},80-(now-previewFlushAt));}
  },
  onDelta(t) {
    if (curGroup && t.trim()) noteTurnFeedback(curGroup, 'receiving');
    motionClock.wake();
    if (curGroup?.meta) {
      let block = curGroup.blocks.find(b => b.type === 'prose');
      if (!block) { block = { id: ++thinkSeq, type: 'prose', text: '' }; curGroup.blocks.push(block); }
      if (block.type === 'prose') {
        block.text = (metaPreview ??= new ReadOnlyReply()).push(t);
        if (block.text.trim()) noteTurnFeedback(curGroup, 'visible');
      }
      return;
    }
    const before = curParser instanceof GenuiMessageStream ? curParser.compositions : undefined;
    const length = before?.length;
    const last = before?.at(-1);
    if (curParser instanceof GenuiMessageStream) curParser.push(t, false, true);
    else curParser?.push(t);
    if (curGroup && curGroup.draftKeep?.length) {
      // 重试后表单重新流出时，把玩家原来填的值放回去（只填空着的块，不覆盖新填写）。
      restoreInteractiveDrafts(curGroup.blocks, curGroup.draftKeep, true);
    }
    if (curGroup && curParser instanceof GenuiMessageStream) {
      const rawPending = curParser.pendingProse;
      const inWidget = curGroup.blocks.some(b => b.type === 'widget' && b.streaming);
      const isProtocolHead = !!rawPending && /^\s*(?:[\[［【]|::|#\d+\s|<{2,3}|```)/u.test(rawPending);
      const text = (inWidget || isProtocolHead) ? '' : rawPending;
      if (!text) pendingLine.value = null;
      else if (pendingLine.value?.groupId === curGroup.id) pendingLine.value.block.text = text;
      else pendingLine.value = {groupId:curGroup.id, block:{type:'prose',id:-1,text}};
      const list=curParser.compositions
      if(length!==list.length || last!==list.at(-1)){
        publishCompositions(curGroup, list);
      }
    }
    streamingProse.value = pendingLine.value ? curParser?.streamingProse ?? null : null;
    const tail = curGroup?.blocks.at(-1);
    if (curGroup && (pendingLine.value?.block.text.trim() || (tail?.type === 'prose' && tail.text.trim()))) noteTurnFeedback(curGroup, 'visible');
  },
  onThinkToken: pushThinkToken,
  onStatus(mode) {
    transport.value = mode;
    if (mode === 'idle') { retryWaitGroup.value = null; pendingLine.value = null; streamingProse.value = null; }
  },
  // Engine emits write before the first text delta of each sampling round;
  // later deltas cannot reopen thinking. Do not rescan the growing block list.
  onPhase(phase) {
    if (phase !== 'think') retryWaitGroup.value = null;
    if (phase === 'write') collapseThinking();
  },
  onThinking() { collapseThinking(); if (curGroup) addThinking(curGroup); },
  onClearThinking() { collapseThinking(); if (curGroup) clearThinking(curGroup); },
  onError(text, detail) {
    // 自动恢复时还没有最终结果；错误只在 onDone 按实际落盘结果显示一次。
    if (!runningTurn) { notify(text); return; }
    runningTurn.error = text;
    runningTurn.turn.group.apiAction = detail?.channel === 'auth';
  },
  onNotice(text) { refreshNarrativeApi(); notify(text); },
  onDiscardDraft(reason, readOnlyToolRound) {
    turnAudit?.stop();
    if (!curGroup || !runningTurn) return;
    noteTurnFeedback(curGroup, 'attempt');
    retryWaitGroup.value = reason === 'auto-retry' || reason === 'stream-retry' ? curGroup : null;
    // 草稿丢弃会重建解析器、清空本组块，浏览器丢了滚动锚点会把视图顶回顶部；
    // 先记下当前位置，重建后按新高度钳制恢复，别让正在读的她掉回第一张。
    const feed = storyFeed.value;
    const savedTop = feed ? feed.scrollTop : 0;
    // 交互组件生命周期：出错不重填——先快照本组交互块已填的值，重建后再放回去（只清 AI 生成块，不清表单）。
    const drafts = snapshotInteractiveDrafts(curGroup.blocks);
    curGroup.draftKeep = drafts.length ? drafts : undefined;
    if (reason === 'tool-round' && readOnlyToolRound && curParser instanceof GenuiMessageStream &&
        !runningTurn.retry && !runningTurn.turn.lifeRequest && !runningTurn.turn.create &&
        !runningTurn.turn.options.explicitRecovery && !runningTurn.turn.options.silent)
      retainToolReading(curGroup,curParser.compositions);
    else toolReading.delete(curGroup);
    curParser?.rollbackTx();
    if (curGroup.meta) { curParser = null; metaPreview = undefined; curGroup.blocks = []; }
    else setTurnParser(runningTurn.candidate, curGroup, isE13Ablation(runningTurn.turn.options.ablation ?? ABLATION_DEFAULT));
    restoreInteractiveDrafts(curGroup.blocks, drafts);
    if (toolReading.has(curGroup)) publishCompositions(curGroup,[]);
    if (feed && savedTop > 0) {
      nextTick(() => {
        const max = Math.max(0, feed.scrollHeight - feed.clientHeight);
        const prevBehavior = feed.style.scrollBehavior;
        feed.style.scrollBehavior = 'auto';
        feed.scrollTop = Math.min(savedTop, max);
        feed.style.scrollBehavior = prevBehavior;
        markSelfScroll(feed);
        // 2a 状态机集成：恢复位置后更新状态机
        scrollMachine.value = {
          ...scrollMachine.value,
          lastScrollTop: feed.scrollTop,
        };
      });
    }
  },
  // 142b：onDone 是 async——引擎会等它 resolve 才记回合结束；里面的 saveTurnCandidate 等写盘落袋才报 saved。
  async onDone(raw, complete, assistantIndex, noteSaved, attempt, audit) {
    const running = runningTurn;
    if (!running || !attempt || attempt.logicalId !== running.turn.options.logicalId || attempt.attemptId !== running.attemptId) return;
    const { turn, candidate } = running;
    const retainedCount = toolReading.get(turn.group)?.published ?? 0;
    // 迟到响应守卫（已提交标记 + 轮次号）：玩家提交创角后，提交前开跑的回合一律丢弃，
    // 不覆盖玩家已经完成的选择，也不把旧候选写回存档（存档头校验仍会兜底）。
    if (creationGuard.isStale(turn.creationEpoch ?? creationGuard.current)) {
      resetK3();
      runningTurn = null;
      curParser = null;
      curGroup = null;
      pendingLine.value = null; streamingProse.value = null;

      return;
    }
    let result: 'saved' | 'conflict' | 'failed' | undefined;
    let parsedBlocks: readonly GameBlock[] | null = null;
    let expressionDiagnostics: string[] | undefined;
    const markProtocol = () => {
      if (assistantIndex === undefined) return;
      stampProtocol(candidate.messages[assistantIndex]);
    };
    const isMeta = turn.options.turnKind === 'meta';
    pendingLine.value = null;
    // A creation submission and its opening are one atomic transition. A
    // streamed fragment may remain readable, but cannot publish phase=life or
    // the provisional protagonist registrations before the opening completes.
    if (!complete && !isMeta && !turn.create) raw = withoutIncompleteEdits(raw);
    const partial = !turn.create && !complete && !!raw.trim() && (!!curParser || isMeta);
    const frame = complete || partial ? Symbol('turn-save') : undefined;
    if (frame) savingFrame.value = frame;
    try {
    // partial/meta 同门：中断轮与场外轮保存前过同一道事实门。
    // partial 同结算前口径（闭合行写的状态留、残行不发证、后处理字段回滚）；
    // meta 全冻结（场外文本照存、受管状态一字不动、标注不添）。
    // 历史前缀被改不丢正文：按发送前基线修复前缀后照常保存并明说。
    // 门自身抛错/上下文缺失 fail-open 保正文并明说未过门，不假装检过。
    const runSaveGate = (stage: 'partial' | 'meta') => {
      const ctx = audit?.saveGate;
      if (!ctx || ctx.attemptId !== attempt.attemptId) {
        notify(stage === 'meta' ? '场外轮保存门上下文缺失，本轮未过门保存。' : '中断轮保存门上下文缺失，已输出正文未过门保存。');
        return;
      }
      try {
        const result = gateCandidateSave(candidate, ctx.baseline, {
          text: ctx.text, slotId: ctx.slotId, attemptId: ctx.attemptId,
          raw: ctx.raw, toolCalls: [...ctx.toolCalls],
        }, { stage });
        if (!result.factAllowed) {
          try {
            const baseMessages = (JSON.parse(turn.head.baseline) as GameState).messages ?? [];
            const suffix = candidate.messages.slice(baseMessages.length);
            candidate.messages = [...baseMessages, ...suffix];
            if (assistantIndex !== undefined) assistantIndex = candidate.messages.length - 1;
            notify('历史消息已被改动，已按发送前基线恢复，正文照常保存。');
          } catch { notify('历史消息已被改动且基线恢复失败，正文照常保存，请核对存档。'); }
        }
        if (result.rollbackPlan.length) {
          applyCandidateRollback(candidate, result.rollbackPlan);
          notify(`${stage === 'meta' ? '场外轮' : '中断轮'}事实门回滚 ${result.violations.length} 处违规字段，正文照常保存：${result.violations.slice(0, 3).map(v => v.reason).join('；')}`);
        }
        if (stage === 'partial' && assistantIndex !== undefined) {
          const message = candidate.messages[assistantIndex];
          if (message) appendInferenceAnnotations(candidate, result.annotations, message);
        }
      } catch { notify('保存门检查失败，正文照常保存，本轮字段未过门。'); }
    };
    if (isMeta) {
      const block = turn.group.blocks.find(b => b.type === 'prose');
      if (block) block.text = readOnlyReplyText(raw);
      metaPreview = undefined;
    }
    if (isMeta && (complete || partial)) {
      if (partial) { candidate.messages.push(stampNewMessage(candidate, { role: 'assistant', content: raw, silent: true, turnKind: 'meta' })); assistantIndex = candidate.messages.length - 1; }
      parsedBlocks = turn.group.blocks;
      runSaveGate('meta');
      try { result = turn.lifeRequest && !settleLifeResponse(candidate,turn.lifeRequest,partial) ? 'conflict' : await saveTurnCandidate(turn.head, state.value, candidate); } catch { result = 'failed'; }
    }
    if (partial && !isMeta) {
      curParser!.finishPartial();
      if (curParser instanceof GenuiMessageStream && (curParser.deferredComposition || retainedCount>0)) {
        const thinking = turn.group.blocks.filter(b => b.type === 'think');
        const snapshot = safeClone(toRaw(candidate));
        const fallback = snapshot.phase === 'life'
          ? GenuiMessageStream.readStoppedStory(raw, newCtx(snapshot), true)
          : parseAssistantV2Compositions(raw, newCtx(snapshot), undefined, true);
        turn.group.withdrewPanel = 'withdrewPanel' in fallback && fallback.withdrewPanel === true;
        turn.group.blocks = [...thinking, ...fallback.blocks];
        turn.group.compositions = fallback.compositions.filter((part): part is StoryPanel =>
          part.kind === 'composition' && part.stoppedArtifact === true).map(part =>
          markRaw({ ...part, afterBlock: part.afterBlock + thinking.length }));
      }
      candidate.messages.push(stampNewMessage(candidate, { role: 'assistant', content: raw, silent: true }));
      assistantIndex = candidate.messages.length - 1;
      markProtocol();
      runSaveGate('partial');
      if (curParser instanceof GenuiMessageStream) sealSourceInputs.get(curParser)?.(true);
      parsedBlocks = turn.group.blocks;
      try { result = turn.lifeRequest && !settleLifeResponse(candidate,turn.lifeRequest,partial) ? 'conflict' : await saveTurnCandidate(turn.head, state.value, candidate); } catch { result = 'failed'; }
      // S01-B: saveTurnCandidate commits the snapshot and history together.
      if (result === 'saved') refreshMindClock();
    }
    if (!isMeta && complete && assistantIndex !== undefined && curParser) {
      // 二道终检：后处理写全在首门之后。检查点 A 在解析刷尾后、提取注册
      // 前（尾行假 [关系]/[卷宗] 不许先登记成册）；检查点 B 在全部后处理
      // 后、存档前。违规字段回滚、正文照常保存；终检自身抛错 fail-open
      // 不丢正文（与各后处理步同口径）。audit 缺失时入口自拍基线降级。
      const postGateCtx = audit?.postGate;
      let postGateBaseline: CandidateBaseline = postGateCtx?.baseline
        ?? snapshotCandidateBaseline(candidate);
      let postGateDenied = false;
      const doneAssistantIndex = assistantIndex;
      const runPostGate = () => {
        try {
          const result = gateCandidateSave(candidate, postGateBaseline, {
            text: postGateCtx?.text ?? '',
            slotId: postGateCtx?.slotId ?? turn.head.slot?.id ?? 'default',
            attemptId: postGateCtx?.attemptId ?? attempt.attemptId,
            raw: postGateCtx?.raw ?? candidate.messages[doneAssistantIndex]?.content ?? raw,
            toolCalls: [],
          }, {
            stage: 'post-done',
            originBaseline: postGateCtx?.originBaseline,
            assistantIndex: doneAssistantIndex,
          });
          if (!result.factAllowed) { postGateDenied = true; return; }
          if (result.rollbackPlan.length) {
            applyCandidateRollback(candidate, result.rollbackPlan);
            notify(`终检回滚 ${result.violations.length} 处违规字段，正文照常保存：${result.violations.slice(0, 3).map(v => v.reason).join('；')}`);
          }
          const message = candidate.messages[doneAssistantIndex];
          if (message) appendInferenceAnnotations(candidate, result.annotations, message);
          postGateBaseline = snapshotCandidateBaseline(candidate);
        } catch { /* 终检失败不拦存档：正文已出，先保住本轮。 */ }
      };
      try {
        curParser.push('', true);
        if (curParser instanceof GenuiMessageStream && !curParser.deferredComposition && !curParser.fenceFailed) expressionDiagnostics = [];
      } catch { /* 解析收尾失败不拦存档：正文已出，先保住本轮。 */ }
      runPostGate();
      // 每轮结束后程序侧提取注册：读本轮已解析的 [关系]/[背包]/[卷宗] 落册，不靠模型调工具；
      // 在存档写入之前跑，提取得的条目随本轮一起保存（2026-11-30 治本修图鉴不注册）
      // v1.3.123：各步独立兜底——任一步失败只丢该步的附加内容，不丢正文、不拦存档。
      // 此前一个 try 包住全部，任一步抛错就整轮按 failed 丢掉，已出的正文也跟着没了。
      try { await extractTurnRegistrations(candidate, characterGateForSlot(turn.head.slot?.id, batch => submitTurnRegistration(candidate, batch), { branchId: turn.head.slot?.branchId })); } catch { /* 提取失败不拦存档 */ }
      // 历史摘要：本轮人生戏完成即提一行，存在候选存档里随本轮一起提交；旧轮以后凭它代替原文
      try { writeHistorySummary(candidate, assistantIndex); } catch { /* 摘要失败不拦存档 */ }
      // 未了结的钩子与承诺：按本轮 [摘要] 块立新账、标了结，随本轮一起保存（v1.3.25）
      let openItemMissed: ReturnType<typeof updateOpenItems>['missed'] = [];
      try { openItemMissed = updateOpenItems(candidate, assistantIndex, { skipPromiseCreates: (mindHostModules.value?.shouldRetireOpenItemPromises(candidate, mindHostEnabled.value, true) ?? false) && /\[诺\]/.test(candidate.messages[assistantIndex]?.content ?? '') }).missed; } catch { /* 未了结失败不拦存档 */ }
      // REPORT-182/183 双写退役：对账评估+过门后承诺停双写
      // （钩子照常、字段不删、默认关零变化）。
      let retireDirty = new Set<number>();
      try {
        // REPORT-186：钩子兑现号直达账本（副本清后 openItems
        // 查不到）；prune 后的 openItems 一并回写，此前只回写
        // mind，清副本从未落盘。
        const hookField = parseSummaryBlock(candidate.messages[assistantIndex]?.content ?? '').hook;
        const hookResolves = hookField ? parseOpenItemField(hookField, 'hook').resolves : [];
        const retired = mindHostModules.value?.settleRetireTurn(candidate, mindTurnOf(candidate), { enabled: mindHostEnabled.value, hookResolves }) ?? { changed: false, state: candidate };
        if (retired.changed && retired.state.mind) candidate.mind = retired.state.mind;
        if (retired.changed) candidate.openItems = retired.state.openItems;
        const round = 'round' in retired ? retired.round : undefined;
        retireDirty = new Set([...(round?.onlyOpen ?? []),
          ...(round?.statusDiff ?? []), ...(round?.fieldDiff ?? []),
          ...(round?.ambiguous ?? [])]);
      } catch { /* 对账失败不拦存档 */ }
      // 兑现 missed 回响排在退役对账之后判（退役钩子直达账本
      // 已结的是假 missed）；真 missed 进 ledger.pending 待核对，
      // 与 [报] 路径同口径，下一轮注入、玩家可关。对账抛错也不丢回响。
      try { recordMissedOpenItemEcho(candidate, openItemMissed, assistantIndex); } catch { /* 回响失败不拦存档 */ }
      // 终态容量帽：同步/对账先跑完再裁，对账 dirty 行豁免
      // （软帽，不洗 dirty 为 clean）；号单调不复用。
      try { trimTerminalOpenItems(candidate, retireDirty); } catch { /* 裁剪失败不拦存档 */ }
      markProtocol();
      if (curParser instanceof GenuiMessageStream && (curParser.deferredComposition || retainedCount>0)) {
        try {
          const slot = activeSlot();
          const message = candidate.messages[assistantIndex];
          const snapshot = safeClone(toRaw(candidate));
          const host = slot ? { save: { ...slot, state: toRaw(candidate) }, genre: getGenreMeta(candidate.genre).id, messageId: String(assistantIndex), mode: 'live' as const, mediaHost: candidate.phase === 'life' && !turn.create ? storyMediaHost(slot.id, assistantIndex, message) : undefined, isVisible: () => candidate.phase !== 'character' || (!creationBusy.value && state.value.phase === 'character' && activeSlot()?.id === slot.id && state.value.messages[assistantIndex!] === candidate.messages[assistantIndex!]), onIntent: onCompositionIntent } : undefined;
          const morph = curParser.morphHandoff();
          const handoff = retainedCount ? new Map([...morph].map(([i,part])=>[i+retainedCount,part])) : morph;
          const mounted = parseAssistantV2Compositions(message.content, newCtx(snapshot, assistantIndex, isSettlementMessage(message.content)), host, true, handoff);
          const thinking = turn.group.blocks.filter(b => b.type === 'think');
          turn.group.blocks = [...thinking, ...mounted.blocks];
          const entries = mounted.compositions.filter((part): part is Extract<MessagePart, { kind: 'composition' }> => part.kind === 'composition');
          // Let the player finish an adjustment while the save is in flight.
          // The actual receipt is built from the new host tree, not this view.
          if (turn.group.compositions?.some(entry => entry.partial?.local)) turn.group.awaitingSave = turn.group.compositions;
          turn.group.compositions = sealPublishedPanels(entries.map(part => markRaw({ ...part, afterBlock: part.afterBlock + thinking.length })));
          syncK3(turn.group);
          if (entries.length || mounted.failedIndices.length) {
            const receipts: NonNullable<typeof message.compositions> = [];
            // S5 · 挂载即写回执：初值快照先行（state + stateHash），提交时再按提交快照刷新；
            // 全围栏失败时亦写 { validated: false, at: 0 }，刷新重开仍走宿主只读摘录与局部岛屿恢复，不退化成裸占位。
            for (const entry of entries) {
              if (entry.isolatedRecovery) { receipts[entry.fenceIndex] = { validated: false, at: 0 }; continue; }
              const receipt = entry.state && isRoomLocalState(entry.state) ? createReceipt(entry.state).receipt : entry.receipt;
              const base = {validated: true, at: Date.now(), ...(entry.revisionOf ? {revisionOf:entry.revisionOf} : {})};
              receipts[entry.fenceIndex] = receipt ? stampStoredReceipt(base, receipt) : base;
            }
            for (const failedIdx of mounted.failedIndices) {
              receipts[failedIdx] ??= { validated: false, at: 0 };
            }
            message.compositions = Array.from({ length: receipts.length }, (_, i) => receipts[i] ?? { validated: false, at: 0 });
          }
          // A degraded but mountable work still has diagnostics. Do not clear them just because DOM mounted.
          if (host && slot?.id === turn.head.slot?.id && (mounted.expressionDiagnostics.length || (!mounted.failed && !mounted.failedIndices.length && !entries.some(e => e.isolatedRecovery)))) {
            expressionDiagnostics = mounted.expressionDiagnostics;
          }
        } catch {
          // 处理异常时仍展示原文，不写未校验回执。
          resetK3();
          turn.group.compositions = undefined;
          turn.group.blocks = candidate.phase === 'character' ? turn.group.blocks.filter(b => b.type === 'think') : [...turn.group.blocks.filter(b => b.type === 'think'), { id: ++thinkSeq, type: 'prose', text: readOnlyReplyText(candidate.messages[assistantIndex].content) }];
        }
      }
      const composition = turn.create?.composition;
      if (turn.create && turn.create.host !== HOST_CREATION) {
        const receipt = composition && candidate.messages[composition.messageIndex]?.compositions?.[composition.fenceIndex];
        if (receipt?.validated && !receipt.submitted && !compositionUncertain(receipt)) {
          receipt.submitted = composition!.submitted; receipt.at = Date.now();
          // S5 · 提交成功后把回执刷新成提交那一刻的快照；超限未存快照时保留挂载时的初值快照。
          if (composition!.receipt) refreshStoredReceipt(receipt, composition!.receipt);
        } else { postGateDenied = true; }
      }
      if (curParser instanceof GenuiMessageStream) sealSourceInputs.get(curParser)?.();
      parsedBlocks = turn.group.blocks;
      runPostGate();
      // 历史前缀被后处理改写：出处链断裂，不保存、走冲突路径明说。
      try { result = postGateDenied ? 'conflict' : turn.lifeRequest && !settleLifeResponse(candidate,turn.lifeRequest,partial) ? 'conflict' : await saveTurnCandidate(turn.head, state.value, candidate); } catch { result = 'failed'; }
      // S01-B: saveTurnCandidate commits the snapshot and history together.
      if (result === 'saved') refreshMindClock();
    }
    toolReading.delete(turn.group);
    // dropPreview retires an unfinished fence in the parser, not in the last published copy.
    // Reconcile only an abandoned preview; a full host mount above owns its own state.
    if (candidate.phase === 'character' && curParser instanceof GenuiMessageStream && !curParser.deferredComposition
        && turn.group.compositions?.some(entry => entry.partial?.committed === false)) {
      publishCompositions(turn.group, curParser.compositions);
    }
    if (complete || audit?.toolDenials?.length) auditDirectorTurn({ turnId: attempt.attemptId, raw, blocks: parsedBlocks, audit,
      previousChoices: running.turn.options.choice?.selected.map(item => item.title),
      properNames: () => [protagonistName(candidate)], characterCores: () => characterCores(peekTujian(candidate)),
      // v1.3.104：审计按轮次区分——turn.create 只在用户提交创角表单后那一轮存在，
      // 该轮先把 candidate.phase 置 'life' 再发首轮正文，即开场轮；
      // 创角表单生成那轮 turn.create 未设、candidate.phase 仍是 'character'。
      // 必须用 candidate.phase，不能用 state.value.phase（onDone 时 state.value
      // 还是上一轮的旧状态，开场轮的 state.value.phase 仍是 'character'）。
      roundKind: turn.create ? 'opening' : candidate.phase === 'character' ? 'creation' : 'prose',
      ...(candidate.phase === 'character' ? { creationCoverage: turn.group.compositions?.length === 1
        ? inspectCreation(turn.group.compositions[0].spec, getGenreMeta(candidate.genre).id)
        : { complete: false, missing: creationFields(candidate.genre), errors: ['缺少唯一可用创角信封'] } } : {}) });
    if (result === 'saved') {
      if (!isMeta && complete && assistantIndex !== undefined && expressionDiagnostics !== undefined) {
        commitEgiDiagnostics(turn.head.slot?.id, String(assistantIndex), candidate.phase, expressionDiagnostics, undefined, audit?.egiScope);
      }
      // v1.3.123：本轮已存上，首轮中断时记进 failedTurnGroups 的本组不再是失败组——
      // 不清掉的话，下次发消息时 discardFailedTurn 会把这组（已存好的正文）从界面上删掉。
      failedTurnGroups = failedTurnGroups.filter(g => g !== turn.group && g !== turn.userGroup);
      const previous = state.value;
      if (turn.create) for (const block of turn.create.source?.blocks ?? []) {
        if (block.type === 'form') block.done = true;
      }
      curParser?.commitTx();
      carryTurnImages(state.value, candidate);
      state.value = candidate;
      turn.group.assistantIndex = assistantIndex;
      turn.group.interrupted=partial;
      if(turn.userGroup && assistantIndex!==undefined)turn.userGroup.userIndex=assistantIndex-1
      const owner=activeSlot()
      if (curParser instanceof GenuiMessageStream && complete && !partial && !turn.create && !isMeta && assistantIndex !== undefined &&
          owner?.id === turn.head.slot?.id && runningTurn === running && candidate.phase === 'life' && !candidate.ended) {
        const receipts = candidate.messages[assistantIndex]?.compositions;
        const carried = curParser.finishLocalEdits(index => receipts?.[index+retainedCount]?.validated === true);
        if (!carried) notify('面板内容有变化，请核对刚才的选择。');
      }
      if(owner && !partial && candidate.phase==='life'){
        if(previous.messages.length)void checkpoint(owner.id,toRaw(previous))
        void checkpoint(owner.id,toRaw(candidate))
      }
      if (partial && running.error) turn.group.blocks.push({ id: ++thinkSeq, type: 'error', text: savedFragmentNotice(running.error) });
      if (partial) releaseStoppedText(attempt.attemptId);
      if (turn.lifeRequest) clearLifeResponsePreview(turn.head.slot.id, turn.lifeRequest.id);
      noteSaved?.();
      if (turnAudit && runningTurn === running && !isMeta && complete && !partial && !turn.create &&
          candidate.phase === 'life' && assistantIndex !== undefined && turn.group.compositions?.length === 1) {
        const entry = turn.group.compositions[0];
        if ((!entry.partial || entry.partial.committed === true) &&
            candidate.messages[assistantIndex]?.compositions?.[entry.fenceIndex]?.validated === true)
          void turnAudit.saved(entry.spec);
      }
      if (soundEnabled.value) {
        if (!previous.ended && candidate.ended && turn.group.blocks.some(block => block.type === 'ending')) {
          if (storyVisible()) void nextTick(() => {
            if (state.value === candidate && storyVisible()) playSound('ending');
          });
        } else if (assistantIndex !== undefined && hasNewMajorBreakthrough(previous, candidate, assistantIndex)) {
          playSound('breakthrough');
        }
      }
    } else {
      resetK3();
      turn.group.compositions = undefined;
      const sameHead = turnHeadMatches(turn.head, state.value, 'save-retry');
      const conflict = result === 'conflict' || !sameHead;
      if (conflict) notify('存档已变化，本轮未保存。');
      // 开场中断：只保留已经投影到屏幕的正文（包含未换行的最后一句）。
      // 不调用 finish，不把未闭合的协议、按钮或候选状态变成有效剧情。
      if (sameHead && turn.create && !complete) {
        const pending = curParser instanceof GenuiMessageStream ? curParser.pendingProse : '';
        turn.group.blocks = turn.group.blocks.filter(b => b.type === 'prose');
        if (pending) turn.group.blocks.push({ type: 'prose', id: ++thinkSeq, text: pending });
      }
      const message = !sameHead ? '存档已变化，本轮未保存。'
        : result === 'failed' ? '存档写入失败，本轮未保存。正文已保留，点「重试保存」只重写存档，不重新生成。'
        : turn.create && !complete ? (running.error ?? '首章生成中止。')
          + (turn.group.blocks.length ? '片段仅在本页可读。' : '')
          + '人物尚未定案，可检查资料后重新提交。'
        : running.error ?? '本轮未完成，未保存。';
      if (sameHead && turn.create) {
        for (const block of turn.create.source?.blocks ?? []) {
          if (block.type === 'form') block.done = false;
        }
        // 创角提交失败：清掉这次提交写的决定回执，让表单重新可填（重试不必重填的是剧情交互，不是定命）。
        const sourceIndex = turn.create.source?.assistantIndex;
        const sourceMessage = sourceIndex === undefined ? undefined : state.value.messages[sourceIndex];
        if (sourceMessage?.interactive?.length) {
          sourceMessage.interactive = [];
          saveState(state.value);
        }
      }
      // v1.3.123：保存失败也不抹掉已流出的正文——错误块追加在已出块后面，玩家至少能读到本轮正文，再点重试。
      // 此前整组只剩一个错误块，已出的正文直接没了（2026-12-06 第 23 轮：诊断明明显示已出正文，界面上却什么都没有）。
      turn.group.blocks = [...turn.group.blocks.filter(b => b.type !== 'error'), { id: ++thinkSeq, type: 'error', text: message }];
      if (!conflict && !complete && !partial && !attempt.toolWrites) recoverDraft(turn);
      failedTurnGroups = turn.userGroup ? [turn.userGroup, turn.group] : [turn.group];
      if (!complete && attempt.canRetry && sameHead && !hasPendingTurnImages(state.value)) retryTurn.value = turn;
      if (result === 'failed' && sameHead && (complete || partial))
        saveRetryTurn.value = { turn, candidate, assistantIndex, partial, error: running.error };
      if (conflict || (storyVisible() && (result === 'failed' || running.error || complete))) {
        playSound('failure');
      }
    }
    turn.group.awaitingSave = undefined;
    runningTurn = null;
    curParser = null; curGroup = null; pendingLine.value = null; streamingProse.value = null;
    // true = 候选保留待重试保存，引擎不许丢弃暂存结算/登记/守卫。
    return !!saveRetryTurn.value && saveRetryTurn.value.turn === turn;
    } finally {
      if (frame && savingFrame.value === frame) savingFrame.value = undefined;
    }
  },
  // Stage 1 内核：打算清单只听这里更新。收尾那次 onPlanChange 到时 curGroup 已清，沿用本轮的组。
  onPlanChange(s) {
    const allToolItems = s?.items.filter(item => item.id.startsWith('tool:')) ?? [];
    toolsInFlight.value = allToolItems.some(item => item.status === 'in_progress');
  },
});
// 世界设定功能暂时关闭：不向引擎提供任何世界设定（恢复时改回 () => getWorlds().items）
engine.getWorlds = () => [];

// FIS-04：未提交标记（停止后显示但未正式提交的内容）
const uncommittedMarks = computed(() => {
  if (!runningTurn) return [];
  const { candidate, turn } = runningTurn;
  const lastIndex = candidate.messages.length - 1;
  const lastMessage = candidate.messages[lastIndex];
  // 停止后 transport 会变 idle，但还在 runningTurn 中表示未正式提交
  // 只有在 onDone 完成并清除 runningTurn 后才算正式提交
  if (lastMessage?.role === 'assistant' && transport.value === 'idle' && lastMessage.content) {
    return [{
      messageIndex: lastIndex,
      label: '未定稿',
    }];
  }
  return [];
});

/* 交互组件生命周期（2026-12-10）：
   - 提交即回执：写进主持消息的 interactive 字段并立刻存盘，回放重建直接读它；
   - 旧轮未交的交互块在新请求开跑时封存（done），刚被打断的草稿块保留可填数据（见 onDiscardDraft）。 */
/* perf：决定回执先写内存，落盘延后一帧——点击首帧只上屏气泡，
   全量序列化不挡绘制。send 开跑前 flushDecisionSave 同步结清，
   captureTurnHead 的盘头与回执保持一致；一帧内多次决定合并一次落盘。 */
let decisionSavePending: { state: GameState; slotId: string | undefined } | null = null;
function flushDecisionSave() {
  const pending = decisionSavePending;
  if (!pending) return;
  decisionSavePending = null;
  // 一帧内已切档/换态：回执属于旧态，不把新态写进别的槽。
  if (state.value === pending.state && activeSlot()?.id === pending.slotId) saveState(pending.state);
}
function recordDecision(group: Group, block: GameBlock | undefined, text: string, revised = false) {
  if (lifeActionPending.value || !block || !isInteractiveBlock(block) || group.assistantIndex === undefined) return false;
  const slot = interactiveOrdinal(group.blocks, block);
  if (slot < 0) return false;
  writeReceipt(state.value, group.assistantIndex, slot, text, revised);
  if (!decisionSavePending) afterPaint(flushDecisionSave);
  decisionSavePending = { state: state.value, slotId: activeSlot()?.id };
  return true;
}
engine.lockStaleForms = () => {
  for (const g of groups) {
    if (g === curGroup) continue;
    for (const b of g.blocks) {
      // 旧轮没交的交互块在新一轮开跑时封存；不补回执（那不是玩家做过的决定），
      // 回放时「后面已有主持正文」同样会把它折叠，不依赖运行时标记。
      if ((b.type === 'choices' || b.type === 'proposal' || b.type === 'form') && !(b as { done?: boolean }).done) (b as { done?: boolean }).done = true;
    }
  }
};
/* 表单/选项卡/提议提交：先落决定回执再发；反悔走 revise（追加一条更正，不删旧消息）。 */
function onBlockSend(text: string, block: GameBlock | undefined, group: Group) {
  if (recordEditBusy.value || lifeActionPending.value) return;
  if (state.value.phase === 'character') {
    if (block?.type === 'widget') {
      state.value.phase = 'life';
      sendWhenIdle(text);
    }
    return;
  }
  recordDecision(group, block, text);
  if (block?.type === 'proposal' && text.startsWith('【采纳】')) applyStats(block.text, state.value);
  sendWhenIdle(text);
}
function onBlockRevise(text: string, block: GameBlock, group: Group) {
  if (recordEditBusy.value || lifeActionPending.value) return;
  if (state.value.phase === 'character') return;
  if (engine.streaming) return;
  recordDecision(group, block, text, true);
  send(`（更正上一轮决定）${text}`, { reviseChoice: block.type === 'choices' });
  notify('已按新的决定继续；旧决定留在历史里，账目与图鉴不回溯。');
}

// 表单提交遇流式中：等本轮结束再发（对齐 v59 submitForm 的等待）
function sendWhenIdle(text: string) {
  if (text === '【重新开始】' && state.value.ended && !engine.streaming) {
    startNew();
    return;
  }
  if (!engine.streaming && !turnCompletion.value) { send(text); return; }
  const target = activeSlot();
  clearInterval(formSendTimer);
  formSendTimer = setInterval(() => {
    if (activeSlot() !== target) { clearInterval(formSendTimer); notify('已切换存档，刚才提交的决定没有发送，请在当前存档重新提交。'); return; }
    if (!engine.streaming && !turnCompletion.value) { clearInterval(formSendTimer); send(text); }
  }, 300);
}

function choiceActive(group: Group) {
  const index = group.assistantIndex;
  return !lifeActionPending.value && !recordEditBusy.value && !turnCompletion.value && genreSupported.value && state.value.phase === 'life' && transport.value === 'idle' && !state.value.ended
    && groups.at(-1)?.id === group.id && index !== undefined
    && index === state.value.messages.length - 1 && state.value.messages[index]?.role === 'assistant';
}

// A compatibility choice is merely a player-editable draft. It cannot create
// an interactive receipt, call onCompositionIntent, or start a model request.
function compatibilityDraftActive(group: Group, block: GameBlock) {
  const m = group.assistantIndex === undefined ? undefined : state.value.messages[group.assistantIndex];
  return canOfferCompatibilityDraft({ active: choiceActive(group) && group.blocks.includes(block) && m?.role === 'assistant' && !savesCorrupt.value && !retryTurn.value, protocol: m?.protocol, silent: m?.silent, planning: !!m?.planning, meta: group.meta || m?.turnKind === 'meta', blocked: !!group.compositions?.length || !!m?.compositions?.length, done: (block as {done?: boolean}).done });
}
function recoverCompatibilityDraft(group: Group, block: GameBlock, option: number) {
  if (!compatibilityDraftActive(group, block)) return;
  const value = legacyDraftOptions(block)[option]?.draft;
  if (!value) return;
  const prior = currentDraft();
  if (prior.trim() && prior !== value) { notify('输入栏已有草稿，请先处理后再选择。'); return; }
  editDraft(value);
  nextTick(() => resizeInput());
  notify('已填入输入栏，确认内容后由你发送。');
}

function submitChoice(group: Group, text: string, submission: ChoiceSubmission, block?: GameBlock) {
  if (!choiceActive(group) || group.assistantIndex === undefined) return;
  recordDecision(group, block, text);
  send(text, { choice: { ...submission, sourceIndex: group.assistantIndex } });
}

// 没有选择时复用输入栏的空发送，正文到此为止。
const noChoiceFallbackVisible = computed(() => {
  const group = groups.at(-1);
  const index = group?.assistantIndex;
  const message = index === undefined ? undefined : state.value.messages[index];
  let hasActionableComposition = false;
  let hasUncertainComposition = false;
  if (group && index !== undefined) {
    for (const entry of group.compositions ?? []) {
      if (entry.isolatedRecovery || !showComposition(group, entry)) continue;
      const receipt = state.value.messages[index]?.compositions?.[entry.fenceIndex];
      if (compositionUncertain(receipt)) { hasUncertainComposition = true; continue; }
      if (entry.partial && !entry.partial.committed) continue;
      if (!receipt?.validated || compositionSubmitted(receipt)) continue;
      if (analyzeLifeSubmission(toRaw(entry.spec), entry.state).hasActionPath) hasActionableComposition = true;
    }
  }
  return showNoChoiceFallback({
    phase: state.value.phase,
    ended: !!state.value.ended,
    idle: genreSupported.value && !savesCorrupt.value && screen.value === 'game' && activeTab.value === 'story'
      && transport.value === 'idle' && !turnCompletion.value && !retryTurn.value,
    latestIsAssistant: !!group && !group.meta && index !== undefined
      && index === state.value.messages.length - 1 && message?.role === 'assistant'
      && !message.silent && message.turnKind !== 'meta',
    thinking: !!group?.thinking,
    blocks: (group?.blocks ?? []).map(block => ({
      type: block.type,
      kind: block.type === 'form' ? block.kind : undefined,
      done: (block as { done?: boolean }).done,
      items: block.type === 'choices' ? block.items : undefined,
    })),
    hasActionableComposition,
    hasUncertainComposition,
  });
});
const continueInComposer = computed(() => noChoiceFallbackVisible.value
  && !input.value.trim() && !pendingImages.value.length && !draftQuote.value);

/** Take only earlier, already displayed prose and a static artwork's public
 * literal title. The caller never passes saved receipts/draft bags as text. */
function readPublishedTurn(source: GameState['messages'][number], owner: string, origin: GameState): readonly string[] {
  if (state.value !== origin || activeSlot()?.id !== owner || origin.phase !== 'life' || origin.ended) return [];
  for (let i = groups.length - 1, checked = 0; i >= 0 && checked++ < 28; i--) {
    const group = groups[i], index=group.assistantIndex;
    if (index === undefined || group.meta || group.interrupted || group.thinking) continue;
    const saved=origin.messages[index];
    if (!source.id || source.id!==saved?.id || source.content!==saved.content || source.round!==saved.round) continue;
    const fragments: PublicFragment[]=[];
    group.blocks.slice(0,40).forEach((b,k)=>{
      if (b.type==='prose') fragments.push({offset:k*2,kind:'prose',text:b.text});
    });
    for (const part of (group.compositions ?? []).slice(0,8)) {
      const root=part.spec.root, p=root.props;
      if (part.isolatedRecovery || part.revisionOf || part.partial && !part.partial.settled ||
          !canContinuePanel(saved,part.fenceIndex) || !showComposition(group,part) || root.type!=='Scene' ||
          root.bind || root.when || root.repeat || root.derived || root.children?.length || p?.presentation !== 'illustration' ||
          typeof p.label!=='string' || !Object.keys(p).every(k=>['label','objects','framing','presentation','palette','annotation','legend','lens'].includes(k))) continue;
      fragments.push({offset:part.afterBlock*2-1,kind:'art-title',text:p.label});
    }
    return quotePublishedHistory(saved,fragments);
  }
  return [];
}

async function runTurn(turn: PendingTurn, retry: boolean, freshHead = false) {
  if (lifeActionPending.value && (!turn.lifeRequest || retry || requestReceipt(state.value,turn.lifeRequest)?.lifeRequest?.phase !== 'claimed')) throw new Error('待核对行动尚未解决，本轮未开始。');
  // perf：freshHead = capture 与开跑同一同步栈，中间无 await/无插队，
  // 全量 stringify 比对是纯重复，跳过；重试等旧 head 照常精确比对。
  if (!freshHead && !turnHeadMatches(turn.head, state.value)) throw new Error('存档已变化，本轮未开始。');
  const candidate = reactive(JSON.parse(turn.head.baseline) as GameState);
  if (turn.create) {
    const selected = turn.create.composition;
    const candidateGenre = getGenreMeta(candidate.genre).id;
    const valid = validateCreationFieldValues(candidateGenre, turn.create.answers, turn.create.context);
    const hostAuthorized = turn.create.host === HOST_CREATION && !selected && candidate.phase === 'character'
      && !candidate.ended && !creationBlocker(candidate.messages) && !creationModelEntry.value;
    if ((!hostAuthorized && (!selected || !currentCreationReceipt(candidate, selected.messageIndex, selected.fenceIndex, candidateGenre))) || !valid.ok)
      throw new Error(valid.errors.join('；') || '创角任务已失效，请重新确认人物资料。');
    turn.create.answers = valid.answers;
    if (hostAuthorized) {
      const { execTool, identityDraw } = await import('./core/tools');
      if (!turnHeadMatches(turn.head, state.value)) throw new Error('存档已变化，本轮未开始。');
      if (!candidate.openingDraws?.length) execTool(candidate, 'opening_draw', {});
      if (!candidate.identityDraw) identityDraw(candidate);
    }
    candidate.phase = 'life';
    candidate.step = STEPS.length;
    // v1.3.114：身份是程序随机抽的，创角提交时先核抽到的身份与性别打不打架（性别为准、按性别重抽），再注册。
    // v1.3.133：身份只跟世界走，玩法不给身份——池子按世界查。
    const pool = getIdentityPool(genre.value.id);
    const drawnValue = candidate.identityDraw || state.value.identityDraw;
    const drawn: DrawnIdentity | null = pool && drawnValue ? { field: pool.field, value: drawnValue } : null;
    const checked = validateCreationAnswers(turn.create.answers, genre.value, drawn);
    turn.create.answers = checked.answers;
    candidate.character = { ...candidate.character, ...checked.answers };
    if (checked.identity) {
      candidate.identityDraw = checked.identity.value;
      candidate.character[checked.identity.field] = checked.identity.value;
    }
    if (checked.notice) notify(checked.notice);
    // 创角定案：代码直接注册主角与已定亲友，不经过模型（2026-11-30 治本修图鉴不注册）
    // 注册只暂存进本轮候选，随候选快照同一 IDB 事务落盘：模型失败、
    // 保存失败或放弃候选时登记不存在，不留孤儿人物；槽未迁移时预检
    // 拒绝、注册失败闭合，不拦定案。
    const gate = characterGateForSlot(turn.head.slot.id,
      batch => submitTurnRegistration(candidate, batch),
      { branchId: turn.head.slot.branchId });
    if (gate) {
      await registerProtagonist(candidate, gate);
      await registerFamilyFromRelations(candidate, gate);
    }
    // v1.3.110：企划轮已删——创角定案后直接写第一章正文，不停、不等拍板。
  }
  // 只有创角注册 await 过，state 可能被插队改动，才需要第二次精确比对；
  // 普通轮从 capture 到这里全同步，第二次 stringify 是重复活。
  if (turn.create && !turnHeadMatches(turn.head, state.value)) {
    discardStagedTurn(candidate);
    throw new Error('存档已变化，本轮未开始。');
  }
  // 记录本次创角提交 epoch。
  turn.creationEpoch = creationGuard.current;
  runningTurn = { turn, candidate, retry };
  curGroup = turn.group;
  if (turn.options.turnKind === 'meta') { curParser = null; metaPreview = undefined; curGroup.blocks = []; }
  const panelContinuation = turn.options.turnKind === 'meta' ? undefined
    : setTurnParser(candidate, curGroup, isE13Ablation(turn.options.ablation ?? ABLATION_DEFAULT));
  if (turn.options.turnKind !== 'meta') { try { backfillHistorySummaries(candidate); } catch { /* 回填失败不拦本轮 */ } }
  const firstChapter = turn.create ? { firstChapterAfterCreation: true, manualFirstChapter: turn.create.host === HOST_CREATION } : undefined;
  const origin = state.value, owner = turn.head.slot.id;
  const publicHistoryReadback = !retry && !turn.create && !turn.options.silent && !turn.options.explicitRecovery &&
      turn.options.turnKind === 'story' && origin.phase === 'life'
    ? (source: GameState['messages'][number]) => readPublishedTurn(source,owner,origin) : undefined;
  const publishReadOnlyToolWorks = origin.phase === 'life' && !retry && !turn.create && !turn.lifeRequest &&
    !turn.options.silent && !turn.options.explicitRecovery && turn.options.turnKind === 'story'
    ? (raw: string) => completeToolReading(turn.group,raw) : undefined;
  const sendOptions = panelContinuation || firstChapter || publicHistoryReadback || publishReadOnlyToolWorks
    ? {...turn.options,...panelContinuation,...firstChapter,...(publicHistoryReadback ? {publicHistoryReadback} : {}),
      ...(publishReadOnlyToolWorks ? {publishReadOnlyToolWorks} : {})} : turn.options;
  const completion = retry ? engine.retry(candidate, turn.text, sendOptions) : engine.send(candidate, turn.text, sendOptions);
  if (!completion) throw new Error('本轮未启动，请重新操作。');
  await completion;
}

function startTurn(turn: PendingTurn, retry: boolean, freshHead = false) {
  // 跨标签同槽生成锁：另一标签正在为同一存档生成时，本轮不开跑、不烧钱。
  // CAS 只能拦落盘，拦不住双发模型请求；锁把双发挡在请求之前。
  // 无 Web Locks 的旧浏览器照常开跑，仍靠 CAS 守落盘（如实降级，不假装有锁）。
  const completion: Promise<void> = (async () => {
    if (!navigator.locks) { await runTurn(turn, retry, freshHead); return; }
    await navigator.locks.request('wanshi:generate:' + turn.head.slot.id, { ifAvailable: true }, async lock => {
      if (!lock) throw new Error('另一标签页正在为这个存档生成，本轮未开始。等它完成或关掉那个标签页再试。');
      await runTurn(turn, retry, freshHead);
    });
  })();
  turnCompletion.value = completion;
  void completion.catch(error => {
    turn.group.thinking = false;
    if (runningTurn?.turn === turn) invalidateTurn();
    const message = error instanceof Error ? error.message : '本轮未完成';
    if (groups.includes(turn.group)) {
      turn.group.blocks = [...turn.group.blocks.filter(b => b.type !== 'error'), { id: ++thinkSeq, type: 'error', text: message }];
      failedTurnGroups = turn.userGroup ? [turn.userGroup, turn.group] : [turn.group];
    }
    notifyFailure(message);
  }).finally(() => {
    if (turnCompletion.value !== completion) return;
    turnCompletion.value = undefined;
    creationSubmitting.value = false;
    // 创角轮次失败且回执未落盘：释放幂等键，表单可重新提交（原有语义）；已定案不释放。
    finishCreationIntent();
  });
}

function confirmRetry(turn: PendingTurn) {
  if (recordEditBusy.value || engine.streaming || turnCompletion.value || retryTurn.value !== turn) return;
  askConfirm({
    title: '重试本轮？', body: turn.create ? '按上次提交的人物资料重试，不包含之后的编辑，可能产生额外费用。'
      : '再次发送同一条请求，可能产生额外费用。', confirmText: '重试',
    action() {
      if (recordEditBusy.value || engine.streaming || turnCompletion.value || retryTurn.value !== turn) return;
      retryTurn.value = null;
      if (saveRetryTurn.value?.turn === turn) { discardStagedTurn(saveRetryTurn.value.candidate); saveRetryTurn.value = null; }
      if (!turnHeadMatches(turn.head, state.value, 'save-retry') || hasPendingTurnImages(state.value)) {
        notify('本轮已不能重试，请检查当前进度。');
        return;
      }
      failedTurnGroups = [];
      if (turn.draft && draftSlotId === turn.head.slot.id && turn.draft.revision === draftRevision
          && input.value === turn.draft.text && !isComposing.value && !draftQuote.value && !pendingImages.value.length) {
        flushDraft(true);
        input.value = '';
        nextTick(resizeInput);
      }
      startTurn(turn, true);
    },
  });
}

async function retrySave() {
  const pending = saveRetryTurn.value;
  if (!pending || saveRetrying.value || recordEditBusy.value || engine.streaming || turnCompletion.value) return;
  if (!turnHeadMatches(pending.turn.head, state.value, 'save-retry')) {
    notifyFailure('存档已变化，本轮不能再重试保存。');
    discardStagedTurn(pending.candidate); saveRetryTurn.value = null;
    return;
  }
  saveRetrying.value = true;
  try {
    const { turn, candidate, assistantIndex, partial } = pending;
    let result: 'saved' | 'conflict' | 'failed';
    // lifeRequest 回执已在首次 onDone 结进候选，重试只写盘不重结。
    try { result = await saveTurnCandidate(turn.head, state.value, candidate); }
    catch { result = 'failed'; }
    if (result !== 'saved') {
      if (result === 'conflict') { discardStagedTurn(candidate); saveRetryTurn.value = null; notifyFailure('存档已变化，本轮未保存。请重新载入存档。'); }
      else notifyFailure('存档仍写不进去，本轮正文还在。检查本机存储空间后再点重试保存。');
      return;
    }
    discardStagedTurn(candidate);
    saveRetryTurn.value = null;
    retryTurn.value = null;
    failedTurnGroups = failedTurnGroups.filter(g => g !== turn.group && g !== turn.userGroup);
    const previous = state.value;
    if (turn.create) for (const block of turn.create.source?.blocks ?? []) {
      if (block.type === 'form') block.done = true;
    }
    carryTurnImages(state.value, candidate);
    state.value = candidate;
    turn.group.assistantIndex = assistantIndex;
    turn.group.interrupted = partial;
    if (turn.userGroup && assistantIndex !== undefined) turn.userGroup.userIndex = assistantIndex - 1;
    turn.group.blocks = turn.group.blocks.filter(b => !(b.type === 'error' && /本轮未保存|存档写入失败/.test(b.text)));
    if (partial && pending.error) turn.group.blocks.push({ id: ++thinkSeq, type: 'error', text: savedFragmentNotice(pending.error) });
    const owner = activeSlot();
    if (owner && !partial && candidate.phase === 'life') {
      if (previous.messages.length) void checkpoint(owner.id, toRaw(previous));
      void checkpoint(owner.id, toRaw(candidate));
    }
    refreshMindClock();
    notify('本轮已保存');
  } finally { saveRetrying.value = false; }
}

// One explicit intent may wait for code, never a persisted action or a retry.
// Ordinary writes retain the synchronous path. Explicit recovery also checks the persisted head.
const preparingWrite = shallowRef<AbortController>();
function cancelWrite() { preparingWrite.value?.abort(); }
onBeforeUnmount(cancelWrite);
function deferModelWrite(run: () => void | Promise<void>, details?: () => unknown, verifyDisk = false) {
  if (preparingWrite.value) return true;
  if (!isApiConfigured(activeApi())) return !readyToWrite();
  if (!verifyDisk && engine.ready()) return false;
  const head = captureTurnHead(state.value);
  if (!head || !recordEditAvailable() || lifeActionPending.value || !storyVisible()) {
    notify('进度已变化，未发送。');
    return true;
  }
  const identity = () => JSON.stringify([activeApi(), localStorage.getItem(KEY.apis), details?.()]);
  let original: string;
  try { original = identity(); }
  catch { notifyFailure('无法核对接口与输入，未发送。'); return true; }
  const controller = new AbortController();
  const { signal } = controller;
  preparingWrite.value = controller;
  const stopWatching = watch([state, activeTab, screen, drawerOpen, settingsOpen, apiRevision, recordEditBusy,
    turnCompletion, transport, input, writing, isComposing, draftQuote, () => pendingImages.value.slice(), expandedEditorOpen,
    () => JSON.stringify(details?.())],
    cancelWrite, { flush: 'sync' });
  const stop = () => controller.abort();
  window.addEventListener('pagehide', stop, {signal});
  window.addEventListener('popstate', stop, {signal});
  window.addEventListener('storage', e => {
    if (!e.key || e.key === KEY.apis || e.key === KEY.settings || e.key === KEY.saves) stop();
  }, {signal});
  document.addEventListener('visibilitychange', stop, {signal});
  // Bubble after v-model. Cancelling in capture phase can render the old value
  // over the user's new character before the textarea receives its input event.
  document.addEventListener('input', stop, {signal});
  document.addEventListener('keydown', e => { if (e.key === 'Escape') stop(); }, {signal, capture:true});
  const expired = setTimeout(() => { stop(); notifyFailure('载入超时，未发送，已保留输入。'); }, 15000);
  const cancelled = new Promise<void>(resolve => signal.addEventListener('abort', () => {
    clearTimeout(expired);
    stopWatching();
    preparingWrite.value = undefined;
    if (toast.value === '准备发送…') toast.value = '';
    resolve();
  }, { once:true }));
  notify('准备发送…');
  void (async () => {
    try {
      await Promise.race([prepareModel(), cancelled]);
      if (signal.aborted) return;
      if (!engine.ready()) { stop(); notifyFailure('书写模块载入失败，未发送，已保留输入。请刷新页面。'); return; }
      if (head.queuedWrite) await Promise.race([head.queuedWrite, cancelled]);
      if (signal.aborted) return;
      const disk = await Promise.race([readSavesJson(), cancelled]);
      if (signal.aborted) return;
      if (!recordEditAlive || !storyVisible() || !recordEditAvailable() || original !== identity()
          || !turnHeadMatches(head, state.value) || disk !== (head.queuedJson ?? head.disk)) {
        stop(); notify('进度或输入已变化，未发送。'); return;
      }
    } catch {
      if (!signal.aborted) { stop(); notifyFailure('无法核对当前进度，未发送。'); }
      return;
    }
    stop();
    await run();
  })().catch(() => notifyFailure('操作未完成，请核对当前进度。'));
  return true;
}

function readyToWrite(lifeRequest?: LifeRequestRef){
  if (preparingWrite.value) return false;
  if (lifeActionPending.value && !lifeRequest) { notifyFailure('有待核对行动，请先处理该行动。'); return false; }
  if (recordEditBusy.value) { notify('正在提交存档操作，请稍后再试。'); return false; }
  if (saveRetryTurn.value) { notifyFailure('上一轮还没保存。先点「重试保存」，保存好再继续。'); return false; }
  const blocked = getSaveWriteBlockReason();
  if (blocked || isSavesCorrupt()) { notifyFailure(blocked ?? "存档损坏保护中，不能生成新剧情。"); return false; }
  if(isApiConfigured(activeApi())){
    if (engine.ready()) return true
    void prepareModel()
    notifyFailure('书写模块还未载入，已保留输入。请检查连接后重试或刷新页面。')
    return false
  }
  openSettingsApi()
  notify('请先连接模型。已填内容会保留。')
  return false
}
function requestTextWithQuote(text: string): string {
  const quote = activeSlot() && draftQuote.value;
  if (!quote) return text.trim();
  const groupRef = quote.blockIndex !== undefined ? `第${quote.messageIndex + 1}条消息的第${quote.blockIndex + 1}段` : `第${quote.messageIndex + 1}条消息`;
  return `（引用${groupRef}：「${quote.excerpt}」）\n\n${text.trim()}`;
}
function send(text: string, { reviseChoice, fromComposer, ...opts }: TurnOptions & { reviseChoice?: boolean; fromComposer?: boolean } = {}, create?: PendingTurn['create'], lifeRequest?: LifeRequestRef) {
  if (lifeActionPending.value && !lifeRequest) { notifyFailure('有待核对行动，请先处理该行动。'); return false; }
  if (lifeRequest) {
    const journal = requestReceipt(state.value, lifeRequest)?.lifeRequest;
    if (journal?.phase !== 'claimed' || journal.text !== text || lifeRequest.messageIndex !== state.value.messages.length - 1) return false;
  }
  if(!readyToWrite(lifeRequest))return false;
  let t = text.trim();
  if (!genreSupported.value) { notify('当前版本不认识这个题材，可在存档管理导出。'); return; }
  if (engine.streaming) { engine.paused ? engine.resume() : engine.pause(); return; }
  if (turnCompletion.value) { notify('上一轮正在保存，请稍后再试。'); return; }
  const imgs = (opts.images || []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
  if (!t && !imgs.length) return;
  if (state.value.ended) { notify('此生已终。点「重新开始」或到存档管理开新人生'); return; }
  clearInterval(formSendTimer);
  discardFailedTurn();
  // 03 FIS：引用集成——如果有草稿引用，将引用信息组装进请求文本
  const continuation = opts.explicitRecovery || (opts.silent === true && text === '继续');
  // 方向卡提交的仅是本卡明示的授权；底栏的引用、文字、附件留给底栏自己发送。
  const independent = lifeRequest || continuation || opts.choice || reviseChoice || create;
  if (!independent) t = requestTextWithQuote(t);
  const draft = fromComposer && !independent && !imgs.length && !draftQuote.value && !historyPreview
    ? { text, revision: draftRevision } : undefined;
  // 01 输入框运行时：移除「无文字仅附图并入上一条」逻辑，改为明确发送
  // （旧逻辑：无文字仅附图时并入上一条带图消息，隐式改历史；新逻辑：直接作为新消息发送）
  /* perf：气泡先上屏，持久化延后一帧。点击同步段只做校验、快照 options、
     建 user 气泡+thinking 组并清输入框；captureTurnHead 的全量 stringify、
     决定回执落盘、引擎开跑全部挪到下一帧绘制之后，长存档也不挡首帧。
     turnCompletion 先占位防一帧内重入/切档，gate 链到真实轮次完成。 */
  const slot0 = activeSlot();
  if (!slot0 || getSaves().activeId !== slot0.id) {
    notifyFailure('当前没有可用存档槽，本轮未发送。');
    return;
  }
  if (matchMedia('(pointer: coarse)').matches) inputEl.value?.blur();
  // 078b-3 E13：配置在轮次创建时快照一次（开关开则传 E13 预设，关则不传、引擎取默认）；同一轮内不许中途变卦。
  const ablation = opts.ablation ?? (isSettlementExperimentEnabled() ? ABLATION_PRESETS.E13 : undefined);
  // REPORT-078：MIND 供给同 ablation 在轮次创建时快照；关时
  // withMindHostSupply 同引用返回、零新增键，与未接线逐字一致。
  // 提示词缩减实验供给同轮次快照；关时同引用零新增键（回滚即关开关）。
  if (mindHostEnabled.value) void loadMindHost();
  const options: TurnOptions = withPromptShrinkSupply(withMindHostSupply({
    // 行动/选项/创角提交是剧情轮，文本以「场外」开头也不许误判场外消费掉。
    ...opts, turnKind: opts.turnKind ?? (lifeRequest || opts.choice || create ? 'story' : classifyTurnInput(text)), images: imgs, choice: opts.choice ? JSON.parse(JSON.stringify(opts.choice)) : undefined,
    logicalId: Symbol(), slotId: slot0.id,
    ...(ablation ? { ablation } : {}),
  }, state.value, { modelId: narrativeApi.value?.model, worldClock: mindClockSnapshot() }));
  const userGroup = opts.silent ? undefined : ensureGroup(protocolDisplayText(t), imgs, lifeRequest);
  const group = ensureGroup();
  if (userGroup && !create) followOwnMessage();
  group.thinking = true;
  if (options.turnKind === 'meta') { if (userGroup) userGroup.meta = true; group.meta = true; }
  const sentState = state.value;
  let releaseGate!: (completion?: Promise<void>) => void;
  const gate = new Promise<void>(resolve => { releaseGate = resolve; });
  turnCompletion.value = gate;
  afterPaint(() => {
    // 一帧内态/槽已换（切档、读档）：本轮作废，撤气泡，不拿旧话打新档。
    if (state.value !== sentState || activeSlot()?.id !== slot0.id) {
      for (const g of [userGroup, group]) {
        if (!g) continue;
        const i = groups.indexOf(g);
        if (i >= 0) groups.splice(i, 1);
      }
      if (turnCompletion.value === gate) { turnCompletion.value = undefined; if (create) { creationSubmitting.value = false; finishCreationIntent(); } }
      releaseGate();
      notifyFailure('进度已变化，本轮未发送。');
      return;
    }
    flushDecisionSave();
    const head = captureTurnHead(state.value);
    if (!head) {
      group.thinking = false;
      for (const g of [userGroup, group]) {
        if (!g) continue;
        const i = groups.indexOf(g);
        if (i >= 0) groups.splice(i, 1);
      }
      if (turnCompletion.value === gate) { turnCompletion.value = undefined; if (create) { creationSubmitting.value = false; finishCreationIntent(); } }
      releaseGate();
      notifyFailure('当前没有可用存档槽，本轮未发送。');
      return;
    }
    options.allowRetry = opts.allowRetry !== false && head.disk !== undefined && !hasPendingTurnImages(state.value);
    startTurn({ head, text: t, options, userGroup, group, create, lifeRequest, draft }, false, true);
    releaseGate(turnCompletion.value);
  });
  if (independent) return true; // do not erase unrelated composer text/images/quote
  // 01 输入框运行时：发送成功后清除草稿和引用
  const slotId = slot0.id;
  if (slotId) {
    if (slotId === draftSlotId) flushDraft(true);
    if (draftQuote.value) {
      clearDraftQuote(slotId);
      draftQuote.value = null;
    }
  }
  historyPreview = undefined;
  input.value = '';
  nextTick(resizeInput);
  pendingImages.value = [];
  return true;
}


function resizeInput() {
  const textarea = inputEl.value;
  if (!textarea) return;
  const prev = textarea.offsetHeight;
  textarea.style.height = 'auto';
  if (!textarea.clientWidth) return;
  const next = textarea.scrollHeight;
  // 行数变化时 120ms 过渡长高（CSS transition:height），同高不触发；reduced-motion 由 CSS 关过渡。
  if (prev && Math.abs(next - prev) > 1 && !prefersReducedMotion()) {
    textarea.style.height = `${prev}px`;
    void textarea.offsetHeight;
  }
  textarea.style.height = `${next}px`;
}
watch(inputEl, (editor, _, onCleanup) => {
  if (!editor) return;
  resizeInput();
  // 回底键显隐、旋转等会改变行宽，不一定有 input 事件。只跟踪行宽，避免高度回写触发自身。
  let width = editor.clientWidth, frame = 0;
  const observer = new ResizeObserver(() => {
    const next = editor.clientWidth;
    if (next === width) return;
    width = next;
    if (!frame) frame = requestAnimationFrame(() => { frame = 0; resizeInput(); });
  });
  observer.observe(editor);
  onCleanup(() => { observer.disconnect(); cancelAnimationFrame(frame); });
}, { flush: 'post' });

// 只有实际编辑才排队；读回、预览历史和发送后的重置都不产生写入。切槽前先结清旧槽。
// 写盘失败不静默（U05-FAST R7）：草稿留本会话内存，明示玩家刷新会丢；
// 同一轮失败只提示一次，恢复落盘后下次失败再提示。
let draftSaveTimer: ReturnType<typeof setTimeout> | undefined;
let draftSaveWarned = false;
function persistDraft(slotId: string, value: string) {
  if (saveDraft(slotId, value)) { draftSaveWarned = false; return; }
  if (!draftSaveWarned) {
    draftSaveWarned = true;
    notify('草稿保存失败：本机存储空间不足，草稿暂留当前页面，刷新会丢失');
  }
}
const draftConflictHint = '本页未保存。继续编辑会覆盖另一页草稿';
const draftConflictStyle = {
  zIndex: 1001, pointerEvents: 'none', whiteSpace: 'normal', textAlign: 'center', lineHeight: '1.5',
  boxSizing: 'border-box', width: 'max-content',
  maxWidth: 'calc(100% - 2 * max(16px, env(safe-area-inset-left, 0px), env(safe-area-inset-right, 0px)))',
} as const;
let draftBase = '';
let draftRevision = 0;
// 回填仅限本页自己刚发出的纯文字。切档、另页写入、在途编辑（包括清空）都优先。
function recoverDraft(turn: PendingTurn) {
  const draft = turn.draft;
  if (!draft || draft.revision !== draftRevision || draftSlotId !== turn.head.slot.id || !draftSlotId
      || input.value || historyPreview || writing.value || isComposing.value || draftQuote.value
      || pendingImages.value.length || readDraft(draftSlotId)) return;
  editDraft(draft.text);
  draft.revision = draftRevision;
  flushDraft();
  nextTick(resizeInput);
}
function editDraft(value: string) {
  draftRevision++;
  historyPreview = undefined;
  input.value = value;
  if (!draftSlotId) return;
  // 一轮主动编辑只取一次基准；清空只能删除本页所见的稿，不能抹掉另一页的新稿。
  if (draftSaveTimer === undefined && value) draftBase = readDraft(draftSlotId);
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(flushDraft, 500);
}
function flushDraft(sent = false) {
  if (!draftSlotId || (!sent && draftSaveTimer === undefined && !draftUnsaved(draftSlotId))) return;
  clearTimeout(draftSaveTimer);
  draftSaveTimer = undefined;
  const value = sent ? '' : currentDraft();
  if (readDraft(draftSlotId) !== draftBase) {
    if (!sent) notify(draftConflictHint);
    return;
  }
  draftBase = value;
  persistDraft(draftSlotId, value);
}
// 切槽统一入口：先把当前输入落回归属槽，再换归属、读新槽草稿。
// 调用时 activeSlot 可能已经是新槽（SavesPage 先 switch 再 emit load），
// 所以旧槽只能认 draftSlotId，绝不能认 activeSlot。
function adoptSlotDraft(slotId: string) {
  draftRevision++;
  choiceWriter.close('detach');
  flushDraft();
  if (draftSlotId !== slotId) lastClearedInput.value = '';
  historyPreview = undefined;
  draftSlotId = slotId;
  // The save registry is deliberately non-reactive. Invalidate on every adoption, including forks.
  historyRevision.value++;
  draftBase = readDraft(slotId);
  input.value = draftBase;
  nextTick(resizeInput);
}
function flushDraftOnHide() {
  choiceWriter.flush();
  flushDraft();
  persistReadingPosition();
}
window.addEventListener('pagehide', flushDraftOnHide);
function onDraftVisibilityChange() { if (document.visibilityState === 'hidden') flushDraftOnHide(); }
document.addEventListener('visibilitychange', onDraftVisibilityChange);
onBeforeUnmount(() => {
  window.removeEventListener('pagehide', flushDraftOnHide);
  document.removeEventListener('visibilitychange', onDraftVisibilityChange);
  flushDraft();
});

// 01 输入框运行时：历史输入管理
const historyRevision = ref(0);
const composerHistory = computed(() => {
  void historyRevision.value;
  return draftSlotId ? readHistory(draftSlotId) : [];
});
const historyFocus = createOverlayFocus(() => historyEl.value);
function closeHistory() {
  if (!historyVisible.value) return;
  historyVisible.value = false;
  document.removeEventListener('keydown', onHistoryKey, true);
  nextTick(() => historyFocus.deactivate(inputEl.value));
}
function onHistoryKey(e: KeyboardEvent) {
  if (!historyVisible.value) return;
  if (e.key === 'Escape') { e.preventDefault(); closeHistory(); }
  else trapTabKey(e, historyEl.value);
}
function toggleHistory() {
  if (historyVisible.value) { closeHistory(); return; }
  historyVisible.value = true;
  document.addEventListener('keydown', onHistoryKey, true);
  nextTick(() => historyFocus.activate());
}
function pickHistory(text: string) {
  editDraft(text);
  closeHistory();
  nextTick(() => {
    resizeInput();
    inputEl.value?.focus();
  });
}
function navigateHistory(delta: number) {
  const history = composerHistory.value;
  if (!history.length) return;
  const index = Math.max(-1, Math.min(history.length - 1, (historyPreview?.index ?? -1) + delta));
  const draft = currentDraft();
  historyPreview = index < 0 ? undefined : { index, draft, shown: history[index] };
  input.value = historyPreview?.shown ?? draft;
  nextTick(resizeInput);
}
function historyOutside(e: PointerEvent) {
  if (historyVisible.value && historyEl.value && !historyEl.value.contains(e.target as Node)) {
    closeHistory();
  }
}
watch(historyVisible, visible => {
  const fn = visible ? 'addEventListener' : 'removeEventListener';
  document[fn]('pointerdown', historyOutside as EventListener, true);
});

let lastComposerAt = 0;

function onSend() {
  // IME 组字期间不发送（修复中文输入法 Enter 误发）
  if (isComposing.value) return;
  if (writing.value && !editorText.value.trim() && !writing.value.block.picked.length) return;
  // 发送节流 400ms（对齐 v59 composerSend）
  const now = Date.now();
  if (now - lastComposerAt < 400) return;
  // A rejected Enter during generation/save must not consume the next ready click.
  if (!turnCompletion.value && !engine.streaming) lastComposerAt = now;
  submitComposer();
}
function submitComposer() {
  if (isComposing.value) return;
  // 方向补充由原选择块连同选项快照一起等待引擎，不能退回普通聊天重发。
  if (!writing.value && ((!input.value.trim() && !continueInComposer.value) || deferModelWrite(submitComposer))) return;
  // FIS-04：生成期间不发送（暂停/继续由独立按钮处理）
  if (engine.streaming) { notify('生成中，请使用暂停/停止按钮'); return; }
  if (turnCompletion.value) { notify('上一轮正在保存，请稍后再试。'); return; }
  if (writing.value) { writing.value.submit(); return; }
  if(!input.value.trim()){
    if(continueInComposer.value)send('继续',{silent:true})
    return
  }
  if(!readyToWrite())return
  // 01 输入框运行时：发送前保存到历史
  const textToSend = input.value.trim();
  if (textToSend) {
    const slotId = activeSlot()?.id;
    if (slotId) { addToHistory(slotId, textToSend); historyRevision.value++; }
  }
  send(input.value, { images: pendingImages.value, fromComposer: true });
}

// FIS-04：暂停/继续处理（独立按钮）
function onPauseResume() {
  if (!engine.streaming) return;
  if (engine.paused) {
    engine.resume();
  } else {
    engine.pause();
  }
}

/* —— IME 组字与快捷键控制器（已抽离至 src/wanshi/shell/useImeComposer.ts）—— */
const { onCompositionStart, onCompositionEnd, handleImeKeyDown } = useImeComposer({
  isComposing,
  isImeComposing,
  enterPref,
  isWriting: () => !!writing.value,
  closeWriting: () => choiceWriter.close(),
  onSend,
});
const { sidebarCollapsed, toggleSidebar } = useScrollHeader();
const cmdPaletteRef = ref<InstanceType<typeof CommandPalette> | null>(null);

// 01 输入框运行时：Enter 行为由 shell/useImeComposer 处理，此处保留历史浏览
function onInputKeyDown(e: KeyboardEvent) {
  if (handleImeKeyDown(e)) return;

  if (writing.value) return;
  // 上下箭头浏览历史
  if (e.key === 'ArrowUp' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (!historyVisible.value && composerHistory.value.length > 0) {
      // 编辑中、选区内和可纵滚长稿的 ↑ 交给浏览器；移到文首再单按仍可查历史。
      const el = inputEl.value;
      if (!historyPreview && el?.value) {
        const { selectionStart: start, selectionEnd: end } = el;
        if (e.repeat || start !== end || (start > 0 && (start < el.value.length || el.scrollHeight > el.clientHeight + 1))) return;
      }
      e.preventDefault();
      navigateHistory(1);
    }
  }
  if (e.key === 'ArrowDown' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (historyPreview) {
      e.preventDefault();
      navigateHistory(-1);
    }
  }
}

// 01 输入框运行时：清空输入前保存（支持撤销）
function clearInput() {
  if (input.value.trim()) {
    lastClearedInput.value = input.value;
    editDraft('');
    nextTick(resizeInput);
    notify('已清空', { label: '撤销', run: undoClear });
  }
}

// 01 输入框运行时：撤销清空
function undoClear() {
  if (lastClearedInput.value) {
    editDraft(lastClearedInput.value);
    lastClearedInput.value = '';
    nextTick(resizeInput);
    notify('已恢复');
  }
}

// 01 输入框运行时：展开编辑（长文本时出现，克制入口）
const shouldShowExpandButton = computed(() => input.value.length > 100);
const prMenuOpen = ref(false);
const prMoreEl = ref<HTMLElement>();
function dismissTools(e: Event) {
  if (!prMoreEl.value?.contains(e.target as Node)) prMenuOpen.value = false;
}
watch(prMenuOpen, (open, _, clean) => {
  if (!open) return;
  document.addEventListener('pointerdown', dismissTools, true);
  clean(() => document.removeEventListener('pointerdown', dismissTools, true));
});
function openExpandedEditor() {
  expandedEditorOpen.value = true;
}
function closeExpandedEditor() {
  expandedEditorOpen.value = false;
  nextTick(resizeInput);
}

onBeforeUnmount(() => {
  turnAudit?.dispose();
  invalidateTurn();



});

/* —— 存档与开局 —— */
async function boot() {
  const wasHidden = takeBackgroundHint();
  // 142 号：启动先等存档后端定好并载入（IDB 有档用 IDB、旧档自动搬、都没有走 IDB），再进游戏状态。
  await bootSaves();
  // P1-5：存档损坏保护态——读档失败时界面顶部提示，整个会话停止写入。
  savesCorrupt.value = isSavesCorrupt();
  savesNewer.value = getSavesCorruptInfo()?.reason === 'newer';
  if (savesCorrupt.value) notify(savesNewer.value ? '存档是更新版本写的，已停止写入，先升级应用。' : '存档读不出来，已停止写入，请先到设置里下载备份。');
  else if (getSaveWriteBlockReason()) notifyFailure(getSaveWriteBlockReason()!);
  // 01 输入框运行时：启动时加载 Enter 偏好
  enterPref.value = readEnterPreference();
  refreshResumeAvailability();
  const loaded = loadState();
  state.value = loaded || newGameState();
  if (loaded && !lifeActionPending.value && recordEditAvailable()) {
    const source = state.value;
    const recovered = await recoverStoppedText(source);
    if (source !== state.value) return;
    if (recovered === 'failed') notifyFailure('未能确认上次停止时的保存结果，请刷新核对。');
    else if (recovered) state.value = recovered;
  }
  refreshMindClock();
  screen.value = state.value.messages.length ? 'game' : 'home';
  rebuildFeed();
  applyColdLoad();
  // 阅读位置持久恢复（2026-12-12 验收第 4 步）：刷新后回到刚才读的地方，
  // 不是跳回前面。位置在滚动时持续落盘（见 onFeedScroll），这里开机恢复。
  // 聊天草稿恢复：槽位 watcher 的 getter 无响应式依赖（saves 是普通变量），
  // setup 时 immediate 跑在 bootSaves 之前恒为空，开机必须在这里显式读回，
  // 否则草稿存得下、刷新读不回（v1.3.138 复验第 2 处）。
  const bootDraftSlot = activeSlot();
  if (bootDraftSlot) adoptSlotDraft(bootDraftSlot.id);
  if (screen.value === 'game') {
    const bootSlot = activeSlot();
    const savedAnchor = bootSlot ? loadReadingPosition(bootSlot.id) : null;
    if (savedAnchor) {
      scrollMachine.value = { ...scrollMachine.value, mode: 'reading' };
      scrollAnchor.value = savedAnchor;
      nextTick(() => { const feed = storyFeed.value; if (feed) void restoreSavedViewport(feed, savedAnchor); });
    } else {
      // 无锚点 = 上次在最底：following 落最新轮（D5）。
      landOnLatest();
    }
  }
  const launch=bootProps.launch
  if(screen.value==='home' && launch){
    if (launch.action==='browse') browse(launch.query,launch.id)
    else if(launch.action==='model') openSettingsApi()
    else if(launch.action==='saves') openSettingsSave()
    else openSettingsAt()
  }
  // P1-1：挂起轮恢复必须在异步 boot 完成、state 与当前槽都就位之后判定。
  // 旧代码放在 onMounted 里同步判 state.messages.length，此刻 bootSaves 还没回来，恒为 0，恢复永不触发。
  const slot = activeSlot();
  if (slot && !lifeActionPending.value) {
    const record = loadSuspendedTurn();
    if (wasHidden && !record && recordEditAvailable()) notify('上次生成时页面转入后台，请核对最近一轮。未自动重发。');
    offerSuspended(slot, record);
  } else if (slot) notifyFailure('存在尚未核对的行动，不自动恢复模型请求。');
}

// Never POST during bootstrap. The discarded candidate was not committed, so
// an approved plain-text retry must go through the normal App turn owner.
function offerSuspended(slot: SaveSlot, record: SuspendedTurn | null) {
  if (!isSuspendResumeEnabled()) return;
  if (!record || record.slotId !== slot.id) {
    if (hasLegacySuspendedTurn(slot.id)) notify('检测到旧版中断记录，未自动重发。请核对进度。');
    return;
  }
  const head = record.retryHead, source = state.value;
  const matches = (s: SaveSlot | null) => !!head && s?.id === slot.id && s.savedAt === head.savedAt
    && (s.branchId ?? '') === head.branch && (s.revision ?? 0) === head.revision
    && s.state?.messages?.length === head.count;
  const valid = () => matches(slot) && activeSlot() === slot && state.value === source
    && source.phase === 'life' && !source.ended && !lifeActionPending.value
    && recordEditAvailable() && !engine.streaming && isSuspendResumeEnabled()
    && JSON.stringify(loadSuspendedTurn()) === JSON.stringify(record);
  if (!head || !navigator.locks || !valid() || record.inputText.length > COMPOSER_TEXT_LIMIT
      || classifyTurnInput(record.inputText) !== 'story') {
    notify('上次生成中断，无法安全重发。请核对当前进度。');
    return;
  }
  const prosePreview = record.prosePreview;
  if (record.inputText.length > 240) {
    const text = record.inputText;
    const empty = () => draftSlotId === slot.id && !input.value && !readDraft(slot.id) &&
      !historyPreview && !writing.value && !isComposing.value && !draftQuote.value && !pendingImages.value.length;
    async function takeDraft() {
      const result = await navigator.locks.request('wanshi:continue:'+slot.id, {ifAvailable:true}, async lock => {
        if (!lock || !valid() || !empty()) return 'unchanged';
        const saved = safeParse<SaveSlot>(await getRawSlotJson(slot.id) ?? '');
        if (!matches(saved) || !valid() || !empty()) return 'unchanged';
        editDraft(text);
        flushDraft();
        if (draftUnsaved(slot.id) || readDraft(slot.id) !== text) return 'unsaved';
        if (valid()) clearSuspendedTurn();
        return 'recovered';
      });
      if (result === 'unchanged') notify('已有草稿或进度变化，未覆盖或发送任何内容。');
      else if (result === 'recovered') {
        notify('原指令已取回到输入框，尚未发送。');
        await nextTick();
        if (activeSlot() === slot) inputEl.value?.focus();
      }
    }
    const mayRecover = empty();
    askConfirm({ title:'上次生成已中断', confirmText:'取回草稿', confirmDisabled:!mayRecover, prosePreview, recoveredInput:text,
      body:'这条指令较长，不在这里重发。'+(mayRecover?'可取回到输入框，检查后再决定是否发送。':'已有新草稿，原指令可以展开查看，现有内容不会被覆盖。'),
      action:()=>void takeDraft().catch(()=>notifyFailure('未能确认草稿是否已取回；没有发起请求。')) });
    return;
  }
  async function retry() {
    if (deferModelWrite(retry)) return;
    const sent = await navigator.locks.request('wanshi:continue:'+slot.id, {ifAvailable:true}, async lock => {
      if (!lock || !valid()) return false;
      const saved = safeParse<SaveSlot>(await getRawSlotJson(slot.id) ?? '');
      if (!matches(saved) || !valid() || !readyToWrite()) return false;
      clearSuspendedTurn();
      if (loadSuspendedTurn() || !send(record!.inputText, { silent:head!.silent, explicitRecovery:true })) return false;
      await turnCompletion.value;
      return true;
    });
    if (!sent) notifyFailure('进度或请求已变化，未重发。');
  }
  const expandedInput = record.inputText.length > 48;
  askConfirm({ title:'上次生成已中断', confirmText:'重新请求', prosePreview,
    recoveredInput: expandedInput ? record.inputText : undefined,
    body:'原连接已断开。'+(prosePreview?'下方片段仅供回看，不会写入剧情。':'没有可回看的未完成正文。')+
      '重新发送'+(expandedInput?'这条指令':'「'+record.inputText+'」')+'可能产生费用，是否继续？',
    action:()=>void retry().catch(()=>notifyFailure('未能确认重发结果，请核对当前进度。')) });
}

function rebuildFeed() {
  invalidateTurn();
  // 读档/重建 = 换了一份运行时；创角提交守卫随存档重来。
  creationGuard.reset();
  creationSubmitting.value = false;
  seedIntentLedger();
  resetK3();
  groups.length = 0;
  groupSeq = 0; // 组 id 确定性重建：阅读锚点跨刷新认同一组，不随载入次数漂移
  resetBlockSeq(); resetGenuiBlockSeq(); thinkSeq = 1e9;
  const replaySnapshot = createReplaySnapshotFactory(state.value);
  // 冷回放只读化：legacy/GenUI 流分支解析进克隆态，读档不再真实改活世界
  // （旧账回填/卷宗覆盖只发生在克隆里，下一次保存不会把回放产物偷偷存下）。
  const replayState = replaySnapshot();
  // 存档恢复：从消息历史重建界面（对齐 v59 renderAll：解析玩家输入原文，主持文本重走块解析）
  // 传入消息下标：回放重建与流式解析的幕序口径一致（A03，账目幂等键依赖此一致性）
  for (let i = 0; i < state.value.messages.length; i++) {
    const m = state.value.messages[i];
    if (m.role === 'user' && !m.silent) {
      let text = m.content;
      const parsed = safeParse<any>(m.content);
      if (parsed && typeof parsed === 'object' && parsed.玩家输入) text = parsed.玩家输入;
      if (text === '（见图）') text = '';
      const imgs = [...(m.images || (m.image ? [m.image] : []))];
      const g = ensureGroup(protocolDisplayText(text), imgs, m.turnKind === 'meta' ? undefined : i);
      g.userIndex=i;g.meta = m.turnKind === 'meta';
    } else if (m.role === 'assistant') {
      const g = ensureGroup();
      g.assistantIndex = i;
      // Only an existing partial story can show this shortcut. No writes on replay.
      g.interrupted = m.silent === true && m.protocol === 2 && !m.planning
        && (!m.turnKind || m.turnKind === 'story') && !!m.content.trim() && i === state.value.messages.length-1;
      if (m.turnKind === 'meta') { g.meta = true; g.blocks = [{ id: ++thinkSeq, type: 'prose', text: readOnlyReplyText(m.content) }]; continue; }
      const ctx = newCtx(replayState, i, isSettlementMessage(m.content));
      // 双轨分流：协议版本 2 走 GenUI 内核（围栏 JSON + 旧行协议）；无版本标记的旧消息永久走 legacy。
      if (usesGenuiKernel(m) && (m.compositions?.some(receipt => receipt?.validated) ||
          (m.wireFraming === 2 && !m.silent && state.value.phase === 'life' && m.compositions?.some(receipt => receipt?.validated === false)))) {
        const slot = activeSlot();
        const snapshot = replaySnapshot();
        const liveCreation = state.value.phase === 'character' && i === state.value.messages.length - 1 && !m.silent && !m.compositions?.some(receipt => receipt?.submitted);
        const liveLife = state.value.phase === 'life' && i === state.value.messages.length - 1 && !m.silent && !state.value.ended && !m.compositions?.some(receipt => receipt?.submitted);
        const host = slot ? { save: { ...slot, state: toRaw(state.value) }, genre: getGenreMeta(state.value.genre).id, messageId: String(i), reopening: true, mediaHost: state.value.phase === 'life' ? storyMediaHost(slot.id, i, m) : undefined, mode: liveCreation || liveLife ? 'live' as const : 'replay' as const, isVisible: () => activeSlot()?.id === slot.id && state.value.messages[i] === m && (liveCreation ? !creationBusy.value && state.value.phase === 'character' : liveLife && state.value.phase === 'life' && transport.value === 'idle' && !state.value.ended && i === state.value.messages.length - 1), onIntent: onCompositionIntent } : undefined;
        const mounted = parseAssistantV2Compositions(m.content, newCtx(snapshot, i, isSettlementMessage(m.content)), host, true);
        ctx.blocks.push(...mounted.blocks);
        g.compositions = sealPublishedPanels(mounted.compositions.filter((part): part is Extract<MessagePart, { kind: 'composition' }> => part.kind === 'composition').map(part => markRaw({ ...part, continuationMode: 'replay' as const })));
      } else if (usesGenuiKernel(m) && m.silent && !m.planning && (!m.turnKind || m.turnKind === 'story') && state.value.phase === 'life') {
        const stopped = GenuiMessageStream.readStoppedStory(m.content, ctx, m.wireFraming === 2);
        g.withdrewPanel = stopped.withdrewPanel;
        g.compositions = stopped.compositions.filter((part): part is StoryPanel =>
          part.kind === 'composition' && part.stoppedArtifact === true).map(part => markRaw(part));
      } else if (usesGenuiKernel(m)) {
        const stream = new GenuiMessageStream(ctx, undefined, false, false, false, true);
        if (m.silent) { stream.push(m.content); stream.finishPartial(); }
        else stream.push(m.content, true);
      } else {
        const parser = new BlockParser(ctx);
        if (m.silent) { parser.push(m.content); parser.finishPartial(); }
        else parser.push(m.content, true);
      }
      g.blocks = ctx.blocks;
      // 交互组件生命周期：回放时按主持消息里的回执恢复 done/sent（持久化标记，不靠运行时状态）。
      applyReceipts(g.blocks, m.interactive);
    }
  }
  syncK3();
}

/* —— 应用内确认弹层（已抽离至 src/wanshi/shell/useShellConfirm.ts）—— */
const { confirmDlg, askConfirm, closeConfirmDialog, onConfirmDialog } = useShellConfirm();

function startNew(picked?: GenreId, mechanism?: MechanismId) {
  if (!bootSettled.value) { notify('正在恢复存档，请稍等一下再开始。'); return; }
  if (!picked) { browse(); return; }
  genrePickerOpen.value = false;
  if (recordEditBusy.value || transport.value !== 'idle' || engine.streaming || turnCompletion.value) { notify('当前轮尚未结束，请先停止或等本轮保存完成。'); return; }
  const slotId = activeSlot()?.id;
  const source = state.value;
  // Both initial start and confirmed restart use the same durable replacement gate.
  if (resumable(activeSlot())) {
    askConfirm({
      title: '重新开始人生？',
      body: '当前存档会被新的人生覆盖。可在存档管理先切换或导出备份。',
      danger: true, confirmText: '重新开始',
      action: () => void doStartNew(picked, mechanism, slotId, source),
    });
    return;
  }
  void doStartNew(picked, mechanism, slotId, source);
}
async function doStartNew(picked: GenreId, mechanism: MechanismId | undefined, slotId: string | undefined, source: GameState) {
  if (lifeActionPending.value) { notifyFailure('当前存档有待核对行动，请先核对或切换至其他存档。'); return; }
  if (recordEditBusy.value || transport.value !== 'idle' || engine.streaming || turnCompletion.value) return;
  if (activeSlot()?.id !== slotId || state.value !== source) { notifyFailure('存档已变化，请重新确认。'); return; }
  if (!slotId) { notifyFailure('没有可写存档，请先建立存档。'); return; }
  const head = captureTurnHead(source);
  if (!head) { notifyFailure('无法保存新的人生，请先备份并重新载入。'); return; }
  const draftKey = creationDraftKey(creationSlotId.value, genre.value.id, source.mechanism);
  const next = newGameState(picked, mechanism);
  next.updatedAt = new Date().toISOString();
  const isCurrent = () => recordEditAlive && activeSlot()?.id === slotId && state.value === source && transport.value === 'idle' && !turnCompletion.value;
  recordEditBusy.value = true;
  // hostFillToken++ removed
  try {
    const result = await replaceWorldConfirmed(head, source, next, isCurrent);
    if (result !== 'saved') { notifyFailure(getSaveWriteBlockReason() ?? '无法保存新的人生，当前存档未被本操作覆盖。'); return; }
    invalidateTurn();
    creationGuard.reset();
    creationSubmitting.value = false;
    creationDraftValues.value={}; creationDraftContext=undefined;
    clearCreationDraft(draftKey);
    clearCreationDraft(draftKey + ':manual');
    closeManualCreation();
    mindClockCache.clear();
    state.value = next;
    adoptSlotDraft(activeSlot()?.id ?? '');
    seedIntentLedger();
    resetK3();
    groups.length = 0;
    if (screen.value === 'home') window.dispatchEvent(new CustomEvent('zz:first-breath', { detail: picked }));
    screen.value = 'game';
    activeTab.value = 'story';
    refreshResumeAvailability();
    void purgeSlotColdSegments(slotId);
  } finally { recordEditBusy.value = false; }
  const begin = () => { send(creationRequest(picked), { silent: true }); };
  if (isApiConfigured(activeApi()) && !deferModelWrite(begin)) begin();
}

function continueGame() {
  if (!bootSettled.value) { notify('正在恢复存档，请稍等一下再继续。'); return; }
  if (recordEditBusy.value || turnCompletion.value) { notify('当前轮尚未结束'); return; }
  const target = findResumeSlot();
  if (!target) {
    refreshResumeAvailability();
    notify('暂无可接续的存档');
    return;
  }
  if (target.id !== getSaves().activeId) switchSlot(target);
  const loaded = loadState();
  if (!loaded) {
    refreshResumeAvailability();
    notify('存档读取失败');
    return;
  }
  state.value = loaded;
  refreshMindClock();
  rebuildFeed();
  applyColdLoad();
  adoptSlotDraft(target.id);
  screen.value = 'game';
  activeTab.value = 'story';
  if(loaded.messages.length) notify('已回到上次的位置');
}


// hostFill函数已移除：模型自主组合创角字段，不再提供主持代填旁路。

function clearSave() {
  if (engine.streaming) { notify('生成中，暂不能清空存档'); return; }
  const slotId = activeSlot()?.id;
  const source = state.value;
  askConfirm({
    title: '清空当前存档？',
    body: '此操作不可恢复。',
    danger: true, confirmText: '清空',
    action: () => { void doClearSave(slotId, source); },
  });
}
async function doClearSave(slotId: string | undefined, source: GameState) {
  if (lifeActionPending.value) { notifyFailure('当前存档有待核对行动，请先核对或导出备份。'); return; }
  if (recordEditBusy.value || transport.value !== 'idle' || engine.streaming || turnCompletion.value) { notify('当前操作尚未完成，暂不能清空。'); return; }
  const isCurrent = () => recordEditAlive && !!slotId && activeSlot()?.id === slotId && state.value === source && transport.value === 'idle' && !turnCompletion.value;
  if (!isCurrent()) { notifyFailure('存档已变化，请重新确认。'); return; }
  const head = captureTurnHead(source);
  if (!head || !slotId) { notifyFailure('存档不可写，请先备份并重新载入。'); return; }
  const draftKey = creationDraftKey(creationSlotId.value, genre.value.id, source.mechanism);
  const fresh = newGameState();
  recordEditBusy.value = true;
  // hostFillToken++ removed
  try {
    const result = await replaceWorldConfirmed(head, source, fresh, isCurrent);
    if (result !== 'saved') { notifyFailure(getSaveWriteBlockReason() ?? '清空未完成，原存档未被本操作覆盖。'); return; }
    invalidateTurn();
    clearCreationDraft(draftKey);
    turnCompletion.value = undefined;
    creationSubmitting.value = false;
    creationGuard.reset();
    mindClockCache.clear();
    state.value = fresh;
    adoptSlotDraft(activeSlot()?.id ?? '');
    seedIntentLedger();
    resetK3();
    groups.length = 0;
    screen.value = 'home';
    refreshResumeAvailability();
    notify('存档已清空');
    // Old identity only, after commit. Never touch the newly published world.
    void purgeSlotColdSegments(slotId);
  } finally { recordEditBusy.value = false; }
}

function onSavesLoad(enterGame: boolean) {
  closeCtxMenu();stopMessageSpeech()
  // 2b：载入前保存当前存档的位置。注意此时 activeSlot 已是新槽（SavesPage 先切槽
  // 再 emit），草稿归属认 draftSlotId，由 adoptSlotDraft 落回旧槽，绝不写进新槽。
  if (draftSlotId) persistReadingPosition(draftSlotId);

  settingsOpen.value = false;
  settingsPage.value = 'root';
  const loaded = loadState();
  state.value = loaded || newGameState();
  refreshMindClock();
  rebuildFeed();
  applyColdLoad();
  if (!loaded?.messages.length) {
    screen.value = 'home';
  } else if (enterGame) {
    screen.value = 'game';
  }
  refreshResumeAvailability();
  activeTab.value = 'story'; // 从存档页载入后回到叙页；空档落山门时该值在首页不生效，开局后仍指向叙页

  // 2b：载入后恢复新存档的位置与聊天草稿（槽位 watcher 不会因切槽重跑，显式读回）
  const newSlot = activeSlot();
  if (newSlot) adoptSlotDraft(newSlot.id); else adoptSlotDraft('');
  if (newSlot && loaded?.messages.length) {
    nextTick(() => {
      const feed = storyFeed.value;
      if (!feed) return;

      const savedAnchor = loadReadingPosition(newSlot.id);
      if (savedAnchor) {
        scrollMachine.value = { ...scrollMachine.value, mode: 'reading' };
        scrollAnchor.value = savedAnchor;
        void restoreSavedViewport(feed, savedAnchor);
      } else {
        landOnLatest();
      }
    });
  }
}

onBeforeUnmount(() => {
  onFeedTouchEnd();
  if (viewportFrame) cancelAnimationFrame(viewportFrame);
  if (viewportSettleTimer) clearTimeout(viewportSettleTimer);
  localReadAhead.close();
  window.removeEventListener('resize', closeCtxMenu);
  window.visualViewport?.removeEventListener('resize', closeCtxMenu);
  window.visualViewport?.removeEventListener('scroll', closeCtxMenu);
  cancelJumpScroll();
  unbindVisibilityPause?.();
});

let unbindVisibilityPause: (() => void) | null = null;

onMounted(() => {
  void boot().catch(error => { console.error('[boot] 启动恢复失败', error); notifyFailure('启动恢复未完成。存档未被覆盖，请刷新重试。'); }).finally(() => { bootSettled.value = true; });
  scheduleChunkPrefetch();
  setupDockMorph();
  // v1.3.82：切后台自动暂停、切回来自动续（只续切后台造成的暂停）。
  unbindVisibilityPause = bindVisibilityAutoPause(engine);
  // v1.3.95 第 15 项：刷新/关页时挂起正在跑的轮（先落盘再取消，不发终结事件）；
  // 启动时只有通过检查的旧轮才提示手动重发。
  window.addEventListener('pagehide', onPageHideSuspend);
  document.addEventListener('visibilitychange', onVisibilityPersist);
  window.addEventListener('keydown', onFeedKeyDown, { passive: true });
  window.addEventListener('resize', closeCtxMenu);
  window.visualViewport?.addEventListener('resize', closeCtxMenu);
  window.visualViewport?.addEventListener('scroll', closeCtxMenu);
});
onBeforeUnmount(disposeDockMorph);
// v1.3.95 第 15 项：卸载时撤掉挂起监听。
onBeforeUnmount(() => { window.removeEventListener('pagehide', onPageHideSuspend); document.removeEventListener('visibilitychange', onVisibilityPersist); });
onBeforeUnmount(() => window.removeEventListener('keydown', onFeedKeyDown));

function flushReadingOnHide() {
  // D5：刷新/关页前同步落盘阅读位置，300ms 防抖定时器会被页面卸载吞掉，
  // 旧锚点残留会让 following 刷新落回章首。
  if (readingSaveTimer) { clearTimeout(readingSaveTimer); readingSaveTimer = undefined; }
  persistReadingPosition();
}
function visibleInterruptedProse(turn: PendingTurn) {
  // Capture only player-facing prose, including the displayed streaming tail.
  // No raw model payload, pending commands, UI, thinking, or request data.
  const parts: string[] = [];
  for (const b of turn.group.blocks) {
    if (b.type !== 'prose' || !showStoryBlock(b)) continue;
    const shown = liveBlock(b);
    if (shown.type === 'prose') parts.push(shown.text);
  }
  const tail = pendingLine.value;
  if (tail?.groupId === turn.group.id && !streamingProse.value) parts.push(tail.block.text);
  return readOnlyReplyText(parts.join('\n\n'));
}
function checkpointLifeResponsePreview() {
  const turn = runningTurn?.turn;
  const ref = turn?.lifeRequest;
  if (!turn || !ref || ref.id !== currentLifeAction.value || activeSlot()?.id !== turn.head.slot.id ||
      requestReceipt(state.value, ref)?.lifeRequest?.phase !== 'claimed') return;
  const plain = visibleInterruptedProse(turn);
  if (plain) saveLifeResponsePreview(turn.head.slot.id, ref.id, plain);
}

/** 真正离页时保留原挂起和显式恢复；切到别的 App 不等于离页。 */
function onPageHideSuspend() {
  turnAudit?.stop();
  flushReadingOnHide();
  // The durable life-request journal owns recovery. The old localStorage
  // resumer cannot safely replay it (or bypass the snapshot CAS).
  if (runningTurn?.turn.lifeRequest || lifeActionPending.value) { checkpointLifeResponsePreview(); return; }
  const turn = runningTurn?.turn, head = turn?.head, opts = turn?.options;
  const eligible = head && opts && head.state.phase === 'life' && !turn?.create && !runningTurn?.retry
    && opts.turnKind === 'story' && !opts.workflow && !opts.choice && !opts.images?.length
    && (!opts.silent || turn?.text === '继续') && head.slot === activeSlot() && head.savedAt === head.slot.savedAt;
  engine.suspendCurrentTurn('pagehide', eligible ? { savedAt: head.savedAt, branch: head.slot.branchId ?? '',
    revision: head.slot.revision ?? 0, count: head.state.messages.length, silent: !!opts.silent } : undefined,
    eligible && turn ? boundedSuspendedProse(visibleInterruptedProse(turn)) : undefined);
}
function stopWithReceipt() {
  if (turnSaving.value) return;
  if (preparingWrite.value) { cancelWrite(); return; }
  const current = runningTurn;
  try {
    if (!current?.attemptId || current.retry || lifeActionPending.value) return;
    const { turn, candidate, attemptId } = current;
    if (turn.create || turn.lifeRequest || turn.options.workflow || turn.options.choice || turn.options.images?.length
        || turn.options.turnKind !== 'story' || turn.head.state !== state.value || hasPendingTurnImages(state.value)) return;
    const raw = engine.stoppableText(attemptId, turn.text);
    if (raw) stageStoppedText(turn.head, candidate, attemptId, turn.text, raw, !!turn.options.silent);
  } catch { /* No durable claim: original async save still owns publication. */ }
  finally { engine.stop(); }
}

// 同页丢失连接的提示位，不是存档、输入或重试授权；进程被杀不保证保留。
function takeBackgroundHint() {
  try {
    if (sessionStorage.getItem(BACKGROUND_TURN_KEY) !== '1') return false;
    sessionStorage.removeItem(BACKGROUND_TURN_KEY);
    return true;
  } catch { return false; }
}

function onVisibilityPersist() {
  if (!document.hidden) { takeBackgroundHint(); return; }
  flushReadingOnHide();
  if (runningTurn?.turn.lifeRequest) checkpointLifeResponsePreview();
  // bindVisibilityAutoPause 持有暂停权。后台不消费新帧，返回时只恢复原连接。
  if (engine.streaming && !lifeActionPending.value && !runningTurn?.turn.lifeRequest) {
    try { sessionStorage.setItem(BACKGROUND_TURN_KEY, '1'); } catch { /* 不影响暂停或读档 */ }
  }
}
</script>

<template>
  <div ref="appRoot" class="app" data-wanshi="vue3" @click.capture="unlockSound" @keydown.capture="unlockSound" @pointerup.capture="unlockSound" @click="dismissByClick">
    <main v-if="screen === 'home'" class="start-view">
      <div v-if="savesCorrupt" class="gate-corrupt-notice" role="alert">{{ savesNewer ? '这份存档是更新版本写的，当前版本读不了，已停止写入以免覆盖。先升级应用再打开。' : '存档读不出来，已停止写入。去设置里下载原始备份，或放弃后重新开始。' }}</div>
      <StartPage :scene-allowed="bootSettled || !!bootProps.launch" :initial-genre="bootProps.launch?.id" :initial-query="bootProps.launch?.query" :can-resume="hasAnySave" :resume-name="resumeName" :resume-count="resumeCount" :model="narrativeApi?.model || '配置模型接口'" @model="openSettingsApi" @browse="browse" @resume="continueGame" @saves="openSettingsSave()" @settings="settingsOpen = true" />
    </main>

    <section v-else class="game-shell active" :class="{ 'story-active': activeTab === 'story' }" :aria-label="`${genre.label}人生`">
      <div v-show="activeTab === 'story'" class="tab-pane" :class="{ 'drawer-open': drawerOpen, 'pane-settled': settledTabs.has('story') }">
      <div class="reading-fade" aria-hidden="true"></div>
      <header class="story-bar">
        <button ref="menuButton" type="button" class="story-bar__menu" aria-label="打开菜单" :aria-expanded="drawerOpen" @click="openDrawer"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4.5 8.5h15M4.5 15.5h9.5"/></svg></button>
        <button type="button" class="story-bar__sidebar-btn" aria-label="展开侧栏" title="展开侧栏 (Ctrl+\)" @click="toggleSidebar()"><PanelLeft aria-hidden="true" /></button>
        <span class="story-title-slot"><button type="button" class="story-bar__title-button" @click="openDrawer"><span class="story-bar__title"><em>{{ storyHead.volume === '序' ? '序' : storyHead.turn }}</em><span>{{ storyHead.title }}</span></span></button></span>
        <button type="button" :class="['jump-bottom', { 'is-hidden': !showJump }]" aria-label="回到底部" title="回到底部" :aria-hidden="!showJump" :tabindex="showJump ? 0 : -1" @click="jumpToBottom(true)">
          <ArrowDownToLine :size="19" aria-hidden="true" />
        </button>
        <button type="button" class="story-options" aria-label="设置" @click="openSettingsAt()"><Settings :size="20"/></button>
      </header>
        <div v-if="screen === 'game'" ref="drawerLayer" class="story-drawer-layer" :class="{ open: drawerOpen }" :aria-hidden="!drawerOpen" :inert="!drawerOpen"
          @pointerdown="drawerPointerDown" @pointermove="drawerPointerMove" @pointerup="drawerPointerEnd" @pointercancel="drawerPointerEnd">
          <div ref="drawerShadeEl" class="story-drawer-shade" @click="closeDrawer()"></div>
          <aside ref="drawerEl" class="story-drawer" aria-label="叙事菜单">
            <div v-if="toast && drawerPage === 'model'" class="drawer-toast" role="status">{{ toast }}</div>
            <div class="story-drawer-track" :class="{ 'show-model': drawerPage === 'model' }">
              <div class="story-drawer-page">
                <div class="story-drawer-header"><button ref="drawerClose" type="button" aria-label="关闭菜单" @click="closeDrawer()">×</button></div>
                <div class="story-drawer-scroll">
                  <section v-if="state.phase !== 'character' || storyRail.name !== '尚未留名' || storyRail.recent.length" class="drawer-card pb-drawer-card">
                    <h2>{{ storyHead.title }}</h2>
                    <div class="pb-facts">
                      <span v-if="storyRail.place"><MapPin aria-hidden="true"/>{{ storyRail.place }}</span>
                      <span v-if="storyRail.clock">{{ storyRail.clock }}</span>
                      <span v-if="storyRail.name !== '尚未留名'">{{ storyRail.name }} · {{ storyRail.meta }}</span>
                    </div>
                    <div v-if="storyRail.recent.length" class="pb-recent"><button type="button" :aria-expanded="pbRecentOpen" @click="pbRecentOpen = !pbRecentOpen">近日 · {{ storyRail.recent.length }} 项 <span aria-hidden="true">{{ pbRecentOpen ? '⌃' : '⌄' }}</span></button><p v-if="!pbRecentOpen">{{ storyRail.recent[0] }}</p><template v-else><p v-for="(event, i) in storyRail.recent" :key="i">{{ event }}</p></template></div>
                  </section>
                  <SidebarOverview :state="state" :open="drawerOpen" :slot-id="creationSlotId" @open-category="openCatalogCategory" />
                </div>
                <div class="pb-drawer-tools" aria-label="常用功能">
                  <button type="button" @click="drawerAction(() => activeTab = 'reader')"><BookOpenText/><span>阅卷</span></button>
                  <button type="button" @click="drawerAction(() => activeTab = 'tujian')"><Cards/><span>图鉴</span></button>
                  <button type="button" @click="drawerAction(openSettingsSave)"><Archive/><span>存档</span></button>
                  <button type="button" @click="openModelPage"><Gem/><span>模型</span><small v-if="narrativeApi?.model" :title="narrativeApi.model">{{ narrativeApi.model }}</small></button>
                  <button type="button" @click="drawerAction(openDrawerTypography)"><Type/><span>排版</span></button>
                  <button type="button" @click="drawerAction(() => openSettingsAt())"><Settings/><span>设置</span></button>
                </div>
              </div>
              <div class="story-drawer-page"><div class="story-drawer-header"><button type="button" aria-label="返回菜单" @click="drawerBack">‹</button><strong>模型</strong></div>
                <div class="story-drawer-scroll drawer-model"><h3>当前可用</h3><p v-if="isHostProfile(narrativeApi)">当前模型由站点提供：{{ narrativeApi?.model }}</p><ModelSwitchList v-else-if="narrativeApi" :profile="narrativeApi" :entries="chipModelEntries ?? undefined" @select="selectDrawerModel" @open-settings="drawerAction(openSettingsApi)" /><p v-else>请先连接模型。</p><p v-if="narrativeApi && !isHostProfile(narrativeApi)">点一下就切换，从下一段开始生效，已写好的内容不变。</p></div>
                <div class="drawer-bottom"><button @click="drawerAction(openSettingsApi)"><Settings /><span>管理模型与接口</span><b>›</b></button></div>
              </div>
            </div>
          </aside>
        </div>
      <div ref="storyFeed" class="feed" @compositionstart="onFeedComposition" @compositionend="onFeedComposition" @scroll.passive="onFeedScroll" @scrollend.passive="finishReaderIntent" @wheel.passive="onFeedWheel" @focusin.passive="holdViewportForPanel" @pointerdown.passive="onFeedPointerDown" @contextmenu="onFeedContext" @touchstart.passive="onFeedTouchStart" @touchend.passive="onFeedTouchEnd" @touchmove.passive="onFeedTouchMove" @touchcancel.passive="onFeedTouchEnd">
        <div ref="feedInner" class="feed-inner" :class="{ 'viewport-windowed': groups.length > SHORT_STORY_LIMIT }">
          <div v-if="!groups.length" class="empty-hint">
            想从哪里开始？
          </div>
          <p v-if="creationLock?.status === 'submitted'" role="status">创角已提交。</p>
          <div v-else-if="!state.ended && creationLock?.status === 'uncertain'" role="status"><p>创角结果不确定，已暂停重复提交。请先核对人物与状态，再确认已生效或未生效；拿不准就先不要确认。</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin:4px 0"><button type="button" class="u-btn" :disabled="transport !== 'idle'" @click="askResolveCreationUncertain('confirmed-committed')">已核对：已生效</button><button type="button" class="u-btn" :disabled="transport !== 'idle'" @click="askResolveCreationUncertain('confirmed-not-committed')">已核对：未生效，释放重试</button></div></div>
          <details v-if="state.phase === 'life' && currentCreationFields.some(field => state.character?.[field])" class="creation-block block" aria-label="已提交的人物档案">
            <summary>人物档案<span>{{ state.character?.['姓名'] }}</span></summary>
            <p v-for="field in currentCreationFields.filter(field => state.character?.[field])" :key="field">{{ field }}：{{ state.character[field] }}</p>
          </details>
          <template v-for="segment in viewportSegments" :key="segment.type === 'group' ? 'g' + groups[segment.index]?.id : 's' + segment.start">
            <div v-if="segment.type === 'spacer'" class="viewport-spacer" :style="{ height: spacerCssHeight(segment.height, viewportGap) + 'px' }" aria-hidden="true"></div>
            <template v-else-if="groups[segment.index]" v-for="g in [groups[segment.index]!]" :key="g.id">
            <div v-if="g.userText" v-local-echo="g.userIndex === undefined" class="message user-message" :class="{ 'has-stack': g.userImages.length, 'meta-message': g.meta, 'is-bookmarked': hasBookmarkMark(g.id, g.assistantIndex, undefined, 'favorite'), 'is-clue': hasBookmarkMark(g.id, g.assistantIndex, undefined, 'clue') }" :data-group-id="g.id" :data-group-index="segment.index">
              <span v-if="g.meta" class="meta-label">场外</span>

              <template v-if="g.userText">{{ g.userEcho ?? g.userText }}</template>
            </div>
            <div @mouseenter="hoverMessage" @mouseleave="leaveTools" class="assistant-group message" :data-reading-action="String(g.id)===viewportEngagedGroup ? true : undefined" :class="{ 'has-final': g.blocks.some(b => b.type === 'form' && b.kind === 'finalize'), 'meta-message': g.meta, 'is-bookmarked': hasBookmarkMark(g.id, g.assistantIndex, undefined, 'favorite'), 'is-clue': hasBookmarkMark(g.id, g.assistantIndex, undefined, 'clue'), 'is-uncommitted': g.assistantIndex !== undefined && uncommittedMarks.some(m => m.messageIndex === g.assistantIndex) }" :data-group-id="g.id" :data-group-index="segment.index">
              <span v-if="g.assistantIndex !== undefined && uncommittedMarks.some(m => m.messageIndex === g.assistantIndex)" class="uncommitted-mark">{{ uncommittedMarks.find(m => m.messageIndex === g.assistantIndex)?.label }}</span>
              <span v-if="g.meta" class="meta-label">场外</span>
              <template v-for="{key, entry, source, owner, cue, block: b, blockIndex} in storyRows(g)" :key="key">
                <div v-if="cue && source" class="revision-link">
                  <button type="button" :aria-controls="cue.location" @click.stop="visitRevision(cue.location)">查看更新 ↖</button>
                  <button type="button" :aria-expanded="priorOpen===locationOf(g,source)" @click.stop="priorOpen=priorOpen===locationOf(g,source)?'':locationOf(g,source)">{{ priorOpen===locationOf(g,source) ? '收起上版' : '对照上版' }}</button>
                  <div v-if="priorOpen===locationOf(g,source)" class="story-composition revision-previous" inert>
                    <MessagePartBoundary><component :is="cue.original.vnode" /></MessagePartBoundary>
                  </div>
                </div>
                <template v-else-if="entry && source && owner && showComposition(owner, entry)">
                  <template v-for="paragraph in [optionalProse(owner, entry)]" :key="source.fenceIndex">
                    <BlockRenderer v-if="paragraph" :block="optionalProseBlock(entry)" :state="state" :prose-tujian="proseTujian" />
                    <template v-else-if="paragraph === null">
                      <div v-for="lock in [compositionLockFor(owner, entry)]" :key="source.fenceIndex"
                        class="story-composition" :data-archive="lock.archive" :id="locationOf(g, source)" tabindex="-1" :data-purpose="presentationOf(entry.spec.root)">
                        <div :inert="lock.inert && (entry.isolatedRecovery || !viewingOnly(entry.spec.root) || !!(entry.partial && !entry.partial.settled))">
                          <MessagePartBoundary :archive="!!lock.archive"><component :is="entry.vnode" :inert="busyForPanel(owner, entry)" /></MessagePartBoundary>
                          <div v-for="sk in entry.partial?.skeletons ?? []" :key="skeletonSlotKey(entry, sk.path)" class="stream-skeleton" :class="skeletonShape(sk.nodeType).cls" :style="{ minHeight: skeletonShape(sk.nodeType).minHeight + 'px' }" aria-hidden="true"><span v-for="r in skeletonShape(sk.nodeType).rows" :key="r" :style="{ animationDelay: `${300 + (r - 1) * 90}ms` }"></span></div>
                        </div>
                        <p v-if="lock.marker" role="status" class="composition-marker">{{ lock.marker }}</p>
                        <p v-if="lock.notice" role="status" class="composition-notice">{{ lock.notice }}</p>
                        <div v-if="canResolveUncertain(owner, entry)" role="group" aria-label="核对不确定结果" style="display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 0"><button type="button" class="u-btn" @click="askResolveUncertain(g, entry, 'confirmed-committed')">已核对：已生效</button><button type="button" class="u-btn" @click="askResolveUncertain(g, entry, 'confirmed-not-committed')">已核对：未生效，释放重试</button></div>
                      </div>
                    </template>
                  </template>
                </template>
                <div v-else-if="b && showStoryBlock(b)" :data-block-id="b.id" :class="{ 'is-bookmarked': hasBookmarkMark(g.id, g.assistantIndex, blockIndex, 'favorite'), 'is-clue': hasBookmarkMark(g.id, g.assistantIndex, blockIndex, 'clue') }">
                <BlockRenderer :block="liveBlock(b)" :state="state" :prose-tujian="proseTujian" :streaming="b === streamingProse && transport !== 'idle'"
                  :defer-write="deferModelWrite"
                  :choice-active="b.type === 'choices' && choiceActive(g)"
                  :compatibility-draft="compatibilityDraftActive(g, b)"
                  @compatibility-draft="option => recoverCompatibilityDraft(g, b, option)"
                  :choice-writer="b.type === 'choices' ? choiceWriter : undefined"
                  :assistant-index="g.assistantIndex"
                  :group-blocks="g.blocks"
                  :can-revise="transport === 'idle' && !state.ended"
                  @send="(text, block) => onBlockSend(text, block, g)"
                  @choice="(text, submission, block) => submitChoice(g, text, submission, block)"
                  @revise="(text, block) => onBlockRevise(text, block, g)"
                />
                </div>
              </template>
              <BlockRenderer v-if="pendingLine?.groupId === g.id && !streamingProse"
                :block="pendingLine.block" :state="state" streaming />
              <button v-for="event in milestonesFor(g)" :key="`story-milestone-${event.id}`" type="button" class="story-milestone" :aria-label="`回看剧情：${event.summary}`" @click="onMilestoneClick($event, event)">
                <span class="story-milestone-tag">里程碑</span><span>{{ event.summary }}</span><span class="story-milestone-link" aria-hidden="true">回看 ↗</span>
              </button>
              <template v-for="status in [statusFor(g)]" :key="'turn-status-' + g.id">
                <div v-if="status" class="generation-status block" role="status" :data-turn-status="status.code">
                  <span class="ai-status"><span>{{ status.label }}</span><span v-if="status.moves" class="writing-wait" aria-hidden="true"><i></i><i></i><i></i></span></span>
                </div>
              </template>
              <p v-if="unappliedRevisionFor(g)" class="composition-notice" role="status" data-revision-status="not-applied">本轮有交互修改没有生效。</p>
              <p v-if="g.interrupted && g.withdrewPanel && choiceActive(g)" class="composition-notice" role="status">本次交互未提交。</p>
              <button v-if="g.interrupted && choiceActive(g)" type="button" class="u-btn" @click="showContinue(g)">继续生成</button>
              <button v-if="saveRetryTurn?.turn.group.id === g.id" type="button" class="error-note block" :disabled="saveRetrying" @click="retrySave">{{ saveRetrying ? '正在保存…' : '重试保存（不重新生成）' }}</button>
              <button v-if="g.apiAction" type="button" class="u-btn" @click="openSettingsAt('api')">检查接口</button>
              <button v-if="retryTurn?.group.id === g.id" type="button" class="error-note block" @click="confirmRetry(retryTurn)">{{ g.blocks.some(b=>b.type==='prose')?'重试':'重新发送' }}</button>
            </div>
            <template v-for="idx in [g.userIndex??g.assistantIndex]">
              <div v-if="idx!==undefined && variants(idx).length>1" class="msg-versions" :data-group-id="g.id" :data-group-index="segment.index">
                <button aria-label="上一版" @click="inspectVersion(idx,-1)">‹</button>
                {{variants(idx).findIndex(x=>x.id===activeSlot()?.id)+1}} / {{variants(idx).length}}
                <button aria-label="下一版" @click="inspectVersion(idx,1)">›</button>
              </div>
            </template>
            </template>
          </template>

          <section v-if="manualCreationOpen && state.phase === 'character' && !creationModelEntry"
            class="block manual-creation" aria-labelledby="manual-creation-title">
            <h2 id="manual-creation-title" tabindex="-1">手动创角</h2>
            <p>这是本地人物资料，不是模型生成的表单。<template v-if="getIdentityPool(genre.id)">出身仍按本世界规则抽取，不在这里填写。</template>确认后才会请模型写第一章；首章保存成功后，人物才算定案。</p>
            <form @submit.prevent="submitManualCreation">
              <div class="manual-creation-fields">
                <label v-for="field in manualCreationPlan.fields" :key="field.key">
                  {{ field.label }}<span v-if="field.required">（必填）</span>
                  <input type="text" maxlength="200" :required="field.required"
                    :value="manualCreationValues[field.key] ?? ''" :placeholder="field.placeholder"
                    :disabled="!manualEligible" @input="updateManualCreation(field.key, $event)">
                </label>
              </div>
              <p v-if="manualDraftFailed" role="status">草稿暂存在当前页面，刷新可能丢失。</p>
              <div class="creation-top-actions"><button type="button" class="u-btn" :disabled="creationBusy" @click="closeManualCreation">收起</button>
                <button type="submit" class="u-btn" :disabled="!manualEligible">确认人物并生成第一章</button></div>
            </form>
          </section>
          <details v-if="pendingList.length" class="thinking-peek pending-ledger block">
            <summary>待核对（{{ pendingList.length }}）· 点开处理</summary>
            <p v-for="item in pendingList" :key="item.id" class="pending-row"><span class="pending-text"><span v-if="item.raw">{{ pendingRowText(reportCells(item.raw)?.join(' · ') ?? item.raw) }} —— </span>{{ pendingRowText(item.reason) }}</span> <button type="button" class="mini-btn" :disabled="pendingActionDisabled" @click="closePending(item)">已解决</button></p>
            <p v-if="pendingActionDisabled" class="pending-note">写完后即可核对。</p>
          </details>
          <details v-if="closedPendingList.length" class="thinking-peek pending-ledger block">
            <summary>已解决（{{ closedPendingList.length }}，可撤销）</summary>
            <p v-for="item in closedPendingList" :key="item.id" class="pending-row"><span class="pending-text"><span v-if="item.raw">{{ pendingRowText(reportCells(item.raw)?.join(' · ') ?? item.raw) }} —— </span>{{ pendingRowText(item.reason) }}</span> <button type="button" class="mini-btn" :disabled="pendingActionDisabled" @click="reopenPending(item)">撤销</button></p>
          </details>
        </div>
      </div>
      <p v-if="!genreSupported" class="empty-hint">当前版本不支持存档题材 {{ state.genre }}，请使用存档管理导出。</p>
      <div v-else ref="composerWrap" class="composer-wrap" :class="{ 'composer-generating': transport !== 'idle' }">
        <details v-if="reviewableLifeActions.length && transport === 'idle' && !turnCompletion" class="thinking-peek pending-ledger" open>
          <summary>行动待核对（{{ reviewableLifeActions.length }}）</summary>
          <template v-for="job in reviewableLifeActions" :key="job.id">
            <div class="pending-row">
              <span class="pending-text">{{ job.record.phase === 'queued' ? '未领取发送' : '请求结果未知' }}：{{ job.record.text }}</span>
              <button v-if="job.record.phase !== 'queued'" type="button" class="mini-btn" :disabled="recordEditBusy" @click="askResolveUncertainAt(job.messageIndex,job.fenceIndex,'confirmed-committed')">确认已生效</button>
              <button type="button" class="mini-btn" :disabled="recordEditBusy" @click="askResolveUncertainAt(job.messageIndex,job.fenceIndex,'confirmed-not-committed')">{{ job.record.phase === 'queued' ? '取消待发送' : '核对未生效' }}</button>
            </div>
            <aside v-if="lifeResponsePreviews.get(job.id)" class="life-recovery-preview" aria-label="本地未完成正文">
              <small>刷新前收到的正文 · 未结算</small>
              <p tabindex="0">{{ lifeResponsePreviews.get(job.id)?.text }}</p>
              <small v-if="lifeResponsePreviews.get(job.id)?.clipped">这里只保留了正文前段。</small>
            </aside>
          </template>
        </details>
          <div v-if="creationRecoveryVisible" class="creation-top-actions" role="status"><p>当前没有可提交的人物资料。可补充想法，或重新生成创角界面。</p><button type="button" class="u-btn" :disabled="!!preparingWrite" @click="retryCreationForm">{{ narrativeApi ? '重新生成创角表单' : '设置模型' }}</button></div>
          <div v-if="manualEligible && !manualCreationOpen" class="creation-top-actions">
            <button type="button" class="u-btn" @click="openManualCreation">手动创角</button>
          </div>
        <div v-if="writing" class="quote-bar">
          <div class="quote-content" role="status"><span class="quote-label">{{ writing.editing ? '改定' : '补充' }}</span>
            <span class="quote-excerpt">{{ writeLabel }}</span></div>
          <button type="button" class="quote-remove" aria-label="取消补充" @click="choiceWriter.close()">×</button>
        </div>
        <div v-else-if="draftQuote" class="quote-bar">
          <div class="quote-content">
            <span class="quote-label">引用：</span>
            <span class="quote-excerpt">{{ draftQuote.excerpt }}</span>
          </div>
          <button type="button" class="quote-remove" aria-label="移除引用" title="移除引用" @click="clearQuote">×</button>
        </div>
        <button v-if="mindBadge.visible" type="button" class="mind-badge" @click="openAdjudication">待裁决 {{ mindBadge.badgeCount }}</button>
        <form class="composer" @submit.prevent="onSend">
          <span class="pr-slot">
            <span v-show="!editorText" class="pr-view" aria-hidden="true">
              <span class="pr-line pr-ph"><span class="pr-base">{{writing?'写下你的打算…':state.phase==='character'?'补充你的想法…':'说说你想做什么…'}}</span></span>
            </span>
            <textarea
              id="story-action" ref="inputEl" v-model="editorText" rows="1" :maxlength="writing ? undefined : COMPOSER_TEXT_LIMIT"
              placeholder="" :aria-label="writing ? '补充：' + writeLabel : '输入行动'"
              @compositionstart="onCompositionStart"
              @compositionend="onCompositionEnd"
              @keydown="onInputKeyDown"
              @input="resizeInput"
              @focus="expandDock"
            ></textarea>
          </span>
          <span v-if="transport === 'idle'" class="pr-more" ref="prMoreEl" @keydown.esc="prMenuOpen=false">
            <button type="button" class="pr-plus" aria-label="更多工具" :aria-expanded="prMenuOpen" @click="prMenuOpen=!prMenuOpen"><Plus/></button>
            <Transition name="pr-menu"><span v-if="prMenuOpen" class="pr-menu" @click="prMenuOpen=false">
              <button type="button" class="pr-act" @click="openExpandedEditor"><Expand/>展开编辑</button>
              <button v-if="!writing && composerHistory.length" type="button" class="pr-act" @click="toggleHistory">历史输入</button>
              <button v-if="!writing && input.trim()" type="button" class="pr-act" @click="clearInput">清空输入</button>
              <button type="button" class="pr-act" @click="openDrawerTypography"><Type/>正文排版</button>
              <button type="button" class="pr-act" @click="openSettingsSave"><Archive/>存档管理</button>
            </span></Transition>
          </span>
          <button v-if="transport === 'running' || transport === 'paused'" type="button" class="pause-btn" :aria-label="transport === 'paused' ? '继续生成' : '暂停生成'" @click="onPauseResume">
            <svg viewBox="0 0 24 24">
              <path v-if="transport === 'paused'" d="M7 5l12 7-12 7z" />
              <path v-else d="M8 5h3v14H8zM13 5h3v14h-3z" />
            </svg>
          </button>
          <button v-if="turnSaving || preparingWrite || transport === 'running' || transport === 'paused'" type="button" class="stop-btn"
            :class="{ 'is-saving': turnSaving }" :disabled="turnSaving" :aria-busy="turnSaving ? true : undefined"
            :aria-label="turnSaving ? '正在保存本轮，完成前请勿刷新' : preparingWrite ? '取消准备发送' : '停止生成'" @click="stopWithReceipt">
            <span v-if="turnSaving" role="status">保存中</span>
            <svg v-else viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2"></rect></svg>
          </button>
          <button v-if="!turnSaving && !preparingWrite && transport !== 'running' && transport !== 'paused'" type="submit" class="send-btn" v-bind="writing ? writeGuard : {}" :aria-busy="turnCompletion ? true : undefined" :disabled="!!turnCompletion || (!editorText.trim() && !(writing ? writing.block.picked.length : continueInComposer))" :class="{ 'is-idle': transport === 'idle' }" :aria-label="writing ? (writing.editing ? '确认改定' : '确认发送') : continueInComposer ? '继续' : '发送'">
            <span v-if="!writing && continueInComposer">继续</span>
            <svg v-else viewBox="0 0 24 24">
              <path :d="editorText.trim() || writing ? 'M5 12h14M12 5l7 7-7 7' : 'M8 5v14l11-7z'" />
            </svg>
          </button>
        </form>
        <Transition name="history-modal">
          <div v-if="historyVisible" ref="historyEl" class="history-modal" role="dialog" aria-label="历史输入">
            <div class="history-header">历史输入</div>
            <div class="history-list">
              <button v-for="(item, i) in composerHistory" :key="i" type="button" class="history-item" @click="pickHistory(item)">{{ item }}</button>
              <p v-if="composerHistory.length === 0" class="history-empty">暂无历史</p>
            </div>
          </div>
        </Transition>
      </div>
      </div>

      <XiuxianPage :key="'person-' + creationSlotId" v-if="visited.has('xiuxian')" v-show="activeTab === 'xiuxian'" :class="{ 'pane-settled': settledTabs.has('xiuxian') }" :state="state" />
      <ReaderPage v-if="visited.has('reader')" v-show="activeTab === 'reader'" :class="{ 'pane-settled': settledTabs.has('reader') }" :active="activeTab === 'reader'" :chapters="reader.chapters" :milestones="readerMilestones" :slot-id="readerSlotId" @immersive-change="readerImmersive = $event" />
      <TujianPage :key="'catalog-' + creationSlotId" v-if="visited.has('tujian')" v-show="activeTab === 'tujian'" :class="{ 'pane-settled': settledTabs.has('tujian') }" :state="state" :focus-category="pbCatalogFocus" />
      <MorePage
        v-if="visited.has('more')" v-show="activeTab === 'more'" :class="{ 'pane-settled': settledTabs.has('more') }"
        class="more-pane"
        :active="activeTab === 'more'"
        @open-saves="openSettingsSave()"
        @open-settings="openSettingsAt"
        @clear="clearSave()"
        @notice="notify"
      />


      <button type="button" class="side-expand-fab" aria-label="展开侧栏" title="展开侧栏 (Ctrl+\)" @click="toggleSidebar()"><PanelLeft aria-hidden="true" /></button>
      <nav class="tabbar" :class="{ 'tabbar-immersive-hidden': activeTab === 'reader' && readerImmersive, 'tabbar-recessed': settingsOpen }"
        :aria-hidden="(activeTab === 'reader' && readerImmersive) || settingsOpen" :inert="(activeTab === 'reader' && readerImmersive) || settingsOpen" aria-label="主导航">
        <div class="side-only side-brand-row">
          <button type="button" class="side-brand-btn" @click="activeTab = 'story'">
            <span class="side-brand-mark" aria-hidden="true">{{ (storyHead.title || '种种').slice(0, 1) }}</span>
            <span class="side-brand-name">种种</span>
          </button>
          <button type="button" class="side-icon-btn" aria-label="收起侧栏" title="收起侧栏 (Ctrl+\)" @click="toggleSidebar()">
            <PanelLeft aria-hidden="true" />
          </button>
        </div>
        <button type="button" class="side-only side-action" @click="startNew()">
          <CirclePlus aria-hidden="true" />
          <span>新的故事</span>
        </button>
        <button type="button" class="side-only side-action" @click="cmdPaletteRef?.openPalette()">
          <Search aria-hidden="true" />
          <span>搜索</span>
          <span class="side-kbd" aria-hidden="true">⌘K</span>
        </button>
        <div class="side-only side-group-label">本作</div>
        <button type="button" class="tab-btn" aria-label="叙事" :aria-current="activeTab === 'story' ? 'page' : undefined" :class="{ on: activeTab === 'story' }" @click="activeTab = 'story'">
          <TabIcon name="story" />
          <span class="tab-label">叙事</span>
        </button>
        <button type="button" class="tab-btn" :aria-label="xianxia ? '修行' : '人物'" :aria-current="activeTab === 'xiuxian' ? 'page' : undefined" :class="{ on: activeTab === 'xiuxian' }" @pointerdown="prefetchChunk('xiuxian')" @click="activeTab = 'xiuxian'">
          <TabIcon name="xiuxian" />
          <span class="tab-label">{{ xianxia ? '修行' : '人物' }}</span>
        </button>
        <button type="button" class="tab-btn" aria-label="正文" :aria-current="activeTab === 'reader' ? 'page' : undefined" :class="{ on: activeTab === 'reader' }" @pointerdown="prefetchChunk('reader')" @click="activeTab = 'reader'">
          <TabIcon name="reader" />
          <span class="tab-label">正文</span>
        </button>
        <button type="button" class="tab-btn" aria-label="图鉴" :aria-current="activeTab === 'tujian' ? 'page' : undefined" :class="{ on: activeTab === 'tujian' }" @pointerdown="prefetchChunk('tujian')" @click="activeTab = 'tujian'">
          <TabIcon name="tujian" />
          <span class="tab-label">图鉴</span>
        </button>
        <button type="button" class="tab-btn" aria-label="更多" :aria-current="activeTab === 'more' ? 'page' : undefined" :class="{ on: activeTab === 'more' }" @pointerdown="prefetchChunk('more')" @click="activeTab = 'more'">
          <TabIcon name="more" />
          <span class="tab-label">更多</span>
        </button>
        <div class="side-only side-footer">
          <button type="button" class="side-action" @click="openSettingsAt('playground')">
            <FlaskConical aria-hidden="true" />
            <span>组件测试场</span>
          </button>
          <button type="button" class="side-action" @click="openSettingsAt('root')">
            <Settings aria-hidden="true" />
            <span>设置</span>
          </button>
        </div>
      </nav>
    </section>

    <div class="toast" :style="toast === draftConflictHint ? draftConflictStyle : undefined"
      :role="toast === draftConflictHint ? 'status' : undefined"
      :aria-live="toast === draftConflictHint ? 'polite' : undefined"
      :class="{ show: !!toast, 'has-action': !!toastAction }">{{ toast }}<button v-if="toastAction" type="button" class="toast-action" @click="toastAction.run(); toast = ''; toastAction = null">{{ toastAction.label }}</button></div>
    <div ref="ctxMenuEl" :class="{ open: ctxOpen }" :inert="!ctxOpen" @mouseenter="stayTools" @mouseleave="leaveTools" class="message-tools" @wheel="onMessageToolsWheel" @click.stop @keydown.esc="closeCtxMenu">
      <button aria-label="复制全文" title="复制全文" @click="copyCtx"><MsgCopy/></button>
      <button aria-label="编辑" title="编辑" @click="messageAction('编辑')"><MsgPen/></button>
      <button v-if="!msgUser" aria-label="重新生成" title="重新生成" @click="messageAction('重新生成')"><MsgRefresh/></button>
      <button v-if="!msgUser" aria-label="朗读" title="朗读" @click="messageAction('朗读')"><MsgVoice/></button>
      <button aria-label="更多消息操作" :aria-expanded="msgMore" @click="msgMore=!msgMore"><MsgMore/></button>
      <div v-if="msgMore" class="message-options">
        <button v-for="action in msgUser?['选择文本','删除']:['选择文本','继续生成','剧情回溯','从此处分支']" :key="action" v-show="action!=='继续生成'||msgIndex===state.messages.length-1" @click="messageAction(action)">{{action}}</button>
      </div>
    </div>
    <dialog ref="msgDialog" @close="cancelWrite" class="message-dialog" @cancel="msgBusy && $event.preventDefault()">
      <strong>{{msgMode}}</strong>
      <textarea v-if="msgMode==='编辑'||msgMode==='选择文本'" v-model="msgDraft" :readonly="msgMode==='选择文本'" aria-label="消息文本"/>
      <template v-if="msgMode==='历史版本'">
        <p class="version-copy">{{msgDraft}}</p>
        <button @click="inspectVersion(msgIndex,-1)">上一版</button><button @click="inspectVersion(msgIndex,1)">下一版</button>
        <p>启用会切换至该版本所在的完整剧情，包括它的后续内容。当前剧情保留。</p>
      </template>
      <p v-else-if="msgMode==='继续生成'">保留已写内容，另发一次续写请求，可能产生费用。</p>
      <p v-else-if="msgMode!=='选择文本'">原剧情会保留在原存档。新路径不含此后的 {{Math.max(0,state.messages.length-msgIndex-1)}} 条消息。{{msgMode==='删除'?'这条输入也会移除。':msgMode==='重新生成'||msgUser?'将重新请求模型，可能产生费用。':msgMode==='编辑'?'摘要随正文更新，账目与未了结事项不重算。':''}}</p>
      <p role="alert" v-if="messageError">{{messageError}}</p>
      <span v-if="preparingWrite" role="status">准备发送…</span>
      <button :disabled="msgBusy" @click="msgDialog?.close()">关闭</button>
      <button v-if="msgMode!=='选择文本'" :disabled="msgBusy" class="msg-confirm" @click="applyMessage">{{msgMode==='历史版本'?'启用此版本':'确认'+msgMode}}</button>
    </dialog>
    <SettingsPage v-if="settingsMounted" :open="settingsOpen" :start-page="settingsPage" :streaming="recordEditBusy || !!turnCompletion || transport !== 'idle'" :state="state" @close="closeSettings" @notice="notify" @load="onSavesLoad" @clear="clearSave()" @apis-refreshed="refreshNarrativeApi" @enter-pref-change="enterPref = $event" @mind-host-change="mindHostEnabled = $event" @transition-enter="settingsVisible = true" @transition-leave="settingsVisible = false" />
    <ComposerExpanded :open="expandedEditorOpen" :value="editorText" @update:value="editorText = $event" @close="closeExpandedEditor" />
    <GenrePicker v-if="genrePickerMounted" :initial-query="initialQuery" :initial-genre="initialGenre" :open="genrePickerOpen" @choose="startNew" @cancel="genrePickerOpen = false" />
    <ConfirmDialog :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body" :danger="confirmDlg.danger" :prose-preview="confirmDlg.prosePreview" :recovered-input="confirmDlg.recoveredInput" :confirm-disabled="confirmDlg.confirmDisabled" :confirm-text="confirmDlg.confirmText" @confirm="onConfirmDialog" @cancel="closeConfirmDialog" />
    <CommandPalette ref="cmdPaletteRef" :state="state" :current-tab="activeTab" @navigate="(t) => { visited.add(t); activeTab = t; }" @open-settings="openSettingsAt('root')" @open-playground="openSettingsAt('playground')" @new-story="startNew()" @toggle-sidebar="toggleSidebar()" />
  </div>
</template>

<style>
.life-recovery-preview{margin:.25rem 0 .6rem;padding-inline:.55rem;border-inline-start:1px solid var(--line, currentColor)}
.life-recovery-preview p{margin:.28em 0;max-block-size:6em;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere}
/* Host-only recovery form; ordinary model GenUI remains unchanged. */
.manual-creation { padding: 1rem 0; }
.manual-creation h2 { margin: 0 0 .55em; font-size: 1.15rem; }
.manual-creation p { line-height: 1.65; margin: 0 0 .75em; }
.manual-creation-fields { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 15rem),1fr)); gap: .8rem; }
.manual-creation-fields label { display: block; min-width: 0; }
.manual-creation-fields input { display: block; margin-top: .3rem; box-sizing: border-box; width: 100%; color: inherit; background: transparent; border: 1px solid currentColor; border-radius: .4rem; font: inherit; padding: .55em .65em; }
.manual-creation .creation-top-actions { margin-top: .85rem; }
</style>