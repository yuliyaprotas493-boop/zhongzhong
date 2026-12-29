import { watchPostEffect, type Ref } from 'vue'

/**
 * 只量当前页的自然内容，不量会被动画拉伸的滚动区。
 * 短面板贴着内容生长，长面板由 CSS 限高，标题和操作栏始终留在滚动区外。
 */
export function useSettingsHeight(viewport: Ref<HTMLElement | null>, current: () => string | undefined) {
  watchPostEffect(onCleanup => {
    const page = current()
    const sheet = viewport.value
    if (!sheet || !page) return
    const active = sheet.querySelector<HTMLElement>('.settings-page:not([inert])')
    const content = active?.querySelector<HTMLElement>('.settings-content')
    const header = active?.querySelector<HTMLElement>('.settings-nav')
    if (!content || !header || page === 'playground') {
      sheet.style.removeProperty('--sheet-height')
      return
    }
    const footer = active?.querySelector<HTMLElement>('.ed-settings-foot')
    const measure = () => {
      const height = header.offsetHeight + content.offsetHeight + (footer?.offsetHeight ?? 0)
      if (height) sheet.style.setProperty('--sheet-height', height + 'px')
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      sheet.style.removeProperty('--sheet-height')
      return
    }
    const observer = new ResizeObserver(measure)
    observer.observe(header, { box: 'border-box' })
    observer.observe(content, { box: 'border-box' })
    if (footer) observer.observe(footer, { box: 'border-box' })
    onCleanup(() => observer.disconnect())
  })
}
