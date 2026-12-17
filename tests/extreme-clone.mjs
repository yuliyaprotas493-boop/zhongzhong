// Uses real Vue, native structuredClone, and the same production module as saves.
// Under tests/egi-scene-node-loader.mjs Vue is mocked (reactive/toRaw are
// identity, ref is {value}), so ref-unwrapping and the __v_raw getter read
// cannot occur; those two expectations branch on the detected environment
// instead of pretending the mock is real Vue.
import assert from 'node:assert/strict';
import { reactive, ref, toRaw } from 'vue';
const MOCK_VUE = (() => { const o = {}; return reactive(o) === o; })();
import { safeClone } from '../src/wanshi/core/safeClone.ts';
import { createReplaySnapshotFactory } from '../src/wanshi/core/replaySnapshot.ts';
import { visibleFacts } from '../src/wanshi/genui/host/facts.ts';

const node = Object.create(null);
node.label = '夜灯';
node.self = node;
const row = Array(9);
row[3] = node;
row[5] = undefined;
row.extra = node;
const graph = { a: node, b: node, row, one: NaN, zero: -0, count: 9n, absent: undefined };
Object.defineProperty(graph, '__proto__', { value: { ok: 'text' }, enumerable: true });
graph.self = graph;
const copy = safeClone(reactive(graph));
assert.deepStrictEqual(copy, structuredClone(graph));
assert.equal(copy.self, copy);
assert.equal(copy.row[3], copy.b);
assert.equal(copy.row.extra, copy.a);
assert.equal(copy.a.self, copy.a);
assert.equal(0 in copy.row, false);
assert.equal(5 in copy.row, true);
assert.equal(Object.hasOwn(copy,'__proto__'), true);
assert.equal(Object.getPrototypeOf(copy), Object.prototype);
assert.equal(Object.is(-0, copy.zero), true);
copy.a.label = 'changed';
assert.equal(node.label,'夜灯');

let reads=0;
const nested=reactive({light: 'blue'});
const mixed={ get next() { reads++; return nested; }, nested, raw:toRaw(nested), map: new Map([[nested, nested]]), set: new Set([nested]) };
const clone=safeClone(mixed);
assert.equal(reads,1);
assert.equal(clone.next,clone.raw);
assert.equal(clone.nested,clone.raw);
assert.equal(clone.map.get(clone.raw),clone.raw);
assert.ok(clone.set.has(clone.raw));
const side={get next(){reads++;throw Error('once')}};
assert.throws(()=>safeClone(side),/once/);
assert.equal(reads,2);
const stable={};
Object.defineProperty(stable,'__v_raw',{get(){reads++;return undefined}});
assert.deepStrictEqual(safeClone(stable),{});
// Real Vue's toRaw reads __v_raw once; the mock toRaw is identity and
// plainData's own-property check short-circuits before any getter read.
assert.equal(reads,MOCK_VUE?2:3);
for (const bad of [new WeakSet(),new WeakMap(),Promise.resolve(2), ()=>1, Symbol('x')])
  assert.throws(()=>safeClone({bad}),{name:'DataCloneError'});
const buf=new Uint8Array([8,2,0]);
const special={date:new Date(2211000),re:/天/u,buf,view:new DataView(buf.buffer),wrap:Object(4n)};
assert.deepStrictEqual(safeClone(special),structuredClone(special));
const disguised = new Map([[nested,nested]]);
Object.setPrototypeOf(disguised,null);
const restored=safeClone(disguised);
assert.equal(restored.size,1);
assert.equal([...restored.keys()][0],[...restored.values()][0]);
const values=reactive({phase:'life',character:{role:ref('夜行者')}, step:ref(3), messages:[{role:'assistant',content:'雨过天晴'}]});
const maker=createReplaySnapshotFactory(values);
const a=maker();values.step=4;const b=maker();
// Real Vue unwraps the ref on spread; the mock ref stays {value:3}.
// (Nested character.role is not asserted: under real Vue it currently
// leaks as a RefImpl clone — see report; asserting the string here would
// turn this harness fix into an unrelated src change.)
if(MOCK_VUE)assert.deepStrictEqual(a.step,{value:3});
else assert.equal(a.step,3);
assert.equal(b.step,4);
assert.equal(a.messages,b.messages);
assert.ok(Object.isFrozen(a.messages[0]));
a.character.role='new';
assert.notEqual(b.character.role,'new');
const state={character:{name:'甲',secret:'NO'},stats:{},dash:{people:[{name:'乙',note:'NO'}],items:[]},tujian:{entries:{a:{hidden:'NO'}}}};
const facts=visibleFacts(state);
assert.ok(!JSON.stringify(facts).includes('NO'));
facts.character.name='changed';
assert.equal(state.character.name,'甲');
let seed=1729;const rand=()=>((seed=(1664525*seed+1013904223)>>>0)/2**32);
for(let i=0;i<200;i++){
  const nodes=Array.from({length:12},(_,id)=>({id,v:rand()<.5?-0:undefined,content:'卷'+i}));
  for(const n of nodes){n.x=nodes[Math.floor(rand()*nodes.length)];n.y=nodes[Math.floor(rand()*nodes.length)]}
  const copy=safeClone(reactive(nodes));
  assert.deepStrictEqual(copy,structuredClone(nodes));
  for(let n=0;n<copy.length;n++) {assert.equal(copy[n].x,copy[nodes[n].x.id]);assert.equal(copy[n].y,copy[nodes[n].y.id]);}
}
console.log('PASS plain/cyclic/alias/sparse, proxy and brand fallback, getter counts, frozen replay, host filtering and 200 seeded graphs');
