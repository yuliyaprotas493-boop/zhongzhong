// Run against dist after npm run check. Isolated layout regression, NOT a
// generated playthrough. No access to real user saves or live model requests.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { createServer, preview } from 'vite'

const {buildId} = JSON.parse(await readFile('dist/version.json','utf8'))
const folder = 'release-evidence/'+buildId+'/touch-reading'
await mkdir(folder,{recursive:true})
const source = await createServer({
  configFile:false, appType:'custom', logLevel:'error',
  server:{ middlewareMode:true, watch:null, ws:false, hmr:false },
  optimizeDeps:{ noDiscovery:true, include:[] },
})
const {newGameState} = await source.ssrLoadModule('/src/wanshi/types.ts').finally(()=>source.close())
const state = newGameState()
state.phase = 'life'
state.character = {姓名:'唐秋'}
const turns = [
  ['我从雨里跑进车站。','候车厅的钟停在五点一刻。\n\n门口靠着一把蓝伞，伞柄上刻着我的名字。'],
  ['问检票员，谁把伞放在这儿的？','检票员从报纸上面看了我一眼。「一个小姑娘。她让我转告你，别赶最后一趟车。」'],
  ['把伞撑开，看看伞骨上。','伞骨里夹着两张车票，票面贴在一起。\n\n「别撕。」他丢下报纸，隔着栏杆递过来一只信封。'],
  ['我接过信封，把两张车票一起装了进去。','广播响了。\n\n他踮起脚瞧了瞧站台，朝我摊开了手。\n\n「我答应过她，等你到了，就把这封信带回去。」'],
]
const platform=[
  ['我把信封翻过来。','背面画着一楼大厅的平面图，红笔描出一条弯弯曲曲的线。\n\n线从检票口出发，穿过行李房，最后停在废弃的寄存柜前。'],
  ['去找那只柜子。','雨声顺着长廊追过来。柜门没有上锁，虚掩着一条缝，里面传来一阵细微的敲击声。'],
  ['敲两下。','敲击声停了。\n\n「是你吗？」一声比雨还轻的问话。'],
  ['我拉开柜门。','里面空荡荡的，只有一部接通的电话。\n\n我想起小时候在这里等人，父亲叫我把手搭在话筒旁边，别让水顺着电线流下去。'],
  ['接起电话。','「下一班车什么时候到？」电话那头的人又问了一句。\n\n候车厅里那座停了许久的钟，忽然往前走了一格。']
]
turns.push(...platform)
state.step = turns.length
state.messages = turns.flatMap(([question,answer])=>[
  {role:'user',content:question},{role:'assistant',content:answer},
])
const save = {activeId:'rain', slots:[{
  id:'rain', name:'大雨落下之前的车站 · 第七次抵达鸦泽镇 / 返回小城', state, savedAt:new Date().toISOString(),
}]}
const site = await preview({configFile:false,preview:{host:'127.0.0.1',port:0},logLevel:'error'})
const url = site.resolvedUrls.local[0]
const report = {buildId,source:'offline layout fixture',views:[]}
const failures = []
let browser
try {
  browser = await puppeteer.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
    args:['--disable-background-networking','--disable-sync','--no-first-run'],
  })
  const context=await browser.createBrowserContext()
  const p=await context.newPage()
  p.setDefaultTimeout(6000)
  p.on('pageerror',e=>failures.push(e.message))
  await p.setRequestInterception(true)
  p.on('request',req=>{
    if(req.method()!=='GET'||(/^https?:/.test(req.url())&&!req.url().startsWith(url))){
      failures.push(req.method()+' '+req.resourceType())
      return req.abort()
    }
    return req.continue()
  })
  const size=(width,height)=>p.setViewport({width,height,isMobile:true,hasTouch:true})
  const wait=s=>p.waitForSelector(s,{visible:true})
  const settle=()=>p.evaluate(async()=>{
    const frame=()=>new Promise(r=>requestAnimationFrame(r))
    await document.fonts.ready
    await frame();await frame()
    await Promise.allSettled(document.getAnimations().filter(a=>a.playState==='running'&&
      a.effect?.getComputedTiming().endTime<1200).map(a=>a.finished))
    await frame()
  })
  const touch=async selector=>{
    await wait(selector)
    const point=await p.$eval(selector,e=>{
      const r=e.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2
      return e.contains(document.elementFromPoint(x,y)) ? [x,y] : null
    })
    assert.ok(point,'Blocked: '+selector)
    await p.touchscreen.tap(...point)
  }
  const feed='.story-desk:not(.plain-chat) .feed',reader='.reader-scroll'
  const position=sel=>p.$eval(sel,e=>e.scrollTop)
  const bottom=()=>p.waitForFunction(sel=>{
    const e=document.querySelector(sel)
    return e&&e.scrollTop>0&&e.scrollHeight-e.scrollTop-e.clientHeight<2
  },{},feed)
  async function shot(name,scope,checkEnd=false){
    await settle()
    await p.screenshot({path:folder+'/'+name+'.png'})
    const view=await p.evaluate((scope,checkEnd)=>{
      const root=document.querySelector(scope)
      const overflow=[document.documentElement,root,...root.querySelectorAll('.feed,.feed-inner,.message,.prose-para,.action-strip,.chat-compose,.reader-scroll,.reader-text,.start-center,.chat-menu,.save-views')]
        .filter(e=>e.offsetWidth&&e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.tagName)
      const controls=scope==='.reader-page'?'.reader-chrome button,.rd-progress input,.rd-head button':scope==='dialog[open]'?'.save-views button,.nav-foot button':'.chat-top button,.start-center button,.action-strip button,#story-action'
      const targets=[...root.querySelectorAll(controls)].filter(e=>e.offsetWidth&&!e.closest('[inert]')&&getComputedStyle(e).visibility==='visible').map(e=>{
        const {x,y,width:w,height:h}=e.getBoundingClientRect()
        const clear=x>=-1&&x+w<=innerWidth+1&&y>=-1&&y+h<=innerHeight+1&&[.2,.5,.8].every(u=>e.contains(document.elementFromPoint(x+w*u,y+h/2)))
        return {control:e.getAttribute('aria-label')||e.textContent.trim(),w,h,clear}
      })
      const menu=root.querySelector('.chat-menu')?.getBoundingClientRect()
      const field=root.querySelector('#story-action')?.getBoundingClientRect()
      const clash=!!(menu&&field&&menu.left<field.right&&menu.right>field.left&&menu.bottom>field.top&&menu.top<field.bottom)
      const data={width:innerWidth,height:innerHeight,overflow,targets,clash}
      if(checkEnd){
        const last=[...root.querySelectorAll('.feed .prose-para')].at(-1)
        const range=document.createRange()
        range.selectNodeContents(last)
        const line=[...range.getClientRects()].at(-1)
        const body=root.querySelector('.feed').getBoundingClientRect()
        const dock=root.querySelector('.action-strip').getBoundingClientRect()
        data.gap=dock.top-line.bottom
        data.lastVisible=body.bottom<=dock.top+1&&line.top>=body.top&&line.bottom<=body.bottom&&last.contains(document.elementFromPoint(line.x+line.width/2,line.y+line.height/2))
      }
      return data
    },scope,checkEnd)
    report.views.push({name,...view})
    const missed=view.targets.filter(t=>!t.clear||t.w<40||t.h<40)
    if(view.width!==p.viewport().width||view.overflow.length||view.clash||missed.length||
       (checkEnd&&!view.lastVisible)||(!view.targets.length&&name!=='immersive'))failures.push({name,missed,...view})
    console.log(name,view.width,view.height,'targets',view.targets.length,'gap',view.gap,'missed',JSON.stringify(missed),'overflow',view.overflow)
  }
  await size(390,844)
  await p.goto(url)
  await wait('.chat-start #story-action:not([readonly])')
  await shot('welcome','.chat-start')
  await size(320,568)
  await shot('welcome-320','.chat-start')
  await p.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),save)
  await p.reload()
  await wait('.story-desk #story-action')
  await bottom()
  await shot('story-320','.story-desk',true)
  await size(390,844)
  await bottom()
  await shot('story','.story-desk',true)
  const drag=await p.touchscreen.touchStart(170,235)
  for(let i=1;i<=18;i++)await drag.move(170,235+Math.round(350*(1-(1-i/18)**3)))
  await p.evaluate(async()=>{for(let i=0;i<9;i++)await new Promise(r=>requestAnimationFrame(r))})
  await drag.end()
  await wait('.ed-jump')
  await p.$eval(feed,async e=>{
    let stable=0,y=e.scrollTop
    while(stable<5){
      await new Promise(resolve=>requestAnimationFrame(resolve))
      stable=y===e.scrollTop?stable+1:0
      y=e.scrollTop
    }
  })
  await shot('previous','.story-desk')
  await touch('.ed-jump')
  await bottom()
  const draft='信封上画的是我小时候走过的那条路。\n我想问问电话里的人，他在哪里等我。\n先别挂断。\n我会把信带回去的。'
  await touch('#story-action')
  await p.keyboard.sendCharacter(draft)
  await bottom()
  await shot('draft','.story-desk',true)
  await touch('.draft-expand')
  await wait('.expanded-editor-textarea')
  await settle()
  assert.equal(await p.$eval('.expanded-editor-textarea',el=>el.value),draft)
  await touch('.expanded-editor-done')
  await p.waitForSelector('.expanded-editor-panel',{hidden:true})
  await settle()
  assert.equal(await p.$eval('#story-action',el=>el.value),draft)
  await touch('.chat-plus')
  await wait('.chat-menu')
  await shot('tools','.story-desk')
  await touch('.chat-plus')
  await p.waitForSelector('.chat-menu',{hidden:true})
  await bottom()
  const assertDraft=async()=>{
    assert.equal(await p.$eval('#story-action',e=>e.value),draft)
    assert.equal(await p.$$eval('.assistant-group',els=>els.length),turns.length)
  }
  await assertDraft()
  const openReader=async()=>{
    await touch('.chat-top [aria-label="打开导航"]')
    await wait('dialog[open] .save-views')
    await settle()
    await touch('dialog[open] .save-views button:nth-child(2)')
    await wait('.reader-scroll [data-reading-text]')
    await settle()
  }
  const back=async()=>{
    await touch('.reader-chrome .rd-return-chat')
    await wait('.story-desk #story-action')
    await settle()
    await assertDraft()
  }
  const storyY=await position(feed)
  await openReader()
  await p.$eval(reader,e=>e.scrollTop=(e.scrollHeight-e.clientHeight)/2)
  await shot('reading','.reader-page')
  const before=await position(reader)
  assert.ok(before>0,'Reader not scrollable')
  const rect=await p.$eval('.rd-progress input',el=>el.getBoundingClientRect().toJSON())
  const seek=await p.touchscreen.touchStart(rect.x+rect.width*.5,rect.y+rect.height/2)
  for(let i=1;i<=8;i++)await seek.move(rect.x+rect.width*(.5+i*.035),rect.y+rect.height/2)
  await seek.end()
  await settle()
  const moved=await position(reader)
  assert.ok(moved>before+30,'拖动进度没有移动正文')
  await p.$eval(reader,el=>el.scrollTop=el.scrollHeight)
  await settle()
  await shot('reader-end','.reader-page')
  for(const state of [true,false]){
    await touch(reader)
    await wait(state?'.reader-immersive':'.reader-page:not(.reader-immersive)')
    await settle()
    assert.ok(await p.$eval(reader,el=>el.scrollHeight-el.clientHeight-el.scrollTop<=2),'末行位置丢失')
  }
  await p.$eval(reader,(el,y)=>el.scrollTop=y,before)
  await settle()
  await touch(reader)
  await wait('.reader-immersive')
  await shot('immersive','.reader-page')
  await touch(reader)
  await wait('.reader-page:not(.reader-immersive)')
  await settle()
  const after=await position(reader)
  await back()
  const restored=await position(feed)
  await shot('restored','.story-desk',true)
  await openReader()
  const resumed=await position(reader)
  await back()
  report.positions={storyY,restored,before,after,resumed}
  console.log(report.positions)
  assert.ok(Math.abs(storyY-restored)<3&&Math.abs(before-after)<3&&Math.abs(after-resumed)<3)
  assert.deepEqual(failures,[])
  report.passed=true
  console.log('PASS 仅隔离视口，不是实体机或模型实玩',folder)
}finally{
  await browser?.close()
  await site.close()
  await writeFile(folder+'/metrics.json',JSON.stringify({...report,failures},null,2)+'\n')
}
