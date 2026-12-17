import assert from 'node:assert/strict';
import {SCENE_LIMITS as L} from '../src/wanshi/genui/schema/scene.ts';
import {traceCoords, traceBudget} from '../src/wanshi/genui/primitives/sceneTrace.ts';
import {evalSceneExpr, prepareTraceAxis} from '../src/wanshi/genui/primitives/sceneMath.ts';
import {sceneExpressionToString} from '../src/wanshi/genui/primitives/sceneAuthoring.ts';
import {renderScene,sceneObjectToString} from '../src/wanshi/genui/primitives/sceneView.ts';
import {scenePaintBounds} from '../src/wanshi/genui/primitives/sceneViewport.ts';

const nodes=(v,type)=>Array.isArray(v)?v.flatMap(t=>nodes(t,type)):v&&typeof v==='object'?[...(v.type===type?[v.props]:[]),...nodes(v.children,type)]:[];
const picture=(objects,time=0,props={})=>renderScene({label:'局部图例',objects,...props},{time});
const ink=v=>nodes(v,'polyline').map(n=>n.points);
const line=(n,x='$u',y='1')=>`trace,${n},${x},${y},p1`;
const evalAt=(text,vars)=>evalSceneExpr(text,vars,0,{remaining:256,strict:true});
const coords=(s,vars={},b=traceBudget())=>traceCoords(s.split(','),vars,b);
assert.deepEqual(ink(picture([line(3,'mul(20;$u)','20-$u*20')])),['0,20 10,10 20,0']);
const truth=Object.freeze({i:2,u:23,n:3});
assert.deepEqual(coords(line('$n','mul(3;$i)','mul(10;$u)'),truth),[6,0,6,5,6,10]);
assert.equal(truth.u,23);
assert.equal(coords(line('add(2;$u)')),null);
const repeated=ink(picture(['repeat:3:'+line(3,'$u*10','add(2;$i)')]));
assert.deepEqual(repeated,['0,2 5,2 10,2','0,3 5,3 10,3','0,4 5,4 10,4']);
const motion={tracks:['duration=3','clock=on','step=.2']};
const stream=t=>ink(picture([line(7,'mul(80;$u)','add(10;mul(20;$scene_progress))')],t,motion));
assert.deepEqual(stream(1.2),stream(1.2)); assert.notDeepEqual(stream(1.2),stream(1.5));
const shape=sceneObjectToString({kind:'trace',samples:12,x:{op:'mul',args:[80,{ref:'u'}]},y:{op:'noise',args:[41,{ref:'u'}]},color:'p2'});
assert.equal(shape,'trace,12,mul(80;$u),noise(41;$u),p2');
assert.equal(ink(picture([shape]))[0].split(' ').length,12);
for(const n of [0,1,3,4]){
  assert.equal(sceneExpressionToString({op:'noise',args:Array(n).fill(1)}),null);
  assert.equal(evalAt('noise('+Array(n).fill(1).join(';')+')',{}),null);
}
for(const s of ['noise(0.5;0)','noise(1;div(1;0))','noise(1e10;2)','noise($unknown;2)'])assert.equal(evalAt(s,{}),null);
let different=0;
for(let k=-300;k<=300;k++){
  const x=k/13;
  const at=(seed,pos)=>evalAt('noise($seed;$x)',{seed,x:pos});
  const v=at(-15,x); assert.ok(v>=0&&v<1);assert.equal(v,at(-15,x));
  different+=Number(v!==at(-14,x));
  assert.ok(Math.abs(at(k,k-1e-6)-at(k,k+1e-6))<1e-9);
}
assert.equal(different,601);
for(const n of [1,0,-4,8.2,'$ghost',L.traceSamples+1,1e6])assert.equal(coords(line(n)),null);
for(const y of ['div(1;sub($u;0.5))','300.01','-201','NaN','1e999','random()','noise(0.5;$u)','invalid(3)','','$no','sqrt(-1)']) {
  const v=picture([line(17,'$u',y),line(2),'circle,20,10,2,p1']);
  assert.deepEqual(ink(v),['0,1 1,1'],y);assert.equal(nodes(v,'circle').length,1);
}
// Count and operation ceilings belong to the entire scene, never to one group.
const crowded=picture(['repeat:17:'+line(256),'circle,20,10,2,p1']);
assert.equal(ink(crowded).length,16);assert.equal(nodes(crowded,'circle').length,1);
const expensive='add('+Array(36).fill('$u').join(';')+')';
const busy=picture(['repeat:16:'+line(256,expensive,expensive),line(3),'line,0,1,8,9,p1']);
assert.equal(ink(busy).length,Math.floor(L.traceFrameOps/(256*74+1))+1);
assert.equal(ink(busy).at(-1),'0,1 0.5,1 1,1');assert.equal(nodes(busy,'line').length,1);
const budget=traceBudget();
assert.equal(coords(line(3,'$u','1'),{},budget).length,6);
assert.deepEqual(budget,{samples:L.traceFrameSamples-3,ops:L.traceFrameOps-7});
assert.equal(coords(line(4),{},{samples:3,ops:100}),null);
assert.equal(coords(line(3),{},{samples:8,ops:6}),null);
assert.equal(coords(line(2,'1','add('+Array(260).fill('0').join(';')+')')),null);

// Series plans must be point-for-point equal to the existing strict evaluator,
// including undefined terms, short-circuits, and variables with hyphenated names.
let comparisons=0;
for(const expr of ['1','-1.75','1e1','$i','$foo-bar','10-$u*4','$u*3%2','5*($u+2)','sin(mul(360;$u))',
   'if(eq($u;0);0;div(1;$u))','noise($i;mul(8;$u))','mul(noise(7;$u);add(0.5;cos($u)))',
   'sqrt(sub(1;$u))','clamp(add($u;0.6);0;1)','mul(1e6;$u;0.00001)','eq(1;$u)','10-2+3',
   'and(0;div(1;0))','multiply(80;$u)','sub(10;2;3)','$i+2*3-1','(0.5+$u)*2']) {
  for(const n of [2,7,8,31,64,121,256]) {
    const vars={i:2,'foo-bar':3};
    const points=coords(line(n,'$u',expr),vars);assert.ok(points,expr);
    for(let j=0;j<n;j++){
      const u=j/(n-1);const expected=evalAt(expr,{...vars,u});
      assert.equal(points[j*2],u);assert.equal(points[j*2+1],expected,expr);comparisons++;
    }
  }
}
assert.equal(prepareTraceAxis('if(eq($u;0);0;div(1;$u))',{u:0}),undefined);
for (const el of nodes(picture([line(45,'$u*72','mul(61;noise(-77;$u))')]),'polyline')) {
  const pts=el.points.split(/[ ,]/).map(Number);
  assert.deepEqual(scenePaintBounds('polyline',el,'',pts),scenePaintBounds('polyline',el,''));
}
console.log('trace / noise: same frame, zero, branch, cap and codec checks passed;', comparisons, 'scalar comparisons.');
