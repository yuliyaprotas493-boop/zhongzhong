import type { ExpressionOutputBatch, ExpressionOutputSnapshot, ExpressionResult } from './index';

/** Offline read-only consumer of graph-owned batches. Source identity and
 * revision detect switching graphs, replay and gaps; they are NOT permissions.
 * Never pass untrusted wire data here. This cursor owns no state or graph. */
export interface ExpressionOutputCursor {
 readonly size: number;
 revision(): number;
 at(slot: number): ExpressionResult | undefined;
 snapshot(): readonly ExpressionResult[];
 accept(batch: ExpressionOutputBatch): void;
 dispose(): void;
}
export function createExpressionOutputCursor(initial: ExpressionOutputSnapshot): ExpressionOutputCursor {
 const source=initial.source;
 let revision=initial.revision, disposed=false;
 const values=initial.results.slice();
 const size=values.length;
 function alive(){if(disposed)throw Error('Disposed expression output cursor');}
 return Object.freeze({size,revision:()=>revision,
  at(slot:number){alive();return Number.isSafeInteger(slot)&&slot>=0&&slot<size?values[slot]:undefined;},
  snapshot(){alive();return Object.freeze(values.slice());},
  accept(batch:ExpressionOutputBatch){
   alive();
   if(batch.source!==source||batch.from!==revision||batch.to!==revision+1||!Number.isSafeInteger(batch.to))throw Error('Expression output sequence mismatch');
   if(batch.kind==='replace'){
    if(batch.results.length!==size)throw Error('Expression output size mismatch');
    for(let i=0;i<size;i++)values[i]=batch.results[i];
   }else if(batch.kind==='patch'){
    const slots=batch.slots,results=batch.results;
    if(slots.length!==results.length||slots.length!==batch.outputChanges||slots.length>size)throw Error('Expression output patch size mismatch');
    // Validate all coordinates before writing any. Unique slots are an
    // emitter invariant, not an authentication mechanism for arbitrary data.
    for(let i=0;i<slots.length;i++){const slot=slots[i];if(!Number.isSafeInteger(slot)||slot<0||slot>=size)throw Error('Expression output slot out of range');}
    for(let i=0;i<slots.length;i++)values[slots[i]]=results[i];
   }else throw Error('Unknown expression output batch');
   revision=batch.to;
  },
  dispose(){if(!disposed){disposed=true;values.length=0;}}
 });
}
