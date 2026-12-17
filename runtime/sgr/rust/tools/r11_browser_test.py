from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
with sync_playwright() as p:
 b=p.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for w in (390,1280):
  page=b.new_page(viewport={'width':w,'height':844});errors=[];page.on('pageerror',lambda e: errors.append(str(e)))
  page.set_content((root/'browser/replay-demo.html').read_text());page.click('#start');page.wait_for_timeout(720)
  assert '雨停了' in page.locator('#out').inner_text();page.click('#network');old=page.locator('#out').inner_text();page.wait_for_timeout(1450);assert page.locator('#out').inner_text()==old
  page.click('#network');assert '对岸' in page.locator('#out').inner_text();page.locator('input').check();assert page.locator('article[data-generation="3"]').count()==0;assert page.locator('input').is_checked();old=page.locator('#out').inner_text();page.click('#replay');assert page.locator('#out').inner_text().startswith(old);page.wait_for_timeout(3700);assert '长凳坐下' in page.locator('#out').inner_text();assert page.locator('input').is_checked();assert not errors,errors
  page.click('#reset');assert not page.locator('input').is_checked();assert '待生成' in page.locator('#status').inner_text();print(f'{w}px: 11 assertions passed (real Chromium, synthetic packets)');page.close()
 b.close()
