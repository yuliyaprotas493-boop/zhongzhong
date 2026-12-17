"""Actual TS render functions and production CSS in Chromium, not Vue integration."""
from pathlib import Path
import argparse,json,os,subprocess
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser();p.add_argument('--out',type=Path,required=True);p.add_argument('--baseline',type=Path);a=p.parse_args();a.out.mkdir(parents=True,exist_ok=True)
source=(root/'tests/vfr/browser.py').read_text().split('results=[]',1)[0]
ns={'Path':Path,'root':root,'subprocess':subprocess};exec(source[source.index('CSS='):],ns)
ADAPTER=r'''
const h=(tag,props,children)=>{if(typeof props==='string'||Array.isArray(props)){children=props;props={}}return {tag,props:props||{},children}};
const vue={h,defineComponent:x=>x,ref:value=>({value}),getCurrentInstance:()=>null};
const cache={};
function load(name){if(name==='vue')return vue;if(name.endsWith('.css'))return {};const key=name.split('/').pop();if(!vfrModules[key])return {};if(cache[key])return cache[key].exports;const module={exports:{}};cache[key]=module;vfrModules[key](load,module.exports,module);return module.exports;}
function mount(node,svg=false){if(node===null||node===undefined||node===false)return document.createTextNode('');if(typeof node!=='object')return document.createTextNode(String(node));const {tag,props,children}=node;svg=svg||tag==='svg';const e=svg?document.createElementNS('http://www.w3.org/2000/svg',tag):document.createElement(tag);for(const [k,v] of Object.entries(props)){if(v==null||k==='key')continue;if(k==='class'){e.setAttribute('class',[v].flat(Infinity).filter(Boolean).join(' '))}else if(k==='style'){for(const [a,b] of Object.entries(v))if(b!==undefined)e.style.setProperty(a.startsWith('--')?a:a.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),b)}else if(k.startsWith('on')&&typeof v==='function')e.addEventListener(k.slice(2).toLowerCase(),v);else if(k==='disabled'||k==='open'){if(v)e.setAttribute(k,'')}else e.setAttribute(k,String(v));}for(const c of [children].flat(Infinity))e.append(mount(c,svg));return e;}
window.mount=mount;window.render=load('shared').render;window.inspectComponent=load('Inspect').default;window.material=load('materialView').renderMaterial;
const root=document.querySelector('#fixture');root.style.cssText='display:flex;flex-direction:column;gap:16px';
const row=(title,items)=>{const sec=document.createElement('section');const caption=document.createElement('p');caption.textContent=title;caption.style.cssText='font-size:13px;color:var(--universal-muted);margin:0 0 4px';sec.append(caption);const r=document.createElement('div');r.className='g g-flow';r.style.cssText='display:flex;gap:12px;flex-wrap:wrap;align-items:start';items.forEach(x=>r.append(mount(x)));sec.append(r);root.append(sec);return r;};
const m=(p)=>render('Material',p,[]);row('同色不同粗糙度 · 金属样本',[m({refId:'metal.bronze',label:'抛光铜',shape:'sphere',rough:.08,wear:0,seed:42}),m({refId:'metal.bronze',label:'旧铜',shape:'sphere',rough:.92,wear:1,seed:42})]);
row('不同材质 · 光影示意',[m({refId:'wood.rosewood',label:'紫檀',shape:'tile'}),m({refId:'textile.silk',label:'丝绸',shape:'tile'}),m({refId:'mineral.jade',label:'青玉',shape:'sphere'}),m({refId:'unknown',label:'未辨材质'})]);
row('状态',[render('Mark',{status:'active',label:'通行'},[]),render('Mark',{status:'caution',label:'留意'},[]),render('Mark',{status:'damaged',label:'受损'},[]),render('StatusBadge',{tone:'positive',label:'完成'},[])]);
const gauges=document.createElement('div');gauges.style.cssText='display:grid;gap:10px';for(const [form,value,max] of [['bar',38,100],['ring',0,100],['ticks',80,100],['bar',110,100]])gauges.append(mount(render('Gauge',{form,value,max,label:'余量',unit:'枚'},[])));root.append(gauges);
let idx=0;const holder=document.createElement('div');root.append(holder);const switcher=()=>{holder.replaceChildren(mount(render('Switcher',{labels:['正面','','背面'],index:idx},['正面记录','中间记录','背面记录'],{onAction:e=>{idx=e.value;switcher();}})))};switcher();
const obs={label:'旧匣',views:['正面|#9b7752|tile|wood|正面记录','背面|#705343|tile|wood|背面记录']};
const ins=inspectComponent.setup(obs),wrap=document.createElement('div');root.append(wrap);const observe=()=>{wrap.replaceChildren(mount(ins()));wrap.querySelectorAll('button').forEach(b=>b.addEventListener('click',observe));};observe();
const second=document.createElement('div');second.append(mount(load('inspectMedia').renderInspect(obs)));root.append(second);
'''
def setup(page,base,skin):
 page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+ns['css_for'](base,skin)+'</head><body>'+ns['FIXTURE']+'</body></html>')
 page.add_script_tag(content=subprocess.check_output(['node',str(root/'tests/vfr04/bundle.cjs'),str(base)],text=True));page.add_script_tag(content='(()=>{'+ADAPTER+'})()');page.evaluate('document.fonts.ready')
metrics=r'''()=>{const q=s=>document.querySelector(s),all=s=>[...document.querySelectorAll(s)];const ids=all('svg [id]').map(e=>e.id);const refs=all('svg [fill^="url(#"],svg [clip-path]').map(e=>(e.getAttribute('clip-path')||e.getAttribute('fill')).slice(5,-1));const marks=all('.g-statusbadge').map(e=>getComputedStyle(e).borderInlineStartColor);return {duplicateIds:ids.length-new Set(ids).size,unresolved:refs.filter(id=>!document.getElementById(id)).length,roughStops:all('.g-material-view radialGradient').slice(0,2).map(e=>e.firstElementChild.getAttribute('stop-color')),clippedWear:all('.g-material-wear').every(e=>e.parentElement.hasAttribute('clip-path')),wearCount:all('.g-material-wear').length,unknownDrawn:!!all('.g-material').at(-1).querySelector('svg'),marks,markStyles:all('.g-statusbadge').map(e=>getComputedStyle(e).borderInlineStartStyle),markSignals:all('.g-statusbadge').map(e=>{const x=document.createElement('span');x.style.color='var(--mark-signal)';e.append(x);const color=getComputedStyle(x).color;x.remove();return color;}),controlHeights:all('.g-switch-tab,.g-inspect-viewbtn,.g-inspect-zoom').map(e=>e.getBoundingClientRect().height),progressAppearance:getComputedStyle(q('progress')).appearance,width:document.documentElement.scrollWidth,progressCount:all('progress').length,gaugeOverlap:all('.g-gauge').some(e=>{const r=e.getBoundingClientRect();return [...e.children].some(c=>{const x=c.getBoundingClientRect();return x.bottom>r.bottom+1||x.right>r.right+1})}),ringWidth:q('.g-gauge-ring').getBoundingClientRect().width,selectedBackground:getComputedStyle(q('.g-switch-tab[aria-pressed=true]')).backgroundImage};}'''
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for skin in ['original','mist']:
  for width in [320,390,768,1280]:
   for ver,base in [('before',a.baseline),('after',root)]:
    if base is None or (ver=='before' and width!=390):continue
    page=b.new_page(viewport={'width':width,'height':1050},device_scale_factor=1,is_mobile=width<500,has_touch=width<500);page.set_default_timeout(3000);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    setup(page,base,skin);m=page.evaluate(metrics);assert not errors,errors
    if width==390:page.screenshot(path=str(a.out/f'{ver}-{skin}-390.png'),full_page=True)
    if ver=='after':
     assert m['duplicateIds']==m['unresolved']==0 and m['roughStops'][0]!=m['roughStops'][1] and m['clippedWear'] and m['wearCount']==24 and not m['unknownDrawn'],m
     assert m['marks']==m['markSignals'] and m['markStyles'][1]=='dashed' and m['marks'][0]!=m['marks'][2] and min(m['controlHeights'])>=44 and m['width']<=width+1 and m['progressCount']==1 and not m['gaugeOverlap'] and m['ringWidth']==36 and m['selectedBackground']!='none',m
     page.get_by_role('button',name='背面',exact=True).first.click();assert page.locator('.g-switch-panel').inner_text()=='背面记录'
     page.get_by_role('button',name='放大').click();assert page.locator('.g-inspect-wrap svg').get_attribute('data-zoom')=='center'
     page.locator('.g-inspect-wrap').get_by_role('button',name='背面').click();assert page.locator('.g-inspect-wrap svg').get_attribute('data-zoom')=='full';assert page.locator('.g-inspect-wrap .g-inspect').get_attribute('data-view')=='背面'
     page.emulate_media(forced_colors='active');forced=page.evaluate("[matchMedia('(forced-colors:active)').matches,getComputedStyle(document.querySelector('progress')).appearance]");assert forced[0] and forced[1] in ('auto','progress-bar'),forced
    results.append(dict(version=ver,skin=skin,widthPx=width,**m));page.close()
 b.close()
(a.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print('PASS',sum(r['version']=='after' for r in results),'skin/width configurations; local selection, zoom reset, forced colors; source fixture only')
