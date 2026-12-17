// 自动重试 baseline 跨 attempt：首 attempt 残留写不得被第二 attempt 基线洗白。
// bun tests/auto-retry-baseline.mjs
import assert from 'node:assert/strict'
const root = new URL('../', import.meta.url)
const load = k => import(new URL('src/wanshi/core/'+k+'.ts',root))
const storage=new Map()
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)}
globalThis.fetch=async()=>{throw Error('network disabled')}
const {Engine}=await load('engine'),{getApis}=await load('storage')
const seed=()=>({genre:'social-mystery',phase:'life',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,content:'天已亮。'}],decisions:[],dash:{items:[],people:[]},chronicle:{案底:'封存内容'},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}},openItems:[{id:1,kind:'hook',text:'旧钩子',status:'open',createdRound:1}],openItemsNextId:2})
const stream=(delta,finish=null)=>'data: '+JSON.stringify({id:'x',model:'fake',choices:[{index:0,delta,finish_reason:finish}]})+'\n\n'
const full=()=>new Response(stream({content:'船已靠岸。'},'stop')+'data: [DONE]\n\n')
const empty=()=>{}

async function run(scenario, firstFetch, secondFetch) {
 const cfg={id:'fixture-'+scenario,name:'mock',url:'https://test-'+scenario+'.invalid/v1',key:'offline',enabled:true,model:'fake',models:[{id:'fake',enabled:true}]}
 getApis().items=[cfg];getApis().activeId=cfg.id
 const st=seed(), attempts=[], results=[], notices=[], discard=[]
 let audit, requests=0
 const engine=new Engine({
  onAttempt:a=>attempts.push(a),onThinkToken:empty,onDelta:empty,onStatus:empty,onThinking:empty,
  onClearThinking:empty,onPhase:empty,onError:empty,onNotice:m=>notices.push(m),onDiscardDraft:x=>discard.push(x),
  onDone(raw,complete,_i,noteSaved,a,au){ results.push({complete,raw}); audit=au; if(complete||raw.trim())noteSaved?.() }})
 globalThis.fetch=async()=>{ requests++; return requests===1 ? firstFetch(st) : secondFetch(st) }
 await engine.send(st,'去石桥。',{slotId:scenario,logicalId:Symbol(),allowRetry:true})
 return {st,attempts,results,notices,discard,audit,requests}
}

// B 主判别：首 attempt 未记账残留写（无出处改名+冻结 openItems）后断网，
// 第二 attempt 纯正文成功——残留必须对首基线回滚，不得洗白。
{
 const r=await run('residue',
  st=>{ st.character.姓名='被改名'; st.openItems[0].status='done'; st.stats.health=90; throw TypeError('Failed to fetch') },
  ()=>full())
 assert.equal(r.requests,2); assert.equal(r.attempts.length,2)
 assert.notEqual(r.attempts[0].attemptId,r.attempts[1].attemptId)
 assert.deepEqual(r.discard,['auto-retry'])
 assert.equal(r.results.length,1); assert.equal(r.results[0].complete,true)
 assert.equal(r.st.character.姓名,'林叶','首 attempt 改名被洗白')
 assert.equal(r.st.openItems[0].status,'open','首 attempt 冻结字段改动被洗白')
 assert.equal(r.st.stats.health,60,'首 attempt stats 跳变被洗白（Δ 对首基线量）')
 assert.ok(r.notices.some(m=>String(m).includes('事实门回滚')),JSON.stringify(r.notices))
 assert.equal(r.audit.postGate.originBaseline.values.character.姓名,'林叶')
 assert.equal(r.audit.postGate.originBaseline.messageFingerprints.length,2,'基线指纹=历史1+本轮用户消息1')
 assert.equal(r.audit.postGate.attemptId,r.attempts[1].attemptId)
 assert.equal(r.audit.saveGate,undefined)
 assert.equal(r.st.messages.filter(m=>m.role==='user').length,1,'用户消息不重复推')
}

// A 对照：第二 attempt 自己残留写同样回滚（门没被重试绕过）。
{
 const r=await run('second-write',
  ()=>{ throw TypeError('Failed to fetch') },
  st=>{ st.dash.items.push({name:'凭空剑',qty:1}); st.openItems[0].status='done'; return full() })
 assert.equal(r.results[0].complete,true)
 assert.equal(r.st.dash.items.length,0)
 assert.equal(r.st.openItems[0].status,'open')
}

// C 用户消息钉死：第二 attempt 改本轮用户消息 → 历史前缀破坏，本轮不保存。
{
 const r=await run('user-msg-tamper',
  ()=>{ throw TypeError('Failed to fetch') },
  st=>{ st.messages.find(m=>m.role==='user').content='被篡改的输入'; return full() })
 assert.equal(r.results.length,1)
 assert.equal(r.results[0].complete,false,'用户消息被改仍保存')
}

// D 失败重试 saveGate 基线同源：两 attempt 都断网，saveGate 基线是首基线。
{
 const r=await run('both-fail',
  st=>{ st.character.姓名='被改名'; throw TypeError('Failed to fetch') },
  ()=>{ throw TypeError('Failed to fetch') })
 assert.equal(r.requests,2); assert.equal(r.results[0].complete,false)
 assert.equal(r.audit.saveGate.baseline.values.character.姓名,'林叶')
 assert.equal(r.audit.saveGate.baseline.messageFingerprints.length,2)
}
console.log('auto-retry-baseline PASS')
