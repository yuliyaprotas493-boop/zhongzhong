// Run from the project root: node tests/text-leaf.mjs (no network or persistent storage).
// Semantics under test (binding tolerance + node-level pruning): a bad text
// leaf is pruned/degraded on its own, siblings survive, unsafe payloads never
// reach the rendered spec; whole-envelope rejection remains only where the
// authority layer requires it (e.g. replay without a validated receipt).
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {build} from 'vite'
import vue from '@vitejs/plugin-vue'

const id=resolve('text-leaf-test.ts')
const source=`
export {newCtx} from './src/wanshi/protocol/parser'
export {GenuiMessageStream,parseAssistantV2Compositions} from './src/wanshi/genui/messageKernel'
export {checkComposition} from './src/wanshi/genui/validation'
export {renderComposition} from './src/wanshi/genui/renderer'
`
const out=await build({configFile:false,plugins:[vue(),{
  name:'text-leaf-test',resolveId(s){if(s===id)return id},load(s){if(s===id)return source}
}],logLevel:'silent',define:{'process.env.NODE_ENV':'"production"',__BUILD_ID__:'"test"',__RUST_GENUI_ENABLED__:'false',__SGR_AUDIT_ENABLED__:'false',__EGI_RUST_ENABLED__:'false',__HOME_GENRES__:'[]'},build:{write:false,target:'es2023',lib:{entry:id,formats:['es']},minify:'oxc'}})
const code=out[0].output.find(x=>x.type==='chunk').code
const {newCtx,GenuiMessageStream,parseAssistantV2Compositions:parse,renderComposition,checkComposition}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'))

const base=process.argv.includes('--baseline')
const leaf=(text,type='Text',extra={})=>({type,props:{text},...extra})
const col=(...children)=>({type:'Column',children})
const spec=(root,state={})=>({schema:'wanshi-composition',version:1,state,root})
const contents=v=>['```wanshi-ui',JSON.stringify(v),'```',''].join('\n')
const triple=child=>col(leaf('甲'),child,leaf('乙'))
const local='此处文字无法显示。'
const rawTag='勿显示私有内容'
const unsafe={object:rawTag}
const store={getItem:()=>null,setItem:()=>{},removeItem:()=>{}}
function run(v,{phase='life',mode='live',receipt=false}={}){
 const content=contents(v)
 const state={phase,genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},
 messages:[{role:'assistant',protocol:2,content,compositions:receipt?[{validated:true,at:1}]:[]}],
 decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}}
 const host={save:{id:'one',state},genre:'wuxia',messageId:'0',mode,storage:store,isVisible:()=>true}
 const final=parse(content,newCtx(state,0),host,true)
 assert.equal(state.messages[0].content,content)
 assert(!JSON.stringify(final.blocks).includes(rawTag))
 // The rendered spec (not the preserved raw source) must never carry the
 // unsafe payload.
 for(const c of final.compositions)if(c.spec)assert(!JSON.stringify(c.spec).includes(rawTag))
 return final
}
function valid(r){
 assert.equal(r.failed,false,JSON.stringify(r.compositions.map(x=>x.errors)))
 const p=r.compositions[0]
 assert.equal(p.kind,'composition')
 return p
}
function closed(r,noText=false){
 assert(r.failed)
 assert(!r.compositions.some(p=>p.kind==='composition'))
 if(noText)assert.equal(r.blocks.length,0)
 else assert.equal(r.blocks[0]?.text,'界面内容无法显示。')
}
const texts=p=>p.spec.root.children.map(k=>k.props.text)
const types=['Text','Label','Caption','Quote','Emphasis','Title']
let cases=0
for(const type of types)for(const bad of [unsafe,[unsafe]]){
 const v=spec(triple(leaf(bad,type,{id:'item'})))
 // Direct renderer entry still rejects the unsafe leaf outright.
 assert.equal(renderComposition(structuredClone(v),'').ok,false)
 // checkComposition prunes just that node (in place on the clone) and the
 // remaining tree validates; the unsafe payload is gone from the spec.
 const checked=structuredClone(v),chk=checkComposition(checked,{})
 if(base)assert.equal(chk.ok,false)
 else{
  assert.equal(chk.ok,true)
  assert(chk.pruned?.some(p=>p.type===type&&p.action==='pruned'),JSON.stringify(chk.pruned))
  assert.deepEqual(checked.root.children.map(k=>k.props.text),['甲','乙'])
  assert(!JSON.stringify(checked).includes(rawTag))
 }
 // Character phase: bad leaf pruned, siblings survive (no whole-tree loss).
 if(base)closed(run(v,{phase:'character'}),true)
 else assert.deepEqual(texts(valid(run(v,{phase:'character'}))),['甲','乙'])
 // Replay without a validated receipt still refuses the whole envelope.
 closed(run(v,{mode:'replay'}))
 for(const mode of ['live','replay']){
  const r=run(v,{mode,receipt:true})
  if(base)closed(r)
  else if(mode==='live'){
   // Live path prunes the bad leaf; siblings keep their text.
   const part=valid(r)
   assert.deepEqual(texts(part),['甲','乙'])
   assert.equal(part.raw,contents(v))
   assert.equal(checkComposition(part.spec,{}).ok,true)
  }else{
   // Replay keeps the historical shape: leaf repaired in place with the
   // local placeholder, id/type preserved.
   const part=valid(r),kids=part.spec.root.children
   assert.deepEqual(kids.map(k=>k.props.text),['甲',local,'乙'])
   assert.equal(kids[1].id,'item');assert.equal(kids[1].type,type)
   assert.equal(part.raw,contents(v))
   assert.equal(checkComposition(part.spec,{}).ok,true)
  }
 }
 assert.equal(renderComposition(structuredClone(v),'').ok,false)
 cases++
}
const bad=leaf(unsafe)
const nested=spec(col(leaf('外甲'),triple(bad),leaf('外乙')))
if(base)closed(run(nested))
else assert.deepEqual(valid(run(nested)).spec.root.children[1].children.map(k=>k.props.text),['甲','乙'])
const known=spec(triple(leaf('正文🌿')))
const knownPart=valid(run(known))
assert.deepEqual(texts(knownPart),['甲','正文🌿','乙'])
assert.equal(knownPart.spec.root.props.gap,2)
// Unknown type with plain string text degrades to Text, preserving the text;
// unknown type carrying an unsafe payload degrades to a type-only placeholder without leaking it (open-output).
assert.deepEqual(texts(valid(run(spec(triple({type:'MissingKind',props:{text:'新式文字'}}))))),['甲','新式文字','乙'])
assert.deepEqual(texts(valid(run(spec(triple({type:'MissingKind',props:{text:unsafe}}))))),['甲','部分界面暂不可用','乙'])
// Root itself bad: only that node is pruned, leaving an empty column.
const rootBad=valid(run(spec(bad)))
assert.equal(rootBad.spec.root.type,'Column')
assert(!rootBad.spec.root.children?.length)
// when/state on the bad leaf no longer doom the tree; the leaf is pruned.
assert.deepEqual(texts(valid(run(spec(triple({...bad,when:{literal:true}}))))),['甲','乙'])
assert.deepEqual(texts(valid(run(spec(triple({...bad,state:{x:'1'}}))))),['甲','乙'])
// Over-long text is truncated to the limit, not rejected.
const longText=valid(run(spec(triple(leaf('长'.repeat(17000)))))).spec.root.children[1].props.text
assert.equal(longText.length,16000);assert(longText.endsWith('…')) // 放开限额 16000
// Reversed slider bounds: the writable control is disabled to a placeholder
// (siblings survive); a well-formed slider passes through untouched.
const slider={type:'Slider',props:{name:'n',min:9,max:1,step:1}}
const sliderKids=valid(run(spec(col(leaf('甲'),slider,leaf('乙'))))).spec.root.children
if(base)assert.equal(sliderKids[1].props.max,100)
else{
 assert.deepEqual(sliderKids.map(k=>k.type),['Caption','Text']) // 相邻中文标签被宿主认领（创角美观波）
 assert.equal(sliderKids[0].props.text,'甲（暂不可用）')
}
const okSlider=valid(run(spec(col(leaf('甲'),{type:'Slider',props:{name:'n',min:1,max:9,step:1}},leaf('乙'))))).spec.root.children[0]
assert.deepEqual(okSlider.props,{name:'n',min:1,max:9,step:1,label:'甲'}) // 相邻标签认领
if(base)closed(run(spec(col(bad,slider,leaf('乙')))))
else assert.deepEqual(valid(run(spec(col(bad,slider,leaf('乙'))))).spec.root.children.map(k=>k.type),['Caption','Text'])
// Out-of-range maxLength is dropped, the Input itself survives.
const inputKids=valid(run(spec(col(bad,{type:'Input',props:{name:'n',maxLength:30000}},leaf('乙'))))).spec.root.children
assert.deepEqual(inputKids.map(k=>k.type),['Input','Text'])
assert.deepEqual(inputKids[0].props,{name:'n'}) // maxLength 超放开上限 16000 被移除
// Unauthorized image degrades to a text placeholder; no Image/src remains.
const imagePart=valid(run(spec(col(bad,{type:'Image',props:{src:'no-asset',alt:'无'}},leaf('乙')))))
assert.deepEqual(imagePart.spec.root.children.map(k=>k.type),['Caption','Text'])
assert(!JSON.stringify(imagePart.spec).includes('"src"'))
// Node-count limit truncates instead of rejecting the tree.
const manyKids=valid(run(spec(col(bad,...Array.from({length:620},()=>leaf('多')))))).spec.root.children
assert.equal(manyKids.length,598) // 放开节点预算 600
assert(manyKids.every(k=>k.props.text==='多'))
// Unauthorized submit intent: button disabled to placeholder, the intent is
// not executable and does not remain anywhere in the rendered spec.
const action={type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'落笔定命'}}}
const actionPart=valid(run(spec(col(bad,action,leaf('乙')))))
assert.deepEqual(actionPart.spec.root.children.map(k=>k.type),['Caption','Text'])
assert(!JSON.stringify(actionPart.spec).includes('submitIntent'))
assert(!JSON.stringify(actionPart.spec).includes('落笔定命'))
// Hidden (when:false) bad leaf is pruned too; declared state is preserved.
const conditional=valid(run(spec(triple({...bad,when:{ref:'show'}}),{show:false})))
assert.deepEqual(texts(conditional),['甲','乙'])
assert.deepEqual(conditional.spec.state,{show:false})
for(const step of [1,3,23,1024]){
 const ctx=newCtx({phase:'life',messages:[]})
 const stream=new GenuiMessageStream(ctx,undefined,false,true,true,true)
 const source=contents(nested)
 for(let i=0;i<source.length;i+=step)stream.push(source.slice(i,i+step))
 stream.push('',true)
 assert.equal(stream.fenceFailed,base)
 if(!base)assert.deepEqual(stream.compositions[0].spec.root.children[1].children.map(k=>k.props.text),['甲','乙'])
}
console.log(JSON.stringify({base,cases,ok:true,chunkSizes:[1,3,23,1024]}))
