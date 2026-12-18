import assert from 'node:assert/strict';
import { mesh3D, MESH3D_LIMIT as cap } from '../src/wanshi/genui/schema/mesh3d.ts';
import { prepareMesh, meshView, meshPoster } from '../src/wanshi/genui/primitives/sceneMeshRender.ts';
const good={vertices:[[0,0,0],[2,0,0],[0,1,1],[0,1,2]],faces:[[0,1,2,'#304650'],[0,1,3,'#4A868C']],view:[18,12]};
assert.ok(mesh3D(good));
for(const invalid of [
  {...good,script:'not allowed'}, {...good,vertices:[...good.vertices,[0,0,10000]]},
  {...good,vertices:[...good.vertices,[Infinity,0,1]]},{...good,faces:[[0,1,9,'#FFFFFF']]},
  {...good,faces:[[0,1,1,'#FFFFFF']]},{...good,faces:[[0,1,2,'invalid-colour']]},
  {...good,faces:[[1,2,3,'#888888',{kind:'not-literal'}]]},
  {...good,faces:Array.from({length:cap.faces+1},()=>good.faces[0])},
  {...good,vertices:Array.from({length:cap.vertices+1},()=>good.vertices[0])},
  {...good,view:[0,90]}, {...good,view:[null,12]},
  {vertices:[[0,0,0],[1,1,1],[2,2,2]],faces:[[0,1,2,'#304650']]},
]){assert.equal(mesh3D(invalid),false);assert.equal(prepareMesh(invalid),undefined);}
const ready=prepareMesh(good);
assert.equal(ready.buffer.length,2*3*9);
assert.notDeepEqual(meshPoster(ready,meshView(0,0)),meshPoster(ready,meshView(55,35)));
assert.deepEqual(meshView(390,900),{yaw:30,pitch:70});
console.log('Bounded mesh validation and same-geometry static fallback passed');
