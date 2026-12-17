// 《种种》单文件 v1.3.31 多端交互与兼容性增强（绽 2026-12-03 发的补丁方案，源码版）。
// 电脑端：横向容器滚轮转横向 + 鼠标拖拽滚动；快捷键 1~5 切 Tab、Ctrl/Cmd+Enter 发送、Esc 关弹窗。
// 移动端：VisualViewport 软键盘避让；触控优化与渲染加速见 styles.css 末尾补丁。
// 唯一改动：Esc 关确认弹窗的选择器按实际代码修成 `.confirm-dialog .confirm-btn`
// （方案里写的 button.cancel 不存在；取消键是第一个 .confirm-btn，确认弹窗本身也处理 Esc）。

import { isImeComposing } from './interactionGuards';

export function initEnhancements(): () => void {
  const owner = new AbortController();
  const { signal } = owner;
  // A. 电脑端：横向标签栏滚轮平滑转换 & 鼠标按住拖拽滚动
  document.addEventListener('wheel', (e: WheelEvent) => {
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const scrollable = target.closest('.tj-chips, .tj-gallery, .status-strip, .story-head-actions, [data-horizontal-scroll]') as HTMLElement | null;
    if (scrollable && scrollable.scrollWidth > scrollable.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      // 真正接管这次滚轮：否则横向滚的同时页面还纵向滚（双滚）。
      e.preventDefault();
      scrollable.scrollLeft += e.deltaY;
    }
  }, { passive: false, signal });

  // 鼠标拖拽横向滚动
  document.addEventListener('mousedown', (e: MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as Element | null;
    if (!target || typeof target.closest !== 'function') return;
    const scrollable = target.closest('.tj-chips, .tj-gallery, .status-strip') as HTMLElement | null;
    if (!scrollable || scrollable.scrollWidth <= scrollable.clientWidth) return;

    const startX = e.pageX;
    const startScrollLeft = scrollable.scrollLeft;
    let isDragging = false;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const dx = moveEvent.pageX - startX;
      if (Math.abs(dx) > 3) {
        isDragging = true;
        scrollable.scrollLeft = startScrollLeft - dx;
      }
    };

    const onMouseUp = () => {
      document.removeEventListener('mousemove', onMouseMove);
      document.removeEventListener('mouseup', onMouseUp);
      if (isDragging) {
        const captureClick = (clickEvent: MouseEvent) => {
          clickEvent.stopImmediatePropagation();
          clickEvent.preventDefault();
          window.removeEventListener('click', captureClick, true);
        };
        window.addEventListener('click', captureClick, { capture: true, once: true, signal });
        // 对应 click 没派发时不能 armed 到下一次正常点击。
        setTimeout(() => window.removeEventListener('click', captureClick, true), 350);
      }
    };

    document.addEventListener('mousemove', onMouseMove, { signal });
    document.addEventListener('mouseup', onMouseUp, { signal });
  }, { signal });

  // B. 电脑端：键盘快捷键（Alt+1~5 或非输入态 1~5 切 Tab，Esc 关弹窗，Ctrl/Cmd+Enter 发送）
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
      const submitBtn = activeEl.closest('.composer, .composer-wrap')?.querySelector('button[type="submit"], button.send-btn, button.submit-btn') as HTMLElement | null;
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

    // Tab 切换：Alt + 1~5 或非输入状态下按 1~5
    const num = parseInt(e.key, 10);
    if (num >= 1 && num <= 5) {
      const modalOpen = !!document.querySelector('dialog[open], .overlay.open, .story-drawer-layer.open, .expanded-editor-backdrop, .history-modal') || Array.from(document.querySelectorAll('.settings-view')).some(el => (el as HTMLElement).getClientRects().length > 0);
      if (!modalOpen && (e.altKey || (!isInput && !e.ctrlKey && !e.metaKey && !e.shiftKey))) {
        const tabButtons = document.querySelectorAll('.tabbar:not([inert]) .tab-btn');
        const tab = tabButtons[num - 1] as HTMLElement | undefined;
        if (tab) {
          e.preventDefault();
          tab.click();
        }
      }
    }
  }, { signal });

  // C. 移动端：iOS VisualViewport 软键盘动态避让补偿
  if (window.visualViewport) {
    const adjustViewport = () => {
      const vv = window.visualViewport as VisualViewport;
      const keyboardHeight = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      // 更新到viewport几何系统（--vp-keyboard-height），同时保留旧变量以兼容
      document.documentElement.style.setProperty('--vp-keyboard-height', keyboardHeight > 40 ? `${keyboardHeight}px` : '0px');
      document.documentElement.style.setProperty('--keyboard-inset', keyboardHeight > 40 ? `${keyboardHeight}px` : '0px');

      // 触发viewport controller更新（如果存在）
      window.dispatchEvent(new CustomEvent('viewport:keyboard-change', { detail: { keyboardHeight } }));
    };
    window.visualViewport.addEventListener('resize', adjustViewport, { signal });
    window.visualViewport.addEventListener('scroll', adjustViewport, { signal });
  }
  return () => {
    owner.abort();
    document.documentElement.style.removeProperty('--vp-keyboard-height');
    document.documentElement.style.removeProperty('--keyboard-inset');
  };
}
