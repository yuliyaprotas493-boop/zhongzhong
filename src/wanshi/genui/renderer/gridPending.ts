import { cloneVNode, type VNode } from 'vue';
import { prepareExpression } from '../binding';
import { isPlainRecord as record } from '../objects';
import type { CompositionIndex } from '../state/scope';
import type { Node } from './validation';

const filterDependencies = new WeakMap<Node, readonly (readonly string[] | undefined)[]>();
// A null may be a deliberately unavailable data source. Do not attach any
// UI signal to a row that depends on one, even if an editable word matches.
function avoidsMissingSource(value:unknown):boolean {
 if(!record(value))return false;
 if(Object.hasOwn(value,'literal'))return value.literal!==null && value.literal!=='';
 if(typeof value.ref==='string')return true;
 return Array.isArray(value.args)&&value.args.every(avoidsMissingSource);
}

/** The current, visible numeric input is proof of a pending filter, not
 * permission to inspect/print any rejected row or its hidden predicate. */
export function guideGridFilter(layout:Node,views:VNode[],index:CompositionIndex,visible:(id?:string)=>boolean) {
 if(layout.type!=='Column'||!layout.children?.some(n=>n.type==='DataGrid'&&typeof n.props?.filterBy==='string'))return;
 const inputs=new Map<string,{owner:string;empty:boolean}|null>();
 layout.children.forEach((n,i)=>{
  const p=views[i]?.props, binding=n.bind?.value;
  if(n.type!=='Input'||!p||p.type!=='number'||typeof p.onInput!=='function'||p.disabled===true||
     (Object.hasOwn(n.bind??{},'disabled')&&p.disabled!==false)||!visible(n.id)||!record(binding)||typeof binding.state!=='string')return;
  const owner=index.visible.get(n)?.get(binding.state);
  if(owner)inputs.set(binding.state,inputs.has(binding.state)?null:{owner,empty:p.value===''||p.value===null||p.value===undefined});
 });
 if(![...inputs.values()].some(x=>x?.empty))return;
 layout.children.forEach((grid,i)=>{
  const p=views[i]?.props, gate=grid.props?.filterBy, source=grid.props?.rows;
  if(grid.type!=='DataGrid'||typeof gate!=='string'||!Array.isArray(source)||!Array.isArray(p?.rows)||!visible(grid.id))return;
  const scope=index.visible.get(grid);
  const owned=(key:string)=>{const field=inputs.get(key);return field&&field.owner===scope?.get(key)?field:null;};
  let deps=filterDependencies.get(grid);
  if(!deps){
   deps=source.map(row=>{
    const expression=record(row)?row[gate]:null;
    return avoidsMissingSource(expression)?prepareExpression(expression)?.dependencies:undefined;
   });
   filterDependencies.set(grid,deps);
  }
  if(deps.some((keys,j)=>p.rows[j]?.[gate]==='—'&&keys?.length&&keys.every(owned)&&keys.some(key=>owned(key)?.empty)))
   views[i]=cloneVNode(views[i]!,{gridInputPending:true});
 });
}

