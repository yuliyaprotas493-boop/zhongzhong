// node scripts/check-creation-host.mjs — production kernel, in-memory fixtures.
// No model request, browser storage, or writes to player archives.
import assert from 'node:assert/strict'
import vue from '@vitejs/plugin-vue'
import { createServer } from 'vite'

const server = await createServer({configFile:false, plugins:[vue()], logLevel:'error',
  server:{ middlewareMode:true, watch:null, ws:false, hmr:false },
  optimizeDeps:{ noDiscovery:true, include:[] }})
const load = path => server.ssrLoadModule('/src/wanshi/'+path+'.ts')
try {
  const { creationRequestContract, assertCreationPayload } = await load('core/creationRequestContract')
  const { budgetRequest } = await load('core/requestBudget')
  const { GENRE_ORDER } = await load('text/genres')
  const { newGameState } = await load('types')
  const { newCtx } = await load('protocol/parser')
  const { parseAssistantV2Compositions, stampProtocol } = await load('genui/messageKernel')
  const { createReceipt, stampStoredReceipt } = await load('genui/isolation/replay')
  const { prepareCompositionSubmission } = await load('genui/submit')
  const { completeCreationSubmit, inspectCreation, collectCreationComposition, validateCreationFieldValues, CREATION_INTENT } = await load('genui/creationContract')
  const field = (type,name,props={}) => ({ type, props:{name,label:name,...props}, bind:{value:{state:name}} })
  const options = ['无名信','旧车票','钥匙'].map(label=>({label,value:label}))
  const wire = {schema:'wanshi-composition',version:1,state:{约定:'',随身物:[],要找的人:'',信任:0},
    root:{type:'Column',children:[
      field('Textarea','约定'),field('Checkbox','随身物',{options}),field('Input','要找的人'),
      field('Slider','信任',{min:0,max:10,step:1}),
    ]}}
  const fence = '```wanshi-ui\n'+JSON.stringify(wire)+'\n```'
  const expected = {约定:'明日傍晚\n在桥边等',随身物:'旧车票、钥匙',要找的人:'林舟',信任:'4'}
  const scope = {saveId:'test', messageId:'0', fenceIndex:0}
  for (const genre of GENRE_ORDER) {
    const required = creationRequestContract({genre})
    assert.ok(required.genui.includes('submitIntent') && !required.genui.includes('zzSend'))
    const {body} = budgetRequest({model:'offline',stream:true,max_tokens:4096},{required,tiers:[]},
      [{role:'user',content:'开始'}],[],35000)
    assertCreationPayload(JSON.stringify(body),required)
    assert.throws(()=>assertCreationPayload(JSON.stringify({messages:[{role:'system',
      content:required.contract+' '+CREATION_INTENT+' <<<widget'}]}),required))
    const state = newGameState(genre)
    const message = {role:'assistant',content:fence}
    stampProtocol(message)
    state.messages = [message]
    const save = {state,id:scope.saveId,name:'测试',savedAt:''}
    const store = new Map()
    const storage = {getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)}
    const mount = (reopening=false) => {
      const parsed = parseAssistantV2Compositions(fence,newCtx(state,0),{
        save,genre,messageId:scope.messageId,mode:'live',reopening,storage,isVisible:()=>true,
      },true)
      assert.ok(!parsed.failed,genre+' '+parsed.expressionDiagnostics.join('；'))
      assert.equal(parsed.compositions.length,1)
      return parsed.compositions[0]
    }
    const first = mount()
    assert.ok(!first.isolatedRecovery && first.receipt && first.state)
    assert.equal(inspectCreation(first.spec,genre).complete,true,genre)
    assert.equal(first.spec.root.children.at(-1).props.action.value,CREATION_INTENT)
    assert.equal(completeCreationSubmit(first.spec,genre),first.spec)
    const submit = part => prepareCompositionSubmission(part.spec,part.state,scope,save,genre,CREATION_INTENT)
    assert.equal(submit(first).ok,false,'no receipt yet')
    message.compositions = [stampStoredReceipt({validated:true,at:1},createReceipt(first.state).receipt)]
    for (const [key,value] of Object.entries({...expected,随身物:['旧车票','钥匙'],信任:4}))
      assert.equal(first.state.set(key,value),true,key)
    const result = submit(first)
    assert.ok(result.ok,result.errors.join('；'))
    assert.deepEqual({...result.answers},expected)
    assert.equal(message.content,fence,'do not rewrite model output')
    const again = mount(true)
    assert.equal(inspectCreation(again.spec,genre).complete,true)
    assert.deepEqual({...submit(again).answers},expected,'reopened draft must retain every edited field')
    message.compositions[0].submitted = JSON.stringify(result.answers)
    assert.equal(submit(first).ok,false,'already committed')
    assert.equal(inspectCreation(mount(true).spec,genre).complete,false,'no new grant on spent panels')
  }
  const unsafe = [
    x=>{x.state.约定='不能预填'}, x=>{x.state.装饰=''},
    x=>{x.root.children[1].bind.value.state='约定'}, x=>{x.root.children[0].props.disabled=true},
    x=>{x.root.when={literal:false}}, x=>{x.root.children.push({type:'Button',props:{label:'别的动作'}})},
    x=>{x.root.children.push(x.root.children[0])},
  ]
  for (const mutate of unsafe) {
    const doc = structuredClone(wire)
    mutate(doc)
    assert.equal(completeCreationSubmit(doc,'xianxia'),doc,'ambiguous fields or controls must not be promoted')
  }
  const full = completeCreationSubmit(wire,'wuxia')
  const gated = [
    x=>{x.root.children.at(-1).when={literal:false}},
    x=>{const button=x.root.children.pop();x.root.children.push({type:'Column',when:{literal:false},children:[button]})},
    x=>{x.root.children[0].when={literal:false}},
    x=>{x.root.children[0]={type:'Column',when:{literal:false},children:[x.root.children[0]]}},
    x=>{x.root.when={literal:false}},
    x=>{x.root.children.at(-1).when={op:'eq',args:[{ref:'约定'},{literal:'永远等不到'}]}},
  ]
  for (const mutate of gated) {
    const doc = structuredClone(full)
    mutate(doc)
    assert.equal(completeCreationSubmit(doc,'wuxia'),doc,'a guarded action must not be replaced')
    assert.equal(inspectCreation(doc,'wuxia').complete,false,'keep creation recovery available')
    assert.equal(collectCreationComposition(doc,doc.state,'wuxia').ok,false,'deny invisible submission')
  }
  const note = structuredClone(full)
  note.root.children.unshift({type:'Text',props:{text:'补充说明'},when:{literal:false}})
  assert.equal(inspectCreation(note,'wuxia').complete,true,'conditional prose does not block a visible submit')
  console.log('PASS',gated.length,'个整树条件控件与条件提交拦截；条件说明不误拒')
  const writes = [
    button=>{button.props.action.set={key:'约定',value:'未提交'}},
    button=>{button.props.action.set=[{key:'约定',value:'未提交'},{key:'信任',value:0}]},
    button=>{button.bind={action:{state:'约定'}}},
    button=>{button.props.action={type:'updateLocalState',key:'约定',value:'未提交'}},
  ]
  for (const mutate of writes) {
    const doc = structuredClone(full)
    mutate(doc.root.children.at(-1))
    assert.equal(completeCreationSubmit(doc,'wuxia'),doc)
    assert.equal(inspectCreation(doc,'wuxia').complete,false)
    assert.equal(collectCreationComposition(doc,doc.state,'wuxia').ok,false)
  }
  console.log('PASS',writes.length,'个单写、批写、动态动作与本地覆盖反例')
  // A legal model key need not be unique w.r.t. inherited object members.
  const ownField = { ...wire, state:{hasOwnProperty:''}, root:field('Radio','hasOwnProperty',{options}) }
  assert.equal(inspectCreation(completeCreationSubmit(ownField,'wuxia'),'wuxia').complete,true)
  assert.equal(validateCreationFieldValues('wuxia',{hasOwnProperty:'旧车票'},{options:{}}).ok,true)
  assert.equal(validateCreationFieldValues('wuxia',{随身物:'钥匙'},{options:{随身物:['旧车票']}}).ok,false)
  assert.match(validateCreationFieldValues('wuxia',{约定:'字'.repeat(203)}).errors[0],/约定.*200.*3/)
  console.log('PASS',GENRE_ORDER.length,'个题材：请求预算、漏按钮补全、绑定值提交、重开保留草稿与已提交拦截；',unsafe.length,'个不可补齐案例；同名键、非法选项与超长提示')
} finally { await server.close() }
