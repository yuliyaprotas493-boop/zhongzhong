import type { createRegionTool } from './sceneRegion';
import { prepareSceneWipe, type SceneWipe } from './sceneWipe';
import { prepareSceneObjects } from './sceneComposition';
import type { createSceneLens } from './sceneLens';
import { traceBudget, traceCoords, type TraceBudget } from './sceneTrace';
import type {createSceneInk} from './sceneInk';
import type { SceneSpotLayer } from './sceneSpots';
import { frameText } from './frameText';
import type { SceneIncremental } from './sceneIncremental';
import { parseSceneLegend } from './sceneArt';
import { sceneRelationFrame, type PreparedSceneRelations } from './sceneRelations';
import { parseSceneGradient, parseSceneMaterial, sceneRoleColor, sceneTintColor, sceneLiteralTint, intersectSceneBounds, type SceneClip, type SceneGradient } from './scenePaint';
import { SCENE_VIEW, sceneFocusBounds, sceneAspectWidth, fitSceneBounds, mergeSceneBounds, sceneIntersects, scenePaintBounds, sceneViewBox, type SceneBounds } from './sceneViewport';
import { sceneCoord, scenePath, sceneArrow, splitSceneFields } from './sceneGeometry';
import { composeSceneObjects, expandSceneObjects, type SceneObjectPlan, composeSceneMatrix, transformSceneBounds, SCENE_IDENTITY, type SceneMatrix, type SceneComposedNode } from './sceneComposition';
import { evalSceneExpr, sceneReadouts, sceneMotionActive, sceneCueAt, sceneTime, SCENE_INPUTS } from './sceneMath';
import { FCHART_SLICE_KINDS, FCHART_SLICE_LIMITS } from '../schema/structuralDetail';
export { evalSceneExpr, parseSceneParams, parseSceneMotion, sampleSceneMotion, sceneReadouts } from './sceneMath';
export type { SceneParam, SceneTrack, SceneMotion } from './sceneMath';
export { sceneObjectToString } from './sceneObjectCodec';
import { h, provide, inject, reactive, type VNodeChild } from 'vue';
import { sourceText } from './sourceText';
import { fchartOptions, FCHART_VISIBLE_ROWS } from '../fchartSelection';
import { compactChartSummary, presentationSurface } from '../art-policy/presentation';

// U05-FAST F/G 深化：FChart 16 编码 + Scene 表达式/参数/演形轨道。
// 数据形状只用既有校验种类：FChart data=Series[]（label+values）、labels=string[]、
// start=number；Scene objects/params/tracks/readouts=string[]。非法条目跳过并计数，不补画、不猜值；
// 零与缺失区分（matrix -1=缺失）；本地交互零模型调用，演形默认不自动播放。

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const record = (v: unknown): Record<string, any> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>) : {};
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const fmt = (v: number) => String(Math.round(v * 100) / 100);

const PALETTE_FALLBACK = ['#4e6e81', '#b06a5b', '#7d8f5a', '#c19a55', '#7a6a9e', '#996d80', '#5f8575', '#a05c7a'];
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
export const palette = (i: number) => `var(--j-palette-${((i % 8) + 8) % 8}, ${PALETTE_FALLBACK[((i % 8) + 8) % 8]})`;

/* F 三色板（inpage-f PROTOCOL_F：保留原六色，GAE-07 补齐两个独立槽位）。
   palette() 走 --j-palette-N 变量，色板只在 figure 上局部覆写变量，不动全局主题。 */
export const FCHART_PALETTES = {
  spectrum: ['#6689D0', '#369783', '#C18B45', '#BD6982', '#8874B5', '#648FA4', '#9B765D', '#748B4B'],
  mineral: ['#628A80', '#A88A50', '#728DAD', '#AA7167', '#89799F', '#81956F', '#B06D89', '#587E92'],
  crystal: ['#597ACD', '#3E9BAE', '#7B88CE', '#9D78BC', '#579D94', '#858FAB', '#B58A77', '#657F9D'],
} as const;
export type FChartPalette = keyof typeof FCHART_PALETTES;
export function fchartPaletteStyle(name: unknown): Record<string, string> | undefined {
  if (typeof name !== 'string' || !Object.hasOwn(FCHART_PALETTES, name)) return undefined;
  const colors = FCHART_PALETTES[name as FChartPalette];
  const style: Record<string, string> = {};
  for (let i = 0; i < 8; i++) style[`--j-palette-${i}`] = colors[i]!;
  return style;
}

/* F group/slice 本地联动（PROTOCOL_F）：同 group 图共享选中项，slice 图按选中帧换数据。
   纯本地状态，零模型调用；选中值是行 label（生产行无 id，label 即身份）。 */
// A shared string published by two messages is not a shared state grant.
// Keep controls linked within one mounted surface, including its stream handoff.
const chartScope = Symbol('chart-selection');
export function provideChartScope(): void {
  let selected: Map<string,string> | undefined;
  provide(chartScope, () => selected ??= reactive(new Map<string,string>()));
}
export function useChartSelection(): Map<string,string> {
  return inject<() => Map<string,string>>(chartScope)?.() ?? reactive(new Map<string,string>());
}
export interface FChartSliceFrame { id: string; label: string; rows: { label: string; values: number[] }[] }
export function fchartSliceFrame(p: Record<string, any>, choices?: ReadonlyMap<string,string>): FChartSliceFrame | null {
  const slice = record(p.slice);
  const frames = Array.isArray(slice.frames) ? slice.frames.slice(0, FCHART_SLICE_LIMITS.frames) : [];
  if (!frames.length || typeof slice.group !== 'string' || !slice.group) return null;
  const norm = (f: unknown): FChartSliceFrame => {
    const r = record(f);
    return {
      id: str(r.id), label: str(r.label),
      rows: (Array.isArray(r.rows) ? r.rows : []).slice(0, FCHART_SLICE_LIMITS.rows).map((row: unknown) => ({
        label: str(record(row).label),
        values: Array.isArray(record(row).values) ? record(row).values.map(num)
          : typeof record(row).value === 'number' ? [num(record(row).value)] : [],
      })),
    };
  };
  const list = frames.map(norm).filter(f => f.id);
  if (!list.length) return null;
  const selected = choices?.get(slice.group);
  return list.find(f => f.id === selected) ?? list[0]!;
}

/* J motif 母题（inpage-j art-runtime 8 母题原样移植）：纯装饰，aria-hidden，
   不是数据图、不承载事实。vivid 0..100 只调本图饱和度（J：饱和度只作用类别色）。 */
export const MOTIF_NAMES = ['facet', 'ring', 'flow', 'weave', 'network', 'strata', 'wave', 'domain'] as const;
type MotifShape = [string, Record<string, string | number>];
const mPath = (d: string, p: number): MotifShape => ['path', { d, fill: `var(--j-p${p},currentColor)` }];
const mCircle = (cx: number, cy: number, r: number, p: number): MotifShape => ['circle', { cx, cy, r, fill: `var(--j-p${p},currentColor)` }];
const mRect = (x: number, y: number, width: number, height: number, p: number): MotifShape => ['rect', { x, y, width, height, rx: 1, fill: `var(--j-p${p},currentColor)` }];
const mStroke = (d: string, p: number): MotifShape => ['path', { d, fill: 'none', stroke: `var(--j-p${p},currentColor)`, 'stroke-width': 1.6, 'stroke-linecap': 'round' }];
const MOTIFS: Record<string, MotifShape[]> = {
  facet: [mPath('M5 43V28l4-4h6v19Z', 0), mPath('M20 43V17l4-4h6v30Z', 1), mPath('M35 43V7l4-4h6v40Z', 2)],
  ring: [0, 1, 2].map(p => ['circle', { cx: 24, cy: 24, r: 19 - p * 6, fill: 'none', stroke: `var(--j-p${p},currentColor)`, 'stroke-width': 3, pathLength: 100, 'stroke-dasharray': `${[75, 58, 82][p]} 100`, transform: `rotate(${p * 57 - 90} 24 24)` }] as MotifShape),
  flow: [0, 1, 2].map(p => mPath(`M3 ${7 + p * 14} C19 ${7 + p * 14} 29 ${35 - p * 14} 45 ${35 - p * 14} v5 C29 ${40 - p * 14} 19 ${12 + p * 14} 3 ${12 + p * 14} Z`, p)),
  weave: Array.from({ length: 16 }, (_, i) => mRect(4 + (i % 4) * 10, 4 + Math.floor(i / 4) * 10, 8, 8, Math.floor(i / 4))),
  network: [...([[6, 9], [26, 5], [42, 15], [8, 38], [37, 41]] as const).flatMap(([x, y], i) => [mStroke(`M24 24 Q${(24 + x) / 2 + 3} ${(24 + y) / 2 - 4} ${x} ${y}`, i), mCircle(x, y, 2.8, i)]), mCircle(24, 24, 4, 0)],
  strata: [0, 1, 2].map(i => mPath(`M24 ${3 + i * 12} L44 ${12 + i * 12} L24 ${21 + i * 12} L4 ${12 + i * 12} Z`, i)),
  wave: [7, 15, 25, 16, 39, 26, 32, 17, 8].map((ht, i) => mRect(3 + i * 4.8, 24 - ht / 2, 3, ht, Math.floor(i / 3))),
  domain: [mRect(3, 3, 24, 22, 0), mRect(29, 3, 16, 12, 1), mRect(29, 17, 16, 14, 2), mRect(3, 27, 12, 18, 3), mRect(17, 27, 10, 18, 4), mRect(29, 33, 16, 12, 5)],
};
export function renderMotif(p: Record<string, any>): VNodeChild {
  const name = (MOTIF_NAMES as readonly string[]).includes(str(p.name)) ? str(p.name) : 'facet';
  const vivid = typeof p.vivid === 'number' && Number.isFinite(p.vivid) ? clamp(p.vivid, 0, 100) : 100;
  return h('svg', {
    class: 'j-motif', viewBox: '0 0 48 48', 'aria-hidden': 'true', focusable: 'false',
    'data-motif': name, ...(p.size === 'compact' ? { 'data-size': 'compact' } : {}),
    ...(vivid !== 100 ? { style: { filter: `saturate(${vivid / 100})` } } : {}),
  }, MOTIFS[name]!.map(([tag, attrs]) => h(tag, attrs)));
}

function resolveFill(token: string): string | null {
  const slot = /^p([0-7])$/.exec(token);
  if (slot) return palette(Number(slot[1]));
  const role=sceneRoleColor(token); if(role)return role;
  if (token === 'current') return 'currentColor'; // 模型高频简写，量跑实测
  return HEX_COLOR.test(token) || token === 'none' || token === 'currentColor' ? token : null;
}

/* ---------------- G 几何 ---------------- */
// objects 每条「kind,坐标…,fill[,o=不透明度][,w=描边宽][,rot=度:cx:cy]」；坐标可为表达式。
// kind: rect/circle/ellipse/line/poly/curve/text；repeat:次数:模板（$i 为序号，禁嵌套）。

const NAMED_FIELD = /^(?:cx|cy|r|rx|ry|x|y|x1|y1|x2|y2|fill|color|stroke)=(.+)$/;
let sceneSerial = 0;
export const nextSceneResourcePrefix = () => `egi-scene-${++sceneSerial}`;
function sceneResources(prefix: string) {
  const defs: VNodeChild[] = [], keys = new Map<string,string>(), order: string[] = [];
  // Constant recipes are pure: decode once per frame, even when a repeated
  // motif has dozens of instances. Never cache a resource URL (rollback can
  // recycle IDs), a variable expression, or anything across Scene instances.
  const constantPaint = new Map<string,{gradient:SceneGradient;key:string}|null>();
  const decodePaint=(token:string, vars:Record<string,number>)=>{
    const constant=token.length<=512 && !token.includes('$');
    if(constant && constantPaint.has(token))return constantPaint.get(token)!;
    const gradient=parseSceneGradient(token,vars) ?? parseSceneMaterial(token,vars);
    const entry=gradient?{gradient,key:JSON.stringify(gradient)}:null;
    if(constant && constantPaint.size<128)constantPaint.set(token,entry);
    return entry;
  };
  const allocate = (key: string, node: (id:string)=>VNodeChild): string|null => {
    const old=keys.get(key); if(old) return `url(#${old})`;
    if(defs.length>=128)return null;
    const id=`${prefix}-${defs.length}`; keys.set(key,id); order.push(key); defs.push(node(id)); return `url(#${id})`;
  };
  return {defs, checkpoint:()=>defs.length, rollback:(n:number)=>{while(defs.length>n){defs.pop();keys.delete(order.pop()!);}}, paint(token:string, vars:Record<string,number>, allowObjectBox=true):string|null {
    const solid=resolveFill(token); if(solid)return solid;
    const decoded=decodePaint(token,vars); if(!decoded)return null;
    const {gradient:g,key}=decoded; if(!allowObjectBox&&g.attrs.gradientUnits==='objectBoundingBox')return null;
    if(g.stops.every(s=>s.opacity===0))return 'none';
    return allocate(key,id=>h(g.kind,{id,...g.attrs},g.stops.map(s=>{const base=resolveFill(s.color)!;const literal=sceneLiteralTint(base,s.tint);const tint=literal===null?sceneTintColor(base,s.tint):null;return h('stop',{offset:s.offset,'stop-color':literal??s.fallbackColor??base,'stop-opacity':s.opacity,...(tint?{style:{'stop-color':tint}}:{})});})));
  }, clip(c:SceneClip):string|null {
    return allocate(JSON.stringify(c),id=>h('clipPath',{id,clipPathUnits:'userSpaceOnUse'},[h(c.kind,c.attrs)]));
  }};
}
function sceneShape(raw: string, vars: Record<string, number>, resources: ReturnType<typeof sceneResources>, traces: TraceBudget & { poly?:number[] }): VNodeChild | null {
  // 具名字段形（circle,cx=50,cy=40,r=$半径,fill=p3，复跑实测）剥键名后同位置形处理；
  // o=/w=/rot= 修饰符不在剥除名单，走原尾部修饰逻辑。
  // 空格分隔形（circle 50 40 $半径 #ff0000，复跑实测）：非 text 段按括号外空白再切。
  const comma = splitSceneFields(raw, ',');
  const head = splitSceneFields(comma[0] ?? '', ' ')[0];
  const spaced = head === 'path' || head === 'text' || head === 'textc' || head === 'textr' ? comma : comma.flatMap(part => splitSceneFields(part, ' '));
  const parts = spaced.map((part, i) => {
    if (i === 0) return part;
    const m = NAMED_FIELD.exec(part);
    return m ? m[1]! : part;
  });
  const kind = parts[0] ?? '';
  // 条件色与粘连透明度（强模型实测 if($buy;p4;p1o0.3)）：fill 位写 if(条件;色;色)、
  // 色后粘 o<透明度>，此前整图元被丢。只接无歧义形：分支须是纯色/粘连色，
  // 条件求不出仍判非法，不猜颜色。
  const paintToken = (token: string, allowObjectBox = true): { color: string; opacity?: number } | null => {
    const cond = /^if\((.*)\)$/.exec(token.trim());
    if (cond) {
      const args = splitSceneFields(cond[1]!, ';');
      if (args.length !== 3) return null;
      const c = evalSceneExpr(args[0]!, vars);
      return c === null ? null : paintToken(args[c !== 0 ? 1 : 2]!, allowObjectBox);
    }
    const glued = /^(p[0-7]|role-[a-z]+|currentColor|current|#[0-9a-fA-F]{6})o(\d+(?:\.\d+)?|\.\d+)$/.exec(token.trim());
    if (glued) {
      const color = resources.paint(glued[1]!, vars, allowObjectBox);
      const opacity = Number(glued[2]);
      return color && opacity >= 0 && opacity <= 1 ? { color, opacity } : null;
    }
    const color = resources.paint(token, vars, allowObjectBox);
    return color ? { color } : null;
  };
  if (kind === 'text' || kind === 'textc' || kind === 'textr') {
    const anchor = kind === 'textc' ? 'middle' : kind === 'textr' ? 'end' : 'start';
    // text 冒号形（compact 量跑实测 text,50,72:阵界）：y 后冒号接内容，
    // 字号/颜色缺省同对象条目形（6/currentColor）。另接住缺字号颜色形
    // text,x,y,内容 与无内容形 text,x,y,fill（标签没写字：无字可画，
    // 跳过不计非法，不编造内容）。
    let fields = parts;
    if (parts.length === 3 && parts[2]!.includes(':')) {
      const at = parts[2]!.indexOf(':');
      fields = [parts[0]!, parts[1]!, parts[2]!.slice(0, at), '6', 'currentColor', parts[2]!.slice(at + 1)];
    } else if (parts.length === 4 && resolveFill(parts[3]!)) {
      const x = evalSceneExpr(parts[1]!, vars); const y = evalSceneExpr(parts[2]!, vars);
      if (x === null || y === null) return null;
      return h('text', { x, y, 'font-size': 6, fill: resolveFill(parts[3]!)!, class: 'g-scene-text' }, '');
    } else if (parts.length === 4) {
      fields = [parts[0]!, parts[1]!, parts[2]!, '6', 'currentColor', parts[3]!];
    }
    if (fields.length < 6) return null;
    const x = evalSceneExpr(fields[1]!, vars); const y = evalSceneExpr(fields[2]!, vars);
    const size = evalSceneExpr(fields[3]!, vars);
    const painted = paintToken(fields[4]!);
    const content = fields.slice(5).join(',');
    if (x === null || y === null || size === null || size <= 0 || !painted || !content) return null;
    return h('text', { x, y, 'font-size': clamp(size, 2, 24), fill: painted.color, ...(painted.opacity !== undefined ? { opacity: painted.opacity } : {}), 'text-anchor': anchor, class: 'g-scene-text' }, content.slice(0, 120));
  }
  // 修饰符拆两格形（强模型实测 rect,…,none,s,p1）：裸 s/o/w/fo/round/dash 后跟一格值，
  // 合并回 key=value 同尾部修饰处理。坐标位不会出现这些裸词，无歧义。
  for (let i = 1; i < parts.length - 1; i++) {
    if (/^(s|o|w|fo|round|dash)$/.test(parts[i]!)) { parts.splice(i, 2, `${parts[i]}=${parts[i + 1]}`); i--; }
  }
  // 坐标:fill 后缀形（compact 量跑实测 circle,50,40,$半径:p2、
  // line,…,40:p5）：冒号把最后一坐标与 fill 粘在一起，拆开同位置形处理；
  // 对称形 fill:坐标 同理。o=/w=/rot= 修饰符含冒号但带 =，不误拆。
  for (let i = 1; i < parts.length; i++) {
    const token = parts[i]!;
    if (token.includes('=')) continue;
    const suffix = /^(.+):(p[0-7]|none|currentColor|current|#[0-9a-fA-F]{6})$/.exec(token);
    if (suffix && evalSceneExpr(suffix[1]!, vars) !== null) {
      parts.splice(i, 1, suffix[1]!, suffix[2]!);
      break;
    }
    const prefix = /^(p[0-7]|none|currentColor|current|#[0-9a-fA-F]{6}):(.+)$/.exec(token);
    if (prefix && evalSceneExpr(prefix[2]!, vars) !== null) {
      parts.splice(i, 1, prefix[2]!, prefix[1]!);
      break;
    }
  }
  let opacity: number | undefined; let width: number | undefined; let transform: string | undefined; let outline: string | undefined;
  let dash: string | undefined; let round: number | undefined; let fillOpacity: number | undefined;
  const seen = new Set<string>();
  while (parts.length > 2) {
    const tail = parts[parts.length - 1]!;
    // 冒号形 s:p1/o:0.6 与裸 dash（强模型实测高频）：同 = 形处理，裸 dash 用默认 2:1。
    const match = /^(s|o|w|rot|dash|round|fo)[=:](.+)$/.exec(tail) ?? (tail === 'dash' ? ['', 'dash', '2:1'] as unknown as RegExpExecArray : null);
    if (!match) break;
    const key = match[1]!, value = match[2]!;
    if (seen.has(key)) return null;
    seen.add(key);
    if (key === 's') { const painted = paintToken(value,!['line','arrow','polyline','curve','trace'].includes(kind)); if (!painted) return null; outline = painted.color; if (painted.opacity !== undefined && opacity === undefined) opacity = painted.opacity; }
    else if (key === 'rot' || key === 'dash') {
      const args = splitSceneFields(value, ':').map(x => evalSceneExpr(x, vars));
      if (args.some(n => n === null)) return null;
      const v = args as number[];
      if (key === 'rot') { if (v.length !== 3 || !sceneCoord(v[1]!) || !sceneCoord(v[2]!)) return null; transform = `rotate(${v[0]! % 360} ${v[1]} ${v[2]})`; }
      else { if (!v.length || v.length > 8 || v.some(n => n <= 0 || n > 100)) return null; dash = v.join(' '); }
    } else {
      const n = evalSceneExpr(value, vars); if (n === null) return null;
      if (key === 'o') opacity = clamp(n, 0, 1);
      else if (key === 'fo') fillOpacity = clamp(n, 0, 1);
      else if (key === 'w') width = clamp(n, 0.1, 8);
      else if (key === 'round') round = clamp(n, 0, 100);
    }
    parts.pop();
  }
  const paintedFill = paintToken(parts[parts.length - 1] ?? '',!['line','arrow','polyline','curve','trace'].includes(kind));
  if (!paintedFill) return null;
  const fill = paintedFill.color;
  if (paintedFill.opacity !== undefined && opacity === undefined) opacity = paintedFill.opacity;
  const extra = { ...(opacity !== undefined ? { opacity } : {}), ...(transform ? { transform } : {}), ...(dash ? { 'stroke-dasharray': dash } : {}) };
  const border = { ...(outline ? { stroke: outline, 'stroke-width': width ?? 1, 'stroke-linejoin': 'round' } : {}), ...(fillOpacity !== undefined ? { 'fill-opacity': fillOpacity } : {}) };
  if (kind === 'path') {
    if (parts.length !== 3) return null;
    const d = scenePath(parts[1]!, vars);
    return d ? h('path', { d, fill, ...border, ...extra }) : null;
  }
  const coords = kind === 'trace' ? traceCoords(parts, vars, traces) : parts.slice(1, -1).map(token => evalSceneExpr(token, vars));
  if (!coords || !coords.every(sceneCoord)) return null;
  const v = coords as number[];
  const stroke = { fill: 'none', stroke: outline ?? fill, 'stroke-width': width ?? 1, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', ...extra };
  switch (kind) {
    case 'rect':
      if (v.length !== 4 || v[2]! < 0 || v[3]! < 0) return null;
      return h('rect', { x: v[0], y: v[1], width: v[2], height: v[3], ...(round !== undefined ? { rx: Math.min(round, v[2]!/2, v[3]!/2) } : {}), fill, ...border, ...extra });
    case 'circle':
      if (v.length !== 3 || v[2]! < 0) return null;
      return h('circle', { cx: v[0], cy: v[1], r: v[2], fill, ...border, ...extra });
    case 'ellipse':
      if (v.length !== 4 || v[2]! < 0 || v[3]! < 0) return null;
      return h('ellipse', { cx: v[0], cy: v[1], rx: v[2], ry: v[3], fill, ...border, ...extra });
    case 'line':
      if (v.length !== 4) return null;
      return h('line', { x1: v[0], y1: v[1], x2: v[2], y2: v[3], stroke: outline ?? fill, 'stroke-width': width ?? 1, 'stroke-linecap': 'round', ...extra });
    case 'arrow': {
      const d = sceneArrow(v); return d ? h('path', { d, ...stroke }) : null;
    }
    case 'trace':
    case 'polyline':
    case 'poly': {
      if (v.length < (kind !== 'poly' ? 4 : 6) || v.length % 2 !== 0) return null;
      const points: string[] = [];
      // Preserve the exact displayed, rounded coordinates for viewport bounds.
      // Sampling thousands of points shouldn't require parsing the SVG back.
      for (let i = 0; i < v.length; i += 2) {
        v[i] = Math.round(v[i]! * 100) / 100;
        v[i+1] = Math.round(v[i+1]! * 100) / 100;
        points.push(`${v[i]},${v[i+1]}`);
      }
      traces.poly=v;
      return kind !== 'poly' ? h('polyline', { points: points.join(' '), ...stroke }) : h('polygon', { points: points.join(' '), fill, ...border, ...extra });
    }
    case 'curve': {
      if (v.length < 8 || (v.length - 2) % 6 !== 0) return null;
      let d = `M${fmt(v[0]!)} ${fmt(v[1]!)}`;
      for (let i = 2; i < v.length; i += 6) {
        d += ` C${fmt(v[i]!)} ${fmt(v[i + 1]!)},${fmt(v[i + 2]!)} ${fmt(v[i + 3]!)},${fmt(v[i + 4]!)} ${fmt(v[i + 5]!)}`;
      }
      return h('path', { d, fill: 'none', stroke: outline ?? fill, 'stroke-width': width ?? 1.5, 'stroke-linecap': 'round', ...extra });
    }
    default:
      return null;
  }
}


export interface SceneEnv {
  brush?: ReturnType<typeof createRegionTool>; brushLive?:boolean;
  comparison?: { spec?: SceneWipe; ready:boolean; draw?:(spec:SceneWipe,share:number)=>VNodeChild };
  lens?: ReturnType<typeof createSceneLens>; ink?:ReturnType<typeof createSceneInk>; grips?: (view:SceneBounds)=>VNodeChild[]; spotNote?: VNodeChild; spots?: (view:SceneBounds, blocked:()=>boolean)=>SceneSpotLayer; incremental?: SceneIncremental; preparedRelations?: PreparedSceneRelations; preparedObjects?: SceneObjectPlan; resourcePrefix?: string; params?: Record<string, number>; time?: number; camera?: SceneBounds; onFit?: (bounds: SceneBounds) => void; onResetCamera?: () => void; observeFrame?: (values:Readonly<Record<string,number>> | undefined)=>void }


export function renderScene(p: Record<string, any>, env: SceneEnv = {}): VNodeChild {
  const label = str(p.label).trim();
  const caption = label && env.resourcePrefix ? env.resourcePrefix+'-caption' : undefined;
  const relations = sceneRelationFrame(p, env.params, env.time, env.preparedRelations, env.incremental);
  const { vars, motion, motionErrors } = relations;
  const cue = sceneCueAt(motion, env.time ?? 0);
  const composition = env.preparedObjects ? expandSceneObjects(env.preparedObjects,vars) : composeSceneObjects(p.objects, vars);
  const traces:TraceBudget & { poly?:number[] } = traceBudget();
  const resources = sceneResources(env.resourcePrefix ?? nextSceneResourcePrefix());
  let invalid = composition.invalid;
  const extent: { bounds: SceneBounds | null } = { bounds: null };
  const painted: SceneBounds[] = [];
  // Keep a bounded, literal reading aid for in-frame SVG text. No semantic inference.
  const labels: { text: string; bounds: SceneBounds }[] = [];
  let labelsOverflow = false;
  let unknown = false;
  const paint = (nodes: SceneComposedNode[], parent: SceneMatrix, visible: boolean, clipBounds?: SceneBounds): VNodeChild[] => {
    const result: VNodeChild[] = [];
    for (const node of nodes) {
      if (node.kind === 'group') {
        const matrix = composeSceneMatrix(parent, node.matrix);
        const nondegenerate = matrix[0]*matrix[3]-matrix[1]*matrix[2] !== 0;
        const clip = node.clip ? resources.clip(node.clip) : undefined;
        if (node.clip && !clip) { invalid++; continue; }
        const localClip = node.clip ? transformSceneBounds(node.clip.bounds,matrix) : undefined;
        const combinedClip = localClip && clipBounds ? intersectSceneBounds(localClip,clipBounds) : localClip ?? clipBounds;
        const children = paint(node.children, matrix, visible && node.opacity>0 && nondegenerate && combinedClip!==null, combinedClip ?? undefined);
        if (children.length) result.push(h('g', { transform: `matrix(${node.matrix.join(' ')})`, opacity: node.opacity, ...(clip?{'clip-path':clip}:{}) }, children));
        continue;
      }
      const checkpoint=resources.checkpoint();
      traces.poly=undefined;
      const shape = sceneShape(node.raw, node.vars, resources, traces);
      if (!shape) { resources.rollback(checkpoint); invalid++; continue; }
      result.push(shape);
      if (!visible) continue;
      if (typeof shape !== 'object' || !('type' in shape) || typeof shape.type !== 'string') { unknown = true; continue; }
      const box = scenePaintBounds(shape.type, shape.props ?? {}, typeof shape.children === 'string' ? shape.children : '', traces.poly);
      if (box === undefined) unknown = true;
      else if (box) { const world=transformSceneBounds(box,parent); const clipped=clipBounds?intersectSceneBounds(world,clipBounds):world; if(clipped){painted.push(clipped); extent.bounds=mergeSceneBounds(extent.bounds,clipped);
        if (shape.type === 'text' && typeof shape.children === 'string' && shape.children.trim()) {
          if (labels.length < 256) labels.push({text: shape.children, bounds: clipped});
          else labelsOverflow = true;
        }
      } }
    }
    return result;
  };
  // One coordinate system and one render budget. The two copies are
  // complementary clips, not two stretched charts or a second evaluator.
  const asked=p.wipe!==undefined;
  const pair=asked && composition.nodes.length===2 && composition.nodes.every(n=>n.kind==='group');
  const spec=pair&&!composition.invalid&&!composition.truncated
    ? (env.comparison ? env.comparison.spec : prepareSceneWipe(p,env.preparedObjects??prepareSceneObjects(p.objects))) : undefined;
  let split=false, marker:VNodeChild=null;
  const drawSides=():VNodeChild[]=>{
    if(!asked)return paint(composition.nodes,SCENE_IDENTITY,true);
    if(!spec)return paint(composition.nodes.every(n=>n.kind==='group')?composition.nodes.slice(0,1):composition.nodes,SCENE_IDENTITY,true);
    const share=env.comparison?.draw ? env.params?.[spec.param.name]??spec.param.value : spec.param.value;
    const clips:SceneBounds[]=[[0,0,share,80],[share,0,100,80]];
    const urls=clips.map(bounds=>resources.clip({kind:'rect',bounds,attrs:{
      x:bounds[0],y:0,width:bounds[2]-bounds[0],height:80,
    }}));
    const parts=composition.nodes.map(node=>{
      const start=painted.length, at=labels.length;
      const layer=paint([node],SCENE_IDENTITY,true);
      const text=labels.splice(at);
      return {layer,text,visible:painted.slice(start).some(box=>sceneIntersects(box,SCENE_VIEW))};
    });
    if(invalid||!parts.every(s=>s.visible&&s.layer.length)||urls.some(url=>!url)){
      const first=parts.find(s=>s.visible)??parts[0]!;
      labels.push(...first.text);
      return first.layer;
    }
    split=true;
    if(env.comparison)env.comparison.ready=true;
    if(!env.brush?.active()&&!env.ink?.active()&&!env.lens?.active())marker=env.comparison?.draw?.(spec,share)??null;
    return parts.map(({layer,text},i)=>{
      const b=clips[i]!;
      if(b[2]>b[0])for(const t of text){
        const visible=intersectSceneBounds(t.bounds,b);
        if(visible)labels.push({text:t.text,bounds:visible});
      }
      return h('g',{class:i?'g-scene-wipe-right':'g-scene-wipe-left','clip-path':urls[i],
        'aria-hidden':b[2]===b[0]?'true':undefined},layer);
    });
  };
  const shapes=drawSides();
  const bounds = extent.bounds;
  const readouts = sceneReadouts(p.readouts, vars);
  const fixed = !!env.brush || split;
  const camera = fixed ? SCENE_VIEW : env.camera ?? SCENE_VIEW;
  const noPaint = !unknown && !bounds;
  const outside = !unknown && !!bounds && !painted.some(box => sceneIntersects(box, camera));
  const clipped = !fixed && !unknown && !!bounds && (bounds[0] < camera[0] || bounds[1] < camera[1] || bounds[2] > camera[2] || bounds[3] > camera[3]);
  // Static direct rendering can recover immediately. Live scenes only change
  // camera on user input so moving shapes do not cause zoom/pan oscillation.
  const recover = outside && !env.onFit && bounds ? fitSceneBounds(bounds) : null;
  // Content framing is opt-in for static diagrams only; never chase moving
  // geometry or external/interactive data. The player can still focus a
  // snapshot manually, with the existing camera reset path.
  const focus = !fixed && !unknown && !env.camera && bounds && !sceneMotionActive(motion)
    ? sceneFocusBounds(bounds) : null;
  const authoredFocus = p.framing === 'content' && focus &&
    !(Array.isArray(p.params) && p.params.length) && !(Array.isArray(p.tracks) && p.tracks.length) &&
    !SCENE_INPUTS.some(key=>p[key] !== undefined) && !Object.keys(env.params ?? {}).length ? focus : null;
  const view = recover ?? authoredFocus ?? camera;
  // An authored static illustration is not a camera tool. Keep recovery,
  // labels, diagnostics and interactive scenes available regardless of intent.
  const quietIllustration = p.presentation === 'illustration' && !sceneMotionActive(motion) &&
    ![p.params,p.tracks,p.relations].some(v=>Array.isArray(v)&&v.length) &&
    !SCENE_INPUTS.some(key=>p[key]!==undefined) && !Object.keys(env.params ?? {}).length;
  // Do not detach an active pointer because a trial value just hid the last mark.
  const brushing=env.brush?.active()===true;
  const canDraw = brushing || (shapes.length && !noPaint && (!outside || recover));
  // A live timeline keeps its authored viewport even when a valid frame is blank.
  // This does not invent visible geometry, suppress diagnostics, or alter static recovery.
  const liveMotion = !!env.onFit && sceneMotionActive(motion);
  const keepFrame = liveMotion && shapes.length > 0;
  // The bounding boxes are conservative, so call these diagram labels, not
  // verified visible pixels. Omit clipped-away/transparent subtrees.
  const near = canDraw && env.lens?.active();
  const grips = canDraw && !near && !brushing && env.grips?.(view);
  const spots = canDraw && env.spots?.(view,()=>env.ink?.active()===true||env.lens?.active()===true||env.brush?.active()===true);
  const inViewLabels = canDraw ? [...new Set(labels.filter(item=>sceneIntersects(item.bounds,view)).map(item=>item.text))] : [];
  const readingLabels = inViewLabels.slice(0,24);
  const legend = parseSceneLegend(p.legend);
  const paletteStyle = fchartPaletteStyle(p.palette);
  const artPalette = paletteStyle ? p.palette : p.palette === 'tonal' ? 'tonal' : undefined;

  const figure = h('figure', {
    class: ['g', 'g-scene'],
    ...(artPalette ? { 'data-palette': artPalette } : {}),
    ...(paletteStyle ? { style: paletteStyle } : {}),
    ...(p.annotation === 'halo' ? { 'data-annotation': 'halo' } : {}),
    ...(invalid > 0 ? { 'data-invalid-count': String(invalid) } : {}),
    ...(composition.truncated ? { 'data-truncated': 'true' } : {}),
    ...(sceneMotionActive(motion) ? { 'data-motion': motion.mode, 'data-time': fmt(sceneTime(motion, env.time ?? 0)) } : {}),
    ...(motionErrors ? { 'data-motion-invalid-count': String(motionErrors) } : {}),
    ...(relations.invalid ? { 'data-relation-invalid-count': String(relations.invalid) } : {}),
    ...(relations.checks.some(c=>c.status==='unknown') ? { 'data-relation-unknown-count': String(relations.checks.filter(c=>c.status==='unknown').length) } : {}),
  }, [
    canDraw && (env.ink || env.lens || (env.brush && env.brushLive))
      ? h('figcaption', { class:'g-scene-caption g-ink-header' }, [label ? h('span',{id:caption},label) : null,
          env.brush && env.brushLive ? h('div',{class:'g-scene-tool-pair'},[
            env.brush.tools(),env.ink?.tools(),env.lens?.tools()]) :
          env.ink && env.lens ? h('div',{class:'g-scene-tool-pair'},[env.ink.tools(),env.lens.tools()]) :
            env.ink?.tools() ?? env.lens?.tools()])
      : label ? h('figcaption', { class: 'g-scene-caption',id:caption }, label) : null,
    liveMotion && motion.cues.length ? h('div', { class: 'g-scene-cue-slot' }, [
      ...motion.cues.map(c => h('p', { key:c.time, class:'g-scene-cue', 'aria-hidden':c!==cue?'true':undefined, 'data-current':c===cue?'true':'false' }, c.label)),
      ...(motion.cues[0]!.time>0 ? [h('p', { key:'before-cue', class:'g-scene-cue', 'aria-hidden':cue?'true':undefined, 'data-current':cue?'false':'true' }, '尚未到达首个阶段')] : []),
    ]) : cue ? h('p', { class: 'g-scene-cue' }, cue.label) : null,
    motionErrors ? h('p', { class: 'g-scene-diagnostic' }, `${motionErrors} 项时间编排无法计算或解析。`) : null,
    (canDraw || keepFrame) ? h('svg', {
      class: 'g-scene-view', viewBox: sceneViewBox(view), role: grips || (spots && spots.dots.length) ? 'group' : 'img',
      ...(canDraw && env.lens ? env.lens.attributes(view) : {}),
      // Chromium arbitrates touch scrolling at the outer SVG viewport. The
      // temporary drawing area owns both axes only while explicitly armed.
      style: { '--g-scene-fit-width': sceneAspectWidth(view, !!authoredFocus && !recover),
        ...(canDraw && (brushing||near||env.ink?.active())?{touchAction:near&&env.lens?.atHome()?'pan-y':'none',userSelect:'none',webkitTouchCallout:'none'}:
          marker?{touchAction:'pan-y pinch-zoom',userSelect:'none'}:{}) },
      'aria-label': label || '图形示意', preserveAspectRatio: 'xMidYMid meet',
    }, canDraw ? (spots || grips || resources.defs.length || env.ink || env.brush ?
      [...(resources.defs.length ? [h('defs',{},resources.defs)] : []), ...shapes, ...(env.brush?[env.brush.layer()]:[]), ...(marker?[marker]:[]), ...(spots ? spots.dots : []), ...(grips || []), ...(env.ink?[env.ink.layer(view)]:[])] : shapes) : []) : null,
    env.spotNote,
    ...(near ? [env.lens!.controls()] : []),
    split && spec ? h('div',{class:'g-scene-wipe-key'},[
      h('bdi',spec.left),h('bdi',spec.right)
    ]) : asked ? h('p',{class:'g-scene-diagnostic',role:'status'},'暂时无法对照两幅图。') : null,
    ...(spots ? [spots.controls] : []),
    canDraw && legend.items.length ? h('ul',{class:'g-scene-legend','aria-label':'图例'},legend.items.map(item=>h('li',[
      h('span', {class:'g-scene-legend-mark','data-mark':item.mark,'aria-hidden':'true',style:{'--g-legend-color':resolveFill(item.color)!}}),
      h('span',item.label),
    ]))) : null,
    legend.invalid ? h('p',{class:'g-scene-diagnostic',role:'status'},`${legend.invalid} 条图例无法解析。`) : null,
    shapes.length && noPaint ? h('p', { class: 'g-scene-diagnostic', role: 'status' }, '当前没有可见图元（可能为透明图形或动画初始帧）。') : null,
    recover ? h('p', { class: 'g-scene-diagnostic' }, '图元超出默认画布，已显示完整范围。') : null,
    clipped && env.onFit && bounds ? h('div', { class: 'g-scene-camera' }, [
      h('span', { role: 'status' }, outside ? '当前图元位于画布之外。' : '部分图元超出当前画布。'),
      h('button', { type: 'button', class: 'g-scene-reset', onClick: () => env.onFit?.(fitSceneBounds(bounds!)) }, '显示完整图形'),
    ]) : null,
    focus && env.onFit && !authoredFocus && !quietIllustration ? h('button', { type:'button', class:'g-scene-frame-action', onClick:()=>env.onFit?.(focus) }, '聚焦图形') : null,
    authoredFocus && env.onFit && !quietIllustration ? h('button', { type:'button', class:'g-scene-frame-action', onClick:()=>env.onFit?.(SCENE_VIEW.slice() as SceneBounds) }, '查看原画布') : null,
    env.camera && env.onResetCamera ? h('button', { type: 'button', class: 'g-scene-reset', onClick: env.onResetCamera }, p.framing==='content'?'恢复默认取景':'恢复原视图') : null,
    invalid > 0 || !shapes.length ? h('p', { class: 'g-scene-diagnostic', role: 'status' },
      shapes.length ? `图形不完整，${invalid} 处未能画出。` : '图形无法呈现，请重新生成或改用文字说明。') : null,
    relations.invalid ? h('p', { class: 'g-scene-diagnostic', role: 'status' }, `${relations.invalid} 项关系无法解析或计算。`) : null,
    readouts.length ? h('dl', { class: 'g-scene-readouts', 'aria-label':'实时读数' }, readouts.map(r => h('div', [h('dt', r.label), h('dd', { 'data-unknown': r.value==='无法计算'?'true':undefined, 'data-long': (r.value.length+r.unit.length)>16?'true':undefined }, `${r.value}${r.unit ? ` ${r.unit}` : ''}`)]))) : null,
    relations.checks.length ? h('ul', { class: 'g-scene-checks', 'aria-label': '推演约束' }, relations.checks.map(check => h('li', { 'data-status': check.status }, [h('span', check.label), h('span', check.status === 'pass' ? '满足' : check.status === 'fail' ? '不满足' : '无法判定')]))) : null,
    readingLabels.length ? h('details',{class:'g-scene-labels'},[
      h('summary','图中文字'),
      h('div',{class:'g-scene-label-list'},[
        ...readingLabels.map(text=>h('p',text)),
        inViewLabels.length>24||labelsOverflow?h('p',{class:'g-scene-diagnostic'},'仅列出部分图中文字。'):null,
      ]),
    ]) : null,
  ]);
  // Only Scene's host adapter observes this fully built frame. These are the
  // same numeric variables used by geometry and readouts, not a second evaluation.
  env.observeFrame?.(shapes.length || !invalid ? vars : undefined);
  return figure;
}

/* ---------------- F 16 编码 ---------------- */
// data 每行 {label, values}，labels 随 kind 作轴名/边表/层名：
// waterfall values[0]=带符号变化，start=期初；matrix 行=y、values=x 格（-1=缺失≠零），labels=x 名；
// network/tree values[0]=组/层，labels 边表「甲>乙」；ring/treemap/radial/units values[0]=量；
// flow values[0]=阶段0/1，labels 边表「甲>乙:值」；interval values=[起,止]，labels[0]=总期数；
// mirror values=[左,右]，labels=[左名,右名]；vector values=[x,y,角度,量]，labels=[列数,行数]；
// strata values=各层下界，labels=层名；intersection values=[成员掩码,计数]，labels=集合名；
// rank/stack values=各期值，labels=期名。
export const FCHART_KINDS = ['waterfall', 'matrix', 'network', 'tree', 'ring', 'flow', 'treemap', 'units', 'interval', 'mirror', 'radial', 'vector', 'strata', 'intersection', 'rank', 'stack'] as const;
export type FChartKind = typeof FCHART_KINDS[number];

interface Row { label: string; values: number[] }
const rowsOf = (p: Record<string, any>): Row[] =>
  (Array.isArray(p.data) ? p.data : []).slice(0, FCHART_VISIBLE_ROWS).map((r: unknown) => ({
    label: str(record(r).label),
    values: Array.isArray(record(r).values) ? record(r).values.map(num) : typeof record(r).value === 'number' ? [num(record(r).value)] : [],
  }));
const labelsOf = (p: Record<string, any>): string[] =>
  (Array.isArray(p.labels) ? p.labels : []).map((x: unknown) => str(x)).slice(0, 50);

const svgWrap = (kind: string, children: VNodeChild[], label: string) =>
  h('svg', { class: 'g-fchart-view', viewBox: '0 0 100 80', role: 'img', 'aria-label': label || kind, 'data-kind': kind }, children);
const text = (x: number, y: number, content: string, anchor = 'middle') =>
  h('text', { x: fmt(x), y: fmt(y), 'text-anchor': anchor, class: 'g-fchart-text' }, content.slice(0, 24));

function waterfall(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const start = num(p.start);
  let run = start;
  const points = [start, ...rows.map(r => (run += r.values[0] ?? 0))];
  const lo = Math.min(0, ...points); const hi = Math.max(0, ...points);
  const span = hi - lo || 1;
  const y = (v: number) => 70 - ((v - lo) / span) * 60;
  const n = points.length;
  const w = 92 / n;
  const bars: VNodeChild[] = [h('line', { x1: 4, y1: y(0), x2: 96, y2: y(0), stroke: 'currentColor', opacity: 0.35 })];
  points.forEach((v, i) => {
    const prev = i === 0 ? 0 : points[i - 1]!;
    const top = Math.min(y(prev), y(v)); const height = Math.max(1, Math.abs(y(v) - y(prev)));
    bars.push(h('rect', { x: fmt(4 + i * w + 1), y: fmt(top), width: fmt(w - 2), height: fmt(height), fill: i === 0 ? palette(0) : v >= prev ? palette(2) : palette(1), class: 'g-fchart-bar' }));
    bars.push(text(4 + i * w + w / 2, 78, i === 0 ? '期初' : rows[i - 1]!.label));
    bars.push(text(4 + i * w + w / 2, Math.max(6, top - 2), fmt(v)));
  });
  return svgWrap('waterfall', bars, label);
}

// Native text flow carries full names and periods. Geometry may scale or
// scroll locally; it never dictates the number of readable characters.
function chartFlow(kind: string, label: string, body: VNodeChild[]) {
  return h('div', { class: 'g-fchart-view', 'data-kind': kind, role: 'group', 'aria-label': label || kind,
    style: { maxWidth: '34rem', overflowX: 'auto', overscrollBehaviorX: 'contain', overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' } }, body);
}

function chartNames(rows: Row[], numbered = false) {
  return h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,9em),1fr))',
    lineHeight: '1.45', gap: '.45em 1em', marginBlock: '.6em .25em' } }, rows.map((r,i) =>
      h('span', { style: { borderInlineStart: '.26em solid ' + palette(numbered ? Math.trunc(r.values[0] ?? i) : i),
        paddingInlineStart: '.5em', alignSelf: 'baseline' } }, numbered ? (i+1) + ' · ' + r.label : r.label)));
}

function matrix(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const cols = Math.max(1, ...rows.map(r => r.values.length));
  const labels = labelsOf(p);
  const max = Math.max(1, ...rows.flatMap(r => r.values.filter(v => v >= 0)));
  const heading = { fontWeight: 500, padding: '.4em .35em', lineHeight: '1.42' };
  const title = { ...heading, textAlign: 'start', minWidth: '4.6em', maxWidth: '10em' };
  return chartFlow('matrix', label, [
    h('table', { style: { width: '100%', borderSpacing: '2px', textAlign: 'center' } }, [
      labels.length ? h('thead', [h('tr', [h('td'), ...Array.from({ length: cols }, (_,i) =>
        h('th', { style: heading, scope: 'col' }, labels[i] ?? ''))])]) : null,
      h('tbody', rows.map(row => h('tr', [
        h('th', { scope: 'row', style: title }, row.label),
        ...Array.from({ length: cols }, (_,i) => {
          const v = row.values[i];
          const missing = v === undefined || v < 0;
          return h('td', { class: missing ? 'g-fchart-missing' : 'g-fchart-cell',
            style: { minWidth: '2.8em', whiteSpace: 'nowrap', padding: '.35em',
              background: missing ? undefined : 'color-mix(in srgb, ' + palette(0) + ' ' + fmt(6 + 48 * ((v ?? 0)/max)) + '%, transparent)' } },
            missing ? '—' : fmt(v ?? 0));
        }),
      ]))),
    ]),
  ]);
}

function edgesOf(p: Record<string, any>, rows: Row[]): { from: number; to: number; value: number }[] {
  const index = new Map(rows.map((r, i) => [r.label, i]));
  const out: { from: number; to: number; value: number }[] = [];
  for (const raw of labelsOf(p).slice(0, 60)) {
    const m = /^(.+?)>(.+?)(?::(-?[\d.]+))?$/.exec(raw.trim());
    if (!m) continue;
    const resolve = (s: string) => index.has(s.trim()) ? index.get(s.trim())! : /^\d+$/.test(s.trim()) ? Number(s.trim()) : -1;
    const from = resolve(m[1]!); const to = resolve(m[2]!);
    if (from < 0 || to < 0 || from >= rows.length || to >= rows.length || from === to) continue;
    out.push({ from, to, value: m[3] !== undefined ? Number(m[3]) : 1 });
  }
  return out;
}

type NetworkChoice = { value: string; pick?: (value: string) => void };
type NetworkPoint = { x: number; y: number };
const networkLayouts = new WeakMap<object, { signature: string; pos: NetworkPoint[] }>();
function networkPositions(n: number, edges: ReturnType<typeof edgesOf>): NetworkPoint[] {
  // 确定性力导向：圆周初值 + 有界迭代，同数据同布局；距离只是布局，不是亲密度。
  const pos = Array.from({length:n}, (_, i) => ({ x: 50 + 34 * Math.cos((2 * Math.PI * i) / Math.max(1, n)), y: 40 + 30 * Math.sin((2 * Math.PI * i) / Math.max(1, n)) }));
  for (let iter = 0; iter < 80; iter++) {
    const force = pos.map(() => ({ x: 0, y: 0 }));
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const dx = pos[i]!.x - pos[j]!.x; const dy = pos[i]!.y - pos[j]!.y;
      const d2 = Math.max(9, dx * dx + dy * dy); const f = 140 / d2;
      force[i]!.x += dx * f; force[i]!.y += dy * f;
      force[j]!.x -= dx * f; force[j]!.y -= dy * f;
    }
    for (const e of edges) {
      const dx = pos[e.to]!.x - pos[e.from]!.x; const dy = pos[e.to]!.y - pos[e.from]!.y;
      const d = Math.max(1, Math.hypot(dx, dy)); const f = ((d - 26) / d) * 0.08;
      force[e.from]!.x += dx * f; force[e.from]!.y += dy * f;
      force[e.to]!.x -= dx * f; force[e.to]!.y -= dy * f;
    }
    pos.forEach((pt, i) => { pt.x = clamp(pt.x + force[i]!.x, 8, 92); pt.y = clamp(pt.y + force[i]!.y, 8, 72); });
  }
  // Preserve the force layout unless points would collide. An 8×6 lattice
  // has one free site per supported row, even for a co-located cluster.
  if (pos.some((p,i) => pos.slice(i+1).some(q => Math.hypot(p.x-q.x,p.y-q.y) < 12))) {
    const sites = Array.from({length:48}, (_,i)=>({x:8+12*(i%8),y:10+12*Math.floor(i/8)}));
    for (const pt of pos) {
      let best=0, distance=Infinity;
      sites.forEach((s,i)=>{ const d=(pt.x-s.x)**2+(pt.y-s.y)**2; if (d<distance) { best=i; distance=d; } });
      Object.assign(pt,sites.splice(best,1)[0]);
    }
  }
  return pos;
}
function network(p: Record<string, any>, rows: Row[], label: string, choice?: NetworkChoice): VNodeChild {
  const edges = edgesOf(p, rows);
  const key = choice && Array.isArray(p.data) ? p.data : undefined;
  const signature = key ? rows.length + ':' + edges.map(e=>e.from+'-'+e.to).join(',') : '';
  const prior = key ? networkLayouts.get(key) : undefined;
  const pos = prior?.signature === signature ? prior.pos : networkPositions(rows.length,edges);
  if (key && prior?.signature !== signature) networkLayouts.set(key,{signature,pos});
  const degree = rows.map((_, i) => edges.filter(e => e.from === i || e.to === i).length);
  const ordinal = !!choice && rows.length > 12 || rows.some(r=>r.label.length>2 || !r.label);
  const selected = choice ? rows.findIndex(r=>r.label === choice.value) : -1;
  const pick = choice?.pick;
  const navigate = (e: KeyboardEvent, at: number): void => {
    if (e.altKey || e.ctrlKey || e.metaKey || !pick) return;
    let i = at;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') i = (at+rows.length-1)%rows.length;
    else if(e.key === 'ArrowRight' || e.key === 'ArrowDown') i = (at+1)%rows.length;
    else if(e.key === 'Home') i=0;
    else if(e.key === 'End') i=rows.length-1;
    else if(e.key !== 'Enter' && e.key !== ' ' || e.repeat) return;
    e.preventDefault();
    pick(rows[i]!.label);
    if (i !== at) (e.currentTarget as SVGElement | null)?.parentElement?.querySelectorAll<SVGElement>('[role=radio]')[i]?.focus();
  };
  return chartFlow('network', label, [
    h('svg', {viewBox:'0 0 100 80', ...(pick ? {role:'radiogroup','aria-label':label || '图中对象'} : {'aria-hidden':ordinal || undefined}),
      style:{display:'block',width:'100%',maxWidth:'23em'}}, [
      ...edges.map(e => h('line', { x1: fmt(pos[e.from]!.x), y1: fmt(pos[e.from]!.y), x2: fmt(pos[e.to]!.x), y2: fmt(pos[e.to]!.y), stroke: 'currentColor', opacity: 0.4, class: 'g-fchart-edge' })),
      ...rows.map((row, i) => {
        const active = i === selected, cx = fmt(pos[i]!.x), cy = fmt(pos[i]!.y);
        const clickReach = pick ? Math.min(7.5, ...pos.map((p,j)=>j===i ? 7.5 : Math.hypot(p.x-pos[i]!.x,p.y-pos[i]!.y)/2-.25)) : 0;
        return h('g', { key:i, class: 'g-fchart-node', ...(active ? {'data-selected':''} : {}),
          ...(pick ? { role:'radio', tabindex:i===Math.max(selected,0)?0:-1, 'aria-label':row.label, 'aria-checked':active?'true':'false',
            style:{cursor:'pointer'}, onClick:()=>pick(row.label), onKeydown:(e:KeyboardEvent)=>navigate(e,i) } : {}) }, [
          ...(pick ? [h('circle',{cx,cy,r:fmt(clickReach),fill:'transparent','aria-hidden':'true'})] : []),
          h('circle', { cx, cy, r:5, stroke: active ? 'currentColor' : palette(Math.trunc(row.values[0] ?? i)),
            'stroke-width': active ? 2 : fmt(Math.min(1.4,.65+.14*degree[i]!)), fill:active?'var(--universal-surface-hover, var(--universal-surface))':'var(--universal-surface)' }),
          text(pos[i]!.x,pos[i]!.y+1.55,ordinal ? String(i+1) : row.label),
        ]);
      }),
    ]),
    ordinal ? chartNames(rows,true) : null,
  ]);
}

function tree(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const edges = edgesOf(p, rows);
  const parent = new Map<number, number>();
  for (const e of edges) if (!parent.has(e.to)) parent.set(e.to, e.from);
  const children = rows.map(() => [] as number[]);
  rows.forEach((_, i) => { const par = parent.get(i); if (par !== undefined && par !== i) children[par]!.push(i); });
  const depth = rows.map(() => -1);
  const visit = (i: number, d: number, seen: Set<number>) => {
    if (seen.has(i) || depth[i] !== -1) return;
    seen.add(i); depth[i] = d;
    children[i]!.forEach(c => visit(c, d + 1, seen));
  };
  rows.forEach((_, i) => { if (!parent.has(i)) visit(i, 0, new Set()); });
  rows.forEach((_, i) => { if (depth[i] === -1) depth[i] = 0; }); // 环/孤点降级为根，不丢节点
  const maxDepth = Math.max(0, ...depth);
  const leafX = new Map<number, number>();
  let leaf = 0;
  const layout = (i: number, seen: Set<number>): number => {
    if (leafX.has(i)) return leafX.get(i)!;
    if (seen.has(i) || !children[i]!.length) { const x = leaf++; leafX.set(i, x); return x; }
    seen.add(i);
    const xs = children[i]!.map(c => layout(c, seen));
    const x = xs.reduce((a, b) => a + b, 0) / xs.length;
    leafX.set(i, x);
    return x;
  };
  rows.forEach((_, i) => layout(i, new Set()));
  const maxLeaf = Math.max(1, leaf - 1);
  const px = (i: number) => 8 + ((leafX.get(i) ?? 0) / maxLeaf) * 84;
  const py = (i: number) => 10 + (maxDepth ? (depth[i]! / maxDepth) * 58 : 30);
  return svgWrap('tree', [
    ...edges.filter(e => parent.get(e.to) === e.from).map(e => h('line', { x1: fmt(px(e.from)), y1: fmt(py(e.from)), x2: fmt(px(e.to)), y2: fmt(py(e.to)), stroke: 'currentColor', opacity: 0.4, class: 'g-fchart-edge' })),
    ...rows.map((row, i) => h('g', { class: 'g-fchart-node' }, [
      h('circle', { cx: fmt(px(i)), cy: fmt(py(i)), r: 3, fill: palette(depth[i]!) }),
      text(px(i), py(i) - 5, row.label),
    ])),
  ], label);
}

function ring(rows: Row[], label: string): VNodeChild {
  const vals = rows.map(r => Math.max(0, r.values[0] ?? 0));
  const total = vals.reduce((a, b) => a + b, 0) || 1;
  let offset = 0;
  const arcs = vals.map((v, i) => {
    const frac = v / total;
    const arc = h('circle', {
      cx: 50, cy: 40, r: 26, fill: 'none', stroke: palette(i), 'stroke-width': 13,
      pathLength: 100, 'stroke-dasharray': `${fmt(frac * 100)} ${fmt(100 - frac * 100)}`,
      'stroke-dashoffset': fmt(-offset * 100), transform: 'rotate(-90 50 40)', class: 'g-fchart-arc',
    });
    offset += frac;
    return arc;
  });
  return svgWrap('ring', [...arcs, text(50, 42, fmt(total))], label);
}

function treemap(rows: Row[], label: string): VNodeChild {
  const vals = rows.map(r => Math.max(0, r.values[0] ?? 0));
  const rects: VNodeChild[] = [];
  const place = (items: number[], x: number, y: number, w: number, hgt: number, vertical: boolean) => {
    if (!items.length) return;
    if (items.length === 1) {
      const i = items[0]!;
      rects.push(h('g', { class: 'g-fchart-cell' }, [
        h('rect', { x: fmt(x), y: fmt(y), width: fmt(Math.max(0, w - 1)), height: fmt(Math.max(0, hgt - 1)), fill: palette(i), opacity: 0.75 }),
        ...(w > 16 && hgt > 10 ? [text(x + w / 2, y + hgt / 2, `${rows[i]!.label} ${fmt(vals[i]!)}`)] : []),
      ]));
      return;
    }
    const sum = items.reduce((a, i) => a + vals[i]!, 0) || 1;
    let acc = 0; let split = 1;
    while (split < items.length - 1 && acc + vals[items[split - 1]!]! < sum / 2) { acc += vals[items[split - 1]!]!; split++; }
    const head = items.slice(0, split); const tail = items.slice(split);
    const frac = head.reduce((a, i) => a + vals[i]!, 0) / sum;
    if (vertical) { place(head, x, y, w * frac, hgt, false); place(tail, x + w * frac, y, w * (1 - frac), hgt, false); }
    else { place(head, x, y, w, hgt * frac, true); place(tail, x, y + hgt * frac, w, hgt * (1 - frac), true); }
  };
  place(rows.map((_, i) => i).filter(i => vals[i]! > 0), 4, 4, 92, 72, true);
  return svgWrap('treemap', rects, label);
}

function flow(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const edges = edgesOf(p, rows).filter(e => e.value > 0);
  const left = rows.map((r, i) => ({ r, i })).filter(x => (x.r.values[0] ?? 0) === 0);
  const right = rows.map((r, i) => ({ r, i })).filter(x => (x.r.values[0] ?? 0) !== 0);
  const totalOf = (i: number, side: 'from' | 'to') => edges.filter(e => e[side] === i).reduce((a, e) => a + e.value, 0);
  const grand = Math.max(1, edges.reduce((a, e) => a + e.value, 0));
  const slot = (list: { r: Row; i: number }[], side: 'from' | 'to') => {
    const map = new Map<number, { y: number; h: number }>();
    let y = 6;
    for (const x of list) {
      const hgt = Math.max(3, (totalOf(x.i, side) / grand) * 62);
      map.set(x.i, { y, h: hgt });
      y += hgt + 3;
    }
    return map;
  };
  const lSlot = slot(left, 'from'); const rSlot = slot(right, 'to');
  const lUsed = new Map<number, number>(); const rUsed = new Map<number, number>();
  const bands = edges.map((e, k) => {
    const lh = Math.max(1, (e.value / grand) * 62);
    const ly = (lSlot.get(e.from)?.y ?? 6) + (lUsed.get(e.from) ?? 0);
    const ry = (rSlot.get(e.to)?.y ?? 6) + (rUsed.get(e.to) ?? 0);
    lUsed.set(e.from, (lUsed.get(e.from) ?? 0) + lh);
    rUsed.set(e.to, (rUsed.get(e.to) ?? 0) + lh);
    return h('path', {
      d: `M30 ${fmt(ly)} C50 ${fmt(ly)},50 ${fmt(ry)},70 ${fmt(ry)} L70 ${fmt(ry + lh)} C50 ${fmt(ry + lh)},50 ${fmt(ly + lh)},30 ${fmt(ly + lh)} Z`,
      fill: palette(k), opacity: 0.55, class: 'g-fchart-flow',
    });
  });
  return svgWrap('flow', [
    ...bands,
    ...left.map(x => h('g', [h('rect', { x: 24, y: fmt(lSlot.get(x.i)!.y), width: 6, height: fmt(lSlot.get(x.i)!.h), fill: palette(x.i) }), text(22, lSlot.get(x.i)!.y + lSlot.get(x.i)!.h / 2 + 1.5, x.r.label, 'end')])),
    ...right.map(x => h('g', [h('rect', { x: 70, y: fmt(rSlot.get(x.i)!.y), width: 6, height: fmt(rSlot.get(x.i)!.h), fill: palette(x.i) }), text(78, rSlot.get(x.i)!.y + rSlot.get(x.i)!.h / 2 + 1.5, x.r.label, 'start')])),
  ], label);
}

function interval(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const labels = labelsOf(p);
  const periods = Math.max(1, Math.trunc(Number(labels[0])) || Math.max(...rows.map(r => r.values[1] ?? 0), 1));
  const lanes = [...new Set(rows.map(r => r.label))];
  const ch = Math.min(11, 62 / Math.max(1, lanes.length));
  const bars: VNodeChild[] = [];
  rows.forEach((row, i) => {
    const lane = lanes.indexOf(row.label);
    const start = clamp(row.values[0] ?? 0, 0, periods);
    const end = clamp(row.values[1] ?? start, start, periods);
    bars.push(h('rect', {
      x: fmt(18 + (start / periods) * 76), y: fmt(10 + lane * ch + 1),
      width: fmt(Math.max(1, ((end - start) / periods) * 76)), height: fmt(ch - 2),
      fill: palette(i), class: 'g-fchart-bar',
    }));
  });
  lanes.forEach((l, j) => bars.push(text(16, 10 + j * ch + ch / 2 + 1.5, l, 'end')));
  bars.push(text(18, 79, '0', 'start'), text(94, 79, String(periods), 'end'));
  return svgWrap('interval', bars, label);
}

function mirror(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const labels = labelsOf(p);
  const max = Math.max(1, ...rows.flatMap(r => [Math.abs(r.values[0] ?? 0), Math.abs(r.values[1] ?? 0)]));
  // Keep text in document flow. Only the marks scale, so wrapped labels never overlap another row.
  const line = (left: string, right: string, name?: string) => h('div', { style: {
    display: 'grid', gridTemplateColumns: name ? '1fr 2fr 1fr' : '1fr 1fr', gap: '.5em', alignItems: 'end',
  } }, [h('span', left), name ? h('span', { style: { textAlign: 'center' } }, name) : null,
        h('span', { style: { textAlign: 'right' } }, right)]);
  const value = (n?: number) => n === undefined ? '—' : fmt(n);
  return h('div', { class: 'g-fchart-view', role: 'group', 'aria-label': label || '对照', 'data-kind': 'mirror',
    style: { overflowWrap: 'anywhere', fontVariantNumeric: 'tabular-nums' } }, [
    labels[0] || labels[1] ? line(labels[0] ?? '', labels[1] ?? '') : null,
    ...rows.map(row => h('div', { style: { marginTop: '.75em' } }, [
      line(value(row.values[0]), value(row.values[1]), row.label),
      h('svg', { viewBox: '15 0 70 2', 'aria-hidden': 'true', preserveAspectRatio: 'none',
        style: { display: 'block', width: '100%', height: '.45em', marginTop: '.25em' } },
        row.values.slice(0, 2).map((v, i) => {
          const width = Math.abs(v) / max * 34;
          return h('rect', { x: fmt(i ? 50.5 : 49.5 - width), width: fmt(width), height: 2, rx: .4, fill: palette(i), class: 'g-fchart-bar' });
        })),
    ])),
  ]);
}

function radial(rows: Row[], label: string): VNodeChild {
  const vals = rows.map(r => Math.max(0, r.values[0] ?? 0));
  const max = Math.max(1, ...vals);
  const bars = vals.map((v, i) => {
    const angle = (2 * Math.PI * i) / Math.max(1, vals.length) - Math.PI / 2;
    const len = 6 + (v / max) * 26;
    return h('line', {
      x1: fmt(50 + 6 * Math.cos(angle)), y1: fmt(40 + 6 * Math.sin(angle)),
      x2: fmt(50 + len * Math.cos(angle)), y2: fmt(40 + len * Math.sin(angle)),
      stroke: palette(i), 'stroke-width': 3, class: 'g-fchart-bar',
    });
  });
  return svgWrap('radial', [...bars, h('circle', { cx: 50, cy: 40, r: 5, fill: 'none', stroke: 'currentColor', opacity: 0.4 })], label);
}

function vector(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const labels = labelsOf(p);
  const cols = Math.max(1, Math.trunc(Number(labels[0])) || 8);
  const height = Math.max(1, Math.trunc(Number(labels[1])) || 6);
  const maxMag = Math.max(1, ...rows.map(r => Math.abs(r.values[3] ?? 0)));
  const arrows = rows.map((row, i) => {
    const x = 8 + (clamp(row.values[0] ?? 0, 0, cols - 1) / Math.max(1, cols - 1)) * 84;
    const y = 8 + (clamp(row.values[1] ?? 0, 0, height - 1) / Math.max(1, height - 1)) * 64;
    const mag = Math.abs(row.values[3] ?? 0);
    if (!mag) return h('circle', { cx: fmt(x), cy: fmt(y), r: 1.6, fill: palette(i), class: 'g-fchart-node' });
    const rad = ((row.values[2] ?? 0) * Math.PI) / 180;
    const len = 4 + (mag / maxMag) * 8;
    const x2 = x + len * Math.cos(rad); const y2 = y + len * Math.sin(rad);
    return h('g', { class: 'g-fchart-vector' }, [
      h('line', { x1: fmt(x), y1: fmt(y), x2: fmt(x2), y2: fmt(y2), stroke: palette(i), 'stroke-width': 1.6 }),
      h('circle', { cx: fmt(x2), cy: fmt(y2), r: 1.6, fill: palette(i) }),
    ]);
  });
  return svgWrap('vector', arrows, label);
}

function strata(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const labels = labelsOf(p);
  const layers = Math.max(1, labels.length || Math.max(...rows.map(r => r.values.length), 1));
  const depth = Math.max(1, ...rows.flatMap(r => r.values));
  const x = (i: number) => 6 + (rows.length <= 1 ? 44 : (i / (rows.length - 1)) * 88);
  const y = (v: number) => 6 + (clamp(v, 0, depth) / depth) * 66;
  const bands: VNodeChild[] = [];
  for (let layer = 0; layer < layers; layer++) {
    const top = rows.map((r, i) => `${fmt(x(i))},${fmt(y(layer === 0 ? 0 : r.values[layer - 1] ?? depth))}`);
    const bottom = rows.map((r, i) => `${fmt(x(i))},${fmt(y(r.values[layer] ?? depth))}`).reverse();
    bands.push(h('polygon', { points: [...top, ...bottom].join(' '), fill: palette(layer), opacity: 0.65, class: 'g-fchart-stratum' }));
    if (labels[layer]) {
      const mid = ((rows[0]?.values[layer] ?? depth) + (layer ? rows[0]?.values[layer - 1] ?? 0 : 0)) / 2;
      bands.push(text(50, y(mid), labels[layer]!));
    }
  }
  return svgWrap('strata', bands, label);
}

function intersection(p: Record<string, any>, rows: Row[], label: string): VNodeChild {
  const labels = labelsOf(p);
  const sets = Math.max(2, labels.length);
  const parts: VNodeChild[] = [];
  for (let s = 0; s < sets; s++) {
    const angle = (2 * Math.PI * s) / sets - Math.PI / 2;
    const cx = sets === 2 ? 38 + s * 24 : 50 + 16 * Math.cos(angle);
    const cy = sets === 2 ? 32 : 34 + 14 * Math.sin(angle);
    parts.push(h('circle', { cx: fmt(cx), cy: fmt(cy), r: 20, fill: palette(s), opacity: 0.35, class: 'g-fchart-set' }));
    if (labels[s]) parts.push(text(cx, cy - 22, labels[s]!));
  }
  rows.forEach((row, i) => {
    const mask = Math.trunc(row.values[0] ?? 0);
    const members = Array.from({ length: sets }, (_, s) => s).filter(s => mask & (1 << s));
    const name = row.label || members.map(s => labels[s] ?? String(s)).join('∩');
    parts.push(text(10 + (i % 3) * 30, 66 + Math.floor(i / 3) * 7, `${name}:${fmt(Math.abs(row.values[1] ?? 0))}`, 'start'));
  });
  return svgWrap('intersection', parts, label);
}

function rankStack(p: Record<string, any>, rows: Row[], label: string, kind: 'rank' | 'stack'): VNodeChild {
  const labels = labelsOf(p);
  const periods = Math.max(1, labels.length, ...rows.map(r=>r.values.length));
  const x = (i: number) => (i+.5)*100/periods;
  const parts: VNodeChild[] = [];
  if (kind === 'rank') {
    // A chart may contain only a subset of ranked entries.
    const values = rows.flatMap(r=>r.values);
    const lo = Math.min(1,...values), hi = Math.max(rows.length,...values);
    const y = (v:number) => 7+(v-lo)/Math.max(1,hi-lo)*56;
    rows.forEach((row, j) => {
      const points = row.values.map((v,i)=>fmt(x(i))+','+fmt(y(v))).join(' ');
      const stroke = palette(j);
      parts.push(h('polyline', { points, fill:'none',stroke, 'stroke-width':2.8, 'stroke-linejoin':'round',
        'vector-effect':'non-scaling-stroke',class:'g-fchart-line' }));
      if (row.values.length===1) parts.push(h('line', {x1:x(0)-1,x2:x(0)+1,y1:y(row.values[0]!),y2:y(row.values[0]!),
        stroke,'stroke-width':4,'stroke-linecap':'round','vector-effect':'non-scaling-stroke'}));
    });
  } else {
    const totals = Array.from({ length: periods }, (_, i) => rows.reduce((a, r) => a + Math.max(0, r.values[i] ?? 0), 0));
    const maxTotal = Math.max(1, ...totals);
    const w = Math.min(16, 62 / periods);
    for (let i = 0; i < periods; i++) {
      let acc = 0;
      rows.forEach((row, j) => {
        const v = Math.max(0, row.values[i] ?? 0);
        const hgt = (v / maxTotal) * 58;
        parts.push(h('rect', { x: fmt(x(i) - w / 2), y: fmt(68 - acc - hgt), width: fmt(w), height: fmt(hgt), fill: palette(j), class: 'g-fchart-bar' }));
        acc += hgt;
      });
    }
  }
  return chartFlow(kind,label, [
    h('div',{style:{overflowX:'auto',overscrollBehaviorX:'contain'}}, [
      h('div',{style:{minWidth:fmt(periods*4.5)+'em'}}, [
        h('svg', {viewBox:'0 0 100 70', preserveAspectRatio:'none','aria-hidden':'true',style:{display:'block',width:'100%',height:'11em'}}, parts),
        labels.length ? h('div', {style:{ display:'grid',gridTemplateColumns:'repeat('+periods+',minmax(0,1fr))',textAlign:'center',lineHeight:'1.45' }},
          labels.map(name=>h('span',{style:{padding:'.3em'}},name))) : null,
      ]),
    ]),
    chartNames(rows),
  ]);
}

const FCHART_UNIT_LIMIT = 400;

function units(rows: Row[], frame?: ReadonlyArray<ReadonlySet<string>|undefined>): VNodeChild[] {
  const counts = rows.map(r => Math.max(0, Math.trunc(r.values[0] ?? 0)));
  let budget = FCHART_UNIT_LIMIT;
  return rows.map((row, index) => {
    const dots = Math.min(counts[index]!, budget);
    budget -= dots;
    return h('div', { class: 'g-fchart-row' }, [
      h('span', { class: 'g-fchart-label' }, row.label),
      h('span', { class: 'g-fchart-units', style: { color: palette(index) } },
        Array.from({ length: dots }, () => h('span', { class: 'g-fchart-unit', 'aria-hidden': 'true' }))),
      h('span', { class: 'g-fchart-value' }, frame?.[index]?.has('0')&&row.values[0]!==undefined?frameText(row.values[0]):String(row.values[0] ?? '—')),
    ]);
  });
}

export function renderFChart(p: Record<string, any>, choices?: Map<string,string>, input?: { pick?: (value: string) => void }): VNodeChild {
  const label = str(p.label).trim();
  const unit = str(p.unit).trim();
  const kind: FChartKind = (FCHART_KINDS as readonly string[]).includes(str(p.kind)) ? str(p.kind) as FChartKind : 'units';
  const title = label ? `${label}${unit ? `（${unit}）` : ''}` : '';
  const source = str(p.source).trim();
  const caption = title || source ? h('figcaption', { class: 'g-fchart-caption' }, [title, source ? h('span', { class: 'g-fchart-source' }, ['来源：',sourceText(source,true)]) : null]) : null;
  const sliceFrame = (FCHART_SLICE_KINDS as readonly string[]).includes(kind) ? fchartSliceFrame(p, choices) : null;
  const rows = sliceFrame ? sliceFrame.rows : rowsOf(p);
  const paletteStyle = fchartPaletteStyle(p.palette);
  const edgeCount = kind==='network'||kind==='tree' ? edgesOf(p,rows).length : undefined;
  const summary = compactChartSummary(kind,rows,unit,edgeCount);
  if (!rows.length) {
    return h('figure', { class: ['g', 'g-fchart'], 'data-kind': kind, ...(paletteStyle ? { style: paletteStyle } : {}) }, [caption, h('span', { class: 'g-fchart-empty' }, '无数据')]);
  }
  const options = input ? fchartOptions(kind,p.data) : undefined;
  const selected = options?.some(o=>o.value===p.value) ? String(p.value) : '';
  const choose = input?.pick && p.disabled!==true && options ? (value:string) => {
    if (options.some(o=>o.value===value) && value!==selected) input.pick!(value);
  } : undefined;
  const truncated = kind === 'units' && rows.reduce((a, r) => a + Math.max(0, Math.trunc(r.values[0] ?? 0)), 0) > FCHART_UNIT_LIMIT;
  let body: VNodeChild[];
  switch (kind) {
    case 'waterfall': body = [waterfall(p, rows, label)]; break;
    case 'matrix': body = [matrix(p, rows, label)]; break;
    case 'network': body = edgeCount || options ? [network(p, rows, label, options ? { value:selected,pick:choose } : undefined)] : [h('p',{class:'g-fchart-empty'},'暂无连线记录；节点见数据明细。')]; break;
    case 'tree': body = [tree(p, rows, label)]; break;
    case 'ring': body = [ring(rows, label)]; break;
    case 'flow': body = [flow(p, rows, label)]; break;
    case 'treemap': body = [treemap(rows, label)]; break;
    case 'interval': body = [interval(p, rows, label)]; break;
    case 'mirror': body = [mirror(p, rows, label)]; break;
    case 'radial': body = [radial(rows, label)]; break;
    case 'vector': body = [vector(p, rows, label)]; break;
    case 'strata': body = [strata(p, rows, label)]; break;
    case 'intersection': body = [intersection(p, rows, label)]; break;
    case 'rank': body = [rankStack(p, rows, label, 'rank')]; break;
    case 'stack': body = [rankStack(p, rows, label, 'stack')]; break;
    default: body = units(rows,p.frameReadout);
  }
  const details = kind === 'units' ? null : h('details', { class: 'g-fchart-details' }, [
    h('summary', '数据'),
    h('ul', rows.map(r => h('li', `${r.label}：${r.values.map(p.frameReadout?frameText:fmt).join(', ')}${unit}`))),
  ]);
  const group = str(p.group).trim();
  // A dependent chart may deliberately list a different first frame. Until
  // the reader chooses, do not label that default frame as the first option.
  const groupValue = choices?.get(group);
  const shownGroupValue = groupValue && rows.some(row => row.label === groupValue) ? groupValue : '';
  const groupSelect = options ? h('select', {
    class: 'g-fchart-group-select', 'aria-label': label ? label+'：选择图中对象' : '选择图中对象',
    value:selected, disabled:!choose, style:{minBlockSize:'44px',maxInlineSize:'100%'},
    ...(choose ? { onChange:(e:Event)=>choose((e.target as HTMLSelectElement).value) } : {}),
  }, [h('option',{value:'',disabled:true},'请选择'), ...options.map(o=>h('option',{key:o.value,value:o.value},o.value))])
    : group && !input ? h('select', {
    class: 'g-fchart-group-select', 'aria-label': '联动选择', value: shownGroupValue,
    onChange: (e: Event) => {
      const next = (e.target as HTMLSelectElement).value;
      if (next && rows.some(row => row.label === next)) choices?.set(group, next);
    },
  }, [h('option', { value:'', disabled:true }, '未选择'), ...rows.filter(r => r.label).map(r => h('option', { value:r.label }, r.label))]) : null;
  const sliceCaption = sliceFrame ? h('figcaption', { class: 'g-fchart-slice-frame' }, sliceFrame.label) : null;
  const figure = h('figure', {
    class: ['g', 'g-fchart'], 'data-kind': kind,
    ...(paletteStyle ? { style: paletteStyle, 'data-palette': str(p.palette) } : {}),
    ...(group ? { 'data-group': group } : {}),
    ...(truncated ? { 'data-truncated': 'true' } : {}),
  }, [caption, sliceCaption, groupSelect, ...body, details]);
  // F compact：默认收成一行摘要，玩家点开才占版面（本地操作，零模型调用）。
  return p.compact === true
    ? h('details', { class: ['g', 'g-fchart-compact'], 'data-material':presentationSurface('overview') }, [h('summary', {class:'g-fchart-summary'}, [h('span',{class:'g-fchart-summary-title'},title || label || '数据图'),h('span',{class:'g-fchart-summary-value'},summary)]), figure])
    : figure;
}
