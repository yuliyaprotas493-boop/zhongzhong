import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,dirname} from 'node:path';
import {sourceDigest} from '../scripts/egi-rust-proof.mjs';
import {inventory} from '../scripts/release-artifacts.mjs';
import {expectedStages,evidenceHashes,verifyReceipt} from '../release/acceptance.mjs';
const dir=mkdtempSync(join(tmpdir(),'egi-receipt-'));
try{
 const base=join(dir,'release-evidence');mkdirSync(base);
 const flags={preinstalled:false,egiRust:false,sgrPostcommitOnly:false};
 const stages=expectedStages(flags);
 assert.ok(stages.includes('gae-contract-regression'),'GAE gate must be bound to the release receipt');
 assert.ok(stages.includes('browser-egi-playback'),'real Chromium playback gate must be bound');
 const status=()=>['stage\tresult',...stages.map(n=>n+'\tPASS')].join('\n')+'\n';
 for(const name of ['inputs.json','pre-browser-inventory.json','app-binding.json',...stages.map(n=>n+'.log')])writeFileSync(join(base,name),'fixture');
 writeFileSync(join(base,'status.tsv'),status());const a=evidenceHashes(dir,flags);
 assert.equal(Object.keys(a).length,stages.length+4);
 writeFileSync(join(base,'browser-egi-scene.log'),'tampered');assert.notDeepEqual(evidenceHashes(dir,flags),a);
 writeFileSync(join(base,'status.tsv'),status().replace('gae-contract-regression\tPASS\n',''));assert.throws(()=>evidenceHashes(dir,flags),/stages/);
 writeFileSync(join(base,'status.tsv'),status().replace('browser-egi-scene\tPASS\n',''));assert.throws(()=>evidenceHashes(dir,flags),/stages/);
 writeFileSync(join(base,'status.tsv'),status().replace('browser-egi-playback\tPASS\n',''));assert.throws(()=>evidenceHashes(dir,flags),/stages/);
 writeFileSync(join(base,'status.tsv'),status()+'product-check\tPASS\n');assert.throws(()=>evidenceHashes(dir,flags),/stages/);
 assert.throws(()=>verifyReceipt(dir,{status:'AUTOMATED_PASS_ONLY',productionApproved:false,manual_release_required:true}),/current automated receipt/);
 assert.ok(expectedStages({...flags,egiRust:true}).includes('egi-build-once'));
 assert.ok(expectedStages({...flags,preinstalled:true}).includes('preinstalled-metadata'));
 // Synthetic fixture only: verify exact source and product bytes, never issue a real receipt.
 const put=(name,text='fixture')=>{const file=join(dir,name);mkdirSync(dirname(file),{recursive:true});writeFileSync(file,text);};
 for(const name of ['package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','standalone.py','server.mjs','release/verify-release.sh','release/acceptance.mjs','release/verify-binding.py','crates/egi-core/Cargo.toml','crates/egi-core/Cargo.lock','crates/egi-core/src/lib.rs','src/app.ts','tests/unit.mjs','scripts/build.mjs','dist/index.html','dist/version.json','Zhongzhong.html'])put(name);
 put('release-evidence/status.tsv',status());
 const receipt={schema:'egi-release-receipt-v2',status:'AUTOMATED_PASS_ONLY',productionApproved:false,manual_release_required:true,...flags,source:sourceDigest(dir),evidence:evidenceHashes(dir,flags),sha256:inventory(dir)};
 assert.deepEqual(verifyReceipt(dir,receipt),flags);
 put('dist/index.html','changed');assert.throws(()=>verifyReceipt(dir,receipt),/inventory mismatch/);put('dist/index.html');
 put('release/acceptance.mjs','changed');assert.throws(()=>verifyReceipt(dir,receipt),/another source tree/);put('release/acceptance.mjs');
 put('release/verify-binding.py','changed');assert.throws(()=>verifyReceipt(dir,receipt),/another source tree/);put('release/verify-binding.py');
 put('src/app.ts','changed');assert.throws(()=>verifyReceipt(dir,receipt),/another source tree/);put('src/app.ts');
 put('release-evidence/browser-egi-scene.log','changed again');assert.throws(()=>verifyReceipt(dir,receipt),/evidence changed/);
 console.log('PASS: old proof rejected, mandatory stages enforced, log/source/artifact mutation rejected, Rust and offline modes distinguished.');
}finally{rmSync(dir,{recursive:true,force:true});}
