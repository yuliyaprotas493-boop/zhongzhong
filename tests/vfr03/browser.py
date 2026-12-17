"""Chromium source fixtures with actual GLIDE directive; not Vue integration."""
from pathlib import Path
import os, subprocess, json, argparse
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);args=p.parse_args();args.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0]
ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
setup=ns['setup'];metrics=ns['METRICS']
code=subprocess.check_output(['node','-e',r'''const ts=require(process.env.VFR_TYPESCRIPT||'typescript'),fs=require('fs');const result=ts.transpileModule(fs.readFileSync(process.argv[1],'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext},reportDiagnostics:true});if(result.diagnostics.some(x=>x.category===ts.DiagnosticCategory.Error))process.exit(1);process.stdout.write(result.outputText.replace(/^import .*;\s*$/gm,'').replace(/^export /gm,'')+'\nwindow.glide=vSelectionGlide;');''',str(root/'src/wanshi/ui/selectionGlide.ts')],text=True)
results=[];motions=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for skin in ['original','mist']:
  for width in [320,390,768,1280]:
   page=b.new_page(viewport={'width':width,'height':1100},device_scale_factor=1,is_mobile=width<=430,has_touch=width<=430);page.set_default_timeout(3000)
   errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   setup(page,root,skin);info=page.evaluate(metrics)
   extra=page.evaluate('''()=>{const sel=document.querySelector('[data-glide=single] label:has(input:checked)');const multi=document.querySelector('[data-glide=multi] label:has(input:checked)');const field=document.querySelector('.g-input');const range=document.querySelector('input[type=range]');return {light:getComputedStyle(sel,'::before').backgroundImage,multiLight:getComputedStyle(multi).backgroundImage,fieldLight:getComputedStyle(field).backgroundImage,fieldHeight:field.getBoundingClientRect().height,rangeHeight:range.getBoundingClientRect().height,backdrop:getComputedStyle(sel,'::before').backdropFilter}}''')
   assert info['overflow']==0 and info['pageWidth']<=width+1 and info['trackCount']==1 and info['duplicateTrack']==0,info
   assert extra['light']!='none' and extra['multiLight']!='none' and extra['fieldLight']!='none' and extra['backdrop']=='none',extra
   assert extra['fieldHeight']>=44 and extra['rangeHeight']>=44,extra
   assert '已选' in info['marker'] and info['markerVisibility']=='visible',info
   if width==390:page.screenshot(path=str(args.out/f'after-{skin}-390.png'),full_page=True)
   slider=page.get_by_role('slider');slider.focus();slider.press('ArrowRight');assert page.evaluate('events.at(-1).value')==7
   assert not errors,errors
   results.append({'skin':skin,'width':width,**info,**extra});page.close()
 page=b.new_page(viewport={'width':430,'height':1000});setup(page,root,'original');page.add_script_tag(content=code)
 page.evaluate('''()=>{window.group=document.querySelector('[data-fixture-type=Radio] [data-glide]');group.style.cssText='display:flex;flex-direction:row;flex-wrap:nowrap;width:280px;max-width:100%;';window.labels=[...group.children];labels.forEach(x=>x.style.cssText='flex:1 1 0;min-width:0;max-width:none;height:44px;');window.pick=i=>{labels[i].querySelector('input').checked=true;glide.updated(group,{value:'single'});};glide.mounted(group,{value:'single'});}''')
 running='group.getAnimations({subtree:true}).some(a=>a.effect?.pseudoElement==="::before")'
 page.evaluate('pick(1)');assert page.evaluate(running)
 page.evaluate('group.getAnimations({subtree:true}).find(a=>a.effect?.pseudoElement==="::before").currentTime=75');page.evaluate('pick(0)');assert page.evaluate(running);motions.append('same-row and in-flight reversal')
 page.emulate_media(reduced_motion='reduce');page.wait_for_function('!'+running,timeout=3000);page.evaluate('pick(1)');assert not page.evaluate(running);motions.append('live reduced motion and static preference')
 page.emulate_media(reduced_motion='no-preference');page.evaluate('pick(0)');assert page.evaluate(running);page.evaluate('glide.beforeUnmount(group)');assert not page.evaluate(running);motions.append('unmount cancels')
 page.evaluate('''()=>{glide.mounted(group,{value:'single'});labels[1].animate=()=>{throw new Error('unsupported pseudo')};pick(1);}''');assert page.evaluate('labels[1].querySelector("input").checked');motions.append('unsupported animation preserves selection')
 page.evaluate('''()=>{delete labels[1].animate;pick(0);group.inert=true;glide.updated(group,{value:'single'});}''');assert not page.evaluate(running);motions.append('inert clears motion')
 page.close();b.close()
(args.out/'results.json').write_text(json.dumps({'configurations':results,'motionCases':motions},ensure_ascii=False,indent=2));print('PASS',len(results),'skin/width combinations;',len(motions),'directive cases')
