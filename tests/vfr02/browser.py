"""Production CSS fixture and actual PA motion source, not a built Vue application.
Run: python tests/vfr02/browser.py --out /tmp/vfr02 --baseline /path/to/VFR01/zh6
"""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
root=Path(__file__).resolve().parents[2]
css=['src/wanshi/ui/theme/tokens.css','src/entry.css','src/wanshi/ui/theme/system.css','src/wanshi/ui/theme/motion.css','src/wanshi/ui/theme/dock.css','src/wanshi/genui/primitives/primitives.css','src/wanshi/ui/theme/selection-glide.css','src/wanshi/ui/theme/universal-tokens.css','src/wanshi/styles.css','src/wanshi/ui-redo-compact.css','src/wanshi/ui/theme/palette.css','src/wanshi/ui/theme/layout.css','src/wanshi/ui/theme/story-controls.css','src/wanshi/ui/theme/shell.css','src/wanshi/ui/theme/measure-flow.css']
fixture='''<style>body{margin:0;background:var(--paper);font-family:var(--sans)}.vfr-fixture{position:relative!important;display:block!important;overflow:visible!important;height:auto!important;max-width:720px!important;width:100%!important;margin:0 auto!important;padding:16px!important;box-sizing:border-box!important}.vfr-fixture .assistant-group{max-width:none!important;width:100%!important;margin:0!important}.vfr-fixture .g-composition{margin:0!important}</style><main class="feed vfr-fixture"><div class="assistant-group"><section class="story-composition" data-purpose="group"><div class="g-composition"><div class="g g-column"><p class="g g-text" data-copy="phrase">山门之外，暮色已深。</p><blockquote class="g g-quote"><p>吾儿：\n  家中一切安好。\n勿念。</p><cite>母字 · 八月廿三</cite></blockquote><div class="composition-rail"><div role="region" class="g-table-scroll"><table class="g g-table"><caption>渡口账目</caption><thead><tr><th>物件</th><th>价钱</th></tr></thead><tbody><tr><th>旧信</th><td data-number>3枚</td></tr><tr><th>干粮</th><td data-number>12枚</td></tr></tbody></table></div></div><div class="g g-row"><svg class="j-motif" viewBox="0 0 48 48" aria-hidden="true"><rect width="30" height="30" x="9" y="9" fill="var(--j-palette-0)"/></svg><svg class="j-motif" data-size="compact" viewBox="0 0 48 48" aria-hidden="true"><rect width="30" height="30" x="9" y="9" fill="var(--j-palette-1)"/></svg><span>江上的印记</span></div></div></div></section></div></main>'''
# For partial baseline, only changed files are supplied; remaining files are identical.
def text(base,rel):
 f=base/rel
 return (f if f.exists() else root/rel).read_text()
def load(page,base,skin):
 style=''.join('<style>'+text(base,x)+'</style>' for x in css+(['src/wanshi/ui/theme/mist.css'] if skin=='mist' else []))
 page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+style+'</head><body>'+fixture+'</body></html>')
 page.evaluate('document.fonts.ready')
metrics='''()=>{let q=s=>document.querySelector(s),s=e=>getComputedStyle(e),p=q('.g-text'),t=q('.g-table'),b=q('.g-quote p');return {textSize:s(p).fontSize,textLeading:s(p).lineHeight,quoteSize:s(b).fontSize,quoteLeading:s(b).lineHeight,quoteWhitespace:s(b).whiteSpace,tableSize:s(t).fontSize,cellSizes:[...t.querySelectorAll('th,td,caption')].map(e=>s(e).fontSize),motifs:[...document.querySelectorAll('.j-motif')].map(e=>e.getBoundingClientRect().width),palette:s(q('.j-motif rect')).fill,overflow:document.documentElement.scrollWidth>innerWidth+1}}'''
results=[];motion=[]
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for skin in ['original','mist']:
  for width in [320,390,768,1280]:
   for version,base in [('before',a.baseline),('after',root)]:
    if base is None or (version=='before' and width!=390):continue
    page=browser.new_page(viewport={'width':width,'height':900},is_mobile=width<500,has_touch=width<500)
    load(page,base,skin)
    for size,leading in [(16,1.8),(22,2.2)]:
     page.evaluate('([s,l])=>{document.documentElement.style.setProperty("--reading-size",s+"px");document.documentElement.style.setProperty("--reading-leading",String(l))}',[size,leading]);m=page.evaluate(metrics)
     if version=='after':
      assert m['textSize']==m['quoteSize']==str(size)+'px',(skin,width,m)
      assert abs(float(m['textLeading'][:-2])-size*leading)<.1 and abs(float(m['quoteLeading'][:-2])-size*leading)<.1,m
      assert m['quoteWhitespace']=='pre-wrap' and m['motifs']==[24,40] and not m['overflow'],m
      assert m['tableSize']==str(size)+'px' and set(m['cellSizes'])=={str(size)+'px'},m
      assert m['palette']=='rgb(72, 120, 220)',m
     results.append(dict(version=version,skin=skin,width=width,readingSize=size,**m))
     if width==390 and size==16:page.screenshot(path=str(a.out/f'{version}-{skin}-390.png'),full_page=True)
    page.close()
 # actual PA host with injected TS and real browser pointer events
 page=browser.new_page(viewport={'width':390,'height':300}); errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 bundle=subprocess.check_output(['node',str(root/'tests/vfr02/motion-bundle.cjs'),str(root)],text=True)
 def prepare():
  page.emulate_media(reduced_motion='no-preference');page.set_content('<button class="tab-btn" style="width:100px;height:60px;--pressure:.2!important;--contact:13%;scale:1.04!important;transform-origin:20% 50%">甲</button>');page.bring_to_front();page.wait_for_function('!document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches');page.add_script_tag(content=bundle);page.evaluate('window.off=mountTestMotion();window.ev=[];document.addEventListener("pointerdown",e=>ev.push([e.target.outerHTML,e.button,e.pointerId,document.hidden]),true)')
 def state():return page.evaluate('''()=>{const s=document.querySelector('button').style;return ['scale','transform-origin','--pressure','--contact'].map(k=>[s.getPropertyValue(k),s.getPropertyPriority(k)])}''')
 def press():
  box=page.locator('button').bounding_box();page.mouse.move(box['x']+box['width']/2,box['y']+box['height']/2);page.mouse.down();page.wait_for_function('document.querySelector("button").style.getPropertyValue("--pressure")===' + '"1"')
 for scenario in ['unmount-held','release','reduce-mid-press','unmount-release']:
  prepare();prior=state();press();assert state()!=prior,(scenario,state(),errors,page.evaluate("ev"))
  if scenario=='unmount-held':page.evaluate('off();off()')
  elif scenario=='release':page.mouse.up();page.wait_for_function('document.querySelector("button").style.getPropertyValue("--pressure")===".2"');page.evaluate('off()')
  elif scenario=='reduce-mid-press':page.emulate_media(reduced_motion='reduce');page.wait_for_function('document.querySelector("button").style.getPropertyValue("--pressure")===".2"');page.evaluate('off()')
  else:page.mouse.up();page.evaluate('off()')
  assert state()==prior,(scenario,prior,state());page.mouse.up();page.wait_for_timeout(30);assert not errors,errors;motion.append(scenario)
 page.close();browser.close()
(a.out/'results.json').write_text(json.dumps({'css':results,'motion':motion},ensure_ascii=False,indent=2));print('PASS',sum(r['version']=='after' for r in results),'CSS configurations;',len(motion),'motion lifecycle cases')
