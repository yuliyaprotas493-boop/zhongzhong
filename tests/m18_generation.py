import json, sys, time, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect
import creation_v164 as f
def reply(r,t):
 h={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'*','Access-Control-Allow-Methods':'POST,OPTIONS','Access-Control-Expose-Headers':'Retry-After'}
 if t.isnumeric() or t=='noWait':
  return r.fulfill(status=429 if t=='noWait' else int(t),json={'error':{'message':'wire-only-do-not-render'}},headers=h if t=='noWait' else {**h,'Retry-After':'31'})
 if t in ('fault401','fault429','faultRaw','filtered','faultCut'):
  packet={'error':{'message':'接口错误 wire-only-do-not-render'}}
  if t in ('fault401','fault429','faultCut'):packet['error']['code']=429 if t=='faultCut' else int(t[5:])
  if t=='filtered':packet={'choices':[{'index':0,'delta':{},'finish_reason':'content_filter'}]}
  body=['data: '+json.dumps(packet,ensure_ascii=False)+'\n\n']
  if t=='faultCut':body.insert(0,'data: '+json.dumps({'choices':[{'index':0,'delta':{'content':'页面仍应可读。'}}]},ensure_ascii=False)+'\n\n')
  return r.fulfill(status=200,content_type='text/event-stream',body=''.join(body),headers=h)
 if t=='offline':return r.abort('connectionreset')
 cut=t in ('cut','line','unsafe')
 payload={'form':f.form,'opening':f.opening,'line':'河边渡船缓缓离岸。','cut':'叶影落上窗棂。\n\n山门外传来半句','partialLength':'未完的一句有它自己的名字。','unsafe':'看得见的文字。\n```wanshi-ui\n{"hidden":"wire-only-do-not-render','success':'船娘唤住我。'}.get(t,'')
 delta={'reasoning_content':'想过而未写。'} if t in ('stop','length') else {'content':payload}
 chunks=[{'choices':[{'index':0,'delta':delta,'finish_reason':None}]}]
 if not cut:chunks.append({'choices':[{'index':0,'delta':{},'finish_reason':'length' if t in ('length','partialLength') else 'stop'}]})
 return r.fulfill(status=200,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in chunks)+('' if cut else 'data: [DONE]\n\n'),headers=h)
def snap(p):
 return {'feed':f.feed(p).inner_text()[-250:],'buttons':f.feed(p).locator('button:visible').evaluate_all('a=>a.map(e=>e.ariaLabel||e.textContent).filter(x=>x).slice(-10)'),'draft':p.locator('#story-action').input_value() if p.locator('#story-action').count() else None}
def resume(p):
 p.reload(wait_until='domcontentloaded')
 p.locator('.resume:visible,.feed:visible').first.wait_for()
 if p.locator('.resume').is_visible():p.locator('.resume').tap()
 f.feed(p).wait_for()
def manual(p):
 p.get_by_role('button',name='手动创角',exact=True).tap()
 pane=p.locator('.manual-creation:visible');pane.wait_for()
 for name,value in [('姓名','小满'),('性别','女'),('年龄','22'),('灵根','火灵根')]:pane.get_by_label(name).fill(value)
 p.wait_for_timeout(550);pane.get_by_role('button',name='确认人物并生成第一章').tap()
def native(p):
 pane=f.visible_form(p);pane.wait_for()
 pane.get_by_text('火灵根',exact=True).tap()
 for name,value in [('姓名','小满'),('性别','女'),('年龄','22')]:pane.get_by_role('textbox',name=name,exact=True).fill(value)
 p.wait_for_timeout(550);pane.get_by_role('button',name='提交验收角色').tap()
def begin(br,mode,case,target='single',mobile=True):
 c,p,calls,leaks,errs=f.render(br,target,mobile=mobile)
 p.set_default_timeout(20000)
 outcomes={'start':[case],'native':['form',case],'manual':['401',case],'life':['form','opening',case]}[mode]
 held=[]
 def route(r):
  if r.request.method=='OPTIONS':return r.fallback()
  packet=r.request.post_data_json;what=outcomes[len(calls)] if len(calls)<len(outcomes) else 'success'
  if packet.get('stream')==False and len(packet['messages'])==1 and str(packet['messages'][0]['content']).startswith('你正在做一次上下文交接压缩'):
   calls.append(('summary',None,packet))
   return r.fulfill(status=200,json={'choices':[{'message':{'role':'assistant','content':'旧事未竟。'},'finish_reason':'stop'}]},headers={'access-control-allow-origin':'*'})
  calls.append((what,packet.get('max_tokens'),packet))
  if what=='hold':held.append(r);return
  reply(r,what)
 p.route('https://model.invalid/v1/chat/completions',route)
 f.start(p)
 if mode=='manual':manual(p)
 if mode in ('native','life'):native(p)
 if mode=='life':
  f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
  p.locator('#story-action').fill('推门看看。');p.locator('.send-btn').tap()
 f.feed(p).wait_for();p.wait_for_timeout(230)
 if not held:p.locator('.stop-btn:visible').wait_for(state='hidden');p.wait_for_timeout(290)
 return c,p,calls,leaks,errs,held,outcomes
def settled(p):
 p.locator('.stop-btn:visible').wait_for(state='hidden')
 p.wait_for_timeout(160)

def control(p,label):
 return p.get_by_role('button',name=label,exact=True)

def one(br,target,task):
 mode,case=task.split(':')
 t='hold' if case in ('edit','clear','pause','cancel') else case
 c,p,calls,leaks,errs,held,outcomes=begin(br,mode,t,target,mobile=target=='single')
 try:
  if t=='hold':
   end=time.monotonic()+6
   while not held and time.monotonic()<end:p.wait_for_timeout(30)
   assert len(held)==1
   if case in ('edit','clear'):
    p.locator('#story-action').fill('新的决定。')
    if case=='clear':p.locator('#story-action').fill('')
    reply(held[0],'429')
   elif case=='pause':
    control(p,'暂停生成').tap()
    control(p,'继续生成').wait_for()
    reply(held[0],'success')
    p.wait_for_timeout(350)
    assert '船娘唤住我。' not in f.feed(p).inner_text()
    control(p,'继续生成').tap()
   else:
    control(p,'停止生成').tap()
    p.locator('.stop-btn:visible').wait_for(state='hidden')
    try:reply(held[0],'success')
    except Exception as ex:
     if 'already handled' not in str(ex) and 'intercept' not in str(ex):raise
   settled(p)
  snapshot=snap(p)
  feed=snapshot['feed']
  assert 'wire-only-do-not-render' not in feed and '可以继续剧情' not in feed
  assert len(calls)==len(outcomes)+int(case=='offline'),(len(calls),outcomes)
  assert all(x[1]==32768 for x in calls),[x[1] for x in calls]
  if case in ('length','stop'):
   assert '只收到思考内容' in feed and ('长度上限' in feed)==(case=='length')
  if case in ('faultCut','fault429'):assert '429' in feed
  if case=='faultRaw':assert '接口流返回错误' in feed
  if case=='empty':assert '接口没有返回可用正文' in feed
  if case=='filtered':assert '过滤' in feed
  if case in ('429','noWait','edit','clear'):
   assert '429' in feed and ('31 秒' in feed)==(case!='noWait')
  if case in ('401','403','fault401'):
   assert ('403' if case=='403' else '401') in feed and '检查接口' in snapshot['buttons']
   control(p,'检查接口').last.tap()
   page=p.locator('.settings-page:not([inert])')
   expect(page.locator('h2')).to_have_text('接口')
   page.locator('[aria-label="关闭设置"]').tap()
   p.locator('.settings-view:visible').wait_for(state='hidden')
   assert len(calls)==len(outcomes)
  if mode=='start':
   control(p,'重新生成创角表单').wait_for();control(p,'手动创角').wait_for()
   assert '重新发送' not in feed and '提交验收角色' not in feed
   if case=='length':
    outcomes.append('form')
    control(p,'重新生成创角表单').tap()
    f.visible_form(p).wait_for()
    outcomes.append('opening');native(p)
    f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
    settled(p);resume(p)
    f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
    assert len(calls)==3
  if mode in ('native','manual'):
   assert '人物尚未定案' in feed and '人物档案' not in feed
   if case in ('cut','line','unsafe','partialLength'):
    assert '片段仅在本页' in feed
    for frag in {'cut':['叶影落上窗棂。','山门外传来半句'],'line':['河边渡船缓缓离岸。'],'unsafe':['看得见的文字。'],'partialLength':['未完的一句有它自己的名字。']}[case]:
     assert feed.count(frag)==1
   if mode=='native':
    pane=f.visible_form(p)
    assert pane.get_by_role('textbox',name='姓名',exact=True).input_value()=='小满'
    assert pane.get_by_role('button',name='提交验收角色').is_enabled()
    if case=='401':
     outcomes.append('opening')
     control(p,'重新发送').tap()
     p.locator('.confirm-dialog:visible .confirm-ok:visible').tap()
     f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
     settled(p);resume(p)
     f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
     assert len(calls)==3
    else:
     resume(p)
     pane=f.visible_form(p)
     expect(pane.get_by_role('textbox',name='姓名',exact=True)).to_have_value('小满')
     assert '人物档案' not in f.feed(p).inner_text() and '山门外传来半句' not in f.feed(p).inner_text()
   else:
    pane=p.locator('.manual-creation:visible')
    assert pane.get_by_label('姓名').input_value()=='小满' and '可重试本轮' not in feed
    outcomes.append('opening')
    pane.get_by_role('button',name='确认人物并生成第一章').tap()
    f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
    settled(p);resume(p)
    f.feed(p).get_by_text(f.opening,exact=False).first.wait_for()
    assert len(calls)==3
  if mode=='life':
   if case in ('offline','pause'):
    assert '船娘唤住我。' in feed and '本轮未保存' not in feed
    assert snapshot['draft']=='' and feed.count('推门看看。')==1
   elif case in ('cut','partialLength','faultCut'):
    assert '已保存收到的片段' in feed and '重新发送' not in feed and '继续生成' in snapshot['buttons']
    frag={'cut':'山门外传来半句','faultCut':'页面仍应可读。','partialLength':'未完的一句有它自己的名字。'}[case]
    assert feed.count(frag)==1
    resume(p)
    f.feed(p).get_by_text(frag,exact=False).first.wait_for()
    control(p,'继续生成').tap();control(p,'确认继续生成').tap()
    f.feed(p).get_by_text('船娘唤住我。',exact=False).first.wait_for()
    settled(p);resume(p)
    f.feed(p).get_by_text('船娘唤住我。',exact=False).first.wait_for()
    text=f.feed(p).inner_text()
    assert text.count(frag)==1 and text.count('推门看看。')==1 and len([x for x in calls if x[0]!='summary'])==4 and sum(x[0]=='summary' for x in calls)<=1,(repr(text),[(x[0],x[1],x[2].get('stream'),len(x[2].get('messages',[]))) for x in calls])
   else:
    expected={'edit':'新的决定。','clear':''}.get(case,'推门看看。')
    assert snapshot['draft']==expected and '船娘唤住我。' not in feed,snapshot
    if case=='stop' or case=='edit':
     control(p,'重新发送').tap()
     p.locator('.confirm-dialog:visible .confirm-ok:visible').tap()
     f.feed(p).get_by_text('船娘唤住我。',exact=False).first.wait_for()
     settled(p)
     assert len(calls)==4 and f.feed(p).inner_text().count('推门看看。')==1
     if case=='stop':expected=''
     assert '新的决定。' not in json.dumps(calls[3][2],ensure_ascii=False)
    resume(p)
    expect(p.locator('#story-action')).to_have_value(expected)
    if case not in ('stop','edit'):assert '推门看看。' not in f.feed(p).inner_text()
  assert not errs and not leaks,(errs,leaks)
  assert f.feed(p).evaluate('e=>e.scrollWidth<=e.clientWidth+1')
  return dict(scenario=task,build=target,mobileEmulation=target=='single',POST=[x[0] for x in calls],offline=True,errors=len(errs),unexpectedRequests=len(leaks),passed=True,visible=snapshot)
 except Exception as ex:
  return dict(scenario=task,build=target,passed=False,errors=errs,unexpectedRequests=len(leaks),error=str(ex)[:360],line=__import__('traceback').extract_tb(ex.__traceback__)[-1].lineno,visible=snap(p))
 finally:c.close()
cases='start:401 life:401 life:403 start:empty start:faultRaw life:fault401 life:fault429 life:faultCut life:filtered start:stop start:length start:429 native:401 manual:401 native:cut native:line native:unsafe manual:cut life:429 life:noWait life:length life:stop life:cut life:partialLength life:pause life:cancel life:edit life:clear life:offline'.split()
if __name__=='__main__':
 results=[]
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=f.browser,args=['--no-sandbox','--disable-background-networking'])
  for target in os.environ.get('TARGETS','web single').split():
   for case in sys.argv[3:] or cases:
    result=one(b,target,case)
    print(json.dumps(result,ensure_ascii=False),flush=True);results.append(result)
  b.close()
 assert results and all(x['passed'] for x in results)

