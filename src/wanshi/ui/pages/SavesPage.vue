<script setup lang="ts">
// 【存档页 P07-B03/B04】独立存档管理页：真实统计 / 卡片列表（B04 信息完善）/ 新建（防重）/ 载入 / 基础管理。
// 卡片信息经 core/saveCard.ts 防御式派生：角色名号 = character.道号/姓名（A02 固定键，A03 [角色] 块写入）；
// 境界 = cultivation.realm/realmTier（A03 [境] 块写入）；境界章上色复用 A 队列 resolveGrade（Tooltip.vue）；
// 修行时长无可靠来源（gameTime 扩展位未启用），以正文派生章数作进度摘要，不伪造时长。
// 分工：B05 接管确认弹层与 streaming 操作矩阵，B06 统一导入导出入口。
// 样式：复用全局 CSS 变量与既有类，新增样式 scoped（不触碰 A 队列领地 styles.css）。
import { computed, nextTick, reactive, ref, watch } from 'vue';
import { activeSlot, flushSaves, getSaves, persistSaves, type SaveSlot } from '../../core/storage';
import { createSlotSafe, downloadSlotExport, importSaveFile, removeSlotSafe, renameSlotSafe, switchSlotSafe } from '../../core/saveIo';
import { readSlotMeta, type SaveCardMeta } from '../../core/saveCard';
import { playSound } from '../../core/sound';
import { resolveGrade } from '../Tooltip.vue';
import { STAT_META } from '../../text/statsMeta';
import ConfirmDialog from '../ConfirmDialog.vue';
import type { GameState } from '../../types';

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
async function load(slot: SaveSlot) {
  if (props.streaming) { emit('notice', '生成中，暂不能切换存档'); return; }
  if (slot.id === saves.activeId) return;
  const sw = await switchSlotSafe(props.state, slot);
  bump();
  if (!sw.ok) { reportFailure(sw.error || '切换失败，停留在原存档'); return; }
  emit('load', true);
  emit('notice', `已切换到「${slot.name}」`);
}

/* —— 新建存档槽：防重复点击 + 持久化检查（失败回滚）；建槽即切当前槽（既有接口语义），随后载入空档回山门开局。
   流式生成中禁止新建（新建会切换 activeId，B01-Q3/P1-1 已定性）。 —— */
function createSlot() {
  if (creating.value) return;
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
  renamingId.value = slot.id;
  nextTick(() => { renameEl.value?.focus(); renameEl.value?.select(); });
}
async function commitRename(slot: SaveSlot, ev: Event) {
  if (renamingId.value !== slot.id) return;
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
function exportSlot(slot: SaveSlot) {
  if (!slot.state) { emit('notice', '空存档无可导出'); return; }
  if (!downloadSlotExport(slot)) { emit('notice', '导出失败，请稍后重试'); return; }
  emit('notice', `已导出「${slot.name}」`);
}

/* —— 导入（B06 统一入口，唯一导入入口在存档页内）：saveIo.importSaveFile（校验→建新槽→回填）；
   防重复提交；失败不影响现有存档；成功载入导入槽 —— */
const importing = ref(false);
const importInputEl = ref<HTMLInputElement | null>(null);
function pickImport() {
  if (importing.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能导入存档'); return; }
  importInputEl.value?.click();
}
async function onImportFile(ev: Event) {
  const inp = ev.target as HTMLInputElement;
  const file = inp.files?.[0];
  inp.value = '';
  if (!file || importing.value) return;
  if (props.streaming) { emit('notice', '生成中，暂不能导入存档'); return; }
  importing.value = true;
  try {
    emit('notice', `正在校验「${file.name}」（${Math.max(1, Math.round(file.size / 1024))} KB）…`);
    const out = await importSaveFile(file);
    bump();
    if (!out.ok) { reportFailure(out.error || '导入失败，当前存档未受影响'); return; }
    emit('load', true);
    const s = out.summary;
    const brief = s && (s.daoName || s.charName || s.realm) ? `（${s.daoName || s.charName || '名号未记录'}${s.realm ? ' · ' + s.realm : ''}）` : '';
    emit('notice', `已导入「${file.name}」到新槽「${out.slotName}」${brief}`);
  } finally {
    importing.value = false;
  }
}

/* —— 删除：应用内 ConfirmDialog 二次确认（B05，替代原生 confirm）；
   单槽＝清空语义（保留槽位带回滚）；多槽＝摘除（removeSlotSafe 含持久化检查与回滚）；
   当前槽与最后一个槽在弹层文案中额外明示后果 —— */
const confirmDlg = reactive({ open: false, title: '', body: '', action: null as null | (() => void) });
function askDelete(slot: SaveSlot) {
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
  if (isLast) {
    const prev = slot.state;
    slot.state = null;
    bump();
    // 写盘落袋才算清空成功：IDB 后端 persistSaves 只排队，flush 等它真正写进去。
    const scheduled = persistSaves();
    if (!scheduled || !(await flushSaves())) { slot.state = prev; bump(); reportFailure('清空未能保存，请稍后重试'); return; }
    if (saves.activeId === slot.id) emit('load', false);
    emit('notice', '存档已清空，可点「开始新的人生」重新开局');
    return;
  }
  const wasActive = slot.id === saves.activeId;
  const r = await removeSlotSafe(slot);
  bump();
  if (!r.ok) { reportFailure(r.error || '删除失败，存档已恢复'); return; }
  if (wasActive) emit('load', false);
  emit('notice', '存档已删除');
}
</script>

<template>
  <div :class="props.embedded ? 'saves-page saves-embedded' : 'page-pane saves-page'">
    <header class="saves-head">
      <div class="saves-head-main">
        <p class="saves-sub">多段人生存于本机浏览器，游戏进度自动存入当前槽。</p>
      </div>
    </header>

    <p class="saves-stats" role="status">共 {{ slotCount }} 段存档 · 有进度 {{ progressCount }} 段 · 当前「{{ activeName }}」</p>

    <div v-if="!saves.slots.length" class="saves-empty">
      <span class="saves-empty-mark" aria-hidden="true">☯</span>
      <p>本机还没有存档。<br>建一个存档槽，开始第一段人生。</p>
      <button type="button" class="action-btn" :disabled="creating" @click="createSlot"><span>新建存档</span></button>
    </div>

    <div v-else class="saves-list">
      <article v-for="(m, index) in metas" :key="m.id" class="save-card" :class="{ current: m.active }" :style="{ '--i': Math.min(index, 8) }">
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
          <div class="save-row">
            <span class="save-label">{{ idLabel(m) }}</span>
            <span class="save-id" :class="{ missing: !hasId(m) }">{{ hasId(m) ? idValue(m) : '未记录' }}</span>
            <span v-if="m.daoName && m.charName && m.daoName !== m.charName" class="save-id-sub">本名 {{ m.charName }}</span>
          </div>
          <div class="save-row">
            <span class="save-label">题材</span>
            <span class="save-id">{{ m.genreLabel }}</span>
            <span
              v-if="m.realm" class="save-realm" :class="{ known: realmKnown(m) }"
              :style="realmKnown(m) ? { color: realmColor(m), borderColor: realmColor(m) } : undefined"
            >{{ realmFull(m) }}</span>
            <span class="save-turns">{{ m.chapterCount }} 章</span>
          </div>
          <div v-if="statChips(m).length" class="save-stats">
            <span v-for="c in statChips(m)" :key="c.key" class="save-stat" :style="{ '--c': c.color }" :title="c.full">
              <i class="save-stat-dot" aria-hidden="true"></i>{{ c.label }} {{ c.value }}
            </span>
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

        <div class="save-ops">
          <button type="button" class="mini-btn" :disabled="m.active" @click="load(saves.slots.find(s => s.id === m.id)!)"><span>{{ m.active ? '当前卷' : '续接此卷' }}</span></button>
          <button type="button" class="mini-btn" @click="startRename(saves.slots.find(s => s.id === m.id)!)"><span>改名</span></button>
          <button type="button" class="mini-btn" :disabled="m.empty" @click="exportSlot(saves.slots.find(s => s.id === m.id)!)"><span>导出</span></button>
          <button type="button" class="mini-btn danger" @click="askDelete(saves.slots.find(s => s.id === m.id)!)"><span>删除</span></button>
        </div>
      </article>
    </div>

    <div class="saves-actions">
      <button type="button" class="action-btn" :disabled="creating" @click="createSlot"><span>＋ 另起一段人生</span></button>
      <button type="button" class="action-btn" :disabled="importing" @click="pickImport"><span>导入卷宗</span></button>
      <input ref="importInputEl" class="file-hidden" type="file" accept="application/json,.json" @change="onImportFile" />
      <p class="saves-hint">导入会创建新槽位，不覆盖现有存档；导出为指定槽位的完整数据。</p>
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
.saves-page.page-pane .save-card {
  border-color: color-mix(in srgb, var(--line) 78%, transparent);
  background: var(--folio-card, var(--surface));
  border-radius: var(--folio-radius, 10px);
}
.saves-page.page-pane .save-card.current {
  border-color: rgba(var(--accent-rgb), .72);
  box-shadow: inset 0 0 0 1px rgba(var(--accent-rgb), .22);
}
.saves-page.page-pane .save-card { padding: var(--sp-3) var(--sp-4); gap: var(--sp-2); }
.saves-page.page-pane .save-name { font: 400 var(--fs-16)/1.4 var(--serif); letter-spacing: .08em; }
.saves-page.page-pane .badge-now {
  border: 1px solid rgba(var(--accent-rgb), .5); border-radius: 3px; padding: 0 var(--sp-1);
  font: var(--fs-12)/1.6 var(--sans); letter-spacing: .1em; color: var(--accent); background: transparent;
}
.saves-page.page-pane .save-label {
  border: 0; padding: 0; font: var(--fs-12)/1.6 var(--sans); letter-spacing: .16em; color: var(--grey-6);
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
  transition: border-color var(--dur-pop) var(--ease-out), color var(--dur-pop) var(--ease-out), transform var(--dur-press) var(--ease-out);
}
.saves-page.page-pane .saves-actions .action-btn:hover:not(:disabled) {
  border-color: rgba(var(--accent-rgb), .5); color: var(--accent); transform: translateY(-1px);
}
.saves-page.page-pane .saves-actions .action-btn:disabled { opacity: .5; }
/* 按压：统一缩到 0.97（嵌入版的 .mini-btn / .action-btn 在此补 transform，整页版的 transition 见上） */
.saves-page .save-ops .mini-btn { transition: border-color var(--dur-press) var(--ease-out), color var(--dur-press) var(--ease-out), transform var(--dur-press) var(--ease-out); }
.saves-page .saves-actions .action-btn { transition: border-color var(--dur-pop) var(--ease-out), color var(--dur-pop) var(--ease-out), transform var(--dur-press) var(--ease-out); }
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
.save-card.current { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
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
</style>
