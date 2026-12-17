// Explicit release gate for the dependency-free Scene regressions.
// This is NOT a Vue or native WASM acceptance test. Each case is isolated.
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
// Explicit manifest: deleting/renaming a required test must fail closed.
const names=[
 'r4','r4-render','r402','r403','r404','r405','r406','r407','r407-controls','r408',
 'r501','r502','r503','r504','r505','r601','r602','r603','r604','r605','r701','r702','r703','r704','r705','r706','omega01','omega02','omega03','omega04','omega05','omega06','omega07','omega08','omega09',
].map(id=>`egi-scene-${id}.mjs`);
const env={...process.env};
for(const k of ['NODE_OPTIONS','EGI_RUST_CANDIDATE','EGI_RS10_TEST_DOUBLE'])delete env[k];
for(const name of names){
 console.log(`== ${name} (isolated logic / mock Vue) ==`);
 const result=spawnSync(process.execPath,['--experimental-transform-types','--loader',['egi-scene-r703.mjs','egi-scene-r704.mjs','egi-scene-r705.mjs','egi-scene-omega01.mjs','egi-scene-omega02.mjs','egi-scene-omega03.mjs','egi-scene-omega04.mjs','egi-scene-omega05.mjs','egi-scene-omega06.mjs','egi-scene-omega08.mjs','egi-scene-omega09.mjs'].includes(name)?'./tests/egi-wire-node-loader.mjs':'./tests/egi-scene-node-loader.mjs',`tests/${name}`],{cwd:root,env,stdio:'inherit',timeout:120000});
 if(result.error)throw result.error;
 if(result.status!==0)throw Error(`${name}: ${result.status ?? result.signal}`);
}
console.log(`PASS ${names.length} Scene regression groups; real browser and WASM gates separate.`);
