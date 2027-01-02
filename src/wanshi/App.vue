<script setup lang="ts">
import { createChoiceWriter } from './ui/choiceWriter';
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
import BookFrame from './ui/edition/BookFrame.vue'
import { prepareSeed, seedGuide, requestManualSeedImage } from './core/storySeed'
import { runHelperNatureAudit } from './core/natureProfile'
import { seedXianxiaEconomy } from './core/xianxiaEconomy'
import StorySurface from './ui/edition/StorySurface.vue'
import SeedAperture from './ui/edition/SeedAperture.vue'
import SideDeskPanel from './ui/edition/SideDeskPanel.vue'
import { PanelLeft as PanelRightIcon, X as CloseIcon } from './ui/icons'
import StoryComposer from './ui/edition/StoryComposer.vue'
import { writingPhase } from './shell/writingPhase'
import { useBookNavigation } from './shell/useBookNavigation'
import { useStoryViewport, type ReadingSurface } from './viewport/useStoryViewport'
import { createTurnAudit } from './core/sgrAudit';
import { reactive, ref, shallowRef, nextTick, computed, onMounted, onBeforeUnmount, watch, toRaw, markRaw, h } from 'vue';
import { ArrowDownToLine } from './ui/icons';
import { newGameState, newChatState, type CompositionReceipt, type ChoiceAuthorization, type ChoiceSubmission, type GameBlock, type GameState, type StoryMark, type PendingLedgerEntry, type ThinkBlock } from './types';
import { closePendingEntry, reopenPendingEntry } from './core/ledger';
import { ReadOnlyReply, readOnlyReplyText } from './protocol/readOnlyReply';
import { BlockParser, reportCells, isSettlementMessage, newCtx, resetBlockSeq, applyStats, type ParseCtx } from './protocol/parser';
import { resetGenuiBlockSeq } from './genui/toBlocks';
import { GenuiMessageStream, stampProtocol, usesGenuiKernel, parseAssistantV2Compositions, type MessagePart, type TurnParser } from './genui/messageKernel';
import { K3HostSession, sealPublishedPanels, type K3HostStats } from './genui/k3Host';
import BlockRenderer from './protocol/BlockRenderer.vue';
import { canOfferCompatibilityDraft, legacyDraftOptions } from './protocol/compatDraft';
import { clearCreationDraft, creationDraftKey, creationDraftUnsaved, loadCreationDraft, saveCreationDraft } from './genui/creationDraft';
import { CreationCommitGuard } from './genui/creationSubmit';
import { CREATION_INTENT, creationFields, inspectCreation, enrichCreationPlan, recoverCreationOptions, validateCreationFieldValues, collectCreationComposition, type CreationValidationContext } from './genui/creationContract';
import { buildCreationPlan, isCreationContentBlock } from './genui/creationPlan';
// import { hostFillCandidate } from './ui/creationHostFill'; -- removed: 主持代填旁路已撤
import { isPlaceholderValue } from './genui/creationContract';
import { mortalAnswers, openingIdentity, spiritRoots, innerNatures, outerNatures } from './genui/mortalCreation';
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
const SavePicker = defineAsyncComponent(loaderWithTimeout(() => import('./ui/pages/SavesPage.vue')));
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
import { ChevronDown, ArrowRight, X } from './ui/icons';
import { MECHANISMS } from './text/mechanisms';
import { quotedAction, storyMemories } from './core/storyDetails';
import TimeCompare from './ui/edition/TimeCompare.vue'
const TimeImprint = defineAsyncComponent(() => import('./ui/edition/TimeImprint.vue'));
import { createOverlayFocus, trapTabKey } from './ui/focusTrap';

const loadXiuxianPage = () => import('./ui/pages/XiuxianPage.vue');
const XiuxianPage = asyncShellPage(loadXiuxianPage, 'xiuxian', '人物页');
const loadReaderPage = () => import('./ui/pages/ReaderPage.vue');
const ReaderPage = asyncShellPage(loadReaderPage, 'reader', '正文页');
import { readChapters } from './core/chapters';
import { readCharacter } from './core/character';
import { hasNewMajorBreakthrough, isBreakthroughEvent, jumpToMilestone, readMilestones, readStoryMilestones, type StoryMilestone } from './core/milestones';
import { playSound, soundEnabled, unlockSound } from './core/sound';
import { setTtsNotifier, speakingId, speakTts, stopTts } from './core/tts';
const loadTujianPage = () => import('./ui/pages/TujianPage.vue');
const TujianPage = asyncShellPage(loadTujianPage, 'tujian', '图鉴页');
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
  // The two likely next screens are small. Keep the catalog, library and
  // connection editor on demand, especially when the phone is on cellular.
  const queue = ['xiuxian', 'reader'];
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
import { intervalsIn, returnsIn, roundLabel, sceneNumbers } from './core/storyIndex';
import { storyStart, prepareOpening, preparedOpening } from './core/storyStart';
import ChatStart from './ui/ChatStart.vue';
import { ChatReply, chatBlocks } from './protocol/chatReply';
import ChatText from './ui/edition/ChatText.vue';
import StoryGallery from './ui/StoryGallery.vue';
import ChatIndex from './ui/edition/ChatIndex.vue';
import StoryShelf from './ui/edition/StoryShelf.vue';
import { chatSaveName, hasMainConversation, storySaveName } from './core/mainConversation';
import { bookTicket } from './core/bookTicket';
const BookHandoff = defineAsyncComponent(loaderWithTimeout(() => import('./ui/BookHandoff.vue')));
const incomingBook = ref(bookTicket(location));
function closeBookHandoff() {
  incomingBook.value = '';
  if (bookTicket(location)) history.replaceState(history.state,'',location.pathname + location.search);
}
function checkBookHandoff() { incomingBook.value=bookTicket(location); }
onMounted(()=>window.addEventListener('hashchange',checkBookHandoff));
onBeforeUnmount(()=>window.removeEventListener('hashchange',checkBookHandoff));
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

import { STEPS } from './text/steps';
import { applyReceipts, hasLaterAssistant, interactiveOrdinal, isInteractiveBlock, protocolDisplayText, restoreInteractiveDrafts, snapshotInteractiveDrafts, writeReceipt, type InteractiveDraft } from './protocol/forms';
import type { TurnOptions } from './core/engine';
import { expandPanelEdits, hasUnappliedPanelEdit, withoutIncompleteEdits } from './genui/editWire';
import { sealPreviousInputs } from './genui/renderer/carryDraft';
import { canContinuePanel, capturePanelContinuation } from './core/panelContinuation';
import { quotePublishedHistory, type PublicFragment } from './core/publicHistoryReadback';
import { scanFences } from './genui/fenceAlias';
import { ModelPort, prepareModel } from './core/modelPort';
import { readSavesJson, readKv, writeKv, deleteKv } from './core/saveIdb';
import { ABLATION_DEFAULT, ABLATION_PRESETS, isE13Ablation, isSettlementExperimentEnabled } from './core/ablationConfig';
import { auditDirectorTurn } from './core/directorLog';
import type { Launch } from '../main'
import { defineAsyncComponent } from 'vue'
import { loadApis,loadWorlds } from './core/storage'
import { DEFAULT_CFG,DEFAULT_CFG_GEMINI } from './text/defaultCfg'
import type { SceneSource } from './core/sceneSearch'
import { useShellConfirm, useImeComposer, CommandPalette } from './shell'
const bootProps=defineProps<{launch?:Launch}>()
loadApis(DEFAULT_CFG,DEFAULT_CFG_GEMINI)
loadWorlds()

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
import { carryTurnImages, hasPendingTurnImages, msgImgs } from './core/kernel/turnImages';
import { activeApi, isApiConfigured, bootSaves, loadState, saveState, saveStateConfirmed, replaceWorldConfirmed, commitScopedRecord, commitCompositionRecord, type ScopedEditResult, getSaveWriteBlockReason, getSaves, activeSlot, getRawSlotJson, getWorlds, safeParse, captureTurnHead, turnHeadMatches, getApis, saveTurnCandidate, historyScopeForState, readWorldClockForSlot, isSavesCorrupt, getSavesCorruptInfo, purgeSlotColdSegments, type SaveSlot, type TurnHead } from './core/storage';
import { createSlotSafe, switchSlotSafe } from './core/saveIo';
import { KEY, BACKGROUND_TURN_KEY } from './text/storageKeys';
import { readDraft, saveDraft, transferOpeningDraft, draftUnsaved, readHistory, addToHistory } from './core/composerDraft';
import { readEnterPreference, saveEnterPreference, type EnterBehavior } from './core/composerPrefs';
import { readDraftQuote, quoteExcerpt, quoteForMessages, saveDraftQuote, clearDraftQuote, bookmarkKeyForSlot, type MessageQuote } from './core/messageRef';


import { CLUE_LIMIT, type Passage, carryMarks, findPassage, hasMark, keptIn, passageAt, storyMarks, updateMark } from './core/storyMarks'
const state = ref<GameState>(newGameState());
const memoryCount = computed(()=>storyMemories(state.value.timeline?.memory,state.value.character?.姓名).length);
const returnMoments = computed(() => returnsIn(state.value));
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
const xianxia = computed(() => !state.value.chat && isXianxia(genre.value.id));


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
let pendingStoryStart: (() => void) | undefined;
const pendingPremise = ref('');
const initialMode = ref<MechanismId>();
function chooseWorld(id:GenreId, mode?:MechanismId, path?:'quick') {
  startNew(id, mode,pendingPremise.value,path);
}
async function browse(id='', pickOnly=false, mode?:MechanismId, query='') {
  const { genre: selected, mechanism: inferred } = storyStart(query,id);
  const mechanism = mode ?? inferred;
  if (selected && !pickOnly) {
    const begin = () => startNew(selected.id,mechanism,query.trim());
    if (!bootSettled.value) pendingStoryStart = begin;
    else begin();
    return;
  }
  pendingPremise.value = query.trim();
  initialQuery.value = '';
  initialGenre.value = id;
  initialMode.value = mechanism;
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
const storySurface = shallowRef<ReadingSurface | null>(null)
const input = ref(bootProps.launch?.draft ?? '');
// 输入框当前内容属于哪个槽：切档时 activeSlot 已是新槽，草稿必须按归属槽落盘，
// 不能按 activeSlot 落（v1.3.149 真机：甲乙切档串草稿，旧话写进新槽再读回）。
let draftSlotId = '';
const composer = shallowRef<InstanceType<typeof StoryComposer> | null>(null)
const inputEl = computed(() => composer.value?.editor ?? null)
const choiceWriter = createChoiceWriter(() => draftSlotId, persistDraft, () => {
  closeHistory();
  inputEl.value?.focus({ preventScroll: true });
});
const writing = choiceWriter.active;
const editorText = computed({
  get: () => writing.value?.block.freeText ?? input.value,
  set: (v:string) => { if (writing.value) writing.value.block.freeText = v; else if (v !== input.value) editDraft(v); },
});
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
const {
  activeTab, worldView, showWorld, visited, readerImmersive,
  sidebarCollapsed, toggleSidebar, selectPage, resetPages
} = useBookNavigation()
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

// A reference is a discrete navigation request. Rendering the tab and selecting
// the leaf are one transaction; no delayed restoration competes with the result.
function locateStorySource(source: SceneSource) {
  const slot = activeSlot()
  const message = state.value.messages[source.index]
  if (!slot || !message) return
  const index = groups.findIndex(g => g.assistantIndex === source.index || g.userIndex === source.index)
  if (index < 0) { notify('原文不在这份存档里。'); return }
  activeTab.value = 'story'
  void openSource(index, el => targetPassage(el,index,source))
}
function targetPassage(feed:HTMLElement, i:number, source:SceneSource) {
  if (state.value.messages[source.index]?.role==='user')
    return feed.querySelector<HTMLElement>('.user-message[data-group-index="'+i+'"]') ?? undefined
  const group=feed.querySelector<HTMLElement>('.assistant-group[data-group-index="'+i+'"]')
  if (!group) return
  if (source.widget) {
    return Array.from(group.querySelectorAll<HTMLElement>('.zz-widget,.zz-widget-pill')).find(el=>
      (el.querySelector('.zz-pill-text')?.textContent?.trim() || el.getAttribute('aria-label'))===source.widget)
  }
  const plain=(s:string)=>s.replace(/\{([^{}|]+)\|[^{}]*\}/gu,'$1').replace(/[\s*]+/gu,'')
  const text=plain(source.text.split('\n')[0])
  return Array.from(group.querySelectorAll<HTMLElement>('.prose-para,.chat-text :is(li,h2,h3,blockquote,pre)')).find(el=>plain(el.innerText).includes(text))
}
const reader = computed(() => readChapters(state.value, 'reading'));
const roleName = computed(() => {
  const {道号,姓名} = readCharacter(state.value);
  return [道号,姓名].find(name=>typeof name==='string' && name.trim())?.trim() || '尚未留名';
});
const pbCatalogFocus = shallowRef<{ category: SidebarCategory|'全部'; name?:string; revision: number }>();
function openCatalogEntry(name?:string) {
  pbCatalogFocus.value={category:'全部',name,revision:++pbCatalogRevision}
  activeTab.value='tujian'
}
let pbCatalogRevision = 0;
const sideDeskOpen = ref(false);
const drawerOpen = ref(false);
let drawerCssWarned = false;
const menuButton = computed(() => storySurface.value?.menuButton ?? null)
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
const dialRequest=shallowRef<{time:string; index?:number}>();
function inspectClock(time:string,index?:number) {
  if (state.value.chat || drawerOpen.value || ctxOpen.value || !storyVisible()) return;
  void import('./ui/theme/pb-r14.css').catch(() => { if (!drawerCssWarned) { drawerCssWarned = true; notify('抽屉样式载入失败，功能仍可使用，请检查网络后重开。'); } });
  dialRequest.value={time,index};
  const scroller=drawerEl.value?.querySelector('.story-drawer-scroll');
  if(scroller) scroller.scrollTop=0;
  history.pushState({ storyDrawer: true, drawerToken: ++drawerHistoryToken }, '');
  drawerOpen.value = true;
  document.addEventListener('keydown', onDrawerKey, true);
  nextTick(() => drawerFocus.activate(drawerClose.value));
}
function closeDrawer(fromHistory = false) {
  if (!drawerOpen.value) return;
  drawerOpen.value = false;
  document.removeEventListener('keydown', onDrawerKey, true);
  if (!fromHistory && history.state?.storyDrawer) history.back();
  // 焦点还给打开前的元素（原输入框等），没了才退菜单钮。
  nextTick(() => drawerFocus.deactivate(menuButton.value));
}
function onDrawerPop() {
  if (!drawerOpen.value) return;
  // 迟到的旧 popstate（关后立刻重开）不能关掉新一代抽屉。
  const token = (history.state as { drawerToken?: number } | null)?.drawerToken;
  if (token !== undefined && token !== drawerHistoryToken) return;
  closeDrawer(true);
}
onMounted(() => window.addEventListener('popstate', onDrawerPop));
onBeforeUnmount(() => window.removeEventListener('popstate', onDrawerPop));
function drawerAction(action: () => void) {
  closeDrawer(); action();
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
  if (state.value.chat) return;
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
  jumpToMilestone(button, milestone, node => void centerNode(node));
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
const {
  feed: storyFeed, rows: storyRowsOnPage, page: storyPage, hasLater, readingGroup,
  showJump, turnLeaf, openSource, centerNode, beginResponse, forwardWheel,
  jumpToBottom, openReadingPosition, persistReadingPosition, resetViewport
} = useStoryViewport({
  surface: storySurface, groups,
  chat: () => !!state.value.chat,
  slot: () => creationSlotId.value,
  visible: () => screen.value === 'game' && activeTab.value === 'story',
  overlay: () => settingsOpen.value || drawerOpen.value,
  pending: () => !!turnCompletion.value || transport.value !== 'idle'
})
watch(creationSlotId,()=>{creationDraftValues.value={};creationDraftContext=undefined;pbCatalogFocus.value=undefined})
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
  hasPanel: !!creationModelEntry.value, messages: state.value.messages,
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
  hasPanel: !!creationModelEntry.value, messages: state.value.messages,
}));
const quickOpening = computed(() => preparedOpening(state.value));
// A new reader knows their name, not a stranger's history. Keep older
// authored character sheets and their receipts separate from this draft.
const identityKey = computed(()=>manualDraftKey.value+':identity');
const mortalOpening = computed(() => genre.value.id === 'xianxia' && quickOpening.value?.simple === true);
const identity = ref<Record<string,string>>({姓名:'',性别:''});
const identityUnsaved = ref(false);
watch([identityKey,quickOpening],([key,opening])=>{
  if (!opening?.simple) return;
  const draft=loadCreationDraft(key);
  identity.value=openingIdentity(draft, opening.profile, mortalOpening.value);
  identityUnsaved.value=creationDraftUnsaved(key);
},{immediate:true,flush:'sync'});
// Chrome may temporarily expose an empty localStorage on a file: reload.
// Restore from the slot's existing IDB before mounting the card, never over live input.
const portableFile = location.protocol === 'file:';
async function restorePortableIdentity(loaded: GameState) {
  const slot = activeSlot();
  if (!portableFile || !slot || loaded.genre !== 'xianxia' || !preparedOpening(loaded)?.simple) return;
  const key = creationDraftKey(slot.id,loaded.genre,loaded.mechanism) + ':manual:identity';
  if (Object.keys(loadCreationDraft(key)).length) return;
  try {
    const saved = await readKv(key);
    if (typeof saved !== 'string' || activeSlot() !== slot || Object.keys(loadCreationDraft(key)).length) return;
    const values = loadCreationDraft(key,{getItem:()=>saved,setItem(){},removeItem(){}});
    if (Object.keys(values).length) saveCreationDraft(key,values);
  } catch { /* normal local draft remains available */ }
}
function clearIdentity(key:string) {
  clearCreationDraft(key);
  if (portableFile && key.includes(':xianxia:')) void deleteKv(key).catch(()=>{});
}
function rememberIdentity() {
  if (!quickOpening.value?.simple || !manualEligible.value) return;
  const key=identityKey.value;
  identityUnsaved.value=!saveCreationDraft(key,identity.value);
  if (portableFile && mortalOpening.value) {
    void writeKv(key,JSON.stringify({values:identity.value})).catch(()=>{});
  }
}
function beginStory(extra = '') {
  const opening = quickOpening.value;
  if (!opening || !manualEligible.value) return;
  if (!isApiConfigured(activeApi())) { openSettingsApi(); return; }
  const text = opening.direct ? opening.line : [opening.line,extra.trim()].filter(Boolean).join('\n');
  if (mortalOpening.value) {
    onCreationSubmit({ text, answers: mortalAnswers(identity.value, opening.profile), host: HOST_CREATION, context: { allowEmpty: true } });
    return;
  }
  const answers=opening.simple ? {姓名:identity.value.姓名.trim(),性别:identity.value.性别} : opening.profile;
  if (opening.simple && (!answers.姓名 || isPlaceholderValue(answers.姓名) || !['男','女'].includes(answers.性别))) {
    notify('请填好姓名并选择性别。'); return;
  }
  onCreationSubmit({ text, answers, host:HOST_CREATION });
}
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
    if (index !== undefined) {
      const receipt = state.value.messages[index]?.compositions?.[entry.fenceIndex];
      // Replays use the untouched model envelope. A form whose missing
      // button was supplied at creation is still a consumed character sheet.
      if (receipt?.validated && receipt.submitted && !receipt.lifeRequest) {
        const request = state.value.messages[index-1];
        if (request?.role === 'user') {
          try { if (JSON.parse(request.content)?.当前阶段 === '创角') return false; }
          catch { /* Legacy unstructured request: keep the original test. */ }
        }
      }
      if (inspectCreation(entry.spec, genre.value.id).complete) return false;
    }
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
  void centerNode(at);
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
          // A live chat control belongs to this reply, not to later history.
          // Retire it only after the next reply commits; never on send/retry.
          // Story documents still have their original, read-only replay.
          if (block.type!=='widget' || !state.value.chat || !hasLaterAssistant(state.value,group.assistantIndex))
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

function replyImages(g:Group) {
  const m = state.value.chat && g.assistantIndex!==undefined && state.value.messages[g.assistantIndex];
  if (m && m.role==='assistant' && !m.silent && !m.planning && (m.images?.length || m.image)) return msgImgs(m);
}
function showReply(g:Group) {
  if (g.thinking) return true;
  if (replyImages(g)?.length) return true;
  if (state.value.chat && g.assistantIndex!==undefined && g.blocks.length && !storyRows(g).length) return false;
  return !g.userText || g.assistantIndex!==undefined || g.blocks.length>0;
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
  const instant = manual && !!quickOpening.value && !!payload.text;
  if (manual && ((!instant && !manualCreationOpen.value) || !manualEligible.value || payload.composition)) return;
  // hostFillToken++ removed
  const checked = validateCreationFieldValues(genre.value.id, payload.answers, payload.context);
  if (!checked.ok) { notifyFailure(checked.errors.join('；')); return; }
  if (deferModelWrite(() => onCreationSubmit(payload), () => instant ? identity.value : manual ? manualCreationValues.value : creationDraftValues.value) || !readyToWrite()) return;
  creationSubmitting.value = true;
  creationGuard.commit();
  try {
    if (!send(instant ? payload.text! : checked.text, manual ? { allowRetry: false, silent: instant && quickOpening.value?.direct === true } : {}, { answers: checked.answers, context: payload.context, ...(manual ? { host: HOST_CREATION } : { source: lastAssistantGroup.value ?? undefined, composition: payload.composition }) })) creationSubmitting.value = false;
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
  clearIdentity(identityKey.value);
});

let groupSeq = 0;
const pendingImages = ref<string[]>([]);

/* —— 消息工具：长按选中这一段，复制/朗读/编辑仍针对整条消息。 —— */
const ctxOpen = ref(false);
const ctxMenuEl = ref<HTMLElement | null>(null);
let ctxText = '', ctxVisible = '';
const ctxPassage = shallowRef<Passage>()
let pressTimer: ReturnType<typeof setTimeout> | null = null;
let pressStart: { x: number; y: number } | null = null;
let pressRelease: { x:number; y:number; target:Element; at:number } | undefined;
function dismissByClick(e: MouseEvent) {
 if (e.button!==0) return
 const hold = pressRelease;
 pressRelease = undefined;
 // Some touch browsers emit a click after a stationary long press. Ignore
 // only that release; do not swallow a keyboard click or the next gesture.
 if (hold && e.detail > 0 && performance.now() - hold.at < 650 && e.target instanceof Element &&
     hold.target.contains(e.target) && Math.hypot(e.clientX-hold.x,e.clientY-hold.y) <= 12) return;
 closeCtxMenu();
}
const draftQuote = ref<MessageQuote | null>(null);
const quoteExpanded = ref(false);
const privateQuote = computed(() => {
  const st = state.value;
  return !!(draftQuote.value && st.mechanism === 'time-loop' && st.timeline?.boundary &&
    draftQuote.value.messageIndex <= st.timeline.boundary);
});
watch(draftQuote, () => { quoteExpanded.value = false; });
// 旧收藏仍从原槽读出。新标记随消息一起写入存档，不依赖页面重建时的临时组号。
const markVersion = ref(0);
function refreshMarks(e: StorageEvent) {
  if (e.key === null || e.key === bookmarkKeyForSlot(activeSlot()?.id ?? '')) markVersion.value++;
}
onMounted(() => window.addEventListener('storage', refreshMarks));
// 互动状态超过 32KB 持久化上限时只留在内存，刷新会丢：明说，不静默。
function onStateBudgetExceeded() { notify('这一页的填写内容太多，已超出保存上限；先提交或精简，刷新后未提交部分会丢失。'); }
onMounted(() => window.addEventListener('wanshi:state-budget-exceeded', onStateBudgetExceeded));
onBeforeUnmount(() => window.removeEventListener('wanshi:state-budget-exceeded', onStateBudgetExceeded));
onBeforeUnmount(() => window.removeEventListener('storage', refreshMarks));
function markClasses(index:number|undefined) {
  const m = index===undefined ? undefined : state.value.messages[index]
  if (!m?.keeps?.length) return
  const rows=keptIn(m,index!)
  return { 'is-bookmarked':rows.some(r=>r.kind==='favorite'), 'is-clue':rows.some(r=>r.kind==='clue') }
}
import MessagePartBoundary from './ui/MessagePartBoundary.vue'
import {checkpoint,point,forkMessage} from './core/messageHistory'
import {variantSlots,variantMessageIndex,forkAnchorTurnId} from './core/variantGroups'
import {readNarrativeBlocks} from './protocol/parser'
import {Copy as MsgCopy,Pencil as MsgPen,RefreshCw as MsgRefresh,Volume2 as MsgVoice,Ellipsis as MsgMore} from './ui/icons'
function stopMessageSpeech() {
  if (speakingId.value.startsWith('story-message:')) stopTts()
}
watch(activeTab,()=>{closeCtxMenu();stopMessageSpeech()})
const msgIndex=ref(-1),msgMore=ref(false),msgDialog=ref<HTMLDialogElement>(),msgMode=ref(''),msgDraft=ref(''),msgBusy=ref(false)
const messageError=ref('')
let editingOriginal=''
let msgSource:GameState, msgSlot='', targetSlot:SaveSlot|undefined
const msgUser=computed(()=>state.value.messages[msgIndex.value]?.role==='user')
const msgEditable=ref('')
const ordinaryInput=(i:number)=>{
 const m=state.value.messages[i]
 return (i>0 || (i===0 && !!state.value.chat)) && m?.role==='user' && !m.silent && !m.planning && m.turnKind!=='meta'
}
const msgRegenerable=computed(()=>!msgUser.value && ordinaryInput(msgIndex.value-1))
const msgActions=computed(()=>{
 const actions=['选择文本']
 if (msgUser.value) {
   if (msgIndex.value>0 && ordinaryInput(msgIndex.value)) actions.push('从这句之前分支')
 } else {
   if(msgIndex.value===state.value.messages.length-1 && !state.value.ended) actions.push('继续生成')
   actions.push('从此处分支')
 }
 return actions
})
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
  speakTts('story-message:' + msgIndex.value,ctxText)
  return
 }
 editingOriginal=msgEditable.value
 if(mode==='编辑'&&!editingOriginal)return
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
   const result=await switchSlotSafe(source,target)
   if(!result.ok)return fail(result.error||'当前进度未能保存，未切换。')
   onSavesLoad()
  }else if(mode==='继续生成'){
   if(!await continueStory(source,i,msgSlot,valid))return fail('当前进度已变化或正在处理，请核对后重试。')
   return
  }else{
   const regen=mode==='重新生成',edit=mode==='编辑',user=msgUser.value
   if(regen&&i<1)return fail('开场消息没有可重发的输入')
   const n=regen?i-1:user?i:i+1
   // An empty chat has no prior world and no checkpoint. First-message
   // edits/regeneration still fork a new slot; never truncate the original.
   const s=source.chat && n===0 ? newChatState() : await point(msgSlot,toRaw(source),n)
   if(!s||!valid())return fail('缺少对应的剧情快照，原剧情未改变')
   if(s.mind?.coldManifest?.segments?.length)return fail('此处依赖单独归档的记忆，暂不能安全建立新路径。')
   if(s.phase!=='life')return fail('人物建立期间不能更改剧情。')
   carryMarks(source,s)
   let text=msgDraft.value.trim()
   if(edit&&!text)return fail('请填写消息')
   if(regen){
    const prev=source.messages[i-1]
    if(prev?.role!=='user'||prev.silent||prev.turnKind==='meta')return fail('这条消息没有可重发的普通输入')
    text=source.chat ? prev.content : safeParse<any>(prev.content)?.玩家输入??prev.content
   }
   if(edit&&!user){
    const m=s.messages[i]
    if(!editingOriginal||!m.content.includes(editingOriginal)||m.content.split(editingOriginal).length!==2||/^\s*(?:[>【\[]|```|#(?!#))/m.test(text))return fail('仅支持直接编辑连续纯正文，已保留原文')
    m.content=m.content.replace(editingOriginal,()=>text)
    delete m.keeps
    if(m.id&&s.inferenceAnnotations)s.inferenceAnnotations=s.inferenceAnnotations.filter(a=>a.messageId!==m.id)
    m.id=undefined; stampNewMessage(s,m)
    try{ writeHistorySummary(s,i) }catch{}
   }
   if((regen||user&&edit)&&(!readyToWrite()||s.ended))return fail('当前不能发起新请求。')
   const forked=await forkMessage(s,mode,i,forkAnchorTurnId(toRaw(source),i))
   if(!forked.historyCopied)notify('已建立新路径，但更早的历史点复制失败，此前消息暂不能再改')
   onSavesLoad()
   if(regen||user&&edit){await nextTick();send(text)}
  }
  msgDialog.value?.close()
 }catch{fail('操作未完成，请检查本地存储')}
 finally{msgBusy.value=false}
}
let fadeTools:ReturnType<typeof setTimeout>
let contextOwner: 'hover' | 'explicit' | undefined;
let pressScrollTop=0
function stayTools(){clearTimeout(fadeTools)}
function leaveTools(){if(contextOwner === 'hover' && matchMedia('(hover:hover)').matches)fadeTools=setTimeout(closeCtxMenu,300)}
function hoverMessage(e:MouseEvent){
 if (contextOwner === 'explicit') return;
 clearTimeout(fadeTools)
 if(matchMedia('(hover:hover) and (min-width: 768px)').matches&&!msgDialog.value?.open){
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
  pressScrollTop=storyFeed.value?.scrollTop ?? 0
  msgIndex.value=i;msgSource=state.value;msgSlot=activeSlot()?.id||''
  ctxText=group.userText??Array.from(document.querySelectorAll<HTMLElement>('.assistant-group[data-group-id="'+group.id+'"] .prose')).map(el=>el.innerText.trim()).join('\n')
  if(!ctxText)ctxText=text
  ctxVisible=group.userEcho??ctxText
  const turn=msgSource.messages[i]
  const selected=findPassage(turn,text || ctxVisible.split('\n')[0])
  ctxPassage.value=selected
  // Edit only the passage the reader actually pressed. The old whole-bubble
  // join silently failed when blank lines or a panel separated two paragraphs.
  msgEditable.value=''
  if (ordinaryInput(i)) msgEditable.value=ctxText
  else if (!state.value.chat && turn?.role==='assistant' && selected?.part==='line') {
    const line=selected.text
    if (line && turn.content.split(line).length===2) msgEditable.value=line
  }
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
  menu.style.maxWidth = Math.min(242, Math.max(0, viewportWidth - edge * 2)) + 'px';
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
  ctxPassage.value = undefined;
}
function closeCtxOnEscape(e: KeyboardEvent) {
  // A right click need not focus the app, so listen while mounted rather
  // than assuming Escape will bubble through the floating toolbar.
  if (e.key === 'Escape' && contextOwner !== undefined) closeCtxMenu();
}
onMounted(() => window.addEventListener('keydown', closeCtxOnEscape));
onBeforeUnmount(() => window.removeEventListener('keydown', closeCtxOnEscape));

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// 复制目标：正文、用户消息（图片区域除外）
function ctxTargetOf(t: EventTarget | null): HTMLElement | null {
  const el = t as HTMLElement | null;
  if (!el?.closest) return null;
  if (el.closest('img.user-img,.u-stack')) return null;
  return el.closest('.prose-para,.prose,.user-message');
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
  pressRelease=undefined; onFeedTouchEnd();
}
function onFeedTouchEnd(e?:TouchEvent) {
 if (e?.type === 'touchcancel') pressRelease = undefined;
 else if (pressRelease && e?.type === 'touchend') pressRelease.at = performance.now();
  pressStart = null;
  if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; }
}
function replyTools(group:Group, event:MouseEvent, action:'copy'|'quote'|'more') {
  const target = event.currentTarget as HTMLElement
  const el = target.closest('.assistant-group')
  if (!el || group.assistantIndex===undefined) return
  const text = Array.from(el.querySelectorAll<HTMLElement>('.chat-text'),p=>p.innerText.trim()).filter(Boolean).join('\n\n')
  if (action==='copy') return copyVisible(text)
  if (action==='quote') return quoteMemory(group.assistantIndex,text)
  const rect = target.getBoundingClientRect()
  const line = el.querySelector<HTMLElement>('.prose-para')?.innerText || text.split('\n')[0]
  void openCtxMenu(line,rect.left,rect.bottom,group)
}
function copyCtx() {
  closeCtxMenu();
  copyVisible(ctxVisible);
}
function copyVisible(text:string) {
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
  const p=ctxPassage.value
  if (msgSource===state.value && msgSlot===activeSlot()?.id && p) quoteMemory(msgIndex.value,p.text)
  closeCtxMenu()
}

function quoteMemory(index: number, text: string) {
  if (!state.value.chat && state.value.ended) { notify('故事已经结束，仍可回读原文。'); return; }
  const slot = activeSlot();
  const group = groups.find(g => g.assistantIndex === index || g.userIndex === index);
  if (!slot || !group || !text.trim()) { notify('原文不在这份存档里。'); return; }
  if (writing.value || isComposing.value) { notify('请先写完手里的内容。'); return; }
  const quote: MessageQuote = { groupId: group.id, messageId:state.value.messages[index]?.id, messageIndex: index, excerpt: quoteExcerpt(text), at: Date.now() };
  if (!saveDraftQuote(slot.id, quote)) notify('引用暂留在本页，刷新或切换存档后可能丢失。');
  draftQuote.value = quote;
  activeTab.value = 'story';
  nextTick(() => { inputEl.value?.focus({ preventScroll:true }); });
}

const quotePassage = computed(()=>{
  const q=draftQuote.value
  if (!q) return
  const found=findPassage(state.value.messages[q.messageIndex], q.excerpt)
  return found && {...found,index:q.messageIndex}
})
function markedAt(index:number,p:Passage,kind:StoryMark['kind']) {
  return hasMark(state.value.messages[index],p,kind)
}
async function toggleMark(index:number, p:Passage, kind:StoryMark['kind']) {
  if (recordEditBusy.value) return
  if (!recordEditAvailable() || turnSaving.value || preparingWrite.value || saveRetryTurn.value ||
      lifeActionPending.value || msgBusy.value) {
    notify(getSaveWriteBlockReason() || '请等这一幕保存好再标记。')
    return
  }
  const source=state.value
  const actual=passageAt(source.messages[index],p)
  if (!actual || actual.text!==p.text || (kind==='clue' && p.part==='input')) {
    notify('这段原文已经变化了。')
    return
  }
  const add=!markedAt(index,p,kind)
  if (add && kind==='clue' && storyMarks(source,kind).length>=CLUE_LIMIT) {
    notify('已记下 '+CLUE_LIMIT+' 条线索。在「回忆 · 标记」里放下一条，再记新的。')
    return
  }
  const head=captureTurnHead(source)
  if (!head) return notifyFailure('当前存档未就绪，请等这一幕保存后再标记。')
  const result=await withScopedRecord(head, st=>st.messages[index],
    (_,candidate)=>updateMark(candidate,index,p,kind,add))
  if(result!=='saved') return reportRecordFailure(result,'标记没有保存，请核对当前存档后重试。')
  notify(kind==='clue'
    ? add ? '已记为线索，下一幕起供模型参考。' : '已从线索中移除。'
    : add ? state.value.chat ? '已收藏' : '已存入「记忆与收藏」' : '已取消收藏。')
}
function markCtx(kind:StoryMark['kind']) {
  const p=ctxPassage.value
  closeCtxMenu()
  if (p && msgSource===state.value && msgSlot===activeSlot()?.id) void toggleMark(msgIndex.value,p,kind)
}
async function expandMessageMenu() {
  // Re-measure after expansion. A long press just above the keyboard may
  // otherwise strand the last row off-screen, even at normal font sizes.
  contextOwner='explicit'
  stayTools()
  msgMore.value=!msgMore.value
  await nextTick()
  const menu=ctxMenuEl.value, screen=window.visualViewport
  if (!ctxOpen.value || !menu) return
  const top=screen?.offsetTop ?? 0, left=screen?.offsetLeft ?? 0
  const bottom=top+(screen?.height ?? innerHeight),right=left+(screen?.width ?? innerWidth)
  menu.style.top=Math.max(top+8, Math.min(menu.offsetTop,bottom-8-menu.offsetHeight))+'px'
  menu.style.left=Math.max(left+8,Math.min(menu.offsetLeft,right-8-menu.offsetWidth))+'px'
}
function clearQuote() {
  const slot = activeSlot();
  if (!slot) return;
  clearDraftQuote(slot.id);
  draftQuote.value = null;
}

// The active save is the only conversation identity. The rail never walks
// other saves or maintains a second history / last-opened pointer.
const activeSaveName = ref('');
function refreshSaveName() {
  activeSaveName.value = activeSlot()?.name?.trim() ?? '';
}
const conversationTitle = computed(() => {
  const name = activeSaveName.value;
  if (state.value.chat) return chatSaveName(name);
  if (screen.value === 'home') return name;
  return storySaveName(name, genre.value.label, reader.value.chapters[0]?.title);
});
watch(settingsOpen, open => {
  if (!open && bootSettled.value) refreshSaveName();
});

/* —— 设置抽屉直达指定子页：存档管理各入口统一打开抽屉存档子页 —— */
const settingsPage = ref<'root' | 'api' | 'model' | 'world' | 'save' | 'reading' | 'external' | 'adjudication' | 'about'>('root');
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
function openSettingsApi() {
  // 当前接口不可用但还有已配置的模型时，仍可直接切换。
  settingsPage.value = isApiConfigured(activeApi()) || getApis().items.some(isApiConfigured) ? 'model' : 'api';
  settingsOpen.value = true;
}
function openSettingsSave() {
  settingsPage.value = 'save';
  settingsOpen.value = true;
}
function openSettingsAt(page: 'root' | 'world' | 'about' | 'api' | 'model' = 'root') {
  settingsPage.value = page;
  settingsOpen.value = true;
}
function closeSettings() {
  settingsOpen.value = false;
  settingsPage.value = 'root';
  // 设置常从抽屉打开，原焦点是已关闭抽屉里的按钮，还回去等于落空；
  // 叙事页可见时焦点回输入框（绽原场景：Esc 关完回原输入框）。
  nextTick(() => { if (storyVisible() && inputEl.value?.offsetParent && window.matchMedia('(hover:hover) and (pointer:fine)').matches) inputEl.value.focus({preventScroll:true}); });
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
const localMedia = createLocalMediaPool(() => !!speakingId.value || !!window.speechSynthesis?.speaking);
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

// While reading old scenes, label the passage on screen rather than the
// latest event. The composer and the drawer still concern the present.
const sceneOrder=computed(()=>sceneNumbers(state.value))
const currentPeriod=computed(()=>state.value.timeline
  ? '第 '+state.value.timeline.iteration+(state.value.mechanism==='time-loop'?' 轮':' 界') : '')
const readingIndex=computed(()=>{
  if (!showJump.value) return
  const pos = readingGroup.value
  if (pos===undefined) return
  const g=groups[pos]
  return g?.assistantIndex ?? (g?.userIndex!==undefined ? g.userIndex+1 : undefined)
})
const recalledHeading=computed(()=>{
  const index=readingIndex.value
  if (index===undefined) return
  const scene=sceneOrder.value.get(index)
  if (!scene || scene===sceneOrder.value.size) return
  const period=roundLabel(returnMoments.value,index,state.value.mechanism==='time-loop'?'轮':'界') || currentPeriod.value
  return {title:[period,'第 '+scene+' 幕'].filter(Boolean).join(' · '),earlier:!!period && period!==currentPeriod.value}
})
function dismissScrollTools() {
  const feed = storyFeed.value
  if (ctxOpen.value && (contextOwner === 'hover' || !feed || Math.abs(feed.scrollTop-pressScrollTop) > 5)) closeCtxMenu()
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
  forwardWheel(e.deltaY * unit);
}
// 只在挂载时判断：旧消息已有 userIndex；本次回执补齐索引时不能把动画换回去重播。
const vLocalEcho = {
  beforeMount(el: HTMLElement, { value }: { value: boolean }) {
    if (value) el.classList.add('local-echo');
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
let chatReply: ChatReply | undefined;
function resetChatReply(group:Group) {
  curParser = null;
  group.blocks = [];
  chatReply = new ChatReply(group.blocks, () => ++thinkSeq);
}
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
    if (curGroup && runningTurn?.candidate.chat) {
      chatReply?.push(t);
      if (curGroup.blocks.some(block => block.type === 'prose' || block.type === 'widget')) noteTurnFeedback(curGroup, 'visible');
      return;
    }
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
    // 交互组件生命周期：出错不重填——先快照本组交互块已填的值，重建后再放回去（只清 AI 生成块，不清表单）。
    const drafts = snapshotInteractiveDrafts(curGroup.blocks);
    curGroup.draftKeep = drafts.length ? drafts : undefined;
    if (reason === 'tool-round' && readOnlyToolRound && curParser instanceof GenuiMessageStream &&
        !runningTurn.retry && !runningTurn.turn.lifeRequest && !runningTurn.turn.create &&
        !runningTurn.turn.options.explicitRecovery && !runningTurn.turn.options.silent)
      retainToolReading(curGroup,curParser.compositions);
    else toolReading.delete(curGroup);
    curParser?.rollbackTx();
    if (runningTurn.candidate.chat) resetChatReply(curGroup);
    else if (curGroup.meta) { curParser = null; metaPreview = undefined; curGroup.blocks = []; }
    else setTurnParser(runningTurn.candidate, curGroup, isE13Ablation(runningTurn.turn.options.ablation ?? ABLATION_DEFAULT));
    restoreInteractiveDrafts(curGroup.blocks, drafts);
    if (toolReading.has(curGroup)) publishCompositions(curGroup,[]);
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
    const noWorldWrites = !!candidate.chat || turn.options.turnKind === 'meta';
    pendingLine.value = null;
    // A creation submission and its opening are one atomic transition. A
    // streamed fragment may remain readable, but cannot publish phase=life or
    // the provisional protagonist registrations before the opening completes.
    if (!complete && !noWorldWrites && !turn.create) raw = withoutIncompleteEdits(raw);
    const partial = !turn.create && !complete && !!raw.trim() && (!!curParser || noWorldWrites);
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
    if (candidate.chat) {
      chatReply?.finish();
      chatReply = undefined;
    } else if (noWorldWrites) {
      const block = turn.group.blocks.find(b => b.type === 'prose');
      if (block) block.text = readOnlyReplyText(raw);
      metaPreview = undefined;
    }
    if (noWorldWrites && (complete || partial)) {
      if (partial) { candidate.messages.push(stampNewMessage(candidate, { role: 'assistant', content: raw, silent: true, ...(candidate.chat ? {} : {turnKind:'meta' as const}) })); assistantIndex = candidate.messages.length - 1; }
      parsedBlocks = turn.group.blocks;
      runSaveGate('meta');
      try { result = turn.lifeRequest && !settleLifeResponse(candidate,turn.lifeRequest,partial) ? 'conflict' : await saveTurnCandidate(turn.head, state.value, candidate); } catch { result = 'failed'; }
    }
    if (partial && !noWorldWrites) {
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
    if (!noWorldWrites && complete && assistantIndex !== undefined && curParser) {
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
    if (!candidate.chat && (complete || audit?.toolDenials?.length)) auditDirectorTurn({ turnId: attempt.attemptId, raw, blocks: parsedBlocks, audit,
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
      if (!noWorldWrites && complete && assistantIndex !== undefined && expressionDiagnostics !== undefined) {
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
      if (complete && !partial) {
        publishSeed(turn,candidate,assistantIndex);
        publishNatureAudit(turn,candidate,assistantIndex);
      }
      if(turn.userGroup && assistantIndex!==undefined)turn.userGroup.userIndex=assistantIndex-1
      const owner=activeSlot()
      if (curParser instanceof GenuiMessageStream && complete && !partial && !turn.create && !noWorldWrites && assistantIndex !== undefined &&
          owner?.id === turn.head.slot?.id && runningTurn === running && candidate.phase === 'life' && !candidate.ended) {
        const receipts = candidate.messages[assistantIndex]?.compositions;
        const carried = curParser.finishLocalEdits(index => receipts?.[index+retainedCount]?.validated === true);
        if (!carried) notify('面板内容有变化，请核对刚才的选择。');
      }
      if(!candidate.chat && owner && !partial && candidate.phase==='life'){
        if(previous.messages.length)void checkpoint(owner.id,toRaw(previous))
        void checkpoint(owner.id,toRaw(candidate))
      }
      if (partial && running.error) turn.group.blocks.push({ id: ++thinkSeq, type: 'error', text: savedFragmentNotice(running.error) });
      if (partial) releaseStoppedText(attempt.attemptId);
      if (turn.lifeRequest) clearLifeResponsePreview(turn.head.slot.id, turn.lifeRequest.id);
      noteSaved?.();
      if (turnAudit && runningTurn === running && !noWorldWrites && complete && !partial && !turn.create &&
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
  if (state.value.phase === 'character') return;
  // Sandboxed widgets suggest text, never advance creation, write a decision,
  // or queue a send that might run after the player switched scenes.
  if (block?.type === 'widget') {
    if (!choiceActive(group) || engine.streaming || !text.trim() || text.length > 2000) return;
    send(text, {fromWidget:true});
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
const continueInComposer = computed(() => !state.value.chat && noChoiceFallbackVisible.value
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

const seedPlans = new WeakMap<PendingTurn, NonNullable<ReturnType<typeof prepareSeed>>>();
let seedScope = new AbortController();
function stopSeeds() { seedScope.abort(); seedScope = new AbortController(); }
watch(()=>[creationSlotId.value,activeSlot()?.branchId].join('/'), stopSeeds, {flush:'sync'});
onBeforeUnmount(stopSeeds);
function publishNatureAudit(turn:PendingTurn,candidate:GameState,index?:number) {
  if (candidate.chat || candidate.phase!=='life' || index===undefined || activeSlot()?.id!==turn.head.slot?.id) return;
  const inner = typeof candidate.character?.['内在性格']==='string' ? candidate.character['内在性格'].trim() : '';
  const outer = typeof candidate.character?.['外在性格']==='string' ? candidate.character['外在性格'].trim() : '';
  const voice = typeof candidate.character?.['声口']==='string' ? candidate.character['声口'].trim() : '';
  if (!inner && !outer && !voice) return;
  const priorRep = typeof candidate.character?.['风评']==='string' ? candidate.character['风评'].trim() : '';
  const prose = candidate.messages[index]?.content ?? '';
  const slotId = turn.head.slot?.id;
  const scope = seedScope;
  const task = new AbortController();
  const cancel = () => task.abort();
  scope.signal.addEventListener('abort', cancel, {once:true});
  const timeout = setTimeout(()=>task.abort(new DOMException('timeout','TimeoutError')),30000);
  void runHelperNatureAudit({
    inner, outer, voice, priorReputation: priorRep,
    playerAction: turn.text, prose, signal: task.signal,
  }).then(res => {
    if (!res || scope.signal.aborted || activeSlot()?.id!==slotId) return;
    const cur = state.value;
    if (cur.phase!=='life' || cur.ended) return;
    let changed = false;
    if (res.drift && res.nudge) {
      cur.natureAudit = { nudge: res.nudge, turn: index };
      changed = true;
    } else if (cur.natureAudit?.nudge) {
      delete cur.natureAudit;
      changed = true;
    }
    if (res.reputation && res.reputation !== priorRep) {
      cur.character['风评'] = res.reputation;
      changed = true;
    }
    if (changed && slotId) void checkpoint(slotId, toRaw(cur));
  }).catch(()=>{ /* 巡检属后台增强，静默忽略 */ })
    .finally(()=>{ clearTimeout(timeout); scope.signal.removeEventListener('abort',cancel); });
}

async function drawImageAt(index:number) {
  closeCtxMenu();
  if (index<0 || index>=state.value.messages.length) return;
  const scope = seedScope;
  const task = new AbortController();
  const cancel = () => task.abort();
  scope.signal.addEventListener('abort', cancel, {once:true});
  const timeout = setTimeout(()=>task.abort(new DOMException('timeout','TimeoutError')),150000);
  try {
    const res = await requestManualSeedImage(state.value, index, ()=>state.value, task.signal);
    if (scope.signal.aborted) return;
    if (res==='already') notify('这一幕已经生成或正在生成配图。');
    else if (res==='unavailable') notify('未配置生图模型，请先在设置 → 接口 → 生图模型 中配置。');
    else if (res==='failed') notify('配图未生成，请检查生图接口或稍后重试。');
    else notify('配图已生成，点击顶部种子圆即可查看。');
  } catch {
    if (!scope.signal.aborted) notify('配图生成失败，请稍后重试。');
  } finally {
    clearTimeout(timeout);
    scope.signal.removeEventListener('abort', cancel);
  }
}

function publishSeed(turn:PendingTurn,candidate:GameState,index?:number) {
  const job = seedPlans.get(turn);
  seedPlans.delete(turn);
  if (!job || index===undefined || activeSlot()?.id!==turn.head.slot?.id) return;
  const scope = seedScope;
  const task = new AbortController();
  const cancel = () => task.abort();
  scope.signal.addEventListener('abort', cancel, {once:true});
  const timeout = setTimeout(()=>task.abort(new DOMException('timeout','TimeoutError')),150000);
  void job(candidate,index,()=>state.value,task.signal)
    .catch(()=>{ if(!scope.signal.aborted) console.warn('Seed task failed after story commit'); })
    .finally(()=>{clearTimeout(timeout); scope.signal.removeEventListener('abort',cancel);});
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
    if (candidateGenre === 'xianxia' && valid.answers.出身) delete candidate.identityDraw;
    if (hostAuthorized && candidateGenre !== 'xianxia') {
      const { execTool, identityDraw } = await import('./core/tools');
      if (!turnHeadMatches(turn.head, state.value)) throw new Error('存档已变化，本轮未开始。');
      if (!candidate.openingDraws?.length) execTool(candidate, 'opening_draw', {});
      if (!candidate.identityDraw) identityDraw(candidate);
    }
    delete candidate.storyStart;
    candidate.phase = 'life';
    candidate.step = STEPS.length;
    // v1.3.114：身份是程序随机抽的，创角提交时先核抽到的身份与性别打不打架（性别为准、按性别重抽），再注册。
    // v1.3.133：身份只跟世界走，玩法不给身份——池子按世界查。
    const pool = getIdentityPool(genre.value.id);
    const drawnValue = candidate.identityDraw || (candidateGenre === 'xianxia' ? undefined : state.value.identityDraw);
    const drawn: DrawnIdentity | null = pool && drawnValue ? { field: pool.field, value: drawnValue } : null;
    const checked = validateCreationAnswers(turn.create.answers, genre.value, drawn);
    turn.create.answers = checked.answers;
    candidate.character = { ...candidate.character, ...checked.answers };
    if (checked.identity) {
      candidate.identityDraw = checked.identity.value;
      candidate.character[checked.identity.field] = checked.identity.value;
    }
    seedXianxiaEconomy(candidate);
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
  seedPlans.delete(turn);
  if (candidate.phase==='life' && !candidate.chat && turn.options.turnKind==='story' && !turn.options.silent && !turn.options.explicitRecovery) {
    const job = prepareSeed();
    if (job) seedPlans.set(turn,job);
  }
  runningTurn = { turn, candidate, retry };
  curGroup = turn.group;
  if (candidate.chat) {
    resetChatReply(curGroup);
    const completion = retry ? engine.retry(candidate,turn.text,turn.options) : engine.send(candidate,turn.text,turn.options);
    if (!completion) throw new Error('消息未发送，请重试。');
    await completion;
    return;
  }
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
  const sendOptions = seedPlans.has(turn) || panelContinuation || firstChapter || publicHistoryReadback || publishReadOnlyToolWorks
    ? {...turn.options,seedGuide:seedPlans.has(turn)?seedGuide:undefined,...panelContinuation,...firstChapter,...(publicHistoryReadback ? {publicHistoryReadback} : {}),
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
    if (!partial) publishSeed(turn,candidate,assistantIndex);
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
  if (privateQuote.value)
    return '（我想起此前循环的片段，只在心里，没有说出口：「' + quote.excerpt + '」）\n\n' + text.trim();
  const groupRef = quote.blockIndex !== undefined ? `第${quote.messageIndex + 1}条消息的第${quote.blockIndex + 1}段` : `第${quote.messageIndex + 1}条消息`;
  return `（引用${groupRef}：「${quote.excerpt}」）\n\n${text.trim()}`;
}
function send(text: string, { reviseChoice, fromComposer, fromWidget, ...opts }: TurnOptions & { reviseChoice?: boolean; fromComposer?: boolean; fromWidget?: boolean } = {}, create?: PendingTurn['create'], lifeRequest?: LifeRequestRef) {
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
  const independent = fromWidget || lifeRequest || continuation || opts.choice || reviseChoice || create;
  if (!independent && draftQuote.value) {
    const current=quoteForMessages(draftQuote.value,state.value.messages);
    if (!current) { notify('引用的原文已更改。请移除或重新引用，文字已保留。'); return false; }
    draftQuote.value=current;
  }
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
  const options: TurnOptions = state.value.chat ? {
    ...opts, turnKind:'story', images:imgs, logicalId:Symbol(), slotId:slot0.id,
  } : withPromptShrinkSupply(withMindHostSupply({
    // 行动/选项/创角提交是剧情轮，文本以「场外」开头也不许误判场外消费掉。
    ...opts, turnKind: opts.turnKind ?? (lifeRequest || opts.choice || create ? 'story' : classifyTurnInput(text)), images: imgs, choice: opts.choice ? JSON.parse(JSON.stringify(opts.choice)) : undefined,
    logicalId: Symbol(), slotId: slot0.id,
    ...(ablation ? { ablation } : {}),
  }, state.value, { modelId: narrativeApi.value?.model, worldClock: mindClockSnapshot() }));
  const userGroup = opts.silent ? undefined : ensureGroup(state.value.chat ? t : protocolDisplayText(t), imgs, lifeRequest);
  const group = ensureGroup();
  if (!create && (userGroup || (opts.silent && text === '继续'))) void beginResponse(userGroup?.id ?? group.id);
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
  pendingImages.value = [];
  return true;
}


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
  // activeSlot() is not reactive; hydrate both parts after bootSaves or a
  // switch, while the slot and its restored messages are known to match.
  draftBase = readDraft(slotId);
  draftQuote.value = quoteForMessages(readDraftQuote(slotId),state.value.messages);
  input.value = draftBase;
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
    inputEl.value?.focus({preventScroll:true});
  });
}
function navigateHistory(delta: number) {
  const history = composerHistory.value;
  if (!history.length) return;
  const index = Math.max(-1, Math.min(history.length - 1, (historyPreview?.index ?? -1) + delta));
  const draft = currentDraft();
  historyPreview = index < 0 ? undefined : { index, draft, shown: history[index] };
  input.value = historyPreview?.shown ?? draft;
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
  if (quickOpening.value) { beginStory(input.value); return; }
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
    notify('已清空', { label: '撤销', run: undoClear });
  }
}

// 01 输入框运行时：撤销清空
function undoClear() {
  if (lastClearedInput.value) {
    editDraft(lastClearedInput.value);
    lastClearedInput.value = '';
    notify('已恢复');
  }
}

// 01 输入框运行时：展开编辑（长文本时出现，克制入口）
const writerPhase = computed(() => writingPhase({
  transport:transport.value, saving:turnSaving.value,
  preparing:!!preparingWrite.value, pending:!!turnCompletion.value
}))
const choicePresentation = computed(() => writing.value ? {
  label:writeLabel.value,editing:!!writing.value.editing,picked:!!writing.value.block.picked.length
} : undefined)
watch(activeTab, () => composer.value?.closeTools())
function closeExpandedEditor() {
  expandedEditorOpen.value = false;
  nextTick(() => inputEl.value?.focus({preventScroll:true}))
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
  refreshSaveName();
  const loaded = loadState();
  if (loaded) await restorePortableIdentity(loaded);
  state.value = loaded || newGameState();
  if (loaded && !lifeActionPending.value && recordEditAvailable()) {
    const source = state.value;
    const recovered = await recoverStoppedText(source);
    if (source !== state.value) return;
    if (recovered === 'failed') notifyFailure('未能确认上次停止时的保存结果，请刷新核对。');
    else if (recovered) state.value = recovered;
  }
  refreshMindClock();
  const interrupted = loadSuspendedTurn();
  screen.value = hasMainConversation(state.value) ? 'game' : 'home';
  rebuildFeed();
  applyColdLoad();
  // 阅读位置持久恢复（2026-12-12 验收第 4 步）：刷新后回到刚才读的地方，
  // 不是跳回前面。位置在滚动时持续落盘（见 onFeedScroll），这里开机恢复。
  // 聊天草稿恢复：槽位 watcher 的 getter 无响应式依赖（saves 是普通变量），
  // setup 时 immediate 跑在 bootSaves 之前恒为空，开机必须在这里显式读回，
  // 否则草稿存得下、刷新读不回（v1.3.138 复验第 2 处）。
  const bootDraftSlot = activeSlot();
  if (bootDraftSlot) adoptSlotDraft(bootDraftSlot.id);
  if (screen.value === 'game' && bootDraftSlot) void openReadingPosition(bootDraftSlot.id);
  const launch=bootProps.launch
  if(screen.value==='home' && launch){
    // 轻首页交接的是原始草稿。只有显式发起的 chat 才能发送，不能拿故事前提回填。
    const draft = launch.draft ?? (launch.action === 'browse' ? '' : launch.query);
    if (draft && !input.value && bootDraftSlot && !savesCorrupt.value) {
      editDraft(draft);
      flushDraft();
    }
    if (launch.action==='chat' && launch.query) {
      if (input.value.trim() === launch.query) pendingStoryStart = () => startChat(launch.query!);
      else notify('当前存档的草稿已变化，未自动发送。');
    }
    else if (launch.action==='browse') browse(launch.id,launch.pickOnly,launch.mode,launch.query)
    else if(launch.action==='model') openSettingsApi()
    else if(launch.action==='saves') openSettingsSave()
    else if(launch.action==='settings') openSettingsAt()
  }
  // P1-1：挂起轮恢复必须在异步 boot 完成、state 与当前槽都就位之后判定。
  // 旧代码放在 onMounted 里同步判 state.messages.length，此刻 bootSaves 还没回来，恒为 0，恢复永不触发。
  const slot = activeSlot();
  if (slot && !lifeActionPending.value) {
    const record = interrupted;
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
        if (activeSlot() === slot) inputEl.value?.focus({preventScroll:true});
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
    if (state.value.chat) {
      if (m.role === 'assistant') {
        const g = ensureGroup();
        g.assistantIndex = i;
        g.blocks = chatBlocks(m.content, () => ++thinkSeq);
      } else if (!m.silent) {
        const g = ensureGroup(m.content,[...msgImgs(m)]);
        g.userIndex = i;
      }
      continue;
    }
    if (m.role === 'user' && !m.silent) {
      let text = m.content;
      const parsed = safeParse<any>(m.content);
      if (parsed && typeof parsed === 'object' && parsed.玩家输入) text = parsed.玩家输入;
      if (text === '（见图）') text = '';
      const imgs = [...msgImgs(m)];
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
  resetViewport();
  resetPages();
}

/* —— 应用内确认弹层（已抽离至 src/wanshi/shell/useShellConfirm.ts）—— */
const { confirmDlg, askConfirm, closeConfirmDialog, onConfirmDialog } = useShellConfirm();

// The empty composer doesn't allocate a slot. Plain chat never runs the genre
// classifier, draws a character, or calls the opening-turn model.
function startChat(text:string) {
  const line = text.trim();
  if (!line || line.length > COMPOSER_TEXT_LIMIT || screen.value !== 'home' || !canLeaveConversation()) return;
  if (!isApiConfigured(activeApi())) { openSettingsApi(); return; }
  void prepareModel();
  void doStartNew(null,undefined,activeSlot()?.id,state.value,line);
}

function startNew(picked?: GenreId, mechanism?: MechanismId, line = '', path?:'quick') {
  if (!bootSettled.value) { notify('正在恢复存档，请稍等一下再开始。'); return; }
  if (hasMainConversation(state.value)) { openSettingsSave(); return; }
  if (!picked) { browse(); return; }
  genrePickerOpen.value = false;
  if (recordEditBusy.value || transport.value !== 'idle' || engine.streaming || turnCompletion.value) { notify('当前轮尚未结束，请先停止或等本轮保存完成。'); return; }
  void doStartNew(picked, mechanism, activeSlot()?.id, state.value, line, path);
}
async function doStartNew(picked: GenreId | null, mechanism: MechanismId | undefined, slotId: string | undefined, source: GameState, line:string, path?:'quick') {
  // Starting from an empty composer must never replace or fork an existing save.
  if (hasMainConversation(source) || hasMainConversation(activeSlot()?.state)) { openSettingsSave(); return; }
  if (lifeActionPending.value) { notifyFailure('当前存档有待核对行动，请先核对或切换至其他存档。'); return; }
  if (recordEditBusy.value || transport.value !== 'idle' || engine.streaming || turnCompletion.value) return;
  if (activeSlot()?.id !== slotId || state.value !== source) { notifyFailure('存档已变化，请重新确认。'); return; }
  if (!slotId) { notifyFailure('没有可写存档，请先建立存档。'); return; }
  const head = captureTurnHead(source);
  if (!head) { notifyFailure('无法保存当前开局，请先备份并重新载入。'); return; }
  const draftKey = creationDraftKey(creationSlotId.value, genre.value.id, source.mechanism);
  const next = picked === null ? newChatState() : newGameState(picked, mechanism);
  if (picked !== null) {
    const label = getGenreMeta(picked).label;
    next.storyStart = prepareOpening(label, mechanism && MECHANISMS[mechanism].label, line, true);
  }
  next.updatedAt = new Date().toISOString();
  const isCurrent = () => recordEditAlive && activeSlot()?.id === slotId && state.value === source && transport.value === 'idle' && !turnCompletion.value;
  flushDraft();
  const openingDraft = currentDraft();
  if (draftSlotId !== slotId || readDraft(slotId) !== openingDraft) {
    notify('草稿已变化，请核对后再开始。'); return;
  }
  recordEditBusy.value = true;
  // hostFillToken++ removed
  try {
    const result = await replaceWorldConfirmed(head, source, next, isCurrent);
    if (result !== 'saved') { notifyFailure(getSaveWriteBlockReason() ?? '无法保存当前开局，当前存档未被本操作覆盖。'); return; }
    invalidateTurn();
    creationGuard.reset();
    creationSubmitting.value = false;
    creationDraftValues.value={}; creationDraftContext=undefined;
    clearCreationDraft(draftKey);
    clearCreationDraft(draftKey + ':manual');
    clearIdentity(draftKey + ':manual:identity');
    closeManualCreation();
    mindClockCache.clear();
    state.value = next;
    if (!transferOpeningDraft(slotId, activeSlot()?.id ?? '', openingDraft)) {
      notify('开局草稿未完整迁移，请在刷新前核对并保留文字。');
    }
    adoptSlotDraft(activeSlot()?.id ?? '');
    seedIntentLedger();
    resetK3();
    groups.length = 0;
    resetViewport();
    resetPages();
    if (picked && screen.value === 'home') window.dispatchEvent(new CustomEvent('zz:first-breath', { detail: picked }));
    screen.value = 'game';
    activeTab.value = 'story';
    refreshSaveName();
    void purgeSlotColdSegments(slotId);
  } finally { recordEditBusy.value = false; }
  // 新世界事务可能替换槽 ID。只允许在提交后的同一个槽启动一次。
  const committedSlot = activeSlot()?.id;
  await nextTick();
  if (!committedSlot || toRaw(state.value) !== next || activeSlot()?.id !== committedSlot) return;
  if (next.chat) {
    editDraft(line);
    if (storyVisible()) submitComposer();
  } else if (path==='quick' && storyVisible() && isApiConfigured(activeApi())) beginStory();
}

function canLeaveConversation() {
  return bootSettled.value && !recordEditBusy.value && !turnCompletion.value && !engine.streaming
    && transport.value==='idle' && !lifeActionPending.value && !pendingLeave.value && !msgBusy.value && !preparingWrite.value;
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
    clearIdentity(draftKey + ':manual:identity');
    turnCompletion.value = undefined;
    creationSubmitting.value = false;
    creationGuard.reset();
    mindClockCache.clear();
    state.value = fresh;
    adoptSlotDraft(activeSlot()?.id ?? '');
    seedIntentLedger();
    resetK3();
    groups.length = 0;
    resetPages();
    resetComposerIntent();
    screen.value = 'home';
    refreshSaveName();
    notify('存档已清空');
    // Old identity only, after commit. Never touch the newly published world.
    void purgeSlotColdSegments(slotId);
  } finally { recordEditBusy.value = false; }
}

async function returnToParent() {
  if (recordEditBusy.value || turnCompletion.value || transport.value!=='idle' ||
      lifeActionPending.value || pendingLeave.value || retryTurn.value || msgBusy.value) {
    notify('请先处理当前故事中未完成的操作。'); return;
  }
  const id=state.value.messageOrigin?.parent
  const parent=id && getSaves().slots.find(s=>s.id===id && s.id!==activeSlot()?.id)
  if (!parent || !parent.state?.messages.length) { notify('这条分支的原故事已不在本机。'); return }
  await pickConversation(parent.id)
}
// The rail may close or resize during storage I/O. Own the lock and the
// continuation here, not on the short-lived navigation dialog.
async function pickConversation(id:string|null) {
  if (!canLeaveConversation()) { notify('当前操作尚未结束，暂不能切换存档。'); return }
  const saves=getSaves()
  const target=id===null ? undefined : saves.slots.find(s=>s.id===id)
  if (id!==null && (!target || id===saves.activeId)) { notify('存档列表已变化，请重新选择。'); return }
  recordEditBusy.value=true
  try {
    const result=target ? await switchSlotSafe(state.value,target) : await createSlotSafe('存档'+(saves.slots.length+1))
    if (result.ok) onSavesLoad()
    else notify(result.error || '未能打开存档。')
  } catch { notify('保存未完成，请检查本机存储。') }
  finally {recordEditBusy.value=false}
}
function resetComposerIntent() {
  pendingPremise.value = '';
  pbCatalogFocus.value = undefined;
}
function onSavesLoad() {
  closeCtxMenu();stopMessageSpeech()
  resetComposerIntent();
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
  screen.value = hasMainConversation(loaded) ? 'game' : 'home';
  refreshSaveName();

  // 2b：载入后恢复新存档的位置与聊天草稿（槽位 watcher 不会因切槽重跑，显式读回）
  const newSlot = activeSlot();
  if (newSlot) adoptSlotDraft(newSlot.id); else adoptSlotDraft('');
  if (newSlot && loaded?.messages.length && screen.value === 'game') void openReadingPosition(newSlot.id);
}

onBeforeUnmount(() => {
  onFeedTouchEnd();
  window.removeEventListener('resize', closeCtxMenu);
  window.visualViewport?.removeEventListener('resize', closeCtxMenu);
  window.visualViewport?.removeEventListener('scroll', closeCtxMenu);
  unbindVisibilityPause?.();
});

let unbindVisibilityPause: (() => void) | null = null;

onMounted(() => {
  void boot().then(() => {
    bootSettled.value = true;
    const begin = pendingStoryStart;
    pendingStoryStart = undefined;
    begin?.();
  }).catch(error => { console.error('[boot] 启动恢复失败', error); notifyFailure('启动恢复未完成。存档未被覆盖，请刷新重试。'); }).finally(() => { bootSettled.value = true; });
  scheduleChunkPrefetch();
  // v1.3.82：切后台自动暂停、切回来自动续（只续切后台造成的暂停）。
  unbindVisibilityPause = bindVisibilityAutoPause(engine);
  // v1.3.95 第 15 项：刷新/关页时挂起正在跑的轮（先落盘再取消，不发终结事件）；
  // 启动时只有通过检查的旧轮才提示手动重发。
  window.addEventListener('pagehide', onPageHideSuspend);
  document.addEventListener('visibilitychange', onVisibilityPersist);
  window.addEventListener('resize', closeCtxMenu);
  window.visualViewport?.addEventListener('resize', closeCtxMenu);
  window.visualViewport?.addEventListener('scroll', closeCtxMenu);
});
// v1.3.95 第 15 项：卸载时撤掉挂起监听。
onBeforeUnmount(() => { window.removeEventListener('pagehide', onPageHideSuspend); document.removeEventListener('visibilitychange', onVisibilityPersist); });

function flushReadingOnHide() {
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
  stopSeeds();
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
  <div class="app" data-wanshi="vue3" @click.capture="unlockSound" @keydown.capture="unlockSound" @pointerup.capture="unlockSound" @click="dismissByClick">
    <template v-if="screen === 'home'">
      <div v-if="savesCorrupt" class="gate-corrupt-notice" role="alert">{{ savesNewer ? '这份存档是更新版本写的，当前版本读不了，已停止写入以免覆盖。先升级应用再打开。' : '存档读不出来，已停止写入。去设置里下载原始备份，或放弃后重新开始。' }}</div>
      <ChatStart :key="creationSlotId" :enter-pref="enterPref" :inert="settingsOpen" :save-name="conversationTitle" :model="narrativeApi?.model" :model-value="input" @update:model-value="editDraft"
        :busy="recordEditBusy || !bootSettled" :blocked="settingsOpen || genrePickerOpen" :scene-allowed="bootSettled"
        :compact="sidebarCollapsed" @toggle-rail="toggleSidebar"
        @model="openSettingsApi" @chat="startChat" @browse="browse" @saves="openSettingsSave" @settings="openSettingsAt()">
        <template #shelf="{close,picking}">
          <SavePicker v-if="picking" embedded :state="state" :streaming="!canLeaveConversation()"
            @choose="id => { close(); pickConversation(id) }" @manage="close(); openSettingsSave()"/>
        </template>
      </ChatStart>
    </template>

    <BookFrame v-else :inert="settingsOpen" :chat="state.chat" :page="activeTab" :label="conversationTitle" :compact="sidebarCollapsed"
      :save-name="conversationTitle" :save-caption="state.chat ? undefined : [genre.label, state.mechanism && MECHANISMS[state.mechanism]?.label].filter(Boolean).join(' · ')"
      :model="narrativeApi?.model" :readable="!!reader.chapters.length" :notes="worldView==='notes'"
      :immersive="activeTab === 'reader' && readerImmersive" :blocked="settingsOpen || drawerOpen"
      @select="selectPage" @preload="prefetchChunk" @toggle-rail="toggleSidebar"
      @model="openSettingsApi" @saves="openSettingsSave" @settings="openSettingsAt('root')">
      <template #shelf="{close,picking}">
        <SavePicker v-if="picking" embedded :state="state" :streaming="!canLeaveConversation()"
          @choose="id => { close(); pickConversation(id) }" @manage="close(); openSettingsSave()"/>
        <ChatIndex v-else-if="state.chat" :state="state" compact :current="activeTab==='tujian'"
          @catalog="close(); activeTab='tujian'"/>
        <StoryShelf v-else :state="state" :name="roleName" :page="activeTab" :notes="worldView==='notes'"
          @role="close(); showWorld('now')" @memory="close(); showWorld('notes')"
          @catalog="close(); openCatalogEntry()"/>
      </template>
      <template #default="{openMenu,showMenu,mobile}">
      <StorySurface ref="storySurface" v-show="activeTab === 'story'" :key="creationSlotId"
        :title="conversationTitle" :chat="state.chat" :model="narrativeApi?.model" @model="openSettingsApi" :menu-open="drawerOpen" :earlier="storyPage.start"
        :show-menu="showMenu" :mobile="mobile" @list="openMenu"
        @earlier="turnLeaf(false)"
        @scroll.passive="dismissScrollTools" @contextmenu="onFeedContext" @touchstart.passive="onFeedTouchStart"
        @touchend.passive="onFeedTouchEnd" @touchmove.passive="onFeedTouchMove" @touchcancel.passive="onFeedTouchEnd">
        <template #actions>
          <button v-if="state.phase === 'life' && !state.chat" type="button" class="top-icon"
            :aria-expanded="sideDeskOpen" :aria-label="sideDeskOpen ? '返回故事' : '侧边讨论'" :title="sideDeskOpen ? '返回故事' : '侧边讨论'"
            @click="sideDeskOpen = !sideDeskOpen">
            <CloseIcon v-if="sideDeskOpen" />
            <PanelRightIcon v-else style="transform: scaleX(-1)" />
          </button>
        </template>
        <template #side>
          <SideDeskPanel v-if="state.phase === 'life' && !state.chat" :state="state" :open="sideDeskOpen" @close="sideDeskOpen = false" />
        </template>
        <template #overlay>
          <SeedAperture v-if="state.phase === 'life' && !state.chat" :state="state" :streaming="engine.streaming"
            @send="(t: string) => { if (!engine.streaming && t.trim() && t.length <= 2000) send(t, { fromWidget: true }) }" />
        </template>
        <template #latest>
          <button v-if="!state.chat && showJump" type="button" class="ed-icon ed-jump"
            :aria-label="recalledHeading?.earlier ? '回到'+currentPeriod : '回到底部'"
            :title="recalledHeading?.earlier ? '回到'+currentPeriod : '回到底部'"
            @click="jumpToBottom()"><ArrowDownToLine aria-hidden="true"/></button>
        </template>
        <template #drawer>
        <div v-if="!state.chat && screen === 'game'" ref="drawerLayer" class="story-drawer-layer" :class="{ open: drawerOpen }" :aria-hidden="!drawerOpen" :inert="!drawerOpen"
          @pointerdown="drawerPointerDown" @pointermove="drawerPointerMove" @pointerup="drawerPointerEnd" @pointercancel="drawerPointerEnd">
          <div ref="drawerShadeEl" class="story-drawer-shade" @click="closeDrawer()"></div>
          <aside ref="drawerEl" class="story-drawer" aria-label="时间线索">
            <div class="story-drawer-page">
              <div class="story-drawer-header">
                <b>时间线索</b>
                <button ref="drawerClose" type="button" aria-label="关闭时间线索" @click="closeDrawer()"><X/></button>
              </div>
              <div class="story-drawer-scroll">
                <TimeImprint v-if="drawerOpen && dialRequest" :state="state" :focus="dialRequest"
                  @quote="(i,line) => drawerAction(() => quoteMemory(i,line))"/>
              </div>
            </div>
          </aside>
        </div>
        </template>
        <template #default>
          <section v-if="quickOpening && !groups.length" class="first-line" :class="{ 'direct-start':quickOpening.direct }">
            <p>{{ quickOpening.line }}</p>
            <form v-if="mortalOpening" class="identity-opening mortal-opening" aria-label="仙侠人物" @submit.prevent="!isComposing && beginStory(input)">
              <div class="mortal-pair">
                <label>姓名<input name="姓名" v-model="identity.姓名" placeholder="随机" maxlength="40" autocomplete="off"
                  :disabled="!manualEligible" @input="rememberIdentity" @focus="($event.target as HTMLInputElement).select()"></label>
                <label>年龄<input name="年龄" v-model="identity.年龄" inputmode="numeric" placeholder="随机" maxlength="8"
                  :disabled="!manualEligible" @input="rememberIdentity"></label>
              </div>
              <div class="mortal-pair">
                <label>性别<select name="性别" v-model="identity.性别" :disabled="!manualEligible" @change="rememberIdentity">
                  <option value="">随机</option><option>男</option><option>女</option>
                </select></label>
                <label>灵根<select name="灵根" v-model="identity.灵根" :disabled="!manualEligible" @change="rememberIdentity">
                  <option value="">随机</option><option v-for="root in spiritRoots" :key="root">{{root}}</option>
                </select></label>
              </div>
              <label>出身<input name="出身" v-model="identity.出身" maxlength="200" autocomplete="off" placeholder="留空随机，或写一句家世"
                :disabled="!manualEligible" @input="rememberIdentity"></label>
              <div class="mortal-pair">
                <label>内在性格<select name="内在性格" v-model="identity.内在性格" :disabled="!manualEligible" @change="rememberIdentity">
                  <option value="">随机</option><option v-for="n in innerNatures" :key="n">{{n}}</option>
                </select></label>
                <label>外在性格<select name="外在性格" v-model="identity.外在性格" :disabled="!manualEligible" @change="rememberIdentity">
                  <option value="">随机</option><option v-for="n in outerNatures" :key="n">{{n}}</option>
                </select></label>
              </div>
              <small v-if="identityUnsaved" role="status">草稿暂存在当前页面，请勿刷新。</small>
              <button type="submit" :disabled="!manualEligible">{{ narrativeApi ? '入世' : '连接模型，开始故事 →' }}</button>
            </form>
            <form v-else-if="quickOpening.simple" class="identity-opening" @submit.prevent="!isComposing && beginStory(input)">
              <label>姓名<input v-model="identity.姓名" name="姓名" autocomplete="off" maxlength="40" required
                :disabled="!manualEligible" @input="rememberIdentity" @focus="($event.target as HTMLInputElement).select()"></label>
              <fieldset :disabled="!manualEligible"><legend>性别</legend>
                <label v-for="sex in ['男','女']" :key="sex"><input v-model="identity.性别" type="radio" name="性别"
                  :value="sex" @change="rememberIdentity" required><span>{{sex}}</span></label>
              </fieldset>
              <small v-if="identityUnsaved" role="status">草稿暂存在当前页面，请勿刷新。</small>
              <button type="submit" :disabled="!manualEligible || !identity.姓名.trim()">{{ narrativeApi ? '进入故事 →' : '连接模型，开始故事 →' }}</button>
            </form>
            <template v-else>
              <small><template v-if="!quickOpening.direct">{{ genre.label }}<template v-if="state.mechanism"> · {{ MECHANISMS[state.mechanism]?.label }}</template> · </template>{{ quickOpening.profile['姓名'] }} · {{ quickOpening.profile['性别'] }} · {{ quickOpening.profile['年龄'] }} 岁</small>
              <button v-if="manualEligible" type="button" @click="beginStory(input)">{{ narrativeApi ? '进入故事 →' : '连接模型，开始故事 →' }}</button>
              <span v-else role="status">故事正在展开…</span>
            </template>
          </section>
          <p v-if="creationLock?.status === 'submitted'" role="status">创角已提交。</p>
          <div v-else-if="!state.ended && creationLock?.status === 'uncertain'" role="status"><p>创角结果不确定，已暂停重复提交。请先核对人物与状态，再确认已生效或未生效；拿不准就先不要确认。</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin:4px 0"><button type="button" class="u-btn" :disabled="transport !== 'idle'" @click="askResolveCreationUncertain('confirmed-committed')">已核对：已生效</button><button type="button" class="u-btn" :disabled="transport !== 'idle'" @click="askResolveCreationUncertain('confirmed-not-committed')">已核对：未生效，释放重试</button></div></div>
          <template v-for="(g, offset) in storyRowsOnPage" :key="g.id">
            <div v-if="g.userText" v-local-echo="g.userIndex === undefined" class="message user-message" :class="{ 'has-stack': g.userImages.length, 'meta-message': g.meta, ...markClasses(g.userIndex) }" :data-group-id="g.id" :data-group-index="storyPage.start + offset">
              <span v-if="g.meta" class="meta-label">场外</span>

              <template v-for="action in [quotedAction(g.userEcho ?? g.userText)]">
                <details v-if="action.quote" class="ed-echo">
                  <summary><small>{{ action.private ? '回忆' : '引用' }}</small><span>{{action.preview}}</span><ChevronDown aria-hidden="true"/></summary>
                  <div>{{action.quote}}</div>
                </details>{{ action.text }}
              </template>
            </div>
            <div v-if="showReply(g)" @mouseenter="!state.chat && hoverMessage($event)" @mouseleave="leaveTools" class="assistant-group message" :class="{ 'has-final': g.blocks.some(b => b.type === 'form' && b.kind === 'finalize'), 'meta-message': g.meta, ...markClasses(g.assistantIndex), 'is-uncommitted': g.assistantIndex !== undefined && uncommittedMarks.some(m => m.messageIndex === g.assistantIndex) }" :data-group-id="g.id" :data-group-index="storyPage.start + offset">
              <span v-if="g.assistantIndex !== undefined && uncommittedMarks.some(m => m.messageIndex === g.assistantIndex)" class="uncommitted-mark">{{ uncommittedMarks.find(m => m.messageIndex === g.assistantIndex)?.label }}</span>
              <span v-if="g.meta" class="meta-label">场外</span>
              <StoryGallery v-if="replyImages(g)?.length" :images="replyImages(g)" />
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
                <div v-else-if="b && showStoryBlock(b)" :data-block-id="b.id">
                <ChatText v-if="state.chat && b.type === 'prose'" :text="b.text"/>
                <BlockRenderer v-else :block="liveBlock(b)" :state="state" :prose-tujian="proseTujian" :streaming="b === streamingProse && transport !== 'idle'"
                  :defer-write="deferModelWrite"
                  :choice-active="(b.type === 'choices' || b.type === 'widget') && choiceActive(g)"
                  :compatibility-draft="compatibilityDraftActive(g, b)"
                  @compatibility-draft="option => recoverCompatibilityDraft(g, b, option)"
                  :choice-writer="b.type === 'choices' ? choiceWriter : undefined"
                  :assistant-index="g.assistantIndex"
                  :group-blocks="g.blocks"
                  :can-revise="transport === 'idle' && !state.ended"
                  @clock="time => inspectClock(time,g.assistantIndex)"
                  @quote="line => g.assistantIndex != null && quoteMemory(g.assistantIndex,line)"
                  @send="(text, block) => onBlockSend(text, block, g)"
                  @choice="(text, submission, block) => submitChoice(g, text, submission, block)"
                  @revise="(text, block) => onBlockRevise(text, block, g)"
                />
                </div>
              </template>
              <BlockRenderer v-if="pendingLine?.groupId === g.id && !streamingProse"
                :block="pendingLine.block" :state="state" streaming />
              <template v-if="!state.chat && !g.thinking && g.assistantIndex !== undefined && !g.blocks.some(b=>b.type==='widget')">
                <template v-for="spans in [intervalsIn(state.messages[g.assistantIndex])]">
                  <TimeCompare v-if="spans.length" :spans="spans" @quote="line => quoteMemory(g.assistantIndex!,line)"/>
                </template>
              </template>
              <button v-for="event in state.chat ? [] : milestonesFor(g)" :key="`story-milestone-${event.id}`" type="button" class="story-milestone" :aria-label="`回看剧情：${event.summary}`" @click="onMilestoneClick($event, event)">
                <span class="story-milestone-tag">里程碑</span><span>{{ event.summary }}</span><span class="story-milestone-link" aria-hidden="true">回看 ↗</span>
              </button>
              <button v-if="state.timeline && g.assistantIndex !== undefined && returnMoments.has(g.assistantIndex)" type="button" class="ed-return" @click="showWorld('notes')">
                <span>{{ state.mechanism === 'time-loop' ? '时间回返' : '新的世界' }} · 第 {{ returnMoments.get(g.assistantIndex) }} {{ state.mechanism === 'time-loop' ? '轮' : '界' }}</span>
                <small v-if="memoryCount && g.assistantIndex === state.timeline.boundary">{{ memoryCount }} 条记忆</small><ArrowRight/>
              </button>
              <template v-for="status in [statusFor(g)]" :key="'turn-status-' + g.id">
                <div v-if="status" class="generation-status block" role="status" :data-turn-status="status.code">
                  <div v-if="quickOpening && !g.blocks.length" class="ed-arrival">
                    <div><span v-if="quickOpening.simple">{{identity.姓名 || quickOpening.profile.姓名}} · {{identity.性别 || quickOpening.profile.性别}}</span><span v-else>{{quickOpening.profile.姓名}} · {{quickOpening.profile.性别}} · {{quickOpening.profile.年龄}} 岁</span>
                    <small>{{genre.label}}<template v-if="state.mechanism"> · {{MECHANISMS[state.mechanism]?.label}}</template></small></div>
                  </div>
                  <span class="ai-status"><span>{{ status.label }}</span><span v-if="status.moves" class="writing-wait" aria-hidden="true"><i></i><i></i><i></i></span></span>
                </div>
              </template>
              <p v-if="unappliedRevisionFor(g)" class="composition-notice" role="status" data-revision-status="not-applied">本轮有交互修改没有生效。</p>
              <p v-if="g.interrupted && g.withdrewPanel && choiceActive(g)" class="composition-notice" role="status">本次交互未提交。</p>
              <button v-if="g.interrupted && choiceActive(g)" type="button" class="u-btn" @click="showContinue(g)">继续生成</button>
              <button v-if="saveRetryTurn?.turn.group.id === g.id" type="button" class="error-note block" :disabled="saveRetrying" @click="retrySave">{{ saveRetrying ? '正在保存…' : '重试保存（不重新生成）' }}</button>
              <div v-if="state.chat && !g.thinking && g.assistantIndex !== undefined && g.blocks.some(b=>b.type==='prose' && b.text.trim())"
                class="chat-controls" role="group" aria-label="回复操作">
                <button type="button" title="复制" aria-label="复制回复" @click.stop="replyTools(g,$event,'copy')"><MsgCopy/></button>
                <button type="button" title="引用" aria-label="引用回复" @click.stop="replyTools(g,$event,'quote')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M10 5 3 12l7 7v-4c5.5 0 8.5.3 11 4-1-6.8-4.6-10-11-10Z"/></svg>
                </button>
                <button type="button" title="更多" aria-label="更多回复操作" @click.stop="replyTools(g,$event,'more')"><MsgMore/></button>
              </div>
              <button v-if="g.apiAction" type="button" class="u-btn" @click="openSettingsAt('api')">检查接口</button>
              <button v-if="retryTurn?.group.id === g.id" type="button" class="error-note block" @click="confirmRetry(retryTurn)">{{ g.blocks.some(b=>b.type==='prose')?'重试':'重新发送' }}</button>
            </div>
            <template v-for="idx in [g.userIndex??g.assistantIndex]">
              <div v-if="idx!==undefined && variants(idx).length>1" class="msg-versions" :data-group-id="g.id" :data-group-index="storyPage.start + offset">
                <button aria-label="上一版" @click="inspectVersion(idx,-1)">‹</button>
                {{variants(idx).findIndex(x=>x.id===activeSlot()?.id)+1}} / {{variants(idx).length}}
                <button aria-label="下一版" @click="inspectVersion(idx,1)">›</button>
              </div>
            </template>
            </template>
          <button v-if="!hasLater && !quickOpening && !state.chat && creationRecoveryVisible && manualEligible" type="button" class="u-btn" @click="retryCreationForm">重新生成创角表单</button>
          <button v-if="!hasLater && quickOpening && groups.length && manualEligible && !retryTurn" type="button" class="u-btn" @click="beginStory(input)">重新进入故事</button>
          <button v-if="hasLater" type="button" class="earlier-leaf" @click="turnLeaf(true)">查看后续消息</button>

          <details v-if="pendingList.length" class="thinking-peek pending-ledger block">
            <summary>待核对（{{ pendingList.length }}）· 点开处理</summary>
            <p v-for="item in pendingList" :key="item.id" class="pending-row"><span class="pending-text"><span v-if="item.raw">{{ pendingRowText(reportCells(item.raw)?.join(' · ') ?? item.raw) }} —— </span>{{ pendingRowText(item.reason) }}</span> <button type="button" class="mini-btn" :disabled="pendingActionDisabled" @click="closePending(item)">已解决</button></p>
            <p v-if="pendingActionDisabled" class="pending-note">写完后即可核对。</p>
          </details>
          <details v-if="closedPendingList.length" class="thinking-peek pending-ledger block">
            <summary>已解决（{{ closedPendingList.length }}，可撤销）</summary>
            <p v-for="item in closedPendingList" :key="item.id" class="pending-row"><span class="pending-text"><span v-if="item.raw">{{ pendingRowText(reportCells(item.raw)?.join(' · ') ?? item.raw) }} —— </span>{{ pendingRowText(item.reason) }}</span> <button type="button" class="mini-btn" :disabled="pendingActionDisabled" @click="reopenPending(item)">撤销</button></p>
          </details>
        </template>
        <template #composer>
      <p v-if="!genreSupported" class="empty-hint">当前版本不支持存档题材 {{ state.genre }}，请使用存档管理导出。</p>
      <div v-else class="action-body" :class="{ 'composer-generating': transport !== 'idle' }">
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
        <div v-if="writing" class="quote-bar">
          <div class="quote-content" role="status"><span class="quote-label">{{ writing.editing ? '改定' : '补充' }}</span>
            <span class="quote-excerpt">{{ writeLabel }}</span></div>
          <button type="button" class="quote-remove" @mousedown.prevent aria-label="取消补充" @click="choiceWriter.close()">×</button>
        </div>
        <div v-else-if="draftQuote" class="quote-bar ed-quote" :class="{ 'is-open':quoteExpanded }">
          <button type="button" class="quote-content" :aria-expanded="quoteExpanded" @mousedown.prevent @click="quoteExpanded = !quoteExpanded">
            <span class="quote-label">{{ privateQuote ? '只在心里' : '引用原文' }}</span>
            <span class="quote-excerpt">{{ draftQuote.excerpt }}</span>
            <ChevronDown aria-hidden="true"/>
          </button>
          <button v-if="!state.chat && quotePassage && quotePassage.part!=='input'" type="button" class="ed-quote-pin"
            :aria-pressed="markedAt(quotePassage.index,quotePassage,'clue')" @mousedown.prevent
            @click="toggleMark(quotePassage.index,quotePassage,'clue')">{{markedAt(quotePassage.index,quotePassage,'clue')?'已记下':'记线索'}}</button>
          <button type="button" class="quote-remove" aria-label="移除引用" title="移除引用" @click="clearQuote">×</button>
        </div>
        <button v-if="mindBadge.visible" type="button" class="mind-badge" @click="openAdjudication">待裁决 {{ mindBadge.badgeCount }}</button>
        <button v-if="!state.chat && state.ended && writerPhase==='idle' && reader.chapters.length"
          type="button" class="ending-read" @click="activeTab='reader'">回读故事</button>
        <StoryComposer v-show="state.chat || !state.ended || writerPhase!=='idle'" ref="composer" v-model="editorText" :chat="state.chat" :phase="writerPhase" :latest="showJump" @jump="jumpToBottom()"
          :opening="!!quickOpening?.direct && !writing" :creating="state.phase==='character'"
          :choice="choicePresentation" :has-history="!!composerHistory.length"
          :limit="COMPOSER_TEXT_LIMIT" :continue-action="continueInComposer"
          @key="onInputKeyDown" @composition-start="onCompositionStart" @composition-end="onCompositionEnd"
          @submit="onSend" @pause="onPauseResume" @stop="stopWithReceipt" @history="toggleHistory"
          @expand="expandedEditorOpen=true" @clear="clearInput"/>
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
        </template>
      </StorySurface>

      <XiuxianPage @locate="locateStorySource" @mark="toggleMark" :view="worldView" :slot-id="creationSlotId" :mark-version="markVersion" @settings="openSettingsAt()" @quote="quoteMemory" @select="showWorld" :key="'person-' + creationSlotId" v-if="!state.chat && visited.has('xiuxian')" v-show="activeTab === 'xiuxian'" :state="state" />
      <ReaderPage :state="state" v-if="visited.has('reader')" v-show="activeTab === 'reader'" :active="activeTab === 'reader'" :chapters="reader.chapters" :messages="state.messages" :turns="reader.turns" @locate="locateStorySource" @quote="quoteMemory" @resume="activeTab = 'story'" :milestones="readerMilestones" :slot-id="readerSlotId" @immersive-change="readerImmersive = $event" />
      <ChatIndex v-if="state.chat && activeTab === 'tujian'" :state="state" @locate="locateStorySource"/>
      <TujianPage @locate="locateStorySource" @quote="quoteMemory" @select="showWorld" @settings="openSettingsAt()" :key="'catalog-' + creationSlotId" v-if="!state.chat && visited.has('tujian')" v-show="activeTab === 'tujian'" :state="state" :focus-category="pbCatalogFocus" />
      <MorePage
        v-if="!state.chat && visited.has('more')" v-show="activeTab === 'more'"
        :title="conversationTitle" :state="state" :count="reader.total" :work-name="roleName" :model="narrativeApi?.model"
        @back="activeTab = 'story'" @search="cmdPaletteRef?.openPalette()"
        :active="activeTab === 'more'"
        @return-parent="returnToParent"
        @open-saves="openSettingsSave()"
        @open-settings="openSettingsAt"
        @clear="clearSave()"
        @notice="notify"
      />

      </template>
    </BookFrame>

    <div class="toast" :style="toast === draftConflictHint ? draftConflictStyle : undefined"
      :role="toast === draftConflictHint ? 'status' : undefined"
      :aria-live="toast === draftConflictHint ? 'polite' : undefined"
      :class="{ show: !!toast, 'has-action': !!toastAction }">{{ toast }}<button v-if="toastAction" type="button" class="toast-action" @click="toastAction.run(); toast = ''; toastAction = null">{{ toastAction.label }}</button></div>
    <div ref="ctxMenuEl" :class="{ open: ctxOpen }" :inert="!ctxOpen" @mouseenter="stayTools" @mouseleave="leaveTools" class="message-tools" @wheel="onMessageToolsWheel" @click.stop @keydown.esc="closeCtxMenu">
      <button aria-label="复制全文" title="复制全文" data-peek-label="复制" @click="copyCtx"><MsgCopy/></button>
      <button v-if="msgEditable" aria-label="编辑" title="编辑" data-peek-label="编辑" @click="messageAction('编辑')"><MsgPen/></button>
      <button v-if="msgRegenerable" aria-label="重新生成" title="重新生成" data-peek-label="重新生成" @click="messageAction('重新生成')"><MsgRefresh/></button>
      <button v-if="!msgUser" aria-label="朗读" title="朗读" data-peek-label="朗读" @click="messageAction('朗读')"><MsgVoice/></button>
      <button v-if="!msgUser && !state.chat && state.phase==='life'" aria-label="画一张" title="画一张" data-peek-label="画一张" @click="drawImageAt(msgIndex)"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="1.5"/><path d="m21 15-4.5-4.5L7 20"/></svg></button>
      <button aria-label="更多消息操作" :aria-expanded="msgMore" data-peek-label="更多" @click="expandMessageMenu"><MsgMore/></button>
      <div v-if="ctxPassage && (contextOwner==='explicit' || msgMore)" class="passage-actions">
        <button type="button" @click="quoteCtx">引用</button>
        <button type="button" :aria-pressed="markedAt(msgIndex,ctxPassage,'favorite')" @click="markCtx('favorite')">{{markedAt(msgIndex,ctxPassage,'favorite')?'取消收藏':'收藏'}}</button>
        <button type="button" v-if="!msgUser && !state.chat" :aria-pressed="markedAt(msgIndex,ctxPassage,'clue')" @click="markCtx('clue')">{{markedAt(msgIndex,ctxPassage,'clue')?'移除线索':'记为线索'}}</button>
      </div>
      <div v-if="msgMore" class="message-options">
        <button v-for="action in msgActions" :key="action" @click="messageAction(action)">{{action}}</button>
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
      <p v-else-if="msgMode!=='选择文本'">另存为一条分支，原故事不变。{{msgMode==='从这句之前分支'?'从说这句话之前重新选择。':msgMode==='重新生成'||msgUser?'将重新请求模型，可能产生费用。':msgMode==='编辑'?'只改这段正文，更新摘要，不重算已经发生的事件。':msgIndex===state.messages.length-1?'从当前进度继续。':'之后的剧情不会带入分支。'}}可从书房回到原故事。</p>
      <p role="alert" v-if="messageError">{{messageError}}</p>
      <span v-if="preparingWrite" role="status">准备发送…</span>
      <button :disabled="msgBusy" @click="msgDialog?.close()">关闭</button>
      <button v-if="msgMode!=='选择文本'" :disabled="msgBusy" class="msg-confirm" @click="applyMessage">{{msgMode==='历史版本'?'启用此版本':'确认'+msgMode}}</button>
    </dialog>
    <BookHandoff v-if="incomingBook && bootSettled" :key="incomingBook" :ticket="incomingBook" :state="state"
      :blocked="recordEditBusy || !!turnCompletion || transport !== 'idle' || lifeActionPending || pendingLeave || !!retryTurn"
      @close="closeBookHandoff" @load="closeBookHandoff();onSavesLoad()" />
    <SettingsPage v-if="settingsMounted" :open="settingsOpen" :start-page="settingsPage" :streaming="recordEditBusy || !!turnCompletion || transport !== 'idle'" :state="state" @close="closeSettings" @notice="notify" @load="onSavesLoad" @clear="clearSave()" @apis-refreshed="refreshNarrativeApi" @enter-pref-change="enterPref = $event" @mind-host-change="mindHostEnabled = $event" @transition-enter="settingsVisible = true" @transition-leave="settingsVisible = false" />
    <ComposerExpanded :open="expandedEditorOpen" :value="editorText" @update:value="editorText = $event" @close="closeExpandedEditor" />
    <GenrePicker v-if="genrePickerMounted" :initial-query="initialQuery" :initial-genre="initialGenre" :initial-mode="initialMode" :premise="pendingPremise" :open="genrePickerOpen" @choose="chooseWorld" @cancel="genrePickerOpen = false" />
    <ConfirmDialog :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body" :danger="confirmDlg.danger" :prose-preview="confirmDlg.prosePreview" :recovered-input="confirmDlg.recoveredInput" :confirm-disabled="confirmDlg.confirmDisabled" :confirm-text="confirmDlg.confirmText" @confirm="onConfirmDialog" @cancel="closeConfirmDialog" />
    <CommandPalette ref="cmdPaletteRef" :state="state"
      :enabled="screen==='game' && !settingsOpen && !drawerOpen && !historyVisible && !ctxOpen && !expandedEditorOpen && !confirmDlg.open && !manualCreationOpen"
      @navigate="t=>activeTab=t" @world="showWorld" @catalog="openCatalogEntry" @locate="locateStorySource" @quote="quoteMemory"
      @open-settings="openSettingsAt('root')" @open-saves="openSettingsSave"
      @toggle-sidebar="toggleSidebar" />
  </div>
</template>

<style>
.edition .feed .ed-search-hit {outline:1px solid color-mix(in srgb,var(--ink) 25%,transparent);outline-offset:5px;border-radius:8px}
@media(prefers-reduced-motion:no-preference) {
  .edition .feed .ed-search-hit {animation:ed-found 2.2s cubic-bezier(.4,0,.2,1) forwards}
  @keyframes ed-found {0%,38%{background-color:color-mix(in srgb,var(--ink) 6%,transparent)}to{background-color:transparent;outline-color:transparent}}
}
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
<style scoped>
.first-line{display:grid;justify-items:start;gap:16px;margin:8vh auto 24px;max-width:38rem;padding:0 20px;overflow-wrap:anywhere}
.first-line p{justify-self:end;margin:0;background:var(--chat-you);color:var(--chat-ink);border-radius:16px;padding:12px 16px;max-width:90%;line-height:1.65}
.first-line.direct-start{justify-items:center;text-align:center;gap:12px;margin-top:clamp(22px,9dvh,94px)}
.first-line.direct-start p{justify-self:center;color:var(--chat-ink);background:none;font:500 24px/1.5 var(--chat-serif);letter-spacing:.08em;margin:0;padding:0}
.first-line.direct-start button{background:var(--chat-send);color:var(--chat-on-send);margin-top:16px}
.first-line small{color:var(--chat-quiet);font-size:13.5px}
.first-line button{min-height:46px;background:var(--chat-send);color:var(--chat-on-send);border:0;border-radius:10px;padding:0 20px;font:500 15px/1 var(--sans);box-shadow:var(--zz-elev-keycap);cursor:pointer;transition:transform 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)}
.first-line button:active:not(:disabled){transform:translateY(1px);box-shadow:var(--zz-elev-keycap-pressed)}
.identity-opening{width:min(100%,21rem);margin:14px auto;padding:22px 20px;box-sizing:border-box;text-align:left;font:500 13.5px/1.5 var(--sans);color:var(--chat-ink);background:var(--chat-lift);border:1px solid var(--chat-frame);border-radius:16px;box-shadow:var(--zz-elev-card)}
.identity-opening input[name="姓名"]{display:block;box-sizing:border-box;width:100%;margin-top:8px;background:var(--chat-paper);color:var(--chat-ink);font:500 18px/1.4 var(--chat-serif);border:1px solid var(--chat-frame);border-radius:10px;box-shadow:var(--zz-elev-recessed);min-height:46px;padding:10px 14px;outline:none;transition:border-color 150ms var(--zz-ease)}
.identity-opening input[name="姓名"]:focus{border-color:var(--chat-leaf)}
.identity-opening fieldset{display:flex;gap:10px;min-width:0;padding:0;border:none;margin:18px 0 6px}
.identity-opening legend{padding:0;margin-bottom:8px;font:500 13.5px/1.4 var(--sans);color:var(--chat-ink)}
.identity-opening fieldset label{flex:1;position:relative;cursor:pointer}
.identity-opening input[type=radio]{position:absolute;inset:0;opacity:0;width:100%;height:100%;margin:0;cursor:pointer}
.identity-opening span{display:grid;place-items:center;min-height:44px;border-radius:10px;font:500 15px/1 var(--sans);background:var(--chat-paper);border:1px solid var(--chat-frame);color:var(--chat-ink);box-shadow:var(--zz-elev-card);transition:background-color 150ms var(--zz-ease),color 150ms var(--zz-ease),border-color 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)}
.identity-opening input:checked+span{background:var(--chat-send);color:var(--chat-on-send);border-color:transparent;box-shadow:var(--zz-elev-keycap)}
.identity-opening input:focus-visible+span{outline:2px solid var(--chat-leaf);outline-offset:2px}
.identity-opening button{width:100%;margin-top:18px}
.identity-opening button:disabled{opacity:.48;cursor:default}
.first-line:has(.mortal-opening){margin-top:clamp(8px,3dvh,28px);gap:8px}
.identity-opening.mortal-opening{display:grid;gap:14px;padding:18px;margin:6px auto;min-width:0}
.mortal-pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.mortal-opening label{display:block;min-width:0}
.mortal-opening :is(input,select),.mortal-opening input[name="姓名"]{display:block;box-sizing:border-box;width:100%;min-height:44px;margin-top:5px;padding:8px 10px;background:var(--chat-paper);color:var(--chat-ink);border:1px solid var(--chat-frame);border-radius:10px;font:400 16px/1.4 var(--sans)}
.mortal-opening :is(input,select):focus-visible{outline:2px solid var(--chat-leaf);outline-offset:1px}
.first-line .mortal-opening button{margin-top:2px}
@media(prefers-reduced-motion:reduce){.identity-opening span,.first-line button{transition:none}}
</style>
