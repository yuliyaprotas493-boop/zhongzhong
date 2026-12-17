import type { StateValue } from '../schema/composition';

/** Read-only, coalescing invalidation cursor. Coordinates are resolved by the
 * owning RoomState, never by the expression graph. No callback is invoked on
 * mutation. Consumers pull only after a synchronous state operation returns. */
export interface FieldObservation {
 readonly keys: readonly string[];
 initial(): Record<string, StateValue>;
 drain(): Record<string, StateValue> | undefined;
 dispose(): void;
}
export interface FieldCoordinate { readonly addr:string; readonly key:string }
type Entry = FieldCoordinate & { readonly token:string };
type Dirty = Set<Entry>;
type Read = (addr:string,key:string)=>StateValue|undefined;
const token = ({addr,key}:FieldCoordinate) => JSON.stringify([addr,key]);
// Separate cursor closure: disposing drops its authority read function and
// registration callback, not just the dirty data. Retained keys are strings.
function cursor(keys:readonly string[], entries:Entry[], dirty:Dirty, read:Read, unregister:()=>void):FieldObservation {
 let pull:Read|undefined=read, release:(()=>void)|undefined=unregister, started=false;
 function values(fields:Iterable<Entry>){
  if(!pull)throw Error('Disposed field observation');
  const out:Record<string,StateValue>=Object.create(null);
  for(const c of fields){const v=pull(c.addr,c.key);if(v===undefined)throw Error('Observed field disappeared');out[c.token]=v;}
  return out;
 }
 return Object.freeze({keys,
  initial(){if(!pull||started)throw Error('Field observation unavailable');const v=values(entries);dirty.clear();started=true;return v;},
  drain(){if(!pull||!started)throw Error('Field observation unavailable');if(!dirty.size)return undefined;const v=values(dirty);dirty.clear();return v;},
  dispose(){if(!pull)return;release?.();release=undefined;pull=undefined;entries.length=0;dirty.clear();}
 });
}
export function createFieldObservations(read:Read) {
 // Per-owner reverse index; only watched fields have entries. No mutation log.
 const watched = new Map<string,Map<string,Map<Dirty,Entry>>>();
 function observe(coords:readonly FieldCoordinate[]):FieldObservation {
  const keys=Object.freeze(coords.map(token));
  const unique=new Map<string,Entry>();
  coords.forEach((c,i)=>{if(!unique.has(keys[i]))unique.set(keys[i],{addr:c.addr,key:c.key,token:keys[i]});});
  const dirty:Dirty=new Set(),entries=[...unique.values()];
  for(const c of entries){
   let room=watched.get(c.addr);if(!room)watched.set(c.addr,room=new Map());
   let field=room.get(c.key);if(!field)room.set(c.key,field=new Map());
   field.set(dirty,c);
  }
  return cursor(keys,entries,dirty,read,()=>{
   for(const c of entries){const room=watched.get(c.addr)!;const field=room.get(c.key)!;field.delete(dirty);
    if(!field.size)room.delete(c.key);if(!room.size)watched.delete(c.addr);
   }
  });
 }
 return {observe,touch(addr:string,key:string){const field=watched.get(addr)?.get(key);if(field)for(const [dirty,c] of field)dirty.add(c);}};
}
