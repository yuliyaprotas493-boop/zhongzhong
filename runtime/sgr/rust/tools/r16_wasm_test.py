"""Run only after compiling the real WASM bridge; fails if package is missing."""
from pathlib import Path
from http.server import ThreadingHTTPServer,SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[1]
assert (root/'browser/pkg/sgr_stream.js').is_file(),'build WASM package first'
s=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(root)))
Thread(target=s.serve_forever,daemon=True).start()
try:
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  for width in (375,900):
   page=b.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto(f'http://127.0.0.1:{s.server_port}/browser/demo.html');page.wait_for_function('!document.querySelector("#go").disabled');page.click('#go');page.wait_for_function('document.querySelector("#status").textContent==="提交成功"')
   for sel,n in [('.sgr-bar',2),('.sgr-mappoint',2),('.sgr-table td',2),('.sgr-table th',2),('.sgr-option',2),('.sgr-range input',1)]:assert page.locator(sel).count()==n,sel
   assert not errors,errors;page.close()
  b.close()
finally:s.shutdown();s.server_close()
print('real WASM fixture passed on both viewports')
