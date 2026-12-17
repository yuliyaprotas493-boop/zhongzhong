const PANEL = '.g-switch-panel';
const INERT = '[inert],[hidden],[aria-hidden="true"]';
const EDITABLE = 'input,textarea,select,[contenteditable]:not([contenteditable="false"])';
const BLOCKED = [
  EDITABLE, 'a,area,button,option,label,summary,audio,video,iframe,embed,object,canvas,table',
  '[tabindex],[onclick],[draggable="true"],[data-no-panel-swipe]',
  '[role~="button"],[role~="link"],[role~="slider"],[role~="tab"],[role~="checkbox"]',
  '[role~="radio"],[role~="switch"],[role~="combobox"],[role~="menuitem"],[role~="scrollbar"]',
  '[role~="textbox"],[role~="listbox"],[role~="spinbutton"],[role~="grid"]',
  '.g-table-scroll,.g-chart-scroll,.g-page-rail,.g-scene-view',
].join(',');
// Decide whether a horizontal gesture started promptly. Once the reader
// is actually moving across a panel, do not require a fast flick.
const EDGE = 24, INTENT = 10, ONSET = 480, MAX_PAUSE = 380, MAX_DRAG = 1500;
const listen = { capture: true, passive: true };
const empty: Record<string, unknown> = {};
type Tabs = { index: number; count: number; choose: (index: number) => void };
type Finger = {
  panel: HTMLElement; page: Window; id: number; start: number; stamp: number;
  x: number; y: number; bounds: DOMRect; direction: number;
  scrollX: number; scrollY: number; parents: [Element, number, number][];
};

const inside = (b: DOMRect, t: Touch) =>
  t.clientX >= b.left && t.clientX <= b.right && t.clientY >= b.top && t.clientY <= b.bottom;
const selected = (w: Window) => w.getSelection()?.isCollapsed === false;
function origin(target: EventTarget | null, panel: HTMLElement): Element | null {
  const n = target as Node | null;
  const el = n?.nodeType === 1 ? n as Element : n?.parentElement;
  return el?.closest(PANEL) === panel ? el : null;
}

export function createPanelSwipe() {
  let tabs: Tabs | undefined, finger: Finger | undefined;

  // A genuine stationary tap immediately after horizontal movement can end
  // without the browser's compatibility click. Only keep this narrow path
  // for the same Switcher's own tab row, never panel content or submission.
  let swipedAt = -Infinity;
  let releaseTap: (() => void) | undefined;
  function tabStart(e: TouchEvent, k: number) {
    releaseTap?.();
    if (!e.isTrusted || e.defaultPrevented || e.timeStamp < swipedAt || e.timeStamp - swipedAt > 950 ||
        !tabs || tabs.index === k || e.touches.length !== 1 || e.changedTouches.length !== 1) return;
    const button = e.currentTarget as HTMLButtonElement;
    const doc = button.ownerDocument, page = doc.defaultView, first = e.changedTouches[0]!;
    if (!page || selected(page) || !doc.elementFromPoint || doc.hidden) return;
    const valid = (t: Touch) => {
      if (!button.isConnected || button.disabled || button.closest(INERT) ||
          button.getAttribute('aria-pressed') !== 'false' || t.identifier !== first.identifier ||
          Math.hypot(t.clientX-first.clientX,t.clientY-first.clientY)>8) return false;
      return button.contains(doc.elementFromPoint(t.clientX,t.clientY));
    };
    if (!valid(first)) return;
    const before = button.getBoundingClientRect(), from = tabs.index;
    let timer: number | undefined;
    function stop() {
      if (timer !== undefined) page!.clearTimeout(timer);
      if (releaseTap === stop) releaseTap = undefined;
      for (const type of ['touchstart','touchcancel','click','keydown','scroll','contextmenu','visibilitychange'])
        doc.removeEventListener(type, stop, listen);
      page!.removeEventListener('pagehide', stop);
      page!.removeEventListener('blur', stop);
      button.removeEventListener('touchmove', move);
      button.removeEventListener('touchend', finish);
    }
    function move(m: TouchEvent) {
      if (m.defaultPrevented || m.touches.length !== 1 || !valid(m.touches[0]!)) stop();
    }
    function finish(end: TouchEvent) {
      const t = end.changedTouches[0];
      if (!end.isTrusted || end.defaultPrevented || end.touches.length || end.changedTouches.length !== 1 ||
          end.timeStamp - e.timeStamp > 300 || !t || !valid(t)) { stop(); return; }
      // A native click wins. Never synthesize one or swallow scrolling.
      if (timer !== undefined) page!.clearTimeout(timer);
      timer = page!.setTimeout(() => {
        stop();
        if (!tabs || tabs.index !== from || end.defaultPrevented || doc.hidden || selected(page!) ||
            !valid(t) || Math.abs(button.getBoundingClientRect().top-before.top) > 2 ||
            Math.abs(button.getBoundingClientRect().left-before.left) > 2) return;
        tabs.choose(k);
      }, 60);
    }
    timer = page.setTimeout(stop, 540);
    releaseTap = stop;
    for (const type of ['touchstart','touchcancel','click','keydown','scroll','contextmenu','visibilitychange'])
      doc.addEventListener(type, stop, listen);
    page.addEventListener('pagehide', stop);
    page.addEventListener('blur', stop);
    button.addEventListener('touchmove', move, { passive: true });
    button.addEventListener('touchend', finish, { passive: true });
  }

  function cancel() {
    releaseTap?.();
    const d = finger;
    if (!d) return;
    finger = undefined;
    const doc = d.panel.ownerDocument;
    doc.removeEventListener('touchstart', secondFinger, listen);
    doc.removeEventListener('selectionchange', selectionChanged);
    doc.removeEventListener('visibilitychange', cancel);
    d.page.removeEventListener('scroll', scroll, listen);
    d.page.removeEventListener('blur', cancel);
    d.page.removeEventListener('pagehide', cancel);
    d.page.removeEventListener('resize', cancel);
    d.page.visualViewport?.removeEventListener('scroll', cancel);
    d.page.visualViewport?.removeEventListener('resize', cancel);
  }
  function secondFinger(e: TouchEvent) {
    if (finger && e.timeStamp >= finger.stamp && e.touches.length > 1) cancel();
  }
  function selectionChanged() { if (finger && selected(finger.page)) cancel(); }
  function scroll(e: Event) {
    const d = finger;
    if (d && (e.target === d.page || e.target === d.panel.ownerDocument ||
        d.parents.some(([el]) => el === e.target))) cancel();
  }
  function scrolled(d: Finger) {
    return d.scrollX !== d.page.scrollX || d.scrollY !== d.page.scrollY ||
      d.parents.some(([el, x, y]) => el.scrollLeft !== x || el.scrollTop !== y);
  }

  function begin(e: TouchEvent) {
    if (finger) { if (e.timeStamp >= finger.stamp) cancel(); return; }
    if (!tabs || e.defaultPrevented || e.touches.length !== 1 || e.changedTouches.length !== 1) return;
    const panel = e.currentTarget as HTMLElement;
    if (!panel?.isConnected || panel.closest(INERT)) return;
    const doc = panel.ownerDocument, page = doc.defaultView;
    const el = origin(e.target, panel), t = e.changedTouches[0]!;
    if (!page || !el || !Number.isInteger(t.identifier) || e.touches[0]!.identifier !== t.identifier ||
        !Number.isFinite(e.timeStamp) || selected(page) ||
        (panel.contains(doc.activeElement) && doc.activeElement?.matches(EDITABLE))) return;
    const localControl = el.closest(BLOCKED);
    if (localControl && localControl !== panel && panel.contains(localControl)) return;

    const viewport = page.visualViewport;
    if (viewport && Math.abs(viewport.scale - 1) > .01) return;
    const left = viewport?.offsetLeft ?? 0, width = viewport?.width || doc.documentElement.clientWidth || page.innerWidth;
    if (t.clientX <= left + EDGE || t.clientX >= left + width - EDGE) return;
    const bounds = panel.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0 || !inside(bounds, t)) return;
    const parents: Finger['parents'] = [];
    for (let p: Element | null = el; p; p = p.parentElement) {
      // Includes a rail wrapping the whole Switcher, not just descendants.
      if (p.scrollWidth > p.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(page.getComputedStyle(p).overflowX)) return;
      parents.push([p, p.scrollLeft, p.scrollTop]);
    }
    finger = { panel, page, id: t.identifier, start: e.timeStamp, stamp: e.timeStamp,
      x: t.clientX, y: t.clientY, bounds, direction: 0, scrollX: page.scrollX, scrollY: page.scrollY, parents };
    doc.addEventListener('touchstart', secondFinger, listen);
    doc.addEventListener('selectionchange', selectionChanged);
    doc.addEventListener('visibilitychange', cancel);
    page.addEventListener('scroll', scroll, listen);
    page.addEventListener('blur', cancel);
    page.addEventListener('pagehide', cancel);
    page.addEventListener('resize', cancel);
    viewport?.addEventListener('scroll', cancel);
    viewport?.addEventListener('resize', cancel);
  }
  function owner(e: TouchEvent) {
    const d = finger;
    return d && e.currentTarget === d.panel && e.timeStamp >= d.stamp ? d : undefined;
  }
  function advance(e: TouchEvent, finish: boolean) {
    const d = owner(e);
    if (!d) return;
    const t = (finish ? e.changedTouches : e.touches)[0];
    if (t?.identifier !== d.id) {
      if (e.touches.length > 1 || (finish && !e.touches.length)) cancel();
      return;
    }
    const elapsed = e.timeStamp - d.start, gap = e.timeStamp - d.stamp;
    d.stamp = e.timeStamp;
    if (!tabs || e.defaultPrevented || e.touches.length !== (finish ? 0 : 1) ||
        !d.panel.isConnected || d.panel.closest(INERT) || elapsed > MAX_DRAG ||
        (d.direction ? gap > MAX_PAUSE : elapsed > ONSET) ||
        !inside(d.bounds, t) || scrolled(d)) { cancel(); return; }

    const x = t.clientX - d.x, y = Math.abs(t.clientY - d.y), dx = Math.abs(x);
    if ((dx >= INTENT || y >= INTENT) && (!d.direction || y > 28)) {
      if (dx < y * 1.6 || y > 36 || (d.direction && d.direction !== Math.sign(x))) { cancel(); return; }
      if (!finish) d.direction = Math.sign(x);
    }
    if (d.direction && d.direction * x <= -INTENT) { cancel(); return; }
    if (!finish) return;

    const { index, count, choose } = tabs;
    cancel();
    const need = Math.max(44, Math.min(68, d.bounds.width * .15));
    if (!d.direction || Math.sign(x) !== d.direction || dx < need || dx < 1.6 * y || y > 36 || selected(d.page)) return;
    const doc = d.panel.ownerDocument;
    if (doc.elementFromPoint && !origin(doc.elementFromPoint(t.clientX, t.clientY), d.panel)) return;
    const next = index - d.direction;
    if (next >= 0 && next < count) { swipedAt = e.timeStamp; choose(next); }
  }

  const native: Record<string, unknown> = {
    onTouchstartPassive: begin,
    onTouchmovePassive: (e: TouchEvent) => advance(e, false),
    onTouchendPassive: (e: TouchEvent) => advance(e, true),
    onTouchcancelPassive: (e: TouchEvent) => { if (owner(e)) cancel(); },
    onContextmenuPassive: (e: Event) => { if (finger?.panel === e.currentTarget) cancel(); },
    onVnodeBeforeUnmount: (v: { el: unknown }) => { if (v.el === finger?.panel) cancel(); },
  };
  return {
    bindings(index: number, count: number, choose: Tabs['choose']): Record<string, unknown> {
      if (tabs?.index !== index || tabs?.count !== count) cancel();
      tabs = Number.isInteger(index) && Number.isInteger(count) && count >= 2 && count <= 8 && index >= 0 && index < count
        ? { index, count, choose } : undefined;
      return tabs ? native : empty;
    },
    tabStart, cancel,
  };
}
