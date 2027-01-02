import { createLiquidGlass, supportsRefraction } from './liquid-glass';

const selector = [
  '.book-frame.edition .chat-compose',
  '.book-frame.edition .story-jump-dock .ed-jump',
  '.book-frame.edition .chat-top > .top-icon',
  '.book-frame.edition .chat-top .top-actions > .top-icon',
  '.book-frame.edition .chat-top > button.top-title',
  '.book-frame.edition .chat-back button',
  '.book-frame.edition .seed-aperture-shell:not(.is-open) .seed-aperture-stage',
  '.toast.show',
].join(',');

const blocked = ':disabled, [inert], .form-done';

function isDarkMode() {
  const root = document.documentElement;
  return root.dataset.theme === 'night' || root.dataset.skin === 'night';
}

function lensProfile(host: HTMLElement) {
  if (host.matches('.seed-aperture-stage')) {
    return { key: 'seed', radius: 999, rim: 0.96, blur: 0.6, saturate: 1.55, reflect: true, reflectStrength: 1.35, promote: false };
  }
  if (host.matches('.chat-compose.is-compact, .ed-jump, .top-icon, button.top-title, .chat-back button, .toast')) {
    return { key: 'pill', radius: 999, rim: 0.96, blur: 1.4, saturate: 1.65, reflect: true, reflectStrength: 1.32, promote: false };
  }
  return { key: 'tray', radius: 20, rim: 0.98, blur: 2.2, saturate: 1.7, reflect: true, reflectStrength: 1.28, promote: false };
}

export function mountLiquidGlass(app: HTMLElement) {
  const mounted = new Map<HTMLElement, { glass: ReturnType<typeof createLiquidGlass>; radius: string; scale: string; key: string }>();
  const observed = new Set<HTMLElement>();
  const visible = new Set<HTMLElement>();
  let frame = 0;
  let needsScan = false;

  function syncDarkFlag(host: HTMLElement) {
    if (isDarkMode()) host.setAttribute('data-lg-dark', '');
    else host.removeAttribute('data-lg-dark');
  }

  function remove(host: HTMLElement) {
    const entry = mounted.get(host);
    if (!entry) return;
    entry.glass.destroy();
    host.style.borderRadius = entry.radius;
    if (entry.scale) host.style.setProperty('--lg-s', entry.scale);
    else host.style.removeProperty('--lg-s');
    host.removeAttribute('data-liquid-glass');
    host.removeAttribute('data-lg-dark');
    mounted.delete(host);
  }

  const size = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const host = target as HTMLElement;
      host.style.setProperty('--lg-s', String(Math.max(0.55, host.clientHeight / 60)));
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
      const profile = lensProfile(host);
      const existing = mounted.get(host);
      if (existing) {
        if (existing.key !== profile.key) {
          unmount(host);
        } else {
          host.classList.add('lg-host');
          syncDarkFlag(host);
          existing.glass.update();
          if (supportsRefraction) existing.glass.refresh();
          continue;
        }
      }
      const radius = host.style.borderRadius;
      const scale = host.style.getPropertyValue('--lg-s');
      host.setAttribute('data-liquid-glass', '');
      syncDarkFlag(host);
      host.style.setProperty('--lg-s', String(Math.max(0.55, host.clientHeight / 60)));
      const glass = createLiquidGlass(host, profile);
      mounted.set(host, { glass, radius, scale, key: profile.key });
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

  const themeObserver = new MutationObserver(() => {
    for (const host of mounted.keys()) syncDarkFlag(host);
    schedule();
  });
  themeObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-theme', 'data-skin'],
  });

  const onScroll = () => schedule();
  app.addEventListener('scroll', onScroll, { capture: true, passive: true });
  schedule(true);
  return () => {
    mutations.disconnect();
    themeObserver.disconnect();
    intersection.disconnect();
    size.disconnect();
    app.removeEventListener('scroll', onScroll, true);
    cancelAnimationFrame(frame);
    for (const host of [...mounted.keys()]) remove(host);
  };
}
