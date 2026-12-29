<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { ArrowLeft, PanelLeft } from '../icons'
import { activateModal } from '../modalLifecycle'
import ChatMenu from './ChatMenu.vue'
import type { BookPage as Page } from '../../shell/useBookNavigation'

const props = withDefaults(defineProps<{
  page?: Page
  label: string
  compact: boolean
  immersive?: boolean
  blocked?: boolean
  welcome?: boolean
  chat?: boolean
  saveName?: string
  saveCaption?: string
  model?: string
  readable?: boolean
  notes?: boolean
}>(), {page:'story',welcome:false})
const emit = defineEmits<{
  select: [page: Page]; preload: [page: Page]; toggleRail: []
  model: []; saves: []; settings: []
}>()

const panel = useTemplateRef<HTMLDialogElement>('panel')
const mobile = matchMedia('(max-width:959px)')
const narrow = ref(mobile.matches)
const showing = ref(false)
const picking = ref(false)
const overlay = computed(() => narrow.value || (props.compact && !picking.value))
const navigation = computed(() => ({
  page:props.page, mobile:narrow.value, welcome:props.welcome, saveName:props.saveName,
  saveCaption:props.saveCaption, readable:props.readable, model:props.model, picking:picking.value
}))
const sectionTitle = computed(() => props.page==='tujian' ? (props.chat ? '收藏' : '故事图鉴') :
  props.notes ? '记忆与收藏' : '我的角色')
let dismiss: (() => void) | undefined
function dismissPanel() {
  dismiss?.()
  dismiss = undefined
  showing.value = false
}
function hide() {
  picking.value = false
  dismissPanel()
}
function resize() {
  // A foldable or split view can cross the rail breakpoint mid-selection.
  // Move the same selection into the other surface, never change the save.
  dismissPanel()
  narrow.value = mobile.matches
  if (narrow.value && picking.value) void nextTick(() => {
    if (narrow.value && picking.value) openList()
  })
}
mobile.addEventListener('change',resize)
onBeforeUnmount(() => { mobile.removeEventListener('change',resize); hide() })
watch(() => [props.immersive,props.blocked,props.page],hide)
function openList() {
  if (props.blocked || props.immersive) return
  if (!narrow.value) { emit('toggleRail'); return }
  if (!panel.value || showing.value) return
  showing.value = true
  dismiss = activateModal(panel.value)
}
function closeList() {
  if (narrow.value) hide()
  else {
    if (!props.compact) emit('toggleRail')
    picking.value = false
  }
}
const menuActions = {
  close: closeList,
  settings: () => { hide(); emit('settings') },
  saves: () => {
    if (!props.welcome || props.saveName) { picking.value = !picking.value; return }
    hide()
    emit('saves')
  },
  model: () => { hide(); emit('model') },
  preload: (page:Page) => emit('preload',page),
  select: (page:Page) => { hide(); emit('select',page) }
}
</script>

<template>
  <section class="book-frame edition" :class="{ 'rail-compact':overlay, 'book-immersive':immersive }"
    :aria-label="label" :data-page="welcome ? 'welcome' : page">
    <aside v-if="!overlay && !immersive" class="chat-sidebar" :inert="blocked">
      <ChatMenu v-bind="navigation" v-on="menuActions">
        <slot name="shelf" :close="hide" :picking="picking"/>
      </ChatMenu>
    </aside>
    <dialog v-if="narrow" ref="panel" aria-label="存档导航" class="chat-drawer" tabindex="-1"
      @cancel.prevent="hide" @click.self="hide" @keydown.esc="!$event.defaultPrevented && hide()">
      <ChatMenu v-if="showing" v-bind="navigation" v-on="menuActions">
        <slot name="shelf" :close="hide" :picking="picking"/>
      </ChatMenu>
    </dialog>
    <div class="chat-main">
      <header v-if="page==='tujian' || page==='xiuxian'" class="chat-back">
        <button type="button" aria-label="返回主对话" @click="emit('select','story')"><ArrowLeft/>对话</button>
        <h1>{{sectionTitle}}</h1>
        <button v-if="overlay" type="button" aria-label="打开导航" @click="openList"><PanelLeft/></button>
      </header>
      <div class="book-stage">
        <slot :open-menu="openList" :show-menu="overlay" :mobile="narrow"/>
      </div>
    </div>
  </section>
</template>

<style>
/* Hallmark · single conversation workspace, persistent rail, inset content plane.
   The settings sheet is a sibling of the workspace, including on the start page. */
.book-frame.edition[data-page], .app .ed-settings {
  --chat-leaf:#286351;
  --chat-ink:#1f2925;
  --chat-quiet:#606e68;
  --chat-faint:#727f79;
  --chat-panel:#eff2ee;
  --chat-paper:#fdfdfb;
  --chat-lift:#fff;
  --chat-sky:#d9e9e2;
  --chat-sun:#f8f2e1;
  --chat-you:#e9f0ed;
  --chat-send:#204e42;
  --chat-on-send:#fff;
  --chat-frame:color-mix(in srgb,var(--chat-ink) 10%,transparent);
  --chat-rim:color-mix(in srgb,var(--chat-ink) 6%,transparent);
  --chat-hover:color-mix(in srgb,var(--chat-ink) 5%,transparent);
  --chat-pressed:color-mix(in srgb,var(--chat-ink) 9%,transparent);
  --chat-glass:color-mix(in srgb,var(--chat-lift) 87%,transparent);
  --chat-select:color-mix(in srgb,var(--chat-leaf) 10%,transparent);
  --chat-focus:color-mix(in srgb,var(--chat-leaf) 38%,transparent);
  --chat-shade:rgba(20,34,28,.22);
  --chat-shade-soft:rgba(20,34,28,.07);
  --chat-subtle:0 1px 3px rgba(23,36,27,.035),0 3px 12px rgba(23,36,27,.035);
  --chat-shadow:0 1px 3px rgba(23,36,27,.035),0 5px 14px rgba(23,36,27,.04),0 18px 52px -15px rgba(23,36,27,.13);
  --chat-float:0 0 0 1px var(--chat-rim),0 4px 15px rgba(23,36,27,.045),0 24px 62px -14px rgba(17,39,28,.18);
  --chat-ease:cubic-bezier(.2,.75,.21,1);
  --chat-width:756px;
  --chat-gutter:clamp(18px,4.9vw,30px);
  --chat-serif:var(--serif-reading,"Songti SC","STSong","SimSun",serif);
  --chat-safe:var(--safe-bottom,env(safe-area-inset-bottom,0px));
}
.book-frame.edition[data-page] {
  --nav-clearance:0px;
  display:grid;grid-template-columns:clamp(252px,20vw,288px) minmax(0,1fr);grid-template-rows:minmax(0,1fr);
  isolation:isolate;position:relative;box-sizing:border-box;min-width:0;min-height:0;width:100%;height:100%;
  overflow:clip;background:var(--chat-panel);color:var(--chat-ink);font-family:var(--sans);-webkit-tap-highlight-color:transparent;
}
:root[data-theme=night] :is(.book-frame.edition[data-page], .app .ed-settings) {
  --chat-leaf:#a4cebb;--chat-ink:#e8ece7;--chat-quiet:#b0bab5;--chat-faint:#9aa8a2;
  --chat-panel:#171a19;--chat-paper:#1f2322;--chat-lift:#2a302f;--chat-sky:#213b35;
  --chat-sun:#342f27;--chat-you:#2f403b;--chat-send:#c7e3d6;--chat-on-send:#112e27;
  --chat-shade:rgba(0,0,0,.46);
}
:root[data-skin=mist] :is(.book-frame.edition[data-page], .app .ed-settings) {
  --chat-panel:color-mix(in srgb,var(--canvas) 83%,var(--ink));
  --chat-paper:color-mix(in srgb,var(--surface) 78%,transparent);
  --chat-sky:color-mix(in srgb,var(--surface) 68%,transparent);
  --chat-you:color-mix(in srgb,var(--surface) 87%,var(--ink));
  --chat-leaf:var(--ink);
}
.book-frame.edition[data-page]:is(.rail-compact,.book-immersive) {grid-template-columns:minmax(0,1fr)}
.book-frame .chat-main {
  min-height:0;min-width:0;display:flex;flex-direction:column;overflow:clip;
  padding-top:var(--safe-top,env(safe-area-inset-top,0px));
  background:var(--chat-paper);
}
.book-frame .chat-sidebar {min-height:0;min-width:0;overflow:clip}
.book-frame .chat-drawer {
  position:fixed;inset:0 auto 0 0;margin:0;padding:0;border:0;border-radius:0 26px 26px 0;
  width:min(86vw,344px);max-width:none;max-height:none;height:100%;height:100dvh;
  background:var(--chat-panel);color:var(--chat-ink);outline:none;overflow:hidden;overscroll-behavior:contain;
}
.book-frame .chat-drawer::backdrop {background:var(--chat-shade);backdrop-filter:blur(4px)}
.book-frame .chat-drawer[open] {animation:nav-in .26s var(--chat-ease)}
@keyframes nav-in {from{transform:translateX(-100%)}}
@media(min-width:960px) {
  .book-frame:not(.rail-compact,.book-immersive) .chat-main {
    margin:10px 10px 10px 0;border-radius:24px;
    box-shadow:0 0 0 1px var(--chat-rim),var(--chat-subtle);
  }
}
@media(prefers-reduced-motion:reduce) {
  .book-frame .chat-drawer[open] {animation:none}
}
.chat-back {
  display:grid;grid-template-columns:1fr auto 1fr;align-items:center;flex:none;
  padding:8px clamp(6px,2vw,22px);color:var(--chat-ink);background:var(--chat-paper)
}
.chat-back h1 {margin:0;font:560 17px/1.4 var(--sans);color:inherit}
.chat-back button:first-child {justify-self:start}
.chat-back button:last-child {justify-self:end}
.chat-back button {
  display:flex;align-items:center;gap:7px;height:44px;padding:0 11px;cursor:pointer;
  background:none;color:inherit;border:0;border-radius:15px;font:500 14px/1.3 var(--sans);
}
.chat-back svg {width:19px;height:19px;stroke-width:1.7}
.chat-back button:hover {background:var(--chat-hover)}
.book-stage {flex:1;position:relative;min-width:0;min-height:0;overflow:clip;isolation:isolate}
.book-frame .book-stage > :is(.story-desk,.page-pane,.shell-pane-loading) {
  min-height:0;min-width:0;max-width:none;max-height:none;height:100%;width:100%;
  margin:0;padding:0;position:relative;inset:auto;box-sizing:border-box;
  background:var(--canvas);color:var(--ink);border:0;border-radius:0;box-shadow:none;
  animation:none;scrollbar-gutter:auto;
}
.book-frame .book-stage > .story-desk.plain-chat {background:transparent;color:var(--chat-ink)}
.book-frame .book-stage > .ed-world {display:flex;flex-direction:column;overflow:clip;background:var(--chat-paper)}
.book-frame .book-stage > .ed-library {display:block;overflow:auto;overscroll-behavior:contain}
.book-frame:not([data-page=story],[data-page=welcome]) .chat-main {padding-bottom:var(--chat-safe)}
:root[data-skin=mist] #app .book-frame :is(.book-stage,.story-desk,.ed-world,.ed-library) {background:transparent}
.book-frame :is(.save-nav,.chat-top,.chat-compose,.chat-controls,.chat-index,.chat-back) :is(button,input):focus-visible {
  outline:2px solid var(--chat-leaf);outline-offset:1px
}
</style>
