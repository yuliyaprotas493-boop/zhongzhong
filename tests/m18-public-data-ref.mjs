import assert from 'node:assert/strict';
import {newGameState} from '../src/wanshi/types.ts';import {visibleFacts,hostDataShape} from '../src/wanshi/genui/host/facts.ts';import {expandHostData,isArchiveCurrentFact} from '../src/wanshi/genui/hostData.ts';import {normalizeWireEnvelopeWithReason} from '../src/wanshi/genui/wireBudget.ts';import {pruneCompositionSpec} from '../src/wanshi/genui/pruneComposition.ts';import {egiProtocolFor} from '../src/wanshi/text/egiProtocol.ts';
const props=(type,p,slot,path)=>({type,props:p,bind:{[slot]:{data:path}}});
const metric=(p)=>props('Metric',{label:String(p)},'value',p);
const e=(...children)=>({schema:'wanshi-composition',version:1,root:{type:'Column',children}});
const w=newGameState('xianxia');w.stats.wealth=0;w.stats.secretBalance=983;delete w.stats.bond;
const f=visibleFacts(w);const advertised=hostDataShape(w);
assert(advertised.includes('stats.wealth=财产'));assert(!advertised.includes('secretBalance'));assert(!advertised.includes('stats.bond'));assert(egiProtocolFor('life').includes('stats.wealth'));assert(!egiProtocolFor('life').includes('stats.财产'));assert(egiProtocolFor('character').includes('stats.wealth'));
const x=normalizeWireEnvelopeWithReason(e(metric('stats.wealth'),metric('stats.secretBalance'),metric('stats.phantom'),props('Text',{},'text','stats.health'),props('Gauge',{max:100},'value','stats.wealth'))).spec;
assert(x.root.children.every(n=>n.bind),JSON.stringify(x));expandHostData(x,f,true);pruneCompositionSpec(x);assert.deepEqual(x.root.children.map(n=>n.props.value??n.props.text),[0,'—','—','60',0]);
const invalid=normalizeWireEnvelopeWithReason(e(metric(''),props('Metric',{label:'无数据'},'value',60),props('Button',{label:'禁止'},'action','stats.wealth'))).spec;
assert(invalid.root.children.every(n=>!n.bind));
const guard=e({type:'Button',props:{label:'不可确认',action:{type:'submitIntent',value:'不准'}},bind:{disabled:{data:'stats.secretBalance'}}});assert.throws(()=>expandHostData(guard,f,true),/unresolved disabled data/);
const paper = () => e(metric('stats.wealth'),{type:'Container',props:{artifactTitle:'历史定稿'},children:[{type:'Text',props:{text:'原稿保留'}},metric('stats.wealth'),metric('stats.unknown'),{type:'Metric',props:{label:'纸面数值',value:30}}]});
for(const archived of [false,true]){
 const spec=normalizeWireEnvelopeWithReason(paper()).spec; expandHostData(spec,f,false,archived);
 const [dashboard,article]=spec.root.children;
 assert(!isArchiveCurrentFact(dashboard));
 assert.deepEqual(article.children.map(isArchiveCurrentFact),[false,archived,false,false]);
 assert.equal(article.children[3].props.value,30);
}
console.log('PASS exact stat path; no added hidden data; literal zero and correct Text/Gauge; missing required keys, invalid binding, action and guards do not bypass checks');
