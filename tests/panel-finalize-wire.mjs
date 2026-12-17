// Real Engine transport, final delivery, and saved candidate hooks; no external network.
import assert from 'node:assert/strict'
const storage = new Map()
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
const { Engine } = await import('../src/wanshi/core/engine.ts')
const { getApis, setBudgetMode } = await import('../src/wanshi/core/storage.ts')
const { stampProtocol } = await import('../src/wanshi/genui/messageKernel.ts')
const { stampNewMessage } = await import('../src/wanshi/core/messageIdentity.ts')
const { capturePanelContinuation } = await import('../src/wanshi/core/panelContinuation.ts')
const { hasOriginalMessagePrefix } = await import('../src/wanshi/core/awareness/wire.ts')
const { newGameState } = await import('../src/wanshi/types.ts')
const { activeStateLimits } = await import('../src/wanshi/core/openOutputConfig.ts')
const fixture={id:'finalize-fixture',name:'mock',url:'https://finalize.invalid/v1',key:'fixture',enabled:true,
 model:'fixture',models:[{id:'fixture',enabled:true,toolUse:false}]}
const marker='PRIVATE_DRAFT_MUST_NOT_REACH_WIRE'
const prose='石桥旁的船慢慢靠岸。\n'
const previous={schema:'wanshi-composition',version:1,root:{type:'Column',id:'ridge-plan',children:[
  {type:'Title',id:'ridge-title',props:{text:'山路规划'}},{type:'Text',id:'ridge-text',props:{text:'旧路线经过北坡。'}}
]}}
const complete=structuredClone(previous)
complete.root.children[1].props.text='新路线沿浅滩通行。'
const edit={schema:'fixture-edit',version:1,root:'ridge-plan',edits:[{id:'ridge-text',text:'新路线沿浅滩通行。'}]}
const fence=value=>'```wanshi-ui\n'+JSON.stringify(value)+'\n```\n'
const delta=fence(edit)
const canonical=fence(complete)
const noop=()=>{}
const plain=raw=>raw
const compile=raw=>raw.replace(delta,canonical)
async function run(name,raw,hook,options={}) {
 setBudgetMode(options.budget??'35k')
 Object.assign(getApis(),{items:[fixture],activeId:fixture.id})
 const st=newGameState('social-mystery')
 st.phase=options.phase??'life';st.character={姓名:'林叶'};st.step=2
 const prior=stampNewMessage(st,{role:'assistant',content:'昨天打开过路线规划。\n'+fence(previous),
    compositions:[{validated:true,at:0,state:{root:{draft:marker}},stateHash:marker}]})
 stampProtocol(prior);st.messages.push(prior)
 const savedPrior=structuredClone(prior)
 const panelContinuation=capturePanelContinuation(0,prior,[{fenceIndex:0,spec:previous}])
 if(options.changeSource) {st.messages[0]={...prior,id:stampNewMessage(st,{role:'assistant',content:'另一版本'}).id};savedPrior.id=st.messages[0].id}
 const posts=[], errors=[], done=[],calls=[]
 let visible=''
 globalThis.fetch=async(url,o)=>{
  assert.equal(url,fixture.url+'/chat/completions')
  posts.push(JSON.parse(o.body))
  const packet=(content,finish_reason)=>JSON.stringify({choices:[{index:0,delta:{...(content===undefined?{}:{content})},finish_reason}]})
  const wire=options.ndjson ? [packet(raw,null),packet(undefined,'stop'),'[DONE]',''].join('\n') :
    'data: '+packet(raw,null)+'\n\n'+(options.partial?'data: {"choices":': 'data: '+packet(undefined,'stop')+'\n\ndata: [DONE]\n\n')
  return new Response(wire)
 }
 const engine=new Engine({onThinkToken:noop,onDelta:s=>{visible+=s},onStatus:noop,onThinking:noop,onClearThinking:noop,
   onPhase:noop,onNotice:noop,onError:e=>errors.push(e),
   onDone(value,accepted,i,mark,_attempt,audit) {
    done.push({value,accepted})
    if(accepted){
     assert.ok(audit?.postGate||options.meta)
     if(audit?.postGate) {
       assert.equal(audit.postGate.raw,raw,'fact/settlement provenance is exact model bytes')
       assert.equal(hasOriginalMessagePrefix(st,audit.postGate.baseline),true,'stored canonical message is already in the post-gate fingerprint')
     }
     assert.equal(st.messages[i]?.content,value)
     mark?.()
    }
   }
 })
 await engine.send(st,'改好就接着读。',{slotId:'finalize-'+name,logicalId:Symbol(),allowRetry:true,
  panelContinuation,
  finalizeAssistantWire:value=>{calls.push(value);return hook(value)},
  ...(options.meta?{turnKind:'meta'}:{}),...(options.recovery?{explicitRecovery:true}:{})
 })
 assert.equal(posts.length,1,name)
 assert.equal(posts[0].finalizeAssistantWire,undefined)
 assert.equal(posts[0].panelContinuation,undefined)
 assert.ok(!JSON.stringify(posts).includes(marker),name)
 assert.equal(visible,raw,name)
 assert.deepEqual(st.messages[0],savedPrior,name)
 assert.equal(done.length,1,name)
 console.log(JSON.stringify({name,posts:posts.length,hookCalls:calls.length,accepted:done[0].accepted,errors:errors.length,chars:done[0].value.length}))
 return {st,posts,errors,result:done[0],calls}
}
const normal=await run('plain',prose,plain)
assert.deepEqual(normal.calls,[prose]);assert.deepEqual(normal.result,{value:prose,accepted:true})
const editOnly=await run('edit-only',delta,compile)
assert.deepEqual(editOnly.calls,[delta]);assert.deepEqual(editOnly.result,{value:canonical,accepted:true})
assert.ok(!editOnly.st.messages.at(-1).content.includes('fixture-edit'))
const ndjson=await run('ndjson',prose+delta,compile,{ndjson:true})
assert.deepEqual(ndjson.result,{value:prose+canonical,accepted:true})
const failed=await run('throws',prose+delta,()=>{throw Error(marker)})
const huge=await run('oversized',prose+delta,()=> 'x'.repeat(activeStateLimits().maxWireFenceChars+1))
const invalid=await run('incorrect-return',prose+delta,()=>Promise.resolve(prose))
for (const r of [failed,huge,invalid]){
 assert.deepEqual(r.result,{value:'',accepted:false});assert.equal(r.calls.length,1)
 assert.equal(r.errors.length,1);assert.ok(!r.errors[0].includes(marker))
 assert.equal(r.st.messages.length,2)
}
const interrupted=await run('interrupted',prose+delta,compile,{partial:true})
assert.equal(interrupted.calls.length,0);assert.equal(interrupted.result.accepted,false)
for(const [label,opts] of [['meta',{meta:true}],['opening',{phase:'character'}],['explicit-recovery',{recovery:true}],['stale-source',{changeSource:true}]]){
 const r=await run(label,prose,()=>{throw Error('host must not compile a different scope')},opts)
 assert.equal(r.calls.length,0,label)
 assert.deepEqual(r.result,{value:prose,accepted:true},label)
}
console.log('PASS exact model evidence, single canonical save, no-wire callback, plain/NDJSON, bounded fail-closed, scope')
