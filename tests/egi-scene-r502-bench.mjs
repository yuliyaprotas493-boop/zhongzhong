import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {readFileSync} from 'node:fs';
const root=resolve(process.argv[2]??process.cwd());
const load=name=>import(pathToFileURL(root+'/src/wanshi/genui/primitives/'+name+'.ts').href);
const {solveScene}=await load('sceneSolve'),{prepareSceneRelations,sceneRelationFrame}=await load('sceneRelations');
let session;try{const {SceneIncremental}=await load('sceneIncremental');session=new SceneIncremental();}catch(e){if(e.code!=='ERR_MODULE_NOT_FOUND')throw e;}
const p=JSON.parse(readFileSync(root+'/tests/fixtures/egi-r4/multi-grid.json'));
// Six distinct stable costly formulas, two changing variables; 216 combinations
// still fit the old logical work budget. Not a typical-scene claim.
p.relations.push(...Array.from({length:6},(_,i)=>`let stable${i}=add($input1;${Array(48).fill(String(i+1)).join(';')})`));
p.readouts.push('稳定成本|$stable0');
const prepared=prepareSceneRelations(p),request=prepared.plan.solves[0],input={solar:3,battery:2,grid:3};
function bench(label,n,fn){for(let i=0;i<20;i++)fn(i);let checksum=0;const samples=[];for(let batch=0;batch<7;batch++){const t=performance.now();for(let i=0;i<n;i++)checksum+=fn(i);samples.push((performance.now()-t)/n);}const median=samples.sort((a,b)=>a-b)[3];console.log(label,median.toFixed(4),'ms/op', 'checksum',checksum);}
bench('heavy solve',30,()=>{const r=solveScene(p,input,0,request);return r.matched+r.tested+r.candidates[0].score;});
bench('heavy relation frame',1000,i=>sceneRelationFrame(p,{...input,solar:i%6},i/100,prepared,session).vars.stable0);
if(session)console.log('session',session.stats());
