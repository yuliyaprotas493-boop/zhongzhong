<script setup lang="ts">
// 【更多页】照 Figma 06 · 更多 / Desktop 与 16 · 更多 / Mobile：页题＋题注，
// 五张卡片（存档／设置／导出／世界设定／关于）2 列网格，底部注块。
// 只收纳现有功能，不新增入口；设置抽屉是详情层，不动。
import { computed, ref, watch } from 'vue';
import '../theme/pages/more.css';
import '../theme/pb-r14.css';
import { Archive, Settings, Download, Globe, Info } from '../icons';
import { activeSlot, getSaves } from '../../core/storage';
import { downloadSlotExport } from '../../core/saveIo';
import { APP_VERSION } from '../../text/appVersion';

const props = defineProps<{ active: boolean }>();

const emit = defineEmits<{
  (e: 'open-saves'): void;
  (e: 'open-settings', page?: 'root' | 'world' | 'about'): void;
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

function refreshCounts() {
  try {
    usedSlots.value = getSaves().slots.filter(slot => slot.state).length;
  } catch {
    usedSlots.value = 0;
  }
}
refreshCounts();
watch(() => props.active, open => { if (open) refreshCounts(); });

async function exportCurrent() {
  const slot = activeSlot();
  if (!slot) { emit('notice', '空存档无可导出'); return; }
  const r = await downloadSlotExport(slot);
  if (!r.ok) { emit('notice', r.error ?? '导出失败，请稍后重试'); return; }
  emit('notice', `已导出「${slot.name}」`);
}

const cards = computed<Card[]>(() => [
  { key: 'saves', seal: '档', title: '存档', desc: '', count: usedSlots.value ? `${usedSlots.value} 个` : '', run: () => emit('open-saves') },
  { key: 'settings', seal: '设', title: '设置', desc: '', run: () => emit('open-settings', 'root') },
  { key: 'export', seal: '出', title: '导出', desc: '', run: exportCurrent },
  { key: 'about', seal: '卷', title: '关于', desc: '', count: `v${APP_VERSION}`, run: () => emit('open-settings', 'about') },
]);
</script>

<template>
  <div class="page-pane more-pane">
    <h2 class="more-heading">更多</h2>
    <div class="mp-list pb-more-matrix">
      <button v-for="c in cards" :key="c.key" type="button" class="mp-row" :data-kind="c.key" @click="c.run()">
        <span class="pb-more-glyph"><component :is="c.key === 'saves' ? Archive : c.key === 'settings' ? Settings : c.key === 'export' ? Download : c.key === 'world' ? Globe : Info" class="pb-more-icon" aria-hidden="true"/></span><span class="pb-more-copy"><span class="mp-row-label">{{ c.title }}</span>
        <span v-if="c.count" class="mp-row-value">{{ c.count }}</span>
</span>
      </button>
    </div>

    <div class="mp-note pb-more-note">
      <p class="mp-note-text">存档保存在本机，换设备前请先导出。</p>
      <button type="button" class="mp-clear" @click="emit('clear')">清空当前存档</button>
    </div>
  </div>
</template>
