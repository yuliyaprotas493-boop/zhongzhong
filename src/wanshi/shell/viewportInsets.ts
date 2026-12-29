/** Browser chrome and zoom are not keyboards. Only consume genuinely obscured
 * space when editing, and do not shrink a viewport already resized by the OS. */
export function keyboardInset(view: { height:number; offsetTop:number; scale:number }, layoutHeight: number, editing: boolean) {
  if (!editing || Math.abs(view.scale - 1) > .01 || view.height <= 0) return 0
  const obscured = layoutHeight - view.height - Math.max(0,view.offsetTop)
  return obscured >= 80 ? Math.round(obscured) : 0
}

function editingText(el: Element | null) {
  if (!(el instanceof HTMLElement)) return false
  if (el.isContentEditable) return true
  if (el instanceof HTMLTextAreaElement) return !el.disabled && !el.readOnly
  return el instanceof HTMLInputElement && !el.disabled && !el.readOnly &&
    /^(text|search|email|password|tel|url|number)$/.test(el.type)
}

export function bindViewportInsets(signal: AbortSignal) {
  const viewport = window.visualViewport
  if (!viewport) return
  const root = document.documentElement
  let current = 0, frame = 0
  function apply() {
    frame = 0
    if (!viewport) return
    const next = keyboardInset(viewport,window.innerHeight,editingText(document.activeElement))
    if (current === next) return
    current = next
    root.toggleAttribute('data-zz-keyboard', next > 0)
    if (next) root.style.setProperty('--vp-keyboard-height',next+'px')
    else root.style.removeProperty('--vp-keyboard-height')
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(apply)
  }
  const passive = { signal, passive:true }
  viewport.addEventListener('resize',schedule,passive)
  viewport.addEventListener('scroll',schedule,passive)
  window.addEventListener('resize',schedule,passive)
  document.addEventListener('focusin',schedule,passive)
  document.addEventListener('focusout',schedule,passive)
  signal.addEventListener('abort', () => {
    cancelAnimationFrame(frame)
    root.removeAttribute('data-zz-keyboard')
    root.style.removeProperty('--vp-keyboard-height')
  },{once:true})
  apply()
}
