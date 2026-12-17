// Local release provenance, not a signature or a substitute for human acceptance.
import {readFileSync,writeFileSync,lstatSync,mkdtempSync,renameSync,rmSync,copyFileSync,mkdirSync,existsSync,realpathSync} from 'node:fs';
import {resolve,dirname,basename,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {deepStrictEqual as same,ok} from 'node:assert/strict';
import {sha256,sourceDigest} from '../scripts/egi-rust-proof.mjs';
import {inventory,verifyInventory} from '../scripts/release-artifacts.mjs';
const schema='egi-release-receipt-v2';
export function expectedStages({preinstalled,egiRust}) {
 return ['environment','python-deps','free-ports','release-inputs',preinstalled?'preinstalled-metadata':'install',...(egiRust?['egi-build-once']:[]),'egi-scene-regression','gae-contract-regression','release-receipt-regression','typecheck','egi-wire-engine','build','standalone-build','standalone-inline','artifact-check','product-snapshot','app-binding','s01_snapshot_records','s01_turn_atomic','s01_scoped_record','s01_life_request','s01_life_request_cost','r09_k3_stream','incremental','s02_ingress_config','r10_cold_replay','boundaries','proxy-local','dev-ready','s01_native_idb','s01_snapshot_native','s01_turn_native','r11_native_last_slot','static-ready',...['creation_v164','recovery_tap','resume_p0','flow','volume','stream','presentation','components','messages','rc4-read-only','egi-scene','egi-playback'].map(x=>'browser-'+x),'product-check'];
}
const receiptPath='release-evidence/AUTOMATED_PASS.json';
const read=(root,p)=>{const f=resolve(root,p);ok(lstatSync(f).isFile()&&!lstatSync(f).isSymbolicLink(),'Not a regular evidence file: '+p);return readFileSync(f);};
const json=(root,p)=>JSON.parse(read(root,p));
export function evidenceHashes(root,flags){
 const names=expectedStages(flags);
 same(read(root,'release-evidence/status.tsv').toString().trimEnd().split('\n'),['stage\tresult',...names.map(n=>n+'\tPASS')],'Missing, duplicate, failed or out-of-order release stages');
 const files=['inputs.json','pre-browser-inventory.json','app-binding.json','status.tsv',...names.map(n=>n+'.log')];
 return Object.fromEntries(files.map(p=>[p,sha256(read(root,'release-evidence/'+p))]));
}
function flagsFrom(r){
 for(const k of ['preinstalled','egiRust','sgrPostcommitOnly'])ok(typeof r[k]==='boolean','Missing release flag: '+k);
 return {preinstalled:r.preinstalled,egiRust:r.egiRust,sgrPostcommitOnly:r.sgrPostcommitOnly};
}
function verifyBinding(root,flags){
 const r=spawnSync(process.execPath,['release/product-link.mjs','verify'],{cwd:root,env:{...process.env,VITE_EGI_RUST:flags.egiRust?'1':'0',VITE_SGR_AUDIT:flags.sgrPostcommitOnly?'1':'0'},stdio:'inherit',timeout:60000});
 if(r.error)throw r.error;ok(r.status===0,'Product binding failed');
}
export function verifyReceipt(root,r){
 ok(r.schema===schema&&r.status==='AUTOMATED_PASS_ONLY'&&r.productionApproved===false&&r.manual_release_required===true,'Missing current automated receipt; run verify:release');
 const flags=flagsFrom(r);
 same(r.source,sourceDigest(root),'Receipt belongs to another source tree');
 same(r.evidence,evidenceHashes(root,flags),'Release evidence changed');
 verifyInventory(root,r.sha256);
 return flags;
}
function issue(root){
 const flags={preinstalled:process.env.ZZ_PREINSTALLED==='1',egiRust:process.env.VITE_EGI_RUST==='1',sgrPostcommitOnly:process.env.VITE_SGR_AUDIT==='1'};
 verifyBinding(root,flags);
 const r={schema,status:'AUTOMATED_PASS_ONLY',manual_release_required:true,productionApproved:false,...flags,source:sourceDigest(root),evidence:evidenceHashes(root,flags),at:new Date().toISOString(),sha256:inventory(root)};
 const temp=resolve(root,receiptPath+'.tmp');writeFileSync(temp,JSON.stringify(r,null,2)+'\n');renameSync(temp,resolve(root,receiptPath));
}
function stage(root,output){
 ok(!existsSync(resolve(root,'release-evidence/.verify-lock')),'Verification in progress or interrupted');
 const r=json(root,receiptPath),flags=verifyReceipt(root,r);verifyBinding(root,flags);
 const requested=resolve(output),dest=join(realpathSync(dirname(requested)),basename(requested)),rel=relative(realpathSync(root),dest);ok(rel==='..'||rel.startsWith('../')||isAbsolute(rel),'Staging destination must be outside the source tree');
 ok(!existsSync(dest),'Staging destination already exists');
 const temp=mkdtempSync(join(dirname(dest),'.egi-stage-'));
 try{
  for(const [path,hash] of Object.entries(r.sha256)){
   const bytes=read(root,path);same(sha256(bytes),hash,'Artifact changed while staging: '+path);
   const target=join(temp,path);mkdirSync(dirname(target),{recursive:true});writeFileSync(target,bytes,{flag:'wx'});
  }
  verifyInventory(temp,r.sha256);
  verifyReceipt(root,r);verifyBinding(root,flags);
  writeFileSync(join(temp,'REVIEW-ONLY.json'),JSON.stringify({status:'AUTOMATED_PASS_ONLY',productionApproved:false,receiptSha256:sha256(read(root,receiptPath)),manualReview:'Required: real model, mobile, long save, backup/restore. Do not publish before manual approval.'},null,2)+'\n');
  copyFileSync(resolve(root,receiptPath),join(temp,'AUTOMATED_PASS.json'));
  ok(!existsSync(dest),'Staging destination already exists');renameSync(temp,dest);
 }catch(e){rmSync(temp,{recursive:true,force:true});throw e;}
 console.log('Verified review staging created:',dest,'; no deployment or production approval.');
}
if(process.argv[1]&&resolve(process.argv[1])===resolve(fileURLToPath(import.meta.url))){
 const root=process.cwd(),command=process.argv[2];
 if(command==='issue'&&process.argv.length===3)issue(root);
 else if(command==='stage'&&process.argv.length===4)stage(root,process.argv[3]);
 else throw Error('Usage: node release/acceptance.mjs issue | stage <new-directory-outside-source>');
}
