<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown, Gem } from './icons';
import type { ApiModel, ApiProfile } from '../core/storage';

const props = defineProps<{ profile: ApiProfile; entries?: { profile: ApiProfile; model: ApiModel }[] }>();
const emit = defineEmits<{ select: [model: string]; 'open-settings': [] }>();
// 预置接口（v1.3.45）：下拉里是两个预置接口各自的模型（点一个连接口一起切）；
// 自加接口还是只列当前接口自己的模型。
const models = computed(() => props.entries ? props.entries.map(entry => entry.model) : props.profile.models.filter(model => model.enabled));
const sheet = ref<HTMLDialogElement | null>(null);
const panel = ref<HTMLElement | null>(null);

// 底单进出（P0-3）：保留原生 dialog（Esc/焦点/top layer），进出都走 transition，
// 入场可被关闭打断、退场有过渡（allow-discrete 让 display/overlay 撑到动画播完）。
function openSheet() {
  const el = sheet.value;
  if (!el || el.open) return;
  try { el.showModal(); } catch { el.setAttribute('open', ''); }
}
function closeSheet() {
  const el = sheet.value;
  if (!el) return;
  if (el.open) el.close(); else el.removeAttribute('open');
}

function select(model: string) {
  closeSheet();
  emit('select', model);
}

function openSettings() {
  closeSheet();
  emit('open-settings');
}

// 下滑跟手：把手区 44px、touch-action none，面板 1:1 跟随、遮罩同步变淡；
// 松手按位移/速度决定关闭或弹回，弹回从当前位移接续 transition。
let drag: { id: number; y0: number; y: number; t: number; vy: number } | undefined;
function dragStart(event: PointerEvent) {
  if (!event.isPrimary || event.pointerType === 'mouse') return;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  drag = { id: event.pointerId, y0: event.clientY, y: event.clientY, t: event.timeStamp, vy: 0 };
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  panel.value?.classList.add('is-dragging');
  sheet.value?.classList.add('is-dragging');
}
function dragMove(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return;
  const dt = Math.max(1, event.timeStamp - drag.t);
  drag.vy = 0.7 * drag.vy + 0.3 * ((event.clientY - drag.y) / dt);
  drag.y = event.clientY;
  drag.t = event.timeStamp;
  const dy = Math.max(0, event.clientY - drag.y0);
  const height = panel.value?.offsetHeight || 1;
  if (panel.value) panel.value.style.transform = `translateY(${dy}px)`;
  if (sheet.value) sheet.value.style.backgroundColor = `rgba(var(--shade-rgb), ${0.32 * Math.max(0, 1 - dy / height)})`;
}
function dragEnd(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.id) return;
  const dy = Math.max(0, event.clientY - drag.y0);
  const height = panel.value?.offsetHeight || 1;
  const shouldClose = event.type !== 'pointercancel' && (dy > height * 0.3 || drag.vy > 0.5);
  drag = undefined;
  panel.value?.classList.remove('is-dragging');
  sheet.value?.classList.remove('is-dragging');
  if (shouldClose) closeSheet();
  // 下一帧清内联值：transition 已恢复，从当前位移处接续（弹回或滑出）。
  requestAnimationFrame(() => {
    if (panel.value) panel.value.style.transform = '';
    if (sheet.value) sheet.value.style.backgroundColor = '';
  });
}
</script>

<template>
  <button type="button" class="model-switch-chip" aria-haspopup="dialog"
    :aria-label="profile.model ? `切换模型，当前模型：${profile.model}` : '切换模型'"
    :title="profile.model || undefined" @click="openSheet">
    <span class="model-switch-face">
      <Gem :size="14" aria-hidden="true" />
      <span class="model-switch-name">{{ profile.model || '切换模型' }}</span>
      <ChevronDown :size="12" aria-hidden="true" />
    </span>
  </button>
  <dialog ref="sheet" class="model-switch-sheet" aria-label="切换模型" @click.self="closeSheet">
    <div ref="panel" class="model-switch-panel">
      <div class="model-switch-grip" aria-hidden="true"
        @pointerdown="dragStart" @pointermove="dragMove" @pointerup="dragEnd" @pointercancel="dragEnd"></div>
      <div class="model-switch-list">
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
@layer components {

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
  font-size: var(--t-cap);
  line-height: 1.2;
  cursor: pointer;
  transition: transform var(--dur-press) var(--ease-out);
}
.model-switch-chip:active { transform: translateY(1px); }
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
  transition: background-color 300ms var(--ease-out), display 450ms allow-discrete, overlay 450ms allow-discrete;
}
.model-switch-sheet:not([open]) { background: rgba(var(--shade-rgb), 0); }
.model-switch-sheet.is-dragging { transition: none; }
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
  box-shadow: var(--sh-4-up);
  transform: translateY(100%);
  transition: transform var(--dur-sheet) var(--spring-sheet);
}
.model-switch-sheet[open] .model-switch-panel { transform: translateY(0); }
.model-switch-panel.is-dragging { transition: none; will-change: transform; }
@starting-style {
  .model-switch-sheet[open] { background: rgba(var(--shade-rgb), 0); }
  .model-switch-sheet[open] .model-switch-panel { transform: translateY(100%); }
}
.model-switch-grip {
  flex: none;
  display: grid;
  place-items: center;
  height: 44px;
  touch-action: none;
  cursor: grab;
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
.model-switch-list button:active { background: var(--chat-pressed, var(--surface-2)); }
.model-switch-list button span { overflow-wrap: anywhere; }
.model-switch-list button:hover { background: var(--paper); }
@media (prefers-reduced-motion: reduce) {
  .model-switch-sheet, .model-switch-panel { transition: none; }
  .model-switch-chip, .model-switch-list button { transition: none; }
  .model-switch-chip:active, .model-switch-list button:active { transform: none; }
}

}
</style>
