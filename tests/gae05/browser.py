"""Chromium fixture: pixel equality for compact/expanded authoring; not whole Vue."""
from pathlib import Path
import argparse,json,os,subprocess,hashlib
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0].replace('const {tag,props,children}=node;','const {type:tag,props,children}=node;')
render=lambda mode: subprocess.check_output(['node','--experimental-transform-types','--loader',str(root/'tests/egi-scene-node-loader.mjs'),str(root/'tests/gae05/render.mjs'),str(root),mode],text=True)
trees={mode:json.loads(render(mode)) for mode in ['compact','expanded']};assert trees['compact']==trees['expanded']
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for skin in ['original','mist']:
  css=ns['css_for'](root,skin)
  for width in [320,390,768]:
   page=b.new_page(viewport={'width':width,'height':900},device_scale_factor=1);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
   page.add_script_tag(content='window.trees='+json.dumps(trees,ensure_ascii=False)+';')
   page.add_script_tag(content='(()=>{'+adapter+'''const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();group.querySelector('.vfr-copy').remove();window.draw=(mode)=>document.querySelector('#fixture').replaceChildren(mount(window.trees[mode]));})()''')
   for reading in [16,22]:
    page.evaluate('(n)=>document.documentElement.style.setProperty("--reading-size",n+"px")',reading)
    pics=[]
    for mode in ['compact','expanded']:
     page.evaluate('(m)=>window.draw(m)',mode);page.evaluate('document.fonts.ready')
     m=page.evaluate('''()=>({width:document.documentElement.scrollWidth,svg:document.querySelectorAll('.g-scene-view').length,diagnostics:document.querySelectorAll('.g-scene-diagnostic').length,shapes:document.querySelectorAll('.g-scene-view rect,.g-scene-view path,.g-scene-view circle,.g-scene-view line,.g-scene-view text').length,gradients:document.querySelectorAll('.g-scene-view linearGradient,.g-scene-view radialGradient').length,actions:document.querySelectorAll('.g-scene-frame-action').length})''')
     assert m['width']<=width+1 and m['svg']==1 and m['diagnostics']==0 and m['shapes']>40 and m['gradients']==4 and m['actions']==0,m
     screenshot=page.locator('.assistant-group').screenshot(animations='disabled');pics.append(hashlib.sha256(screenshot).hexdigest())
     if width==390 and reading==16 and mode=='compact':(a.out/f'{skin}-390.png').write_bytes(screenshot)
    assert pics[0]==pics[1],(skin,width,reading,pics);assert not errors,errors
    results.append(dict(skin=skin,viewport=width,reading=reading,pixel_sha256=pics[0],**m));print(skin,width,reading,m,flush=True)
   page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',len(results),'pixel-identical browser pairs')
