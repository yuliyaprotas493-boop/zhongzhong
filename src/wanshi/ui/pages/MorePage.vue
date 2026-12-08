<script setup lang="ts">
// 【更多页】照 Figma 06 · 更多 / Desktop 与 16 · 更多 / Mobile：页题＋题注，
// 五张卡片（存档／设置／导出／世界设定／关于）2 列网格，底部注块。
// 只收纳现有功能，不新增入口；设置抽屉是详情层，不动。
import { computed, ref, watch } from 'vue';
import { ChevronRight } from 'lucide-vue-next';
import { activeSlot, getSaves } from '../../core/storage';
import { downloadSlotExport } from '../../core/saveIo';
import { APP_VERSION } from '../../text/versionNotes';

const props = defineProps<{ active: boolean }>();

const emit = defineEmits<{
  (e: 'open-saves'): void;
  (e: 'open-settings', page?: 'root' | 'world'): void;
  (e: 'clear'): void;
  (e: 'notice', text: string): void;
}>();

interface Card {
  key: string;
  seal: string;
  title: string;
  desc: string;
  count?: string;
  run: () => void;
}

const usedSlots = ref(0);
const CN_NUM = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
function cnCount(n: number) { return CN_NUM[n] ?? String(n); }

function refreshCounts() {
  try {
    usedSlots.value = getSaves().slots.filter(slot => slot.state).length;
  } catch {
    usedSlots.value = 0;
  }
}
refreshCounts();
watch(() => props.active, open => { if (open) refreshCounts(); });

const saveDesc = computed(() => {
  const n = usedSlots.value;
  if (n === 0) return '尚无存档，可开新卷。';
  return `${cnCount(n)}卷存世，皆可续接。`;
});

function exportCurrent() {
  const slot = activeSlot();
  if (!slot) { emit('notice', '空存档无可导出'); return; }
  if (!downloadSlotExport(slot)) { emit('notice', '导出失败，请稍后重试'); return; }
  emit('notice', `已导出「${slot.name}」`);
}

const cards = computed<Card[]>(() => [
  { key: 'saves', seal: '档', title: '存档', desc: saveDesc.value, count: usedSlots.value ? `${usedSlots.value} 卷` : undefined, run: () => emit('open-saves') },
  { key: 'settings', seal: '设', title: '设置', desc: '纸墨、音效与接口。', run: () => emit('open-settings', 'root') },
  { key: 'export', seal: '出', title: '导出', desc: '带走这一世的故事。', run: exportCurrent },
  { key: 'world', seal: '世', title: '世界设定', desc: '山川、人物与规矩。', count: '暂未开放', run: () => emit('open-settings', 'world') },
  { key: 'about', seal: '卷', title: '关于', desc: `种种 · v${APP_VERSION}`, run: () => emit('open-settings', 'root') },
]);
</script>

<template>
  <div class="page-pane more-pane">
    <header class="mp-head">
      <h2 class="more-title">更多</h2>
      <p class="mp-sub">收拢行囊，也收拢此间记忆</p>
    </header>

    <div class="mp-grid">
      <button v-for="c in cards" :key="c.key" type="button" class="mp-card" @click="c.run()">
        <span class="mp-seal" aria-hidden="true"><span class="mp-seal-in">{{ c.seal }}</span></span>
        <span class="mp-copy">
          <span class="mp-name">{{ c.title }}</span>
          <span class="mp-desc">{{ c.desc }}</span>
        </span>
        <ChevronRight class="mp-arrow" aria-hidden="true" />
        <span v-if="c.count" class="mp-count">{{ c.count }}</span>
      </button>
    </div>

    <div class="mp-note">
      <p class="mp-note-title">此卷数据仅存于你的设备。</p>
      <p class="mp-note-desc">需要迁移时，请先导出备份。</p>
      <button type="button" class="mp-clear" @click="emit('clear')">清空当前存档</button>
    </div>
  </div>
</template>
