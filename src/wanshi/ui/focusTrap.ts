// 弹层焦点管理（v1.3.149 真机：桌面弹层出现后焦点还在底下输入框，
// Tab 在背后按钮间走，Esc 关完不回原输入框）。
// 打开：记下原焦点、焦点进弹层；Tab/Shift+Tab 只在弹层内循环；
// 关闭：焦点还给打开前的元素（原输入框等），它没了才退到兜底元素。

export const FOCUSABLE_SELECTOR =
  'button:not([disabled]), summary, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
    .filter(el => el.tabIndex >= 0 && !el.closest('[inert],[hidden],[aria-hidden="true"]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible');
}

/** Tab 循环的下一个下标：current=-1（焦点不在弹层内）时 Tab 进首个、Shift+Tab 进末个。 */
export function nextFocusIndex(count: number, current: number, shift: boolean): number {
  if (count <= 0) return -1;
  if (current < 0) return shift ? count - 1 : 0;
  return (current + (shift ? -1 : 1) + count) % count;
}

/** 在弹层容器内拦截 Tab。返回 true = 已处理（调用方无需再管）。 */
export function trapTabKey(e: KeyboardEvent, container: HTMLElement | null): boolean {
  if (e.key !== 'Tab' || !container) return false;
  const items = focusableIn(container);
  if (!items.length) { e.preventDefault(); return true; }
  const current = items.indexOf(document.activeElement as HTMLElement);
  // 焦点在弹层内且没到边界：放行浏览器默认顺序，只在边界/外部时接管循环。
  if (current >= 0 && ((e.shiftKey && current > 0) || (!e.shiftKey && current < items.length - 1))) return false;
  e.preventDefault();
  items[nextFocusIndex(items.length, current, e.shiftKey)]?.focus();
  return true;
}

export interface OverlayFocus {
  /** 打开时调用：记原焦点，焦点进弹层（优先 preferred，其次首个可聚焦）。 */
  activate(preferred?: HTMLElement | null): void;
  /** 关闭时调用：焦点还给原元素；原元素已卸载则给 fallback。 */
  deactivate(fallback?: HTMLElement | null): void;
}

export function createOverlayFocus(container: () => HTMLElement | null): OverlayFocus {
  let previous: HTMLElement | null = null;
  let generation = 0;
  return {
    activate(preferred) {
      const active = document.activeElement;
      // 重试激活时别把弹层内焦点记成「原焦点」。
      if (!(active instanceof HTMLElement && container()?.contains(active))) {
        previous = active instanceof HTMLElement && active !== document.body ? active : null;
      }
      const gen = ++generation;
      // 打开动画/visibility/inert 摘除可能晚于调用一帧：单次 focus 会被
      // 浏览器吞掉，焦点留在底下输入框（v1.3.151 复验）。逐帧重试到
      // 焦点真进弹层或超时；deactivate 后代次失效，不抢回。
      let tries = 0;
      const attempt = () => {
        if (gen !== generation) return;
        const box = container();
        if (box?.contains(document.activeElement)) return;
        const target = (preferred?.isConnected ? preferred : null) ?? (box ? focusableIn(box)[0] : null);
        target?.focus({preventScroll:true});
        if (box?.contains(document.activeElement)) return;
        if (++tries < 30) requestAnimationFrame(attempt);
      };
      attempt();
    },
    deactivate(fallback) {
      const gen = ++generation;
      const back = previous?.isConnected ? previous : fallback;
      previous = null;
      back?.focus({preventScroll:true});
      // 关闭动画期间原元素可能短暂不可聚焦，下一帧再补一次。
      if (back && document.activeElement !== back) requestAnimationFrame(() => { if (gen === generation && back.isConnected) back.focus({preventScroll:true}); });
    },
  };
}
