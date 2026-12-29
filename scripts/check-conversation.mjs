// After npm run check: node scripts/check-conversation.mjs (Chrome or CHROME_PATH).
// A fresh browser profile per run. Only the local build can be requested.
import assert from 'node:assert/strict'
import { readFile, mkdir } from 'node:fs/promises'
import puppeteer from 'puppeteer-core'
import { createServer, preview } from 'vite'

const { buildId } = JSON.parse(await readFile('dist/version.json','utf8'))
const source = await createServer({
  configFile:false, appType:'custom', logLevel:'error',
  server:{ middlewareMode:true, watch:null, ws:false, hmr:false },
  optimizeDeps:{ noDiscovery:true, include:[] },
})
async function testSave() {
  const { newGameState } = await source.ssrLoadModule('/src/wanshi/types.ts')
  const state = newGameState()
  state.phase = 'life'
  state.chat = true
  state.step = 96
  // Repeated answers span several feed pages: text search alone cannot pass.
  state.messages = Array.from({length:96},(_,i)=>[
    { role:'user', content:'站台 '+i+'，下一班车呢？' },
    { role:'assistant', content:'电车开远了。\n\n**雨声**越来越急。' },
  ]).flat()
  return { activeId:'tram', slots:[
    {id:'tram', name:'电车', state, savedAt:new Date().toISOString()},
    {id:'empty', name:'空白', state:null, savedAt:new Date().toISOString()},
  ] }
}
const [save,{readSnapshotInTx,SNAPSHOT_STORE}] = await Promise.all([
  testSave(),source.ssrLoadModule('/src/wanshi/core/saveSnapshotRecords.ts'),
]).finally(()=>source.close())
const site = await preview({configFile:false, preview:{host:'127.0.0.1', port:0}, logLevel:'error'})
const url = site.resolvedUrls.local[0]
const failures = []
let browser
try {
  browser = await puppeteer.launch({
    ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:'chrome'}),
    args:['--disable-background-networking','--disable-sync','--no-first-run'],
  })
  async function phone() {
    const ctx = await browser.createBrowserContext()
    const page = await ctx.newPage()
    await page.setViewport({width:320,height:568,isMobile:true,hasTouch:true})
    page.setDefaultTimeout(8000)
    page.on('pageerror',error=>failures.push(error.message))
    await page.setRequestInterception(true)
    page.on('request',req=>{
      if ((/^https?:/.test(req.url()) && !req.url().startsWith(url)) || req.method()!=='GET') {
        failures.push(req.method()+' '+req.resourceType())
        return req.abort()
      }
      return req.continue()
    })
    await page.goto(url)
    return page
  }
  const p = await phone()
  const field = '#story-action:not([readonly])'
  const ready = sel=>p.waitForSelector(sel,{visible:true})
  const tap = sel=>p.locator(sel).click()
  const checkText = async text=>{
    await ready(field)
    await p.waitForFunction((s,t)=>document.querySelector(s)?.value===t,{},field,text)
  }
  const reload = async text=>{ await p.reload(); await checkText(text) }
  const type = async text=>{ await tap(field); await p.keyboard.sendCharacter(text) }
  const nav = '[aria-label="打开导航"]'
  const shelf = async()=>{ await tap(nav); await tap('dialog[open] .save-switch') }
  const other = 'dialog[open] .slot-select'
  const draft = '  她停下来。\n  我想问她  '
  await type(draft)
  await reload(draft)
  assert.ok(await p.$('.chat-entry'))
  await tap('.chat-top [aria-label="设置"]')
  await tap('.settings-page:not([inert]) .settings-close')
  await reload(draft)
  assert.equal(await p.$('.chat-entry'),null)
  await shelf()
  await tap('dialog[open] .quick-actions button:first-child')
  await checkText('')
  await type('另一份草稿')
  await shelf()
  await ready(other)
  assert.equal(await p.$eval(other+' small',e=>e.textContent),'有草稿')
  await tap(other)
  await checkText(draft)
  console.log('PASS 首次刷新、设置交接、空档切换及草稿隔离')

  // Independent profile for the existing-save migration and reading flow.
  const q = await phone()
  await q.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),save)
  await q.reload()
  const click = sel=>q.locator(sel).click()
  const read = async()=>{
    await click(nav)
    await click('dialog[open] .save-views button:nth-child(2)')
    await q.waitForSelector('[data-reading-text]',{visible:true})
  }
  const select = async index=>{
    await q.evaluate(index=>{
      const parts = document.querySelectorAll('[data-reading-text="'+index+'"]')
      parts[0].scrollIntoView({block:'center'})
      const range = document.createRange()
      range.setStart(parts[0],0)
      range.setEnd(parts[1],parts[1].childNodes.length)
      const selection = getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
    },index)
    await q.waitForSelector('.rd-selection',{visible:true})
  }
  await click(field)
  await q.keyboard.sendCharacter(draft)
  await read()
  await select(11)
  const y = await q.$eval('.reader-scroll',el=>el.scrollTop)
  assert.ok(y>0)
  await click('.rd-selection button:first-child')
  await q.waitForSelector('.ed-search-hit',{visible:true})
  assert.equal(await q.$eval('.ed-search-hit',el=>el.closest('[data-group-index]').dataset.groupIndex),'11')
  await read()
  await q.waitForFunction(y=>Math.abs(document.querySelector('.reader-scroll').scrollTop-y)<3,{},y)
  await select(11)
  await q.tap('.rd-quote')
  const verify = async()=>{
    await q.waitForSelector('.quote-excerpt',{visible:true})
    assert.equal(await q.$eval('.quote-excerpt',el=>el.textContent),'电车开远了。\n雨声越来越急。')
    assert.equal(await q.$eval(field,el=>el.value),draft)
    assert.equal(await q.evaluate(()=>JSON.parse(localStorage.getItem('wanshi.composer.quote.tram')).messageIndex),11)
  }
  await verify()
  await q.reload()
  await verify()
  console.log('PASS 跨页定位、恢复阅读、选区引用与草稿刷新')

  // Exercise the actual reply parser, sandbox bridge and feed. No model or
  // stored user content is involved; only local GET requests are allowed.
  const w = await phone()
  const motion = value=>w.emulateMediaFeatures([
    {name:'prefers-color-scheme', value:'dark'}, {name:'prefers-reduced-motion',value},
  ])
  await motion('no-preference')
  const widget = (title,html)=>['<<<widget title="'+title+'">>>',html,'<<<end>>>'].join('\n')
  const shade = '#8d765b'
  const strip = ['清晨','正午','黄昏'].map((text,i)=>
    '<button style="flex:1;border:1px solid #897555;color:#594735;background:'+(i?'transparent':shade)+'">'+text+'</button>'
  ).join('')
  const reply = [
    widget('天光',`<div style="background:#142635;color:#eef6ff;padding:16px">
      <label>亮度<input type="range" value="28"></label>
      <div class="zz-segment">
        <button aria-pressed="true">东</button><button aria-pressed="false">西</button>
      </div>
      <label>落日<input class="zz-switch" type="checkbox" role="switch" style="--zz-on:#157a62">
        <output id="period">白昼</output><output id="custom" data-zz-motion="off">日</output></label>
      <script>
        document.querySelector('.zz-switch').onchange=e=>{
          document.querySelector('output').value=e.target.checked?'傍晚':'白昼';
          document.querySelector('output:last-of-type').value=e.target.checked?'暮':'日';
        }
        const directions = document.querySelectorAll('.zz-segment button');
        directions.forEach(b=>b.onclick=()=>directions.forEach(t=>t.setAttribute('aria-pressed',String(t===b))));
      </script></div>`),
    '翻到下一页。',
    widget('手札',`<section style="color:#443221;background:#f2e4cb;padding:16px">
      <div id="times" style="display:flex;gap:8px">${strip}</div>
      <p id="line" style="min-height:106px">清晨的光</p>
      <button id="pick">选这一行</button>
      <script>
        const tabs = document.querySelectorAll('#times button');
        const line = document.querySelector('#line');
        tabs.forEach(b=>b.onclick=()=>{
          tabs.forEach(t=>t.style.background=t===b?'${shade}':'transparent');
          line.textContent=b.textContent+'的光';
        });
        document.querySelector('#pick').onclick=()=>zzSend(line.textContent);
      </script></section>`),
    widget('记录',`<details class="entry"><summary>原文</summary><p>不应盖住操作。</p>
      <div style="display:flex">${strip.replace('<button ','<button data-zz-send="摘抄" ')}</div></details>`),
    '这一页的末尾。'.repeat(25),
  ].join('\n')
  const multi = structuredClone(save)
  multi.slots[0].state.messages = [{role:'user',content:'光从哪边来？'},{role:'assistant',content:reply}]
  await w.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await w.reload()
  await w.waitForSelector('.zz-widget-frame[title="记录"]',{visible:true})
  const frames = await Promise.all((await w.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  assert.equal(frames.length,3)
  const [light,notes,entry] = frames
  const current = async(frame,label)=>{
    await w.$$eval('.zz-widget-frame',(els,i)=>els[i].scrollIntoView({block:'center'}),frames.indexOf(frame))
    await frame.waitForFunction(text=>
      document.querySelector('[data-zz-switch] > [data-zz-current]')?.textContent===text,{polling:'mutation'},label)
  }
  await current(notes,'清晨')
  await current(light,'东')
  assert.deepEqual(await light.evaluate(()=>[
    getComputedStyle(document.documentElement).colorScheme, getComputedStyle(document.querySelector('label')).color,
    document.querySelector('input').offsetHeight,
  ]),['light','rgb(238, 246, 255)',44])
  assert.ok(await light.$eval('label',label=>{
    const range = document.createRange()
    range.selectNodeContents(label.firstChild)
    const slider = label.querySelector('input')
    return range.getClientRects().length===1 && slider.offsetWidth>=100 &&
      slider.getBoundingClientRect().right<=label.getBoundingClientRect().right+1 &&
      getComputedStyle(slider).color===getComputedStyle(label).color
  }))
  const checkLayout = async frame=>{
    assert.ok(await frame.evaluate(()=>{
      const row = document.querySelector('[data-zz-switch]')
      const boxes = [...row.children].map(b=>b.getBoundingClientRect())
      return row.scrollWidth<=row.clientWidth+1 && boxes.every(r=>r.height>=44 && r.width>=44 && r.top===boxes[0].top)
        && getComputedStyle(row.querySelector('[data-zz-current]')).backgroundColor==='rgba(0, 0, 0, 0)'
        && getComputedStyle(row,'::after').height==='2px'
    }))
  }
  await checkLayout(light)
  await checkLayout(notes)
  // Sample actual browser animations during a gesture, not just stylesheet
  // strings or a screenshot of the final frame.
  async function feedback(frame,selector) {
    await frame.evaluate(()=>{
      const seen = new Set()
      window.effects = new Promise(resolve=>{
        const sample = ()=>{
          for (const a of document.getAnimations()) {
            const el = a.effect.target
            if (a.id==='zz-feedback') {
              seen.add(el.id || el.tagName)
              if (el.id==='caption') window.captionMotion = a.effect.getKeyframes()[0].translate
            }
            if (a.animationName==='itemArrival') seen.add(el.querySelector('span').textContent)
            if (a.transitionProperty==='transform' && a.effect.pseudoElement==='::after') seen.add('move')
            if (a.transitionProperty==='transform' && a.effect.pseudoElement==='::before' && el.closest('[data-zz-checks]')) seen.add('check')
          }
        }
        document.addEventListener('click',()=>{
          const start = performance.now()
          function measure(){
            sample()
            if (performance.now()-start<280) requestAnimationFrame(measure)
            else resolve([...seen].sort())
          }
          requestAnimationFrame(measure)
        },{once:true})
      })
    })
    await frame.tap(selector)
    await frame.waitForFunction(()=>window.effects,{timeout:3000})
    return frame.evaluate(()=>window.effects)
  }
  assert.deepEqual(await feedback(light,'.zz-switch'),['move','period'])
  assert.deepEqual(await light.evaluate(()=>[document.querySelector('output').value,
    document.querySelector('.zz-switch').offsetHeight]),['傍晚',44])
  // Place an actual tap close to the lower edge, where a confirmation or a
  // newly expanded item would otherwise fall under the composer.
  const nearEdge = async(frame,selector)=>{
    const bottom = await frame.$eval(selector,e=>e.getBoundingClientRect().bottom)
    await w.evaluate((index,y)=>{
      const feed = document.querySelector('.feed')
      const card = feed.querySelectorAll('.zz-widget-frame')[index]
      feed.scrollTop += card.getBoundingClientRect().top+y-feed.getBoundingClientRect().bottom+15
    },frames.indexOf(frame),bottom)
    await frame.tap(selector)
  }
  await nearEdge(light,'.zz-segment button:last-child')
  await current(light,'西')
  await nearEdge(notes,'#times button:nth-child(2)')
  await current(notes,'正午')
  assert.deepEqual(await feedback(notes,'#times button:last-child'),['line','move'])
  assert.deepEqual(await feedback(notes,'#times button:nth-child(2)'),['line','move'])
  await nearEdge(notes,'#pick')
  const proposed = '.zz-proposed'
  await w.waitForSelector(proposed,{visible:true})
  assert.equal(await w.$eval(proposed+' p',p=>p.textContent),'正午的光')
  const bottom = await notes.$eval('#pick',e=>e.getBoundingClientRect().bottom)
  await w.waitForFunction(y=>document.querySelector('.zz-proposed').getBoundingClientRect().top
    - document.querySelectorAll('.zz-widget-frame')[1].getBoundingClientRect().top-y>=11,{},bottom)
  await notes.tap('#times button:last-child')
  await current(notes,'黄昏')
  await w.waitForSelector(proposed,{hidden:true})
  await notes.tap('#pick')
  await w.waitForSelector(proposed,{visible:true})
  assert.equal(await w.$eval(proposed+' p',p=>p.textContent),'黄昏的光')
  await w.tap(proposed+' button:first-of-type')
  await w.waitForSelector(proposed,{hidden:true})
  await nearEdge(entry,'summary')
  await entry.waitForSelector('details[open] button',{visible:true})
  const end = await entry.$eval('details',e=>e.getBoundingClientRect().bottom)
  await w.waitForFunction(y=>document.querySelectorAll('.zz-widget-frame')[2].getBoundingClientRect().top+y
    <=document.querySelector('.feed').getBoundingClientRect().bottom,{},end)
  assert.equal(await entry.$('[data-zz-switch]'),null)
  assert.equal(await w.$('.zz-widget-quote'),null)
  await w.$$eval('.zz-widget-frame',els=>els[2].scrollIntoView({block:'center'}))
  await entry.tap('summary')
  await entry.waitForSelector('details:not([open])')
  assert.deepEqual(await feedback(entry,'summary'),['P','move'])
  await w.setViewport({width:390,height:734,isMobile:true,hasTouch:true})
  await current(light,'西')
  await current(notes,'黄昏')
  const expand = '.zz-widget[aria-label="手札"] .zz-widget-control'
  await w.tap(expand)
  await w.waitForSelector('.zz-widget.is-expanded',{visible:true})
  await checkLayout(notes)
  await notes.tap('#times button:first-child')
  await notes.waitForSelector('#times button:first-child[data-zz-current]')
  await w.tap(expand)
  await w.waitForSelector('.zz-widget.is-expanded',{hidden:true})
  await current(notes,'清晨')
  await current(light,'西')
  assert.equal(await notes.$eval('#line',el=>el.textContent),'清晨的光')
  await motion('reduce')
  assert.deepEqual(await feedback(light,'.zz-switch'),[])
  assert.equal(await light.$eval('output',el=>el.value),'白昼')
  await current(notes,'清晨')
  assert.deepEqual(await feedback(notes,'#times button:last-child'),[])
  await current(notes,'黄昏')
  assert.ok(await notes.evaluate(()=>{
    const row = document.querySelector('#times')
    const cursor = new DOMMatrix(getComputedStyle(row,'::after').transform).m41
    return Math.abs(cursor-row.clientWidth/3)<1
  }))
  assert.equal(await w.$eval(field,el=>el.value),'')
  // The migration consumes localStorage. Verify the committed snapshot with
  // the product reader instead of inspecting the obsolete import key.
  const records = await w.evaluate(async store=>{
    const read = req=>new Promise((resolve,reject)=>{
      req.onsuccess=()=>resolve(req.result)
      req.onerror=()=>reject(req.error)
    })
    const db = await read(indexedDB.open('wanshi'))
    try {
      const data = db.transaction(store,'readonly').objectStore(store)
      const [keys,values] = await Promise.all([read(data.getAllKeys()),read(data.getAll())])
      return keys.map((key,i)=>[key,values[i]])
    } finally { db.close() }
  },SNAPSHOT_STORE)
  const kv = new Map(records)
  const snapshot = await readSnapshotInTx({get:async(_,key)=>kv.get(key)})
  const saved = JSON.parse(snapshot.json).slots.find(s=>s.id===multi.activeId).state.messages
  assert.equal(saved.length,2)
  assert.equal(saved[1].content,reply)

  // Three distinct inline play surfaces. Waiting for an earlier card must not
  // cost a later round, and the first real tap/hold must count exactly once.
  const games = await phone()
  multi.slots[0].state.messages[1].content = [
    widget('找光点',`<section style="position:relative;height:200px;background:#142536;color:white">
      <h3>8 秒内找到光点</h3><span>准备</span>
      <button style="position:absolute;transform:translate(-50%,-50%);background:none;padding:0">●</button>
      <script>
        const ball = document.querySelector('button')
        const status = document.querySelector('span')
        let hits = 0
        const timer = setInterval(()=>status.textContent='超时',5000)
        ball.onclick=()=>{clearInterval(timer);status.textContent='命中'+(++hits);ball.style.left='70%'}
      </script></section>`),
    widget('找同伴',`<div style="display:grid;grid-template-columns:repeat(4,1fr);gap:8px">
      ${['甲','乙','甲','乙'].map(text=>'<button class="zz-card">'+text+'</button>').join('')}
      </div><style>
        .zz-card {color:transparent;background:orange;aspect-ratio:1;transition:.2s}
        .zz-card:after {content:"?";color:white}
        .zz-card.show {color:black;background:white}
        .zz-card.show:after {display:none}
      </style><script>
        document.querySelectorAll('button').forEach(b=>b.onclick=()=>b.classList.toggle('show'))
      </script>`),
    widget('慢行',`<button>按住制动</button><output>准备</output><script>
      const out = document.querySelector('output')
      out.value='开始'
      let holds=0
      const id = requestAnimationFrame(()=>out.value='已滑行')
      document.querySelector('button').onpointerdown=()=>{cancelAnimationFrame(id);out.value='制动'+(++holds)}
    </script>`),
    widget('日晷',`<button>看时间</button><output></output><script>
      requestAnimationFrame(()=>document.querySelector('output').value='已显示')
    </script>`),
  ].join('\n')
  await games.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await games.reload()
  await games.waitForSelector('.zz-widget-frame[title="日晷"]',{visible:true})
  const [ball,pairs,brake,sundial] = await Promise.all((await games.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await sundial.waitForFunction(()=>document.querySelector('output')?.value==='已显示')
  await pairs.waitForSelector('[data-zz-faces]')
  await ball.waitForSelector('[data-zz-target]')
  await brake.waitForSelector('[data-zz-hold]')
  assert.equal(await ball.$eval('span',e=>e.textContent),'准备')
  assert.equal(await brake.$eval('output',e=>e.value),'准备')
  assert.ok(await ball.evaluate(()=>[...document.querySelectorAll('h3,button')].every(e=>
    getComputedStyle(e).color==='rgb(255, 255, 255)' && (e.tagName!=='BUTTON'||e.offsetWidth>=44))))
  const front = 'button:first-child'
  assert.equal(await pairs.$eval(front,e=>getComputedStyle(e,'::after').position),'absolute')
  assert.equal(await pairs.$eval(front,e=>e.getAttribute('aria-label')),'第1张，未翻开')
  assert.deepEqual(await feedback(pairs,front),['BUTTON'])
  assert.equal(await pairs.$eval(front,e=>e.getAttribute('aria-label')),null)
  await pairs.tap(front)
  await pairs.waitForSelector('button[aria-label="第1张，未翻开"]')
  assert.deepEqual(await feedback(ball,'button'),['BUTTON'])
  assert.equal(await ball.$eval('span',e=>e.textContent),'命中1')
  assert.equal(await brake.$eval('output',e=>e.value),'准备')
  await brake.tap('button')
  await brake.waitForFunction(()=>document.querySelector('output').value==='制动1')
  assert.equal(await ball.$eval('span',e=>e.textContent),'命中1')
  console.log('PASS 首次点击计分、按下制动、翻牌遮面与读屏、非限时脚本照常启动')
  const tools = await phone()
  const paper = 'background:white;border:1px solid #ddd;padding:16px'
  const pair = (title,type)=>`<div><label>${title}</label><input style="width:100%" type="${type}"></div>`
  multi.slots[0].state.messages[1].content = [
    widget('报价单',`<section style="${paper}"><strong>报价</strong>
      <div style="display:grid">${pair('原价','number')}${pair('数量','number')}${pair('折扣','number')}${pair('单位','text')}</div>
      <div id="cost" style="background:#eff6ee">0</div></section>
      <script>document.querySelector('input').oninput=e=>document.querySelector('#cost').textContent=e.target.value*2</script>`),
    widget('采购',`<section style="${paper}"><strong>采购</strong>
      <style>.pair{display:flex}.pair button.secondary{background:#eef2ff;color:#234}</style>
      <div><input type="text" placeholder="名称"><button id="add">加一项</button></div>
      <div class="pair"><button class="secondary">合并</button><button class="secondary">排序</button></div>
      <div id="list"></div></section>
      <script>
      const list=document.querySelector('#list')
      function render(done) {
        list.innerHTML='<div style="display:flex;align-items:center;padding:6px;gap:8px"><input id="tick" type="checkbox"><span id="item" style="flex:1">全麦面包和一盒鲜牛奶</span><button>删</button></div>'
        list.querySelector('input').checked=done
        list.querySelector('input').onchange=e=>render(e.target.checked)
        list.querySelector('button').onclick=()=>list.replaceChildren()
      }
      document.querySelector('#add').onclick=()=>render(false)
      </script>`),
    widget('路程',`<section style="${paper}"><strong>行程信息</strong>
      <div style="display:grid;grid-template-columns:repeat(2,1fr)">${pair('起始','time')}${pair('到达','time')}</div></section>`),
    widget('自绘',`<div data-zz-motion="off" style="${paper}"><strong>自绘</strong><div style="display:grid">${pair('甲','number')}${pair('乙','number')}</div></div>`),
  ].join('\n')
  await tools.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await tools.reload()
  await tools.waitForSelector('.zz-widget-frame[title="自绘"]',{visible:true})
  const [bill,items,times,custom] = await Promise.all((await tools.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await bill.waitForSelector('[data-zz-result]')
  await times.waitForSelector('[data-zz-columns]')
  await tools.waitForFunction(()=>document.querySelector('iframe[title="路程"]').clientHeight>150)
  // The browser can suspend transitions in offscreen sandboxed frames.
  // Bring the buttons into view before checking their settled paint.
  await items.$eval('.secondary',el=>el.scrollIntoView({block:'center'}))
  await items.waitForFunction(()=>{
    const pair = document.querySelectorAll('[data-zz-secondary] button')
    return pair.length===2 && [...pair].every(el=>el.offsetHeight>=44 && getComputedStyle(el).backgroundColor==='rgba(0, 0, 0, 0)')
  })
  assert.equal(await custom.$eval('strong',el=>el.offsetHeight>0 && !el.closest('[data-zz-fields]')),true)
  assert.ok(await bill.evaluate(()=>{
    const fields = [...document.querySelectorAll('input')]
    return fields.every(e=>e.labels.length===1 && e.offsetHeight>=44) &&
      fields[0].offsetTop===fields[1].offsetTop && fields[0].offsetTop<fields[2].offsetTop &&
      document.querySelector('strong').offsetHeight===0 && document.documentElement.scrollWidth<=innerWidth
  }))
  const sameLine = frame=>frame.$$eval('input',els=>els[0].offsetTop===els[1].offsetTop)
  assert.equal(await sameLine(times),false)
  // Tap the exposed part of a control whose label is behind the sticky title.
  const hidden = await times.$eval('input',el=>el.getBoundingClientRect().top)
  const caption = await times.$eval('label',el=>el.getBoundingClientRect().top)
  await tools.evaluate(offset=>{
    const feed = document.querySelector('.feed')
    const card = document.querySelector('iframe[title="路程"]')
    feed.scrollTop += card.getBoundingClientRect().top+offset-feed.getBoundingClientRect().top-35
  },hidden)
  await times.tap('input')
  await tools.waitForFunction(offset=>{
    const card = document.querySelector('iframe[title="路程"]')
    const bar = card.closest('.zz-widget').querySelector('.zz-widget-float')
    return document.activeElement===card && card.getBoundingClientRect().top+offset>=bar.getBoundingClientRect().bottom-1
  },{},caption)
  await bill.tap('label')
  assert.ok(await bill.evaluate(()=>document.activeElement===document.querySelector('input')))
  const watchBurst = (frame,selector)=>frame.evaluate(selector=>{
    const effects = new Set()
    window.burst = new Promise(resolve=>{
      document.addEventListener('input',()=>{
        const start = performance.now()
        function scan() {
          for (const a of document.querySelector(selector).getAnimations()) if (a.id==='zz-feedback') effects.add(a)
          if (performance.now()-start<500) requestAnimationFrame(scan)
          else resolve(effects.size)
        }
        requestAnimationFrame(scan)
      },{once:true})
    })
  },selector)
  await watchBurst(bill,'#cost')
  await tools.keyboard.type('125',{delay:30})
  assert.equal(await bill.$eval('#cost',el=>el.textContent),'250')
  assert.equal(await bill.evaluate(()=>window.burst),1)
  assert.deepEqual(await feedback(items,'#add'),['item'])
  assert.deepEqual(await feedback(items,'#item'),['tick'])
  assert.ok(await items.$eval('#tick',el=>el.checked))
  await items.tap('#list button')
  assert.equal(await items.$('#item'),null)
  await tools.setViewport({width:390,height:720,isMobile:true,hasTouch:true})
  await times.waitForFunction(()=>innerWidth>324)
  assert.equal(await sameLine(times),true)
  assert.ok(await times.evaluate(()=>document.documentElement.scrollWidth<=innerWidth && !!document.querySelector('strong').offsetHeight))
  await tools.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  assert.deepEqual(await feedback(items,'#add'),[])
  assert.deepEqual(await feedback(items,'#item'),[])
  assert.ok(await items.$eval('#tick',el=>el.checked))
  console.log('PASS 日常工具双栏、时间窄屏回流、标签聚焦、连续输入结果动效、动态增删与点文字勾选')
  const daily = await phone()
  await daily.setViewport({width:390,height:720,isMobile:true,hasTouch:true})
  multi.slots[0].state.messages[1].content = [
    widget('旅行',`<div style="display:grid;gap:8px">${['充电线','护照','车票','预订凭证'].map(t=>
      '<label style="display:flex;border:1px solid #ddd"><input type="checkbox">'+t+'</label>').join('')}</div>`),
    widget('休息',`<div><div id="dial">10:00</div>
      <div style="display:flex"><button data-min="5" style="background:white">5 分钟</button><button data-min="10" style="background:white">10 分钟</button></div>
      <button id="play">暂停</button><button id="again">重置</button><div id="status">计时中</div></div>
      <script>
        const dial=document.getElementById('dial')
        document.querySelector('[data-min="5"]').onclick=()=>dial.textContent='05:00'
        document.querySelector('#play').onclick=e=>e.target.textContent='继续'
        document.querySelector('#again').onclick=()=>{dial.textContent='10:00';document.querySelector('#status').textContent='已重置'}
      </script>`),
    widget('刻度',`<div><label>一档<output>50</output></label><input type="range" value="50">
      <label>二档<output>30</output></label><input type="range" value="30"></div>
      <script>document.querySelector('input').oninput=e=>document.querySelector('output').textContent=e.target.value</script>`),
    widget('浏览',`<div style="display:flex;gap:7px">${['晴天','雨天','阴天','雪天'].map((t,i)=>
      '<button class="weather-tab" style="background:'+(i?'white':'#222')+';color:'+(i?'#222':'white')+'">'+t+'</button>').join('')}</div>
      <div id="forecast">晴天</div><script>
        const list=document.querySelectorAll('.weather-tab')
        for(const b of list)b.onclick=()=>{
          for(const c of list){c.style.background=c===b?'#222':'white';c.style.color=c===b?'white':'#222'}
          document.getElementById('forecast').textContent=b.textContent
        }
      </script>`),
  ].join('\n')
  await daily.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await daily.reload()
  await daily.waitForSelector('.zz-widget-frame[title="浏览"]',{visible:true})
  const [kit,timer,scale,guide] = await Promise.all((await daily.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await kit.waitForSelector('[data-zz-checks]')
  assert.ok(await kit.$$eval('label',els=>els[0].offsetTop===els[1].offsetTop && els[0].offsetHeight>=44))
  assert.deepEqual(await feedback(kit,'label'),['check'])
  assert.ok(await kit.$eval('input',el=>el.checked))
  await timer.waitForSelector('[data-zz-presets]')
  assert.ok((await feedback(timer,'button[data-min="5"]')).includes('dial'))
  assert.equal(await timer.$eval('[aria-current]',el=>el.dataset.min),'5')
  await timer.tap('#play')
  assert.equal(await timer.$eval('#status',el=>getComputedStyle(el).visibility),'hidden')
  await timer.tap('#again')
  assert.equal(await timer.$eval('#status',el=>el.innerText),'已重置')
  assert.equal(await timer.$eval('[aria-current]',el=>el.dataset.min),'10')
  await scale.waitForSelector('[data-zz-range]')
  const slider = await scale.$('input')
  await slider.evaluate(el=>el.scrollIntoView({block:'center'}))
  const box = await slider.boundingBox()
  const finger = await daily.touchscreen.touchStart(box.x+box.width/2,box.y+box.height/2)
  for (const part of [.56,.63,.71,.79]) await finger.move(box.x+box.width*part,box.y+box.height/2)
  // Stop on the new value before lifting. An instant high-speed release is
  // a fling in Chrome, which consumes the next tap as a scroll interruption.
  await scale.waitForFunction(()=>Number(document.querySelector('output').textContent)>70)
  await new Promise(resolve=>setTimeout(resolve,220))
  await finger.move(box.x+box.width*.8,box.y+box.height/2)
  await finger.end()
  assert.ok(await slider.evaluate(el=>el.valueAsNumber>70 && el.value===document.querySelector('output').textContent &&
    parseFloat(el.style.getPropertyValue('--zz-fill'))===el.valueAsNumber && el.getAttribute('aria-labelledby')))
  await guide.$eval('button',b=>b.scrollIntoView({block:'center'}))
  await guide.waitForSelector('[data-zz-choice]')
  assert.deepEqual(await feedback(guide,'button:last-child'),['forecast'])
  assert.equal(await guide.$eval('[data-zz-current]',el=>el.textContent),'雪天')
  assert.equal(await guide.$eval('[aria-current=true]',el=>el.textContent),'雪天')
  await daily.setViewport({width:320,height:568,isMobile:true,hasTouch:true})
  await guide.waitForFunction(()=>innerWidth<300)
  assert.ok(await guide.$$eval('button',els=>els.every(e=>e.offsetWidth>=44 && e.offsetTop===els[0].offsetTop)))
  assert.ok(await kit.$$eval('label',els=>els[0].offsetTop===els[1].offsetTop && els[1].getBoundingClientRect().right<=innerWidth))
  await daily.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  assert.deepEqual(await feedback(guide,'button:first-child'),[])
  assert.ok(await kit.$eval('input',el=>el.checked && getComputedStyle(el,'::before').transitionDuration==='0s'))
  assert.deepEqual(await feedback(kit,'label'),[])
  assert.equal(await kit.$eval('input',el=>el.checked),false)
  console.log('PASS 原生清单、预设确认与暂停提示、触屏拖动跟手、反色页签与减少动态效果')
  const sheets = await phone()
  multi.slots[0].state.messages[1].content = [
    widget('旅行备忘',`<section style="background:#f7f4eb;border:1px solid #ccc;border-radius:20px;padding:12px;max-width:300px;margin:auto">
      <style>@keyframes itemArrival{from{opacity:0;transform:translateY(5px)}} .row{display:flex;gap:8px;align-items:center;animation:itemArrival .22s} .row span{flex:1}</style>
      <div style="font-size:11px">FIELD NOTES</div><h2 style="font-size:23px">备忘</h2><button id="more">加一条</button><div id="rows"></div>
      <script>
        const tasks=['车票','毛巾'].map(name=>({name,checked:false}))
        const rows=document.getElementById('rows')
        function render(){
          rows.innerHTML=tasks.map(t=>'<div class="row"><input type="checkbox" '+(t.checked?'checked':'')+'><span>'+t.name+'</span><button>删</button></div>').join('')
          rows.querySelectorAll('input').forEach((box,i)=>box.onchange=()=>{tasks[i].checked=box.checked;render()})
        }
        document.getElementById('more').onclick=()=>{tasks.push({name:'牙刷',checked:false});render()}
        render()
      </script></section>`),
    widget('夜间',`<div style="background:#17212b;color:white;border:1px solid #456;min-height:170px;padding:16px;font-family:ui-monospace,Menlo,monospace">
      <div style="font-size:22px;font-weight:700">灯光</div><div id="opts"></div>
      <input type="number" aria-label="用电量" oninput="document.getElementById('sum').textContent='¥'+(this.value*0.5).toFixed(2)">
      <div><span>估算</span><strong id="sum">¥0.00</strong><div>本月费用</div></div>
      <script>function draw(on){
        const p=document.getElementById('opts')
        p.innerHTML='<label style="min-height:48px"><input style="opacity:0;position:absolute" type="checkbox" '+(on?'checked':'')+'><i style="width:20px;height:20px;border:1px solid;transition:transform .2s"></i><span>打开</span></label>'
        p.querySelector('input').onchange=e=>draw(e.target.checked)
      }draw(false)</script></div>`),
    widget('有角标',`<div style="position:relative;border:1px solid #ccc;background:#f8f8f8;padding:12px;min-height:155px">
      <h2 style="font-size:20px">快记</h2><button style="position:absolute;right:0;top:0" onclick="this.hidden=true">编辑</button></div>`),
  ].join('\n')
  await sheets.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await sheets.reload()
  await sheets.waitForSelector('[data-surface="framed"]')
  const [memo,night,corner] = await Promise.all((await sheets.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  assert.deepEqual(await sheets.$$eval('.zz-widget',els=>els.map(el=>el.dataset.surface)),['light','dark','framed'])
  assert.ok(await sheets.$$eval('[data-surface]',els=>els.every(e=>{
    const frame = e.querySelector('iframe').getBoundingClientRect()
    const expand = e.querySelector('.zz-widget-control').getBoundingClientRect()
    return frame.width>=280 && expand.width>=40 && expand.height>=40 &&
      (e.dataset.surface==='framed' ? expand.bottom<=frame.top+1 : expand.top>frame.top)
  })))
  assert.ok(await memo.$eval('[data-zz-mast]',el=>{
    const kicker = el.querySelector('[data-zz-kicker]').getBoundingClientRect()
    const head = el.querySelector('[data-zz-headline]').getBoundingClientRect()
    return kicker.top<head.bottom && kicker.right<innerWidth-53 && el.scrollWidth<=el.clientWidth
  }))
  await memo.$eval('#more',el=>el.scrollIntoView({block:'center'}))
  await memo.evaluate(()=>Promise.all(document.getAnimations().map(a=>a.finished)))
  assert.deepEqual(await feedback(memo,'#more'),['牙刷'])
  assert.deepEqual(await feedback(memo,'#rows span'),['INPUT'])
  assert.ok(await memo.$eval('input',b=>b.checked))
  const openMemo = '.zz-widget[aria-label="旅行备忘"] .zz-widget-control'
  await sheets.tap(openMemo)
  await sheets.waitForSelector('.zz-widget.is-expanded')
  assert.ok(await memo.$eval('input',b=>b.checked))
  await sheets.tap(openMemo)
  await sheets.waitForSelector('.zz-widget.is-expanded',{hidden:true})
  assert.deepEqual(await feedback(night,'label span'),['I'])
  assert.ok(await night.$eval('input',b=>b.checked))
  assert.ok(await memo.$eval('input',b=>b.checked))
  await night.tap('input[type=number]')
  await watchBurst(night,'#sum')
  await sheets.keyboard.type('862',{delay:30})
  assert.equal(await night.$eval('[data-zz-value]',el=>el.textContent),'¥431.00')
  assert.equal(await night.evaluate(()=>window.burst),1)
  assert.ok(await night.$eval('[data-zz-total]',el=>getComputedStyle(el).display==='flex' && el.scrollWidth<=el.clientWidth))
  await sheets.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  assert.deepEqual(await feedback(night,'label span'),[])
  await corner.tap('button')
  await sheets.waitForSelector('[aria-label="有角标"][data-surface="light"]')
  assert.ok(await corner.$eval('button',b=>b.hidden && !b.getClientRects().length))
  await sheets.setViewport({width:844,height:390,isMobile:true,hasTouch:true})
  await sheets.waitForSelector('[aria-label="旅行备忘"][data-surface="framed"]')
  await sheets.setViewport({width:320,height:568,isMobile:true,hasTouch:true})
  await sheets.waitForSelector('[aria-label="旅行备忘"][data-surface="light"]')
  assert.ok(await memo.$eval('input',b=>b.checked))
  console.log('PASS 自带版面、双语版头、角落动态避让、增量出场、重建勾选、金额动效与展开状态保留')
  const layouts = await phone()
  multi.slots[0].state.messages[1].content = [
    widget('试色',`<div><style>
      .swatches{display:flex;flex-wrap:wrap;gap:8px}
      .swatches button{background:white;color:#112;font-size:15px;border-radius:100px;padding:8px 15px}
      .swatches .picked{background:#352245;color:white}
      </style><article style="padding:18px;border-radius:18px;background:#efe6ea">
      <h2 style="font-size:20px">取色</h2>
      <div class="swatches"><button class="picked">石榴红</button><button id="teal">孔雀蓝</button><button>墨绿</button><button>浅灰紫</button></div>
      <div style="padding:12px;background:#eee" id="name">石榴红</div>
      <script>document.querySelector('.swatches').onclick=e=>{
        if(!e.target.matches('button'))return
        document.querySelector('.picked').classList.remove('picked')
        e.target.classList.add('picked')
        document.getElementById('name').textContent=e.target.textContent
      }</script></article></div>`),
    widget('里程',`<article style="border-radius:20px;background:#fcf5df;padding:18px">
      <h2 style="font-size:21px">路程</h2><input type="number" aria-label="公里" oninput="document.getElementById('meters').textContent=this.value*1000+' m'">
      <div id="meters" style="background:#fc9;padding:12px">0 m</div><p>仅供参考</p></article>`),
    widget('自绘',`<div data-zz-motion="off"><article style="padding:12px;min-height:180px;border-radius:20px;background:#fbf0ef">
      <h2 style="font-size:22px">版画</h2><button>朝左</button><p style="padding:10px;background:#fee">朝右</p></article></div>`),
    widget('上下文',`<figure><figcaption id="caption">上</figcaption>
      <div style="display:grid"><button aria-pressed="true" aria-controls="caption">上</button>
      <button aria-pressed="false" aria-controls="caption">下</button></div>
      <div id="own" data-zz-motion="off" role="status">上</div>
      <script>document.querySelector('figure').onclick=e=>{
        if(!e.target.matches('button'))return
        for(const b of document.querySelectorAll('button'))b.setAttribute('aria-pressed',b===e.target)
        document.querySelector('figcaption').textContent=document.getElementById('own').textContent=e.target.textContent
      }</script></figure>`),
  ].join('\n')
  await layouts.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await layouts.reload()
  await layouts.waitForSelector('[aria-label="里程"][data-surface]')
  const [swatch,km,own,figure] = await Promise.all((await layouts.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await swatch.waitForFunction(()=>innerWidth>=280 && document.querySelector('[data-zz-options][data-zz-balance]'))
  assert.deepEqual(await layouts.$$eval('.zz-widget',els=>els.map(el=>el.dataset.surface||'')),['light','light','',''])
  const lines = ()=>swatch.$$eval('button',bs=>bs.map(b=>b.offsetTop-bs[0].offsetTop))
  const starts = await lines()
  assert.ok(starts[1]===0 && starts[2]>0 && starts[2]===starts[3])
  assert.ok(await swatch.$$eval('button',bs=>bs.every(b=>b.offsetHeight>=44 && !getComputedStyle(b).transitionProperty.includes('background'))))
  await swatch.$eval('#teal',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(swatch,'#teal'),['name','teal'])
  assert.deepEqual(await feedback(swatch,'#teal'),[])
  assert.equal(await swatch.$eval('#name',n=>n.textContent),'孔雀蓝')
  await km.tap('input')
  await watchBurst(km,'#meters')
  await layouts.keyboard.type('321',{delay:25})
  assert.equal(await km.$eval('#meters',n=>n.textContent),'321000 m')
  assert.equal(await km.evaluate(()=>window.burst),1)
  assert.equal(await own.$('[data-zz-sheet],[data-zz-readout-block]'),null)
  await figure.$eval('button',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(figure,'button:last-child'),['caption'])
  assert.equal(await figure.evaluate(()=>window.captionMotion),'0px 4px')
  assert.deepEqual(await feedback(figure,'button:first-child'),['caption'])
  assert.equal(await figure.evaluate(()=>window.captionMotion),'0px -4px')
  assert.deepEqual(await feedback(figure,'button:first-child'),[])
  // A fully offscreen sandbox can suspend animation frames, including
  // the resize callback. Bring the swatches back before rotating.
  await swatch.$eval('#teal',b=>b.scrollIntoView({block:'center'}))
  await layouts.setViewport({width:450,height:740,isMobile:true,hasTouch:true})
  await swatch.waitForFunction(()=>document.querySelector('.swatches').clientWidth>340 && !document.querySelector('[data-zz-balance]'))
  assert.deepEqual(await lines(),[0,0,0,0])
  await layouts.setViewport({width:320,height:670,isMobile:true,hasTouch:true})
  await swatch.waitForSelector('[data-zz-balance="paired"]')
  assert.deepEqual(await lines(),starts)
  assert.equal(await swatch.$('.zz-err'),null)
  assert.equal(await layouts.$('.zz-widget-note'),null)
  await layouts.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  await figure.$eval('button',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(figure,'button:last-child'),[])
  assert.equal(await figure.$eval('figcaption',n=>n.textContent),'下')
  await swatch.$eval('#teal',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(swatch,'button:first-child'),[])
  assert.equal(await swatch.$eval('#name',n=>n.textContent),'石榴红')
  console.log('PASS 透明包装与无框版面、孤项回流、反色同步、选择和结果动效、原生接管')
  const sums = await phone()
  multi.slots[0].state.messages[1].content = [
    widget('行程',`<div style="padding:18px;border-radius:20px;background:#f1f6ff">
      <style>.pair{display:flex;gap:12px}.pair label{display:grid;flex:1;font-size:12px}.pair input{width:100%;font-size:20px;padding:10px}
      .shortcuts{display:flex}.shortcuts button{border:1px solid;background:white;color:#222;padding:10px 14px;border-radius:100px}</style>
      <h2 style="font-size:22px">到达</h2>
      <div class="pair"><label style="flex:1">出发<input type="time" value="23:40"></label><span>＋</span><label style="flex:1">车程<input type="number" value="45"></label></div>
      <div class="shortcuts"><button data-min="30">直达 30 分钟</button><button data-min="45">通常 45 分钟</button><button data-min="90">换车 90 分钟</button></div>
      <output id="arrival" style="display:block">00:25</output><small>次日</small>
      <script>const duration=document.querySelector('input[type=number]')
        function recalc(){const min=duration.valueAsNumber-20
          document.querySelector('output').textContent='0'+Math.floor(min/60)+':'+String(min%60).padStart(2,'0')}
        duration.oninput=recalc
        document.querySelectorAll('button').forEach(b=>b.onclick=()=>{duration.value=b.dataset.min;recalc()})
      </script></div>`),
    widget('单价',`<section style="background:#f9f5f1;padding:18px;border-radius:16px">
      <style>.operands{display:flex;gap:18px}.operands div{min-width:0;flex:1}.operands input{font-size:30px;padding:0;width:100%}</style>
      <h2 style="font-size:23px">价格</h2><div class="operands"><div>总价<input type="number" value="1000"></div><div>÷</div><div>数量<input type="number" value="25"></div></div>
      <div role="group" class="operands"><button aria-pressed="true" style="border-radius:99px">元</button><button aria-pressed="false" style="border-radius:99px">分</button></div>
      <output style="display:block">40 元</output></section>`),
  ].join('\n')
  await sums.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await sums.reload()
  await sums.waitForSelector('[aria-label="单价"][data-surface]')
  const [travel,unit] = await Promise.all((await sums.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await travel.waitForFunction(()=>innerWidth>=280 && document.querySelector('[data-zz-duration]'))
  for (const width of [320,390]) {
    await sums.setViewport({width,height:750,isMobile:true,hasTouch:true})
    await unit.waitForFunction(w=>Math.abs(innerWidth-w+38)<5,{},width)
    assert.ok(await travel.$eval('input[type=time]',e=>e.clientWidth>=130 && e.value==='23:40'))
    assert.ok(await travel.$$eval('button',bs=>bs.every(b=>b.clientHeight>=42 && b.offsetHeight<62 && b.scrollWidth<=b.clientWidth)))
    assert.ok(await unit.$eval('input',e=>e.clientWidth>=90 && e.clientWidth>=e.scrollWidth && e.value==='1000'))
    assert.equal(await unit.$eval('[role=group]',row=>getComputedStyle(row).display),width===320?'flex':'inline-flex')
  }
  assert.deepEqual(await feedback(travel,'button:last-child'),['arrival'])
  assert.equal(await travel.$eval('output',e=>e.value),'01:10')
  assert.equal(await travel.$eval('[aria-current]',b=>b.dataset.min),'90')
  await travel.tap('input[type=number]')
  await sums.keyboard.press('ArrowUp')
  assert.equal(await travel.$('[aria-current]'),null)
  assert.equal(await travel.$eval('output',e=>e.value),'01:11')
  console.log('PASS 算式操作数、时间选择器、跨日预设与手改撤销')
  const free = await phone()
  multi.slots[0].state.messages[1].content = [
    widget('速记',`<div><h3 style="font-size:21px">速记</h3><p>临时记下此刻的想法，在下方修改文字。</p><label for="draft">正文</label><textarea id="draft">写好</textarea>
      <div role="group" style="display:flex;flex-wrap:wrap"><button onclick="document.getElementById('copy').textContent=document.querySelector('textarea').value">暂存文字</button><button>添加日期</button><button>清空正文</button></div>
      <div id="copy" style="padding:15px;background:white">预览</div><button hidden>用这段</button></div>`),
    widget('图例',`<section style="padding:18px;border-radius:18px;background:#efefef"><h3 style="font-size:21px">图例</h3>
      <style>.keys{display:grid;grid-template-columns:repeat(3,1fr);gap:9px}.keys span{font-size:22px}.keys button{background:white}.keys .on{background:#232;color:white}</style>
      <div class="keys"><button><span>△</span>山峰</button><button><span>○</span>驿站</button><button><span>☆</span>起点</button></div>
      <div style="display:grid;grid-template-columns:1fr 1fr"><button style="font-size:22px">○<span>原地</span></button><button style="font-size:22px">→<span>前方</span></button></div>
      <div id="meaning" style="padding:12px;background:white">图标含义</div>
      <script>document.querySelectorAll('.keys button').forEach(b=>b.onclick=()=>{
        document.querySelector('.on')?.classList.remove('on');b.classList.add('on')
        document.getElementById('meaning').textContent=b.textContent
      })</script></section>`),
    widget('选材',`<section style="padding:18px;border-radius:18px;background:#fff0de"><h3 style="font-size:21px">选材</h3>
      <fieldset><legend>材料</legend><div style="display:flex;flex-wrap:wrap">
      ${['梨木','楠木','桃木'].map((t,i)=>'<div><input style="position:absolute;opacity:0" id="wood'+i+'" type="checkbox"><label for="wood'+i+'">'+t+'</label></div>').join('')}
      </div></fieldset></section>`)
  ].join('\n')
  await free.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await free.reload()
  await free.waitForSelector('[aria-label="选材"][data-surface]')
  const [editor,key,material] = await Promise.all((await free.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await editor.waitForSelector('[data-zz-paper] [data-zz-verbs]')
  await free.waitForSelector('[aria-label="速记"][data-surface="light"]')
  assert.ok(await editor.$$eval('[role=group] button',bs=>bs.every(b=>b.offsetTop===bs[0].offsetTop && b.offsetHeight>=44)))
  assert.deepEqual(await feedback(editor,'[role=group] button'),['copy'])
  await key.$eval('button',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(key,'.keys button'),['SPAN','meaning'])
  assert.deepEqual(await feedback(key,'.keys button'),[])
  assert.equal(await key.$eval('button',b=>getComputedStyle(b).flexDirection),'column')
  assert.ok(await key.$eval('[data-zz-symbols="legend"] button span',e=>e.offsetHeight<23 && e.textContent==='原地'))
  await material.$eval('label',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(material,'label'),['LABEL'])
  assert.ok(await material.$eval('input',e=>e.checked))
  await free.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}])
  assert.deepEqual(await feedback(material,'label:last-child[for=wood1]'),[])
  assert.ok(await material.$eval('#wood1',e=>e.checked))
  console.log('PASS 透明书写区、隐藏后续操作、图形按钮和标签触控反馈')
  const writing = await phone()
  multi.slots[0].state.messages[1].content = [
    widget('署名',`<section style="display:grid">
      <div style="display:grid;grid-template-columns:1fr 1fr"><label>名字<input value="小林"></label><label>部门<input value="版画室"></label></div>
      <label>补充<textarea>插画</textarea></label>
      <button onclick="document.querySelector('output').textContent=Array.from(document.querySelectorAll('input,textarea')).map(e=>e.value).join(' / ')">排印</button>
      <output aria-live="polite">署名</output></section>`),
    widget('提取',`<div style="display:grid"><label>片段<textarea>青苔</textarea></label>
      <button onclick="document.querySelector('span').textContent=document.querySelector('textarea').value">取词</button>
      <div aria-live="polite"><div><span>待选</span><button>使用</button></div></div></div>`),
  ].join('\n')
  await writing.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),multi)
  await writing.reload()
  await writing.waitForSelector('[aria-label="提取"] iframe')
  const [sign,extract] = await Promise.all((await writing.$$('.zz-widget-frame')).map(el=>el.contentFrame()))
  await sign.waitForSelector('[data-zz-inline-fields]')
  await writing.waitForFunction(()=>document.querySelector('[aria-label="署名"] iframe')?.offsetHeight>210)
  async function printDraft() {
    await writing.$eval('[aria-label="署名"] iframe',f=>f.scrollIntoView({block:'center',behavior:'instant'}))
    await writing.waitForFunction(()=>document.querySelector('[aria-label="署名"] iframe').getBoundingClientRect().top>85)
    await sign.locator('button').click()
  }
  await printDraft()
  await sign.waitForFunction(()=>CSS.highlights?.get('zz-editable-value')?.size===3)
  assert.equal(await sign.$eval('output',e=>e.value),'小林 / 版画室 / 插画')
  const origin=await (await sign.frameElement()).boundingBox()
  const [left,top]=await sign.evaluate(()=>{
    const r=[...CSS.highlights.get('zz-editable-value')][0].getBoundingClientRect()
    return [r.x+r.width/2,r.y+r.height/2]
  })
  await writing.touchscreen.tap(origin.x+left,origin.y+top)
  await sign.waitForFunction(()=>document.activeElement===document.querySelector('input'))
  await writing.keyboard.sendCharacter('版画室')
  await printDraft()
  await sign.waitForFunction(()=>CSS.highlights?.get('zz-editable-value')?.size===1)
  assert.equal(await sign.$eval('output',e=>e.value),'版画室 / 版画室 / 插画')
  await extract.$eval('button',b=>b.scrollIntoView({block:'center'}))
  assert.deepEqual(await feedback(extract,'button'),['SPAN'])
  assert.deepEqual(await feedback(extract,'button'),[])
  console.log('PASS 从成稿定位原字段、重复值不误指、逐行结果反馈')
  // Exercise real message replay, not a standalone gallery page. Fixtures
  // are local bitmaps; optionally use twelve original QA captures instead.
  const plates = await phone()
  const files = process.env.ZZ_REPLY_JPEGS?.split(';')
  const pictures = files ? await Promise.all(files.map(async file=>
    'data:image/jpeg;base64,'+(await readFile(file)).toString('base64'))) :
    await plates.evaluate(()=>Array.from({length:12},(_,i)=>{
      const c=document.createElement('canvas')
      c.width=c.height=160
      const ctx=c.getContext('2d')
      ctx.font='32px sans-serif'
      ctx.fillText(String(i+1),10,50)
      return c.toDataURL()
    }))
  assert.equal(pictures.length,12)
  const folder='release-evidence/'+buildId+'/reply-images'
  if (files) await mkdir(folder,{recursive:true})
  const counts=[1,2,3,4,5,12]
  const album=structuredClone(multi)
  album.slots[0].state.messages=counts.flatMap(n=>[
    {role:'user',content:'查看 '+n+' 张'},
    {role:'assistant',content:n===1?'':'图后正文 '+n,...(n===1?{image:pictures[0]}:{images:pictures.slice(0,n)})}
  ])
  album.slots[0].state.messages.push({role:'assistant',content:'![不加载](https://example.invalid/image.jpg)',images:['https://example.invalid/do-not-fetch']})
  await plates.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),album)
  await plates.reload()
  await plates.waitForSelector('.reply-images')
  const sets=await plates.$$('.reply-images')
  assert.equal(sets.length,counts.length)
  assert.equal(await plates.$eval('.assistant-group > .g-flow-missing',e=>e.textContent),'配图暂不可用')
  for (const width of [320,390]) {
    await plates.setViewport({width,height:844,isMobile:true,hasTouch:true})
    await plates.waitForFunction(w=>innerWidth===w,{},width)
    const plans=[]
    for(const [i,section] of sets.entries()) {
      await section.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      // Inert neighbours of a lazy rail may not be decoded until the user
      // actually swipes. Wait for every visible image, not a hidden slide.
      await plates.waitForFunction(el=>{
        const visible=[...el.querySelectorAll('img')].filter(img=>!img.closest('[inert]'))
        return visible.length && visible.every(im=>im.complete && im.naturalWidth>0)
      },{},section)
      const info=await section.evaluate(e=>[e.dataset.galleryLayout,e.clientWidth,e.scrollWidth,
        new Set([...e.querySelectorAll('li')].map(li=>li.offsetTop)).size,e.querySelectorAll('img').length])
      assert.ok(info[1]>240 && info[2]<=info[1]+1 && info[3]<=2,JSON.stringify(info))
      assert.equal(info[4],info[0]==='paged'?3:counts[i])
      plans.push(info[0])
      if (files && width===390) await section.screenshot({path:folder+'/'+counts[i]+'.jpg',type:'jpeg',quality:92})
    }
    assert.equal(plans[0],'single')
    assert.equal(plans.at(-1),'paged')
    if(!files) assert.deepEqual(plans.slice(1,5),['grid','grid','grid',width===320?'paged':'grid'])
    console.log('PASS 回复图集',width,plans.join('/'))
  }
  const last=sets.at(-1)
  // Use the current client rect after viewport changes; the gallery lives
  // inside the scrolling feed, not the document's scroll root.
  async function tapPlate(selector) {
    const [x,y]=await last.$eval(selector,b=>{
      const r=b.getBoundingClientRect()
      return [r.x+r.width/2,r.y+r.height/2]
    })
    await plates.touchscreen.tap(x,y)
  }
  await last.$eval('.gallery-browse',b=>b.scrollIntoView({block:'center'}))
  await tapPlate('.gallery-browse')
  await plates.waitForSelector('.gallery-index button:last-child')
  assert.equal((await last.$$('.gallery-index button')).length,12)
  if(files) {
    await last.evaluate(e=>e.scrollIntoView({block:'center'}))
    await last.$$eval('.gallery-index img',imgs=>Promise.all(imgs.map(im=>im.decode())))
    await last.screenshot({path:folder+'/index.jpg',type:'jpeg',quality:92})
  }
  await last.$eval('.gallery-index button:last-child',b=>b.scrollIntoView({block:'center'}))
  await tapPlate('.gallery-index button:last-child')
  await plates.waitForFunction(()=>[...document.querySelectorAll('.g-page-count')].at(-1)?.textContent==='12/12')
  await last.$eval('.g-page-rail',b=>b.scrollIntoView({block:'center'}))
  await tapPlate('.g-page-slide:last-child button')
  await plates.waitForSelector('dialog[open] .g-viewer-stage img')
  assert.equal(await last.$eval('dialog img',img=>img.src),pictures[11])
  await plates.keyboard.press('ArrowLeft')
  assert.equal(await last.$eval('dialog img',img=>img.src),pictures[10])
  await plates.keyboard.press('Escape')
  await plates.waitForSelector('dialog[open]',{hidden:true})
  assert.equal(await last.$eval('.g-page-count',el=>el.textContent),'12/12')
  console.log('PASS 图组按轮隔离、总览直达末张、原图与返回、拒绝外链自动加载')
  assert.deepEqual(failures,[])
  console.log('PASS 多组件隔离、页签与开关动效、减少动态效果、展开与确认避让、换句撤回、原文保留，无外部请求。构建',buildId)
} finally {
  await browser?.close()
  await site.close()
}
