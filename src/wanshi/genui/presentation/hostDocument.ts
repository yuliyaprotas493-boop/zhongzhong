import { isPlainRecord as record } from '../objects';
import { supportsLeafPresentation } from './leafFrame';
/** The message host calls only after normalizing, resolving host data and
 * passing normal admission. Never freeze or mutate the wire/receipt object.
 * Fail closed to the unchanged legacy renderer for unsupported shapes.
 * The renderer still indexes and validates the returned snapshot itself. */
export function preparePresentationDocument<T>(value:T):T|undefined {
 const seen=new Set<object>();let cells=0,chars=0;
 function copy(v:unknown,depth:number):unknown {
  if(++cells>32768||depth>64)throw Error('snapshot limit');
  if(typeof v==='string'){chars+=v.length;if(chars>2_000_000)throw Error('snapshot limit');return v;}
  if(v===null||v===undefined||typeof v==='number'||typeof v==='boolean')return v;
  if(typeof v!=='object'||seen.has(v))throw Error('non-tree snapshot');
  seen.add(v);
  const array=Array.isArray(v);
  if(array?Object.getPrototypeOf(v)!==Array.prototype:!record(v))throw Error('snapshot prototype');
  const out=array?[]:Object.create(Object.getPrototypeOf(v));
  const keys=Reflect.ownKeys(v);
  if(array&&keys.length!==v.length+1)throw Error('sparse or extended array');
  for(const k of keys){
   if(array&&k==='length')continue;
   if(typeof k!=='string'||(array&&k!==String(out.length)))throw Error('snapshot key');
   const d=Object.getOwnPropertyDescriptor(v,k);
   if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw Error('snapshot descriptor');
   Object.defineProperty(out,k,{value:copy(d.value,depth+1),enumerable:true,writable:false,configurable:false});
  }
  return Object.freeze(out);
 }
 try {const snapshot=copy(value,0);return record(snapshot)&&supportsLeafPresentation(snapshot.root)?snapshot as T:undefined;}
 catch{return undefined;}
}
