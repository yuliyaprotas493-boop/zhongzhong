<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import './theme/pages/settings.css';
import './theme/pages/more.css';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, FlaskConical, Gem, ImagePlus, Info, Type, Palette, Plug, Plus, RotateCcw, Search, X, Keyboard, Volume2 } from './icons';
import { downloadSlotExport } from '../core/saveIo';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI } from '../text/defaultCfg';
import { APP_VERSION } from '../text/appVersion';
import DirectorLogPage from './pages/DirectorLogPage.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import { createOverlayFocus, trapTabKey } from './focusTrap';
import { readModelPreferences, writeModelPreferences, registerBackupDialog, type ModelRef } from './backupModel';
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
  THINKING_STRENGTH_LABELS, activeSlot, flushSaves, saveState, modelDisplayName, displayNameOf, isChatModelId, getBudgetMode, setBudgetMode,
  isPresetApiProfile, presetOwnModel, presetOwnModelId,
  KNOWN_MODEL_CONTEXT_WINDOWS,
  getWorlds, addWorld, removeWorld, toggleWorld, type ApiProfile, type ApiModel, type ThinkingStrength,
  isSavesCorrupt, getSavesCorruptBackup, getSavesCorruptInfo, abandonCorruptSaves, getLastEnvelopeMigration, getPreMigrationBackup,
  getSnapshotSalvageInfo, getSnapshotSalvageBundle, restoreSnapshotSalvage,
} from '../core/storage';
import { requestTextLimit, type BudgetMode } from '../core/requestBudget';
import { endpoint, modelsEndpoint } from '../core/modelUrls';
import { readMeasuredCapabilities, clearMeasuredCapabilities, clearMeasuredField, MEASURED_CAPABILITY_TTL_MS, type MeasuredCapabilityField } from '../core/measuredCapability';
import { customMist, mistPalette, mistTones, readAppearance, saveAppearance, validMistColor } from './theme/appearance'
import { prepareModel } from '../core/modelPort';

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

type Page = 'skin' | 'adjudication' | 'compaction-focus' | 'compaction-threshold' | 'composer' | 'root' | 'api' | 'model' | 'world' | 'save' | 'reading' | 'image' | 'about' | 'version' | 'director-audit' | 'director-log' | 'egi' | 'labs' | 'api-detail' | 'api-sync' | 'model-detail' | 'world-detail' | 'world-add' | 'external';
const stack = ref<Page[]>(['root']);
const leavingStack = shallowRef<Page[] | null>(null);
const slideTrack = ref(false);
const viewport = ref<HTMLElement | null>(null);
const track = ref<HTMLElement | null>(null);
// P0-1 保险：非当前页过渡结束后隐藏
const pageVisibility = ref<Record<number, boolean>>({ 0: true });
let navToken = 0;
const apis = shallowRef({ ...getApis() });
const imageApis = shallowRef(getApis(true));
/** P1-5：存档损坏保护态——启动时读档失败即为真，整个会话不再变；备份在 CORRUPT_SAVES_KEY 下。 */
const savesCorrupt = ref(isSavesCorrupt());
const corruptInfo = ref(getSavesCorruptInfo());
const abandonArmed = ref(false);
const salvageInfo = ref(getSnapshotSalvageInfo());
const salvageArmed = ref(false);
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
  if (!salvageArmed.value) { salvageArmed.value = true; return; }
  if (salvageBusy.value) return;
  salvageBusy.value = true;
  try {
    const out = await restoreSnapshotSalvage();
    if (out.ok) location.reload();
    else { salvageArmed.value = false; emit('notice', out.error || '抢救恢复失败，未覆盖盘上现场。'); }
  } finally { salvageBusy.value = false; }
}
function downloadPreMigrationBackup() { downloadRaw(getPreMigrationBackup(), 'wanshi-saves-pre-migration-backup.json'); }
async function abandonCorrupt() {
  if (!abandonArmed.value) { abandonArmed.value = true; return; }
  if (await abandonCorruptSaves()) location.reload();
  else { abandonArmed.value = false; emit('notice', '没能放弃：存档可能已被另一标签页推进，请刷新后再看。'); }
}
const worlds = shallowRef({ ...getWorlds() });
const compactionThreshold = ref(getCompactionThreshold());
const compactionFocusDraft = ref('');
function openCompactionFocus() {
  compactionFocusDraft.value = props.state.compactionFocus ?? '';
  push('compaction-focus');
}
async function saveCompactionFocus() {
  if (props.streaming) return;
  const previous = props.state.compactionFocus;
  const value = compactionFocusDraft.value.trim();
  if (value) props.state.compactionFocus = value;
  else delete props.state.compactionFocus;
  // saveState 只排队（IDB 后端）：等 flush 落袋才算存上，失败回滚草稿。
  const scheduled = saveState(props.state);
  if (!scheduled || !(await flushSaves())) {
    if (previous === undefined) delete props.state.compactionFocus;
    else props.state.compactionFocus = previous;
    emit('notice', '无法保存重点保留。');
    return;
  }
  emit('notice', '重点保留已保存。');
  void back();
}
function chooseCompactionThreshold(value: CompactionThreshold) {
  if (!setCompactionThreshold(value)) { emit('notice', '无法保存整理时机设置。'); return; }
  compactionThreshold.value = value;
}
// 外部能力预留（2026-12-08）：联网搜索、读链接的引擎选择，默认未接入；选了只记意向，接好后自动开放。
const externalProviders = ref(getExternalProviders());
const externalValue = computed(() => {
  const provider=externalProviders.value.tts
  return provider==='none'?'关闭':externalProviderLabel(provider)

});
function chooseExternalProvider(capability: ExternalCapability, provider: ExternalProviderId) {
  externalProviders.value = setExternalProvider(capability, provider);
  if (capability === 'tts') refreshTtsReady();
}
const auditMode = ref(readDirectorAuditMode());
const auditSummary = computed(() => auditMode.value === 'observe' ? '观察中' : '已关闭');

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
const enterPrefLabel = computed(() => enterPref.value === 'send' ? 'Enter 发送' : 'Enter 换行');
function chooseEnterPref(value: EnterBehavior) {
  saveEnterPreference(value);
  enterPref.value = value;
  emit('enter-pref-change', value);
  emit('notice', '输入偏好已保存。');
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
const form = reactive({ name: '', url: '', key: '', models: [] as ApiModel[], model: '', model2: '', size: '1024x1024', thinking: 'low' as ThinkingStrength });
const usableModels = computed(() => form.models.filter(model => model.enabled && model.id.trim()));
const status = ref<{ text: string; kind: 'ok' | 'bad' | '' }>({ text: '', kind: '' });

const worldPaste = ref('');
const worldFileInput = ref<HTMLInputElement | null>(null);
const testing = ref(false);
let connection: AbortController | null = null;
// 世界设定功能暂时关闭：隐藏「世界设定」入口（恢复时把 world 行加回 roots）
import { readingSize,readingLeading } from './readingPreferences'
const readingLabel = computed(() => readingSize.value + ' px');
const skinOptions = [
  { id: 'original', name: '原版', description: '默认界面' },
  { id: 'mist', name: '雾面', description: '磨砂卡片 · 可选底色' },
] as const
const appearance = reactive(readAppearance())
const appearanceLabel = computed(() => appearance.skin === 'mist' ? '雾面 · ' + mistPalette(appearance).name : '原版')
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
const rootRows = [
  { page: 'api', title: '接口', icon: Plug },
  { page: 'model', title: '模型', icon: Gem },
  { page: 'skin', title: '外观', icon: Palette },
  { page: 'reading', title: '正文排版', icon: Type },
  { page: 'external', title: '朗读', icon: Volume2 },
  { page: 'composer', title: '输入偏好', icon: Keyboard },
] as const;
// 站点提供的接口不在本地配置列表内，不能拿它当作可编辑或可保存的浏览器档案。
const currentApi = computed(() => {
  void apis.value;
  const profile = activeApi();
  return isApiConfigured(profile) ? profile : null;
});
const hosted = computed(() => isHostProfile(currentApi.value));
// 每个接口只核对一次模型列表，避免在每行反复扫描整组。
const configuredApis = computed(() => new Set(apis.value.items.filter(isApiConfigured)));
const apiValue = computed(() => currentApi.value?.name || '未配置');
const imageValue = computed(() => {
  const current = imageApis.value.items.find(item => item.id === imageApis.value.activeId);
  return current ? current.name : '未配置';
});
// 模型页：模型是接口的下属条目（storage.ts 的 ApiModel 挂在 ApiProfile.models 上），
// 此处只增删「当前接口」组内的模型；地址与密钥仍走接口表单。
const modelProfile = computed<ApiProfile | undefined>(() =>
  apis.value.items.find(item => item.enabled && item.id === apis.value.activeId)
  ?? apis.value.items.find(item => item.enabled)
  ?? apis.value.items[0]);
const modelValue = computed(() => currentApi.value ? profileModelName(currentApi.value) : '未配置');

// 每轮上限（v1.3.28 三档 5 万 / 8 万 / 10 万；v1.3.29 绽令在 5 万下再加一档 3.5 万，默认仍 5 万）。
const budgetMode = ref<BudgetMode>(getBudgetMode());
function setBudgetModeUi(mode: BudgetMode) {
  setBudgetMode(mode);
  budgetMode.value = mode;
}
const budgetHint = computed(() => {
  const limit = requestTextLimit(budgetMode.value);
  return `当前上限 ${limit.toLocaleString()} 字；超了先丢次要资料、截断次要设定并明说未列，再砍旧轮原文；必需规则与当前输入不动，必需段本身超限会报错让你调高档位。`;
});
const newModel = ref('');
const modelStatus = ref<{ text: string; kind: 'ok' | 'bad' | '' }>({ text: '', kind: '' });

// 写回走 storage 的 saveApiProfile，与接口表单同一条路径：models 归一后重算当前模型，
// 并顺带把该接口置为启用，避免改完模型却还停在停用接口上。
function commitModels(profile: ApiProfile, models: ApiModel[], model: string) {
  const kept = models.filter(entry => entry.id.trim()).map(entry => ({ ...entry, id: entry.id.trim() }));
  const next = enabledModel(kept, model) || kept.find(entry => entry.enabled)?.id || '';
  saveApiProfile({ ...profile, models: kept, model: next }, profile.id);
  refreshApis();
  return next;
}

// 模型选择器：一次列出所有已启用接口里的模型；点一个，后台把活动接口一起切到它所属的接口（密钥跟着模型变）。
// 预置接口只显示它自己的模型（v1.3.45）：别的模型就算写进了档里，这里也不列出来。
const allModels = computed(() => apis.value.items.filter(item => item.enabled)
  .flatMap(profile => profile.models
    .filter(model => { const own = presetOwnModel(profile); return !own || model.id === own; })
    .map(model => ({ profile, model }))));
const modelPreferences = ref(readModelPreferences());
const availableChoices = computed(() => allModels.value.filter(entry => entry.model.enabled && configuredApis.value.has(entry.profile)));
function refValue(value: ModelRef | null): string { return value ? JSON.stringify(value) : ''; }
function setModelPreference(role: 'backup' | 'summary', value: string) {
  let selected: ModelRef | null = null;
  if (value) {
    try { selected = JSON.parse(value) as ModelRef; } catch { return; }
    if (!availableChoices.value.some(entry => entry.profile.id === selected?.profileId && entry.model.id === selected?.modelId)) return;
  }
  if (role === 'backup' && !selected) return;
  const next = role === 'backup' ? { ...modelPreferences.value, backup: selected! } : { ...modelPreferences.value, summary: selected };
  if (!writeModelPreferences(next)) { emit('notice', '无法保存模型设置。'); return; }
  modelPreferences.value = next;
}
function toggleBackupPreference() {
  const next = { ...modelPreferences.value, backupEnabled: !modelPreferences.value.backupEnabled };
  if (!writeModelPreferences(next)) { emit('notice', '无法保存模型设置。'); return; }
  modelPreferences.value = next;
}
const isCurrentModel = (entry: { profile: ApiProfile; model: ApiModel }) =>
  entry.profile.id === currentApi.value?.id && entry.model.id === currentApi.value.model;

function setActiveModel(entry: { profile: ApiProfile; model: ApiModel }) {
  const profile = entry.profile;
  const id = entry.model.id;
  if (!profile || !id || hosted.value || !isApiConfigured(profile)) return;
  // 预置接口锁死（v1.3.45）：只能切到它自己的模型，别的点不动。
  if (isPresetApiProfile(profile)) {
    const own = presetOwnModel(profile);
    if (own && id !== own) { modelStatus.value = { text: `预置接口只能用「${modelDisplayName(own)}」。`, kind: 'bad' }; return; }
  }
  if (!entry.model.enabled) { modelStatus.value = { text: `「${displayNameOf(entry.model)}」已停用，先启用再设为当前。`, kind: 'bad' }; return; }
  if (isCurrentModel(entry)) { modelStatus.value = { text: `「${displayNameOf(entry.model)}」已是当前模型。`, kind: '' }; return; }
  if (profile.id !== apis.value.activeId) switchApi(profile.id);
  commitModels(profile, profile.models, id);
  modelStatus.value = { text: `当前模型已设为「${displayNameOf(entry.model)}」。`, kind: 'ok' };
}

function toggleModel(entry: { profile: ApiProfile; model: ApiModel }) {
  const profile = entry.profile;
  if (!profile) return;
  if (entry.model.enabled && profile.models.filter(item => item.enabled && item.id.trim()).length <= 1) {
    modelStatus.value = { text: '至少要保留一个启用的模型。', kind: 'bad' };
    return;
  }
  const prevActive = apis.value.activeId;
  const models = profile.models.map(item => ({ ...item, enabled: item.id === entry.model.id ? !item.enabled : item.enabled }));
  commitModels(profile, models, profile.model);
  if (apis.value.activeId !== prevActive) { switchApi(prevActive); refreshApis(); }
  modelStatus.value = { text: entry.model.enabled ? `已停用「${displayNameOf(entry.model)}」。` : `已启用「${displayNameOf(entry.model)}」。`, kind: 'ok' };
}

function addModel() {
  const profile = modelProfile.value;
  if (!profile) { modelStatus.value = { text: '先在「接口」里存一组接口，模型才有归处。', kind: 'bad' }; return; }
  const id = newModel.value.trim();
  if (!id) { modelStatus.value = { text: '请先填模型名称。', kind: 'bad' }; return; }
  // 预置接口锁死（v1.3.45）：手动也加不进别的模型。
  if (isPresetApiProfile(profile)) {
    const own = presetOwnModel(profile);
    if (own && id !== own) { modelStatus.value = { text: `预置接口只能用「${modelDisplayName(own)}」，加不进别的模型。`, kind: 'bad' }; return; }
  }
  if (profile.models.some(entry => entry.id === id)) { modelStatus.value = { text: `「${id}」已在此接口里。`, kind: 'bad' }; return; }
  const hadModel = !!profile.model;
  commitModels(profile, [...profile.models, { id, enabled: true }], hadModel ? profile.model : id);
  newModel.value = '';
  modelStatus.value = { text: hadModel ? `已添加「${id}」，当前模型未变。` : `已添加「${id}」，并设为当前模型。`, kind: 'ok' };
}

// 模型页按接口分组（v1.3.9，G3）：组头是接口名 · N 个，默认全展开，点组头折叠／展开；
// 搜索有文字时全部分组强制展开。搜索框只在模型总数＞6 时出现（v1.3.9，G12）。
const modelQuery = ref('');
const collapsedGroups = ref(new Set<string>());
const filteredAllModels = computed(() => {
  const q = modelQuery.value.trim().toLowerCase();
  if (!q) return allModels.value;
  return allModels.value.filter(entry =>
    displayNameOf(entry.model).toLowerCase().includes(q)
    || entry.model.id.toLowerCase().includes(q)
    || entry.profile.name.toLowerCase().includes(q));
});
const modelGroups = computed(() => {
  const groups: { profile: ApiProfile; entries: { profile: ApiProfile; model: ApiModel }[] }[] = [];
  for (const entry of filteredAllModels.value) {
    const group = groups.find(item => item.profile.id === entry.profile.id)
      ?? groups[groups.push({ profile: entry.profile, entries: [] }) - 1];
    group.entries.push(entry);
  }
  return groups;
});
function isGroupCollapsed(profileId: string) {
  return !modelQuery.value.trim() && collapsedGroups.value.has(profileId);
}
function toggleGroup(profileId: string) {
  const next = new Set(collapsedGroups.value);
  if (next.has(profileId)) next.delete(profileId);
  else next.add(profileId);
  collapsedGroups.value = next;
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
const detailForm = reactive({ displayName: '', contextWindow: '', vision: null as boolean | null, toolUse: null as boolean | null, reasoning: null as boolean | null, group: '' });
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

const rowValue = (page: 'api' | 'model' | 'reading' | 'image' | 'external' | 'composer' | 'skin') => page === 'skin' ? appearanceLabel.value : page === 'api' ? apiValue.value : page === 'model' ? modelValue.value : page === 'image' ? imageValue.value : page === 'external' ? externalValue.value : page === 'composer' ? enterPrefLabel.value : readingLabel.value;

async function exportCurrent() {
  const slot = activeSlot();
  if (!slot) { emit('notice', '空存档无可导出'); return; }
  const r = await downloadSlotExport(slot);
  if (!r.ok) { emit('notice', r.error ?? '导出失败，请稍后重试'); return; }
  emit('notice', `已导出「${slot.name}」`);
}
function clearCurrent() {
  emit('clear');
}
const worldSummary = computed(() => worlds.value.items.length
  ? `已启用 ${worlds.value.items.filter(item => item.enabled).length} 个、共 ${worlds.value.items.length} 个` : '未添加');
const apiSummary = computed(() => {
  const current = currentApi.value;
  return current ? [current.name, profileModelName(current), `思考 ${THINKING_STRENGTH_LABELS[current.thinking ?? 'low']}`].filter(Boolean).join(' · ') : '';
});
const imgSummary = computed(() => {
  const current = imageApis.value.items.find(item => item.id === imageApis.value.activeId);
  return current ? [current.name, current.model].filter(Boolean).join(' · ') : '未配置';
});
const aboutSummary = computed(() => `版本 ${APP_VERSION}`);
const summaries = { api: apiSummary, world: worldSummary, reading: readingLabel, image: imgSummary, 'director-audit': auditSummary, about: aboutSummary };

onMounted(() => {

  refreshApis();
  refreshWorlds();
});

const settingsFocus = createOverlayFocus(() => viewport.value);
watch(() => stack.value.at(-1), value => { if (value === 'model' || value === 'api') void prepareModel() }, { immediate: true });
function onSettingsKey(e: KeyboardEvent) {
  if (!props.open) return;
  // 设置内再弹确认框时，键盘归确认框（它自己的陷阱/Esc），设置不抢。
  // ConfirmDialog Teleport 到 body，不在 viewport 内；查 document 才拦得住。
  if (document.querySelector('.overlay.open')) return;
  if (e.key === 'Escape') { e.preventDefault(); emit('close'); }
  else trapTabKey(e, viewport.value);
}
watch(() => props.open, open => {
  if (open) {
    refreshApis();
    modelPreferences.value = readModelPreferences();
    auditMode.value = readDirectorAuditMode();
    compactionThreshold.value = getCompactionThreshold();
    externalProviders.value = getExternalProviders();
    slideTrack.value = false;
    leavingStack.value = null;
    mindHostEnabled.value = isMindHostEnabled();
    stack.value = props.startPage && props.startPage !== 'root' ? ['root', props.startPage] : ['root'];
    // 重开必须重置可见性：子页直接关闭后 pageVisibility[0] 可能是 false，根页整页空白。
    pageVisibility.value = Object.fromEntries(stack.value.map((_, depth) => [depth, depth === stack.value.length - 1]));
    navToken++;
    savesCorrupt.value = isSavesCorrupt();
    corruptInfo.value = getSavesCorruptInfo();
    salvageInfo.value = getSnapshotSalvageInfo();
    salvageArmed.value = false;
    abandonArmed.value = false;
    migrationReport.value = getLastEnvelopeMigration();
    if (stack.value.at(-1) === 'adjudication') void refreshAdjudication();
    settingsFocus.activate();
    focusHeading();
    document.addEventListener('keydown', onSettingsKey, true);
  } else {
    document.removeEventListener('keydown', onSettingsKey, true);
    settingsFocus.deactivate();
    stopTest();
  }
}, { immediate:true });

watch(() => props.streaming, busy => { if (!busy && props.open) refreshApis(); });
onBeforeUnmount(() => { document.removeEventListener('keydown', onSettingsKey, true); settingsFocus.deactivate(); stopTest(); });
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
    case 'egi': return '表达';
    case 'compaction-threshold': return '整理时机';
    case 'compaction-focus': return '重点保留';
    case 'save': return '存档';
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
    case "about": return "关于种种";
    default: return rootRows.find(item => item.page === page)?.title ?? "设置";
  }
}

function focusHeading() {
  nextTick(() => viewport.value?.querySelector<HTMLElement>('.settings-page:not([inert]) h2')?.focus({ preventScroll: true }));
}

function push(page: Page) {
  if (stack.value.at(-1) === page) return;
  const token = ++navToken;
  if (page === 'adjudication') void refreshAdjudication();
  slideTrack.value = true;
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

async function back() {
  const token = ++navToken;
  // 检测结果只在接口详情页当次有效，离开即清；同步拉取离开同步页即中断。
  const leaving = stack.value.at(-1);
  if (leaving === 'api-detail') { checkResults.value = {}; firstFailure.value = ''; testFailChecklist.value = false; }
  if (leaving === 'api-sync') { syncCtl?.abort(); syncCtl = null; sync.loading = false; }
  stopTest();
  // 显示即将返回的页面
  const targetDepth = stack.value.length - 2;
  pageVisibility.value[targetDepth] = true;
  slideTrack.value = true;
  const outgoing = [...(leavingStack.value ?? stack.value)];
  leavingStack.value = outgoing;
  stack.value.pop();
  focusHeading();
  await nextTick();
  if (leavingStack.value !== outgoing) return;
  await Promise.race([Promise.allSettled(track.value?.getAnimations().map(animation => animation.finished) ?? []), new Promise(r=>setTimeout(r,600))]);
  if (token === navToken && leavingStack.value === outgoing) {
    leavingStack.value = null;
    // 过渡结束后隐藏非当前页
    Object.keys(pageVisibility.value).forEach(k => {
      const depth = Number(k);
      if (depth !== targetDepth) pageVisibility.value[depth] = false;
    });
  }
}

// 整页的返回：子页退回上一级，根页关闭设置（回正文 / 山门）。
function goBack() {
  if (stack.value.length > 1) void back();
  else emit('close');
}

function closeAll() {
  emit('close');
}

// 边缘右滑返回跟手：左缘 28px 起手，track 1:1 跟随，松手按位移/速度决定回退或弹回；
// 过渡从当前拖动位置出发（可打断），不阈值硬切。纵向滚动靠 touch-action:pan-y 分工。
const dragOffset = ref(0);
const dragging = ref(false);
let dragStartX = 0, dragStartY = 0, dragLastX = 0, dragLastT = 0, dragVelocity = 0, dragPointer = -1;
function edgePointerDown(e: PointerEvent) {
  if (stack.value.length < 2 || e.pointerType === 'mouse' && e.button !== 0) return;
  const rect = viewport.value?.getBoundingClientRect();
  if (!rect || e.clientX - rect.left > 28) return;
  dragPointer = e.pointerId; dragStartX = dragLastX = e.clientX; dragStartY = e.clientY;
  dragLastT = performance.now(); dragVelocity = 0; dragging.value = false;
}
function edgePointerMove(e: PointerEvent) {
  if (e.pointerId !== dragPointer) return;
  const dx = e.clientX - dragStartX, dy = e.clientY - dragStartY;
  if (!dragging.value) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { dragPointer = -1; return; }
    if (dx < 8) return;
    dragging.value = true;
    pageVisibility.value[stack.value.length - 2] = true;
    viewport.value?.setPointerCapture?.(e.pointerId);
  }
  const now = performance.now();
  if (now > dragLastT) dragVelocity = (e.clientX - dragLastX) / (now - dragLastT);
  dragLastX = e.clientX; dragLastT = now;
  dragOffset.value = Math.max(0, dx);
}
function edgePointerEnd(e: PointerEvent) {
  if (e.pointerId !== dragPointer) return;
  dragPointer = -1;
  if (!dragging.value) return;
  const commit = dragOffset.value > 80 || (dragOffset.value > 24 && dragVelocity > 0.5);
  dragging.value = false;
  dragOffset.value = 0;
  slideTrack.value = true;
  if (commit) void back();
}

function editApi(image: boolean, profile?: ApiProfile) {
  editingImage.value = image;
  editingApiId.value = profile?.id ?? null;
  Object.assign(form, { name: profile?.name || '', url: profile?.url || '', key: profile?.key || '',
    models: profile?.models.map(model => ({ ...model })) ?? [{ id: '', enabled: true }],
    model: profile?.model || '', model2: profile?.model2 || '', size: profile?.size || '1024x1024', thinking: profile?.thinking ?? 'low' });
  status.value = { text: '', kind: '' };
  checkResults.value = {};
  firstFailure.value = '';
  testFailChecklist.value = false;
  push('api-detail');
  if (profile) emit('notice', `正在编辑「${profile.name}」，改完点「保存到该接口」`);
}

function save() {
  const models = form.models.map(model => ({ ...model, id: model.id.trim() })).filter(model => model.id);
  const model = enabledModel(models, form.model);
  if (!form.url.trim() || !form.key.trim() || !model) { status.value = { text: '请先填写接口地址、API Key 与模型名称。', kind: 'bad' }; return; }
  if (new Set(models.map(model => model.id)).size !== models.length) { status.value = { text: '模型名称不能重复。', kind: 'bad' }; return; }
  const isNew = editingApiId.value === null;
  const p = saveApiProfile({ name: form.name.trim() || '未命名接口', url: form.url.trim(), key: form.key.trim(), models, model,
    ...(editingImage.value ? { model2: form.model2, size: form.size } : { thinking: form.thinking }) }, editingApiId.value, editingImage.value);
  editingApiId.value = p.id;
  form.model = p.model;
  form.model2 = p.model2 || '';
  refreshApis();
  status.value = { text: !editingImage.value && hosted.value ? '接口已保存在本机。当前模型仍由站点提供。' : p.enabled ? (isNew ? `已存为新接口「${p.name}」并设为当前。` : `接口「${p.name}」已保存并设为当前。`) : `接口「${p.name}」已保存，仍为停用。`, kind: 'ok' };
  if (!isNew) emit('notice', '接口设置已保存');
}

// 思考强度「应用」按钮（v1.3.84）：芯片只改草稿 form.thinking，不点「保存到该接口」就不落盘，
// 她点了芯片以为生效了就退出来，结果没存上。这个按钮只把思考强度写盘（拿已存档的原样，
// 只改 thinking，草稿里别的字段不动），不用等整张表单填完就能点。
function applyThinking() {
  const profile = editingApi.value;
  if (!profile || editingImage.value) return;
  const p = applyThinkingStrength(profile.id, form.thinking);
  if (!p) return;
  refreshApis();
  status.value = { text: `思考强度已应用：${THINKING_STRENGTH_LABELS[p.thinking ?? form.thinking]}。`, kind: 'ok' };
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
function deleteWorld(id: string) { back(); removeWorld(id); refreshWorlds(); emit('notice', '设定已删除'); }

function stopTest() {
  connection?.abort();
  connection = null;
  testing.value = false;
  checkingAll.value = false;
}

async function testConnection() {
  if (editingImage.value || editingApi.value?.enabled === false || testing.value) return;
  // 预置接口锁死（v1.3.45）：测连接也只测它自己的模型。
  const own = presetOwnModelId(editingApiId.value);
  const model = own ?? enabledModel(form.models.map(entry => ({ ...entry, id: entry.id.trim() })).filter(entry => entry.id), form.model);
  if (!form.url.trim() || !form.key.trim() || !model) { status.value = { text: '请先填写接口地址、API Key 与模型名称。', kind: 'bad' }; return; }
  testing.value = true;
  testFailChecklist.value = false;
  status.value = { text: '正在测试连接……', kind: '' };
  const t0 = Date.now();
  const ctl = new AbortController();
  connection = ctl;
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const res = await fetch(endpoint(form.url), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + form.key.trim() },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
      signal: ctl.signal,
    });
    if (connection !== ctl) return;
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    if (res.ok) status.value = { text: `连接成功，接口可用（耗时 ${elapsed} 秒）。`, kind: 'ok' };
    else { status.value = { text: `连接失败：HTTP ${res.status}`, kind: 'bad' }; testFailChecklist.value = true; }
  } catch (e: any) {
    if (connection !== ctl) return;
    if (e?.name === 'AbortError') status.value = { text: '连接超时（15 秒无响应），请检查接口地址或稍后再试。', kind: 'bad' };
    else status.value = { text: '连接失败：网络错误或地址不可达。', kind: 'bad' };
    testFailChecklist.value = true;
  } finally {
    clearTimeout(timer);
    if (connection === ctl) stopTest();
  }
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
    if (connection !== ctl) return { ok: false, secs: '', reason: '已中断' };
    const secs = ((Date.now() - t0) / 1000).toFixed(1);
    return res.ok ? { ok: true, secs, reason: '' } : { ok: false, secs, reason: `HTTP ${res.status}` };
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
  if (!form.url.trim() || !form.key.trim() || !ids.length) { status.value = { text: '请先填写接口地址、API Key 与模型名称。', kind: 'bad' }; return; }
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
    if (!checkingAll.value) return;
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

function openSync() {
  if (!form.url.trim() || !form.key.trim()) { status.value = { text: '请先填写接口地址、API Key 与模型名称。', kind: 'bad' }; return; }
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
  Object.assign(detailForm, {
    displayName: entry.displayName ?? '', contextWindow: entry.contextWindow ? String(entry.contextWindow) : '',
    vision: entry.vision ?? null, toolUse: entry.toolUse ?? null, reasoning: entry.reasoning ?? null, group: entry.group ?? '',
  });
  detailStatus.value = { text: '', kind: '' };
  push('model-detail');
}

function saveModelDetail() {
  const entry = form.models.find(model => model.id === detailModelId.value);
  if (!entry) return;
  const context = detailForm.contextWindow.trim();
  if (context && (!/^\d+$/.test(context) || Number(context) <= 0 || Number(context) > 10000000)) {
    detailStatus.value = { text: '上下文窗口须填正整数；留空时已知预置模型用已知表，未知模型不按窗口拦截。', kind: 'bad' };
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
  detailStatus.value = { text: `已保存「${displayNameOf(entry)}」的参数。`, kind: 'ok' };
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
  <Transition name="settings-view" appear @after-enter="emit('transition-enter')" @after-leave="emit('transition-leave')">
    <section v-show="props.open" class="settings-view" role="region" aria-label="设置">
      <div ref="viewport" class="settings-viewport" @pointerdown="edgePointerDown" @pointermove="edgePointerMove" @pointerup="edgePointerEnd" @pointercancel="edgePointerEnd">
        <div ref="track" class="settings-track" :class="{ 'settings-track-sliding': slideTrack && !dragging }"
          :style="{ transform: `translateX(calc(${-(stack.length - 1) * 100}% + ${dragOffset}px))` }">
          <section v-for="(page, depth) in leavingStack ?? stack" :key="page" class="settings-page"
            :inert="depth !== stack.length - 1"
            :style="{ visibility: pageVisibility[depth] === false ? 'hidden' : 'visible' }">
            <header class="settings-nav">
              <button type="button" class="icon-btn settings-back" :aria-label="depth === 0 ? '关闭设置' : '返回'" :title="depth === 0 ? '关闭设置' : '返回'" @click="goBack">
                <X v-if="depth === 0" aria-hidden="true" />
                <ChevronLeft v-else aria-hidden="true" />
              </button>
              <h2 tabindex="-1" :title="title(page)">{{ title(page) }}</h2>
              <button v-if="depth > 0" type="button" class="icon-btn settings-close" aria-label="关闭设置" title="关闭设置" @click="closeAll">
                <X aria-hidden="true" />
              </button>
            </header>
            <div class="settings-body">
              <template v-if="page === 'root'">
                <div v-if="savesCorrupt" class="sd-corrupt-notice" role="alert">
                  <template v-if="corruptInfo?.reason === 'newer'">这份存档是更新版本写的，当前版本读不了，已停止写入以免覆盖。先升级应用再打开；不要放弃它，升级后还能继续玩。</template>
                  <template v-else>存档读不出来，已停止写入。{{ corruptInfo?.backupPersisted ? '原始存档已另存备份。' : '原始存档没能另存（存储空间不足），只在本页内存里，刷新就会丢——先下载备份。' }}</template>
                  <template v-if="salvageInfo">
                    <span>已逐槽抢救：{{ salvageInfo.completeSlots }} 段完整、{{ salvageInfo.recoverableSlots - salvageInfo.completeSlots }} 段不完整（消息只到完整处）、{{ salvageInfo.slots.length - salvageInfo.recoverableSlots }} 段只剩残存记录。</span>
                    <span v-for="slot in salvageInfo.slots" :key="slot.id">「{{ slot.name }}」{{ slot.complete ? '完整' : '不完整' }}，抢救消息 {{ slot.salvagedMessages }}{{ slot.expectedMessages !== null ? '/' + slot.expectedMessages : '' }} 条{{ slot.problems.length ? '（' + slot.problems.join('；') + '）' : '' }}。</span>
                    <button v-if="salvageInfo.recoverableSlots" type="button" :disabled="salvageBusy" @click="restoreSalvage">{{ salvageArmed ? '再点一次确认恢复抢救存档' : '恢复抢救出的存档' }}</button>
                    <button type="button" @click="downloadSalvageBundle">下载残存记录导出包</button>
                  </template>
                  <button type="button" @click="downloadCorruptBackup">下载原始存档备份</button>
                  <button type="button" @click="abandonCorrupt">{{ abandonArmed ? '再点一次确认放弃，重新开始（备份保留）' : '放弃这份存档，重新开始' }}</button>
                </div>
                <div v-else-if="migrationReport && migrationReport.quarantined.length" class="sd-corrupt-notice" role="alert">
                  读档时隔离了 {{ migrationReport.quarantined.length }} 条损坏记录，其余内容照常。{{ migrationReport.backupPersisted ? '修复前原文已另存。' : '修复前原文没能另存（存储空间不足）。' }}
                  <button type="button" @click="downloadPreMigrationBackup">下载修复前原文</button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">接口与界面</div>
                  <button v-for="row in rootRows" :key="row.page" type="button" class="sd-row" @click="push(row.page)">
                    <component :is="row.icon" class="settings-symbol" aria-hidden="true"/><span class="sd-name">{{ row.title }}</span>
                    <span class="sd-value">{{ rowValue(row.page) }}</span>
                    <ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div v-if="adjudicationBadge.visible" class="sd-group">
                  <button type="button" class="sd-row" @click="push('adjudication')">
                    <span class="sd-name">待裁决</span><span class="sd-value">{{ adjudicationBadge.badgeCount }}</span><ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">长篇记忆</div>
                  <button type="button" class="sd-row" @click="push('compaction-threshold')">
                    <span class="sd-name">整理时机</span><span class="sd-value">{{ Math.round(compactionThreshold * 100) }}%</span><ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                  <button type="button" class="sd-row" @click="openCompactionFocus">
                    <span class="sd-name">重点保留</span><span class="sd-value" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0">{{ props.state.compactionFocus || '未设置' }}</span><ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">体验与提示</div>
                  <button type="button" class="sd-row" @click="push('egi')">
                    <span class="sd-name">表达</span><ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="soundEnabled" @click="toggleSound">
                    <span class="sd-name">音效</span>
                    <span class="sd-desc">操作反馈</span>
                    <span class="sd-switch world-switch" :aria-checked="soundEnabled" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="registrationNoticesEnabled" @click="toggleRegistrationNotices">
                    <span class="sd-name">登记提示</span>
                    <span class="sd-desc">关键事件轻提示</span>
                    <span class="sd-switch world-switch" :aria-checked="registrationNoticesEnabled" aria-hidden="true"></span>
                  </button>
                </div>
                <div class="sd-group sd-group-tint">
                  <div class="sd-group-title">隐私与数据</div>
                  <p class="sd-note">剧情与存档默认留在本机。<br />接口请求仅用于你主动发起的对话。</p>
                  <div class="sd-actions">
                    <button type="button" class="sd-link" @click="exportCurrent">导出存档</button>
                    <button type="button" class="sd-link sd-link-muted" @click="clearCurrent">清除数据</button>
                  </div>
                </div>
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="push('save')"><span class="sd-name">存档管理</span><ChevronRight class="sd-arrow" /></button>
                  <button type="button" class="sd-row" @click="push('about')"><span class="sd-name">关于种种</span><ChevronRight class="sd-arrow" /></button>
                </div>
                <button type="button" class="sd-collapse" @click="emit('close')">收起</button>
                <footer class="settings-footer">
                  <p class="ver-line">种种 · v{{ APP_VERSION }}</p>

                </footer>
              </template>

              <template v-else-if="page === 'compaction-focus'">
                <div class="sd-group">
                  <label class="sd-field"><span>摘要重点留住什么</span><input v-model="compactionFocusDraft" type="text" maxlength="500" placeholder="如：和师父的约定、欠的灵石" /></label>
                  <div class="sd-actions"><button type="button" class="sd-link" :disabled="props.streaming" @click="saveCompactionFocus">保存</button></div>
                  <small v-if="props.streaming">正文生成中，请稍后保存。</small>
                </div>
              </template>

              <template v-else-if="page === 'compaction-threshold'">
                <p class="sd-note-line">上下文达到每轮上限的所选比例时触发压缩。默认 80%。</p>
                <div class="sd-group">
                  <button v-for="value in ([0.6, 0.8, 0.95] as const)" :key="value" type="button" class="sd-row" :aria-pressed="compactionThreshold === value" @click="chooseCompactionThreshold(value)">
                    <span class="sd-name">{{ Math.round(value * 100) }}%</span><Check v-if="compactionThreshold === value" class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
              </template>

              <template v-else-if="page === 'composer'">
                <p class="sd-note-line">设置输入框的 Enter 键行为。改后立即生效。</p>
                <div class="sd-group">
                  <button type="button" class="sd-row" :aria-pressed="enterPref === 'send'" @click="chooseEnterPref('send')">
                    <span class="sd-name">Enter 发送</span>
                    <span class="sd-desc">Shift+Enter 换行</span>
                    <Check v-if="enterPref === 'send'" class="sd-arrow" aria-hidden="true" />
                  </button>
                  <button type="button" class="sd-row" :aria-pressed="enterPref === 'newline'" @click="chooseEnterPref('newline')">
                    <span class="sd-name">Enter 换行</span>
                    <span class="sd-desc">Ctrl+Enter 发送</span>
                    <Check v-if="enterPref === 'newline'" class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
              </template>

              <template v-else-if="page === 'external'">
                <div class="sd-group">
                  <div class="sd-group-title">朗读</div>
                  <button v-for="provider in providersForCapability('tts')" :key="provider.id" type="button" class="sd-row" :aria-pressed="externalProviders.tts === provider.id" @click="chooseExternalProvider('tts', provider.id)">
                    <span class="sd-name">{{ provider.label }}</span><span v-if="provider.id !== 'none' && !ttsProviderReady(provider.id)" class="sd-value">未配置</span><Check v-if="externalProviders.tts === provider.id" class="sd-arrow" aria-hidden="true" />
                  </button>
                  <label v-if="externalProviders.tts === 'deepseek'" class="sd-row"><span class="sd-name">DeepSeek API Key</span><input type="password" autocomplete="off" :value="ttsKey" @input="setTtsKey(($event.target as HTMLInputElement).value)" /></label>
                </div>
                <div v-if="externalProviders.tts === 'deepseek' && ttsReady" class="sd-group">
                  <div class="sd-group-title">朗读音色</div>
                  <button v-for="voice in (['stella', 'tide'] as const)" :key="voice" type="button" class="sd-row" :aria-pressed="ttsVoice === voice" @click="setTtsVoice(voice)"><span class="sd-name">{{ voice }}（{{ voice === 'stella' ? '女声' : '男声' }}）</span><Check v-if="ttsVoice === voice" class="sd-arrow" aria-hidden="true" /></button>
                </div>
              </template>

              <template v-else-if="page === 'model'">
                <p v-if="hosted" class="sd-note-line">当前模型由站点提供：{{ modelValue }}</p>
                <p v-else class="sd-note-line">点一个模型就切过去，接口跟着一起换；地址与密钥仍在该接口里改。</p>
                <div class="sd-group">
                  <div class="sd-group-title">故障备用与摘要</div>
                  <div class="sd-row"><span class="sd-name">硬失败时提供备用模型</span><button type="button" class="sd-switch world-switch" role="switch" :aria-checked="modelPreferences.backupEnabled" aria-label="硬失败时提供备用模型" @click="toggleBackupPreference"></button></div>
                  <label class="sd-field"><span>备用模型</span><select :value="refValue(modelPreferences.backup)" @change="setModelPreference('backup', ($event.target as HTMLSelectElement).value)">
                    <option v-if="!availableChoices.some(e => e.profile.id === modelPreferences.backup.profileId && e.model.id === modelPreferences.backup.modelId)" :value="refValue(modelPreferences.backup)">已选模型不可用，请重新选择</option>
                    <option v-for="entry in availableChoices" :key="entry.profile.id + '/' + entry.model.id" :value="refValue({ profileId: entry.profile.id, modelId: entry.model.id })">{{ entry.profile.name }} · {{ displayNameOf(entry.model) }}</option>
                  </select></label>
                  <label class="sd-field"><span>摘要模型</span><select :value="refValue(modelPreferences.summary)" @change="setModelPreference('summary', ($event.target as HTMLSelectElement).value)">
                    <option value="">跟随主模型</option>
                    <option v-if="modelPreferences.summary && !availableChoices.some(e => e.profile.id === modelPreferences.summary?.profileId && e.model.id === modelPreferences.summary?.modelId)" :value="refValue(modelPreferences.summary)">已选模型不可用，请重新选择</option>
                    <option v-for="entry in availableChoices" :key="entry.profile.id + '/' + entry.model.id" :value="refValue({ profileId: entry.profile.id, modelId: entry.model.id })">{{ entry.profile.name }} · {{ displayNameOf(entry.model) }}</option>
                  </select></label>
                  <p class="sd-note-line">备用切换需要确认；摘要在压缩时使用。功能接入中，当前设置暂不影响请求。</p>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">每轮上限</div>
                  <div class="sd-row">
                    <label class="sd-radio" aria-label="上限 3.5 万字">
                      <input type="radio" name="budgetMode" :checked="budgetMode === '35k'" @change="setBudgetModeUi('35k')" />
                    </label>
                    <button type="button" class="sd-name sd-name-btn" @click="setBudgetModeUi('35k')">3.5 万字</button>
                    <span class="sd-value">35,000 字</span>
                  </div>
                  <div class="sd-row">
                    <label class="sd-radio" aria-label="上限 5 万字">
                      <input type="radio" name="budgetMode" :checked="budgetMode === '50k'" @change="setBudgetModeUi('50k')" />
                    </label>
                    <button type="button" class="sd-name sd-name-btn" @click="setBudgetModeUi('50k')">5 万字</button>
                    <span class="sd-value">50,000 字</span>
                  </div>
                  <div class="sd-row">
                    <label class="sd-radio" aria-label="上限 8 万字">
                      <input type="radio" name="budgetMode" :checked="budgetMode === '80k'" @change="setBudgetModeUi('80k')" />
                    </label>
                    <button type="button" class="sd-name sd-name-btn" @click="setBudgetModeUi('80k')">8 万字</button>
                    <span class="sd-value">80,000 字</span>
                  </div>
                  <div class="sd-row">
                    <label class="sd-radio" aria-label="上限 10 万字">
                      <input type="radio" name="budgetMode" :checked="budgetMode === '100k'" @change="setBudgetModeUi('100k')" />
                    </label>
                    <button type="button" class="sd-name sd-name-btn" @click="setBudgetModeUi('100k')">10 万字</button>
                    <span class="sd-value">100,000 字</span>
                  </div>
                  <p class="sd-note-line">{{ budgetHint }}</p>
                </div>
                <template v-if="!hosted">
                <label v-if="allModels.length > 6" class="more-search">
                  <Search class="more-search-icon" aria-hidden="true" />
                  <input v-model="modelQuery" type="search" placeholder="搜模型名、接口名或 id" autocomplete="off" />
                </label>
                <div v-if="allModels.length" class="sd-group">
                  <div class="sd-group-title">模型 · {{ filteredAllModels.length }} 个</div>
                  <template v-for="group in modelGroups" :key="group.profile.id">
                    <button type="button" class="sd-group-title sd-group-fold" :class="{ collapsed: isGroupCollapsed(group.profile.id) }" @click="toggleGroup(group.profile.id)">
                      <ChevronRight class="sd-fold-arrow" aria-hidden="true" />
                      {{ group.profile.name }} · {{ group.entries.length }} 个
                    </button>
                    <template v-if="!isGroupCollapsed(group.profile.id)">
                      <div v-for="entry in group.entries" :key="entry.profile.id + '/' + entry.model.id" class="sd-row">
                        <label class="sd-radio" :aria-label="`切换到 ${displayNameOf(entry.model)}`">
                          <input type="radio" name="modelActive" :disabled="!entry.model.enabled || !configuredApis.has(entry.profile)" :checked="isCurrentModel(entry)" @change="setActiveModel(entry)" />
                        </label>
                        <button type="button" class="sd-name sd-name-btn" :disabled="!configuredApis.has(entry.profile)" @click="setActiveModel(entry)">{{ displayNameOf(entry.model) }}</button>
                        <span class="sd-value">{{ isCurrentModel(entry) ? '当前' : (!configuredApis.has(entry.profile) ? '未配置' : entry.model.enabled ? '备用' : '已停用') }}</span>
                        <button type="button" class="sd-switch world-switch" role="switch" :disabled="entry.model.enabled && entry.profile.models.filter(item => item.enabled).length <= 1" :aria-checked="entry.model.enabled" :aria-label="(entry.model.enabled ? '停用 ' : '启用 ') + displayNameOf(entry.model)" @click="toggleModel(entry)"></button>
                      </div>
                    </template>
                  </template>
                  <p v-if="modelQuery.trim() && !filteredAllModels.length" class="sd-note-line">没有符合的模型。</p>
                </div>
                <p v-else class="sd-note-line">还没有模型。先在「接口」里存一组接口，模型才有归处。</p>
                <div class="sd-group">
                  <div class="sd-group-title">添加模型</div>
                  <label class="sd-field"><span>模型名称</span><input v-model.trim="newModel" type="text" placeholder="如：gpt-6.1-terra" autocomplete="off" spellcheck="false" @keyup.enter="addModel" /><small>须与该接口服务商的模型标识一致；同一接口内不可重名。</small></label>
                  <button type="button" class="sd-row" :disabled="!newModel.trim()" @click="addModel"><span class="sd-name">加入当前接口</span><span class="sd-value">＋</span></button>
                </div>
                </template>
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="push('api')"><span class="sd-name">{{ hosted ? '管理本机接口' : '添加或更换接口' }}</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                </div>
                <div v-if="modelStatus.text" class="sd-status" role="status" :class="modelStatus.kind || undefined">{{ modelStatus.text }}</div>
              </template>

              <template v-else-if="page === 'api' || page === 'image'">
                <p v-if="page === 'api' && hosted" class="sd-note-line">当前由站点提供：{{ apiValue }} · {{ modelValue }}</p>
                <div class="sd-group">
                  <div class="sd-group-title">接口配置 · 可存多组</div>
                  <div v-for="profile in profilesFor(page).items" :key="profile.id" class="sd-row">
                    <label class="sd-radio" :aria-label="`切换到${profile.name}`">
                      <input type="radio" :name="`${page}Active`" :disabled="page === 'image' ? !profile.enabled : hosted || !isApiConfigured(profile)" :checked="page === 'image' ? profile.id === imageApis.activeId : !hosted && profile.id === currentApi?.id" @change="use(profile, page === 'image')" />
                    </label>
                    <button type="button" class="sd-name sd-name-btn" @click="editApi(page === 'image', profile)">{{ profile.name }}</button>
                    <span class="sd-value">{{ profileModelName(profile) }}</span>
                    <button type="button" class="sd-switch world-switch" role="switch" :disabled="!canDisableApi(profilesFor(page), profile)" :aria-checked="profile.enabled" :aria-label="(profile.enabled ? '停用 ' : '启用 ') + profile.name" @click="changeApi(profile.id, page === 'image')"></button>
                    <button type="button" class="sd-row-edit" :aria-label="`编辑${profile.name}`" @click="editApi(page === 'image', profile)"><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                  </div>
                </div>
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="editApi(page === 'image')"><span class="sd-name">添加新接口</span><span class="sd-value">＋</span></button>
                  <button v-if="page === 'image'" type="button" class="sd-row" @click="resetImagePreset"><span class="sd-name">恢复预置接口</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                </div>
              </template>

              <template v-else-if="page === 'api-detail'">
                <div class="sd-group">
                  <div class="sd-group-title">接口</div>
                  <label class="sd-field"><span>接口名称</span><input v-model="form.name" type="text" placeholder="如：主用接口" autocomplete="off" /></label>
                  <label class="sd-field"><span>接口地址</span><input v-model="form.url" type="url" inputmode="url" placeholder="https://api.example.com/v1" autocomplete="url" /><small>{{ editingImage ? '填 images/generations 兼容的服务根地址。' : '填服务商的根地址；我们会在末尾补 /chat/completions，已经带了就不再补。' }}</small><small v-if="!editingImage && form.url.trim()">最终请求地址：{{ endpoint(form.url) }}</small></label>
                  <label class="sd-field"><span>API Key</span><input v-model="form.key" type="password" placeholder="sk-…" autocomplete="off" spellcheck="false" /><small>仅保存在当前浏览器 localStorage；共享设备请谨慎使用。</small></label>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">模型 · {{ form.models.filter(model => model.id.trim()).length }} 个</div>
                  <div v-for="(entry, index) in form.models" :key="index">
                    <label class="sd-field"><span>模型名称</span><input v-model.trim="entry.id" type="text" placeholder="模型名称" autocomplete="off" @change="updateModelChoices" /></label>
                    <div class="sd-row">
                      <span class="sd-name">{{ entry.enabled ? '已启用' : '已停用' }}</span>
                      <button type="button" class="sd-switch world-switch" role="switch" :aria-checked="entry.enabled" :aria-label="(entry.enabled ? '停用 ' : '启用 ') + entry.id"
                        :disabled="entry.enabled && usableModels.length === 1 && !!entry.id.trim()" @click="entry.enabled = !entry.enabled; updateModelChoices()"></button>
                      <span v-if="!editingImage && checkResults[entry.id.trim()]" class="sd-value">{{ checkLabel(entry.id.trim()) }}</span>
                      <button type="button" class="sd-link sd-link-muted" :aria-label="`移除模型 ${entry.id}`" @click="form.models.splice(index, 1); updateModelChoices()">移除</button>
                    </div>
                    <button v-if="!editingImage && entry.id.trim()" type="button" class="sd-row" @click="openModelDetail(entry)"><span class="sd-name">参数</span><span class="sd-value">{{ paramSummary(entry) }}</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                  </div>
                  <button type="button" class="sd-row" @click="form.models.push({ id: '', enabled: true })"><span class="sd-name">添加模型</span><span class="sd-value">＋</span></button>
                  <template v-if="!editingImage">
                    <p class="sd-note-line">检测全部模型会向每个模型各发一次真实请求，短时间内可能产生一些费用，请确认后再开始。</p>
                    <button type="button" class="sd-row" :disabled="sync.loading" @click="openSync"><span class="sd-name">同步模型列表</span><span class="sd-value">从接口拉取</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                    <button type="button" class="sd-row" :disabled="testing || checkingAll" @click="testAllModels"><span class="sd-name">检测全部模型</span><span class="sd-value">逐个测，含延迟</span></button>
                    <button v-if="failedCheckCount" type="button" class="sd-row danger" @click="removeFailedModels"><span class="sd-name">移除失败的模型（{{ failedCheckCount }}）</span></button>
                  </template>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">选用</div>
                  <label class="sd-field"><span>{{ editingImage ? '主要模型' : '当前模型' }}</span>
                    <select v-model="form.model" :disabled="!usableModels.length">
                      <option value="" disabled>请选择模型</option>
                      <option v-for="(entry, index) in usableModels" :key="index" :value="entry.id.trim()">{{ entry.id }}</option>
                    </select>
                  </label>
                  <div v-if="!editingImage" class="sd-field"><span>思考强度</span>
                    <div class="sd-chips">
                      <button v-for="level in (['low', 'medium', 'high'] as const)" :key="level" type="button" class="chip-opt" :class="{ on: form.thinking === level }" @click="form.thinking = level">{{ THINKING_STRENGTH_LABELS[level] }}</button>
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
                <p v-if="!editingImage" class="sd-note-line">检测发一次真实请求，会消耗少量额度；只证明当前这一个模型通，不证明其他模型都通；检测不改任何开关。</p>
                <div class="sd-status" role="status" :class="status.kind || undefined">{{ status.text }}</div>
                <p v-if="firstFailure" class="sd-note-line">{{ firstFailure }}</p>
                <p v-if="testFailChecklist" class="sd-note-line">没连上，先查这几样：<br />1. Key 是否完整、有没有多余空格、过期没有、余额够不够；<br />2. 地址是否按服务商文档填对了；<br />3. 模型名是否与服务商给的一致；<br />4. 稍后再试一次。</p>
                <div class="sd-group sd-actions-sticky">
                  <button type="button" class="sd-row" :disabled="testing" @click="save"><span class="sd-name">{{ editingApiId ? '保存到该接口' : '存为新接口' }}</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                  <button v-if="!editingImage" type="button" class="sd-row" :disabled="testing || editingApi?.enabled === false" @click="testConnection"><span class="sd-name">测试连接</span><span class="sd-value">按上方表单</span></button>
                  <button v-if="editingApi" type="button" class="sd-row danger" :disabled="editingProfiles.items.length <= 1 || !canDisableApi(editingProfiles, editingApi)" @click="del"><span class="sd-name">删除该接口</span></button>
                </div>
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
                  <label class="sd-field"><span>上下文窗口</span><input v-model="detailForm.contextWindow" type="text" inputmode="numeric" placeholder="留空：已知预置用已知表，未知不拦截" autocomplete="off" /><small>留空时已知预置模型用已知窗口，未知模型不按窗口拦截、只走字数档；窗口守卫按实测用量校准估算。清空再保存即恢复留空。</small></label>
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
                  <p class="sd-note-line">未声明就照常试；标「没有」后不再发对应字段。接口明确拒绝某项、摘掉重发成功后会记 7 天不再发，过期自动再试，也可手动清除。记的是模型本身的本事，标了也不会让模型多出本事。</p>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">分组</div>
                  <label class="sd-field"><span>分组（可选）</span><input v-model="detailForm.group" type="text" placeholder="如：主力" autocomplete="off" /><small>现在只存起来，模型页的子分组以后再用它显示。</small></label>
                </div>
                <div v-if="detailStatus.text" class="sd-status" role="status" :class="detailStatus.kind || undefined">{{ detailStatus.text }}</div>
                <div class="sd-group sd-actions-sticky">
                  <button type="button" class="sd-row" @click="saveModelDetail"><span class="sd-name">保存</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                </div>
              </template>

              <template v-else-if="page === 'world'">
                <p class="sd-note-line">上传或粘贴自定义世界设定，拨开即启用；主持会优先遵循启用的设定。</p>
                <div v-if="worlds.items.length" class="sd-group">
                  <div class="sd-group-title">世界设定</div>
                  <div v-for="world in worlds.items" :key="world.id" class="sd-row">
                    <button type="button" class="sd-switch world-switch" role="switch" :aria-checked="world.enabled" :aria-label="(world.enabled ? '停用 ' : '启用 ') + world.name" @click="changeWorld(world.id)"></button>
                    <button type="button" class="sd-name sd-name-btn" @click="openWorld(world.id)">{{ world.name }}</button>
                    <span class="sd-value">{{ world.content.length }} 字</span>
                    <ChevronRight class="sd-arrow" aria-hidden="true" @click="openWorld(world.id)" />
                  </div>
                </div>
                <p v-else class="sd-note-line">暂无设定。可上传 txt/md 文件，或直接粘贴。</p>
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="push('world-add')"><span class="sd-name">添加设定</span><span class="sd-value">＋</span></button>
                </div>
              </template>

              <template v-else-if="page === 'world-detail' && editingWorld">
                <div class="sd-group">
                  <div class="sd-row">
                    <span class="sd-name">启用</span>
                    <button type="button" class="sd-switch world-switch" role="switch" :aria-checked="editingWorld.enabled" @click="changeWorld(editingWorld.id)"></button>
                  </div>
                </div>
                <div class="sd-block">{{ editingWorld.content }}</div>
                <div class="sd-group">
                  <button type="button" class="sd-row danger" @click="deleteWorld(editingWorld.id)"><span class="sd-name">删除该设定</span></button>
                </div>
              </template>

              <template v-else-if="page === 'world-add'">
                <textarea v-model="worldPaste" class="sd-textarea" rows="7" aria-label="设定文字" placeholder="也可直接粘贴设定文字……"></textarea>
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="addPaste"><span class="sd-name">添加粘贴设定</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                  <button type="button" class="sd-row" @click="worldFileInput?.click()"><span class="sd-name">上传设定文件</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                </div>
                <input :ref="el => worldFileInput = el as HTMLInputElement | null" class="file-hidden" type="file" accept=".txt,.md,.markdown,text/plain,text/markdown" multiple @change="addFiles($event.target as HTMLInputElement)" />
              </template>


              <template v-else-if="page === 'skin'">
                <div class="sd-group" role="radiogroup" aria-label="皮肤">
                  <div class="sd-group-title">皮肤</div>
                  <button v-for="option in skinOptions" :key="option.id" type="button" class="sd-row"
                    role="radio" :aria-checked="appearance.skin === option.id" @click="appearance.skin = option.id">
                    <span class="sd-name">{{ option.name }}</span>
                    <span class="sd-desc">{{ option.description }}</span>
                    <Check v-if="appearance.skin === option.id" aria-hidden="true" class="sd-arrow" />
                  </button>
                </div>
                <div v-if="appearance.skin === 'mist'" class="sd-group">
                  <div class="sd-group-title">底色</div>
                  <div class="skin-tones" role="radiogroup" aria-label="雾面底色">
                    <button v-for="tone in mistTones" :key="tone.id" type="button" class="skin-tone"
                      role="radio" :aria-checked="appearance.tone === tone.id" :style="toneStyle(tone)"
                      @click="appearance.tone = tone.id">
                      <i aria-hidden="true"></i><span>{{ tone.name }}</span>
                    </button>
                    <label class="skin-tone" role="radio" :aria-checked="appearance.tone === 'custom'" :style="toneStyle(customTone)">
                      <i><input type="color" aria-label="自定义底色" :value="appearance.custom"
                        @input="pickCustomTone" @click="appearance.tone = 'custom'"></i>
                      <span>自定义</span>
                    </label>
                  </div>
                  <p class="sd-note">选任意颜色，渐变和亮雾自动配好；饱和度会压低，卡片上的字始终看得清。</p>
                </div>
              </template>
              <template v-else-if="page === 'reading'">
                <div class="sd-group">
                  <label class="sd-row">字号 {{ readingSize }}<input type="range" min="14" max="24" v-model.number="readingSize"></label>
                  <label class="sd-row">行距 {{ (readingLeading/10).toFixed(1) }}<input type="range" min="14" max="24" v-model.number="readingLeading"></label>
                  <p style="padding:16px;font-size:var(--reading-size);line-height:var(--reading-leading)">窗外的雨停了，街角的书店还亮着灯。你推开门，听见一声轻响。</p>
                  <button class="sd-row" type="button" @click="readingSize = 16; readingLeading = 18">恢复默认</button>
                </div>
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

              <template v-else-if="page === 'about'">
                <div class="sd-group">
                  <div class="sd-group-title">关于 · 种种</div>
                  <div class="sd-row"><span class="sd-name">应用名称</span><span class="sd-value">种种</span></div>
                  <div class="sd-row"><span class="sd-name">版本</span><span class="sd-value">{{ APP_VERSION }}</span></div>
                  <div class="sd-row"><span class="sd-name">存档</span><span class="sd-value">保存在本机浏览器</span></div>
                </div>
                <p class="sd-note-line">你可以随时导出故事，在另一台设备上接着读。</p>
              </template>



              <template v-else-if="page === 'save'">
                <SavesPage :embedded="false" :streaming="props.streaming" :state="props.state" @back="goBack" @load="emit('load', $event)" @notice="emit('notice', $event)" />
                <div class="sd-group">
                  <button type="button" class="sd-row danger" @click="emit('clear')"><span class="sd-name">清空当前存档</span></button>
                </div>
              </template>
            </div>
          </section>
        </div>
      </div>
      <Teleport to="body">
        <ConfirmDialog :open="backupDialog.open" :title="backupDialog.title" :body="backupDialog.body"
          confirm-text="切换并重试" @confirm="finishBackupDialog(true)" @cancel="finishBackupDialog(false)" />
        <ConfirmDialog
          :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body"
          :confirm-text="confirmDlg.confirmText" :danger="confirmDlg.danger"
          @confirm="onConfirmDialog"
          @cancel="confirmDlg.open = false"
        />
      </Teleport>
    </section>
  </Transition>
</template>

<style scoped>
@layer components {

.skin-tones {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px 8px;
  padding: 8px 16px 12px;
}
.skin-tone {
  all: unset;
  box-sizing: border-box;
  cursor: pointer;
  -webkit-tap-highlight-color: transparent;
  color: var(--muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  font-size: var(--t-cap);
}
.skin-tone i {
  background: radial-gradient(60% 50% at 60% 55%, var(--c) 0%, transparent 75%), linear-gradient(180deg, var(--a), var(--b));
  width: 48px;
  height: 48px;
  transition: transform var(--dur-press, .12s) var(--ease-out, ease), box-shadow .2s var(--ease-out, ease);
  border-radius: 50%;
  display: block;
  position: relative;
  box-shadow: 0 0 0 1px #0000000f;
}
.skin-tone:active i { transform: scale(.94); }
.skin-tone[aria-checked=true] { color: var(--ink); }
.skin-tone[aria-checked=true] i { box-shadow: 0 0 0 2px var(--paper,#fff), 0 0 0 3.5px var(--ink); }
.skin-tone input {
  opacity: 0;
  cursor: pointer;
  border: 0;
  width: 100%;
  height: 100%;
  padding: 0;
  position: absolute;
  inset: 0;
}
.skin-tone:focus-visible i,
.skin-tone:has(input:focus-visible) i { outline: 2px solid var(--ink); outline-offset: 3px; }
@media (prefers-reduced-motion: reduce) {
  .skin-tone i { transition: none; }
}

/* 接口详情页的操作条钉在面板底部：填表时“存为新接口”一直看得见，不用翻到底才找得到。 */
.settings-view .sd-group.sd-actions-sticky {
  position: sticky;
  bottom: 0;
  z-index: 2;
  margin-bottom: 0;
  background: var(--surface);
  border-top: 1px solid var(--grey-2);
  box-shadow: var(--sh-1);
}
/* 模型页分组标题可点按折叠：展开时箭头朝下，折叠时朝右。 */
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
