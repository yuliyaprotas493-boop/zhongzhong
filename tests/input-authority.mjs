// Real Engine.send with local-only responses: role separation and the save/replay authority boundary.
// node --experimental-transform-types --loader ./tests/s-series-resolve.mjs tests/input-authority.mjs
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
const root = process.env.REFERENCE ? pathToFileURL(resolve(process.env.REFERENCE) + '/') : new URL('../', import.meta.url)
const load = name => import(new URL('src/wanshi/'+name+'.ts',root))
const storage=new Map()
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
globalThis.fetch=async()=>{throw Error('network disabled')}
const {Engine,toApiMessages}=await load('core/engine'), {getApis}=await load('core/storage')
const {newGameState}=await load('types'), {setOpenOutputOverride}=await load('core/openOutputConfig')
const privateMarker='LOCAL-ONLY-41977'
const receipt={state:{secretRoom:{value:privateMarker}},lifeRequest:{text:privateMarker,selection:privateMarker}}
const hidden={interactive:[privateMarker],compositions:[receipt],futureClientOnly:privateMarker}
const plain=[{role:'assistant',content:'历史原文保留。'},{role:'user',content:'玩家动作照旧。'}]
const dirty=plain.map(m=>({...m,...structuredClone(hidden)}))
const original=structuredClone(dirty)
assert.deepEqual(toApiMessages(dirty),plain)
assert.deepEqual(dirty,original)
const attached=dirty.map(m=>({...m,images:['data:image/png;base64,AA==']}))
assert.deepEqual(toApiMessages(attached)[0],plain[0])
assert.deepEqual(toApiMessages(attached)[1],{role:'user',content:[{type:'text',text:plain[1].content},{type:'image_url',image_url:{url:'data:image/png;base64,AA=='}}]})
assert.ok(!JSON.stringify(toApiMessages(attached,false)).includes(privateMarker))
assert.deepEqual(toApiMessages([{role:'assistant',content:'早期未标记记录',futureClientOnly:privateMarker}]),[{role:'assistant',content:'早期未标记记录'}])
const noop=()=>{}
const marker='青石临渡-QZ7349-唯一输入'
const input=marker+'，我把旧日的约定写在信上。'.repeat(24)+'请代为保管。'
const prose='船已靠岸。'
const stream=full=>new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:prose},finish_reason:full?'stop':null}]})+'\n\n'+(full?'data: [DONE]\n\n':''))
async function exercise(name,{phase='life',opts={},override=null,tamper='',retry=false,full=true}={}){
 setOpenOutputOverride(override)
 const cfg={id:name,name:'fixture',url:'https://'+name+'.invalid/v1',key:'offline',enabled:true,model:'fake',models:[{id:'fake',enabled:true}]}
 Object.assign(getApis(),{items:[cfg],activeId:cfg.id})
 const st=newGameState('social-mystery');st.phase=phase
 if(phase==='life'){st.step=1;st.character={姓名:'林叶'};st.messages=[{role:'assistant',protocol:2,content:'天已亮。',...structuredClone(hidden)}]}
 const posts=[],results=[],errors=[]
 const engine=new Engine({
  onThinkToken:noop,onDelta:noop,onStatus:noop,onThinking:noop,onClearThinking:noop,onPhase:noop,onNotice:noop,
  onError:s=>errors.push(s),onDone(raw,complete,i,saved){results.push({raw,complete});if(complete||raw.trim())saved?.()}
 })
 globalThis.fetch=async(url,o)=>{
  const body=JSON.parse(o.body);posts.push(body)
  if(tamper==='gap'&&posts.length===1)st.messages.at(-1).content='本轮输入已被更改'
  if(retry&&posts.length===1)throw TypeError('Failed to fetch')
  if(tamper==='user')st.messages.at(-1).content='本轮输入已被更改'
  if(tamper==='history')st.messages[0].content='另一条历史'
  return stream(full)
 }
 await engine.send(st,input,{slotId:name,logicalId:Symbol(),allowRetry:true,...opts})
 const markers=posts.map(b=>b.messages.filter(m=>JSON.stringify(m.content).includes(marker)).map(m=>m.role))
 console.log(JSON.stringify({name,markers,results,errors:errors.length}))
 if(process.env.REFERENCE)return
 assert.equal(posts.length,retry&&tamper!=='gap'?2:1,name)
 assert.equal(results.length,1,name)
 assert.equal(st.messages.filter(m=>m.role==='user').length,1,name)
 for (const [i,b] of posts.entries()){
  assert.deepEqual(markers[i],['user'],name)
  assert.ok(!JSON.stringify(b).includes(privateMarker),name+' local-only value in request')
  for(const m of b.messages) assert.deepEqual(Object.keys(m).sort(),['content','role'],name+' local message property')
  if(phase==='life'&&tamper!=='history') assert.ok(b.messages.some(m=>m.role==='assistant'&&m.content==='天已亮。'),name+' missing legitimate history')
  assert.ok(b.messages.some(m=>m.role==='user'&&m.content.includes(input)),name)
 }
 if(tamper){
  assert.deepEqual(results,[{complete:false,raw:''}],name)
  assert.equal(st.messages.at(-1).role,'user',name)
  assert.ok(errors.length,name)
 }else {
  assert.deepEqual(results,[{complete:full,raw:prose}],name)
  if(full)assert.equal(st.messages.at(-1).content,prose,name)
 }
}
await exercise('opening',{phase:'character'})
await exercise('normal')
await exercise('recover',{opts:{explicitRecovery:true}})
await exercise('repeat',{retry:true})
await exercise('valid-partial',{full:false})
await exercise('changed-partial',{tamper:'user',full:false})
await exercise('changed-reply',{tamper:'user'})
await exercise('changed-retry',{tamper:'user',retry:true})
await exercise('changed-before-replay',{tamper:'gap',retry:true})
await exercise('changed-history',{tamper:'history'})
await exercise('changed-opening',{tamper:'user',phase:'character'})
await exercise('strict',{tamper:'user',override:false})
await exercise('open',{tamper:'user',override:true})
await exercise('old-flag',{tamper:'user',override:{factGateRecordOnly:true}})
setOpenOutputOverride(null)
if(!process.env.REFERENCE)console.log('PASS: user role, exact input, automatic retry, recovery, interrupted stream, no empty save under changed input/history.')
