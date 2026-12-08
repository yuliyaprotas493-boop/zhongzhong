<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown, Gem } from 'lucide-vue-next';
import type { ApiModel, ApiProfile } from '../core/storage';

const props = defineProps<{ profile: ApiProfile; entries?: { profile: ApiProfile; model: ApiModel }[] }>();
const emit = defineEmits<{ select: [model: string]; 'open-settings': [] }>();
// 预置接口（v1.3.45）：下拉里是两个预置接口各自的模型（点一个连接口一起切）；
// 自加接口还是只列当前接口自己的模型。
const models = computed(() => props.entries ? props.entries.map(entry => entry.model) : props.profile.models.filter(model => model.enabled));
const sheet = ref<HTMLDialogElement | null>(null);
const modelList = ref<HTMLElement | null>(null);
let swipeStart: { x: number; y: number } | undefined;

function closeSheet() {
  swipeStart = undefined;
  sheet.value?.close();
}

function select(model: string) {
  closeSheet();
  emit('select', model);
}

function openSettings() {
  closeSheet();
  emit('open-settings');
}

function startSwipe(event: TouchEvent) {
  swipeStart = undefined;
  const touch = event.touches[0];
  if (event.touches.length !== 1 || !touch) return;
  if (modelList.value?.contains(event.target as Node) && modelList.value.scrollTop > 0) return;
  swipeStart = { x: touch.clientX, y: touch.clientY };
}

function endSwipe(event: TouchEvent) {
  const start = swipeStart;
  swipeStart = undefined;
  const touch = event.changedTouches[0];
  if (!start || !touch) return;
  const distance = touch.clientY - start.y;
  if (distance < 64 || distance <= Math.abs(touch.clientX - start.x)) return;
  if (event.cancelable) event.preventDefault();
  closeSheet();
}
</script>

<template>
  <button type="button" class="model-switch-chip" aria-haspopup="dialog"
    :aria-label="profile.model ? `切换模型，当前模型：${profile.model}` : '切换模型'"
    :title="profile.model || undefined" @click="sheet?.showModal()">
    <span class="model-switch-face">
      <Gem :size="14" aria-hidden="true" />
      <span class="model-switch-name">{{ profile.model || '切换模型' }}</span>
      <ChevronDown :size="12" aria-hidden="true" />
    </span>
  </button>
  <dialog ref="sheet" class="model-switch-sheet" aria-label="切换模型" @click.self="closeSheet">
    <div class="model-switch-panel" @touchstart.passive="startSwipe" @touchend="endSwipe" @touchcancel="swipeStart = undefined">
      <div class="model-switch-grip" aria-hidden="true"></div>
      <div ref="modelList" class="model-switch-list">
        <button v-for="model in models" :key="model.id" type="button"
          :aria-current="model.id === profile.model ? 'true' : undefined" @click="select(model.id)">
          <span>{{ model.id }}</span>
          <Check v-if="model.id === profile.model" :size="16" aria-hidden="true" />
        </button>
        <button v-if="!models.length" type="button" @click="openSettings">去设置里添加模型</button>
      </div>
    </div>
  </dialog>
</template>

<style scoped>
.model-switch-chip {
  position: absolute;
  z-index: 3;
  top: calc(var(--safe-top) + 2px);
  left: 16px;
  display: flex;
  align-items: center;
  min-height: 44px;
  min-width: 44px;
  max-width: min(240px, calc(100% - 32px));
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: none;
  color: var(--ink);
  font: inherit;
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
  transition: transform var(--dur-press) var(--ease-out);
}
.model-switch-chip:active { transform: scale(.97); }
.model-switch-face {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  height: 32px;
  padding-inline: 10px;
  border: 1px solid var(--line);
  border-radius: inherit;
  background: var(--folio-field, var(--surface));
}
.model-switch-face svg, .model-switch-list svg { flex: none; color: var(--accent); }
.model-switch-name { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.model-switch-chip:is(:hover, :focus-visible) .model-switch-face { border-color: var(--accent); }
.model-switch-chip:focus-visible, .model-switch-list button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.model-switch-sheet {
  position: fixed;
  inset: 0;
  width: 100%;
  height: 100%;
  max-width: none;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: rgba(var(--shade-rgb), .32);
  color: var(--ink);
}
.model-switch-sheet::backdrop { background: none; }
.model-switch-sheet[open] { display: flex; align-items: flex-end; justify-content: center; }
.model-switch-panel {
  display: flex;
  flex-direction: column;
  width: min(100%, 520px);
  max-height: min(75%, calc(100% - var(--safe-top)));
  padding: 0 12px var(--safe-bottom);
  border: 1px solid var(--line);
  border-bottom: 0;
  border-radius: 14px 14px 0 0;
  background: var(--folio-field, var(--surface));
  box-shadow: 0 -6px 24px rgba(var(--shade-rgb), .16);
  animation: model-switch-rise var(--dur-pop) var(--ease-out) both;
}
.model-switch-grip {
  flex: none;
  display: grid;
  place-items: center;
  height: 24px;
  touch-action: none;
}
.model-switch-grip::before {
  content: '';
  width: 32px;
  height: 4px;
  border-radius: 999px;
  background: var(--muted);
}
.model-switch-list { min-height: 0; overflow-y: auto; overscroll-behavior: contain; }
.model-switch-list button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  width: 100%;
  min-height: 44px;
  padding: 8px 10px;
  border: 0;
  border-top: 1px solid var(--line);
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: transform var(--dur-press) var(--ease-out);
}
.model-switch-list button:active { transform: scale(.97); }
.model-switch-list button span { overflow-wrap: anywhere; }
.model-switch-list button:hover { background: var(--paper); }
:global(.theme-liquid .model-switch-face), :global(.theme-liquid .model-switch-panel) {
  background: var(--glass-panel-surface);
  -webkit-backdrop-filter: var(--glass-panel-blur);
  backdrop-filter: var(--glass-panel-blur);
}
@keyframes model-switch-rise {
  from { opacity: 0; transform: translateY(8px) scale(.95); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
@media (prefers-reduced-motion: reduce) {
  .model-switch-panel { animation: none; }
  .model-switch-chip, .model-switch-list button { transition: none; }
  .model-switch-chip:active, .model-switch-list button:active { transform: none; }
}
</style>
