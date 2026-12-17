import { h, type VNodeChild } from 'vue';
import { svgScope } from './svgScope';
import { surfaceTextureName, type SurfaceTextureName } from './surfaceTexture';

// E e-inspect 的最小真实渲染（U05-FAST 组件军团）。
// 观察只呈现模型已声明、宿主已授权可见的内容；不取网络。

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const HEX = /^#[0-9a-fA-F]{6}$/;

/** 区域条目 "名称：说明" / "名称|说明"；无分隔符时整条作名称。 */
function parseRegion(raw: unknown): { name: string; detail: string } | null {
  const text = str(raw).trim();
  if (!text) return null;
  const m = text.match(/^([^：:|]{1,80})[：:|]\s*(.*)$/s);
  return m ? { name: m[1]!.trim(), detail: m[2]!.trim() } : { name: text, detail: '' };
}

export interface InspectView { zoom?: boolean; view?: number }
export interface InspectSurface { label: string; color?: string; shape?: string; texture?: string; detail?: string }

/**
 * E 多视图：views 每条「视图名|#RRGGBB|shape|texture|详情」（后四段可省），1–8 个，
 * 正背面/纹样/底料同节点切换，全本地不提交意图。无 views 时退回单表面（color/texture/shape）。
 * regions 可写「视图名/区域：说明」只在该视图显示；无前缀的区域各视图都显示。
 * 未发现的信息不提前放进来由模型/宿主保证，程序不补画未声明的面。
 */
export function parseInspectViews(p: Record<string, any>): InspectSurface[] {
  const raw = arr(p.views).map(x => str(x).trim()).filter(Boolean).slice(0, 8);
  const views = raw.map(entry => {
    const [label, color, shape, texture, ...rest] = entry.split('|').map(x => x.trim());
    return {
      label: label || '视图',
      ...(color && HEX.test(color) ? { color } : {}),
      ...(shape && ['sphere', 'disc', 'tile'].includes(shape) ? { shape } : {}),
      ...(surfaceTextureName(texture) ? { texture: surfaceTextureName(texture) } : {}),
      ...(rest.join('|') ? { detail: rest.join('|') } : {}),
    } as InspectSurface;
  });
  if (views.length) return views;
  return [{
    label: str(p.label) || '观察',
    ...(HEX.test(str(p.color)) ? { color: str(p.color) } : {}),
    ...(str(p.shape) ? { shape: str(p.shape) } : {}),
    ...(surfaceTextureName(p.texture) ? { texture: surfaceTextureName(p.texture) } : {}),
  }];
}

/** 纹理图案（SVG pattern，与表面同形覆盖，缩放/zoom 都对齐；plain 无图案）。 */
function texturePattern(name: SurfaceTextureName, id: string) {
  const line = (d: string, stroke: string, width: number) =>
    h('path', { d, stroke, 'stroke-width': width, fill: 'none' });
  const defs: Record<string, { size: number; transform?: string; paths: ReturnType<typeof line>[] }> = {
    linen: { size: 4, paths: [line('M0 .5H4', 'rgba(0,0,0,.18)', .7), line('M.5 0V4', 'rgba(255,255,255,.22)', .7)] },
    wood: { size: 9, transform: 'rotate(3)', paths: [line('M0 1H9', 'rgba(0,0,0,.22)', 1.6), line('M0 5.5H9', 'rgba(0,0,0,.10)', .8)] },
    crackle: { size: 13, paths: [line('M-2 11L11 -2', 'rgba(0,0,0,.20)', .8), line('M2 15L15 2', 'rgba(0,0,0,.14)', .8)] },
    weave: { size: 6, paths: [line('M-1 7L7 -1', 'rgba(0,0,0,.16)', 2), line('M-1 -1L7 7', 'rgba(255,255,255,.16)', 2)] },
  };
  const def = defs[name];
  if (!def) return null;
  return h('pattern', {
    id, width: def.size, height: def.size,
    patternUnits: 'userSpaceOnUse', ...(def.transform ? { patternTransform: def.transform } : {}),
  }, def.paths);
}

export function renderInspect(p: Record<string, any>, view: InspectView = {}): VNodeChild {
  const label = str(p.label) || '观察';
  const views = parseInspectViews(p);
  const active = Math.min(views.length - 1, Math.max(0, Math.trunc(Number.isFinite(view.view) ? view.view! : 0)));
  const surfaceDef = views[active]!;
  const colorOk = HEX.test(str(p.color)) || !!surfaceDef.color;
  const color = surfaceDef.color ?? (HEX.test(str(p.color)) ? str(p.color) : '#8a7f70');
  // 视图纹理优先，缺省继承顶层 texture；plain 是显式无纹理，可覆盖顶层。
  const texture = surfaceTextureName(surfaceDef.texture ?? p.texture);
  const shape = ['sphere', 'disc', 'tile'].includes(surfaceDef.shape ?? str(p.shape)) ? (surfaceDef.shape ?? str(p.shape)) : 'disc';
  const regions = arr(p.regions).map(raw => {
    const text = str(raw).trim();
    const slash = text.indexOf('/');
    if (slash > 0 && views.some(v => v.label === text.slice(0, slash).trim())) {
      return text.slice(0, slash).trim() === surfaceDef.label ? parseRegion(text.slice(slash + 1)) : null;
    }
    return parseRegion(text);
  }).filter((r): r is { name: string; detail: string } => !!r).slice(0, 8);
  const detail = surfaceDef.detail ?? str(p.detail);
  const shapeAttrs = shape === 'tile'
    ? { x: 6, y: 6, width: 68, height: 68, rx: 4 }
    : { cx: 40, cy: 40, r: 34 };
  const shapeTag = shape === 'tile' ? 'rect' : 'circle';
  const surface = h(shapeTag, { ...shapeAttrs, fill: color });
  const patternId = svgScope();
  const textureOverlay = texture && texture !== 'plain'
    ? h(shapeTag, {
        ...shapeAttrs, fill: `url(#${patternId})`,
        class: 'g-inspect-texture', 'data-texture': texture, 'aria-hidden': 'true',
      })
    : null;
  return h('figure', {
    class: ['g', 'g-inspect'],
    'data-view': surfaceDef.label, 'data-views': String(views.length),
    ...(texture ? { 'data-texture': texture } : {}),
    ...(p.color !== undefined && !colorOk ? { 'data-invalid': 'color' } : {}),
  }, [
    h('div', { class: 'g-inspect-view' }, [
      h('svg', {
        class: 'g-inspect-surface', viewBox: view.zoom ? '20 20 40 40' : '0 0 80 80',
        role: 'img', 'aria-label': `${label}·${surfaceDef.label}`, 'data-zoom': view.zoom ? 'center' : 'full',
      }, [textureOverlay ? h('defs', [texturePattern(texture!, patternId)]) : null, surface, textureOverlay]),
    ]),
    h('figcaption', { class: 'g-inspect-caption' }, [
      h('span', { class: 'g-inspect-label' }, label),
      views.length > 1 ? h('span', { class: 'g-inspect-viewname' }, surfaceDef.label) : null,
      str(p.note) ? h('span', { class: 'g-inspect-note' }, str(p.note)) : null,
    ]),
    (detail || regions.length)
      ? h('details', { class: 'g-inspect-details' }, [
          h('summary', '观察详情'),
          detail ? h('p', detail) : null,
          regions.length
            ? h('ul', { class: 'g-inspect-regions' }, regions.map(r =>
                h('li', [h('strong', r.name), r.detail ? `：${r.detail}` : ''])))
            : null,
        ])
      : null,
  ]);
}

// H h-media 声明与宿主播放器在 mediaPlayer.ts（禁自动播放、手势才播、失败降级）。
export { renderMedia } from './mediaPlayer';
