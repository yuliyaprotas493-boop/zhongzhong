import assert from 'node:assert/strict';import {newGameState} from '../src/wanshi/types.ts';import {visibleFacts} from '../src/wanshi/genui/host/facts.ts';import {expandHostData} from '../src/wanshi/genui/hostData.ts';import {normalizeWireEnvelopeWithReason} from '../src/wanshi/genui/wireBudget.ts';import {pruneCompositionSpec} from '../src/wanshi/genui/pruneComposition.ts';import {presentationExpression,tryEvaluateExpression} from '../src/wanshi/genui/binding/index.ts';
const formula=(data,op='multiply')=>({op,args:[{ref:'数量'},{data}]});const metric=(x)=>({type:'Metric',props:{label:'透明总价'},bind:{value:{expression:x}}});
const e=(...children)=>({schema:'wanshi-composition',version:1,state:{数量:''},root:{type:'Column',children}});
const w=newGameState('xianxia');w.dash.items=[{name:'纸',qty:6,desc:'单价6两',price:6,privatePrice:777},{name:'托盘',qty:6,desc:'未知价格'}];const f=visibleFacts(w);
const host=(q)=>({has:k=>k==='数量',get:()=>q});
const spec=normalizeWireEnvelopeWithReason(e(metric(formula('dash.items.0.price')),metric(formula('dash.items.1.price')),metric(formula('dash.items.0.privatePrice')))).spec;
assert(spec.root.children.every(n=>n.bind));expandHostData(spec,f,true);pruneCompositionSpec(spec);
const [pub,unknown,denied]=spec.root.children.map(n=>n.bind.value.expression);
for(const[q,value]of[['','—'],[0,0],[2,12]]){
 assert.deepEqual(presentationExpression('Metric','value',pub,host(q)),{ok:true,value});
 for(const unknownExpr of [unknown,denied]){
  assert.deepEqual(presentationExpression('Metric','value',unknownExpr,host(q)),{ok:true,value:'—'});
  assert.deepEqual(tryEvaluateExpression(unknownExpr,host(q)),{ok:false});
  if(q!=='')assert.deepEqual(presentationExpression('Button','disabled',unknownExpr,host(q)),{ok:false});
 }
}
assert.deepEqual(presentationExpression('Metric','value',structuredClone(unknown),host(2)),{ok:false},'wireable null must not make the host marker forgeable');
for(const invalid of [formula(''),formula('stats.wealth','arbitrary-eval'),{op:'multiply',args:[{ref:'不存在'},{data:'stats.wealth'}]},{op:'multiply',args:[{literal:2},{data:'a'.repeat(50001)}]}]){
 const x=normalizeWireEnvelopeWithReason(e(metric(invalid))).spec;assert(!x.root.children[0].bind);
}
const button={type:'Button',props:{label:'不能确认',action:{type:'submitIntent',value:'不应出站'}},bind:{disabled:{expression:formula('dash.items.0.price')}}};const rejected=normalizeWireEnvelopeWithReason(e(button)).spec;assert.notEqual(rejected.root.children[0].type,'Button');
console.log('PASS public arithmetic, unknown prices remain read-only, hidden guard and strict evaluation unchanged');
