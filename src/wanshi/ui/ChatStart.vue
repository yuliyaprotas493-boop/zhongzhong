<script lang="ts">
declare const __HOME_GENRES__: readonly import('../text/catalog/entry').GenreHeading[]
let retainedId: string | undefined
</script>
<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, toRef, useTemplateRef } from 'vue'
import { ArrowRight, ChevronDown } from './icons'
import { playSound } from '../core/sound'
import { useImeComposer, isImeComposing, initialEnterPreference, type EnterBehavior } from '../shell/useImeComposer'
import BookFrame from './edition/BookFrame.vue'
import ChatHeader from './edition/ChatHeader.vue'
import SeedPlate from './edition/SeedPlate.vue'
import StoryComposer from './edition/StoryComposer.vue'
import type { MechanismId } from '../text/mechanisms'

const props = withDefaults(defineProps<{
  saveName?: string
  model?: string
  compact: boolean
  enterPref?: EnterBehavior
  busy?: boolean
  blocked?: boolean
  sceneAllowed?: boolean
}>(), { sceneAllowed: true, enterPref: () => initialEnterPreference() })

const emit = defineEmits<{
  chat: [query: string]
  browse: [id: string, pickOnly: boolean, mode?: MechanismId, query?: string]
  model: []
  settings: []
  saves: []
  toggleRail: []
}>()

const choices = __HOME_GENRES__
const middle = Math.floor(choices.length / 2)
const genres = [...choices.slice(middle), { id: '', label: '种种', category: '' }, ...choices.slice(0, middle)]
const index = ref(Math.max(0, retainedId ? genres.findIndex(g => g.id === retainedId) : middle))
const reel = ref<HTMLElement>()
const selected = computed(() => genres[index.value])
const featured = choices.find(g => g.id === 'criminal-investigation') ?? choices[0]
const featuredMode = featured.id === 'criminal-investigation' ? 'time-loop' : undefined

let goal = index.value
let press: { id: number; x: number; y: number; from: number; prior: number; target: number; nx: number; ny: number; stamp: number; v: number; pan: boolean } | undefined
let suppress = false
let threshold = 0

const wrap = (i: number) => ((i % genres.length) + genres.length) % genres.length
const nearby = (i: number) => genres[wrap(index.value + i)]
const gust = ref(0)
function triggerBreeze(withSound = false) {
  gust.value++
  if (withSound) playSound('page')
}

function to(t: number) { index.value = wrap(t); goal = t }
function align(i: number) {
  const at = Math.round(goal)
  to(at + wrap(i - at + middle) - middle)
  triggerBreeze(false)
}
function step(by: number) {
  if (!press) { to(goal + by); triggerBreeze(true) }
}

function keyboard(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || press) return
  if ((e.target as HTMLElement)?.closest('form,dialog,[contenteditable],textarea,input')) return
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    step(e.key === 'ArrowRight' ? 1 : -1)
  }
  if (e.key === 'Home') { e.preventDefault(); align(middle) }
}
function pointer(e: PointerEvent) {
  if (e.button !== 0 || !reel.value || !e.isPrimary || press) return
  suppress = false
  press = { id: e.pointerId, x: e.clientX, y: e.clientY, from: goal, prior: goal, target: goal, nx: e.clientX, ny: e.clientY, stamp: e.timeStamp, v: 0, pan: false }
}
function drag(e: PointerEvent) {
  const p = press
  if (!p || p.id !== e.pointerId) return
  const dx = e.clientX - p.x, dy = e.clientY - p.y
  if (!p.pan) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
    if (Math.abs(dy) > Math.abs(dx) * 1.1) { press = undefined; suppress = true; to(goal); return }
    p.pan = true; suppress = true; p.from = goal
    if (e.type === 'pointermove') reel.value?.setPointerCapture(e.pointerId)
  }
  const now = e.timeStamp, dt = now - p.stamp
  if (dt > 0) p.v = .55 * p.v + .45 * (p.nx - e.clientX) / Math.max(6, dt)
  p.nx = e.clientX; p.stamp = now
  const scale = Math.min(340, Math.max(150, (reel.value?.clientWidth || 390) * .48))
  const q = p.from - dx / scale
  index.value = wrap(Math.round(q))
  p.target = q
}
function settle(e: PointerEvent, cancel = false) {
  const p = press
  if (!p || p.id !== e.pointerId) return
  if (!cancel && (p.nx !== e.clientX || p.ny !== e.clientY)) drag(e)
  press = undefined
  if (!p.pan) return
  if (reel.value?.hasPointerCapture(e.pointerId)) reel.value.releasePointerCapture(e.pointerId)
  const v = (e.timeStamp - p.stamp < 70 && Math.abs(p.v) > .4) ? Math.sign(p.v) * Math.min(.46, Math.abs(p.v) * .42) : 0
  to(cancel ? p.prior : Math.round(p.target + v))
}
function guard(e: MouseEvent) {
  if (suppress && e.detail !== 0) { e.stopImmediatePropagation(); e.preventDefault(); suppress = false }
}
function wheel(e: WheelEvent) {
  const delta = e.deltaX || (e.shiftKey ? e.deltaY : 0)
  if (!delta || (Math.abs(delta) < Math.abs(e.deltaY) && !e.shiftKey)) return
  e.preventDefault()
  if (e.timeStamp > threshold) { step(delta > 0 ? 1 : -1); threshold = e.timeStamp + 212 }
}
onBeforeUnmount(() => { retainedId = selected.value?.id })

const chatMode = ref(false)
const field = useTemplateRef<InstanceType<typeof StoryComposer>>('field')
const draft = defineModel<string>({ required: true })

function send() {
  if (!props.busy && draft.value.trim()) emit('chat', draft.value.trim())
}
const { onCompositionStart, onCompositionEnd, handleImeKeyDown } = useImeComposer({
  isComposing: ref(false), isImeComposing, enterPref: toRef(props, 'enterPref'),
  isWriting: () => false, closeWriting: () => {}, onSend: send
})
function openChat() {
  chatMode.value = true
  void nextTick(() => field.value?.editor?.focus({ preventScroll: true }))
}
function focusMain() {
  if (chatMode.value) void nextTick(() => field.value?.editor?.focus({ preventScroll: true }))
}
function startStory() {
  triggerBreeze(false)
  emit('browse', selected.value.id || featured.id, false, selected.value.id ? undefined : featuredMode)
}
function pickGenre() {
  emit('browse', '', true)
}
</script>

<template>
  <BookFrame welcome label="种种" :save-name="saveName" :compact="compact" :blocked="blocked"
    @settings="emit('settings')" @saves="emit('saves')"
    @toggle-rail="emit('toggleRail')" @select="focusMain">
    <template #shelf="tools"><slot name="shelf" v-bind="tools" /></template>
    <template #default="{ openMenu, showMenu, mobile }">
      <main class="chat-start" @keydown="keyboard">
        <ChatHeader title="种种" :model="model" welcome :show-menu="showMenu" :mobile="mobile"
          @list="openMenu" @model="emit('model')" />

        <div v-if="chatMode" class="start-center chat-opt-in">
          <div class="cover-mark" aria-hidden="true"><SeedPlate /></div>
          <h1 class="opt-in-title">种种</h1>
          <div class="start-compose">
            <StoryComposer ref="field" v-model="draft" chat welcome
              :phase="busy ? 'settling' : 'idle'" :opening="false" :creating="false"
              :has-history="false" :limit="2000" :continue-action="false"
              @key="handleImeKeyDown" @composition-start="onCompositionStart" @composition-end="onCompositionEnd"
              @submit="send" @explore="pickGenre" @clear="draft=''" />
          </div>
          <button type="button" class="text-link" @click="chatMode = false">返回封面</button>
        </div>

        <div v-else class="start-center landfall">
          <div class="rail" ref="reel" tabindex="0" aria-label="左右滑动题名或使用方向键切换题材" role="group"
            @wheel="wheel" @pointerdown="pointer" @pointermove="drag" @pointerup="settle"
            @pointercancel="settle($event, true)" @lostpointercapture.self="settle($event, true)" @click.capture="guard">
            <button type="button" class="cover-mark cover-mark-btn" aria-label="轻拂蒲公英" @click="triggerBreeze(true)">
              <SeedPlate :turn="index + 1" :gust="gust" />
            </button>
            <div class="compass">
              <button type="button" class="neighbor" aria-label="上一个题材" @click="step(-1)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m15 5-7 7 7 7" /></svg>
                <span>{{ nearby(-1).label }}</span>
              </button>
              <button type="button" class="enter" :data-index="index" aria-live="polite"
                aria-label="探索互动故事" @click="pickGenre">
                <strong :style="{ '--letters': selected.label.length }">
                  <Transition name="genre-swap" mode="out-in">
                    <b :key="selected.id || 'root'">{{ selected.label }}</b>
                  </Transition>
                </strong>
                <span class="entry-cue">{{ selected.id ? '全部题材' : featured.label + (featuredMode ? ' · 时间循环' : '') }}<ChevronDown /></span>
              </button>
              <button type="button" class="neighbor" aria-label="下一个题材" @click="step(1)">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m9 5 7 7-7 7" /></svg>
                <span>{{ nearby(1).label }}</span>
              </button>
            </div>
          </div>

          <div class="landing">
            <button type="button" class="begin" :disabled="busy" @click="startStory">
              <span>开始故事</span>
              <ArrowRight />
            </button>
            <div class="alternates">
              <button v-if="selected.id" type="button" class="text-link" @click="align(middle)">回到种种</button>
              <button type="button" class="text-link" @click="openChat">自由对话</button>
            </div>
          </div>
        </div>
      </main>
    </template>
  </BookFrame>
</template>

<style scoped>
.chat-start, .start-center {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  box-sizing: border-box;
}
.chat-start {
  height: 100%;
  position: relative;
  isolation: isolate;
  background: var(--chat-paper);
  color: var(--chat-ink);
}
.start-center {
  flex: 1;
  align-items: center;
  justify-content: safe center;
  padding: 0 clamp(16px, 4vw, 32px) clamp(28px, 7dvh, 64px);
}
.start-center.chat-opt-in {
  gap: 18px;
}
.opt-in-title {
  margin: 0 0 6px;
  font: 500 32px/1.25 var(--chat-serif);
  letter-spacing: .16em;
  padding-left: .16em;
  color: var(--chat-ink);
}
.start-compose {
  width: min(100%, 660px);
  flex: none;
  position: relative;
}
.rail {
  flex: 1;
  width: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  user-select: none;
  -webkit-user-select: none;
  touch-action: pan-y;
  cursor: grab;
}
.rail:active { cursor: grabbing }
.rail:focus-visible { outline: 2px solid var(--chat-leaf, #B4532A); outline-offset: -4px }

.cover-mark {
  width: 56px;
  height: 46px;
  color: var(--chat-leaf, #B4532A);
  margin-bottom: 18px;
  pointer-events: none;
}
.cover-mark-btn {
  pointer-events: auto;
  border: 0;
  padding: 0;
  background: transparent;
  cursor: pointer;
  transition: transform 220ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
@media (hover: hover) {
  .cover-mark-btn:hover { transform: translateY(-2px) rotate(-3deg) }
}
.cover-mark-btn:active { transform: rotate(2deg) }
.cover-mark :deep(svg) { width: 100%; height: 100% }

.compass {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: min(100%, 560px);
  gap: 8px;
}
.compass svg, .begin svg {
  flex: none;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.compass .neighbor {
  flex: 1 1 26%;
  min-width: 0;
  min-height: 52px;
  display: inline-flex;
  align-items: center;
  justify-content: flex-start;
  gap: 4px;
  padding: 6px 8px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--chat-faint, var(--zz-ink-faint));
  font: 400 clamp(13px, 3.4vw, 15px)/1.35 var(--chat-serif);
  cursor: pointer;
  transition: color 150ms var(--zz-ease), background-color 150ms var(--zz-ease);
}
.compass .neighbor:last-child { flex-direction: row-reverse }
.compass .neighbor svg { width: 15px; height: 15px }
.neighbor span { max-width: 5em; text-wrap: balance }
@media (hover: hover) {
  .compass .neighbor:hover { color: var(--chat-ink); background: var(--zz-wash) }
}
.compass .enter {
  flex: 0 0 48%;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  padding: 12px 6px;
  border: 0;
  border-radius: 14px;
  background: transparent;
  color: var(--chat-ink);
  cursor: pointer;
}
.enter strong {
  font: 500 min(48px, 12vw, calc(36vw / var(--letters)), calc(200px / var(--letters)))/1.2 var(--chat-serif);
  letter-spacing: .12em;
  padding-left: .12em;
  white-space: nowrap;
  color: var(--chat-ink);
}
.enter strong b { display: inline-block; font: inherit; letter-spacing: inherit }
.entry-cue {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  max-width: 100%;
  padding: 4px 12px;
  border-radius: 999px;
  border: 1px solid var(--chat-frame, var(--zz-line));
  background: var(--chat-lift, var(--zz-canvas));
  color: var(--chat-quiet);
  box-shadow: var(--zz-elev-card);
  font: 450 13px/1.35 var(--sans);
  transition: border-color 150ms var(--zz-ease), color 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease);
}
.entry-cue svg { width: 14px; height: 14px }
@media (hover: hover) {
  .compass .enter:hover .entry-cue {
    color: var(--chat-ink);
    border-color: var(--zz-line-strong);
    box-shadow: var(--zz-elev-card-hover);
  }
}
.landing {
  flex: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding-bottom: max(12px, var(--chat-safe));
}
.begin {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: min(260px, 84vw);
  min-height: 48px;
  padding: 0 22px;
  border: 0;
  border-radius: 12px;
  background: var(--chat-send, #181715);
  color: var(--chat-on-send, #FFFFFF);
  box-shadow: var(--zz-elev-keycap);
  font: 550 15.5px/1.3 var(--sans);
  letter-spacing: .04em;
  cursor: pointer;
  transition: transform 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease);
}
.begin:disabled { opacity: .5; cursor: default }
.begin svg { width: 17px; height: 17px; transition: transform 160ms var(--zz-ease) }
@media (hover: hover) {
  .begin:enabled:hover { transform: translateY(-1px) }
  .begin:enabled:hover svg { transform: translateX(2px) }
}
.begin:enabled:active { transform: translateY(1px); box-shadow: var(--zz-elev-keycap-pressed) }
.alternates { display: flex; align-items: center; gap: 12px }
.text-link {
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 10px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: var(--chat-quiet);
  font: 450 13.5px/1.3 var(--sans);
  cursor: pointer;
  transition: color 150ms var(--zz-ease), background-color 150ms var(--zz-ease);
}
@media (hover: hover) {
  .text-link:hover { color: var(--chat-ink); background: var(--zz-wash) }
}
@media (max-height: 550px) {
  .cover-mark { width: 40px; height: 32px; margin-bottom: 10px }
  .start-center { padding-bottom: 12px }
}
@media (prefers-reduced-motion: reduce) {
  .compass .neighbor, .entry-cue, .begin, .begin svg, .text-link { transition: none }
  .genre-swap-enter-active, .genre-swap-leave-active { transition: none !important }
}
.genre-swap-enter-active, .genre-swap-leave-active {
  transition: opacity 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1)), transform 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
.genre-swap-enter-from { opacity: 0; transform: translateY(4px) }
.genre-swap-leave-to { opacity: 0; transform: translateY(-4px) }
</style>
