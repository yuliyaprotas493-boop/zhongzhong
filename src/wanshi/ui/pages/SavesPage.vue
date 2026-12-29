<script setup lang="ts">
// The inline picker and the management sheet share the same switching and
// save-safety path. Only explicit management opens recovery and statistics.
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { draftKeyForSlot, readDraft } from '../../core/composerDraft';
import { activeSlot, captureTurnHead, flushSaves, getSaveWriteBlockReason, getSaves, replaceWorldConfirmed, purgeSlotColdSegments, saveState, type SaveSlot } from '../../core/storage';
import { commitPendingImport, createSlotSafe, downloadSlotExport, importBlockReason, preflightImportFile, removeSlotSafe, renameSlotSafe, restoreArchiveBackup, switchSlotSafe, type ImportSettingsChoice, type ImportWorldsChoice, type PendingImport } from '../../core/saveIo';
import { Check, Ellipsis, Plus, ArrowDownToLine } from '../icons';
import Binding from '../edition/Binding.vue';
import { readSlotMeta, saveChoices } from '../../core/saveCard';
import { playSound } from '../../core/sound';
import ConfirmDialog from '../ConfirmDialog.vue';
import { newGameState, type GameState } from '../../types';

const props = defineProps<{ streaming: boolean; state: GameState; embedded?: boolean }>();
const emit = defineEmits<{
  (e: 'back'): void;
  (e: 'manage'): void;
  (e: 'clear'): void;
  (e: 'choose', id:string|null): void;
  (e: 'load', enterGame: boolean): void;
  (e: 'notice', text: string): void;
}>();

function reportFailure(text: string) {
  emit('notice', text);
  playSound('failure');
}

const saves = reactive(getSaves());
const renamingId = ref<string | null>(null);
const renameEl = ref<HTMLInputElement | null>(null);
// v-for 内的模板 ref 会被收集为数组（focus 静默失效），改用函数 ref 精确绑定当前改名输入框
function setRenameEl(el: unknown) { renameEl.value = (el as HTMLInputElement | null) || null; }
const creating = ref(false);
const recoveryNote = ref('');
const verifiedBackups = ref<Array<{ slotId: string; name: string; createdAt: string }>>([]);
const restoringBackupId = ref<string | null>(null);
// 打开存档页先清存量孤儿（目录不可信时拒绝清扫），再对账恢复材料：
// 已提交草稿清理、未提交只明示不自动重放、迁移备份逐份验指纹可恢复为新槽。
if (!props.embedded) void (async () => {
  try {
    const tx = await import('../../core/transaction/index');
    const sweep = await tx.sweepOrphanSlotRecords();
    const inv = await tx.listRecoveryInventory();
    let pending = 0;
    for (const batchId of inv.outboxBatchIds) {
      const r = await tx.reconcileOutboxDraft(batchId);
      if (r.status === 'pending-retry') pending++;
    }
    const backups: Array<{ slotId: string; name: string; createdAt: string }> = [];
    for (const slotId of inv.backupSlotIds) {
      const r = await tx.readArchiveRecovery(slotId);
      if (r.status === 'verified') {
        backups.push({
          slotId,
          name: getSaves().slots.find(x => x.id === slotId)?.name || '迁移前备份',
          createdAt: r.createdAt,
        });
      }
    }
    verifiedBackups.value = backups;
    const parts: string[] = [];
    const sweptTotal = sweep.counts.slots + sweep.counts.backups + sweep.counts.historyHot
      + sweep.counts.historyEvents + sweep.counts.outbox;
    if (sweep.swept && sweptTotal) parts.push(`已清理 ${sweptTotal} 条已删存档的残留记录`);
    if (pending) parts.push(`有 ${pending} 份未提交的轮次草稿，已保留未自动重放`);
    recoveryNote.value = parts.join('；');
  } catch { /* 恢复材料读不到不挡存档页 */ }
})();
async function flushCurrentProgress(): Promise<boolean> {
  const scheduled = saveState(props.state);
  return !!scheduled && await flushSaves();
}
async function restoreBackup(backup: { slotId: string; name: string }) {
  if (restoringBackupId.value || importing.value || deleting.value || pendingImport.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能恢复备份'); return; }
  restoringBackupId.value = backup.slotId;
  try {
    if (!(await flushCurrentProgress())) { reportFailure('当前进度保存失败，已取消恢复备份'); return; }
    const out = await restoreArchiveBackup(backup.slotId);
    bump();
    if (!out.ok) { reportFailure(out.error || '备份恢复失败，现有存档未受影响'); return; }
    emit('load', true);
    emit('notice', `已把备份恢复为新槽「${out.slotName}」，原存档保留`);
  } finally { restoringBackupId.value = null; }
}
const deleting = ref(false);

// Storage commits mutate the singleton without going through the Vue proxy.
const listVersion = ref(0);
function bump() { listVersion.value++; }
watch(() => props.state, bump);
function refreshDraftLabel(event:StorageEvent) {
  if (!event.key || event.key.startsWith(draftKeyForSlot(''))) bump();
}
window.addEventListener('storage', refreshDraftLabel);
onBeforeUnmount(() => window.removeEventListener('storage', refreshDraftLabel));
const managingId = ref<string|null>(null);
const choices = computed(() => {
  void listVersion.value;
  const rows = saveChoices(saves.slots,saves.activeId,id => !!readDraft(id).trim())
  return props.embedded ? rows.filter(row=>!row.active) : rows
});
const filterText = ref('')
const visibleSaves = computed(() => {
  const term = filterText.value.trim().toLowerCase()
  return !term ? choices.value : choices.value.filter(m =>
    [m.title,m.slot.name,m.character,m.genre].join(' ').toLowerCase().includes(term))
})
function loadLabel(m:(typeof choices.value)[number]) {
  return (m.active ? '返回主对话 · ' : '切换存档 · ')+m.title+(m.detail?' · '+m.detail:'')
}
function fmtTime(iso: string) {
  try { const d = new Date(iso); if (!Number.isFinite(d.getTime())) return '时间未记录'; return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); } catch { return ''; }
}
/* —— 载入 / 继续：切换前先 flush 当前进度（数据安全），切换失败保留原状；随后走 App 统一载入流程 —— */
const loadingSlotId = ref<string | null>(null);
async function load(slot: SaveSlot) {
  if (loadingSlotId.value || creating.value || deleting.value || importing.value || pendingImport.value || props.streaming) { emit('notice', '当前操作尚未结束，暂不能切换存档'); return; }
  loadingSlotId.value = slot.id;
  try {
  if (slot.id === saves.activeId) {
    if (!(await flushCurrentProgress())) { reportFailure('当前进度还没保存，暂不能重新载入。'); return; }
    emit('load', true);
    return;
  }
  const sw = await switchSlotSafe(props.state, slot);
  bump();
  if (!sw.ok) { reportFailure(sw.error || '切换失败，停留在原存档'); return; }
  emit('load', true);
  emit('notice', `已切换到「${choices.value.find(row=>row.active)?.title || slot.name}」`);
  } finally { loadingSlotId.value = null; }
}

/* —— 新建存档槽：防重复点击 + 持久化检查（失败回滚）；建槽即切当前槽（既有接口语义），随后载入空档回山门开局。
   流式生成中禁止新建（新建会切换 activeId，B01-Q3/P1-1 已定性）。 —— */
function createSlot() {
  if (creating.value || loadingSlotId.value || deleting.value || importing.value || pendingImport.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能新建存档'); return; }
  creating.value = true;
  void (async () => {
    try {
      const created = await createSlotSafe('存档' + (saves.slots.length + 1));
      bump();
      if (!created.ok || !created.slot) { reportFailure(created.error || '新建存档失败'); return; }
      emit('load', false);
      emit('notice', `已创建存档「${created.slot.name}」`);
    } finally {
      setTimeout(() => { creating.value = false; }, 600);
    }
  })();
}

/* —— 改名：行内编辑；空名取消并提示；超长截断（输入框 maxlength 同步约束）；Esc 取消；持久化失败恢复原名 —— */
function startRename(slot: SaveSlot) {
  if (deleting.value) return;
  renamingId.value = slot.id;
  nextTick(() => { renameEl.value?.focus(); renameEl.value?.select(); });
}
async function commitRename(slot: SaveSlot, ev: Event) {
  if (deleting.value || renamingId.value !== slot.id) return;
  const v = ((ev.target as HTMLInputElement).value || '').trim().slice(0, 24);
  renamingId.value = null;
  if (!v) { emit('notice', '名称不能为空，已取消重命名'); return; }
  if (v === slot.name) return;
  const r = await renameSlotSafe(slot, v);
  bump();
  if (r.ok) emit('notice', `已重命名为「${slot.name}」`);
  else reportFailure(r.error || '重命名失败');
}
function cancelRename() { renamingId.value = null; }

/* —— 导出：经 saveIo 统一下载（文件名已清洗）；失败不显示成功提示 —— */
async function exportSlot(slot: SaveSlot) {
  if (!slot.state) { emit('notice', '空存档无可导出'); return; }
  const r = await downloadSlotExport(slot);
  if (!r.ok) { emit('notice', r.error ?? '导出失败，请稍后重试'); return; }
  emit('notice', `已备份导出「${slot.name}」，含世界种子，只供自己保管`);
}
/* —— 分享导出：剥种子与未来打算，对方能续玩也能看到全部剧情 —— */
async function shareSlot(slot: SaveSlot) {
  if (!slot.state) { emit('notice', '空存档无可分享'); return; }
  const r = await downloadSlotExport(slot, 'share');
  if (!r.ok) { emit('notice', r.error ?? '分享导出失败，请稍后重试'); return; }
  emit('notice', '已导出分享卷：不含接口、世界种子和个人标记，对方能续玩并看到完整剧情');
}

/* —— 导入：预检零写入 → 预览确认 → 建新槽；附带设定默认不生效 —— */
const importing = ref(false);
const pendingImport = ref<PendingImport | null>(null);
const importSettingsChoice = ref<ImportSettingsChoice>('disabled');
const importWorldsChoice = ref<ImportWorldsChoice>('disabled');
const importInputEl = ref<HTMLInputElement | null>(null);
function pickImport() {
  if (importing.value || deleting.value || pendingImport.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能导入存档'); return; }
  const blocked = importBlockReason();
  if (blocked) { reportFailure(blocked); return; }
  importInputEl.value?.click();
}
async function onImportFile(ev: Event) {
  const inp = ev.target as HTMLInputElement;
  const file = inp.files?.[0];
  inp.value = '';
  if (!file || importing.value || deleting.value || pendingImport.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能导入存档'); return; }
  importing.value = true;
  try {
    emit('notice', `正在校验「${file.name}」（${Math.max(1, Math.round(file.size / 1024))} KB）…`);
    const pre = await preflightImportFile(file);
    if (!pre.ok) { reportFailure(pre.error); return; }
    pendingImport.value = pre.pending;
    importSettingsChoice.value = 'disabled';
    importWorldsChoice.value = 'disabled';
  } finally {
    importing.value = false;
  }
}
function cancelImport() {
  if (importing.value) return;
  pendingImport.value = null;
  emit('notice', '已取消导入，没有做任何改动');
}
async function confirmImport() {
  const pending = pendingImport.value;
  if (!pending || importing.value || deleting.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能导入存档'); return; }
  importing.value = true;
  try {
    if (!(await flushCurrentProgress())) { reportFailure('当前进度保存失败，已取消导入'); return; }
    const out = await commitPendingImport(pending, {
      settings: importSettingsChoice.value,
      worlds: importWorldsChoice.value,
    });
    bump();
    if (!out.ok) {
      // detached 已写入不能回预览重导；普通失败保留预览可重试。
      if (out.parts?.slot === 'detached') pendingImport.value = null;
      reportFailure(out.error || '导入失败，当前存档未受影响');
      return;
    }
    pendingImport.value = null;
    emit('load', true);
    const s = out.summary;
    const brief = s && (s.daoName || s.charName || s.realm) ? `（${s.daoName || s.charName || '名号未记录'}${s.realm ? ' · ' + s.realm : ''}）` : '';
    const parts: string[] = [];
    if (out.parts?.settings === 'saved-disabled') parts.push('附带接口已导入但停用，未切换');
    if (out.parts?.settings === 'saved-active') parts.push('附带接口已导入并切换为当前');
    if (out.parts?.settings === 'duplicate') parts.push('附带接口已有相同一份，未重复导入');
    if (out.parts?.settings === 'not-persisted') parts.push('附带接口没能落盘保存');
    if (out.parts && (out.parts.worlds.saved || out.parts.worlds.duplicate || out.parts.worlds.notPersisted)) {
      parts.push(`附带世界设定保存 ${out.parts.worlds.saved} 份${importWorldsChoice.value === 'enabled' ? '并启用' : '（停用）'}`
        + (out.parts.worlds.duplicate ? `，重复跳过 ${out.parts.worlds.duplicate} 份` : '')
        + (out.parts.worlds.notPersisted ? `，${out.parts.worlds.notPersisted} 份没能落盘` : ''));
    }
    emit('notice', `已导入到新槽「${out.slotName}」${brief}${parts.length ? '。' + parts.join('；') : ''}`);
  } finally {
    importing.value = false;
  }
}
function phaseLabel(phase: string | null) {
  return phase === 'character' ? '创角中' : phase === 'life' ? '自由人生' : phase === 'ended' ? '已终了' : '未记录';
}

/* —— 删除：应用内 ConfirmDialog 二次确认（B05，替代原生 confirm）；
   单槽＝清空语义（保留槽位带回滚）；多槽＝摘除（removeSlotSafe 含持久化检查与回滚）；
   当前槽与最后一个槽在弹层文案中额外明示后果 —— */
const confirmDlg = reactive({ open: false, title: '', body: '', action: null as null | (() => void) });
function askDelete(slot: SaveSlot) {
  if (deleting.value || creating.value || importing.value || pendingImport.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能删除存档'); return; }
  const isCurrent = slot.id === saves.activeId;
  const isLast = saves.slots.length === 1;
  const m = readSlotMeta(slot, saves.activeId);
  const progress = m.empty ? '该槽位目前为空。' : `该槽位进度：${m.statusLabel} · ${m.chapterCount} 章 · 最近保存 ${fmtTime(m.savedAt)}。`;
  confirmDlg.title = isLast ? '清空最后一个存档' : '删除存档';
  confirmDlg.body = isLast
    ? `即将清空「${slot.name}」的全部进度（槽位保留，可重新开始）。${progress}此操作不可恢复。`
    : `即将删除「${slot.name}」。${isCurrent ? '这是当前存档，删除后将切换到其他存档。' : ''}${progress}此操作不可恢复。`;
  confirmDlg.action = () => doDelete(slot, isLast);
  confirmDlg.open = true;
}
function onConfirmDialog() {
  confirmDlg.open = false;
  const act = confirmDlg.action;
  confirmDlg.action = null;
  act?.();
}
async function doDelete(slot: SaveSlot, isLast: boolean) {
  if (props.streaming) { reportFailure('当前操作尚未结束，暂不能删除存档'); return; }
  if (!getSaves().slots.some(s => s.id === slot.id) || isLast !== (getSaves().slots.length === 1)) { reportFailure('存档列表已变化，请重新确认'); return; }
  if (deleting.value || creating.value || importing.value) return;
  if (isLast) {
    // The last-slot UI is a third world-reset entry point. Use the same
    // durable identity replacement as the App, preserving a truly empty slot.
    const original = activeSlot();
    if (!original || original.id !== slot.id) { reportFailure('存档已变化，请重新确认'); return; }
    const oldId = original.id;
    const previous = original.state;
    const current = previous ?? newGameState();
    const head = captureTurnHead(current);
    if (!head) { reportFailure(getSaveWriteBlockReason() ?? '存档不可写，请先备份并重新载入'); return; }
    deleting.value = true;
    try {
      const result = await replaceWorldConfirmed(head, current, null, () =>
        !props.streaming && activeSlot() === original && original.state === previous && getSaves().slots.length === 1);
      bump();
      if (result !== 'saved') { reportFailure(getSaveWriteBlockReason() ?? '清空未能保存，请先备份并重新载入'); return; }
      void purgeSlotColdSegments(oldId);
      emit('load', false);
      emit('notice', '存档已清空');
    } finally { deleting.value = false; }
    return;
  }
  const wasActive = slot.id === saves.activeId;
  deleting.value = true;
  try {
    const r = await removeSlotSafe(slot);
    bump();
    if (!r.ok) { reportFailure(r.error || '删除失败，存档已恢复'); return; }
    if (wasActive) emit('load', false);
    emit('notice', '存档已删除');
  } finally { deleting.value = false; }
}
</script>

<template>
  <div :class="embedded ? 'quick-picker' : 'saves-page ed-saves'">
    <p v-if="recoveryNote" class="saves-stats" role="status">{{ recoveryNote }}</p>
    <div v-if="verifiedBackups.length" class="backup-list" aria-label="迁移前备份">
      <p v-for="b in verifiedBackups" :key="b.slotId" class="save-meta">
        <span>迁移前备份「{{ b.name }}」{{ b.createdAt ? ' · ' + fmtTime(b.createdAt) : '' }} · 已通过校验</span>
        <button type="button" class="u-btn u-btn-secondary" :disabled="!!restoringBackupId || importing || deleting || !!pendingImport" @click="restoreBackup(b)"><span>{{ restoringBackupId === b.slotId ? '恢复中…' : '恢复为新槽' }}</span></button>
      </p>
    </div>

    <div class="slot-list" :aria-label="embedded ? '其他存档' : '我的存档'" role="group">
      <input v-if="choices.length > 8 || filterText" class="save-search" type="search" v-model="filterText" placeholder="按名称查找" aria-label="查找存档">
      <p v-if="filterText && !visibleSaves.length" role="status">没有匹配的存档</p>
      <article v-for="m in visibleSaves" :key="m.slot.id" class="slot" :class="{current:m.active}">
        <div class="slot-head">
          <div v-if="renamingId===m.slot.id" class="slot-rename">
            <Binding :title="m.title" :unwritten="m.empty"/>
            <input :ref="setRenameEl" class="form-input save-rename" type="text" :value="m.slot.name"
              aria-label="存档名称" maxlength="24" @blur="commitRename(m.slot,$event)"
              @keydown.enter.prevent="!$event.isComposing && ($event.target as HTMLInputElement).blur()"
              @keydown.esc.prevent.stop="cancelRename()"/>
          </div>
          <button v-else type="button" class="slot-select" :aria-label="loadLabel(m)" :title="m.title"
            :aria-current="m.active ? 'true' : undefined"
            :disabled="!!loadingSlotId || creating || deleting || importing || !!pendingImport || streaming"
            @click="embedded ? emit('choose',m.slot.id) : load(m.slot)">
            <Binding :title="m.title" :unwritten="m.empty"/>
            <span class="slot-name">{{m.title}}</span>
            <small v-if="m.detail">{{m.detail}}</small>
            <Check v-if="m.active" aria-hidden="true"/>
          </button>
          <button v-if="!embedded" type="button" class="slot-more" :aria-label="'管理'+m.title"
            :aria-expanded="managingId===m.slot.id" @click="managingId=managingId===m.slot.id ? null : m.slot.id">
            <Ellipsis/>
          </button>
        </div>
        <div v-if="!embedded && managingId===m.slot.id" class="save-manage">
          <div class="save-ops">
            <button type="button" @click="startRename(m.slot)">改名</button>
            <button type="button" :disabled="m.empty" @click="exportSlot(m.slot)">导出备份</button>
            <button type="button" :disabled="m.empty" @click="shareSlot(m.slot)">导出分享版</button>
          </div>
          <details v-if="saves.slots.length>1 || !m.empty" class="ed-save-reset">
            <summary>{{saves.slots.length===1?'清空存档':m.active&&!m.empty?'清空与删除':'删除存档'}}</summary>
            <button v-if="m.active && !m.empty" type="button" class="ed-clear"
              :disabled="streaming || !!loadingSlotId || importing || deleting || !!pendingImport || creating"
              @click="emit('clear')">清空当前存档</button>
            <button v-if="saves.slots.length>1" type="button" class="ed-clear"
              :disabled="streaming || !!loadingSlotId || importing || deleting || !!pendingImport || creating"
              @click="askDelete(m.slot)">删除「{{m.title}}」</button>
          </details>
        </div>
      </article>
    </div>
    <div v-if="embedded" class="quick-actions">
      <button type="button" :disabled="creating || !!loadingSlotId || streaming" @click="emit('choose',null)"><Plus/>新建存档</button>
      <button type="button" :disabled="creating || !!loadingSlotId" @click="emit('manage')">管理</button>
    </div>

    <template v-else>
    <section v-if="pendingImport" class="import-preview" aria-label="导入预览">
      <p class="save-meta"><span class="save-state">导入预览</span><span>{{ pendingImport.preview.fileName }} · {{ Math.max(1, Math.round(pendingImport.preview.fileSize / 1024)) }} KB · {{ pendingImport.preview.mode === 'envelope' ? '新版存档' : '旧版存档' }}</span></p>
      <p class="save-row">
        <span class="save-id">{{ pendingImport.preview.summary.daoName || pendingImport.preview.summary.charName || '名号未记录' }}</span>
        <span class="save-id-sub">{{ pendingImport.preview.summary.genreLabel }} · {{ phaseLabel(pendingImport.preview.summary.phase) }}</span>
        <span v-if="pendingImport.preview.summary.realm" class="save-realm">{{ pendingImport.preview.summary.realm }}{{ pendingImport.preview.summary.realmTier ? '·' + pendingImport.preview.summary.realmTier : '' }}</span>
        <span class="save-turns">{{ pendingImport.preview.summary.msgCount }} 条消息</span>
      </p>
      <p class="save-meta">
        <span>将新建槽「{{ pendingImport.preview.slotName }}」并切换为当前</span>
        <span>现有 {{ pendingImport.preview.existingSlotCount }} 段存档保留，不覆盖</span>
        <span>{{ pendingImport.preview.summary.savedAt ? '保存于 ' + fmtTime(pendingImport.preview.summary.savedAt) : '保存时间未记录' }}</span>
      </p>
      <p v-if="pendingImport.preview.exactDuplicateSlotName" class="save-meta" role="alert">这份存档与现有存档「{{ pendingImport.preview.exactDuplicateSlotName }}」内容完全相同。确认导入会另建一份独立副本，不会算成同一条消息的两个版本。</p>
      <p v-else-if="pendingImport.preview.ancestorSlotName" class="save-meta" role="alert">这是现有存档「{{ pendingImport.preview.ancestorSlotName }}」的旧节点快照，导入后从那里分岔，不影响现有存档。</p>
      <p v-else-if="pendingImport.preview.possibleDuplicate" class="save-meta" role="alert">这份存档与现有存档姓名、消息数、保存时间相同，可能已经导入过。</p>
      <ul v-if="pendingImport.preview.warnings.length" class="import-warnings">
        <li v-for="(w, i) in pendingImport.preview.warnings" :key="i">{{ w }}</li>
      </ul>
      <p v-if="pendingImport.preview.quarantinedCount" class="save-meta">另有 {{ pendingImport.preview.quarantinedCount }} 条损坏记录已隔离，不计入导入存档。</p>

      <fieldset v-if="pendingImport.preview.settings" class="import-choice">
        <legend>附带接口「{{ pendingImport.preview.settings.name }}」· {{ pendingImport.preview.settings.host }} · {{ pendingImport.preview.settings.model }}{{ pendingImport.preview.settings.hasKey ? ' · 含密钥' : '' }}{{ pendingImport.preview.settings.duplicate ? ' · 已有相同接口' : '' }}</legend>
        <label><input v-model="importSettingsChoice" type="radio" value="disabled"> 导入但停用，不切换（推荐）</label>
        <label><input v-model="importSettingsChoice" type="radio" value="active"> 导入并切换为当前接口，请求与密钥将发往 {{ pendingImport.preview.settings.host }}</label>
        <label><input v-model="importSettingsChoice" type="radio" value="skip"> 不导入接口</label>
      </fieldset>

      <fieldset v-if="pendingImport.preview.worlds.length" class="import-choice">
        <legend>附带世界设定 {{ pendingImport.preview.worlds.length }} 份</legend>
        <p v-for="(w, i) in pendingImport.preview.worlds" :key="i" class="save-meta">
          <span>{{ w.name }} · {{ w.chars }} 字</span>
          <span>{{ w.fileEnabled ? '文件内启用' : '文件内停用' }}</span>
          <span v-if="w.omittedChars">超上限 {{ w.omittedChars }} 字不会保存</span>
          <span v-if="w.duplicate">已有相同一份</span>
        </p>
        <label><input v-model="importWorldsChoice" type="radio" value="disabled"> 导入但停用（推荐）</label>
        <label><input v-model="importWorldsChoice" type="radio" value="enabled"> 导入并启用</label>
        <label><input v-model="importWorldsChoice" type="radio" value="skip"> 不导入世界设定</label>
      </fieldset>

      <div class="save-ops">
        <button type="button" class="u-btn u-btn-secondary" :disabled="importing" @click="cancelImport"><span>取消</span></button>
        <button type="button" class="u-btn u-btn-secondary" :disabled="importing" @click="confirmImport"><span>{{ importing ? '导入中…' : '确认导入' }}</span></button>
      </div>
    </section>

    <div class="saves-actions">
      <button type="button" class="action-btn" :disabled="creating || !!loadingSlotId || streaming" @click="createSlot"><Plus/><span>新建存档</span></button>
      <button type="button" class="action-btn" :disabled="importing || !!pendingImport" @click="pickImport"><ArrowDownToLine/><span>导入存档</span></button>
      <input ref="importInputEl" class="file-hidden" type="file" accept="application/json,.json" @change="onImportFile" />
    </div>

    <Teleport to="body">
      <ConfirmDialog :class="{ 'settings-confirm': !embedded }"
        :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body"
        danger confirm-text="删除"
        @confirm="onConfirmDialog"
        @cancel="confirmDlg.open = false"
      />
    </Teleport>
    </template>
  </div>
</template>

<style scoped>
.slot-list,.quick-picker {min-width:0;display:grid;grid-template-columns:minmax(0,1fr)}
.slot-list,.quick-actions {
  --slot-quiet:var(--chat-quiet,var(--pref-dim));
  --slot-leaf:var(--chat-leaf,var(--pref-river));
  --slot-line:var(--chat-frame,var(--pref-rule));
  --slot-over:var(--chat-hover,var(--pref-tint));
}
.slot-list {gap:3px}
.slot-list>.slot:nth-child(n+9) {content-visibility:auto;contain-intrinsic-block-size:auto 76px}
.quick-picker .slot-list>.slot:nth-child(n+9) {contain-intrinsic-block-size:auto 66px}
.slot-list .slot {min-width:0;border-radius:16px}
.slot-list .current {background:var(--pref-tint)}
.slot-head,.slot-select,.slot-rename,.quick-actions,.slot-more,.quick-actions button {
  display:flex;align-items:center;box-sizing:border-box;min-width:0
}
.slot-head button,.quick-actions button {
  margin:0;border:0;background:none;color:inherit;cursor:pointer;text-align:start;
  font:500 16px/1.5 var(--sans);transition:background .15s,color .15s;border-radius:14px
}
.slot-list .slot-select,.slot-rename {flex:1;gap:14px;min-height:76px;padding:10px 12px}
.slot-list .binding {width:35px}
.slot-list .slot-name {min-width:0;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.slot-list small {color:var(--slot-quiet);font:13px/1.5 var(--sans);max-width:43%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.slot-list .slot-more {width:44px;height:44px;margin-right:2px;justify-content:center;color:var(--slot-quiet);border-radius:50%}
.slot-list .slot-more svg,.slot-list .slot-select svg,.quick-actions svg {width:19px;height:19px;stroke-width:1.75;flex:none}
.slot-list .slot-select svg {color:var(--slot-leaf)}
.slot-rename input {min-width:0;width:100%;font-size:16px}
.save-search {width:100%;min-width:0;box-sizing:border-box;border:0;border-radius:14px;padding:10px 12px;margin:0 0 8px;
  font:16px/1.5 var(--sans);background:var(--slot-over);color:inherit}
.quick-picker {border-top:1px solid var(--chat-frame);padding-top:7px}
.quick-picker .slot-list {gap:1px}
.quick-picker .slot-select {min-height:61px;gap:13px;padding:8px 8px;font:450 15px/1.5 var(--sans)}
.quick-picker .binding {width:28px}
.quick-actions {gap:4px;justify-content:space-between;margin-top:7px;border-top:1px solid var(--slot-line);padding-top:6px}
.quick-actions button {justify-content:center;padding:0 10px;min-height:44px;gap:7px;font-size:14px}
.quick-actions button:first-child {color:var(--slot-leaf);padding-inline-start:8px}
.quick-actions button:last-child {color:var(--slot-quiet)}
.quick-actions button:disabled,.slot-head button:disabled {opacity:.55;cursor:default}
.quick-picker .slot-list:empty {display:none}
.quick-picker .slot-list:empty + .quick-actions {border:0;padding-top:0;margin-top:0}
.slot-select:enabled:active,.slot-more:is(:active,[aria-expanded=true]),.quick-actions button:enabled:active {background:var(--slot-over)}
@media(hover:hover){
  .slot-select:enabled:hover,.slot-more:hover,.quick-actions button:enabled:hover {background:var(--slot-over)}
}
@media(max-width:959px) {
  .quick-picker .slot-select {min-height:66px;font-size:16px}
  .quick-picker .binding {width:30px}
  .quick-actions button {font-size:15px}
}
@media(max-height:660px) {
  .quick-picker .slot-select {min-height:52px;padding-block:6px}
  .quick-picker .binding {width:25px}
}
@media (prefers-reduced-motion: no-preference) {
  .quick-picker {animation:picker-in .18s var(--chat-ease)}
  @keyframes picker-in {from {opacity:0;transform:translateY(-3px)}}
}
@layer components {

.saves-embedded { display: flex; flex-direction: column; gap: var(--sp-3); }
.saves-head { display: flex; align-items: flex-start; gap: var(--sp-2); }
.saves-head-main { min-width: 0; }
.saves-sub { margin: 0; font: var(--fs-12)/1.7 ui-sans-serif, system-ui, sans-serif; color: var(--grey-7); }
.back-btn { flex: none; margin-top: 6px; }

/* 独立存档页（设置抽屉内以 page-pane 呈现）：去掉返回键，题注与统计改为纸面细线行 */
.saves-page.page-pane { padding: 0; gap: var(--sp-3); }
.saves-page.page-pane .saves-head { display: none; }
.saves-page.page-pane .saves-stats {
  padding: 0 0 var(--sp-3);
  border: 0; border-bottom: 1px solid var(--grey-2); border-radius: 0;
  background: transparent;
  font: var(--fs-12)/1.6 var(--sans); color: var(--grey-7); letter-spacing: .04em;
  white-space: normal; overflow-wrap: anywhere;
}
.saves-page.page-pane .save-card-head { flex-wrap: wrap; }
.saves-page.page-pane .saves-head-main { overflow: hidden; }
.saves-page.page-pane .save-name { font: 400 var(--fs-16)/1.4 var(--serif); letter-spacing: .08em; }
.saves-page.page-pane .badge-now {
  border: 1px solid rgba(var(--accent-rgb), .5); border-radius: 3px; padding: 0 var(--sp-1);
  font: var(--fs-12)/1.6 var(--sans); letter-spacing: .08em; color: var(--accent); background: transparent;
}
.saves-page.page-pane .save-label {
  border: 0; padding: 0; font: var(--fs-12)/1.6 var(--sans); letter-spacing: .08em; color: var(--grey-6);
}
.saves-page.page-pane .save-id { font: var(--fs-14)/1.6 var(--serif); letter-spacing: .04em; }
.saves-page.page-pane .save-realm { border-radius: 3px; font: var(--fs-12)/1.7 var(--sans); }
.saves-page.page-pane .save-turns { font: var(--fs-12)/1.6 var(--num, var(--sans)); color: var(--grey-6); }
.saves-page.page-pane .save-meta { font: var(--fs-12)/1.6 var(--sans); color: var(--grey-6); }
.saves-page.page-pane .save-ops { display: flex; flex-wrap: wrap; gap: var(--sp-3); margin-top: var(--sp-1); }
.saves-page.page-pane .save-ops .mini-btn {
  min-height: 44px; padding: 0 var(--sp-3); border-radius: 10px;
  border: 1px solid var(--chat-frame, color-mix(in srgb, var(--line) 80%, transparent));
  background: var(--chat-lift, var(--surface)); box-shadow: var(--zz-elev-card);
  font: var(--fs-12)/1 var(--sans); letter-spacing: .06em; color: var(--chat-ink, var(--grey-7));
  transition: border-color 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease), color 150ms var(--zz-ease), transform 150ms var(--zz-ease);
}
@media (hover:hover) {
  .saves-page.page-pane .save-ops .mini-btn:hover:not(:disabled) { border-color: var(--zz-line-strong, var(--line)); box-shadow: var(--zz-elev-card-hover); transform: translateY(-1px); color: var(--chat-leaf, var(--accent)); }
}
.saves-page.page-pane .save-ops .mini-btn.danger:hover:not(:disabled) { border-color: rgba(var(--accent-rgb), .7); color: var(--accent); }
.saves-page.page-pane .save-ops .mini-btn:disabled { opacity: .45; box-shadow: none; }
.saves-page .binding {
  transform-origin: left center;
  transition: transform 240ms cubic-bezier(.22, 1, .36, 1), box-shadow 240ms var(--zz-ease);
}
@media (hover: hover) {
  .saves-page :is(.slot-row, .save-card):hover .binding {
    transform: perspective(260px) rotateY(-14deg) translateX(2px);
    box-shadow: 3px 4px 10px -2px rgba(22, 21, 19, .22);
  }
}
.saves-page.page-pane .saves-actions { margin-top: var(--sp-1); }
.saves-page.page-pane .saves-actions .action-btn {
  display: flex; align-items: center; justify-content: center;
  min-height: 44px; padding: 0 var(--sp-3); border-radius: 10px;
  border: 1px solid var(--chat-frame, color-mix(in srgb, var(--line) 82%, transparent));
  background: var(--chat-lift, var(--folio-card, var(--surface)));
  box-shadow: var(--zz-elev-card);
  font: var(--fs-14)/1 var(--sans); letter-spacing: .06em; color: var(--chat-ink, var(--grey-9));
  transition: border-color 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease), color 150ms var(--zz-ease), transform 150ms var(--zz-ease);
}
@media (hover:hover) and (pointer:fine){
.saves-page.page-pane .saves-actions .action-btn:hover:not(:disabled) {
  border-color: var(--zz-line-strong, var(--line)); box-shadow: var(--zz-elev-card-hover); color: var(--chat-leaf, var(--accent)); transform: translateY(-1px);
}
}
.saves-page.page-pane .saves-actions .action-btn:disabled { opacity: .5; box-shadow: none; }
.saves-page .save-ops .mini-btn:active:not(:disabled),
.saves-page .saves-actions .action-btn:active:not(:disabled) { transform: translateY(1px); box-shadow: var(--zz-elev-recessed); }
@media (prefers-reduced-motion: reduce) {
  .saves-page .save-ops .mini-btn:active:not(:disabled),
  .saves-page .saves-actions .action-btn:active:not(:disabled) { transform: none; }
}
.saves-page.page-pane .saves-hint { color: var(--grey-6); }

.saves-stats {
  margin: 0; padding: var(--sp-2) var(--sp-3);
  border: 1px solid var(--grey-2); border-radius: 8px;
  background: var(--surface);
  font: var(--fs-12)/1.6 ui-sans-serif, system-ui, sans-serif;
  color: var(--accent); letter-spacing: .05em;
}

.save-row { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; font: var(--fs-14)/1.6 ui-sans-serif, system-ui, sans-serif; color: var(--grey-9); }
.save-label {
  flex: none; font-size: var(--fs-12); letter-spacing: .08em; color: var(--grey-6);
  border: 1px solid var(--grey-2); border-radius: 5px; padding: 0 var(--sp-1);
}
.save-id { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.save-id.missing { color: var(--grey-6); }
.save-id-sub { flex: none; font-size: var(--fs-12); color: var(--grey-7); }
.save-realm {
  border: 1px solid var(--grey-2); border-radius: 999px; padding: 0 var(--sp-2);
  font-size: var(--fs-12); color: var(--grey-7);
}
.save-realm.known { background: rgba(var(--hi-rgb), .45); }
.save-turns { margin-left: auto; flex: none; font-size: var(--fs-12); color: var(--grey-7); }


.save-meta {
  margin: 0; display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-3);
  font: var(--fs-12)/1.6 ui-sans-serif, system-ui, sans-serif; color: var(--grey-7);
}
.save-state { color: var(--grey-9); }
.save-ops { display: flex; flex-wrap: wrap; gap: var(--sp-3); }
.save-ops .mini-btn.danger { margin-left: var(--sp-2); }

.saves-actions { display: flex; flex-direction: column; gap: var(--sp-2); }
.saves-hint { margin: 0; font: var(--fs-12)/1.6 ui-sans-serif, system-ui, sans-serif; color: var(--grey-6); text-align: center; }

.import-preview {
  border: 1px solid var(--grey-2); border-radius: 10px;
  background: var(--surface); padding: var(--sp-3);
  display: flex; flex-direction: column; gap: var(--sp-2);
}
.import-warnings { margin: 0; padding-left: 1.2em; font: var(--fs-12)/1.7 var(--sans); color: var(--grey-7); }
.import-choice { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--sp-1); }
.import-choice legend { font: var(--fs-12)/1.7 var(--sans); color: var(--grey-9); padding: 0; margin-bottom: var(--sp-1); overflow-wrap: anywhere; }
.import-choice label { display: flex; align-items: flex-start; gap: var(--sp-2); min-height: 44px; padding: var(--sp-1) 0; font: var(--fs-14)/1.6 var(--sans); color: var(--grey-9); cursor: pointer; }
.import-choice input { margin-top: 4px; flex: none; }
.backup-list { display: flex; flex-direction: column; gap: var(--sp-1); }
.backup-list .save-meta { align-items: center; justify-content: space-between; }
}
</style>
