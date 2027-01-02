import {pathToFileURL} from 'node:url'
// Isolated browser contract test, not a model run. Intercept every request
// outside the local build. The deliberately incomplete form has no button.
import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {preview} from 'vite'
import puppeteer from 'puppeteer-core'

const {buildId}=JSON.parse(await readFile('dist/version.json','utf8'))
const legacy=process.argv.includes('--legacy')
const portable=process.argv.includes('--portable')
const quick=process.argv.includes('--quick')
const mortal=process.argv.includes('--mortal')
const width=Number(process.env.PHONE_WIDTH||390)
const random=mortal&&(quick||process.argv.includes('--random'))
const folder='release-evidence/'+buildId+(mortal?'/mortal-'+width+(quick?'-quick':random?'-random':'')+(portable?'-file':''):legacy?'/entry-contract':'/entry-identity')
await mkdir(folder,{recursive:true})
const site=await preview({configFile:false,preview:{host:'127.0.0.1',port:0},logLevel:'error'})
const local=portable?pathToFileURL('Zhongzhong.html').href:site.resolvedUrls.local[0]
const fields=mortal?(random?{}:{姓名:'陈禾',年龄:'17',性别:'女',灵根:'三灵根',出身:'在山口替过路人补鞋，跟舅父长大',内在性格:'仁善',外在性格:'护短'}):legacy?{姓名:'陶然',约定:'雨停之前去接小满'}:{姓名:'陶然',性别:'女'}
const form={schema:'wanshi-composition',version:1,state:{姓名:'',约定:''},root:{type:'Column',
  children:Object.keys(fields).map(name=>({type:'Input',props:{name,label:name},bind:{value:{state:name}}}))}}
const replies=['```wanshi-ui\n'+JSON.stringify(form)+'\n```','屋檐下，小满把伞递过来。','门关上了。\n[终] 归途 :: 两人一起回家。']
const calls=[],errors=[]
if(!legacy)replies.shift()
if(random)replies[0]+='\n[角色] 年龄 :: 19\n[角色] 出身 :: 住在东街的船工家'
let browser,page
try {
  browser=await puppeteer.launch({protocolTimeout:16000,...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'})})
  page=await browser.newPage()
  await page.setViewport({width,height:844,isMobile:true,hasTouch:true})
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
  await page.setRequestInterception(true)
  page.on('request',req=>{
    if (req.url().startsWith(local)||/^(data|blob):/.test(req.url())) return req.continue()
    if (req.url()==='https://model.invalid/v1/chat/completions') {
      const headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
      if(req.method()==='OPTIONS')return req.respond({status:204,headers})
      if(req.method()==='POST' && calls.length<replies.length){
        const content=replies[calls.length]
        calls.push(JSON.parse(req.postData()))
        const packets=[{delta:{content},finish_reason:null},{delta:{},finish_reason:'stop'}]
        const body=packets.map(choice=>'data: '+JSON.stringify({choices:[{index:0,...choice}]})+'\n\n').join('')+'data: [DONE]\n\n'
        return req.respond({status:200,headers,contentType:'text/event-stream',body})
      }
    }
    errors.push(req.method()+' '+req.resourceType())
    return req.abort()
  })
  await page.evaluateOnNewDocument(()=>localStorage.setItem('wanshi.apis.v1',JSON.stringify({activeId:'fixture',
    items:[{id:'fixture',name:'fixture',url:'https://model.invalid/v1',key:'offline-fixture-only',model:'offline',enabled:true}]})))
  await page.goto(local)
  const tap=sel=>page.locator(sel).click()
  const visible=text=>page.waitForFunction(t=>document.body.innerText.includes(t),{},text)
  const shot=name=>page.screenshot({path:folder+'/'+name+'.png'})
  if(mortal&&quick) {
    await tap('[aria-label="探索互动故事"]')
    await tap('[data-genre="xianxia"]')
    await tap('.catalog-dialog footer button.quick')
  } else if(mortal) {
    await tap('[aria-label="探索互动故事"]')
    await tap('[data-genre="xianxia"]')
    await tap('.catalog-dialog footer button:not(.quick)')
    const card='.mortal-opening'
    await page.waitForSelector(card)
    assert.equal(calls.length,0)
    const read=()=>page.$eval(card,form=>Object.fromEntries(new FormData(form)))
    const initial=await read()
    assert.deepEqual(Object.keys(initial),['姓名','年龄','性别','灵根','出身','内在性格','外在性格'])
    assert.equal(initial.出身,'')
    assert.equal(initial.灵根,'')
    assert.equal(await page.$$eval('.mortal-opening button',buttons=>buttons.length),1)
    assert(await page.$eval(card,f=>f.scrollWidth<=f.clientWidth && f.getBoundingClientRect().right<=innerWidth))
    await shot('entry')
    if(!random){
      const age=card+' [name="年龄"]'
      await tap(age)
      await page.keyboard.sendCharacter('999')
      await tap(card+' button')
      await visible('须填写')
      assert.equal(calls.length,0)
      for(const [field,value] of Object.entries(fields)){
        const node=card+' [name="'+field+'"]'
        if(['性别','灵根'].includes(field))await page.select(node,value)
        else {
          await tap(node)
          await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control')
          await page.keyboard.sendCharacter(value)
        }
      }
    }
    const expected=random?initial:fields
    assert.deepEqual(await read(),expected)
    if(!random){
      const saved=await page.evaluate(()=>Object.entries(localStorage).filter(([k])=>k.startsWith('wanshi.creation.draft.')&&k.endsWith(':manual:identity')).map(([,v])=>JSON.parse(v).values))
      assert.deepEqual(saved,[fields])
    }
    if(portable&&!random&&process.argv.includes('--missing-local-draft')){
      // Only this fresh test profile. Simulate file: returning no draft on refresh.
      await page.evaluate(()=>{for(const key of Object.keys(localStorage))if(key.startsWith('wanshi.creation.draft.')&&key.endsWith(':manual:identity'))localStorage.removeItem(key)})
    }
    for(let n=0;n<Number(process.env.RELOADS||1);n++){
      await page.reload()
      await page.waitForSelector(card)
      assert.deepEqual(await read(),expected)
      assert.equal(calls.length,0)
      console.log('PASS draft reload',n+1)
    }
    await shot('filled')
    assert.equal(calls.length,0)
    await tap(card+' button')
  } else if(legacy) {
    await page.evaluate(()=>{
      const state={genre:'criminal-investigation',phase:'character',step:1,character:{},stats:{},decisions:[],
        dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,messages:[{role:'assistant',content:'请重新确认。'}]}
      localStorage.setItem('wanshi.saves.v1',JSON.stringify({activeId:'old',slots:[{id:'old',name:'旧档',state,savedAt:new Date().toISOString()}]}))
    })
    await page.reload()
    await tap('button::-p-text(重新生成创角表单)')
    await visible('确认人物，进入故事')
    const inputs=await page.$$('.feed input')
    assert.equal(inputs.length,2)
    for(const [i,val] of Object.values(fields).entries()) {await inputs[i].tap();await page.keyboard.sendCharacter(val)}
    await shot('filled')
    await tap('button::-p-text(确认人物，进入故事)')
    assert.ok(calls[0].messages[0].content.includes('submitIntent'))
  } else {
    await tap('[aria-label="探索互动故事"]')
    await tap('[data-genre="criminal-investigation"]')
    await tap('.catalog-dialog footer button:not(.quick)')
    const name='.identity-opening input[name=姓名]'
    await tap(name)
    await page.keyboard.down('Control');await page.keyboard.press('a');await page.keyboard.up('Control')
    await page.keyboard.sendCharacter(fields.姓名)
    await tap('.identity-opening input[value="女"]')
    await page.reload()
    await page.waitForSelector(name)
    assert.deepEqual(await page.$$eval('.identity-opening input',els=>els.map(e=>[e.name,e.value,e.checked])),
      [['姓名','陶然',false],['性别','男',false],['性别','女',true]])
    assert.equal(calls.length,0)
    await shot('filled')
    await tap('.identity-opening button')
  }
  await visible(replies.at(-2).split('\n')[0])
  assert.equal(calls.length,replies.length-1)
  for(const val of Object.values(fields)) assert.ok(JSON.stringify(calls.at(-1).messages.at(-1)).includes(val),val)
  if(mortal){
    const first=JSON.parse(calls[0].messages.at(-1).content)
    assert(first.创角进度.姓名 && first.创角进度.性别)
    if(random) assert(!first.创角进度.出身)
    else assert.deepEqual(first.创角进度,fields)
    if(process.env.CAPTURE_PROMPT)await (await import('node:fs/promises')).writeFile(folder+'/system.txt',calls[0].messages[0].content)
    assert.match(calls[0].messages[0].content,/原创修仙世界/)
    assert.match(calls[0].messages[0].content,/900–1500/)
    assert.doesNotMatch(calls[0].messages[0].content,/新目标、期限、代价三者齐备/)
    assert.doesNotMatch(calls[0].messages[0].content,/初始机缘|九取|本局抽定身份|当前开局底牌/)
    console.log('PASS seven-field host and first request')
  } else console.log('PASS opening contains both fields; reloading')
  await page.waitForSelector('.chat-send')
  await page.reload({waitUntil:'domcontentloaded'})
  await visible(replies.at(-2).split('\n')[0])
  assert.equal((await page.$$('.feed input')).length,0,'consumed form reopened')
  await shot('restored')
  await tap('#story-action')
  const lastAction='我心里默念“春分”，接过伞，和她回家。这一局到此结束。'
  await page.keyboard.sendCharacter(lastAction)
  await tap('button[aria-label="发送"]')
  await visible('归途')
  // The ending can be visible before the candidate is durably committed.
  await page.waitForSelector('.chat-send')
  await page.reload({waitUntil:'domcontentloaded'})
  await visible('归途')
  assert.equal(calls.length,replies.length)
  const wire=JSON.parse(calls.at(-1).messages.at(-1).content)
  assert.match(wire.本轮收束协议_非玩家发言,/\[终\] 结局标题 :: 一句话终局原因/)
  assert.equal(wire.玩家输入,lastAction)
  assert.match(wire.本幕裁定_非玩家发言.各人处境.本次输入,/实际接触/)
  if(mortal){
    const initial=JSON.parse(calls[0].messages.at(-1).content).创角进度
    assert.deepEqual(wire.创角进度, random?{...initial,年龄:'19',出身:'住在东街的船工家'}:initial)
    assert.doesNotMatch(calls.at(-1).messages[0].content,/请直接给我一张创角卡|不要求补填或再次确认/)
  } else assert.match(calls.at(-1).messages[0].content,/发出不等于读过/)
  console.log('PASS live request path: private thought stays in player action; individual perspective rule attached')
  assert.deepEqual(errors,[])
  await shot('end')
  console.log('PASS isolated fixture:',mortal?'cultivation':legacy?'recovery with missing submit':'name + gender only','→ committed fields → reload → ending → reload',buildId)
} catch(e) {
  console.error('requests:',calls.length,'errors:',errors,e.message)
  if(page){console.error(await page.evaluate(()=>document.body.innerText.slice(-350)).catch(()=>''));await page.screenshot({path:folder+'/failure.png'}).catch(()=>{})}
  throw e
} finally {await browser?.close();await site.close()}
