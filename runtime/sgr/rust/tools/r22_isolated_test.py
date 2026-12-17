"""Actual host and Worker integration. --real uses only compiled Rust/WASM."""
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from threading import Thread
from playwright.sync_api import sync_playwright
import argparse, json, re, base64
p=argparse.ArgumentParser();p.add_argument('--real',action='store_true');args=p.parse_args()
root=Path(__file__).resolve().parents[1]
if args.real: assert (root/'browser/pkg/sgr_stream.js').is_file(),'build WASM first'
class Handler(SimpleHTTPRequestHandler):
 def log_message(self,*a): pass
server=ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(root)))
Thread(target=server.serve_forever,daemon=True).start()
results=[]
try:
 with sync_playwright() as pw:
  browser=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
  for width in (375,900):
   page=browser.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   # Use a same-origin blank page, not the legacy demo (which creates its own Worker).
   if args.real:
    page.goto(f'http://127.0.0.1:{server.server_port}/tools/r22-test-shell.html')
    module_url='/browser/isolated-host.mjs'
   else:
    # No network navigation in this diagnostic environment. Actual modules
    # encoded as data URLs; only the worker construction URL is test-substituted.
    page.set_content('<!doctype html><meta charset="utf-8"><body></body>')
    def module_data(path):
     code=path.read_text()
     if path.name=='isolated-host.mjs': code=code.replace("new URL('./worker-server.mjs', import.meta.url)","globalThis.__fixtureWorkerURL").replace("{type:'module'}","{type:'classic'}")
     code=re.sub(r"(from\s+)(['\"])(\.[^'\"]+)\2",lambda m:m[1]+json.dumps(module_data((path.parent/m[3]).resolve())),code)
     return 'data:text/javascript;base64,'+base64.b64encode(code.encode()).decode()
    worker_code=(root/'browser/worker-endpoint.mjs').read_text().replace('export function','function')+'\n'+(root/'browser/worker-fixture.mjs').read_text().replace('export function','function')+'\ninstallEndpoint(self,async epoch=>makeFixture(epoch));'
    page.evaluate('(code)=>{globalThis.__fixtureWorkerURL=URL.createObjectURL(new Blob([code],{type:"text/javascript"}))}',worker_code)
    module_url=module_data(root/'browser/isolated-host.mjs')
   page.evaluate('''()=>{document.body.replaceChildren();const outside=document.createElement('p');outside.id='local-note';outside.textContent='unrelated';document.body.append(outside);for(let i=0;i<5;i++){const e=document.createElement('div');e.id='scope'+i;document.body.append(e)}}''')
   result=page.evaluate('''async ({real,moduleUrl,raw})=>{
     const {openIsolatedSgr,activeIsolatedSessions}=await import(moduleUrl);
     let checks=0;const ok=(x,m)=>{if(!x)throw Error(m);checks++};const rejects=async p=>{try{await p;return false}catch{return true}};
     const roots=Array.from({length:5},(_,i)=>document.querySelector('#scope'+i));
     const h=[];try{
       for(let i=0;i<4;i++)h.push(await openIsolatedSgr(roots[i],{epoch:BigInt(i+1)}));
       ok(activeIsolatedSessions()===4,'four scopes');ok(await rejects(openIsolatedSgr(roots[4])),'fifth denied');
       ok(!roots[4].children.length,'denied mount has no DOM side effect');
       const records=raw.trim().split('\\n').map(JSON.parse);
       const convert=r=>{const {op,seq,id,parent,kind,text,...data}=r;return op==='mount'?{op,id,parent:parent||null,kind,binding:null,data:Object.keys(data).length?data:null}:op==='append'?{op,id,text}:{op,id}};
       const body=real?raw:records.map(r=>JSON.stringify({patches:[convert(r)]})).join('\\n')+'\\n';
       const source=signal=>({async *[Symbol.asyncIterator](){if(signal.aborted)throw Error('aborted');yield new TextEncoder().encode(body)}});
       await Promise.all([h[0].run(source),h[1].run(source)]);
       for(const r of roots.slice(0,2)){ok(r.querySelectorAll('.sgr-option').length===2,'options');ok(r.querySelectorAll('.sgr-mappoint').length===2,'map');ok(r.querySelectorAll('.sgr-table td').length===2,'table');ok(r.querySelectorAll('.sgr-bar').length===2,'bars')}
       roots[0].querySelector('.sgr-option').click();ok(roots[0].querySelector('[data-sgr-note]').textContent.length>0,'scoped feedback');ok(!roots[1].querySelector('[data-sgr-note]').textContent,'no peer feedback');ok(document.querySelector('#local-note').textContent==='unrelated','no outside write');
       ok(await rejects(h[0].run(source)),'one generation per mount');h[0].close();h[0].close();ok(activeIsolatedSessions()===3&&!roots[0].children.length,'idempotent local teardown');ok(roots[1].querySelectorAll('.sgr-option').length===2,'peer survives');
       const abort=new AbortController();const fourth=await openIsolatedSgr(roots[4],{epoch:9n,signal:abort.signal});h.push(fourth);let upstream;
       const pending=fourth.run(signal=>{upstream=signal;return {async *[Symbol.asyncIterator](){await new Promise(()=>{})}}});const handled=pending.catch(()=>{});await new Promise(r=>setTimeout(r,30));abort.abort();ok(await rejects(pending),'abort pending stream');await handled;ok(upstream?.aborted&&!roots[4].children.length,'source and DOM teardown');
     }finally{for(const x of h)x.close()}
     ok(activeIsolatedSessions()===0,'all permits returned');ok(roots.every(r=>!r.children.length),'all owned DOM removed');const abortInit=new AbortController();const mounting=openIsolatedSgr(roots[0],{signal:abortInit.signal});abortInit.abort();ok(await rejects(mounting),'init cancellation');ok(activeIsolatedSessions()===0&&!roots[0].children.length,'init permit released');return {checks,real};
   }''',{'real':args.real,'moduleUrl':module_url,'raw':(root/'fixtures/structured.jsonl').read_text()})
   assert not errors,errors;results.append({'width':width,**result});page.close()
  browser.close()
finally:server.shutdown();server.server_close()
print(json.dumps({'scope':'real Rust/WASM' if args.real else 'actual browser/Worker/Host, synthetic bridge','results':results},ensure_ascii=False))
