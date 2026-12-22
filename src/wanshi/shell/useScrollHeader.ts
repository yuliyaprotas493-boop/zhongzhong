// 前端壳 · 滚动顶栏 + 画布顶边 2px 赭石阅读进度条 + 桌面侧栏收起状态（zz-shell-spec.md §7.2 & §7.3）
// 使用捕获阶段全局 scroll + MutationObserver，确保进入任意存档/切换页面后 .feed 动态挂载也能 100% 绑定。
import { onBeforeUnmount, onMounted, ref } from 'vue';

const SIDEBAR_KEY = 'zz_shell_sidebar_collapsed';

export function useScrollHeader() {
  const sidebarCollapsed = ref(false);
  let observer: MutationObserver | null = null;
  let progressEl: HTMLDivElement | null = null;

  function applySidebarAttr(collapsed: boolean) {
    if (typeof document === 'undefined') return;
    document.querySelectorAll<HTMLElement>('.game-shell').forEach(el => {
      if (collapsed) el.setAttribute('data-sidebar-collapsed', '1');
      else el.removeAttribute('data-sidebar-collapsed');
    });
  }

  function toggleSidebar() {
    sidebarCollapsed.value = !sidebarCollapsed.value;
    try { localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed.value ? '1' : '0'); } catch { /* ignore */ }
    applySidebarAttr(sidebarCollapsed.value);
  }

  function ensureProgressMounted() {
    applySidebarAttr(sidebarCollapsed.value);
    const pane = document.querySelector<HTMLElement>('.game-shell.active > .tab-pane') ?? document.querySelector<HTMLElement>('.game-shell.active .feed');
    if (pane && !pane.querySelector('.zz-read-progress')) {
      // Remove any old misplaced bar left inside .feed
      pane.querySelectorAll('.feed > .zz-read-progress').forEach(el => el.remove());
      progressEl = document.createElement('div');
      progressEl.className = 'zz-read-progress';
      progressEl.setAttribute('aria-hidden', 'true');
      pane.prepend(progressEl);
    }
  }

  function updateScrollState() {
    ensureProgressMounted();
    const scrollers = document.querySelectorAll<HTMLElement>('.feed');
    let scrolled = false;
    let ratio = 0;
    scrollers.forEach(el => {
      if (el.scrollTop > 4) scrolled = true;
      const max = Math.max(0, el.scrollHeight - el.clientHeight);
      if (max > 40) ratio = Math.max(ratio, Math.min(1, el.scrollTop / max));
    });
    document.querySelectorAll<HTMLElement>('.topbar, header.top, .story-header').forEach(h => {
      if (scrolled) h.setAttribute('data-scrolled', '');
      else h.removeAttribute('data-scrolled');
    });
    const bar = document.querySelector<HTMLElement>('.zz-read-progress');
    if (bar) {
      bar.style.transform = `scaleX(${ratio.toFixed(4)})`;
      bar.style.opacity = ratio > 0.01 ? '1' : '0';
    }
  }

  function onCaptureScroll(ev: Event) {
    const target = ev.target as HTMLElement | null;
    if (target?.classList?.contains('feed')) updateScrollState();
  }

  onMounted(() => {
    try {
      sidebarCollapsed.value = localStorage.getItem(SIDEBAR_KEY) === '1';
    } catch { /* ignore */ }
    ensureProgressMounted();
    document.addEventListener('scroll', onCaptureScroll, { capture: true, passive: true });
    observer = new MutationObserver(() => ensureProgressMounted());
    observer.observe(document.body, { childList: true, subtree: true });
  });

  onBeforeUnmount(() => {
    document.removeEventListener('scroll', onCaptureScroll, { capture: true });
    observer?.disconnect();
    observer = null;
    progressEl?.remove();
    progressEl = null;
  });

  return { sidebarCollapsed, toggleSidebar };
}
