<script setup lang="ts">
import { Check, RotateCcw, MoveHorizontal } from '../../ui/icons';
import { computed, nextTick, onBeforeUnmount, ref } from 'vue';

defineProps<{label: string; description: string}>();
// Reader preference, not model, form or save state. One live group owns its
// width; using a percentage lets its parent shrink without horizontal spill.
const shell = ref<HTMLDivElement>();
const toggle = ref<HTMLButtonElement>();
const grip = ref<HTMLDivElement>();
const editing = ref(false);
const percent = ref<number>();
const min = ref(40);
const width = computed(() => Math.min(100, Math.max(min.value, percent.value ?? 100)));
const before = ref<number>();
let watchSize: ResizeObserver | undefined;
let drag: {pointer: number; x: number; w: number; percent?:number; start:number} | undefined;
function constrain(v: number) { percent.value = Math.round(Math.min(100, Math.max(min.value, v))); }
function edit() {
  if (!shell.value) return;
  before.value = percent.value;
  const read = () => {
    const lane = shell.value!;
    const lower = 8 * parseFloat(getComputedStyle(lane).fontSize);
    min.value = Math.min(100, Math.max(40, Math.ceil(lower / Math.max(1, lane.clientWidth) * 100)));
  };
  read();
  if (typeof ResizeObserver === 'function') {
    watchSize = new ResizeObserver(read);
    watchSize.observe(shell.value);
  }
  editing.value = true;
  nextTick(() => grip.value?.focus({preventScroll:true}));
}
function release(cancel=false) {
  const d = drag;
  drag = undefined;
  if (!d) return;
  if (cancel) percent.value = d.percent;
  if (grip.value?.hasPointerCapture(d.pointer)) grip.value.releasePointerCapture(d.pointer);
}
function finish(revert=false) {
  release();
  watchSize?.disconnect();
  editing.value = false;
  if (revert) percent.value = before.value;
  nextTick(() => toggle.value?.focus({preventScroll:true}));
}
function start(e: PointerEvent) {
  if (e.button !== 0 || !e.isPrimary || drag || !shell.value || !grip.value) return;
  grip.value.setPointerCapture(e.pointerId);
  drag = {pointer:e.pointerId, x:e.clientX, w:shell.value.clientWidth, percent:percent.value, start:width.value};
}
function move(e: PointerEvent) {
  if (!drag || drag.pointer !== e.pointerId || !drag.w) return;
  // The column is centred; its two edges move symmetrically.
  constrain(drag.start + (e.clientX - drag.x) * 200 / drag.w);
}
function arrow(e: KeyboardEvent) {
  const step = e.shiftKey ? 10 : 2;
  const next: Record<string,number> = {
    ArrowLeft:width.value-step, ArrowRight:width.value+step,
    ArrowDown:width.value-step, ArrowUp:width.value+step,
    Home:min.value, End:100, PageDown:width.value-10, PageUp:width.value+10
  };
  if (!Object.hasOwn(next, e.key)) return;
  e.preventDefault();
  constrain(next[e.key]!);
}
onBeforeUnmount(() => { watchSize?.disconnect(); release(); });
</script>
<template>
  <figcaption class="g-media-copy" @keydown.esc="editing && (finish(true), $event.stopPropagation(), $event.preventDefault())">
    <div class="media-line">
      <div>{{ label }}</div>
      <div v-if="editing" class="measure-actions">
        <button type="button" title="恢复自动" aria-label="恢复自动" @click="percent = undefined; finish()"><RotateCcw :size="17" aria-hidden="true"/></button>
        <span>{{ width }}%</span>
        <button type="button" title="完成" aria-label="完成" @click="finish()"><Check :size="19" aria-hidden="true"/></button>
      </div>
      <button type="button" v-else ref="toggle" class="measure-toggle" :aria-label="'调整' + label + '大小'" title="调整大小" @click="edit"><MoveHorizontal :size="19" :stroke-width="1.6" aria-hidden="true"/></button>
    </div>
    <span v-if="description && description !== label">{{ description }}</span>
  </figcaption>
  <div class="measure-shell" ref="shell" @keydown.esc="editing && (finish(true), $event.stopPropagation(), $event.preventDefault())">
    <div class="measure-lane" :style="{ '--read-width': width + '%' }">
      <slot/>
      <div v-if="editing" class="measure-grip" ref="grip" role="slider" tabindex="0" :aria-label="label + '宽度'"
        :aria-valuemin="min" aria-valuemax="100" :aria-valuenow="width" :aria-valuetext="width + '%'"
        @pointerdown="start" @pointermove="move"
        @pointerup="drag?.pointer === $event.pointerId && release()"
        @pointercancel="drag?.pointer === $event.pointerId && release(true)"
        @lostpointercapture="drag?.pointer === $event.pointerId && release(true)"
        @keydown="arrow" @keydown.enter.prevent="finish()"/>
    </div>
  </div>
</template>
<style scoped>
.measure-shell { width:min(100%, calc(52vh * var(--asset-ratio, 1))); margin-inline:auto; min-width:0; }
.measure-lane { width:max(min(8em,100%),var(--read-width)); max-width:100%; margin-inline:auto; position:relative; }
.media-line { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; min-height:44px; }
.media-line > div:first-child { overflow-wrap:anywhere; }
.g-media-copy .media-line button { display:grid; place-items:center; background:none; border:0; padding:0; color:var(--muted); cursor:pointer; height:44px; width:44px; }
.g-media-copy .media-line button:hover { color:var(--ink); }
.media-line button:focus-visible { outline:2px solid var(--muted); outline-offset:-6px; border-radius:10px; }
.measure-grip:focus-visible { outline:none; }
.measure-grip:focus-visible::before { outline:2px solid var(--ink); outline-offset:1px; }
.measure-actions { display:flex; justify-content:space-between; align-items:center; color:var(--ink); font-size:.9rem; font-variant-numeric:tabular-nums; }
.measure-actions span { min-width:4ch; text-align:center; }
.measure-grip { position:absolute; z-index:1; right:0; top:50%; transform:translateY(-50%); width:44px; height:44px; cursor:ew-resize; touch-action:none; user-select:none; display:flex; align-items:center; justify-content:flex-end; }
.measure-grip::before { content:''; display:block; height:26px; width:3px; border-radius:4px; background:var(--muted); border:2px solid var(--paper); box-sizing:content-box; margin-right:4px; }
</style>
