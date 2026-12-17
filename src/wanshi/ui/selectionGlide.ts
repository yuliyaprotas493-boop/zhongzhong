import type { ObjectDirective } from 'vue';
import './theme/selection-glide.css';

type Mode = 'single' | 'multi';
type Selection = { label: HTMLElement; motion?: Animation; stop?: () => void };
const selections = new WeakMap<HTMLElement, Selection>();
const motionQuery = '(prefers-reduced-motion: reduce), (forced-colors: active)';

function clear(group: HTMLElement) {
  selections.get(group)?.stop?.();
  selections.delete(group);
}

// Native :checked owns state and resting paint. Only a changing, live selection
// allocates a motion and a temporary preference listener.
function sync(group: HTMLElement, mode: Mode = 'single') {
  group.dataset.glide = mode;
  if (mode !== 'single' || group.closest('[inert],[aria-disabled=true]')) return clear(group);
  const label = group.querySelector<HTMLElement>(':scope > label:has(> input[type=radio]:checked:enabled)');
  if (!label) return clear(group);
  const previous = selections.get(group);
  if (previous?.label === label) return;
  const current: Selection = { label };
  selections.set(group, current);
  if (!previous) return;
  const from = previous.label;
  const preference = matchMedia(motionQuery);
  if (from.parentElement !== group || !from.querySelector(':scope > input:enabled') ||
      typeof KeyframeEffect === 'undefined' || !('pseudoElement' in KeyframeEffect.prototype) ||
      preference.matches || group.closest('.skin-switching')) {
    previous.stop?.();
    return;
  }

  // Sample translation AND width during a reversal. Keep cross-row selection
  // local; never animate text/hit targets or sweep across unrelated choices.
  try {
    const transform = previous.motion ? getComputedStyle(from, '::before').transform : 'none';
    const matrix = transform === 'none' ? null : new DOMMatrixReadOnly(transform);
    const offset = matrix?.m41 ?? 0;
    const scaleNow = matrix?.m11 ?? 1;
    previous.stop?.();
    if (from.offsetTop !== label.offsetTop || from.offsetHeight !== label.offsetHeight ||
        !label.offsetWidth || !from.offsetWidth) return;
    const dx = from.offsetLeft - label.offsetLeft + offset;
    const scale = from.offsetWidth * scaleNow / label.offsetWidth;
    if (!Number.isFinite(dx) || !Number.isFinite(scale) || Math.abs(dx) < 1 || scale < .65 || scale > 1.55) return;
    const motion = label.animate([
      { transform: `translateX(${dx}px) scaleX(${scale})` },
      { transform: 'none' },
    ], { pseudoElement: '::before', duration: 168, easing: 'cubic-bezier(.18,.76,.24,1)' });
    current.motion = motion;
    const onPreference = () => { if (preference.matches) current.stop?.(); };
    const cleanup = () => {
      preference.removeEventListener('change', onPreference);
      current.motion = undefined;
      current.stop = undefined;
      motion.onfinish = motion.oncancel = null;
    };
    current.stop = () => { cleanup(); motion.cancel(); };
    motion.onfinish = motion.oncancel = cleanup;
    preference.addEventListener('change', onPreference);
  } catch {
    // Older WebViews may expose WAAPI but reject pseudo-element animation.
    // The native selected state remains visible; do not fail the Vue update.
    previous.stop?.();
    current.stop?.();
  }
}

export const vSelectionGlide: ObjectDirective<HTMLElement, Mode | undefined> = {
  mounted(el, binding) { sync(el, binding.value); },
  updated(el, binding) { sync(el, binding.value); },
  beforeUnmount: clear,
};
