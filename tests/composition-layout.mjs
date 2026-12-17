import assert from 'node:assert/strict';
import { compositionProfiles, layoutAttributes, gridChildBasis } from '../src/wanshi/genui/art-policy/compositionLayout.ts';
const t=text=>({type:'Text',props:{text}}), cap=text=>({type:'Caption',props:{text}}), metric=value=>({type:'Metric',props:{label:'修为',value}}), input=name=>({type:'Input',props:{name}});
const group=(type,children,props={})=>({type,props,children});
const long='长文的每一个字都应该被保留。'.repeat(30);
let count=0;
for(const outer of ['Grid','Row','Flow','Column','Container','Card'])for(const inner of ['Column','Container','Card','Grid','Row','Flow'])for(const content of [t(long),cap(long),{type:'Table'},{type:'FChart'},{type:'Media'},{type:'Textarea'},{type:'Text',bind:{text:{state:'copy'}}}])for(const depth of [1,2,4,6]){
 let nested=content;for(let i=0;i<depth;i++)nested=group(inner,[nested]);
 const a=metric(42),b=input('姓名'),root=group(outer,[a,nested,b],{columns:3}); const snapshot=structuredClone(root);const p=compositionProfiles(root);
 assert.deepEqual(root,snapshot);assert.equal(p.get(nested).lane,'full');assert.equal(p.get(root).lane,'full');assert.equal(p.get(a).lane,'compact');assert.equal(p.get(b).lane,'compact');assert.equal(p.get(root).track,144);assert.equal(p.get(root).tracks,2);assert.equal(layoutAttributes(p.get(nested))['data-layout-lane'],'full'); count++;
}
const a=metric(1),b=metric(2),c=t('一段较长但没有超过独立阅读栏阈值的句子'),d=t(long);const mixed=group('Grid',[a,b,c,d],{columns:3,gap:2});const m=compositionProfiles(mixed);
assert(m.get(mixed).mixed);assert.equal(m.get(c).min,240);assert.equal(gridChildBasis(mixed,m.get(mixed)),'calc((100% - 2 * var(--space-2,8px)) / 3)');assert.equal(m.get(d).lane,'full');
const short=group('Grid',[a,b],{columns:4});assert.equal(compositionProfiles(short).get(short).tracks,2);assert.equal(compositionProfiles(short).get(short).mixed,false);
const rec=group('Column',[{type:'Title',props:{text:'宗门'}},t(long)]);const seq=group('Sequence',[rec,structuredClone(rec)]);assert(compositionProfiles(seq).get(seq).records);const ordered=group('Sequence',[rec],{ordered:true});assert(!compositionProfiles(ordered).get(ordered).records);const ordinary=group('Sequence',[t('第一条'),t('第二条')]);assert(!compositionProfiles(ordinary).get(ordinary).records);
const stable=metric(1);stable.bind={value:{state:'x'}};assert.equal(compositionProfiles(stable).get(stable).lane,'compact');
const field=input('同行人');field.bind={value:{state:'x'}};assert.equal(compositionProfiles(field).get(field).lane,'compact');
assert.equal(compositionProfiles({type:'Unknown'}).get({type:'Unknown'}),undefined);const unknown={type:'Unknown'};assert.equal(compositionProfiles(unknown).get(unknown).lane,'full');
console.log(`PASS ${count} nested layout cases + 14 targeted assertions`);
import { sourcePresentation } from '../src/wanshi/genui/art-policy/sourcePresentation.ts';
for(const v of ['javascript:alert(1)','http://example.org','https://user:pass@example.org','https://example.org\\@other.org','https://example.org。','来源：<https://example.org>','来源：https://example.org 后续','https://example.org\n','https://example.org\u0001']) {assert.equal(sourcePresentation(v,true).url,undefined,v);}
assert.equal(sourcePresentation('来源：https://example.org/a?x=1&y=2').url,'https://example.org/a?x=1&y=2');assert.equal(sourcePresentation('https://example.org',true).url,'https://example.org');assert.equal(sourcePresentation('https://example.org').url,undefined);assert.equal(sourcePresentation('《沿江水志》',true).text,'《沿江水志》');
console.log('PASS 13 source presentation checks; no inferred links');
