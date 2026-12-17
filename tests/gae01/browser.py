"""Same authored composition on VFR05 and GAE01 production primitives/CSS.
VNode test adapter, not a full Vue app or model output evaluation."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0]
ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0]
scenes=json.loads((root/'tests/gae01/scenes.json').read_text())
fixture=r'''
const policy=load('compositionLayout'),shared=load('shared');
const scene=window.scene,doc=scene.doc,state={...doc.state};window.events=[];
const profiles=policy.compositionProfiles(doc.root);
function draw(n,basis){const profile=profiles.get(n),attrs=policy.layoutAttributes(profile,basis);const props={...n.props};for(const [k,b] of Object.entries(n.bind||{}))props[k]=state[b.state];const v=shared.render(n.type,props,(n.children||[]).map(c=>draw(c,policy.gridChildBasis(n,profile))),{onAction:e=>events.push(e),onInput:e=>{events.push(e);state[n.bind?.value?.state]=e.value;}});return {...v,props:{...v.props,...attrs,style:{...v.props.style,...attrs.style}}};}
const group=document.querySelector('.assistant-group');group.querySelector('.vfr-head').remove();const prose=group.querySelector('.vfr-copy');prose.textContent=scene.prose;prose.style.whiteSpace='pre-line';
const root=document.querySelector('#fixture');root.append(mount(draw(doc.root)));
'''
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
     page=b.new_page(viewport={'width':width,'height':900},device_scale_factor=1);page.set_default_timeout(2000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
     page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css+'</head><body>'+ns['FIXTURE']+'</body></html>')
     page.add_script_tag(content=bundle);page.add_script_tag(content='window.scene='+json.dumps(scene,ensure_ascii=False)+';');page.add_script_tag(content='(()=>{'+adapter+fixture+'})()');page.evaluate('document.fonts.ready');assert not errors,errors
     m=page.evaluate('''()=>{const q=s=>document.querySelector(s),style=e=>getComputedStyle(e),r=e=>e.getBoundingClientRect(),all=s=>[...document.querySelectorAll(s)],root=q('#fixture'),c=q('#fixture > .g-column'),card=q('.g-container[data-boundary]')||q('.g-card'),metrics=all('.g-metric-value'),heads=all('.g-title');return {width:document.documentElement.scrollWidth,rootBackground:style(root).backgroundColor,rootPadding:style(root).padding,rootGap:style(c).gap,cardBoundary:card?.dataset.boundary??null,cardBackground:card?style(card).backgroundColor:null,metricSizes:metrics.map(e=>style(e).fontSize),metricPositions:metrics.map(e=>[r(e).x,r(e).y]),titleSizes:heads.map(e=>style(e).fontSize),buttons:all('.g-button').map(e=>({background:style(e).backgroundColor,height:r(e).height})),overflow:all('#fixture .g-field, #fixture .g-title, #fixture .g-metric, #fixture .g-button').filter(e=>r(e).right>r(root).right+1||r(e).left<r(root).left-1).length};}''')
     if width==390:page.locator('.assistant-group').screenshot(path=str(a.out/f'{version}-{skin}-{scene["id"]}.png'))
     if version=='after':
      assert m['width']<=width+1 and m['overflow']==0,m
      assert m['rootBackground']=='rgba(0, 0, 0, 0)' and m['rootPadding']=='0px' and m['rootGap']=='12px',m
      if scene['id']=='account':
       assert m['cardBoundary']=='explicit' and m['cardBackground']=='rgba(0, 0, 0, 0)',m
       if width>=390:assert len({round(y,1) for x,y in m['metricPositions'][:3]})==1,m
      if scene['id']=='routes':
       assert m['buttons'][0]['background']==m['buttons'][1]['background']!=m['buttons'][2]['background'],m
       assert all(x['height']>=44 for x in m['buttons']),m
       page.get_by_role('button',name='走官道').click();assert page.evaluate('events.at(-1).action.value')=='走官道'
      if scene['id']=='letter':
       page.get_by_role('textbox',name='收信人').fill('阿宁');assert page.evaluate('events.at(-1).value')=='阿宁'
       page.get_by_role('button',name='封好这封信').click();assert page.evaluate('events.at(-1).action.type')=='submitIntent'
     results.append(dict(version=version,skin=skin,widthPx=width,scene=scene['id'],**m));print(version,skin,width,scene['id'],m,flush=True);page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(x['version']=='after' for x in results),'source-render combinations')
