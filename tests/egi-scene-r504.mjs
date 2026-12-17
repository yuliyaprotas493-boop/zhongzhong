import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {scheduleSceneTask} from '../src/wanshi/genui/primitives/sceneScheduler.ts';
import {solveScene,solveSceneSteps} from '../src/wanshi/genui/primitives/sceneSolve.ts';
import {prepareSceneRelations,searchSceneRelation,searchSceneRelationSteps} from '../src/wanshi/genui/primitives/sceneRelations.ts';
import Scene from '../src/wanshi/genui/primitives/Scene.ts';
const fixture=n=>JSON.parse(readFileSync(new URL(`./fixtures/egi-r4/${n}.json`,import.meta.url)));
const run=async make=>{const r=await scheduleSceneTask(make).result;assert.equal(r.kind,'done');return r.value;};
const drain=steps=>{for(;;){const r=steps.next();if(r.done)return r.value;}};
for(const n of ['multi-grid','multi-allocation','multi-workshop']){
 const p=fixture(n);const {params,plan}=prepareSceneRelations(p);const req=plan.solves[0];const v=Object.fromEntries(params.map(x=>[x.name,x.value]));
 for(let i=0;i<20;i++){
  const q={...p,input1:i,relations:[...p.relations,...(i%4===1?['let branch=if(1;1;0)']:i%4===2?['let bad=div(1;0)']:[])]};
  assert.deepEqual(drain(solveSceneSteps(q,v,0,req,true)),solveScene(q,v,0,req));
 }
 assert.deepEqual(await run(()=>solveSceneSteps(p,v,0,req,true)),solveScene(p,v,0,req));
}
const budget={params:['x=0:0:15:1:X','y=0:0:15:1:Y'],relations:[...Array.from({length:25},(_,i)=>`let v${i}=add(${Array.from({length:80},()=> '1').join(';')})`),'solve|x,y|go|0']};
const b=prepareSceneRelations(budget).plan.solves[0];assert.deepEqual(await run(()=>solveSceneSteps(budget,{},0,b,true)),solveScene(budget,{},0,b));
const p=fixture('constraint-allocation'), seek=prepareSceneRelations(p).plan.seeks[0];assert.deepEqual(await run(()=>searchSceneRelationSteps(p,{},0,seek,true)),searchSceneRelation(p,{},0,seek));
let made=0;const before=scheduleSceneTask(function*(){made++;yield;return 1;});before.cancel();assert.deepEqual(await before.result,{kind:'cancelled'});assert.equal(made,0);
let steps=0;const during=scheduleSceneTask(function*(){for(let i=0;i<10000;i++){steps++;yield;}return 1;});await new Promise(r=>setTimeout(r,0));assert.ok(steps>0&&steps<10000);during.cancel();assert.equal((await during.result).kind,'cancelled');const stopped=steps;await new Promise(r=>setTimeout(r,5));assert.equal(steps,stopped);
const order=[];const a=scheduleSceneTask(function*(){for(let i=0;i<600;i++){if(i===0||i===599)order.push(`a${i}`);yield;}return 1;});const c=scheduleSceneTask(function*(){order.push('b');yield;return 2;});assert.equal((await c.result).kind,'done');assert.equal((await a.result).kind,'done');assert.deepEqual(order,['a0','b','a599']);
const full=Array.from({length:8},()=>scheduleSceneTask(function*(){yield;return 1;}));assert.equal((await scheduleSceneTask(function*(){return 2;}).result).kind,'busy');full.forEach(x=>x.cancel());assert.ok((await Promise.all(full.map(x=>x.result))).every(x=>x.kind==='cancelled'));
assert.equal((await scheduleSceneTask(function*(){throw Error('fault');}).result).kind,'failed');assert.equal(await run(function*(){return 42;}),42);
globalThis.__egiTestUnmountHooks=[];
const draw=Scene.setup(fixture('multi-allocation'));const all=(v,tag)=>!v||typeof v!=='object'?[]:[...(v.type===tag?[v]:[]),...(Array.isArray(v.children)?v.children.flatMap(x=>all(x,tag)):[])];const button=label=>all(draw(),'button').find(x=>x.children===label);const slider=()=>all(draw(),'input').find(x=>x.props['aria-label']==='每船往返次数');
const initial=button('比较运粮方案').props.onClick();assert.ok(button('取消计算'));await button('取消计算').props.onClick();await initial;assert.ok(!button('预演'));
const stale=button('比较运粮方案').props.onClick();slider().props.onInput({target:{valueAsNumber:3}});await stale;assert.ok(!button('预演'));assert.equal(slider().props.value,3);
await button('比较运粮方案').props.onClick();assert.ok(button('预演'));assert.equal(slider().props.value,3);
const leaving=button('比较运粮方案').props.onClick();for(const fn of globalThis.__egiTestUnmountHooks)fn();await leaving;assert.ok(!button('预演'));assert.ok(!button('取消计算'));delete globalThis.__egiTestUnmountHooks;
console.log('PASS: 60 cooperative/sync parity cases, scheduled domain/seek/budget parity, cancellation before/during, round robin, admission cap, error isolation, mocked UI cancellation/stale suppression/unmount.');
