// R6.04: presentation-only visual semantics. No inferred labels, model CSS,
// cross-room state, DOM or new authority. Small pure boundary for Rust parity.
import { isSceneSolid } from './scenePaint';
import { SCENE_LEGEND_MARKS, SCENE_LIMITS } from '../schema/scene';
const MARKS = SCENE_LEGEND_MARKS;
type Mark = typeof MARKS[number];
export type SceneLegend = { color:string; label:string; mark:Mark };
export function parseSceneLegend(raw:unknown): {items:SceneLegend[];invalid:number} {
  if(raw===undefined)return {items:[],invalid:0};
  if(!Array.isArray(raw))return {items:[],invalid:1};
  const items:SceneLegend[]=[];
  let invalid=Math.max(0,raw.length-SCENE_LIMITS.legend);
  for(const row of raw.slice(0,SCENE_LIMITS.legend)){
    if(typeof row!=='string'||row.length>180){invalid++;continue;}
    const [color,label,mark='dot',...rest]=row.split('|').map(s=>s.trim());
    if(!color||!label||color==='none'||!isSceneSolid(color)||!MARKS.includes(mark as Mark)||rest.length||label.length>100){invalid++;continue;}
    items.push({color,label,mark:mark as Mark});
  }
  return {items,invalid};
}
