import {build} from 'vite'
import assert from 'node:assert/strict'
import {setOpenOutputOverride} from '../src/wanshi/core/openOutputConfig.ts'
import {LiveEnvelope} from '../src/wanshi/genui/liveEnvelope.ts'
const result=await build({configFile:false,logLevel:'silent',build:{write:false,lib:{entry:'src/wanshi/genui/k3Host.ts',formats:['es']}}})
const {syncK3Host}=await import('data:text/javascript;base64,'+Buffer.from(result[0].output[0].code).toString('base64'))
const panel=(id,v,committed)=>({partial:{committed},spec:{root:{id},state:{x:v}},state:{snapshot:()=>({x:v}),has:()=>true,get:()=>v,set:(_,n)=>{v=n;return true}}})
for(const committed of [false,true]){
 const first=panel('panel.v1','old',committed),second=panel('panel.v2','',true)
 const groups=[first,second].map((entry,id)=>({id,compositions:[entry]}))
 const counts=syncK3Host(groups)
 assert.equal(counts.seeded,+committed)
 assert.equal(second.state.get(),committed?'old':'')
 assert.equal(syncK3Host(groups).seeded,0)
}
// Strict compatibility is an explicit profile; expanded limits must still
// enforce a bounded number of complete snapshots and publish the whole tree.
for (const open of [false,true]) {
 setOpenOutputOverride(open)
 const cap=open?600:120, maxText=open?16000:2000
 for(const n of [119,120,500,599,600]){
  const doc={root:{type:'Column',children:Array.from({length:n},(_,i)=>({type:'Text',props:{text:String(i).padStart(n>500?8:2000,'好')}}))}}
  const source=JSON.stringify(doc)
  for (const step of n>500?[1,7,256,4096]:[256]){
   const parser=new LiveEnvelope()
   let frames=0, last
   for(let i=0;i<source.length;i+=step){
    parser.feed(source.slice(i,i+step))
    const frame=parser.take()
    if(frame?.value){frames++;last=frame}
   }
   assert.equal(parser.invalid,n>=cap)
   assert.ok(frames<=50)
   if(!parser.invalid){
    assert.deepEqual(last.value,doc)
    assert.equal(last.pendingPaths.length,0)
    assert.equal(parser.scanned,source.length)
   }
   console.log({open,n,step,scanned:parser.scanned,frames})
  }
 }
 for(const length of [maxText,maxText+1]){
  const long=new LiveEnvelope()
  long.feed(JSON.stringify({root:{type:'Text',props:{text:'好'.repeat(length)}}}))
  assert.equal(long.invalid,length>maxText)
 }
}
setOpenOutputOverride(null)
