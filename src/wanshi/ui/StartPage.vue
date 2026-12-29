<script lang="ts">
declare const __HOME_GENRES__: readonly import('../text/catalog/entry').GenreHeading[]
let retainedId: string | undefined
</script>
<script setup lang="ts">
import SeedPlate from './edition/SeedPlate.vue'
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import { Archive, ArrowRight, ChevronDown, Settings2, Bookmark, X, CirclePlus, Sparkles, PanelLeft } from './icons'
import type { MechanismId } from '../text/mechanisms'

const props = withDefaults(defineProps<{
  sceneAllowed?: boolean
  startFresh?: boolean
  canResume: boolean
  resumeCount?: number
  resumeOpening?: boolean
  resumeName: string
  model?: string
  initialGenre?: string
}>(), { sceneAllowed: true })

const emit = defineEmits<{
  browse: [id: string, pickOnly?: boolean, mode?: MechanismId]
  resume: []
  saves: []
  settings: []
  model: []
  back: []
}>()

const choices = __HOME_GENRES__
const middle = Math.floor(choices.length / 2)
const genres = [...choices.slice(middle), { id: '', label: '种种', category: '' }, ...choices.slice(0, middle)]
const initial = props.initialGenre ?? retainedId
const index = ref(Math.max(0, initial ? genres.findIndex(g => g.id === initial) : middle))
const reel = ref<HTMLElement>()
const selected = computed(() => genres[index.value])

let goal = index.value
let press: { id: number; x: number; y: number; from: number; prior: number; target: number; nx: number; ny: number; stamp: number; v: number; pan: boolean } | undefined
let suppress = false
let threshold = 0

const wrap = (i: number) => ((i % genres.length) + genres.length) % genres.length
const nearby = (i: number) => genres[wrap(index.value + i)]

function to(t: number) {
  index.value = wrap(t)
  goal = t
}

function align(i: number) {
  const at = Math.round(goal)
  to(at + wrap(i - at + middle) - middle)
}

function step(by: number) {
  if (press) return
  to(goal + by)
}

function keyboard(e: KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || press) return
  if ((e.target as HTMLElement)?.closest('form,dialog,[contenteditable]')) return
  if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
    e.preventDefault()
    step(e.key === 'ArrowRight' ? 1 : -1)
  }
  if (e.key === 'Home') {
    e.preventDefault()
    align(middle)
  }
}

function seedCue(e: Event) {
  const { open, id } = (e as CustomEvent<{ open: boolean; id: string }>).detail
  if (open && id) {
    const i = genres.findIndex(g => g.id === id)
    if (i >= 0) align(i)
  }
}

function pointer(e: PointerEvent) {
  if (e.button !== 0 || !reel.value || !e.isPrimary || press) return
  suppress = false
  press = { id: e.pointerId, x: e.clientX, y: e.clientY, from: goal, prior: goal, target: goal, nx: e.clientX, ny: e.clientY, stamp: e.timeStamp, v: 0, pan: false }
}

function drag(e: PointerEvent) {
  const p = press
  if (!p || p.id !== e.pointerId) return
  const dx = e.clientX - p.x
  const dy = e.clientY - p.y
  if (!p.pan) {
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return
    if (Math.abs(dy) > Math.abs(dx) * 1.1) { press = undefined; suppress = true; to(goal); return }
    p.pan = true
    suppress = true
    p.from = goal
    if (e.type === 'pointermove') reel.value?.setPointerCapture(e.pointerId)
  }
  const now = e.timeStamp
  const dt = now - p.stamp
  if (dt > 0) p.v = .55 * p.v + .45 * (p.nx - e.clientX) / Math.max(6, dt)
  p.nx = e.clientX
  p.stamp = now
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

function interrupt() {
  if (!press) return
  const p = press
  press = undefined
  suppress = true
  if (reel.value?.hasPointerCapture(p.id)) reel.value.releasePointerCapture(p.id)
  if (p.pan) to(p.prior)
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

function depart(e: Event) {
  const id = (e as CustomEvent<string>).detail
  const i = genres.findIndex(g => g.id === id)
  if (i >= 0) align(i)
}

onMounted(() => {
  window.addEventListener('blur', interrupt)
  window.addEventListener('zz:first-breath', depart)
  window.addEventListener('zz:seed-cue', seedCue)
})

onBeforeUnmount(() => {
  window.removeEventListener('blur', interrupt)
  window.removeEventListener('zz:first-breath', depart)
  window.removeEventListener('zz:seed-cue', seedCue)
  retainedId = selected.value?.id
})

const menu = ref<HTMLDialogElement>()
const featured = choices.find(g => g.id === 'criminal-investigation') ?? choices[0]
const fresh = ref(!!props.startFresh)
const returning = computed(() => props.canResume && !fresh.value && !selected.value.id)

function newEdition() {
  fresh.value = true
  align(middle)
}

const featuredMode = featured.id === 'criminal-investigation' ? 'time-loop' : undefined
const modelName = computed(() => props.model && props.model !== '配置模型接口' ? props.model : '模型')

function submit() {
  if (returning.value) { emit('resume'); return }
  emit('browse', selected.value.id || featured.id, false, selected.value.id ? undefined : featuredMode)
}

function pickGenre() {
  emit('browse', '', true)
}

function go(action: 'settings' | 'saves' | 'model' | 'resume') {
  menu.value?.close()
  if (action === 'settings') emit('settings')
  if (action === 'saves') emit('saves')
  if (action === 'resume') emit('resume')
  if (action === 'model') emit('model')
}
</script>

<template>
  <section class="landfall" @keydown="keyboard">
    <header class="skyline">
      <button type="button" class="keycap-btn" aria-label="返回对话" @click="emit('back')">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="M19 12H5m6-6-6 6 6 6" /></svg>
      </button>
      <button type="button" class="model" aria-label="选择模型" :title="modelName" @click="emit('model')">
        <span>{{ modelName }}</span>
        <ChevronDown />
      </button>
      <button type="button" class="keycap-btn" aria-label="打开菜单" @click="menu?.showModal()">
        <PanelLeft />
      </button>
    </header>

    <div class="rail" ref="reel" tabindex="0" aria-label="左右滑动题名或使用方向键切换题材" role="group"
      @wheel="wheel" @pointerdown="pointer" @pointermove="drag" @pointerup="settle"
      @pointercancel="settle($event, true)" @lostpointercapture.self="settle($event, true)" @click.capture="guard">
      <div class="cover-mark" aria-hidden="true"><SeedPlate /></div>
      <div class="compass">
        <button type="button" class="neighbor" aria-label="上一个题材" @click="step(-1)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m15 5-7 7 7 7" /></svg>
          <span>{{ nearby(-1).label }}</span>
        </button>
        <button type="button" class="enter" :data-index="index" aria-live="polite"
          :aria-label="returning ? '接着聊：' + resumeName : '选择题材：' + (selected.id ? selected.label : featured.label)"
          @click="returning ? emit('resume') : pickGenre()">
          <strong :style="{ '--letters': selected.label.length }"><b>{{ selected.label }}</b></strong>
          <span v-if="returning" class="entry-cue ribbon"><Bookmark /><span>{{ resumeName }}</span></span>
          <span v-else class="entry-cue">{{ selected.id ? '全部题材' : featured.label + (featuredMode ? ' · 时间循环' : '') }}<ChevronDown /></span>
        </button>
        <button type="button" class="neighbor" aria-label="下一个题材" @click="step(1)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><path d="m9 5 7 7-7 7" /></svg>
          <span>{{ nearby(1).label }}</span>
        </button>
      </div>
    </div>

    <div class="landing">
      <button type="button" class="begin" @click="submit">
        <span>{{ returning ? (resumeOpening ? '继续开局' : '接着聊') : '开始故事' }}</span>
        <ArrowRight />
      </button>
      <div v-if="canResume" class="alternates">
        <button v-if="returning" type="button" @click="newEdition"><CirclePlus />新故事</button>
        <button v-else type="button" class="reopen" @click="emit('resume')"><Bookmark /><span>{{ resumeName }}</span>{{ resumeOpening ? '继续开局' : '接着聊' }}</button>
        <button v-if="resumeCount && resumeCount > 1" type="button" @click="emit('saves')">全部存档</button>
      </div>
      <button v-else-if="selected.id" type="button" class="back-cover" @click="align(middle)">回到种种</button>
    </div>

    <dialog ref="menu" aria-label="菜单" @click.self="menu?.close()">
      <nav>
        <div class="menu-head">
          <strong>种种</strong>
          <button type="button" aria-label="关闭菜单" class="keycap-btn" @click="menu?.close()"><X /></button>
        </div>
        <button type="button" @click="menu?.close(); pickGenre()"><CirclePlus />开始新的人生</button>
        <button v-if="canResume" type="button" @click="go('resume')"><Bookmark />接着聊</button>
        <button type="button" @click="go('saves')"><Archive />存档管理</button>
        <button type="button" @click="go('model')"><Sparkles />模型</button>
        <button type="button" class="preferences" @click="go('settings')"><Settings2 />设置</button>
      </nav>
    </dialog>
  </section>
</template>

<style scoped>
.landfall {
  position: relative;
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 360px;
  overflow: hidden;
  background: var(--chat-paper, var(--zz-canvas, #FFFFFF));
  color: var(--chat-ink, var(--zz-ink, #171717));
  --wharf: clamp(16px, 4vw, 32px);
  font-family: var(--sans);
  --serif: "Songti SC", "STSong", "Noto Serif CJK SC", "Source Han Serif SC", "SimSun", serif;
}

.landfall svg {
  flex: none;
  width: 18px;
  height: 18px;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.skyline {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: max(12px, env(safe-area-inset-top)) var(--wharf) 8px;
}

.keycap-btn {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 9px;
  border: 1px solid var(--chat-frame, var(--zz-line));
  background: var(--chat-lift, var(--zz-canvas));
  color: var(--chat-quiet, var(--zz-ink-soft));
  box-shadow: var(--zz-elev-card);
  cursor: pointer;
  touch-action: manipulation;
  transition: border-color 150ms var(--zz-ease), color 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease), transform 150ms var(--zz-ease);
}

.keycap-btn svg { width: 17px; height: 17px }

@media (hover: hover) {
  .keycap-btn:hover {
    color: var(--chat-ink);
    border-color: var(--zz-line-strong);
    box-shadow: var(--zz-elev-card-hover);
    transform: translateY(-0.5px);
  }
}

.keycap-btn:active {
  box-shadow: var(--zz-elev-recessed);
  transform: translateY(1px);
}

.skyline .model {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  min-width: 0;
  max-width: min(52vw, 240px);
  height: 32px;
  padding: 0 12px;
  border-radius: 9px;
  border: 1px solid var(--chat-frame, var(--zz-line));
  background: var(--chat-lift, var(--zz-canvas));
  color: var(--chat-quiet);
  box-shadow: var(--zz-elev-card);
  font: 500 13px/1 var(--sans);
  cursor: pointer;
  transition: border-color 150ms var(--zz-ease), color 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease);
}

.model span, .ribbon span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.model svg { width: 14px; height: 14px }

@media (hover: hover) {
  .skyline .model:hover {
    color: var(--chat-ink);
    border-color: var(--zz-line-strong);
  }
}

.rail {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  user-select: none;
  -webkit-user-select: none;
  touch-action: pan-y;
  cursor: grab;
  padding: 0 var(--wharf);
}

.rail:active { cursor: grabbing }
.rail:focus-visible { outline: 2px solid var(--chat-leaf, #B4532A); outline-offset: -4px }

.cover-mark {
  width: 52px;
  height: 42px;
  color: var(--chat-leaf, #B4532A);
  margin-bottom: 18px;
  pointer-events: none;
}

.cover-mark :deep(svg) { width: 100%; height: 100% }

.compass {
  display: flex;
  align-items: center;
  justify-content: space-between;
  width: min(100%, 560px);
  gap: 8px;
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
  font: 400 clamp(13px, 3.4vw, 15px)/1.35 var(--serif);
  cursor: pointer;
  transition: color 150ms var(--zz-ease), background-color 150ms var(--zz-ease);
}

.compass .neighbor:last-child { flex-direction: row-reverse }
.compass .neighbor svg { width: 15px; height: 15px }
.neighbor span { max-width: 5em; text-wrap: balance }

@media (hover: hover) {
  .compass .neighbor:hover {
    color: var(--chat-ink);
    background: var(--zz-wash);
  }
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
  font: 500 min(48px, 12vw, calc(36vw / var(--letters)), calc(200px / var(--letters)))/1.2 var(--serif);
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
  width: min(100% - var(--wharf) * 2, 420px);
  align-self: center;
  padding-bottom: max(clamp(32px, 9dvh, 72px), env(safe-area-inset-bottom));
  gap: 10px;
}

.landfall .begin {
  position: relative;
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

.begin svg { width: 17px; height: 17px; transition: transform 160ms var(--zz-ease) }

@media (hover: hover) {
  .landfall .begin:hover { transform: translateY(-1px) }
  .landfall .begin:hover svg { transform: translateX(2px) }
}

.landfall .begin:active {
  transform: translateY(1px);
  box-shadow: var(--zz-elev-keycap-pressed);
}

.alternates {
  display: flex;
  align-items: center;
  gap: 12px;
}

.landfall .alternates button,
.landfall .back-cover {
  display: inline-flex;
  align-items: center;
  gap: 5px;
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

.alternates svg { width: 15px; height: 15px }
.alternates .reopen span { max-width: min(30vw, 160px); white-space: nowrap; text-overflow: ellipsis; overflow: hidden }

@media (hover: hover) {
  .landfall .alternates button:hover,
  .landfall .back-cover:hover {
    color: var(--chat-ink);
    background: var(--zz-wash);
  }
}

.landfall button:focus-visible {
  outline: 2px solid var(--chat-leaf, #B4532A);
  outline-offset: 2px;
}

dialog {
  border: 0;
  padding: 0;
  margin: 0;
  width: min(84vw, 300px);
  height: 100dvh;
  max-height: none;
  max-width: none;
  color: var(--chat-ink);
  background: var(--chat-panel, var(--zz-chrome));
  border-right: 1px solid var(--chat-frame, var(--zz-line));
  border-radius: 0 16px 16px 0;
  box-shadow: 0 8px 32px rgba(0, 0, 0, .12);
}

dialog::backdrop { background: rgba(22, 21, 19, .36) }

nav {
  min-height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: calc(14px + env(safe-area-inset-top)) 14px max(16px, env(safe-area-inset-bottom));
}

.menu-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 2px 0 10px;
  margin-bottom: 12px;
}

.menu-head strong {
  font: 600 18px/1.3 var(--serif);
  letter-spacing: .1em;
}

.menu-head .keycap-btn { width: 32px; height: 32px }

nav > button {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 12px;
  min-height: 44px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--chat-ink);
  font: 480 14.5px/1.4 var(--sans);
  cursor: pointer;
  transition: background-color 150ms var(--zz-ease);
}

nav > button svg { width: 17px; height: 17px; color: var(--chat-quiet) }

@media (hover: hover) {
  nav > button:hover { background: var(--zz-wash-strong) }
}

.preferences { margin-top: auto }

@media (max-height: 620px) {
  .cover-mark { width: 40px; height: 32px; margin-bottom: 10px }
  .landing { padding-bottom: max(20px, env(safe-area-inset-bottom)) }
}

@media (prefers-reduced-motion: reduce) {
  .landfall button, .begin svg, .entry-cue { transition: none }
}
</style>
