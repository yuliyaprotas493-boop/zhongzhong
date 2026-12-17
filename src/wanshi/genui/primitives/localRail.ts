import { h, withDirectives, type ObjectDirective, type VNodeChild } from 'vue';

// Native scrolling owns gestures and inertia. The shared CSS mask is purely optical.
// Only add a tab stop when the region can actually pan.
type Rail = { hideFocus: boolean };
const clean = new WeakMap<HTMLElement, () => void>();
export const vLocalRail: ObjectDirective<HTMLElement, Rail> = {
  mounted(el, binding) {
    let pending = 0;
    let prior = '';
    const view = el.ownerDocument.defaultView;
    const measure = () => {
      pending = 0;
      const max = Math.max(0, el.scrollWidth - el.clientWidth);
      const active = max > 2 && !el.hasAttribute('data-rail-locked');
      const focusable = !el.hasAttribute('data-rail-locked') && (active || el.scrollHeight > el.clientHeight + 2);
      const x = Math.min(max, Math.max(0, el.scrollLeft));
      const from = active && x > 2;
      const to = active && x < max - 2;
      const next = `${focusable}/${from}/${to}`;
      if (next === prior) return;
      prior = next;
      el.parentElement?.toggleAttribute('data-rail-start', from);
      el.parentElement?.toggleAttribute('data-rail-end', to);
      if (focusable && !el.hasAttribute('data-rail-locked')) el.setAttribute('tabindex', '0');
      else el.removeAttribute('tabindex');
    };
    const schedule = () => { if (view && !pending) pending = view.requestAnimationFrame(measure); };
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    const children = () => {
      resize?.disconnect();
      resize?.observe(el);
      for (const item of el.children) resize?.observe(item);
      schedule();
    };
    const mutation = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(records => {
      if (records.some(r => r.type === 'childList' && r.target === el)) children();
      else schedule();
    });
    mutation?.observe(el, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['data-rail-locked'] });
    const key = (event: KeyboardEvent) => {
      if (event.target !== el || event.altKey || event.ctrlKey || !['ArrowLeft','ArrowRight','Home','End'].includes(event.key)
          || el.hasAttribute('data-rail-locked') || el.scrollWidth <= el.clientWidth + 2) return;
      event.preventDefault();
      const step = Math.max(48, Math.floor(el.clientWidth * .78));
      if (event.key === 'Home' || event.key === 'End') el.scrollLeft = event.key === 'Home' ? 0 : el.scrollWidth;
      else el.scrollLeft += event.key === 'ArrowLeft' ? -step : step;
    };
    el.addEventListener('keydown', key);
    el.addEventListener('scroll', schedule, { passive: true });
    el.addEventListener('load', schedule, true);
    el.addEventListener('focusout', schedule);
    children();
    clean.set(el, () => {
      if (pending && view) view.cancelAnimationFrame(pending);
      resize?.disconnect(); mutation?.disconnect();
      el.removeEventListener('scroll', schedule); el.removeEventListener('keydown', key);
      el.removeEventListener('load', schedule, true); el.removeEventListener('focusout', schedule);
    });
  },
  updated(el, binding) {
    if (binding.value.hideFocus !== binding.oldValue?.hideFocus) {
      if (binding.value.hideFocus) el.removeAttribute('tabindex');
      else if (el.scrollWidth > el.clientWidth + 2 || el.scrollHeight > el.clientHeight + 2) el.setAttribute('tabindex', '0');
    }
  },
  unmounted(el) { clean.get(el)?.(); clean.delete(el); },
};

export function localRail(label: string, inner: Record<string, unknown>, children: VNodeChild[],
  variant: 'comparison' | 'images' | 'object' = 'object', hideFocus = false) {
  return h('div', { class: 'composition-rail', 'data-rail-kind': variant },
    [withDirectives(h('div', { role: 'region', 'aria-label': label, 'data-rail-locked': hideFocus ? '' : undefined, ...inner }, children), [[vLocalRail, { hideFocus }]])]);
}
