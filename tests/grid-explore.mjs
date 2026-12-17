// Exercise the same grid projection as the native Vue path, without introducing
// a fixture in the shipped renderer or widening field/visibility authority.
import assert from 'node:assert/strict';
import { projectGrid } from '../src/wanshi/genui/primitives/gridView.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { READABLE_RECOVERY_HEADING, recoverReadableEnvelope } from '../src/wanshi/genui/fallback/recoverReadable.ts';

const columns=['title','score','open'].map(key=>({key,label:key}));
const rows=[
 {title:'桐树',score:11,open:true}, {title:'桐树',score:2,open:true},
 {title:'待定',score:'—',open:true}, {title:'Ｑ８',score:-3.5,open:true},
 {title:'门后私签',score:0,open:false}, {title:'误写一',score:1,open:'true'},
 {title:'误写二',score:2,open:1}, {title:'缺值三',score:4},
];
const opts={columns,rows,filterBy:'open',explore:true,orderBy:'score'};
const before=JSON.stringify(opts), live=projectGrid(opts);
assert.deepEqual(live.columns.map(c=>c.key),['title','score']);
assert.deepEqual(live.records.map(s=>s.row.score),[-3.5,2,11,'—']);
assert.deepEqual(projectGrid(opts,'',{by:'score',desc:true}).records.map(s=>s.row.score),[11,2,-3.5,'—']);
assert.deepEqual(projectGrid(opts,' q8 ').records.map(s=>s.row.title),['Ｑ８']);
for (const query of ['true','门后私签','误写','缺值','是']) assert.equal(projectGrid(opts,query).records.length,0);
assert.equal(projectGrid({...opts,filterBy:'missing'}).valid,false);
assert.equal(projectGrid({...opts,filterBy:'missing'}).records.length,0);
assert.equal(projectGrid({...opts,filterBy:'score'}).records.length,0);
const t=live.records.filter(s=>s.row.title==='桐树');
assert.notEqual(t[0].key,t[1].key);
const after=rows.map((r,i)=>i===0?{...r,open:false}:r);
assert.equal(projectGrid({...opts,rows:after},'桐树').records[0].key,t[0].key);
assert.equal(projectGrid({...opts,view:'list'},'桐树').records[0].key,t[0].key);
assert.equal(JSON.stringify(opts),before);

const envelope=(key,extra={})=>({schema:'wanshi-composition',version:1,state:{选中:'open'},root:{
 type:'Column',children:[
  {type:'Text',props:{text:'开篇'}},
  {type:'DataGrid',props:{columns:structuredClone(columns),rows:structuredClone([rows[0],rows[4]]),filterBy:key},...extra},
  {type:'Text',props:{text:'后文'}}
 ]}});
const aliased=envelope('open'); aliased.root.children[1].type='Table';
const gridAlias=normalizeCompositionSpec(aliased).root.children.find(n=>n.type==='DataGrid');
assert.equal(gridAlias.props.filterBy,'open');
assert.deepEqual(projectGrid(gridAlias.props).records.map(s=>s.row.title),['桐树']);
const canonical=normalizeCompositionSpec(envelope('open'));
const grid=canonical.root.children.find(n=>n.type==='DataGrid');
assert.equal(grid.props.filterBy,'open');
assert.deepEqual(projectGrid(grid.props).records.map(s=>s.row.title),['桐树']);
for (const [key,extra] of [
 [''],['missing'],['constructor'],['__proto__'],[null],[true],[1],[{ref:'选中'}],
 ['open',{bind:{filterBy:{state:'选中'}}}], ['open',{filterBy:'other'}],
]) {
 const source=envelope(key,extra);
 assert.doesNotMatch(recoverReadableEnvelope(source).join(''),/门后私签/);
 const doc=normalizeCompositionSpec(source), rendered=JSON.stringify(doc.root);
 assert.match(rendered,/开篇.*后文/);
 assert.ok(!rendered.includes('门后私签'),JSON.stringify({key,extra,rendered}));
}
assert.deepEqual(recoverReadableEnvelope(envelope('open')),[READABLE_RECOVERY_HEADING,'开篇','后文']);
console.log('PASS bounded native grid: numeric order, missing-last, NFKC, no source writes, namesakes, predicate gate & fallback.');
