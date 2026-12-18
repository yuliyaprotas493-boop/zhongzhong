import { h, type VNodeChild } from 'vue';
import { SCENE_LIMITS } from '../schema/scene';
import { SCENE_CLOCK, SCENE_INPUTS, type SceneParam } from './sceneMath';
import { sceneSnap } from './sceneHandles';
import type { SceneBounds } from './sceneViewport';

export interface SceneSpot { param: SceneParam; value: number; x: number; y: number; label: string }
export interface SceneSpotLayer { dots: VNodeChild[]; controls: VNodeChild }
const reserved = new Set<string>([...SCENE_INPUTS, ...SCENE_CLOCK]);
const decimal = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const number = (wire: string) => decimal.test(wire) ? Number(wire) : NaN;

// A choice group means one existing local slider, never a new state owner.
// Fail closed for a malformed or ambiguous group; the slider remains.
export function sceneSpots(raw: unknown, editable: readonly SceneParam[], dragKeys: ReadonlySet<string>): SceneSpot[] {
  if (!Array.isArray(raw) || !raw.length || raw.length > SCENE_LIMITS.spots) return [];
  const out: SceneSpot[] = [];
  const usedValues = new Set<number>(), usedLabels = new Set<string>(), usedPoints = new Set<string>();
  let param: SceneParam | undefined;
  for (const row of raw) {
    if (typeof row !== 'string' || row.length > 512) return [];
    const fields = row.split(',').map(s => s.trim());
    if (fields.length !== 5) return [];
    const [key, v, xs, ys, label] = fields as [string,string,string,string,string];
    if (!param) param = editable.find(p => p.name === key && p.min < p.max && !reserved.has(p.name) && !dragKeys.has(p.name));
    if (!param || key !== param.name || Array.from(label).length > SCENE_LIMITS.spotLabelMax ||
        !/[\p{L}\p{N}\p{S}]/u.test(label) || /[\p{Cc}\p{Bidi_Control}]/u.test(label)) return [];
    const canonical = label.normalize('NFKC').replace(/\s+/gu, ' ').toLowerCase();
    const requested = number(v), x = number(xs), y = number(ys);
    if (![requested, x, y].every(Number.isFinite) || requested < param.min || requested > param.max ||
        x < 0 || x > SCENE_LIMITS.canvasWidth || y < 0 || y > SCENE_LIMITS.canvasHeight) return [];
    const value = sceneSnap(param, requested);
    // The snap helper is shared with the native-slider drag counterpart; using
    // it for equality does not silently round off-grid model values into choices.
    const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(requested), Math.abs(value ?? 0), Math.abs(param.min), param.step);
    const point = x + ',' + y;
    if (value === undefined || Math.abs(value - requested) > Math.min(tolerance, param.step / 32) ||
        usedValues.has(value) || usedLabels.has(canonical) || usedPoints.has(point)) return [];
    out.push({ param, value, x, y, label });
    usedValues.add(value); usedLabels.add(canonical); usedPoints.add(point);
  }
  return out;
}

export function sceneSpotLayer(
  spots: readonly SceneSpot[], view: SceneBounds, current: number | undefined,
  blocked: () => boolean, pick: (spot: SceneSpot, trigger?:Element) => void,
): SceneSpotLayer {
  const lock = blocked();
  const pressed = (spot: SceneSpot) => current === spot.value;
  const activate = (spot: SceneSpot, e?: Event) => {
    if (blocked() || (e?.currentTarget as Node | undefined)?.isConnected === false) return;
    e?.stopPropagation();
    pick(spot,e?.currentTarget as Element|undefined);
  };
  const scale = Math.min((view[2] - view[0]) / SCENE_LIMITS.canvasWidth, (view[3] - view[1]) / SCENE_LIMITS.canvasHeight);
  const dots = lock ? [] : spots.filter(s => s.x >= view[0] && s.x <= view[2] && s.y >= view[1] && s.y <= view[3]).map(s =>
    h('g', {
      class: 'g-scene-spot', role: 'button', tabindex: 0, 'aria-label': s.label, 'aria-pressed': pressed(s),
      key: s.value, transform: 'translate('+s.x+' '+s.y+') scale('+scale+')',
      onClick: (e?: Event) => activate(s,e),
      onKeydown: (e: KeyboardEvent) => {
        if (e.repeat || e.altKey || e.ctrlKey || e.metaKey || (e.key !== ' ' && e.key !== 'Enter') || blocked()) return;
        e.preventDefault();
        activate(s,e);
      },
    }, [
      h('title', s.label),
      h('circle', { r: 5, fill: 'transparent' }),
      h('circle', { class:'g-scene-spot-ring', r: 3.1, fill:'none',stroke:'currentColor','stroke-width':.5 }),
      h('circle', { class:'g-scene-spot-dot', r: 1.6, fill:'currentColor' }),
    ]));
  return { dots, controls: h('div', { class: 'g-scene-spots', role: 'group', 'aria-label': '图上观察位置' }, spots.map(s =>
    h('button', { key:s.value,type:'button',class:'g-scene-spot-button','aria-pressed':pressed(s),disabled:lock,
      onClick:(e?:Event)=>activate(s,e) }, s.label))) };
}
