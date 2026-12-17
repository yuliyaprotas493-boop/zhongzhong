// Node 24 tests/core02-budget.mjs I05-reference-root — offline; synthetic data only.
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { registerHooks } from 'node:module'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import ts from 'typescript'

globalThis.fetch = () => { throw Error('test forbids network') }
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && !/\.(ts|js|mjs|json)$/.test(specifier)) {
      for (const ending of ['.ts', '/index.ts']) {
        const url = new URL(specifier + ending, context.parentURL)
        if (existsSync(url)) return { shortCircuit:true, url:url.href }
      }
    }
    return next(specifier, context)
  },
  load(url, context, next) {
    if (!url.endsWith('.ts')) return next(url, context)
    const source = ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
      compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext }
    }).outputText
    return { format:'module', source, shortCircuit:true }
  }
})
const root = new URL('../src/wanshi/', import.meta.url)
const load = path => import(new URL(path+'.ts',root))
const {newGameState} = await load('types')
const {requestContext,buildNamedSections,buildUserContext} = await load('core/prompt')
const {getTurnTools,directToolScopes,READ_TOOL_NAMES} = await load('core/tools')
const {listSkillSummaries} = await load('core/kernel/skills')
const {assembleContext} = await load('core/kernel/context')
const {toApiMessages} = await load('core/engine')
const {filterTurnHistory} = await load('core/turnKind')
const {assembleSituationSnapshot} = await load('core/awareness/wire')
// Freeze inputs at the actual assembleContext boundary, without running
// retries, world writes, compression, local storage or network requests.
function makeFixture(turns, reply = '', image = false) {
  const st = newGameState('xianxia')
  st.identityDraw = '散修'
  st.openingDraws = []
  if (turns) {
    st.phase = 'life'
    st.character = { 姓名:'白杨', 性别:'女', 年龄:'24', 灵根:'金' }
  }
  const user = text => ({role:'user', content:buildUserContext(text, st)})
  for (let i = 1; i <= turns; i++) {
    st.messages.push(user('走到渡口，看看是否有人。'), {
      role:'assistant',
      content:'第' + i + '日，' + '船停在石阶尽头。青篷下的人正在补网，脚边放着一盏油灯。\n'.repeat(turns > 20 ? 78 : 15)
    })
  }
  const text = turns ? '问一问渡船何时起航。' : '开始创角。'
  const prior = st.messages.at(-1)?.content ?? ''
  st.messages.push({ ...user(text), ...(image ? {images:['data:image/png;base64,'+'A'.repeat(500000)]} : {}) })
  const window = st.messages.slice(-24)
  const history = toApiMessages(filterTurnHistory(window,window.length-1))
  const loaded = new Set(READ_TOOL_NAMES)
  if (reply) loaded.add('read_chronicle')
  const {names, tools} = getTurnTools(loaded, st.genre, st.phase)
  const scopes = directToolScopes(st.genre, st.phase)
  const situation = assembleSituationSnapshot(st, {text,slotId:'fixture',attemptId:'fixture',toolNames:[...names], directScopes:scopes})
  const context = requestContext(st, false, 'A', text, prior, [], undefined, names, scopes, listSkillSummaries(), 'off', undefined, text)
  if (situation?.budgeted.text) context.required.situation = situation.budgeted.text
  const sections = buildNamedSections(context.required,context.tiers)
  const base = {model:'offline-fixture',stream:true,stream_options:{include_usage:true},reasoning_effort:'low',max_tokens:32768,tools,tool_choice:'auto'}
  const rounds = reply ? [{
    call:{role:'assistant',content:'',tool_calls:[{id:'a',type:'function',function:{name:'read_chronicle',arguments:'{}'}}]},
    replies:[{role:'tool',tool_call_id:'a',content:reply}]
  }] : []
  return {base,context,history,rounds,limit:35000,sections}
}
function count(fn) {
  const stringify = JSON.stringify, encode=TextEncoder.prototype.encode
  const work={serializations:0,jsonChars:0,encodeCalls:0,encodeChars:0}
  JSON.stringify = function(...args) {
    const s=stringify.apply(this,args)
    work.serializations++
    work.jsonChars+=s?.length??0
    return s
  }
  TextEncoder.prototype.encode = function(s) {
    work.encodeCalls++
    work.encodeChars+=s.length
    return encode.call(this,s)
  }
  try { fn(); return work } finally { JSON.stringify=stringify; TextEncoder.prototype.encode=encode }
}
const {GAME_TOOL_REGISTRATIONS}=await load('core/kernel/toolRegistry')
const readChronicle=GAME_TOOL_REGISTRATIONS.find(tool=>tool.name==='read_chronicle').handler
const doc = newGameState('xianxia')
doc.phase='life'
doc.chronicle={'渡口簿':Array.from({length:100},(_,i)=>'第'+(i+1)+'日，'+'三月十五，旧渡口的木船打烊了。'.repeat(22)).join('｜')}
const args100={book:'渡口簿',line_from:1,line_to:100}
const read100=readChronicle(doc,args100,{})
assert.equal(read100.split('\n').length,101)
const fromTool = makeFixture(3,read100)
fromTool.rounds[0].call.tool_calls[0].function.arguments=JSON.stringify(args100)
const cases = {
  fromTool,
  create:makeFixture(0), normal:makeFixture(3), long:makeFixture(1000),
  tool:makeFixture(3,'河道已修复，石桥改为摆渡，白天通行。\n'.repeat(50)),
  image:makeFixture(3,'',true),
  // Deliberately pathological reply under 35k chars; NOT claiming that the
  // named tool normally returns this many lines. Exercise budget handling.
  clipped:makeFixture(3,'三月十五，旧渡口的木船打烊了。\n'.repeat(2100))
}
const hash = obj => createHash('sha256').update(JSON.stringify(obj)).digest('hex')
const test = await load('core/requestBudget')
assert.ok(process.argv[2], 'pass untouched I05 source root');
const refRoot = process.argv[2] && pathToFileURL(resolve(process.argv[2],'src/wanshi/core')+'/')
const ref = refRoot && await import(new URL('requestBudget.ts', refRoot))
const refAsm = refRoot && (await import(new URL('kernel/context.ts',refRoot))).assembleContext
const report = { node:process.version, reference:!!ref, scenarios:{} }
function benchmark(input,n) {
  const a = [], b = []
  function run(fn,result) {
    const start = performance.now()
    for(let j=0;j<n;j++) fn(input)
    result.push((performance.now()-start)/n)
  }
  for(let i=0;i<5;i++) { refAsm(input); assembleContext(input) }
  for(let i=0;i<21;i++) {
    if(i%2) run(refAsm,a)
    run(assembleContext,b)
    if(!(i%2)) run(refAsm,a)
  }
  function quantiles(raw) {
    const sorted = [...raw].sort((a,b)=>a-b)
    return { median:sorted[10], p95:sorted[19], raw }
  }
  return {callsPerSample:n, baselineMs:quantiles(a), patchedMs:quantiles(b)}
}
for (const [name,input] of Object.entries(cases)) {
  const x = assembleContext(input)
  const body = JSON.stringify(x.body)
  const r = report.scenarios[name] = {
    inputMessages:input.history.length, outputMessages:x.messages.length,
    bodyBytes:Buffer.byteLength(body),bodyChars:body.length,
    toolReplyChars:input.rounds[0]?.replies[0].content.length??0,
    fittedToolReplyChars:x.messages.find(m=>m.role==='tool')?.content.length??0,
    bodyHash:hash(x.body), allHash:hash(x), patched:count(()=>assembleContext(input))
  }
  assert.equal(x.total.bytes + x.total.imageBytes - (x.total.imageBytes ? '[image]'.length : 0),r.bodyBytes)
  assert.equal(x.total.chars <= input.limit,true)
  if (refAsm) {
    const oracle=refAsm(input)
    assert.equal(JSON.stringify(x),JSON.stringify(oracle),name)
    assert.deepEqual(Buffer.from(body), Buffer.from(JSON.stringify(oracle.body)),name+' wire bytes')
    r.baseline=count(()=>refAsm(input))
    r.time=benchmark(input,name==='clipped'||name==='fromTool'?1:6)
  }
}
// Frozen I05 differential oracle for escaping, repeated references, summary pinning,
// tail reservations, mixed media, approval order, tool pairing, overflows.
let seed=0x137
const rnd = n => ((seed=Math.imul(seed,1664525)+1013904223>>>0)%n)
const glyphs = ['\x00','\n','\r','\t','𠀀','\ud800','\udfff','中','é','a','"','\\','\u007f','\u0080','\u07ff','\u0800','']
const str = n => Array.from({length:n},()=>glyphs[rnd(glyphs.length)]).join('')
const digest = createHash('sha256')
function capture(mod, args) {
  try { return JSON.stringify(mod.budgetRequest(...args)) }
  catch (e) {return 'error:'+e.name+':'+e.message}
}
let errors=0
const N = 3000
for (let j=0; j<N; j++) {
  const image = {image_url:{url:str(10),detail:'low'}}
  const value = [{x:str(100)}, image]
  const m = test.measureText(value)
  const text = JSON.stringify([value[0],{image_url:{url:'[image]',detail:'low'}}])
  const ascii = text.replace(/[^\x00-\x7f]/gu, '').length
  assert.deepEqual(m,{chars:text.length,bytes:Buffer.byteLength(text),imageBytes:Buffer.byteLength(image.image_url.url),
    estimatedTokens:Math.ceil(ascii/4+text.length-ascii)})
  if(ref) assert.deepEqual(m,ref.measureText(value))
  const history = Array.from({length:rnd(12)},(_,i)=>({role:'assistant',content:(!i&&rnd(2)?test.COMPACTION_SUMMARY_PREFIX:'')+str(rnd(100))}))
  if (history.length && rnd(2)) history.push(history[0])
  history.push({role:'user',content:rnd(2)?[image,{text:str(50)}]:str(20)})
  const rounds = Array.from({length:rnd(4)},(_,i)=>({
    call:{role:'assistant',content:'',tool_calls:[{id:i,name:'read_history'}]},
    replies:Array.from({length:1+rnd(3)},(_,k)=>({role:'tool',tool_call_id:i+'-'+k,content:str(rnd(500)).repeat(1+rnd(3))})),
    deferred:rnd(2)?[{role:'user',content:str(20)}]:[]
  }))
  const context = {required:{ruling:str(32),contractFinal:str(8)},priorityCount:rnd(2),
    tiers:[{key:'notes',heading:'记',lines:[str(100),str(30),str(30)],reserveTail:rnd(2),max:100+rnd(300)}]}
  const limit = [35000,50000,80000,100000,rnd(3000),7000+rnd(4500),rnd(2000)][j%7]
  const args = [{model:'fixture'},context,history,rounds,limit]
  const result = capture(test,args)
  if(result.startsWith('error:')) errors++
  if(ref) assert.equal(result,capture(ref,args),'case '+j)
  digest.update(result+'\n')
}
report.random = {cases:N,errors,digest:digest.digest('hex')}
assert.ok(ref && report.random.cases===3000, 'differential oracle required')
// Raw JSON strings can contain unpaired UTF-16 code units. Ordinary
// JSON.stringify escapes them, but JSON.rawJSON bypasses that normalisation.
const surrogateCases=['\uD800','\uDEAD','\uD800\uDEAD','𐐀','\uD800𐐀\uD800','𐐀\uDC00','\uDC00\uD800']
const rawCases=[]
for(const c of surrogateCases) {
  const raw=typeof JSON.rawJSON==='function' ? JSON.rawJSON('"'+c+'"') : c
  for(const v of [raw,{content:c},{image_url:{url:c}}]) {
    const a=ref.measureText(v),b=test.measureText(v)
    assert.deepStrictEqual(b,a)
    rawCases.push({input:c,raw:typeof JSON.isRawJSON==='function'&&JSON.isRawJSON(v),a,b})
  }
}
report.surrogates=rawCases
assert.equal(report.random.digest,'9df2a7362220fe2e1d2557d5e8bb65fe7f7ea95babcb3c617f7c3cad53def7f7')
console.log(JSON.stringify(report,null,2))
