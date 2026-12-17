import { createRoomExpressionGraph } from '../binding/roomGraph';
import { presentationExpression, type ExpressionResult } from '../binding';
import type { RoomState } from '../isolation/rooms';
import { isPlainRecord as record } from '../objects';
import type { StateValue } from '../schema';

// Deliberately narrow: fixed topology, no conditional branch, no projection,
// no dynamic action/control/layout props. Literal Buttons keep the old path.
const groups = new Set(['Container','Column','Row','Grid','Card','Flow']);
const leaves = new Set(['Text','Title','Caption','Label','Value','Quote','Emphasis','Metric']);
export const isLeafExpressionType = (type:string) => leaves.has(type);
const staticLeaves = new Set([...leaves,'Divider','Spacer','Button']);
type Values = Readonly<Record<string, StateValue>>;
/** Require a genuinely frozen data tree at the experimental host boundary.
 * The compiled graph never silently observes a replaced AST. */
export function stableLeafDocument(value:unknown):boolean {
 const seen=new Set<object>();
 function visit(v:unknown,depth:number):boolean {
  if(v===null||v===undefined||typeof v==='string'||typeof v==='boolean'||typeof v==='number')return true;
  if(depth>64||typeof v!=='object'||seen.has(v)||!Object.isFrozen(v)||(Array.isArray(v)?Object.getPrototypeOf(v)!==Array.prototype:!record(v)))return false;
  seen.add(v);
  for(const k of Reflect.ownKeys(v)){
   if(typeof k!=='string')return false;
   const d=Object.getOwnPropertyDescriptor(v,k);
   if(!d||!Object.hasOwn(d,'value')||!visit(d.value,depth+1))return false;
  }
  seen.delete(v);return true;
 }
 return visit(value,0);
}
export type Validate = (resolve: (node:object, prop:string)=>ExpressionResult|undefined)=>void;
export interface LeafValidationPlan {
 advance(nodes:ReadonlySet<object>,resolve:Parameters<Validate>[0]):boolean;
 dispose():void;
}
export type PrepareLeafValidation = (resolve:Parameters<Validate>[0])=>LeafValidationPlan;
export interface LeafFrame {
 readonly nodes: readonly object[];
 values(node:object):Values|undefined;
 advance(validate:Validate):{valid:boolean;changed:readonly object[]};
 dispose():void;
}
/** Shared eligibility shape check; not a semantic validator. */
function collectLeafBindings(root:unknown){
 const bindings:{node:object;prop:string}[]=[];
 const nodeSlots=new Map<object,Map<string,number>>();
 function visit(node:unknown):boolean {
  if(!record(node)||typeof node.type!=='string'||node.when!==undefined||(!groups.has(node.type)&&!staticLeaves.has(node.type)))return false;
  if(node.bind!==undefined){
   if(!leaves.has(node.type)||!record(node.bind)||node.children!==undefined)return false;
   const slots=new Map<string,number>();
   for(const [prop,b] of Object.entries(node.bind)){
    if(!record(b)||Object.keys(b).length!==1||!Object.hasOwn(b,'expression'))return false;
    slots.set(prop,bindings.length);bindings.push({node,prop});
   }
   if(slots.size)nodeSlots.set(node,slots);
  }
  if(node.children!==undefined){if(!groups.has(node.type)||!Array.isArray(node.children))return false;return node.children.every(visit);}
  return true;
 }
 return visit(root)&&bindings.length?{bindings,nodeSlots}:undefined;
}
export function supportsLeafPresentation(root:unknown):boolean{return !!collectLeafBindings(root);}
/** The graph is not a validation or write authority. Publish no changed leaf
 * until the caller's existing whole-tree validator has accepted this frame.
 * Only for a stable, initially validated composition / RoomState lifetime. */
export function createLeafFrame(root:unknown,state:RoomState,validate:Validate,prepare?:PrepareLeafValidation):LeafFrame|undefined {
 if(!stableLeafDocument(root))return undefined;
 const layout=collectLeafBindings(root);if(!layout)return undefined;
 const {bindings,nodeSlots}=layout;
 let graph=createRoomExpressionGraph(state,bindings);if(!graph)return undefined;
 const nodes=Object.freeze([...nodeSlots.keys()]);
 const published=new Map<object,Values>();
 const order=new Map(nodes.map((node,i)=>[node,i]));
 const deferred=new Set<object>();
 let deferredAll=false;
 let wasValid=true;
 let validationPlan:LeafValidationPlan|undefined;
 function resolve(node:object,prop:string){const i=nodeSlots.get(node)?.get(prop);if(i===undefined)return undefined; const n=node as {type:string;bind:Record<string,{expression:unknown}>}; return presentationExpression(n.type,prop,n.bind[prop].expression,state.viewFor(node),graph!.at(i));}
 function project(node:object):Values {
  const values:Record<string,StateValue>=Object.create(null);
  for(const prop of nodeSlots.get(node)!.keys()){const r=resolve(node,prop);if(!r?.ok)throw Error('Unvalidated expression result');values[prop]=r.value;}
  return Object.freeze(values);
 }
 function same(a:Values|undefined,b:Values){return !!a&&Object.keys(b).every(k=>Object.is(a[k],b[k]));}
 try{if(prepare)validationPlan=prepare(resolve);else validate(resolve);for(const n of nodes)published.set(n,project(n));}catch{validationPlan?.dispose();graph.dispose();return undefined;}
 return Object.freeze({nodes,
  values(node:object){return published.get(node);},
  advance(check:Validate){
   if(!graph)throw Error('Disposed leaf frame');
   const batch=graph.flush();
   const dirty=new Set<object>();
   if(batch?.kind==='replace'){for(const n of nodes)dirty.add(n);}
   else if(batch?.kind==='patch'){for(const i of batch.slots)dirty.add(bindings[i].node);}
   // The proof belongs to exactly one validator/document lifetime. A different
   // callback permanently returns to the full validator, never reuses a proof.
   if(validationPlan&&check!==validate){validationPlan.dispose();validationPlan=undefined;}
   let valid:boolean;
   if(validationPlan)valid=validationPlan.advance(dirty,resolve);
   else {try{check(resolve);valid=true;}catch{valid=false;}}
   if(!valid){
    if(!deferredAll){
     if(dirty.size*2>nodes.length)deferredAll=true;
     else {for(const n of dirty)deferred.add(n);if(deferred.size*2>nodes.length)deferredAll=true;}
     if(deferredAll)deferred.clear();
    }
    wasValid=false;return {valid:false,changed:[]};
   }
   // A rejected frame never published. On recovery, compare the union of
   // changed leaves with the last published frame.
   if(!wasValid){
    // Preserve RS12 publication order without projecting untouched leaves.
    if(deferredAll){for(const n of nodes)dirty.add(n);}
    else {for(const n of [...deferred].sort((a,b)=>order.get(a)!-order.get(b)!))dirty.add(n);}
    deferred.clear();deferredAll=false;
   }
   const changes:{node:object;values:Values}[]=[];
   for(const n of dirty){const next=project(n);if(!same(published.get(n),next))changes.push({node:n,values:next});}
   // Two-phase publication: compute all proposed values before touching the cache.
   for(const c of changes)published.set(c.node,c.values);
   wasValid=true;return {valid:true,changed:changes.map(c=>c.node)};
  },
  dispose(){validationPlan?.dispose();validationPlan=undefined;graph?.dispose();graph=undefined;published.clear();nodeSlots.clear();order.clear();deferred.clear();bindings.length=0;}
 });
}
