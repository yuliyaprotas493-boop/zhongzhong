// Runs original PA R10 tests against both the source reference and production TS port.
// node tests/vfr02/reference-pa.mjs /path/to/PA-R10-runtime
import {readFileSync,writeFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';import {join,resolve} from 'node:path';import {createRequire} from 'node:module';import {spawnSync} from 'node:child_process';
const require=createRequire(import.meta.url),ts=require(process.env.VFR_TYPESCRIPT||'typescript');
const ref=resolve(process.argv[2]),root=new URL('../../',import.meta.url).pathname;
const src=readFileSync(join(root,'src/wanshi/core/experiment/perception.ts'),'utf8');
const out=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});
if(out.diagnostics?.some(d=>d.category===ts.DiagnosticCategory.Error))throw Error('TS syntax diagnostic');
const dir=mkdtempSync(join(tmpdir(),'vfr02-pa-'));
try{
  for(const [name,code] of [['reference',readFileSync(join(ref,'perception.mjs'),'utf8')],['production',out.outputText]]){
    writeFileSync(join(dir,'perception.mjs'),code);writeFileSync(join(dir,'test.mjs'),readFileSync(join(ref,'test.mjs')));
    console.log('--- '+name+' ---');const r=spawnSync(process.execPath,['--test',join(dir,'test.mjs')],{stdio:'inherit'});if(r.status!==0)process.exitCode=1;
  }
}finally{rmSync(dir,{recursive:true,force:true})}
