import os
from playwright.sync_api import sync_playwright
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
 for w,h in [(320,568),(390,844),(1280,800)]:
  p=b.new_page(viewport={'width':w,'height':h},has_touch=True,is_mobile=True)
  p.set_default_timeout(10000)
  p.on('pageerror',lambda e: print('ERROR',e))
  p.route('**/*',lambda r: r.continue_() if r.request.url.startswith('http://127.0.0.1') else r.abort())
  p.add_init_script("""localStorage.setItem('wanshi.apis.v1', JSON.stringify({activeId:'test',items:[{id:'test',name:'test',url:'https://test.invalid/v1',key:'local-test',model:'test',enabled:true}]}))""")
  p.goto('http://127.0.0.1:4192/')
  def snap(n):
   p.wait_for_timeout(360)
   p.screenshot(path=f'/tmp/v{n}{w}.png')
   print(w,n,p.evaluate("""Array.from(document.querySelectorAll('main,dialog,.settings-body,.tab-pane,.feed,.composer,.tabbar,.results')).filter(e=>e.offsetWidth && e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.scrollWidth,e.clientWidth])"""))
  snap('home')
  p.get_by_role('button',name='全部题材',exact=True).click()
  snap('pick');p.locator('[data-genre=xianxia]').click();snap('detail')
  p.keyboard.press('Escape')
  p.get_by_role('button',name='打开菜单').tap();p.locator('.preferences').tap()
  snap('settings');p.get_by_text('正文排版',exact=True).first.click();snap('reading')
  p.reload()
  p.get_by_role('button',name='存档管理',exact=True).click()
  snap('save')
  p.reload()
  p.get_by_role('button',name='全部题材',exact=True).click();p.locator('dialog input').fill('武侠')
  p.locator('[data-genre=wuxia]').click()
  p.locator('dialog footer button').click()
  p.wait_for_timeout(400)
  snap('story')
  print(p.locator('body').inner_text()[:120])
  if p.locator('.tab-btn').count():
   for i in [1,2,3,4]:
    p.locator('.tab-btn').nth(i).click()
    snap('tab'+str(i))
  p.close()
