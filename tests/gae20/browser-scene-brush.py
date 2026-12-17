"""Independent original sonar time-frequency brush exercise; all network mocked."""
import argparse,json,mimetypes,os,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="港口听音站的实习员给我看一段水下录音。我要自己圈出回声的时间和频率，再比对里面哪几个记录可能是鲸鸣，最后才决定写什么。"
HEAD="录音纸角泛起了盐粒，像手上怎么也掸不完的白粉。"
TAIL="值守员先把夜灯旋暗，只留着录音带边缘的一根细线。"
ACK="我把带子的索引写在胶布上，留出半个空格给白班。"
OBS="较晚的一次长音落在你圈出的频段里，浮标记号也一同进入了这一窗。"
CTA,ACTION="写进值守簿","这段录音按此记在值守簿"
NOTE="把右下长音和碰巧相邻的浮标脉冲分开听"
NAMES=("时间起点","频率上边","时间终点","频率下边")
KEYS=("时间左","频带上","时间右","频带下")
RAW=("L","T","R","B")
POINTS=(("短回声",28,32),("桨叶脉冲",43,40),("深层长音",68,60),("浮标报码",84,22),("早段机械点",18,12))
INITIAL=(15,18,55,48)
REVERSE=(54,14,92,66)
FENCE=chr(96)*3
def lit(x):return {"literal":x}
def ref(k):return {"ref":k}
def op(k,*xs):return {"op":k,"args":list(xs)}
def includes(x,y):
    ll,tt,rr,bb=KEYS
    return op("and",op("and",op("lte",ref(ll),lit(x)),op("gte",ref(rr),lit(x))),
                   op("and",op("lte",ref(tt),lit(y)),op("gte",ref(bb),lit(y))))
def specimen(case):
    lx,ty,rx,by=INITIAL
    params=[f"L={lx}:0:100:1:{NAMES[0]}",f"T={ty}:0:80:1:{NAMES[1]}",
      f"R={rx}:0:100:1:{NAMES[2]}",f"B={by}:0:80:1:{NAMES[3]}"]
    objects=[
      "rect,0,0,100,80,linear(0;0;0;1;0:#142d41;1:#203745),round=1.5",
      "repeat:9:line,add(10;mul($i;10)),7,add(10;mul($i;10)),74,#a0b4b8,w=.15,o=.28",
      "repeat:6:line,6,add(12;mul($i;10)),95,add(12;mul($i;10)),#84a5ad,w=.15,o=.31",
      "repeat:2:trace,102,add(7;mul($u;86)),add(add(32;mul($i;19));mul(10;sub(noise(add(38;$i);mul($u;4.8));.5))),#9bb7b3,w=.33,o=.36",
      "path,M 7 72|L 95 72|M 9 72|L 9 8,none,s=#c1ccd0,w=.32",
    ]+[
      f"circle,{x},{y},1.65,{col}" for (_,x,y),col in zip(POINTS,["#e6c58f","#e3c3a0","#f0cf84","#c8e1e5","#acc0bf"])
    ]
    if case=="overlap":
        params.extend(["aux=22:0:80:1:早段锚纵位"])
    props=dict(label="潮外听音示意",presentation="explore",framing="canvas",palette="mineral",
       params=params,signals=[k+"|"+v for k,v in zip(KEYS,RAW)],objects=objects,lens=True,ink=True)
    if case!="plain":props["brush"]=','.join(RAW)
    if case=="overlap":props["handles"]=["L|aux|早段锚点"]
    area=op("multiply",op("subtract",ref(KEYS[2]),ref(KEYS[0])),op("subtract",ref(KEYS[3]),ref(KEYS[1])))
    nodes=[dict(type="Scene",id="trace",props=props),
      dict(type="Metric",id="square",props=dict(label="当前选择面积",unit="格²"),bind={"value":{"expression":area}}),
      dict(type="DataGrid",id="points",props=dict(caption="圈住的同期记录",explore=True,columns=[dict(key=k,label=k) for k in ("记录","时间刻度","相对频带","入窗")],
        filterBy="入窗",view="table",rows=[{"记录":name,"时间刻度":x,"相对频带":y,"入窗":includes(x,y)} for name,x,y in POINTS])),
      dict(type="Text",id="overlap-note",when=op("and",includes(68,60),includes(84,22)),props=dict(text=OBS)),
      dict(type="Input",id="note",props=dict(name="交班便条",label="给白班的便条",placeholder="给白班的便条"),bind=dict(value={"state":"交班便条"})),
      dict(type="Button",id="submit",props=dict(label=CTA,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION))))]
    return dict(schema="wanshi-composition",version=1,state={**{k:0 for k in KEYS},"行动":"","交班便条":""},
      root=dict(type="Column",id="sound-station",children=nodes))
BEFORE="窗边那杯水有一圈温热的印。她说先别急着命名：短音可以是桨叶，偶尔也只是浪盖过浮标。"
AFTER="配线柜里还有一支铅笔，半端没有削。白班的人来时，这样的夜里总要先听一会儿，才打开记录簿。"
def response(case):
    return HEAD+"\n\n"+BEFORE+"\n\n"+FENCE+"wanshi-ui\n"+json.dumps(specimen(case),ensure_ascii=False)+"\n"+FENCE+"\n\n"+TAIL+"\n\n"+AFTER+"\n\n"+AFTER
def seed(page):
    pref=dict(activeId="fixture",items=[dict(id="fixture",name="验收",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)])
    state=dict(genre="treasure-expedition",phase="life",step=1,character={"姓名":"许航"},
      stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),messages=[dict(role="assistant",content="水下的阀门在夜里开着。",protocol=2,wireFraming=2)],
      decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId="one",slots=[dict(id="one",name="港口夜间听音站",savedAt="2026-12-15T00:00:00Z",state=state)])
    data={"wanshi.saves.v1":json.dumps(saves,ensure_ascii=False),"wanshi.apis.v1":json.dumps(pref)}
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")

def run(browser,app,out,width,case,baseline):
    touch=width<500
    folder=out/f"{case}-{width}";folder.mkdir(mode=0o700);reply=response(case)
    result=dict(width=width,case=case,status="failed",samples=[],errors=[],blocked=[],fixtureSha256=digest(reply.encode()))
    cx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),is_mobile=touch,has_touch=touch,service_workers="block")
    page=cx.new_page();page.set_default_timeout(7500);cdp=cx.new_cdp_session(page)
    calls=[];limit=1
    seed(page);page.on("pageerror",lambda e:result["errors"].append(str(e)[:220]))
    def route(rt):
        req=rt.request;u=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            item=app if u.path=="/" else (app.parent/u.path.lstrip("/")).resolve()
            if item.is_relative_to(app.parent) and item.is_file():
                return rt.fulfill(path=str(item),content_type=mimetypes.guess_type(item.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            hdr={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return rt.fulfill(status=204,headers=hdr)
            calls.append(req.post_data_json);write(folder/f"post-{len(calls)}.json",calls[-1])
            if len(calls)<=limit:return rt.fulfill(status=200,headers=hdr,content_type="text/event-stream",body=QA["stream"](reply if len(calls)==1 else ACK))
        result["blocked"].append(req.method+" "+str(u.hostname));return rt.abort()
    cx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    block=feed.locator(".story-composition").first
    scene=block.locator(".g-scene-wrap").first
    svg=scene.locator("svg.g-scene-view")
    start=scene.get_by_role("button",name="框选",exact=True)
    stop=scene.get_by_role("button",name="退出框选",exact=True)
    reset=scene.get_by_role("button",name="复原",exact=True)
    target=svg.locator(".g-scene-brush-target")
    selection=svg.locator("rect.g-scene-brush-box")
    lens=scene.get_by_role("button",name="近看",exact=True)
    brush=scene.get_by_role("button",name="标注",exact=True)
    memo=block.get_by_placeholder("给白班的便条")
    cta=block.get_by_role("button",name=CTA,exact=True)
    group=feed.locator(".assistant-group").last
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def center():
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(120)
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for();page.locator("#zz-boot-loading").wait_for(state="detached")
    def sample(tag):
        page.wait_for_timeout(100)
        s=block.evaluate("""(p,names)=>{
         const g=p.querySelector('.g-scene-wrap'),s=g.querySelector('svg.g-scene-view'),m=s?.getScreenCTM();
         const box=s?.querySelector('rect.g-scene-brush-box'), b=s?.getBoundingClientRect(),f=p.closest('.feed');
         const c=p.querySelector('.g-metric-value'), rs=names.map(name=>g.querySelector('input[aria-label="'+name+'"]'));
         const tbody=p.querySelector('table tbody');
         return {box:box&&['x','y','width','height'].map(k=>Number(box.getAttribute(k))),
           target:!!s?.querySelector('rect.g-scene-brush-target'),grip:!!s?.querySelector('.g-scene-wipe-grip'),
           oldHandle:s?.querySelectorAll('.g-scene-grip').length??0,frame:m&&[m.a,m.d,m.e,m.f],bounds:b&&[b.x,b.y,b.width,b.height],
           rows:tbody?[...tbody.rows].filter(r=>r.cells.length>1).map(r=>[...r.cells].map(td=>td.innerText.trim())):[],
           value:rs.map(x=>x?Number(x.value):null),area:c?Number(c.textContent.trim()):null,
           text:[...p.querySelectorAll('.g-text')].map(x=>x.innerText),vis:p.innerText,
           scroll:f.scrollTop,overflow:document.documentElement.scrollWidth>innerWidth,pageZoom:window.visualViewport?.scale};
        }""",NAMES)
        s.update(stage=tag,mockPosts=len(calls));result["samples"].append(s)
        check(not s["overflow"] and abs(s["pageZoom"]-1)<.02,"brush handling zoomed or scrolled the document horizontally")
        check(not any(x in s["vis"] for x in ("wanshi-ui","wanshi-composition","L,T,R,B","入窗")),"technical protocol or hidden filter leaked into visible story")
        return s
    def agree(s,bounds,require_box=True):
        ll,tt,rr,bb=bounds
        check(tuple(s["value"])==tuple(bounds) and ll<rr and tt<bb,f"{s['stage']}: expected valid visible sliders {bounds}, got {s['value']}")
        expected=[[name,str(x),str(y)] for name,x,y in POINTS if ll<=x<=rr and tt<=y<=bb]
        check(s["rows"]==expected and s["area"]==(rr-ll)*(bb-tt),
             f"{s['stage']}: filtered records/area disagreed, expected {expected} / {(rr-ll)*(bb-tt)}, got {s['rows']} / {s['area']}")
        active={"深层长音","浮标报码"}<={row[0] for row in expected}
        check((OBS in s["text"])==active,"reader prose is not bound to the same box")
        if require_box:check(s["box"]==[ll,tt,rr-ll,bb-tt],f"{s['stage']}: viewport box doesn't match its actual values")
    def screen(xy):
        return svg.evaluate("""(v,xy)=>{const p=new DOMPoint(...xy).matrixTransform(v.getScreenCTM());
          return [p.x,p.y];}""",xy)
    def contact(type,points):
        cdp.send("Input.dispatchTouchEvent",{"type":type,"touchPoints":[dict(x=x,y=y,id=i+1) for i,(x,y) in enumerate(points)]})
    def drag(a,b, *, cancel=False, esc=False, interrupt=False, mid=None, require_target=True):
        start,end=screen(a),screen(b)
        check(not require_target or page.evaluate("([x,y])=>!!document.elementFromPoint(x,y)?.closest('.g-scene-brush-target')",start),"an actual pointer cannot reach the visible brush layer")
        if touch:contact("touchStart",[start])
        else:page.mouse.move(*start);page.mouse.down()
        for step in range(1,11):
            spot=[start[i]+(end[i]-start[i])*step/10 for i in (0,1)]
            if touch:contact("touchMove",[spot])
            else:page.mouse.move(*spot)
            page.wait_for_timeout(29)
        if mid:
            mid()
        if esc:
            page.keyboard.press("Escape")
        if touch:
            if interrupt:
                contact("touchStart",[end,[end[0]-26,end[1]+16]])
                page.wait_for_timeout(110)
            contact("touchCancel" if cancel else "touchEnd",[])
        else:
            page.mouse.up()
        page.wait_for_timeout(210)
    def native_receipts():
        return page.evaluate("""async head=>{
           const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
           try{const raw=await new Promise((resolve,reject)=>{const r=db.transaction('kv','readonly').objectStore('kv').get('saves-record:v1:"one":messages:0');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
             const m=(typeof raw==='string'?JSON.parse(raw):raw)?.find(m=>m.role==='assistant'&&m.content.includes(head));
             return (m?.compositions??[]).filter(c=>c.submitted).map(c=>({submitted:c.submitted,state:c.state,phase:c.lifeRequest?.phase}));
           }finally{db.close()}
         }""",HEAD)

    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1280);tap(page.locator(".send-btn:visible"))
        group.get_by_text(TAIL,exact=True).first.wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden");svg.wait_for();center()
        first=sample("initial-world-diagram")
        agree(first,INITIAL,require_box=first["box"] is not None)
        check(HEAD in feed.inner_text() and TAIL in feed.inner_text() and Q in calls[0]["messages"][-1]["content"],"this is not the real story and provider path")
        if baseline or case!="full":
            check(not first["target"] and not start.count(),"plain/conflicted diagram exposed brush ownership")
            if case=="overlap" and not baseline:check(first["oldHandle"]==1,"bad brush disabled original handle")
            scene.get_by_role("slider",name=NAMES[0],exact=True).press("ArrowRight")
            changed=sample("non-brush-native-controls-continue")
            agree(changed,(16,18,55,48),require_box=False)
            check(len(calls)==1 and not result["errors"] and not result["blocked"],"passive/invalid state performed an unexpected side effect")
            result["status"]="offline measured" if baseline else "offline passed";return result
        system="\n".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check("brush" in system and Q not in system,"authoring contract missing from actual first model request")
        check(not first["target"],"ordinary reading was captured before explicit brush activation")
        if touch:drag((45,63),(45,28),require_target=False)
        else:
            page.mouse.move(*screen((45,50)));page.mouse.wheel(0,115);page.wait_for_timeout(245)
        passive=sample("unarmed-vertical-scroll")
        agree(passive,INITIAL,require_box=False)
        check(passive["scroll"]>first["scroll"]+22 and not passive["target"],"normal swipe was converted into graphical selection")
        tap(start);center()
        ready=sample("only-explicit-brush-captures-canvas")
        agree(ready,INITIAL);check(ready["target"],"opening brush did not authorize actual target")
        drag((92,66),(54,14))
        selected=sample("reverse-drag-selected-rectangle")
        agree(selected,REVERSE)
        check(abs(ready["scroll"]-selected["scroll"])<=3,"dragging the selected area moved reading position")
        page.screenshot(path=str(folder/"selected-frequency-band.png"))
        # A northwestern trial is visibly different before abort. Cancelling
        # must restore the previous result, not just the author's defaults.
        def trial():
            v=sample("temporary-candidate-while-pointer-held")
            agree(v,(19,10,42,44))
            check(v["target"] and len(calls)==1,"the preview crossed the action boundary")
        drag((19,10),(42,44),cancel=touch,esc=not touch,mid=trial)
        aborted=sample("abort-only-current-pencil")
        agree(aborted,REVERSE);check(aborted["target"],"pointer cancel or Esc closed the entire mode, not just this stroke")
        if touch:
            drag((19,10),(42,44),interrupt=True)
            after_two=sample("second-finger-only-cancels-current-box")
            agree(after_two,REVERSE);check(after_two["target"],"pinch intervention disarmed the full brush")
            drag((51,-5),(51,-40),require_target=False)
        else:
            page.mouse.move(*screen((50,-5)));page.mouse.wheel(0,107);page.wait_for_timeout(245)
        outside=sample("reading-outside-active-brush")
        agree(outside,REVERSE,require_box=False)
        check(outside["scroll"]>aborted["scroll"]+22,"active tab blocked a touch beginning outside the actual figure")
        tap(stop)
        stopped=sample("leave-brush-keep-selection");agree(stopped,REVERSE,require_box=False)
        check(not stopped["target"],"leaving brush mode left a live canvas overlay")
        left=scene.get_by_role("slider",name=NAMES[0],exact=True)
        left.press("ArrowRight");changed=sample("keyboard-edit-filters-same-box")
        agree(changed,(55,14,92,66),require_box=changed["box"] is not None)
        left.press("End")
        bounded=sample("keyboard-may-not-invert-box")
        b=tuple(bounded["value"])
        check(b[0]<b[2] and b[1]<b[3],"keyboard created an inverted selection")
        agree(bounded,b,require_box=bounded["box"] is not None)
        tap(reset);center()
        restored=sample("model-defaults-and-exit")
        agree(restored,INITIAL,require_box=restored["box"] is not None)
        check(not restored["target"],"reset left brushing armed")
        tap(start);tap(lens);center()
        during_lens=sample("near-view-owns-the-exclusive-pointer-mode")
        check(not during_lens["target"],"near look and selection both own touch")
        tap(scene.get_by_role("button",name="退出近看",exact=True))
        tap(start);tap(brush);center()
        during_ink=sample("ink-owns-the-exclusive-pointer-mode")
        check(not during_ink["target"],"pencil and selection both own touch")
        tap(brush)
        tap(start);center();drag((92,66),(54,14))
        final_view=sample("before-refresh-uncommitted-region")
        agree(final_view,REVERSE)
        check(len(calls)==1,"changing a local rectangle requested a model")
        memo.fill(NOTE);memo.blur();page.wait_for_timeout(360)
        page.reload(wait_until="domcontentloaded");enter();svg.wait_for();center()
        again=sample("same-file-original-region-player-note-preserved")
        agree(again,INITIAL,require_box=again["box"] is not None);expect(memo).to_have_value(NOTE)
        check(not again["target"],"ephemeral region mode was persisted")
        tap(start);center();drag((92,66),(54,14));agree(sample("explicit-confirm-can-remain-separate"),REVERSE)
        limit=2
        cta.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(205)
        r=cta.bounding_box();x,y=r["x"]+r["width"]/2,r["y"]+r["height"]/2
        fn=page.touchscreen.tap if touch else page.mouse.click
        fn(x,y);fn(x,y)
        group.get_by_text(ACK,exact=True).first.wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden")
        page.wait_for_timeout(230)
        check(len(calls)==2,"double tap did not resolve to exactly one confirmed request")
        messages=calls[-1]["messages"];player=json.loads(messages[-1]["content"])["玩家输入"]
        check(player.splitlines()==[ACTION,f"交班便条：{NOTE}"] and sum(m["content"].count(NOTE) for m in messages)==1,"observation region or its bounds joined the player-authorized request")
        check([m["content"] for m in messages if m["role"]=="assistant" and HEAD in m["content"]]==[reply] and all(set(m)=={"role","content"} for m in messages),"an exploratory brush rewrote the model-authored history")
        rec=native_receipts();result["receipt"]=rec
        check(len(rec)==1 and rec[0]["phase"]=="response-saved" and json.loads(rec[0]["submitted"])=={"行动":ACTION,"交班便条":NOTE},"explicit player action was not saved exactly once")
        check(all(set(room)<={"行动","交班便条",*KEYS} and all(room.get(k,0)==0 for k in KEYS)
          for room in (rec[0].get("state") or {}).values()),"exploration grades or geometry entered durable save authority")
        check(not result["errors"] and not result["blocked"],"unexpected error or external attempts")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:1250];page.screenshot(path=str(folder/"failure.png"))
        write(folder/"visible.txt",page.locator("body").inner_text()[-2200:])
    finally:
        result["mockPOSTs"]=len(calls);write(folder/"result.json",result);cx.close()
        print(width,case,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append")
    p.add_argument("--case",default="full",choices=("full","plain","overlap"));p.add_argument("--baseline",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(mode=0o700,parents=True,exist_ok=False)
    proof=dict(actualDevices=False,actualModel=False,offlineOnly=True,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
        try:
            proof["chromium"]=browser.version
            for width in dict.fromkeys(a.width or (320,390,1440)):
                proof["rows"].append(run(browser,app,out,width,a.case,a.baseline));write(out/"report.json",proof)
        finally:browser.close()
    raise SystemExit(int(any(r["status"] not in ("offline passed","offline measured") for r in proof["rows"])))
if __name__=="__main__":main()

