"""Real Chromium component fixture, not a built product or Vue runtime test.
Usage: python tests/vfr/browser.py --baseline /path/to/unmodified/zh6 --out /tmp/vfr
Requires playwright, Chromium, and TypeScript (local npm or VFR_TYPESCRIPT).
"""
from pathlib import Path
import argparse, json, os, subprocess
from playwright.sync_api import sync_playwright
parser=argparse.ArgumentParser(); parser.add_argument('--baseline',type=Path);parser.add_argument('--out',type=Path,required=True);args=parser.parse_args()
root=Path(__file__).resolve().parents[2];args.out.mkdir(parents=True,exist_ok=True)
CSS=['src/wanshi/ui/theme/tokens.css','src/entry.css','src/wanshi/ui/theme/system.css','src/wanshi/ui/theme/motion.css','src/wanshi/ui/theme/dock.css','src/wanshi/genui/primitives/primitives.css','src/wanshi/ui/theme/selection-glide.css','src/wanshi/ui/theme/universal-tokens.css','src/wanshi/styles.css','src/wanshi/ui-redo-compact.css','src/wanshi/ui/theme/palette.css','src/wanshi/ui/theme/layout.css','src/wanshi/ui/theme/story-controls.css','src/wanshi/ui/theme/shell.css','src/wanshi/ui/theme/measure-flow.css']
# Shell geometry is fixture-only; all control styles are source files.
FIXTURE='''<style>body{margin:0;background:var(--paper);font-family:var(--sans)}#app{width:100%;min-height:100vh}.vfr-fixture{position:relative!important;display:block!important;overflow:visible!important;height:auto!important;max-width:720px!important;width:100%!important;margin:0 auto!important;padding:16px!important;box-sizing:border-box!important}.vfr-fixture .assistant-group{max-width:none!important;width:100%!important;margin:0!important}.vfr-fixture .g-composition{margin:0!important}.vfr-head{font:600 20px/1.5 var(--sans);margin:0 0 16px}.vfr-copy{font:16px/1.8 var(--sans);margin:0 0 12px}.vfr-fixture .story-composition{margin:0!important}</style><div id="app"><main class="feed vfr-fixture"><div class="assistant-group"><h2 class="vfr-head">山门初启</h2><p class="vfr-copy">老渡工把竹篙横在船头，示意你先坐下。</p><section class="story-composition" data-purpose="group"><div class="g-composition" id="fixture"></div></section></div></main></div>'''
ADAPTER='''
window.h=(tag,props,children)=>{if(typeof props==='string'||Array.isArray(props)){children=props;props={}};const e=document.createElement(tag);for(const [k,v] of Object.entries(props||{})){if(v===undefined||v===null||k==='key')continue;if(k==='class'){e.className=[v].flat(Infinity).filter(Boolean).join(' ')}else if(k==='style'){for(const [a,b] of Object.entries(v))if(b!==undefined)e.style.setProperty(a.startsWith('--')?a:a.replace(/[A-Z]/g,m=>'-'+m.toLowerCase()),b)}else if(k.startsWith('on')&&typeof v==='function'){e.addEventListener(k.slice(2).toLowerCase(),v)}else if(k==='value'&&tag==='select'){e.dataset.fixtureValue=v}else if(k==='value'||k==='checked'||k==='selected'||k==='disabled'||k==='required'){e[k]=v}else e.setAttribute(k,String(v))}for(const c of [children].flat(Infinity))if(c!==undefined&&c!==null)e.append(c instanceof Node?c:document.createTextNode(String(c)));if(tag==='select'&&e.dataset.fixtureValue!==undefined)e.value=e.dataset.fixtureValue;return e};
window.getCurrentInstance=()=>({uid:++window.fixtureUid});window.fixtureUid=0;
window.vSelectionGlide={};window.withDirectives=(el,d)=>{el.dataset.glide=d[0][1];return el};
window.normalizeChoiceLabel=(raw)=>({buttonLabel:raw});
'''
MOUNT='''
const options=[{label:'护着凡人——一县一村，一些不能不管的人',value:'protect'},{label:'只为求道——想知道飞升究竟是真是假',value:'truth'},{label:'归乡',value:'home'},{label:'寻人',value:'find'},{label:'不问来路',value:'other'}];
const data={Checkbox:{name:'wish',label:'此行所求',options,value:['protect','home'],layout:'auto'},Radio:{name:'route',label:'从何处渡江',options:[{label:'江北',value:'north'},{label:'江南',value:'south'},{label:'渡口',value:'port'}],value:'north',layout:'auto'},Slider:{name:'stones',label:'随身灵石',min:0,max:20,step:1,value:6,unit:'枚'},Select:{name:'item',label:'袖中何物',options:[{value:'letter',label:'一封尚未拆开的旧信'},{value:'stone',label:'一块不知来历的石头'},{value:'none',label:'空无一物'}],placeholder:'挑一样，不挑也无妨',value:'letter'},Input:{name:'name',label:'叫什么',placeholder:'姓名，或别人怎么叫你',value:''},Textarea:{name:'note',label:'嘱托',placeholder:'仇家的名姓、身上的旧伤……写多少随你。',rows:3,value:''}};
window.events=[];window.fixtureData=data;const target=document.getElementById('fixture');const column=document.createElement('div');column.className='g g-column';column.style.gap='8px';target.append(column);
for(const [type,p] of Object.entries(data)){const render=()=>window.renderPrimitive(type,p,[],{onInput:e=>{window.events.push(e);p.value=e.value;}});const el=render();el.dataset.fixtureType=type;column.append(el)}
const action=window.renderPrimitive('Button',{label:'落笔，渡江',variant:'primary',action:{type:'submitIntent',value:'渡江'}},[],{onAction:e=>window.events.push(e)});column.append(action);
const inert=document.createElement('div');inert.inert=true;inert.append(window.renderPrimitive('Radio',{...data.Radio,name:'past',disabled:true},[],{}));column.append(inert);
'''
def css_for(base,skin): return '\n'.join('<style>'+ (base/f).read_text()+'</style>' for f in CSS+(['src/wanshi/ui/theme/mist.css'] if skin=='mist' else []))
def setup(page,base,skin):
 page.set_content('<!doctype html><html lang="zh-CN"'+(' data-skin="mist"' if skin=='mist' else '')+'><head><meta name="viewport" content="width=device-width,initial-scale=1">'+css_for(base,skin)+'</head><body>'+FIXTURE+'</body></html>');
 page.add_script_tag(content=ADAPTER);page.add_script_tag(content=subprocess.check_output(['node',str(root/'tests/vfr/transpile.cjs'),str(base)],text=True));page.add_script_tag(content='(()=>{'+MOUNT+'})()')
 page.evaluate('document.fonts.ready');
METRICS='''()=>{const c=document.querySelector('#fixture'),r=c.getBoundingClientRect();const fields=[...c.querySelectorAll('.g-input,.g-select,.g-textarea,input[type=range],.g-option')];const multi=c.querySelector('[data-glide=multi]');const selected=multi.querySelector('label:has(input:checked)');const marker=getComputedStyle(selected,'::after');return {overflow:fields.filter(e=>{const b=e.getBoundingClientRect();return b.left<r.left-1||b.right>r.right+1}).length, pageWidth:document.documentElement.scrollWidth, marker:marker.content,markerVisibility:marker.visibility,trackCount:c.querySelectorAll('input[type=range]').length,duplicateTrack:c.querySelectorAll('.g-range-preview').length,selectAppearance:getComputedStyle(c.querySelector('select')).appearance,fieldBackground:getComputedStyle(c.querySelector('.g-input')).backgroundColor,rangeFill:c.querySelector('input[type=range]').style.getPropertyValue('--range-fill'),checkedBackground:getComputedStyle(selected).backgroundColor}}'''
results=[]
with sync_playwright() as pw:
 browser=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox','--disable-dev-shm-usage'])
 for skin in ['original','mist']:
  for width in [320,360,390,430,768,1280]:
   for version,base in [('before',args.baseline),('after',root)]:
    if base is None or (version=='before' and width!=390):continue
    page=browser.new_page(viewport={'width':width,'height':1040},device_scale_factor=1,is_mobile=width<=430,has_touch=width<=430);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    setup(page,base,skin);info=page.evaluate(METRICS);assert not errors,errors
    if version=='after':
     assert info['overflow']==0 and info['pageWidth']<=width+1,(skin,width,info)
     assert info['trackCount']==1 and info['duplicateTrack']==0 and info['rangeFill']=='30%',info
     assert '已选' in info['marker'] and info['markerVisibility']=='visible',info
     assert info['selectAppearance']=='none',info
     slider=page.get_by_role('slider');slider.focus();slider.press('ArrowRight');assert page.evaluate('events.at(-1).value')==7
     # A real controlled rerender uses the event value (not an independent display state).
     assert page.evaluate("(()=>{const e=renderPrimitive('Slider',fixtureData.Slider,[],{});return [e.querySelector('input').style.getPropertyValue('--range-fill'),e.querySelector('output').textContent]})()")==['35%','7枚']
     page.get_by_role('combobox').select_option('stone');assert page.evaluate('events.at(-1).value')=='stone'
     page.get_by_role('textbox',name='叫什么').fill('小满');assert page.evaluate('events.at(-1).value')=='小满'
     page.get_by_role('textbox',name='嘱托').fill('过江');assert page.evaluate('events.at(-1).value')=='过江'
     page.get_by_text('归乡',exact=True).click();assert page.evaluate('events.at(-1).value')==['protect']
     page.locator('[data-fixture-type=Radio]').get_by_text('江南',exact=True).click();assert page.evaluate('events.at(-1).value')=='south'
     page.get_by_role('button',name='落笔，渡江').click();assert page.evaluate('events.at(-1).action.type')=='submitIntent'
     assert not errors,errors
     # Reset fixture so the screenshot compares identical state/content.
     setup(page,base,skin)
    if width==390:page.mouse.move(0,0);page.screenshot(path=str(args.out/f'{version}-{skin}-390.png'),full_page=True)
    results.append({'version':version,'skin':skin,'width':width,**info});page.close()
 # Forced-color and reduced-motion CSS remain available in a real browser.
 page=browser.new_page(viewport={'width':390,'height':1040},reduced_motion='reduce',forced_colors='active');setup(page,root,'original')
 assert page.evaluate("getComputedStyle(document.querySelector('.g-select')).appearance")=='auto'
 print('reduced motion:',page.evaluate("[getComputedStyle(document.querySelector('[data-glide] > label')).transitionProperty,getComputedStyle(document.querySelector('[data-glide] > label')).transitionDuration]")); assert page.evaluate("getComputedStyle(document.querySelector('[data-glide] > label')).transitionProperty==='none'")
 page.close();browser.close()
(args.out/'results.json').write_text(json.dumps(results,ensure_ascii=False,indent=2));print(f'PASS: {sum(r["version"]=="after" for r in results)} source fixture skin/width combinations; interaction events; reduced motion/forced colors. Not Vue integration.')
