"""Real Chromium/IntersectionObserver/RAF gate for the standalone production clock.
Does not load Vue, create model requests, or measure full-app render performance.
"""
import os, shutil, subprocess, tempfile
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).resolve().parents[1]
with tempfile.TemporaryDirectory() as tmp:
    tsc=ROOT/'node_modules/.bin/tsc'
    compiler=str(tsc) if tsc.is_file() else shutil.which('tsc')
    assert compiler, 'TypeScript compiler required'
    subprocess.run([compiler,'--target','es2022','--module','es2022','--moduleResolution','bundler','--lib','es2022,dom','--strict','--outDir',tmp,str(ROOT/'src/wanshi/genui/primitives/scenePlayback.ts')],check=True,timeout=30)
    js=(Path(tmp)/'scenePlayback.js').read_text().replace('export ','')+'\nwindow.startClock=startScenePlayback;'
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
        try:
            page=browser.new_page(viewport={'width':420,'height':600}); page.set_default_timeout(5000)
            page.set_content('<style>body{margin:0;height:2000px}#a,#b{height:180px}#b{margin-top:140px}</style><div id=a></div><div id=b></div>')
            page.evaluate('''()=>{const raf=window.requestAnimationFrame.bind(window),cancel=window.cancelAnimationFrame.bind(window),pending=new Set();window.maxPending=0;window.pendingFrames=pending;
            window.requestAnimationFrame=fn=>{const id=raf(t=>{pending.delete(id);fn(t)});pending.add(id);window.maxPending=Math.max(window.maxPending,pending.size);return id;};window.cancelAnimationFrame=id=>{pending.delete(id);cancel(id);};}''')
            page.add_script_tag(content=js)
            page.evaluate('''()=>{window.samples=[0,0];window.paused=[0,0];window.stops=['a','b'].map((id,i)=>startClock(document.getElementById(id),()=>{samples[i]++;return true},()=>paused[i]++));}''')
            page.wait_for_function('samples.every(n=>n>=3)',polling=50)
            assert page.evaluate('maxPending')==1
            page.evaluate('scrollTo(0,300)')
            page.wait_for_function('paused[0]===1',polling=50)
            a,b=page.evaluate('samples')
            page.wait_for_function(f'samples[1]>{b+2}',polling=50)
            assert page.evaluate('samples[0]')==a and page.evaluate('paused[1]')==0
            page.evaluate('scrollTo(0,0)')
            page.wait_for_function("scrollY===0 && document.getElementById('a').getBoundingClientRect().top===0",polling=50)
            b=page.evaluate('samples[1]'); page.wait_for_function(f'samples[1]>{b+4}',polling=50)
            assert page.evaluate('samples[0]')==a, 'no automatic resume'
            page.evaluate("()=>{stops[0]=startClock(document.getElementById('a'),()=>{samples[0]++;return true},()=>paused[0]++);}")
            page.wait_for_function(f'samples[0]>{a+2}',polling=50)
            page.evaluate("document.getElementById('b').remove()")
            page.wait_for_function('paused[1]===1',polling=50)
            page.evaluate('stops[0]()')
            assert page.evaluate('pendingFrames.size')==0
            assert page.evaluate('maxPending')==1
            print('PASS real Chromium: shared single RAF, scroll pause, no hidden samples, manual restart, detached target and final frame cleanup')
        finally:
            browser.close()
