import assert from 'node:assert/strict';
import {createGridView} from '../src/wanshi/genui/primitives/gridView.ts';

let job, width=480, offset=0, noteWidth=120, closed=0;
const events=new Map();
globalThis.requestAnimationFrame=f=>{job=f;return 0};
globalThis.cancelAnimationFrame=()=>{job=undefined};
let resize;
globalThis.ResizeObserver=class {
  constructor(fn){resize=fn}
  observe(){}
  disconnect(){closed++}
};
const paint=()=>{const f=job;job=undefined;f?.()};
const rail={get clientWidth(){return width},clientLeft:0,getBoundingClientRect:()=>({left:0}),
  addEventListener:(k,f)=>events.set(k,f),removeEventListener:(k)=>events.delete(k)};
const table={isConnected:true,parentElement:rail,tHead:{rows:[{cells:[0,1,2].map((i)=>({
  getBoundingClientRect:()=>({left:i*120-offset,right:(i+1)*120-offset+(i===2?noteWidth-120:0),
    width:i===2?noteWidth:120})
}))}]}};
const p={explore:true,view:'table',columns:['name','qty','note'].map(key=>({key,label:key})),
  rows:[{name:'甲',qty:'两件',note:'北仓'}]};
const draw=createGridView();
const flatten=x=>Array.isArray(x)?x.flatMap(flatten):x?.type?[x,...flatten(x.children)]:[];
const tree=()=>flatten(draw(p,[]));
const find=(tag,klass)=>tree().find(x=>x.type===tag&&x.props.class===klass);
const click=label=>tree().find(x=>x.props['aria-label']===label).props.onClick();
const labels=()=>tree().filter(x=>x.type==='dt').map(x=>x.children);
const head=()=>find('button','g-data-title');
find('table',undefined)?.props.ref?.(table);
tree().find(x=>x.type==='table').props.ref(table);
paint();assert.equal(head(),undefined);
width=290;resize();paint();
assert.ok(head());head().props.onFocus();head().props.onClick();assert.deepEqual(labels(),['note']);
offset=70;assert.equal(events.has('scroll'),false);
resize();paint();assert.deepEqual(labels(),['note']);
width=480;resize();paint();assert.deepEqual(labels(),['note']);
head().props.onClick();assert.ok(head());assert.equal(head().props['aria-disabled'],'true');assert.deepEqual(labels(),[]);
head().props.onBlur();assert.equal(head(),undefined);
p.rows[0].note='长记'.repeat(45);
head().props.onClick();assert.deepEqual(labels(),['note']);
click('列表视图');assert.deepEqual(labels(),['qty','note']);
click('表格视图');assert.deepEqual(labels(),['note']);
const ref=tree().find(x=>x.type==='table').props.ref;
ref(null);assert.equal(closed,1);assert.equal(events.size,0);
console.log('PASS: complete short table, clipped column, rail scroll, width change, long value, list/table and cleanup');
