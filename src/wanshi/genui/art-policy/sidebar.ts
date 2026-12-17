import { categoryDisposition, informationMark, materialIntent, type Preference } from './index';

// Stable policy IDs, mapped only from the existing host category enum. No new world categories.
export const SIDEBAR_TYPES = [
  ['人物','catalog.people'], ['物品','catalog.items'], ['货币','catalog.currency'],
  ['宗门','catalog.sects'], ['地点','catalog.places'], ['其他','catalog.other'],
] as const;
export type SidebarCategory = typeof SIDEBAR_TYPES[number][0];
export type SidebarType = typeof SIDEBAR_TYPES[number][1];
export interface SidebarMetric { cat:SidebarCategory; id:SidebarType; count:number; mark:'metric'; }
const validTypes = new Set<string>(SIDEBAR_TYPES.map(x=>x[1]));
/** UI-only preferences. Unknown or malformed values fail to the default. */
export function parseSidebarPreference(raw:string|null):SidebarType[] {
  try {
    const v:unknown=JSON.parse(raw??'null');
    if(!v||typeof v!=='object'||!Object.prototype.hasOwnProperty.call(v,'hiddenTypes'))return [];
    const list=(v as {hiddenTypes:unknown}).hiddenTypes;
    if(!Array.isArray(list))return [];
    return [...new Set(list.filter((x):x is SidebarType=>typeof x==='string'&&validTypes.has(x)))];
  }catch{return [];}
}
export function serializeSidebarPreference(hidden:readonly SidebarType[]):string {
  return JSON.stringify({hiddenTypes:parseSidebarPreference(JSON.stringify({hiddenTypes:hidden}))});
}
export function toggleSidebarType(hidden:readonly SidebarType[],id:SidebarType):SidebarType[] {
  if(!validTypes.has(id))return [...hidden];
  return hidden.includes(id)?hidden.filter(x=>x!==id):[...hidden,id];
}
/** Caller passes existing player-visible catalog counts, never hidden world facts. */
export function sidebarMetrics(counts:Readonly<Partial<Record<SidebarCategory,number>>>):SidebarMetric[] {
  return SIDEBAR_TYPES.flatMap(([cat,id])=>{
    const count=counts[cat];
    if(typeof count!=='number'||!Number.isSafeInteger(count)||count<=0||informationMark({kind:'number',value:count})!=='metric')return [];
    return [{cat,id,count,mark:'metric' as const}];
  });
}
/** Freeze category membership at opening, never freeze values. Removed facts disappear immediately. */
export function sidebarView(current:readonly SidebarMetric[], openingIds:readonly SidebarType[], hidden:readonly SidebarType[]) {
  const p:Preference={hiddenTypes:hidden};
  const currentById=new Map(current.map(x=>[x.id,x]));
  const visible=[...new Set(openingIds)].flatMap(id=>{
    const item=currentById.get(id);
    return item&&categoryDisposition({id:item.id,displayType:item.id,authorized:true,hasInformation:true},p)==='visible'?[item]:[];
  });
  // Six known categories, at most two rows in standard drawer. CSS owns sizing, not fake geometry.
  return {visible,columns:openingIds.length>4?3:2,material:materialIntent('overview'),pending:current.some(x=>!openingIds.includes(x.id)&&!hidden.includes(x.id))};
}
