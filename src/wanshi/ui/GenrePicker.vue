<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { GENRES, genreGroups, type GenreId } from '../text/genres';
import { MECHANISM_ORDER, MECHANISMS, type MechanismId } from '../text/mechanisms';

const query = ref('');
const groups = computed(() => genreGroups(query.value));
// 玩法（机制，可选）：世界和玩法分开选。玩法是故事在世界里怎么走的结构，
// 不是世界本身；不选就是在那个世界里按正常路子走。
const mechanism = ref<MechanismId | undefined>(undefined);
const selectedGenre = ref<GenreId>();
const mechanismOpen = ref(false);
const mechanismLabel = computed(() => mechanism.value ? MECHANISMS[mechanism.value].label : '不用玩法');
let pointerStart: { id: number; x: number; y: number } | undefined;
let suppressClick = false;
function onPointerDown(event: PointerEvent) {
  pointerStart = { id: event.pointerId, x: event.clientX, y: event.clientY };
  suppressClick = false;
}
function onPointerUp(event: PointerEvent) {
  if (pointerStart?.id === event.pointerId) {
    suppressClick = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y) > 8;
    pointerStart = undefined;
  }
}
function onPointerCancel() {
  pointerStart = undefined;
  suppressClick = true;
}
function selectGenre(event: MouseEvent, id: GenreId) {
  if (event.detail !== 0 && suppressClick) { suppressClick = false; return; }
  selectedGenre.value = id;
}
function chooseMechanism(id: MechanismId | undefined) {
  mechanism.value = id;
  mechanismOpen.value = false;
}

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ choose: [GenreId, MechanismId | undefined]; cancel: [] }>();
const dialog = ref<HTMLDialogElement>();
watch(() => props.open, async open => {
  await nextTick();
  if (!dialog.value || props.open !== open) return;
  if (open && !dialog.value.open) dialog.value.showModal();
  if (!open && dialog.value.open) dialog.value.close();
});
</script>

<template>
  <dialog ref="dialog" class="genre-picker" aria-labelledby="genre-title" @cancel.prevent="emit('cancel')">
    <h2 id="genre-title">这一世，走哪条路？</h2>
    <input v-model="query" type="search" class="form-input" aria-label="搜索题材或别名" placeholder="搜索题材或别名" />
    <p v-if="!groups.length" role="status">没有找到题材。</p>
    <details v-for="group in groups" :key="group.label" :open="!!query.trim() || groups.length <= 4">
      <summary>{{ group.label }} · {{ group.genres.length }}</summary>
      <button v-for="(genre, index) in group.genres" :key="genre.id" :data-genre="genre.id" type="button" class="genre-option" :style="{ '--i': Math.min(index, 8) }" :class="{ 'is-selected': selectedGenre === genre.id }" :aria-pressed="selectedGenre === genre.id" @pointerdown="onPointerDown" @pointerup="onPointerUp" @pointercancel="onPointerCancel" @click="selectGenre($event, genre.id)">
        <strong>{{ genre.label }}</strong>
        <span>{{ genre.tradeoff }}</span>
      </button>
    </details>
    <button type="button" class="mechanism-toggle" :aria-expanded="mechanismOpen" @click="mechanismOpen = !mechanismOpen">玩法：{{ mechanismLabel }} ›</button>
    <fieldset v-if="mechanismOpen" class="mechanism-picker">
      <legend>玩法（可选，故事在世界里怎么走）</legend>
      <label class="mechanism-option">
        <span class="mechanism-radio"><input v-model="mechanism" :value="undefined" type="radio" name="mechanism" @change="chooseMechanism(undefined)" /></span>
        <span><strong>不用玩法</strong>在世界里按正常路子走</span>
      </label>
      <label v-for="id in MECHANISM_ORDER" :key="id" class="mechanism-option">
        <span class="mechanism-radio"><input v-model="mechanism" :value="id" type="radio" name="mechanism" @change="chooseMechanism(id)" /></span>
        <span><strong>{{ MECHANISMS[id].label }}</strong>{{ MECHANISMS[id].description }}</span>
      </label>
    </fieldset>
    <div class="genre-confirm-bar">
      <button type="button" class="genre-confirm" :disabled="!selectedGenre" @click="selectedGenre && emit('choose', selectedGenre, mechanism)">{{ selectedGenre ? `入世 · ${GENRES[selectedGenre]?.label} · ${mechanismLabel}` : '入世' }}</button>
    </div>
    <button type="button" class="genre-cancel" @click="emit('cancel')">返回山门</button>
  </dialog>
</template>

<style scoped>
.genre-picker { width: min(90vw, 460px); max-height: 90vh; padding: var(--sp-4); border: 1px solid var(--line); border-radius: var(--radius-24); color: var(--ink); background: var(--surface); }
.genre-picker::backdrop { background: rgba(var(--shade-rgb), .65); }
h2 { margin: 0 0 var(--sp-4); font-size: 1.1rem; }
.genre-option { display: block; width: 100%; min-height: 44px; margin: 8px 0; padding: 12px; text-align: start; border: 1px solid var(--line); border-radius: 8px; background: transparent; color: var(--ink); cursor: pointer; }
.genre-option:hover, .genre-option:focus-visible { border-color: var(--accent); }
.genre-option.is-selected{ border-color:#95372D; background:color-mix(in srgb,#95372D 6%,#fff); }
.genre-option span { display: block; margin-top: 4px; color: var(--muted); }
.mechanism-toggle { display: block; width: 100%; min-height: 44px; margin-top: 12px; padding: 0; text-align: start; color: var(--ink); background: transparent; cursor: pointer; }
.genre-confirm-bar{ position:sticky; bottom:0; padding:12px 0 calc(12px + env(safe-area-inset-bottom)); background:linear-gradient(to top,var(--surface) 70%,transparent); }
.genre-confirm { width: 100%; min-height: 44px; border-radius: 8px; background: #95372D; color: #fff; cursor: pointer; }
.genre-confirm:disabled { opacity: .5; cursor: not-allowed; }
.mechanism-picker { margin: 12px 0 4px; padding: 0; border: 0; }
.mechanism-picker legend { margin-bottom: 4px; color: var(--muted); font-size: 0.9rem; }
.mechanism-option { display: flex; align-items: flex-start; gap: 8px; min-height: 44px; cursor: pointer; }
.mechanism-option .mechanism-radio { display: grid; place-items: center; flex: none; width: var(--size-24); height: var(--size-24); margin-top: calc((1lh - var(--size-24)) / 2); }
.mechanism-option input { width: var(--size-16); height: var(--size-16); margin: 0; accent-color: var(--accent); }
.mechanism-option span { display: block; }
.mechanism-option strong { margin-right: 8px; }
.genre-cancel { margin-top: 8px; min-height: 44px; background: transparent; color: var(--ink); cursor: pointer; }
</style>
