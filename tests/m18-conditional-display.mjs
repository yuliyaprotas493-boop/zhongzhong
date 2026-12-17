import assert from 'node:assert/strict';
import {tryEvaluateExpression,prepareExpression,presentationExpression,recoverConditionalReadout} from '../src/wanshi/genui/binding/index.ts';
import {prepareCells} from '../src/wanshi/genui/binding/dataCells.ts';

const l=literal=>({literal}), r=ref=>({ref}), op=(op,...args)=>({op,args});
const state = value => ({has:key=>Object.hasOwn(value,key),get:key=>value[key],snapshot:()=>({...value}),set:()=>false,canAdjustNumber:()=>true});
const quantity=r('items'), used=r('cloth');
const avg=op('if',op('eq',quantity,l(0)),l(0),op('divide',used,quantity));
const blank=state({items:0,cloth:0}), four=state({items:4,cloth:10});
const empty={ok:false};
assert.deepEqual(tryEvaluateExpression(avg,blank),empty,'Legacy strict evaluator must not change');
assert.deepEqual(prepareExpression(avg).evaluate(blank),empty,'Prepared instruction VM remains strict');
assert.deepEqual(presentationExpression('Button','disabled',avg,blank),empty,'No authorization guard fallback');
assert.deepEqual(presentationExpression('','when',avg,blank),empty);
assert.deepEqual(presentationExpression('Metric','value',avg,blank),{ok:true,value:0});
assert.deepEqual(presentationExpression('Metric','value',avg,blank,empty),{ok:true,value:0},'Optional strict graph result still produces same readout');
assert.deepEqual(presentationExpression('Metric','value',avg,four),{ok:true,value:2.5});
assert.equal(presentationExpression('Metric','value',op('divide',used,quantity),blank).value,'—','Cannot invent a zero without a declared zero branch');
const invalidSelected=op('if',l(true),op('divide',used,quantity),l(0));
assert.deepEqual(recoverConditionalReadout(invalidSelected,blank,empty),empty,'Failure in chosen branch remains a failure');
const escaped=op('if',l(true),l(0),r('not-visible'));
assert.deepEqual(recoverConditionalReadout(escaped,blank,empty),empty,'An unknown / foreign room reference still invalidates expression');
const malformed=op('if',l(true),l(0),op('subtract',l(1)));
assert.deepEqual(recoverConditionalReadout(malformed,blank,empty),empty,'Skipping result is not skipping malformed structure');
const sparse={op:'if',args:[l(true),l(0),,]};
assert.deepEqual(recoverConditionalReadout(sparse,blank,empty),empty,'Sparse expression is not a legal branch');
const typed=op('if',l(false),op('divide',l(1),l(0)),l(false));
assert.deepEqual(recoverConditionalReadout(typed,blank,empty),{ok:true,value:false});
const table=prepareCells('DataGrid',{rows:[{label:'average',value:avg}]});
const chart=prepareCells('FChart',{kind:'mirror',data:[{label:'average',values:[avg,12]}]});
for (const [inputs,want] of [[blank,0],[four,2.5],[blank,0], [state({ items:5,cloth:12 }),2.4]]) {
 assert.deepEqual(table.read(inputs),[{label:'average',value:want}]);
 assert.deepEqual(chart.read(inputs),[{label:'average',values:[want,12]}]);
 const stored=inputs.snapshot();assert.equal(inputs.set('items',86),false);assert.deepEqual(inputs.snapshot(),stored);
}
const brokenChart=prepareCells('FChart',{kind:'mirror',data:[{values:[invalidSelected]}]});
assert.equal(brokenChart.read(blank),undefined,'Do not replace missing chart points with zero');
const unavailable={...blank,pendingChoice:key=>key==='items',scalarChoiceKind:key=>key==='items'?'number':undefined};
assert.deepEqual(presentationExpression('Metric','value',avg,unavailable),{ok:true,value:'—'},'Unknown typed choice is not the literal numeric zero');
assert.deepEqual(prepareCells('DataGrid',{rows:[{value:avg}]}).read(unavailable),[{value:'—'}]);
assert.equal(prepareCells('FChart',{kind:'mirror',data:[{values:[avg]}]}).read(unavailable),undefined);
assert.equal(prepareCells('FChart',{kind:'network',data:[{values:[avg]}]}).read(blank),undefined,'Never turn invalid data into a graph picking action');
assert.equal(prepareCells('FChart',{data:[{values:[avg]}]}).read(blank),undefined,'A future bound chart kind could be interactive');

// A fully valid strict result can still come from the unintended otherwise
// branch, so both prepared frames and the unanswered dependency matter.
for (const [kind, expected] of [[undefined,'narrow'],['number',0],['boolean',false],[undefined,'0']]) {
 const chosen = op('if',op('eq',r('route'),l(expected)),l(4),l(5));
 const other = op('if',op('eq',r('route'),l('')),l(7),l(8));
 const independent = op('if',op('or',l(true),op('eq',r('route'),l(expected))),l(3),l(2));
 const tracked = (route,pending) => ({...state({route}),pendingChoice:k=>k==='route'&&pending,scalarChoiceKind:k=>k==='route'?kind:undefined});
 const grid = prepareCells('DataGrid',{rows:[{limit:chosen, safelyEmpty:other, independent}]});
 const graph = prepareCells('FChart',{kind:'units',data:[{values:[chosen]}]});
 const blankRoute = tracked('',true);
 assert.deepEqual(tryEvaluateExpression(chosen,blankRoute),{ok:true,value:5});
 assert.equal(presentationExpression('Metric','value',chosen,blankRoute).value,'—');
 assert.deepEqual(grid.read(blankRoute),[{limit:'—',safelyEmpty:7,independent:3}]);
 assert.equal(graph.read(blankRoute),undefined);
 const plainEmpty = tracked('',false); // Same scalars: do not reuse pending frame.
 assert.equal(grid.read(plainEmpty)[0].limit,5); assert.deepEqual(graph.read(plainEmpty),[{values:[5]}]);
 assert.equal(grid.read(blankRoute)[0].limit,'—'); assert.equal(graph.read(blankRoute),undefined);
 const selected = tracked(expected,false);
 assert.equal(grid.read(selected)[0].limit,4); assert.deepEqual(graph.read(selected),[{values:[4]}]);
 assert.equal(presentationExpression('Metric','value',chosen,selected).value,4);
}

console.log('Read-only selected conditional result consistent for metrics, tables and charts; authority and malformed input unchanged.');
