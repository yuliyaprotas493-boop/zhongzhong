import assert from 'node:assert/strict'
import {performance} from 'node:perf_hooks'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
const [beforePath, afterPath] = process.argv.slice(2)
const before=await import(pathToFileURL(resolve(beforePath)).href)
const after=await import(pathToFileURL(resolve(afterPath)).href)
const fixture=n=>Array.from({length:n},(_,i)=>({id:i,compositions:[{committed:true,spec:{root:{id:`p${i}.v1`},state:{x:i, note:'一段真实结构的合成测试数据'}},state:{snapshot:()=>({x:i}),has:()=>true,get:()=>i,set:()=>false}}]}))
for (const n of [100,1000,3000]) {
  const run=m=>{ const g=fixture(n); const start=performance.now(); const result=m.syncK3Host(g); return {ms:performance.now()-start,result} }
  const a=run(before),b=run(after)
  assert.deepEqual(b.result,a.result)
  assert.equal(b.result.livePanels,n)
  console.log(JSON.stringify({n,beforeMs:+a.ms.toFixed(3),afterMs:+b.ms.toFixed(3),...b.result}))
}
const panel=(id,v,committed)=>({partial:{committed},spec:{root:{id},state:{x:v}},state:{snapshot:()=>({x:v}),has:k=>k==='x',get:()=>v,set:(_,n)=>{v=n;return true}}})
for(const m of [before,after])for(const committed of [false,true]){
 const first=panel('panel.v1','old',committed),second=panel('panel.v2','',true)
 const groups=[first,second].map((entry,id)=>({id,compositions:[entry]}))
 const counts=m.syncK3Host(groups)
 assert.equal(counts.seeded,+committed)
 assert.equal(second.state.get(),committed?'old':'')
 assert.equal(m.syncK3Host(groups).seeded,0)
}
console.log('continuation equivalence passed')
