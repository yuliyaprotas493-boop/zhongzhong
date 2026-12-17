// Independently checked local interaction islands. Never import ancestor state,
// receipts, persistence, media authority or host actions from a rejected work.
// Operate on original strict JSON, NOT a partially mutated normalized tree.
import { isPlainRecord as record } from '../objects';
import { readRecoveryEnvelope } from './recoverReadable';
import { RecoveryFenceIndex } from './recoveryPass';
import { checkComposition } from '../validation';
import { pruneCompositionSpec } from '../pruneComposition';
import { renderComposition, type RendererRuntime } from '../renderer';
import { validKey, validValue } from '../state';
import { COMPONENT_REGISTRY, COMPOSITION_LIMITS, type CompositionSpec } from '../schema';
import { h, type VNode } from 'vue';
import MessagePartBoundary from '../../ui/MessagePartBoundary.vue';

const containers = new Set(['Container','Column','Row','Grid','Flow','Card','Stack','Sequence','List','Switcher','Levels','Disclosure','Collapse','ScrollArea','AspectRatio','Carousel','Popup','Overlay']);
const controls = new Set(['Scene','Slider','Radio','Checkbox','Select','Segmented','Input','Textarea','Button']);
// 禁止表只留需要宿主资产授权的（Image/Media）；弹层/切换/展开类降级为内联子树照常校验。
const forbidden = new Set(['Image','Media']);
const known = new Set<string>(COMPONENT_REGISTRY.map(e=>e.type));
const keysAllowed = (v: Record<string,unknown>, keys: readonly string[]) => Object.keys(v).every(k=>keys.includes(k));
// A rejected work has an independent, tighter recovery budget. Permissive
// live-mode limits must never enlarge this secondary traversal.
const MAX_ISLANDS=8, MAX_NODES=120, MAX_CHECKS=48, MAX_DEPTH=10;
const envelope = (root: unknown): CompositionSpec => ({schema:'wanshi-composition',version:1,root:root as CompositionSpec['root']});
export const ISLAND_RECOVERY_NOTICE='部分界面未通过校验。以下独立内容可以局部试用，不保存草稿、不提交剧情；其余内容见原始摘录。';
export interface IslandRecovery { spec: CompositionSpec; vnode: VNode; count: number }

// Match a complete original envelope at its actual positional identity, not a
// substring which could also occur inside prose, a hidden branch or another fence.
export function matchesRecoveryFence(content:string,raw:string,index:number):boolean {
 return new RecoveryFenceIndex(content).matches(raw,index);
}

export function recoverIslands(raw: string, context: Record<string,unknown>, visible:(id?:string)=>boolean, mode:'live'|'replay',limit=MAX_ISLANDS): IslandRecovery | undefined {
 const value=readRecoveryEnvelope(raw);
 return value ? recoverIslandEnvelope(value,context,visible,mode,limit) : undefined;
}

/** The caller owns the original-envelope admission and shared work budget. */
export function recoverIslandEnvelope(value:Record<string,unknown>, context:Record<string,unknown>, visible:(id?:string)=>boolean, mode:'live'|'replay',limit=MAX_ISLANDS, budget?:{takeCheck:()=>boolean;readonly exhausted:boolean}):IslandRecovery|undefined {
 if (!keysAllowed(value,['schema','version','root','state']) || !record(value.root)) return;
 const root=value.root;
 // The original entire work is the identity boundary, including broken branches.
 const counts=new Map<string,number>();let total=0;
 const count=(node:unknown,depth=0):boolean=>{
  if(++total>MAX_NODES||depth>=MAX_DEPTH)return false;
  if(!record(node))return true;
  if(typeof node.id==='string')counts.set(node.id,(counts.get(node.id)??0)+1);
  return !Array.isArray(node.children)||node.children.every(c=>count(c,depth+1));
 };
 if(!count(root))return;
 const uniqueId=(node:Record<string,unknown>)=>node.id===undefined||typeof node.id==='string'&&counts.get(node.id)===1;
 const addKeys=(state:unknown,keys:Set<string>):boolean=>{
  if(state===undefined)return true;
  if(!record(state))return false;
  for(const [k,v] of Object.entries(state)) {if(!validKey(k)||!validValue(v)||keys.has(k))return false;keys.add(k);}
  return true;
 };
 const initialKeys=new Set<string>();
 if(!addKeys(value.state,initialKeys))return;
 const runtime:RendererRuntime={mode,allowedIntents:[],isVisible:id=>mode==='live'&&visible(id),storage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}}};
 const ctx={categories:context.categories,ranges:context.ranges,allowUnlistedRanges:context.allowUnlistedRanges,claims:context.claims,facts:context.facts,world:context.world,allowedIntents:[],assets:[]};
 const checkRuntime={...runtime,mode:'live' as const};
 const candidates:VNode[]=[];const metadata:CompositionSpec['root'][]=[];
 const capacity=Math.max(0,Math.min(MAX_ISLANDS,limit));
 let checks=0;
 type Shell=Record<string,unknown>;
 // Retain all original layout properties and ids along the path. Never hoist a
 // control across a guard, repeat, binding, opaque wrapper or omitted state.
 const clone=(v:unknown):unknown=>JSON.parse(JSON.stringify(v)) as unknown;
 const wrap=(path:readonly Shell[],leaf:unknown):unknown=>path.reduceRight<unknown>((child,parent)=>({...(clone(parent) as Shell),children:[child]}),leaf);
 const verify=(spec:CompositionSpec):boolean=>{
  if(checks>=MAX_CHECKS||budget&&!budget.takeCheck())return false;
  checks++;
  pruneCompositionSpec(spec,{allowSyntheticState:false});
  return checkComposition(spec,ctx,checkRuntime,{submission:false}).ok;
 };
 const eligible=(n:unknown,ancestorKeys:ReadonlySet<string>,control:{found:boolean}):boolean=>{
  if(!record(n)||typeof n.type!=='string'||!known.has(n.type)||forbidden.has(n.type)||!keysAllowed(n,['type','id','props','children','state','bind','when']))return false;
  if(!uniqueId(n))return false;
  if(n.state!==undefined&&(!record(n.state)||Object.keys(n.state).some(k=>ancestorKeys.has(k))))return false;
  if(n.bind!==undefined&&(!record(n.bind)||Object.values(n.bind).some(b=>!record(b)||Object.hasOwn(b,'data'))))return false;
  if(n.props!==undefined&&!record(n.props))return false;
  const action=record(n.props)?n.props.action:undefined;
  if(action!==undefined&&(!record(action)||n.type!=='Button'||action.type!=='updateLocalState'))return false;
  if(['Radio','Checkbox','Select','Segmented','Input','Textarea'].includes(n.type)&&(!record(n.bind)||!record(n.bind.value)||!Object.hasOwn(n.bind.value,'state')))return false;
  if(controls.has(n.type)||['Metric','Gauge','FChart','DataGrid','Title','Mark','Scene'].includes(n.type))control.found=true;
  return n.children===undefined||(Array.isArray(n.children)&&n.children.every(c=>eligible(c,ancestorKeys,control)));
 };
 const stopped=()=>candidates.length>=capacity||checks>=MAX_CHECKS||budget?.exhausted===true;
 const visit=(node:unknown,path:readonly Shell[],ancestorKeys:ReadonlySet<string>,address:string):void=>{
  if(stopped()||path.length>=COMPOSITION_LIMITS.maxDepth||!record(node))return;
  // Prefer the maximal intact subtree: keep interdependent controls together
  // rather than recursively splitting a work that is already locally valid.
  {
   const control={found:false};
   const displayTree = Array.isArray(node.children) && node.children.length>=2;
   if(eligible(node,ancestorKeys,control)&&(control.found||displayTree)){
    const spec=envelope(wrap(path,clone(node)));
    if(verify(spec)){
     const rendered=renderComposition(spec,'局部内容暂不可用。',runtime);
     if(rendered.ok){
      candidates.push(h(MessagePartBoundary,{key:address},{default:()=>[rendered.vnode]}));
      metadata.push(clone(spec.root) as CompositionSpec['root']);
      return;
     }
    }
   }
  }
  // Only a structurally valid transparent layout can be traversed. Its state
  // declarations are NOT copied; descendants using them must fail K3 lookup.
  if(stopped()||typeof node.type!=='string'||!containers.has(node.type)||!uniqueId(node)||!keysAllowed(node,['type','id','props','children','state'])||!Array.isArray(node.children))return;
  const keys=new Set(ancestorKeys);
  if(!addKeys(node.state,keys))return;
  const shell:Shell={type:node.type,...(node.props!==undefined?{props:node.props}:{}),...(node.id!==undefined?{id:node.id}:{})};
  // The output already provides the root column. Only omit a completely
  // transparent duplicate; retain real spacing, ids and other layout shells.
  const next=node===root&&node.type==='Column'&&node.props===undefined&&node.id===undefined ? path : [...path,shell];
  if(!verify(envelope(wrap(next,{type:'Text',props:{text:'局部校验'}}))))return;
  for(let i=0;i<node.children.length&&!stopped();i++)visit(node.children[i],next,keys,`${address}/${i}`);
 };
 visit(root,[],initialKeys,'root');
 if(!candidates.length)return;
 return {spec:envelope({type:'Column',children:metadata}),vnode:h('div',{class:'g-composition g-isolated-recovery'},[
  h('p',{class:'g-caption'},mode==='live'?ISLAND_RECOVERY_NOTICE:'部分界面未通过校验。以下为独立内容的只读回看，不恢复草稿或剧情权限。'),...candidates]),count:candidates.length};
}
