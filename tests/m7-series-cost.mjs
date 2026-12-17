import {traceCoords,traceBudget} from '../src/wanshi/genui/primitives/sceneTrace.ts';
import {evalSceneExpr} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {performance} from 'node:perf_hooks';
import assert from 'node:assert/strict';
function orig(parts,vars){
 const coords=[],s={...vars},budget={remaining:256,strict:true},count=Number(parts[1]);
 for(let j=0;j<count;j++){s.u=j/(count-1);budget.remaining=256;const x=evalSceneExpr(parts[2],s,0,budget);budget.remaining=256;const y=evalSceneExpr(parts[3],s,0,budget);coords.push(x,y);}
 return coords
}
// Keep both series on equal inputs and alternate order. Never infer full browser FPS.
for (const s of ['trace,80,mul(100;$u),add(5;mul(2;$i);mul(3;sin(add(mul(360;$u);mul(7;$i);mul(35;$scene_time))))),p0','trace,128,$u*100,$i*3+3*sin($u*720+$i*3),p0','trace,128,mul(100;$u),mul(50;noise($i;add(mul(5;$u);$scene_time))),p0']){
 const p=s.split(','), a=[],b=[];
 for(let j=0;j<45;j++){
 let old,now;
 for(let k=0;k<2;k++){
 const fast=(j+k)%2, frame=traceBudget(), before=performance.now(), out=[];
 for(let i=0;i<32;i++)out.push((fast?traceCoords:orig)(p,{i,scene_time:j/15},frame));
 const d=performance.now()-before;if(fast)now=out;else old=out;
 if(j>=5)(fast?b:a).push(d);
 }
 assert.deepEqual(now,old)
 }
 a.sort((a,b)=>a-b);b.sort((a,b)=>a-b);console.log(JSON.stringify({trace:s,frameCurves:32,measuredPairs:a.length,includesRasterization:false,reference:{medianMs:a[19],p95Ms:a[37]},series:{medianMs:b[19],p95Ms:b[37]}}));
}
