// Sidebar preference only. The book frame has no global scroll observer.
import { ref } from 'vue';

const SIDEBAR_KEY = 'zz_shell_sidebar_collapsed';

export function useSidebarPreference() {
  const sidebarCollapsed = ref(false);
  try { sidebarCollapsed.value = localStorage.getItem(SIDEBAR_KEY) === '1'; } catch { /* private mode */ }
  function toggleSidebar() {
    sidebarCollapsed.value = !sidebarCollapsed.value;
    try { localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed.value ? '1' : '0'); } catch { /* ignore */ }
  }
  return { sidebarCollapsed, toggleSidebar };
}
