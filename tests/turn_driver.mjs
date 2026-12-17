// Run locally with Bun: bun tests/turn_driver.mjs. No network, models or real saves.
// Set DRIVER_BASE=1 and DRIVER_ROOT=/absolute/path to record the unmodified Composition baseline.
import assert from 'node:assert/strict';
const base=!!process.env.DRIVER_BASE;
const root=process.env.DRIVER_ROOT?new URL('file://'+process.env.DRIVER_ROOT+'/'):new URL('../',import.meta.url);
const load=path=>import(new URL('src/wanshi/core/'+path+'.ts',root));
const store=new Map();
globalThis.localStorage={getItem:key=>store.get(key)??null,setItem:(k,v)=>store.set(k,String(v)),removeItem:k=>store.delete(k)};
globalThis.fetch=()=>{throw new Error('blocked')};
const {Engine}=await load('engine');
const {getApis}=await load('storage');
const {loadSuspendedTurn,setSuspendResumeEnabled}=await load('kernel/turnSuspension');
const cfg={id:'fixture',name:'mock',url:'https://fixture.invalid/v1',key:'fixture-only',enabled:true,model:'mini',models:[{id:'mini',enabled:true}]};
const api=getApis();
api.items=[cfg]; api.activeId=cfg.id;
const seed=()=>({genre:'social-mystery',phase:'life',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,content:'天已亮。'}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
const serial = delta=>'data: '+JSON.stringify({id:'m',model:'mock',choices:[{index:0,delta:typeof delta==='string'?{content:delta}:delta,finish_reason:null}]})+'\r\n\r\n';
const answer='明天，我们就出发。🐲\n';
const full=serial(answer)+'data: [DONE]\r\n\r\n';
const cases=['normal','fragmented','disconnect','empty','bad-json','timeout-abort','partial','choice','stale-choice','unauthorized','forbidden','missing-model','stream-options','server-error','reason-cap','stale','no-api','suspend','reply-owner','throw-owner','stop-race','crisis','crisis-locked','explicit-manual','reentrant'];
for (const name of cases) {
 let count=0,saves=0,discards=0,done=0,called=[],errors=[],status=[],deltas='',metrics=[],owner=true;
 const init=seed(), key=Symbol(name),opts={slotId:name,logicalId:key,allowRetry:true};
 if(name==='no-api')cfg.key='';
 if(name==='choice'||name==='stale-choice'){
   init.messages[0].content+='\n[选]去渡口::走近一些::1';
   opts.choice={sourceIndex:name==='choice'?0:5,selected:[{title:'去渡口',detail:'走近一些'}],advanceOnly:false,freeText:''};
 }
 if(name.startsWith('crisis')){
  init.messages[0].content+='\n[险]'+JSON.stringify({goals:'看一眼船',clue:'天已亮',opposition:'水急',danger:'ordinary',retreat:'open'})+'\n[选]去渡口::走近一些::1';
 }
 if(name==='suspend')setSuspendResumeEnabled(true);
 let engine;
 const hooks={
  onAttempt:attempt=>{called.push(attempt);},onDelta:s=>{deltas+=s},onThinkToken(){},onPhase(){},onThinking(){},onClearThinking(){},onNotice(){},
  canContinueTurn:()=>name!=='stale',
  onError:s=>errors.push(s),onStatus:s=>status.push(s),onDiscardDraft:()=>discards++,
  onMetrics:m=>metrics.push(m.httpRequests),
  async onDone(raw,complete,index,note,attempt){
   done++;
   if(name==='throw-owner')throw Error('fixture-owner');
   if(owner&&(complete||raw.trim())) {saves++;note?.()}
   if(name==='reentrant'&&done===1) {
    const enqueued=engine.followup(seed(),'另一轮。',{logicalId:Symbol('2')});
    if(!base)assert.equal(enqueued,undefined);
    await Promise.resolve();
    if(!base)assert.equal(count,1);
   }
   owner=false;
  }
 };
 engine=new Engine(hooks);
 const requests=[];
 globalThis.fetch=async (url,options)=>{
  count++;
  assert.ok(url.startsWith('https://fixture.invalid/'));
  const body=JSON.parse(options.body);
  requests.push({stream:body.stream,userCount:body.messages.filter(m=>m.role==='user' && String(m.content).includes('我向前走。')).length});
  if(name==='suspend') {engine.suspendCurrentTurn();throw new DOMException('cancelled','AbortError')}
  if(name==='crisis-locked'&&!body.stream)return Response.json({choices:[{message:{content:JSON.stringify({mode:'routine',entersDanger:false,preparesRetreat:false,usesLeverage:false})},finish_reason:'stop'}]});
  if(name==='crisis'||name==='crisis-locked')throw TypeError('Failed to fetch');
  if(name==='unauthorized'||name==='forbidden')return new Response('blocked',{status:name==='unauthorized'?401:403});
  if(name==='missing-model')return new Response('model_not_found',{status:404});
  if(name==='server-error')return new Response('server down',{status:503});
  if(count===1){
    if(name==='stop-race'){engine.stop();throw TypeError('Failed to fetch')}
    if(['disconnect','choice','stale','reply-owner'].includes(name))throw TypeError('Failed to fetch');
    if(name==='stream-options')return new Response('include_usage invalid',{status:400});
    if(name==='partial')return new Response(serial('已经到了。'));
    if(name==='empty')return new Response('');
    if(name==='bad-json')return new Response('data: {a\n');
    if(name==='timeout-abort'||name==='explicit-manual')throw new DOMException('cancelled','AbortError');
    if(name==='reason-cap')return new Response(serial({reasoning_content:'a'.repeat(10001)})+'data: [DONE]\n');
    if(name==='fragmented')return new Response(new ReadableStream({start(c){for(const b of new TextEncoder().encode(full))c.enqueue(Uint8Array.of(b)); c.close()}}));
  }
  return new Response(full);
 };
 try{await engine.send(init,'我向前走。',opts)}catch(e){if(name!=='throw-owner'||e.message!=='fixture-owner')throw e}
 if(name==='explicit-manual'){
  owner=true;
  await engine.retry(seed(),'我向前走。',opts);
 }
 if(name==='reentrant')await new Promise(r=>setTimeout(r,100));
 const attempts=called.map(x=>x.canRetry);
 assert.equal(new Set(called.map(a=>a.attemptId)).size,called.length);
 assert.ok(requests.every(q=>q.userCount<=1));
 const result={name,count,done,saves,discards,status,attempts,metrics,aborted:!engine.streaming,returned:deltas===answer,errors:errors.length};
 console.log(JSON.stringify(result));
 if(name==='no-api')cfg.key='fixture-only';
 if(base)continue;
 assert.equal(engine.streaming,false,name);
 for(const field of ['controller','kernelLog','sessionLog','kernelBudget','kernelWorldState','kernelCumulativeBudget','kernelTurnTiming','kernelPlan','kernelWindowRemaining','kernelReasoningEffortPin','samplingInterrupt','activeTurnMeta'])assert.equal(engine[field],null,name+': '+field);
 assert.equal(engine.driving,false);
 if(name==='suspend'){assert.equal(loadSuspendedTurn()?.slotId,name);assert.equal(done,0);assert.equal(count,1);continue}
 if(name==='reentrant'){assert.equal(done,2);assert.equal(count,2);continue}
 assert.equal(done,name==='explicit-manual'?2:1,name+' terminal calls');
 if(['normal','fragmented','disconnect','empty','bad-json','stream-options','reply-owner','explicit-manual'].includes(name)){
  assert.equal(saves,1,name);assert.equal(deltas,answer,name);
  assert.equal(count,['normal','fragmented'].includes(name)?1:2,name);
  if(name!=='explicit-manual')assert.deepEqual(status,['running','idle']);
  assert.equal(engine.retry(seed(),'我向前走。',opts),undefined,'settled retry');
 }else if(name==='partial'){
  assert.equal(count,1);assert.equal(saves,1);assert.equal(deltas,'已经到了。');
 }else{
  assert.equal(saves,0,name);assert.equal(count,['no-api','stale-choice'].includes(name)?0:['crisis-locked','server-error'].includes(name)?2:1,name+' requests');
 }
}
