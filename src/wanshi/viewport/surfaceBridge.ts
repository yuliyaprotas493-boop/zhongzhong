/**
 * Nested components can request a reveal, never retain or mutate the scrollport.
 * An iframe reports its final height asynchronously. Capture the reader's intent
 * at the click, not when its resize message eventually arrives.
 */
type Reveal = (delta: number) => void
type RequestReveal = () => Reveal
const readers = new WeakMap<Element, RequestReveal>()

export function bindReadingSurface(surface: HTMLElement, request: RequestReveal) {
  readers.set(surface, request)
  return () => readers.delete(surface)
}

export function claimReveal(node: Element) {
  const surface = node.closest('.feed')
  return surface ? readers.get(surface)?.() : undefined
}
