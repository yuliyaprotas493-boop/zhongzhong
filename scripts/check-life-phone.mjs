// Run against dist after npm run check. Isolated layout regression, NOT a
// generated playthrough. No access to real user saves or live model requests.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { createServer, preview } from 'vite'

const {buildId} = JSON.parse(await readFile('dist/version.json','utf8'))
const folder = 'release-evidence/'+buildId+'/life-phone'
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
  // 去掉气泡内边距后，原四轮在 390×844 已能一屏放下。给回看和回底保留真实滚动距离。
  ['沿着铁轨往前走。','雨停过一阵，枕木间的石头被洗得发亮。\n\n前面一排白杨树后面，露出车站那座四方的钟楼。卖报的小孩把报摊往檐下挪了挪，回头望了一眼进站的路。\n\n远处的信号灯由绿转红，路口的栏杆缓缓落下。'],
  ['我从雨里跑进车站。','候车厅的钟停在五点一刻。\n\n门口靠着一把蓝伞，伞柄上刻着我的名字。'],
  ['问检票员，谁把伞放在这儿的？','检票员从报纸上面看了我一眼。「一个小姑娘。她让我转告你，别赶最后一趟车。」'],
  ['把伞撑开，看看伞骨上。','伞骨里夹着两张车票，票面贴在一起。\n\n「别撕。」他丢下报纸，隔着栏杆递过来一只信封。'],
  ['我接过信封，把两张车票一起装了进去。','广播响了。\n\n他踮起脚瞧了瞧站台，朝我摊开了手。\n\n「我答应过她，等你到了，就把这封信带回去。」'],
]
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
  const page = await browser.newPage()
  page.setDefaultTimeout(6000)
  page.on('pageerror',error=>failures.push(error.message))
  await page.setRequestInterception(true)
  page.on('request',req=>{
    if (req.method()!=='GET' || (/^https?:/.test(req.url()) && !req.url().startsWith(url))) {
      failures.push(req.method()+' '+req.resourceType())
      return req.abort()
    }
    return req.continue()
  })
  const size = height=>page.setViewport({width:390,height,isMobile:true,hasTouch:true})
  const bottom = ()=>page.waitForFunction(()=>{
    const feed = document.querySelector('.story-desk:not(.plain-chat) .feed')
    return feed && feed.scrollTop>0 && feed.scrollHeight-feed.clientHeight-feed.scrollTop<2
  })
  async function inspect(name,atEnd=true) {
    await page.screenshot({path:folder+'/'+name+'.png'})
    const view = await page.evaluate(()=>{
      const rect = selector=>document.querySelector(selector).getBoundingClientRect()
      const overflow = [...document.querySelectorAll('html,.book-frame,.story-desk,.feed,.feed-inner,.message,.prose-para,.action-strip,.chat-compose,#story-action')]
        .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.tagName)
      const targets = [...document.querySelectorAll('.chat-top button,.action-strip button,#story-action')].filter(e=>e.offsetHeight).map(el=>{
        const {x,y,width:w,height:h} = el.getBoundingClientRect()
        const clear = x>=0 && x+w<=innerWidth && y>=0 && y+h<=innerHeight &&
          [[.5,.5],[.15,.5],[.85,.5],[.5,.15],[.5,.85]].every(([u,v])=>el.contains(document.elementFromPoint(x+w*u,y+h*v)))
        return {control:el.getAttribute('aria-label')||el.textContent.trim(),w,h,clear}
      })
      const last = [...document.querySelectorAll('.feed .prose-para')].at(-1)
      const range = document.createRange()
      range.selectNodeContents(last)
      const line = [...range.getClientRects()].at(-1)
      const dock = rect('.action-strip'), feed = rect('.feed')
      const popover = document.querySelector('.chat-menu')?.getBoundingClientRect()
      const field = rect('#story-action')
      const menuOverlap = popover && popover.right>field.left && popover.left<field.right
        ? Math.max(0,Math.min(popover.bottom,field.bottom)-Math.max(popover.top,field.top)) : 0
      return {width:innerWidth,height:innerHeight,overflow,targets,dockTop:dock.top,feedBottom:feed.bottom,
        gap:dock.top-line.bottom,menuOverlap,lastVisible:line.top>=feed.top && line.bottom<=feed.bottom &&
          last.contains(document.elementFromPoint(line.x+line.width/2,line.y+line.height/2))}
    })
    report.views.push({name,...view})
    assert.equal(view.width,390)
    assert.deepEqual(view.overflow,[])
    assert.ok(view.feedBottom<=view.dockTop)
    assert.ok(view.targets.length>=4)
    if(atEnd) assert.ok(view.lastVisible && view.gap>=0,JSON.stringify(view))
    const missed = view.targets.filter(t=>!t.clear || t.w<40 || t.h<40)
    if(missed.length || view.menuOverlap) failures.push({name,missed,menuOverlap:view.menuOverlap})
    console.log(missed.length || view.menuOverlap ? 'FAIL' : 'PASS',name,view.width+'×'+view.height,
      atEnd?'末行离底栏 '+view.gap.toFixed(1)+'px':'',view.targets.length+' 个热区')
  }
  await size(844)
  await page.goto(url)
  await page.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),save)
  await page.reload()
  await page.waitForSelector('.story-desk:not(.plain-chat) #story-action',{visible:true})
  await page.evaluate(()=>document.fonts.ready)
  await bottom()
  await inspect('story')
  await page.$eval('.feed',el=>el.scrollTop=0)
  await page.waitForSelector('.ed-jump',{visible:true})
  await inspect('earlier',false)
  await page.tap('.ed-jump')
  await bottom()
  const draft='先等一等。\n我不想赶最后一班车。\n她还在这里吗？'
  await page.tap('#story-action')
  await page.keyboard.sendCharacter(draft)
  await size(432) // Reduced viewport, not a physical IME test.
  await bottom()
  await inspect('draft')
  await page.tap('.chat-plus')
  await page.waitForSelector('.chat-menu',{visible:true})
  await page.evaluate(()=>Promise.all(document.querySelector('.chat-menu').getAnimations().map(a=>a.finished)))
  await inspect('tools')
  await page.tap('.chat-plus')
  await page.waitForSelector('.chat-menu',{hidden:true})
  await size(844)
  await bottom()
  await inspect('restored')
  assert.equal(await page.$eval('#story-action',el=>el.value),draft)
  assert.equal(await page.$$eval('.assistant-group',els=>els.length),turns.length)
  await writeFile(folder+'/metrics.json',JSON.stringify({...report,failures},null,2)+'\n')
  assert.deepEqual(failures,[])
  console.log('PASS 回到末行、工具开合、草稿保留、没有发送。',folder)
} finally {
  await browser?.close()
  await site.close()
}
