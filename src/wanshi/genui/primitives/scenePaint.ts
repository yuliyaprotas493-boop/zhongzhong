// R4.05: bounded declarative paint and clip descriptions. Pure data boundary
// for Rust parity; no CSS/URL/script supplied by the model reaches the DOM.
import { splitSceneFields, sceneCoord, scenePath } from './sceneGeometry';
import { evalSceneExpr } from './sceneMath';
import { scenePaintBounds, type SceneBounds } from './sceneViewport';
import { SCENE_COLOR_ROLE_NAMES, SCENE_LIMITS, SCENE_MATERIAL_KINDS } from '../schema/scene';
export type SceneStop = { offset: number; color: string; opacity: number; tint?: number; fallbackColor?: string };
export type SceneGradient = { kind: 'linearGradient' | 'radialGradient'; attrs: Record<string, string | number>; stops: SceneStop[] };
export type SceneClip = { kind: 'rect' | 'circle' | 'ellipse' | 'path'; attrs: Record<string, number | string>; bounds: SceneBounds };
// Semantic tokens share the existing J / universal theme authority. No model CSS.
export const SCENE_COLOR_ROLES = {
  'role-ink': 'var(--universal-ink,currentColor)',
  'role-muted': 'var(--universal-muted,currentColor)',
  'role-accent': 'var(--universal-accent,currentColor)',
  'role-paper': 'var(--universal-paper,#f7f6f2)',
  'role-surface': 'var(--universal-surface,#f7f6f2)',
  'role-positive': 'var(--j-positive,var(--universal-accent,currentColor))',
  'role-warning': 'var(--j-warning,var(--universal-accent,currentColor))',
  'role-negative': 'var(--j-negative,var(--universal-accent,currentColor))',
} as const satisfies Record<typeof SCENE_COLOR_ROLE_NAMES[number], string>;
export function sceneRoleColor(token:string):string|null {
  return Object.hasOwn(SCENE_COLOR_ROLES,token) ? SCENE_COLOR_ROLES[token as keyof typeof SCENE_COLOR_ROLES] : null;
}
export const isSceneSolid = (s: string) => /^(?:p[0-7]|#[0-9a-fA-F]{6}|currentColor|current|none)$/.test(s) || sceneRoleColor(s)!==null;
const unit = (v: number | null): v is number => v !== null && v >= 0 && v <= 1;
export function parseSceneGradient(raw: string, vars: Record<string,number>): SceneGradient | null {
  if (raw.length > 1024) return null;
  const match = /^(linear|radial|linearUser|radialUser)\((.*)\)$/.exec(raw);
  if (!match) return null;
  const name = match[1]!, radial = name.startsWith('radial'), user = name.endsWith('User');
  const fields = splitSceneFields(match[2]!, ';');
  const n = radial ? 3 : 4;
  if (fields.length < n+SCENE_LIMITS.gradientStopsMin || fields.length > n+SCENE_LIMITS.gradientStopsMax) return null;
  const coords = fields.slice(0,n).map(s=>evalSceneExpr(s,vars));
  if (!coords.every(user ? sceneCoord : unit)) return null;
  const [a,b,c,d] = coords as number[];
  if (radial ? c! <= 0 : a === c && b === d) return null;
  const stops: SceneStop[] = [];
  for (const field of fields.slice(n)) {
    const [offset, color, alpha, ...rest] = splitSceneFields(field, ':');
    if (offset === undefined || color === undefined || rest.length || !isSceneSolid(color) || color === 'none') return null;
    const v = evalSceneExpr(offset,vars), opacity = alpha === undefined ? 1 : evalSceneExpr(alpha,vars);
    if (!unit(v) || !unit(opacity) || v < (stops.at(-1)?.offset ?? 0)) return null;
    stops.push({offset:v,color,opacity});
  }
  return {kind:radial?'radialGradient':'linearGradient',attrs:{gradientUnits:user?'userSpaceOnUse':'objectBoundingBox',...(radial?{cx:a!,cy:b!,r:c!}:{x1:a!,y1:b!,x2:c!,y2:d!})},stops};
}
// A material is a bounded 2D paint recipe, not a new component, texture,
// filter or physical lighting engine. Direction follows local coordinates.
// Tint is a signed fraction of white (+) or black (-), applied by the renderer.
export function parseSceneMaterial(raw:string,vars:Record<string,number>):SceneGradient|null {
  if(raw.length>512)return null;
  const m=/^material\((.*)\)$/.exec(raw);if(!m)return null;
  const f=splitSceneFields(m[1]!,';');if(f.length!==4)return null;
  const [kind,color]=f;
  if(!kind || !(SCENE_MATERIAL_KINDS as readonly string[]).includes(kind))return null;
  if(!color||color==='none'||!isSceneSolid(color))return null;
  const strength=evalSceneExpr(f[2]!,vars),angle=evalSceneExpr(f[3]!,vars);
  if(!unit(strength)||angle===null||!Number.isFinite(angle))return null;
  const a=(angle%360)*Math.PI/180, dx=Math.cos(a),dy=Math.sin(a);
  const stable=(v:number)=>Math.round(v*1e6)/1e6;
  const stops=(items:readonly (readonly [number,number,number])[]):SceneStop[]=>items.map(([offset,tint,opacity])=>({offset,color,opacity:stable(opacity),tint:stable(tint*strength)}));
  const linear=(items:readonly (readonly [number,number,number])[]):SceneGradient=>({kind:'linearGradient',attrs:{gradientUnits:'objectBoundingBox',x1:stable(.5-dx*.5),y1:stable(.5-dy*.5),x2:stable(.5+dx*.5),y2:stable(.5+dy*.5)},stops:stops(items)});
  const radial=(items:readonly (readonly [number,number,number])[],centered=false):SceneGradient=>({kind:'radialGradient',attrs:{gradientUnits:'objectBoundingBox',cx:stable(.5-(centered?0:dx*.22)),cy:stable(.5-(centered?0:dy*.22)),r:centered ? .5 : .8},stops:stops(items)});
  switch(kind){
    case 'matte':return linear([[0,.42,1],[.48,0,1],[1,-.34,1]]);
    case 'ceramic':return radial([[0,.72,1],[.28,.22,1],[.62,0,1],[1,-.48,1]]);
    case 'metal':return linear([[0,-.35,1],[.23,.58,1],[.42,.05,1],[.57,-.28,1],[.8,.48,1],[1,-.24,1]]);
    case 'frost':return linear([[0,.65,1],[.32,.18,1-strength*.52],[.68,0,1-strength*.65],[1,.36,1-strength*.16]]);
    case 'glow':return radial([[0,.55,strength],[.22,.12,strength*.7],[.58,0,strength*.25],[1,0,0]],true);
    case 'shadow':{
      // Ink can be pale in a dark skin; a shadow must still darken.
      const g=radial([[0,0,strength*.48],[.48,0,strength*.27],[1,0,0]],true);
      return {...g,stops:g.stops.map(stop=>({...stop,tint:-.9,fallbackColor:'#151515'}))};
    }
    default:return null;
  }
}
// Explicit pigment is independent of the host theme: resolve its sRGB tint
// once, not through a CSS feature that old WebViews may lack. Symbolic theme
// colors keep their live CSS references and progressive enhancement.
export function sceneLiteralTint(base:string,tint:number|undefined):string|null {
  if(!/^#[0-9a-fA-F]{6}$/.test(base)||!Number.isFinite(tint)||Math.abs(tint!)>1)return null;
  const amount=Math.abs(tint!),target=tint!>0?255:0;
  return '#'+[1,3,5].map(i=>{const channel=parseInt(base.slice(i,i+2),16);return Math.round(channel+(target-channel)*amount).toString(16).padStart(2,'0');}).join('');
}
// Use a solid fallback attribute plus this optional CSS declaration. On older
// browsers that do not support color-mix the base color remains readable.
export function sceneTintColor(base:string,tint:number|undefined):string|null {
  if(!tint||!Number.isFinite(tint)||Math.abs(tint)>1)return null;
  return `color-mix(in srgb, ${base}, ${tint>0?'#ffffff':'#000000'} ${Math.round(Math.abs(tint)*10000)/100}%)`;
}
export function parseSceneClip(raw: string, vars: Record<string,number>): SceneClip | null {
  if (raw.length > 512) return null;
  const path=/^path\((.*)\)$/.exec(raw);
  if(path){
    // Clip geometry uses the same safe absolute path grammar; no external SVG.
    const commands=splitSceneFields(path[1]!, '|');
    let open=false;
    for(const cmd of commands){ const op=splitSceneFields(cmd,' ')[0]; if(op==='M'){if(open)return null;open=true;}else if(op==='Z')open=false; }
    if(open)return null;
    const d=scenePath(path[1]!,vars); if(!d)return null;
    const bounds=scenePaintBounds('path',{d,fill:'currentColor'});
    return bounds?{kind:'path',attrs:{d,'clip-rule':'evenodd'},bounds}:null;
  }
  const m=/^(rect|circle|ellipse)\((.*)\)$/.exec(raw); if(!m)return null;
  const kind=m[1] as 'rect'|'circle'|'ellipse'; const values=splitSceneFields(m[2]!, ';').map(s=>evalSceneExpr(s,vars));
  if(values.length !== (kind==='circle'?3:4)||!values.every(sceneCoord))return null;
  const [a,b,c,d]=values as number[]; if(c!<=0||(kind!=='circle'&&d!<=0))return null;
  if(kind==='rect')return {kind,attrs:{x:a!,y:b!,width:c!,height:d!},bounds:[a!,b!,a!+c!,b!+d!]};
  const ry=kind==='circle'?c!:d!;
  return {kind,attrs:kind==='circle'?{cx:a!,cy:b!,r:c!}:{cx:a!,cy:b!,rx:c!,ry},bounds:[a!-c!,b!-ry,a!+c!,b!+ry]};
}
export function intersectSceneBounds(a:SceneBounds,b:SceneBounds):SceneBounds|null {
  const c:SceneBounds=[Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])];
  return c[0]<=c[2]&&c[1]<=c[3]?c:null;
}
