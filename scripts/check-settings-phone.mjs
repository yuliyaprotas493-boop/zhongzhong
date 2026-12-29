// Isolated mobile settings regression against the production build. No live services or user profile.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { createServer, preview } from 'vite'

const {buildId}=JSON.parse(await readFile('dist/version.json','utf8'))
const folder='release-evidence/'+buildId+'/settings-phone'
await mkdir(folder,{recursive:true})
const site=await preview({configFile:false,preview:{host:'127.0.0.1',port:0},logLevel:'error'})
const url=site.resolvedUrls.local[0]
const failures=[]
const report={buildId,views:[],gestures:[],failures}
let browser
try {
  browser=await puppeteer.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
    args:['--disable-background-networking','--disable-sync','--no-first-run'],
  })
  async function newPhone(){
    const ctx=await browser.createBrowserContext()
    const p=await ctx.newPage()
    p.setDefaultTimeout(8000)
    p.on('pageerror',e=>failures.push(e.message))
    await p.setRequestInterception(true)
    p.on('request',req=>{
      if(req.method()!=='GET' || (/^https?:/.test(req.url()) && !req.url().startsWith(url))){
        failures.push(req.method()+' '+req.resourceType())
        return req.abort()
      }
      return req.continue()
    })
    await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true})
    await p.goto(url)
    return p
  }
  let p=await newPhone()
  const active='.settings-page:not([inert])'
  const wait=selector=>p.waitForSelector(selector,{visible:true})
  const settle=()=>p.evaluate(async()=>{
    await document.fonts.ready
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
    await frame(); await frame()
    await Promise.allSettled(document.getAnimations().filter(a=>a.playState==='running' &&
      a.effect?.getComputedTiming().endTime<1500).map(a=>a.finished))
    await frame()
  })
  async function at(page) {
    await wait(active+'[data-setting="'+page+'"]')
    await settle()
    assert.equal(await p.$eval(active,e=>e.dataset.setting),page)
  }
  async function tap(selector) {
    const node=await wait(selector)
    const [x,y]=await node.evaluate(e=>{
      const r=e.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2
      if(!e.contains(document.elementFromPoint(x,y))) throw Error('Obscured '+e.className)
      return [x,y]
    })
    await p.touchscreen.tap(x,y)
  }
  async function inspect(name,modal=false) {
    await settle()
    await p.screenshot({path:folder+'/'+name+'.png'})
    const result=await p.$eval(active,(el,modal)=>{
      const box=el.getBoundingClientRect(), body=el.querySelector('.settings-body')
      const region=modal ? document.querySelector('.overlay.open .confirm-dialog') : el
      const overflow=[document.documentElement,region,...region.querySelectorAll('.settings-body,.settings-content,.ed-directory,.pref-card,.ed-setting,.pref-choice,.settings-nav,.ed-skin,.confirm-actions')]
        .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className||n.tagName)
      const misses=[],nav=el.querySelector('.settings-nav')
      let protectedPoints=0
      const targets=[...region.querySelectorAll('button:not(:disabled),summary,input:not([type=hidden]),textarea')].filter(e=>{
        // Chromium can lay out children of closed details off-paint. The summary remains interactive.
        if(e.closest('details:not([open])')&&!e.closest('summary'))return false
        const r=e.getBoundingClientRect(), b=body.getBoundingClientRect()
        if(!r.width||!r.height || getComputedStyle(e).visibility==='hidden')return false
        return !body.contains(e) || (r.top>=b.top && r.bottom<=b.bottom)
      })
      for(const e of targets){
        const r=e.getBoundingClientRect()
        for(const u of [.5,.2,.8]){
          const x=r.left+u*r.width, y=r.top+r.height/2
          const hit=document.elementFromPoint(x,y)
          // 已卷入顶栏的行不可穿透；仍在正文区域的命中点必须属于原按钮。
          if(body.contains(e) && y<nav.getBoundingClientRect().bottom){
            if(!nav.contains(hit)) misses.push({target:e.className,x,y,reason:'tap through nav'})
            else protectedPoints++
            continue
          }
          if(!e.contains(hit))misses.push({target:e.className||e.tagName,type:e.type,x,y,hit:hit?.className||hit?.tagName,closed:!!e.closest('details:not([open])')})
        }
      }
      return {page:el.dataset.setting,width:innerWidth,height:innerHeight,top:box.top,bottom:box.bottom,
        scroll:body.scrollTop,range:body.scrollHeight-body.clientHeight,overflow,misses,protectedPoints,checked:targets.length}
    },modal)
    report.views.push({name,...result})
    console.log(name,JSON.stringify(result))
    assert.equal(result.width,p.viewport().width)
    assert.equal(result.height,p.viewport().height)
    if(!modal)assert.ok(Math.abs(result.top)<1 && Math.abs(result.bottom-result.height)<1,'Expected full-screen settings')
    assert.ok(result.checked>0)
    if(result.overflow.length || result.misses.length)failures.push({name,...result})
  }

  const enter=async label=>{
    const found=await p.$$eval(active+' .ed-directory .ed-setting',(rows,label)=>rows.findIndex(e=>e.querySelector('b')?.textContent.trim()===label),label)
    assert.ok(found>=0,label)
    const node=(await p.$$(active+' .ed-directory .ed-setting'))[found]
    await node.tap()
  }
  async function edge(page,commit){
    const {x,y}=await p.$eval(active+' .settings-body',el=>{
      const b=el.getBoundingClientRect()
      return {x:b.left+7,y:b.top+Math.min(100,b.height/2)}
    })
    const pos=()=>p.$eval(active,e=>e.getBoundingClientRect().left)
    const start=await pos()
    const finger=await p.touchscreen.touchStart(x,y)
    for(const dx of commit?[12,24,40,62,82,105,124,136,144,148,150]:[10,18,22])await finger.move(x+dx,y)
    await p.waitForFunction((sel,from,dist)=>document.querySelector(sel).getBoundingClientRect().left-from>=dist-1,{},active,start,commit?150:22)
    const shift=await pos()-start
    await finger.end()
    report.gestures.push({page,commit,shift})
    console.log('edge',page,commit,shift)
    assert.ok(shift>5,'edge drag did not move the page')
    await at(commit?'root':page)
    assert.ok(Math.abs(await pos()-start)<1)
  }
  async function scroll(){
    const body=active+' .settings-body'
    const b=await p.$eval(body,e=>{
      const r=e.getBoundingClientRect()
      return {x:r.left+10,y:r.top+r.height*.8,dy:r.height*.54,before:e.scrollTop,range:e.scrollHeight-e.clientHeight}
    })
    if(b.range<=0)return false
    const finger=await p.touchscreen.touchStart(b.x,b.y)
    for(let i=1;i<=10;i++)await finger.move(b.x,b.y-b.dy*i/10)
    await finger.end()
    await p.waitForFunction((sel,before)=>document.querySelector(sel).scrollTop>before,{},body,b.before)
    await p.$eval(body,async e=>{
      let stable=0,y=e.scrollTop
      while(stable<4){
        await new Promise(resolve=>requestAnimationFrame(resolve))
        stable=e.scrollTop===y?stable+1:0
        y=e.scrollTop
      }
    })
    report.gestures.push({gesture:'vertical',from:b.before,to:await p.$eval(body,e=>e.scrollTop)})
    return true
  }
  async function open(){
    await wait('#story-action:not([readonly])')
    await settle()
    if(await p.$('.chat-top [aria-label="设置"]'))await tap('.chat-top [aria-label="设置"]')
    else{
      await tap('.chat-top [aria-label="打开导航"]')
      await wait('dialog[open] .nav-foot')
      await settle()
      await tap('dialog[open] .nav-foot button:first-child')
    }
    await at('root')
  }
  const rootSkins=active+'[data-setting=root] .ed-skins .ed-skin'
  async function switchSkin(tone) {
    await tap(rootSkins+'[data-tone="'+tone+'"]')
    await p.waitForFunction(value=>(document.documentElement.dataset.skin||'original')===value,{},tone)
    await at('root')
    assert.deepEqual(await p.$$eval(rootSkins+'[aria-pressed=true]',els=>els.map(e=>e.dataset.tone)),[tone])
    await inspect('directory-'+tone)
  }
  async function typography(size,leading){
    await settle()
    const sample=await p.$eval(active+' .type-panel',el=>{
      const text=getComputedStyle(el.querySelector('.reading-sample p'))
      return {size:parseFloat(text.fontSize),line:parseFloat(text.lineHeight),
        labels:[...el.querySelectorAll('.type-dial output')].map(n=>n.textContent.trim()),
        resetDisabled:el.querySelector('.type-reset').disabled}
    })
    assert.deepEqual(sample.labels,[String(size),leading.toFixed(1)])
    assert.equal(sample.size,size)
    assert.ok(Math.abs(sample.line-size*leading)<.05,JSON.stringify(sample))
    assert.equal(sample.resetDisabled,size===16 && leading===1.8)
    report.typography.push(sample)
  }
  async function checkSummary(){
    const summary=await p.$eval(active+' .ed-directory .ed-setting',row=>{
      return {title:row.querySelector('b').textContent.trim(),text:row.innerText}
    })
    assert.equal(summary.title,'外观与排版')
    assert.ok(summary.text.includes('17') && summary.text.includes('1.9'),summary.text)
  }
  await open()
  await inspect('directory')
  report.typography=[]
  assert.equal(await p.$$eval(rootSkins,els=>els.length),3)
  for(const tone of ['night','mist','original'])await switchSkin(tone)
  await enter('外观与排版')
  await at('reading')
  await typography(16,1.8)
  await tap(active+' [aria-label="增大字号"]')
  await typography(17,1.8)
  await tap(active+' [aria-label="增大行距"]')
  await typography(17,1.9)
  await inspect('type-changed')
  await tap(active+' .settings-back')
  await at('root')
  await checkSummary()
  await p.reload()
  await open()
  await checkSummary()
  await inspect('type-reloaded')
  await enter('外观与排版')
  await at('reading')
  await typography(17,1.9)
  await tap(active+' .type-reset')
  await typography(16,1.8)
  await tap(active+' .settings-back')
  await at('root')
  await tap(active+' .settings-close')
  await p.waitForSelector('.settings-view',{hidden:true})
  await open()
  await enter('外观与排版')
  await at('reading')
  await inspect('appearance')
  await edge('reading',false)
  await tap(active+' .ed-skin[data-tone="mist"]')
  await wait('html[data-skin="mist"]')
  await settle()
  await inspect('mist')
  await p.setViewport({width:390,height:470,isMobile:true,hasTouch:true})
  await settle()
  assert.ok(await scroll(),'No scrollable page tested')
  await inspect('scrolled')
  await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true})
  await settle()
  await edge('reading',true)
  await inspect('returned')
  await enter('输入与反馈')
  await at('composer')
  const segment=active+' .pref-steps[aria-label="输入偏好"]'
  const pressed=segment+' button[aria-pressed=true]'
  const getSelected=()=>p.$eval(pressed,e=>e.textContent.trim())
  const buttons=await p.$$eval(segment+' button',els=>els.map(e=>{
    const b=e.getBoundingClientRect()
    return {x:b.left+b.width/2,y:b.top+b.height/2,text:e.textContent.trim(),selected:e.getAttribute('aria-pressed')==='true'}
  }))
  assert.equal(buttons.length,2)
  const from=buttons.find(e=>e.selected),to=buttons.find(e=>!e.selected)
  const toggle=active+' button[role=switch]'
  const checked=()=>p.$eval(toggle,e=>e.getAttribute('aria-checked'))
  const initial=await checked()
  await inspect('composer')
  const outside=await p.touchscreen.touchStart(from.x,from.y)
  for(let i=1;i<=6;i++)await outside.move(from.x+(120-from.x)*i/6,from.y)
  await outside.end()
  await settle()
  assert.equal(await getSelected(),from.text,'松手不在分段器内不得改设置')
  const finger=await p.touchscreen.touchStart(from.x,from.y)
  for(let i=1;i<=6;i++)await finger.move(from.x+(to.x-from.x)*i/6,from.y)
  await wait(segment+'.is-dragging')
  assert.equal(await getSelected(),from.text)
  await p.screenshot({path:folder+'/segment-drag.png'})
  await finger.end()
  await settle()
  assert.equal(await getSelected(),to.text)
  assert.equal(await checked(),initial)
  await tap(toggle)
  await settle()
  assert.notEqual(await checked(),initial)
  const current=await checked()
  await inspect('composer-changed')
  report.gestures.push({gesture:'segment',from:from.text,to:to.text,switchBefore:initial,switchAfter:current})
  await p.reload()
  await open()
  await wait('html[data-skin="mist"]')
  await enter('输入与反馈')
  await at('composer')
  assert.equal(await getSelected(),to.text)
  assert.equal(await checked(),current)
  await tap(active+' .settings-back')
  await at('root')
  await enter('外观与排版')
  await at('reading')
  await wait(active+' .ed-skin[data-tone="mist"][aria-pressed=true]')
  await tap(active+' .ed-skin[data-tone="original"]')
  await p.waitForFunction(()=>!document.documentElement.dataset.skin)
  await tap(active+' .settings-back')
  await at('root')
  await enter('对话模型')
  await wait(active+':is([data-setting=model],[data-setting=api])')
  await settle()
  if(await p.$(active+'[data-setting=model]')){
    await inspect('model')
    await tap(active+' .settings-content .ed-setting')
  }
  await at('api')
  await inspect('providers')
  await tap(active+' :is(.add-provider,.pref-primary)')
  await at('api-detail')
  const input=active+' input[type=url]'
  const address='https://settings.invalid/v1'
  await tap(input)
  await p.keyboard.down('Control')
  await p.keyboard.press('a')
  await p.keyboard.up('Control')
  await p.keyboard.sendCharacter(address)
  await p.keyboard.press('Tab')
  await settle()
  await inspect('editor')
  await tap(active+' details summary')
  await wait(active+' details[open]')
  await settle()
  assert.ok(await scroll(),'Expanded model editor should scroll at phone height')
  await inspect('editor-scrolled')
  await tap(active+' .settings-back')
  const dialog='.overlay.open [role=alertdialog][aria-label="放弃未保存的修改？"]'
  await wait(dialog)
  await inspect('discard-confirmation',true)
  await tap(dialog+' .confirm-btn:first-child')
  await p.waitForSelector(dialog,{hidden:true})
  await at('api-detail')
  assert.equal(await p.$eval(input,e=>e.value),address)
  await tap(active+' .settings-back')
  await wait(dialog)
  await settle()
  await tap(dialog+' .confirm-danger')
  await at('api')
  await tap(active+' .settings-close')
  await p.waitForSelector('.settings-view',{hidden:true})
  await wait('#story-action:not([readonly])')
  await settle()
  // 故事专属入口只在有主对话的故事档出现。另开干净上下文，不读本机档。
  p=await newPhone()
  const source=await createServer({configFile:false,appType:'custom',logLevel:'error',server:{middlewareMode:true,watch:null,ws:false,hmr:false},optimizeDeps:{noDiscovery:true,include:[]}})
  const {newGameState}=await source.ssrLoadModule('/src/wanshi/types.ts')
  const state=newGameState()
  await source.close()
  Object.assign(state,{phase:'life',chat:false,step:1,messages:[{role:'user',content:'回家。'},{role:'assistant',content:'你到家了。'}]})
  await p.evaluate(state=>localStorage.setItem('wanshi.saves.v1',JSON.stringify({activeId:'review',slots:[{id:'review',name:'夜色凉如水的十月，错过一班长途车之后',state,savedAt:new Date().toISOString()},{id:'second',name:'空白档',state:null,savedAt:new Date().toISOString()}]})),state)
  await p.reload()

  await open()
  await inspect('story')
  await enter('记忆整理')
  await at('compaction-focus')
  await inspect('memory')
  assert.ok(await p.$eval(active,el=>el.querySelector('.memory-heading svg').getBoundingClientRect().bottom <= el.querySelector('textarea').getBoundingClientRect().top))
  await tap(active+' .settings-back')
  await at('root')
  await enter('存档与备份')
  await at('save')
  await tap(active+' .slot-more')
  await settle()
  await tap(active+' .ed-save-reset summary')
  await inspect('save-actions')
  for(const [action,name] of [['.ed-clear','clear-cancel'],['.ed-clear:last-child','delete-cancel']]){
    await tap(active+' '+action)
    await wait('.overlay.open .confirm-dialog')
    await inspect(name,true)
    const bottom=await p.$eval('.overlay.open .confirm-dialog',el=>el.getBoundingClientRect().bottom)
    assert.ok(bottom>800 && bottom<=844,'Sheet at '+bottom)
    await tap('.overlay.open .confirm-btn:first-child')
    await settle()
    assert.equal(await p.$$eval(active+' .slot',els=>els.length),2)
  }
  await tap(active+' .settings-back')
  await at('root')
  await p.setViewport({width:390,height:642,isMobile:true,hasTouch:true})
  await settle()
  await p.$eval(active+' .settings-body',e=>e.scrollTop=112)
  await p.waitForFunction(sel=>getComputedStyle(document.querySelector(sel)).getPropertyValue('--pref-collapse')==='1',{},active)
  await inspect('story-scroll')
  const isCentered=await p.$eval(active+' h2',e=>{
    const r=e.getBoundingClientRect()
    return Math.abs(r.left+r.width/2-innerWidth/2)<1
  })
  assert.ok(isCentered)
  await p.$eval(active+' .settings-body',e=>e.scrollTop=e.scrollHeight)
  await inspect('story-end')
  assert.ok(await p.$eval(active+' .pref-footnote',e=>e.getBoundingClientRect().bottom<innerHeight))
  await p.$eval(active+' .settings-body',e=>e.scrollTop=0)
  await inspect('story-back-top')
  await p.setViewport({width:390,height:844,isMobile:true,hasTouch:true})
  await settle()
  await enter('外观与排版')
  await at('reading')
  await tap(active+' .ed-skin[data-tone="night"]')
  await wait('html[data-skin="night"]')
  await tap(active+' .settings-back')
  await at('root')
  await wait(rootSkins+'[data-tone="night"][aria-pressed=true]')
  await inspect('night')
  await p.setViewport({width:320,height:568,isMobile:true,hasTouch:true})
  await inspect('narrow')
  await enter('外观与排版')
  await at('reading')
  await wait(active+' [aria-label="故事正文预览"]')
  for(const range of await p.$$(active+' .type-range input'))await range.press('End')
  await typography(24,2.4)
  const fits=await p.$eval(active+' .reading-sample',box=>{
    const text=box.querySelector('p')
    return text.scrollHeight<=text.clientHeight+1 && box.scrollHeight<=box.clientHeight+1 &&
      text.getBoundingClientRect().bottom<=box.getBoundingClientRect().bottom+1
  })
  assert.ok(fits,'大字号预览不能裁掉末行')
  await p.$eval(active+' .reading-sample',el=>el.scrollIntoView({block:'center'}))
  await inspect('narrow-large-type')
  assert.deepEqual(failures,[])
  report.passed=true
  console.log('PASS 手机设置：外观重载、边缘滑动取消和返回、纵向触控、接口草稿保护，未请求外部服务。',folder)
} finally {
  await browser?.close()
  await site.close()
  await writeFile(folder+'/metrics.json',JSON.stringify(report,null,2)+'\n')
}
