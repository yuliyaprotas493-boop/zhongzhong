<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { activateModal } from './modalLifecycle'
import { ArrowLeft, ChevronRight, Search, X } from './icons'
import { GENRES, genreGroups, type GenreId } from '../text/genres'
import { MECHANISM_ORDER, MECHANISMS, type MechanismId } from '../text/mechanisms'

const props = defineProps<{open:boolean;initialQuery:string;initialGenre:string;initialMode?:MechanismId;premise?:string}>()
const emit = defineEmits<{ choose:[GenreId, MechanismId | undefined, 'quick'?]; cancel:[] }>()
const query = ref('')
const selected = ref('')
const mechanism = ref<MechanismId>()
const groups = computed(() => genreGroups(query.value))
const genre = computed(() => GENRES[selected.value])
const dialog = ref<HTMLDialogElement>()
const heading = ref<HTMLElement>()
const list = ref<HTMLElement>()
let previousScroll = 0
let closeModal: (() => void) | undefined
watch(() => props.open, async open => {
  if (!open) { closeModal?.(); closeModal = undefined; if (dialog.value?.open) dialog.value.close(); return }
  previousScroll = 0
  query.value = props.initialQuery
  selected.value = props.initialGenre
  mechanism.value = props.initialMode
  await nextTick()
  // immediate：chunk 慢时组件挂载时 open 已是 true，只等变化会永远不 showModal（空白卡死）。
  if (props.open && dialog.value && !dialog.value.open) {
    closeModal = activateModal(dialog.value)
    heading.value?.focus()
    if (list.value) list.value.scrollTop = 0
  }
}, { immediate: true })
watch([() => props.open, selected, mechanism], ([open, id]) => {
  window.dispatchEvent(new CustomEvent('zz:seed-cue', { detail: { open, id } }))
}, { flush: 'post', immediate: true })
onBeforeUnmount(() => { closeModal?.(); closeModal = undefined })
async function select(id:string) {
  if (id) previousScroll = list.value?.scrollTop ?? 0
  selected.value = id
  await nextTick()
  if (list.value) list.value.scrollTop = id ? 0 : previousScroll
  heading.value?.focus()
}
</script>

<template>
  <dialog ref="dialog" class="catalog-dialog" aria-labelledby="catalog-heading" @cancel.prevent="emit('cancel')">
    <header>
      <button v-if="genre" aria-label="返回全部题材" @click="select('')"><ArrowLeft/></button>
      <h2 id="catalog-heading" ref="heading" tabindex="-1">{{ genre ? genre.label : '选择题材' }}</h2>
      <button aria-label="关闭" @click="emit('cancel')"><X/></button>
    </header>
    <p v-if="premise" class="kept-premise">{{premise}}</p>
    <label v-if="!genre"><Search/><input type="search" placeholder="搜索题材或别名" aria-label="搜索题材或别名" v-model="query"></label>
    <div ref="list" class="results">
      <template v-if="genre">
        <h3 class="genre-context">{{genre.category}}</h3>
        <details open><summary>叙事方式 · {{ mechanism ? MECHANISMS[mechanism].label : '自然发展' }}</summary>
        <button class="row" :aria-pressed="!mechanism" @click="mechanism = undefined"><i/>自然发展</button>
        <button v-for="id in MECHANISM_ORDER" class="row" :key="id" :aria-pressed="mechanism === id" @click="mechanism = id">
          <i/><span>{{ MECHANISMS[id].label }}<small>{{ MECHANISMS[id].description }}</small></span>
        </button>
        </details>
      </template>
      <template v-else>
        <p v-if="!groups.length" role="status">没找到相关题材，试试更短的关键词。</p>
        <section class="genre-group" v-for="group in groups" :key="group.label">
          <h3>{{ group.label }}</h3>
          <button class="row" v-for="item in group.genres" :key="item.id" :data-genre="item.id" @click="select(item.id)">
            {{ item.label }}<ChevronRight/>
          </button>
        </section>
      </template>
    </div>
    <footer v-if="genre">
      <button class="quick" @click="emit('choose', selected, mechanism, 'quick')">随机开局</button>
      <button @click="emit('choose', selected, mechanism)">先创角</button>
    </footer>
  </dialog>
</template>
<style scoped>
.kept-premise{flex:none;margin:0 23px 14px;font:15px/1.65 var(--sans);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;opacity:.86}
summary{padding:12px;cursor:pointer;font-size:14px;min-height:44px}

.catalog-dialog{border:none;padding:0;opacity:0;transform:translateY(18px) scale(.985);transition:opacity 220ms var(--ease-out),transform 300ms var(--ease-drawer),display 300ms allow-discrete,overlay 300ms allow-discrete} .catalog-dialog[open]{opacity:1;transform:none} @starting-style{.catalog-dialog[open]{opacity:0;transform:translateY(18px) scale(.985)}} @media(prefers-reduced-motion:reduce){.catalog-dialog{transition:none}} .catalog-dialog{width:min(470px,94vw);max-width:none;height:min(680px,88dvh);max-height:none;background:var(--chat-paper,#FCFBF8);color:var(--chat-ink,#161513);border:1px solid var(--chat-frame,rgba(22,21,19,.14));border-radius:16px;box-shadow:var(--zz-elev-canvas,0 12px 48px rgba(22,21,19,.14));overflow:hidden;margin:auto}
.catalog-dialog[open]{display:flex;flex-direction:column}
.catalog-dialog::backdrop{background:#12151b55;transition:background-color 220ms var(--ease-out),display 260ms allow-discrete,overlay 260ms allow-discrete} @starting-style{.catalog-dialog[open]::backdrop{background:#12151b00}}
header,label,button{display:flex;align-items:center;gap:10px}
button{border:0;background:none;color:inherit;cursor:pointer;font:inherit;text-align:left;min-height:46px;justify-content:center;border-radius:12px}
button:hover{background:#f3f0e9}
header{padding:10px 14px;flex:none}
header button{width:34px;height:34px;min-height:34px;border-radius:999px;border:1px solid var(--chat-frame,rgba(0,0,0,.085));background:var(--chat-lift,#FFFFFF);box-shadow:var(--zz-elev-card);color:var(--chat-quiet,#66666B)}
h2{font:600 19px/1.4 var(--sans);margin:0 auto 0 8px;outline:none}
svg{width:19px;height:19px;stroke-width:1.8}
label{background:var(--chat-lift,#FFFFFF);border:1px solid var(--chat-frame,rgba(22,21,19,.14));box-shadow:var(--zz-elev-recessed);margin:0 20px 8px;padding:0 14px;border-radius:12px;color:var(--chat-quiet,#524D45);flex:none;transition:border-color 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)}
label:focus-within{border-color:color-mix(in srgb,var(--chat-leaf,#B4532A) 55%,var(--chat-ink,#161513));box-shadow:var(--zz-elev-tray-focus)}
input{border:0;outline:none;min-width:0;flex:1;background:none;font-size:var(--t-reading);height:44px;color:#181819}
.results{overflow:auto;padding:0 12px 16px;overscroll-behavior:contain;scrollbar-width:thin}
h3{font:500 13px/1.5 var(--sans);margin:18px 12px 6px;color:#6a6a70}
.row{width:100%;justify-content:flex-start;padding:11px 12px;font-size:var(--t-body);line-height:1.55;align-items:flex-start}
.row svg{margin-left:auto;color:#888;width:16px}
.row i{flex:none;width:18px;height:18px;margin-top:3px;border-radius:50%;border:1px solid #b3a892}
.row[aria-pressed=true]{background:#efece5}
.row[aria-pressed=true] i{border:5px solid #181819}
small{display:block;color:#716657;margin-top:4px;font-size:var(--t-sub)}
p{margin:6px 12px 18px;font-size:var(--t-body);line-height:1.75}
footer{display:flex;gap:10px;flex:none;padding:12px 20px max(14px,env(safe-area-inset-bottom));border-top:1px solid var(--chat-frame,rgba(22,21,19,.14))}
footer button{width:100%;background:var(--chat-send,#181715);color:var(--chat-on-send,#FFFFFF);border-radius:10px;font-weight:560;box-shadow:var(--zz-elev-keycap);transition:transform 160ms var(--zz-ease),box-shadow 160ms var(--zz-ease),background 150ms}
@media(max-width:540px){.catalog-dialog{width:100%;border-radius:16px 16px 0 0;margin:auto auto 0;height:90dvh}}
 .genre-group{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,9rem),1fr));gap:8px;padding:0 6px 10px}
.genre-group h3{grid-column:1/-1;color:var(--chat-quiet,#524D45);margin:16px 4px 4px}
.genre-group .row{background:var(--chat-lift,#FFFFFF);border:1px solid var(--chat-frame,rgba(22,21,19,.14));box-shadow:var(--zz-elev-card);border-radius:10px;align-items:center;font-weight:500;transition:transform 180ms cubic-bezier(.22,1,.36,1),box-shadow 180ms var(--zz-ease),border-color 150ms}
.genre-group .row svg{transition:transform 180ms cubic-bezier(.22,1,.36,1)}
@media(hover:hover){
  .genre-group .row:hover{background:var(--chat-lift,#FFFFFF);border-color:var(--zz-line-strong,rgba(22,21,19,.22));box-shadow:var(--zz-elev-card-hover);transform:translateY(-1.5px)}
  .genre-group .row:hover svg{transform:translateX(2.5px);color:var(--chat-leaf,#B4532A)}
  .catalog-dialog footer button:hover{background:var(--chat-send,#181715);transform:translateY(-1px)}
  .catalog-dialog footer button.quick:hover{background:var(--chat-lift,#FFFFFF);box-shadow:var(--zz-elev-card-hover);transform:translateY(-1px)}
}
.genre-group .row:active{box-shadow:var(--zz-elev-recessed);transform:translateY(0.5px)}
.catalog-dialog footer button:active{transform:translateY(1px);box-shadow:var(--zz-elev-keycap-pressed)}
.genre-context{margin-top:2px}
.results .row[aria-pressed=true]{background:var(--chat-you,#EFEAE0)}
.row[aria-pressed=true] i{border-color:var(--chat-leaf,#B4532A)}
footer button.quick{background:var(--chat-lift,#FFFFFF);color:var(--chat-ink,#161513);border:1px solid var(--chat-frame,rgba(22,21,19,.14));box-shadow:var(--zz-elev-card)}
footer button.quick:active{box-shadow:var(--zz-elev-recessed);transform:translateY(1px)}
</style>
