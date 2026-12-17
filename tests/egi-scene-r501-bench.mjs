import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const root=resolve(process.argv[2]??process.cwd());const {solveScene}=await import(pathToFileURL(root+'/src/wanshi/genui/primitives/sceneSolve.ts').href);const {parseSceneRelations}=await import(pathToFileURL(root+'/src/wanshi/genui/primitives/sceneRelations.ts').href);const {parseSceneParams}=await import(pathToFileURL(root+'/src/wanshi/genui/primitives/sceneMath.ts').href);
const p=JSON.parse(readFileSync(root+'/tests/fixtures/egi-r4/multi-grid.json'));const params=parseSceneParams(p.params);const req=parseSceneRelations(p.relations,params.map(x=>x.name)).solves[0];const v=Object.fromEntries(params.map(x=>[x.name,x.value]));
for(let i=0;i<20;i++)solveScene(p,v,0,req);const times=[];let sum=0;for(let i=0;i<7;i++){const t=performance.now();for(let j=0;j<50;j++)sum+=solveScene(p,v,0,req).matched;times.push((performance.now()-t)/50);}console.log(root,'ms/solve',times.map(t=>t.toFixed(3)).join(','),'median',times.sort((a,b)=>a-b)[3].toFixed(3),'checksum',sum);
