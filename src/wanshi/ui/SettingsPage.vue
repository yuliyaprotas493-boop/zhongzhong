<script setup lang="ts">
import './theme/pages/preferences.css'
import './theme/pages/settings-mobile.css'
import { useSettingsMotion } from './useSettingsMotion'
import { vSegment } from './settingsSegment'
import Waterline from './edition/Waterline.vue'
import SettingSkins from './edition/SettingSkins.vue'
import { readingSize, readingLeading } from './readingPreferences'
import ReadingDesk from './edition/ReadingDesk.vue'
import ThreadMark from './edition/ThreadMark.vue'
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import './theme/pages/settings.css';
import './theme/pages/more.css';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, FlaskConical, Gem, Info, Palette, Plug, Plus, Search, X, Keyboard, Volume2, Archive, Globe, Bookmark, Layers, Activity } from './icons';
import { chatProbeIssue } from '../core/kernel/chatProbe';
import { groupedChoices, hasStorySettings, modelChoices, type ModelChoice,
  profileDraft, modelDraft, hasProfileEdits, hasModelEdits } from './settingsCatalog'
import { useSettingsHeight } from './useSettingsHeight'
import { APP_VERSION } from '../text/appVersion';
import DirectorLogPage from './pages/DirectorLogPage.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import { createOverlayFocus, trapTabKey } from './focusTrap';
import { registerBackupDialog } from './backupModel';
import SavesPage from './pages/SavesPage.vue';
import { soundEnabled, toggleSound } from '../core/sound';
import { getCompactionThreshold, setCompactionThreshold, type CompactionThreshold } from '../core/compactionSettings';
import { providersForCapability, externalProviderLabel, getExternalProviders, setExternalProvider, type ExternalCapability, type ExternalProviderId } from '../core/externalProviders';
import { ttsKey, ttsVoice, ttsReady, ttsProviderReady, setTtsKey, setTtsVoice, refreshTtsReady } from '../core/tts';
import { isSuspendResumeEnabled, setSuspendResumeEnabled } from '../core/kernel/turnSuspension';
import { isMinimalModeEnabled, setMinimalModeEnabled } from '../core/minimalMode';
// REPORT-078 MIND App 供给（默认关）：开关持久化/供给构造/裁决子页编排
import { buildMindHostSupply, isMindHostEnabled, mindTurnOf, setMindHostEnabled } from '../core/mind/appSupply';
import { isPromptShrinkEnabled, setPromptShrinkEnabled } from '../core/experiment/promptShrinkSupply';
import { readEgiPresentation, writeEgiPresentation, readEgiStatus } from '../core/experiment/egiSupply';
import { applyAdjudicationHostAction, openAdjudicationPage, readAdjudicationBadge } from '../core/mind/adjudicationHost';
import type { AdjudicationViewRow } from '../core/mind/adjudicationView';
import { isSettlementExperimentEnabled, setSettlementExperimentEnabled } from '../core/ablationConfig';
import { readDirectorAuditMode, writeDirectorAuditMode, type DirectorAuditMode } from './directorAuditSettings';
import { registrationNoticesEnabled, toggleRegistrationNotices } from './registrationNotices';
import { readEnterPreference, saveEnterPreference, type EnterBehavior } from '../core/composerPrefs';
import type { GameState } from '../types';
import {
  getApis, activeApi, isApiConfigured, isHostProfile, saveApiProfile, applyThinkingStrength, deleteApiProfile, switchApi, toggleApi, canDisableApi, enabledModel, restoreImagePreset, IMAGE_SIZES,
  THINKING_STRENGTH_LABELS, flushSaves, saveState, modelDisplayName, displayNameOf, isChatModelId, getBudgetMode, setBudgetMode,
  presetOwnModel, presetOwnModelId,
  KNOWN_MODEL_CONTEXT_WINDOWS,
  getWorlds, addWorld, removeWorld, toggleWorld, type ApiProfile, type ApiModel,
  isSavesCorrupt, getSavesCorruptBackup, getSavesCorruptInfo, abandonCorruptSaves, getLastEnvelopeMigration, getPreMigrationBackup,
  getSnapshotSalvageInfo, getSnapshotSalvageBundle, restoreSnapshotSalvage,
} from '../core/storage';
import { requestTextLimit, type BudgetMode } from '../core/requestBudget';
import { endpoint, modelsEndpoint } from '../core/modelUrls';
import { readMeasuredCapabilities, clearMeasuredCapabilities, clearMeasuredField, MEASURED_CAPABILITY_TTL_MS, type MeasuredCapabilityField } from '../core/measuredCapability';
import { customMist, mistPalette, mistTones, readAppearance, saveAppearance, validMistColor } from './theme/appearance'
import { prepareModel } from '../core/modelPort';

// Keep the developer sandbox out of normal settings and the release bundle.
const WidgetPlaygroundPage = import.meta.env.DEV && new URLSearchParams(location.search).has('widget-lab')
  ? defineAsyncComponent(() => import('./pages/WidgetPlaygroundPage.vue')) : null;
const props = defineProps<{ open: boolean; startPage?: 'root' | 'api' | 'model' | 'world' | 'save' | 'reading' | 'about' | 'external' | 'composer' | 'adjudication'; streaming: boolean; state: GameState }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'notice', text: string): void;
  (e: 'clear'): void;
  (e: 'load', enterGame: boolean): void;
  (e: 'apis-refreshed'): void;
  (e: 'enter-pref-change', pref: EnterBehavior): void;
  (e: 'mind-host-change', enabled: boolean): void;
  (e: 'transition-enter'): void; // 设置页进入动画完成
  (e: 'transition-leave'): void; // 设置页离开动画完成
}>();

type Page = 'adjudication' | 'compaction-focus' | 'composer' | 'root' | 'api' | 'model' | 'world' | 'save' | 'reading' | 'image' | 'about' | 'version' | 'director-audit' | 'director-log' | 'egi' | 'labs' | 'playground' | 'api-detail' | 'api-sync' | 'model-detail' | 'world-detail' | 'world-add' | 'external';
const stack = ref<Page[]>(['root']);
const leavingStack = shallowRef<Page[] | null>(null);
const slideTrack = ref(false);
const viewport = ref<HTMLElement | null>(null);
const track = ref<HTMLElement | null>(null);
const currentPage = computed(() => stack.value.at(-1) ?? 'root')
const desktop = matchMedia('(min-width:1024px)')
const wide = ref(desktop.matches)
// 只从设置目录进入双栏。标题栏的模型选择、存档快捷入口仍是独立的小面板。
const split = computed(() => wide.value && stack.value[0] === 'root')
const atSection = computed(() => stack.value.length <= (split.value ? 2 : 1))
const activeSection = (page: Page) => split.value && stack.value[1] === page ? 'page' : undefined
const isActive = (depth:number) => depth === stack.value.length - 1 || (depth === 0 && split.value)
useSettingsHeight(viewport, () => props.open && wide.value && !split.value ? currentPage.value : undefined)
// P0-1 保险：非当前页过渡结束后隐藏
const pageVisibility = ref<Record<number, boolean>>({ 0: true });
let navToken = 0;
const apis = shallowRef({ ...getApis() });
const imageApis = shallowRef(getApis(true));
/** P1-5：存档损坏保护态——启动时读档失败即为真，整个会话不再变；备份在 CORRUPT_SAVES_KEY 下。 */
const savesCorrupt = ref(isSavesCorrupt());
const corruptInfo = ref(getSavesCorruptInfo());
const salvageInfo = ref(getSnapshotSalvageInfo());
const salvageBusy = ref(false);
const migrationReport = ref(getLastEnvelopeMigration());
function downloadRaw(raw: string | null, name: string) {
  if (!raw) { emit('notice', '没有备份可下载。'); return; }
  const blob = new Blob([raw], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}
function downloadCorruptBackup() { downloadRaw(getSavesCorruptBackup(), 'wanshi-saves-corrupt-backup.json'); }
function downloadSalvageBundle() { downloadRaw(getSnapshotSalvageBundle(), 'wanshi-snapshot-salvage.json'); }
async function restoreSalvage() {
  if (salvageBusy.value) return;
  salvageBusy.value = true;
  try {
    const out = await restoreSnapshotSalvage();
    if (out.ok) location.reload();
    else { emit('notice', out.error || '抢救恢复失败，未覆盖盘上现场。'); }
  } finally { salvageBusy.value = false; }
}
function downloadPreMigrationBackup() { downloadRaw(getPreMigrationBackup(), 'wanshi-saves-pre-migration-backup.json'); }
async function abandonCorrupt() {
  if (salvageBusy.value) return;
  salvageBusy.value = true;
  try {
    if (await abandonCorruptSaves()) location.reload();
    else emit('notice', '没能放弃：存档可能已被另一标签页推进，请刷新后再看。');
  } finally { salvageBusy.value = false; }
}
const worlds = shallowRef({ ...getWorlds() });
const compactionThreshold = ref(getCompactionThreshold());
const compactionFocusDraft = ref('');
const savingFocus = ref(false)
async function saveCompactionFocus() {
  if (props.streaming || savingFocus.value) return;
  savingFocus.value = true;
  const previous = props.state.compactionFocus;
  const value = compactionFocusDraft.value.trim();
  if (value) props.state.compactionFocus = value;
  else delete props.state.compactionFocus;
  // saveState 只排队（IDB 后端）：等 flush 落袋才算存上，失败回滚草稿。
  const scheduled = saveState(props.state);
  const saved = scheduled && await flushSaves().catch(() => false)
  savingFocus.value = false
  if (!saved) {
    if (previous === undefined) delete props.state.compactionFocus;
    else props.state.compactionFocus = previous;
    emit('notice', '无法保存重点保留。');
    return;
  }
  emit('notice', '重点保留已保存。');
  if (!split.value) void back();
}
function chooseCompactionThreshold(value: CompactionThreshold) {
  if (!setCompactionThreshold(value)) { emit('notice', '无法保存整理时机设置。'); return; }
  compactionThreshold.value = value;
}
// 外部能力预留（2026-12-08）：联网搜索、读链接的引擎选择，默认未接入；选了只记意向，接好后自动开放。
const externalProviders = ref(getExternalProviders());
const externalValue = computed(() => {
  const provider=externalProviders.value.tts
  if (provider === 'none') return '关闭'
  if (!ttsProviderReady(provider)) return provider === 'deepseek' ? '待配置' : '不可用'
  return externalProviderLabel(provider)
});
function chooseExternalProvider(capability: ExternalCapability, provider: ExternalProviderId) {
  externalProviders.value = setExternalProvider(capability, provider);
  if (capability === 'tts') refreshTtsReady();
}
const auditMode = ref(readDirectorAuditMode());

// v1.3.96：挂起轮次自动恢复开关（功能试用页），改了立即写盘。
const suspendResumeEnabled = ref(isSuspendResumeEnabled());
const minimalModeEnabled = ref(isMinimalModeEnabled());
function toggleMinimalMode() {
  const next = !minimalModeEnabled.value;
  setMinimalModeEnabled(next);
  minimalModeEnabled.value = next;
}
function toggleSuspendResume() {
  const next = !suspendResumeEnabled.value;
  setSuspendResumeEnabled(next);
  suspendResumeEnabled.value = next;
}

// 078b-3 E13：v2 结算实验开关（功能试用页），默认关，改了立即写盘；生成期间置灰点不动，下一轮生效。
const settlementExperimentEnabled = ref(isSettlementExperimentEnabled());
function toggleSettlementExperiment() {
  if (props.streaming) return;
  const next = !settlementExperimentEnabled.value;
  setSettlementExperimentEnabled(next);
  settlementExperimentEnabled.value = next;
}

// REPORT-078：MIND 人物认知账本开关（功能试用页），默认关、存 '1' 才开；
// 生成期间不可切换，下一轮生效。关时供给零新增键、计数条与子页入口零占位。
const mindHostEnabled = ref(isMindHostEnabled());
function toggleMindHost() {
  if (props.streaming) return;
  const next = !mindHostEnabled.value;
  if (!setMindHostEnabled(next)) { emit('notice', '无法保存人物认知账本开关。'); return; }
  mindHostEnabled.value = next;
  emit('mind-host-change', next);
}
// 提示词缩减实验开关（功能试用页），默认关、存 '1' 才开；生成期间
// 不可切换，下一轮生效。关掉即回滚：提示词逐字回原样，无存档影响。
const promptShrinkEnabled = ref(isPromptShrinkEnabled());
function togglePromptShrink() {
  if (props.streaming) return;
  const next = !promptShrinkEnabled.value;
  if (!setPromptShrinkEnabled(next)) { emit('notice', '无法保存提示词缩减开关。'); return; }
  promptShrinkEnabled.value = next;
}
const egiPresentationEnabled = ref(readEgiPresentation());
const egiStatus = ref(readEgiStatus());
function toggleEgiPresentation() {
  if (props.streaming) return;
  const next = !egiPresentationEnabled.value;
  if (!writeEgiPresentation(next)) { emit('notice', '无法保存 EGI 呈现开关。'); return; }
  egiPresentationEnabled.value = next;
}
// 裁决子页：打开先 sweep 过期再算视图（075 定案），changed 时以返回
// state 的 mind 走既有保存路径（saveState+flushSaves，失败回滚）；
// 单条动作同路。present 不供给（场景快照可能过期，缺省按空 fail-closed）。
const adjudicationRows = ref<AdjudicationViewRow[]>([]);
const adjudicationBadge = computed(() => readAdjudicationBadge(
  props.state, mindTurnOf(props.state), { enabled: mindHostEnabled.value }));
async function persistMind(next: GameState): Promise<boolean> {
  const previous = props.state.mind;
  if (next.mind === undefined) delete props.state.mind;
  else props.state.mind = next.mind;
  const scheduled = saveState(props.state);
  if (!scheduled || !(await flushSaves())) {
    if (previous === undefined) delete props.state.mind;
    else props.state.mind = previous;
    emit('notice', '无法保存裁决结果。');
    return false;
  }
  return true;
}
async function refreshAdjudication() {
  const result = openAdjudicationPage(
    props.state, mindTurnOf(props.state), { enabled: mindHostEnabled.value });
  adjudicationRows.value = result.view.rows;
  if (result.changed) await persistMind(result.state);
}
async function adjudicateRow(row: AdjudicationViewRow, action: 'approve' | 'reject') {
  if (props.streaming) return;
  const supply = buildMindHostSupply(props.state);
  const result = applyAdjudicationHostAction(props.state, {
    id: row.id, action, turn: mindTurnOf(props.state),
    knownAgents: supply?.knownAgents, protagonist: supply?.protagonist,
  }, { enabled: mindHostEnabled.value });
  adjudicationRows.value = result.view.rows;
  if (result.changed) await persistMind(result.state);
}

// 输入框 Enter 偏好（2026-12-11 Frontend 01）：Enter 发送 / Enter 换行，立即写盘。
const enterPref = ref<EnterBehavior>(readEnterPreference());
function chooseEnterPref(value: EnterBehavior) {
  if (value === enterPref.value) return;
  const saved = saveEnterPreference(value);
  enterPref.value = value;
  emit('enter-pref-change', value);
  if (!saved) emit('notice', '本次已生效，但浏览器未能保存输入偏好。');
}

function toggleAuditMode() {
  const next: DirectorAuditMode = auditMode.value === 'observe' ? 'off' : 'observe';
  if (!writeDirectorAuditMode(next)) { emit('notice', '无法保存导演审计设置。'); return; }
  auditMode.value = next;
}

const editingApiId = ref<string | null>(null);
const editingImage = ref(false);
const editingProfiles = computed(() => editingImage.value ? imageApis.value : apis.value);
const editingApi = computed(() => editingProfiles.value.items.find(item => item.id === editingApiId.value));
const editingWorldId = ref<string | null>(null);
const editingWorld = computed(() => {
  const item = worlds.value.items.find(item => item.id === editingWorldId.value);
  return item && { ...item };
});
const form = reactive(profileDraft())
const apiEdited = computed(() => hasProfileEdits(form, editingApi.value))
const usableModels = computed(() => form.models.filter(model => model.enabled && model.id.trim()));
const status = ref<{ text: string; kind: 'ok' | 'bad' | '' }>({ text: '', kind: '' });

const worldPaste = ref('');
const worldFileInput = ref<HTMLInputElement | null>(null);
const testing = ref(false);
let connection: AbortController | null = null;
let probeRevision = 0;
const skinOptions = [
  { id: 'original', name: '素纸' },
  { id: 'night', name: '夜读' },
  { id: 'mist', name: '雾面' },
] as const
const appearance = reactive(readAppearance())
const appearanceLabel = computed(() => appearance.skin === 'mist' ? '雾面 · ' + mistPalette(appearance).name : appearance.skin === 'night' ? '夜读' : '素纸')
const customTone = computed(() => customMist(appearance.custom))
const toneStyle = (palette: { stops: readonly string[]; glow: string }) => ({
  '--a': palette.stops[0], '--b': palette.stops[2], '--c': palette.glow,
})
function pickCustomTone(event: Event) {
  const color = (event.target as HTMLInputElement).value
  if (!validMistColor(color)) return
  appearance.custom = color
  appearance.tone = 'custom'
}
watch(appearance, saveAppearance)
const storySettings = computed(() => hasStorySettings(props.state))
const enabledWorlds = computed(() => worlds.value.items.filter(w => w.enabled).length)
const appearanceTint = computed(() => appearance.skin === 'mist' ? mistPalette(appearance).stops[1] : undefined)
const showAdjudication = computed(() => storySettings.value && adjudicationBadge.value.visible)
// Sheet gestures originate only in the title/handle, never a range or a
// text field. The left-edge navigation gesture remains independent.
let pull:{ pointer:number; y:number; from:number }|undefined
const sheetOffset=ref(0)
function holdSheet(e:PointerEvent) {
  if(!e.isPrimary || e.button!==0 || (e.target as Element).closest('button,input') ||
    wide.value || dragging.value) return
  const header=e.currentTarget as HTMLElement
  header.setPointerCapture(e.pointerId)
  pull={pointer:e.pointerId,y:e.clientY,from:e.timeStamp}
}
function pullSheet(e:PointerEvent) {
  if(pull?.pointer!==e.pointerId) return
  const dy=Math.max(0,e.clientY-pull.y)
  sheetOffset.value=dy/(1+dy/1000)
}
function releaseSheet(e:PointerEvent) {
  if(pull?.pointer!==e.pointerId) return
  const dismiss=e.type==='pointerup'&&(sheetOffset.value>102||
    sheetOffset.value>36&&sheetOffset.value/Math.max(1,e.timeStamp-pull.from)>.62)
  pull=undefined
  sheetOffset.value=0
  if(dismiss)closeAll()
}
const currentApi = computed(() => {
  void apis.value;
  const profile = activeApi();
  return isApiConfigured(profile) ? profile : null;
});
const hosted = computed(() => isHostProfile(currentApi.value));
// 每个接口只核对一次模型列表，避免在每行反复扫描整组。
const configuredApis = computed(() => new Set(apis.value.items.filter(isApiConfigured)));
const modelValue = computed(() => currentApi.value ? profileModelName(currentApi.value) : '未配置');

// 每轮上限（v1.3.28 三档 5 万 / 8 万 / 10 万；v1.3.29 绽令在 5 万下再加一档 3.5 万，默认仍 5 万）。
const budgetMode = ref<BudgetMode>(getBudgetMode());
function setBudgetModeUi(mode: BudgetMode) {
  setBudgetMode(mode);
  budgetMode.value = mode;
}
const budgetHint = '限制模型每轮参考的文字量，不限制回复长度。超出时会先精简资料和较早的对话。'
const modelStatus = ref('')
const modelQuery = ref('')
const choices = computed(() => modelChoices(apis.value.items))
const modelSection = computed(() => currentApi.value || choices.value.length ? 'model' : 'api')
const multipleModelSources = computed(() => choices.value.some(c => c.profile.id !== choices.value[0]?.profile.id))
const modelGroups = computed(() => groupedChoices(choices.value, choices.value.length > 6 ? modelQuery.value : ''))
const isCurrentModel = ({profile,model}: ModelChoice) =>
  profile.id === currentApi.value?.id && model.id === currentApi.value.model

function setActiveModel(entry: ModelChoice) {
  if (hosted.value || props.streaming) return
  // 重新核对本地档。选择模型只写一次，不先切接口再切模型。
  const profile = getApis().items.find(item => item.id === entry.profile.id)
  const id = entry.model.id
  const own = presetOwnModel(profile)
  if (!isApiConfigured(profile) || (own && own !== id) || !profile.models.some(m => m.enabled && m.id === id)) {
    refreshApis()
    modelStatus.value = '模型已不可用，请重新选择。'
    return
  }
  if (!isCurrentModel(entry)) {
    const result = saveApiProfile({ ...profile, model: id }, profile.id)
    refreshApis()
    if (!result.persisted || !isCurrentModel(entry)) {
      modelStatus.value = !result.persisted ? '浏览器未能保存这次选择。' : '接口有变化，请重新选择。'
      return
    }
  }
  if (!split.value) goBack()
}

// 某接口档当前模型在列表里显示的名字：填了显示名就用它（v1.3.9，G5）。
function profileModelName(profile: ApiProfile): string {
  const entry = profile.models.find(model => model.id === profile.model);
  return entry ? displayNameOf(entry) : modelDisplayName(profile.model);
}

// 检测结果只放组件内状态，离开接口详情页即清，不进存档（v1.3.9，G2）。
type CheckState = { state: 'checking' | 'ok' | 'fail'; secs?: string; reason?: string };
const checkResults = ref<Record<string, CheckState>>({});
const checkingAll = ref(false);
const firstFailure = ref('');
// 单次测试连接失败时，状态行下方追加自查清单（v1.3.9，G6）。
const testFailChecklist = ref(false);
const failedCheckCount = computed(() => Object.values(checkResults.value).filter(result => result.state === 'fail').length);
function checkLabel(id: string): string {
  const result = checkResults.value[id];
  if (!result) return '';
  if (result.state === 'checking') return '检测中…';
  if (result.state === 'ok') return `通过 · ${result.secs ?? ''} 秒`;
  return '失败';
}

// 同步模型列表（v1.3.9，G1＋G4）：拉取结果只放组件内状态，离开同步页即失效，下次进页重拉。
const sync = reactive({
  loading: false, fetched: false, remote: [] as string[], skipped: 0, query: '',
  statusText: '', statusKind: '' as 'ok' | 'bad' | '',
});
let syncCtl: AbortController | null = null;

// 模型参数详情页（v1.3.9，G5）：改的是接口详情页草稿里的模型，点保存才写回草稿，接口保存才落盘。
const detailModelId = ref<string | null>(null);
const detailForm = reactive(modelDraft())
const detailEdited = computed(() => hasModelEdits(detailForm, form.models.find(model => model.id === detailModelId.value)))
// 能力三态：未声明（null，照常探针）→ 有 → 没有（不再发对应字段）→ 未声明。
function cycleCapability(key: 'vision' | 'toolUse' | 'reasoning') { detailForm[key] = detailForm[key] === null ? true : detailForm[key] ? false : null; }
function capabilityLabel(value: boolean | null): string { return value === null ? '未声明' : value ? '有' : '没有'; }
// 实测档案（接口明确拒绝 + 重发成功 + 整轮接受后记 7 天）：只显示、只清除，不手填。
const MEASURED_LABELS: Record<MeasuredCapabilityField, string> = { toolUse: '工具调用', autoToolChoice: '工具自动选择参数', reasoningEffort: '思考字段', streamUsage: '用量回传' };
const measuredTick = ref(0);
const detailMeasured = computed(() => {
  void measuredTick.value;
  // 身份认已保存的接口地址，不认可能改了未存的草稿 form.url；新建接口没有已保存身份，不显示。
  const savedUrl = editingApi.value?.url;
  if (!savedUrl?.trim() || !detailModelId.value) return [] as { field: MeasuredCapabilityField; label: string; until: string }[];
  const record = readMeasuredCapabilities(savedUrl, detailModelId.value);
  return (Object.entries(record) as [MeasuredCapabilityField, number][])
    .map(([field, at]) => ({ field, label: MEASURED_LABELS[field], until: new Date(at + MEASURED_CAPABILITY_TTL_MS).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }) }));
});
function clearDetailMeasured() {
  if (!detailModelId.value || !editingApi.value?.url) return;
  clearMeasuredCapabilities(editingApi.value.url, detailModelId.value);
  measuredTick.value++;
  detailStatus.value = { text: '实测记录已清除，下轮会重新试。', kind: 'ok' };
}
const detailStatus = ref<{ text: string; kind: 'ok' | 'bad' | '' }>({ text: '', kind: '' });
const CONTEXT_CHIPS = [
  { label: '128K', value: 128000 }, { label: '200K', value: 200000 }, { label: '256K', value: 262144 },
  { label: '400K', value: 400000 }, { label: '512K', value: 524288 }, { label: '1M', value: 1000000 },
] as const;
function formatContext(value: number): string {
  if (value >= 1000000) return '1M';
  if (value >= 1000) return `${Math.round(value / 1000)}K`;
  return `${value}`;
}
// 参数行右侧摘要：只列配了的项（v1.3.9，G5）。上下文窗口没自填时，预置模型按已知表显示。
function paramSummary(model: ApiModel): string {
  const parts: string[] = [];
  const window = model.contextWindow ?? KNOWN_MODEL_CONTEXT_WINDOWS[model.id];
  if (window) parts.push(`上下文 ${formatContext(window)}`);
  if (model.vision !== undefined) parts.push(model.vision ? '视觉有' : '视觉没有');
  if (model.toolUse !== undefined) parts.push(model.toolUse ? '工具有' : '工具没有');
  if (model.reasoning !== undefined) parts.push(model.reasoning ? '思考有' : '思考没有');
  if (parts.length) return parts.join(' · ');
  return model.displayName?.trim() || model.group?.trim() ? '已设置' : '未设置';
}

// 应用内 ConfirmDialog（B05，同 SavesPage 的做法）：标题＋正文＋确认后执行的动作。
const backupDialog = reactive({ open: false, title: '', body: '' });
let resolveBackupDialog: ((confirmed: boolean) => void) | null = null;
function finishBackupDialog(confirmed: boolean) {
  backupDialog.open = false;
  const resolve = resolveBackupDialog;
  resolveBackupDialog = null;
  resolve?.(confirmed);
}
const unregisterBackupDialog = registerBackupDialog((title, body) => {
  // Never replace a pending decision with another request.
  if (resolveBackupDialog) return Promise.resolve(false);
  backupDialog.title = title;
  backupDialog.body = body;
  backupDialog.open = true;
  return new Promise<boolean>(resolve => { resolveBackupDialog = resolve; });
});
onBeforeUnmount(() => { unregisterBackupDialog(); finishBackupDialog(false); });
const confirmDlg = reactive({ open: false, title: '', body: '', confirmText: '确认', danger: false, action: null as null | (() => void) });
function askConfirm(title: string, body: string, action: () => void, confirmText = '确认', danger = false) {
  confirmDlg.title = title;
  confirmDlg.body = body;
  confirmDlg.confirmText = confirmText;
  confirmDlg.danger = danger;
  confirmDlg.action = action;
  confirmDlg.open = true;
}
function onConfirmDialog() {
  confirmDlg.open = false;
  const act = confirmDlg.action;
  confirmDlg.action = null;
  act?.();
}

function resizeSettings() {
  wide.value = desktop.matches
  if (!props.open) return
  // 跨断点时不重建表单，不重置当前子页或草稿。
  if (split.value && currentPage.value === 'root') push('reading')
  slideTrack.value = false
  sheetOffset.value = 0
  pull = undefined
}
onMounted(() => {
  desktop.addEventListener('change', resizeSettings)
  refreshApis();
  refreshWorlds();
});

const { dragging } = useSettingsMotion(viewport,
  () => props.open && !wide.value ? currentPage.value : undefined,
  () => !atSection.value && !leavingStack.value && !confirmDlg.open && !backupDialog.open && !savingFocus.value && !pull,
  goBack)
const settingsFocus = createOverlayFocus(() => viewport.value);
watch(() => stack.value.at(-1), value => { if (value === 'model' || value === 'api') void prepareModel() }, { immediate: true });
// 系统返回与 Esc 走同一套层级，不向浏览器历史塞占位记录。
const Watcher = (window as Window & {
  CloseWatcher?: new () => EventTarget & { destroy(): void }
}).CloseWatcher
let systemBack: { destroy(): void } | undefined
function listenForBack() {
  if (!Watcher || !props.open || systemBack) return
  const watcher = new Watcher()
  systemBack = watcher
  watcher.addEventListener('close', () => {
    if (!props.open || watcher !== systemBack) return
    systemBack = undefined
    if (confirmDlg.open) cancelConfirm()
    else if (backupDialog.open) finishBackupDialog(false)
    else if (!document.querySelector('.overlay.open')) goBack()
    // 一次 close 就会销毁 watcher。等 Vue 处理关闭事件后再看是否仍在子页。
    void nextTick(listenForBack)
  }, { once: true })
}
function onSettingsKey(e: KeyboardEvent) {
  if (!props.open || e.isComposing) return;
  // 设置内再弹确认框时，键盘归确认框（它自己的陷阱/Esc），设置不抢。
  // ConfirmDialog Teleport 到 body，不在 viewport 内；查 document 才拦得住。
  if (document.querySelector('.overlay.open')) {
    if (e.key === 'Escape') e.preventDefault()
    return
  }
  if (e.key==='Escape') {
    if ((e.target as Element | null)?.closest?.('.slot-rename')) return
    e.preventDefault()
    if (e.repeat) return
    goBack()
  }
  else trapTabKey(e, viewport.value);
}
watch(() => props.open, open => {
  if (open) {
    modelQuery.value=''
    modelStatus.value=''
    Object.assign(appearance,readAppearance())
    refreshApis()
    refreshWorlds()
    budgetMode.value = getBudgetMode()
    enterPref.value = readEnterPreference()
    auditMode.value = readDirectorAuditMode();
    compactionThreshold.value = getCompactionThreshold();
    externalProviders.value = getExternalProviders();
    slideTrack.value = false;
    leavingStack.value = null;
    mindHostEnabled.value = isMindHostEnabled();
    // 直达子页时它自己就是栈底：返回键隐藏，× 直接关闭，不再掉进「设置」根页。
    stack.value = props.startPage && props.startPage !== 'root' ? [props.startPage] :
      wide.value ? ['root', 'reading'] : ['root'];
    // 重开必须重置可见性：子页直接关闭后 pageVisibility[0] 可能是 false，根页整页空白。
    pageVisibility.value = Object.fromEntries(stack.value.map((_, depth) => [depth, depth === stack.value.length - 1]));
    navToken++;
    savesCorrupt.value = isSavesCorrupt();
    corruptInfo.value = getSavesCorruptInfo();
    salvageInfo.value = getSnapshotSalvageInfo();
    migrationReport.value = getLastEnvelopeMigration();
    if (stack.value.at(-1) === 'adjudication') void refreshAdjudication();
    settingsFocus.activate();
    focusHeading();
    nextTick(() => { viewport.value?.querySelectorAll('.settings-body').forEach(body => { body.scrollTop = 0 }) })
    document.addEventListener('keydown', onSettingsKey, true);
    listenForBack()
  } else {
    systemBack?.destroy()
    systemBack = undefined
    cancelConfirm()
    pull=undefined
    sheetOffset.value=0
    stopSync()
    document.removeEventListener('keydown', onSettingsKey, true);
    settingsFocus.deactivate();
    stopTest();
  }
}, { immediate:true });

watch(() => props.streaming, busy => { if (!busy && props.open) refreshApis(); });
onBeforeUnmount(() => {
  desktop.removeEventListener('change', resizeSettings)
  systemBack?.destroy()
  document.removeEventListener('keydown', onSettingsKey, true)
  settingsFocus.deactivate()
  stopSync()
  stopTest()
})
function refreshApis() {
  apis.value = { ...getApis() };
  imageApis.value = getApis(true);
  emit('apis-refreshed');
}
function profilesFor(page: 'api' | 'image') { return page === 'image' ? imageApis.value : apis.value; }
function refreshWorlds() { worlds.value = { ...getWorlds() }; }

function title(page: Page) {
  switch (page) {
    case 'root': return '设置';
    case 'playground': return '组件测试场';
    case 'egi': return '表达';
    case 'api': return currentApi.value ? '管理接口' : '连接模型';
    case 'model': return '对话模型';
    case 'reading': return '外观与排版';
    case 'external': return '朗读';
    case 'composer': return '输入与反馈';
    case 'image': return '图像服务';
    case 'compaction-focus': return '记忆整理';
    case 'save': return '存档与备份';
    case 'adjudication': return '待裁决';
    case 'version': return '版本';
    case 'director-log': return '导演审计日志';
    case 'api-detail': return editingApi.value?.name || '添加新接口';
    case 'api-sync': return '同步模型';
    case 'model-detail': {
      const entry = form.models.find(model => model.id === detailModelId.value);
      return entry ? displayNameOf(entry) : '模型参数';
    }
    case 'world-detail': return editingWorld.value?.name || '世界设定';
    case 'world-add': return '添加设定';
    case 'world': return '世界设定';
    case 'about': return '关于与隐私';
    default: return '设置';
  }
}

function focusHeading() {
  nextTick(() => viewport.value?.querySelector<HTMLElement>('[data-setting="'+currentPage.value+'"] h2')?.focus({ preventScroll: true }));
}

function selectSection(page: Page) {
  if (currentPage.value === page) return
  leaveEditor(true, () => {
    if (split.value) {
      // 左侧目录更换的是同一级内容，不累积历史，也不让旧的同步任务改写新表单。
      stopSync()
      stopTest()
      form.key = ''
      stack.value = ['root']
    }
    if (page === 'compaction-focus') compactionFocusDraft.value = props.state.compactionFocus ?? ''
    push(page)
  })
}

function push(page: Page) {
  if (stack.value.at(-1) === page) return;
  const token = ++navToken;
  if (page === 'adjudication') void refreshAdjudication();
  if (page === 'model') { modelQuery.value=''; modelStatus.value='' }
  slideTrack.value = !split.value;
  leavingStack.value = null;
  // 显示即将进入的页面
  pageVisibility.value[stack.value.length] = true;
  stack.value.push(page);
  focusHeading();
  // 过渡结束后隐藏非当前页
  nextTick(() => {
    const currentDepth = stack.value.length - 1;
    Promise.allSettled(track.value?.getAnimations().map(a => a.finished) ?? []).then(() => {
      if (token !== navToken) return;
      Object.keys(pageVisibility.value).forEach(k => {
        const depth = Number(k);
        if (depth !== currentDepth) pageVisibility.value[depth] = false;
      });
    });
  });
}

async function back(levels = 1) {
  if (stack.value.length <= 1) return
  levels = Math.min(levels,stack.value.length - 1)
  const token = ++navToken;
  // 检测结果只在接口详情页当次有效，离开即清；同步拉取离开同步页即中断。
  const leaving = stack.value.at(-1);
  if (leaving === 'api-detail') { checkResults.value = {}; firstFailure.value = ''; testFailChecklist.value = false; }
  if (leaving === 'api-sync') stopSync()
  stopTest();
  // 显示即将返回的页面
  const targetDepth = stack.value.length - 1 - levels;
  pageVisibility.value[targetDepth] = true;
  slideTrack.value = !split.value;
  const outgoing = [...(leavingStack.value ?? stack.value)];
  leavingStack.value = outgoing;
  stack.value.splice(targetDepth + 1);
  focusHeading();
  await nextTick();
  if (leavingStack.value !== outgoing) return;
  await Promise.race([Promise.allSettled(track.value?.getAnimations().map(animation => animation.finished) ?? []), new Promise(r=>setTimeout(r,600))]);
  if (token === navToken && leavingStack.value === outgoing) {
    leavingStack.value = null;
    if (!stack.value.includes('api-detail')) form.key = ''
    // 过渡结束后隐藏非当前页
    Object.keys(pageVisibility.value).forEach(k => {
      const depth = Number(k);
      if (depth !== targetDepth) pageVisibility.value[depth] = false;
    });
  }
}

function cancelConfirm() {
  confirmDlg.open = false
  confirmDlg.action = null
}

// 参数先改接口草稿，接口再写入本机。返回只检查离开的那一级，关闭才检查整条路径。
function leaveEditor(all: boolean, leave: () => void) {
  if (savingFocus.value || confirmDlg.open || backupDialog.open) return
  const page = currentPage.value
  const fields: string[] = []
  if (page === 'model-detail' && detailEdited.value) fields.push('模型参数')
  if ((page === 'api-detail' || (all && stack.value.includes('api-detail'))) && apiEdited.value) fields.push('接口信息')
  if (page === 'world-add' && worldPaste.value.trim()) fields.push('设定文字')
  if (page === 'compaction-focus' && compactionFocusDraft.value.trim() !== (props.state.compactionFocus ?? '')) fields.push('记忆重点')
  if (!fields.length) { leave(); return }
  askConfirm('放弃未保存的修改？', fields.join('和')+'还没有保存。', () => {
    if (page === 'world-add') worldPaste.value = ''
    leave()
  }, '放弃修改', true)
}

function goBack() {
  if (atSection.value) closeAll()
  else leaveEditor(false, () => void back())
}

function closeAll() {
  leaveEditor(true, () => emit('close'))
}

function afterSettingsLeave() {
  if (props.open) return
  // Direct-entry panels stay mounted for the transition only. Reopening saves
  // or connections must not reuse an old search, an expanded row or a draft key.
  navToken++
  slideTrack.value = false
  leavingStack.value = null
  stack.value = ['root']
  pageVisibility.value = {0:true}
  form.key = ''
  worldPaste.value = ''
  compactionFocusDraft.value = ''
  emit('transition-leave')
}

function editApi(image: boolean, profile?: ApiProfile) {
  editingImage.value = image;
  editingApiId.value = profile?.id ?? null;
  Object.assign(form, profileDraft(profile))
  status.value = { text: '', kind: '' };
  checkResults.value = {};
  firstFailure.value = '';
  testFailChecklist.value = false;
  push('api-detail');
}

// The footer is separate from the form. Focus the relevant field inside the
// scroller instead of rendering a warning below several screens of settings.
function missingApiData(model: string, needModel = true): boolean {
  const missing = !form.url.trim() ? '地址' : !form.key.trim() ? '密钥' : needModel && !model ? '模型' : ''
  if (!missing) return false
  const fields = { 地址: 'input[type=url]', 密钥: 'input[type=password]', 模型: 'input[data-model-id]' }
  const text = { 地址: '请填写接口地址。', 密钥: '请填写 API Key。', 模型: '请填写并启用一个模型。' }
  status.value = { text: text[missing], kind: 'bad' }
  const field = viewport.value?.querySelector<HTMLInputElement>('[data-setting="api-detail"]:not([inert]) ' + fields[missing])
  field?.focus({ preventScroll: true })
  field?.scrollIntoView({ block: 'center', inline: 'nearest' })
  return true
}
function clearApiMessage() {
  if (testing.value || checkingAll.value) stopTest()
  status.value = { text: '', kind: '' }
  testFailChecklist.value = false
  firstFailure.value = ''
  checkResults.value = {}
}

function save() {
  if (props.streaming || testing.value || checkingAll.value) return;
  const models = form.models.map(model => ({ ...model, id: model.id.trim() })).filter(model => model.id);
  const model = enabledModel(models, form.model);
  if (missingApiData(model)) return;
  if (new Set(models.map(model => model.id)).size !== models.length) { status.value = { text: '模型名称不能重复。', kind: 'bad' }; return; }
  const isNew = editingApiId.value === null;
  const p = saveApiProfile({ name: form.name.trim() || '未命名接口', url: form.url.trim(), key: form.key.trim(), models, model,
    ...(editingImage.value ? { model2: form.model2, size: form.size } : { thinking: form.thinking }) }, editingApiId.value, editingImage.value);
  if (!p.persisted) {
    status.value = { text: '浏览器未能保存接口，请检查可用空间与存储权限。', kind: 'bad' };
    return;
  }
  editingApiId.value = p.id;
  Object.assign(form, profileDraft(p))
  refreshApis();
  status.value = { text: !editingImage.value && hosted.value ? '接口已保存在本机。当前模型仍由站点提供。' : p.enabled ? (isNew ? `已存为新接口「${p.name}」并设为当前。` : `接口「${p.name}」已保存并设为当前。`) : `接口「${p.name}」已保存，仍为停用。`, kind: 'ok' };
  if (isApiConfigured(p) && !editingImage.value && !hosted.value) {
    // 连接完成后回到选择器或主对话，不把用户留在密钥表单。
    if (split.value && stack.value[1] === 'api') selectSection('model')
    else if (stack.value[0] === 'root') void back(2)
    else emit('close')
    emit('notice', '已使用「' + profileModelName(p) + '」。')
  }
}

// 思考强度「应用」按钮（v1.3.84）：芯片只改草稿 form.thinking，不点「保存到该接口」就不落盘，
// 她点了芯片以为生效了就退出来，结果没存上。这个按钮只把思考强度写盘（拿已存档的原样，
// 只改 thinking，草稿里别的字段不动），不用等整张表单填完就能点。
function applyThinking() {
  const profile = editingApi.value;
  if (!profile || editingImage.value) return;
  if (props.streaming || testing.value || checkingAll.value) return
  const p = applyThinkingStrength(profile.id, form.thinking);
  refreshApis();
  if (!p?.persisted) {
    status.value = { text: '未能保存思考强度。', kind: 'bad' }
    return
  }
  status.value = { text: `思考强度已应用：${THINKING_STRENGTH_LABELS[p.thinking ?? form.thinking]}。` +
    (apiEdited.value ? '其他修改尚未保存。' : ''), kind: 'ok' };
}

function confirmDeleteApi() {
  const profile = editingApi.value
  if (!profile) return
  askConfirm('删除这个接口？', '将移除「' + profile.name + '」的本机配置与密钥，不会删除故事。', del, '删除', true)
}
function del() {
  if (!editingApiId.value || !deleteApiProfile(editingApiId.value, editingImage.value)) return;
  back();
  refreshApis();
  emit('notice', '接口已删除');
}

function use(profile: ApiProfile, image: boolean) {
  if (!image && (hosted.value || !isApiConfigured(profile))) return;
  if (switchApi(profile.id, image)) { refreshApis(); emit('notice', `已切换到「${profile.name}」`); }
}

function changeApi(id: string, image: boolean) { toggleApi(id, image); refreshApis(); }

function updateModelChoices() {
  const models = form.models.map(model => ({ ...model, id: model.id.trim() })).filter(model => model.id);
  form.model = enabledModel(models, form.model);
  form.model2 = enabledModel(models, form.model2, false);
}

function resetImagePreset() {
  restoreImagePreset();
  refreshApis();
  emit('notice', '画图接口已恢复预置默认');
}

function openWorld(id: string) { editingWorldId.value = id; push('world-detail'); }
function changeWorld(id: string) { toggleWorld(id); refreshWorlds(); }
function deleteWorld(id: string) {
  const rule = worlds.value.items.find(item => item.id === id)
  if (!rule || props.streaming) return
  askConfirm('删除「' + rule.name + '」？', '所有故事都将失去这条附加设定。已有对话不会被删除。', () => {
    if (props.streaming) return
    removeWorld(id)
    refreshWorlds()
    void back()
    emit('notice', '设定已删除')
  }, '删除', true)
}

function stopTest() {
  probeRevision++;
  connection?.abort();
  connection = null;
  testing.value = false;
  checkingAll.value = false;
}

async function testConnection() {
  if (editingImage.value || editingApi.value?.enabled === false || testing.value || checkingAll.value) return;
  // 预置接口锁死（v1.3.45）：测连接也只测它自己的模型。
  const own = presetOwnModelId(editingApiId.value);
  const model = own ?? enabledModel(form.models.map(entry => ({ ...entry, id: entry.id.trim() })).filter(entry => entry.id), form.model);
  if (missingApiData(model)) return;
  const revision = ++probeRevision;
  testing.value = true;
  testFailChecklist.value = false;
  status.value = { text: '正在测试连接……', kind: '' };
  const result = await pingModel(model);
  if (revision !== probeRevision) return;
  testing.value = false;
  testFailChecklist.value = !result.ok;
  status.value = result.ok
    ? { text: '已收到模型回复，耗时 ' + result.secs + ' 秒。', kind: 'ok' }
    : { text: '连接失败：' + result.reason, kind: 'bad' };
}

async function pingModel(modelId: string): Promise<{ ok: boolean; secs: string; reason: string }> {
  const t0 = Date.now();
  const ctl = new AbortController();
  connection = ctl;
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(endpoint(form.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + form.key.trim() },
      body: JSON.stringify({ model: modelId, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
      signal: ctl.signal,
    });
    const reason = await chatProbeIssue(res);
    if (connection !== ctl) return { ok: false, secs: '', reason: '已中断' };
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    return { ok: !reason, secs, reason };
  } catch (e: any) {
    if (connection !== ctl) return { ok: false, secs: '', reason: '已中断' };
    return { ok: false, secs: '', reason: e?.name === 'AbortError' ? '连接超时（15 秒无响应）' : '网络错误或地址不可达' };
  } finally {
    clearTimeout(timer);
    if (connection === ctl) { connection = null; }
  }
}

// 检测全部模型（v1.3.9，G2）：逐个串行发 ping，逐行写状态；检测只报告，不改任何开关。
async function testAllModels() {
  if (editingImage.value || editingApi.value?.enabled === false || testing.value || checkingAll.value) return;
  // 预置接口锁死（v1.3.45）：逐个检测也只检测它自己的模型。
  const own = presetOwnModelId(editingApiId.value);
  const ids = form.models.map(entry => entry.id.trim()).filter(id => id && (!own || id === own) && form.models.find(entry => entry.id.trim() === id)?.enabled);
  if (missingApiData(ids[0] || '')) return;
  const revision = ++probeRevision;
  testFailChecklist.value = false;
  checkingAll.value = true;
  firstFailure.value = '';
  checkResults.value = {};
  status.value = { text: `正在检测第 1/${ids.length} 个……`, kind: '' };
  let passed = 0;
  let failed = 0;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    checkResults.value[id] = { state: 'checking' };
    status.value = { text: `正在检测第 ${i + 1}/${ids.length} 个……`, kind: '' };
    const result = await pingModel(id);
    if (!checkingAll.value || revision !== probeRevision) return;
    if (result.ok) { checkResults.value[id] = { state: 'ok', secs: result.secs }; passed++; }
    else {
      checkResults.value[id] = { state: 'fail', reason: result.reason };
      failed++;
      if (!firstFailure.value) firstFailure.value = `「${displayNameOf(form.models.find(entry => entry.id.trim() === id) ?? { id, enabled: true })}」失败：${result.reason}`;
    }
  }
  checkingAll.value = false;
  status.value = { text: `检测完成：${passed} 个通过、${failed} 个失败（共 ${ids.length} 个）。`, kind: failed ? 'bad' : 'ok' };
}

// 移除失败的模型（v1.3.9，G4）：检测跑完、有失败时才出现；当前模型不删，至少留一个启用的模型。
function removeFailedModels() {
  const failedIds = Object.entries(checkResults.value).filter(([, result]) => result.state === 'fail').map(([id]) => id);
  if (!failedIds.length) return;
  askConfirm('移除失败的模型',
    `${failedIds.length} 个模型刚才检测没通过。先确认是不是临时的网络问题、限流、接口地址或定价问题，再决定删不删。`,
    () => {
      const remaining = form.models.filter(entry => !failedIds.includes(entry.id.trim()) || entry.id.trim() === form.model);
      if (!remaining.some(entry => entry.enabled && entry.id.trim())) { status.value = { text: '至少要保留一个启用的模型。', kind: 'bad' }; return; }
      const removed = form.models.length - remaining.length;
      form.models = remaining;
      updateModelChoices();
      for (const id of failedIds) delete checkResults.value[id];
      firstFailure.value = '';
      status.value = { text: `已移除 ${removed} 个检测失败的模型。`, kind: 'ok' };
    }, '移除', true);
}

// 同步模型列表（v1.3.9，G1＋G4）。
const syncLocalIds = computed(() => form.models.map(model => model.id.trim()).filter(Boolean));
const syncUnionTotal = computed(() => new Set([...sync.remote, ...syncLocalIds.value]).size);
const syncStaleIds = computed(() => sync.fetched && sync.remote.length
  ? syncLocalIds.value.filter(id => !sync.remote.includes(id)) : []);
function syncRowName(id: string): string {
  const local = form.models.find(model => model.id.trim() === id);
  return local ? displayNameOf(local) : modelDisplayName(id);
}
const syncVisibleRows = computed(() => {
  const q = sync.query.trim().toLowerCase();
  const rows = sync.remote.map(id => ({ id, added: syncLocalIds.value.includes(id) }));
  if (!q) return rows;
  return rows.filter(row => syncRowName(row.id).toLowerCase().includes(q) || row.id.toLowerCase().includes(q));
});
const syncVisibleStale = computed(() => {
  const q = sync.query.trim().toLowerCase();
  if (!q) return syncStaleIds.value;
  return syncStaleIds.value.filter(id => syncRowName(id).toLowerCase().includes(q) || id.toLowerCase().includes(q));
});

function stopSync() {
  syncCtl?.abort()
  syncCtl = null
  sync.loading = false
}

function openSync() {
  if (missingApiData('', false)) return;
  sync.loading = false;
  sync.fetched = false;
  sync.remote = [];
  sync.skipped = 0;
  sync.query = '';
  sync.statusText = '';
  sync.statusKind = '';
  push('api-sync');
  void fetchModels();
}

async function fetchModels() {
  if (sync.loading) return;
  syncCtl?.abort();
  const ctl = new AbortController();
  syncCtl = ctl;
  const timer = setTimeout(() => ctl.abort(), 15000);
  sync.loading = true;
  sync.statusText = '正在拉取模型列表……';
  sync.statusKind = '';
  try {
    const res = await fetch(modelsEndpoint(form.url), {
      headers: { Authorization: 'Bearer ' + form.key.trim() },
      signal: ctl.signal,
    });
    if (syncCtl !== ctl) return;
    if (!res.ok) { sync.statusText = `连接失败：HTTP ${res.status}`; sync.statusKind = 'bad'; sync.fetched = false; return; }
    const data: any = await res.json().catch(() => null);
    const list: any[] = Array.isArray(data?.data) ? data.data : [];
    const ids: string[] = [...new Set(list.map((item: any) => typeof item?.id === 'string' ? item.id.trim() : '').filter(Boolean))];
    const chatIds = ids.filter(id => isChatModelId(id));
    sync.skipped = ids.length - chatIds.length;
    // 预置接口锁死（v1.3.45）：拉回来的列表里也只留它自己的模型，别的带不回来。
    const own = presetOwnModelId(editingApiId.value);
    sync.remote = own ? chatIds.filter(id => id === own) : chatIds;
    sync.fetched = true;
    sync.statusText = sync.remote.length ? `已拉取 ${sync.remote.length} 个模型。` : '该接口没有返回模型，请检查地址与密钥。';
    sync.statusKind = sync.remote.length ? 'ok' : 'bad';
  } catch (e: any) {
    if (syncCtl !== ctl) return;
    sync.fetched = false;
    if (e?.name === 'AbortError') sync.statusText = '连接超时（15 秒无响应），请检查接口地址或稍后再试。';
    else sync.statusText = '连接失败：网络错误或地址不可达。';
    sync.statusKind = 'bad';
  } finally {
    clearTimeout(timer);
    if (syncCtl === ctl) { syncCtl = null; sync.loading = false; }
  }
}

function syncToggle(id: string) {
  const index = form.models.findIndex(model => model.id.trim() === id);
  if (index >= 0) {
    const entry = form.models[index];
    if (entry.id.trim() === form.model) { sync.statusText = '当前模型不能在这里移除。'; sync.statusKind = 'bad'; return; }
    if (entry.enabled && form.models.filter(model => model.enabled && model.id.trim()).length <= 1) {
      sync.statusText = '至少要保留一个启用的模型。'; sync.statusKind = 'bad'; return;
    }
    form.models.splice(index, 1);
    updateModelChoices();
    sync.statusText = `已移除「${id}」。`; sync.statusKind = 'ok';
  } else {
    form.models.push({ id, enabled: true });
    updateModelChoices();
    sync.statusText = `已添加「${id}」。`; sync.statusKind = 'ok';
  }
}

function syncAddAll() {
  const missing = sync.remote.filter(id => !syncLocalIds.value.includes(id));
  if (!missing.length) { sync.statusText = '全部模型都已添加。'; sync.statusKind = ''; return; }
  for (const id of missing) form.models.push({ id, enabled: true });
  updateModelChoices();
  sync.statusText = `已添加 ${missing.length} 个模型。`; sync.statusKind = 'ok';
}

function syncRemoveAll() {
  const removable = form.models.filter(model => sync.remote.includes(model.id.trim()) && model.id.trim() !== form.model);
  if (!removable.length) { sync.statusText = '没有可移除的模型。'; sync.statusKind = ''; return; }
  form.models = form.models.filter(model => !removable.includes(model));
  updateModelChoices();
  sync.statusText = `已移除 ${removable.length} 个模型。`; sync.statusKind = 'ok';
}

function cleanupStale() {
  const stale = syncStaleIds.value.filter(id => id !== form.model);
  if (!stale.length) return;
  askConfirm('清理未返回的模型',
    '这些模型这次接口没有返回，可能已下架或改了名字。只清理你确认的，删了也可以随时从同步列表里加回来。',
    () => {
      form.models = form.models.filter(model => !stale.includes(model.id.trim()));
      updateModelChoices();
      sync.statusText = `已清理 ${stale.length} 个未返回的模型。`; sync.statusKind = 'ok';
    }, '清理', true);
}

// 模型参数详情页（v1.3.9，G5）。
function openModelDetail(entry: ApiModel) {
  detailModelId.value = entry.id;
  Object.assign(detailForm, modelDraft(entry))
  detailStatus.value = { text: '', kind: '' };
  push('model-detail');
}

function saveModelDetail() {
  const entry = form.models.find(model => model.id === detailModelId.value);
  if (!entry) return;
  const context = detailForm.contextWindow.trim();
  if (context && (!/^\d+$/.test(context) || Number(context) <= 0 || Number(context) > 10000000)) {
    detailStatus.value = { text: '请输入 1 至 1000 万之间的整数，或留空。', kind: 'bad' };
    return;
  }
  const name = detailForm.displayName.trim();
  if (name) entry.displayName = name; else delete entry.displayName;
  if (context) entry.contextWindow = Number(context); else delete entry.contextWindow;
  if (detailForm.vision === null) delete entry.vision; else entry.vision = detailForm.vision;
  if (detailForm.toolUse === null) delete entry.toolUse; else entry.toolUse = detailForm.toolUse;
  if (detailForm.reasoning === null) delete entry.reasoning; else entry.reasoning = detailForm.reasoning;
  // 用户亲手标「有」压过旧实测标记：清对应项，下轮重新探针（实测行随之消失）。
  if (editingApi.value?.url && detailModelId.value) {
    if (detailForm.toolUse === true) clearMeasuredField(editingApi.value.url, detailModelId.value, 'toolUse');
    if (detailForm.reasoning === true) clearMeasuredField(editingApi.value.url, detailModelId.value, 'reasoningEffort');
    measuredTick.value++;
  }
  const group = detailForm.group.trim();
  if (group) entry.group = group; else delete entry.group;
  status.value = { text: '参数已更新，保存接口后生效。', kind: '' };
  void back();
}

function addPaste() {
  const v = worldPaste.value.trim();
  if (!v) { emit('notice', '先粘贴设定文字再添加'); return; }
  const name = (v.split('\n')[0] || '自定义设定').slice(0, 16);
  addWorld(name, v);
  refreshWorlds();
  worldPaste.value = '';
  emit('notice', '设定已添加并启用');
}

async function addFiles(input: HTMLInputElement) {
  const files = Array.from(input.files || []);
  input.value = '';
  let n = 0;
  for (const f of files) {
    try { const text = await f.text(); if (!text.trim()) continue; addWorld((f.name.replace(/\.[^.]+$/, '').slice(0, 24)) || '导入设定', text); n++; } catch {}
  }
  refreshWorlds();
  if (n) emit('notice', `已导入 ${n} 份设定`); else emit('notice', '没有读到可用的设定文字');
}
</script>

<template>
  <Transition name="settings-view" appear @after-enter="emit('transition-enter')" @after-leave="afterSettingsLeave">
    <section v-show="props.open" class="settings-view ed-settings" :class="{'is-split':split}" role="dialog" aria-modal="true" aria-label="设置"
      @click.self="!split && currentPage !== 'save' && closeAll()">
      <div ref="viewport" class="settings-viewport" :style="{translate:sheetOffset?'0 '+sheetOffset+'px':undefined}" :class="{ 'is-wide': stack.at(-1) === 'playground', 'is-pulling':!!sheetOffset }">
        <div ref="track" class="settings-track" :class="{ 'settings-track-sliding': slideTrack && !dragging }"
          :style="{ transform: split ? undefined : `translateX(calc(${-(stack.length - 1) * 100}% + var(--pref-swipe, 0) * 100%))` }">
          <section v-for="(page, depth) in leavingStack ?? stack" :key="page" class="settings-page" :class="{'is-behind': depth < stack.length - 1}" :data-setting="page"
            :inert="!isActive(depth)" :aria-hidden="!isActive(depth) || undefined"
            :style="{ visibility: (split ? !isActive(depth) : pageVisibility[depth] === false) ? 'hidden' : 'visible' }">
            <div v-if="!wide" class="pref-feather pref-top" aria-hidden="true"><i/></div>
            <header class="settings-nav" @pointerdown="holdSheet" @pointermove="pullSheet"
              @pointerup="releaseSheet" @pointercancel="releaseSheet" @lostpointercapture="releaseSheet">
              <div v-if="page==='root'" class="settings-water" aria-hidden="true">
                <Waterline :active="props.open && (split || currentPage==='root')" :night="appearance.skin==='night'" :tint="appearanceTint"/>
              </div>
              <button v-if="depth > (split ? 1 : 0)" type="button" class="icon-btn settings-back" aria-label="返回" title="返回" @click="goBack">
                <ChevronLeft aria-hidden="true"/>
              </button>
              <h2 tabindex="-1" :title="title(page)">{{ title(page) }}</h2>
              <span v-if="!wide && page==='root'" class="pref-imprint" aria-hidden="true">种种</span>
              <button v-if="!split || depth > 0" type="button" class="icon-btn settings-close" aria-label="关闭设置" title="关闭设置" @click="closeAll"><X aria-hidden="true"/></button>
            </header>
            <div class="settings-body" :class="{ 'is-playground': page === 'playground' }"
              @input="page === 'api-detail' && clearApiMessage()">
              <div class="settings-content">
              <template v-if="page === 'root'">
                <div v-if="savesCorrupt" class="sd-corrupt-notice" role="alert">
                  <template v-if="corruptInfo?.reason === 'newer'">这份存档是更新版本写的，当前版本读不了，已停止写入以免覆盖。先升级应用再打开；不要放弃它，升级后还能继续玩。</template>
                  <template v-else>存档读不出来，已停止写入。{{ corruptInfo?.backupPersisted ? '原始存档已另存备份。' : '原始存档没能另存（存储空间不足），只在本页内存里，刷新就会丢——先下载备份。' }}</template>
                  <template v-if="salvageInfo">
                    <span>已逐槽抢救：{{ salvageInfo.completeSlots }} 段完整、{{ salvageInfo.recoverableSlots - salvageInfo.completeSlots }} 段不完整（消息只到完整处）、{{ salvageInfo.slots.length - salvageInfo.recoverableSlots }} 段只剩残存记录。</span>
                    <span v-for="slot in salvageInfo.slots" :key="slot.id">「{{ slot.name }}」{{ slot.complete ? '完整' : '不完整' }}，抢救消息 {{ slot.salvagedMessages }}{{ slot.expectedMessages !== null ? '/' + slot.expectedMessages : '' }} 条{{ slot.problems.length ? '（' + slot.problems.join('；') + '）' : '' }}。</span>
                    <button v-if="salvageInfo.recoverableSlots" type="button" :disabled="salvageBusy" @click="askConfirm('恢复抢救出的存档？','将使用可恢复的记录重新建立存档。建议先下载残存记录导出包。',restoreSalvage,'恢复存档')">恢复抢救出的存档</button>
                    <button type="button" @click="downloadSalvageBundle">下载残存记录导出包</button>
                  </template>
                  <button type="button" @click="downloadCorruptBackup">下载原始存档备份</button>
                  <button type="button" :disabled="salvageBusy" @click="askConfirm('放弃这份存档？','将重新开始，不再读取这份存档。请先下载原始存档备份。',abandonCorrupt,'放弃并重新开始',true)">放弃这份存档，重新开始</button>
                </div>
                <div v-else-if="migrationReport && migrationReport.quarantined.length" class="sd-corrupt-notice" role="alert">
                  读档时隔离了 {{ migrationReport.quarantined.length }} 条损坏记录，其余内容照常。{{ migrationReport.backupPersisted ? '修复前原文已另存。' : '修复前原文没能另存（存储空间不足）。' }}
                  <button type="button" @click="downloadPreMigrationBackup">下载修复前原文</button>
                </div>
                <nav class="ed-directory" aria-label="设置分类">
                  <section v-if="!wide" class="pref-card quick-reading" aria-label="阅读偏好">
                    <button type="button" class="ed-setting" @click="selectSection('reading')">
                      <Palette aria-hidden="true"/><b>外观与排版</b>
                      <span>字号 {{readingSize}} · 行距 {{(readingLeading / 10).toFixed(1)}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                    <SettingSkins v-model="appearance.skin" :style="toneStyle(mistPalette(appearance))"/>
                  </section>
                  <section class="pref-card" aria-label="常用设置">
                    <button type="button" class="ed-setting" :aria-current="activeSection('model') || activeSection('api')" @click="selectSection(modelSection)">
                      <Gem aria-hidden="true"/><b>对话模型</b>
                      <span :class="{ 'needs-setup': !currentApi }">{{ currentApi ? modelValue : choices.length ? '选择模型' : '去连接' }}</span>
                      <ChevronRight aria-hidden="true"/>
                    </button>
                    <button v-if="wide" type="button" class="ed-setting" :aria-current="activeSection('reading')" @click="selectSection('reading')">
                      <Palette aria-hidden="true"/><b>外观与排版</b><span>{{appearanceLabel}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                    <button type="button" class="ed-setting" :aria-current="activeSection('composer')" @click="selectSection('composer')">
                      <Keyboard aria-hidden="true"/><b>输入与反馈</b><span>{{enterPref==='send'?'回车发送':'回车换行'}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                    <button type="button" class="ed-setting" :aria-current="activeSection('external')" @click="selectSection('external')">
                      <Volume2 aria-hidden="true"/><b>朗读</b><span>{{externalValue}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                  </section>
                  <h3 v-if="!wide && storySettings" class="pref-caption">互动故事</h3>
                  <section v-if="storySettings" class="pref-card" aria-label="互动故事">
                    <button type="button" class="ed-setting" :aria-current="activeSection('world')" @click="selectSection('world')">
                      <Globe aria-hidden="true"/><b>世界设定</b><span>{{enabledWorlds ? enabledWorlds+' 项启用' : ''}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                    <button type="button" class="ed-setting" :aria-current="activeSection('compaction-focus')" @click="selectSection('compaction-focus')">
                      <Bookmark aria-hidden="true"/><b>记忆整理</b><span>{{props.state.compactionFocus ? '已设重点' : '自动'}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                    <button type="button" role="switch" class="ed-setting" :aria-checked="registrationNoticesEnabled" @click="toggleRegistrationNotices">
                      <ClipboardList aria-hidden="true"/><b>人物变化提示</b><span></span><i aria-hidden="true"/>
                    </button>
                    <button v-if="showAdjudication" type="button" class="ed-setting" :aria-current="activeSection('adjudication')" @click="selectSection('adjudication')">
                      <Activity aria-hidden="true"/><b>待裁决</b><span>{{adjudicationBadge.badgeCount}}</span><ChevronRight aria-hidden="true"/>
                    </button>
                  </section>
                  <h3 v-if="!wide" class="pref-caption">存档与应用</h3>
                  <section class="pref-card" aria-label="存档与应用">
                    <button type="button" class="ed-setting" :aria-current="activeSection('save')" @click="selectSection('save')">
                      <Archive aria-hidden="true"/><b>存档与备份</b><span></span><ChevronRight aria-hidden="true"/>
                    </button>
                    <button v-if="WidgetPlaygroundPage" type="button" class="ed-setting" :aria-current="activeSection('playground')" @click="selectSection('playground')">
                      <FlaskConical aria-hidden="true"/><b>组件测试场</b><span></span><ChevronRight aria-hidden="true"/>
                    </button>
                    <button type="button" class="ed-setting" :aria-current="activeSection('about')" @click="selectSection('about')">
                      <Info aria-hidden="true"/><b>关于与隐私</b><span></span><ChevronRight aria-hidden="true"/>
                    </button>
                  </section>
                  <p v-if="!wide" class="pref-footnote">存档只保存在当前浏览器，换设备前请先导出。</p>
                </nav>
              </template>

              <template v-else-if="page === 'compaction-focus'">
                <section class="pref-card pref-inset">
                  <div class="memory-heading">
                    <ThreadMark :phase="compactionThreshold"/>
                    <h3>重点保留</h3>
                  </div>
                  <label class="pref-note">
                    <textarea v-model="compactionFocusDraft" :readonly="savingFocus" class="sd-textarea" rows="3" maxlength="500" aria-label="重点保留"
                      placeholder="写下希望它记住的细节（可选）"></textarea>
                  </label>
                  <button class="pref-primary" type="button" :disabled="savingFocus || props.streaming || compactionFocusDraft.trim()===(props.state.compactionFocus||'')" @click="saveCompactionFocus">{{savingFocus?'保存中…':'保存重点'}}</button>
                </section>
                <p class="pref-footnote">{{props.streaming ? '生成中，请稍后保存。' : '只影响这个故事的记忆。'}}</p>
                <section class="pref-card pref-inset pref-inline">
                  <h3>整理时机</h3>
                  <div v-segment class="pref-steps" role="group" aria-label="记忆整理时机">
                    <button v-for="(value,i) in ([0.6,0.8,0.95] as const)" :key="value" type="button"
                      :aria-pressed="compactionThreshold===value" @click="chooseCompactionThreshold(value)">{{['较早','适中','较晚'][i]}}</button>
                  </div>
                </section>
                <p class="pref-footnote">所有故事共用。通常在参考内容达到上限的 {{Math.round(compactionThreshold*100)}}% 时自动整理。</p>
              </template>

              <template v-else-if="page==='composer'">
                <section class="pref-card pref-inset pref-inline">
                  <h3>回车键</h3>
                  <div v-segment class="pref-steps" role="group" aria-label="输入偏好">
                    <button v-for="mode in (['send','newline'] as const)" :key="mode" type="button"
                      :aria-pressed="enterPref===mode" @click="chooseEnterPref(mode)">{{mode==='send'?'发送':'换行'}}</button>
                  </div>
                </section>
                <p class="pref-footnote">{{enterPref==='send'?'用 Shift + Enter 换行。':'点发送按钮或按 Ctrl + Enter 发送。'}}</p>
                <section class="pref-card">
                  <button type="button" role="switch" class="ed-setting" :aria-checked="soundEnabled" @click="toggleSound">
                    <Volume2 aria-hidden="true"/><b>操作音效</b><span></span><i aria-hidden="true"/>
                  </button>
                </section>
              </template>

              <template v-else-if="page === 'external'">
                <div class="pref-card" role="group" aria-label="朗读方式">
                  <button v-for="provider in providersForCapability('tts').filter(p=>p.id!=='own')" :key="provider.id" type="button"
                    class="pref-choice" :aria-pressed="externalProviders.tts === provider.id"
                    :disabled="provider.id==='browser' && !ttsProviderReady('browser')" @click="chooseExternalProvider('tts', provider.id)">
                    <span>{{provider.id==='none'?'关闭':provider.label}}</span>
                    <small v-if="provider.id==='browser' && !ttsProviderReady('browser')">设备不支持</small>
                    <small v-if="provider.id==='deepseek' && !ttsProviderReady('deepseek')">需要密钥</small>
                    <Check v-if="externalProviders.tts===provider.id" aria-hidden="true"/>
                  </button>
                </div>
                <section v-if="externalProviders.tts==='deepseek'" class="pref-card pref-inset ed-api-fields">
                  <label class="sd-field"><span>DeepSeek API Key</span>
                    <input type="password" autocomplete="off" :value="ttsKey" @input="setTtsKey(($event.target as HTMLInputElement).value)"/>
                    <small>朗读时会把所选文字发给 DeepSeek，可能消耗接口额度。</small>
                  </label>
                  <div v-if="ttsReady" v-segment class="pref-steps" role="group" aria-label="朗读音色">
                    <button v-for="voice in (['stella','tide'] as const)" :key="voice" type="button"
                      :aria-pressed="ttsVoice===voice" @click="setTtsVoice(voice)">{{voice==='stella'?'Stella · 女声':'Tide · 男声'}}</button>
                  </div>
                </section>
                <p class="sd-note-line">开启后，在「阅读」中点段落旁的「朗读」。</p>
              </template>

              <template v-else-if="page === 'model'">
                <div v-if="hosted" class="pref-card pref-inset">
                  <h3>{{modelValue}}</h3>
                  <p>当前模型由站点提供。</p>
                </div>
                <template v-else>
                  <label v-if="choices.length>6" class="ed-find"><Search aria-hidden="true"/>
                    <input v-model="modelQuery" type="search" placeholder="搜索模型或接口" aria-label="搜索模型或接口" autocomplete="off"/>
                    <button v-if="modelQuery" type="button" aria-label="清空搜索" @click="modelQuery=''"><X aria-hidden="true"/></button>
                  </label>
                  <p v-if="props.streaming" class="sd-note-line">当前回复完成后可以切换模型。</p>
                  <section v-for="group in modelGroups" :key="group.profile.id" class="pref-card model-branch"
                    :aria-label="group.profile.name">
                    <h3 v-if="multipleModelSources">{{group.profile.name}}</h3>
                    <button v-for="entry in group.entries" :key="entry.model.id" class="pref-choice" type="button"
                      :aria-pressed="isCurrentModel(entry)" :disabled="props.streaming" @click="setActiveModel(entry)">
                      <span>{{displayNameOf(entry.model)}}</span><Check v-if="isCurrentModel(entry)" aria-hidden="true"/>
                    </button>
                  </section>
                  <p v-if="!modelGroups.length" class="sd-note-line" role="status">{{choices.length?'没有符合的模型。':'还没有可用模型，请先连接接口。'}}</p>
                </template>
                <p v-if="modelStatus" class="sd-status bad" role="alert">{{modelStatus}}</p>
                <section class="pref-card">
                  <button type="button" class="ed-setting" @click="push('api')">
                    <Plug aria-hidden="true"/><b>{{hosted?'本机接口':currentApi?'管理接口':'连接模型'}}</b><span></span><ChevronRight aria-hidden="true"/>
                  </button>
                  <details class="pref-fold">
                    <summary><Layers aria-hidden="true"/>每轮参考上限<small>{{requestTextLimit(budgetMode)/10000}} 万字</small><ChevronDown aria-hidden="true"/></summary>
                    <div v-segment class="pref-steps" role="group" aria-label="每轮参考上限">
                      <button v-for="mode in (['35k','50k','80k','100k'] as const)" :key="mode" type="button" :aria-pressed="budgetMode===mode" @click="setBudgetModeUi(mode)">
                        {{ requestTextLimit(mode)/10000 }} 万
                      </button>
                    </div>
                    <p class="sd-note-line">{{budgetHint}}</p>
                  </details>
                </section>
              </template>

              <template v-else-if="page === 'api' || page === 'image'">
                <p v-if="page==='api' && hosted" class="sd-note-line">本站使用 {{modelValue}}，修改本机接口不会切换站点模型。</p>
                <p v-else-if="page==='api' && !currentApi" class="sd-note-line">选择已有接口填入密钥，或添加自己的接口。</p>
                <div v-if="profilesFor(page).items.length" class="pref-card ed-api-list">
                  <div v-for="profile in profilesFor(page).items" :key="profile.id" class="ed-api-profile">
                    <label v-if="page === 'image'" class="sd-radio" :aria-label="'切换到'+profile.name">
                      <input type="radio" name="imageActive" :disabled="!profile.enabled"
                        :checked="profile.id===imageApis.activeId" @change="use(profile,true)" />
                    </label>
                    <button type="button" class="ed-api-main" @click="editApi(page === 'image', profile)">
                      <span>
                        <b>{{profile.name}}</b>
                        <small v-if="profile.model">{{profileModelName(profile)}}</small>
                      </span>
                      <small>{{!profile.enabled?'已停用':page==='api'&&!configuredApis.has(profile)?'待配置':currentApi?.id===profile.id?'当前使用':''}}</small>
                      <ChevronRight aria-hidden="true"/>
                    </button>
                  </div>
                  <button type="button" class="ed-setting add-provider" @click="editApi(page === 'image')">
                    <Plus aria-hidden="true"/><b>添加接口</b>
                  </button>
                </div>
                <button v-else type="button" class="pref-primary" @click="editApi(page==='image')"><Plus aria-hidden="true"/>添加接口</button>
                <button v-if="page === 'image'" type="button" class="sd-row" @click="resetImagePreset"><span class="sd-name">恢复预置接口</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
              </template>

              <template v-else-if="page === 'api-detail'">
                <div class="sd-group ed-api-fields">
                  <label class="sd-field"><span>接口地址</span><input v-model="form.url" type="url" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://api.example.com/v1" autocomplete="off" /><small>{{ editingImage ? '填 images/generations 兼容的服务根地址。' : '填服务商给的 API 地址即可。' }}</small></label>
                  <label class="sd-field"><span>API Key</span><input v-model="form.key" type="password" placeholder="服务商提供的密钥" autocomplete="off" spellcheck="false"/><small>密钥仅保存在此浏览器，请勿在共享设备上保存。</small></label>
                </div>
                <div class="sd-group ed-api-fields">
                  <div v-for="(entry, index) in form.models" :key="index" class="ed-model-entry">
                    <label class="sd-field"><span>模型名称 <small v-if="form.models.length > 1">{{ index + 1 }} / {{ form.models.length }}</small></span><input v-model.trim="entry.id" data-model-id type="text" placeholder="服务商提供的模型 ID" autocomplete="off" autocapitalize="none" spellcheck="false" @change="updateModelChoices" /></label>
                    <div v-if="form.models.length > 1 || !entry.enabled || checkResults[entry.id.trim()]" class="sd-row">
                      <span class="sd-name">{{ entry.enabled ? '已启用' : '已停用' }}</span>
                      <button type="button" class="sd-switch world-switch" role="switch" :aria-checked="entry.enabled" :aria-label="(entry.enabled ? '停用 ' : '启用 ') + entry.id"
                        :disabled="entry.enabled && usableModels.length === 1 && !!entry.id.trim()" @click="entry.enabled = !entry.enabled; updateModelChoices()"></button>
                      <span v-if="!editingImage && checkResults[entry.id.trim()]" class="sd-value">{{ checkLabel(entry.id.trim()) }}</span>
                      <button type="button" class="sd-link sd-link-muted" :aria-label="`移除模型 ${entry.id}`" @click="form.models.splice(index, 1); updateModelChoices()">移除</button>
                    </div>
                    <button v-if="!editingImage && entry.id.trim()" type="button" class="sd-row" @click="openModelDetail(entry)"><span class="sd-name">模型参数</span><span class="sd-value">{{ paramSummary(entry) }}</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                  </div>
                  <button type="button" class="sd-row" @click="form.models.push({ id: '', enabled: true })"><span class="sd-name">添加模型</span><Plus class="sd-arrow"/></button>
                  <button v-if="!editingImage" type="button" class="sd-row" :disabled="sync.loading || testing || checkingAll" @click="openSync"><span class="sd-name">同步模型列表</span><span class="sd-value">从接口拉取</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                </div>
                <details class="pref-fold">
                  <summary><Gem/>模型与思考偏好<ChevronDown/></summary>
                  <div class="sd-group ed-api-fields">
                    <label class="sd-field"><span>接口名称 <small>可选</small></span><input v-model="form.name" type="text" placeholder="如：主用接口" autocomplete="off"/></label>
                  <label class="sd-field"><span>{{ editingImage ? '主要模型' : '当前模型' }}</span>
                    <select v-model="form.model" :disabled="!usableModels.length">
                      <option value="" disabled>请选择模型</option>
                      <option v-for="(entry, index) in usableModels" :key="index" :value="entry.id.trim()">{{ entry.id }}</option>
                    </select>
                  </label>
                  <div v-if="!editingImage" class="sd-field"><span>思考强度</span>
                    <div v-segment :class="wide ? 'sd-chips' : 'pref-steps'" role="group" aria-label="思考强度">
                      <button v-for="level in (['low', 'medium', 'high'] as const)" :key="level" type="button" :aria-pressed="form.thinking === level" :class="{ 'chip-opt':wide, on: wide && form.thinking === level }" @click="form.thinking = level">{{ THINKING_STRENGTH_LABELS[level] }}</button>
                    </div>
                    <small>低想得少、回得快；高想得多、回得慢。默认低。</small>
                  </div>
                  <button v-if="!editingImage && editingApiId" type="button" class="sd-row" @click="applyThinking"><span class="sd-name">应用</span><span class="sd-value">只改思考强度：{{ THINKING_STRENGTH_LABELS[form.thinking] }}</span></button>
                  <label v-if="editingImage" class="sd-field"><span>次要模型（可选）</span>
                    <select v-model="form.model2">
                      <option value="">使用主要模型</option>
                      <option v-for="(entry, index) in usableModels" :key="index" :value="entry.id.trim()">{{ entry.id }}</option>
                    </select>
                  </label>
                  <label v-if="editingImage" class="sd-field"><span>出图尺寸</span>
                    <select v-model="form.size">
                      <option v-for="size in IMAGE_SIZES" :key="size" :value="size">{{ size.replace('x', ' × ') }}</option>
                    </select>
                  </label>
                  </div>
                </details>
                <details v-if="!editingImage" class="pref-fold">
                  <summary><Activity/>连接诊断<ChevronDown/></summary>
                  <p v-if="form.url.trim()" class="sd-note-line">请求地址：{{endpoint(form.url)}}</p>
                  <p class="sd-note-line">测试会发送真实请求，可能消耗额度。保存接口不需要测试。</p>
                  <button type="button" class="sd-row" :disabled="testing || checkingAll || editingApi?.enabled === false" @click="testConnection"><span class="sd-name">测试连接</span><span class="sd-value">当前模型</span></button>
                  <button v-if="usableModels.length > 1" type="button" class="sd-row" :disabled="testing || checkingAll || editingApi?.enabled === false" @click="testAllModels"><span class="sd-name">检测全部模型</span><span class="sd-value">已启用 {{ usableModels.length }} 个</span></button>
                  <button v-if="failedCheckCount" type="button" class="sd-row danger" @click="removeFailedModels"><span class="sd-name">移除失败的模型（{{ failedCheckCount }}）</span></button>
                  <p v-if="firstFailure" class="sd-note-line">{{ firstFailure }}</p>
                  <p v-if="testFailChecklist" class="sd-note-line">检查接口地址、密钥和模型名称是否完整，或确认服务是否可用。</p>
                </details>
                <button v-if="editingApi && (!editingApi.enabled || editingImage || configuredApis.has(editingApi))"
                  type="button" role="switch" class="ed-setting" :aria-checked="editingApi.enabled"
                  :disabled="props.streaming || testing || checkingAll || !canDisableApi(editingProfiles, editingApi)"
                  @click="changeApi(editingApi.id,editingImage)">
                  <Plug aria-hidden="true"/><b>启用接口</b><span></span><i aria-hidden="true"/>
                </button>
                <button v-if="editingApi" type="button" class="ed-clear ed-remove-provider" :disabled="props.streaming || testing || checkingAll || editingProfiles.items.length <= 1 || !canDisableApi(editingProfiles, editingApi)" @click="confirmDeleteApi">删除该接口</button>
              </template>

              <template v-else-if="page === 'api-sync'">
                <p class="sd-note-line">从当前接口拉取它能用的模型。只列聊天模型；拉取不启用接口，已有模型原样保留。</p>
                <label v-if="syncUnionTotal > 8" class="more-search">
                  <Search class="more-search-icon" aria-hidden="true" />
                  <input v-model="sync.query" type="search" placeholder="搜模型名或 id" autocomplete="off" />
                </label>
                <p v-if="sync.loading" class="sd-note-line">正在拉取模型列表……</p>
                <div v-if="sync.fetched" class="sd-group">
                  <div class="sd-group-title">模型 · 远端 {{ syncUnionTotal }} 个</div>
                  <div v-for="row in syncVisibleRows" :key="row.id" class="sd-row">
                    <span class="sd-name">{{ syncRowName(row.id) }}</span>
                    <span class="sd-desc">{{ row.id }}</span>
                    <button v-if="!row.added" type="button" class="sd-link" @click="syncToggle(row.id)">＋</button>
                    <span v-else-if="row.id === form.model" class="sd-value">✓ 已添加</span>
                    <button v-else type="button" class="sd-link" @click="syncToggle(row.id)">✓ 已添加</button>
                  </div>
                  <p v-if="!syncVisibleRows.length" class="sd-note-line">没有符合的模型。</p>
                  <button type="button" class="sd-row" @click="sync.remote.some(id => !syncLocalIds.includes(id)) ? syncAddAll() : syncRemoveAll()">
                    <span class="sd-name">{{ sync.remote.some(id => !syncLocalIds.includes(id)) ? '全部添加' : '全部移除' }}</span>
                  </button>
                  <p v-if="sync.skipped" class="sd-note-line">已略过 {{ sync.skipped }} 个非聊天模型。</p>
                </div>
                <div v-if="syncStaleIds.length" class="sd-group">
                  <div class="sd-group-title">未返回的模型 · {{ syncStaleIds.length }} 个</div>
                  <p class="sd-note-line">这些模型这次接口没有返回，可能已下架或改了名字，不会自动删除。</p>
                  <div v-for="id in syncVisibleStale" :key="id" class="sd-row">
                    <span class="sd-name">{{ syncRowName(id) }}</span>
                    <span class="sd-desc">{{ id }}</span>
                    <span class="sd-value">未返回</span>
                  </div>
                  <button type="button" class="sd-row" @click="cleanupStale"><span class="sd-name">清理未返回的模型</span></button>
                </div>
                <button v-if="!sync.loading && (!sync.fetched || !sync.remote.length)" type="button" class="sd-row" @click="fetchModels"><span class="sd-name">重新拉取</span></button>
                <div v-if="sync.statusText" class="sd-status" role="status" :class="sync.statusKind || undefined">{{ sync.statusText }}</div>
              </template>

              <template v-else-if="page === 'model-detail'">
                <p class="sd-note-line">模型 id（只读）：{{ detailModelId }}</p>
                <div class="sd-group">
                  <div class="sd-group-title">显示</div>
                  <label class="sd-field"><span>显示名</span><input v-model="detailForm.displayName" type="text" placeholder="不填则显示模型 id" autocomplete="off" /><small>只改列表里显示的名字，不改实际请求的 id。</small></label>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">上下文</div>
                  <label class="sd-field"><span>上下文窗口</span><input v-model="detailForm.contextWindow" type="text" inputmode="numeric" placeholder="自动" autocomplete="off" /><small>单位是 token。留空时优先采用已知的模型窗口，未知时按字数控制。</small></label>
                  <div class="sd-chips">
                    <button v-for="chip in CONTEXT_CHIPS" :key="chip.value" type="button" class="chip-opt" :class="{ on: detailForm.contextWindow === String(chip.value) }" @click="detailForm.contextWindow = String(chip.value)">{{ chip.label }}</button>
                  </div>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">能力</div>
                  <div class="sd-row"><span class="sd-name">视觉输入</span><button type="button" class="chip-opt" :class="{ on: detailForm.vision === true }" :aria-label="'视觉输入：' + capabilityLabel(detailForm.vision) + '，点按切换'" @click="cycleCapability('vision')">{{ capabilityLabel(detailForm.vision) }}</button></div>
                  <div class="sd-row"><span class="sd-name">工具调用</span><button type="button" class="chip-opt" :class="{ on: detailForm.toolUse === true }" :aria-label="'工具调用：' + capabilityLabel(detailForm.toolUse) + '，点按切换'" @click="cycleCapability('toolUse')">{{ capabilityLabel(detailForm.toolUse) }}</button></div>
                  <div class="sd-row"><span class="sd-name">思考</span><button type="button" class="chip-opt" :class="{ on: detailForm.reasoning === true }" :aria-label="'思考：' + capabilityLabel(detailForm.reasoning) + '，点按切换'" @click="cycleCapability('reasoning')">{{ capabilityLabel(detailForm.reasoning) }}</button></div>
                  <div v-for="item in detailMeasured" :key="item.field" class="sd-row"><span class="sd-name">{{ item.label }}</span><span class="sd-value">实测不支持 · 至 {{ item.until }}</span></div>
                  <button v-if="detailMeasured.length" type="button" class="sd-row" @click="clearDetailMeasured"><span class="sd-name">清除实测记录</span></button>
                  <p class="sd-note-line">选“没有”后不会请求该项能力。若接口拒绝、移除该字段后成功，应用会记住这次结果 7 天。</p>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">分组</div>
                  <label class="sd-field"><span>分组（可选）</span><input v-model="detailForm.group" type="text" placeholder="如：主力" autocomplete="off" /><small>分组仅作备注，不影响模型的使用。</small></label>
                </div>
              </template>

              <template v-else-if="page === 'world'">
                <div class="pref-statement" v-if="!worlds.items.length">
                  <Globe aria-hidden="true"/>
                  <h3>还没有附加设定</h3>
                  <p>可以写下世界规则，或导入已有设定。启用后会用于所有互动故事，不影响普通聊天。</p>
                </div>
                <div v-else class="sd-group">
                  <div class="sd-group-title">启用的设定对所有互动故事生效</div>
                  <div v-for="world in worlds.items" :key="world.id" class="sd-row world-rule">
                    <button type="button" class="ed-api-main" @click="openWorld(world.id)"><b>{{world.name}}</b><small>{{world.content.length}} 字</small></button>
                    <button type="button" class="sd-switch world-switch" role="switch" :aria-checked="world.enabled" :aria-label="(world.enabled ? '停用 ' : '启用 ') + world.name" @click="changeWorld(world.id)"></button>
                    <button type="button" class="sd-row-edit" :aria-label="'查看'+world.name" @click="openWorld(world.id)"><ChevronRight/></button>
                  </div>
                </div>
                <button type="button" class="pref-primary" @click="push('world-add')"><Plus/>添加设定</button>
              </template>

              <template v-else-if="page === 'world-detail' && editingWorld">
                <div class="sd-group">
                  <div class="sd-row">
                    <span class="sd-name">启用</span>
                    <button type="button" class="sd-switch world-switch" role="switch" aria-label="启用世界设定" :aria-checked="editingWorld.enabled" @click="changeWorld(editingWorld.id)"></button>
                  </div>
                </div>
                <div class="sd-block">{{ editingWorld.content }}</div>
                <div class="sd-group">
                  <button type="button" class="sd-row danger" :disabled="props.streaming" @click="deleteWorld(editingWorld.id)"><span class="sd-name">删除该设定</span></button>
                </div>
              </template>

              <template v-else-if="page === 'world-add'">
                <label class="pref-note"><span>设定文字</span><textarea v-model="worldPaste" class="sd-textarea" rows="7" aria-label="设定文字" placeholder="写下一条世界里的规则，或导入已有设定。"></textarea></label>
                <div class="sd-group">
                  <button type="button" class="pref-primary" :disabled="!worldPaste.trim()" @click="addPaste">添加设定</button>
                  <button type="button" class="sd-row" @click="worldFileInput?.click()"><span class="sd-name">上传设定文件</span><span class="sd-value">TXT · MD</span><ChevronRight class="sd-arrow" aria-hidden="true"/></button>
                </div>
                <input :ref="el => worldFileInput = el as HTMLInputElement | null" class="file-hidden" type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" multiple @change="addFiles($event.target as HTMLInputElement)" />
              </template>


              <template v-else-if="page === 'reading'">
                <section class="pref-card skin-picker">
                  <SettingSkins v-if="!wide" v-model="appearance.skin" :style="toneStyle(mistPalette(appearance))"/>
                  <div v-else class="ed-skins" role="group" aria-label="外观">
                    <button v-for="option in skinOptions" :key="option.id" type="button" class="ed-skin" :data-tone="option.id"
                      :aria-pressed="appearance.skin === option.id" @click="appearance.skin = option.id">
                      <span aria-hidden="true" class="ed-skin-sample"><i/><i/><i/></span>
                      <b>{{option.name}}</b>
                      <Check v-if="appearance.skin === option.id" aria-hidden="true"/>
                    </button>
                  </div>
                  <div v-if="appearance.skin === 'mist'" class="skin-tones" role="group" aria-label="雾面底色">
                    <button v-for="tone in mistTones" :key="tone.id" type="button" class="skin-tone"
                      :aria-pressed="appearance.tone === tone.id" :style="toneStyle(tone)" @click="appearance.tone = tone.id">
                      <i aria-hidden="true"></i><span>{{tone.name}}</span>
                    </button>
                    <label class="skin-tone" :class="{ 'is-custom':appearance.tone === 'custom' }" :style="toneStyle(customTone)">
                      <i><Plus aria-hidden="true"/><input type="color" aria-label="自定义底色" :value="appearance.custom"
                        @input="pickCustomTone" @change="pickCustomTone"></i>
                      <span>自定义</span>
                    </label>
                  </div>
                </section>
                <ReadingDesk :story="storySettings"/>
              </template>
              <template v-else-if="page === 'director-audit'">
                <div class="settings-group">
                  <button type="button" class="settings-row" role="switch" aria-label="观察模式" :aria-checked="auditMode === 'observe'" @click="toggleAuditMode">
                    <span class="settings-row-text">观察模式<small>{{ auditMode === 'observe' ? '记录审计结果' : '暂停记录' }}</small></span>
                    <span class="world-switch" :aria-checked="auditMode === 'observe'" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="settings-row" @click="push('director-log')">
                    <span class="settings-row-text">审计日志</span>
                    <ChevronRight class="settings-chevron" aria-hidden="true" />
                  </button>
                </div>
              </template>

              <template v-else-if="page === 'labs'">
                <div class="sd-group">
                  <div class="sd-group-title">试验性功能</div>
                  <button type="button" class="sd-row" role="switch" :aria-checked="minimalModeEnabled" @click="toggleMinimalMode">
                    <span class="sd-name">极简模式</span>
                    <span class="sd-switch world-switch" :aria-checked="minimalModeEnabled" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="suspendResumeEnabled" @click="toggleSuspendResume">
                    <span class="sd-name">提示恢复中断的生成</span>
                    <span class="sd-desc">重新打开时，安全可重发的文字会先征求确认。关闭后保留记录，不提示、不自动发送。</span>
                    <span class="sd-switch world-switch" :aria-checked="suspendResumeEnabled" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="settlementExperimentEnabled" :disabled="props.streaming" @click="toggleSettlementExperiment">
                    <span class="sd-name">v2 结算实验（E13）</span>
                    <span class="sd-desc">实验功能，默认关。开后下一轮起，创作与供给不变，只把结算换成 [报] 事实行由程序入账，人生轮暂不给工具；关掉即回旧路，旧存档照常能玩。生成期间不能切换。</span>
                    <span class="sd-switch world-switch" :aria-checked="settlementExperimentEnabled" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="mindHostEnabled" :disabled="props.streaming" @click="toggleMindHost">
                    <span class="sd-name">人物认知账本（MIND）</span>
                    <span class="sd-desc">实验功能，默认关。开后下一轮起，程序按结算行记人物认知，待裁决条目在设置里逐条处理；关掉即停，旧存档照常能玩。生成期间不能切换。</span>
                    <span class="sd-switch world-switch" :aria-checked="mindHostEnabled" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="promptShrinkEnabled" :disabled="props.streaming" @click="togglePromptShrink">
                    <span class="sd-name">提示词缩减（实验）</span>
                    <span class="sd-desc">实验功能，默认关。开后下一轮起，常驻提示词按信号门控缩减约四分之一；关掉即回原样，旧存档照常能玩。生成期间不能切换。</span>
                    <span class="sd-switch world-switch" :aria-checked="promptShrinkEnabled" aria-hidden="true"></span>
                  </button>
                </div>
              </template>
              <template v-else-if="page === 'egi'">
                <div class="sd-group">
                  <button type="button" class="sd-row" role="switch" :aria-checked="egiPresentationEnabled" :disabled="props.streaming" @click="toggleEgiPresentation">
                    <span class="sd-egi-copy"><span class="sd-name">EGI · 增量呈现</span>
                    <span class="sd-desc">正式模式，默认开。下一次实时人生面板挂载时，仅符合条件的作品启用局部计算与验证；已挂载面板不热切换，历史回看不受影响。</span></span>
                    <span class="sd-switch world-switch" :aria-checked="egiPresentationEnabled" aria-hidden="true"></span>
                  </button>
                  <p class="sd-note">上轮状态：{{ egiStatus ? `呈现 ${egiStatus.presentation ?? '—'}${egiStatus.errors?.length ? ' · 界面错误 ' + egiStatus.errors.join('；') : ''}` : '暂无记录，下一轮人生生成后显示。' }}</p>
                </div>
              </template>

              <template v-else-if="page === 'adjudication'">
                <div class="sd-group">
                  <div v-for="row in adjudicationRows" :key="row.id" class="sd-row" style="flex-wrap: wrap; min-height: 44px">
                    <span class="sd-name" style="flex: 1 1 100%">{{ row.line }}</span>
                    <span class="sd-desc">{{ row.why }} · 剩 {{ row.remainingTurns }} 轮</span>
                    <button type="button" class="sd-link" style="min-height: 44px; min-width: 44px" :disabled="props.streaming" @click="adjudicateRow(row, 'approve')">批准</button>
                    <button type="button" class="sd-link sd-link-muted" style="min-height: 44px; min-width: 44px" :disabled="props.streaming" @click="adjudicateRow(row, 'reject')">拒绝</button>
                  </div>
                  <p v-if="!adjudicationRows.length" class="sd-note">没有待裁决条目。</p>
                </div>
              </template>

              <DirectorLogPage v-else-if="page === 'director-log'" />

              <WidgetPlaygroundPage v-else-if="page === 'playground' && WidgetPlaygroundPage" />

              <template v-else-if="page === 'about'">
                <section class="pref-card pref-inset pref-about">
                  <h3>种种 <small>版本 {{APP_VERSION}}</small></h3>
                  <p>每个存档有一条主对话。阅读、收藏和故事图鉴都跟着存档走。</p>
                </section>
                <section class="pref-card pref-inset">
                  <h3>数据与隐私</h3>
                  <p>存档保存在当前浏览器，不会自动同步。换设备或清理浏览器前，先在「存档与备份」里导出。</p>
                  <p>发送消息时，相关对话和设定会交给所选模型处理。手动配置的密钥保存在本机，导出存档不包含密钥。</p>
                </section>
              </template>

              <template v-else-if="page === 'save'">
                <SavesPage :embedded="false" :streaming="props.streaming" :state="props.state" @back="goBack"
                  @load="emit('load', $event)" @notice="emit('notice', $event)" @clear="emit('clear')"/>
              </template>
              </div>
            </div>
            <div v-if="!wide" class="pref-feather pref-bottom" aria-hidden="true"><i/></div>
            <footer v-if="page === 'api-detail'" class="ed-settings-foot">
              <span role="status" :class="status.kind">{{ status.text || (testing || checkingAll ? '正在连接…' : props.streaming ? '生成结束后可保存' : apiEdited ? '修改尚未保存' : '保存在本机') }}</span>
              <button type="button" :disabled="props.streaming || testing || checkingAll" @click="save">{{ hosted || editingApi?.enabled===false ? '保存接口' : '保存并使用' }}</button>
            </footer>
            <footer v-else-if="page === 'model-detail'" class="ed-settings-foot">
              <span role="status" :class="detailStatus.kind">{{ detailStatus.text || '保存接口后生效' }}</span>
              <button type="button" @click="saveModelDetail">完成</button>
            </footer>
          </section>
        </div>
      </div>
      <Teleport to="body">
        <ConfirmDialog class="settings-confirm" :open="backupDialog.open" :title="backupDialog.title" :body="backupDialog.body"
          confirm-text="切换并重试" @confirm="finishBackupDialog(true)" @cancel="finishBackupDialog(false)" />
        <ConfirmDialog class="settings-confirm"
          :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body"
          :confirm-text="confirmDlg.confirmText" :danger="confirmDlg.danger"
          @confirm="onConfirmDialog"
          @cancel="cancelConfirm"
        />
      </Teleport>
    </section>
  </Transition>
</template>

<style scoped>
@layer components {

.settings-view .sd-group-title.sd-group-fold {
  display: flex;
  align-items: center;
  gap: var(--sp-1);
  width: 100%;
  background: transparent;
  border: 0;
  text-align: left;
  cursor: pointer;
}
.settings-view .sd-fold-arrow { width: 16px; height: 16px; flex: none; transition: transform .15s ease-out; transform: rotate(90deg); }
.settings-view .sd-group-fold.collapsed .sd-fold-arrow { transform: rotate(0deg); }
/* 接口列表行尾的编辑入口：点它与点接口名一样进编辑页。 */
.settings-view .sd-row-edit {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  background: transparent;
  border: 0;
  cursor: pointer;
}
.settings-view .sd-row-edit .sd-arrow { margin-left: 0; }
.version-note { padding: var(--sp-3); color: var(--grey-9); font-size: var(--fs-14); line-height: 1.7; }
.version-note h3 { margin: 0; font-size: var(--fs-14); }
.version-note time { color: var(--grey-7); }
.version-note ul { margin: var(--sp-2) 0 0; padding-inline-start: var(--sp-4); list-style: disc; }
.version-note li + li { margin-top: var(--sp-1); }
.settings-view .sd-egi-copy { display: grid; min-width: 0; flex: 1; gap: 2px; }
.settings-view .sd-egi-copy .sd-desc { margin-left: 0; }
.settings-view .sd-egi-copy + .sd-switch { flex: none; }

}
</style>
