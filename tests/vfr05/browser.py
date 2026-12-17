"""Source-level Chromium test. VNode/reactivity adapter is not Vue integration."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0]
ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
adapter=(root/'tests/vfr04/browser.py').read_text().split("ADAPTER=r'''",1)[1].split('window.mount=mount;',1)[0]
adapter=adapter.replace("getCurrentInstance:()=>null", "getCurrentInstance:()=>null,isVNode:n=>!!n?.tag,cloneVNode:(n,p)=>({...n,props:{...n.props,...p,style:{...n.props.style,...p.style}}}),watch:()=>{},onUnmounted:()=>{},onMounted:()=>{},nextTick:()=>Promise.resolve()")
adapter=adapter.replace("if(name==='vue')return vue;", "if(name==='vue')return vue;if(name==='../schema')return {COMPONENT_REGISTRY:['Disclosure','Collapse'].map(type=>({type,props:{label:'string',open:'boolean'},children:true})),REQUIRED_PROPS:{Disclosure:['label'],Collapse:['label']}};")
adapter=adapter.replace("if(k==='disabled'||k==='open')", "if(k==='disabled'||k==='open'||k==='checked')")
fixture=r'''
const policy=load('compositionLayout'), shared=load('shared');
const root=document.querySelector('#fixture');root.style.cssText='display:flex;flex-direction:column;gap:12px';
const node=(type,props={},children=[])=>({type,props,children});
const metric=()=>node('Metric',{label:'余量',value:12,unit:'枚'});
const inspect=node('Inspect',{label:'旧木匣',views:['正面|#9b7752|tile|wood|正面','背面|#705343|tile|wood|背面']});
const media=node('Media',{label:'船歌',kind:'audio',asset:'song1',alt:'远处传来的船歌'});
const long=node('Column',{grow:2},[node('Text',{text:'渡口的石阶上，晚风卷起几片落叶。'.repeat(7)})]);
const data=node('Grid',{columns:3,gap:2},[metric(),metric(),inspect,media,long]);
const row=node('Row',{gap:2},[metric(),long,metric()]);
const narrow=node('Row',{gap:2},[node('Value',{value:'123456'}),node('Button',{label:'确认'}),node('Card',{padding:1},[node('Text',{text:'记载'})])]);
const profiles=policy.compositionProfiles(node('Column',{},[data,row,narrow]));
function draw(n, basis){const profile=profiles.get(n), attrs={layoutProfile:profile,layoutChildBasis:basis};let v;
 if(n.type==='Inspect')v=load('Inspect').default.setup(n.props,{attrs})();
 else if(n.type==='Media'){const declaration=load('MediaDecl').default.setup(n.props,{attrs})();v=load('mediaPlayer').HostMediaPlayer.setup(declaration.props,{attrs:declaration.props})();}
 else {v=shared.render(n.type,n.props,n.children.map(c=>draw(c,policy.gridChildBasis(n,profile))));v={...v,props:{...v.props,...policy.layoutAttributes(profile,basis),style:{...v.props.style,...policy.layoutAttributes(profile,basis).style}}};}
 return v;}
function section(name,v){const e=mount(v);e.id=name;root.append(e);return e;}
section('adaptive-grid',draw(data));section('grow-row',draw(row));const n=section('narrow',draw(narrow));n.style.width='82px';n.style.maxWidth='100%';
// No profile legacy direct children also must fit an explicitly narrow host.
const old=section('narrow-legacy',shared.render('Row',{gap:1},[shared.render('Value',{value:'123456'},[]),shared.render('Card',{padding:1},[shared.render('Text',{text:'记录'},[])]),shared.render('Button',{label:'确认'},[])]));old.style.width='82px';
let hostEvents=0;window.hostEvents=()=>hostEvents;
for(const type of ['Disclosure','Collapse']){
 const holder=document.createElement('div');holder.id=type;root.append(holder);const comp=shared.primitive(type);
 const attrs={localInteractive:true,onInput:()=>{hostEvents++}};
 const draw=comp.setup({label:type==='Disclosure'?'查看附记':'查看旧账',open:false},{attrs,slots:{default:()=>[h('p',{},'原始记录')]}});
 function update(){holder.replaceChildren(mount(draw()));holder.querySelector('summary').addEventListener('click',update);};update();
}
// bound path must dispatch only once and use the host-controlled prop.
const holder=document.createElement('div');holder.id='bound';root.append(holder);const bound={label:'关联展开',open:false};let count=0;const comp=shared.primitive('Disclosure');const drawBound=comp.setup(bound,{attrs:{onInput:e=>{count++;bound.open=e.value;}},slots:{default:()=>[h('p',{},'关联记录')]}});window.boundCount=()=>count;
function updateBound(){holder.replaceChildren(mount(drawBound()));holder.querySelector('summary').addEventListener('click',updateBound);}updateBound();
'''
# VFR04 base has no layoutRootAttributes, but draw() intentionally calls the same specialized setup contract.
def setup(page,base,skin):
 page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+ns['css_for'](base,skin)+'</head><body>'+ns['FIXTURE']+'</body></html>')
 page.add_script_tag(content=subprocess.check_output(['node',str(root/'tests/vfr05/bundle.cjs'),str(base)],text=True));page.add_script_tag(content='(()=>{'+adapter+fixture+'})()');page.evaluate('document.fonts.ready')
metrics=r'''()=>{const q=s=>document.querySelector(s),r=e=>e.getBoundingClientRect();const grid=q('#adaptive-grid'),row=q('#grow-row'),ins=grid.querySelector('.g-inspect-wrap'),media=grid.querySelector('.g-media'),full=row.querySelector('[data-layout-lane="full"]');const overflow=e=>[...e.children].filter(c=>r(c).right>r(e).right+1||r(c).left<r(e).left-1).length;return {pageWidth:document.documentElement.scrollWidth,gridWidth:r(grid).width,inspectWidth:r(ins).width,mediaWidth:r(media).width,inspectLane:ins.dataset.layoutLane??null,mediaLane:media.dataset.layoutLane??null,rowWidth:r(row).width,fullWidth:r(full).width,fullBasis:getComputedStyle(full).flexBasis,narrowOverflow:overflow(q('#narrow')),legacyOverflow:overflow(q('#narrow-legacy')),gridOverflow:overflow(grid),rowOverflow:overflow(row)};}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for skin in ['original','mist']:
  for width in [320,390,768,1280]:
   for ver,base in [('before',a.baseline),('after',root)]:
    if base is None or (ver=='before' and width!=390):continue
    page=b.new_page(viewport={'width':width,'height':1000});page.set_default_timeout(3000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    setup(page,base,skin);assert not errors,errors;m=page.evaluate(metrics)
    if width==390:page.locator('#fixture').screenshot(path=str(a.out/f'{ver}-{skin}-390.png'))
    for t in ['Disclosure','Collapse']:
     d=page.locator('#'+t+' details');d.locator('summary').click();opened=d.get_attribute('open') is not None;d.locator('summary').click();closed=d.get_attribute('open') is None;m[t]=[opened,closed]
    d=page.locator('#bound details');d.locator('summary').click();assert d.get_attribute('open') is not None;d.locator('summary').click();assert d.get_attribute('open') is None;assert page.evaluate('boundCount()')==2
    m['hostEvents']=page.evaluate('hostEvents()')
    if ver=='after':
     assert m['inspectLane']=='wide' and m['mediaLane']=='full',m
     assert m['inspectWidth']>=min(160,m['gridWidth'])-1 and m['mediaWidth']>=m['gridWidth']-1 and m['fullWidth']>=m['rowWidth']-1,m
     assert m['pageWidth']<=width+1 and m['narrowOverflow']==m['legacyOverflow']==m['gridOverflow']==m['rowOverflow']==0,m
     assert m['Disclosure']==m['Collapse']==[True,True] and m['hostEvents']==0,m
    results.append(dict(version=ver,skin=skin,width=width,**m));print(ver,skin,width,m,flush=True);page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(r['version']=='after' for r in results),'configurations; unbound and bound disclosure; fixture only')
