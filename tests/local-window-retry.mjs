// Production Engine.send window refusal and recovery with synthetic replies; no external requests.
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
const root=process.env.REFERENCE ? pathToFileURL(resolve(process.env.REFERENCE)+'/') : new URL('../',import.meta.url);
const load=path=>import(new URL('src/wanshi/'+path+'.ts',root));
const mem=new Map();
globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v)),removeItem:k=>mem.delete(k)};
const {Engine}=await load('core/engine'), {getApis,setBudgetMode}=await load('core/storage');
const {commitEgiDiagnostics,egiModelScope}=await load('core/experiment/egiSupply');
const {newGameState}=await load('types');
const n=()=>{}, input='先看不同路线的结果，再在图上推演。', reply='风穿过窗格，衣袖上的水终于落尽了。';
const run=async (name,{window,tools=false,diagnostics=false,shrink=false,phase='life'}={})=>{
 mem.clear();setBudgetMode('35k');
 const cfg={id:'ctx-'+name,name:'fixture',url:'https://window.invalid/v1',key:'fixture',enabled:true,
   model:'fixture',models:[{id:'fixture',enabled:true,toolUse:tools,contextWindow:window}]};
 Object.assign(getApis(),{items:[cfg],activeId:cfg.id});
 const st=newGameState('social-mystery');st.phase=phase;
 if(phase==='life'){st.character={姓名:'古雨'};st.messages=[{role:'assistant',protocol:2,content:'想知道两个方案的实际差异。'}]}
 if(diagnostics)commitEgiDiagnostics(name,'fixture-old',phase,['fixture invalid binding'],undefined,egiModelScope(cfg.id,cfg.model));
 const errors=[],discarded=[],done=[],posts=[];
 globalThis.fetch=async (url,opt)=>{
   assert.equal(url,cfg.url+'/chat/completions');
   posts.push(JSON.parse(opt.body));
   return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:reply},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 };
 const engine=new Engine({onThinkToken:n,onDelta:n,onStatus:n,onThinking:n,onClearThinking:n,onPhase:n,onNotice:n,
   onError:msg=>errors.push(msg),onDiscardDraft:why=>discarded.push(why),
   onDone(raw,ok,_i,save,attempt){done.push({raw,ok,canRetry:attempt?.canRetry});if(ok)save?.()}});
 await engine.send(st,input,{slotId:name,logicalId:Symbol(),allowRetry:true,...(shrink?{promptShrink:{enabled:true}}:{})});
 const reported={name,count:posts.length,discarded,errors,done,slim:posts[0]?.messages[0]?.content.includes('瘦身供给')??false,
   lastInputCount:posts.at(-1)?.messages.filter(m=>m.role==='user'&&m.content.includes(input)).length};
 console.log(JSON.stringify(reported));
 return reported;
}
const tools=await run('narrow-tools',{window:16000,tools:true});
const direct=await run('narrow-no-tools',{window:16000});
const priorDiagnostics=await run('narrow-even-with-diagnostics',{window:16000,diagnostics:true});
const recover=await run('able-to-recover',{window:28000,diagnostics:true});
const wideTools=await run('working-tools-25k',{window:25000,tools:true});
const wideDirect=await run('working-direct-40k',{window:40000});
if(!process.env.REFERENCE){
 for(const x of [tools,direct,priorDiagnostics]){
   assert.equal(x.count,0,x.name);
   assert.deepEqual(x.discarded,[],x.name);
   assert.equal(x.errors.length,1,x.name);
   assert.match(x.errors[0],/模型窗口 16000 token，预留 4000 token 给回复，输入上限 12000 token/,x.name);
   assert.deepEqual(x.done,[{raw:'',ok:false,canRetry:true}],x.name);
 }
 const estimated=Number(tools.errors[0].match(/约 (\d+) token/)?.[1]);
 assert.ok(estimated>12000&&estimated<16000,'primary sample specifically exhibits the old false >16000 inequality');
 assert.equal(recover.count,1);
 assert.ok(recover.discarded.includes('auto-retry')&&recover.slim,'do not hide a real chance to recover via a shorter diagnostic prompt');
 assert.deepEqual(recover.done.map(x=>x.ok),[true]);
 assert.equal(recover.lastInputCount,1);
 for(const x of [wideTools,wideDirect]){
   assert.equal(x.count,1,x.name);
   assert.deepEqual(x.errors,[],x.name);
   assert.deepEqual(x.done.map(r=>r.ok),[true],x.name);
   assert.equal(x.lastInputCount,1,x.name);
 }
}
