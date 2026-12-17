// Pure numeric view diagnostics. No scene mutation, DOM or model calls.
// Keep the declared 100x80 coordinate system; fitting only changes the camera.
import { SCENE_LIMITS } from '../schema/scene';
export type SceneBounds = [number, number, number, number];
export const SCENE_VIEW: SceneBounds = [0, 0, SCENE_LIMITS.canvasWidth, SCENE_LIMITS.canvasHeight];
export function mergeSceneBounds(a: SceneBounds | null, b: SceneBounds | null): SceneBounds | null {
  if (!a) return b; if (!b) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}
export function sceneIntersects(a: SceneBounds, b: SceneBounds): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}
export function fitSceneBounds(b: SceneBounds): SceneBounds {
  const w = Math.max(8, b[2] - b[0]); const h = Math.max(8, b[3] - b[1]);
  const pad = Math.max(w, h) * .10;
  const x = (b[0] + b[2]) / 2; const y = (b[1] + b[3]) / 2;
  return [x-w/2-pad, y-h/2-pad, x+w/2+pad, y+h/2+pad];
}
export function sceneViewBox(b: SceneBounds): string {
  return [b[0], b[1], b[2]-b[0], b[3]-b[1]].map(n => Number(n.toFixed(4))).join(' ');
}
// Conservative bounds: curves use the control-point hull; text uses an estimate.
// An intersecting box is NOT proof that pixels are visible. Unsupported shapes
// return undefined, preventing a false "invisible" diagnosis.
export function scenePaintBounds(tag: string, p: Record<string, unknown>, text = '', poly?:readonly number[]): SceneBounds | null | undefined {
  const filled = p.fill !== 'none' && p.fill !== 'transparent' && p.fill !== undefined && p['fill-opacity'] !== 0;
  const stroked = p.stroke !== 'none' && p.stroke !== 'transparent' && p.stroke !== undefined && Number(p['stroke-width'] ?? 1) > 0;
  if (p.opacity === 0 || (!filled && !stroked)) return null;
  const n = (k: string) => Number(p[k]);
  let b: SceneBounds;
  switch (tag) {
    case 'rect': if(n('width')===0 || n('height')===0)return null; b = [n('x'),n('y'),n('x')+n('width'),n('y')+n('height')]; break;
    case 'circle': if(n('r')===0)return null; b = [n('cx')-n('r'),n('cy')-n('r'),n('cx')+n('r'),n('cy')+n('r')]; break;
    case 'ellipse': if(n('rx')===0 || n('ry')===0)return null; b = [n('cx')-n('rx'),n('cy')-n('ry'),n('cx')+n('rx'),n('cy')+n('ry')]; break;
    case 'line': b = [Math.min(n('x1'),n('x2')),Math.min(n('y1'),n('y2')),Math.max(n('x1'),n('x2')),Math.max(n('y1'),n('y2'))]; break;
    case 'polyline': case 'polygon': case 'path': {
      const coords = poly ?? String(tag === 'path' ? p.d : p.points).match(/-?\d+(?:\.\d+)?(?:e[+-]?\d+)?/gi)?.map(Number) ?? [];
      if (coords.length < 2 || coords.length % 2) return undefined;
      b = [Infinity,Infinity,-Infinity,-Infinity];
      for(let j=0;j<coords.length;j+=2) {
        const x=coords[j]!,y=coords[j+1]!;
        b[0]=Math.min(b[0],x); b[1]=Math.min(b[1],y);
        b[2]=Math.max(b[2],x); b[3]=Math.max(b[3],y);
      }
      break;
    }
    case 'text': {
      if (!text.trim()) return null;
      const size = n('font-size'); const w = size*Array.from(text).length;
      const x = n('x') - (p['text-anchor'] === 'middle' ? w/2 : p['text-anchor'] === 'end' ? w : 0);
      b = [x-size,n('y')-size*1.5,x+w+size,n('y')+size*.5]; break;
    }
    default: return undefined;
  }
  if (!b.every(Number.isFinite)) return undefined;
  if (stroked) { const d = Number(p['stroke-width'] ?? 1)/2; b = [b[0]-d,b[1]-d,b[2]+d,b[3]+d]; }
  if (p.transform) {
    const m = /^rotate\((-?[\d.]+) (-?[\d.]+) (-?[\d.]+)\)$/.exec(String(p.transform));
    if (!m) return undefined;
    const [angle,cx,cy] = m.slice(1).map(Number) as [number,number,number];
    const rad = angle*Math.PI/180; const c = Math.cos(rad); const s = Math.sin(rad);
    const xy = [[b[0],b[1]],[b[0],b[3]],[b[2],b[1]],[b[2],b[3]]].map(([x,y])=>[cx+(x!-cx)*c-(y!-cy)*s,cy+(x!-cx)*s+(y!-cy)*c]);
    b = [Math.min(...xy.map(v=>v[0]!)),Math.min(...xy.map(v=>v[1]!)),Math.max(...xy.map(v=>v[0]!)),Math.max(...xy.map(v=>v[1]!))];
  }
  return b.every(Number.isFinite) ? b : undefined;
}

// Optional composition crop: contain all estimated painted bounds, retain at
// least one third of the original span on each axis, and never crop an
// out-of-frame object. Pure presentation metadata; no coordinate rewriting.
export function sceneFocusBounds(b: SceneBounds, canvas: SceneBounds = SCENE_VIEW): SceneBounds | null {
  if (![...b,...canvas].every(Number.isFinite)) return null;
  const cw=canvas[2]-canvas[0], ch=canvas[3]-canvas[1];
  if (cw<=0 || ch<=0 || b[2]<b[0] || b[3]<b[1] || b[0]<canvas[0] || b[1]<canvas[1] || b[2]>canvas[2] || b[3]>canvas[3]) return null;
  const w=b[2]-b[0], h=b[3]-b[1];
  const pad=Math.max(2,Math.max(w,h)*.10);
  const fw=Math.min(cw,Math.max(cw/3,w+2*pad)), fh=Math.min(ch,Math.max(ch/3,h+2*pad));
  if (fw*fh>cw*ch*.60) return null; // avoid offering a negligible crop
  const x=Math.max(canvas[0],Math.min(canvas[2]-fw,(b[0]+b[2]-fw)/2));
  const y=Math.max(canvas[1],Math.min(canvas[3]-fh,(b[1]+b[3]-fh)/2));
  return [x,y,x+fw,y+fh];
}
// Pair the height cap with an intrinsic-ratio width cap, so SVG meet does not
// reserve an oversized viewport around a narrow drawing.
export function sceneAspectWidth(b: SceneBounds, compact = false): string {
  const ratio=(b[2]-b[0])/(b[3]-b[1]);
  return `${Math.min(compact ? 22 : 36,Number.isFinite(ratio)&&ratio>0 ? 25*ratio : 31.25)}rem`;
}
