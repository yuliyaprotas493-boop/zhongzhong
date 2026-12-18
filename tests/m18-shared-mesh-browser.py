"""Private isolated product browser test. Screen state is synthetic, no live model or real user state."""
import argparse, json, os, runpy
from pathlib import Path
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[1]
old=runpy.run_path(str(ROOT/'tests/m18-native-mesh-browser.py'))
SITE=old['SITE']
HEAD='窗外刻度是临时试样，未写入档案。'
D=lambda v:json.dumps(v,ensure_ascii=False)
GEO=old['WEDGE']
DEFORM={'control':['试样形变',0,0,1,0.1],'offset':['mul($p;$x;0.5)',0,0]}
def scene(id,label,model,bind=None,literal=None):
 props={'label':label,'objects':[],'mesh3d':model}
 if literal is not None:props['input1']=literal
 return {'type':'Scene','id':id,'props':props,**({'bind':bind} if bind else {})}
def packet():
 key='读数'; bound={'state':key}
 lit=lambda v:{'literal':v}
 op=lambda name,*args:{'op':name,'args':list(args)}
 # The Radio state is a string in this model-authored layout; choose an
 # explicit derived number for both the shape and the readout.
 number={'expression':op('if',op('eq',{'ref':key},lit('0')),lit(0),op('if',op('eq',{'ref':key},lit('1')),lit(1),lit(3)))}
 shared={**GEO,'deform':{**DEFORM,'input':'input1'}}
 doc={'schema':'wanshi-composition','version':1,'state':{key:''},'root':{'type':'Column','children':[
 {'type':'Row','children':[{'type':'Metric','props':{'label':'共用读数'},'bind':{'value':number}},
 {'type':'Radio','props':{'name':key,'label':'样品刻度','options':[{'value':'0','label':'平齐'},{'value':'1','label':'展开'},{'value':'3','label':'超界'}]},'bind':{'value':bound}}]},
 scene('shared-geometry','同页联动',shared,{'input1':number}),
 scene('literal-cannot-drive','仅字面量不联动',shared,literal=1),
 scene('legacy-geometry','独立手动试样',{**GEO,'deform':DEFORM}),
 {'type':'Scene','id':'ordinary-floorplan','props':{'label':'平面图仍在','objects':['rect,33,25,34,30,#AE8269']}}
 ]}}
 raw='[章] 1 :: 纸坊试样\n\n'+HEAD+'\n\n```wanshi-ui\n'+D(doc)+'\n```\n\n[状] 身体:0 · 财产:0 · 心性:0 · 见识:0\n[时] 推进0天'
 return ''.join('data: '+D({'choices':[{'index':0,'delta':{'content':raw[i:i+78]},'finish_reason':None}]})+'\n\n' for i in range(0,len(raw),78))+'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
def run(browser,app,out,w,no_gpu):
 ctx=browser.new_context(viewport={'width':w,'height':780 if w<500 else 900},has_touch=w<500,is_mobile=w<500,offline=True,service_workers='block',reduced_motion='reduce')
 page=ctx.new_page();page.set_default_timeout(8000)
 calls=[];external=[];assets=[];pageerrors=[];rows=[]
 page.on('pageerror',lambda e:pageerrors.append(str(e)[:300]))
 page.add_init_script('''(()=>{let contexts=0,over=0,geom=[];const og=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(k,...a){if(k!=='webgl')return og.call(this,k,...a);contexts++;
   const gl=og.call(this,k,...a);if(!gl)return gl;
   const bd=gl.bufferData.bind(gl),bs=gl.bufferSubData.bind(gl),dr=gl.drawArrays.bind(gl);
   gl.bufferData=(...p)=>{if(p[1] instanceof Float32Array)geom=[...p[1]];return bd(...p)};
   gl.bufferSubData=(...p)=>{if(p[2] instanceof Float32Array)geom=[...p[2]];return bs(...p)};
   gl.drawArrays=(...p)=>{over++;return dr(...p)};return gl;
  };window.geometry=()=>({contexts,draws:over,positions:geom.filter((_,n)=>n%9<3)});})();''')
 state={'genre':'xianxia','phase':'life','step':2,'character':{'姓名':'林澄'},'stats':{'health':60,'wealth':30,'mood':60,'wisdom':40,'bond':30},'messages':[{'role':'user','content':'进纸坊。','protocol':2,'wireFraming':2},{'role':'assistant','content':'门里有一张低桌。','protocol':2,'wireFraming':2}],'decisions':[],'dash':{'items':[],'people':[]},'chronicle':{},'chronicleTurns':0,'ended':False,'tujian':{'entries':{},'ladders':{}}}
 profile={'activeId':'sandbox','items':[{'id':'sandbox','enabled':True,'name':'隔离','url':'https://mesh-transport.invalid/v1','key':'synthetic-inert','model':'fixture','models':[{'id':'fixture','enabled':True,'toolUse':False}],'thinking':'low'}]}
 slots={'activeId':'slot-a','slots':[{'id':'slot-a','name':'纸坊','savedAt':'2026-12-17T00:00:00Z','state':state}]}
 seed={'wanshi.saves.v1':D(slots),'wanshi.apis.v1':D(profile)}
 page.add_init_script('if(window===top && location.origin==='+D(SITE)+'&&!sessionStorage.seed){sessionStorage.seed="1";for(const[k,v]of Object.entries('+D(seed)+'))localStorage.setItem(k,v);}')
 frames=packet()
 ctx.route('**/*',lambda r:old['serve'](app,r,calls,external,frames,assets))
 def ck(name,ok):
  rows.append([name,bool(ok)])
  if not ok:print('FAIL',name,flush=True)
 def act(q):
  q.scroll_into_view_if_needed()
  (q.tap if w<500 else q.click)()
 def proof():return page.evaluate('window.geometry()')
 def pose(locator):return [locator.get_attribute('data-'+k) for k in ('yaw','pitch')]
 def firstopen():
  page.locator('.resume:visible,.feed:visible').first.wait_for()
  if page.locator('.resume:visible').count():act(page.locator('.resume:visible').first)
 saved_state=runpy.run_path(str(ROOT/'tests/m18-buffered-chat-browser.py'))['state_head']
 def canonical():
  s=saved_state(page)
  return {k:s.get(k) for k in ('step','time','stats','character','messages','decisions','dash','chronicle')}
 name=('single' if app.is_file() else 'web')+'-'+str(w)+('-no-gpu' if no_gpu else '')
 report={'case':name,'assertions':rows,'external':external,'pageErrors':pageerrors}
 try:
  page.goto(SITE+'/',wait_until='domcontentloaded')
  firstopen()
  page.locator('.composer textarea').fill('用几何示意纸架展开，不记进故事。')
  act(page.locator('.send-btn:visible'))
  page.locator('.stop-btn:visible').wait_for(state='hidden')
  panel=page.locator('.feed:visible .assistant-group').filter(has_text=HEAD).last
  mesh=panel.locator('.g-mesh-orbit').filter(has_text='同页联动')
  unwired=panel.locator('.g-mesh-orbit').filter(has_text='仅字面量不联动')
  legacy=panel.locator('.g-mesh-orbit').filter(has_text='独立手动试样')
  expect(mesh.get_by_role('status')).to_contain_text('还没有可用的联动数值')
  expect(unwired.get_by_role('status')).to_contain_text('还没有可用的联动数值')
  expect(legacy.locator('input[type=range]')).to_have_count(1)
  ck('bound has no duplicate slider; old shape slider and 2D sibling retained',not mesh.locator('input').count() and panel.locator('svg.g-scene-view').count()==1)
  initial=mesh.locator('polygon').first.get_attribute('points')
  ck('no GPU before deliberate action',proof()['contexts']==0)
  metric=panel.locator('.g-metric').filter(has_text='共用读数').locator('.g-metric-value')
  expect(metric).to_contain_text('—')
  baseline=canonical()
  def choose(label):act(panel.get_by_text(label,exact=True))
  choose('平齐')
  expect(metric).to_contain_text('0')
  expect(mesh.get_by_role('status')).to_have_count(0)
  ck('zero is answered and default shape still neutral',mesh.locator('polygon').first.get_attribute('points')==initial)
  choose('展开')
  expect(metric).to_contain_text('1')
  expect(mesh.locator('polygon').first).not_to_have_attribute('points',initial)
  ck('poster changes without opening GL',proof()['contexts']==0)
  choose('超界')
  expect(metric).to_contain_text('3')
  expect(mesh.get_by_role('status')).to_contain_text('超出形变范围')
  expect(mesh.locator('polygon').first).to_have_attribute('points',initial)
  choose('平齐')
  if w<500 and not no_gpu:
   # Vertical touch on a resting figure must remain a native reader gesture.
   stage=mesh.locator('.g-mesh-stage');stage.scroll_into_view_if_needed()
   bb=stage.bounding_box();x=bb['x']+bb['width']/2;y=max(90,min(680,bb['y']+bb['height']*.55))
   cdp=ctx.new_cdp_session(page)
   def touch(type,x=0,y=0):cdp.send('Input.dispatchTouchEvent',{'type':type,'touchPoints':[] if type=='touchEnd' else [{'id':1,'x':x,'y':y}]})
   feed=page.locator('.feed:visible')
   before=feed.evaluate('e=>e.scrollTop')
   touch('touchStart',x,y)
   for dy in range(12,121,12):touch('touchMove',x,y-dy);page.wait_for_timeout(20)
   touch('touchEnd');page.wait_for_timeout(180)
   ck('resting vertical touch scrolls rather than taking GPU',feed.evaluate('e=>e.scrollTop')>before+15 and proof()['contexts']==0)
  act(mesh.get_by_role('button',name='转动观察'))
  if no_gpu:
   expect(mesh.get_by_role('status')).to_contain_text('暂不能实时转动')
   ck('disabled WebGL stays truthful and poster visible',proof()['draws']==0 and mesh.get_attribute('data-view-mode')=='poster')
   choose('展开');expect(metric).to_contain_text('1')
   expect(mesh.locator('polygon').first).not_to_have_attribute('points',initial)
  else:
   expect(mesh).to_have_attribute('data-view-mode','perspective')
   stage=mesh.locator('.g-mesh-stage');stage.press('Shift+ArrowRight');stage.press('Shift+ArrowDown')
   page.wait_for_timeout(160);p1=pose(mesh)
   zero=proof();pixels0=mesh.locator('canvas').screenshot()
   choose('展开');expect(metric).to_contain_text('1')
   mesh.locator('canvas').scroll_into_view_if_needed();page.wait_for_timeout(160)
   expect(mesh).to_have_attribute('data-view-mode','perspective')
   live=proof();pixels1=mesh.locator('canvas').screenshot()
   ck('one control changes actual WebGL vertex coordinates, pixels and metric; camera remains',pose(mesh)==p1 and live['positions']!=zero['positions'] and pixels0!=pixels1)
   page.wait_for_timeout(180)
   ck('no idle draw loop (also reduced motion)',proof()['draws']==live['draws'])
  nav=page.get_by_role('navigation',name='底部导航')
  act(nav.get_by_role('button',name='正文',exact=True))
  expect(page.get_by_label('本章正文').get_by_text(HEAD,exact=True)).to_be_visible()
  act(nav.get_by_role('button',name='叙事',exact=True))
  expect(metric).to_contain_text('1')
  if not no_gpu:ck('orbit retained through reader return',pose(mesh)==p1)
  ck('canonical game state unchanged by controls/reading',canonical()==baseline)
  page.reload(wait_until='domcontentloaded');firstopen()
  expect(panel.get_by_text(HEAD,exact=True)).to_have_count(1)
  expect(mesh).to_have_attribute('data-view-mode','poster')
  ck('reload never opens GPU; story still present',proof()['contexts']==0)
  expect(metric).to_have_text('1')
  expect(mesh.locator('polygon').first).not_to_have_attribute('points',initial)
  ck('refresh retains the local number and shaped poster without resending',len(calls)==1)
  ck('no extra requests, errors, or protocol leaked',len(calls)==1 and not external and not pageerrors and not any(x in panel.inner_text() for x in ('mesh3d','wanshi-ui','input1')))
 except Exception as e:
  report['error']=str(e)
  try:page.screenshot(path=str(out/(name+'-failure.png')), timeout=3000)
  except Exception:pass
 finally:
  report['requestCount']=len(calls)
  (out/(name+'.json')).write_text(D(report)+'\n',encoding='utf-8')
  ctx.close()
 print(D(report),flush=True)
 return not report.get('error') and all(ok for _,ok in rows)
if __name__=='__main__':
 ap=argparse.ArgumentParser();ap.add_argument('app',type=Path);ap.add_argument('out',type=Path);ap.add_argument('--width',type=int,default=390);ap.add_argument('--no-gpu',action='store_true');a=ap.parse_args()
 a.out.mkdir(parents=True,exist_ok=True)
 flags=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']
 flags+=['--disable-webgl'] if a.no_gpu else ['--use-angle=swiftshader','--enable-unsafe-swiftshader']
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=flags)
  ok=run(b,a.app.resolve(),a.out.resolve(),a.width,a.no_gpu);b.close()
 if not ok:raise SystemExit(1)
