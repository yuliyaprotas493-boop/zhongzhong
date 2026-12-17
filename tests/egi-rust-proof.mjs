// Build-metadata unit tests only. The empty WebAssembly header is a fixture,
// never a candidate for the actual Rust gates or a production binary.
import assert from 'node:assert/strict';
import { mkdtempSync,mkdirSync,writeFileSync,rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve,dirname } from 'node:path';
import { generatedPath,buildLockPath,sourceDigest,verifiedModule,verifiedBinary,unbuilt } from '../scripts/egi-rust-proof.mjs';
const root=mkdtempSync(resolve(tmpdir(),'egi-proof-test-'));
let checks=0;const check=(name,fn)=>{fn();checks++;console.log('PASS',name)};
const put=(p,s)=>{const f=resolve(root,p);mkdirSync(dirname(f),{recursive:true});writeFileSync(f,s)};
try{
 for(const p of ['package.json','package-lock.json','tsconfig.json','vite.config.ts','index.html','standalone.py','server.mjs','.github/workflows/egi-rust-candidate.yml','release/verify-release.sh','release/acceptance.mjs','crates/egi-core/Cargo.toml','crates/egi-core/Cargo.lock','crates/egi-core/src/lib.rs','src/app.ts','tests/test.mjs','scripts/build.mjs'])put(p,p);
 const b=Buffer.from([0,97,115,109,1,0,0,0]);
 put(generatedPath,unbuilt);const d=sourceDigest(root);
 check('unbuilt denied',()=>assert.throws(()=>verifiedBinary(root),/no verified build/));
 put(generatedPath,verifiedModule(b,d));
 check('synthetic metadata roundtrip',()=>assert.deepEqual(verifiedBinary(root),b));
 mkdirSync(resolve(root,buildLockPath));check('active or interrupted build denied',()=>assert.throws(()=>verifiedBinary(root),/in progress/));rmSync(resolve(root,buildLockPath),{recursive:true});
 check('generated output not self-hashed',()=>assert.equal(sourceDigest(root),d));
 put('src/app.ts','modified');check('source mutation denied',()=>assert.throws(()=>verifiedBinary(root),/stale/));put('src/app.ts','src/app.ts');
 put('tests/test.mjs','modified');check('test mutation denied',()=>assert.throws(()=>verifiedBinary(root),/stale/));put('tests/test.mjs','tests/test.mjs');
 for(const name of ['index.html','standalone.py','server.mjs','.github/workflows/egi-rust-candidate.yml','release/acceptance.mjs']){put(name,'modified');check(name+' mutation denied',()=>assert.throws(()=>verifiedBinary(root),/stale/));put(name,name);}
 put('src/new.ts','new');check('new file invalidates proof',()=>assert.throws(()=>verifiedBinary(root),/stale/));rmSync(resolve(root,'src/new.ts'));
 put(generatedPath,verifiedModule(b,d).replace(b.toString('base64'),'AGFzbQEAAAAB'));check('binary mutation denied',()=>assert.throws(()=>verifiedBinary(root),/binary proof mismatch/));
 put(generatedPath,verifiedModule(Buffer.from('not wasm'),d));check('invalid wasm denied',()=>assert.throws(()=>verifiedBinary(root),/binary proof mismatch/));
 put(generatedPath,unbuilt);check('invalidated build cannot load',()=>assert.throws(()=>verifiedBinary(root),/no verified build/));
}finally{rmSync(root,{recursive:true,force:true})}
console.log(JSON.stringify({mode:'METADATA_FIXTURE_ONLY',checks}));
