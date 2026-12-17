"""Production parser + VNode/CSS fixture, not a full Vue or external model test."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0].replace('const {tag,props,children}=node;','const {type:tag,props,children}=node;')
metrics='''()=>{const q=s=>document.querySelector(s),r=e=>e.getBoundingClientRect(),st=e=>getComputedStyle(e),m=q('.g-metric'),u=m.querySelector('.g-metric-unit'),v=m.querySelector('.g-metric-value'),note=m.querySelector('.g-metric-note'),d=[...document.querySelectorAll('.g-metric-delta')];return {width:document.documentElement.scrollWidth,number:parseFloat(st(v).fontSize),unit:u?parseFloat(st(u).fontSize):null,unitText:u?.textContent,note:note?.textContent,unitInline:u?Math.abs(r(v).bottom-r(u).bottom)<r(v).height&&r(u).left>=r(v).right-1:false,roles:d.map(e=>e.getAttribute('data-j-role')),colors:d.map(e=>st(e).color),overflow:[...document.querySelectorAll('#fixture .g-metric, #fixture .g-metric-reading')].filter(e=>r(e).right>r(q('#fixture')).right+1).length}}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for ver,base in [('before',a.baseline),('after',root)]:
  if base is None:continue
  tree=json.loads(subprocess.check_output(['node','--experimental-transform-types','--loader',str(root/'tests/egi-scene-node-loader.mjs'),str(root/'tests/gae12/render.mjs'),str(base)],text=True))
  for skin in ['original','mist']:
   css=ns['css_for'](base,skin)
   for width in ([390] if ver=='before' else [320,390,768]):
    page=b.new_page(viewport={'width':width,'height':800},device_scale_factor=1);page.set_default_timeout(3000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
    page.add_script_tag(content='window.tree='+json.dumps(tree,ensure_ascii=False)+';');page.add_script_tag(content='(()=>{'+adapter+'''const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();group.querySelector('.vfr-copy').textContent='账房从柜底取出一册旧账。';document.querySelector('#fixture').append(mount(window.tree));})()''')
    page.evaluate('document.fonts.ready')
    for reading in ([16] if ver=='before' else [16,22]):
     page.evaluate('(n)=>document.documentElement.style.setProperty("--reading-size",n+"px")',reading);m=page.evaluate(metrics)
     if ver=='after':
      assert m['width']<=width+1 and m['overflow']==0,m
      assert m['unitText']=='两白银' and m['note']=='比上月多十八两' and m['number']>m['unit'] and m['unitInline'],m
      assert m['roles']==['negative',None,'positive','positive'],m
     if width==390 and reading==16:page.locator('.assistant-group').screenshot(path=str(a.out/f'{ver}-{skin}-390.png'),animations='disabled')
     results.append(dict(version=ver,skin=skin,viewport=width,reading=reading,**m));print(ver,skin,width,reading,json.dumps(m,ensure_ascii=False),flush=True)
    assert not errors,errors;page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(x['version']=='after' for x in results),'after configurations')
