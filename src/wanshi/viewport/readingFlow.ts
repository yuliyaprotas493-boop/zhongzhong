/**
 * Reading is not playback. A new position must originate from a discrete
 * command. Wheel, touch and key input revoke any queued command, even when
 * the browser has not dispatched its first scroll event yet.
 */
export type Placement = 'resume' | 'source' | 'latest' | 'send' | 'earlier' | 'later'
export class ReadingOwner {
  private epoch = 0
  private command?: { epoch: number; kind: Placement }
  private tail?: number

  request(kind: Placement) {
    this.tail = undefined
    return this.command = { epoch: ++this.epoch, kind }
  }
  interrupt() {
    this.epoch++
    this.command = undefined
    this.tail = undefined
  }
  /** A nested disclosure may reveal its contents once. A later user intent,
   * another disclosure, or a detached surface invalidates the permission. */
  claim() {
    this.interrupt()
    const epoch = this.epoch
    return () => {
      if (this.epoch !== epoch) return false
      this.interrupt()
      return true
    }
  }
  get pending() { return !!this.command }
  /** At most one placement per command. The origin and slot are checked by the host. */
  consume(command: ReturnType<ReadingOwner['request']>) {
    if (this.command !== command) return false
    this.command = undefined
    return true
  }
  /** Only an explicit "latest" may follow late image/widget layout. Never follow
   * an unsolicited append, a browser scroll or a return to an older paragraph. */
  pin(top: number) { this.tail = top }
  follows(top: number) { return this.tail !== undefined && Math.abs(top - this.tail) <= 1 }
}

export interface StoryEntry { id: number; userIndex?: number; assistantIndex?: number; userText?: string | null }
export interface Leaf { start: number; end?: number }

const LEAF_SIZE = 96
const OVERLAP = 12

function startOfTurn(groups: readonly StoryEntry[], index: number) {
  // When the first item is the reply, keep the question with it.
  return Math.max(0,index - (groups[index-1]?.userText ? 1 : 0))
}

/** Pages are made from real groups, not from estimates of their pixel height.
 * The selected page never changes in response to scrolling or model tokens. */
export function leafAt(groups: readonly StoryEntry[], index = groups.length - 1): Leaf {
  const last = startOfTurn(groups, Math.max(0,groups.length - LEAF_SIZE))
  if (index >= last || !last) return { start:last }
  const start = startOfTurn(groups, Math.max(0,index - Math.floor(LEAF_SIZE / 2)))
  return { start, end:startOfTurn(groups, start + LEAF_SIZE) }
}

export function adjacentLeaf(groups: readonly StoryEntry[], leaf: Leaf, forward: boolean): Leaf {
  const start = startOfTurn(groups, forward
    ? Math.max(0,(leaf.end ?? groups.length) - OVERLAP)
    : Math.max(0,leaf.start - LEAF_SIZE + OVERLAP))
  if (start + LEAF_SIZE >= groups.length) return { start }
  return { start, end:startOfTurn(groups,start + LEAF_SIZE) }
}

export function savedIndex(groups: readonly StoryEntry[], anchor: { id: string; groupIndex?: number; v?: number }) {
  const i = anchor.groupIndex
  if (i !== undefined && Number.isInteger(i) && i >= 0 && i < groups.length) return i
  const id = Number(anchor.id)
  return groups.findIndex(g => (anchor.v ?? 0) >= 2 ? g.id === id :
    g.userIndex === id || g.assistantIndex === id)
}

/** A resize can first clamp the previous bottom, then grow the document.
 * A settled end bookmark follows that layout change, never new streamed text
 * or a user who has already moved away. CSS pixels can be fractional. */
export function reflowAtEnd(end: number | undefined, current: number, max: number) {
  if (end === undefined) return false
  return Math.abs(Math.min(end, Math.max(0, max)) - current) <= 1
}

export function readingMetrics(top: number, height: number, total: number, leaf: Leaf, count: number) {
  const max = Math.max(0,total - height)
  const offset = Math.max(0,Math.min(top,max))
  const end = Math.min(leaf.end ?? count,count)
  return {
    atEnd: end === count && max - offset <= 1,
    showJump: end < count || max - offset > 48
  }
}

/** Space under a new turn is consumed by the response. No token moves the scrollport. */
export function turnSpace(height: number, occupied: number) {
  return Math.max(0, Math.ceil(height - 24 - occupied))
}
