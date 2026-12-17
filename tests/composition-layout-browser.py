from playwright.sync_api import sync_playwright
from pathlib import Path
import json,sys
root=Path('/mnt/data'); results=[]
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox','--disable-dev-shm-usage'])
 for width in [320,390,768,1280]:
  row={'width':width}
  for v,path in [('before',Path('/tmp/zz-composition-before.html')),('after',root/'Zhongzhong-C-composition-preview.html')]:
   q=browser.new_page(viewport={'width':width,'height':844}); errors=[];q.on('pageerror',lambda e:errors.append(str(e)))
   q.set_content(path.read_text(),wait_until='domcontentloaded',timeout=8000)
   info=q.evaluate('''()=>{const rect=id=>{let a=document.getElementById(id).getBoundingClientRect();return {x:Math.round(a.x),y:Math.round(a.y),w:Math.round(a.width),h:Math.round(a.height)}};const g=document.querySelector('#adaptive-grid');return {grid:rect('adaptive-grid'),reading:rect('deep-reading'),table:rect('deep-table'),metrics:[rect('metric-1'),rect('metric-2'),rect('metric-3')],fields:[rect('field-a'),rect('field-b')],fieldGrid:rect('field-grid'),mixed:rect('mixed-pressure'),record:rect('long-record'),viewport:innerWidth,scrollWidth:document.documentElement.scrollWidth,gridTracks:getComputedStyle(g).gridTemplateColumns,copySize:getComputedStyle(document.querySelector('#deep-reading small')).fontSize,tableData:[...document.querySelectorAll('#nested-table td')].map(e=>e.textContent),ordered:document.querySelector('#ordered-list').tagName,links:document.querySelectorAll('#adaptive-fixture a.g-source-link').length}}''')
   assert not errors,errors
   if v=='after':
    assert info['scrollWidth']<=width+1,info
    assert info['reading']['w']>=info['grid']['w']-2,(width,info)
    assert info['table']['w']>=info['grid']['w']-2,(width,info)
    assert info['record']['w']>=info['fieldGrid']['w']-2,(width,info)
    assert info['links']==1 and info['ordered']=='OL'
    assert len(info['tableData'])==15 and '−3.58' in info['tableData']
    q.locator('#field-a input').fill('陆长生');q.locator('#field-b input').fill('酉时');assert q.locator('#field-a input').input_value()=='陆长生'
    assert q.locator('#adaptive-fixture a').get_attribute('rel')=='noopener noreferrer'
    if width==390:
     q.evaluate("()=>document.querySelector('#adaptive-grid').scrollIntoView({block:'start'})")
     q.screenshot(path=str(root/'Zhongzhong-C-composition-preview.png'),timeout=5000)
   row[v]=info;q.close()
  assert row['before']['tableData']==row['after']['tableData']
  results.append(row);print(width,'reading',row['before']['reading']['w'],'->',row['after']['reading']['w'],'table',row['before']['table']['w'],'->',row['after']['table']['w'],'metrics',row['after']['metrics'],'font',row['after']['copySize'],flush=True)
 browser.close()
Path('/mnt/data/work_composition/tests/composition-layout-browser-results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2))
