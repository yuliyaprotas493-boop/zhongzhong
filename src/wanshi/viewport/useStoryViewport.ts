import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue'
import { captureAnchor, findAnchorElement, measureAnchor, type ScrollAnchor } from './anchoring'
import { bindReadingSurface } from './surfaceBridge'
import { loadReadingPosition, saveReadingPosition } from './positionStorage'
import { shouldTreatKeyAsFeedScroll } from './scrollIntent'
import {
  ReadingOwner, adjacentLeaf, leafAt, readingMetrics, reflowAtEnd, savedIndex, turnSpace,
  type Leaf, type Placement, type StoryEntry
} from './readingFlow'

export interface ReadingSurface {
  feed: HTMLElement | null
  paper: HTMLElement | null
  menuButton: HTMLButtonElement | null
}

interface StoryPort<G extends StoryEntry> {
  surface: Readonly<Ref<ReadingSurface | null>>
  groups: G[]
  slot: () => string
  visible: () => boolean
  pending: () => boolean
  chat?: () => boolean
  overlay: () => boolean
}

const visible = (el: HTMLElement | null | undefined): el is HTMLElement => !!el?.isConnected && el.clientHeight > 0

/** One host owns the scroll position. The feed never writes to a sibling or
 * the window; scroll listeners publish bookmarks and navigation state, not corrections. */
export function useStoryViewport<G extends StoryEntry>(port: StoryPort<G>) {
  const owner = new ReadingOwner()
  const feed = computed(() => port.surface.value?.feed ?? null)
  const page = shallowRef<Leaf>({start:0})
  const rows = computed(() => port.groups.slice(page.value.start,page.value.end))
  const hasLater = computed(() => (page.value.end ?? Infinity) < port.groups.length)
  const showJump = ref(false)
  const readingGroup = ref<number>()
  let saved: ScrollAnchor | null = null
  let savedFor = ''
  let endBookmark: number | undefined
  let scrollFrame = 0
  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let latestTurn: HTMLElement | undefined
  let reserved = 0
  let width = 0
  let height = 0
  let lastType = ""
  let atEnd = false
  let highlight: HTMLElement | undefined
  let highlightTimer: ReturnType<typeof setTimeout> | undefined

  function cancelSave() {
    clearTimeout(saveTimer)
    saveTimer = undefined
  }
  function forgetHighlight() {
    clearTimeout(highlightTimer)
    highlight?.classList.remove('ed-search-hit')
    highlight = undefined
  }
  function interrupt() {
    owner.interrupt()
  }
  function forwardWheel(delta: number) {
    interrupt()
    feed.value?.scrollBy({top:delta,behavior:'instant'})
  }
  function wheel(event: WheelEvent) {
    if (event.deltaY && !event.ctrlKey) interrupt()
  }
  function keydown(event: KeyboardEvent) {
    if (!port.visible() || port.overlay() || event.defaultPrevented) return
    const target = event.target instanceof HTMLElement ? event.target : null
    if (shouldTreatKeyAsFeedScroll({ key:event.key,target,ctrlKey:event.ctrlKey,altKey:event.altKey,metaKey:event.metaKey })) interrupt()
  }
  function setReserve(pixels: number) {
    if (reserved === pixels) return
    reserved = pixels
    const paper = port.surface.value?.paper
    if (pixels) paper?.style.setProperty('--turn-space',pixels+'px')
    else paper?.style.removeProperty('--turn-space')
  }
  function releaseSpace() {
    latestTurn = undefined
    setReserve(0)
  }
  function fitResponse(el: HTMLElement) {
    const paper = port.surface.value?.paper
    if (!latestTurn || !paper) return
    if (!paper.contains(latestTurn)) { releaseSpace(); return }
    const occupied = paper.getBoundingClientRect().bottom - reserved - latestTurn.getBoundingClientRect().top
    setReserve(turnSpace(el.clientHeight,occupied))
  }
  function publish(el: HTMLElement) {
    const m = readingMetrics(el.scrollTop,el.clientHeight,el.scrollHeight,page.value,port.groups.length)
    atEnd = m.atEnd
    showJump.value = m.showJump
    const index = m.showJump ? findAnchorElement(el)?.dataset.groupIndex : undefined
    readingGroup.value = index === undefined ? undefined : Number(index)
  }
  function remember(el: HTMLElement) {
    const slot = port.slot()
    // An observed resize or scrollend is not a new choice of word. Picking
    // the first word of each new wrap causes cumulative line drift.
    if (!atEnd && savedFor === slot && saved?.line) {
      const match = measureAnchor(el,saved)
      if (match?.live && Math.abs(match.delta) <= 1) return
    }
    savedFor = slot
    endBookmark = atEnd ? el.scrollTop : undefined
    saved = atEnd ? null : captureAnchor(el)
  }
  function bookmark(el: HTMLElement) {
    publish(el)
    remember(el)
  }
  function persistReadingPosition(slotId = port.slot()) {
    cancelSave()
    if (!slotId || owner.pending) return
    const el = feed.value
    if (visible(el) && slotId === port.slot() && (!savedFor || savedFor === slotId)) bookmark(el)
    if (savedFor === slotId) saveReadingPosition(slotId,saved)
  }
  function saveSoon() {
    cancelSave()
    const slot = port.slot()
    saveTimer = setTimeout(() => {
      if (slot === port.slot() && port.visible()) persistReadingPosition(slot)
    },250)
  }
  function scrolled() {
    const el = feed.value
    if (!visible(el) || !port.visible()) return
    // The native scrollbar, accessibility tools and browser find can move
    // without sending a wheel event. Such movement also ends a tail pin.
    const reflow = width !== el.clientWidth || height !== el.clientHeight
    if (!reflow && !owner.follows(el.scrollTop) && !owner.pending) interrupt()
    if (!scrollFrame) scrollFrame = requestAnimationFrame(() => {
      scrollFrame = 0
      if (feed.value === el && visible(el) && port.visible()) publish(el)
    })
    if (!reflow) saveSoon()
  }
  function settled() {
    const el = feed.value
    // The browser can clamp scrollTop during reflow *before* ResizeObserver.
    // Never overwrite the pre-reflow anchor with that transient position.
    if (visible(el) && !owner.pending && width === el.clientWidth && height === el.clientHeight && port.visible()) bookmark(el)
  }
  function place(el: HTMLElement, position: number) {
    if (!Number.isFinite(position)) return
    const top = Math.max(0,Math.min(position,el.scrollHeight - el.clientHeight))
    if (Math.abs(top - el.scrollTop) > .5) el.scrollTo({top,behavior:'instant'})
  }
  function topOf(el: HTMLElement, node: HTMLElement, offset: number) {
    return el.scrollTop + node.getBoundingClientRect().top - el.getBoundingClientRect().top - offset
  }
  async function navigate(kind: Placement, destination: (el: HTMLElement) => number | undefined) {
    const token = owner.request(kind)
    const slot = port.slot()
    cancelSave()
    await nextTick()
    const el = feed.value
    if (!owner.consume(token) || slot !== port.slot() || !port.visible() || !visible(el)) return
    const target = destination(el)
    if (target !== undefined) place(el,target)
    if (kind === 'latest' && (!port.pending() || port.chat?.())) owner.pin(el.scrollTop)
    width = el.clientWidth
    height = el.clientHeight
    bookmark(el)
    saveSoon()
  }
  function row(el: HTMLElement, index: number) {
    return el.querySelector<HTMLElement>('[data-group-index="'+index+'"]')
  }
  function reveal(index: number) {
    const {start,end} = page.value
    if (index < start || (end !== undefined && index >= end)) page.value = leafAt(port.groups,index)
  }
  function resetViewport() {
    interrupt()
    cancelSave()
    forgetHighlight()
    releaseSpace()
    saved = null
    endBookmark = undefined
    savedFor = ''
    readingGroup.value = undefined
    showJump.value = false
    width = height = 0
    lastType = ''
    atEnd = false
    page.value = leafAt(port.groups)
  }
  function jumpToBottom() {
    if (hasLater.value) page.value = leafAt(port.groups)
    return navigate('latest',el => el.scrollHeight)
  }
  function openReadingPosition(slot: string) {
    const anchor = slot ? loadReadingPosition(slot) : null
    if (!anchor) return jumpToBottom()
    const index = savedIndex(port.groups,anchor)
    if (index < 0) return jumpToBottom()
    reveal(index)
    return navigate('resume',el => {
      const id = String(port.groups[index].id)
      savedFor = slot
      saved = {...anchor,id}
      const target = measureAnchor(el,saved)?.target
      return target !== undefined && Number.isFinite(target) ? target : el.scrollHeight
    })
  }
  function turnLeaf(forward: boolean) {
    const current = page.value
    const index = forward ? (current.end ?? port.groups.length) - 1 : current.start
    page.value = adjacentLeaf(port.groups,current,forward)
    return navigate(forward ? 'later' : 'earlier',el => {
      const seam = row(el,index)
      if (!seam) return forward ? 0 : el.scrollHeight
      return topOf(el,seam,forward ? 24 - seam.offsetHeight : Math.max(24,el.clientHeight - 72))
    })
  }
  function openSource(index: number, resolve: (el: HTMLElement) => HTMLElement | undefined) {
    reveal(index)
    return navigate('source',el => {
      const hit = resolve(el) ?? row(el,index)
      if (!hit) return
      forgetHighlight()
      highlight = hit
      hit.classList.add('ed-search-hit')
      highlightTimer = setTimeout(forgetHighlight,2200)
      return topOf(el,hit,18)
    })
  }
  function centerNode(node: HTMLElement) {
    return navigate('source', el => {
      if (!el.contains(node)) return
      node.focus({preventScroll:true})
      return topOf(el,node,Math.max(18,(el.clientHeight - node.offsetHeight)/2))
    })
  }
  function beginResponse(id: number) {
    releaseSpace()
    // Trim history only on an explicit turn, never as the wheel passes it.
    const leaf = leafAt(port.groups)
    if (hasLater.value || page.value.start !== leaf.start) page.value = leaf
    // A chat turn follows the tail until the user scrolls. Don't manufacture
    // a blank page for a one-line question, then collapse it on completion.
    if (port.chat?.()) return navigate('latest', el => el.scrollHeight)
    return navigate('send',el => {
      latestTurn = el.querySelector<HTMLElement>('[data-group-id="'+id+'"]') ?? undefined
      if (!latestTurn) return el.scrollHeight
      fitResponse(el)
      return topOf(el,latestTurn,24)
    })
  }

  // Intrinsic changes keep their natural document flow. A width change can
  // reflow text; a height-only change must not snap a reader back to a line.
  function layout(el: HTMLElement) {
    if (owner.pending || !port.visible() || !visible(el)) return
    fitResponse(el)
    const paper = port.surface.value?.paper
    const style = paper && getComputedStyle(paper)
    const type = style ? ['--reading-size','--reading-leading','--reading-font','--para-gap'].map(key => style.getPropertyValue(key)).join('|') : ''
    const rewrapped = width > 0 && (width !== el.clientWidth || !!lastType && lastType !== type)
    lastType = type
    const resized = height > 0 && height !== el.clientHeight
    // Preserve an end bookmark across window, rail and font changes. Chrome
    // may already have clamped scrollTop before delivering the resize. A
    // manual end bookmark is NOT permission to follow later appends.
    const sameSlot = savedFor === port.slot()
    const restoreEnd = (rewrapped || resized) && sameSlot && !port.pending()
      && reflowAtEnd(endBookmark, el.scrollTop, el.scrollHeight - el.clientHeight)
    const pinned = (!port.pending() || port.chat?.()) && !port.overlay() &&
      (owner.follows(el.scrollTop) || (restoreEnd && endBookmark !== undefined && owner.follows(endBookmark)))
    if (pinned || restoreEnd) {
      place(el,el.scrollHeight)
      if (pinned) owner.pin(el.scrollTop)
    } else if (rewrapped && saved && sameSlot) {
      const measured = measureAnchor(el,saved)
      if (measured) place(el,measured.target)
    }
    width = el.clientWidth
    height = el.clientHeight
    if (rewrapped || resized) {
      bookmark(el)
      saveSoon()
    } else publish(el)
  }
  watch(feed,(el,_,clean) => {
    const paper = port.surface.value?.paper
    if (!el || !paper) return
    const observer = new ResizeObserver(() => { if (el === feed.value) layout(el) })
    // An insert may finish measuring after the user has moved on.
    const unbind = bindReadingSurface(el, () => {
      const current = owner.claim()
      const top = el.scrollTop
      return delta => {
        if (!current() || !visible(el) || el !== feed.value || !port.visible() || port.overlay()) return
        if (Math.abs(el.scrollTop-top) <= 1) place(el,top + delta)
      }
    })
    observer.observe(el)
    observer.observe(paper)
    const scope = new AbortController()
    const options = { passive:true, signal:scope.signal }
    el.addEventListener('scroll',scrolled,options)
    el.addEventListener('scrollend',settled,options)
    el.addEventListener('wheel',wheel,options)
    el.addEventListener('touchstart',interrupt,options)
    el.addEventListener('pointerdown',interrupt,options)
    el.addEventListener('focusin',interrupt,options)
    window.addEventListener('keydown',keydown,options)
    clean(() => {
      unbind()
      scope.abort()
      observer.disconnect()
      cancelAnimationFrame(scrollFrame)
      scrollFrame = 0
      cancelSave()
    })
  },{flush:'post'})
  watch(port.pending,pending => {
    if (!pending) releaseSpace()
    else if (!owner.pending && !port.chat?.()) interrupt()
  },{flush:'post'})
  watch(port.visible,(active,wasActive) => {
    if (wasActive && !active) {
      persistReadingPosition()
      forgetHighlight()
      interrupt()
    } else if (active) {
      // v-show leaves the DOM and its scrollTop intact. No re-seeking on
      // ordinary tab switches, and explicit navigation always has priority.
      void nextTick(() => { if (feed.value && !owner.pending) layout(feed.value) })
    }
  })
  watch(port.overlay,open => {
    const el = feed.value
    if (open && visible(el) && !owner.pending) {
      persistReadingPosition()
      interrupt()
    }
  })
  onBeforeUnmount(() => {
    interrupt()
    cancelSave()
    forgetHighlight()
  })
  return {
    feed,rows,page,hasLater,readingGroup,showJump,forwardWheel,turnLeaf,resetViewport,openReadingPosition,
    persistReadingPosition,openSource,centerNode,jumpToBottom,beginResponse
  }
}
