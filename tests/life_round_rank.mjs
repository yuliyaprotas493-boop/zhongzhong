// bun tests/life_round_rank.mjs. Optional REFERENCE=/path/to/unmodified/H.
// Deterministic, synthetic. Do not use an exact full-rescan oracle after mutating
// a confirmed message in place: the H contract invalidates by identity.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {reactive} from 'vue'
import * as n from '../src/wanshi/core/openItems.ts'
import * as nh from '../src/wanshi/core/historySummary.ts'
const previous = k=>import(resolve(process.env.REFERENCE,'src/wanshi/core/'+k+'.ts'))
const h = process.env.REFERENCE ? await previous('openItems') : null
const hh = h ? await previous('historySummary') : nh
const digest=createHash('sha256')
let seed=420013, ranks=0, afterMutation=0, policies=0
const pick=n=>((seed=Math.imul(seed,1664525)+1013904223>>>0)>>>8)%n
const user=(stage='人生 · 自由行动')=>({role:'user',content:JSON.stringify({当前阶段:stage,玩家输入:'去渡口'})})
const reply=(s='到达。')=>({role:'assistant',content:s})
const answer='到了。\n[摘要] 决定 :: 过桥 | 承诺 :: #1已兑现；新承诺：交还路条，3轮内 | 钩子 :: 新钩子：桥上的陌生人，第9轮前 | 变化 :: 无'
const slow=(st,x)=>{
 let c=0
 for(let i=1;i<=x&&i<st.messages.length;i++) if(hh.isLifeRoundPair(st,i))c++
 return c
}
function check(st,mutated=false){
 const last=st.messages.length-1
 for(const x of [-Infinity,-1,0,NaN,1,2.75,pick(last+2),last-1,last,last+1,Infinity]){
  const got=n.lifeRoundIndex(st,x)
  assert.equal(got,slow(st,x))
  if(h)assert.equal(got,h.lifeRoundIndex(st,x))
  if(!mutated){
   let count=0
   for(let i=1;i<=x&&i<=last;i++)if(nh.isLifeRoundPairFullScan(st,i))count++
   assert.equal(got,count)
  }
  assert.equal(nh.newerLifeRounds(st,x),hh.newerLifeRounds(st,x))
  digest.update(String(got)+',');ranks++
  if(mutated)afterMutation++
 }
}
for(const wrap of [s=>s,reactive]){
 // The same references occur at three positions. Neither indexOf nor a Set is a valid rank.
 const a=user(),b=reply(),st=wrap({messages:[a,b,a,b,a,b]})
 check(st)
 assert.deepEqual([1,3,5].map(x=>n.lifeRoundIndex(st,x)),[1,2,3])
 st.messages[4].content=user('创角').content
 check(st,true)
 assert.equal(n.currentLifeRound(st),2)
 // A cached lifeRoundCount on this state would incorrectly count the final pair.
 assert.equal(nh.lifeRoundCount(st),3)
 st.messages[4]=user('创角')
 check(st)
 assert.equal(n.currentLifeRound(st),0)
 st.messages[1]=reply('替换。')
 st.messages.push(user(),reply(answer))
 check(st)
 st.messages.splice(0,3)
 check(st)
 for(let j=0;j<64;j++){
  const shared=user(),same=reply()
  const cases=[()=>user(),()=>user('人生 · 自由修仙'),()=>user('创角'),()=>({...user(),turnKind:'system'}),()=>({...reply(),turnKind:'meta'}),()=>reply(' '),()=>({role:'user',content:'{'}),()=>shared,()=>same,()=>reply(answer)]
  const s=wrap({messages:Array.from({length:pick(48)},()=>cases[pick(cases.length)]()),timeline:{boundary:pick(47)}})
  check(s)
  s.messages.push(shared,same,shared,same)
  check(s)
  s.messages[s.messages.length-2].content=user('创角').content
  s.messages[s.messages.length-1].content=pick(2)?'':'换字'
  check(s,true)
  s.messages[0]={...user()}
  check(s)
  s.messages.splice(0,pick(s.messages.length))
  check(s)
  s.messages.push(user(),reply(answer))
  s.openItems=Array.from({length:j%13},(_,i)=>({id:i+1,kind:i%3?'hook':'promise',createdRound:1,deadlineRound:i%4===3?null:i+1,status:i===4?'done':'open',text:'云'.repeat(j%2?180:4)+i}))
  const prev=wrap(JSON.parse(JSON.stringify(s)))
  const until=s.messages.length-1,opts={skipPromiseCreates:!!(j%3)},retired={promisesRetired:!!(j%2)}
  n.updateOpenItems(s,until,opts)
  if(h){
   h.updateOpenItems(prev,until,opts)
   assert.equal(JSON.stringify(s.openItems),JSON.stringify(prev.openItems))
   assert.deepEqual(n.openItemLines(s,retired),h.openItemLines(prev,retired))
   assert.deepEqual(n.dueHintsForOpenItems(s,retired),h.dueHintsForOpenItems(prev,retired))
   assert.equal(JSON.stringify(n.openItemTier(s,retired)),JSON.stringify(h.openItemTier(prev,retired)))
  }
  const hook=s.openItems.find(m=>m.text==='桥上的陌生人')
  assert.equal(hook.deadlineRound,9)
  assert.equal(hook.createdRound,slow(s,until))
  if(!opts.skipPromiseCreates)assert.equal(s.openItems.find(m=>m.text==='交还路条').deadlineRound,hook.createdRound+3)
  digest.update(JSON.stringify([s.openItems,n.openItemLines(s,retired)]));policies++
 }
}
const reads={}
for(const count of [4,100,500]){
 const items=Array.from({length:count},()=>[user(),reply()]).flat()
 let hits=0
 const st={messages:new Proxy(items,{get(a,k,r){if(typeof k==='string'&&/^\d+$/.test(k))hits++;return Reflect.get(a,k,r)}})}
 assert.equal(n.currentLifeRound(st),count)
 const rank=hits;assert(rank<10*count)
 hits=0;assert.equal(slow(st,items.length-1),count)
 reads[count]={rank,legacyLoop:hits}
}
console.log(JSON.stringify({ranks,afterMutation,policies,reads,digest:digest.digest('hex'),reference:!!h}))
