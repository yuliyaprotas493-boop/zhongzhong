// Only strips CSS imports in the real Vue custom-host test; no Vue or renderer substitution.
export async function resolve(specifier,context,nextResolve){
 if(specifier.endsWith('.css'))return {url:'data:text/javascript,export%20default%20undefined;',shortCircuit:true};
 return nextResolve(specifier,context);
}

// Node's ESM loader does not understand SFC files. Compile the actual Vue
// setup + template for the custom render host; never substitute a fake vnode.
import { parse, compileScript } from 'vue/compiler-sfc';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { stripTypeScriptTypes } from 'node:module';
export async function load(url, context, nextLoad) {
  if (!url.startsWith('file:') || !url.endsWith('.vue')) return nextLoad(url, context);
  const filename = fileURLToPath(url);
  const source = await readFile(filename, 'utf8');
  const { descriptor, errors } = parse(source, { filename });
  if (errors.length) throw errors[0];
  if (!descriptor.scriptSetup || !descriptor.template) throw Error('Expected setup + template: '+filename);
  const id = createHash('sha256').update(source).digest('hex').slice(0, 8);
  const code = compileScript(descriptor, { id, inlineTemplate: true }).content;
  return { format: 'module', source: stripTypeScriptTypes(code, { mode: 'transform' }), shortCircuit: true };
}
