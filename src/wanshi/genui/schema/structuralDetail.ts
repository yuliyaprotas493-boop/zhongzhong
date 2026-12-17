import { COMPONENT_REGISTRY } from './registry';
import { COMPOSITION_LIMITS } from './composition';

/**
 * FChart 结构细节（SOURCE K3 目录三件套合流，2026-12-12）。
 * 实验室版 structuralDetail 描述的是 K3 内核校验器（rows{id,label,value}），
 * 与生产 FChart 数据形状（data 每行 {label,values}）不一致，照抄会误导模型，
 * 故按生产校验/修剪的实际语义重写：data 是 Series[]，行上限与普通
 * Series[] 同为 COMPOSITION_LIMITS.maxSeries（12），labels 上限 maxOptions；
 * slice 帧内 rows 的 48 是另一条上限，别混。数值一律从限额表派生，
 * 不再传参——此前 maxDataRows 参数名误导成 48，调用方传的其实是 maxSeries。
 * kind 枚举与注册表同源校验，漂移由 structuralDrift 硬报。
 */
export const FCHART_KIND_SEMANTICS: Record<string, string> = {
  waterfall: 'values[0]=带符号变化，start=期初，只写变化行不写期末行',
  matrix: '每行是一个 y，values 是 x 格，-1=缺失（≠零），labels=x 名',
  network: 'values[0]=组号，labels 是边表「甲>乙」',
  tree: 'values[0]=层号，labels 是边表「甲>乙」',
  ring: 'values[0]=量',
  flow: 'values[0]=阶段（0 或 1），labels 是边表「甲>乙:值」',
  treemap: 'values[0]=量',
  units: 'values[0]=量',
  interval: 'values=[起,止]，labels[0]=总期数',
  mirror: 'values=[左,右]，labels=[左名,右名]',
  radial: 'values[0]=量',
  vector: 'values=[x,y,角度,量]，labels=[列数,行数]',
  strata: 'values=各层下界，labels=层名',
  intersection: 'values=[成员掩码,计数]，labels=集合名',
  rank: 'values=各期值，labels=期名',
  stack: 'values=各期值，labels=期名',
};

/** slice 可用 kind 与帧/行上限单源：校验（fieldValidation）、宿主展开
 * （hostData）、渲染（sceneView）与供给文案共引，不再各抄字面量。 */
export const FCHART_SLICE_KINDS = ['ring', 'treemap', 'units'] as const;
export const FCHART_SLICE_LIMITS = { frames: 24, rows: 48 } as const;

export function renderFChartStructuralDetail(): string {
  const kinds = Object.entries(FCHART_KIND_SEMANTICS)
    .map(([kind, text]) => `${kind}：${text}`)
    .join('；');
  const entry = COMPONENT_REGISTRY.find(e => e.type === 'FChart');
  const palette = entry && Array.isArray(entry.props.palette) ? (entry.props.palette as string[]).join('/') : '';
  return `FChart 结构细节：data 每行严格 {label,values}，最多 ${COMPOSITION_LIMITS.maxSeries} 行；labels 最多 ${COMPOSITION_LIMITS.maxOptions} 条。${kinds}。palette 只许 ${palette}；group 联动键同图共享选中行 label；slice 只用于 ${FCHART_SLICE_KINDS.join('/')}，每组最多 ${FCHART_SLICE_LIMITS.frames} 帧、每帧最多 ${FCHART_SLICE_LIMITS.rows} 行（与 data 行限额独立），形状 {group,frames:[{id,label,rows:[{label,values}]}]}，帧 id 与联动图行 label 对应，未选默认第一帧。`;
}

/** 漂移门：语义表 kind 集必须与注册表 FChart kind 枚举逐一相等。 */
export function structuralDrift(): string[] {
  const entry = COMPONENT_REGISTRY.find(e => e.type === 'FChart');
  const declared = entry && Array.isArray(entry.props.kind) ? entry.props.kind as string[] : [];
  const mine = Object.keys(FCHART_KIND_SEMANTICS);
  const missing = declared.filter(k => !mine.includes(k)).map(k => `missing:${k}`);
  const extra = mine.filter(k => !declared.includes(k)).map(k => `extra:${k}`);
  return [...missing, ...extra];
}
