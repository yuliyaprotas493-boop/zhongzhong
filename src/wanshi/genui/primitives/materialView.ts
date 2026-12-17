import { h, type VNodeChild } from 'vue';
import { resolveMaterialPreset } from './materialPresets';
import { svgScope } from './svgScope';
import { surfaceTextureCss, surfaceTextureName } from './surfaceTexture';

// C 类最小真实接入：swatch 颜色/纹理样本 + material 材质观察（160 预设参数渲染）。
// 只是可见近似（程序渐变+确定性斑点），不冒充 PBR/实测/鉴定。
// PBR 贴图懒加载默认关（materialPbr.ts），渲染本身永不发请求；data-pbr-tier 只标档位。

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const HEX = /^#[0-9a-fA-F]{6}$/;
const clamp01 = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;

export function renderSwatch(p: Record<string, any>): VNodeChild {
  const label = str(p.label);
  const colorOk = HEX.test(str(p.color));
  const textureName = surfaceTextureName(p.texture);
  const texture = surfaceTextureCss(p.texture);
  return h('span', {
    class: ['g', 'g-swatch'], role: 'img', 'aria-label': label || (colorOk ? str(p.color) : 'swatch'),
    ...(textureName ? { 'data-texture': textureName } : {}),
    ...(colorOk ? {} : { 'data-invalid': 'color' }),
  }, [
    h('span', {
      class: 'g-swatch-chip', 'aria-hidden': 'true',
      style: {
        backgroundColor: colorOk ? str(p.color) : 'transparent',
        ...(texture ? { backgroundImage: texture } : {}),
      },
    }),
    label ? h('span', { class: 'g-swatch-label' }, label) : null,
  ]);
}

// A bounded, static optical sketch, not a physical simulation. World color stays
// the base color; opaque light/shade stops do not accidentally expose the paper.
function tint(hex: string, target: number, amount: number): string {
  return '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - amount) + target * amount).toString(16).padStart(2, '0')).join('');
}
export function renderMaterial(p: Record<string, any>): VNodeChild {
  const label = str(p.label), ref = str(p.refId);
  const preset = resolveMaterialPreset(ref);
  const explicit = HEX.test(str(p.color));
  const colorOk = p.color === undefined || explicit;
  const name = label || preset?.label || '材质样本';
  if (!preset && !explicit) return h('figure', { class: ['g', 'g-material'], 'data-invalid': 'material' }, [
    h('figcaption', [h('span', name), h('small', '暂无可呈现材质')]),
  ]);
  const shape = ['sphere', 'disc', 'tile'].includes(str(p.shape)) ? str(p.shape) : 'disc';
  const color = explicit ? str(p.color) : preset!.color;
  const rough = Math.max(.065, clamp01(p.rough, preset?.rough ?? .5));
  const wear = clamp01(p.wear, 0), metal = preset?.metal ?? 0, sheen = preset?.sheen ?? 0;
  const trans = preset?.trans ?? 0;
  const seed = typeof p.seed === 'number' && Number.isFinite(p.seed) ? Math.min(65535, Math.max(0, Math.trunc(p.seed))) : 42;
  const gid = svgScope(), clip = `${gid}-clip`;
  const tag = shape === 'tile' ? 'rect' : 'circle';
  const geometry = shape === 'tile' ? { x: 7, y: 7, width: 66, height: 66, rx: 6 } : { cx: 40, cy: 40, r: 33 };
  const shine = Math.min(.86, (1 - rough) * .58 + metal * .19 + sheen * .10);
  const stop = (offset: string, c: string) => h('stop', { offset, 'stop-color': c });
  const gradient = shape === 'sphere'
    ? h('radialGradient', { id: gid, cx: '33%', cy: '27%', r: '79%' }, [stop('0%', tint(color, 255, shine)), stop(`${Math.round(12+rough*29)}%`, tint(color,255,shine*.35)), stop('56%', color), stop('100%', tint(color,0,.36))])
    : h('linearGradient', { id: gid, x1: '8%', y1: '0%', x2: '92%', y2: '100%' }, [stop('0%', tint(color,255,shine*.55)), stop('32%', color), stop('48%', tint(color,255,shine*.45)), stop('67%', color), stop('100%', tint(color,0,.24))]);
  let rng = seed || 1;
  const rand = () => { rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0; return rng / 4294967296; };
  const marks: VNodeChild[] = [];
  // Family cues use few vector marks, clipped to the declared silhouette.
  if (preset?.family === 'wood') for (let i=0;i<9;i++) {
    const y=8+i*8+rand()*3;
    marks.push(h('path',{d:`M0 ${y} Q24 ${y-7+rand()*12} 44 ${y} T80 ${y-2}`,stroke:'#20170f','stroke-opacity':.12,'stroke-width':.8,fill:'none'}));
  } else if (preset?.family === 'textile') for (let i=0;i<10;i++) {
    const a=4+i*8;
    marks.push(h('path',{d:`M${a} 0V80 M0 ${a}H80`,stroke:'#ffffff','stroke-opacity':.13,'stroke-width':.7,fill:'none'}));
  } else if (preset?.family === 'stone' || preset?.family === 'leather' || preset?.family === 'paper') for(let i=0;i<18;i++) {
    marks.push(h('circle',{cx:rand()*80,cy:rand()*80,r:.4+rand()*1.2,fill:'#171411',opacity:.12}));
  }
  for(let i=0;i<Math.round(wear*24);i++) marks.push(h('circle',{class:'g-material-wear',cx:7+rand()*66,cy:7+rand()*66,r:.5+rand()*1.8,fill:'#201b16',opacity:.19}));
  const optics = h('g', { 'clip-path': `url(#${clip})`, opacity: 1-trans*.42 }, [
    h(tag, {...geometry, fill:`url(#${gid})`}), ...marks,
    ...(preset && preset.emit > 0 ? [h('circle',{cx:40,cy:40,r:29,fill:color,opacity:preset.emit*.22})] : []),
  ]);
  return h('figure', {
    class: ['g', 'g-material'], ...(colorOk ? {} : { 'data-invalid': 'color' }),
    ...(preset ? { 'data-preset': preset.refId, 'data-family': preset.family, 'data-basis': preset.basis, 'data-pbr-tier': preset.pbrTier } : {}),
  }, [h('svg', {class:'g-material-view',viewBox:'0 0 80 80',role:'img','aria-label':`${name}（材质示意）`,'data-shape':shape}, [
    h('defs',[gradient,h('clipPath',{id:clip},[h(tag,geometry)])]), optics,
    h(tag,{...geometry,fill:'none',stroke:tint(color,0,.35),'stroke-opacity':.35,'stroke-width':.65}),
  ]), h('figcaption',[h('span',name)])]);
}
