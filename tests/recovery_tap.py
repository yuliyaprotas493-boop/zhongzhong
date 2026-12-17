# RC3: explicit repair of empty/stalled creation slots, preserving committed/uncertain receipts.
# Every simulated completion is intercepted; this test never calls a model.
import json, mimetypes, os, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright
root=Path(sys.argv[1] if len(sys.argv)>1 else 'dist').resolve()
standalone=Path(sys.argv[2] if len(sys.argv)>2 else 'Zhongzhong.html').resolve()
browser=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'); origin='http://127.0.0.1:4192'
corpus=['```wanshi-ui\n{"schema":"wanshi-composition","version":1,"root":{','```wanshi-ui\n{"root":{"type":"UnknownNode"}}\n```','第一天，雨过天晴。']
pref={'activeId':'fixture','items':[{'id':'fixture','name':'fixture','url':'https://model.invalid/v1','key':'offline-fixture-only','model':'offline','enabled':True}]}
roots=['火灵根','水灵根']
fields=['灵根','姓名','性别','年龄']
nodes=[{'type':'Radio','props':{'name':'灵根','options':[{'value':v,'label':v} for v in roots]},'bind':{'value':{'state':'灵根'}}}]+[{'type':'Input','props':{'name':f},'bind':{'value':{'state':f}}} for f in fields[1:]]
nodes.append({'type':'Button','props':{'label':'提交验收角色','action':{'type':'submitIntent','value':'落笔定命'}}})
form='山门风动。\n```wanshi-ui\n'+json.dumps({'schema':'wanshi-composition','version':1,'state':dict.fromkeys(fields,''),'root':{'type':'Column','children':nodes}},ensure_ascii=False)+'\n```'
opening='钟响三声，守门人抬起头。'
def render(br, mode, initial=None, held=None, responses=None):
 ctx=br.new_context(viewport={'width':375,'height':812},is_mobile=True,has_touch=True,service_workers='block')
 p=ctx.new_page(); p.set_default_timeout(9000); calls=[]; leaks=[]; errors=[]
 p.on('pageerror',lambda e: errors.append(str(e)))
 def route(r):
  rq=r.request; u=urlsplit(rq.url)
  if rq.url.startswith(origin+'/'):
   if held is not None and Path(u.path).name.startswith('engine-'):
    held.append(r);return
   if rq.url==origin+'/' and mode=='single':
    return r.fulfill(path=str(standalone),content_type='text/html')
   f=(root/(u.path.lstrip('/') or 'index.html')).resolve()
   if f.is_relative_to(root) and f.is_file():return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
   return r.fulfill(status=404,body='')
  if u.hostname=='model.invalid':
   headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
   if rq.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
   if rq.method=='POST' and u.path=='/v1/chat/completions':
    packet=rq.post_data_json
    calls.append(packet)
    content=responses.pop(0) if responses else (form if len(calls)==1 else opening)
    if content is None:return r.fulfill(status=503,body='offline',headers=headers)
    if packet.get('stream'):
     chunks=[{'choices':[{'index':0,'delta':{'content':content},'finish_reason':None}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]}]
     return r.fulfill(status=200,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in chunks)+'data: [DONE]\n\n',headers=headers)
    return r.fulfill(json={'choices':[{'message':{'role':'assistant','content':content},'finish_reason':'stop'}]},headers=headers)
  leaks.append(rq.url);r.abort()
 ctx.route('**/*',route)
 if initial is not None:
  p.add_init_script("if(!sessionStorage.seed){sessionStorage.seed='1';localStorage.setItem('wanshi.saves.v1', JSON.stringify("+json.dumps(initial,ensure_ascii=False)+"))}")
 if mode in ('web','single'):
  p.add_init_script("if(!sessionStorage.apiSeed){sessionStorage.apiSeed='1';localStorage.setItem('wanshi.apis.v1',JSON.stringify("+json.dumps(pref)+"))}")
 p.goto(origin+'/',wait_until='domcontentloaded')
 return ctx,p,calls,leaks,errors
def start(p):
 p.get_by_role('button',name='全部题材',exact=True).tap()
 p.locator('[data-genre=xianxia]').tap()
 p.locator('dialog footer button').tap()
def visible_form(p):
 return p.locator('.story-composition:visible').filter(has_text='提交验收角色').last
def feed(p):return p.locator('.feed:visible').first
def saved(raw): 
 state=dict(genre='wuxia',phase='character',step=1,character={},stats={},messages=[dict(role='assistant',protocol=2,content=raw)],decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
 return dict(activeId='one',slots=[dict(id='one',name='测试',savedAt='2026-11-11T00:00:00Z',state=state)])
import re
label=re.compile(r"设置模型|生成创角表单")
def action(p):
 return p.locator('.creation-top-actions').get_by_role('button',name=label)
def check(c,p,calls,leaks,errs,note,expect):
 p.wait_for_timeout(120)
 assert len(calls)==expect and not leaks and not errs,(note,len(calls),len(leaks),len(errs))
 assert feed(p).locator('.creation-submit,.creation-input').count()==0
 print(json.dumps({'case':note,'posts':len(calls),'leaks':len(leaks),'errors':len(errs)},ensure_ascii=False),flush=True)
 c.close()
def fixture(i=2):
 s=saved(corpus[i]);s['slots'][0]['state']['genre']='xianxia'
 return s
def resume(p):
 p.reload()
 p.locator('.resume').wait_for();p.locator('.resume').tap();feed(p).wait_for()
def canon(p):
 pane=visible_form(p);pane.wait_for()
 name=pane.get_by_role('textbox',name='姓名',exact=True)
 expect(name).to_be_editable()
 assert action(p).count()==0
 assert name.count()==1
def verify_packet(req):
 assert '落笔定命' in req['messages'][0]['content']
 assert '未发送甲' not in json.dumps(req,ensure_ascii=False) and '未发送乙' not in json.dumps(req,ensure_ascii=False)
def no_action(p):
 feed(p).wait_for()
 p.wait_for_timeout(95)
 assert not action(p).count(),[x.inner_text() for x in p.locator('.creation-top-actions').all()]
def release_engine(p, held):
 for _ in range(30):
  if held:break
  p.wait_for_timeout(30)
 assert len(held)==1
 r=held.pop()
 f=root/urlsplit(r.request.url).path.lstrip('/')
 assert f.resolve().is_relative_to(root)
 r.fulfill(path=str(f),content_type='text/javascript')
with sync_playwright() as pw:
 br=pw.chromium.launch(executable_path=browser,args=['--no-sandbox'])
 # Hold the route of the actual engine import at the new-world entry: a recovery
 # affordance here would pre-empt the user's still-pending first request.
 held=[]
 c,p,calls,leaks,errs=render(br,'web',held=held,responses=[corpus[0],form])
 start(p)
 stop=p.get_by_role('button',name='取消准备发送',exact=True);stop.wait_for()
 a=action(p)
 assert not calls and a.count()==0, ('cold first generation',len(calls),a.all_text_contents())
 release_engine(p, held)
 a.wait_for();assert len(calls)==1 and a.inner_text()=='重新生成创角表单'
 a.tap();canon(p);assert len(calls)==2
 check(c,p,calls,leaks,errs,'cold first generation → one malformed reply → explicit recovery',2)
 c,p,calls,leaks,errs=render(br,'no-model')
 start(p)
 a=action(p);a.wait_for()
 assert a.inner_text()=='设置模型'
 assert not calls and not leaks and not errs
 p.locator('#story-action').fill('未发送甲');p.wait_for_timeout(560)
 a.tap()
 p.locator('.settings-view:visible .settings-page:not([inert]) h2').get_by_text('接口',exact=True).wait_for(timeout=2500)
 assert not calls and not leaks and not errs
 p.evaluate("(x)=>localStorage.setItem('wanshi.apis.v1',JSON.stringify(x))",pref)
 resume(p);a.wait_for();assert a.inner_text()=='重新生成创角表单' and not calls
 assert p.locator('#story-action').input_value()=='未发送甲'
 check(c,p,calls,leaks,errs,'no model: actual settings then profile+reload same empty slot',0)
 for i in (None,0,1,2):
  s=fixture(i or 0)
  if i is None:
   s['slots'][0]['state'].update(messages=[],step=0,updatedAt='2026-11-11T00:00:00Z')
  c,p,calls,leaks,errs=render(br,'web',s)
  if i is None:p.locator('.resume').tap()
  a=action(p);a.wait_for()
  assert not calls and not leaks and not errs
  assert feed(p).locator('.story-composition').count()==0
  p.set_viewport_size({'width':320,'height':430});assert feed(p).evaluate('el=>el.scrollWidth<=el.clientWidth+1')
  p.locator('#story-action').fill('未发送甲')
  key='wanshi.creation.draft.v1:one:xianxia:-'
  before=p.evaluate("(key)=>{const s=JSON.stringify({values:{姓名:'未发送乙'},at:Date.now()});localStorage.setItem(key,s);return s}",key)
  a.evaluate('el=>el.click()')
  p.wait_for_timeout(220);assert not calls
  if i==2:a.press('Enter')
  else:a.tap()
  canon(p);assert len(calls)==1
  verify_packet(calls[0])
  assert p.evaluate('key=>localStorage.getItem(key)',key)==before
  assert p.locator('#story-action').input_value()=='未发送甲'
  p.wait_for_timeout(545);p.reload()
  canon(p)
  assert p.evaluate('key=>localStorage.getItem(key)',key)==before
  assert p.locator('#story-action').input_value()=='未发送甲'
  if i==0:
   pane=visible_form(p)
   pane.get_by_text('火灵根',exact=True).tap()
   for name,value in [('姓名','小满'),('性别','女'),('年龄','22')]:pane.get_by_role('textbox',name=name,exact=True).fill(value)
   pane.get_by_role('button',name='提交验收角色').tap()
   feed(p).get_by_text(opening,exact=False).first.wait_for();assert len(calls)==2
   p.reload();feed(p).get_by_text(opening,exact=False).first.wait_for()
  check(c,p,calls,leaks,errs,'empty' if i is None else ('truncated+actual submission+refresh','unknown','prose + keyboard')[i],2 if i==0 else 1)
 for tag in ['submitted','uncertain','oldsubmitted','olduncertain','tail-user','partial','meta','planning','interacted','ended','valid']:
  s=fixture();state=s['slots'][0]['state'];msgs=state['messages'];m=msgs[0]
  if tag.endswith(('submitted','uncertain')):
   m['compositions']=[dict(validated=True,at=100,**({'submitted':'done'} if tag.endswith('submitted') else {'settlement':'uncertain','uncertainAt':99}))]
   if tag.startswith('old'):msgs.append({'role':'assistant','protocol':2,'content':corpus[-1]})
  elif tag=='tail-user':msgs.append({'role':'user','content':'等待'})
  elif tag=='partial':m['silent']=True
  elif tag=='meta':m['turnKind']='meta'
  elif tag=='planning':m['planning']=True
  elif tag=='interacted':m['interactive']=[{'slot':0,'sent':'done','at':1}]
  elif tag=='ended':state['ended']=True
  elif tag=='valid':
   m['content']=form;m['compositions']=[dict(validated=True,at=100)]
  # A stale receipt cannot submit, even when its old controls would otherwise be valid.
  if tag in ('tail-user','partial','meta','planning'):
   m['content']=form;m['compositions']=[dict(validated=True,at=100)]
  c,p,calls,leaks,errs=render(br,'web',s)
  if tag in ('tail-user','partial','meta','planning','interacted'):
   # RC3 allows an explicit new request, never automatic resubmission of an old panel.
   a=action(p);a.wait_for()
   assert a.inner_text()=='重新生成创角表单' and not visible_form(p).count(),tag
   a.evaluate('el=>el.click()')
   p.wait_for_timeout(220);assert not calls,tag
   a.tap();canon(p)
   assert len(calls)==1,tag
   verify_packet(calls[0])
   p.reload();canon(p)
   check(c,p,calls,leaks,errs,tag+' → explicit recovery only',1)
   continue
  no_action(p)
  if tag=='valid':canon(p)
  check(c,p,calls,leaks,errs,tag,0)
 # No newly generated control can bypass a settlement still attached to older text.
 for tag in ['submitted-panel','uncertain-panel','uncertain-prose','uncertain-lock']:
  s=fixture();msgs=s['slots'][0]['state']['messages']
  msgs[0].update(content=form,compositions=[dict(validated=True,at=100,**({'submitted':'done'} if tag.startswith('submitted') else {'settlement':'uncertain','uncertainAt':99}))])
  tail=dict(role='assistant',protocol=2,content=corpus[-1])
  if not tag.endswith('prose'):tail.update(content=form,compositions=[dict(validated=True,at=120)])
  msgs.append(tail)
  c,p,calls,leaks,errs=render(br,'web',s);no_action(p)
  assert not visible_form(p).count(),tag
  if tag.startswith('uncertain'):
   lock=tag.endswith('lock')
   p.get_by_role('button',name=('已核对：已生效' if lock else '已核对：未生效，释放重试'),exact=True).tap()
   p.get_by_role('button',name=('已生效，锁定' if lock else '未生效，释放'),exact=True).tap()
  for reloaded in (False, True):
   if tag=='uncertain-panel':canon(p)
   elif tag=='uncertain-prose':action(p).wait_for()
   else:
    feed(p).get_by_text('创角已提交。',exact=True).wait_for();no_action(p)
    assert not visible_form(p).count(),tag
   if not reloaded:p.reload()
  check(c,p,calls,leaks,errs,'historical '+tag,0)
 c,p,calls,leaks,errs=render(br,'web',fixture())
 a=action(p);a.wait_for();p.locator('#story-action').fill('未发送甲')
 q=c.new_page();q.on('pageerror',lambda e:errs.append(str(e)))
 q.goto(origin+'/');action(q).tap();canon(q)
 assert len(calls)==1
 p.bring_to_front()
 a.tap();p.wait_for_timeout(600)
 assert p.locator('#story-action').input_value()=='未发送甲'
 p.reload();canon(p)
 check(c,p,calls,leaks,errs,'stale tab: only winner requested a form',1)
 # Cold engine: lifting the hold after the user stops may not send.
 held=[]
 c,p,calls,leaks,errs=render(br,'no-model',fixture(),held)
 a=action(p);a.tap()
 page=p.locator('.settings-page:not([inert])')
 page.get_by_text('添加新接口',exact=True).tap()
 page.locator('input[type=url]').fill(pref['items'][0]['url'])
 page.locator('input[type=password]').fill(pref['items'][0]['key'])
 page.get_by_placeholder('模型名称',exact=True).first.fill('offline')
 page.get_by_text('存为新接口',exact=True).tap()
 page.locator('.sd-status.ok').wait_for()
 for _ in range(3):
  back=page.locator('.settings-back')
  done=back.get_attribute('aria-label')=='收起设置'
  back.tap()
  if done:break
 p.locator('.settings-view').wait_for(state='hidden')
 assert a.inner_text()=='重新生成创角表单' and not calls and len(held)==1
 a.tap()
 stop=p.get_by_role('button',name='取消准备发送',exact=True);stop.wait_for()
 assert not calls and a.count()==0, ('cold explicit recovery',len(calls),a.all_text_contents())
 stop.tap()
 release_engine(p, held)
 p.wait_for_timeout(450);assert a.is_enabled()
 check(c,p,calls,leaks,errs,'cold module hold + actual cancellation',0)
 # No fabricated previous save: enter from the real new-world picker.
 c,p,calls,leaks,errs=render(br,'web',responses=[corpus[0],form])
 start(p)
 a=action(p);a.wait_for();assert len(calls)==1
 p.reload();a.wait_for();assert len(calls)==1
 a.tap();canon(p);assert len(calls)==2
 p.reload();canon(p)
 check(c,p,calls,leaks,errs,'new world → malformed live reply → reload → one recovery',2)
 c,p,calls,leaks,errs=render(br,'web',fixture(),responses=[None])
 a=action(p);a.wait_for()
 p.locator('#story-action').fill('未发送甲')
 a.tap();p.wait_for_timeout(870)
 assert a.is_enabled() and p.locator('#story-action').input_value()=='未发送甲'
 p.reload();a.wait_for();assert p.locator('#story-action').input_value()=='未发送甲'
 check(c,p,calls,leaks,errs,'503 → no automatic retry on refresh',1)
 br.close()

