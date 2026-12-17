from pathlib import Path
from playwright.sync_api import sync_playwright
import json,statistics
p=Path(__file__).parent
src=(p/'history.html').read_text();checks=0;results=[];bench=[]
def check(x,msg):
 global checks
 assert x,msg
 checks+=1
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width in [375,900]:
  page=b.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  page.set_content(src);page.wait_for_function('window.__history && __history.h.mounted.size>0');page.wait_for_timeout(250)
  peak=page.evaluate('__history.h.mounted.size');first=page.locator('[data-history-index="0"]');check(first.count()==1,'first');first.locator('.sgr-option').nth(1).click();first.locator('input[type=range]').fill('42');
  page.click('#middle');page.wait_for_timeout(200);peak=max(peak,page.evaluate('__history.h.mounted.size'));check(page.evaluate('__history.h.index.len===10000'),'10000 history');check(first.count()==0,'offscreen detached');check(page.evaluate('__history.h.drafts.get(0).length===2'),'two changed drafts only');check(page.locator('[data-history-index="4999"]').count()==1,'middle mounted');
  page.click('#first');page.wait_for_timeout(180);check(first.locator('.sgr-option').nth(1).get_attribute('aria-pressed')=='true','choice restored');check(first.locator('input[type=range]').input_value()=='42','range restored');
  first.locator('input[type=range]').focus();page.evaluate('__history.h.jump(4999)');page.wait_for_timeout(200);check(first.count()==1,'focused row pinned');check(page.evaluate('document.activeElement.closest(".history-row").dataset.historyIndex==="0"'),'focus identity');page.evaluate('document.activeElement.blur()');page.wait_for_timeout(180);check(first.count()==0,'unpinned on blur');
  # Measured height change of an overscan row before the anchor, preserve the same logical top.
  info=page.evaluate('''()=>{const h=__history.h;h.view.scrollTop=h.index.prefix(4999)+35;h.render();return h.index.anchor(Math.floor(h.view.scrollTop))}''');page.wait_for_timeout(150)
  before=page.evaluate('''()=>{const h=__history.h,a=h.index.anchor(Math.floor(h.view.scrollTop));const prior=h.mounted.get(a.i-1);if(!prior)throw Error('overscan');prior.el.style.paddingBottom='180px';return a}''');page.wait_for_timeout(250)
  after=page.evaluate('''()=>{const h=__history.h;return h.index.anchor(Math.floor(h.view.scrollTop))}''');check(before['i']==after['i'] and abs(before['offset']-after['offset'])<=2,('anchor',before,after));
  page.click('#last');page.wait_for_timeout(200);check(page.locator('[data-history-index="9999"]').count()==1,'last mounted');page.click('#append');check(page.evaluate('__history.h.index.len===10001'),'append');page.click('#last');page.wait_for_timeout(160);check(page.locator('[data-history-index="10000"]').count()==1,'appended row');
  page.click('#generate');page.click('#first');page.wait_for_function('document.querySelector("#live").textContent.endsWith("的人。")');check(first.locator('input[type=range]').input_value()=='42','draft during live generation');
  peak=max(peak,page.evaluate('__history.h.mounted.size'));check(peak<=20,('mount budget',peak));check(page.evaluate('document.documentElement.scrollWidth<=innerWidth'),'no horizontal overflow');check(not errors,errors)
  results.append({'width':width,'history_rows':10001,'observed_mounted_max':peak,'final_mounted':page.evaluate('__history.h.mounted.size'),'final_dom_elements':page.locator('#canvas *').count(),'anchor_before':before,'anchor_after':after});page.close()
 # Same factory, same 1000 records, full mount vs window mount. Synchronous build + forced geometry.
 page=b.new_page(viewport={'width':375,'height':850});page.set_content(src);page.wait_for_function('window.__history');
 for trial in range(5):
  for mode in (['all','window'] if trial%2==0 else ['window','all']):
   r=page.evaluate('''mode=>{const {make,HistoryView}=__history;const v=document.createElement('div');v.style.cssText='width:375px;height:550px;overflow:auto;position:absolute;left:-1000px;top:0';const c=document.createElement('div');c.style.position='relative';v.append(c);document.body.append(v);const t=performance.now();let h;if(mode==='all'){for(let i=0;i<1000;i++){const el=document.createElement('section');el.className='history-row';el.style.position='relative';make(el,i);c.append(el)}}else{h=new HistoryView(v,c,make,{overscan:480,estimate:254});h.append(1000);h.render()}const geometry=c.getBoundingClientRect().height;const ms=performance.now()-t;const elements=c.querySelectorAll('*').length;const rows=c.children.length;h?.dispose();v.remove();return {mode,ms,elements,rows,geometry}}''',mode);bench.append(r)
 page.close();b.close()
print(json.dumps({'checks':checks,'views':results,'bench':bench,'median_ms':{m:statistics.median([x['ms'] for x in bench if x['mode']==m]) for m in ['all','window']}},ensure_ascii=False,indent=2))
