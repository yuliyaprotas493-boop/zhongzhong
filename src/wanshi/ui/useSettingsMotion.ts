import { nextTick, ref, watchPostEffect, type Ref } from 'vue'

const unit = (n: number) => String(Math.min(1, Math.max(0, n)))
const controls = [
  'header', 'footer', 'button', 'a', 'summary', 'label', 'input', 'select', 'textarea',
  '[contenteditable]', '[role=switch]', '[role=slider]', '[role=tablist]', '[role=radiogroup]',
  '[data-no-swipe]', '.is-playground', '.ed-settings-foot',
].join(',')

export function useSettingsMotion(
  viewport: Ref<HTMLElement | null>,
  current: () => string | undefined,
  canBack: () => boolean,
  back: () => void,
) {
  const dragging = ref(false)
  const wide = matchMedia('(min-width:1024px)')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')

  watchPostEffect(onCleanup => {
    const sheet = viewport.value
    const page = current()
    if (!sheet || !page) return
    const active = sheet.querySelector<HTMLElement>('.settings-page:not([inert])')
    const body = active?.querySelector<HTMLElement>('.settings-body')
    if (!active || !body) return

    // 返回时旧页沿用自己的进度，不把详情页的标题位置带回目录。
    const measure = () => {
      const top = Math.max(0, body.scrollTop)
      const rest = body.scrollHeight - body.clientHeight - top
      active.style.setProperty('--pref-collapse', unit(top / 52))
      active.style.setProperty('--pref-tail', rest <= 1 ? '0' : unit(rest / 32))
    }
    const lifetime = new AbortController()
    const options = { signal: lifetime.signal, passive: true }
    body.addEventListener('scroll', measure, options)
    const content = body.querySelector('.settings-content')
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    observer?.observe(body)
    if (content) observer?.observe(content, { box: 'border-box' })
    if (!observer) window.addEventListener('resize', measure, options)
    measure()

    const track = active.parentElement
    const previous = active.previousElementSibling
    const allowed = () => !wide.matches && current() === page && canBack() &&
      !sheet.classList.contains('is-pulling') && !document.querySelector('.overlay.open, dialog[open]')
    let cancel: (() => void) | undefined
    const begin = (e: PointerEvent) => {
      if (cancel || !e.isPrimary || e.button !== 0 || e.defaultPrevented || !previous || !track) return
      if (!(e.target instanceof Element) || !body.contains(e.target) || e.target.closest(controls)) return
      const { left, width } = sheet.getBoundingClientRect()
      // 保留浏览器/系统最左缘；不接管正在切页、纵向滚动、表单或多点操作。
      if (!width || e.clientX < Math.max(left, 4) || e.clientX - left > 28 || !allowed()) return
      if (track.getAnimations().some(a => a.playState === 'running')) return

      const gesture = new AbortController()
      const during = { signal: gesture.signal, passive: true, capture: true }
      let x = e.clientX, t = e.timeStamp, velocity = 0
      const finish = (commit = false) => {
        gesture.abort()
        cancel = undefined
        if (!dragging.value) return
        dragging.value = false
        if (sheet.hasPointerCapture(e.pointerId)) sheet.releasePointerCapture(e.pointerId)
        sheet.classList.remove('is-swiping')
        sheet.style.removeProperty('--pref-swipe')
        if (commit) back() // 与返回按钮共用草稿确认，不直接改栈。
        // 未过阈值或弹出草稿确认时，回弹走完再隐藏底页。
        void nextTick(async () => {
          await Promise.allSettled(track.getAnimations().map(a => a.finished))
          previous.classList.remove('is-swipe-underlay')
        })
      }
      const edgePointerMove = (move: PointerEvent) => {
        if (move.pointerId !== e.pointerId) return
        const dragOffset = move.clientX - e.clientX
        const dy = Math.abs(move.clientY - e.clientY)
        if (!dragging.value) {
          if (Math.max(Math.abs(dragOffset), dy) < 8) return
          if (dragOffset < dy * 1.35 || dragOffset <= 0 || !allowed()) return finish()
          sheet.setPointerCapture(e.pointerId)
          dragging.value = true
          if (!reduced.matches) {
            previous.classList.add('is-swipe-underlay')
            sheet.classList.add('is-swiping')
          }
        }
        if (move.timeStamp > t) velocity = (move.clientX - x) / (move.timeStamp - t)
        x = move.clientX
        t = move.timeStamp
        if (!reduced.matches) sheet.style.setProperty('--pref-swipe', unit(dragOffset / width))
      }

      cancel = () => finish()
      window.addEventListener('pointermove', edgePointerMove, during)
      window.addEventListener('pointerup', up => {
        if (up.pointerId !== e.pointerId) return
        const dx = up.clientX - e.clientX
        const flick = dx > 32 && up.timeStamp - t < 80 && velocity > .55
        finish(dragging.value && (dx >= width * .27 || flick) && allowed())
      }, during)
      window.addEventListener('pointercancel', cancel, during)
      window.addEventListener('pointerdown', cancel, during)
      window.addEventListener('keydown', cancel, during)
      window.addEventListener('blur', cancel, { signal: gesture.signal })
      document.addEventListener('visibilitychange', cancel, during)
      sheet.addEventListener('lostpointercapture', lost => {
        if (lost.target === sheet && lost.pointerId === e.pointerId) finish()
      }, during)
      wide.addEventListener('change', cancel, during)
      reduced.addEventListener('change', cancel, during)
    }
    sheet.addEventListener('pointerdown', begin, options)
    onCleanup(() => {
      cancel?.()
      observer?.disconnect()
      lifetime.abort()
    })
  })
  return { dragging }
}
