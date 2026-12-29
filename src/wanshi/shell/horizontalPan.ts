import type { ObjectDirective } from 'vue'

/** Confine the non-passive wheel listener to the one horizontally scrollable
 * chip strip. Never block compositor scrolling on the entire document. */
const scopes = new WeakMap<HTMLElement,AbortController>()
export const vHorizontalPan: ObjectDirective<HTMLElement> = {
  mounted(el) {
    const scope = new AbortController()
    scopes.set(el,scope)
    const { signal } = scope
    el.addEventListener('wheel',event => {
      if (!event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey ||
          event.shiftKey || event.altKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
      const max = el.scrollWidth - el.clientWidth
      if (max <= 0 || (event.deltaY > 0 ? el.scrollLeft >= max - 1 : el.scrollLeft <= 1)) return
      const unit = event.deltaMode === 2 ? el.clientWidth : event.deltaMode === 1 ? 16 : 1
      event.preventDefault()
      el.scrollLeft += event.deltaY * unit
    },{passive:false,signal})
    let drag: {x:number; start:number; moved:boolean} | undefined
    function stop() {
      drag = undefined
      el.classList.remove('dragging')
      window.removeEventListener('mousemove',move)
      window.removeEventListener('mouseup',finish)
      window.removeEventListener('blur',stop)
    }
    function move(event: MouseEvent) {
      if (!drag) return
      if (!(event.buttons & 1)) { stop(); return }
      const distance = event.clientX - drag.x
      if (!drag.moved && Math.abs(distance) < 5) return
      drag.moved = true
      event.preventDefault()
      el.classList.add('dragging')
      el.scrollLeft = drag.start - distance
    }
    function finish() {
      if (drag?.moved) {
        const suppress = (event: MouseEvent) => { event.preventDefault(); event.stopPropagation() }
        el.addEventListener('click',suppress,{capture:true,once:true,signal})
        setTimeout(() => el.removeEventListener('click',suppress,true),0)
      }
      stop()
    }
    el.addEventListener('mousedown',event => {
      if (event.button || el.scrollWidth <= el.clientWidth) return
      drag = { x:event.clientX,start:el.scrollLeft,moved:false }
      window.addEventListener('mousemove',move)
      window.addEventListener('mouseup',finish)
      window.addEventListener('blur',stop)
    },{signal})
    signal.addEventListener('abort',stop,{once:true})
  },
  beforeUnmount(el) { scopes.get(el)?.abort(); scopes.delete(el) }
}
