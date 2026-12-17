"""Browser privacy acceptance for current-depth controls in ordinary modal and disclosure UX.
Only authored test values, real browser; all HTTP is locally intercepted.
"""
import argparse, json, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright, expect
ROOT=Path(__file__).resolve().parents[2]
Q=runpy.run_path(str(ROOT/'tests/gae20/browser-network-actions.py'))
BASE,POST,seed,stream,sha,write=[Q[k] for k in ('BASE','POST','seed','synthetic_stream','sha','write')]
RESULTS=("shared",)
START="剪辑间的日光虚虚地悬在柜门上。"
FINISH="楼下有人合上了木窗。"
PROMPT="先别把手头写的每张纸都往外传，挑现在这张给档案室。"
ACK="棉绳打了一个结。"
NEXT="去看看那只旧钟。"
DISCARD="窗台缝里的另一张收据"
LOCAL_OLD="上层抽屉铅笔线"
LOCAL_NOW="下层抽屉的配色编号"
SEND="只交这张"
PUBLIC="柜门只开到一半"
COMMON="两页共用同一张登记凭条"
ACT="照当前纸页入档"
SIDE_A,SIDE_B="近页","远页"
DISC,MODAL,OPEN="纸夹内页","蓝封档案盒","打开蓝封档案盒"
PUBLIC_NAME="只交本页"
NOTE_NAME="页边批注"
COMMON_NAME="统一编号"
OK="公开确认"
FLAG="掀开盒盖"

def field(key,placeholder=None,label=None):
    return dict(type="Input",id=key+"_"+(placeholder or key),props=dict(name=key,label=label or key,placeholder=placeholder or key),
                bind=dict(value=dict(state=key)))
def confirm(label=SEND):
    return dict(type="Button",id="commit",props=dict(label=label,action=dict(
        type="submitIntent",value="确认行动",set=dict(key="行动",value=ACT))))
def figure(case):
    state={"行动":"","旧纸条":"","新纸条":"","统一编号":""}
    if case=="disclosure":
        nodes=[dict(type="Disclosure",id="staple",props=dict(label=DISC,open=False),
            children=[Q['text']("夹层的纸不必传。"),field("旧纸条",NOTE_NAME)]),field("新纸条",PUBLIC_NAME),confirm()]
    elif case in ("popup","overlay"):
        box=dict(type="Popup" if case=="popup" else "Overlay",id="bluebox",props=dict(title=MODAL,open=True),
            children=[Q["text"]("未决定的笔迹几乎看不见。"),field("旧纸条",NOTE_NAME)])
        if case=="overlay":
            del box["props"]["open"];box["bind"]={"open":{"state":FLAG}};state[FLAG]=True
        nodes=[box,field("新纸条",PUBLIC_NAME),confirm()]
    elif case=="levels":
        state["当前档"]=0
        nodes=[dict(type="Levels",id="pages",props=dict(labels=[SIDE_A,SIDE_B],index=0),bind={"index":{"state":"当前档"}},
            children=[dict(type="Column",children=[Q["text"]("近看页面拾到一根线。"),field("旧纸条",NOTE_NAME)]),
                      dict(type="Column",children=[Q["text"]("远处收了乌青。"),field("新纸条",PUBLIC_NAME)])]),confirm()]
    elif case=="shared":
        # One intentionally identical, visible root binding; two unrelated notes
        # happen to use the same human label but are separate room values.
        one=field("同名草记","近页记录","本地记录")
        two=field("同名草记","远页记录","本地记录")
        panels=[dict(type="Column",id="oldroom",state={"同名草记":""},children=[one,field(COMMON_NAME,"近页编号",COMMON_NAME)]),
                dict(type="Column",id="newroom",state={"同名草记":""},children=[two,field(COMMON_NAME,"远页编号",COMMON_NAME),field("新纸条",PUBLIC_NAME)])]
        nodes=[dict(type="Switcher",id="pages",props=dict(labels=[SIDE_A,SIDE_B],index=0),children=panels),confirm()]
    elif case=="modal-current":
        # The document under a native modal is not an active input surface.
        # Set a temporary field, then open the native modal through normal UI.
        state[FLAG]=False
        op=dict(type="Button",id="unlock",props=dict(label=OPEN,action=dict(type="updateLocalState",key=FLAG,value=True)))
        box=dict(type="Overlay",id="bluebox",props=dict(title=MODAL),bind={"open":{"state":FLAG}},
            children=[Q["text"]("这才是现在拿在手里的纸。"),field("新纸条",PUBLIC_NAME),confirm(OK)])
        nodes=[field("旧纸条",NOTE_NAME),op,box]
    if case=="shared":
        panels[1]["children"].insert(0,dict(type="DataGrid",props=dict(caption="褪色记录",columns=["物件","层数"],rows=[{"物件":"榆木","层数":2},{"物件":"木印","层数":3}],explore=True)))
        panels[1]["children"].insert(0,dict(type="NoSuchShortCard",children=[Q["text"]("木印旁留下一小块空白。")]))
    return dict(schema="wanshi-composition",version=1,state=state,root=dict(type="Column",id="folio",children=nodes))

def run(browser,app,out,width,case):
    folder=out/f"{case}-{width}";folder.mkdir(mode=0o700)
    touch=width<500
    context=browser.new_context(viewport={"width":width,"height":844 if touch else 900},
        is_mobile=touch,has_touch=touch,service_workers="block",accept_downloads=False)
    page=context.new_page();page.set_default_timeout(6500);seed(page)
    calls,blocked,errors=[],[],[]
    row=dict(width=width,case=case,errors=errors,blocked=blocked,status="failed")
    doc=figure(case); fence=chr(96)*3
    lead="\n\n".join([START]+[f"第{i+1}次巡检，放映间的纱帘随风慢慢拂过窗沿。" for i in range(18)])
    first="\n".join((lead,fence+"wanshi-ui",json.dumps(doc,ensure_ascii=False),fence,FINISH))
    max_calls=1
    page.on("pageerror",lambda e:errors.append(str(e)[:260]))
    def route(h):
        req=h.request;u=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if u.path=="/" else (app.parent/u.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return h.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            head={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return h.fulfill(status=204,headers=head)
            calls.append(req.post_data_json)
            write(folder/f'{len(calls)}-fake-request.json',calls[-1])
            if len(calls)<=max_calls:
                return h.fulfill(status=200,headers=head,content_type="text/event-stream",body=stream(first if len(calls)==1 else ACK))
            blocked.append("unexpected synthetic model request")
        else: blocked.append(req.method+" "+str(u.hostname))
        return h.abort()
    context.route("**/*",route)
    feed=page.locator(".feed:visible").first
    group=feed.locator(".assistant-group").filter(has_text=START).last
    composer=page.locator(".composer textarea")
    def tap(el):
        el.scroll_into_view_if_needed()
        (el.tap if touch else el.click)()
    def ready():
        expect(page.locator('.stop-btn:visible,.send-btn[aria-busy=true]')).to_have_count(0,timeout=13000)
    def seed_value(loc,value):
        loc.fill(value);expect(loc).to_have_value(value)
    def layer():
        return page.get_by_role("dialog",name=MODAL,exact=True)
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
        expect(page.locator("#zz-boot-loading")).to_have_count(0,timeout=12000)
        composer.fill(PROMPT);tap(page.locator(".send-btn:visible"))
        expect(group.get_by_text(FINISH,exact=True)).to_be_attached(timeout=12000)
        ready()
        if case=="disclosure":
            summary=group.locator("summary").filter(has_text=DISC)
            detail=group.get_by_placeholder(NOTE_NAME,exact=True)
            expect(detail).not_to_be_visible()
            tap(summary);seed_value(detail,DISCARD)
            tap(summary);expect(detail).not_to_be_visible()
            tap(summary);expect(detail).to_have_value(DISCARD)
            tap(summary);expect(detail).not_to_be_visible()
            seed_value(group.get_by_placeholder(PUBLIC_NAME,exact=True),PUBLIC)
        elif case in ("popup","overlay"):
            dialog=layer();expect(dialog).to_be_visible()
            assert dialog.evaluate("d=>d.open&&d.matches(':modal')"),"not actual native modal"
            seed_value(dialog.get_by_placeholder(NOTE_NAME,exact=True),DISCARD)
            if case=="overlay":
                page.keyboard.press("Escape")
            else:tap(dialog.get_by_role("button",name="关闭",exact=True))
            expect(dialog).not_to_be_visible()
            expect(group.get_by_placeholder(NOTE_NAME,exact=True)).not_to_be_visible()
            seed_value(group.get_by_placeholder(PUBLIC_NAME,exact=True),PUBLIC)
        elif case=="levels":
            older=group.get_by_placeholder(NOTE_NAME,exact=True)
            latest=group.get_by_placeholder(PUBLIC_NAME,exact=True)
            alpha=group.get_by_role("button",name=SIDE_A,exact=True)
            beta=group.get_by_role("button",name=SIDE_B,exact=True)
            seed_value(older,DISCARD);tap(beta);expect(older).not_to_be_visible();seed_value(latest,PUBLIC)
            tap(alpha);expect(older).to_have_value(DISCARD)
            tap(beta);expect(latest).to_have_value(PUBLIC);expect(older).not_to_be_visible()
        elif case=="shared":
            oldCommon=group.get_by_placeholder("近页编号",exact=True);newCommon=group.get_by_placeholder("远页编号",exact=True)
            oldRoom=group.get_by_placeholder("近页记录",exact=True);newRoom=group.get_by_placeholder("远页记录",exact=True)
            latest=group.get_by_placeholder(PUBLIC_NAME,exact=True)
            alpha=group.get_by_role("button",name=SIDE_A,exact=True);beta=group.get_by_role("button",name=SIDE_B,exact=True)
            seed_value(oldCommon,COMMON);seed_value(oldRoom,LOCAL_OLD)
            tap(beta);expect(newCommon).to_have_value(COMMON);seed_value(newRoom,LOCAL_NOW);seed_value(latest,PUBLIC)
            tap(alpha);expect(oldRoom).to_have_value(LOCAL_OLD);expect(oldCommon).to_have_value(COMMON)
            tap(beta);expect(newRoom).to_have_value(LOCAL_NOW);expect(newCommon).to_have_value(COMMON)
            expect(group.get_by_text("褪色记录",exact=True)).to_be_attached()
            expect(group.get_by_text("木印",exact=True)).to_be_attached()
            if touch:
                fr=feed.bounding_box();assert fr
                cdp=context.new_cdp_session(page)
                def stroke(x,y,dx,dy):
                    def send(k,i):
                        cdp.send("Input.dispatchTouchEvent",{"type":k,"touchPoints":[] if i is None else [{"id":1,"x":x+dx*i/14,"y":y+dy*i/14}]})
                    send("touchStart",0)
                    for i in range(1,15):
                        send("touchMove",i);page.wait_for_timeout(22)
                    send("touchEnd",None);page.wait_for_timeout(500)
                scroll=lambda:feed.evaluate("el=>el.scrollTop")
                before=scroll();stroke(13,270,0,240);earlier=scroll()
                assert earlier<before-30,"finger did not move back into previously read text"
                stroke(13,550,0,-250);later=scroll()
                assert later>earlier+30,"finger did not move forward through long prose"
                row["manualReadingScroll"]=[before,earlier,later]
                alpha.scroll_into_view_if_needed()
                f=alpha.bounding_box();assert f
                stroke(f["x"]+15,f["y"]+f["height"]/2,95,0)
                expect(beta).to_have_attribute("aria-pressed","true")
                row["horizontalGestureDidNotSwitch"]=True
            expect(latest).to_have_value(PUBLIC);expect(oldRoom).not_to_be_visible();expect(oldCommon).not_to_be_visible()
        elif case=="modal-current":
            under=group.get_by_placeholder(NOTE_NAME,exact=True)
            seed_value(under,DISCARD)
            tap(group.get_by_role("button",name=OPEN,exact=True))
            dialog=layer();expect(dialog).to_be_visible()
            assert dialog.evaluate("d=>d.open&&d.matches(':modal')"),"not actual native modal"
            # Underlying DOM may still exist, but cannot take focus, and the
            # true center hit is owned by the topmost modal.
            block=under.evaluate("""e=>{
              const b=e.getBoundingClientRect(); e.focus();
              const x=b.x+b.width/2,y=b.y+b.height/2, z=document.elementFromPoint(x,y);
              return {focusDenied:document.activeElement!==e, hitByOther:z!==e&&!e.contains(z),
                actual:z?.closest('dialog')?.getAttribute('aria-label')??null};
            }""")
            row["underlyingInputAtConfirm"]=block
            assert block["focusDenied"] and block["hitByOther"],"native top-layer did not shield already-entered background field"
            seed_value(dialog.get_by_placeholder(PUBLIC_NAME,exact=True),PUBLIC)
        assert len(calls)==1 and not blocked and not errors,"local actions sent a request or raised an exception"
        authorize=layer().get_by_role("button",name=OK,exact=True) if case=="modal-current" else group.get_by_role("button",name=SEND,exact=True)
        authorize.scroll_into_view_if_needed();page.screenshot(path=str(folder/"confirm-visible.png"))
        max_calls=2
        pointer=authorize.bounding_box()
        assert pointer and pointer["width"]>0,"no active confirmation"
        x,y=pointer["x"]+pointer["width"]/2,pointer["y"]+pointer["height"]/2
        hit=lambda:page.touchscreen.tap(x,y) if touch else page.mouse.click(x,y)
        hit();hit()
        expect(feed.get_by_text(ACK,exact=True)).to_have_count(1,timeout=11000)
        ready()
        value=json.loads(calls[-1]["messages"][-1]["content"])["玩家输入"]
        put=json.dumps(calls[-1],ensure_ascii=False)
        row.update(playerInput=value,excludedAtConfirm={k:k not in put for k in (DISCARD,LOCAL_OLD,LOCAL_NOW)})
        assert len(calls)==2 and not errors and not blocked,"two deliberate rapid taps handed off more than once"
        # Historical continuation is a separate outgoing request, not merely
        # checking the forged output from the current action.
        if case=="modal-current" and layer().is_visible():
            tap(layer().get_by_role("button",name="关闭",exact=True))
            expect(layer()).not_to_be_visible()
        max_calls=3
        composer.fill(NEXT);tap(page.locator(".send-btn:visible"))
        expect(feed.get_by_text(ACK,exact=True)).to_have_count(2,timeout=10000)
        after=json.dumps(calls[-1],ensure_ascii=False)
        row["excludedFromNextHistory"]={k:k not in after for k in (DISCARD,LOCAL_OLD,LOCAL_NOW)}
        assert len(calls)==3 and not blocked and not errors,"unexpected or non-local network/console"
        expected={f"新纸条：{PUBLIC}"}
        if case=="shared":expected.add(f"{COMMON_NAME}：{COMMON}")
        lines=value.splitlines()
        assert lines and lines[0]==ACT and len(lines)==1+len(expected) and set(lines[1:])==expected,repr(value)
        assert all(row["excludedAtConfirm"].values()) and all(row["excludedFromNextHistory"].values()),"inactive note appeared in serialized request or later model history"
        row["status"]="offline passed"
    except Exception as e:
        row["failure"]=str(e)[:800]
        if not page.is_closed():page.screenshot(path=str(folder/"failure.png"))
    finally:
        row["mockPOSTs"]=len(calls)
        write(folder/"result.json",row)
        context.close()
    print(case,width,row["status"],row.get("failure",""),flush=True)
    return row

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--app",type=Path,required=True); p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,action="append",choices=(320,390,1440))
    p.add_argument("--case",action="append",choices=RESULTS)
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700)
    report=dict(rows=[],offlineOnly=True,appSha256=sha(app.read_bytes()),scriptSha256=sha(Path(__file__).read_bytes()))
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ["CHROMIUM_BIN"],args=["--no-sandbox","--disable-background-networking"])
        report["chromium"]=b.version
        try:
            for w in dict.fromkeys(a.width or (390,1440)):
                for c in dict.fromkeys(a.case or RESULTS):
                    report["rows"].append(run(b,app,out,w,c))
                    write(out/"report.json",report)
        finally:b.close()
    raise SystemExit(any(x["status"]!="offline passed" for x in report["rows"]))
