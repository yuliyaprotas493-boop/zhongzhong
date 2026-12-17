/** Presentation only: consumes already-visible payloads, never creates world facts. */
import { informationMark, materialIntent } from './index';
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export type GaugePresentation = { kind:'unavailable'; text:string } | {kind:'metric';text:string} | {kind:'gauge';value:number;max:number;ratio:number;text:string};
export function gaugePresentation(value:unknown,max:unknown,unit:unknown):GaugePresentation {
  const suffix=typeof unit==='string'?unit:'';
  if(!finite(value)) return {kind:'unavailable',text:'暂无数值'};
  if(!finite(max)||max<=0) return {kind:'metric',text:`${value}${suffix}`};
  const text=`${value} / ${max}${suffix}`;
  // A bounded progress graphic would misrepresent out-of-range values.
  if(value<0||value>max)return {kind:'metric',text};
  return {kind:'gauge',value,max,ratio:value/max,text};
}
export interface VisibleRow {label:string;values:readonly number[]}
export function compactChartSummary(kind:string, rows:readonly VisibleRow[], unit:string, edgeCount?:number):string {
  if(!rows.length)return '暂无数据';
  if(kind==='network'||kind==='tree')return `${rows.length} 个节点 · ${edgeCount===undefined?'关系未提供':`${edgeCount} 条连线`}`;
  // Single, scalar data is worth displaying directly. Do not sum unrelated measures.
  if(['ring','treemap','units','radial'].includes(kind)&&rows.length===1&&rows[0].values.length===1&&informationMark({kind:'number',value:rows[0].values[0]})==='metric'&&rows[0].values[0]>=0)return `${rows[0].label} ${rows[0].values[0]}${unit}`.trim();
  const count=rows.reduce((n,r)=>n+r.values.filter(finite).length,0);
  return `${rows.length} 项 · ${count} 个数据值`;
}
/** Existing role policy; opticalCandidate is never a capability grant. No P-A API guessed. */
export function presentationSurface(role:'overview'|'context-control', opt:{reducedTransparency?:boolean;contrastVerified?:boolean;opticalAvailable?:boolean;performanceOK?:boolean}={}) {
  return materialIntent(role,opt);
}

/** Local span only. A late description must not change the grid of earlier siblings. */
export function optionMeasure(label: string, detail = ''): 'brief' | 'sentence' | 'full' {
  if (label.length > 18 || detail.length > 24 || /[\r\n]/.test(label) || /[\r\n]/.test(detail)) return 'full';
  return label.length <= 5 && !detail ? 'brief' : 'sentence';
}
