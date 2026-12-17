// Source-only harness: not a Vue integration test. It executes actual primitive
// render/event code using a minimal DOM adapter in a real browser.
const fs = require('node:fs');
const ts = require(process.env.VFR_TYPESCRIPT || 'typescript');
const root = process.argv[2];
const files = ['src/wanshi/genui/art-policy/measure.ts','src/wanshi/genui/art-policy/presentation.ts','src/wanshi/genui/primitives/shared.ts'];
let result = '';
for (const file of files) {
  const source = fs.readFileSync(`${root}/${file}`, 'utf8');
  const out = ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
  const errors=(out.diagnostics||[]).filter(d=>d.category===ts.DiagnosticCategory.Error);
  if(errors.length) throw new Error(ts.formatDiagnosticsWithColorAndContext(errors,{getCanonicalFileName:x=>x,getCurrentDirectory:()=>root,getNewLine:()=> '\n'}));
  // Each script has its own closure; only the two pure measurement helpers and
  // shared.render are exposed. Unrelated module imports are never executed.
  const js = out.outputText.replace(/^import .*;\s*$/gm,'').replace(/^export /gm,'');
  const expose = file.endsWith('measure.ts')?'window.measureCopy=measureCopy;':file.endsWith('presentation.ts')?'window.optionMeasure=optionMeasure;':'window.renderPrimitive=render;';
  result += `\n(()=>{${js}\n${expose}})();\n`;
}
process.stdout.write(result);
