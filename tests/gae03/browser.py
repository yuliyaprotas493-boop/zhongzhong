"""Production TS VNode + CSS browser fixture, not a full Vue or model test."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0];ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0]
scenes=json.loads((root/'tests/gae03/scenes.json').read_text())
fixture=r'''
const policy=load('compositionLayout'),shared=load('shared'),scene=window.scene,doc=scene.doc;
const profiles=policy.compositionProfiles(doc.root);
function draw(n,basis){const profile=profiles.get(n),attrs=policy.layoutAttributes(profile,basis);const v=shared.render(n.type,n.props||{},(n.children||[]).map(c=>draw(c,policy.gridChildBasis(n,profile))));return {...v,props:{...v.props,...attrs,style:{...v.props.style,...attrs.style}}};}
const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();const prose=group.querySelector('.vfr-copy');prose.textContent=scene.prose;document.querySelector('#fixture').append(mount(draw(doc.root)));
'''
metrics=r'''()=>{const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)],sty=e=>getComputedStyle(e),r=e=>e.getBoundingClientRect(),root=q('#fixture');const info=e=>({size:parseFloat(sty(e).fontSize),weight:sty(e).fontWeight,color:sty(e).color,align:sty(e).textAlign});return {width:document.documentElement.scrollWidth,overflow:all('#fixture .g').filter(e=>r(e).right>r(root).right+1||r(e).left<r(root).left-1).length,containerGap:sty(q('.g-container')).gap,metrics:all('.g-metric-value').map(info),text:all('.g-text').map(info),title:all('.g-title').map(info),caption:all('.g-caption').map(info),rowAlign:q('.g-row')?sty(q('.g-row')).alignItems:null};}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for version,base in [('before',a.baseline),('after',root)]:
  if base is None:continue
  bundle=subprocess.check_output(['node',str(root/'tests/vfr05/bundle.cjs'),str(base)],text=True)
  for skin in ['original','mist']:
   css=ns['css_for'](base,skin)
   for width in ([390] if version=='before' else [320,390,768]):
    for scene in scenes:
     page=b.new_page(viewport={'width':width,'height':800},device_scale_factor=1);page.set_default_timeout(2000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
     page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
     page.add_script_tag(content=bundle);page.add_script_tag(content='window.scene='+json.dumps(scene,ensure_ascii=False)+';');page.add_script_tag(content='(()=>{'+adapter+fixture+'})()');page.evaluate('document.fonts.ready');assert not errors,errors
     for reading in ([16] if version=='before' else [16,22]):
      page.evaluate('(n)=>document.documentElement.style.setProperty("--reading-size",n+"px")',reading);m=page.evaluate(metrics)
      if width==390 and reading==16:page.locator('.assistant-group').screenshot(path=str(a.out/f'{version}-{skin}-{scene["id"]}.png'))
      if version=='after':
       assert m['width']<=width+1 and m['overflow']==0,m
       if scene['id']=='market':
        assert m['containerGap']=='4px' and m['rowAlign']=='baseline',m
        assert m['metrics'][0]['size']>=reading+6 and m['metrics'][0]['size']>m['metrics'][1]['size'],m
        assert m['metrics'][0]['color']!=m['metrics'][1]['color'] and m['text'][1]['weight']=='600',m
        assert m['text'][-1]['size']==reading,m
       else:
        assert m['containerGap']=='16px' and m['title'][0]['align']=='center' and m['caption'][0]['align']=='center' and m['text'][-1]['align']=='end',m
        assert m['text'][0]['size']==reading and m['text'][1]['size']==reading+2 and reading-2<=m['text'][-1]['size']<reading,m
      results.append(dict(version=version,skin=skin,viewport=width,reading=reading,scene=scene['id'],**m));print(version,skin,width,reading,scene['id'],json.dumps(m,ensure_ascii=False),flush=True)
     page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(x['version']=='after' for x in results),'browser combinations')
