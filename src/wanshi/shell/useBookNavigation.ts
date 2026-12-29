import { reactive, ref, watch } from 'vue'
import { useSidebarPreference } from './useScrollHeader'
export type BookPage = 'story' | 'xiuxian' | 'tujian' | 'reader' | 'more'
export type WorldSection = 'now' | 'notes' | 'catalog'

/** The rail and compact navigation are two presentations of the same routes.
 * A route is mounted on first access, then retained while its story is open. */
export function useBookNavigation() {
  const activeTab = ref<BookPage>('story')
  const visited = reactive(new Set<BookPage>(['story']))
  const worldView = ref<'now' | 'notes'>('now')
  let worldPage: 'xiuxian' | 'tujian' = 'xiuxian'
  const readerImmersive = ref(false)
  const { sidebarCollapsed, toggleSidebar } = useSidebarPreference()

  watch(activeTab, page => {
    if (page === 'tujian' || page === 'xiuxian') worldPage = page
    visited.add(page)
  }, {flush:'sync'})
  function showWorld(section: WorldSection) {
    if (section === 'catalog') activeTab.value = 'tujian'
    else { worldView.value = section; activeTab.value = 'xiuxian' }
  }
  function selectPage(page: BookPage) {
    // Returning to 世界 is a return, not a request to reset its inner tab.
    activeTab.value = page === 'xiuxian' ? worldPage : page
  }
  function resetPages() {
    worldPage = 'xiuxian'
    visited.clear()
    visited.add('story')
    activeTab.value = 'story'
    worldView.value = 'now'
    readerImmersive.value = false
  }
  return { activeTab, visited, worldView, showWorld, readerImmersive, sidebarCollapsed, toggleSidebar, selectPage, resetPages }
}
