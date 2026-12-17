// Dependency-free tests of the production layout decision functions.
// Node 22+: node --experimental-strip-types tests/layout-review.mjs
import assert from 'node:assert/strict';
import { galleryPlan } from '../src/wanshi/genui/art-policy/galleryLayout.ts';
import { presentationOf, viewingOnly, storyParagraphs } from '../src/wanshi/genui/storyPresentation.ts';
import { tableMeasure } from '../src/wanshi/genui/art-policy/measure.ts';
const item = ratio => ({ ratio, available: true });
let count=0;
for(const width of [240,320,390,768,1280]) for(let n=0;n<=12;n++) for(const ratios of [[1],[1.75,.57,1],[.2,4,.8,2],[undefined,NaN,0,Infinity]]) {
  const input=Array.from({length:n},(_,i)=>item(ratios[i%ratios.length]));
  const snapshot=structuredClone(input);const plan=galleryPlan(input,width);
  assert.deepEqual(input,snapshot);assert.equal(plan.spans.length,n);
  assert(plan.spans.every(s=>Number.isInteger(s)&&s>=2&&s<=12));
  if(plan.kind==='grid') { let sum=0;for(const s of plan.spans){sum+=s;assert(sum<=12);if(sum===12)sum=0;}assert.equal(sum,0); }
  count++;
}
assert.equal(galleryPlan([item(1),{...item(1),caption:'字'.repeat(100)}],390).kind,'list');
assert.equal(galleryPlan([item(1),{...item(1),available:false}],390).kind,'list');
assert.equal(galleryPlan(Array.from({length:9},()=>item(1)),390).kind,'paged');
assert.equal(presentationOf({type:'Column',children:[{type:'Grid',children:[{type:'Table'}]}]}),'comparison');
assert.equal(presentationOf({type:'Column',children:[{type:'Table'},{type:'Row',children:[{type:'Input'}]}]}),'input');
assert.equal(presentationOf({type:'Column',children:[{type:'Text',props:{text:'一段正文'}}]}),'reading');
assert.equal(viewingOnly({type:'Column',children:[{type:'Table'}]}),true);
assert.equal(viewingOnly({type:'Column',children:[{type:'Button'}]}),false);
assert.deepEqual(storyParagraphs({type:'Text',props:{text:'原文\n\n原文'}},''),['原文\n\n原文']);
const m=tableMeasure([{key:'a',label:'测站'},{key:'b',label:'潮位'}],[{a:'东港',b:'-123456.789 米'}]);assert.equal(m.tracks[1].align,'end');assert(parseFloat(m.min)>14);
console.log(`PASS: ${count} gallery cases + 10 semantic / data assertions`);
