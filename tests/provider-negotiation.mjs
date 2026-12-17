// Real Engine.send + context assembly with in-memory responses only.
// node --experimental-transform-types --loader ./tests/s-series-resolve.mjs tests/provider-negotiation.mjs
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const root = process.env.REFERENCE ? pathToFileURL(resolve(process.env.REFERENCE) + '/') : new URL('../', import.meta.url)
const load = name => import(new URL('src/wanshi/'+name+'.ts',root))
const data = new Map()
globalThis.localStorage = { getItem:k=>data.get(k)??null, setItem:(k,v)=>data.set(k,String(v)), removeItem:k=>data.delete(k) }
globalThis.fetch = async()=>{ throw Error('network disabled') }
const {Engine}=await load('core/engine'), {getApis}=await load('core/storage')
const {readMeasuredCapabilities}=await load('core/measuredCapability')
const {newGameState}=await load('types')
const noop=()=>{}
const answer=()=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'船已靠岸。'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n')
const reject=(param,status=400,message='Unknown parameter: '+param)=>Response.json({error:{param,code:'unsupported_parameter',message}},{status})
const show=b=>[b.tools?'T':'-',b.reasoning_effort?'R':'-',b.stream_options?'U':'-'].join('')
const input='去石桥。'
async function run(name,respond,{phase='life',model='fixture',tools=true,commit=true,opts={},slot=name}={}){
 const cfg={id:'test-'+name,name:'mock',url:'https://'+name+'.invalid/v1',key:'fixture-only',enabled:true,model,thinking:'high',models:[{id:model,enabled:true,toolUse:tools}]}
 Object.assign(getApis(),{items:[cfg],activeId:cfg.id})
 const state=newGameState('social-mystery');state.phase=phase
 if(phase==='life'){state.step=1;state.character={姓名:'林叶'};state.messages=[{role:'assistant',protocol:2,content:'天已亮。'}]}
 const posts=[],notices=[],errors=[],finished=[],metrics=[],routes=[]
 const engine=new Engine({
  onThinkToken:noop,onDelta:noop,onStatus:noop,onThinking:noop,onClearThinking:noop,onPhase:noop,
  onNotice:s=>notices.push(s),onError:s=>errors.push(s),onMetrics:m=>metrics.push(m.httpRequests),
  onDone(raw,complete,i,saved){finished.push(complete);if(complete&&commit)saved?.()}
 })
 globalThis.fetch=async(url,o)=>{
  routes.push(url)
  const body=JSON.parse(o.body)
  posts.push(body)
  return respond(body,posts.length,engine,cfg)
 }
 await engine.send(state,input,{slotId:slot,logicalId:Symbol(),allowRetry:true,...opts})
 const measured=Object.keys(readMeasuredCapabilities(cfg.url,model)).sort()
 const wire=posts.map(show)
 console.log(JSON.stringify({name,model,wire,finished,measured,metrics,errors:errors.length,notices:notices.filter(s=>s.includes('退回')).length}))
 assert.ok(routes.every(u=>u===cfg.url+'/chat/completions'))
 assert.ok(posts.every(b=>b.model===model && b.messages[0].role==='system' && b.messages[0].content.includes('wanshi-ui')))
 assert.ok(posts.every(b=>b.messages.filter(m=>m.role==='user'&&String(m.content).includes(input)).length===1))
 return {posts,wire,measured,finished,notices,errors,state,metrics}
}
const sequence=(keys,status=400)=>b=>{
 const unsupported=keys.find(k=>b[k]!==undefined)
 return unsupported?reject(unsupported,status):answer()
}
const both=['reasoningEffort','streamUsage']
const cases=[
 ['usage-first',['stream_options','reasoning_effort'],['TRU','TR-','T--'],{}],
 ['reasoning-first',['reasoning_effort','stream_options'],['TRU','T-U','T--'],{}],
 ['opening',['stream_options','reasoning_effort'],['TRU','TR-','T--'],{phase:'character'}],
 ['no-tools',['stream_options','reasoning_effort'],['-RU','-R-','---'],{tools:false}],
 ['recovery',['stream_options','reasoning_effort'],['-RU','-R-','---'],{tools:false,opts:{explicitRecovery:true}}],
 ['unprocessable',['stream_options','reasoning_effort'],['TRU','TR-','T--'],{},422],
]
for (const [name,order,expect,options,status] of cases) {
 const first=await run(name,sequence(order,status),options)
 const next=await run(name,sequence(order,status),options)
 if(process.env.REFERENCE)continue
 assert.deepEqual(first.wire,expect,name)
 assert.deepEqual(first.finished,[true],name)
 assert.deepEqual(first.metrics,[3],name)
 assert.deepEqual(first.measured,both,name)
 assert.deepEqual(next.wire,[expect.at(-1)],name)
 assert.equal(first.errors.length,0)
 assert.equal(first.notices.filter(s=>s.includes('退回')).length,0)
 // Adapter negotiation must preserve the exact request and tool schemas.
 for(const p of first.posts) {
   assert.deepEqual(p.messages,first.posts[0].messages)
   assert.deepEqual(p.tools,first.posts[0].tools)
   assert.equal(p.max_tokens,first.posts[0].max_tokens)
 }
}
const switched=await run('usage-first',answer,{model:'another'})
const unsaved=await run('not-committed',sequence(['reasoning_effort','stream_options']),{commit:false})
const other=await run('unrelated',()=>Response.json({error:{param:'messages',code:'context_length_exceeded',message:'context length exceeded; request included reasoning_effort, stream_options and tools'}},{status:400}))
const explicit=await run('param-first',b=>b.stream_options?reject('stream_options',400,'unknown parameter stream_options; supported: reasoning_effort'):answer())
const aborted=await run('cancel',(_b,_n,engine)=>{engine.stop();return reject('reasoning_effort')})
const rejectedTools=await run('tools-only',b=>b.tools?reject('tools'):answer())
const onlyAuto=await run('auto-only',sequence(['tool_choice']))
const nextAuto=await run('auto-only',sequence(['tool_choice']))
const neverSent=await run('absent',()=>reject('tools'),{tools:false})
const repeated=await run('repeated',()=>reject('stream_options'))
const weak=await run('include-usage',b=>b.stream_options?new Response('include_usage invalid',{status:400}):answer())
const partial=await run('partial',()=>new Response('data: {"choices":[{"delta":{"content":"河边。"}}]}\n\n'))
if(!process.env.REFERENCE){
 assert.deepEqual(switched.wire,['TRU']);assert.deepEqual(switched.measured,[])
 assert.deepEqual(unsaved.measured,[])
 assert.deepEqual(other.wire,['TRU']);assert.deepEqual(other.finished,[false]);assert.deepEqual(other.measured,[])
 assert.ok(!other.notices.some(s=>s.includes('退回')))
 assert.deepEqual(explicit.wire,['TRU','TR-']);assert.deepEqual(explicit.measured,['streamUsage'])
 assert.deepEqual(aborted.wire,['TRU']);assert.deepEqual(aborted.finished,[false]);assert.deepEqual(aborted.measured,[])
 assert.deepEqual(rejectedTools.wire,['TRU','-RU']);assert.deepEqual(rejectedTools.measured,['toolUse'])
 assert.deepEqual(onlyAuto.wire,['TRU','TRU']);assert.deepEqual(onlyAuto.measured,['autoToolChoice'])
 assert.deepEqual(onlyAuto.posts[0].tools,onlyAuto.posts[1].tools)
 assert.deepEqual(onlyAuto.posts.map(p=>p.tool_choice),['auto',undefined])
 assert.deepEqual(nextAuto.wire,['TRU']);assert.equal(nextAuto.posts[0].tool_choice,undefined)
 assert.deepEqual(neverSent.wire,['-RU']);assert.deepEqual(neverSent.measured,[])
 assert.deepEqual(repeated.wire,['TRU','TR-']);assert.deepEqual(repeated.measured,[])
 assert.deepEqual(weak.wire,['TRU','TR-']);assert.deepEqual(weak.measured,[])
 assert.deepEqual(partial.wire,['TRU']);assert.deepEqual(partial.finished,[false])
 console.log('PASS: provider negotiation, both orders, opening, fallback, recovery, exact messages, model isolation, evidence, acceptance, partial output and cancellation.')
}
