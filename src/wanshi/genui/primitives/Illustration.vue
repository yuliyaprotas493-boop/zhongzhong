<script setup lang="ts">
import { X, ZoomIn, Minimize2 } from '../../ui/icons';
import { ref, nextTick } from 'vue';
const p = defineProps<{src:string; alt:string; label:string; width?:number; height?:number; ratio?:number}>();
defineEmits<{error:[]}>();
const origin = ref<HTMLButtonElement>();
const dialog = ref<HTMLDialogElement>();
const paper = ref<HTMLDivElement>();
const enlarged = ref(false);
const showing = ref(false);
async function open() {
  showing.value = true;
  await nextTick();
  dialog.value?.showModal();
}
function close() {
  showing.value = enlarged.value = false;
  origin.value?.focus({ preventScroll: true });
}
async function zoom() {
  enlarged.value = !enlarged.value;
  await nextTick();
  const el = paper.value;
  if (el) el.scrollTo({left:(el.scrollWidth-el.clientWidth)/2, top:(el.scrollHeight-el.clientHeight)/2,behavior:'instant'});
}
</script>
<template>
  <button class="open-illustration" type="button" :aria-label="'放大查看' + p.label" @click="open" ref="origin">
    <img class="g-media-img" :src="p.src" :alt="p.alt" :width="p.width" :height="p.height" decoding="async"
      :style="p.ratio ? { aspectRatio: 'auto ' + p.ratio } : {}" @error="$emit('error')">
  </button>
  <Teleport to="body" v-if="showing">
    <dialog class="illustration-view" :aria-label="p.label" ref="dialog" @keydown.esc.stop.prevent="dialog?.close()" @close="close" @click.self="dialog?.close()">
      <header><span>{{ p.label }}</span>
        <button type="button" :aria-label="enlarged ? '适应' : '放大'" :title="enlarged ? '适应' : '放大'" @click="zoom"><component :is="enlarged ? Minimize2 : ZoomIn" :size="20" :stroke-width="1.6" aria-hidden="true"/></button>
        <button type="button" aria-label="关闭" title="关闭" autofocus @click="dialog?.close()"><X :size="20" :stroke-width="1.6" aria-hidden="true"/></button>
      </header>
      <div class="illustration-paper" :class="{enlarged}" ref="paper" tabindex="0">
        <img :src="p.src" :alt="p.alt" :draggable="false" />
      </div>
    </dialog>
  </Teleport>
</template>
<style scoped>
.open-illustration { display:block; width:min(100%, calc(52vh * var(--asset-ratio, 1))); min-width:0; margin-inline:auto; margin-block-start:auto; padding:0; border:none; background:none; cursor:zoom-in; }
.open-illustration:focus-visible, .illustration-view :focus-visible { outline:2px solid var(--ink); outline-offset:2px; }
.illustration-view { position:fixed; inset:0; margin:auto; width:min(96vw,68rem); max-width:100vw; padding:0; border:0; border-radius:8px; color:var(--ink); background:var(--paper); }
.illustration-view::backdrop { background:color-mix(in srgb,var(--ink) 36%, transparent); }
.illustration-view header { display:flex; align-items:center; gap:8px; padding-inline:14px 6px; }
.illustration-view header span { flex:1; font-weight:600; min-width:0; overflow-wrap:anywhere; max-height:24dvh; overflow:auto; }
.illustration-view button { display:grid; place-items:center; font:inherit; color:inherit; background:none; border:none; min-width:44px; min-height:44px; cursor:pointer; }
.illustration-view button:focus-visible {outline-offset:-6px;border-radius:10px;}
.illustration-paper { overflow:auto; overscroll-behavior:contain; max-block-size:60dvh; }
.illustration-paper img { display:block; margin:auto; width:100%; max-height:60dvh; object-fit:contain; }
.illustration-paper.enlarged img { width:200%; max-width:none; max-height:none; }
</style>
