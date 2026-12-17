"""Production renderer VNode + CSS. Not full Vue, external model, or aesthetic acceptance."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0].replace('const {tag,props,children}=node;','const {type:tag,props,children}=node;')
metrics='''()=>{const grid=document.querySelector('.g-grid'),r=e=>e.getBoundingClientRect(),g=r(grid),children=[...grid.children].map(e=>{const b=r(e);return {w:b.width,x:b.x,y:b.y,h:b.height,basis:getComputedStyle(e).flexBasis}});return {width:document.documentElement.scrollWidth,grid:g.width,children,overflow:children.filter(b=>b.x<g.x-1||b.x+b.w>g.right+1).length,display:getComputedStyle(grid).display};}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for ver,base in [('before',a.baseline),('after',root)]:
  if base is None:continue
  tree=json.loads(subprocess.check_output(['node','--experimental-transform-types','--loader',str(root/'tests/egi-scene-node-loader.mjs'),str(root/'tests/gae06/render.mjs'),str(base)],text=True))
  for skin in ['original','mist']:
   css=ns['css_for'](base,skin)
   for width in ([390] if ver=='before' else [320,390,768]):
    page=b.new_page(viewport={'width':width,'height':800},device_scale_factor=1);page.set_default_timeout(3000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
    page.add_script_tag(content='window.tree='+json.dumps(tree,ensure_ascii=False)+';');page.add_script_tag(content='(()=>{'+adapter+'''const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();group.querySelector('.vfr-copy').textContent='堤上灯火将熄未熄，守堤人递来一本薄册。';document.querySelector('#fixture').append(mount(window.tree));})()''')
    page.evaluate('document.fonts.ready')
    for reading in ([16] if ver=='before' else [16,22]):
     page.evaluate('(n)=>document.documentElement.style.setProperty("--reading-size",n+"px")',reading);m=page.evaluate(metrics);c=m['children']
     if ver=='after':
      assert m['width']<=width+1 and m['overflow']==0 and m['display']=='flex',m
      assert abs(c[2]['w']-m['grid'])<1,m
      assert c[2]['y']>=max(c[0]['y']+c[0]['h'],c[1]['y']+c[1]['h'])-1,m
      if width>=390:
       assert abs(c[0]['y']-c[1]['y'])<1 and abs(c[3]['y']-c[4]['y'])<1,m
       assert abs((c[0]['w']-8)/c[1]['w']-2)<.04 and abs((c[4]['w']-8)/c[3]['w']-2)<.04,m
     if width==390 and reading==16:page.locator('.assistant-group').screenshot(path=str(a.out/f'{ver}-{skin}-390.png'),animations='disabled')
     results.append(dict(version=ver,skin=skin,viewport=width,reading=reading,**m));print(ver,skin,width,reading,json.dumps(m,ensure_ascii=False),flush=True)
    if ver=='after':
     page.evaluate("document.querySelector('.g-grid').style.width='82px'")
     m=page.evaluate(metrics);assert m['overflow']==0 and m['width']<=width+1 and all(c['w']<=83 for c in m['children']),m
     assert all(m['children'][i]['y']<m['children'][i+1]['y'] for i in range(4)),m
    assert not errors,errors;page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(x['version']=='after' for x in results),'after configurations; 6 narrow-lane checks')
