import assert from 'node:assert/strict';
import { mesh3D, MESH3D_DEFORM_LIMIT } from '../src/wanshi/genui/schema/mesh3d.ts';
import { prepareMesh, prepareMeshTrial, meshPoster } from '../src/wanshi/genui/primitives/sceneMeshRender.ts';
const mesh={view:[29,17],vertices:[[-1,0,-1],[1,0,-1],[1,0,1],[-1,0,1],[0,0,0]],
 faces:[[0,4,1,'#815434'],[1,4,2,'#815434'],[2,4,3,'#815434'],[3,4,0,'#815434']]};
const param=['起伏',0,0,1,.1];
const make=(offset,control=param)=>({...mesh,deform:{control,offset}});
const valid=make([0,'mul(0.5;$p;cos(mul(90;$x));cos(mul(90;$z)))',0]);
assert.ok(mesh3D(valid));
for(const input of ['input1','input8']){
 const linked={...valid,deform:{...valid.deform,input}};
 assert.ok(mesh3D(linked));
 assert.deepEqual(prepareMeshTrial(linked).sample(.5).buffer,prepareMeshTrial(valid).sample(.5).buffer);
}
for(const input of ['input0','input9','INPUT1','__proto__','$input1',0,null,{}])
 assert.equal(mesh3D({...valid,deform:{...valid.deform,input}}),false);

const trial=prepareMeshTrial(valid), unchanged=trial.sample(0), shaped=trial.sample(1);
assert.deepEqual(unchanged.buffer,trial.base.buffer);
assert.notDeepEqual(unchanged.buffer,shaped.buffer);
assert.deepEqual(unchanged.view,shaped.view);
assert.deepEqual(unchanged.faces.map(x=>x.vertices),shaped.faces.map(x=>x.vertices));
assert.ok(shaped.points[4][1] > .2);
for(const n of [0,1,2,3])for(let axis=0;axis<3;axis++)assert.ok(Math.abs(shaped.points[n][axis]-unchanged.points[n][axis])<1e-10);
assert.notDeepEqual(unchanged.faces.map(x=>x.normal),shaped.faces.map(x=>x.normal));
assert.notDeepEqual(meshPoster(shaped,shaped.view),meshPoster(unchanged,unchanged.view));
assert.ok(trial.sample(.3));
assert.equal(trial.sample(Infinity),undefined);
assert.equal(trial.sample(-1),undefined);
assert.equal(trial.sample(1.00000001),undefined);
assert.equal(prepareMeshTrial(mesh),undefined);
assert.ok(prepareMesh(mesh));
for(const v of [
 {...valid,deform:{...valid.deform,url:'https://invalid.example'}},
 make([0,'mul($p;$input1)',0]),
 make([0,'mul($p;$secret)',0]),
 make([0,'mul($p;$x2)',0]),
 make([0,['$p'],0]),
 make([0,0,0]),
 make([0,'$x',0]),
 make([0,'$p'+' '.repeat(MESH3D_DEFORM_LIMIT.expression),0]),
 make([0,'$p',0],['起伏',.11,0,1,.1]),
 make([0,'$p',0],['起伏',0,0,20,.01]),
 make([0,'$p',0],['起伏',0,0,1,0]),
 make([0,'$p',0],['起伏',0,0,1,.3]),
])assert.equal(mesh3D(v),false,JSON.stringify(v));
for(const formula of ['mul($p;location.href)','div($p;0)','sqrt(neg($p))','mul($p;1000)','sum($p;1)','if(1;$p;0);alert(1)']){
 const m=make([0,formula,0]);assert.ok(mesh3D(m));
 assert.equal(prepareMeshTrial(m).sample(1),undefined,formula);
}
assert.equal(prepareMeshTrial(make(['neg(mul($p;$x))',0,0])).sample(1),undefined,'no silent geometry on invalid/over-bound trial');
console.log('PASS local mesh: bounded inputs, no private refs, held frame + topology, genuine normals/pixels, safe rejected sample');
