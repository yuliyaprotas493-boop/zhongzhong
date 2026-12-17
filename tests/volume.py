import os
from playwright.sync_api import sync_playwright, expect
import json
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
 for n,w,h in [(130,390,844),(3,320,568),(500,430,932)]:
  p=b.new_page(viewport={'width':w,'height':h},is_mobile=True,has_touch=True)
  p.on('pageerror',lambda e:print('ERROR',e))
  p.route('**/*',lambda r:r.continue_() if r.request.url.startswith('http://127.0.0.1') else r.abort())
  p.set_default_timeout(10000)
  msg=[dict(role='assistant',content=f'第{i}段。'+('晨光落在书页上，窗外传来脚步声。'*8)) for i in range(1,n+1)]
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
  p.goto('http://127.0.0.1:4192/')
  def snap(name):
   p.wait_for_timeout(380)
   p.screenshot(path=f'/tmp/qa{name}{n}.png')
   print(n,name,p.evaluate("""[...document.querySelectorAll('.feed,.tab-pane,.xx-card,.tj-grid,.page-pane,.composer,.tabbar,.adaptive-list,.tj-body')].filter(el=>el.offsetWidth&&el.scrollWidth>el.clientWidth+2).map(el=>el.className)"""))
  p.locator('.resume:visible,.feed:visible').first.wait_for()
  snap('welcome')
  if p.locator('.resume').is_visible(): p.locator('.resume').tap()
  p.locator('.feed:visible').first.wait_for()
  snap('feed')
  print('mounted',p.locator('.assistant-group').count(),p.locator('body').inner_text()[:45])
  assert p.locator('img').count()==0
  if n>24:
   assert 0 < p.locator('.assistant-group').count() <= 24
   p.mouse.move(140,300)
   p.mouse.wheel(0,-1700)
   # Replacing a spacer changes scrollTop. The same visible paragraphs must
   # stay mounted at their positions on *every* frame through wheel settle.
   p.wait_for_timeout(500)
   report=p.locator('.feed').evaluate('''async feed=>{
    const top=feed.getBoundingClientRect().top, bottom=document.querySelector('.composer').getBoundingClientRect().top
    const anchors=[...feed.querySelectorAll('.assistant-group .prose-para')].filter(el=>{
      const box=el.getBoundingClientRect()
      return box.bottom>top+48 && box.top<bottom
    }).map(el=>({el,text:el.textContent,y:el.getBoundingClientRect().top}))
    if(!anchors.length)throw Error('No visible paragraph')
    const before=feed.scrollTop, began=performance.now()
    let max=0, frames=0, minGap=Infinity
    do{
      await new Promise(requestAnimationFrame)
      for(const {el,text,y} of anchors){
        if(!feed.contains(el)||el.textContent!==text)throw Error('Reading anchor removed or replaced')
        const box=el.getBoundingClientRect()
        if(!box.height||box.bottom<=top||box.top>=bottom)throw Error('Reading anchor hidden')
        max=Math.max(max,Math.abs(box.top-y))
      }
      minGap=Math.min(minGap,feed.scrollHeight-feed.scrollTop-feed.clientHeight)
      frames++
    }while(performance.now()-began<900)
    return {count:anchors.length,max,frames,minGap,before,after:feed.scrollTop}
   }''')
   print('reading anchor',report)
   assert report['before']>0 and report['after']>0 and report['minGap']>100
   assert report['frames']>=2 and report['max']<2
   p.locator('.composer textarea').fill('保留本档输入')
  p.locator('.tab-btn').nth(1).tap()
  snap('people')
  if n==130:
   page=p.locator('.ledger-pages')
   assert '14–25' in page.inner_text()
   page.get_by_text('更早').tap()
   assert '2–13' in page.inner_text()
   page.get_by_text('更早').tap()
   assert '1–1' in page.inner_text()
   assert p.locator('.account-view tbody td').last.inner_text()=='10'
   page.get_by_text('较新').tap()
   assert '2–13' in page.inner_text()
   assert p.locator('.account-view tbody td').last.inner_text()=='130'
   print('ledger ok')
  if n>8:
   p.get_by_label('搜索物品').fill('物件'+str(n))
   assert p.locator('.xx-bag-item').count()==1
   p.get_by_label('搜索人物').fill('林某'+str(n))
   assert p.locator('.xx-person').count()==1
  p.locator('.tab-btn').nth(3).tap()
  snap('catalog')
  assert p.locator('.pb-tj-card').count()==min(24,n)
  if n>24:
   p.locator('.catalog-more').click()
   assert p.locator('.pb-tj-card').count()==48
   p.get_by_label('搜索图鉴').fill('物件'+str(n))
   assert p.locator('.pb-tj-card').count()==1
   snap('search')
   p.locator('.pb-tj-card').tap()
   p.wait_for_selector('.entry-description')
   p.get_by_label('返回图鉴').tap()
   p.get_by_label('搜索图鉴').fill('')
   assert p.locator('.pb-tj-card').count()==24
  p.locator('.tab-btn').nth(2).tap()
  snap('reader')
  p.locator('.tab-btn').last.tap()
  p.locator('[data-kind="saves"]').tap()
  p.get_by_text('载入存档',exact=True).first.click()
  p.wait_for_timeout(800)
  assert p.locator('.composer textarea').input_value()==''
  p.locator('.tab-btn').nth(1).tap()
  assert p.locator('.xx-bag-item').count()==1
  p.wait_for_timeout(480);print('switch',p.locator('body').inner_text()[:180],p.locator('.xx-bag-item').text_content());snap('switched')
  # content-visibility:auto may skip the offscreen subtree below a long ledger.
  item=p.locator('.xx-bag-item')
  item.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})")
  expect(item).to_be_in_viewport()
  expect(item).to_contain_text('另一本书',use_inner_text=True)
  item.get_by_text('另一本书',exact=True).wait_for(state='visible')
  assert '另一本书' in item.inner_text()
  print(n,'switch ok')
  p.close()
