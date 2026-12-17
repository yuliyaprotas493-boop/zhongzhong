import assert from 'node:assert/strict';
import {pageIndex,pageRatio,pageSegments,mountPage} from '../src/wanshi/genui/primitives/pageRail.ts';
import {galleryPlan} from '../src/wanshi/genui/art-policy/galleryLayout.ts';
let cases=0;
for(let n=1;n<=120;n++)for(let i=-2;i<=n+2;i++){
 const j=pageIndex(i,n),s=pageSegments(n,i);assert(j>=0&&j<n);assert.equal(s.length,Math.min(24,n));assert.equal(s.filter(x=>x==='current').length,1);cases++;
}
assert.equal(pageRatio([NaN,Infinity,0,undefined]),1.25);assert.equal(pageRatio([.2,.5]),.75);assert.equal(pageRatio([3,5]),1.85);
assert.equal(galleryPlan(Array.from({length:8},()=>({ratio:.6,available:true})),390).kind,'paged');
assert.equal(galleryPlan([{ratio:1,available:true},{ratio:1,available:true}],390).kind,'grid');
assert.equal(galleryPlan(Array.from({length:8},()=>({ratio:.6,available:true,caption:'长'.repeat(100)})),390).kind,'list');
assert.equal(pageRatio([1.75,.57,1]),1.25);
for(let i=0;i<30;i++)for(let j=0;j<30;j++){
 assert.equal(mountPage(false,i,j),true);assert.equal(mountPage(true,i,j),Math.abs(i-j)<=2);
}
console.log(`PASS ${cases} page index / indicator cases + 7 ratio / layout cases + 1800 page retention assertions`);
