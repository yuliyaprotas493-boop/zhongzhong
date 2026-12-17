// Test-only bundle: actual production TS with Vue ref stub (not Vue integration).
const fs=require('node:fs');const ts=require(process.env.VFR_TYPESCRIPT||'typescript');
const root=process.argv[2];
function compile(path){const o=ts.transpileModule(fs.readFileSync(root+'/'+path,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});if(o.diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error))throw Error('TS syntax diagnostic');return o.outputText.replace(/^import .*;?\s*$/gm,'').replace(/^export /gm,'')}
const pa=compile('src/wanshi/core/experiment/perception.ts'),motion=compile('src/wanshi/ui/motion.ts');
process.stdout.write(`(()=>{const ref=value=>({value});${pa}\n${motion}\nwindow.mountTestMotion=mountMotion;})()`);
