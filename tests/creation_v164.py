# v164: verify the real model-created form, not the retired host fallback.
# Every simulated completion is intercepted; this test never calls a model.
import json, mimetypes, os, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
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
def render(br, mode, initial=None, *, numbered=False, mobile=True):
 ctx=br.new_context(viewport={'width':375 if mobile else 1280,'height':812 if mobile else 800},is_mobile=mobile,has_touch=True,service_workers='block')
 p=ctx.new_page(); p.set_default_timeout(9000); calls=[]; leaks=[]; errors=[]
 p.on('pageerror',lambda e: errors.append(str(e)))
 def route(r):
  rq=r.request; u=urlsplit(rq.url)
  if rq.url.startswith(origin+'/'):
   if rq.url==origin+'/' and mode=='single':
    return r.fulfill(path=str(standalone),content_type='text/html')
   f=(root/(u.path.lstrip('/') or 'index.html')).resolve()
   if f.is_relative_to(root) and f.is_file():return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
   return r.fulfill(status=404,body='')
  if u.hostname=='model.invalid' and mode in ('web','single'):
   headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
   if rq.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
   if rq.method=='POST' and u.path=='/v1/chat/completions':
    packet=rq.post_data_json
    calls.append(packet)
    content=(('1. 姓名\n2. 年龄\n3. 出身' if len(calls)==1 else form if len(calls)==2 else opening) if numbered else (form if len(calls)==1 else opening))
    if packet.get('stream'):
     chunks=[{'choices':[{'index':0,'delta':{'content':content},'finish_reason':None}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]}]
     return r.fulfill(status=200,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in chunks)+'data: [DONE]\n\n',headers=headers)
    return r.fulfill(json={'choices':[{'message':{'role':'assistant','content':content},'finish_reason':'stop'}]},headers=headers)
  leaks.append(rq.url);r.abort()
 p.route('**/*',route)
 if initial is not None:
  p.add_init_script("if(!sessionStorage.seed){sessionStorage.seed='1';localStorage.setItem('wanshi.saves.v1', JSON.stringify("+json.dumps(initial,ensure_ascii=False)+"))}")
 if mode in ('web','single'):
  p.add_init_script("if(!sessionStorage.apiSeed){sessionStorage.apiSeed='1';localStorage.setItem('wanshi.apis.v1',JSON.stringify("+json.dumps(pref)+"))}")
 p.goto(origin+'/')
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
def check(pw):
 br=pw.chromium.launch(executable_path=browser,args=['--no-sandbox'])
 for mode in ('web','single'):
  c,p,calls,leaks,errs=render(br,mode)
  p.locator('.rail').wait_for()
  assert p.locator('.rail .enter strong').inner_text()=='种种'
  p.get_by_label('下一个题材').tap()
  p.wait_for_function("document.querySelector('.rail .enter strong')?.textContent.trim()==='仙侠'")
  start(p)
  pane=visible_form(p);pane.wait_for(); assert len(calls)==1
  pane.get_by_text('火灵根',exact=True).tap()
  for name,value in [('姓名','小满'),('性别','女'),('年龄','22')]:
   pane.get_by_role('textbox',name=name,exact=True).fill(value)
  assert pane.get_by_role('textbox',name='姓名',exact=True).input_value()=='小满'
  pane.get_by_role('button',name='提交验收角色').tap()
  feed(p).get_by_text(opening,exact=False).first.wait_for()
  assert len(calls)==2
  p.reload()
  if p.locator('.resume').is_visible():p.locator('.resume').tap()
  feed(p).get_by_text(opening,exact=False).first.wait_for()
  assert len(calls)==2 and not errs and not leaks,(mode,calls,errs,leaks)
  print(mode,'one creation request, one submit, preserved after reload')
  c.close()
 for mobile in (True,False):
  for mode in ('web','single'):
   c,p,calls,leaks,errs=render(br,mode,numbered=True,mobile=mobile)
   start(p)
   recovery=p.get_by_role('button',name='重新生成创角表单',exact=True);recovery.wait_for()
   assert len(calls)==1
   p.locator('#story-action').fill('保留未发送草稿')
   recovery.tap();pane=visible_form(p);pane.wait_for();assert len(calls)==2
   assert p.locator('#story-action').input_value()=='保留未发送草稿'
   assert '保留未发送草稿' not in json.dumps(calls[1],ensure_ascii=False)
   pane.get_by_text('火灵根',exact=True).tap()
   for name,value in [('姓名','小满'),('性别','女'),('年龄','22')]:pane.get_by_role('textbox',name=name,exact=True).fill(value)
   pane.get_by_role('button',name='提交验收角色').tap()
   feed(p).get_by_text(opening,exact=False).first.wait_for()
   assert len(calls)==3 and not errs and not leaks,(mode,mobile,calls,errs,leaks)
   c.close();print(mode,mobile,'numbered reply → explicit recovery → submission → opening')
 c,p,calls,leaks,errs=render(br,'no-model')
 start(p);p.get_by_role('button',name='设置模型',exact=True).wait_for()
 assert not calls and not leaks and not errs
 assert feed(p).locator('.creation-input,.creation-submit,.story-composition').count()==0
 c.close();print('no model: no request, no prewritten form')
 for i,raw in enumerate(corpus):
  c,p,calls,leaks,errs=render(br,'bad',saved(raw));feed(p).wait_for()
  p.get_by_role('button',name='设置模型',exact=True).wait_for()
  assert not any(x in feed(p).inner_text() for x in ('wanshi-composition','UnknownNode'))
  assert feed(p).locator('.creation-submit,.creation-input,.story-composition').count()==0
  assert not calls and not leaks and not errs,(i,leaks,errs)
  p.set_viewport_size({'width':320,'height':350})
  assert feed(p).evaluate('e=>e.scrollWidth<=e.clientWidth+1')
  c.close();print('bad legacy record',i,'protocol hidden, explicit recovery available')
 br.close()

if __name__ == '__main__':
 with sync_playwright() as pw:
  check(pw)
