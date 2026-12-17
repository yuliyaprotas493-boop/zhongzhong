import assert from 'node:assert/strict';
import {pruneCompositionSpec} from '../../src/wanshi/genui/pruneComposition.ts';
import {normalizeCompositionSpec} from '../../src/wanshi/genui/normalizeComposition.ts';
import {recoverIslandEnvelope} from '../../src/wanshi/genui/fallback/recoverIslands.ts';
import {checkComposition} from '../../src/wanshi/genui/validation/index.ts';
import {setOpenOutputOverride} from '../../src/wanshi/core/openOutputConfig.ts';
import {COMPOSITION_LIMITS} from '../../src/wanshi/genui/schema/composition.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const text=text=>({type:'Text',props:{text}}), col=(...children)=>({type:'Column',children});
const env=(...children)=>({schema:'wanshi-composition',version:1,root:col(...children)});
const secret='不得显示的隐藏内容', action='不得执行的隐藏行动';
const button=()=>({type:'Button',props:{label:action,action:{type:'submitIntent',value:action}}});
const body=()=>[text(secret),button()];
const types=(n,out=[])=>{if(n&&typeof n==='object'){out.push(n.type);for(const c of n.children??[])types(c,out);}return out;};
function assertSafe(doc,label){const raw=JSON.stringify(doc.root);assert.ok(raw.includes('正常兄弟'),label+' sibling lost');assert.ok(!raw.includes(secret)&&!raw.includes(action),label+' escaped hidden branch: '+raw);}
let count=0;
for(const mode of [true,false]){setOpenOutputOverride(mode);
 const cases=[
  ['unknown when',{type:'Unknown',when:{literal:false},children:body()}],
  ['unknown hidden',{type:'Unknown',props:{hidden:true},children:body()}],
  ['unknown enabled',{type:'Unknown',props:{enabled:false},children:body()}],
  ['unknown binding',{type:'Unknown',bind:{visible:{state:'missing'}},children:body()}],
  ['unknown repeat',{type:'Unknown',repeat:'missing',children:body()}],
  ['unknown action wrapper',{type:'Unknown',props:{action:{type:'unknown'}},children:body()}],
  ['guarded leaf',{type:'Text',props:{text:'外层'},when:{literal:false},children:body()}],
  ['bad guarded layout',{type:'Grid',when:{literal:false},children:body()}],
  ['guard conflict',{type:'Button',props:{label:action,disabled:true,action:{type:'submitIntent',value:action}},bind:{disabled:{state:'allow'}}}],
  ['nested action under button',{type:'Button',props:{label:'外层按钮',action:{type:'submitIntent',value:'外层'}},children:[button()]}],
 ];
 let deep={type:'Column',when:{literal:false},children:body()};for(let i=0;i<COMPOSITION_LIMITS.maxDepth-2;i++)deep=col(deep);cases.push(['depth protected',deep]);
 for(const [name,node] of cases){const d=env(text('正常兄弟'),structuredClone(node));d.state={allow:false};pruneCompositionSpec(d);assertSafe(d,`${mode}:${name}`);pruneCompositionSpec(d);assertSafe(d,`${mode}:${name}:second pass`);count++;}
 // Valid known conditional subtree is not permanently hidden or stripped by repair.
 const good=env(text('正常兄弟'),{...col(button()),when:{literal:true}});pruneCompositionSpec(good);assert.ok(types(good.root).includes('Button'));count++;
 // Valid unguarded leaf children can still be recovered as text.
 const readable=env(text('正常兄弟'),{type:'Text',props:{text:'父'},children:[{type:'Caption',props:{text:'可读子项'}}]});pruneCompositionSpec(readable);assert.ok(JSON.stringify(readable.root).includes('可读子项'));count++;
}
setOpenOutputOverride(true);
const opaque=env(text('正常兄弟'),{type:'Unknown',props:{secret:'隐藏元数据',mood:'非公开字段'}});pruneCompositionSpec(opaque);assert.ok(!JSON.stringify(opaque.root).includes('隐藏元数据')&&!JSON.stringify(opaque.root).includes('非公开字段'));
// Metadata from a recovered island must describe the checked replacement, not the original rejected control.
const original=env({type:'Column',state:{q:3},children:[{type:'Slider',props:{name:'q',label:'数值',min:0,max:10,step:1},bind:{value:{state:'q'}}},{type:'Metric',id:'fact',props:{label:'余额',value:42}}]}, {type:'Unknown'});
const rec=recoverIslandEnvelope(original,{allowUnlistedRanges:true,facts:{fact:{value:99}}},()=>true,'live');assert.ok(rec);assert.ok(!types(rec.spec.root).includes('Metric'));assert.ok(JSON.stringify(rec.spec.root).includes('数据暂不可用'));assert.equal(original.root.children[0].children[1].props.value,42);
// Conflicting root guard must not be silently accepted after normalization partially mutates the tree.
const conflict={schema:'wanshi-composition',version:1,state:{allow:false},root:{type:'Button',props:{label:action,disabled:true,action:{type:'submitIntent',value:action}},bind:{disabled:{state:'allow'}}}};
assert.throws(()=>normalizeCompositionSpec(conflict),/guard/);
// Semantic refusal of a known claim cannot lift nested actions around the parent's guard.
const semantic=env(text('正常兄弟'),{...col(button()),id:'claimed',when:{literal:true}});
const check=checkComposition(semantic,{claims:{claimed:{gap:4}},allowedIntents:[action]},{mode:'live',allowedIntents:[action],isVisible:()=>true},{submission:false});assert.ok(check.ok);assertSafe(semantic,'semantic rejection');
setOpenOutputOverride(null);
console.log(`PASS ${count} direct/repeated structural scenarios, unknown metadata, checked island metadata, conflicting root, semantic refusal`);
