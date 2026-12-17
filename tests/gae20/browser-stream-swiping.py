"""Stream a fully formed switcher without completing the reply. Test actual page gestures and the committed request after handoff. Local intercept only."""
import argparse,json,mimetypes,os,runpy,hashlib
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
ROOT=Path(__file__).resolve().parents[2]
Q=runpy.run_path(str(ROOT/'tests/gae20/browser-network-actions.py'))
BASE,POST,seed,synthetic_stream,sha,write,control=[Q[k] for k in ('BASE','POST','seed','synthetic_stream','sha','write','control')]
START="邮差来取信了。"
FINISH="最后一声铃响，窗边才有人抬起头。"
PROMPT="翻到下一张仍然没有字。我想再看看。"
ACK="邮袋的扣子按了下去。"
PRIVATE="晴天藏起来的号签"
PUBLIC="钥匙留在东门"
CONFIRM="寄出这一页"
ACTION="把当前这一页寄出去"
def fixture(bound):
    tabs=dict(type="Switcher",id="bundle",props=dict(labels=["前一页","留给明天"],index=0),
              children=[dict(type="Column",children=[Q["text"]("铅笔印还在，纸有些泛黄。"),control("前页")]),
                        dict(type="Column",children=[Q["text"]("信纸背面写着年份。"),control("后页")])])
    if bound: tabs["bind"]={"index":{"state":"页签"}}
    doc=dict(schema="wanshi-composition",version=1,state={"页签":0,"前页":"","后页":"","行动":""},
             root=dict(type="Column",children=[tabs,dict(type="Button",props=dict(label=CONFIRM,action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION))))]))
    f=chr(96)*3
    return "\n".join([START,f+"wanshi-ui",json.dumps(doc,ensure_ascii=False),f,FINISH])
def run(browser, app, out, width, bound):
    touch=width<500
    folder=out/(('bound'if bound else'local')+'-'+str(width))
    folder.mkdir()
    ctx=browser.new_context(viewport=dict(width=width,height=844),is_mobile=touch,has_touch=touch,service_workers='block')
    page=ctx.new_page()
    page.set_default_timeout(6500)
    seed(page)
    mock=runpy.run_path(str(ROOT/'tests/gae20/browser-stream-actions.py'))["MOCK"]
    page.add_init_script(mock.replace("ENDPOINT",json.dumps(POST)))
    cdp=ctx.new_cdp_session(page)
    def release(text="",done=False):
        assert page.evaluate("chunk=>window.releaseChunk(chunk)",[text,done])
    calls,blocked,errors=[],[],[]
    r=dict(width=width,bound=bound,errors=errors,blocked=blocked,status="failed")
    limit=1
    page.on("pageerror",lambda exc:errors.append(str(exc)[:220]))
    def route(handler):
        req=handler.request
        url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return handler.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("OPTIONS","POST"):
            headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return handler.fulfill(status=204,headers=headers)
            if len(calls)<limit:
                calls.append(req.post_data_json)
                write(folder/f"{len(calls)}-request.json",calls[-1])
                if len(calls)==1:
                    headers.update({"x-held":"1","access-control-expose-headers":"x-held"})
                    return handler.fulfill(status=200,headers=headers,content_type="text/event-stream",body=": held\n\n")
                return handler.fulfill(status=200,headers=headers,content_type="text/event-stream",body=synthetic_stream(ACK))
        blocked.append(req.url)
        return handler.abort()
    ctx.route("**/*",route)
    def tap(target):
        target.scroll_into_view_if_needed()
        (target.tap if touch else target.click)()
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed=page.locator(".feed:visible").first
        feed.wait_for()
        page.locator(".composer textarea").fill(PROMPT)
        tap(page.locator(".send-btn"))
        group=feed.locator(".assistant-group").filter(has_text=START).last
        page.wait_for_function("typeof window.releaseChunk==='function'")
        fixtureText=fixture(bound);r["fixtureSha256"]=sha(fixtureText.encode())
        prefix,tail=fixtureText.rsplit(chr(96)*3,1)
        release(prefix)
        feed.get_by_text(START,exact=False).first.wait_for()
        expect(page.locator('.feed .g-switch-tab:enabled:not([inert] *)')).to_have_count(0)
        release(chr(96)*3+'\n')
        before=feed.locator('.g-switch-panel').last
        previous=feed.get_by_placeholder("前页").last
        following=feed.get_by_placeholder("后页").last
        confirm=feed.locator('button[data-submit]').last
        tab=feed.get_by_role('button',name='前一页',exact=True).last
        expect(previous).to_be_editable(timeout=5000)
        expect(page.locator(".stop-btn:visible")).to_have_count(1)
        expect(confirm).to_be_disabled()
        previous.fill(PRIVATE)
        previous.blur()
        if touch:
            note=before.locator("p").first
            coords=note.evaluate("""async o=>{
              o.scrollIntoView({block:'center',behavior:'instant'});
              await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
              const b=o.getBoundingClientRect(),x=b.left+b.width*0.79,y=b.top+b.height/2;
              return {x,y,end:b.left+b.width*.21,hit:o.contains(document.elementFromPoint(x,y))};
            }""")
            assert coords['hit'],coords
            def finger(t,x):
                cdp.send('Input.dispatchTouchEvent',{'type':t,'touchPoints':[] if x is None else [{'x':x,'y':coords['y'],'id':1}]})
            finger('touchStart',coords['x'])
            for n in range(1,9):
                finger('touchMove',coords['x']+(coords['end']-coords['x'])*n/8)
            finger('touchEnd',None)
        else:
            tab.focus()
            page.keyboard.press("ArrowRight")
            expect(feed.get_by_role("button",name="留给明天",exact=True)).to_be_focused()
        expect(following).to_be_editable()
        expect(previous).to_have_count(0)
        following.fill(PUBLIC)
        saved=following.element_handle()
        release(tail)
        feed.get_by_text(FINISH,exact=False).first.wait_for()
        expect(page.locator(".stop-btn:visible")).to_have_count(1)
        expect(confirm).to_be_disabled()
        assert saved.evaluate("el=>el.isConnected&&document.activeElement===el")
        assert len(calls)==1
        release(done=True)
        expect(group.get_by_text(FINISH,exact=True)).to_be_visible(timeout=12000)
        expect(page.locator(".stop-btn:visible,.send-btn[aria-busy=true]")).to_have_count(0)
        expect(group.get_by_placeholder("后页")).to_have_value(PUBLIC)
        assert saved.evaluate("el=>el.isConnected&&document.activeElement===el")
        r["sameEditorAndFocus"]=True
        expect(group.get_by_placeholder("前页")).to_have_count(0)
        tap(group.get_by_role("button",name="前一页",exact=True))
        expect(group.get_by_placeholder("前页")).to_have_value(PRIVATE)
        expect(group.get_by_placeholder("后页")).to_have_count(0)
        tap(group.get_by_role("button",name="留给明天",exact=True))
        expect(group.get_by_placeholder("后页")).to_have_value(PUBLIC)
        expect(group.get_by_placeholder("前页")).to_have_count(0)
        r["privateDraftKept"]=True
        assert len(calls)==1 and not blocked and not errors
        page.screenshot(path=str(folder/'active-page.png'))
        limit=2
        tap(group.get_by_role('button',name=CONFIRM,exact=True))
        feed.get_by_text(ACK,exact=True).wait_for(timeout=11000)
        value=json.loads(calls[-1]["messages"][-1]["content"])["玩家输入"]
        r.update(playerInput=value,hiddenTextInEntirePacket=PRIVATE in json.dumps(calls[-1],ensure_ascii=False))
        assert len(calls)==2 and not blocked and not errors
        assert value.startswith(ACTION) and PUBLIC in value
        expect(page.locator(".stop-btn:visible,.send-btn[aria-busy=true]")).to_have_count(0)
        limit=3
        page.locator(".composer textarea").fill("接着读这封回信。")
        tap(page.locator(".send-btn"))
        expect(feed.get_by_text(ACK,exact=True)).to_have_count(2,timeout=10000)
        r['hiddenInNextHistory']=PRIVATE in json.dumps(calls[2],ensure_ascii=False)
        assert len(calls)==3 and not blocked and not errors
        assert PUBLIC in json.dumps(calls[2],ensure_ascii=False)
        assert not r['hiddenTextInEntirePacket']
        assert not r['hiddenInNextHistory']
        history=calls[2]["messages"]
        assert any(m["role"]=="assistant" and "验收从一个独立存档开始。" in m["content"] for m in history)
        assert any(m["role"]=="assistant" and ACK in m["content"] for m in history)
        def player_content(m):
            if m["role"]!="user":return None
            try:return json.loads(m["content"]).get("玩家输入")
            except (ValueError,AttributeError):return m["content"]
        assert sum(player_content(m)==ACTION+"\n后页："+PUBLIC for m in history)==1
        r["legitimateHistoryPreserved"]=True
        assert value.splitlines()==[ACTION,"后页："+PUBLIC],value
        r["status"]="offline passed"
    except Exception as exc:
        r['failure']=str(exc)[:350]
        page.screenshot(path=str(folder/'failure.png'))
    finally:
        r['mockPOSTs']=len(calls)
        ctx.close()
        write(folder/'result.json',r)
    return r
if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--app",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,action="append")
    a=p.parse_args()
    a.out.mkdir(mode=0o700)
    app=a.app.resolve()
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=["--no-sandbox","--disable-background-networking"])
        rows=[run(b,app,a.out,width,bound) for width in (a.width or [390,1440]) for bound in [False,True]]
        write(a.out/"report.json",dict(rows=rows,chromium=b.version,offlineOnly=True,appSha256=sha(app.read_bytes()),scriptSha256=sha(Path(__file__).read_bytes())))
        b.close()
    print(json.dumps(rows,ensure_ascii=False))
    raise SystemExit(int(any(r['status']!='offline passed' for r in rows)))
