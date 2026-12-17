// Real Engine.send at the 35k production request budget, locally recorded.
import assert from 'node:assert/strict'
const storage = new Map()
globalThis.localStorage = {
 getItem:key=>storage.get(key)??null,setItem:(key,value)=>storage.set(key,String(value)),removeItem:key=>storage.delete(key)
}
const { Engine } = await import('../src/wanshi/core/engine.ts')
const { getApis, setBudgetMode } = await import('../src/wanshi/core/storage.ts')
const { newGameState } = await import('../src/wanshi/types.ts')
const { stampNewMessage } = await import('../src/wanshi/core/messageIdentity.ts')
const { capturePanelContinuation, canContinuePanel } = await import('../src/wanshi/core/panelContinuation.ts')
const { stampProtocol } = await import('../src/wanshi/genui/messageKernel.ts')
const fixture = { id:'continuation-fixture', name:'mock', url:'https://continuation.invalid/v1', key:'fixture', enabled:true,
 model:'fixture', models:[{id:'fixture',enabled:true,toolUse:false}] }
const captured=[]
const marker='LOCAL_ONLY_UNCONFIRMED_DRAFT_OR_RECEIPT'
globalThis.fetch=async(url,options)=>{
 assert.equal(url,fixture.url+'/chat/completions')
 captured.push(JSON.parse(options.body))
 return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'石桥旁的船慢慢靠岸。'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n')
}

const spec = {schema:'wanshi-composition',version:1,state:{distance:3},root:{type:'Column',id:'ridge-plan',children:[
 {type:'Title',id:'ridge-title',props:{text:'山路规划'}},
 {type:'Slider',id:'ridge-distance',props:{name:'distance',label:'行程',min:1,max:10,step:1},bind:{value:{state:'distance'}}},
 {type:'Button',id:'ridge-confirm',props:{label:'确认计划',action:{type:'submitIntent',value:'确认沿山路前行'}}},
 {type:'Column',id:'hidden-layout',when:{literal:false},children:[{type:'Text',id:'hidden-child',props:{text:'HIDDEN_SPEC_PAYLOAD'}}]}
]}}
const fence= value=>'\n\n```wanshi-ui\n'+JSON.stringify(value)+'\n```'
const noop=()=>{}
async function run(label, priorSize, {budget='35k',patchMessage,patchReceipt,patchEntry,patchEntries, stale,meta,shift}={}) {
 setBudgetMode(budget)
 Object.assign(getApis(),{items:[fixture],activeId:fixture.id})
 const st=newGameState('social-mystery'); st.phase='life'; st.character={姓名:'麻雀'}; st.step=2
 const prior={role:'assistant',content:'晨光穿过前一天的旧城。\n'.repeat(priorSize)+fence(spec),
   compositions:[{validated:true,at:123456,state:{root:{distance:marker}},stateHash:marker,selection:marker,...patchReceipt}] }
 stampProtocol(prior)
 st.messages=[stampNewMessage(st,{role:'user',content:'想规划明天的行程。'})]
 stampNewMessage(st,prior)
 Object.assign(prior,patchMessage)
 st.messages.push(prior)
 const entry={fenceIndex:0,spec,...patchEntry}
 const panelContinuation=capturePanelContinuation(1,prior,patchEntries ? patchEntries(entry) : [entry])
 if(stale) prior.id=stampNewMessage(st,{role:'assistant',content:'不同版本'}).id
 if(shift) st.messages.push(stampNewMessage(st,{role:'assistant',content:'中间出现一轮新的回复。'}))
 const initial=structuredClone(prior)
 const errors=[],done=[]
 const engine=new Engine({onThinkToken:noop,onDelta:noop,onStatus:noop,onThinking:noop,onClearThinking:noop,onPhase:noop,onNotice:noop,onError:s=>errors.push(s),
   onDone(_raw,complete,_i,mark){ done.push(complete); if(complete) mark?.() }})
 const before=captured.length
 await engine.send(st,'加一项河路作对照。',{slotId:'fixture-'+label,logicalId:Symbol(),allowRetry:true,panelContinuation,...(meta?{turnKind:'meta'}:{})})
 assert.deepEqual(errors,[],label); assert.deepEqual(done,[true],label); assert.equal(captured.length-before,1,label)
 assert.deepEqual(st.messages[1],initial,label)
 const packet=captured.at(-1), wire=JSON.stringify(packet)
 assert.ok(wire.length<=(budget==='35k'?35000:50000),label);assert.ok(!wire.includes(marker),label)
 assert.equal(packet.messages.filter(m=>m.role==='user'&&String(m.content).includes('加一项河路作对照。')).length,1,label)
 const assistant=packet.messages.filter(m=>m.role==='assistant')
 const hasIdentity=assistant.some(m=>m.content.includes('ridge-plan')&&m.content.includes('ridge-distance'))
 const full=assistant.some(m=>m.content===prior.content)
 console.log(JSON.stringify({label,wireChars:wire.length,priorChars:prior.content.length,assistant:assistant.length,hasIdentity,full,postCount:captured.length-before}))
 return {packet,assistant,hasIdentity,full,panelContinuation}
}
const short=await run('full',1,{budget:'50k'})
const tight=await run('small-budget',1)
const long=await run('long-budget',2900)
assert.equal(short.hasIdentity,true);assert.equal(short.full,true)
assert.equal(short.assistant.filter(m=>m.content.includes('ridge-plan')).length,1)
for(const r of [tight,long]){
 assert.equal(r.hasIdentity,true); assert.equal(r.full,false);assert.equal(r.assistant.length,1)
 assert.equal(r.packet.messages.at(-2),r.assistant[0])
 const wire=JSON.stringify(r.packet)
 for(const opaque of ['hidden-layout','hidden-child','HIDDEN_SPEC_PAYLOAD','确认沿山路前行','"distance"', 'selection'])
   assert.ok(!wire.includes(opaque),opaque)
 assert.ok(!r.packet.messages[0].content.includes('ridge-plan'))
 assert.ok(r.packet.messages[0].content.includes('较早消息未列入本轮'))
}
for(const [label,opts] of Object.entries({
 submitted:{patchReceipt:{submitted:'玩家已确认'}}, uncertain:{patchReceipt:{settlement:'uncertain'}},
 pending:{patchReceipt:{lifeRequest:{phase:'claimed',secret:marker}}}, invalid:{patchReceipt:{validated:false}},
 old:{patchMessage:{wireFraming:1}}, silent:{patchMessage:{silent:true}},
 planning:{patchMessage:{planning:true}}, metaSource:{patchMessage:{turnKind:'meta'}},
 isolated:{patchEntry:{isolatedRecovery:true}}, provisional:{patchEntry:{partial:{committed:true,settled:false}}},
 duplicate:{patchEntries:e=>[e,{...e,fenceIndex:1}]}, stale:{stale:true}, nonAdjacent:{shift:true}, metaTurn:{meta:true}
})){
 const r=await run(label,2900,opts)
 assert.equal(r.hasIdentity,false,label)
}
assert.equal(canContinuePanel(undefined,0),false)
console.log('PASS short/full, 35k low reserve, long prior, lifecycle, no private fields, exact single request')
