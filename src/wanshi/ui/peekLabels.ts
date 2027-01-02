// Universal Peek-on-Hold labels: keep interfaces pure without text clutter;
// long-pressing any quiet space (or holding Alt on desktop) briefly reveals
// all [data-peek-label] names across the screen.

const IGNORE_SELECTOR =
  'button, a, input, textarea, select, [contenteditable="true"], [role="button"], .seed-aperture-stage, iframe'

let installed = false

export function installPeekLabels(): () => void {
  if (installed || typeof window === 'undefined' || typeof document === 'undefined') return () => {}
  installed = true

  let holdTimer: ReturnType<typeof setTimeout> | undefined
  let hideTimer: ReturnType<typeof setTimeout> | undefined
  let startX = 0
  let startY = 0
  let tracking = false
  let peeking = false

  const clearTimers = () => {
    if (holdTimer) {
      clearTimeout(holdTimer)
      holdTimer = undefined
    }
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = undefined
    }
  }

  const showPeek = () => {
    peeking = true
    document.documentElement.dataset.zzPeek = '1'
  }

  const hidePeek = () => {
    peeking = false
    delete document.documentElement.dataset.zzPeek
    if (hideTimer) {
      clearTimeout(hideTimer)
      hideTimer = undefined
    }
  }

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return
    const target = e.target instanceof Element ? e.target : null
    if (target?.closest(IGNORE_SELECTOR)) return
    if (peeking) {
      hidePeek()
      return
    }
    startX = e.clientX
    startY = e.clientY
    tracking = true
    clearTimers()
    holdTimer = setTimeout(() => {
      if (window.getSelection()?.toString()) return
      showPeek()
    }, 420)
  }

  const onPointerMove = (e: PointerEvent) => {
    if (!tracking) return
    if (Math.hypot(e.clientX - startX, e.clientY - startY) > 12) {
      tracking = false
      if (holdTimer) {
        clearTimeout(holdTimer)
        holdTimer = undefined
      }
    }
  }

  const onPointerUp = () => {
    tracking = false
    if (holdTimer) {
      clearTimeout(holdTimer)
      holdTimer = undefined
    }
    if (peeking) {
      if (hideTimer) clearTimeout(hideTimer)
      hideTimer = setTimeout(hidePeek, 2200)
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Alt' && !e.repeat) showPeek()
    else if (e.key === 'Escape' && peeking) hidePeek()
  }

  const onKeyUp = (e: KeyboardEvent) => {
    if (e.key === 'Alt' && peeking) hidePeek()
  }

  const onBlur = () => {
    if (peeking) hidePeek()
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  document.addEventListener('pointermove', onPointerMove, true)
  document.addEventListener('pointerup', onPointerUp, true)
  document.addEventListener('pointercancel', onPointerUp, true)
  window.addEventListener('keydown', onKeyDown)
  window.addEventListener('keyup', onKeyUp)
  window.addEventListener('blur', onBlur)

  return () => {
    installed = false
    clearTimers()
    hidePeek()
    document.removeEventListener('pointerdown', onPointerDown, true)
    document.removeEventListener('pointermove', onPointerMove, true)
    document.removeEventListener('pointerup', onPointerUp, true)
    document.removeEventListener('pointercancel', onPointerUp, true)
    window.removeEventListener('keydown', onKeyDown)
    window.removeEventListener('keyup', onKeyUp)
    window.removeEventListener('blur', onBlur)
  }
}
