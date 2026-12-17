"""Real Chromium, production VNode + CSS fixture, not full Vue or model output."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0].replace('const {tag,props,children}=node;','const {type:tag,props,children}=node;')
metrics='''()=>{const figs=[...document.querySelectorAll('.g-scene')],stops=[...figs[0].querySelectorAll('linearGradient,radialGradient')].map(g=>[...g.children].map(s=>getComputedStyle(s).stopColor));const slots=[...figs[1].querySelectorAll('circle')].slice(-8).map(e=>getComputedStyle(e).fill);return {width:document.documentElement.scrollWidth,figures:figs.length,stops,slots,distinctSlots:new Set(slots).size,diagnostics:document.querySelectorAll('.g-scene-diagnostic').length};}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for version,base in [('before',a.baseline),('after',root)]:
  if base is None:continue
  tree=json.loads(subprocess.check_output(['node','--no-warnings','--experimental-transform-types','--loader',str(root/'tests/egi-scene-node-loader.mjs'),str(root/'tests/gae07/render.mjs'),str(base)],text=True))
  for skin in ['original','mist']:
   css=ns['css_for'](base,skin)
   for width in ([390] if version=='before' else [320,390,768]):
    page=b.new_page(viewport={'width':width,'height':900},device_scale_factor=1);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
    page.add_script_tag(content='window.tree='+json.dumps(tree,ensure_ascii=False)+';');page.add_script_tag(content='(()=>{'+adapter+'''const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();group.querySelector('.vfr-copy').remove();document.querySelector('#fixture').append(mount(window.tree));})()''')
    page.evaluate('document.fonts.ready');m=page.evaluate(metrics)
    if width==390:page.locator('.assistant-group').screenshot(path=str(a.out/f'{version}-{skin}-390.png'),animations='disabled')
    # Strip only optional inline color-mix paint, simulating loss of that CSS feature for explicit pigments.
    removed=page.evaluate('''()=>{let n=0;for(const e of document.querySelectorAll('stop'))if(e.style.getPropertyValue('stop-color').includes('color-mix')){e.style.removeProperty('stop-color');n++}return n}''');f=page.evaluate(metrics)
    if width==390:page.locator('.assistant-group').screenshot(path=str(a.out/f'{version}-{skin}-fallback-390.png'),animations='disabled')
    assert m['figures']==2 and m['diagnostics']==0 and m['width']<=width+1 and not errors,(m,errors)
    if version=='after':assert m['distinctSlots']==8 and m['stops']==f['stops'] and removed==0,(m,f,removed)
    else:assert m['distinctSlots']==6 and m['stops']!=f['stops'] and removed>0,(m,f,removed)
    results.append(dict(version=version,skin=skin,viewport=width,distinctSlots=m['distinctSlots'],removed=removed,stable=m['stops']==f['stops']));print(results[-1],flush=True);page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(x['version']=='after' for x in results),'after configurations; 2 baseline controls')
