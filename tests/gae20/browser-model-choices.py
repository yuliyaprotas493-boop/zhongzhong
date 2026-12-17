"""Offline model-frame reenactment of conditional data and one transaction. No live calls."""
import argparse,json,mimetypes,os,runpy,hashlib
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect

ROOT = Path(__file__).resolve().parents[2]
QA = runpy.run_path(str(ROOT/"tests/gae20/browser-actions.py"))
MOCK = runpy.run_path(str(ROOT/"tests/gae20/browser-stream-actions.py"))['MOCK']
BASE, POST, write, check, digest = [QA[k] for k in ("BASE","POST","write","check","digest")]
QUESTION = "海边的留声馆要闭馆了，记得把这些旧唱片妥善放好。一箱六张，不满三箱我还不想开车。寄展和封存都先让我试，只有我确定的那条路才办。"
WAIT = "先等着，仓房的钥匙还没有送到。"
ACK = "送货人终于把封条抚平，在底下压了一枝没结霜的芦苇。"
PROMPT2 = "先别动这份清单。我看看搬运工还有多久回来。"
TITLE = "给留声馆的唱片"
MODE = "去向"
BOX = "箱量"
LOAN, STORE = "寄去巡展","留库封存"
FIELD = {LOAN:"展厅名",STORE:"柜位"}
PRIVATE = {LOAN:"纸鸢阁只写本地",STORE:"西廊丙五"}
ACT = {LOAN:"寄展装车",STORE:"登记封存"}
LABEL={LOAN:"按此寄展",STORE:"按此封存"}
MARK={LOAN:"巡展条",STORE:"封存条"}
FENCE=chr(96)*3
def lit(value):return {"literal":value}
def ref(key):return {"ref":key}
def op(name,*a):return {"op":name,"args":list(a)}
def bind(prop,key):return {prop:{"state":key}}
def expr(prop,x):return {prop:{"expression":x}}
def fixture():
    count=op("multiply", ref(BOX),lit(6))
    route=lambda m:op("eq",ref(MODE),lit(m))
    minimum = op("lt",ref(BOX),lit(3))
    def branch(m):
        k=FIELD[m]
        return dict(type="Column",id="loan" if m==LOAN else "stow",when=route(m),children=[
          dict(type="Input",id="loan-name" if m==LOAN else "stow-name", props=dict(name=k,label=k,placeholder=k),bind=bind("value",k)),
          dict(type="Button",id="loan-go" if m==LOAN else "stow-go",
               props=dict(label=LABEL[m],variant="primary",action=dict(type="submitIntent",value=ACT[m],set={"key":"回执","value":MARK[m]})),
               bind=expr("disabled",op("or",minimum,op("eq",ref(k),lit("")))))])
    nodes=[dict(type="Title",props=dict(text=TITLE)),
        dict(type="Segmented",id="route",props=dict(name=MODE,label=MODE,options=[dict(value=x,label=x) for x in (LOAN,STORE)]),bind=bind("value",MODE)),
        dict(type="Slider",id="crates",props=dict(name=BOX,label="试装箱数",min=0,max=8,step=1,unit="箱"),bind=bind("value",BOX)),
        dict(type="Metric",id="records",props=dict(label="可装唱片",unit="张"),bind=expr("value",count)),
        dict(type="Caption",when=minimum,props=dict(text="装满三箱再发。")),
        dict(type="DataGrid",id="table",props=dict(columns=["登记","唱片","够发车"],rows=[dict(登记="正在试装",唱片=count,够发车=op("gte",ref(BOX),lit(3)))])),
        dict(type="FChart",id="relation",props=dict(kind="mirror",palette="mineral",label="试装和发车门槛",unit="张",labels=["目前","门槛"],data=[
             dict(label="装车",values=[count,18]),dict(label="发车线",values=[18,18])])),
        *map(branch,(LOAN,STORE))]
    spec = dict(schema="wanshi-composition",version=1,state={MODE:"", BOX:0, FIELD[LOAN]:"",FIELD[STORE]:"","回执":"","内网签":"库门密签不可传"},
                root=dict(type="Column",id="watershelf",children=nodes))
    return "窗玻璃已经有一层盐雾，售票员把绳子绕过手掌。\n"+FENCE+"wanshi-ui\n"+json.dumps(spec,ensure_ascii=False)+"\n"+FENCE+"\n桌上的两把剪刀都没合上。"


def run(browser, app, out, width, mode, flow, record=False):
    h=794 if width==320 else 844 if width==390 else 900
    dir=out/f"{flow}-{'loan' if mode==LOAN else 'stow'}-{width}"
    dir.mkdir(mode=0o700)
    touch=width<500
    video=dict(record_video_dir=str(dir),record_video_size=dict(width=width,height=h)) if record else {}
    ctx=browser.new_context(viewport=dict(width=width,height=h),is_mobile=touch,has_touch=touch,service_workers="block",**video)
    page=ctx.new_page()
    page.set_default_timeout(6000)
    # Set only disposable synthetic storage; never load personal or deployed archives.
    pref=dict(activeId="fixture",items=[dict(id="fixture",name="验收",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)])
    state=dict(genre="entertainment",phase="life",step=1,character={"姓名":"沈沙"},
                 stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),
                 messages=[dict(role="assistant",content="旧留声馆已经没有人售票了。",protocol=2,wireFraming=2)],
                 decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,
                 ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId="one",slots=[dict(id="one",name="海边的记忆",savedAt="2026-12-15T00:00:00Z",state=state)])
    data={"wanshi.saves.v1":json.dumps(saves,ensure_ascii=False),"wanshi.apis.v1":json.dumps(pref)}
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';for(const [k,v] of Object.entries("+json.dumps(data,ensure_ascii=False)+"))localStorage.setItem(k,v)}")
    page.add_init_script(MOCK.replace("ENDPOINT",json.dumps(POST)))
    reply=fixture()
    calls=[]
    report=dict(width=width,mode=mode,flow=flow,status="failed",errors=[],blocked=[],steps=[],defects=[],fixtureSha256=digest(reply.encode()))
    limit=1
    page.on("pageerror",lambda e:report['errors'].append(str(e)[:300]))
    def route(rt):
        req=rt.request
        url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            h={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*","access-control-expose-headers":"x-held"}
            if req.method=="OPTIONS":
                return rt.fulfill(status=204,headers=h)
            calls.append(req.post_data_json)
            write(dir/f"mock-call-{len(calls)}.json",calls[-1])
            if len(calls)<=limit:
                if len(calls)==2:
                    return rt.fulfill(status=200,headers={**h,"x-held":"1"},content_type="text/event-stream",body=": held\n\n")
                return rt.fulfill(status=200,headers=h,content_type="text/event-stream",body=QA["stream"](reply))
        report["blocked"].append(req.method+" "+str(url.hostname))
        return rt.abort()
    ctx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    panel=feed.locator(".story-composition").first
    track=panel.get_by_role("slider",name="试装箱数")
    stop=page.locator(".stop-btn:visible")
    composer=page.locator(".composer textarea")
    send=page.locator(".send-btn:visible")
    group=feed.locator(".assistant-group").last
    def tap(loc):
        loc.scroll_into_view_if_needed()
        (loc.tap if touch else loc.click)()
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def send_once(text, idx):
        nonlocal limit
        limit=idx
        composer.fill(text)
        page.wait_for_timeout(430 if idx>1 else 1300)
        tap(send)
        if idx==2:
            page.wait_for_function("typeof window.releaseChunk==='function'")
        else:
            group.get_by_text("桌上的两把剪刀都没合上。").wait_for()
            stop.wait_for(state="hidden")
        check(len(calls)==idx,"incorrect POST count from composer")
        check(calls[-1]["messages"][-1]["role"]=="user" and text in calls[-1]["messages"][-1]["content"],"incorrect input")
    def select(m):
        candidate=panel.get_by_role("radio",name=m)
        if candidate.count():candidate=candidate.locator("xpath=..")
        else:candidate=panel.get_by_role("button",name=m,exact=True)
        tap(candidate)
        expect(panel.get_by_placeholder(FIELD[m])).to_be_visible()
    def number(n):
        track.press("Home")
        for _ in range(n):track.press("ArrowRight")
    def current(m,n,note,stage, expected_posts=1,require_active=True):
        page.wait_for_timeout(255)
        observe=panel.evaluate("""p=>{
          const track=p.querySelector('input[type=range]'),btns=[...p.querySelectorAll('button[data-submit]')];
          return {range:track?.value, fill:track?.style.getPropertyValue('--range-fill'),disabled:track?.disabled, selectorDisabled:[...p.querySelectorAll("input[type=radio]")].every(e=>e.disabled), aria:track?.getAttribute('aria-valuetext'),
           output:p.querySelector('.g-slider output')?.textContent,metric:p.querySelector('.g-metric-value')?.textContent?.trim(),
           table:[...p.querySelectorAll('tbody tr')].flatMap(e=>[...e.cells]).map(e=>e.innerText), modes:[...p.querySelectorAll('button,[type=radio]')].map(e=>[e.textContent,e.value,e.checked,e.getAttribute('aria-checked'),e.getAttribute('aria-pressed'),e.closest('label')?.textContent]),
           chart:[...p.querySelectorAll('.g-fchart-details li')].map(e=>e.textContent),
           bars:[...p.querySelectorAll('.g-fchart-bar')].map(e=>Number(e.getAttribute('width'))),
           fields:[...p.querySelectorAll('input[type=text]')].map(e=>[e.name||e.placeholder,e.value]),
           sections:btns.map(e=>[e.getAttribute('aria-label')||e.textContent.trim(),e.disabled,e.closest('[inert]')!==null]),html:p.innerHTML,
           active:p.closest('[inert]')===null,scroll:p.closest('.feed')?.scrollTop,
           overflow:document.documentElement.scrollWidth>innerWidth};
        }""")
        html=observe.pop("html")
        write(dir/(stage+".html"),html)
        observe.update(stage=stage,posts=len(calls));report["steps"].append(observe)
        check(all(k not in html for k in ("wanshi-ui",'库门密签不可传',PRIVATE[STORE if m==LOAN else LOAN])),"hidden/private text in DOM")
        check(observe["range"]==str(n) and observe["fill"]==f"{12.5*n:g}%" and observe["aria"] in (None,f"{n}箱") and observe["output"]==f"{n}箱","visible units/right hand/native slider disagree")
        if observe["aria"] is None and "native slider aria-valuetext missing" not in report["defects"]:
            report["defects"].append("native slider aria-valuetext missing")
        total=n*6
        wire=[f"装车：{total}, 18张","发车线：18, 18张"]
        check(observe["metric"]==str(total) and observe["table"]==["正在试装",str(total),"是" if n>=3 else "否"] and observe["chart"]==wire,"chart, same-source metric and data table disagree")
        bars=observe["bars"]
        check(len(bars)==4 and all(abs(w-34*v/max(total,18))<.1 for w,v in zip(bars,(total,18,18,18))), "chart rendered geometry misreads shared state")
        check(observe["fields"]==([[FIELD[m],note]] if m else []),"hidden field remained in DOM or selected field lost")
        if require_active:
            check(observe["sections"]==([[LABEL[m],n<3 or not note,False]] if m else []),"submission disabled/visible differs from real gate")
            check(observe["active"] and not observe["selectorDisabled"],"retained draft not active")
        elif m:
            check(len(observe["sections"])==1 and observe["sections"][0][0]==LABEL[m] and (not observe["active"] or observe["disabled"] or observe["selectorDisabled"]),"old submission restored its permission")
        check(not observe["overflow"],"horizontal page overflow")
        check(len(calls)==expected_posts,"local editing triggered a model request")
    def gesture(loc, path):
        if not touch:
            x,y=path[0]
            page.mouse.move(x,y);page.mouse.down()
            for x,y in path[1:]:page.mouse.move(x,y,steps=7)
            page.mouse.up()
            return
        device=ctx.new_cdp_session(page)
        for i,(x,y) in enumerate(path):
            device.send("Input.dispatchTouchEvent",dict(type="touchMove" if i else "touchStart",touchPoints=[dict(x=x,y=y,id=1)]))
            page.wait_for_timeout(28)
        device.send("Input.dispatchTouchEvent",dict(type="touchEnd",touchPoints=[]))
        device.detach()
    def midpoint(loc):
        # Both widths use touch simulation where a mobile app sees it.
        loc.evaluate("e=>e.scrollIntoView({block:'center'})")
        page.wait_for_timeout(160)
        box=loc.bounding_box()
        check(box,"could not measure native element")
        return (box,box["x"]+box["width"]/2,box["y"]+box["height"]/2)
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        enter()
        send_once(QUESTION,1)
        p="\n".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check(all(k in p for k in ("when","FChart","disabled")) and all(k not in p for k in (QUESTION,FIELD[LOAN],FIELD[STORE],TITLE)),"capability directory missing or hard-coded fixture leaked")
        track.wait_for()
        current(None,0,"","initial")
        select(LOAN)
        current(LOAN,0,"","loan-empty")
        tap(panel.get_by_placeholder(FIELD[LOAN]))
        panel.get_by_placeholder(FIELD[LOAN]).fill(PRIVATE[LOAN])
        panel.get_by_placeholder(FIELD[LOAN]).blur()
        number(2)
        current(LOAN,2,PRIVATE[LOAN],"under-threshold")
        disabled=panel.get_by_role("button",name=LABEL[LOAN])
        expect(disabled).to_be_disabled()
        _,bx,by=midpoint(disabled)
        (page.touchscreen.tap if touch else page.mouse.click)(bx,by)
        page.wait_for_timeout(260)
        check(len(calls)==1,"clicking a genuinely disabled button submitted")
        track_box,cx,cy=midpoint(track)
        if touch:
            y=int(cy);x=int(cx)
            a=feed.evaluate("e=>e.scrollTop")
            gesture(track,[(x,y),(x,y-13),(x,y-37),(x,y-72),(x,y-123)])
            page.wait_for_timeout(360)
            b=feed.evaluate("e=>e.scrollTop")
            scroll_val=track.input_value()
            report["verticalGesture"]={"before":a,"after":b,"rangeAfter":scroll_val}
            if scroll_val!="2" or b<=a+8:
                report["defects"].append("vertical reading gesture on slider changed the draft or didn't scroll")
            number(2)
        box,cx,cy=midpoint(track)
        origin=box["x"]+10
        span=box["width"]-20
        gesture(track,[(round(origin+span*k/8),round(cy)) for k in (2,2.5,3.3,4.2,5)])
        page.wait_for_timeout(150)
        moved=track.input_value()
        report["horizontalGesture"]={"range":moved}
        if moved!="5":
            report["defects"].append("horizontal slide didn't select 5")
            number(5)
        current(LOAN,5,PRIVATE[LOAN],"horizontal-5")
        midpoint(track)
        page.screenshot(path=str(dir/"loan-draft.png"))
        select(STORE)
        current(STORE,5,"","switch-and-empty")
        memo=panel.get_by_placeholder(FIELD[STORE])
        memo.fill(PRIVATE[STORE]);memo.blur()
        current(STORE,5,PRIVATE[STORE],"stow-ready")
        if mode==LOAN:
            select(LOAN);current(LOAN,5,PRIVATE[LOAN],"switch-back")
        if record:
            midpoint(track)
            page.screenshot(path=str(dir/"trial-ready.png"))
        local_data=lambda: page.evaluate("""()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('wanshi.genui.v2.block:')).map(k=>[k,JSON.parse(localStorage.getItem(k))]))""")
        write(dir/"draft-before.json",local_data())
        page.reload(wait_until="domcontentloaded")
        enter();track.wait_for()
        current(mode,5,PRIVATE[mode],"ordinary-refresh",1)
        if flow=="stop":
            send_once(PROMPT2,2)
            check(page.evaluate("v=>window.releaseChunk([v,false])",WAIT),"fixture failed to hold")
            group.get_by_text(WAIT).wait_for()
            tap(stop)
            stop.wait_for(state="hidden")
            check(not page.evaluate("()=>window.releaseChunk(['不应写入',true])"),"request did not cancel")
            page.wait_for_timeout(420)
            write(dir/"draft-after-stop.json",local_data())
            page.reload(wait_until="domcontentloaded")
            enter();track.wait_for()
            group.get_by_text(WAIT).wait_for()
            write(dir/"draft-after-stop-reload.json",local_data())
            midpoint(track)
            page.screenshot(path=str(dir/"stopped-read-only.png"))
            current(mode,5,PRIVATE[mode],"restored-after-stop",2,require_active=False)
            check(all(PRIVATE[x] not in json.dumps(calls,ensure_ascii=False) for x in PRIVATE),"unconfirmed values sent with later text")
            submit=panel.get_by_role("button",name=LABEL[mode])
            if submit.count():
                _,x,y=midpoint(submit)
                (page.touchscreen.tap if touch else page.mouse.click)(x,y)
                page.wait_for_timeout(250)
            check(len(calls)==2,"old action could send after refresh")
            check(not report["errors"] and not report["blocked"],"browser or network errors")
            report["status"]="offline passed" if not report["defects"] else "gesture defects"
            print(dir.name,report["status"],report["defects"],flush=True)
            return report
        limit=2
        submit=panel.get_by_role("button",name=LABEL[mode])
        _,x,y=midpoint(submit)
        hit=(page.touchscreen.tap if touch else page.mouse.click)
        hit(x,y);hit(x,y)
        page.wait_for_function("typeof window.releaseChunk==='function'")
        check(len(calls)==2,"double tap did not create exactly one submission")
        decision=json.loads(calls[-1]["messages"][-1]["content"])["玩家输入"]
        report["decision"]=decision
        got=decision.splitlines()
        check(got and got[0]==ACT[mode] and set(got[1:])=={f"{FIELD[mode]}：{PRIVATE[mode]}",f"{BOX}：5",f"{MODE}：{mode}",f"回执：{MARK[mode]}"},f"unexpected authoritative fields: {got}")
        check(page.evaluate("v=>window.releaseChunk([v,true])",ACK),"fixture failed to finish")
        group.get_by_text(ACK).wait_for()
        stop.wait_for(state="hidden")
        check(len(calls)==2,"second send after acknowledgement")
        check(all(PRIVATE[x] not in json.dumps(calls[:-1],ensure_ascii=False) for x in PRIVATE),"hidden draft leaked before confirm")
        check(PRIVATE[LOAN if mode==STORE else STORE] not in json.dumps(calls[-1],ensure_ascii=False),"hidden branch draft leaked in request or history")
        check(not report["errors"] and not report["blocked"],"browser or network errors")
        report["wire"]="passed"
        report["status"]="offline passed" if not report["defects"] else "gesture defects"
    except Exception as exc:
        report["failure"]=str(exc)[:520]
        if not page.is_closed():
            write(dir/"last-visible.txt",page.locator("body").inner_text()[-2000:])
            page.screenshot(path=str(dir/"failure.png"))
    finally:
        report["mockPOSTs"]=len(calls)
        write(dir/"result.json",report)
        page.wait_for_timeout(580)
        ctx.close()
    print(dir.name,report["status"],report.get("failure",report["defects"]),flush=True)
    return report

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append");p.add_argument("--route",choices=("loan","stow"),action="append")
    p.add_argument("--record",action="store_true");p.add_argument("--flow",choices=("stop","confirm"),action="append");a=p.parse_args()
    app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,exist_ok=False,mode=0o700)
    s={"offlineOnly":True,"actualModels":False,"appSha256":digest(app.read_bytes()),"scriptSha256":digest(Path(__file__).read_bytes()),"assetFiles":{str(x.relative_to(app.parent)):digest(x.read_bytes()) for x in sorted((app.parent/"assets").glob("*")) if x.is_file()},"rows":[]}
    with sync_playwright() as pw:
      b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        s["chromium"]=b.version
        for width in dict.fromkeys(a.width or (320,390,1440)):
          for mode in dict.fromkeys(a.route or ("stow","loan")):
            for flow in dict.fromkeys(a.flow or ("confirm","stop")):
                s["rows"].append(run(b,app,out,width,LOAN if mode=="loan" else STORE,flow,a.record))
                write(out/"report.json",s)
      finally:b.close()
    raise SystemExit(int(any(r["status"]!="offline passed" for r in s["rows"])))
if __name__=="__main__":main()

