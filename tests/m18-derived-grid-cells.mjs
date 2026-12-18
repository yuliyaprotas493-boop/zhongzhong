import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { prunedOf } from '../src/wanshi/genui/pruneComposition.ts';
import { prepareCells } from '../src/wanshi/genui/binding/dataCells.ts';
import { prepareExpression } from '../src/wanshi/genui/binding/index.ts';

const ref=key=>({ref:key}),l=value=>({literal:value}),e=(op,...args)=>({op,args});
const table=(value,extra={})=>({type:'DataGrid',props:{caption:'公开试算',columns:['项目','用量','余量'],rows:[{项目:'甲',用量:value,余量:ref('left')}],...extra}});
const draft=()=>({schema:'wanshi-composition',version:1,state:{qty:0},root:{type:'Column',
 derived:{used:e('multiply',ref('qty'),l(2)),left:e('subtract',l(10),ref('used'))},children:[
  {type:'Metric',props:{label:'用量'},bind:{value:{expression:ref('used')}}},table(ref('used'))
 ]}});
const view=(value)=>({get:k=>k==='qty'?value:undefined,has:k=>k==='qty',snapshot:()=>({qty:value})});

const normalized=normalizeCompositionSpec(draft());
const [metric,grid]=normalized.root.children;
assert.equal(grid.type,'DataGrid');
assert.deepEqual(prunedOf(normalized),[]);
const cells=prepareCells(grid.type,grid.props);
assert.deepEqual(cells.dependencies,['qty']);
const calc=prepareExpression(metric.bind.value.expression);
for(const qty of [0,3,5]) {
 const row=cells.read(view(qty))[0];
 assert.equal(row.用量,qty*2);
 assert.equal(row.余量,10-qty*2);
 assert.equal(calc.evaluate(view(qty)).value,row.用量);
}
// It remains a read-only expression and cannot recover a neighboring private
// state through a named expression or create an undeclared dependency.
const privateCase=draft();
privateCase.root.derived.used=ref('siblingPrivate');
privateCase.root.children.push({type:'Column',state:{siblingPrivate:19},children:[{type:'Text',props:{text:'另一房'}}]});
const hidden=normalizeCompositionSpec(privateCase);
assert.equal(hidden.root.children.some(n=>n.type==='DataGrid'),false);
assert.ok(prunedOf(hidden).some(n=>n.type==='DataGrid'&&n.reason==='invalid data expression'));
assert.ok(!JSON.stringify(hidden.root.children[1]).includes('19'));
// A cycle is unchanged as an invalid computation, without guessing a numeric total.
const cyclic=draft();
cyclic.root.derived={used:ref('left'),left:ref('used')};
const rejected=normalizeCompositionSpec(cyclic);
assert.equal(rejected.root.children.some(n=>n.type==='DataGrid'),false);
assert.ok(prunedOf(rejected).some(n=>n.type==='DataGrid'&&n.reason==='invalid data expression'));
console.log('PASS: DataGrid uses the existing named expression semantics and accepts genuine zero. Cycles and private sibling references remain rejected.');

