import os
from playwright.sync_api import sync_playwright
import json
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
 for n,w,h in [(1,390,844)]:
  p=b.new_page(viewport={'width':w,'height':h},is_mobile=True,has_touch=True)
  p.on('pageerror',lambda e:print('ERROR',e))
  p.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1') else r.abort())
  p.set_default_timeout(10000)
  msg=[dict(role='assistant',content=f'第{i}段。'+('晨光落在书页上，窗外传来脚步声。'*8)) for i in range(1,n+1)]
  msg[-1]['content']='## 一封迟到的信\n午后的光照进旧书店。你翻开一本旧书，**一封信**从书页间滑落。\n- **收件人**：信封上是你的名字。\n- 寄件地址：南街的老邮局，那里早在十年前就已经关门了。\n- 邮戳：明天。\n信里只有一句话。\n[密]\n不要展示的秘密'
  items=[dict(name=f'物件{i}',desc='旧书店的一件纪念品。',qty=i) for i in range(1,n+1)]
  people=[dict(name=f'林某{i}',role='朋友',note='一起走过一段路。',val=30) for i in range(1,n+1)]
  entries={e['name']:dict(name=e['name'],kind='材料' if i%2==0 else '人物',grade='',desc=e['desc']) for i,e in enumerate(items)}
  state=dict(genre='wuxia',phase='life',step=1,character={'姓名':'林叶'},stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),messages=msg,decisions=[],dash=dict(items=items,people=people),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries=entries,ladders={}))
  data=dict(activeId='one',slots=[dict(id='one',name='旧书店',savedAt='2026-11-11T00:00:00Z',state=state)])
  if n==130:
   state['ledger']={'checkedFromTurn':0,'entries':[dict(id=f'e{i}',kind='income',currency='文钱',amount=10,desc=f'收入{i}',raw=f'收入{i}',turn=0,at=i) for i in range(25)]}
  import copy
  other=copy.deepcopy(state)
  other['dash']={'items':[{'name':'另一本书','qty':1}], 'people':[]}
  other['tujian']={'entries':{},'ladders':{}}
  other['messages']=msg[:2]
  data['slots'].append(dict(id='two',name='第二个存档',savedAt='2026-11-10T00:00:00Z',state=other))
  p.add_init_script("localStorage.setItem('wanshi.saves.v1', JSON.stringify("+json.dumps(data,ensure_ascii=False)+"));localStorage.setItem('wanshi.theme.v1','scroll')")
  p.add_init_script(r"""
  localStorage.setItem('wanshi.apis.v1', JSON.stringify({activeId:'test',items:[{id:'test',name:'test',url:'https://test.invalid/v1',key:'local-test',model:'test',enabled:true}]}))
  const original = window.fetch;
  window.fetch=async (url,opts)=>{
    if (String(url).startsWith('http')&&!String(url).includes('127.0.0.1')) {
      return new Response(new ReadableStream({start(ctrl){
        window.put = text => ctrl.enqueue(new TextEncoder().encode('data: '+JSON.stringify({id:'mock',model:'test',choices:[{index:0,delta:{content:text},finish_reason:null}]})+'\n\n'));
        window.done = () => {ctrl.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));ctrl.close()}
      }}),{headers:{'Content-Type':'text/event-stream'}})
    }
    return original(url,opts)
  }""")
  p.goto('http://127.0.0.1:4192/')
  def snap(name):
   p.wait_for_timeout(380)
   p.screenshot(path=f'/tmp/qa{name}{n}.png')
   print(n,name,p.evaluate("""[...document.querySelectorAll('.feed,.tab-pane,.xx-card,.tj-grid,.page-pane,.composer,.tabbar,.adaptive-list,.tj-body')].filter(el=>el.offsetWidth&&el.scrollWidth>el.clientWidth+2).map(el=>el.className)"""))
  snap('welcome')
  if p.locator('.resume').is_visible(): p.locator('.resume').tap()
  snap('formatted')
  assert p.locator('.prose .rich-item').count()==3
  p.locator('.tab-btn').nth(2).tap()
  snap('formattedreader')
  assert '不要展示的秘密' not in p.locator('.reader-text').inner_text()
  assert p.locator('.reader-text strong').count()>=3
  p.locator('.tab-btn').first.tap()
  p.locator('.composer textarea').fill('读下去。')
  p.locator('.send-btn').tap()
  snap('waiting')
  print(p.locator('body').inner_text()[-250:])
  p.wait_for_function("typeof window.put==='function'")
  def chunk(t):
   p.evaluate('s=>window.put(s)',t)
   p.wait_for_timeout(220)
  chunk('## 信的背面\n你发现**那行字')
  snap('half')
  assert '那行字' in p.locator('.feed').inner_text()
  assert '**' not in p.locator('.feed').inner_text()
  chunk('**在变淡。\n- **时间**：明天八点\n[密]\n隐藏的秘密')
  snap('more')
  assert '隐藏的秘密' not in p.locator('.feed').inner_text()
  assert p.locator('.feed').inner_text().count('那行字')==1
  chunk('\n```wanshi-ui\n{"schema":"wanshi-composition","version":1,"root":{"type":"Column","children":[{"type":"Progress","props":{"label":"阅读进度","value":1,"max":3}},{"type":"Text","props":{"text":"未写完')
  snap('partial')
  assert '阅读进度' in p.locator('.story-composition').inner_text()
  assert '未写完' not in p.locator('.feed').inner_text()
  assert 'wanshi-composition' not in p.locator('.feed').inner_text()
  print('partial',p.locator('.story-composition').count(),p.locator('.feed').inner_text()[-100:])
  chunk('的信"}}]}}\n```\n')
  snap('complete')
  assert '未写完的信' in p.locator('.story-composition').inner_text()
  print('complete',p.locator('.story-composition').count(),p.locator('.feed').inner_text()[-100:])
  chunk('\n'+('长长的街道上，行人匆匆。'*8+'\n')*10)
  snap('growing')
  p.mouse.move(155,340)
  p.mouse.wheel(0,-600)
  p.wait_for_timeout(800)
  top=p.locator('.feed').evaluate('e=>e.scrollTop')
  chunk('街道尽头的灯亮了。'*30)
  snap('back')
  assert abs(p.locator('.feed').evaluate('e=>e.scrollTop')-top)<3
  p.locator('.jump-bottom').tap()
  p.wait_for_timeout(800)
  assert p.locator('.feed').evaluate('e=>e.scrollHeight-e.scrollTop-e.clientHeight') < 3
  p.locator('.pause-btn').tap()
  p.get_by_label('继续生成').tap()
  p.locator('.stop-btn').tap()
  snap('stopped')
