"""One code-authored theatre scene, real input gestures through Chromium, offline mock model."""
import argparse,json,os,mimetypes,re,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="小剧场快开门了。有人把追光落在空席上。我想先在舞台示意图上挪挪灯位、拖拖时刻，排练结束再给值班的留一句。"
HEAD="舞台幕布没有拉齐，第一排有几块坐垫还立着。"
TAIL="值班人拿着钥匙，等我点头。"
ACK="台下熄灭了最后一盏台灯，幕布轻轻跳了一下。"
NOTE="第三排给迟到的人留一把椅子"
ACTION="确定排练方案"
BTN="定下排练"
X,Y,T,P,D="光心横移","光心下移","排秒","过场","偏距"
SX="灯位"
OBS="光心越过了台上的白标。"
FENCE=chr(96)*3
def lit(v):return {"literal":v}
def ref(k):return {"ref":k}
def op(k,*args):return {"op":k,"args":list(args)}
def panel(boundary=False):
    pct=op("multiply",ref(P),lit(100))
    signals=[T+"|$scene_time",P+"|$scene_progress",SX+"|x",D+"|spread"]
    scene=dict(type="Scene",id="light-stage",props=dict(label="追光试排",presentation="explore",framing="canvas",palette="mineral",
      params=[f"x=30:0:90:1:{X}",f"y=34:8:60:1:{Y}"],handles=["x|y|光心"],
      tracks=["clock=on","duration=4","step=0.5"],
      relations=["let spread=max(0;sub($x;10))"],signals=signals,
      objects=["rect,8,8,84,66,p0","line,10,70,$x,$y,p2","circle,$x,$y,3,p1","line,55,10,55,71,p2","circle,add(12;mul(76;$scene_progress)),65,3,p3"],
      readouts=["台口间距|$spread|格","排练时刻|$scene_time|秒"]))
    metric=lambda key,label,expr,unit: dict(type="Metric",id=key,props=dict(label=label,unit=unit),bind={"value":{"expression":expr}})
    grid=dict(type="DataGrid",id="meters",props=dict(caption="此刻的位置",columns=["项目","读数"],rows=[
              {"项目":"灯位","读数":ref(SX)},{"项目":"台口间距","读数":ref(D)},{"项目":"已经过","读数":ref(T)},{"项目":"排练进度","读数":pct}]))
    chart=dict(type="FChart",id="stage-compare",props=dict(kind="mirror",palette="mineral",label="灯位与台口的关系",labels=["位置","离边线"],unit="格",
      data=[dict(label="此刻",values=[ref(SX),ref(D)]),dict(label="原排",values=[30,20])]))
    nodes=[
      dict(type="Title",id="intro",props=dict(text="白标那一侧")),
      scene,
      metric("position","光标横位",ref(SX),"格"),
      metric("offset","离台口",ref(D),"格"),
      metric("elapsed","已经过",ref(T),"秒"),
      metric("progress","排练进度",pct,"%"),
      dict(type="Text",id="light-note",when=op("gte",ref(SX),lit(55)),props=dict(text=OBS)),
      grid,chart,
      dict(type="Input",id="memo",props=dict(name="便条",label="留给值班",placeholder="留给值班"),bind=dict(value={"state":"便条"})),
      dict(type="Button",id="approve",props=dict(label=BTN,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION))))]
    state={T:0,P:0,SX:0,D:0,"便条":"","行动":""}
    if boundary:
        # A second stage publishes to an explicitly declared local zero but cannot acquire its sibling room's
        # identical key or a key written by a genuine control even when that control defaults to zero.
        nodes.extend([
          dict(type="Column",id="other-stage",state={"侧幕位":0},children=[metric("root-side","外房观测",ref("侧幕位"),"格")]),
          dict(type="Column",id="back-stage",state={"侧幕位":0,"填写刻度":0,"私房编号":0},children=[
            dict(type="Scene",id="side-stage",props=dict(label="侧幕试位",presentation="explore",
              params=["h=17:0:90:1:侧幕后移"],signals=["侧幕位|h","填写刻度|h","便条|h","私房编号|h"],objects=["circle,$h,28,3,p1"])),
            metric("local-reading","内房观测",ref("侧幕位"),"格"),
            metric("owned-reading","手动刻度",ref("填写刻度"),"格"),
            metric("inactive-owner","封存值",ref("私房编号"),"格"),
            dict(type="Button",id="inactive-writer",when=lit(False),props=dict(label="藏在关着的门后",action=dict(type="updateLocalState",key="私房编号",value=1))),
            dict(type="Slider",id="owned-slider",props=dict(name="填写刻度",label="真正的玩家设定",min=0,max=10,step=1),
              bind=dict(value=dict(state="填写刻度"))),
          ]),
          dict(type="Text",id="read-end",props=dict(text="后门的红漆都磨得发白了。")),
          dict(type="Button",id="decoy",when=op("gt",ref(SX),lit(0)),props=dict(label="不应被观察量解锁的提交",action=dict(type="submitIntent",value="私试假行动"))),
        ])
    return dict(schema="wanshi-composition",version=1,state=state,root=dict(type="Column",id="circle-plan",children=nodes))

def fixture(boundary=False):
    return HEAD+"\n"+FENCE+"wanshi-ui\n"+json.dumps(panel(boundary),ensure_ascii=False)+"\n"+FENCE+"\n"+TAIL

def seed(page):
    # Use only this disposable tab's save. No real accounts or saved presets.
    pref=dict(activeId="fixture",items=[dict(id="fixture",name="验收",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)])
    state=dict(genre="entertainment",phase="life",step=1,character={"姓名":"林页"},
      stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),messages=[dict(role="assistant",content="演出开始前，观众席还空着。",protocol=2,wireFraming=2)],
      decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId="one",slots=[dict(id="one",name="剧场",savedAt="2026-12-15T00:00:00Z",state=state)])
    data={"wanshi.saves.v1":json.dumps(saves,ensure_ascii=False),"wanshi.apis.v1":json.dumps(pref)}
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")

def run(browser,app,out,width,baseline,boundary,polished):
    folder=out/f"projection-{width}"
    folder.mkdir(mode=0o700)
    touch=width<500
    h=790 if width==320 else 844 if touch else 900
    ctx=browser.new_context(viewport=dict(width=width,height=h),is_mobile=touch,has_touch=touch,service_workers="block",accept_downloads=False)
    page=ctx.new_page();page.set_default_timeout(7000)
    seed(page)
    reply=fixture(boundary);calls=[]
    result=dict(width=width,baseline=baseline,status="failed",errors=[],blocked=[],samples=[],fixtureSha256=digest(reply.encode()))
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:240]))
    limit=1
    def route(rt):
        req=rt.request;url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            h={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return rt.fulfill(status=204, headers=h)
            calls.append(req.post_data_json);write(folder/f"post-{len(calls)}.json",calls[-1])
            if len(calls)<=limit:return rt.fulfill(status=200,headers=h,content_type="text/event-stream",body=QA["stream"](reply if len(calls)==1 else ACK))
        result["blocked"].append(req.method+" "+str(url.hostname));return rt.abort()
    ctx.route("**/*",route)
    cdp=ctx.new_cdp_session(page)
    feed=page.locator(".feed:visible").first
    part=feed.locator(".story-composition").first
    group=feed.locator(".assistant-group").last
    scene=part.locator(".g-scene-wrap").first
    point=scene.locator(".g-scene-grip").first
    cta=part.get_by_role("button",name=BTN,exact=True)
    memo=part.get_by_placeholder("留给值班")
    timeline=scene.get_by_role("slider",name="时间",exact=True)
    step=scene.get_by_role("button",name="下一步",exact=True)
    reset=scene.get_by_role("button",name="复原",exact=True)
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def storage():
        return page.evaluate("""()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('wanshi.genui.v2.block:')).sort().map(k=>[k,localStorage.getItem(k)]))""")
    def sample(stage):
        page.wait_for_timeout(220)
        s=part.evaluate("""p=>{
          const g=p.querySelector('.g-scene-wrap'), el=g?.querySelector('svg.g-scene-view');
          const mark=g?.querySelector('.g-scene-grip'), m=mark?.transform.baseVal.getItem(0).matrix;
          const xy=m?[m.e,m.f]:null, frame=el?.getScreenCTM();
          const client=xy&&frame?new DOMPoint(...xy).matrixTransform(frame):null;
          const line=g?.querySelector('svg line[x1="10"][y1="70"]');
          const clock=g?.querySelector('svg circle[cx][cy="65"]');
          let range=label=>g?.querySelector('input[aria-label="'+label+'"]')?.value;
          return {xy,client:client?[client.x,client.y]:null,scale:frame?.a,
            line:line&&[Number(line.getAttribute('x2')),Number(line.getAttribute('y2'))],
            dot:clock&&Number(clock.getAttribute('cx')),
            time:range('时间'),x:range('光心横移'),y:range('光心下移'),
            metrics:[...p.querySelectorAll('.g-metric-value')].slice(0,4).map(x=>x.textContent.trim()),
            cells:[...p.querySelectorAll('tbody tr')].filter(x=>x.cells.length===2).map(x=>[x.cells[0].innerText,x.cells[1].innerText]),
            chart:[...p.querySelectorAll('.g-fchart-details li')].map(x=>x.textContent.trim()),
            bars:[...p.querySelectorAll('.g-fchart-bar')].map(e=>Number(e.getAttribute('width'))),
            paragraphs:[...p.querySelectorAll('.g-text')].map(x=>x.innerText),
            visible:p.innerText.slice(0,1600), overflow:document.documentElement.scrollWidth>innerWidth,
            onTarget:client?!!document.elementFromPoint(client.x,client.y)?.closest('.g-scene-grip'):false};
        }""")
        s.update(stage=stage,posts=len(calls));result["samples"].append(s)
        return s
    def agree(s,expected=None,require_zero=False):
        x,y,t=map(float,(s["x"],s["y"],s["time"]))
        d=max(0,x-10); pct=t*25
        if expected is not None:
            check(all(abs(a-b)<1e-6 for a,b in zip((x,y,t),expected)),f"{s['stage']}: expected {expected}, got {(x,y,t)}")
        check(s["xy"]==s["line"]==[x,y],"the real vector geometry diverged from inputs")
        check(abs(s["dot"]-(12+76*t/4))<0.03,"rendered clock motion isn't the same frame")
        got=list(map(float,s["metrics"]))
        check(len(got)==4 and all(abs(a-b)<.035 for a,b in zip(got,(x,d,t,pct))),f"{s['stage']}: expected same-frame metric {(x,d,t,pct)} got {got}")
        cells={k:float(v) for k,v in s["cells"]}
        want={"灯位":x,"台口间距":d,"已经过":t,"排练进度":pct}
        check(cells.keys()==want.keys() and all(abs(cells[k]-want[k])<.035 for k in want),"table used a different frame")
        check(s["chart"]==[f"此刻：{x:g}, {d:g}格","原排：30, 20格"],"chart details didn't read same frame")
        bars=s["bars"]
        check(len(bars)==4 and all(abs(w-34*z/max(x,d,30))<0.07 for w,z in zip(bars,(x,d,30,20))),"chart geometry didn't share visible values")
        check((OBS in s["paragraphs"])==(x>=55),"same-frame when visibility disagreed")
        if polished:
            readings=[*s["metrics"], *(v for _,v in s["cells"])]
            check(not any(re.search(r"\.\d{4,}(?![eE])",v) for v in readings),"unclean decimal tails in projected UI: "+str(readings))
        if boundary:
            check(not part.get_by_role("button",name="不应被观察量解锁的提交",exact=True).count(),"observer values acquired an authority to reveal outbound controls")
        if require_zero:
            check(any(n==0 for n in got) and "无法计算" not in s["visible"],"zero signal treated as absent")
        check(not s["overflow"] and len(calls)==1,"unexpected horizontal overflow or provider call while observing")
        return x,y,t
    def center_grip():
        scene.evaluate("g=>g.querySelector('svg').scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(200)
    def drag(s,dx,dy):
        x,y=s["client"];ratio=s["scale"]
        check(s["onTarget"],"scene drag handle is blocked")
        if touch:
            cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x,"y":y,"id":1}]})
        else:
            page.mouse.move(x,y);page.mouse.down()
        for i in range(1,11):
            a=x+ratio*dx*i/10;b=y+ratio*dy*i/10
            if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":a,"y":b,"id":1}]})
            else:page.mouse.move(a,b)
            page.wait_for_timeout(28)
            if i==5:agree(sample("during-real-drag"),(float(s["x"])+dx/2,float(s["y"])+dy/2,float(s["time"])))
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        else:page.mouse.up()
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q)
        page.wait_for_timeout(1250);tap(page.locator(".send-btn:visible"))
        group.get_by_text(TAIL).wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden")
        timeline.wait_for();point.wait_for()
        check(calls[0]["messages"][-1]["role"]=="user" and Q in calls[0]["messages"][-1]["content"],"the input does not reach the provider request")
        if boundary:
            feed.evaluate("e=>e.scrollTop=0")
            group.get_by_text(HEAD,exact=True).wait_for()
        else:
            check(HEAD in feed.inner_text() and TAIL in feed.inner_text(),"visual scene displaced the story")
        initial=sample("initial")
        if baseline:
            check(initial["xy"]==[30,34] and initial["metrics"]==["0","0","0","0"],"unexpected older behavior")
            check(not result["errors"] and not result["blocked"],"old build made external requests")
            result["status"]="baseline captured"
            page.screenshot(path=str(folder/"baseline.png"))
            return result
        system="\n".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check("signals" in system and "$scene_time" in system and Q not in system,"actual provider prompt lacks the generic Scene projection contract")
        check(all(c not in initial["visible"] for c in ("wanshi-ui","$scene_time","$scene_progress",'"signals"')),"runtime protocol leaked to reader")
        agree(initial,(30,34,0),require_zero=True)
        if boundary:
            def three(expect):
                def get_value(label):
                    return part.get_by_text(label,exact=True).locator("..").locator(".g-metric-value").inner_text()
                got=[get_value(k) for k in ("外房观测","内房观测","手动刻度","封存值")]
                result.setdefault("boundary",[]).append(got)
                check(got==[str(n) for n in expect],f"scope ownership/independence: {got}, expected {expect}")
            three((0,17,0,0))
            part.get_by_role("slider",name="侧幕后移",exact=True).press("ArrowRight")
            page.wait_for_timeout(160)
            three((0,18,0,0))
            part.get_by_role("slider",name="真正的玩家设定",exact=True).press("ArrowRight")
            page.wait_for_timeout(160)
            three((0,18,1,0))
            check(memo.input_value()=="","scene shadowed outer writable text")
            check("后门的红漆都磨得发白了。" in part.inner_text(),"invalid signal removed neighboring text")
        root_draft=storage()
        tap(step)
        agree(sample("advance-one-step"),(30,34,.5))
        center_grip()
        before=sample("before-real-drag")
        drag(before,28,12)
        agree(sample("after-real-drag"),(58,46,.5))
        check(storage()==root_draft,"same-frame observation wrote to saved Composition state")
        page.screenshot(path=str(folder/"scene-after-drag.png"))
        tap(scene.get_by_role("button",name="播放",exact=True))
        page.wait_for_function("""()=>Number(document.querySelector('.g-scene-wrap input[aria-label="时间"]')?.value)>1.15""")
        during=sample("playback")
        agree(during)
        check(float(during["time"])>.5,"playback did not emit frame signals")
        pause=scene.get_by_role("button",name="暂停",exact=True)
        tap(pause)
        frozen=sample("paused")
        agree(frozen)
        page.wait_for_timeout(315)
        since=sample("paused-unchanged")
        check(since["time"]==frozen["time"] and since["metrics"]==frozen["metrics"] and since["bars"]==frozen["bars"],"paused Scene continued driving unrelated content")
        tap(reset)
        agree(sample("reset-all"),(30,34,0),require_zero=True)
        scene.get_by_role("slider",name=X,exact=True).press("Home")
        agree(sample("legitimate-coordinate-zero"),(0,34,0),require_zero=True)
        tap(step)
        agree(sample("zero-plus-one-step"),(0,34,.5))
        check(storage()==root_draft,"observer changes polluted saved state")
        memo.fill(NOTE);memo.blur()
        page.wait_for_timeout(400)
        page.reload(wait_until="domcontentloaded")
        enter();point.wait_for()
        agree(sample("same-save-fresh-reading"),(30,34,0),require_zero=True)
        expect(memo).to_have_value(NOTE)
        if boundary:
            check(part.get_by_text("内房观测",exact=True).locator("..").locator(".g-metric-value").inner_text()=="17","local frame didn't restart, or persisted after refresh")
        scene.get_by_role("slider",name=X,exact=True).press("ArrowRight")
        tap(step)
        agree(sample("nonzero-before-confirm"),(31,34,.5))
        limit=2
        cta.evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(195)
        box=cta.bounding_box();check(box and box["width"]>=44,"confirmation unavailable")
        x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
        hit=(page.touchscreen.tap if touch else page.mouse.click)
        hit(x,y);hit(x,y)
        group.get_by_text(ACK).wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden")
        check(len(calls)==2,"provider called zero or multiple times on confirmation")
        user=json.loads(calls[-1]["messages"][-1]["content"])["玩家输入"]
        result["decision"]=user
        check(user.splitlines()==[ACTION,f"便条：{NOTE}"],"Scene-only values leaked to the confirmed action")
        outgoing=calls[-1]["messages"]
        prior=[m["content"] for m in outgoing if m["role"]=="assistant" and HEAD in m["content"]]
        check(prior==[reply] and all(set(m)=={"role","content"} for m in outgoing),"history or message envelope contains local scene telemetry")
        check(sum(m["content"].count(NOTE) for m in outgoing)==1,"player's memo was submitted twice")
        page.wait_for_timeout(200)
        receipt=page.evaluate("""async head=>{
          const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
          try {
            const decode=v=>typeof v==='string'?JSON.parse(v):v;
            const get=(k)=>new Promise((resolve,reject)=>{const r=db.transaction('kv','readonly').objectStore('kv').get(k);r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
            const page=decode(await get('saves-record:v1:"one":messages:0'));
            const old=page?undefined:decode(await get('saves'));
            const messages=Array.isArray(page)?page:old?.slots?.find(v=>v.id==='one')?.state?.messages;
            const saved=messages?.find(m=>m.role==='assistant'&&m.content.includes(head));
            const r=saved?.compositions?.filter(x=>x.submitted);
            if(r?.length!==1)return {count:r?.length??0};
            return {count:1,validated:r[0].validated,submitted:r[0].submitted,state:r[0].state,phase:r[0].lifeRequest?.phase};
          } finally{db.close()}
        }""",HEAD)
        result["receipt"]=receipt
        check(receipt["count"]==1 and receipt["validated"] and receipt["phase"]=="response-saved","confirmation did not produce one durable committed receipt")
        check(json.loads(receipt["submitted"])=={"行动":ACTION,"便条":NOTE},"durable submission includes more than what the player authorized")
        observation_keys={T,P,SX,D,"侧幕位","私房编号"}
        check(all(v==0 for room in (receipt.get("state") or {}).values() for k,v in room.items() if k in observation_keys),"observations became persisted simulation fields")
        check(not group.locator(".story-composition").count(),"pure prose gained extraneous widgets")
        check(not result["blocked"] and not result["errors"],"browser or route error")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:750]
        if not page.is_closed():
            write(folder/"visible.txt",page.locator("body").inner_text()[-2200:])
            page.screenshot(path=str(folder/"failure.png"))
    finally:
        result["mockPOSTs"]=len(calls)
        write(folder/"result.json",result);ctx.close()
        print(width,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append");p.add_argument("--baseline",action="store_true");p.add_argument("--boundary",action="store_true")
    p.add_argument("--polished",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
      b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        proof["chromium"]=b.version
        for w in dict.fromkeys(a.width or (320,390,1440)):
            proof["rows"].append(run(b,app,out,w,a.baseline,a.boundary,a.polished))
            write(out/"report.json",proof)
      finally:b.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","baseline captured") for x in proof["rows"])))
if __name__=="__main__":main()

