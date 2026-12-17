import { h, type VNode } from 'vue';

export type BrushBox = readonly [number, number, number, number];
type Grip = {
  node: SVGRectElement; id: number; stamp: number; inverse: DOMMatrix;
  x: number; y: number; startX: number; startY: number;
  before: BrushBox; current: BrushBox; next?: BrushBox; frame?: number;
};
const valid = (a: BrushBox) => Array.isArray(a) && a.length === 4 &&
  a.every(Number.isInteger) && 0 <= a[0] && a[0] < a[2] && a[2] <= 100 &&
  0 <= a[1] && a[1] < a[3] && a[3] <= 80;
const same = (a: BrushBox, b: BrushBox) => a.every((n, i) => n === b[i]);
const live = (node: SVGRectElement) => node.isConnected !== false && !node.closest?.('[inert]');
const quiet = (e: Event) => e.stopPropagation();
const stop = (e: Event) => { e.stopPropagation(); if (e.cancelable) e.preventDefault(); };

// Reject soft hits before rounding. Only an already captured drag may cross
// the viewport boundary. Tolerance is for floating point CTM inversion.
function point(m: DOMMatrix, e: PointerEvent, first = false) {
  const x = m.a * e.clientX + m.c * e.clientY + m.e;
  const y = m.b * e.clientX + m.d * e.clientY + m.f;
  if (!Number.isFinite(x) || !Number.isFinite(y) ||
      (first && (x < -1e-9 || x > 100 + 1e-9 || y < -1e-9 || y > 80 + 1e-9))) return;
  return [Math.max(0, Math.min(100, Math.round(x))), Math.max(0, Math.min(80, Math.round(y)))];
}

export function createSceneBrush(enabled: () => boolean, read: () => BrushBox, publish: (box: BrushBox) => void) {
  let grip: Grip | undefined, disposed = false;
  const available = () => !disposed && enabled();
  const owns = (d: Grip) => {
    if (grip !== d || !available() || !live(d.node)) return false;
    const state = read();
    return valid(state) && same(d.current, state);
  };

  function release(d: Grip) {
    if (grip !== d) return;
    grip = undefined;
    if (d.frame !== undefined) cancelAnimationFrame(d.frame);
    const doc = d.node.ownerDocument;
    doc.removeEventListener('pointerdown', outside, { capture: true });
    doc.removeEventListener('visibilitychange', cancel);
    doc.removeEventListener('keydown', escape, { capture: true });
    doc.defaultView?.removeEventListener('blur', cancel);
    doc.defaultView?.removeEventListener('pagehide', cancel);
    try { d.node.releasePointerCapture(d.id); } catch { /* already cancelled by UA */ }
  }
  // Never undo a newer write, nor publish to a replacement scene.
  function cancel() {
    const d = grip;
    if (!d) return;
    const undo = owns(d) && !same(d.current, d.before);
    release(d);
    if (undo) publish(d.before);
  }
  function outside(e: PointerEvent) {
    if (grip && e.target !== grip.node && e.pointerId !== grip.id && e.timeStamp >= grip.stamp) cancel();
  }
  function escape(e: KeyboardEvent) {
    if (e.key === 'Escape' && !e.isComposing && grip) { stop(e); cancel(); }
  }
  function begin(e: PointerEvent) {
    const node = e.currentTarget as SVGRectElement;
    if (grip) {
      if (grip.node === node && e.pointerId !== grip.id && e.timeStamp >= grip.stamp) cancel();
      return;
    }
    if (e.button !== 0 || e.isPrimary === false || !available() || !node || !live(node)) return;
    let m: DOMMatrix | undefined;
    try { m = node.getScreenCTM()?.inverse(); } catch { return; }
    if (!m || ![m.a, m.b, m.c, m.d, m.e, m.f].every(Number.isFinite) || m.a * m.d === m.b * m.c) return;
    const p = point(m, e, true);
    if (!p) return;
    const state = read();
    if (!valid(state)) return;
    const before: BrushBox = [...state];
    try {
      node.setPointerCapture(e.pointerId);
      if (node.hasPointerCapture?.(e.pointerId) === false) return;
    } catch { return; }
    stop(e);
    grip = { node, id: e.pointerId, stamp: e.timeStamp, inverse: m, x: p[0], y: p[1],
      startX: e.clientX, startY: e.clientY, before, current: before };
    const doc = node.ownerDocument;
    doc.addEventListener('pointerdown', outside, { capture: true });
    doc.addEventListener('visibilitychange', cancel);
    doc.addEventListener('keydown', escape, { capture: true });
    doc.defaultView?.addEventListener('blur', cancel);
    doc.defaultView?.addEventListener('pagehide', cancel);
  }
  function current(e: PointerEvent) {
    const d = grip;
    if (!d || d.node !== e.currentTarget || d.id !== e.pointerId || e.timeStamp < d.stamp) return;
    d.stamp = e.timeStamp;
    return d;
  }
  function abort(e: PointerEvent) { if (current(e)) cancel(); }
  function flush(d: Grip) {
    if (!owns(d)) { release(d); return; }
    const box = d.next;
    d.next = undefined;
    if (box && !same(box, d.current)) {
      d.current = box;
      publish(box);
    }
  }
  function drag(e: PointerEvent, finish: boolean) {
    const d = current(e);
    if (!d) return;
    if (!available() || !live(d.node)) { release(d); return; }
    stop(e);
    const p = point(d.inverse, e);
    if (!p) { cancel(); return; }
    const [x, y] = p;
    d.next = x === d.x || y === d.y || Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4
      ? d.before : [Math.min(x, d.x), Math.min(y, d.y), Math.max(x, d.x), Math.max(y, d.y)];
    if (finish) {
      flush(d);
      release(d);
    } else if (d.frame === undefined) {
      if (typeof requestAnimationFrame !== 'function') { flush(d); return; }
      d.frame = requestAnimationFrame(() => { d.frame = undefined; flush(d); });
    }
  }
  function layer(): VNode | null {
    if (!available()) { if (grip) release(grip); return null; }
    return h('rect', {
      class: 'g-scene-brush-target', x: 0, y: 0, width: 100, height: 80, fill: 'transparent',
      'aria-hidden': 'true', style: { touchAction: 'none', cursor: 'crosshair', userSelect: 'none', pointerEvents: 'all' },
      onPointerdown: begin, onPointermove: (e: PointerEvent) => drag(e, false),
      onPointerup: (e: PointerEvent) => drag(e, true), onPointercancel: abort,
      // No clickable rect: Chromium can retarget touches just outside the picture to it.
      onLostpointercapture: abort, onContextmenu: stop, onTouchstart: quiet, onTouchend: quiet,
      onVnodeBeforeUnmount: (v: VNode) => { if (grip && grip.node === v.el) release(grip); },
    });
  }
  return { layer, cancel, drawing: () => !!grip, dispose: () => { disposed = true; if (grip) release(grip); } };
}
