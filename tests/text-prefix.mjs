// Run from the project root: node tests/text-prefix.mjs (no network or persistent storage).
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build} from 'vite'
import vue from '@vitejs/plugin-vue'

const id=resolve('text-prefix-test.ts')
const source=`
export {newCtx} from './src/wanshi/protocol/parser'
export {GenuiMessageStream,parseAssistantV2Compositions} from './src/wanshi/genui/messageKernel'
export {checkComposition} from './src/wanshi/genui/validation'
export {renderComposition} from './src/wanshi/genui/renderer'
`
const out=await build({configFile:false,plugins:[vue(),{
  name:'text-prefix-test',resolveId(s){if(s===id)return id},load(s){if(s===id)return source}
}],logLevel:'silent',define:{'process.env.NODE_ENV':'"production"',__BUILD_ID__:'"test"'},build:{write:false,target:'es2023',lib:{entry:id,formats:['es']},minify:'oxc'}})
const code=out[0].output.find(x=>x.type==='chunk').code
const {newCtx,GenuiMessageStream,parseAssistantV2Compositions:parse,renderComposition,checkComposition}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))

const base=process.argv.includes('--baseline')
const leaf=(text,type='Text',extra={})=>({type,props:{text},...extra})
const col=(...children)=>({type:'Column',children})
const spec=(root,state={})=>({schema:'wanshi-composition',version:1,state,root})
const contents=v=>['```wanshi-ui',JSON.stringify(v),'```',''].join('\n')
const failed='界面内容无法显示。'
const closed=['甲🌱','乙。']
const cut=(children=closed.map(t=>leaf(t)),state={})=>contents(spec(col(...children,leaf('未完成')),state)).split('完成')[0]
let actions=0,writes=0,n=0,guarded=0
const storage={getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++}
function ctxFor(raw,phase='life'){
 return newCtx({phase,genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},
 messages:[{role:'assistant',protocol:2,content:raw}],decisions:[],dash:{items:[],people:[]},
 chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}},0)
}
function verify(ctx,result,expected){
 assert(result.failed)
 assert(!result.compositions.some(x=>x.kind==='composition'))
 assert(ctx.blocks.every(b=>b.type==='prose'))
 assert.deepEqual(ctx.blocks.map(b=>b.text),expected)
 n++
}
function complete(raw,expected,phase='life'){
 for(const mode of ['live','replay',null]){
   const ctx=ctxFor(raw,phase),before=JSON.stringify(ctx.state)
   const host=mode?{save:{id:'one',state:ctx.state},genre:'wuxia',messageId:'0',mode,storage,isVisible:()=>true,onIntent:()=>actions++}:undefined
   const r=parse(raw,ctx,host,true)
   verify(ctx,r,expected)
   assert.equal(JSON.stringify(ctx.state),before)
 }
}
function stream(raw,parts,expected,phase='life',preview=false){
 for(const stop of [true,false]){
  const ctx=ctxFor(raw,phase),before=JSON.stringify(ctx.state)
  const stream=new GenuiMessageStream(ctx,undefined,false,preview,preview,true)
  for(const chunk of parts)stream.push(chunk)
  if(stop)stream.finishPartial()
  else stream.push('',true)
  verify(ctx,{failed:stream.fenceFailed,compositions:stream.compositions},expected)
  assert.equal(JSON.stringify(ctx.state),before)
  if(preview&&phase==='life'&&!base)assert(stream.deferredComposition)
 }
}
const step=(s,k)=>Array.from({length:Math.ceil(s.length/k)},(_,i)=>s.slice(i*k,(i+1)*k))
for(const raw of [cut(),cut().replace('wanshi-ui','wanshi-composition').replace('\n','\r\n')]){
 const expected=base?[failed]:[...closed,failed]
 complete(raw,expected)
 for(let i=0;i<=raw.length;i++)stream(raw,[raw.slice(0,i),raw.slice(i)],expected)
 for(const k of [1,3,7,56,1024])stream(raw,step(raw,k),expected,'life',true)
 complete(raw,[],'character')
 stream(raw,step(raw,7),[],'character',true)
}
const good=leaf('前文')
const forbidden=[
 cut([]),cut([good,{type:'Unknown'}]),cut([good,{type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'确认行动'}}}]),
 cut([good,{type:'Text',bind:{text:{data:'player.秘密'}}}]),cut([good,{...good,when:{literal:false}}]),
 cut([good,{...good,repeat:'hidden'}]),cut([good],{x:1}),cut([good,leaf({object:'bad'})]),cut([good,leaf('[密]')]),
 cut([good,leaf('{"schema":1}')]),cut([good,leaf('甲\n乙')]),cut([good,leaf('<node>')]),cut([good,leaf('wanshi-ui')]),
 cut([good,leaf('长'.repeat(2001))]),cut().replace('"version":1','"version":2'),cut().replace('"version":1','"version":1,"version":1'),
 cut().replace('"Column"','"Row"'),cut().replace('"children"','"when":{"literal":false},"children"'),
 cut().replace('"children"','"action":{"type":"submitIntent"},"children"'),cut(Array.from({length:121},()=>good)),
 cut().replace('"schema"','"__proto__"')]
for(const raw of forbidden){
 complete(raw,[failed])
 stream(raw,step(raw,13),[failed])
 guarded++
}
const valid=contents(spec(col(good)))
const ctx=ctxFor(valid)
const r=parse(valid,ctx,{save:{id:'one',state:ctx.state},genre:'wuxia',messageId:'0',mode:'live',storage,isVisible:()=>true},true)
assert(!r.failed&&r.compositions[0]?.kind==='composition')
assert.equal(actions,0)
assert.equal(writes,0)
console.log(JSON.stringify({base,n,guarded,actions,writes,ok:true}))
