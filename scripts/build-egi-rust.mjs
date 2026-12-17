import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, mkdtempSync } from 'node:fs';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { sourceDigest, sha256, verifiedModule, generatedPath, buildLockPath, unbuilt } from './egi-rust-proof.mjs';
const manifest = resolve('crates/egi-core/Cargo.toml');
const target = resolve('crates/egi-core/target');
const out = resolve(generatedPath);
const lock=resolve(buildLockPath);
// Fail closed on concurrent or interrupted build. A stale lock may be removed
// manually only after confirming that no build process remains.
mkdirSync(lock);
let temp;
function run(command,args,env=process.env){const r=spawnSync(command,args,{stdio:'inherit',env});if(r.error)throw r.error;if(r.status!==0)throw Error(`${command} failed: ${r.status}`);}
try {
  // Invalidate stale generated binary BEFORE attempting compilation.
  writeFileSync(out,unbuilt);
  const digest=sourceDigest();
  run('cargo',['test','--locked','--offline','--manifest-path',manifest,'--target-dir',target]);
  run('cargo',['build','--locked','--offline','--release','--target','wasm32-unknown-unknown','--manifest-path',manifest,'--target-dir',target]);
  const binary=readFileSync(resolve(target,'wasm32-unknown-unknown/release/egi_core.wasm'));
  const {instance}=await WebAssembly.instantiate(binary,{});
  if(instance.exports.egi_abi_version?.()!==2)throw Error('compiled EGI ABI mismatch');
  temp=mkdtempSync(resolve(tmpdir(),'egi-rust-candidate-'));
  const candidate=resolve(temp,'egi_core.wasm');
  writeFileSync(candidate,binary,{flag:'wx',mode:0o400});
  const env={...process.env,EGI_RUST_CANDIDATE:candidate};
  delete env.EGI_RS10_TEST_DOUBLE; delete env.NODE_OPTIONS;
  const args=['--experimental-transform-types','--experimental-loader','./tests/s-series-resolve.mjs'];
  for(const name of ['egi-rs05-expression','egi-rs06-prepared','egi-rs07-shared','egi-rs08-tape','egi-rs08-delta','egi-rust-wasm','egi-rust-stream']) run(process.execPath,[...args,`tests/${name}.mjs`],env);
  run(process.execPath,[...args,'tests/egi-rs09-output.mjs','--verify-only'],env);
  run(process.execPath,[...args,'tests/egi-rs10-room-graph.mjs','--verify-only'],env);
  run(process.execPath,[...args,'tests/egi-rs11-leaf-frame.mjs'],env);
  run(process.execPath,[...args,'tests/egi-rs12-validation.mjs'],env);
  run(process.execPath,[...args,'tests/egi-rs13-presentation.mjs'],env);
  run(process.execPath,[...args,'tests/egi-scene-r503.mjs','--native'],env);
  run(process.execPath,[...args,'--experimental-loader','./tests/egi-rs11-css-loader.mjs','tests/egi-rs11-vue-renderer.mjs'],env);
  if(sourceDigest()!==digest || sha256(readFileSync(candidate))!==sha256(binary))throw Error('EGI build inputs changed during verification');
  // Publish exactly once, only after native tests and real WASM gates pass.
  writeFileSync(out+'.tmp',verifiedModule(binary,digest));
  renameSync(out+'.tmp',out);
  console.log(`Verified Rust WASM ${binary.length} bytes SHA-256 ${sha256(binary)}; source ${digest}`);
} catch(error) {
  writeFileSync(out,unbuilt);
  rmSync(out+'.tmp',{force:true});
  throw error;
} finally {
  if(temp)rmSync(temp,{recursive:true,force:true});
  rmSync(lock,{recursive:true,force:true});
}
