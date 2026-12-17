from pathlib import Path
from playwright.sync_api import sync_playwright
import json
p=Path(__file__).parent
results=[];count=0
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 pages=[]
 for width in [375,900]:
  for label,src in [('R14',p/'baseline/demo.html'),('R16',p/'demo.html')]:
   page=b.new_page(viewport={'width':width,'height':850}); errors=[];page.on('pageerror',lambda e,errors=errors:errors.append(str(e)))
   session=page.context.new_cdp_session(page);session.send('Emulation.setCPUThrottlingRate',{'rate':4})
   page.set_content(src.read_text());page.wait_for_selector('.sgr-toggle input')
   page.evaluate('''()=>{window.sample={t:[],frames:[],start:0,end:0};let prev=0;function raf(t){if(prev&&sample.start&&!sample.end)sample.frames.push(t-prev);prev=t;requestAnimationFrame(raf)}requestAnimationFrame(raf);new MutationObserver(()=>{if(sample.start)sample.t.push(performance.now()-sample.start)}).observe(document.querySelector('#out'),{childList:true,subtree:true,characterData:true});new MutationObserver(()=>{if(sample.start&&document.querySelector('#status').textContent.includes('生成结束'))sample.end ||= performance.now()}).observe(document.querySelector('#status'),{childList:true,subtree:true,characterData:true});document.querySelector('#start').addEventListener('click',()=>{sample.start=performance.now()},{capture:true});}''')
   page.click('#start')
   page.wait_for_function('sample.end>0');r=page.evaluate('''()=>({duration:sample.end-sample.start,mutations:sample.t,frames:sample.frames,metrics:(window.__r16??window.__r14)?.metrics??null})''')
   assert not errors,errors
   for sel,n in [('.sgr-table td',9),('.sgr-bar',3),('.sgr-stat',3),('.sgr-mappoint',3),('.sgr-option',3)]:assert page.locator(sel).count()==n,(label,sel);count+=1
   ts=r['mutations'];fs=r['frames'];q=lambda x:round(sorted(x)[int((len(x)-1)*.95)],2) if x else None
   results.append(dict(version=label,width=width,duration_ms=round(r['duration'],1),mutation_callbacks=len(ts),max_content_gap_ms=round(max([b-a for a,b in zip(ts,ts[1:])],default=0),1),raf_p95_ms=q(fs),raf_max_ms=round(max(fs,default=0),1),apply_total_ms=round(sum(r['metrics']['apply']),2),apply_p95_ms=q(r['metrics']['apply']) if r['metrics'] else None));page.close()
 for width in [375,900]:
  page=b.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_content((p/'demo.html').read_text());page.wait_for_selector('.sgr-toggle input');page.click('#inspect');page.wait_for_selector('.sgr-mappoint');page.locator('.sgr-mappoint').first.click();count+=1
  page.wait_for_selector('.sgr-option');page.locator('.sgr-option').first.click();page.evaluate('window.savedOption=document.querySelector(".sgr-option")');count+=1
  page.wait_for_selector('.sgr-range input');page.locator('.sgr-range input').fill('42');count+=1
  page.wait_for_selector('.sgr-bar');page.click('#pause');oldcount=page.locator('.sgr-table td').count();page.wait_for_timeout(300);assert page.locator('.sgr-table td').count()==oldcount;count+=1
  page.click('#pause');page.wait_for_function('document.querySelector("#status").textContent.includes("生成结束")');
  for sel,n in [('.sgr-table td',9),('.sgr-bar',3),('.sgr-stat',3),('.sgr-mappoint',3),('.sgr-option',3)]:assert page.locator(sel).count()==n;count+=1
  assert page.locator('.sgr-option').first.get_attribute('aria-pressed')=='true';count+=1
  assert page.locator('.sgr-range input').input_value()=='42';count+=1
  assert page.evaluate('window.savedOption===document.querySelector(".sgr-option")');count+=1
  assert page.locator('.sgr-mappoint').first.get_attribute('aria-pressed')=='true';count+=1
  page.click('#duplicate');assert page.locator('.sgr-bar').count()==3;count+=1
  assert page.evaluate('document.documentElement.scrollWidth<=innerWidth');count+=1
  assert not errors,errors;count+=1
  page.click('#reset');page.click('#inspect');page.wait_for_selector('.sgr-bar');page.locator('.sgr-toggle input').click();page.wait_for_function('document.querySelectorAll(".sgr-bar").length===0');count+=1
  page.wait_for_function('document.querySelector("#status").textContent.includes("生成结束")');assert page.locator('.sgr-table td').count()==9 and page.locator('.sgr-bar').count()==0;count+=1
  assert not errors,errors;count+=1
  page.close()
 b.close()
print(json.dumps({'checks':count,'comparisons':results},ensure_ascii=False,indent=2));(p/'verification.json').write_text(json.dumps({'checks':count,'comparisons':results},ensure_ascii=False,indent=2))
