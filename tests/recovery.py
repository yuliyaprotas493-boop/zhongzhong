import os
from playwright.sync_api import sync_playwright
import json
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
 for i,raw in enumerate(['```wanshi-ui\n{"schema":"wanshi-composition","version":1,"root":{','```wanshi-ui\n{"root":{"type":"UnknownNode"}}\n```','第一天，雨过天晴。']):
  p=b.new_page(viewport={'width':320,'height':640},is_mobile=True,has_touch=True)
  p.on('pageerror',lambda e:print('ERROR',e))
  external=[]
  def route(r):
   if r.request.url.startswith('http://127.0.0.1:4192/'):return r.continue_()
   external.append(r.request.method)
   r.abort()
  p.route('**/*',route)
  p.set_default_timeout(4000)
  state=dict(genre='wuxia',phase='character',step=1,character={},stats={},messages=[dict(role='assistant',protocol=2,content=raw)],decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
  data=dict(activeId='one',slots=[dict(id='one',name='测试',savedAt='2026-11-11T00:00:00Z',state=state)])
  p.add_init_script("if(!sessionStorage.seed){sessionStorage.seed='1';localStorage.setItem('wanshi.saves.v1',JSON.stringify("+json.dumps(data,ensure_ascii=False)+"))}")
  p.goto('http://127.0.0.1:4192/')
  p.wait_for_timeout(650)
  p.screenshot(path=f'/tmp/rec{i}.png')
  body=p.locator('.feed').inner_text()
  print('case',i,body[:210])
  assert 'wanshi-composition' not in body and 'UnknownNode' not in body
  assert p.locator('.creation-submit').count()==1
  field=p.locator('.creation-input[type=text]').first
  field.fill('林小满')
  p.reload()
  p.wait_for_selector('.creation-input[type=text]')
  assert field.input_value()=='林小满'
  p.set_viewport_size({'width':320,'height':350})
  field.focus()
  field.scroll_into_view_if_needed()
  assert p.locator('.feed').evaluate('e=>e.scrollWidth<=e.clientWidth+1')
  assert not external,external
  p.close()
