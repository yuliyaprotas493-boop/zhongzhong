// Exhaustible, finite control grids; no UI or provider stubs.
import assert from 'node:assert/strict';
import { SCENE_INPUTS, SCENE_LIMITS } from '../src/wanshi/genui/schema/scene.ts';
import { parseSceneParams, SCENE_CLOCK } from '../src/wanshi/genui/primitives/sceneMath.ts';
import { readRegion, regionSpec, regionLimit, preservesRegion } from '../src/wanshi/genui/primitives/sceneRegion.ts';

const W = SCENE_LIMITS.canvasWidth, H = SCENE_LIMITS.canvasHeight;
const fields = ['左','上','右','下'];
const data = ['左=0:0:100:1','上=0:0:80:1','右=100:0:100:1','下=80:0:80:1'];
function spec(rows = data, names = fields, occupied = []) {
  return regionSpec(names.join(','),rows,parseSceneParams(rows),new Set(occupied));
}
assert.deepEqual(spec(), fields);
assert.deepEqual(spec(data,fields.map(k=>' '+k+' ')), fields);
let rejected=0;
function reject(...args) {
  assert.equal(spec(...args),undefined);
  rejected++;
}
for(const name of [...SCENE_INPUTS,...SCENE_CLOCK]) {
  reject([name+'=0:0:100:1',...data.slice(1)],[name,...fields.slice(1)]);
}
for(const f of fields) reject(data,fields,[f]);
for(const names of [fields.slice(1),[...fields,'多'],['上','左','右','下'],['左','上','左','下']]) reject(data,names);
for(const decl of ['左=0.5:0:100:1','左=-4:0:100:1','左=0:0:100:2','左=0:0:101:1','左=100:0:100:1','左=99:99:100:1']) {
  reject([decl,...data.slice(1)]);
}
reject([...data,data[0]]);
reject([data[0],data[1],data[2],'下=81:0:80:1']);
reject([data[0],data[1],data[2],'下=0:0:80:1']);
assert.equal(regionLimit(fields,'独立',{独立:12}),undefined);

let boxes=0, checks=0;
for (const [i,extent] of [W,H].entries()) {
  const low=fields[i],high=fields[i+2];
  for(let start=0;start<extent;start++)for(let end=start+1;end<=extent;end++) {
    const v={左:0,上:0,右:W,下:H,[low]:start,[high]:end};
    assert.ok(preservesRegion(fields,v));
    assert.equal(readRegion(fields,v)[i],start);
    assert.equal(readRegion(fields,v)[i+2],end);
    assert.deepEqual(regionLimit(fields,low,v),{min:0,max:end-1});
    assert.deepEqual(regionLimit(fields,high,v),{min:start+1,max:extent});
    for(const [field,number,allowed] of [
      [low,0,true],[high,extent,true],[low,end-1,true],[high,start+1,true],
      [low,end,false],[high,start,false],[low,-1,false],[high,extent+1,false],
      [low,start+.5,false],[high,Number.NaN,false]
    ]) {
      assert.equal(preservesRegion(fields,{...v,[field]:number}),allowed);
      checks++;
    }
    boxes++;
  }
}
assert.equal(boxes,8290);
console.log(JSON.stringify({boxes,checks,rejected}));

