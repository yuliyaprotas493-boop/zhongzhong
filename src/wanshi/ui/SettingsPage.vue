<script setup lang="ts">
import { computed, nextTick, onMounted, reactive, ref, shallowRef, watch } from 'vue';
import { Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardList, FlaskConical, Gem, ImagePlus, Info, Palette, Plug, Plus, RotateCcw, Search, X } from 'lucide-vue-next';
import { downloadSlotExport } from '../core/saveIo';
import { DEFAULT_CFG, DEFAULT_CFG_GEMINI } from '../text/defaultCfg';
import { APP_VERSION, versionNotes } from '../text/versionNotes';
import DirectorLogPage from './pages/DirectorLogPage.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import ThemeCard from './ThemeCard.vue';
import SavesPage from './pages/SavesPage.vue';
import { soundEnabled, toggleSound } from '../core/sound';
import { getCompactionThreshold, setCompactionThreshold, type CompactionThreshold } from '../core/compactionSettings';
import { EXTERNAL_PROVIDERS, externalProviderLabel, getExternalProviders, setExternalProvider, type ExternalCapability, type ExternalProviderId } from '../core/externalProviders';
import { ttsKey, ttsVoice, ttsReady, setTtsKey, setTtsVoice, refreshTtsReady } from '../core/tts';
import { isSuspendResumeEnabled, setSuspendResumeEnabled } from '../core/kernel/turnSuspension';
import { isMinimalModeEnabled, setMinimalModeEnabled } from '../core/minimalMode';
import { isSettlementExperimentEnabled, setSettlementExperimentEnabled } from '../core/ablation';
import { readDirectorAuditMode, writeDirectorAuditMode, type DirectorAuditMode } from './directorAuditSettings';
import { registrationNoticesEnabled, toggleRegistrationNotices } from './registrationNotices';
import type { GameState } from '../types';
import { themeOptions, themeSummary, type Theme } from './theme/theme';
import { backgroundImageTypes, defaultBackground, maxBackgroundBlur, maxBackgroundImageBytes, type Background } from './paperScene';
import {
  loadApis, getApis, saveApiProfile, applyThinkingStrength, deleteApiProfile, switchApi, toggleApi, canDisableApi, enabledModel, restoreImagePreset, IMAGE_SIZES,
  THINKING_STRENGTH_LABELS, activeSlot, flushSaves, saveState, modelDisplayName, displayNameOf, isChatModelId, getBudgetMode, setBudgetMode,
  isPresetApiProfile, presetOwnModel, presetOwnModelId,
  KNOWN_MODEL_CONTEXT_WINDOWS,
  loadWorlds, getWorlds, addWorld, removeWorld, toggleWorld, type ApiProfile, type ApiModel, type ThinkingStrength,
  isSavesCorrupt, getSavesCorruptBackup, CORRUPT_SAVES_KEY,
} from '../core/storage';
import { requestTextLimit, type BudgetMode } from '../core/requestBudget';
import { endpoint, modelsEndpoint } from '../core/prompt';

const props = defineProps<{ open: boolean; startPage?: 'root' | 'api' | 'model' | 'world' | 'save' | 'theme' | 'about' | 'external'; streaming: boolean; state: GameState; theme: Theme; background: Background; backgroundBlur: number }>();
const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'notice', text: string): void;
  (e: 'clear'): void;
  (e: 'load', enterGame: boolean): void;
  (e: 'theme-change', theme: Theme): void;
  (e: 'background-change', background: Background): void;
  (e: 'background-blur-preview', blur: number | undefined): void;
  (e: 'apis-refreshed'): void;
}>();

type Page = 'compaction-focus' | 'compaction-threshold' | 'root' | 'api' | 'model' | 'world' | 'save' | 'theme' | 'background' | 'image' | 'about' | 'version' | 'director-audit' | 'director-log' | 'labs' | 'api-detail' | 'api-sync' | 'model-detail' | 'world-detail' | 'world-add' | 'external';
const stack = ref<Page[]>(['root']);
const leavingStack = shallowRef<Page[] | null>(null);
const slideTrack = ref(false);
const viewport = ref<HTMLElement | null>(null);
const track = ref<HTMLElement | null>(null);
const apis = shallowRef({ ...getApis() });
const imageApis = shallowRef(getApis(true));
/** P1-5：存档损坏保护态——启动时读档失败即为真，整个会话不再变；备份在 CORRUPT_SAVES_KEY 下。 */
const savesCorrupt = isSavesCorrupt();
function downloadCorruptBackup() {
  const raw = getSavesCorruptBackup();
  if (!raw) { emit('notice', '没有损坏存档备份可下载。'); return; }
  const blob = new Blob([raw], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'wanshi-saves-corrupt-backup.json';
  a.click();
  URL.revokeObjectURL(a.href);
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
  if (!setCompactionThreshold(value)) { emit('notice', '无法保存压缩触发设置。'); return; }
  compactionThreshold.value = value;
}
// 外部能力预留（2026-12-08）：联网搜索、读链接的引擎选择，默认未接入；选了只记意向，接好后自动开放。
const externalProviders = ref(getExternalProviders());
const externalValue = computed(() => {
  const parts = ([
    ['search', '搜索'],
    ['readLink', '读链'],
  ] as const).map(([key, label]) => {
    const provider = externalProviders.value[key];
    return provider === 'none' ? null : `${label}：${externalProviderLabel(provider)}（未配置）`;
  }).filter((part): part is string => part !== null);
  if (externalProviders.value.tts !== 'none') parts.push(`朗读：${externalProviderLabel(externalProviders.value.tts)}${ttsReady.value ? '' : '（未配置）'}`);
  return parts.length ? parts.join(' · ') : '未接入';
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
const roots = [
  { page: 'api', title: '接口设置', icon: Plug },
  { page: 'model', title: '模型', icon: Gem },
  { page: 'theme', title: '主题', icon: Palette },
  { page: 'image', title: '画图接口', icon: ImagePlus },
  { page: 'external', title: '外部能力', icon: Search },
  { page: 'director-audit', title: '导演审计', icon: ClipboardList },
  { page: 'labs', title: '功能试用', icon: FlaskConical },
  { page: 'about', title: '关于', icon: Info },
] as const;
function rootItem(page: string) { return roots.find(item => item.page === page); }
// 根页「接口与界面」五行：接口 / 模型 / 主题 / 画图 / 外部能力，右侧显示当前值（Figma 07 · 设置）。
const rootRows = [
  { page: 'api', title: '接口', icon: Plug },
  { page: 'model', title: '模型', icon: Gem },
  { page: 'theme', title: '主题', icon: Palette },
  { page: 'image', title: '画图接口', icon: ImagePlus },
  { page: 'external', title: '外部能力', icon: Search },
] as const;
const themeLabel = computed(() => themeOptions.find(option => option.value === props.theme)?.title ?? '纸墨朱砂');
// 主题卡内预览样本的取色（纸、墨、点睛），与当前主题无关
const themeSwatch: Record<Theme, { paper: string; ink: string; accent: string }> = {
  light: { paper: '#F3F0E8', ink: '#25231F', accent: '#9B3A2E' },
  liquid: { paper: '#EDEAE3', ink: '#2B3338', accent: '#6D7D86' },
  scroll: { paper: '#EEF1EC', ink: '#2F3B36', accent: '#5F7C72' },
  night: { paper: '#232624', ink: '#E8E3D7', accent: '#B36A55' },
  register: { paper: '#F6EEE7', ink: '#4B2924', accent: '#B14B3A' },
};
const apiValue = computed(() => {
  const current = apis.value.items.find(item => item.id === apis.value.activeId);
  return current ? (current.enabled ? `已连接 · ${current.name}` : `${current.name} · 已停用`) : '未配置';
});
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
const modelValue = computed(() => modelProfile.value ? profileModelName(modelProfile.value) : '未配置');

// 每轮上限（v1.3.28 三档 5 万 / 8 万 / 10 万；v1.3.29 绽令在 5 万下再加一档 3.5 万，默认仍 5 万）。
const budgetMode = ref<BudgetMode>(getBudgetMode());
function setBudgetModeUi(mode: BudgetMode) {
  setBudgetMode(mode);
  budgetMode.value = mode;
}
const budgetHint = computed(() => {
  const limit = requestTextLimit(budgetMode.value);
  return `当前上限 ${limit.toLocaleString()} 字；超了就先砍旧轮原文和次要设定，正文和必备规则不动。`;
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
const isCurrentModel = (entry: { profile: ApiProfile; model: ApiModel }) =>
  entry.profile.id === apis.value.activeId && entry.model.id === entry.profile.model;

function setActiveModel(entry: { profile: ApiProfile; model: ApiModel }) {
  const profile = entry.profile;
  const id = entry.model.id;
  if (!profile || !id) return;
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
const detailForm = reactive({ displayName: '', contextWindow: '', vision: false, toolUse: false, reasoning: false, group: '' });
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
  if (model.vision) parts.push('视觉开');
  if (model.toolUse) parts.push('工具开');
  if (model.reasoning) parts.push('思考开');
  if (parts.length) return parts.join(' · ');
  return model.displayName?.trim() || model.group?.trim() ? '已设置' : '未设置';
}

// 应用内 ConfirmDialog（B05，同 SavesPage 的做法）：标题＋正文＋确认后执行的动作。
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

const rowValue = (page: 'api' | 'model' | 'theme' | 'image' | 'external') => page === 'api' ? apiValue.value : page === 'model' ? modelValue.value : page === 'image' ? imageValue.value : page === 'external' ? externalValue.value : themeLabel.value;

function exportCurrent() {
  const slot = activeSlot();
  if (!slot) { emit('notice', '空存档无可导出'); return; }
  if (!downloadSlotExport(slot)) { emit('notice', '导出失败，请稍后重试'); return; }
  emit('notice', `已导出「${slot.name}」`);
}
function clearCurrent() {
  emit('clear');
}
const backgroundFileInput = ref<HTMLInputElement | null>(null);
const readingBackground = ref(false);
const backgroundError = ref('');
const backgroundSummary = computed(() => {
  const current = props.background;
  return `${current.mode === 'image' ? '自选图片' : '宣纸底'} · ${props.backgroundBlur} px`;
});

async function uploadBackground(input: HTMLInputElement) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  backgroundError.value = '';
  if (!backgroundImageTypes.includes(file.type)) {
    backgroundError.value = '图片格式不受支持。请选择 JPG、PNG、WebP、AVIF、GIF 或 BMP。';
    return;
  }
  // 有 zzExt（IndexedDB 存图）时上限 20 MB，图先压缩再存库；没有时仍是 2 MB data URL。
  const zzBg = window.__zzBg;
  const maxBytes = zzBg ? 20 * 1024 * 1024 : maxBackgroundImageBytes;
  if (file.size > maxBytes) {
    backgroundError.value = zzBg ? '图片超过 20 MB，请换一张再试。' : '图片超过 2 MB，请压缩后再试。';
    return;
  }
  readingBackground.value = true;
  try {
    if (zzBg) {
      // 自定义背景存 IndexedDB（v1.3.37）：先压小、存库，localStorage 只留引用。
      const out = await zzBg.ingest(file);
      if (props.open && stack.value.at(-1) === 'background') {
        emit('background-change', out.assetId
          ? { mode: 'image', image: '', assetId: out.assetId, blur: props.background.blur }
          : { mode: 'image', image: out.image, blur: props.background.blur });
      }
      return;
    }
    const image = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject();
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
    const preview = new Image();
    preview.src = image;
    await preview.decode();
    if (props.open && stack.value.at(-1) === 'background') {
      emit('background-change', { mode: 'image', image, blur: props.background.blur });
    }
  } catch {
    backgroundError.value = '无法读取这张图片，请换一张再试。';
  } finally {
    readingBackground.value = false;
  }
}

function selectBackground(next: Background) {
  backgroundError.value = '';
  emit('background-change', next);
}

function saveBackgroundBlur(blur: number) {
  selectBackground({ ...props.background, blur });
}
const worldSummary = computed(() => worlds.value.items.length
  ? `已启用 ${worlds.value.items.filter(item => item.enabled).length} 个、共 ${worlds.value.items.length} 个` : '未添加');
const apiSummary = computed(() => {
  const current = apis.value.items.find(item => item.id === apis.value.activeId);
  return current ? [current.name, profileModelName(current), `思考 ${THINKING_STRENGTH_LABELS[current.thinking ?? 'low']}`].filter(Boolean).join(' · ') : '';
});
const imgSummary = computed(() => {
  const current = imageApis.value.items.find(item => item.id === imageApis.value.activeId);
  return current ? [current.name, current.model].filter(Boolean).join(' · ') : '未配置';
});
const aboutSummary = computed(() => `版本 ${APP_VERSION}`);
const summaries = { api: apiSummary, world: worldSummary, theme: computed(() => themeSummary(props.theme)), image: imgSummary, 'director-audit': auditSummary, about: aboutSummary };

onMounted(() => {
  loadApis(DEFAULT_CFG, DEFAULT_CFG_GEMINI);
  loadWorlds();
  refreshApis();
  refreshWorlds();
});

watch(() => props.open, open => {
  if (open) {
    refreshApis();
    auditMode.value = readDirectorAuditMode();
    compactionThreshold.value = getCompactionThreshold();
    externalProviders.value = getExternalProviders();
    slideTrack.value = false;
    leavingStack.value = null;
    stack.value = props.startPage && props.startPage !== 'root' ? ['root', props.startPage] : ['root'];
    focusHeading();
  } else {
    emit('background-blur-preview', undefined);
    stopTest();
  }
});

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
    case 'compaction-threshold': return '压缩触发';
    case 'compaction-focus': return '重点保留';
    case 'save': return '存档';
    case 'background': return '背景';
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
    default: return roots.find(item => item.page === page)?.title;
  }
}

function focusHeading() {
  nextTick(() => viewport.value?.querySelector<HTMLElement>('.settings-page:not([inert]) h2')?.focus({ preventScroll: true }));
}

function push(page: Page) {
  slideTrack.value = true;
  leavingStack.value = null;
  stack.value.push(page);
  focusHeading();
}

async function back() {
  if (stack.value.at(-1) === 'background') emit('background-blur-preview', undefined);
  // 检测结果只在接口详情页当次有效，离开即清；同步拉取离开同步页即中断。
  const leaving = stack.value.at(-1);
  if (leaving === 'api-detail') { checkResults.value = {}; firstFailure.value = ''; testFailChecklist.value = false; }
  if (leaving === 'api-sync') { syncCtl?.abort(); syncCtl = null; sync.loading = false; }
  stopTest();
  slideTrack.value = true;
  const outgoing = [...(leavingStack.value ?? stack.value)];
  leavingStack.value = outgoing;
  stack.value.pop();
  focusHeading();
  await nextTick();
  if (leavingStack.value !== outgoing) return;
  await Promise.allSettled(track.value?.getAnimations().map(animation => animation.finished) ?? []);
  if (leavingStack.value === outgoing) leavingStack.value = null;
}

// 整页的返回：子页退回上一级，根页关闭设置（回正文 / 山门）。
function goBack() {
  if (stack.value.length > 1) void back();
  else emit('close');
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
  status.value = { text: p.enabled ? (isNew ? `已存为新接口「${p.name}」并设为当前。` : `接口「${p.name}」已保存并设为当前。`) : `接口「${p.name}」已保存，仍为停用。`, kind: 'ok' };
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
    vision: entry.vision ?? false, toolUse: entry.toolUse ?? false, reasoning: entry.reasoning ?? false, group: entry.group ?? '',
  });
  detailStatus.value = { text: '', kind: '' };
  push('model-detail');
}

function saveModelDetail() {
  const entry = form.models.find(model => model.id === detailModelId.value);
  if (!entry) return;
  const context = detailForm.contextWindow.trim();
  if (context && (!/^\d+$/.test(context) || Number(context) <= 0 || Number(context) > 10000000)) {
    detailStatus.value = { text: '上下文窗口须填正整数，留空表示跟随默认。', kind: 'bad' };
    return;
  }
  const name = detailForm.displayName.trim();
  if (name) entry.displayName = name; else delete entry.displayName;
  if (context) entry.contextWindow = Number(context); else delete entry.contextWindow;
  entry.vision = detailForm.vision;
  entry.toolUse = detailForm.toolUse;
  entry.reasoning = detailForm.reasoning;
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
  <Transition name="settings-view">
    <section v-show="props.open" class="settings-view" role="region" aria-label="设置">
      <div ref="viewport" class="settings-viewport">
        <div ref="track" class="settings-track" :class="{ 'settings-track-sliding': slideTrack }"
          :style="{ transform: `translateX(${-(stack.length - 1) * 100}%)` }">
          <section v-for="(page, depth) in leavingStack ?? stack" :key="page" class="settings-page"
            :inert="depth !== stack.length - 1">
            <header class="settings-nav">
              <button type="button" class="icon-btn settings-back" :aria-label="depth === 0 ? '收起设置' : '返回'" :title="depth === 0 ? '收起设置' : '返回'" @click="goBack">
                <ChevronDown v-if="depth === 0" aria-hidden="true" />
                <ChevronLeft v-else aria-hidden="true" />
              </button>
              <h2 tabindex="-1" :title="title(page)">{{ title(page) }}</h2>
            </header>
            <div class="settings-body">
              <template v-if="page === 'root'">
                <div v-if="savesCorrupt" class="sd-corrupt-notice" role="alert">存档读不出来，已停止写入，请先导出/备份。损坏的原始存档已另存为 {{ CORRUPT_SAVES_KEY }}，别删它，修好前不要新建存档覆盖。
                  <button type="button" @click="downloadCorruptBackup">下载损坏存档备份</button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">接口与界面</div>
                  <button v-for="row in rootRows" :key="row.page" type="button" class="sd-row" @click="push(row.page)">
                    <span class="sd-name">{{ row.title }}</span>
                    <span class="sd-value">{{ rowValue(row.page) }}</span>
                    <ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">上下文压缩</div>
                  <button type="button" class="sd-row" @click="push('compaction-threshold')">
                    <span class="sd-name">压缩触发</span><span class="sd-value">{{ Math.round(compactionThreshold * 100) }}%</span><ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                  <button type="button" class="sd-row" @click="openCompactionFocus">
                    <span class="sd-name">重点保留</span><span class="sd-value" style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0">{{ props.state.compactionFocus || '未设置' }}</span><ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">体验与提示</div>
                  <button type="button" class="sd-row" role="switch" :aria-checked="soundEnabled" @click="toggleSound">
                    <span class="sd-name">音效</span>
                    <span class="sd-desc">山风、钟声与落笔</span>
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
                    <button type="button" class="sd-link" @click="exportCurrent">导出卷宗</button>
                    <button type="button" class="sd-link sd-link-muted" @click="clearCurrent">清除数据</button>
                  </div>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">更多</div>
                  <div class="sd-cards">
                    <button type="button" class="sd-card" @click="push('save')">
                      <span class="sd-card-seal" aria-hidden="true"><span>{{ '档' }}</span></span>
                      <span class="sd-card-copy"><span class="sd-card-name">存档</span><span class="sd-card-desc">续接旧卷，或另开新篇。</span></span>
                      <ChevronRight class="sd-card-arrow" aria-hidden="true" />
                    </button>
                    <button type="button" class="sd-card" @click="push('director-audit')">
                      <span class="sd-card-seal" aria-hidden="true"><span>{{ '审' }}</span></span>
                      <span class="sd-card-copy"><span class="sd-card-name">导演审计</span><span class="sd-card-desc">{{ auditSummary }} · 记录叙事调度</span></span>
                      <ChevronRight class="sd-card-arrow" aria-hidden="true" />
                    </button>
                    <button type="button" class="sd-card" @click="push('labs')">
                      <span class="sd-card-seal" aria-hidden="true"><span>{{ '试' }}</span></span>
                      <span class="sd-card-copy"><span class="sd-card-name">功能试用</span><span class="sd-card-desc">试验性功能，先试再定。</span></span>
                      <ChevronRight class="sd-card-arrow" aria-hidden="true" />
                    </button>
                    <button type="button" class="sd-card" @click="push('about')">
                      <span class="sd-card-seal" aria-hidden="true"><span>{{ '卷' }}</span></span>
                      <span class="sd-card-copy"><span class="sd-card-name">关于</span><span class="sd-card-desc">种种 · {{ APP_VERSION }}</span></span>
                      <ChevronRight class="sd-card-arrow" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <p class="sd-tail">本地优先 · 无追踪 · 随时导出</p>
                <button type="button" class="sd-collapse" @click="emit('close')">收起</button>
                <footer class="settings-footer">
                  <p class="ver-line">种种 · v{{ APP_VERSION }}</p>
                  <p class="sd-bless">愿你此去，皆有回响</p>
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

              <template v-else-if="page === 'external'">
                <p class="sd-note-line">联网搜索、读链接先占位，未接入任何引擎，工具不对主持开放。接好引擎后自动开放，引擎可切换。</p>
                <div class="sd-group">
                  <div class="sd-group-title">联网搜索</div>
                  <button v-for="provider in EXTERNAL_PROVIDERS" :key="provider.id" type="button" class="sd-row" :aria-pressed="externalProviders.search === provider.id" @click="chooseExternalProvider('search', provider.id)">
                    <span class="sd-name">{{ provider.label }}</span><span v-if="provider.id !== 'none'" class="sd-value">未配置</span><Check v-if="externalProviders.search === provider.id" class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">读链接</div>
                  <button v-for="provider in EXTERNAL_PROVIDERS" :key="provider.id" type="button" class="sd-row" :aria-pressed="externalProviders.readLink === provider.id" @click="chooseExternalProvider('readLink', provider.id)">
                    <span class="sd-name">{{ provider.label }}</span><span v-if="provider.id !== 'none'" class="sd-value">未配置</span><Check v-if="externalProviders.readLink === provider.id" class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">朗读</div>
                  <button v-for="provider in EXTERNAL_PROVIDERS" :key="provider.id" type="button" class="sd-row" :aria-pressed="externalProviders.tts === provider.id" @click="chooseExternalProvider('tts', provider.id)">
                    <span class="sd-name">{{ provider.label }}</span><span v-if="provider.id === 'own' || (provider.id === 'deepseek' && !ttsReady)" class="sd-value">未配置</span><Check v-if="externalProviders.tts === provider.id" class="sd-arrow" aria-hidden="true" />
                  </button>
                  <label v-if="externalProviders.tts === 'deepseek'" class="sd-row"><span class="sd-name">DeepSeek API Key</span><input type="password" autocomplete="off" :value="ttsKey" @input="setTtsKey(($event.target as HTMLInputElement).value)" /></label>
                </div>
                <div v-if="ttsReady" class="sd-group">
                  <div class="sd-group-title">朗读音色</div>
                  <button v-for="voice in (['stella', 'tide'] as const)" :key="voice" type="button" class="sd-row" :aria-pressed="ttsVoice === voice" @click="setTtsVoice(voice)"><span class="sd-name">{{ voice }}（{{ voice === 'stella' ? '女声' : '男声' }}）</span><Check v-if="ttsVoice === voice" class="sd-arrow" aria-hidden="true" /></button>
                </div>
              </template>

              <template v-else-if="page === 'model'">
                <p class="sd-note-line">点一个模型就切过去，接口跟着一起换；地址与密钥仍在该接口里改。</p>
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
                          <input type="radio" name="modelActive" :disabled="!entry.model.enabled" :checked="isCurrentModel(entry)" @change="setActiveModel(entry)" />
                        </label>
                        <button type="button" class="sd-name sd-name-btn" @click="setActiveModel(entry)">{{ displayNameOf(entry.model) }}</button>
                        <span class="sd-value">{{ isCurrentModel(entry) ? '当前' : (entry.model.enabled ? '备用' : '已停用') }}</span>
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
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="push('api')"><span class="sd-name">添加或更换接口</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                </div>
                <div v-if="modelStatus.text" class="sd-status" role="status" :class="modelStatus.kind || undefined">{{ modelStatus.text }}</div>
              </template>

              <template v-else-if="page === 'api' || page === 'image'">
                <div class="sd-group">
                  <div class="sd-group-title">接口配置 · 可存多组</div>
                  <div v-for="profile in profilesFor(page).items" :key="profile.id" class="sd-row">
                    <label class="sd-radio" :aria-label="`切换到${profile.name}`">
                      <input type="radio" :name="`${page}Active`" :disabled="!profile.enabled" :checked="profile.id === profilesFor(page).activeId" @change="use(profile, page === 'image')" />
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
                  <label class="sd-field"><span>上下文窗口</span><input v-model="detailForm.contextWindow" type="text" inputmode="numeric" placeholder="留空表示跟随默认" autocomplete="off" /><small>留空表示跟随默认；想改回默认就清空再保存。</small></label>
                  <div class="sd-chips">
                    <button v-for="chip in CONTEXT_CHIPS" :key="chip.value" type="button" class="chip-opt" :class="{ on: detailForm.contextWindow === String(chip.value) }" @click="detailForm.contextWindow = String(chip.value)">{{ chip.label }}</button>
                  </div>
                </div>
                <div class="sd-group">
                  <div class="sd-group-title">能力</div>
                  <div class="sd-row"><span class="sd-name">视觉输入</span><button type="button" class="sd-switch world-switch" role="switch" :aria-checked="detailForm.vision" :aria-label="'视觉输入' + (detailForm.vision ? '开' : '关')" @click="detailForm.vision = !detailForm.vision"></button></div>
                  <div class="sd-row"><span class="sd-name">工具调用</span><button type="button" class="sd-switch world-switch" role="switch" :aria-checked="detailForm.toolUse" :aria-label="'工具调用' + (detailForm.toolUse ? '开' : '关')" @click="detailForm.toolUse = !detailForm.toolUse"></button></div>
                  <div class="sd-row"><span class="sd-name">思考</span><button type="button" class="sd-switch world-switch" role="switch" :aria-checked="detailForm.reasoning" :aria-label="'思考' + (detailForm.reasoning ? '开' : '关')" @click="detailForm.reasoning = !detailForm.reasoning"></button></div>
                  <p class="sd-note-line">这里只记模型本身有没有这些本事，勾了也不会让模型多出本事。</p>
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

              <template v-else-if="page === 'theme'">
                <div class="theme-cards" role="radiogroup" aria-label="主题">
                  <ThemeCard
                    v-for="option in themeOptions"
                    :key="option.value"
                    :value="option.value"
                    :title="option.title"
                    :desc="option.desc"
                    :paper="themeSwatch[option.value].paper"
                    :ink="themeSwatch[option.value].ink"
                    :accent="themeSwatch[option.value].accent"
                    :active="props.theme === option.value"
                    @pick="emit('theme-change', $event)"
                  />
                </div>
                <p class="sd-theme-hint">切换后立即生效，并随存档保留。</p>
                <div class="sd-group">
                  <button type="button" class="sd-row" @click="push('background')">
                    <span class="sd-name">背景</span>
                    <span class="sd-value">{{ backgroundSummary }}</span>
                    <ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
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
                    <span class="sd-name">挂起的轮次自动恢复</span>
                    <span class="sd-desc">关页面时正在跑的那轮，下次打开自动接回来。关掉后不再自动接，挂起的记录会留着，再打开开关还能接回来。</span>
                    <span class="sd-switch world-switch" :aria-checked="suspendResumeEnabled" aria-hidden="true"></span>
                  </button>
                  <button type="button" class="sd-row" role="switch" :aria-checked="settlementExperimentEnabled" :disabled="props.streaming" @click="toggleSettlementExperiment">
                    <span class="sd-name">v2 结算实验（E13）</span>
                    <span class="sd-desc">实验功能，默认关。开后下一轮起，模型只报最少事实行 [报]，状态由程序结算；关掉即回旧路，旧存档照常能玩。生成期间不能切换。</span>
                    <span class="sd-switch world-switch" :aria-checked="settlementExperimentEnabled" aria-hidden="true"></span>
                  </button>
                </div>
              </template>

              <DirectorLogPage v-else-if="page === 'director-log'" />

              <template v-else-if="page === 'about'">
                <div class="sd-group">
                  <div class="sd-group-title">关于 · 种种</div>
                  <div class="sd-row"><span class="sd-name">应用名称</span><span class="sd-value">种种</span></div>
                  <button type="button" class="sd-row" @click="push('version')"><span class="sd-name">版本</span><span class="sd-value">{{ APP_VERSION }}</span><ChevronRight class="sd-arrow" aria-hidden="true" /></button>
                  <div class="sd-row"><span class="sd-name">技术</span><span class="sd-value">Vue 3 · TypeScript · Vite</span></div>
                  <div class="sd-row"><span class="sd-name">存档</span><span class="sd-value">保存在本机浏览器</span></div>
                </div>
                <p class="sd-note-line">修仙题材互动小说：创角、修行、做选择，AI 讲故事，世界状态持续运行。</p>
              </template>

              <template v-else-if="page === 'version'">
                <div class="sd-group">
                  <div class="sd-group-title">版本记录</div>
                  <article v-for="note in versionNotes" :key="note.title" class="version-note">
                    <h3>{{ note.title }}</h3>
                    <time v-if="note.date" :datetime="note.date">{{ note.date }}</time>
                    <ul>
                      <li v-for="item in note.items" :key="item">{{ item }}</li>
                    </ul>
                  </article>
                </div>
              </template>

              <template v-else-if="page === 'background'">
                <div class="sd-group">
                  <div class="sd-group-title">背景</div>
                  <button type="button" class="sd-row" :disabled="readingBackground" @click="backgroundFileInput?.click()">
                    <span class="sd-name">{{ readingBackground ? '正在读取图片…' : '上传图片' }}</span>
                    <span class="sd-value">{{ backgroundSummary }}</span>
                    <ChevronRight class="sd-arrow" aria-hidden="true" />
                  </button>
                  <div class="sd-field">
                    <span>模糊强度 · {{ props.backgroundBlur }} px</span>
                    <div class="sd-range-row">
                      <input type="range" aria-label="模糊强度" min="0" :max="maxBackgroundBlur" :value="props.backgroundBlur"
                        :aria-valuetext="`${props.backgroundBlur} 像素`" :disabled="readingBackground"
                        @input="emit('background-blur-preview', ($event.target as HTMLInputElement).valueAsNumber)"
                        @change="saveBackgroundBlur(($event.target as HTMLInputElement).valueAsNumber)" />
                    </div>
                  </div>
                  <button type="button" class="sd-row" :disabled="readingBackground || (props.background.mode === 'plain' && props.background.blur === defaultBackground.blur)" @click="selectBackground(defaultBackground)">
                    <span class="sd-name">恢复默认背景</span>
                    <RotateCcw class="sd-arrow" aria-hidden="true" />
                  </button>
                </div>
                <input :ref="el => backgroundFileInput = el as HTMLInputElement | null" class="file-hidden" type="file" :accept="backgroundImageTypes.join(',')" @change="uploadBackground($event.target as HTMLInputElement)" />
                <p v-if="backgroundError" class="sd-status bad" role="alert">{{ backgroundError }}</p>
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
</style>
