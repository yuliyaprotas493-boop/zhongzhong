"""Real production VNodes and CSS rendered in Chromium; not whole Vue app or model test."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0].replace('const {tag,props,children}=node;','const {type:tag,props,children}=node;')
metrics=r'''()=>{const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],r=e=>e.getBoundingClientRect(),root=q('#fixture'),strong=all('strong');return {width:document.documentElement.scrollWidth,overflow:all('#fixture .g').filter(e=>r(e).right>r(root).right+1||r(e).left<r(root).left-1).length,svg:all('.g-scene-view').length,shapes:all('.g-scene-view path,.g-scene-view ellipse,.g-scene-view circle,.g-scene-view line').length,gradients:all('.g-scene-view linearGradient,.g-scene-view radialGradient').length,diagnostics:all('.g-scene-diagnostic').length,frameActions:all('.g-scene-frame-action').length,strong:strong.length,em:all('em').length,weight:strong.length?getComputedStyle(strong[0]).fontWeight:null,paragraphWhiteSpace:getComputedStyle(q('.g-text')).whiteSpace,quoteWhiteSpace:getComputedStyle(q('.g-quote p')).whiteSpace};}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for ver,base in [('before',a.baseline),('after',root)]:
  if base is None:continue
  vnode=subprocess.check_output(['node','--experimental-transform-types','--loader',str(root/'tests/egi-scene-node-loader.mjs'),str(root/'tests/gae04/render.mjs'),str(base)],text=True)
  for skin in ['original','mist']:
   css=ns['css_for'](base,skin)
   for width in ([390] if ver=='before' else [320,390,768]):
    page=b.new_page(viewport={'width':width,'height':900},device_scale_factor=1);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
    page.add_script_tag(content='window.tree='+vnode.strip()+';');page.add_script_tag(content='(()=>{'+adapter+'''const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();group.querySelector('.vfr-copy').textContent='你将从石室取出的器物放到窗边，才看清它的真容。';document.querySelector('#fixture').append(mount(window.tree));})()''');page.evaluate('document.fonts.ready');assert not errors,errors
    for reading in ([16] if ver=='before' else [16,22]):
     page.evaluate('(n)=>document.documentElement.style.setProperty("--reading-size",n+"px")',reading);m=page.evaluate(metrics)
     if width==390 and reading==16:page.locator('.assistant-group').screenshot(path=str(a.out/f'{ver}-{skin}-390.png'))
     if ver=='after':assert m['width']<=width+1 and m['overflow']==0 and m['svg']==1 and m['shapes']>30 and m['gradients']>=3 and m['diagnostics']==0 and m['frameActions']==0 and m['strong']==2 and m['em']==1 and m['weight']=='600' and m['paragraphWhiteSpace']=='pre-wrap' and m['quoteWhiteSpace']=='pre-wrap',m
     results.append(dict(version=ver,skin=skin,viewport=width,reading=reading,**m));print(ver,skin,width,reading,m,flush=True)
    page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(r['version']=='after' for r in results),'browser configurations')
