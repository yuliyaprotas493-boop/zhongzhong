import os
from playwright.sync_api import sync_playwright
from pathlib import Path
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
 for standalone in [True,False]:
  p=b.new_page(viewport={'width':375,'height':812},is_mobile=True,has_touch=True)
  errors=[]
  p.on('pageerror',lambda e:errors.append(str(e)))
  p.set_default_timeout(8000)
  url='http://127.0.0.1:4192/'
  def route(r):
   if not r.request.url.startswith(url):errors.append('external');return r.abort()
   if standalone and r.request.url==url:return r.fulfill(path='Zhongzhong.html',content_type='text/html')
   return r.continue_()
  p.route('**/*',route)
  p.goto(url)
  p.wait_for_selector('.rail')
  p.wait_for_timeout(420)
  print('standalone',standalone,'entry',p.evaluate('performance.getEntriesByType("resource").map(r=>r.name.split("/").pop())'))
  assert p.locator('.rail .enter strong').inner_text()=='种种'
  p.get_by_label('下一个题材').tap()
  p.wait_for_timeout(560)
  assert p.locator('.rail .enter strong').inner_text()=='仙侠'
  p.get_by_role('button',name='全部题材',exact=True).tap()
  p.locator('[data-genre=wuxia]').tap()
  p.locator('dialog footer button').tap()
  p.wait_for_selector('.creation-input')
  p.locator('.creation-input').first.fill('小满')
  p.wait_for_timeout(350)
  p.screenshot(path=f'/tmp/newlocal{standalone}.png')
  p.get_by_text('请模型起草',exact=True).tap()
  p.locator('.sd-row-edit').first.tap()
  p.locator('input[type=password]').fill('local-only-dummy')
  p.get_by_text('保存到该接口',exact=True).tap()
  p.wait_for_timeout(450)
  p.reload()
  p.wait_for_selector('.landfall')
  assert '连接模型' not in p.locator('.landfall').inner_text()
  p.locator('.resume').tap()
  p.wait_for_selector('.creation-input')
  assert p.locator('.creation-input').first.input_value()=='小满'
  assert p.locator('.version-notice').count()==0
  assert not errors,errors
  p.close()
  print('ok')
