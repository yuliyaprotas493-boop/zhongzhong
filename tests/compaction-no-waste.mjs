// Production Engine path, one controlled network fixture, no external calls.
import assert from 'node:assert/strict'
const storage=new Map()
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
const {Engine}=await import('../src/wanshi/core/engine.ts')
const {getApis,setBudgetMode}=await import('../src/wanshi/core/storage.ts')
const {newGameState}=await import('../src/wanshi/types.ts')
const {stampNewMessage}=await import('../src/wanshi/core/messageIdentity.ts')
setBudgetMode('35k')
const api={id:'fixture',name:'mock',url:'https://compaction.invalid/v1',key:'fixture',enabled:true,model:'one',
 models:[{id:'one',enabled:true,toolUse:false}]}
Object.assign(getApis(),{items:[api],activeId:api.id})
const noop=()=>{}
const clean='陆青尚未作出本轮行动。'
for(const [name,oldText] of [['eleven-characters',clean],['worth-compressing',clean.repeat(210)]]) {
 const st=newGameState('social-mystery')
 st.phase='life';st.step=2;st.character={姓名:'陆青'}
 const push=(role,content)=>st.messages.push(stampNewMessage(st,{role,content,...(role==='assistant'?{protocol:2}:{})}))
 push('assistant',oldText)
 push('user','我走到石桥。');push('assistant','桥头亮着一盏灯。')
 push('user','过桥去看看。');push('assistant','船带来一封信。')
 const attempts=[],errors=[],done=[]
 globalThis.fetch=async(url,opts)=>{
  assert.equal(url,api.url+'/chat/completions')
  const body=JSON.parse(opts.body)
  attempts.push(body.stream)
  if(body.stream===false){
   assert.equal(body.messages.length,1)
   assert.ok(body.messages[0].content.includes('你正在做一次上下文交接压缩。'))
   assert.ok(body.messages[0].content.includes(oldText))
   return Response.json({choices:[{message:{content:'陆青尚未行动。'}}]})
  }
  assert.ok(body.messages.some(m=>m.role==='user'&&String(m.content).includes('我拆开信。')))
  return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'船上的信到了。'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n')
 }
 const e=new Engine({onThinkToken:noop,onDelta:noop,onStatus:noop,onThinking:noop,onClearThinking:noop,onPhase:noop,
  onNotice:noop,onError:s=>errors.push(s),onDone(_raw,complete,_i,save){done.push(complete);if(complete) save?.()}})
 await e.send(st,'我拆开信。',{slotId:name,logicalId:Symbol(),allowRetry:true})
 // Background compaction's entirely local mocked response resolves separately.
 await new Promise(setImmediate)
 assert.deepEqual(errors,[]);assert.deepEqual(done,[true]);assert.equal(st.messages[0].content,oldText)
 const normal=attempts.filter(x=>x===true).length, summary=attempts.filter(x=>x===false).length
 console.log(JSON.stringify({name,oldChars:oldText.length,normal,summary}))
 assert.equal(normal,1)
 assert.equal(summary,name==='worth-compressing'||process.env.BASELINE==='1'?1:0)
}
