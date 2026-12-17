import { prepareExpression, prepareSharedExpressionSet, type ExpressionResult, type ExpressionOutputBatch } from './index';
import { createExpressionOutputCursor } from './outputCursor';
import type { RoomState } from '../isolation/rooms';
import { isPlainRecord as record } from '../objects';

/** Explicit pull boundary for a single RoomState. Candidate only: no render,
 * guard, authorization, persistence or world write authority. Node and binding
 * ASTs belong to one immutable composition lifetime. Rebuild on replacement. */
export interface RoomExpressionGraph {
 readonly size:number;
 at(slot:number):ExpressionResult|undefined;
 snapshot():readonly ExpressionResult[];
 flush():ExpressionOutputBatch|undefined;
 dispose():void;
}
export function createRoomExpressionGraph(state:RoomState, bindings:readonly {node:object;prop:string}[]):RoomExpressionGraph|undefined {
 if(bindings.length>512)return undefined;
 const plans:{expression:unknown;keys:readonly string[]}[]=[];
 const refs:{node:object;key:string}[]=[];
 let instructions=0;
 for(const {node,prop} of bindings){
  if(!record(node)||state.viewFor(node).addr===''||!record(node.bind)||!Object.hasOwn(node.bind,prop))return undefined;
  const b=node.bind[prop];if(!record(b)||Object.keys(b).length!==1||!Object.hasOwn(b,'expression'))return undefined;
  const plan=prepareExpression(b.expression);if(!plan||(instructions+=plan.instructions)>65536)return undefined;
  plans.push({expression:b.expression,keys:plan.dependencies});
  for(const key of plan.dependencies)refs.push({node,key});
 }
 let observation:ReturnType<RoomState['observeReferences']>|undefined;
 let graph:ReturnType<typeof prepareSharedExpressionSet>=undefined;
 let cursor:ReturnType<typeof createExpressionOutputCursor>|undefined;
 try{
  observation=state.observeReferences(refs);
  let offset=0;
  const rewritten=plans.map(({expression,keys})=>{
   const map=new Map(keys.map(key=>[key,observation!.keys[offset++]]));
   // prepareExpression validated the shape and bounds before this copy.
   function visit(e:unknown):unknown{
    const v=e as Record<string,unknown>;
    if(Object.hasOwn(v,'ref'))return {ref:map.get(v.ref as string)};
    if(Object.hasOwn(v,'literal'))return {literal:v.literal};
    return {op:v.op,args:(v.args as unknown[]).map(visit)};
   }
   return visit(expression);
  });
  graph=prepareSharedExpressionSet(rewritten);if(!graph){observation.dispose();return undefined;}
  graph.update(observation.initial());cursor=createExpressionOutputCursor(graph.outputSnapshot());
 }catch{observation?.dispose();graph?.dispose();cursor?.dispose();return undefined;}
 // Do not retain input ASTs, refs or state in a disposed bridge.
 const size=bindings.length;
 function dispose(){observation?.dispose();graph?.dispose();cursor?.dispose();observation=undefined;graph=undefined;cursor=undefined;}
 function active(){if(!cursor||!graph||!observation)throw Error('Disposed room expression graph');return {cursor,graph,observation};}
 return Object.freeze({size,
  at(slot:number){return active().cursor.at(slot);},
  snapshot(){return active().cursor.snapshot();},
  flush(){const current=active();try{
   const patch=current.observation.drain();if(!patch)return undefined;
   const batch=current.graph.updateOutputs(current.cursor.revision(),patch);current.cursor.accept(batch);return batch;
  }catch(e){dispose();throw e;}},
  dispose
 });
}
