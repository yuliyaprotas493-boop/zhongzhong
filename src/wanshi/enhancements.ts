import { bindViewportInsets } from './shell/viewportInsets'
import { isImeComposing } from './interactionGuards';

export function initEnhancements(): () => void {
  const owner = new AbortController();
  const { signal } = owner;
  bindViewportInsets(signal);
  document.addEventListener('keydown', (e: KeyboardEvent) => {
    // 局部控件已经处理的快捷键和输入法待确认的按键，不能在冒泡时再点发送。
    if (e.defaultPrevented || isImeComposing(false, e)) return;
    const activeEl = document.activeElement as HTMLElement | null;
    const isInput = !!activeEl && (
      activeEl.tagName === 'INPUT' ||
      activeEl.tagName === 'TEXTAREA' ||
      activeEl.isContentEditable
    );

    // Ctrl + Enter / Cmd + Enter 快速提交输入
    if (isInput && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      const form = activeEl.closest('form');
      const submitBtn = activeEl.closest('.composer, .action-strip')?.querySelector('button[type="submit"], button.send-btn, button.submit-btn') as HTMLElement | null;
      if (submitBtn) {
        e.preventDefault();
        submitBtn.click();
        return;
      } else if (form) {
        e.preventDefault();
        form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
        return;
      }
    }

    // Esc 键关闭弹窗或详情面板
    if (e.key === 'Escape') {
      const closeBtn = Array.from(document.querySelectorAll<HTMLElement>(
        '.confirm-dialog .confirm-btn, .zclose, button[aria-label="关闭"], .backbtn, .modal .close'
      )).find(el => !el.closest('[inert],[hidden]') && !(el as HTMLButtonElement).disabled
        && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden') ?? null;
      if (closeBtn) {
        e.preventDefault();
        closeBtn.click();
        return;
      }
    }

    // Tab 切换：Alt + 1~4 或非输入状态下按 1~4
    const num = parseInt(e.key, 10);
    if (num >= 1 && num <= 4) {
      const modalOpen = !!document.querySelector('dialog[open], .overlay.open, .story-drawer-layer.open, .expanded-editor-backdrop, .history-modal') || Array.from(document.querySelectorAll('.settings-view')).some(el => (el as HTMLElement).getClientRects().length > 0);
      if (!modalOpen && (e.altKey || (!isInput && !e.ctrlKey && !e.metaKey && !e.shiftKey))) {
        const tabButtons = Array.from(document.querySelectorAll<HTMLElement>('.book-nav:not([inert]) .book-tab')).filter(b => b.getClientRects().length);
        const tab = tabButtons[num - 1] as HTMLElement | undefined;
        if (tab) {
          e.preventDefault();
          tab.click();
        }
      }
    }
  }, { signal });

  return () => {
    owner.abort();
  };
}
