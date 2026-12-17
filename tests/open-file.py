"""Direct file:// roundtrip with a synthetic account. No external traffic."""
import os,sys,re,json
from pathlib import Path
from creation_v164 import browser, pref, form, opening, visible_form, feed, start
from playwright.sync_api import sync_playwright
asset = Path(sys.argv[1] if len(sys.argv)>1 else 'Zhongzhong.html').resolve()
markup=asset.read_text()
assert not re.search(r'\bsk-[A-Za-z0-9_\-]{25,}',markup)
assert 'fixture-offline-only' not in markup
with sync_playwright() as pw:
    br=pw.chromium.launch(executable_path=browser,args=['--no-sandbox','--enable-unsafe-swiftshader','--use-angle=swiftshader'])
    for mobile in (True, False):
        ctx=br.new_context(viewport={'width':390 if mobile else 1440,'height':844 if mobile else 900},is_mobile=mobile,has_touch=True,service_workers='block')
        p=ctx.new_page(); p.set_default_timeout(12000); errors=[]; requests=[]; denied=[]
        p.on('pageerror',lambda e: errors.append(str(e)))
        def route(r):
            q=r.request
            if q.url==asset.as_uri():return r.continue_()
            if q.url=='https://model.invalid/v1/chat/completions':
                headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
                if q.method=='OPTIONS':return r.fulfill(status=204,headers=headers)
                if q.method=='POST':
                    requests.append(q.post_data_json)
                    content=form if len(requests)==1 else opening
                    if requests[-1].get('stream'):
                        chunks=[{'choices':[{'index':0,'delta':{'content':content},'finish_reason':None}]},{'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]}]
                        return r.fulfill(status=200,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in chunks)+'data: [DONE]\n\n',headers=headers)
                    return r.fulfill(json={'choices':[{'message':{'role':'assistant','content':content},'finish_reason':'stop'}]},headers=headers)
            denied.append(q.url.split('?')[0]); r.abort()
        p.route('**/*',route)
        p.add_init_script("if(!sessionStorage.apiSeed){sessionStorage.apiSeed='1';localStorage.setItem('wanshi.apis.v1',JSON.stringify("+json.dumps(pref)+"))}")
        try:
            p.goto(asset.as_uri())
            p.locator('.rail').wait_for()
            start(p)
            pane=visible_form(p); pane.wait_for(); assert len(requests)==1
            pane.get_by_text('火灵根',exact=True).tap()
            for name,value in [('姓名','小满'),('性别','女'),('年龄','22')]:pane.get_by_role('textbox',name=name,exact=True).fill(value)
            pane.get_by_role('button',name='提交验收角色').tap()
            feed(p).get_by_text(opening,exact=False).first.wait_for()
            p.reload();p.locator('.resume:visible,.feed:visible').first.wait_for()
            if p.locator('.resume').is_visible():p.locator('.resume').tap()
            feed(p).get_by_text(opening,exact=False).first.wait_for()
            assert len(requests)==2 and not errors and not denied, (denied,errors)
            assert all(set(m)=={'content','role'} for q in requests for m in q['messages']), 'local metadata in new-game request'
            assert any(m['role']=='user' and '小满' in str(m['content']) for m in requests[1]['messages']), 'character choice not forwarded'
            print(json.dumps({'protocol':'file','width':390 if mobile else 1440,'fresh_form':True,'first_chapter':True,'refresh':True,'simulatedPosts':2,'actualModel':False,'external':0}))
        except Exception:
            print(errors,denied,p.locator('body').inner_text()[-420:]);raise
        finally:ctx.close()
    br.close()
