// Offline Engine.send with no model calls. Run using bun tests/tool_round_gate.mjs.
// Optional REFERENCE=/path/to/unmodified/A puts this script in observation mode.
import assert from 'node:assert/strict'
const root = process.env.REFERENCE ? new URL('file://'+process.env.REFERENCE+'/') : new URL('../', import.meta.url)
const load = k => import(new URL('src/wanshi/core/'+k+'.ts',root))
const storage=new Map()
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
globalThis.fetch=async()=>{throw Error('network disabled')}
const {Engine}=await load('engine'),{getApis}=await load('storage')
const nativeInterval=globalThis.setInterval
let watch
globalThis.setInterval=(fn,ms,...xs)=>{ if(ms===4000)watch=fn; return nativeInterval(fn,ms,...xs) }
const clock=performance.now.bind(performance)
let offset=0
Object.defineProperty(performance,'now',{value:()=>clock()+offset})
const seed=()=>({genre:'social-mystery',phase:'life',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,content:'天已亮。'}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}})
const stream=(delta,finish=null)=>'data: '+JSON.stringify({id:'x',model:'fake',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n'
const done='data: [DONE]\n\n'
const full=()=>new Response(stream({content:'船已靠岸。'},'stop')+done)
const tool=(name,args,complete,content='')=>new Response(stream({content,tool_calls:[{index:0,id:'call1',type:'function',function:{name,arguments:args}}]},complete?'tool_calls':null)+(complete?done:''))
const empty=()=>{}
const tests=["normal","creation400","usage-then-tool","crisis-then-tool","401","403","429","503","tool-write-400","tool-event-400","stream-options-json","stream-options","empty","bad-json","disconnect","reason","partial","request-tool","tool-write","tool-event","tool-read","tool-success","silent120","timeout-total","timeout-stop","user-stop","tool-downgrade"]
for(const scenario of ['usage-then-tool']) {
 const cfg={id:'fixture',name:'mock',url:'https://test-'+scenario.toLowerCase()+'.invalid/v1',key:'offline',enabled:true,model:'fake',models:[{id:'fake',enabled:true}]}
 getApis().items=[cfg];getApis().activeId=cfg.id
 const opts={slotId:scenario,logicalId:Symbol(),allowRetry:true}
 let errors=[],requests=[],discard=[],observed=[],attempts=[],results=[],writes=0
 const first=seed()
 if(scenario==='creation400')first.phase='character'
 if(scenario==='crisis-then-tool')first.messages[0].content+='\n[险]'+JSON.stringify({goals:'看一眼船',clue:'天已亮',opposition:'水急',danger:'ordinary',retreat:'open'})+'\n[选]去渡口::走近一些::1'
 const engine=new Engine({
  onAttempt:a=>attempts.push(a),onThinkToken:empty,onDelta:x=>observed.push(x),onStatus:empty,onThinking:empty,
  onClearThinking:empty,onPhase:empty,onError:msg=>errors.push(msg),onNotice:empty,onDiscardDraft:x=>discard.push(x),
  onDone(raw,complete,_i,noteSaved,a){
   const save=complete || !!raw.trim()
   results.push({complete,hadPartial:!complete&&save,toolWrites:a.toolWrites,canRetry:a.canRetry})
   if(save){writes++;noteSaved?.()}
  }})
 globalThis.fetch=async(url,options)=>{
  assert.ok(url.startsWith(cfg.url+'/'))
  assert.equal(options.method,'POST')
  const b=JSON.parse(options.body)
  requests.push({tools:!!b.tools,usage:!!b.stream_options,copies:b.messages.filter(m=>m.role==='user'&&String(m.content).includes('去石桥。')).length,
    toolDetail:b.messages.filter(m=>m.role==='tool').map(m=>m.content.slice(0,120)),toolReply:b.messages.some(m=>m.role==='tool'&&/^(已登记|已记：)/.test(m.content))})
  const nr=requests.length
  if(scenario==='usage-then-tool'){
   if(nr===1||b.stream_options)return new Response('stream_options not supported',{status:400})
   if(nr===2)return tool('ev_record',JSON.stringify({kind:'world',summary:'旧桥通行。',importance:2,entities:['旧桥']}),true)
   return full()
  }
  if(scenario==='crisis-then-tool'){
   if(!b.stream)return Response.json({choices:[{message:{content:JSON.stringify({mode:'routine',entersDanger:false,preparesRetreat:false,usesLeverage:false})},finish_reason:'stop'}]})
   if(nr===2)return tool('tj_upsert_state',JSON.stringify({name:'身体',value:'62'}),true)
   throw TypeError('Failed to fetch')
  }
  if(nr>1){
   if(nr===2&&scenario==='tool-write-400')return new Response('tools not supported',{status:400})
   if(nr===2&&scenario==='tool-event-400')return new Response('stream_options not supported',{status:400})
   if(nr===2&&['tool-write','tool-event','tool-read'].includes(scenario))throw TypeError('Failed to fetch')
   return full()
  }
  if(/^\d+$/.test(scenario))return new Response('busy',{status:Number(scenario),headers:{'Retry-After':'0'}})
  if(scenario==='stream-options-json')return new Response(JSON.stringify({error:{message:"Unknown parameter: 'stream_options.include_usage'"}}),{status:400})
  if(scenario==='creation400'||scenario==='stream-options')return new Response('include_usage invalid',{status:400})
  if(scenario==='tool-downgrade')return new Response('tools not supported',{status:400})
  if(scenario==='disconnect')throw TypeError('Failed to fetch')
  if(scenario==='reason')return new Response(stream({reasoning_content:'想好了。'}))
  if(scenario==='partial')return new Response(stream({content:'先看一眼渡口。'}))
  if(scenario==='empty')return new Response('')
  if(scenario==='bad-json')return new Response('data: {bad\n\n')
  if(scenario==='request-tool')return tool('tj_upsert_state','{"name":"身体",',false)
  if(scenario.startsWith('tool-write')||scenario==='tool-success')return tool('tj_upsert_state',JSON.stringify({name:'身体',value:'62'}),true)
  if(scenario.startsWith('tool-event'))return tool('ev_record',JSON.stringify({kind:'world',summary:'旧桥通行。',importance:2,entities:['旧桥']}),true)
  if(scenario==='tool-read')return tool('get_context_remaining','{}',true)
  if(['silent120','timeout-total','timeout-stop','user-stop'].includes(scenario)){
   if(scenario!=='user-stop'){offset+=scenario==='timeout-total'?361000:121000;watch()}
   if(scenario.endsWith('stop'))engine.stop()
   assert.ok(options.signal.aborted)
   throw TypeError('Failed to fetch')
  }
  return full()
 }
 await engine.send(first,'去石桥。',opts)
 const report={scenario,posts:requests.length,requests,attempts:attempts.length,results,writes,errors,discard,observed,health:first.stats.health,events:first.eventLog?.events?.length??0}
 console.log(JSON.stringify(report))
 if(process.env.REFERENCE)continue
 const auto=['429','503','empty','bad-json','disconnect','reason','request-tool','tool-read','silent120'].includes(scenario)
 const triple=['usage-then-tool','crisis-then-tool','tool-read'].includes(scenario)
 const pair=['creation400','tool-write-400','tool-event-400','stream-options-json','tool-write','tool-event','tool-success','stream-options','tool-downgrade'].includes(scenario)
 const success=auto||['usage-then-tool','creation400','stream-options-json','normal','tool-success','stream-options','tool-downgrade'].includes(scenario)
 assert.equal(requests.length,triple?3:pair||auto?2:1,scenario)
 assert.equal(attempts.length,auto?2:1,scenario)
 assert.equal(results.length,1,scenario)
 assert.equal(results[0].complete,success,scenario)
 assert.equal(writes,Number(success||scenario==='partial'),scenario)
 assert.equal(discard.includes('auto-retry'),auto,scenario)
 assert.ok(requests.every(m=>m.copies<=1),scenario)
 if(!['creation400','crisis-then-tool'].includes(scenario))assert.ok(requests.every(m=>m.copies===1),scenario)
 if(scenario==='creation400')assert.ok(requests[0].usage&&!requests[1].usage&&results[0].toolWrites)
 if(scenario==='usage-then-tool'){
  assert.deepEqual(requests.map(r=>r.usage),[true,false,false])
  assert.equal(requests[2].toolReply,true)
  assert.equal(first.eventLog.events.length,1)
 }
 if(scenario==='crisis-then-tool'){
  assert.ok(requests[2].toolReply&&results[0].toolWrites&&!results[0].canRetry)
  assert.equal(engine.retry(seed(),'去石桥。',opts),undefined)
 }
 if(scenario==='partial')assert.deepEqual(observed,['先看一眼渡口。'])
 if(scenario.startsWith('stream-options'))assert.ok(requests[0].usage&&!requests[1].usage)
 if(scenario==='tool-downgrade')assert.ok(requests[0].tools&&!requests[1].tools)
 if(scenario.startsWith('tool-write')||scenario.startsWith('tool-event')){
  assert.equal(results[0].canRetry,false,scenario)
  assert.equal(results[0].toolWrites,true,scenario)
  assert.equal(requests[1].toolReply,true,scenario)
  assert.equal(engine.retry(seed(),'去石桥。',opts),undefined,scenario)
 }
 if(scenario.startsWith('tool-write'))assert.equal(first.stats.health,62)
 if(scenario.startsWith('tool-event'))assert.equal(first.eventLog.events.length,1)
 if(scenario==='request-tool')assert.equal(first.stats.health,60)
}
