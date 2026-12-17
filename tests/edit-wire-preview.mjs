// Real preview and final wire admission; no model, network or browser claims.
import assert from 'node:assert/strict';
import { GenuiMessageStream } from '../src/wanshi/genui/messageKernel.ts';
import { renderComposition } from '../src/wanshi/genui/renderer/index.ts';
import { expandPanelEdits } from '../src/wanshi/genui/editWire.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { newGameState } from '../src/wanshi/types.ts';
globalThis.__RUST_GENUI_ENABLED__ = false;
const id = 'panel', ticks = '\x60\x60\x60';
const source = { schema:'wanshi-composition',version:1,state:{level:0},root:{type:'Column',id,children:[
 {type:'Slider',id:'level',props:{name:'level',min:0,max:10,step:1},bind:{value:{state:'level'}}},
 {type:'Metric',id:'mark',props:{label:'前',value:3}},
]}};
const original = JSON.stringify(source);
const old = renderComposition(source,'fallback',{mode:'live',isVisible:()=>true,allowedIntents:[]});
assert.equal(old.ok,true);
assert.equal(old.state.set('level',7),true);
const value = {schema:source.schema,version:1,continueFrom:id,edits:[
 {replace:'mark',node:{type:'Metric',id:'mark',props:{label:'后',value:5}}},
]};
const body = JSON.stringify(value);
const fence = (s=body,tag='wanshi-ui',eol='\n') => ticks+tag+eol+s+eol+ticks+eol;
const good = fence();
const badTarget = fence(JSON.stringify({...value,edits:[{remove:'missing'}]}));
const broken = fence(body.replace('"version":1','"version":1,'));
const nested = ticks+'\x60text\n'+good+ticks+'\x60\n';
const tilde = '~~~ text\n'+good+'~~~\n';
const ordinary = ticks+'js demo\n'+ticks+'wanshi-ui\n'+body+'\n'+ticks+'\n';
const invalid = [
 ['alias',fence(body,'wanshi-composition')],['case',fence(body,'WANSHI-UI')],
 ['inline',ticks+'wanshi-ui\n'+body+ticks],['bare',body],
 ['quoted',good.trimEnd().split('\n').map(l=>'> '+l).join('\n')],
 ['wide-code',nested],['tilde-code',tilde],['ordinary-code',ordinary],
 ['unclosed',good.slice(0,-4)],
 ['unclosed with resync',good.slice(0,-4)+good],
 ['repaired first',broken+good],['invalid target first',badTarget+good],
];
const valid = [
 ['canonical',good],['several edits',good+good],['CRLF',fence(body,'wanshi-ui','\r\n')],
 ['after wide literal',nested+good],['after tilde literal',tilde+good],
 ['after ordinary literal',ordinary+good],['after alias',fence(body,'wanshi-composition')+good],
];
for (const [label,raw,wanted] of [...invalid.map(([a,b])=>[a,b,0]),...valid.map(([a,b])=>[a,b,1])]) {
 let completeReads = 0;
 const final = expandPanelEdits(raw,key=>{ completeReads++; return key===id?original:undefined; });
 assert.equal(Number(final!==raw),wanted,label);
 if (wanted) { assert.ok(final.includes('"revisionOf":"panel"'),label); assert.ok(final.includes('"level":0'),label); }
 for (const step of [1,19,raw.length]) {
  const world=newGameState('wuxia');world.phase='life';
  const before=JSON.stringify(world), parser=new GenuiMessageStream(newCtx(world),undefined,false,true,true,true);
  let previewReads = 0;
  parser.enableLocalEdits(()=>true,key=>key===id?{spec:source,state:old.state}:undefined,key=>{
   previewReads++; return key===id?original:undefined;
  });
  for(let i=0;i<raw.length;i+=step) parser.push(raw.slice(i,i+step));
  parser.push('',true);
  assert.equal(previewReads,completeReads,label+' resolver '+step);
  const edited=parser.compositions.filter(c=>c.kind==='composition' && c.revisionOf===id);
  assert.equal(edited.length,wanted,label+' revisions '+step);
  if (wanted) {
   assert.equal(edited[0].spec.root.children.find(n=>n.id==='mark')?.props.value,5,label);
   assert.equal(edited[0].state.get('level'),7,label);
  }
  assert.equal(old.state.get('level'),7);
  assert.equal(JSON.stringify(world),before,label);
  parser.finishLocalEdits(()=>false);
 }
}
old.session.destroy();
console.log('PASS panel edit admission: batch and incremental framing/first attempt agree across 57 local streams, no draft serialization or world writes.');


// Distinct adjacent IDs get independent edit leases even if the model emits
// them in reverse order and their inner control IDs look identical.
const ids=['left-plan','right-plan'];
const catalog = new Map(ids.map((id,i)=>{
 const spec=structuredClone(source);
 spec.root.id=id;
 const mounted=renderComposition(spec,'fallback',{mode:'live',isVisible:()=>true,allowedIntents:[]});
 assert.equal(mounted.ok,true);
 assert.equal(mounted.state.set('level',i ? 2 : 0),true);
 return [id,{spec,mounted,wire:JSON.stringify(spec)}];
}));
const left='left-plan', right='right-plan';
const block=(key,amount)=>fence(JSON.stringify({
 ...value,continueFrom:key,edits:[{replace:'mark',node:{type:'Metric',id:'mark',props:{label:key,value:amount}}}],
}));
const impossible=fence(JSON.stringify({...value,continueFrom:left,edits:[{remove:'not-in-this-tree'}]}));
for (const [label,raw,accepted,expectedReads] of [
 ['reverse-two',block(right,9)+'\n普通阅读正文不改。\n'+block(left,4),[[right,9,2],[left,4,0]],[right,left]],
 ['duplicate-keeps-first-both',block(right,9)+block(right,1)+block(left,4),[[right,9,2],[left,4,0]],[right,left]],
 ['reject-one-without-losing-other',impossible+block(left,4)+block(right,9),[[right,9,2]],[left,right]],
 ['unknown-root-no-effect',block('not-granted',11)+block(right,9),[[right,9,2]],['not-granted',right]],
]) {
 const reads=[];
 const out=expandPanelEdits(raw,key=>{reads.push(key);return catalog.get(key)?.wire;});
 assert.deepEqual(reads,expectedReads,label+' final sources');
 assert.deepEqual([...out.matchAll(/"revisionOf":"([^"]+)"/g)].map(x=>x[1]),accepted.map(x=>x[0]),label+' final claims');
 if(label==='reverse-two') assert.ok(out.includes('\n普通阅读正文不改。\n'));
 for (const length of [17,raw.length]) {
  const world=newGameState('wuxia');world.phase='life';
  const before=JSON.stringify(world), parser=new GenuiMessageStream(newCtx(world),undefined,false,true,true,true), asks=[];
  parser.enableLocalEdits(()=>true,key=>{
   const p=catalog.get(key);
   return p ? {spec:p.spec,state:p.mounted.state} : undefined;
  },key=>{asks.push(key);return catalog.get(key)?.wire;});
  for(let i=0;i<raw.length;i+=length) parser.push(raw.slice(i,i+length));
  parser.push('',true);
  assert.deepEqual(asks,expectedReads,label+' live sources '+length);
  const changed=parser.compositions.filter(c=>c.kind==='composition' && c.revisionOf);
  assert.deepEqual(changed.map(c=>[c.revisionOf,c.spec.root.children.find(n=>n.id==='mark')?.props.value,c.state.get('level')]),accepted,label+' live claims and drafts '+length);
  assert.equal(JSON.stringify(world),before,label+' world must remain unchanged');
  parser.finishLocalEdits(()=>false);
 }
}
const excessive=Array.from({length:9},(_,i)=>'bounded-plan-'+i);
let budget=0;
const budgetResult=expandPanelEdits(excessive.map(key=>block(key,1)).join(''),key=>{
 budget++;const spec=structuredClone(source);spec.root.id=key;return JSON.stringify(spec);
});
assert.equal(budget,8,'no more sources than the host catalog cap');
assert.equal([...budgetResult.matchAll(/"revisionOf"/g)].length,8,'exactly first eight distinct roots');
assert.ok(budgetResult.includes('"continueFrom":"bounded-plan-8","edits"'));
for(const {mounted} of catalog.values())mounted.session.destroy();
console.log('PASS adjacent independent revisions: source/replay isolation, reverse-order live-save parity, duplicate fail-closed, bounded sources.');
