// Release evidence gate: no external requests, no fake dependency success, no fail-open exit code.
// Run in the project root after npm ci. Real vendor and real-browser verification remain independent mandatory gates.
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {join} from 'node:path';
const out=process.env.GAE_GATE_OUT||'release-evidence/gae13-gate';mkdirSync(out,{recursive:true});
const suiteOnly=process.argv.includes('--suite-only');
const exec=promisify(execFile);
const tasks=[];
const fixtureLoader=['--experimental-transform-types','--loader','./tests/egi-scene-node-loader.mjs'];
// Persist the complete plan before running anything. An interrupted run cannot
// reuse an earlier PASS report, and unfinished cases remain NOT_RUN/RUNNING.
function run(id,command,args,env={}){tasks.push({id,command,args,env});}
for(const [id,path] of [['wire-r706','tests/egi-scene-r706.mjs'],['wire-to-composition','tests/gae13/contract.mjs'],['replay-authority','tests/replay-authority.mjs'],['capability','tests/model-capability.mjs'],['stream-registry','tests/stream-registry.mjs'],['diagnostic-scope','tests/gae11/contract.mjs'],['visual-contract','tests/gae12/contract.mjs']])run(id,process.execPath,[...fixtureLoader,path]);
run('default-open-guards',process.execPath,[...fixtureLoader,'tests/egi-scene-r705.mjs'],{WANSHI_OPEN_OUTPUT:'1'});
run('report-case2-replay',process.execPath,[...fixtureLoader,'tests/gae14/contract.mjs']);
run('unknown-facts-current-events',process.execPath,[...fixtureLoader,'tests/gae17/contract.mjs']);
run('island-recovery-regression',process.execPath,[...fixtureLoader,'tests/egi-scene-omega02.mjs']);
run('guarded-structure-recovery',process.execPath,[...fixtureLoader,'tests/gae18/contract.mjs']);
run('node-prune-regression',process.execPath,[...fixtureLoader,'tests/genui-node-prune.mjs']);
run('open-output-regression',process.execPath,[...fixtureLoader,'tests/open-output-gates.mjs']);
run('numeric-and-delivery',process.execPath,[...fixtureLoader,'tests/gae16/contract.mjs']);
run('ordinary-prose-regression',process.execPath,[...fixtureLoader,'tests/turn_read.mjs']);
run('strict-guards',process.execPath,[...fixtureLoader,'tests/egi-scene-r705.mjs'],{WANSHI_OPEN_OUTPUT:'0'});
// This test invokes actual Engine; no mocked Vue loader is used. The resolver only handles extensionless TS imports.
run('contract-matrix',process.execPath,[...fixtureLoader,'tests/gae15/contract.mjs']);
run('rc2-creation-submit',process.execPath,[...fixtureLoader,'tests/rc2/creation-submit.mjs']);
run('rc2-opening',process.execPath,[...fixtureLoader,'tests/rc2/opening.mjs']);
run('rc3-creation-transition',process.execPath,[...fixtureLoader,'tests/rc3/creation-transition.mjs']);
run('rc4-provider-negotiation',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/provider-negotiation.mjs']);
run('rc4-input-authority',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/input-authority.mjs']);
for (const [key,test] of [['stream-morph','stream-settle-morph'],['stream-cost','rc4/stream-cost'],['text-leaf','text-leaf'],['history-backfill','forgive-fork-import']])
  run('rc4-'+key,process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/'+test+'.mjs']);
run('rc4-stream-host-differential',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/egi-rust-stream.mjs','--host-only']);
run('rc4-creation-authority',process.execPath,[...fixtureLoader,'tests/gae04/contract.mjs']);
run('rc4-read-only',process.execPath,[...fixtureLoader,'tests/rc4/read-only.mjs']);
run('rc3-remount',process.execPath,[...fixtureLoader,'tests/rc3/remount.mjs']);
run('rc3-real-vue-remount',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/egi-rs11-vue-renderer.mjs']);
run('personal-models',process.execPath,[...fixtureLoader,'tests/final-source/personal-models.mjs']);
run('registry-prompt-compile',process.execPath,[...fixtureLoader,'tests/registry-prompt-compile.mjs']);
run('fchart-preset-capability',process.execPath,[...fixtureLoader,'tests/fchart-preset-capability.mjs']);
run('actual-request-context',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/gae15/request-context.mjs']);
run('engine-mock-gateway',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/egi-wire-engine.mjs']);
run('request-conflicts',process.execPath,['--experimental-transform-types','--loader','./tests/s-series-resolve.mjs','tests/prompt-conflicts.mjs']);
// The formal release driver builds separately (including standalone artifacts).
// Suite-only is a test-stage result, never an entire local gate or release pass.
if(!suiteOnly)run('production-build','npm',['run','build']);
const rows=tasks.map(t=>({id:t.id,status:'NOT_RUN',exitCode:null,
 evidence:t.args.includes('./tests/egi-scene-node-loader.mjs')?'MOCK_VUE_SOURCE':t.id==='production-build'?'BUILD':'REAL_DEPENDENCIES'}));
function checkpoint(){
 const complete=rows.every(r=>!['NOT_RUN','RUNNING'].includes(r.status));
 const suitePassed=complete&&rows.every(r=>r.status==='PASS');
 const report={scope:suiteOnly?'SUITE_ONLY':'LOCAL_GATE',complete,suitePassed,localGatePassed:!suiteOnly&&suitePassed,productionApproved:false,externalModels:'NOT_RUN',realBrowser:'NOT_RUN',rustRoute:'NOT_RUN',rows};
 writeFileSync(join(out,'report.json.tmp'),JSON.stringify(report,null,2)+'\n');
 renameSync(join(out,'report.json.tmp'),join(out,'report.json'));return report;
}
checkpoint();
let cursor=0;
async function worker(){
 while(cursor<tasks.length){
  const i=cursor++,t=tasks[i],row=rows[i];row.status='RUNNING';checkpoint();
  const started=Date.now();let result,error;
  try{result=await exec(t.command,t.args,{encoding:'utf8',env:{...process.env,...t.env},timeout:180000,maxBuffer:8*1024*1024});}
  catch(e){error=e;result=e;}
  const text=(result.stdout??'')+(result.stderr??'')+(error?'\n'+String(error):'');
  writeFileSync(join(out,t.id+'.log'),text);
  const missing=/Cannot find (package|module) ['"](?:[^'"\n]*\/node_modules\/)?(?:vue(?:-tsc)?|zod|vite|typescript|@vue\/[^'"]+)(?:['"/])|(?:vue-tsc|vite): (?:not found|command not found)/.test(text);
  row.exitCode=error?(typeof error.code==='number'?error.code:null):0;
  row.status=!error?'PASS':error.killed&&error.signal==='SIGTERM'?'BLOCKED_TIMEOUT':missing?'BLOCKED_DEPENDENCY':'FAIL';
  row.durationMs=Date.now()-started;checkpoint();console.log(t.id,row.status,row.evidence);
 }
}
// Independent test processes; bounded concurrency prevents the former serial
// gate from consuming the entire verification window before integration starts.
await Promise.all(Array.from({length:3},worker));
const final=checkpoint();console.log(JSON.stringify(final));
process.exitCode=final.suitePassed?0:1;
