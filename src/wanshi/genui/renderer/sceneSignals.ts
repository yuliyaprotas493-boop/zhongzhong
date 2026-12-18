import { shallowRef, type ShallowRef } from 'vue';
import { prepareExpression } from '../binding';
import { WRITABLE_PROPS } from '../fieldPolicy';
import { isPlainRecord as record } from '../objects';
import { SCENE_INPUTS, SCENE_LIMITS } from '../schema/scene';
import type { LocalState } from '../state';
import type { CompositionIndex } from '../state/scope';
import type { SceneSink } from '../primitives/Scene';
import type { Node } from './validation';

type Port = { node:Node; name:string; alias:string; owner:string; valid:boolean };
type CellMask = ReadonlyArray<ReadonlySet<string>|undefined>;
type Consumer = { node:Node; ports: Port[]; cells?:CellMask };
function metricKeys(value:unknown) {
 if(record(value))return typeof value.state==='string'?[value.state]:prepareExpression(value.expression)?.dependencies;
}
// Presentation precision applies to subscribed cells only. Compile a stable
// mask once, against the original row order (not the current sort/filter).
function cellMask(n:Node,ports:readonly Port[]):CellMask|undefined{
 const rows=n.type==='DataGrid'?n.props?.rows:n.type==='FChart'?n.props?.data:undefined;
 if(!Array.isArray(rows))return;
 const names=new Set(ports.map(p=>p.alias));
 const consumes=(x:unknown):boolean=>record(x)&&(
  typeof x.ref==='string'?names.has(x.ref):Array.isArray(x.args)&&x.args.some(consumes)
 );
 return rows.map(row=>{
  if(!record(row))return;
  const cells=n.type==='DataGrid'?row:row.values;
  if(!cells||typeof cells!=='object')return;
  const projected=new Set<string>();
  for(const [key,formula] of Object.entries(cells))if(consumes(formula))projected.add(key);
  return projected.size?projected:undefined;
 });
}
type Slot = ShallowRef<number|null>;
type DirectNotes=Map<string,Map<number,string|null>>;
function spotEquality(when:unknown) {
 if(!record(when)||when.op!=='eq'||!Array.isArray(when.args)||when.args.length!==2)return;
 for(const [a,b] of [when.args,[when.args[1],when.args[0]]]){
  if(record(a)&&record(b)&&Object.keys(a).length===1&&Object.keys(b).length===1&&
     typeof a.ref==='string'&&typeof b.literal==='number'&&Number.isFinite(b.literal))
    return {key:a.ref,value:b.literal};
 }
}
export type FrameReader = { cells?:CellMask; view(base:LocalState): LocalState; ready():boolean };
export type FrameScope = { sinks:WeakMap<object,SceneSink>; readers:WeakMap<object,FrameReader> };

// Outputs are capabilities of one scene instance, not mutations of room state.
// Only a stateless layout is transparent: crossing any real room boundary,
// sharing an input, or naming two sources never turns a zero placeholder into data.
export function compileSignals(root:Node,index:CompositionIndex,overflow?:readonly string[]): (()=>FrameScope)|undefined {
 if (!index.hasSignalPorts) return;
 const rooms=new Map<string,string>();
 // Only a recognized synthetic overflow wrapper shares the original root
 // declaration. A model-supplied child with the same shape never qualifies.
 const rootAddr=index.addrOf.get(root)!;
 const spill=overflow?.length&&root.children?.length===1?index.addrOf.get(root.children[0]):undefined;
 for(const room of index.rooms){
  rooms.set(room.addr,room.addr===spill?rootAddr:room.keys.size||room.parent===null?room.addr:rooms.get(room.parent)!);
 }
 const portsByRoom=new Map<string,Map<string,Port>>();
 const readers:Consumer[]=[];
 const blocked=new Map<string,Set<string>>();
 const parents=new WeakMap<Node,Node>();
 const notes=new Map<Node,DirectNotes>();
 const owner=(n:Node)=>rooms.get(index.addrOf.get(n)!)!;
 const block=(n:Node,k:unknown)=>{
  if(typeof k!=='string')return;
  const raw=index.visible.get(n)?.get(k);
  const addr=raw&&rooms.get(raw);
  if(!addr)return;
  const b=blocked.get(addr)??new Set<string>();
  b.add(k);blocked.set(addr,b);
 };
 const visit=(n:Node,callback:(n:Node)=>void,parent?:Node)=>{
  if(parent)parents.set(n,parent);
  callback(n);
  if(n.type!=='Button'&&!n.props?.action)for(const c of n.children??[])visit(c,callback,n);
 };
 visit(root,n=>{
  const slot=WRITABLE_PROPS[n.type],writer=slot&&n.bind?.[slot];
  if(record(writer))block(n,writer.state);
  const a=n.props?.action;
  if(record(a)){
   block(n,a.key);
   for(const item of Array.isArray(a.set)?a.set:[a.set])if(record(item))block(n,item.key);
  }
  const declarations=n.props?.signals;
  if(n.type!=='Scene'||!Array.isArray(declarations))return;
  const addr=owner(n);
  const ports=portsByRoom.get(addr)??new Map<string,Port>();
  portsByRoom.set(addr,ports);
  for(const line of declarations){
   if(typeof line!=='string')continue;
   const [alias='',source='',...extra]=line.split('|').map(v=>v.trim());
   const sourceAddr=addr===rootAddr&&spill&&overflow?.includes(alias)?spill:addr;
   if(!alias||alias==='行动'||index.byAddr.get(sourceAddr)?.keys.get(alias)!==0)continue;
   const prior=ports.get(alias);
   if(prior){prior.valid=false;continue;}
   const clock=source==='$scene_time'||source==='$scene_progress';
   const valid=declarations.length<=SCENE_LIMITS.signals&&!extra.length&&(clock||
    (/^[\p{L}_][\p{L}\p{N}_-]*$/u.test(source)&&
      !['i','__proto__','prototype','constructor','scene_time','scene_progress',...SCENE_INPUTS].includes(source)));
   ports.set(alias,{node:n,owner:addr,name:clock?source.slice(1):source,alias,valid});
  }
 });
 if(!portsByRoom.size)return;
 visit(root,n=>{
  const ports=portsByRoom.get(owner(n));
  if(!ports || n.children?.length)return;
  const text=n.type==='Text'&&!!n.when&&!n.bind;
  const deps=text ? prepareExpression(n.when)?.dependencies :
   n.type==='Metric' ? metricKeys(n.bind?.value) :
   n.type==='DataGrid'||(n.type==='FChart'&&!n.bind?.value) ? index.cells?.get(n)?.dependencies : undefined;
  if(!deps)return;
  const used:Port[]=[];
  for(const key of deps){
   const p=ports.get(key);
   if(p&&!blocked.get(p.owner)?.has(key))used.push(p);
  }
  if(!used.length)return;
  if(text){
   (index.signalText??=new WeakSet()).add(n);
   // A peek is not a new display grant. Only a direct, uniquely linked text
   // can be considered; the mounted Scene checks the original actually exists.
   const eq=spotEquality(n.when);
   const match=eq&&used.find(p=>p.valid&&p.alias===eq.key&&Array.isArray(p.node.props?.spots)&&parents.get(n)===parents.get(p.node));
   const content=typeof n.props?.text==='string'?n.props.text.trim():'';
   if(eq&&match){
    const nodeNotes=notes.get(match.node)??new Map<string,Map<number,string|null>>();
    notes.set(match.node,nodeNotes);
    const cases=nodeNotes.get(match.name)??new Map<number,string|null>();
    nodeNotes.set(match.name,cases);
    // Duplicate or rich/long candidates still count as ambiguous.
    cases.set(eq.value,cases.has(eq.value)||!content||Array.from(content).length>100||/[\r\n]/.test(content)?null:content);
   }
  }
  readers.push({node:n,ports:used,cells:cellMask(n,used)});
 });
 if(!readers.length)return;
 // Instantiate per mount. Multiple mounted projections of one parsed document
 // must not share values, subscriptions or the lifetime of a scene's clock.
 return ()=>{
  const slots=new Map<Port,Slot>();
  const publishers=new Map<Node,Map<string,Slot[]>>();
  const scope:FrameScope={sinks:new WeakMap(),readers:new WeakMap()};
  for(const {node,ports,cells} of readers){
   const byAlias=new Map<string,Slot>();
   for(const p of ports){
    let slot=slots.get(p);
    if(!slot){
     slot=shallowRef<number|null>(null);
     slots.set(p,slot);
     if(p.valid){
      const outputs=publishers.get(p.node)??new Map<string,Slot[]>();
      publishers.set(p.node,outputs);
      const sinks=outputs.get(p.name)??[];
      sinks.push(slot);outputs.set(p.name,sinks);
     }
    }
    byAlias.set(p.alias,slot);
   }
   scope.readers.set(node,{cells,
    ready(){ for(const s of byAlias.values())if(s.value===null)return false;return true; },
    view:base=>({
     get:key=>byAlias.has(key)?byAlias.get(key)!.value:base.get(key),
     has:key=>base.has(key),
     pendingChoice:base.pendingChoice,
     canAdjustNumber:key=>byAlias.has(key)||!!base.canAdjustNumber?.(key),
     set:()=>false,snapshot:()=>({})
    })
   });
  }
  for(const [node,outputs] of publishers)scope.sinks.set(node,{
   ...(notes.has(node)?{spotNote:(param:string,value:number)=>notes.get(node)?.get(param)?.get(value)??undefined}:{}),
   publish(frame){
    for(const [key,targets] of outputs){
     const value=frame&&Object.hasOwn(frame,key)?frame[key]:undefined;
     for(const slot of targets)slot.value=typeof value==='number'&&Number.isFinite(value)?value:null;
    }
   }
  });
  return scope;
 };
}
