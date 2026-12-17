"""Offline Chromium product replay of a model-authored dynamic paper trace scene."""
import argparse,json,math,mimetypes,os,re,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="旧印房只剩两张纸可试。帮我看看压印时水线怎样随纸的张力与纤维变，再让我在上面记一笔，最后才定是否要这张样。"
HEAD="压机边有一杯还没喝完的茶，缸里的纸纤维一丝一丝浮起来。"
TAIL="印工拿着没上墨的滚筒，站在湿台边等我的话。"
ACK="印工关了顶灯，把试样夹在两块干燥的软木之间。"
NOTE="多留一张没压过的纸放最上面"
CTA,ACTION="定下这张样","采用眼前的纸样"
FENCE=chr(96)*3
DRAFT_KEY="wanshi.genui.v2.block:"
AMPLITUDE,SEED="纤维张力","纸纹种子"
ELAPSED="压印时"
def specimen():
    # No fixture routes, names or behavior are in product code. Only the ordinary Scene protocol.
    x="add(9;mul(82;$u))"
    y="add(29;mul($wet;sub(noise($seed;add(mul(5;$u);mul(0.8;$scene_time)));0.5)))"
    tracks="add(add(47;mul(8;$i));mul(mul(0.6;$wet);sub(noise(add($seed;add(17;$i));add(mul(4;$u);mul(0.8;$scene_time)));0.5)))"
    props=dict(label="水纹试样",presentation="explore",palette="mineral",framing="canvas",ink=True,
      params=["wet=12:4:24:1:"+AMPLITUDE,"seed=107:100:120:1:"+SEED],
      tracks=["clock=on","duration=4","step=0.5"],signals=[ELAPSED+"|$scene_time"],
      objects=[
        "rect,5,8,90,64,p0","line,9,73,91,73,p2",
        f"trace,32,{x},{y},p2,w=1.3",
        f"repeat:3:trace,12,{x},{tracks},p3,w=0.7",
        f"trace,257,{x},44,p4",
        f"trace,7,{x},div(1;0),p5",
      ],
      readouts=["纤维张力|$wet|格","已经过|$scene_time|秒"])
    return dict(schema="wanshi-composition",version=1,state={"便条":"","行动":"",ELAPSED:0},root=dict(type="Column",id="paper",children=[
      dict(type="Scene",id="wet-fibers",props=props),
      dict(type="Metric",id="time-in-ink",props=dict(label="压印时间",unit="秒"),bind=dict(value={"state":ELAPSED})),
      dict(type="Input",id="handoff",props=dict(name="便条",label="留给印工",placeholder="留给印工"),bind=dict(value={"state":"便条"})),
      dict(type="Button",id="confirm",props=dict(label=CTA,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION)))),
    ]))
def response():
    return HEAD+"\n"+FENCE+"wanshi-ui\n"+json.dumps(specimen(),ensure_ascii=False)+"\n"+FENCE+"\n"+TAIL
def seed(page):
    data={
      "wanshi.saves.v1":json.dumps(dict(activeId="one",slots=[dict(id="one",name="旧印房",savedAt="2026-12-15T00:00:00Z",state=dict(
        genre="entertainment",phase="life",step=1,character={"姓名":"齐霜"},stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),
        messages=[dict(role="assistant",content="调匀的水漫过木槽，露出一点白纸屑。",protocol=2,wireFraming=2)],
        decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={})
      ))]),ensure_ascii=False),
      "wanshi.apis.v1":json.dumps(dict(activeId="fixture",items=[dict(id="fixture",name="模拟",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)]))
    }
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")
def run(browser,app,out,width,baseline):
    touch=width<500
    folder=out/(f"paper-live-{width}")
    folder.mkdir(mode=0o700)
    ctx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),is_mobile=touch,has_touch=touch,
      service_workers="block",accept_downloads=False)
    page=ctx.new_page();page.set_default_timeout(6900)
    calls=[];limit=1;first=response()
    result=dict(width=width,baseline=baseline,status="failed",errors=[],blocked=[],samples=[],fixtureSha256=digest(first.encode()))
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:220]))
    def route(r):
        req=r.request; url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            item=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if item.is_relative_to(app.parent) and item.is_file():
                return r.fulfill(path=str(item),content_type=mimetypes.guess_type(item.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return r.fulfill(status=204,headers=headers)
            calls.append(req.post_data_json);write(folder/f"post-{len(calls)}.json",calls[-1])
            if len(calls)<=limit:return r.fulfill(status=200,headers=headers,content_type="text/event-stream",body=QA["stream"](first if len(calls)==1 else ACK))
        result["blocked"].append(req.method+" "+str(url.hostname));return r.abort()
    ctx.route("**/*",route);seed(page)
    cdp=ctx.new_cdp_session(page)
    feed=page.locator(".feed:visible").first
    panel=feed.locator(".story-composition").first
    scene=panel.locator(".g-scene-wrap")
    svg=scene.locator("svg.g-scene-view")
    group=feed.locator(".assistant-group").last
    def named(name):return scene.get_by_role("button",name=name,exact=True)
    wet=scene.get_by_role("slider",name=AMPLITUDE,exact=True)
    seedRange=scene.get_by_role("slider",name=SEED,exact=True)
    timeline=scene.get_by_role("slider",name="时间",exact=True)
    mark=named("标注")
    memo=panel.get_by_placeholder("留给印工")
    submit=panel.get_by_role("button",name=CTA,exact=True)
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def centered():
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(225)
    def coords(sequence):
        return svg.evaluate("""(v,pts)=>pts.map(([x,y])=>{const q=new DOMPoint(x,y).matrixTransform(v.getScreenCTM());return [q.x,q.y]})""",sequence)
    def gesture(screen):
        x,y=screen[0]
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x,"y":y,"id":1}]})
        else:page.mouse.move(x,y);page.mouse.down()
        for i,(x,y) in enumerate(screen[1:],1):
            if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":x,"y":y,"id":1}]})
            else:page.mouse.move(x,y)
            page.wait_for_timeout(33)
            if i==3:sample("live-input",checks=True)
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        else:page.mouse.up()
        page.wait_for_timeout(230)
    def storage():
        return page.evaluate("(p)=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(p)).sort().map(k=>[k,localStorage.getItem(k)]))",DRAFT_KEY)
    def sample(stage,checks=True):
        s=panel.evaluate("""(p,labels)=>{
          const g=p.querySelector('.g-scene-wrap');
          const svg=g?.querySelector('svg.g-scene-view');
          const num=l=>{const k=g?.querySelector('input[aria-label="'+l+'"]');return k?Number(k.value):null};
          return {t:num("时间"),seed:num(labels[1]),wet:num(labels[0]),
            curves:[...svg.querySelectorAll('polyline')].map(v=>v.getAttribute('points')),
            ink:[...svg.querySelectorAll('.g-scene-ink .g-ink-stroke')].map(v=>v.querySelector('path')?.getAttribute('d')),
            baseline:[...svg.querySelectorAll('line')].some(v=>v.getAttribute('y1')==='73'&&v.getAttribute('y2')==='73'),
            clock:p.querySelector('.g-metric-value')?.textContent.trim(),readouts:[...g.querySelectorAll('.g-scene-readouts dd')].map(v=>v.textContent),
            scroll:g.closest('.feed').scrollTop,overflow:document.documentElement.scrollWidth>innerWidth};
        }""",[AMPLITUDE,SEED])
        s.update(stage=stage,posts=len(calls));result["samples"].append(s)
        if checks and not baseline:
            check(s["baseline"] and not s["overflow"],stage+": fallback art or page geometry affected")
            curves=[[[float(n) for n in p.split(",")] for p in line.split()] for line in s["curves"]]
            check([len(x) for x in curves]==[32,12,12,12],stage+": trace count, repeat scope, cap or malformed tail failed")
            for i,curve in enumerate(curves):
                check(curve[0][0]==9 and curve[-1][0]==91 and all(a[0]<b[0] for a,b in zip(curve,curve[1:])),stage+": endpoints or trace order wrong")
                center=29 if i==0 else 47+8*(i-1)
                band=s["wet"]*(1 if i==0 else .6)/2+.02
                check(all(math.isfinite(m) and abs(m-center)<=band for x,m in curve),stage+": seeded function out of bounded range")
                check(len({y for x,y in curve})>len(curve)/2 and max(abs(a[1]-b[1]) for a,b in zip(curve,curve[1:]))<s["wet"]*.7,stage+": rough, constant or broken seeded trace")
            check(len(set(s["curves"]))==4,stage+": repeated traces did not keep independent geometry")
            check(s["clock"] is not None and abs(float(s["clock"])-s["t"])<=.002,stage+": render clock and observer disagree")
            check(len(calls)==1,stage+": unconfirmed scene work triggered a provider request")
        return s
    def svg_draft_or_clock():
        t=timeline.input_value()
        return float(t)
    def receipt():
        return page.evaluate("""async head=>{
          const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
          try{
            const raw=await new Promise((resolve,reject)=>{const r=db.transaction('kv','readonly').objectStore('kv').get('saves-record:v1:"one":messages:0');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
            const p=typeof raw==='string'?JSON.parse(raw):raw;
            return p?.find(m=>m.role==='assistant'&&m.content.includes(head))?.compositions?.filter(x=>x.submitted)??[];
          }finally{db.close()}
        }""",HEAD)
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1250);tap(page.locator(".send-btn:visible"))
        group.get_by_text(TAIL,exact=True).wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden")
        svg.wait_for();centered();page.wait_for_timeout(125)
        check(len(calls)==1 and Q in calls[0]["messages"][-1]["content"],"no actual application request for this scene")
        initial=sample("initial")
        if baseline:
            check(initial["baseline"] and not initial["curves"],"unexpected trace in prior build")
            page.screenshot(path=str(folder/"baseline.png"))
            check(not result["errors"] and not result["blocked"],"old browser unexpectedly reached external service")
            result["status"]="baseline captured"
            return result
        system="".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check(re.search(r"trace\s*,\s*N\s*,\s*x",system) and "noise(seed;x)" in system and "$u" in system and Q not in system,
          "no generic authoring rule in actual provider request")
        check(initial["wet"]==12 and initial["seed"]==107 and initial["t"]==0 and not initial["ink"],"models' declared first frame not visible")
        original=initial["curves"];draft=storage()
        seedRange.press("ArrowRight");page.wait_for_timeout(130)
        shifted=sample("new-seed")
        check(shifted["seed"]==108 and shifted["curves"]!=original,"changing the integer seed did not change art")
        seedRange.press("ArrowLeft");page.wait_for_timeout(130)
        check(sample("original-seed-restored")["curves"]==original,"same seed is not exactly reproducible")
        wet.scroll_into_view_if_needed();page.wait_for_timeout(145)
        box=wet.bounding_box()
        y=box["y"]+box["height"]/2;a=box["x"]+box["width"]*.4;b=box["x"]+box["width"]*.79
        gesture([(a+(b-a)*i/8,y) for i in range(9)])
        moved=sample("real-range-gesture")
        check(moved["wet"]>14 and moved["curves"]!=original and moved["seed"]==107,"real range gesture did not alter the trace")
        wet.press("Home")
        for _ in range(8):wet.press("ArrowRight")
        page.wait_for_timeout(145)
        check(sample("exact-parameter-restored")["curves"]==original,"returning original values did not reproduce trace")
        tap(mark);expect(mark).to_have_attribute("aria-pressed","true");centered()
        gesture(coords([(23,24),(27,28),(30,31),(35,32),(41,31),(46,27),(49,24)]))
        drawn=sample("local-annotation")
        check(len(drawn["ink"])==1 and drawn["curves"]==original,"annotation affected generated geometry")
        tap(mark);expect(mark).to_have_attribute("aria-pressed","false")
        tap(named("下一步"));page.wait_for_timeout(150)
        advanced=sample("step-forward")
        check(abs(advanced["t"]-.5)<1e-9 and advanced["curves"]!=original and advanced["ink"]==drawn["ink"],"one clock did not update trace independently of ink")
        center_before_prose=advanced["curves"]
        tap(named("上一步"));page.wait_for_timeout(150)
        check(sample("step-back")["curves"]==original,"time reversal changed deterministic drawing")
        tap(named("下一步"));page.wait_for_timeout(130)
        check(sample("same-step-again")["curves"]==center_before_prose,"same time and reference differ")
        tap(named("播放"));page.wait_for_function("""()=>Number(document.querySelector('.g-scene-wrap input[aria-label="时间"]')?.value)>.9""")
        tap(named("暂停"));page.wait_for_timeout(150)
        paused=sample("pause")
        page.wait_for_timeout(380)
        held=sample("paused-later")
        check(paused["t"]>.5 and paused["t"]==held["t"] and paused["curves"]==held["curves"] and held["ink"]==drawn["ink"],"pause or visible marks drifted")
        check(storage()==draft,"live procedural changes were materialized into storage")
        centered();page.screenshot(path=str(folder/"local-paper.png"))
        tap(named("复原"));page.wait_for_timeout(175)
        reset=sample("reset")
        check(reset["wet"]==12 and reset["seed"]==107 and reset["t"]==0 and reset["curves"]==original and not reset["ink"],"reset lost authored paper state")
        wet.press("End");seedRange.press("ArrowRight");tap(named("下一步"));page.wait_for_timeout(155)
        check(sample("before-reload")["curves"]!=original,"did not produce a distinct viewing state")
        memo.fill(NOTE);memo.blur();page.wait_for_timeout(380)
        page.reload(wait_until="domcontentloaded");enter();svg.wait_for();centered()
        repl=sample("same-save")
        check(repl["curves"]==original and repl["t"]==0 and repl["seed"]==107 and not repl["ink"],"preview coordinates leaked into reopened save")
        expect(memo).to_have_value(NOTE)
        wet.press("End");seedRange.press("ArrowRight");tap(named("下一步"));page.wait_for_timeout(170)
        check(sample("local-state-before-commit")["curves"]!=original,"test did not inspect a distinct model scene before committing")
        limit=2
        submit.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(230)
        bbox=submit.bounding_box();cx=bbox["x"]+bbox["width"]/2;cy=bbox["y"]+bbox["height"]/2
        hit=page.touchscreen.tap if touch else page.mouse.click
        hit(cx,cy);hit(cx,cy)
        group.get_by_text(ACK,exact=True).wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden")
        check(len(calls)==2,"duplicate explicit confirmation")
        messages=calls[-1]["messages"]
        user=json.loads(messages[-1]["content"])["玩家输入"]
        check(user.splitlines()==[ACTION,f"便条：{NOTE}"] and [m["content"] for m in messages if m["role"]=="assistant" and HEAD in m["content"]]==[first],
          "procedural inspection contaminated the model request")
        page.wait_for_timeout(220);saved=receipt();result["receipt"]=saved
        check(len(saved)==1 and saved[0]["lifeRequest"]["phase"]=="response-saved" and json.loads(saved[0]["submitted"])=={"行动":ACTION,"便条":NOTE},
          "explicit confirmation did not produce exactly one lawful durable result")
        check(all(set(room)<={"行动","便条",ELAPSED} and room.get(ELAPSED,0)==0 for room in (saved[0].get("state") or {}).values()),
          "time, seed or local art leaked to durable state")
        check(not result["errors"] and not result["blocked"],"browser error or unexpected outbound contact")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:1000]
        if not page.is_closed():
            write(folder/"visible.txt",page.locator("body").inner_text()[-2600:])
            page.screenshot(path=str(folder/"failure.png"))
    finally:
        result["mockPOSTs"]=len(calls)
        write(folder/"result.json",result);ctx.close()
        print(width,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append");p.add_argument("--baseline",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
        try:
            proof["chromium"]=b.version
            for w in dict.fromkeys(a.width or (320,390,1440)):
                proof["rows"].append(run(b,app,out,w,a.baseline))
                write(out/"report.json",proof)
        finally:b.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","baseline captured") for x in proof["rows"])))
if __name__=="__main__":main()

