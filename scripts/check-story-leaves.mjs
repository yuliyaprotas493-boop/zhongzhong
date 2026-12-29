// Local two-chapter fixture, no model or user profile. Run after npm run check.
import assert from 'node:assert/strict'
import {mkdir,readFile,writeFile} from 'node:fs/promises'
import {createServer,preview} from 'vite'
import puppeteer from 'puppeteer-core'

const {buildId}=JSON.parse(await readFile('dist/version.json','utf8'))
const folder='release-evidence/'+buildId+'/story-leaves'
await mkdir(folder,{recursive:true})
const source=await createServer({configFile:false,appType:'custom',logLevel:'error',
  server:{middlewareMode:true,watch:null,ws:false,hmr:false},optimizeDeps:{noDiscovery:true,include:[]}})
const {newGameState}=await source.ssrLoadModule('/src/wanshi/types.ts').finally(()=>source.close())
const state=newGameState()
const first=[
  '河堤上只剩他们两个。风吹过来，船缆在石柱上磨出一声轻响。',
  '林岚说：“再等一会儿，河上还有一盏灯。”',
  '渡口木牌上写着“停航”两个字。',
  '「你听见了吗？」',
  '他不知道“停航”是什么意思。',
  '他把笠帽交给随从，问林岚：“还缺什么？”',
  '林岚转身行礼：“缺一盏灯。”',
  '纸条上写着：“请在此处等候。”',
  '屏幕上出现一行字：“请稍后再试。”',
  '他心里只有一个念头：“我必须走。”',
  '她把右手拢在耳后，等那声音再响一次。对岸没有人回答，密密的秋雨从河心一路追到脚边。',
  '照看渡口的老人已经收了桌子。桌子搁在棚子里，四条腿朝天，最短的那条用一片折起来的旧船票垫过，油印的日子还看得清。',
  '林岚记得那天。她和哥哥从镇上买了两斤糖，回来的船靠不了岸，两个人坐在船舱门槛上，一粒一粒地吃，直吃到舌头发麻。',
  '他们最后把糖纸叠成一只只小船。她的船总是歪向一边，哥哥就撕下一小截票根，塞进另一边的船舷。',
  '后来老人问她要了一张没用完的船票。她那时候不知道他拿去做什么。',
  '雾里浮出三个光点。最远的一个在桥头，另外两个一高一低，隔着半条河。从岸上望过去，近的那个几乎不动。',
  '她把背包放下，沿石阶走到最下面一级，蹲下来。鞋边的水已经没过青苔，河面上漂着半个红色塑料桶。',
  '桶底碰到木桩，响了两下。还有一声从更远的地方传过来，清亮得多，像是谁拿一把汤匙敲在搪瓷缸沿上。',
  '林岚直起身来。她把贴在额角的湿头发一把捋到耳后，又低头看了看水面。她从背包侧袋里掏出一个掉了漆的蓝杯子，拧开盖子，把剩下那点凉茶泼进水里。'
]
const second=['灯转了个弯，露出船头那一小块白漆。','“往这边来！”','小船在最后一级台阶前停稳了。']
const count=Array.from(first.join('')).length
assert.ok(count>=500)
Object.assign(state,{phase:'ended',ended:true,step:2,character:{姓名:'林岚'},
  chronicle:{适配表:'[章节长度] '+count+' 字'},
  messages:[
    {role:'user',content:'等船。'},
    {role:'assistant',content:'[章] 1 :: 渡口\n'+first.join('\n\n')},
    {role:'user',content:'敲两下杯子，给他回个信。'},
    {role:'assistant',content:'[章] 2 :: 回音\n'+second.join('\n\n')+'\n[终] 两声回音 :: 哥哥听见杯声，循着声音把船划回了渡口。'}
  ]})
const save={activeId:'ferry',slots:[{id:'ferry',name:'渡口',state,savedAt:new Date().toISOString()}]}
const site=await preview({configFile:false,preview:{host:'127.0.0.1',port:0},logLevel:'error'})
const url=site.resolvedUrls.local[0]
const report={buildId,source:'isolated two-chapter fixture',views:[],errors:[]}
let browser
try{
  browser=await puppeteer.launch({...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{channel:'chrome'}),
    args:['--disable-background-networking','--disable-sync','--no-first-run']})
  for(const [width,height] of [[390,844],[320,568]]){
    const ctx=await browser.createBrowserContext()
    const p=await ctx.newPage()
    p.setDefaultTimeout(7000)
    p.on('pageerror',e=>report.errors.push(e.message))
    await p.setRequestInterception(true)
    p.on('request',req=>{
      if(req.method()!=='GET'||(!req.url().startsWith(url)&&! /^(data|blob):/.test(req.url()))){
        report.errors.push(req.method()+' '+req.resourceType())
        return req.abort()
      }
      return req.continue()
    })
    await p.setViewport({width,height,isMobile:true,hasTouch:true})
    const settle=()=>p.evaluate(async()=>{
      await document.fonts.ready
      const frame=()=>new Promise(r=>requestAnimationFrame(r))
      await frame();await frame()
      await Promise.allSettled(document.getAnimations().filter(a=>a.playState==='running'&&
        a.effect?.getComputedTiming().endTime<1200).map(a=>a.finished))
      await frame()
    })
    const wait=s=>p.waitForSelector(s,{visible:true})
    const shot=async name=>{
      await settle()
      await p.screenshot({path:folder+'/'+width+'-'+name+'.png'})
      const overflow=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll(
        '.story-desk,.feed,.feed-inner,.chapter,.prose-para,.ending,.reader-page,.reader-scroll,.reader-text,.reader-toolbar'
      )].filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.tagName))
      report.views.push({width,height,name,overflow})
      assert.deepEqual(overflow,[],width+' '+name+' horizontal overflow')
    }
    const target=async (selector,tap=true)=>{
      const el=await wait(selector)
      await el.evaluate(e=>e.scrollIntoView({block:'center',behavior:'instant'}))
      await settle()
      const point=await el.evaluate(e=>{
        const b=e.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2
        return !e.disabled&&b.width>=40&&b.height>=40&&e.contains(document.elementFromPoint(x,y))?[x,y]:null
      })
      assert.ok(point,'Cannot reach '+selector)
      if(tap)await p.touchscreen.tap(...point)
    }
    const prose=async (selector,expected)=>{
      const lines=await p.$$eval(selector,ps=>ps.map(el=>({
        text:el.textContent.trim(),speech:el.classList.contains('is-speech')
      })))
      for(const text of expected)assert.ok(lines.some(line=>line.text===text),'Text changed: '+text)
      for(const [i,text] of expected.entries()){
        const spoken=expected===first ? [1,3,5,6].includes(i) : i===1
        assert.equal(lines.find(line=>line.text===text).speech,spoken,'Speech: '+text)
      }
    }
    await p.goto(url)
    await p.evaluate(data=>localStorage.setItem('wanshi.saves.v1',JSON.stringify(data)),save)
    await p.reload()
    await wait('.feed .ending')
    await settle()
    await p.waitForSelector('#story-action',{hidden:true})
    const chapters='.feed .chapter-mark:not(.ending *)'
    assert.equal(await p.$$eval(chapters,els=>els.length),2)
    assert.deepEqual(await p.$$eval(chapters,els=>els.map(e=>e.querySelector('.chapter-name')?.textContent)),['渡口','回音'])
    assert.equal(await p.$('.chapter-mark svg,.chapter-mark canvas,.ending .chapter-mark,.ending .closing-seal'),null)
    assert.equal(await p.$eval('.feed .user-message',e=>getComputedStyle(e).backgroundImage),'none')
    await prose('.feed .prose-para',first)
    await prose('.feed .prose-para',second)
    await p.$eval('.feed',el=>el.scrollTop=0)
    await shot('dialogue')
    await p.$$eval(chapters,els=>els[1].scrollIntoView({block:'center'}))
    await shot('chapter')
    await p.$eval('.feed',el=>el.scrollTop=el.scrollHeight)
    await shot('ending')
    const ending=await p.$eval('.ending',el=>el.textContent)
    assert.ok(ending.includes('两声回音')&&ending.includes('哥哥听见杯声，循着声音把船划回了渡口。'))
    await target('.ending .restart-btn',false)
    assert.equal(await p.$eval('.ending details',e=>e.open),false)
    await target('.ending details summary')
    await wait('.ending details[open] [aria-label="五维雷达图"]')
    await shot('stats')
    await target('.ending details summary')
    await target('.ending-read')
    await wait('.reader-scroll .chapter-mark')
    const toolbar='.reader-toolbar '
    const turn=async direction=>{
      if(direction==='下一')await target('.reader-next')
      else {
        await target(toolbar+'[aria-label="章节目录"]')
        await settle()
        await target('.rd-chapters .rd-chapter:first-child')
      }
      await settle()
    }
    await settle()
    if(await p.$eval(toolbar+'[aria-label="上一章"]',el=>!el.disabled))await turn('上一')
    assert.equal(await p.$eval('.reader-scroll .chapter-name',e=>e.textContent),'渡口')
    await prose('.reader-text p',first)
    await shot('reader')
    await turn('下一')
    await prose('.reader-text p',second)
    await shot('next')
    await target(toolbar+'.rd-return-chat')
    await wait('.feed .ending')
    await settle()
    await p.waitForSelector('#story-action',{hidden:true})
    assert.equal(await p.$eval('.ending',el=>el.textContent),ending)
    await ctx.close()
    console.log('PASS',width,'对白、章节、结局与回读')
  }
  assert.deepEqual(report.errors,[])
  report.passed=true
}finally{
  await browser?.close()
  await site.close()
  await writeFile(folder+'/metrics.json',JSON.stringify(report,null,2)+'\n')
}
