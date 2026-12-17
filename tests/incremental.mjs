import {LiveEnvelope} from '../src/wanshi/genui/liveEnvelope.ts'
import {parseStreamPartialEnvelope} from '../src/wanshi/genui/streamPartial.ts'
import {saveBlockState,loadBlockState,clearBlockState} from '../src/wanshi/genui/interactionStore.ts'
import assert from 'node:assert/strict'
const spec={schema:'wanshi-composition',version:1,state:{amount:1.5,ok:true,flag:null},root:{type:'Column',children:Array.from({length:50},(_,i)=>({type:'Text',props:{text:i+'雪落在街上。'.repeat(8)+' \\ " \n'}}))}}
const source=JSON.stringify(spec)
for(const step of [1,7,64,source.length]){
  let preview, count=0
  const parser=new LiveEnvelope()
  for(let i=0;i<source.length;i+=step){
    parser.feed(source.slice(i,i+step))
    const snapshot=parser.take()
    if(snapshot){count++;preview=snapshot.value}
  }
  assert.equal(parser.scanned,source.length)
  assert.deepEqual(preview,spec)
  // 每节点至多两帧：骨架类型写完一帧 + 节点闭合一帧。
  assert(count<=spec.root.children.length*2+3)
  console.log({step,scanned:parser.scanned,frames:count})
}
const broken=new LiveEnvelope()
broken.feed('{"root":{"type":"Text","props":{"text":"unfinished')
assert(!broken.take().value)
broken.feed('"}}}bad')
assert(broken.invalid && !broken.take())
let costs=[]
for(const mode of ['before','after']){
 const parser=new LiveEnvelope()
 const start=performance.now()
 let reads=0
 for(let i=0;i<source.length;i+=8){
  if(mode==='before'){
   const prefix=source.slice(0,i+8)
   parseStreamPartialEnvelope(prefix)
   reads+=prefix.length
  }else{parser.feed(source.slice(i,i+8));parser.take()}
 }
 costs.push([mode,Math.round(performance.now()-start),reads||parser.scanned])
}
console.log('parser ms, input units',costs)
const store=new Map()
const writes=[]
const storage={setItem(k,v){store.set(k,v);writes.push(k)},getItem:k=>store.get(k)??null,removeItem:k=>store.delete(k)}
storage.setItem('wanshi.genui.v1',JSON.stringify({order:['a','b'],blocks:{a:{fields:{x:'old'}},b:{locked:true}}}))
assert.equal(loadBlockState('a',storage).fields.x,'old')
saveBlockState('a',{fields:{x:'new'}},storage)
writes.length=0
saveBlockState('a',{fields:{x:'final'}},storage)
saveBlockState('a',{fields:{x:'final'}},storage)
assert.deepEqual(writes,['wanshi.genui.v2.block:a'])
clearBlockState('a',storage)
assert.equal(loadBlockState('a',storage),null)
assert.equal(loadBlockState('b',storage).locked,true)
console.log('draft migration ok')
