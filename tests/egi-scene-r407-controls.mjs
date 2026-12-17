import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
const p=JSON.parse(readFileSync(new URL('./fixtures/egi-r4/constraint-allocation.json',import.meta.url)));
const draw=Scene.setup(p);
const all=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];
const find=(tag,key,value)=>all(draw(),tag).find(v=>v.props[key]===value);
const button=()=>all(draw(),'button').find(x=>x.children==='寻找符合两项约束的船数');
assert.ok(button());await button().props.onClick();
assert.ok(all(draw(),'p').some(x=>typeof x.children==='string'&&x.children.includes('候选 6')));
assert.equal(find('input','aria-label','派出船只').props.value,3); // seek does not mutate
find('input','aria-label','每船往返次数').props.onInput({target:{valueAsNumber:1}});
assert.ok(!all(draw(),'p').some(x=>typeof x.children==='string'&&x.children.includes('候选 6'))); // stale candidate cleared
await button().props.onClick();assert.ok(all(draw(),'p').some(x=>typeof x.children==='string'&&x.children.includes('未找到')));
find('input','aria-label','每船往返次数').props.onInput({target:{valueAsNumber:3}});
await button().props.onClick();assert.ok(all(draw(),'p').some(x=>typeof x.children==='string'&&x.children.includes('候选 4')));
assert.equal(find('input','aria-label','派出船只').props.value,3);
find('input','aria-label','派出船只').props.onInput({target:{valueAsNumber:4}});
assert.deepEqual(all(draw(),'li').map(x=>x.props['data-status']),['pass','pass']);
console.log('PASS: user-triggered search, no implicit apply, stale candidate invalidation, infeasible report and updated constraint status (mock Vue VNodes).');
