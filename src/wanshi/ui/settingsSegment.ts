import type { ObjectDirective } from 'vue'

// 普通点击和键盘仍由原生按钮处理。只有明确横拖才捕获指针，松手仅提交一次。
const release = new WeakMap<HTMLElement, () => void>()
export const vSegment: ObjectDirective<HTMLElement> = {
  mounted(group) {
    let clear: (() => void) | undefined
    function start(e: PointerEvent) {
      if (e.button !== 0 || !e.isPrimary || clear || !matchMedia('(max-width:1023px)').matches) return
      const buttons = Array.from(group.querySelectorAll('button'))
      if (!buttons.length) return
      const first = buttons[0].getBoundingClientRect()
      const width = first.width
      const bounds = group.getBoundingClientRect()
      const gesture = new AbortController()
      const opts = { signal: gesture.signal }
      let dragging = false
      const position = (x: number) => Math.min(buttons.length - 1, Math.max(0, (x - first.left) / width - .5))
      function reset() {
        gesture.abort()
        clear = undefined
        if (group.hasPointerCapture(e.pointerId)) group.releasePointerCapture(e.pointerId)
        group.style.removeProperty('--segment-drag')
        group.classList.remove('is-dragging')
      }
      clear = reset
      window.addEventListener('pointermove', move => {
        if (move.pointerId !== e.pointerId) return
        if (!dragging) {
          const dx = Math.abs(move.clientX - e.clientX), dy = Math.abs(move.clientY - e.clientY)
          if (Math.max(dx, dy) < 6) return
          if (dy >= dx) return reset()
          group.setPointerCapture(e.pointerId)
          group.classList.add('is-dragging')
          dragging = true
        }
        group.style.setProperty('--segment-drag', String(position(move.clientX)))
      }, opts)
      window.addEventListener('pointerup', up => {
        if (up.pointerId !== e.pointerId) return
        reset()
        if (!dragging || !group.isConnected || group.closest('[inert]') ||
            up.clientY < bounds.top || up.clientY > bounds.bottom ||
            up.clientX < bounds.left || up.clientX > bounds.right) return
        const now = group.getBoundingClientRect()
        if (now.width !== bounds.width || now.left !== bounds.left || now.top !== bounds.top) return
        const target = buttons[Math.round(position(up.clientX))]
        if (target.getAttribute('aria-pressed') !== 'true') target.click()
      }, opts)
      window.addEventListener('pointerdown', reset, { ...opts, capture: true })
      window.addEventListener('pointercancel', reset, opts)
      window.addEventListener('keydown', reset, { ...opts, capture: true })
      window.addEventListener('resize', reset, opts)
      document.addEventListener('visibilitychange', reset, opts)
      group.addEventListener('lostpointercapture', lost => {
        if (lost.target === group && lost.pointerId === e.pointerId) reset()
      }, opts)
      window.addEventListener('blur', reset, opts)
    }
    group.addEventListener('pointerdown', start)
    release.set(group, () => { clear?.(); group.removeEventListener('pointerdown', start) })
  },
  beforeUnmount(group) {
    release.get(group)?.()
    release.delete(group)
  },
}
