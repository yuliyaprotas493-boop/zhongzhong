import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {selectEgiSupply,commitEgiDiagnostics,mergeEgiDiagnostics,readEgiStatus,EGI_STATUS_KEY,egiModelScope} from '../../src/wanshi/core/experiment/egiSupply.ts';
import {parseAssistantV2Compositions,GenuiMessageStream} from '../../src/wanshi/genui/messageKernel.ts';
import {newCtx} from '../../src/wanshi/protocol/parser.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const mem=new Map();let writes=0;const store={getItem:k=>mem.get(k)??null,setItem:(k,v)=>{writes++;mem.set(k,v)},removeItem:k=>mem.delete(k)};globalThis.localStorage=store;
const scope=egiModelScope('fixture','model-A');
const pick=(phase='life',id='s1',recovery=false)=>selectEgiSupply(phase,id,recovery,store,scope);
assert.deepEqual(pick(),{slim:false,feedback:''});
commitEgiDiagnostics('s1','1','life',['bad field'],store,scope);
assert.equal(pick().slim,false);assert.match(pick().feedback,/bad field/);assert.equal(pick('life','s1',true).slim,true);
assert.deepEqual(pick('character','s1',true),{slim:false,feedback:''});assert.deepEqual(pick('life','s2',true),{slim:false,feedback:''});
for(const age of [-60000,31*60000]){mem.set(EGI_STATUS_KEY,JSON.stringify({...readEgiStatus(store),at:Date.now()-age}));assert.deepEqual(pick('life','s1',true),{slim:false,feedback:''});}
assert.deepEqual(mergeEgiDiagnostics([' first ','second'],['first','third','fourth']),['first','second','third']);assert.equal(mergeEgiDiagnostics([],['x'.repeat(300)])[0].length,240);
commitEgiDiagnostics('s1','2','character',['creation failure'],store,scope);assert.deepEqual(pick('life','s1',true),{slim:false,feedback:''});assert.match(pick('character').feedback,/creation failure/);
const fence=node=>'```wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,state:{},root:node})+'\n```\n';
const good=fence({type:'Text',props:{text:'完好文本'}});
const pruned=fence({type:'Column',children:[{type:'Text',props:{text:'完好兄弟'}},{type:'NonexistentWidget',props:{text:'局部损坏'}}]});
const broken='```wanshi-ui\n{ broken\n```\n';
const raw='江风渐起。\n'+pruned+broken+good+'她转身离去。';
const state=content=>({phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,wireFraming:2,wireNormalization:1,content}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
function mount(content,mode='live',reopening=false){const s=state(content);const host={save:{id:'s1',state:s},genre:'wuxia',messageId:'0',mode,reopening,storage:{getItem:()=>null,setItem:()=>{},removeItem:()=>{}},isVisible:()=>true};const before=JSON.stringify(s);const r=parseAssistantV2Compositions(content,newCtx(s,0),host,true);assert.equal(JSON.stringify(s),before);return r;}
const initialWrites=writes;const result=mount(raw);console.log('mixed diagnostics',result.expressionDiagnostics);
assert.equal(result.failed,true);assert.ok(result.compositions.some(p=>p.kind==='composition'));assert.ok(result.expressionDiagnostics.some(x=>/pruned.*NonexistentWidget/.test(x)));assert.ok(result.expressionDiagnostics.some(x=>/JSON/.test(x)));assert.equal(writes,initialWrites,'parser must not publish feedback');
const degraded=mount(pruned);assert.equal(degraded.failed,false);assert.ok(degraded.expressionDiagnostics.length>0);assert.equal(writes,initialWrites);
assert.deepEqual(mount(raw,'live',true).expressionDiagnostics,[]);assert.deepEqual(mount(raw,'replay').expressionDiagnostics,[]);assert.equal(writes,initialWrites);
const ctx=newCtx(state(raw),0);const preview=new GenuiMessageStream(ctx,undefined,false,true,true,true);for(let i=0;i<raw.length;i+=11)preview.push(raw.slice(i,i+11));preview.push('',true);assert.deepEqual(preview.expressionDiagnostics,[]);assert.equal(writes,initialWrites);
// Simulate caller's successful commit, not an actual App save transaction.
commitEgiDiagnostics('s1','3','life',result.expressionDiagnostics,store,scope);assert.equal(pick('life','s1',true).slim,true);assert.equal(pick().slim,false);assert.match(pick().feedback,/NonexistentWidget/);
const prose=mount('她坐在窗前，望着雪。');assert.equal(prose.failed,false);assert.deepEqual(prose.expressionDiagnostics,[]);commitEgiDiagnostics('s1','4','life',prose.expressionDiagnostics,store,scope);assert.deepEqual(pick('life','s1',true),{slim:false,feedback:''});
const clean=mount(good);assert.equal(clean.failed,false);assert.deepEqual(clean.expressionDiagnostics,[]);
const app=readFileSync(new URL('../../src/wanshi/App.vue',import.meta.url),'utf8');assert.match(app,/if \(result === 'saved'\) \{\s*if \(!isMeta && complete && assistantIndex !== undefined && expressionDiagnostics !== undefined\) \{\s*commitEgiDiagnostics/);assert.ok(!app.includes('clearEgiErrors(slot?.id)'));
const engine=readFileSync(new URL('../../src/wanshi/core/engine.ts',import.meta.url),'utf8');assert.ok(engine.includes('slotId, isRetry || opts.explicitRecovery === true, egiScope)'));
console.log('PASS normal/full, explicit recovery, phase/save/expiry isolation, multi-fence diagnostics, no parser write, reopen/replay/preview isolation, clean prose retirement, static host/engine hooks');
