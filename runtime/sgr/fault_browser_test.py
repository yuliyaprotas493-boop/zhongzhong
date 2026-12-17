from pathlib import Path
from playwright.sync_api import sync_playwright
import json
p=Path(__file__).parent; checks=0; results=[]
def check(ok,msg):
 global checks
 assert ok,msg
 checks+=1
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width in [375,900]:
  for version,src in [('R17',p/'baseline/r17-history.html'),('R18',p/'history.html')]:
   page=b.new_page(viewport={'width':width,'height':850});page.set_content(src.read_text());page.wait_for_function('window.__history')
   result=page.evaluate('''()=>{const {HistoryView,make}=__history;const v=document.createElement('div');v.style.cssText='width:360px;height:550px;overflow:auto;position:absolute;left:-1000px;top:0';const c=document.createElement('div');c.style.position='relative';v.append(c);document.body.append(v);let attempts=0;const h=new HistoryView(v,c,(el,i)=>{attempts++;if(i===0)throw Error('bad archive record');return make(el,i)},{overscan:100000,estimate:254});h.append(100);let thrown=false;try{h.render()}catch{thrown=true}const healthy=[...h.mounted.values()].filter(m=>m.projection).length;const r={attempts,healthy,affected:100-healthy,thrown};h.dispose();v.remove();return r}''')
   check(result['healthy']==(0 if version=='R17' else 99),result);check(result['thrown']==(version=='R17'),result);results.append({'width':width,'version':version,**result});page.close()
  page=b.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)));page.set_content((p/'history.html').read_text());page.wait_for_function('window.__history');page.wait_for_timeout(100)
  r=page.evaluate('''()=>{const {h,make}=__history;let n=0;h.make=(el,i)=>{if(i===4999){n++;throw Error('fault')}return make(el,i)};h.jump(4999);h.jump(0);h.jump(4999);return {attempts:n,quarantine:h.faults.size,healthy:[...h.mounted.values()].filter(m=>m.projection).length}}''');check(r['attempts']==1,r);check(r['quarantine']==1,r);check(r['healthy']>0,r);check(page.locator('[data-history-index="4999"][data-fault="true"]').count()==1,'localized placeholder')
  page.click('#generate');page.wait_for_function('document.querySelector("#live").textContent.endsWith("的人。")');check(not errors,errors)
  page.evaluate('''()=>{const {h,make}=__history;h.make=make;h.retry(4999);h.render()}''');check(page.locator('[data-history-index="4999"] .sgr-option').count()==2,'explicit retry restored row');check(page.evaluate('__history.h.faults.size===0'),'quarantine cleared')
  # Failure in archive snapshot does not prevent navigation; old known drafts retained.
  page.evaluate('''()=>{const {h}=__history;h.jump(0);h.mounted.get(0).projection.snapshotDrafts=()=>{throw Error('broken draft')};h.jump(4999)}''');check(page.evaluate('__history.h.faults.get(0)==="draft-snapshot"'),'draft fault scoped');check(page.locator('[data-history-index="4999"] .sgr-option').count()==2,'other row unaffected')
  # Force reduced browser geometry mode, independent view.
  r=page.evaluate('''()=>{const {HistoryView,make}=__history;const v=document.createElement('div');v.style.cssText='width:330px;height:400px;overflow:auto;position:absolute;left:-1000px;top:0';const c=document.createElement('div');c.style.position='relative';v.append(c);document.body.append(v);const h=new HistoryView(v,c,make,{forceMeasureFallback:true,estimate:254});h.append(100);h.render();h.jump(49);const r={mounted:h.mounted.has(49),measured:h.index.height(49)!==254,failed:h.failed};h.dispose();v.remove();return r}''');check(r['mounted'] and r['measured'] and not r['failed'],r);check(not errors,errors);page.close()
 b.close()
print(json.dumps({'checks':checks,'injection':'one corrupt record at first position of a forced 100-row window; affected = failed or not mounted in this render pass','results':results},ensure_ascii=False,indent=2))
