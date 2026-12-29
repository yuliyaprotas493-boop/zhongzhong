import { createLiquidGlass, supportsRefraction } from './liquid-glass';

const selector = [
  '.gate-actions > :is(.gate-start, .gate-resume)', '.book-nav',
  '.home-btn', '.form-submit',
  '.saves-page :is(.action-btn, .mini-btn)',
  '.settings-group > :is(.settings-row, .settings-item):not(.settings-root-row)', '.more-search',
  '.reader-page:not(.reader-dimmed) .reader-control',
  '.jump-bottom',
].join(',');
/* .finalize-btn（落笔定命）不用折射层：液态玻璃主题下它是卷面朱砂实底 */
const blocked = '.on, :disabled, [inert], .form-done, .choice-list.done, .more-rows.collapsed, .finalize-btn';

export function mountLiquidGlass(app: HTMLElement) {
  const mounted = new Map<HTMLElement, { glass: ReturnType<typeof createLiquidGlass>; radius: string; scale: string }>();
  const observed = new Set<HTMLElement>();
  const visible = new Set<HTMLElement>();
  let frame = 0;
  let needsScan = false;

  function remove(host: HTMLElement) {
    const entry = mounted.get(host);
    if (!entry) return;
    entry.glass.destroy();
    host.style.borderRadius = entry.radius;
    if (entry.scale) host.style.setProperty('--lg-s', entry.scale);
    else host.style.removeProperty('--lg-s');
    host.removeAttribute('data-liquid-glass');
    mounted.delete(host);
  }

  const size = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const host = target as HTMLElement;
      host.style.setProperty('--lg-s', String(host.clientHeight / 60));
      mounted.get(host)?.glass.update();
    }
  });

  function unmount(host: HTMLElement) {
    size.unobserve(host);
    remove(host);
  }

  function schedule(scan = false) {
    needsScan ||= scan;
    if (!frame) frame = requestAnimationFrame(sync);
  }

  const intersection = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      const host = target as HTMLElement;
      if (!observed.has(host)) continue;
      if (isIntersecting) visible.add(host);
      else visible.delete(host);
    }
    schedule();
  });

  function sync() {
    frame = 0;
    if (needsScan) {
      needsScan = false;
      const eligible = new Set([...app.querySelectorAll<HTMLElement>(selector)].filter(host => !host.closest(blocked)));
      for (const host of observed) {
        if (eligible.has(host)) continue;
        unmount(host);
        intersection.unobserve(host);
        observed.delete(host);
        visible.delete(host);
      }
      for (const host of eligible) {
        if (observed.has(host)) continue;
        observed.add(host);
        intersection.observe(host);
      }
    }
    for (const host of visible) {
      if (mounted.has(host)) {
        host.classList.add('lg-host');
        const glass = mounted.get(host)!.glass;
        glass.update();
        if (supportsRefraction) glass.refresh();
        continue;
      }
      const radius = host.style.borderRadius;
      const scale = host.style.getPropertyValue('--lg-s');
      host.setAttribute('data-liquid-glass', '');
      host.style.setProperty('--lg-s', String(host.clientHeight / 60));
      const glass = createLiquidGlass(host, supportsRefraction
        ? { radius: 999, rim: 1.1, blur: 0, promote: false }
        : { radius: 999, rim: 1.1, promote: false });
      mounted.set(host, { glass, radius, scale });
      size.observe(host);
    }
  }

  const ownNodes = '.lg-layer, .lg-defs, .lg-tick, .lg-cover';
  const mutations = new MutationObserver(records => {
    const changed = records.some(record => {
      if (record.target instanceof Element && record.target.closest(ownNodes)) return false;
      if (record.type === 'attributes') return record.oldValue !== (record.target as Element).getAttribute(record.attributeName!);
      return [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && !node.matches(ownNodes));
    });
    if (changed) schedule(true);
  });
  mutations.observe(app, {
    subtree: true, childList: true, attributes: true, attributeOldValue: true,
    attributeFilter: ['class', 'disabled', 'inert'],
  });

  const onScroll = () => schedule();
  app.addEventListener('scroll', onScroll, { capture: true, passive: true });
  schedule(true);
  return () => {
    mutations.disconnect();
    intersection.disconnect();
    size.disconnect();
    app.removeEventListener('scroll', onScroll, true);
    cancelAnimationFrame(frame);
    for (const host of mounted.keys()) remove(host);
  };
}
