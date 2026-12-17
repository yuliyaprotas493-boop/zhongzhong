<script setup lang="ts">
// 【存档页 P07-B03/B04】独立存档管理页：真实统计 / 卡片列表（B04 信息完善）/ 新建（防重）/ 载入 / 基础管理。
// 卡片信息经 core/saveCard.ts 防御式派生：角色名号 = character.道号/姓名（A02 固定键，A03 [角色] 块写入）；
// 境界 = cultivation.realm/realmTier（A03 [境] 块写入）；境界章上色复用 A 队列 resolveGrade（Tooltip.vue）；
// 修行时长无可靠来源（gameTime 扩展位未启用），以正文派生章数作进度摘要，不伪造时长。
// 分工：B05 接管确认弹层与 streaming 操作矩阵，B06 统一导入导出入口。
// 样式：复用全局 CSS 变量与既有类，新增样式 scoped（不触碰 A 队列领地 styles.css）。
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { activeSlot, captureTurnHead, flushSaves, getSaveWriteBlockReason, getSaves, replaceWorldConfirmed, purgeSlotColdSegments, saveState, type SaveSlot } from '../../core/storage';
import { commitPendingImport, createSlotSafe, downloadSlotExport, importBlockReason, preflightImportFile, removeSlotSafe, renameSlotSafe, restoreArchiveBackup, switchSlotSafe, type ImportSettingsChoice, type ImportWorldsChoice, type PendingImport } from '../../core/saveIo';
import { readSlotMeta, type SaveCardMeta } from '../../core/saveCard';
import { playSound } from '../../core/sound';
import { resolveGrade } from '../Tooltip.vue';
import { STAT_META } from '../../text/statsMeta';
import ConfirmDialog from '../ConfirmDialog.vue';
import { newGameState, type GameState } from '../../types';

const props = defineProps<{ streaming: boolean; state: GameState; embedded?: boolean }>();
const emit = defineEmits<{
  (e: 'back'): void;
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
void (async () => {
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

/* —— 顶部真实统计（本地派生，不造数据） ——
   响应性说明：storage 层对模块单例是原始对象直改（绕过 reactive 代理），派生 computed 不会自动重算，
   故以 listVersion 手动失效——页面自身每个操作后 bump，App 层换档（导入/开局/清空）经 props.state 引用变化 bump。 —— */
const listVersion = ref(0);
function bump() { listVersion.value++; }
watch(() => props.state, () => { listVersion.value++; });

const slotCount = computed(() => { listVersion.value; return saves.slots.length; });
const progressCount = computed(() => { listVersion.value; return saves.slots.filter(s => s.state && s.state.messages.length).length; });
const activeName = computed(() => { listVersion.value; return activeSlot()?.name || '—'; });

/* —— 卡片元数据（B04）：防御式派生，缺失字段 null → 界面「未记录」 —— */
const metas = computed(() => {
  listVersion.value;
  return saves.slots.map(s => readSlotMeta(s, saves.activeId));
});

const filterText = ref('')
const visibleSaves = computed(() => {
  const term = filterText.value.trim().toLowerCase()
  return !term ? metas.value : metas.value.filter(m =>
    [m.name,m.daoName,m.charName,m.genreLabel,m.realm].join(' ').toLowerCase().includes(term))
})
function fmtTime(iso: string) {
  try { const d = new Date(iso); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); } catch { return ''; }
}
function idLabel(m: SaveCardMeta) { return m.daoName ? '道号' : m.charName ? '姓名' : '名号'; }
function idValue(m: SaveCardMeta) { return m.daoName ?? m.charName ?? ''; }
function hasId(m: SaveCardMeta) { return !!(m.daoName || m.charName); }
function realmFull(m: SaveCardMeta) { return m.realm ? m.realm + (m.realmTier ? '·' + m.realmTier : '') : ''; }
function realmKnown(m: SaveCardMeta) { return !!resolveGrade(realmFull(m)); }
function realmColor(m: SaveCardMeta) { return (resolveGrade(realmFull(m)) as { color?: string } | null)?.color || ''; }
function statChips(m: SaveCardMeta) {
  if (!m.statsSnapshot) return [];
  return Object.entries(STAT_META)
    .filter(([k]) => typeof m.statsSnapshot?.[k] === 'number')
    .map(([k, [label, color]]) => ({ key: k, label: label.charAt(0), full: label, color, value: m.statsSnapshot![k] }));
}

/* —— 载入 / 继续：切换前先 flush 当前进度（数据安全），切换失败保留原状；随后走 App 统一载入流程 —— */
const loadingSlotId = ref<string | null>(null);
async function load(slot: SaveSlot) {
  if (loadingSlotId.value || deleting.value || importing.value || pendingImport.value || props.streaming) { emit('notice', '当前操作尚未结束，暂不能切换存档'); return; }
  if (slot.id === saves.activeId) return;
  loadingSlotId.value = slot.id;
  try {
  const sw = await switchSlotSafe(props.state, slot);
  bump();
  if (!sw.ok) { reportFailure(sw.error || '切换失败，停留在原存档'); return; }
  emit('load', true);
  emit('notice', `已切换到「${slot.name}」`);
  } finally { loadingSlotId.value = null; }
}

/* —— 新建存档槽：防重复点击 + 持久化检查（失败回滚）；建槽即切当前槽（既有接口语义），随后载入空档回山门开局。
   流式生成中禁止新建（新建会切换 activeId，B01-Q3/P1-1 已定性）。 —— */
function createSlot() {
  if (creating.value || deleting.value || importing.value || pendingImport.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能新建存档'); return; }
  creating.value = true;
  void (async () => {
    try {
      const created = await createSlotSafe('存档' + (saves.slots.length + 1));
      bump();
      if (!created.ok || !created.slot) { reportFailure(created.error || '新建存档失败'); return; }
      emit('load', false);
      emit('notice', `新存档槽「${created.slot.name}」已创建，点「开始新的人生」开局`);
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
  emit('notice', '已导出分享卷：不含世界种子和接口，对方导入后能续玩，也能看到这一卷的全部剧情');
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
      emit('notice', '存档已清空，可点「开始新的人生」重新开局');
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
  <div :class="props.embedded ? 'saves-page saves-embedded' : 'page-pane saves-page'">
    <header class="saves-head">
      <div class="saves-head-main">
        <p class="saves-sub">进度自动保存在此浏览器。</p>
      </div>
    </header>

    <p class="saves-stats" role="status">共 {{ slotCount }} 段存档 · 有进度 {{ progressCount }} 段 · 当前「{{ activeName }}」</p>
    <p v-if="recoveryNote" class="saves-stats" role="status">{{ recoveryNote }}</p>
    <div v-if="verifiedBackups.length" class="backup-list" aria-label="迁移前备份">
      <p v-for="b in verifiedBackups" :key="b.slotId" class="save-meta">
        <span>迁移前备份「{{ b.name }}」{{ b.createdAt ? ' · ' + fmtTime(b.createdAt) : '' }} · 已通过校验</span>
        <button type="button" class="u-btn u-btn-secondary" :disabled="!!restoringBackupId || importing || deleting || !!pendingImport" @click="restoreBackup(b)"><span>{{ restoringBackupId === b.slotId ? '恢复中…' : '恢复为新槽' }}</span></button>
      </p>
    </div>

    <div v-if="!saves.slots.length" class="saves-empty">
      
      <p>本机还没有存档。<br>新建或导入存档即可开始。</p>
      <button type="button" class="action-btn" :disabled="creating" @click="createSlot"><span>新建存档</span></button>
    </div>

    <div v-else class="saves-list">
      <input v-if="metas.length > 5 || filterText" class="save-search" type="search" v-model="filterText" placeholder="搜索存档、姓名或题材" aria-label="搜索存档">
      <p v-if="!visibleSaves.length" role="status">没有匹配的存档</p>
      <article v-for="(m, index) in visibleSaves" :key="m.id" class="save-card" :class="{ current: m.active }" :style="{ '--i': Math.min(index, 8) }">
        <div class="save-card-head">
          <input
            v-if="renamingId === m.id" :ref="setRenameEl" class="form-input save-rename" type="text" :value="m.name"
            aria-label="存档名称" maxlength="24"
            @blur="commitRename(saves.slots.find(s => s.id === m.id)!, $event)"
            @keydown.enter.prevent="($event.target as HTMLInputElement).blur()"
            @keydown.esc.prevent="cancelRename()"
          />
          <template v-else>
            <span class="save-name">{{ m.name }}</span>
            <span v-if="m.active" class="badge-now">当前</span>
          </template>
        </div>

        <template v-if="!m.empty">
          <div v-if="hasId(m)" class="save-row save-person" :aria-label="idLabel(m)">
            <span class="save-id">{{ idValue(m) }}</span>
            <span v-if="m.daoName && m.charName && m.daoName !== m.charName" class="save-id-sub">本名 {{ m.charName }}</span>
          </div>
          <div class="save-row">
            <span class="save-id">{{ m.genreLabel }}</span>
            <span
              v-if="m.realm" class="save-realm" :class="{ known: realmKnown(m) }"
              :style="realmKnown(m) ? { color: realmColor(m), borderColor: realmColor(m) } : undefined"
            >{{ realmFull(m) }}</span>
            <span class="save-turns">{{ m.chapterCount }} 章</span>
          </div>
          <p class="save-meta">
            <span class="save-state">{{ m.statusLabel }}</span>
            <span>{{ fmtTime(m.savedAt) }}</span>
          </p>
        </template>
        <p v-else class="save-meta">
          <span class="save-state">空存档</span>
          <span>{{ fmtTime(m.savedAt) }}</span>
        </p>

        <div class="save-controls">
          <button type="button" class="u-btn u-btn-secondary" v-if="!m.active" @click="load(saves.slots.find(s => s.id === m.id)!)"><span>载入存档</span></button>
          <details class="save-manage">
            <summary :aria-label="'管理' + m.name">管理</summary>
            <div v-if="!m.empty && statChips(m).length" class="save-stats">
              <span v-for="c in statChips(m)" :key="c.key" class="save-stat" :style="{ '--c': c.color }" :title="c.full">
                <i class="save-stat-dot" aria-hidden="true"></i>{{ c.label }} {{ c.value }}
              </span>
            </div>
            <div class="save-ops">
              <button type="button" class="u-btn u-btn-secondary" @click="startRename(saves.slots.find(s => s.id === m.id)!)"><span>改名</span></button>
              <button type="button" class="u-btn u-btn-secondary" :disabled="m.empty" @click="exportSlot(saves.slots.find(s => s.id === m.id)!)"><span>备份导出</span></button>
              <button type="button" class="u-btn u-btn-secondary" :disabled="m.empty" @click="shareSlot(saves.slots.find(s => s.id === m.id)!)"><span>分享这一卷</span></button>
              <button type="button" class="u-btn u-btn-danger" @click="askDelete(saves.slots.find(s => s.id === m.id)!)"><span>删除</span></button>
            </div>
          </details>
        </div>
      </article>
    </div>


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
      <button type="button" class="action-btn" :disabled="creating" @click="createSlot"><span>新建存档</span></button>
      <button type="button" class="action-btn" :disabled="importing || !!pendingImport" @click="pickImport"><span>导入存档</span></button>
      <input ref="importInputEl" class="file-hidden" type="file" accept="application/json,.json" @change="onImportFile" />
      <p class="saves-hint">导入时会新建存档，已有内容会保留。</p>
    </div>

    <Teleport to="body">
      <ConfirmDialog
        :open="confirmDlg.open" :title="confirmDlg.title" :body="confirmDlg.body"
        danger confirm-text="删除"
        @confirm="onConfirmDialog"
        @cancel="confirmDlg.open = false"
      />
    </Teleport>
  </div>
</template>

<style scoped>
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
  min-height: 44px; padding: 0 var(--sp-3); border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--line) 80%, transparent);
  background: transparent; font: var(--fs-12)/1 var(--sans); letter-spacing: .06em; color: var(--grey-7);
  transition: border-color var(--dur-press) var(--ease-out), color var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out);
}
.saves-page.page-pane .save-ops .mini-btn:hover:not(:disabled) { border-color: rgba(var(--accent-rgb), .5); color: var(--accent); }
.saves-page.page-pane .save-ops .mini-btn.danger:hover:not(:disabled) { border-color: rgba(var(--accent-rgb), .7); color: var(--accent); }
.saves-page.page-pane .save-ops .mini-btn:disabled { opacity: .45; }
.saves-page.page-pane .saves-actions { margin-top: var(--sp-1); }
.saves-page.page-pane .saves-actions .action-btn {
  display: flex; align-items: center; justify-content: center;
  min-height: 44px; padding: 0 var(--sp-3); border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent);
  background: var(--folio-card, var(--surface));
  font: var(--fs-14)/1 var(--sans); letter-spacing: .06em; color: var(--grey-9);
  transition: border-color 220ms var(--ease-out), color 220ms var(--ease-out), transform var(--dur-press) var(--ease-out);
}
@media (hover:hover) and (pointer:fine){
.saves-page.page-pane .saves-actions .action-btn:hover:not(:disabled) {
  border-color: rgba(var(--accent-rgb), .5); color: var(--accent); transform: translateY(-1px);
}
}
.saves-page.page-pane .saves-actions .action-btn:disabled { opacity: .5; }
/* 按压：统一缩到 0.97（嵌入版的 .mini-btn / .action-btn 在此补 transform，整页版的 transition 见上） */
.saves-page .save-ops .mini-btn { transition: border-color var(--dur-press) var(--ease-out), color var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out); }
.saves-page .saves-actions .action-btn { transition: border-color 220ms var(--ease-out), color 220ms var(--ease-out), transform var(--dur-press) var(--ease-out); }
.saves-page .save-ops .mini-btn:active:not(:disabled),
.saves-page .saves-actions .action-btn:active:not(:disabled) { transform: scale(.97); }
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

.saves-list { display: flex; flex-direction: column; gap: var(--sp-2); }
.save-card {
  border: 1px solid var(--grey-2); border-radius: 10px;
  background: var(--surface);
  padding: var(--sp-3) var(--sp-3);
  display: flex; flex-direction: column; gap: var(--sp-2);
}

.save-card-head { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
.save-name { font-size: var(--fs-14); color: var(--grey-9); letter-spacing: .04em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.save-rename { max-width: 220px; }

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

.save-stats { display: flex; flex-wrap: wrap; gap: var(--sp-1) var(--sp-2); }
.save-stat { display: inline-flex; align-items: center; gap: var(--sp-1); font: var(--fs-12) ui-sans-serif, system-ui, sans-serif; color: var(--grey-7); }
.save-stat-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--c); display: inline-block; }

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
.saves-empty {
  border: 1px dashed var(--line); border-radius: 10px;
  padding: var(--sp-6) var(--sp-4); text-align: center;
  display: flex; flex-direction: column; align-items: center; gap: var(--sp-2);
}
.saves-empty p { margin: 0; font: var(--fs-14)/1.9 ui-sans-serif, system-ui, sans-serif; color: var(--grey-7); }
.saves-empty-mark { font-size: var(--fs-20); opacity: .6; }

@media (max-width: 380px) {
  .save-rename { max-width: 100%; width: 100%; }
}

}
</style>
