// Real production TS, with a narrowly scoped Vue VNode adapter. No app build.
const fs=require('node:fs'),ts=require(process.env.VFR_TYPESCRIPT||'typescript');
const root=process.argv[2];
const names=['svgScope','surfaceTexture','materialPresets','materialView','inspectMedia','Inspect','shared','MediaDecl','mediaPlayer','sourceText'];
const modules={};
for(const name of names){const file=`${root}/src/wanshi/genui/primitives/${name}.ts`;if(!fs.existsSync(file))continue;const r=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS},reportDiagnostics:true});if(r.diagnostics.some(d=>d.category===ts.DiagnosticCategory.Error))throw Error(name+' TS syntax error');modules[name]=r.outputText;}
for(const name of ['presentation','measure','compositionLayout','sourcePresentation']) { const r=ts.transpileModule(fs.readFileSync(`${root}/src/wanshi/genui/art-policy/${name}.ts`,'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}});modules[name]=r.outputText; }
modules.labelNormalize=ts.transpileModule(fs.readFileSync(`${root}/src/wanshi/protocol/labelNormalize.ts`,"utf8"),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText;
console.log('window.vfrModules={};');for(const [k,v] of Object.entries(modules))console.log(`window.vfrModules[${JSON.stringify(k)}]=function(require,exports,module){${v}\n};`);
