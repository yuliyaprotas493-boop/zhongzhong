"""Production VNode snapshots painted in Chromium, not Vue integration/FPS testing."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2];p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0].replace('const {tag,props,children}=node;','const {type:tag,props,children}=node;')
metrics='''()=>{const q=s=>document.querySelector(s),r=e=>e?.getBoundingClientRect(),svg=r(q('.g-scene-view')),c=r(q('.g-scene-motion')),input=q('.g-scene-scrub'),bounds=r(input);return {svg:svg?{x:svg.x,y:svg.y,w:svg.width,h:svg.height}:null,ctrlWidth:c.width,overflow:[...q('.g-scene-motion').children].filter(e=>r(e).right>c.right+1||r(e).left<c.left-1).length,height:bounds.height,fill:input.style.getPropertyValue('--range-fill'),appearance:getComputedStyle(input).appearance,visibleCues:[...document.querySelectorAll('.g-scene-cue')].filter(e=>getComputedStyle(e).visibility!=='hidden').map(e=>e.textContent),width:document.documentElement.scrollWidth}}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for version,base in [('before',a.baseline),('after',root)]:
  if base is None:continue
  frames=json.loads(subprocess.check_output(['node','--no-warnings','--experimental-transform-types','--loader',str(root/'tests/egi-scene-node-loader.mjs'),str(root/'tests/gae08/render.mjs'),str(base)],text=True))
  for skin in ['original','mist']:
   for width in ([390] if version=='before' else [320,390,768]):
    page=b.new_page(viewport={'width':width,'height':980},device_scale_factor=1);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+ns['css_for'](base,skin)+'</head><body>'+ns['FIXTURE']+'</body></html>')
    page.add_script_tag(content='window.framesData='+json.dumps(frames,ensure_ascii=False)+';');page.add_script_tag(content='(()=>{'+adapter+'''const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();group.querySelector('.vfr-copy').textContent='岸边的灯随光渐明，水面才显出层层波纹。以下仅为光影演示。';window.drawFrame=i=>document.querySelector('#fixture').replaceChildren(mount(window.framesData[i]));drawFrame(0);})()''')
    page.evaluate('document.fonts.ready');measure=[]
    for i,t in enumerate([0,1,2,4]):
     page.evaluate('(i)=>drawFrame(i)',i);m=page.evaluate(metrics);measure.append(m)
     if width==390:page.locator('.assistant-group').screenshot(path=str(a.out/f'{version}-{skin}-{t}s-390.png'),animations='disabled')
     if version=='after':assert m['width']<=width+1 and m['overflow']==0 and m['height']>=44 and m['appearance']=='none' and m['fill']==f'{t*25}%' and len(m['visibleCues'])==1,m
    if version=='after':
     assert all(m['svg']==measure[0]['svg'] for m in measure),measure
     page.evaluate("document.querySelector('.g-scene-wrap').style.width='82px'");m=page.evaluate(metrics);assert m['overflow']==0 and m['width']<=width+1,m
     page.emulate_media(forced_colors='active',reduced_motion='reduce');assert page.evaluate("getComputedStyle(document.querySelector('.g-scene-scrub')).appearance")== 'auto'
    else:assert measure[0]['svg'] is None and measure[2]['svg'] is not None and measure[3]['svg'] is None,measure
    assert not errors,errors;results.append(dict(version=version,skin=skin,viewport=width,frames=measure));print(version,skin,width,[(m['svg'],m['fill']) for m in measure],flush=True);page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(x['version']=='after' for x in results),'after configurations, 4 frames each; viewport, touch height, progress and narrow control checks')
