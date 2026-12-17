// Test-only loader for the offline plain-object fixture suite. Does NOT model
// Vue proxies/reactivity; never use for application builds or browser claims.
import { resolve as base } from './s-series-resolve.mjs';
export async function resolve(specifier, context, nextResolve){
  if(specifier==='vue')return {url:'data:text/javascript,export const toRaw=x=>x;export const reactive=x=>x;',shortCircuit:true};
  return base(specifier,context,nextResolve);
}
