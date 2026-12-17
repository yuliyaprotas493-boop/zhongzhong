"""Run against an unmodified production dist; all model traffic is local SSE replay."""
import argparse, json, mimetypes, os, runpy
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

HERE = Path(__file__).resolve().parent
Q = runpy.run_path(str(HERE / "browser-network-actions.py"))
PRIVACY = runpy.run_path(str(HERE / "browser-switch-privacy.py"))
BASE, POST, SEED, SSE, WRITE = (Q[k] for k in ("BASE", "POST", "seed", "synthetic_stream", "write"))
LAB = ("南窗拓印", "湿片拓印", "北窗拓印")
HEAD = "修复室还没开灯，旧船图上的盐霜却先亮起来。"
TAIL = "我把编号抄在一张不相干的信封背面。"
PROMPT = "我想从三个分开放置的拓印中辨认出同一个印记，不急着写结论。"
FIELD = "本页观察"

def sha(path):
    return sha256(path.read_bytes()).hexdigest()

def fingerprint(app):
    rows = [(p.relative_to(app.parent).as_posix(), sha(p)) for p in sorted(app.parent.rglob("*")) if p.is_file()]
    return dict(appSha256=sha(app), files=len(rows),
      treeSha256=sha256("".join(f"{d}  {p}\n" for p,d in rows).encode()).hexdigest())

def panel(i):
    return dict(type="Column", children=[
      Q["text"](f"{LAB[i]}的纸边有一点发脆，拂过去的时候，旧船的轮廓仍能从纤维下辨出来。"
                "水印比船影深，像一条没有回头的河，将左下角的两个小印记隔在了不同的岸。"),
      dict(type="Input", id=f"note-{i}", props=dict(name=f"试记{i}", label=FIELD, placeholder=FIELD),
           bind=dict(value=dict(state=f"试记{i}"))),
      dict(type="Scene", id=f"stamp-{i}", props=dict(label="纸纹平面", presentation="explore", framing="canvas", lens=True,
           objects=["rect,0,0,100,80,#315c62", "circle,35,36,15,#a48146", "line,12,56,87,22,#cbd7b9,w=.8"])),
      dict(type="Table", props=dict(caption="纸纹编号", columns=[dict(key=f"k{k}", label=f"印记来源第{k + 1}列") for k in range(7)],
           rows=[{f"k{k}": f"修复档案标记{k + 1}甲" for k in range(7)}])),
      Q["text"]("夹板底下另有一处印着旧电话号码。翻页不会寄出信，也不会替我做记录。"),
    ])

def fixture(bound):
    switch = dict(type="Switcher", id="folio", props=dict(labels=list(LAB), index=1), children=[panel(i) for i in range(3)])
    if bound:
        switch["bind"] = dict(index=dict(state="拓印页"))
    doc = dict(schema="wanshi-composition", version=1,
      state={"拓印页":1, **{f"试记{i}":"" for i in range(3)}},
      root=dict(type="Column", children=[switch]))
    return "\n".join([HEAD, "~~~wanshi-ui", json.dumps(doc,ensure_ascii=False), "~~~", TAIL]).replace("~~~",chr(96)*3)

def run(browser, app, out, width, bound, slow_expected):
    touch = width < 500
    height = 760 if width == 320 else 844 if touch else 900
    folder = out / (("bound" if bound else "local") + "-" + str(width))
    folder.mkdir(mode=0o700)
    ctx = browser.new_context(viewport=dict(width=width,height=height), is_mobile=touch, has_touch=touch, service_workers="block")
    page = ctx.new_page()
    cdp = ctx.new_cdp_session(page)
    page.set_default_timeout(6700)
    SEED(page)
    errors, blocked, calls, observations = [], [], [], []
    reply = fixture(bound)
    row = dict(width=width,height=height,bound=bound,status="failed",blocked=blocked,errors=errors,
        observations=observations,touchTraces=[],fixtureSha256=sha256(reply.encode()).hexdigest())
    page.on("pageerror", lambda exc: errors.append(str(exc)[:230]))
    def local(route):
        req = route.request
        url = urlsplit(req.url)
        if req.url.startswith(BASE + "/"):
            path = app if url.path == "/" else (app.parent / url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return route.fulfill(path=str(path), content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url == POST and req.method in ("OPTIONS", "POST"):
            headers = {"access-control-allow-origin":"*", "access-control-allow-methods":"POST, OPTIONS", "access-control-allow-headers":"*"}
            if req.method == "OPTIONS":
                return route.fulfill(status=204, headers=headers)
            calls.append(req.post_data_json)
            if len(calls) == 1:
                WRITE(folder/"initial-request.json", calls[0])
                return route.fulfill(status=200, headers=headers,content_type="text/event-stream",body=SSE(reply))
        blocked.append(req.method + " " + str(url.hostname))
        return route.abort()
    ctx.route("**/*", local)
    feed = page.locator(".feed:visible").first
    group = feed.locator(".assistant-group").filter(has_text=HEAD).last
    tabs = group.locator(".g-switch-tabs").first
    panel = group.locator(".g-switch-panel").first
    selected = tabs.locator(".g-switch-tab[aria-pressed=true]")
    def tab(i):
        return tabs.get_by_role("button", name=LAB[i], exact=True)
    def tap(loc):
        loc.scroll_into_view_if_needed()
        (loc.tap if touch else loc.click)()
    def centered(loc):
        loc.evaluate("e=>e.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'})")
        page.wait_for_timeout(125)
        box = loc.bounding_box()
        assert box and box["width"] > 0 and box["height"] > 0, box
        return box
    def record(tag,i,**extra):
        expect(selected).to_have_count(1)
        expect(selected).to_have_text(LAB[i])
        assert len(calls)==1 and not blocked and not errors, (len(calls),blocked,errors)
        observations.append(dict(check=tag,selected=LAB[i],**extra))
    def path(x0,y0,x1,y1,*,contacts=None,steps=8,pause=4,hold=0,mid_pause=0):
        reached=page.evaluate("""([x,y])=>{
          const chain=[];let n=document.elementFromPoint(x,y);
          const target=n?.className?.baseVal??n?.className??null;
          for(;n;n=n.parentElement)if(n.scrollWidth>n.clientWidth+1)
             chain.push([n.className?.baseVal??n.className,getComputedStyle(n).overflowX,n.clientWidth,n.scrollWidth]);
          return {target,chain};
        }""",[x0,y0])
        page.evaluate("window.__swipeProbe=[]")
        def emit(kind, points):
            cdp.send("Input.dispatchTouchEvent", dict(type=kind,touchPoints=points))
        p=lambda x,y,n=1: dict(x=round(x,2),y=round(y,2),id=n)
        emit("touchStart", [p(x0,y0)])
        if hold:
            page.wait_for_timeout(hold)
        for k in range(1,steps+1):
            f=k/steps
            pts=[p(x0+f*(x1-x0),y0+f*(y1-y0))]
            if contacts and k>=5:
                pts.append(p(*contacts,2))
                if k==5:
                    emit("touchStart",pts)
            emit("touchMove",pts)
            page.wait_for_timeout(pause)
            if mid_pause and k==4:
                page.wait_for_timeout(mid_pause)
        emit("touchEnd",[])
        page.wait_for_timeout(180)
        trace=page.evaluate("window.__swipeProbe")
        row["touchTraces"].append(dict(start=[round(x0,1),round(y0,1)],end=[round(x1,1),round(y1,1)],events=trace,**reached))
        assert trace and trace[0]["type"]=="touchstart" and trace[0]["trusted"], trace
    def tap_after_swipe(tag):
        old_end = row["touchTraces"][-1]["events"][-1]["stamp"]
        tabs.evaluate("""el=>{
          window.__tabProbe=[];
          const read=()=>el.querySelector('[aria-pressed=true]')?.innerText??null;
          window.__tabChanges=[read()];
          window.__tabWatch=new MutationObserver(()=>{
            const n=read(), a=window.__tabChanges;
            if(n!==a.at(-1))a.push(n);
          });
          window.__tabWatch.observe(el,{subtree:true,attributes:true,attributeFilter:['aria-pressed'],childList:true});
        }""")
        b = tab(1).bounding_box()
        assert b
        x,y=b["x"]+b["width"]/2,b["y"]+b["height"]/2
        assert page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.closest('.g-switch-tab')?.innerText",[x,y])==LAB[1]
        page.touchscreen.tap(x,y)
        try:
            expect(selected).to_have_text(LAB[1],timeout=1400)
            page.wait_for_timeout(360)
        finally:
            raw,changes=page.evaluate("()=>{window.__tabWatch.disconnect();return [window.__tabProbe,window.__tabChanges]}")
            row.setdefault("tabTraces",[]).append(dict(check=tag,priorTouchEnd=old_end,events=raw,selectionChanges=changes))
        starts=[e for e in raw if e["type"]=="touchstart" and e["trusted"]]
        ends=[e for e in raw if e["type"]=="touchend" and e["trusted"]]
        assert len(starts)==len(ends)==1, raw
        began=starts[0]["stamp"]-old_end
        assert 0<=began<=550, ("tap was not immediate",began)
        clicks=[e for e in raw if e["type"]=="click"]
        assert len(clicks)<=1 and all(e["trusted"] for e in clicks), raw
        assert changes==[LAB[2],LAB[1]], ("expected exactly one visible selection",changes)
        record(tag,1,delayAfterSwipe=round(began),trustedClicks=len(clicks))
    def coords(b):
        x,w,y,h=(b[k] for k in ("x","width","y","height"))
        y=max(96,min(height-150,y+h/2))
        left=max(26,x+.21*w); right=min(width-26,x+.79*w)
        assert right-left >= 70, (left,right)
        return left,right,y
    def paragraph():
        return panel.get_by_text("的纸边有一点发脆",exact=False).first
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():
            tap(page.locator(".resume"))
        feed.wait_for()
        expect(feed.locator(".g-switch-panel")).to_have_count(0)
        page.locator(".composer textarea").fill(PROMPT)
        tap(page.locator(".send-btn"))
        expect(group.get_by_text(TAIL, exact=True)).to_be_visible(timeout=15000)
        expect(page.locator(".stop-btn:visible,.send-btn[aria-busy=true]")).to_have_count(0)
        record("author-asks-for-switcher-only",1)
        if touch:
            page.evaluate("""()=>{
              for(const type of ['touchstart','touchmove','touchend','touchcancel'])
                document.addEventListener(type,e=>{
                  const a=window.__swipeProbe;
                  if(!a || a.length>20)return;
                  a.push({type,ms:a.length? Math.round(e.timeStamp-a[0].stamp):0,stamp:e.timeStamp,trusted:e.isTrusted,
                    target:e.target.className?.baseVal??e.target.className,
                    count:e.touches.length,
                    prevented:e.defaultPrevented,
                    panel:!!e.target.closest('.g-switch-panel')});
                },{capture:true,passive:true});
              for(const type of ['pointerdown','pointerup','pointercancel','touchstart','touchend','click'])
                document.addEventListener(type,e=>{
                  if(!window.__tabProbe || !e.target.closest('.g-switch-tab'))return;
                  const p={type,stamp:e.timeStamp,trusted:e.isTrusted,prevented:e.defaultPrevented};
                  window.__tabProbe.push(p);
                  queueMicrotask(()=>p.prevented=e.defaultPrevented);
                },{capture:true,passive:true});
            }""")
            tap(tab(1))
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y,steps=12,pause=11)
            durations=row["touchTraces"][-1]["events"]
            record("normal-tap-and-swipe",2,elapsed=durations[-1]["ms"])
            tap_after_swipe("real-tap-right-after-normal-swipe")
            p=paragraph();left,right,y=coords(centered(p))
            before=feed.evaluate("e=>e.scrollTop")
            path(right,y,left,y)
            feed_delta=feed.evaluate("e=>e.scrollTop")-before
            assert abs(feed_delta)<=2, ("unexpected scroll jump", feed_delta)
            record("touch-left-one",2,feedDelta=round(feed_delta,2))
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y)
            record("left-at-last-does-not-wrap",2)
            left,right,y=coords(centered(paragraph()))
            path(left,y,right,y)
            record("touch-right-one",1)
            page.screenshot(path=str(folder/"mobile-panel.png"))
            left,right,y=coords(centered(paragraph()))
            x=(left+right)/2
            m=feed.evaluate("e=>({top:e.scrollTop,remaining:e.scrollHeight-e.clientHeight-e.scrollTop})")
            to=y+130 if m["top"]>160 and y+130<height-90 else y-130
            path(x,y,x,to)
            actual=feed.evaluate("e=>e.scrollTop")-m["top"]
            assert abs(actual)>15, ("expected native vertical scrolling", m, actual)
            record("vertical-page-scroll-preserved",1,actualScrollDelta=round(actual,2))
            left,right,y=coords(centered(paragraph()))
            inside_panel="([x,y])=>!!document.elementFromPoint(x,y)?.closest('.g-switch-panel')"
            edge=next(((x,right) for x in (23,21,19,17,13,9,5) if page.evaluate(inside_panel,[x,y])),None)
            if edge is None:
                edge=next(((width-x,left) for x in (23,21,19,17,13,9,5) if page.evaluate(inside_panel,[width-x,y])),None)
            assert edge is not None, "fixture did not expose a live origin within the screen edge guard"
            path(edge[0],y,edge[1],y)
            record("screen-edge-does-not-switch",1,startX=edge[0],startInsidePanel=True)
            field=panel.get_by_role("textbox",name=FIELD,exact=True)
            field.fill("未提交")
            left,right,y=coords(centered(field))
            path(right,y,left,y)
            expect(field).to_have_value("未提交")
            record("field-gesture-does-not-switch",1)
            field.blur()
            svg=panel.locator("svg.g-scene-view")
            left,right,y=coords(centered(svg));path(right,y,left,y)
            record("scene-gesture-does-not-switch",1)
            rail=panel.locator(".g-table-scroll")
            left,right,y=coords(centered(rail))
            rail_before=rail.evaluate("e=>e.scrollLeft")
            path(right,y,left,y)
            rail_delta=rail.evaluate("e=>e.scrollLeft")-rail_before
            assert rail_delta>15, ("native table slide did not pan", rail_delta)
            record("table-gesture-does-not-switch",1,actualRailDelta=round(rail_delta,2))
            p=paragraph();left,right,y=coords(centered(p))
            p.evaluate("el=>{const r=document.createRange();r.selectNodeContents(el);getSelection().removeAllRanges();getSelection().addRange(r)}")
            assert page.evaluate("!getSelection().isCollapsed")
            path(right,y,left,y)
            record("selected-text-does-not-switch",1)
            page.evaluate("getSelection().removeAllRanges()")
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y,contacts=(right-18,y+28))
            record("two-contacts-do-not-switch",1)
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y,steps=12,pause=47)
            tr=row["touchTraces"][-1]["events"]
            assert tr[-1]["ms"]>550 and len(tr)>=10 and tr[-1]["type"]=="touchend", tr
            record("clear-horizontal-but-slow-and-continuous",slow_expected,elapsed=tr[-1]["ms"],moveCount=len(tr)-2)
            if slow_expected!=1:tap_after_swipe("real-tap-right-after-slow-swipe")
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y,hold=610)
            tr=row["touchTraces"][-1]["events"]
            assert tr[1]["ms"]>550, tr
            record("true-long-press-then-drag-is-ignored",1,firstMove=tr[1]["ms"])
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y,mid_pause=430)
            tr=row["touchTraces"][-1]["events"]
            longest=max(b["stamp"]-a["stamp"] for a,b in zip(tr,tr[1:]))
            assert longest>380, tr
            record("stalled-finger-does-not-commit",1,longestGap=round(longest))
            left,right,y=coords(centered(paragraph()))
            path(right,y,left,y)
            record("prep-label-drag-after-real-swipe",2)
            previous=row["touchTraces"][-1]["events"][-1]["stamp"]
            a,b=tab(1).bounding_box(),tab(0).bounding_box()
            assert a and b
            path(a["x"]+a["width"]/2,a["y"]+a["height"]/2,b["x"]+b["width"]/2,b["y"]+b["height"]/2)
            tr=row["touchTraces"][-1]["events"]
            began=tr[0]["stamp"]-previous
            assert 0<=began<=550, ("label drag was not immediate",began)
            record("immediate-label-drag-is-not-a-tap",2,delayAfterSwipe=round(began))
        else:
            tap(tab(0))
            expect(tab(0)).to_be_focused()
            record("click-first",0)
            for key,target in (("ArrowRight",1),("End",2),("ArrowRight",2),("ArrowLeft",1),("Home",0),("ArrowLeft",0),("End",2)):
                page.keyboard.press(key)
                expect(tab(target)).to_be_focused()
                record("key-"+key,target,focus=tab(target).inner_text())
            page.screenshot(path=str(folder/"keyboard-panel.png"))
        row["status"]="offline passed"
    except Exception as exc:
        row["failure"]=str(exc)[:600]
        page.screenshot(path=str(folder/"failure.png"))
    finally:
        row["mockPOSTs"]=len(calls)
        ctx.close()
        WRITE(folder/"result.json",row)
    return row

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("--app",type=Path,required=True)
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,action="append")
    p.add_argument("--privacy",action="store_true",help="also rerun current switch privacy regression on the same app")
    p.add_argument("--only",choices=("local","bound"))
    p.add_argument("--slow-expects",type=int,choices=[1,2],default=2,help="continuous-aware build expects next tab (2); pass 1 for old short-window baseline")
    a=p.parse_args()
    a.out.mkdir(mode=0o700)
    app=a.app.resolve()
    frozen=fingerprint(app)
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),
            args=["--no-sandbox","--disable-background-networking","--disable-component-update","--host-resolver-rules=MAP * ~NOTFOUND"])
        rows=[run(b,app,a.out,w,bound,a.slow_expects) for w in (a.width or [390,320,1440])
              for bound in ([a.only=="bound"] if a.only else [False,True])]
        old=[]
        if a.privacy:
            folder=a.out/"same-dist-privacy"
            folder.mkdir()
            old=[PRIVACY["run"](b,app,folder,w,bound,False) for w in (390,1440) for bound in (False,True)]
        assert fingerprint(app)==frozen, "build changed during test"
        WRITE(a.out/"report.json",dict(rows=rows,privacyRegression=old,chromium=b.version,
          offlineOnly=True,**frozen,scriptSha256=sha(Path(__file__))))
        b.close()
    print(json.dumps(dict(rows=rows,privacy=old),ensure_ascii=False))
    raise SystemExit(int(any(row["status"]!="offline passed" for row in rows+old)))
