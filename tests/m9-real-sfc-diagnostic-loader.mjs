// Run the actual production recovery ErrorBoundary in this isolated node gate.
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { compileScript, parse } from '@vue/compiler-sfc';

const target = /\/MessagePartBoundary\.vue$/;
export function resolve(specifier, context, nextResolve){
 if(!target.test(specifier))return nextResolve(specifier,context);
 return {url:new URL(specifier,context.parentURL).href,shortCircuit:true};
}
export async function load(url, context, nextLoad){
 if(!target.test(url))return nextLoad(url,context);
 const filename=fileURLToPath(url), source=await readFile(filename,'utf8');
 const {descriptor,errors}=parse(source,{filename});
 if(errors.length)throw new Error(errors.map(String).join('; '));
 const ts=compileScript(descriptor,{id:'m9-real-message-boundary',inlineTemplate:true}).content;
 return {format:'module',shortCircuit:true,source:stripTypeScriptTypes(ts,{mode:'transform'})};
}
