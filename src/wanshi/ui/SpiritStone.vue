<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { describeRoot } from './spiritPattern'

interface StoneScene {
  select(label: string): void
  rotate(dx: number, dy: number): void
  resize(width: number, height: number): void
  draw(dt: number, still?: boolean): void
  dispose(): void
}

const props = defineProps<{ label: string; seed: number }>()
const stage = ref<HTMLElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const ready = ref(false)
const failed = ref(false)
const visible = ref(true)
const reducedMotion = ref(false)
const description = computed(() => describeRoot(props.label))
const hasChoice = computed(() => Boolean(props.label.trim()))
const activePigments = computed(() => hasChoice.value ? description.value.pigments : [])
const dragging = ref(false)

let scene: StoneScene | null = null
let destroyed = false
let raf: number | null = null
let lastFrame = 0
let resizeObserver: ResizeObserver | null = null
let intersectionObserver: IntersectionObserver | null = null
let motionQuery: MediaQueryList | null = null
let observedCanvas: HTMLCanvasElement | null = null
let pointer: { id: number; startX: number; startY: number; x: number; y: number; dragging: boolean } | null = null

function shouldAnimate() {
  return !!scene && ready.value && !failed.value && !reducedMotion.value && visible.value && document.visibilityState === 'visible' && hasChoice.value
}
function stopLoop() {
  if (raf !== null) cancelAnimationFrame(raf)
  raf = null
}
function tick(now: number) {
  raf = null
  if (!shouldAnimate()) return
  const dt = Math.min((now - lastFrame) / 1000, .05)
  lastFrame = now
  scene?.draw(dt)
  raf = requestAnimationFrame(tick)
}
function syncLoop() {
  if (shouldAnimate()) {
    if (raf === null) { lastFrame = performance.now(); raf = requestAnimationFrame(tick) }
  } else stopLoop()
}
function resize() {
  const el = stage.value
  if (!el || !scene) return
  const rect = el.getBoundingClientRect()
  scene.resize(rect.width, rect.height)
  scene.draw(0)
}
function onVisibility() { syncLoop() }
function onMotionChange() {
  reducedMotion.value = motionQuery?.matches || false
  if (reducedMotion.value) { stopLoop(); scene?.draw(0, true) } else syncLoop()
}
function onContextLost(event: Event) {
  event.preventDefault()
  failed.value = true
  ready.value = false
  stopLoop()
  scene?.dispose()
  scene = null
}

onMounted(async () => {
  motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = motionQuery.matches
  motionQuery.addEventListener('change', onMotionChange)
  document.addEventListener('visibilitychange', onVisibility)
  observedCanvas = canvas.value
  observedCanvas?.addEventListener('webglcontextlost', onContextLost)
  if (stage.value) {
    resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(stage.value)
    intersectionObserver = new IntersectionObserver(entries => {
      visible.value = entries[0]?.isIntersecting ?? true
      syncLoop()
    }, { threshold: .05 })
    intersectionObserver.observe(stage.value)
  }
  try {
    const { createStone } = await import('./stoneScene')
    if (destroyed || !canvas.value) return
    scene = createStone(canvas.value)
    scene.select(props.label)
    ready.value = true
    await nextTick()
    resize()
    scene.draw(0, true)
    syncLoop()
  } catch {
    if (destroyed) return
    failed.value = true
    ready.value = false
    scene?.dispose()
    scene = null
    stopLoop()
  }
})

watch(() => props.label, label => {
  scene?.select(label)
  if (reducedMotion.value || !label.trim()) scene?.draw(0, true)
  syncLoop()
})
watch(visible, syncLoop)

function endGesture(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId) return
  pointer = null
  dragging.value = false
  if (stage.value?.hasPointerCapture(event.pointerId)) stage.value.releasePointerCapture(event.pointerId)
}
function onPointerDown(event: PointerEvent) {
  if (event.button !== 0) return
  pointer = { id: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, dragging: false }
  dragging.value = false
  if (event.pointerType === 'mouse') stage.value?.setPointerCapture(event.pointerId)
}
function onPointerMove(event: PointerEvent) {
  if (!pointer || pointer.id !== event.pointerId || !scene) return
  if (event.pointerType === 'mouse' && (event.buttons & 1) === 0) { endGesture(event); return }
  const totalX = event.clientX - pointer.startX
  const totalY = event.clientY - pointer.startY
  if (!pointer.dragging) {
    if (Math.abs(totalY) > 9 && Math.abs(totalY) > Math.abs(totalX)) { pointer = null; return }
    if (Math.abs(totalX) > 6 && Math.abs(totalX) > Math.abs(totalY) * 1.1) {
      pointer.dragging = true
      dragging.value = true
      stage.value?.setPointerCapture(event.pointerId)
    }
  }
  if (!pointer.dragging) return
  event.preventDefault()
  scene.rotate(event.clientX - pointer.x, (event.clientY - pointer.y) * .3)
  pointer.x = event.clientX
  pointer.y = event.clientY
  scene.draw(0, reducedMotion.value)
}
function onPointerEnd(event: PointerEvent) {
  endGesture(event)
}
function onLostPointerCapture(event: PointerEvent) {
  if (event.target !== stage.value) return
  endGesture(event)
}
function onKeydown(event: KeyboardEvent) {
  if (!scene || !['ArrowLeft', 'ArrowRight'].includes(event.key)) return
  event.preventDefault()
  scene.rotate(event.key === 'ArrowLeft' ? -22 : 22, 0)
  scene.draw(0, reducedMotion.value)
}

onBeforeUnmount(() => {
  destroyed = true
  stopLoop()
  resizeObserver?.disconnect()
  intersectionObserver?.disconnect()
  motionQuery?.removeEventListener('change', onMotionChange)
  document.removeEventListener('visibilitychange', onVisibility)
  observedCanvas?.removeEventListener('webglcontextlost', onContextLost)
  scene?.dispose()
  scene = null
})
</script>

<template>
  <section class="spirit-stone" aria-label="测灵台">
    <div class="spirit-stone-heading">
      <span>测灵台</span>
      <span class="spirit-stone-choice" aria-live="polite">
        <i v-for="(pigment, index) in activePigments" :key="index" :style="{ '--vein': pigment.vein }" aria-hidden="true" />
        <span>{{ hasChoice ? label : '等待选择灵根' }}</span>
      </span>
    </div>
    <div
      ref="stage" class="spirit-stone-stage" :class="{ dragging, 'can-turn': ready && !failed }"
      :tabindex="ready && !failed ? 0 : undefined" role="group"
      :aria-label="ready && !failed ? '测灵石，可以横拖或按左右方向键转动' : '测灵石'"
      @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerEnd"
      @pointercancel="onPointerEnd" @lostpointercapture="onLostPointerCapture" @keydown="onKeydown"
    >
      <div class="spirit-stone-shadow" aria-hidden="true"></div>
      <canvas v-show="ready && !failed" ref="canvas" class="spirit-stone-canvas" aria-hidden="true"></canvas>
    </div>
    <p class="spirit-stone-hint">{{ failed ? '可正常选择灵根' : '横拖转石' }}</p>
  </section>
</template>

<style scoped>
.spirit-stone {
  position: relative;
  overflow: hidden;
  isolation: isolate;
  container-type: inline-size;
  margin: 0 0 .85rem;
  border: 1px solid var(--line);
  border-radius: 7px;
  color: var(--ink);
  background: var(--surface);
}
.spirit-stone::before {
  position: absolute;
  inset: 7px;
  z-index: -1;
  border: 1px solid var(--line);
  border-radius: 3px;
  content: '';
  pointer-events: none;
}
.spirit-stone-heading {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: .75rem;
  padding: .85rem 1rem 0;
  font-family: "Songti SC", "Noto Serif CJK SC", SimSun, serif;
  letter-spacing: .16em;
}
.spirit-stone-choice {
  display: flex;
  align-items: center;
  min-width: 0;
  gap: var(--sp-1);
  font: .78rem/1.45 system-ui, sans-serif;
  letter-spacing: .035em;
  color: var(--grey-7);
}
.spirit-stone-choice span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.spirit-stone-choice i {
  width: 5px;
  height: 5px;
  flex: none;
  border-radius: 50%;
  background: var(--vein);
}
.spirit-stone-stage {
  position: relative;
  width: min(100%, 440px);
  height: clamp(218px, 83cqi, 320px);
  margin-inline: auto;
  outline: none;
  touch-action: pan-y;
  user-select: none;
}
.spirit-stone-stage.can-turn { cursor: grab; }
.spirit-stone-stage.dragging { cursor: grabbing; }
.spirit-stone-stage:focus-visible { outline: 2px solid rgba(var(--accent-rgb),.5); outline-offset: -3px; border-radius: 6px; }
.spirit-stone-canvas { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
.spirit-stone-shadow {
  position: absolute;
  inset: auto 23% 3.5%;
  height: 14%;
  border-radius: 50%;
  background: radial-gradient(ellipse, #49372171, #725b3638 35%, transparent 70%);
  filter: blur(3px);
}
.spirit-stone-hint {
  margin: 0;
  padding: 0 1rem .8rem;
  text-align: center;
  color: var(--muted);
  font: .72rem/1.45 system-ui, sans-serif;
  letter-spacing: .1em;
}
</style>
