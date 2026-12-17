import os
from playwright.sync_api import sync_playwright
import json
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
 for n,w,h in [(5,320,568),(50,390,844),(500,430,932),(5,1100,820),(5,1440,920),(5,780,360),(5000,390,844)]:
  p=b.new_page(viewport={'width':w,'height':h},is_mobile=True,has_touch=True)
  errors=[];p.on('pageerror',lambda e:errors.append(str(e)))
  p.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1') else r.abort())
  p.set_default_timeout(10000)
  msg=[dict(role='assistant',content=f'第{i}段。'+('晨光落在书页上，窗外传来脚步声。'*1)) for i in range(1,n+1)]
  items=[dict(name=f'物件{i}',desc='旧书店的一件纪念品。',qty=i) for i in range(1,min(n,50)+1)]
  people=[dict(name=f'林某{i}',role='朋友',note='一起走过一段路。',val=30) for i in range(1,min(n,50)+1)]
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
  p.goto('http://127.0.0.1:4192/')
  p.wait_for_selector('.tab-btn',timeout=30000)
  p.wait_for_timeout(450)
  count=p.locator('.assistant-group').count()
  print(n,w,'mounted',count)
  assert 0<count<=24
  tabs=p.locator('.tab-btn')
  p.evaluate("""()=>{
    const buttons=document.querySelectorAll('.tab-btn')
    const emit=(i,type)=>buttons[i].dispatchEvent(new PointerEvent(type,{pointerId:i+1,bubbles:true,clientX:88}))
    emit(0,'pointerdown');emit(1,'pointerdown')
    if(![0,1].every(i=>buttons[i].querySelector('svg').style.scale))throw Error('two presses')
    emit(0,'pointercancel');emit(1,'pointerup')
    for(let i=0;i<12;i++){emit(0,'pointerdown');emit(0,'pointerup')}
  }""")
  p.wait_for_timeout(800)
  assert tabs.locator('svg').evaluate_all("all=>all.length>0 && all.every(e=>!e.style.scale)")
  tabs.nth(3).tap()
  p.wait_for_selector('.pb-tj-card')
  p.wait_for_timeout(350)
  a,second=p.locator('.pb-tj-card').evaluate_all('els=>els.slice(0,2).map(e=>e.getBoundingClientRect().y)')
  print(p.locator(".tj-grid").first.evaluate("e=>[e.clientWidth,getComputedStyle(e).gridTemplateColumns]"))
  assert abs(a-second)<1,(a,second)
  if w==390:p.screenshot(path='/tmp/atlas157.png')
  tabs.last.tap()
  p.wait_for_selector('.pb-more-matrix')
  p.wait_for_timeout(350)
  rects=p.locator('.pb-more-matrix .mp-row').evaluate_all('els=>els.map(e=>[e.offsetTop,e.clientWidth,e.scrollWidth,e.clientHeight])')
  print(rects)
  assert len(rects)==4 and len(set(r[0] for r in rects))==2 and all(r[1]>=r[2]-1 and r[3]>=44 for r in rects)
  if w==390:p.screenshot(path='/tmp/matrix157.png')
  assert not errors,errors
  p.close()
