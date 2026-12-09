<script setup lang="ts">
// 种种 · Vue 3 版：流式对话 + 存档 + 设置（本轮全链路接通）
import { reactive, ref, shallowRef, nextTick, computed, onMounted, onBeforeUnmount, watch } from 'vue';
import { Archive, ArrowDownToLine, BookOpen, BookOpenText, Grid3x3, MessageSquareMore, MountainSnow, Settings, Gem, Type } from 'lucide-vue-next';
import { newGameState, type ChoiceAuthorization, type ChoiceSubmission, type GameBlock, type GameState, type PendingLedgerEntry, type ThinkBlock } from './types';
import { closePendingEntry, reopenPendingEntry } from './core/ledger';
import { BlockParser, isSettlementMessage, newCtx, type ParseCtx } from './protocol/parser';
import BlockRenderer from './protocol/BlockRenderer.vue';
import SettingsPage from './ui/SettingsPage.vue';
import ModelSwitchList from './ui/ModelSwitchList.vue';
import Pblur from './ui/Pblur.vue';
import UStack from './ui/UStack.vue';
import XiuxianPage from './ui/pages/XiuxianPage.vue';
import ReaderPage from './ui/pages/ReaderPage.vue';
import { readChapters } from './core/chapters';
import { readCharacter } from './core/character';
import { hasNewMajorBreakthrough, isBreakthroughEvent, jumpToMilestone, readMilestones, readStoryMilestones, type StoryMilestone } from './core/milestones';
import { playSound, soundEnabled, unlockSound } from './core/sound';
import { setTtsNotifier } from './core/tts';
import TujianPage from './ui/pages/TujianPage.vue';
import MorePage from './ui/pages/MorePage.vue';
import ConfirmDialog from './ui/ConfirmDialog.vue';
import GenrePicker from './ui/GenrePicker.vue';
import { findGenre, getGenre, isXianxia, type GenreId } from './text/genres';
import type { MechanismId } from './text/mechanisms';
import { creationRequest } from './text/genreHost';
import { STEPS } from './text/steps';
import { collectForm, matchCreationField } from './protocol/forms';
import { resolveSpiritRoot } from './protocol/spiritRoot';
import { Engine, type TurnOptions } from './core/engine';
import { ABLATION_DEFAULT, ABLATION_PRESETS, isE13Ablation, isSettlementExperimentEnabled } from './core/ablation';
import { auditDirectorTurn } from './core/directorLog';
import type { PlanSnapshot } from './core/kernel/plan';
import { modelPlanToPublic } from './core/kernel/plan';
import { bindVisibilityAutoPause } from './core/kernel/visibilityPause';
import { loadSuspendedTurn, resumeSuspendedTurnForSlot } from './core/kernel/turnSuspension';
import { characterCores, peekTujian } from './core/tujian';
import { registerFamilyFromRelations, registerProtagonist } from './core/characterRegistration';
import { validateCreationAnswers, type DrawnIdentity } from './core/creationValidation';
import { getIdentityPool } from './text/identityPools';
import { extractTurnRegistrations } from './core/tujianExtract';
import { writeHistorySummary } from './core/historySummary';
import { updateOpenItems } from './core/openItems';
import { carryTurnImages, ensureProtagonistImage, hasPendingTurnImages } from './core/tools';
import { protagonistEntry, protagonistName } from './core/imageEligibility';
import { activeApi, saveApiProfile, bootSaves, loadState, saveState, getSaves, activeSlot, newSlot, switchSlot, getWorlds, safeParse, captureTurnHead, turnHeadMatches, saveTurnCandidate, getApis, switchApi, isPresetApiProfile, presetProfileForModel, presetOwnModel, isSavesCorrupt, type SaveSlot, type TurnHead } from './core/storage';
import { KEY } from './text/storageKeys';
import { createThemeController } from './ui/theme/theme';
import { defaultBackground, paperScene, readBackground, type Background } from './ui/paperScene';

const state = ref<GameState>(newGameState());
/** P1-5：存档损坏保护态——boot() 里 bootSaves() 之后置位，整个会话不再变。 */
const savesCorrupt = ref(false);
const genre = computed(() => getGenre(state.value.genre));
const genreSupported = computed(() => !!findGenre(state.value.genre));
const xianxia = computed(() => isXianxia(genre.value.id));
const genrePickerOpen = ref(false);
interface PendingTurn { head: TurnHead; text: string; options: TurnOptions; userGroup?: Group; group: Group; create?: { answers: Record<string, string>; source: Group } }
const retryTurn = shallowRef<PendingTurn | null>(null);
const appRoot = ref<HTMLElement | null>(null);
const storyFeed = ref<HTMLElement | null>(null);
const feedInner = ref<HTMLElement | null>(null);
const composerWrap = ref<HTMLElement | null>(null);
const composerHeight = ref(0);
watch(composerWrap, (element, _, onCleanup) => {
  if (!element) return;
  const measure = () => { composerHeight.value = element.getBoundingClientRect().height; };
  const viewport = window.visualViewport;
  const syncViewport = () => {
    if (viewport?.height) element.style.setProperty('--composer-viewport-height', `${viewport.height}px`);
  };
  const observer = new ResizeObserver(measure);
  syncViewport();
  measure();
  observer.observe(element, { box: 'border-box' });
  viewport?.addEventListener('resize', syncViewport);
  onCleanup(() => {
    observer.disconnect();
    viewport?.removeEventListener('resize', syncViewport);
  });
});
const input = ref('');
const inputEl = ref<HTMLTextAreaElement | null>(null);
const settingsOpen = ref(false);
const transport = ref<'running' | 'paused' | 'idle'>('idle');
// AI 干活三字状态（引擎三节点换字：工具循环＝我在读，工具全清到首 token＝在思索，首 token 后＝在写）
const aiPhase = ref<'read' | 'think' | 'write'>('think');
const aiPhaseLabel = computed(() => aiPhase.value === 'read' ? '我在读' : aiPhase.value === 'think' ? '在思索' : '在写');
// Stage 1 内核：打算清单（界面只听 onPlanChange 更新；中断后保留最后执行到的条目）。
const kernelPlan = ref<PlanSnapshot | null>(null);
const kernelPlanGroupId = ref<number | null>(null);
const kernelInterruptedLabel = computed(() => {
  const items = kernelPlan.value?.items ?? [];
  const active = items.find(i => i.status === 'in_progress') ?? [...items].reverse().find(i => i.status !== 'complete');
  return active?.label ?? '';
});
// v1.3.76 打算工具：模型自己列的打算（快照里带 modelPlan 时才有，转公开项复用固定项样式）。
const modelPlanItems = computed(() => modelPlanToPublic(kernelPlan.value?.modelPlan ?? []));
/* —— 状态行打字机（组件库 #21 TextType：随阶段换字，一个字一个字敲出来，带光标） —— */
const statusTyped = ref('');
let statusTimer: ReturnType<typeof setTimeout> | null = null;
watch(aiPhaseLabel, (word) => {
  if (statusTimer) { clearTimeout(statusTimer); statusTimer = null; }
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    statusTyped.value = word; return;
  }
  let i = 0;
  statusTyped.value = '';
  const tick = () => {
    i++;
    statusTyped.value = word.slice(0, i);
    if (i < word.length) statusTimer = setTimeout(tick, 110);
  };
  statusTimer = setTimeout(tick, 60);
}, { immediate: true });
const toast = ref('');
const toastAction = ref<{ label: string; run: () => void } | null>(null);
const screen = ref<'home' | 'game'>('home');
const portrait = ref<{ state: GameState; name: string; image: string }>();
let portraitDeferredHead: GameState | undefined;
const protagonistPortrait = computed(() => portrait.value?.state === state.value
  && portrait.value.name === protagonistName(state.value) ? portrait.value.image : '');
watch([
  state, screen, settingsOpen, transport,
  () => state.value.phase,
  () => protagonistName(state.value),
  () => state.value.character.容貌,
  () => protagonistEntry(state.value),
], async ([current, page, settings, mode, phase, name], _, onCleanup) => {
  if (!isXianxia(current.genre) || page !== 'game' || settings || mode !== 'idle' || retryTurn.value || portraitDeferredHead === current || phase === 'character' || !name) return;
  let cancelled = false;
  onCleanup(() => { cancelled = true; });
  const image = await ensureProtagonistImage(current);
  if (!cancelled && image) portrait.value = { state: current, name, image };
});
// 存档已并入设置抽屉的存档子页（唯一存档页），不再有独立存档页；各入口统一打开抽屉存档子页。
const activeTab = ref<'story' | 'xiuxian' | 'reader' | 'tujian' | 'more'>('story');
const readerImmersive = ref(false);
let toastTimer: ReturnType<typeof setTimeout> | null = null;

interface Group { id: number; blocks: GameBlock[]; userText: string | null; userImages: string[]; thinking: boolean; assistantIndex?: number }
const groups = reactive<Group[]>([]);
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
// 此地：开局为山门；此后从大事记中检索地名线索，无则留空（不臆造）
const placeText = computed(() => {
  if (xianxia.value && state.value.phase === 'character' && state.value.step === 0) return '青岚山 · 无名山门';
  const keys = Object.keys(state.value.chronicle || {});
  const hit = keys.find(k => /山|门|城|镇|村|谷|峰|洞|府|寺|观|楼|阁|渡|关|州|郡|县/.test(k));
  return hit ? hit.trim() : '';
});
// 时辰：无可靠数据源，一律留空（不显「未记」占位）
const clockText = computed(() => '');

const storyRail = computed(() => {
  const ch = readCharacter(state.value);
  const dao = typeof ch.道号 === 'string' ? ch.道号.trim() : '';
  const name = typeof ch.姓名 === 'string' ? ch.姓名.trim() : '';
  const realm = typeof state.value.cultivation?.realm === 'string' ? state.value.cultivation.realm.trim() : '';
  const called = dao || name;
  const recent = Object.entries(state.value.chronicle || {})
    .filter(([book]) => state.value.genre !== 'locked-mystery' || book !== '案底')
    .map(([, item]) => item)
    .filter((item): item is string => typeof item === 'string' && !!item.trim())
    .slice(-3).reverse();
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
const drawerOpen = ref(false);
const drawerPage = ref<'main' | 'model'>('main');
const menuButton = ref<HTMLButtonElement | null>(null);
const drawerClose = ref<HTMLButtonElement | null>(null);
const typoValue = ref('原版');
let drawerTouch: { x: number; y: number } | undefined;
function openDrawer() {
  drawerPage.value = 'main';
  const value = window.__zzTypo?.get() as { preset?: string; mine?: { id: string; name: string }[] } | undefined;
  const presets = window.__zzTypo?.presets ?? [];
  typoValue.value = [...presets, ...(value?.mine ?? [])].find(item => item.id === value?.preset)?.name ?? (value?.preset === 'custom' ? '自定义' : '原版');
  history.pushState({ storyDrawer: true }, '');
  drawerOpen.value = true;
  nextTick(() => drawerClose.value?.focus());
}
function closeDrawer(fromHistory = false) {
  if (!drawerOpen.value) return;
  drawerOpen.value = false;
  drawerPage.value = 'main';
  if (!fromHistory && history.state?.storyDrawer) history.go(history.state?.storyDrawerModel ? -2 : -1);
  nextTick(() => menuButton.value?.focus());
}
function openModelPage() { history.pushState({ storyDrawer: true, storyDrawerModel: true }, ''); drawerPage.value = 'model'; }
function drawerBack() { if (history.state?.storyDrawerModel) history.back(); else drawerPage.value = 'main'; }
function onDrawerPop() {
  if (!drawerOpen.value) return;
  if (drawerPage.value === 'model') drawerPage.value = 'main';
  else closeDrawer(true);
}
onMounted(() => window.addEventListener('popstate', onDrawerPop));
onBeforeUnmount(() => window.removeEventListener('popstate', onDrawerPop));
function drawerAction(action: () => void) {
  closeDrawer(); action();
}
function openDrawerTypography() { window.__zzTypo?.open(); }
function selectDrawerModel(model: string) {
  selectNarrativeModel(model);
  if (narrativeApi.value?.model === model) notify(`已切换到 ${model}，下一段开始生效`);
}
function drawerTouchStart(e: TouchEvent) { const t = e.touches[0]; drawerTouch = t ? { x: t.clientX, y: t.clientY } : undefined; }
function drawerTouchEnd(e: TouchEvent) { const t = e.changedTouches[0]; if (t && drawerTouch && drawerTouch.x - t.clientX > 64 && drawerTouch.x - t.clientX > Math.abs(t.clientY - drawerTouch.y)) closeDrawer(); drawerTouch = undefined; }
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
  autoStick = false;
  jumpToMilestone(button, milestone);
}
const readerSlotId = computed(() => {
  return state.value.messages.length ? activeSlot()?.id ?? '' : '';
});
const spiritForm = computed(() => {
  const group = groups.find(item => item.assistantIndex === state.value.messages.length - 1);
  if (!xianxia.value || state.value.phase !== 'character' || !group?.blocks.some(block =>
    block.type === 'form' && block.kind === 'finalize' && !block.done,
  )) return null;
  const selection = resolveSpiritRoot(group.blocks);
  return selection ? { group, ...selection } : null;
});
let groupSeq = 0;
const pendingImages = ref<string[]>([]);

/* —— 长按/右键复制菜单（对齐 v59 ctx-menu） —— */
const ctxOpen = ref(false);
const ctxMenuEl = ref<HTMLElement | null>(null);
let ctxText = '';
let pressTimer: ReturnType<typeof setTimeout> | null = null;
let pressStart: { x: number; y: number } | null = null;
function openCtxMenu(text: string, x: number, y: number) {
  const menu = ctxMenuEl.value;
  if (!menu) return;
  const viewport = window.visualViewport;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const viewportWidth = viewport?.width ?? document.documentElement.clientWidth;
  const viewportHeight = viewport?.height ?? document.documentElement.clientHeight;
  const edge = 8;
  menu.style.maxWidth = `${Math.max(0, viewportWidth - edge * 2)}px`;
  menu.style.maxHeight = `${Math.max(0, viewportHeight - edge * 2)}px`;
  const { width, height } = menu.getBoundingClientRect();
  const minLeft = viewportLeft + edge;
  const minTop = viewportTop + edge;
  const maxLeft = viewportLeft + viewportWidth - width - edge;
  const maxTop = viewportTop + viewportHeight - height - edge;
  menu.style.left = `${Math.max(minLeft, Math.min(x, maxLeft))}px`;
  menu.style.top = `${Math.max(minTop, Math.min(y, maxTop))}px`;
  ctxText = text;
  ctxOpen.value = true;
}
function closeCtxMenu() { ctxOpen.value = false; }

/* 断点切换：窗口跨越 900px 时，侧栏/底栏与侧记直接换位（摆动入场已按 Emil 标准删掉，不再补入场动画）。
   侧记另有 1100px 与 760px 两处换位。SWING_MS 仅保留计时器结构，不再 gate 任何动效。 */
const SWING_MS = 0;
const navSwing = ref<'' | 'desktop' | 'mobile'>('');
const railSwing = ref(false);
let navSwingTimer: number | undefined;
let railSwingTimer: number | undefined;

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function replayNavSwing(desktop: boolean) {
  if (prefersReducedMotion()) return;
  if (navSwingTimer) window.clearTimeout(navSwingTimer);
  navSwing.value = '';
  navSwingTimer = window.setTimeout(() => {
    navSwing.value = desktop ? 'desktop' : 'mobile';
    navSwingTimer = window.setTimeout(() => { navSwing.value = ''; }, SWING_MS + 40);
  }, 20);
}

function replayRailSwing() {
  if (prefersReducedMotion()) return;
  if (railSwingTimer) window.clearTimeout(railSwingTimer);
  railSwing.value = false;
  railSwingTimer = window.setTimeout(() => {
    railSwing.value = true;
    railSwingTimer = window.setTimeout(() => { railSwing.value = false; }, SWING_MS + 40);
  }, 20);
}

function onNavBreakpoint(event: MediaQueryListEvent) {
  replayNavSwing(event.matches);
}

function onRailBreakpoint() {
  replayRailSwing();
}

const navQuery = window.matchMedia('(min-width: 900px)');
const railWideQuery = window.matchMedia('(min-width: 1100px)');
const railMidQuery = window.matchMedia('(min-width: 760px)');

/* 换页动效：五个页签之间切换原本是硬切，补一次短淡入，让画面不跳。 */
const tabSwing = ref(false);
let tabSwingTimer: number | undefined;
watch(activeTab, () => {
  // 阀门：切页就把底栏弹起来——收纳只许在叙事/正文页滚着收，别带到别的页上去。
  expandDock();
  if (prefersReducedMotion()) return;
  if (tabSwingTimer) window.clearTimeout(tabSwingTimer);
  tabSwing.value = false;
  tabSwingTimer = window.setTimeout(() => {
    tabSwing.value = true;
    tabSwingTimer = window.setTimeout(() => { tabSwing.value = false; }, 380);
  }, 16);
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
  // 复制只取看得见的文字：innerText 不含藏起来的图鉴气泡（.tip-pop），textContent 会把每张卡全带进来。
  openCtxMenu(p.innerText || '', e.clientX, e.clientY);
}
function onFeedTouchStart(e: TouchEvent) {
  const p = ctxTargetOf(e.target);
  if (!p) return;
  const t = e.touches[0];
  pressStart = { x: t.clientX, y: t.clientY };
  pressTimer = setTimeout(() => { if (pressStart) openCtxMenu(p.innerText || '', pressStart.x, pressStart.y); }, 480);
}
function onFeedTouchEnd() { if (pressTimer) { clearTimeout(pressTimer); pressTimer = null; } if (jumpFrame) cancelJumpScroll(); }
function copyCtx() {
  ctxOpen.value = false;
  if (!ctxText) return;
  const done = () => notify('已复制');
  const fail = () => notify('复制失败');
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = ctxText;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy') ? done() : fail(); } catch { fail(); }
    ta.remove();
  };
  if (navigator.clipboard?.writeText) {
    let settled = false;
    navigator.clipboard.writeText(ctxText).then(() => { settled = true; done(); }, () => { settled = true; fallback(); });
    // 个别环境剪贴板承诺不回落：超时走兜底
    setTimeout(() => { if (!settled) fallback(); }, 1200);
  } else fallback();
}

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
function refreshResumeAvailability() {
  hasAnySave.value = findResumeSlot() !== null;
}
watch(screen, () => {
  if (screen.value === 'home') refreshResumeAvailability();
});

/* —— 设置抽屉直达指定子页：存档管理各入口统一打开抽屉存档子页 —— */
const settingsPage = ref<'root' | 'api' | 'model' | 'world' | 'save' | 'theme' | 'external'>('root');
const apiRevision = ref(0);
const narrativeApi = computed(() => {
  void apiRevision.value;
  return activeApi();
});
function refreshNarrativeApi() { apiRevision.value++; }
// 预置接口（v1.3.45）：芯片下拉里是两个预置接口各自的模型；自加接口不参与，芯片还是只列它自己的模型。
const chipModelEntries = computed(() => {
  void apiRevision.value;
  const active = activeApi();
  if (!active || !isPresetApiProfile(active)) return null;
  return getApis().items.filter(item => isPresetApiProfile(item) && item.enabled)
    .flatMap(profile => profile.models
      .filter(model => model.enabled && model.id === presetOwnModel(profile))
      .map(model => ({ profile, model })));
});
function selectNarrativeModel(model: string) {
  // 预置模型：切到它所属的预置接口上（密钥跟着模型变），再设模型。
  const preset = presetProfileForModel(model);
  if (preset) {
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
  settingsPage.value = 'model';
  settingsOpen.value = true;
}
function openSettingsSave() {
  settingsPage.value = 'save';
  settingsOpen.value = true;
}
function openSettingsAt(page: 'root' | 'world' = 'root') {
  settingsPage.value = page;
  settingsOpen.value = true;
}
function closeSettings() {
  settingsOpen.value = false;
  settingsPage.value = 'root';
}

const { theme, applyTheme, setTheme, disposeTheme } = createThemeController(appRoot);
const background = ref<Background>(readBackground());
const backgroundBlurPreview = ref<number>();
const customGameBackground = computed(() => background.value.mode !== 'plain'
  || (backgroundBlurPreview.value ?? background.value.blur) !== defaultBackground.blur);
function setBackground(next: Background) {
  backgroundBlurPreview.value = undefined;
  try {
    if (next === defaultBackground) localStorage.removeItem(KEY.background);
    // 有 zzExt 时只存引用 {mode:'image', assetId, blur}，图在 IndexedDB 里。
    else localStorage.setItem(KEY.background, JSON.stringify(window.__zzBg ? window.__zzBg.toStored(next) : next));
    background.value = next;
    if (window.__zzBg) { window.__zzBg.gc(); window.__zzBg.notify(); }
  } catch {
    notify('无法保存背景：浏览器存储空间不足或不可用。可尝试更小的图片。');
  }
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

const followThreshold = 64;
const showJump = ref(false);
let autoStick = true;
let lastFeedTop = 0;
// 回到底部钮：按 GPT（ChatGPT 对话里那个回到底部圆钮）的做法，方向式显隐，不要定时器。
// 不在文末时，上滑（离开文末）就出现，下滑（回文末）就藏起；到文末直接藏起；没动就不改。
function distanceFromBottom(feed: HTMLElement) {
  return feed.scrollHeight - feed.clientHeight - feed.scrollTop;
}
function syncFeedScroll(feed: HTMLElement) {
  const distance = distanceFromBottom(feed);
  const top = Math.max(0, feed.scrollTop);
  if (top < lastFeedTop && distance > 1) autoStick = false;
  else if (top > lastFeedTop) autoStick = distance < followThreshold;
  if (distance <= followThreshold) showJump.value = false;
  else if (top < lastFeedTop) showJump.value = true;
  else if (top > lastFeedTop) showJump.value = false;
  lastFeedTop = top;
}
function onFeedScroll() {
  const feed = storyFeed.value;
  if (feed?.clientHeight) syncFeedScroll(feed);
}
// 手指或滚轮一动，就让位给用户，别把翻页动画顶回去。
function onFeedUserScroll() {
  if (jumpFrame) cancelJumpScroll();
}
/* 回到底部：手动点击时逐帧缓动翻下去，距离越远走得越久（320–760ms）；
   自动吸底（输入框长高、内容回流）仍用瞬间对齐，免得每次重排都在动。 */
let jumpFrame = 0;
// 动画期间 .feed 的 scroll-behavior 被临时置 auto，中断时必须还原，否则 smooth 会漏掉。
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
function jumpToBottom(smooth = false) {
  const feed = storyFeed.value;
  if (!feed) return;
  cancelJumpScroll();
  autoStick = true;
  expandDock();
  const target = Math.max(0, feed.scrollHeight - feed.clientHeight);
  const distance = target - feed.scrollTop;
  // .feed 在 styles.css 里带 scroll-behavior:smooth，会与逐帧赋值互相拉扯，故临时置 auto。
  const settle = () => {
    // 先落到终点再还原 smooth，否则还原瞬间会被 CSS 的 smooth 再带着走一程。
    feed.scrollTop = target;
    restoreJumpBehavior(feed);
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
  const duration = Math.min(760, Math.max(320, Math.abs(distance) * 0.45));
  const started = performance.now();
  const ease = (t: number) => 1 - Math.pow(1 - t, 3);
  const step = (now: number) => {
    const t = Math.min(1, (now - started) / duration);
    feed.scrollTop = from + distance * ease(t);
    if (t < 1) jumpFrame = requestAnimationFrame(step);
    else { jumpFrame = 0; settle(); }
  };
  jumpFrame = requestAnimationFrame(step);
}
watch(composerHeight, () => {
  if (autoStick && storyFeed.value?.clientHeight) jumpToBottom();
}, { flush: 'post' });
watch([storyFeed, feedInner], ([feed, content], _, onCleanup) => {
  if (!feed || !content) return;
  autoStick = true;
  lastFeedTop = feed.scrollTop;
  const observer = new ResizeObserver(() => {
    if (!feed.clientHeight) return;
    syncFeedScroll(feed);
    if (autoStick) jumpToBottom();
  });
  observer.observe(feed);
  observer.observe(content);
  onCleanup(() => observer.disconnect());
});

/* —— 苹果流体形变 · 底栏与输入框几何互换控制器（2026-12-01，绽 2:44 spec / 2:46 回复版，原样移植） ——
   只在原基础上加，不改原有代码。核心参数一个字没动：阈值 14px、顶部 24px、时长 0.38s、曲线 cubic-bezier(0.32,0.72,0,1)。
   向下滚收纳（底栏铺满贴底变直角，输入框下沉收成 400px 大胶囊），向上滚展开；顶部 24px 内强制展开。
   衔接（spec 没写、绽补的）：滚到底（scrollY + clientH >= scrollH - 12）强制展开；点回到底部先展开、动画滚完再确认一次展开；点进输入框就展开。 */
let dockCollapsed = false;
let dockHovered = false;
let dockLastScrollY = 0;
let dockTicking = false;
let dockSensor: HTMLElement | null = null;
function dockSetState() {
  const shouldCollapse = dockCollapsed && !dockHovered;
  document.body.classList.toggle('dock-collapsed', shouldCollapse);
  appRoot.value?.classList.toggle('dock-collapsed', shouldCollapse);
}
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
function handleDockScroll(e: Event) {
  if (dockTicking) return;
  dockTicking = true;
  const target = e.target;
  window.requestAnimationFrame(() => {
    const { y, h, total } = dockScrollMetrics(target);
    const delta = y - dockLastScrollY;
    // 阀门：只有叙事/正文页才许往下滚收纳；别的页不管怎么滚都强制展开。
    if (activeTab.value !== 'story' && activeTab.value !== 'reader') dockCollapsed = false;
    // 底部保护区：到文末 / 流式滚到底，强制展开
    else if (y + h >= total - 12) dockCollapsed = false;
    else if (y <= 24) dockCollapsed = false;
    else if (delta > 14) dockCollapsed = true;
    else if (delta < -14) dockCollapsed = false;
    dockLastScrollY = Math.max(0, y);
    dockSetState();
    dockTicking = false;
  });
}
function handleDockWheel(e: WheelEvent) {
  if (Math.abs(e.deltaY) <= 8) return;
  const y = Math.max(0, window.scrollY || document.documentElement.scrollTop);
  // 阀门：只有叙事/正文页才许往下滚收纳；别的页不管怎么滚都强制展开。
  if (activeTab.value !== 'story' && activeTab.value !== 'reader') dockCollapsed = false;
  else if (e.deltaY > 0 && (y > 20 || dockLastScrollY > 20)) dockCollapsed = true;
  else if (e.deltaY < 0) dockCollapsed = false;
  dockSetState();
}
function setupDockMorph() {
  dockSensor = document.createElement('div');
  dockSensor.id = 'apple-hover-sensor';
  document.body.appendChild(dockSensor);
  dockSensor.addEventListener('mouseenter', () => { dockHovered = true; dockSetState(); });
  dockSensor.addEventListener('mouseleave', () => { dockHovered = false; dockSetState(); });
  window.addEventListener('scroll', handleDockScroll, { capture: true, passive: true });
  window.addEventListener('wheel', handleDockWheel, { passive: true });
}
function disposeDockMorph() {
  window.removeEventListener('scroll', handleDockScroll, { capture: true });
  window.removeEventListener('wheel', handleDockWheel);
  dockSensor?.remove();
  dockSensor = null;
}

function ensureGroup(userText?: string, userImages: string[] = []): Group {
  const g = reactive<Group>({ id: ++groupSeq, blocks: [], userText: userText ?? null, userImages, thinking: false });
  groups.push(g);
  return g;
}

/* —— 思考状态（计时 + 骨架） —— */
const thinkingTime = ref('00:00');
let thinkingElapsed = 0;
let thinkingStarted: number | undefined;
let thinkingTimer: ReturnType<typeof setInterval> | undefined;

function updateThinkingTime() {
  const elapsed = thinkingElapsed + (thinkingStarted === undefined ? 0 : performance.now() - thinkingStarted);
  const seconds = Math.floor(elapsed / 1000);
  thinkingTime.value = String(Math.floor(seconds / 60)).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}
function resumeThinkingTime() {
  if (thinkingStarted !== undefined) return;
  thinkingStarted = performance.now();
  thinkingTimer = setInterval(updateThinkingTime, 1000);
}
function pauseThinkingTime() {
  if (thinkingStarted === undefined) return;
  thinkingElapsed += performance.now() - thinkingStarted;
  thinkingStarted = undefined;
  clearInterval(thinkingTimer);
  thinkingTimer = undefined;
  updateThinkingTime();
}
function addThinking(g: Group) {
  if (g.thinking) return;
  g.thinking = true;
  thinkingElapsed = 0;
  updateThinkingTime();
  resumeThinkingTime();
}
function clearThinking(g: Group) {
  pauseThinkingTime();
  g.thinking = false;
}

/* —— 引擎 —— */
let curParser: BlockParser | null = null;
let curGroup: Group | null = null;
let thinkSeq = 1e9;
let runningTurn: { turn: PendingTurn; candidate: GameState; retry: boolean; attemptId?: string; error?: string } | null = null;
let failedTurnGroups: Group[] = [];
// v1.3.111：中断轮的思考末尾一段（按组 id 记，引擎随 onError 交过来）。只在中断卡片下折叠展示；
// 重试开跑时 setTurnParser 会把组块换成新的，error 块没了折叠区跟着消失，不会挂在成功轮上。
const interruptedReasoningTail = ref(new Map<number, string>());
// 082：待核对玩家可见面——ledger.pending（E13 结算器 + 旧路 [账] 行写入）只在状态里，界面上看不到。
// 一个折叠区列全部未关闭的条目（带 closedBy 的已解决，不列），照中断卡片的 details 折叠区惯例；
// 纯展示，不碰引擎、不拦保存，生成期间只是多一行折叠标题。
const pendingList = computed(() => (state.value.ledger?.pending ?? []).filter(item => !item.closedBy));
// 088：待核对关闭流——玩家点“已解决”，只写该条的 closedBy（'player'），不改已结算状态、
// 不删条目、不碰流水与卷宗；写完立即存盘，折叠区里不再列出。程序侧关闭走同一口子
// closePendingEntry（ledger.ts）。已关闭的重复点按不到（已不在 pendingList 里）。
function closePending(item: PendingLedgerEntry) {
  if (closePendingEntry(state.value, item.id, 'player')) {
    saveState(state.value);
    notify('已标记为已解决');
  }
}
// 095：待核对关闭的撤销口子——已解决的条目单列一区，点“撤销”清掉 closedBy，
// 条目回到待核对区；只清标记，不改已结算状态、不删条目、不碰流水与卷宗。
const closedPendingList = computed(() => (state.value.ledger?.pending ?? []).filter(item => item.closedBy));
function reopenPending(item: PendingLedgerEntry) {
  if (reopenPendingEntry(state.value, item.id)) {
    saveState(state.value);
    notify('已撤销，回到待核对');
  }
}
let formSendTimer: ReturnType<typeof setInterval> | undefined;

function discardFailedTurn() {
  retryTurn.value = null;
  for (const group of failedTurnGroups) {
    const index = groups.indexOf(group);
    if (index >= 0) groups.splice(index, 1);
  }
  failedTurnGroups = [];
}

function invalidateTurn() {
  discardFailedTurn();
  runningTurn = null;
  curParser = null;
  curGroup = null;
  portraitDeferredHead = undefined;
  clearInterval(formSendTimer);
  engine.stop();
  pauseThinkingTime();
}

function setTurnParser(candidate: GameState, group: Group, e13 = false) {
  const ctx = newCtx(candidate, undefined, e13);
  curParser = new BlockParser(ctx);
  group.blocks = ctx.blocks;
}

// 流式思考面板（对齐 v59 pushThinkToken：实时追加，正文到来自动折叠）
function pushThinkToken(t: string) {
  if (!curGroup) return;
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

const engine = new Engine({
  onAttempt(attempt) { if (runningTurn) runningTurn.attemptId = attempt.attemptId; },
  onDelta(t) { collapseThinking(); curParser?.push(t); },
  onThinkToken: pushThinkToken,
  onStatus(mode) {
    transport.value = mode;
    if (mode !== 'running') pauseThinkingTime();
    else if (curGroup?.thinking) resumeThinkingTime();
  },
  onPhase(p) { aiPhase.value = p; },
  onThinking() { collapseThinking(); if (curGroup) addThinking(curGroup); },
  onClearThinking() { collapseThinking(); if (curGroup) clearThinking(curGroup); },
  onError(text, detail) {
    if (runningTurn) runningTurn.error = text;
    // v1.3.111：熔断/超时中断时引擎随报错把思考末尾一段交过来，按组记下来，中断卡片下折叠展示。
    const gid = runningTurn?.turn.group.id ?? curGroup?.id;
    if (gid !== undefined && detail?.reasoningTail !== undefined) interruptedReasoningTail.value.set(gid, detail.reasoningTail);
  },
  onNotice: notify,
  onDiscardDraft() {
    if (!curGroup || !runningTurn) return;
    curParser?.rollbackTx();
    setTurnParser(runningTurn.candidate, curGroup, isE13Ablation(runningTurn.turn.options.ablation ?? ABLATION_DEFAULT));
  },
  // 142b：onDone 是 async——引擎会等它 resolve 才记回合结束；里面的 saveTurnCandidate 等写盘落袋才报 saved。
  async onDone(raw, complete, assistantIndex, noteSaved, attempt, audit) {
    const running = runningTurn;
    if (!running || !attempt || attempt.logicalId !== running.turn.options.logicalId || attempt.attemptId !== running.attemptId) return;
    const { turn, candidate } = running;
    let result: 'saved' | 'conflict' | 'failed' | undefined;
    let parsedBlocks: readonly GameBlock[] | null = null;
    const partial = !complete && !!raw.trim() && !!curParser;
    if (partial) {
      curParser!.finishPartial();
      candidate.messages.push({ role: 'assistant', content: raw, silent: true });
      assistantIndex = candidate.messages.length - 1;
      parsedBlocks = turn.group.blocks;
      try { result = await saveTurnCandidate(turn.head, state.value, candidate); } catch { result = 'failed'; }
    }
    if (complete && assistantIndex !== undefined && curParser) {
      try { curParser.push('', true); } catch { /* 解析收尾失败不拦存档：正文已出，先保住本轮。 */ }
      // 每轮结束后程序侧提取注册：读本轮已解析的 [关系]/[背包]/[卷宗] 落册，不靠模型调工具；
      // 在存档写入之前跑，提取得的条目随本轮一起保存（2026-11-30 治本修图鉴不注册）
      // v1.3.123：各步独立兜底——任一步失败只丢该步的附加内容，不丢正文、不拦存档。
      // 此前一个 try 包住全部，任一步抛错就整轮按 failed 丢掉，已出的正文也跟着没了。
      try { extractTurnRegistrations(candidate); } catch { /* 提取失败不拦存档 */ }
      // 历史摘要：本轮人生戏完成即提一行，存在候选存档里随本轮一起提交；旧轮以后凭它代替原文
      try { writeHistorySummary(candidate, assistantIndex); } catch { /* 摘要失败不拦存档 */ }
      // 未了结的钩子与承诺：按本轮 [摘要] 块立新账、标了结，随本轮一起保存（v1.3.25）
      try { updateOpenItems(candidate, assistantIndex); } catch { /* 未了结失败不拦存档 */ }
      parsedBlocks = turn.group.blocks;
      try { result = await saveTurnCandidate(turn.head, state.value, candidate); } catch { result = 'failed'; }
    }
    if (complete || audit?.toolDenials?.length) auditDirectorTurn({ turnId: attempt.attemptId, raw, blocks: parsedBlocks, audit,
      previousChoices: running.turn.options.choice?.selected.map(item => item.title),
      properNames: () => [protagonistName(candidate)], characterCores: () => characterCores(peekTujian(candidate)),
      // v1.3.104：审计按轮次区分——turn.create 只在用户提交创角表单后那一轮存在，
      // 该轮先把 candidate.phase 置 'life' 再发首轮正文，即开场轮；
      // 创角表单生成那轮 turn.create 未设、candidate.phase 仍是 'character'。
      // 必须用 candidate.phase，不能用 state.value.phase（onDone 时 state.value
      // 还是上一轮的旧状态，开场轮的 state.value.phase 仍是 'character'）。
      roundKind: turn.create ? 'opening' : candidate.phase === 'character' ? 'creation' : 'prose' });
    if (result === 'saved') {
      // v1.3.123：本轮已存上，首轮中断时记进 failedTurnGroups 的本组不再是失败组——
      // 不清掉的话，下次发消息时 discardFailedTurn 会把这组（已存好的正文）从界面上删掉。
      failedTurnGroups = failedTurnGroups.filter(g => g !== turn.group && g !== turn.userGroup);
      const previous = state.value;
      if (turn.create) for (const block of turn.create.source.blocks) {
        if (block.type === 'form') block.done = true;
      }
      curParser?.commitTx();
      carryTurnImages(state.value, candidate);
      if (running.retry) {
        if (portrait.value?.state === state.value && portrait.value.name === protagonistName(candidate)) {
          portrait.value = { ...portrait.value, state: candidate };
        }
        portraitDeferredHead = candidate;
      }
      state.value = candidate;
      turn.group.assistantIndex = assistantIndex;
      if (partial && running.error) turn.group.blocks.push({ id: ++thinkSeq, type: 'error', text: running.error.replace('本轮未保存', '已保存已输出的内容') });
      noteSaved?.();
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
      const sameHead = turnHeadMatches(turn.head, state.value);
      const conflict = result === 'conflict' || !sameHead;
      if (conflict) notify('存档已变化，本轮未保存。');
      const message = !sameHead ? '存档已变化，本轮未保存。'
        : result === 'failed' ? '存档写入失败，本轮未保存。请检查本机存储空间。'
        : running.error ?? '本轮未完成，未保存。';
      if (sameHead && turn.create) for (const block of turn.create.source.blocks) {
        if (block.type === 'form') block.done = false;
      }
      // v1.3.123：保存失败也不抹掉已流出的正文——错误块追加在已出块后面，玩家至少能读到本轮正文，再点重试。
      // 此前整组只剩一个错误块，已出的正文直接没了（2026-12-06 第 23 轮：诊断明明显示已出正文，界面上却什么都没有）。
      turn.group.blocks = [...turn.group.blocks.filter(b => b.type !== 'error'), { id: ++thinkSeq, type: 'error', text: sameHead && attempt.toolWrites && !attempt.canRetry
        ? `${message} 本轮调用过可能产生副作用的工具，请继续剧情。` : message }];
      failedTurnGroups = turn.userGroup ? [turn.userGroup, turn.group] : [turn.group];
      if (!complete && attempt.canRetry && sameHead && !hasPendingTurnImages(state.value)) retryTurn.value = turn;
      if (conflict || (storyVisible() && (result === 'failed' || running.error || complete))) {
        playSound('failure');
      }
    }
    runningTurn = null;
    curParser = null; curGroup = null;
  },
  // Stage 1 内核：打算清单只听这里更新。收尾那次 onPlanChange 到时 curGroup 已清，沿用本轮的组。
  onPlanChange(s) {
    kernelPlan.value = s;
    const gid = curGroup?.id ?? runningTurn?.turn.group.id;
    if (gid !== undefined) kernelPlanGroupId.value = gid;
  },
});
// 世界设定功能暂时关闭：不向引擎提供任何世界设定（恢复时改回 () => getWorlds().items）
engine.getWorlds = () => [];
engine.lockStaleForms = () => {
  for (const g of groups) {
    if (g === curGroup) continue;
    for (const b of g.blocks) {
      if ((b.type === 'choices' || b.type === 'proposal' || b.type === 'form') && !(b as { done?: boolean }).done) (b as { done?: boolean }).done = true;
    }
  }
};

// 表单提交遇流式中：等本轮结束再发（对齐 v59 submitForm 的等待）
function sendWhenIdle(text: string) {
  if (text === '【重新开始】' && state.value.ended && !engine.streaming) {
    startNew();
    return;
  }
  if (!engine.streaming) { send(text); return; }
  const target = activeSlot();
  clearInterval(formSendTimer);
  formSendTimer = setInterval(() => {
    if (activeSlot() !== target) { clearInterval(formSendTimer); return; }
    if (!engine.streaming) { clearInterval(formSendTimer); send(text); }
  }, 300);
}

function choiceActive(group: Group) {
  const index = group.assistantIndex;
  return genreSupported.value && state.value.phase === 'life' && transport.value === 'idle' && !state.value.ended
    && groups.at(-1)?.id === group.id && index !== undefined
    && index === state.value.messages.length - 1 && state.value.messages[index]?.role === 'assistant';
}

function submitChoice(group: Group, text: string, submission: ChoiceSubmission) {
  if (!choiceActive(group) || group.assistantIndex === undefined) return;
  send(text, { choice: { ...submission, sourceIndex: group.assistantIndex } });
}

// 落笔定命：收齐同组未交表单，一次发出（对齐 v59 finalize）
function onFinalize(block: GameBlock) {
  if (engine.streaming || state.value.phase !== 'character' || (block as { done?: boolean }).done) return;
  const g = groups.find(gr => gr.blocks.includes(block));
  if (!g || g.assistantIndex !== state.value.messages.length - 1) return;
  const selection = spiritForm.value?.group === g ? spiritForm.value : null;
  if (selection && !selection.label) {
    notify(selection.usesCustom ? '请填写自定义灵根名称' : '请先选择灵根');
    return;
  }
  const parts: string[] = [];
  for (const b of g.blocks) {
    if (b.type === 'form' && !b.done && b !== selection?.custom) {
      const v = collectForm(b, b === selection?.root ? selection.label : undefined);
      if (v) parts.push(v);
    }
  }
  if (!parts.length) { notify('先把创角内容填完再定案'); return; }
  const answers: Record<string, string> = {};
  for (const part of parts) {
    const match = /^【(?:输入|单选|下拉|多选|滑块)】([^：\n]+)：([\s\S]+)$/u.exec(part);
    if (!match) continue;
    const key = matchCreationField(match[1], genre.value.fields);
    if (key) answers[key] = match[2];
  }
  if (selection?.label) answers.灵根 = selection.label;
  send(parts.join('\n'), {}, { source: g, answers });
}

async function runTurn(turn: PendingTurn, retry: boolean) {
  const candidate = reactive(JSON.parse(turn.head.baseline) as GameState);
  if (turn.create) {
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
    registerProtagonist(candidate);
    registerFamilyFromRelations(candidate);
    // v1.3.110：企划轮已删——创角定案后直接写第一章正文，不停、不等拍板。
  }
  runningTurn = { turn, candidate, retry };
  portraitDeferredHead = retry ? state.value : undefined;
  curGroup = turn.group;
  setTurnParser(candidate, curGroup, isE13Ablation(turn.options.ablation ?? ABLATION_DEFAULT));
  if (retry) void engine.retry(candidate, turn.text, turn.options);
  else void engine.send(candidate, turn.text, turn.options);
}

function confirmRetry(turn: PendingTurn) {
  if (engine.streaming || retryTurn.value !== turn) return;
  askConfirm({
    title: '重试本轮？', body: '将用原行动和附件重新请求一次，接口可能再次计费。', confirmText: '重试',
    action() {
      if (engine.streaming || retryTurn.value !== turn) return;
      retryTurn.value = null;
      if (!turnHeadMatches(turn.head, state.value) || hasPendingTurnImages(state.value)) {
        notify('本轮已不能重试，请继续剧情。');
        return;
      }
      failedTurnGroups = [];
      void runTurn(turn, true);
    },
  });
}

function send(text: string, opts: TurnOptions = {}, create?: PendingTurn['create']) {
  const t = text.trim();
  if (!genreSupported.value) { notify('当前版本不认识这个题材，可在存档管理导出。'); return; }
  if (engine.streaming) { engine.paused ? engine.resume() : engine.pause(); return; }
  const imgs = (opts.images || []).filter(u => typeof u === 'string' && u.startsWith('data:image/'));
  if (!t && !imgs.length) return;
  if (state.value.ended) { notify('此生已终。点「重新开始」或到存档管理开新人生'); return; }
  clearInterval(formSendTimer);
  discardFailedTurn();
  // 无文字仅附图：并入上一条带图消息（对齐 v59）
  if (!t && imgs.length && !opts.silent) {
    const lastUser = [...state.value.messages].reverse().find(m => m.role === 'user' && !m.silent && (m.images?.length || m.image));
    if (lastUser) {
      lastUser.images = [...imgs, ...(lastUser.images || (lastUser.image ? [lastUser.image] : []))];
      delete lastUser.image;
      const saved = saveState(state.value);
      rebuildFeed();
      pendingImages.value = [];
      if (saved) notify('已并入上一条消息的图片');
      else notifyFailure('附图写入存档失败，请检查本机存储空间。');
      return;
    }
  }
  const head = captureTurnHead(state.value);
  if (!head) {
    notifyFailure('当前没有可用存档槽，本轮未发送。');
    return;
  }
  // 078b-3 E13：配置在轮次创建时快照一次（开关开则传 E13 预设，关则不传、引擎取默认）；同一轮内不许中途变卦。
  const ablation = opts.ablation ?? (isSettlementExperimentEnabled() ? ABLATION_PRESETS.E13 : undefined);
  const options: TurnOptions = {
    ...opts, images: imgs, choice: opts.choice ? JSON.parse(JSON.stringify(opts.choice)) : undefined,
    logicalId: Symbol(), slotId: head.slot.id,
    allowRetry: opts.allowRetry !== false && head.disk !== undefined && !hasPendingTurnImages(state.value),
    ...(ablation ? { ablation } : {}),
  };
  const userGroup = opts.silent ? undefined : ensureGroup(t, imgs);
  void runTurn({ head, text, options, userGroup, group: ensureGroup(), create }, false);
  input.value = '';
  nextTick(resizeInput);
  pendingImages.value = [];
}

/* —— 附图（压缩到 800px JPEG，对齐 v59 compressImage） —— */
function compressImage(file: File): Promise<string> {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const MAX = 800;
        let w = img.width, h = img.height;
        const sc = Math.min(1, MAX / Math.max(w, h));
        w = Math.max(1, Math.round(w * sc)); h = Math.max(1, Math.round(h * sc));
        const cv = document.createElement('canvas');
        cv.width = w; cv.height = h;
        cv.getContext('2d')!.drawImage(img, 0, 0, w, h);
        URL.revokeObjectURL(url);
        res(cv.toDataURL('image/jpeg', 0.8));
      } catch (e) { URL.revokeObjectURL(url); rej(e as Error); }
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('decode failed')); };
    img.src = url;
  });
}

async function onImgPick(e: Event) {
  imgPickAt = Date.now();
  const inp = e.target as HTMLInputElement;
  const files = [...(inp.files || [])];
  inp.value = '';
  if (!files.length) return;
  if (engine.streaming) { notify('生成中，稍后再附图'); return; }
  if (files.some(f => !f.type || !f.type.startsWith('image/'))) { notify('请选择图片文件'); return; }
  try {
    const ds = await Promise.all(files.slice(0, Math.max(0, 9 - pendingImages.value.length)).map(compressImage));
    pendingImages.value = pendingImages.value.concat(ds).slice(0, 9);
  } catch { notify('图片处理失败'); }
}
function removeImg(i: number) { pendingImages.value.splice(i, 1); }

// 附图 1.5 秒未弹出选图提示（对齐 v59：内嵌浏览器会拦截文件选择）
let imgPickAt = 0;
function onImgBtnClick() {
  const clicked = Date.now();
  setTimeout(() => { if (imgPickAt < clicked) notify('请用系统浏览器打开本页再附图'); }, 1500);
}

function resizeInput() {
  const textarea = inputEl.value;
  if (!textarea) return;
  textarea.style.height = 'auto';
  if (!textarea.clientWidth) return;
  textarea.style.height = `${textarea.scrollHeight}px`;
}
watch(inputEl, resizeInput, { flush: 'post' });

let lastComposerAt = 0;

function onSend() {
  // 发送节流 400ms（对齐 v59 composerSend）
  const now = Date.now();
  if (now - lastComposerAt < 400) return;
  lastComposerAt = now;
  if (engine.streaming) { engine.paused ? engine.resume() : engine.pause(); return; }
  // 空框点箭头：有提示句时发出当前提示句（v63），否则静默继续剧情
  if (!input.value.trim() && !pendingImages.value.length) {
    if (!state.value.messages.length && !failedTurnGroups.length) { notify('先载入存档或点「开始新的人生」'); return; }
    if (state.value.ended) { notify('此生已终。点「重新开始」或到存档管理开新人生'); return; }
    if (state.value.phase !== 'life' && prLive.value && prCurrent.value) { send(prCurrent.value.text); return; }
    send('继续', { silent: true });
    return;
  }
  send(input.value, { images: pendingImages.value });
}

/* —— 输入框提示句轮换（对齐 v63/v65/v67 PromptRotator） —— */
const PR_DEFAULTS = [
  { text: '查看我的状态', icons: ['相'] },
  { text: '清点行囊', icons: ['囊'] },
  { text: '推演下一步', icons: ['卦'] },
  { text: '四处走走看看', icons: ['行'] },
];
const TONE_ICON: Record<string, string> = { 锐: '锐', 稳: '稳', 缓: '缓', 险: '险', sharp: '锐', steady: '稳', gentle: '缓', risk: '险', danger: '险' };
const prIndex = ref(0);
const prTick = ref(0);
const prMenuOpen = ref(false);
const prMoreEl = ref<HTMLElement | null>(null);
const imgInputEl = ref<HTMLInputElement | null>(null);
const cameraInputEl = ref<HTMLInputElement | null>(null);
const prItems = computed(() => {
  // v67：抓最后一幕选项标题（最多 4 条，tone 映射墨章），无选项退回默认四条
  for (let i = groups.length - 1; i >= 0; i--) {
    if (state.value.phase === 'life' && !choiceActive(groups[i])) break;
    const cb = groups[i].blocks.find(b => b.type === 'choices') as { items?: { title: string; tone: string }[] } | undefined;
    if (cb?.items?.length) {
      return cb.items.slice(0, 4).map(it => ({ text: it.title, icons: [TONE_ICON[it.tone] || '策'] }));
    }
  }
  return PR_DEFAULTS;
});
const prLive = computed(() => transport.value !== 'running' && prItems.value.length > 0);
const prCurrent = computed(() => prItems.value[prIndex.value % (prItems.value.length || 1)] || null);
const prChars = computed(() => Array.from(prCurrent.value?.text || ''));
let prTimer: ReturnType<typeof setTimeout> | null = null;
function prSchedule() {
  if (prTimer) { clearTimeout(prTimer); prTimer = null; }
  prTimer = setTimeout(() => {
    if (document.hidden || input.value || transport.value === 'running') { prSchedule(); return; }
    if (prItems.value.length < 2 || !prLive.value) { prSchedule(); return; }
    prIndex.value = (prIndex.value + 1) % prItems.value.length;
    prTick.value++;
    prSchedule();
  }, 2600);
}
watch(() => transport.value, v => { if (v !== 'running') { prIndex.value = 0; prTick.value++; } prSchedule(); });
watch(() => prItems.value.map(i => i.text).join('\n'), () => { prIndex.value = 0; if (transport.value !== 'running') prTick.value++; prSchedule(); });
function onPrTab() {
  // 空输入按 Tab 把提示句填进来（桌面）
  if (!input.value && prLive.value && prCurrent.value) input.value = prCurrent.value.text;
}
function prToggleMenu() { prMenuOpen.value = !prMenuOpen.value; }
function prPick(kind: string) {
  prMenuOpen.value = false;
  onImgBtnClick(); // 附图 1.5 秒未弹出选图提示（内嵌浏览器会拦截文件选择）
  if (kind === 'camera') cameraInputEl.value?.click();
  else imgInputEl.value?.click();
}
function prOutside(e: PointerEvent) { if (prMenuOpen.value && !prMoreEl.value?.contains(e.target as Node)) prMenuOpen.value = false; }
function prEsc(e: KeyboardEvent) { if (e.key === 'Escape') prMenuOpen.value = false; }
watch(prMenuOpen, open => {
  const fn = open ? 'addEventListener' : 'removeEventListener';
  document[fn]('pointerdown', prOutside as EventListener, true);
  document[fn]('keydown', prEsc as EventListener);
});
onBeforeUnmount(() => {
  invalidateTurn();
  pauseThinkingTime();
  if (statusTimer) clearTimeout(statusTimer);
  if (prTimer) clearTimeout(prTimer);
  document.removeEventListener('pointerdown', prOutside as EventListener, true);
  document.removeEventListener('keydown', prEsc as EventListener);
});

/* —— 存档与开局 —— */
async function boot() {
  // 142 号：启动先等存档后端定好并载入（IDB 有档用 IDB、旧档自动搬、都没有走 IDB），再进游戏状态。
  await bootSaves();
  // P1-5：存档损坏保护态——读档失败时界面顶部提示，整个会话停止写入。
  savesCorrupt.value = isSavesCorrupt();
  if (savesCorrupt.value) notify('存档读不出来，已停止写入，请先导出/备份。');
  refreshResumeAvailability();
  const loaded = loadState();
  state.value = loaded || newGameState();
  screen.value = state.value.messages.length ? 'game' : 'home';
  rebuildFeed();
  // P1-1：挂起轮恢复必须在异步 boot 完成、state 与当前槽都就位之后判定。
  // 旧代码放在 onMounted 里同步判 state.messages.length，此刻 bootSaves 还没回来，恒为 0，恢复永不触发。
  const slot = activeSlot();
  if (slot) resumeSuspendedTurnForSlot(engine, state.value, slot.id, loadSuspendedTurn());
}

function rebuildFeed() {
  invalidateTurn();
  groups.length = 0;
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
      ensureGroup(text, imgs);
    } else if (m.role === 'assistant') {
      const g = ensureGroup();
      g.assistantIndex = i;
      const parser = new BlockParser(newCtx(state.value, i, isSettlementMessage(m.content)));
      if (m.silent) { parser.push(m.content); parser.finishPartial(); }
      else parser.push(m.content, true);
      g.blocks = (parser as unknown as { ctx: ParseCtx }).ctx.blocks;
    }
  }
}

/* —— 应用内确认弹层（替代原生 confirm）：清空与重新开始共用一个弹层，不同文案 —— */
const confirmDlg = reactive({ open: false, title: '', body: '', danger: false, confirmText: '确认', action: null as null | (() => void) });
function askConfirm(opts: { title: string; body: string; danger?: boolean; confirmText?: string; action: () => void }) {
  confirmDlg.title = opts.title;
  confirmDlg.body = opts.body;
  confirmDlg.danger = !!opts.danger;
  confirmDlg.confirmText = opts.confirmText || '确认';
  confirmDlg.action = opts.action;
  confirmDlg.open = true;
}
function onConfirmDialog() {
  confirmDlg.open = false;
  const act = confirmDlg.action;
  confirmDlg.action = null;
  act?.();
}

function startNew(picked?: GenreId, mechanism?: MechanismId) {
  if (!picked) { genrePickerOpen.value = true; return; }
  genrePickerOpen.value = false;
  if (engine.streaming) { notify('生成中，请等这轮结束或先停止再开新局'); return; }
  // 已有进度时先确认（对齐 v59 newGame askConfirm）
  if (state.value.messages?.length) {
    askConfirm({
      title: '重新开始人生？',
      body: '当前存档会被新的人生覆盖。可在存档管理先切换或导出备份。',
      danger: true, confirmText: '重新开始',
      action: () => void doStartNew(picked, mechanism),
    });
    return;
  }
  void doStartNew(picked, mechanism);
}
async function doStartNew(picked: GenreId, mechanism?: MechanismId) {
  invalidateTurn();
  if (!activeSlot()) newSlot('存档一');
  const next = newGameState(picked, mechanism);
  next.updatedAt = new Date().toISOString();
  const head = captureTurnHead(state.value);
  if (!head || (await saveTurnCandidate(head, state.value, next)) !== 'saved') {
    notifyFailure('无法保存新的人生，当前存档未覆盖。');
    return;
  }
  state.value = next;
  groups.length = 0;
  screen.value = 'game';
  activeTab.value = 'story';
  refreshResumeAvailability();
  send(creationRequest(picked));
}

function continueGame() {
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
  rebuildFeed();
  screen.value = 'game';
  activeTab.value = 'story';
  if (!loaded.messages.length && loaded.phase === 'character') send(creationRequest(loaded.genre));
  else notify('已接续前缘');
}

function clearSave() {
  if (engine.streaming) { notify('生成中，暂不能清空存档'); return; }
  askConfirm({
    title: '清空当前存档？',
    body: '此操作不可恢复。',
    danger: true, confirmText: '清空',
    action: doClearSave,
  });
}
function doClearSave() {
  invalidateTurn();
  const slot = activeSlot();
  if (slot) slot.state = newGameState();
  state.value = newGameState();
  saveState(state.value);
  groups.length = 0;
  screen.value = 'home';
  refreshResumeAvailability();
  notify('存档已清空');
}

function onSavesLoad(enterGame: boolean) {
  settingsOpen.value = false;
  settingsPage.value = 'root';
  const loaded = loadState();
  state.value = loaded || newGameState();
  rebuildFeed();
  if (!loaded?.messages.length) {
    screen.value = 'home';
  } else if (enterGame) {
    screen.value = 'game';
  }
  refreshResumeAvailability();
  activeTab.value = 'story'; // 从存档页载入后回到叙页；空档落山门时该值在首页不生效，开局后仍指向叙页
}

onBeforeUnmount(() => {
  onFeedTouchEnd();
  window.removeEventListener('resize', closeCtxMenu);
  window.visualViewport?.removeEventListener('resize', closeCtxMenu);
  window.visualViewport?.removeEventListener('scroll', closeCtxMenu);
  navQuery.removeEventListener('change', onNavBreakpoint);
  railWideQuery.removeEventListener('change', onRailBreakpoint);
  railMidQuery.removeEventListener('change', onRailBreakpoint);
  if (navSwingTimer) window.clearTimeout(navSwingTimer);
  if (railSwingTimer) window.clearTimeout(railSwingTimer);
  if (tabSwingTimer) window.clearTimeout(tabSwingTimer);
  cancelJumpScroll();
  unbindVisibilityPause?.();
});

let unbindVisibilityPause: (() => void) | null = null;

onMounted(() => {
  void boot();
  applyTheme();
  setupDockMorph();
  // v1.3.82：切后台自动暂停、切回来自动续（只续切后台造成的暂停）。
  unbindVisibilityPause = bindVisibilityAutoPause(engine);
  // v1.3.95 第 15 项：刷新/关页时挂起正在跑的轮（先落盘再取消，不发终结事件）；
  // 启动时若有被挂起的轮（同一槽、有进度），按同一 turnId 恢复它。
  window.addEventListener('pagehide', onPageHideSuspend);
  window.addEventListener('resize', closeCtxMenu);
  window.visualViewport?.addEventListener('resize', closeCtxMenu);
  window.visualViewport?.addEventListener('scroll', closeCtxMenu);
  navQuery.addEventListener('change', onNavBreakpoint);
  railWideQuery.addEventListener('change', onRailBreakpoint);
  railMidQuery.addEventListener('change', onRailBreakpoint);
});
onBeforeUnmount(disposeTheme);
onBeforeUnmount(disposeDockMorph);
// v1.3.95 第 15 项：卸载时撤掉挂起监听。
onBeforeUnmount(() => window.removeEventListener('pagehide', onPageHideSuspend));

/** v1.3.95 第 15 项：页面被藏起/刷新/关闭时，正在跑的轮先落盘再挂起；没在跑时是空操作。 */
function onPageHideSuspend() {
  engine.suspendCurrentTurn('pagehide');
}

const sendIconPath = computed(() => {
  if (transport.value === 'running') return 'M8 5h3v14H8zM13 5h3v14h-3z';
  if (transport.value === 'paused') return 'M7 5l12 7-12 7z';
  return input.value.trim() ? 'M5 12h14M12 5l7 7-7 7' : 'M8 5v14l11-7z';
});
const sendLabel = computed(() => transport.value === 'running' ? '暂停' : transport.value === 'paused' ? '继续' : '发送');
</script>

<template>
  <div ref="appRoot" class="app" :style="[paperScene(screen === 'home', background, backgroundBlurPreview ?? background.blur), { '--composer-height': `${composerHeight}px` }]" data-wanshi="vue3" @click.capture="unlockSound" @keydown.capture="unlockSound" @pointerup.capture="unlockSound" @click="ctxOpen = false">
    <div v-if="screen !== 'home'" class="paper-scene" aria-hidden="true">
      <div class="paper-paint"></div>
      <div class="paper-wash"></div>
    </div>
    <div class="grain" aria-hidden="true"></div>

    <main v-if="screen === 'home'" class="gate-home">
      <div v-if="savesCorrupt" class="gate-corrupt-notice" role="alert">存档读不出来，已停止写入，请先导出/备份。损坏的原始存档已另存，修好前不要新建存档覆盖。</div>
      <div class="gate-scroll"><div class="gate-menu">
      <div class="gate-heading">
        <h1>种种</h1>
      </div>
      <div class="gate-actions">
        <button type="button" class="gate-start" @click="startNew()"><span>开始新的人生</span></button>
        <button type="button" class="gate-resume" :disabled="!hasAnySave" @click="continueGame"><span>续接前缘</span></button>
        <div class="gate-tools">
          <button type="button" @click="openSettingsSave()">存档管理</button>
          <button type="button" @click="settingsOpen = true">设置</button>
        </div>
      </div>
      </div></div>
    </main>

    <section v-else class="game-shell active" :class="{ 'custom-background': customGameBackground, 'nav-swing-desktop': navSwing === 'desktop', 'nav-swing-mobile': navSwing === 'mobile', 'rail-swinging': railSwing, 'tab-swinging': tabSwing }" :aria-label="`${genre.label}人生`">
      <div v-show="activeTab === 'story'" class="tab-pane" :class="{ 'drawer-open': drawerOpen }">
      <!-- 顶部渐进模糊遮罩：按绽发的 .pblur 源码原样移植，5 层、最大模糊 38；绽：再往上提一点、范围再扩大一点点，两边差不多（上提 8px、高度 76→84）；113 后模糊盖住顶栏，改到底层（Pblur z-index:1），顶栏按钮不许再被糊住；旧顶栏按钮已撤，再上提 8px、高度 84→92，底边仍贴顶栏底 -->
      <Pblur :height="92" :max-blur="38" :layers="5" :top="-16" />
      <header class="story-bar">
        <button ref="menuButton" type="button" class="story-bar__menu" aria-label="打开菜单" :aria-expanded="drawerOpen" @click="openDrawer"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4.5 8.5h15M4.5 15.5h9.5"/></svg></button>
        <button type="button" class="story-bar__title-button" @click="openDrawer"><span class="story-bar__title"><em>{{ storyHead.volume === '序' ? '序' : storyHead.turn }}</em><span>{{ storyHead.title }}</span></span></button><span></span>
      </header>
        <div v-if="screen === 'game'" class="story-drawer-layer" :class="{ open: drawerOpen }" :aria-hidden="!drawerOpen" :inert="!drawerOpen">
          <div class="story-drawer-shade" @click="closeDrawer()"></div>
          <aside class="story-drawer" aria-label="叙事菜单" @touchstart.passive="drawerTouchStart" @touchend="drawerTouchEnd">
            <div v-if="toast && drawerPage === 'model'" class="drawer-toast" role="status">{{ toast }}</div>
            <div class="story-drawer-track" :class="{ 'show-model': drawerPage === 'model' }">
              <div class="story-drawer-page">
                <div class="story-drawer-header"><button ref="drawerClose" type="button" aria-label="关闭菜单" @click="closeDrawer()">×</button></div>
                <div class="story-drawer-scroll">
                  <section class="drawer-card"><div class="drawer-kicker">{{ storyHead.volume }} · {{ storyHead.turn }}</div><h2>{{ storyHead.title }}</h2>
                    <div class="drawer-card-row"><small>此地</small><span>{{ storyRail.place }} {{ storyRail.clock }}</span></div>
                    <div class="drawer-card-row"><small>此身</small><span>{{ storyRail.name }} · {{ storyRail.meta }}</span></div>
                    <div class="drawer-card-row"><small>近日</small><span>{{ storyRail.recent.length ? storyRail.recent.join('；') : '尚无记下的关键事。' }}</span></div>
                  </section>
                  <section class="drawer-group"><h3>本 卷</h3><button @click="drawerAction(() => activeTab = 'reader')"><BookOpenText /><span>阅卷</span></button><button @click="drawerAction(openSettingsSave)"><Archive /><span>存档</span></button></section>
                  <section class="drawer-group"><h3>偏 好</h3><button @click="openModelPage"><Gem /><span>模型</span><small>{{ narrativeApi?.model }}</small><b>›</b></button><button @click="drawerAction(openDrawerTypography)"><Type /><span>排版</span><small>{{ typoValue }}</small><b>›</b></button></section>
                </div>
                <div class="drawer-bottom"><button @click="drawerAction(() => openSettingsAt())"><Settings /><span>设置</span><small>v1.3.132</small></button></div>
              </div>
              <div class="story-drawer-page"><div class="story-drawer-header"><button type="button" aria-label="返回菜单" @click="drawerBack">‹</button><strong>模型</strong></div>
                <div class="story-drawer-scroll drawer-model"><h3>当 前 可 用</h3><ModelSwitchList v-if="narrativeApi" :profile="narrativeApi" :entries="chipModelEntries ?? undefined" @select="selectDrawerModel" @open-settings="drawerAction(openSettingsApi)" /><p>点一下就切换，从下一段开始生效，已写好的内容不变。</p></div>
                <div class="drawer-bottom"><button @click="drawerAction(openSettingsApi)"><Settings /><span>管理模型与接口</span><b>›</b></button></div>
              </div>
            </div>
          </aside>
        </div>
      <div ref="storyFeed" class="feed" @scroll.passive="onFeedScroll" @wheel.passive="onFeedUserScroll" @contextmenu="onFeedContext" @touchstart.passive="onFeedTouchStart" @touchend.passive="onFeedTouchEnd" @touchmove.passive="onFeedTouchEnd" @touchcancel.passive="onFeedTouchEnd">
        <div ref="feedInner" class="feed-inner">
          <div v-if="!groups.length" class="empty-hint">
            <span class="hint-mark">☯</span>山门未启，先说一句你想如何开始。<br>每一步由你自己决定。
          </div>
          <template v-for="g in groups" :key="g.id">
            <div v-if="g.userText || g.userImages.length" class="message user-message" :class="{ 'has-stack': g.userImages.length }">
              <UStack v-if="g.userImages.length" :images="g.userImages" />
              <template v-if="g.userText">{{ g.userText }}</template>
            </div>
            <div class="assistant-group message" :class="{ 'has-final': g.blocks.some(b => b.type === 'form' && b.kind === 'finalize') }">
              <template v-for="b in g.blocks" :key="b.id">
                <BlockRenderer
                  :block="b" :state="state" :streaming="transport !== 'idle'"
                  :spirit-form="spiritForm?.group === g ? spiritForm : undefined"
                  :choice-active="b.type === 'choices' && choiceActive(g)"
                  @send="sendWhenIdle" @choice="(text, submission) => submitChoice(g, text, submission)" @finalize="onFinalize"
                />
              </template>
              <button v-for="event in milestonesFor(g)" :key="`story-milestone-${event.id}`" type="button" class="story-milestone" :aria-label="`回看剧情：${event.summary}`" @click="onMilestoneClick($event, event)">
                <span class="story-milestone-tag">里程碑</span><span>{{ event.summary }}</span><span class="story-milestone-link" aria-hidden="true">回看 ↗</span>
              </button>
              <div v-if="g.thinking" class="generation-status block">
                <span class="ai-status">{{ statusTyped }}<span class="st-cursor" aria-hidden="true"></span></span>
                <span class="status-timer">{{ thinkingTime }}</span>
              </div>
              <div v-if="kernelPlan && kernelPlanGroupId === g.id && (g.thinking || kernelPlan.status === 'interrupted')" class="kernel-plan block">
                <ul>
                  <li v-for="item in kernelPlan.items" :key="item.id" :class="item.status">
                    <span class="kp-mark" aria-hidden="true">{{ item.status === 'complete' ? '✓' : item.status === 'in_progress' ? '…' : '·' }}</span>
                    <span>{{ item.label }}</span>
                  </li>
                </ul>
                <ul v-if="kernelPlan.modelPlan?.length">
                  <li v-for="item in modelPlanItems" :key="item.id" :class="item.status">
                    <span class="kp-mark" aria-hidden="true">{{ item.status === 'complete' ? '✓' : item.status === 'in_progress' ? '…' : '·' }}</span>
                    <span>{{ item.label }}</span>
                  </li>
                </ul>
                <p v-if="kernelPlan.status === 'interrupted'" class="kp-interrupted">中断于{{ kernelInterruptedLabel }}<span v-if="kernelPlan.endReason">（{{ kernelPlan.endReason }}）</span></p>
              </div>
              <button v-if="retryTurn?.group.id === g.id" type="button" class="error-note block" @click="confirmRetry(retryTurn)">重试本轮</button>
              <details v-if="interruptedReasoningTail.has(g.id) && g.blocks.some(b => b.type === 'error')" class="thinking-peek block">
                <summary>他刚才在想什么</summary>
                <p v-if="interruptedReasoningTail.get(g.id)">{{ interruptedReasoningTail.get(g.id) }}</p>
                <p v-else>这轮没留下思考记录</p>
              </details>
            </div>
          </template>
          <details v-if="pendingList.length" class="thinking-peek block">
            <summary>待核对（{{ pendingList.length }}）</summary>
            <p v-for="item in pendingList" :key="item.id"><span v-if="item.raw">{{ item.raw }} —— </span>{{ item.reason }} <button type="button" class="mini-btn" @click="closePending(item)">已解决</button></p>
          </details>
          <details v-if="closedPendingList.length" class="thinking-peek block">
            <summary>已解决（{{ closedPendingList.length }}，可撤销）</summary>
            <p v-for="item in closedPendingList" :key="item.id"><span v-if="item.raw">{{ item.raw }} —— </span>{{ item.reason }} <button type="button" class="mini-btn" @click="reopenPending(item)">撤销</button></p>
          </details>
        </div>
      </div>
      <p v-if="!genreSupported" class="empty-hint">当前版本不支持存档题材 {{ state.genre }}，请使用存档管理导出。</p>
      <div v-else ref="composerWrap" class="composer-wrap">
        <button type="button" :class="['jump-bottom', { 'is-hidden': !showJump }]" aria-label="回到底部" title="回到底部" @click="jumpToBottom(true)">
          <ArrowDownToLine :size="16" aria-hidden="true" />
        </button>
        <div class="img-preview" v-show="pendingImages.length">
          <div v-for="(src, i) in pendingImages" :key="i" class="img-thumb">
            <img :src="src" alt="待发送图片" />
            <button type="button" aria-label="移除图片" @click="removeImg(i)">×</button>
          </div>
        </div>
        <form class="composer" @submit.prevent="onSend">
          <span class="pr-slot">
            <span v-show="!input" class="pr-view" aria-hidden="true">
              <Transition name="pr-line">
                <span v-if="prLive && prCurrent" :key="prTick" class="pr-line">
                  <span v-if="prCurrent.icons?.length" class="pr-icons">
                    <span v-for="(ic, k) in prCurrent.icons" :key="k" class="pr-icon" :style="{ '--k': k }">{{ ic }}</span>
                  </span>
                  <span class="pr-text">
                    <span class="pr-base">{{ prCurrent.text }}</span>
                    <span class="pr-ink"><span v-for="(c, k) in prChars" :key="k" :style="{ '--i': k }">{{ c }}</span></span>
                  </span>
                </span>
                <span v-else key="ph" class="pr-line pr-ph"><span class="pr-base">说说你想做什么……</span></span>
              </Transition>
            </span>
            <textarea
              ref="inputEl" v-model="input" rows="1" maxlength="2000"
              placeholder="" aria-label="输入行动" @keydown.enter.exact.prevent="onSend" @keydown.tab.prevent="onPrTab" @input="resizeInput" @focus="expandDock"
            ></textarea>
          </span>
          <span v-if="transport === 'idle'" ref="prMoreEl" class="pr-more">
            <button type="button" class="pr-plus" :class="{ 'is-on': prMenuOpen }" aria-label="更多" aria-haspopup="menu" :aria-expanded="prMenuOpen" @click="prToggleMenu">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
            </button>
            <Transition name="pr-menu">
              <span v-if="prMenuOpen" class="pr-menu" role="menu">
                <button type="button" class="pr-act" role="menuitem" @click="prPick('camera')">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6Z" /></svg>
                  <span>相机</span>
                </button>
                <button type="button" class="pr-act" role="menuitem" @click="prPick('photo')">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 4h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1ZM4.5 17l4.5-4.5 3.5 3.5 2.5-2.5 4.5 4.5M15.5 8.5h.01" /></svg>
                  <span>相片</span>
                </button>
                <button type="button" class="pr-act" role="menuitem" @click="prPick('file')">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 7a2 2 0 0 1 2-2h3.6l2 2.2h7.4a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2Z" /></svg>
                  <span>文件</span>
                </button>
              </span>
            </Transition>
          </span>
          <input type="file" ref="imgInputEl" accept="image/*" multiple hidden @change="onImgPick" />
          <input type="file" ref="cameraInputEl" accept="image/*" capture="environment" hidden @change="onImgPick" />
          <button v-show="transport !== 'idle'" type="button" class="stop-btn" aria-label="停止生成" @click="engine.stop()">
            <svg viewBox="0 0 24 24"><rect x="6.5" y="6.5" width="11" height="11" rx="2"></rect></svg>
          </button>
          <button type="submit" class="send-btn" :class="transport" :aria-label="sendLabel">
            <Transition name="send-icon">
              <svg :key="sendIconPath" viewBox="0 0 24 24"><path :d="sendIconPath" /></svg>
            </Transition>
          </button>
        </form>
      </div>
      </div>

      <XiuxianPage v-show="activeTab === 'xiuxian'" :state="state" :portrait="protagonistPortrait" />
      <ReaderPage v-show="activeTab === 'reader'" :active="activeTab === 'reader'" :chapters="reader.chapters" :milestones="readerMilestones" :slot-id="readerSlotId" @immersive-change="readerImmersive = $event" />
      <TujianPage v-show="activeTab === 'tujian'" :state="state" />
      <MorePage
        v-show="activeTab === 'more'"
        class="more-pane"
        :active="activeTab === 'more'"
        @open-saves="openSettingsSave()"
        @open-settings="openSettingsAt"
        @clear="clearSave()"
        @notice="notify"
      />


      <nav class="tabbar" :class="{ 'tabbar-immersive-hidden': activeTab === 'reader' && readerImmersive, 'tabbar-recessed': settingsOpen }"
        :aria-hidden="activeTab === 'reader' && readerImmersive" aria-label="底部导航">
        <button type="button" class="tab-btn" aria-label="叙事" :aria-current="activeTab === 'story' ? 'page' : undefined" :class="{ on: activeTab === 'story' }" @click="activeTab = 'story'">
          <MessageSquareMore aria-hidden="true" />
          <span class="tab-label">叙事</span>
        </button>
        <button type="button" class="tab-btn" :aria-label="xianxia ? '修行' : '人物'" :aria-current="activeTab === 'xiuxian' ? 'page' : undefined" :class="{ on: activeTab === 'xiuxian' }" @click="activeTab = 'xiuxian'">
          <MountainSnow aria-hidden="true" />
          <span class="tab-label">{{ xianxia ? '修行' : '人物' }}</span>
        </button>
        <button type="button" class="tab-btn" aria-label="正文" :aria-current="activeTab === 'reader' ? 'page' : undefined" :class="{ on: activeTab === 'reader' }" @click="activeTab = 'reader'">
          <BookOpenText class="tab-reader" aria-hidden="true" />
          <span class="tab-label">正文</span>
        </button>
        <button type="button" class="tab-btn" aria-label="图鉴" :aria-current="activeTab === 'tujian' ? 'page' : undefined" :class="{ on: activeTab === 'tujian' }" @click="activeTab = 'tujian'">
          <BookOpen class="tab-book" aria-hidden="true" />
          <span class="tab-label">图鉴</span>
        </button>
        <button type="button" class="tab-btn" aria-label="更多" :aria-current="activeTab === 'more' ? 'page' : undefined" :class="{ on: activeTab === 'more' }" @click="activeTab = 'more'">
          <Grid3x3 aria-hidden="true" />
          <span class="tab-label">更多</span>
        </button>
      </nav>
    </section>

    <div class="toast" :class="{ show: !!toast, 'has-action': !!toastAction }">{{ toast }}<button v-if="toastAction" type="button" class="toast-action" @click="toastAction.run(); toast = ''; toastAction = null">{{ toastAction.label }}</button></div>
    <div ref="ctxMenuEl" class="top-menu ctx-menu" :class="{ open: ctxOpen }" @click.stop>
      <button type="button" @click="copyCtx">复制此段</button>
    </div>
    <SettingsPage :open="settingsOpen" :start-page="settingsPage" :streaming="transport !== 'idle'" :state="state" :theme="theme" :background="background" :background-blur="backgroundBlurPreview ?? background.blur" @close="closeSettings" @notice="notify" @load="onSavesLoad" @clear="clearSave()" @theme-change="setTheme" @background-change="setBackground" @background-blur-preview="backgroundBlurPreview = $event" @apis-refreshed="refreshNarrativeApi" />
    <GenrePicker :open="genrePickerOpen" @choose="startNew" @cancel="genrePickerOpen = false" />
    <ConfirmDialog :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body" :danger="confirmDlg.danger" :confirm-text="confirmDlg.confirmText" @confirm="onConfirmDialog" @cancel="confirmDlg.open = false" />
  </div>
</template>
