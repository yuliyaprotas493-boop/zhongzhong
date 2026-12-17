// Mobile Chromium can hit-test a click again *after* pointerup: a button that
// slid beneath a finger may receive a trusted click without ever being pressed.
// Scope this to outward actions. Do not capture the pointer, cancel scrolling,
// call submit on pointerup, or turn keyboard / assistive clicks into touches.
type PhysicalClick = MouseEvent & { pointerType?: string; pointerId?: number; sourceCapabilities?: { firesTouchEvents?: boolean } | null };
type Contact = {
  id: number; kind: string; x: number; y: number; left: number; top: number;
  action: string; label: string; released: boolean; drop: () => void;
};
const contacts = new WeakMap<HTMLButtonElement, Contact>();

function hits(button: HTMLButtonElement, x: number, y: number): boolean {
  if (!button.isConnected || button.disabled || button.closest('[inert],[hidden]')) return false;
  const hit = button.ownerDocument.elementFromPoint(x, y);
  return !!hit && button.contains(hit);
}
function stayed(button: HTMLButtonElement, c: Contact, e: MouseEvent): boolean {
  if (Math.hypot(e.clientX - c.x, e.clientY - c.y) > 10) return false;
  const box = button.getBoundingClientRect();
  return Math.abs(box.left - c.left) <= 6 && Math.abs(box.top - c.top) <= 6;
}
function arm(button: HTMLButtonElement, e: PointerEvent, action: unknown, label: string): void {
  contacts.get(button)?.drop();
  if (e.button !== 0 || !e.isPrimary || !hits(button, e.clientX, e.clientY)) return;
  const doc = button.ownerDocument, view = doc.defaultView;
  if (!view) return;
  const box = button.getBoundingClientRect();
  const c: Contact = { id: e.pointerId, kind: e.pointerType, x: e.clientX, y: e.clientY,
    left: box.left, top: box.top, action: JSON.stringify(action), label, released: false, drop };
  function drop() {
    if (contacts.get(button) !== c) return;
    contacts.delete(button);
    view?.clearTimeout(timeout);
    doc.removeEventListener('pointerdown', drop, true);
    doc.removeEventListener('pointercancel', drop, true);
    doc.removeEventListener('pointermove', move, true);
    doc.removeEventListener('pointerup', up, true);
    doc.removeEventListener('visibilitychange', drop);
    view?.removeEventListener('blur', drop);
    view?.removeEventListener('pagehide', drop);
  }
  function move(event: PointerEvent) {
    if (!c.released && event.pointerId === c.id && !stayed(button, c, event)) drop();
  }
  function up(event: PointerEvent) {
    if (c.released || event.pointerId !== c.id || event.pointerType !== c.kind ||
        !event.composedPath().includes(button) || !stayed(button, c, event) ||
        !hits(button, event.clientX, event.clientY)) { drop(); return; }
    c.released = true;
  }
  // Only the current contact can authorize a click. Also clear an unused
  // release if the UA swallowed its click or a different contact starts.
  const timeout = view.setTimeout(drop, 1800);
  contacts.set(button, c);
  doc.addEventListener('pointerdown', drop, true);
  doc.addEventListener('pointercancel', drop, true);
  doc.addEventListener('pointermove', move, true);
  doc.addEventListener('pointerup', up, true);
  doc.addEventListener('visibilitychange', drop);
  view.addEventListener('blur', drop);
  view.addEventListener('pagehide', drop);
}
export function intentPress(action: unknown, label: string, submit: () => void) {
  return {
    onPointerdown(e: PointerEvent) { arm(e.currentTarget as HTMLButtonElement, e, action, label); },
    onClick(e?: PhysicalClick) {
      const el = e?.currentTarget as HTMLButtonElement | undefined;
      const c = el && contacts.get(el);
      c?.drop();
      if (!e || (!e.detail && !e.pointerType && !e.sourceCapabilities?.firesTouchEvents)) return submit();
      if (!el || !c?.released || (e.pointerType && e.pointerType !== c.kind) ||
          (e.pointerId != null && e.pointerId > 0 && e.pointerId !== c.id) ||
          c.label !== label || c.action !== JSON.stringify(action) ||
          !stayed(el, c, e) || !hits(el, e.clientX, e.clientY)) return;
      submit();
    },
  };
}

