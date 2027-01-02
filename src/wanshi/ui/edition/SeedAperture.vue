<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, ref, watch } from 'vue'
import type { GameState, WidgetBlock } from '../../types'
import { activeSlot } from '../../core/storage'
import { pendingSeeds, seedRevision, viewingSeed } from '../../core/storySeed'
import {
  changeSeed,
  seedImage,
  seedRecords,
  type SeedKind,
  type SeedRecord,
} from '../../core/seedStore'
import type { SeedShape } from '../../core/seedShape'
import type { Diagram, Portrait, Quiz, SeedWidget } from '../../core/seedServices'
import { completedWidgets } from '../../protocol/widgetFence'
import { SHAPE_SPECS } from './seedShapes'
import { isXianxia } from '../../text/genreMeta'

const WidgetBlockView = defineAsyncComponent(() => import('../../protocol/WidgetBlock.vue'))
const ClanLedgerCard = defineAsyncComponent(() => import('../ClanLedgerCard.vue'))

const props = defineProps<{ state: GameState; streaming?: boolean }>()
const emit = defineEmits<{ send: [text: string] }>()

type FilterKey = 'all' | 'media' | 'play' | 'people' | 'liked' | 'clan'
type EntryItem =
  | {
      kind: 'seed'
      id: string
      seedKind: SeedKind
      title: string
      shape?: SeedShape
      at: number
      thumb?: string
      liked: boolean
      disliked: boolean
      record: SeedRecord
      wide?: boolean
    }
  | {
      kind: 'widget'
      id: string
      title: string
      shape: SeedShape
      at: number
      block: WidgetBlock
      isLatest: boolean
    }

const rootEl = ref<HTMLElement | null>(null)
const mode = ref<'closed' | 'open' | 'window'>('closed')
const filter = ref<FilterKey>('all')

const records = ref<SeedRecord[]>([])
const recordMeta = ref<Map<string, { title: string; thumb?: string }>>(new Map())
const activeId = ref('')
const mediaUrl = ref('')
const parsedJson = ref<Portrait | Quiz | Diagram | SeedWidget | null>(null)
const quizPicked = ref<number | null>(null)
const activeNode = ref(0)

const clipId = `seed-clip-${Math.random().toString(36).slice(2, 8)}`
const isOpen = computed(() => mode.value !== 'closed')
const isWindow = computed(() => mode.value === 'window')

const slotId = computed(() => activeSlot()?.id ?? '')
const branchId = computed(() => activeSlot()?.branchId ?? '')
const startBoundary = computed(() => (props.state.timeline?.boundary ?? -1) + 1)

const visibleMsgIds = computed(() =>
  new Set(props.state.messages.slice(startBoundary.value).map((m) => m.id).filter(Boolean) as string[]),
)

const readyRecords = computed(() =>
  records.value
    .filter((r) => (r.key[2].startsWith('disc:') || visibleMsgIds.value.has(r.key[2])) && r.state === 'ready')
    .sort((a, b) => b.at - a.at),
)

// Incremental cache so 200+ turn games only scan changed messages (O(1) per turn).
const widgetScanCache = new Map<string, { len: number; items: { title: string; code: string }[] }>()
const liveWidgets = computed<EntryItem[]>(() => {
  const msgs = props.state.messages
  const list: EntryItem[] = []
  let lastAssistantIdx = -1
  for (let i = msgs.length - 1; i >= startBoundary.value; i--) {
    if (msgs[i].role === 'assistant' && msgs[i].turnKind !== 'system') {
      lastAssistantIdx = i
      break
    }
  }
  const seenKeys = new Set<string>()
  for (let i = msgs.length - 1; i >= startBoundary.value; i--) {
    const m = msgs[i]
    if (m.role !== 'assistant' || m.turnKind === 'system' || !m.content) continue
    const cacheKey = `${m.id ?? i}`
    seenKeys.add(cacheKey)
    let cached = widgetScanCache.get(cacheKey)
    if (!cached || cached.len !== m.content.length) {
      cached = { len: m.content.length, items: completedWidgets(m.content) }
      widgetScanCache.set(cacheKey, cached)
    }
    const found = cached.items
    for (let j = found.length - 1; j >= 0; j--) {
      const w = found[j]
      if (!w.code.trim()) continue
      const block: WidgetBlock = {
        id: 1_000_000 + i * 100 + j,
        type: 'widget',
        title: w.title || '交互组件',
        code: w.code,
        streaming: false,
      }
      list.push({
        kind: 'widget',
        id: `w:${m.id ?? i}:${j}`,
        title: block.title,
        shape: 'square',
        at: i * 1000 + j,
        block,
        isLatest: i === lastAssistantIdx,
      })
    }
  }
  if (widgetScanCache.size > seenKeys.size + 32) {
    for (const k of widgetScanCache.keys()) {
      if (!seenKeys.has(k)) widgetScanCache.delete(k)
    }
  }
  return list
})

const kindShort: Record<SeedKind, string> = {
  画一张: '插图',
  短片: '短片',
  朗读: '朗读',
  人物卡: '人物',
  小游戏: '小测',
  可视化: '线索',
  组件: '互动',
}

const showClanTab = computed(() => isXianxia(props.state.genre) && props.state.phase === 'life')
watch(showClanTab, (ok) => { if (!ok && filter.value === 'clan') filter.value = 'all' })
const filters = computed<{ id: FilterKey; label: string }[]>(() => [
  { id: 'all', label: '全部' },
  { id: 'media', label: '图影' },
  { id: 'play', label: '互动' },
  { id: 'people', label: '人物' },
  ...(showClanTab.value ? [{ id: 'clan' as const, label: '宗族' }] : []),
  { id: 'liked', label: '收藏' },
])

const allEntries = computed<EntryItem[]>(() => {
  const seedItems: EntryItem[] = readyRecords.value.map((r) => {
    const seedKind = r.kind ?? '画一张'
    const meta = recordMeta.value.get(r.key[2])
    return {
      kind: 'seed',
      id: r.key[2],
      seedKind,
      title: meta?.title || kindShort[seedKind],
      shape: r.shape,
      at: r.at,
      thumb: meta?.thumb,
      liked: Boolean(r.liked),
      disliked: Boolean(r.disliked),
      record: r,
      wide: seedKind === '朗读',
    }
  })
  return [...seedItems, ...liveWidgets.value].sort((a, b) => b.at - a.at)
})

const windowEntries = computed<EntryItem[]>(() =>
  allEntries.value.filter((item) => {
    if (filter.value === 'all') return true
    if (item.kind === 'widget') return filter.value === 'play'
    if (filter.value === 'liked') return item.liked
    if (filter.value === 'media') return item.seedKind === '画一张' || item.seedKind === '短片'
    if (filter.value === 'play') return item.seedKind === '可视化' || item.seedKind === '小游戏' || item.seedKind === '朗读' || item.seedKind === '组件'
    if (filter.value === 'people') return item.seedKind === '人物卡'
    return true
  }),
)

const isPending = computed(() => pendingSeeds.value.size > 0)
const hasUnseen = computed(() => readyRecords.value.some((r) => !r.seen))

const currentEntry = computed<EntryItem | undefined>(() => {
  if (!allEntries.value.length) return undefined
  return allEntries.value.find((e) => e.id === activeId.value) ?? allEntries.value[0]
})

const currentRecord = computed<SeedRecord | undefined>(() =>
  currentEntry.value?.kind === 'seed' ? currentEntry.value.record : undefined,
)

const activeShapeId = computed<SeedShape>(() => {
  if (mode.value === 'closed') return 'circle'
  if (mode.value === 'window') return 'square'
  const raw = currentEntry.value?.shape
  if (!raw || raw === 'fan' || raw === 'bubble') return 'square'
  return raw
})

const isWidgetEntry = computed(() =>
  currentEntry.value?.kind === 'widget' || currentRecord.value?.kind === '组件',
)

const currentSeedWidgetBlock = computed<WidgetBlock | null>(() => {
  const rec = currentRecord.value
  const data = parsedJson.value
  if (!rec || rec.kind !== '组件' || !data || !('code' in data) || !data.code.trim()) return null
  return {
    id: 2_000_000 + Math.abs(rec.at % 1_000_000),
    type: 'widget',
    title: data.title || '交互组件',
    code: data.code,
    streaming: false,
  }
})

const spec = computed(() => SHAPE_SPECS[activeShapeId.value])

const stageStyle = computed(() => {
  if (mode.value === 'closed') return { width: '40px', height: '40px' }
  if (mode.value === 'window') {
    return {
      width: 'min(calc(100% - 24px), 520px)',
      height: 'min(62dvh, 480px)',
    }
  }
  if (isWidgetEntry.value) {
    return {
      width: 'min(calc(100% - 24px), 520px)',
      height: 'min(56dvh, 440px)',
    }
  }
  return {
    width: `min(calc(100% - 28px), ${spec.value.width}px)`,
    height: `min(44dvh, ${spec.value.height}px)`,
  }
})

const contentStyle = computed(() => ({
  padding: `${spec.value.padY}px ${spec.value.padX}px`,
  transform: mode.value === 'open' && spec.value.offsetY ? `translateY(${spec.value.offsetY}px)` : undefined,
}))

function clearThumbs() {
  for (const entry of recordMeta.value.values()) {
    if (entry.thumb) URL.revokeObjectURL(entry.thumb)
  }
  recordMeta.value.clear()
}

function clearMedia() {
  if (mediaUrl.value) {
    URL.revokeObjectURL(mediaUrl.value)
    mediaUrl.value = ''
  }
  parsedJson.value = null
  quizPicked.value = null
  activeNode.value = 0
}

function close() {
  mode.value = 'closed'
}

function openEntry(entry: EntryItem) {
  activeId.value = entry.id
  mode.value = 'open'
}

function forwardWidgetSend(text: string) {
  close()
  emit('send', text)
}

let hydrateSeq = 0
let loadSeq = 0

async function hydrateCardMeta(list: SeedRecord[]) {
  const seq = ++hydrateSeq
  const activeIds = new Set<string>()
  const targets = list.filter((r) => r.state === 'ready').slice(0, 24)
  for (const r of targets) activeIds.add(r.key[2])

  // Keep already-hydrated metadata & live blob URLs; revoke only removed/retired ones.
  const next = new Map<string, { title: string; thumb?: string }>()
  for (const [id, meta] of recordMeta.value.entries()) {
    if (activeIds.has(id)) next.set(id, meta)
    else if (meta.thumb) URL.revokeObjectURL(meta.thumb)
  }

  let changed = next.size !== recordMeta.value.size
  for (const r of targets) {
    const id = r.key[2]
    if (next.has(id)) continue
    const kind = r.kind ?? '画一张'
    const blob = await seedImage(r.key).catch(() => undefined)
    if (seq !== hydrateSeq) return
    if (!blob) continue
    if (kind === '画一张' || kind === '短片') {
      next.set(id, { title: kindShort[kind], thumb: kind === '画一张' ? URL.createObjectURL(blob) : undefined })
    } else {
      try {
        const data = JSON.parse(await blob.text()) as Partial<Portrait & Quiz & Diagram>
        const title = data.title || data.name || (data.question ? data.question.slice(0, 14) : kindShort[kind])
        next.set(id, { title })
      } catch {
        next.set(id, { title: kindShort[kind] })
      }
    }
    changed = true
  }
  if (changed && seq === hydrateSeq) recordMeta.value = next
}

async function refreshList() {
  if (!slotId.value) {
    hydrateSeq++
    records.value = []
    clearThumbs()
    return
  }
  const prevId = currentEntry.value?.id
  const list = await seedRecords(slotId.value, branchId.value).catch(() => [] as SeedRecord[])
  records.value = list
  // Hydrate thumbnails/titles only when gallery or open view actually needs them.
  if (isOpen.value) void hydrateCardMeta(list)
  if (isOpen.value && prevId) {
    activeId.value = prevId
  } else if (!prevId && allEntries.value.length) {
    activeId.value = allEntries.value[0].id
  }
}

async function loadRecord(rec: SeedRecord | undefined) {
  const seq = ++loadSeq
  clearMedia()
  if (!rec || mode.value !== 'open') {
    viewingSeed.value = ''
    return
  }
  viewingSeed.value = rec.key[2]
  if (!rec.seen) {
    void changeSeed(rec.key, { seen: true }).catch(() => {})
    rec.seen = true
  }
  const blob = await seedImage(rec.key).catch(() => undefined)
  if (seq !== loadSeq || !blob) return
  const kind = rec.kind ?? '画一张'
  if (kind === '人物卡' || kind === '小游戏' || kind === '可视化' || kind === '组件') {
    try {
      const parsed = JSON.parse(await blob.text())
      if (seq === loadSeq) parsedJson.value = parsed
    } catch {
      if (seq === loadSeq) parsedJson.value = null
    }
  } else {
    const url = URL.createObjectURL(blob)
    if (seq !== loadSeq) {
      URL.revokeObjectURL(url)
      return
    }
    mediaUrl.value = url
  }
}

async function vote(rec: SeedRecord, kind: 'liked' | 'disliked') {
  const nextLike = kind === 'liked' ? !rec.liked : false
  const nextDislike = kind === 'disliked' ? !rec.disliked : false
  await changeSeed(rec.key, { liked: nextLike, disliked: nextDislike }).catch(() => {})
  rec.liked = nextLike
  rec.disliked = nextDislike
  seedRevision.value++
}

/* ---------- Gestures: instant tap toggle, right-click / long-press opens Bento gallery ---------- */
let startX = 0
let startY = 0
let dragging = false
let longPressTimer: ReturnType<typeof setTimeout> | undefined
let longPressed = false

function clearPressTimer() {
  if (longPressTimer) {
    clearTimeout(longPressTimer)
    longPressTimer = undefined
  }
}

function onPointerDown(e: PointerEvent) {
  if (e.button !== 0) return
  startX = e.clientX
  startY = e.clientY
  dragging = true
  longPressed = false
  clearPressTimer()
  longPressTimer = setTimeout(() => {
    longPressed = true
    mode.value = mode.value === 'window' ? 'closed' : 'window'
  }, 420)
}

function onPointerMove(e: PointerEvent) {
  if (!dragging) return
  if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) clearPressTimer()
}

function onPointerUp(e: PointerEvent) {
  clearPressTimer()
  if (!dragging) return
  dragging = false
  const dx = e.clientX - startX
  const dy = e.clientY - startY
  const dist = Math.hypot(dx, dy)
  if (longPressed) return

  if (mode.value === 'closed') {
    if (dist < 14) mode.value = 'open'
    return
  }

  if (dy < -36 && Math.abs(dy) > Math.abs(dx)) {
    close()
    return
  }

  if (mode.value === 'open' && Math.abs(dx) > 44 && Math.abs(dx) > Math.abs(dy) && allEntries.value.length > 1) {
    const idx = allEntries.value.findIndex((x) => x.id === currentEntry.value?.id)
    const next = idx + (dx < 0 ? 1 : -1)
    if (next >= 0 && next < allEntries.value.length) activeId.value = allEntries.value[next].id
    return
  }

  if (mode.value === 'open' && dist < 14) close()
}

function onContextMenu(e: MouseEvent) {
  e.preventDefault()
  e.stopPropagation()
  clearPressTimer()
  dragging = false
  mode.value = mode.value === 'window' ? 'closed' : 'window'
}

function onOutsideDown(e: PointerEvent) {
  if (mode.value === 'closed' || !rootEl.value) return
  if (e.target instanceof Node && !rootEl.value.contains(e.target)) close()
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && isOpen.value) close()
}

watch(
  () => [slotId.value, branchId.value, seedRevision.value] as const,
  () => { void refreshList() },
  { immediate: true },
)

watch(
  () => [currentRecord.value?.key[2], mode.value] as const,
  () => {
    if (mode.value === 'window') void hydrateCardMeta(records.value)
    void loadRecord(currentRecord.value)
    if (mode.value === 'closed') viewingSeed.value = ''
  },
  { immediate: true },
)

watch(
  () => [slotId.value, branchId.value].join('/'),
  () => {
    hydrateSeq++
    loadSeq++
    widgetScanCache.clear()
    close()
    activeId.value = ''
  },
)

if (typeof window !== 'undefined') {
  window.addEventListener('keydown', onKeydown)
  document.addEventListener('pointerdown', onOutsideDown, true)
}

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') {
    window.removeEventListener('keydown', onKeydown)
    document.removeEventListener('pointerdown', onOutsideDown, true)
  }
  clearPressTimer()
  viewingSeed.value = ''
  clearMedia()
  clearThumbs()
})
</script>

<template>
  <div
    ref="rootEl"
    class="seed-aperture-shell"
    :class="{ 'is-open': isOpen, 'is-window': isWindow, 'is-pending': isPending }"
  >
    <svg class="seed-svg-defs" aria-hidden="true" width="0" height="0">
      <defs>
        <clipPath :id="clipId" clipPathUnits="objectBoundingBox">
          <path :d="spec.clipPath" />
        </clipPath>
      </defs>
    </svg>

    <div
      class="seed-aperture-stage"
      :style="stageStyle"
      role="button"
      :tabindex="isOpen ? -1 : 0"
      :aria-expanded="isOpen"
      :aria-label="isOpen ? '收起种子窗口' : '展开种子'"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="clearPressTimer(); dragging = false"
      @contextmenu.prevent="onContextMenu"
      @keydown.enter.prevent="mode = mode === 'closed' ? 'open' : 'closed'"
    >
      <div
        class="seed-aperture-surface"
        :style="mode === 'closed' || isWindow || (mode === 'open' && isWidgetEntry)
          ? undefined
          : { clipPath: `url(#${clipId})`, WebkitClipPath: `url(#${clipId})` }"
        :class="{ 'is-rect': isWindow || (mode === 'open' && isWidgetEntry), 'is-lens': mode === 'closed' }"
      >
        <div v-if="isWindow" class="seed-window" @pointerdown.stop>
          <div class="seed-window-head">
            <div class="seed-filter-bar" role="tablist" aria-label="筛选作品">
              <button
                v-for="f in filters"
                :key="f.id"
                type="button"
                role="tab"
                :aria-selected="filter === f.id"
                @click.stop="filter = f.id"
              >{{ f.label }}</button>
            </div>
          </div>

          <div v-if="filter === 'clan' && showClanTab" class="seed-clan-wrap">
            <ClanLedgerCard :state="props.state" />
          </div>

          <div v-else-if="windowEntries.length" class="seed-bento">
            <article
              v-for="item in windowEntries"
              :key="item.id"
              class="seed-tile"
              :class="{ 'is-wide': item.kind === 'seed' && item.wide }"
              @click.stop="openEntry(item)"
            >
              <img v-if="item.kind === 'seed' && item.thumb" :src="item.thumb" alt="" class="seed-tile-img" />
              <div v-else class="seed-tile-art">
                <b class="seed-tile-title">{{ item.title }}</b>
              </div>

              <div v-if="item.kind === 'seed'" class="seed-tile-votes" @click.stop>
                <button type="button" :aria-pressed="item.liked" @click.stop="vote(item.record, 'liked')">收藏</button>
                <button type="button" :aria-pressed="item.disliked" @click.stop="vote(item.record, 'disliked')">少看</button>
              </div>
            </article>
          </div>

          <div v-else class="seed-window-empty">
            <p v-if="isPending">生成中…</p>
            <p v-else>暂无作品</p>
          </div>
        </div>

        <div v-else-if="!currentEntry" class="aperture-empty" :style="contentStyle">
          <span v-if="isPending">生成中…</span>
          <span v-else>暂无作品</span>
        </div>

        <!-- FREE INTERACTIVE WIDGET (Rust WASM + sandboxed iframe + bidirectional state) -->
        <div
          v-else-if="currentEntry.kind === 'widget'"
          class="aperture-widget"
          :class="{ 'is-live': mode === 'open' }"
          @pointerdown.stop
        >
          <WidgetBlockView
            v-if="mode === 'open'"
            :block="currentEntry.block"
            :state="state"
            :historical="!currentEntry.isLatest"
            :reveal="true"
            :can-submit="currentEntry.isLatest && !streaming"
            @collapse="close"
            @send="forwardWidgetSend"
          />
        </div>

        <template v-else-if="currentRecord">
          <img
            v-if="(currentRecord.kind ?? '画一张') === '画一张' && mediaUrl"
            :src="mediaUrl"
            alt=""
            class="aperture-media"
            draggable="false"
          />
          <video
            v-else-if="currentRecord.kind === '短片' && mediaUrl"
            :src="mediaUrl"
            class="aperture-media"
            :controls="mode === 'open'"
            muted
            loop
            playsinline
          />
          <div v-else-if="currentRecord.kind === '朗读' && mediaUrl" class="aperture-audio" :style="contentStyle" @pointerdown.stop>
            <audio :src="mediaUrl" controls />
          </div>
          <div v-else-if="currentRecord.kind === '人物卡' && parsedJson && 'details' in parsedJson" class="aperture-card" :style="contentStyle">
            <h3>{{ parsedJson.name }}</h3>
            <dl>
              <div v-for="(item, idx) in parsedJson.details" :key="idx">
                <dt>{{ item.label }}</dt>
                <dd>{{ item.text }}</dd>
              </div>
            </dl>
          </div>
          <div v-else-if="currentRecord.kind === '小游戏' && parsedJson && 'options' in parsedJson" class="aperture-card" :style="contentStyle">
            <p class="aperture-q">{{ parsedJson.question }}</p>
            <div class="aperture-opts">
              <button
                v-for="(opt, idx) in parsedJson.options"
                :key="idx"
                type="button"
                :class="{
                  'is-right': quizPicked !== null && idx === parsedJson.answer,
                  'is-wrong': quizPicked === idx && idx !== parsedJson.answer,
                }"
                @pointerdown.stop
                @click.stop="quizPicked = idx"
              >{{ opt }}</button>
            </div>
            <p v-if="quizPicked !== null" class="aperture-exp">{{ parsedJson.explanation }}</p>
          </div>
          <div v-else-if="currentRecord.kind === '组件' && currentSeedWidgetBlock" class="aperture-widget" :class="{ 'is-live': mode === 'open' }" @pointerdown.stop>
            <WidgetBlockView
              v-if="mode === 'open'"
              :block="currentSeedWidgetBlock"
              :state="state"
              :historical="false"
              :reveal="true"
              :can-submit="!streaming"
              @collapse="close"
              @send="forwardWidgetSend"
            />
          </div>
          <div v-else-if="currentRecord.kind === '可视化' && parsedJson && 'nodes' in parsedJson" class="aperture-card" :style="contentStyle">
            <h3>{{ parsedJson.title }}</h3>
            <div class="aperture-nodes">
              <button
                v-for="(node, idx) in parsedJson.nodes"
                :key="idx"
                type="button"
                :aria-pressed="activeNode === idx"
                @pointerdown.stop
                @click.stop="activeNode = idx"
              >{{ node.label }}</button>
            </div>
            <p class="aperture-exp">{{ parsedJson.nodes[activeNode]?.text }}</p>
          </div>
        </template>
      </div>

      <svg v-if="mode === 'open' && !isWidgetEntry" class="seed-rim-svg" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        <path :d="spec.strokePath" class="seed-rim-outer" />
        <path :d="spec.strokePath" class="seed-rim-inner" />
      </svg>

      <i v-if="hasUnseen && mode === 'closed' && !isPending" class="seed-unseen-dot" aria-hidden="true" />
    </div>
  </div>
</template>

<style scoped>
.seed-svg-defs { position: absolute; width: 0; height: 0; overflow: hidden; pointer-events: none; }

.seed-aperture-shell {
  position: absolute;
  top: 3px;
  left: 0;
  right: 0;
  z-index: 40;
  display: flex;
  flex-direction: column;
  align-items: center;
  pointer-events: none;
  contain: layout style;
}
@media (max-width: 959px) {
  .seed-aperture-shell {
    top: 12px;
  }
}

.seed-aperture-stage {
  position: relative;
  pointer-events: auto;
  cursor: pointer;
  touch-action: none;
  user-select: none;
  border-radius: 999px;
  transition:
    width 210ms cubic-bezier(.22, 1, .36, 1),
    height 210ms cubic-bezier(.22, 1, .36, 1),
    filter 180ms cubic-bezier(.4, 0, .2, 1);
}
.seed-aperture-shell.is-open .seed-aperture-stage {
  filter: drop-shadow(0 16px 34px rgba(0, 0, 0, .15)) drop-shadow(0 3px 8px rgba(0, 0, 0, .06));
}
:global(:root[data-theme=night]) .seed-aperture-stage,
:global(:root[data-skin=night]) .seed-aperture-stage {
  filter: drop-shadow(0 8px 24px rgba(0, 0, 0, .62));
}
.seed-aperture-shell.is-pending:not(.is-open) .seed-aperture-stage {
  animation: seed-breath 1.4s cubic-bezier(.4, 0, .2, 1) infinite;
}
.seed-aperture-shell.is-pending:not(.is-open) .seed-aperture-surface.is-lens {
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--chat-ink, #1C1B19) 12%, transparent), 0 2px 10px rgba(28, 27, 25, .07);
}
@keyframes seed-breath {
  0%, 100% { transform: scale(1); }
  50% { transform: scale(1.06); }
}

.seed-aperture-surface {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--zz-glass-bg, rgba(255, 255, 255, .18));
  backdrop-filter: var(--zz-glass-blur, blur(4px) saturate(1.9) contrast(1.06));
  -webkit-backdrop-filter: var(--zz-glass-blur, blur(4px) saturate(1.9) contrast(1.06));
}
.seed-aperture-shell.is-open .seed-aperture-surface {
  background: var(--zz-glass-bg-strong, rgba(255, 255, 255, .72));
  backdrop-filter: blur(18px) saturate(1.6);
  -webkit-backdrop-filter: blur(18px) saturate(1.6);
}
/* Default visible glass circle across ALL themes/materials (natural, soft, night, paper tones) */
.seed-aperture-surface.is-lens {
  background: var(--zz-glass-bg, var(--chat-lift, rgba(255, 255, 255, .88)));
  backdrop-filter: var(--zz-glass-blur, blur(10px) saturate(1.4));
  -webkit-backdrop-filter: var(--zz-glass-blur, blur(10px) saturate(1.4));
  border: 1px solid var(--chat-frame, rgba(28, 27, 25, .12));
  box-shadow: 0 2px 10px rgba(28, 27, 25, .07);
  border-radius: 999px;
  box-sizing: border-box;
}
:global(:root[data-theme=night]) .seed-aperture-surface.is-lens,
:global(:root[data-skin=night]) .seed-aperture-surface.is-lens {
  background: var(--zz-glass-bg, rgba(28, 30, 36, .84));
  border-color: rgba(255, 255, 255, .18);
  box-shadow: 0 4px 14px rgba(0, 0, 0, .42);
}
/* Only let liquid-glass.ts take over transparently when it is actually mounted */
.seed-aperture-stage[data-liquid-glass] .seed-aperture-surface.is-lens {
  background: transparent;
  backdrop-filter: none;
  -webkit-backdrop-filter: none;
  border-color: transparent;
  box-shadow: none;
}
.seed-aperture-surface.is-rect {
  border-radius: 20px;
  border: 1px solid var(--zz-glass-border, rgba(255, 255, 255, .82));
  box-shadow: var(--zz-glass-bevel, inset 0 1px 0 rgba(255, 255, 255, .96));
}
:global(:root[data-theme=night]) .seed-aperture-surface,
:global(:root[data-skin=night]) .seed-aperture-surface {
  background: var(--zz-glass-bg, rgba(18, 20, 26, .24));
}
:global(:root[data-theme=night]) .seed-aperture-shell.is-open .seed-aperture-surface,
:global(:root[data-skin=night]) .seed-aperture-shell.is-open .seed-aperture-surface {
  background: var(--zz-glass-bg-strong, rgba(22, 24, 30, .74));
}

.seed-rim-svg { position: absolute; inset: 0; width: 100%; height: 100%; pointer-events: none; overflow: visible; }
.seed-rim-outer { fill: none; stroke: rgba(28, 27, 25, .10); stroke-width: 1.25; vector-effect: non-scaling-stroke; }
.seed-rim-inner { fill: none; stroke: url(#seed-prism-rim); stroke-width: 1.4; vector-effect: non-scaling-stroke; opacity: .9; }
:global(:root[data-theme=night]) .seed-rim-outer,
:global(:root[data-skin=night]) .seed-rim-outer { stroke: rgba(255, 255, 255, .20); }
:global(:root[data-theme=night]) .seed-rim-inner,
:global(:root[data-skin=night]) .seed-rim-inner { opacity: .68; }

.seed-unseen-dot {
  position: absolute;
  top: 2px;
  right: 2px;
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--chat-leaf, #B4532A);
  box-shadow: 0 0 0 2px var(--chat-paper, #FFFFFF);
  pointer-events: none;
}

.seed-window {
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  color: var(--chat-ink, #1C1B19);
  font-family: var(--sans);
  cursor: default;
}
.seed-clan-wrap {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 12px;
  box-sizing: border-box;
  -webkit-overflow-scrolling: touch;
}
.seed-clan-wrap::-webkit-scrollbar { display: none; }
.seed-window-head {
  display: flex;
  align-items: center;
  padding: 10px 12px;
  border-bottom: 1px solid var(--chat-rim, rgba(0, 0, 0, .06));
}
.seed-filter-bar { display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none; }
.seed-filter-bar::-webkit-scrollbar { display: none; }
.seed-filter-bar button {
  flex: none;
  height: 26px;
  padding: 0 10px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--chat-quiet, #66666B);
  font: 500 12.5px/1 var(--sans);
  cursor: pointer;
}
.seed-filter-bar button[aria-selected=true] { background: var(--chat-send, #18181B); color: var(--chat-on-send, #FFFFFF); }
.seed-bento {
  flex: 1 1 0;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: none;
  padding: 12px;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  grid-auto-rows: 112px;
  gap: 9px;
  -webkit-overflow-scrolling: touch;
}
.seed-bento::-webkit-scrollbar { display: none; }
.seed-tile {
  position: relative;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid var(--chat-rim, rgba(0, 0, 0, .07));
  background: color-mix(in srgb, var(--chat-ink, #1C1B19) 3.5%, var(--chat-lift, #FFFFFF));
  display: flex;
  cursor: pointer;
  transition: border-color 140ms ease;
}
.seed-tile:hover { border-color: var(--zz-line-strong, rgba(0, 0, 0, .18)); }
.seed-tile.is-wide { grid-column: span 2; height: 60px; align-self: start; }
.seed-tile-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.seed-tile-art { flex: 1 1 auto; padding: 12px; display: flex; align-items: center; justify-content: center; text-align: center; min-width: 0; }
.seed-tile.is-wide .seed-tile-art { justify-content: flex-start; text-align: left; }
.seed-tile-title {
  font: 540 13.5px/1.35 var(--sans);
  color: var(--chat-ink, #1C1B19);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.seed-tile.is-wide .seed-tile-title { -webkit-line-clamp: 1; }
.seed-tile-votes { position: absolute; top: 7px; right: 7px; z-index: 3; display: inline-flex; gap: 4px; opacity: 0; transition: opacity 140ms ease; }
.seed-tile:hover .seed-tile-votes,
.seed-tile-votes:has([aria-pressed=true]) { opacity: 1; }
.seed-tile-votes button { height: 22px; padding: 0 7px; border: 0; border-radius: 999px; background: rgba(255, 255, 255, .88); color: #1C1B19; font-size: 11px; cursor: pointer; }
.seed-tile-votes button[aria-pressed=true] { background: #1C1B19; color: #FFFFFF; }
.seed-window-empty { flex: 1 1 auto; display: grid; place-items: center; padding: 24px; text-align: center; font-size: 13px; color: var(--chat-quiet, #66666B); }

.aperture-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  text-align: center;
  color: var(--chat-quiet, #66666B);
  font: 400 13px/1.5 var(--sans);
  opacity: 0;
  transition: opacity 120ms ease;
}
.seed-aperture-shell.is-open .aperture-empty { opacity: 1; }

.aperture-widget {
  width: 100%;
  height: 100%;
  overflow: auto;
  cursor: default;
}
.aperture-media { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; }
.aperture-audio { position: absolute; inset: 0; display: grid; place-items: center; }
.aperture-audio audio { width: 100%; }

.aperture-card {
  position: absolute;
  inset: 0;
  overflow: auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 10px;
  color: var(--chat-ink, #1C1B19);
  font-family: var(--sans);
}
.aperture-card h3 { margin: 0; font: 600 16px/1.4 var(--chat-serif, serif); }
.aperture-card dl { margin: 0; display: flex; flex-direction: column; gap: 6px; }
.aperture-card dl > div { display: grid; grid-template-columns: 68px minmax(0, 1fr); gap: 8px; font-size: 13px; line-height: 1.5; }
.aperture-card dt { opacity: .62; }
.aperture-card dd { margin: 0; }
.aperture-q { margin: 0; font: 500 14.5px/1.5 var(--sans); }
.aperture-opts { display: flex; flex-direction: column; gap: 6px; }
.aperture-opts button {
  padding: 9px 12px;
  border-radius: 10px;
  border: 1px solid rgba(0, 0, 0, .12);
  background: transparent;
  color: inherit;
  text-align: left;
  font: 400 13px/1.4 var(--sans);
  cursor: pointer;
}
.aperture-opts button.is-right { border-color: #2f7d4c; background: rgba(47, 125, 76, .10); }
.aperture-opts button.is-wrong { border-color: #b4432a; background: rgba(180, 67, 42, .08); }
.aperture-nodes { display: flex; flex-wrap: wrap; gap: 6px; }
.aperture-nodes button { height: 28px; padding: 0 11px; border-radius: 999px; border: 1px solid rgba(0, 0, 0, .12); background: transparent; color: inherit; font-size: 12.5px; cursor: pointer; }
.aperture-nodes button[aria-pressed=true] { border-color: var(--chat-leaf, #B4532A); color: var(--chat-leaf, #B4532A); }
.aperture-exp { margin: 0; font-size: 13px; line-height: 1.55; opacity: .76; }

@media (prefers-reduced-motion: reduce) {
  .seed-aperture-stage,
  .aperture-empty { transition: none; animation: none; }
}
</style>
