from playwright.sync_api import sync_playwright
import json
from pathlib import Path
root=Path(__file__).resolve().parents[1]
out=[]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for w in [320,390,768,1280]:
  row={'width':w}
  for name,path in [('before',str(root/'ux-preview/before.html')),('after',str(root/'ux-preview/preview.html'))]:
   page=b.new_page(viewport={'width':w,'height':844},device_scale_factor=1)
   errors=[];page.on('pageerror',lambda err:errors.append(str(err)))
   page.set_content(Path(path).read_text());page.wait_for_timeout(120)
   m=page.evaluate('''()=>{const r=s=>document.querySelector(s).getBoundingClientRect();return {doc:document.documentElement.scrollWidth,nav:r('.tabbar').height,composer:r('.composer-wrap').height,chrome:innerHeight-Math.min(r('.composer-wrap').top,r('.tabbar').top),tabMin:Math.min(...Array.from(document.querySelectorAll('.tab-btn')).map(b=>b.getBoundingClientRect().height)),railHeight:r('.g-page-rail').height}}''')
   if name=='after':
    assert m['doc']<=w+1,(w,m);assert m['tabMin']>=44,(w,m)
    page.locator('#modal-trigger').click();assert page.locator('#ux-modal').evaluate('(e)=>e.matches(":modal")')
    page.evaluate('document.querySelector("textarea").focus()');assert page.evaluate('document.querySelector("#ux-modal").contains(document.activeElement)')
    page.keyboard.press('Escape');assert not page.locator('#ux-modal').evaluate('(e)=>e.open');assert page.locator('#modal-trigger').evaluate('(e)=>document.activeElement===e')
    # Force fallback, verify sibling isolation and restoration.
    assert page.evaluate('''()=>{const d=uxModal;const native=d.showModal;d.showModal=undefined;uxTrigger.focus();const done=activateModal(d);const a=document.querySelector('.composer-wrap').hasAttribute('inert');done();d.showModal=native;return a&&!document.querySelector('.composer-wrap').hasAttribute('inert')&&document.activeElement===uxTrigger;}''')
    page.evaluate('''()=>{const g=window.galleryDemo;g.controller.jump(4,true)}''');page.wait_for_timeout(150);assert page.evaluate('galleryDemo.index')==4
    assert abs(page.locator('.g-page-rail').bounding_box()['height']-m['railHeight'])<=1
    page.evaluate('document.querySelector("#lab").style.scrollBehavior="auto";document.querySelector("#lab").scrollTop=0');page.wait_for_timeout(250)
    if w==390:page.screenshot(path=str(root/'ux-preview/preview.png'))
    assert not errors,errors
   row[name]=m;page.close()
  out.append(row)
 b.close()
print(json.dumps(out,ensure_ascii=False,indent=2));(root/'tests/ux-browser-results.json').write_text(json.dumps(out,indent=2))
