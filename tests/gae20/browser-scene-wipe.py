"""Native split image comparison with actual Chromium pointer gestures, offline fixture only."""
import argparse,json,mimetypes,os,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="放映室的铁盒里有一卷无声电影。第三十七格接过两遍，我想把同一格修补前后并排看，确认那道白缝是哪一遍留下的。"
HEAD="手摇机停在三十七格。纸窗开了一半，守夜的人把手从玻璃上松开。"
TAIL="这儿没有声带，最后一排的雨伞却像正要打开。"
ACK="我将画格退回接头处，留给下一个来开门的人。"
FENCE=chr(96)*3
PARAM="修补前画幅"
SIG="首版占幅"
LEFT,RIGHT="修补前","接好后"
OBS="右边完整的伞骨只在第二遍冲洗后才看清。"
NOTE="第三十七格只记右边的伞骨"
CTA,ACTION="留在放映簿","第三十七格照此留档"
def lit(v):return {"literal":v}
def ref(k):return {"ref":k}
def expression(op,*args):return {"op":op,"args":list(args)}
def specimen(case):
    first=[
      "rect,0,0,100,80,#2a2930",
      "rect,8,10,84,61,#473f48,round=1",
      "path,M 8 60|Q 44 44 92 49|L 92 71|L 8 71|Z,#363839",
      "ellipse,75,28,9,6,#b48769,o=.7",
      "path,M 15 41|Q 32 19 52 43,#aa7e57,s=#c39c73,w=0.45",
      "path,M 21 39|L 32 29|L 46 42,none,s=#5a463f,w=0.42",
      "line,18,16,32,73,#f0bd99,w=0.65,o=.7",
      "line,20,16,33,63,#e3b99b,w=0.25,o=.4",
      "line,77,42,77,64,#a28467,w=0.46"
    ]
    second=[
      "rect,0,0,100,80,#172c38",
      "rect,8,10,84,61,#405866,round=1",
      "path,M 8 60|Q 44 44 92 49|L 92 71|L 8 71|Z,#283e3f",
      "ellipse,75,28,9,6,#d5b58d,o=.73",
      "path,M 15 41|Q 32 19 52 43,#be946d,s=#d8b88e,w=0.46",
      "path,M 21 39|L 32 29|L 46 42,none,s=#5c5048,w=0.42",
      "path,M 67 44|Q 77 31 87 44|M 71 42|L 77 36|L 82 42,none,s=#dcbf9c,w=0.57",
      "line,77,40,77,64,#cfab7d,w=.5"
    ]
    blocks=["group,0,0,1,1,0",*first,"end","group,0,0,1,1,0",*second,"end"]
    props=dict(label="第三十七格",presentation="explore",framing="canvas",palette="mineral",
      params=[f"blend=40:0:100:5:{PARAM}"],signals=[SIG+"|blend"],objects=blocks,lens=True,ink=True)
    if case!="passive":props["wipe"]="blend,"+LEFT+","+RIGHT
    if case=="invalid":props["spots"]=["blend,25,38,34,寻白缝","blend,75,73,34,寻伞骨"]
    nodes=[dict(type="Scene",id="viewer",props=props),
      dict(type="Metric",id="comparison",props=dict(label="左幅比例",unit="%"),bind={"value":{"expression":ref(SIG)}}),
      dict(type="Text",id="detail",when=expression("gte",ref(SIG),lit(60)),props=dict(text=OBS)),
      dict(type="Input",id="memo",props=dict(name="便条",label="给下一个开门的人",placeholder="给下一个开门的人"),bind=dict(value={"state":"便条"})),
      dict(type="Button",id="commit",props=dict(label=CTA,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION))))]
    return dict(schema="wanshi-composition",version=1,state={SIG:0,"便条":"","行动":""},root=dict(type="Column",id="film-room",children=nodes))
BEFORE="窗下有一排贴过的椅背。没有人提醒我该从哪里看；我得先让同一格在两次修补里占同一个位置。"
AFTER="碎片没有被收走。盒子下压着一张没有签名的放映票，它朝窗子的那一面已经被晒白了。"
def response(case):
    return HEAD+"\n\n"+BEFORE+"\n\n"+FENCE+"wanshi-ui\n"+json.dumps(specimen(case),ensure_ascii=False)+"\n"+FENCE+"\n\n"+TAIL+"\n\n"+AFTER+"\n\n"+AFTER
def seed(page):
    pref=dict(activeId="fixture",items=[dict(id="fixture",name="验收",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)])
    state=dict(genre="entertainment",phase="life",step=1,character={"姓名":"南珂"},
      stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),messages=[dict(role="assistant",content="放映室后门虚掩着。",protocol=2,wireFraming=2)],
      decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId="one",slots=[dict(id="one",name="静默放映室",savedAt="2026-12-15T00:00:00Z",state=state)])
    data={"wanshi.saves.v1":json.dumps(saves,ensure_ascii=False),"wanshi.apis.v1":json.dumps(pref)}
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")

def run(browser,app,out,width,case,baseline,visual_endpoints):
    touch=width<500
    folder=out/f"{case}-{width}";folder.mkdir(mode=0o700)
    reply=response(case)
    result=dict(width=width,case=case,status="failed",samples=[],errors=[],blocked=[],fixtureSha256=digest(reply.encode()))
    ctx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),
      is_mobile=touch,has_touch=touch,service_workers="block",accept_downloads=False)
    page=ctx.new_page();page.set_default_timeout(7400)
    cdp=ctx.new_cdp_session(page)
    calls=[];limit=1
    seed(page);page.on("pageerror",lambda e:result["errors"].append(str(e)[:220]))
    def route(r):
        req=r.request;u=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            fp=app if u.path=="/" else (app.parent/u.path.lstrip("/")).resolve()
            if fp.is_relative_to(app.parent) and fp.is_file():
                return r.fulfill(path=str(fp),content_type=mimetypes.guess_type(fp.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            hdr={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return r.fulfill(status=204,headers=hdr)
            calls.append(req.post_data_json);write(folder/f"post-{len(calls)}.json",calls[-1])
            if len(calls)<=limit:return r.fulfill(status=200,headers=hdr,content_type="text/event-stream",body=QA["stream"](reply if len(calls)==1 else ACK))
        result["blocked"].append(req.method+" "+str(u.hostname));return r.abort()
    ctx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    block=feed.locator(".story-composition").first
    scene=block.locator(".g-scene-wrap").first
    svg=scene.locator("svg.g-scene-view")
    grip=svg.locator(".g-scene-wipe-grip")
    slider=scene.get_by_role("slider",name=PARAM,exact=True)
    memo=block.get_by_placeholder("给下一个开门的人")
    cta=block.get_by_role("button",name=CTA,exact=True)
    group=feed.locator(".assistant-group").last
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def center():
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(160)
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
        # Boot overlay can remain briefly after the Vue tree becomes present.
        # Never deliver a first pointer while the product is still announcing loading.
        page.locator("#zz-boot-loading").wait_for(state="detached")
    def sample(tag):
        page.wait_for_timeout(115)
        data=block.evaluate("""(root,name)=>{
          const scene=root.querySelector('.g-scene-wrap'),svg=scene?.querySelector('svg.g-scene-view'),grip=svg?.querySelector('.g-scene-wipe-grip');
          const k=s=>{const g=svg?.querySelector(".g-scene-wipe-"+s);
            if(!g)return null;
            const raw=g.getAttribute('clip-path')||g.style.clipPath||getComputedStyle(g).clipPath;
            const id=raw.match(/#([^'")]+)/)?.[1], def=id?document.getElementById(id):null;
            const r=def?.querySelector('rect'), matrix=g.getScreenCTM();
            return {clipId:id,rect:r&&['x','y','width','height'].map(k=>Number(r.getAttribute(k))),
             transform:matrix&&[matrix.a,matrix.d,matrix.e,matrix.f],elementCount:g.children.length};
          };
          const c=svg?.getScreenCTM(), r=svg?.getBoundingClientRect();
          const target=(x,y)=>{if(!c)return null;
            const p=new DOMPoint(x,y).matrixTransform(c);
            const e=document.elementFromPoint(p.x,p.y);
            return e?.closest('.g-scene-wipe-left')?'left':e?.closest('.g-scene-wipe-right')?'right':null;
          };
          const v=scene?.querySelector('input[aria-label="'+name+'"]');
          return {left:k('left'),right:k('right'),realLayers:[target(12,12),target(88,12)],
            heroBox:r&&[r.x,r.y,r.width,r.height],matrix:c&&[c.a,c.d,c.e,c.f],viewBox:svg?.getAttribute('viewBox'),grip:!!grip,
            scroll:root.closest('.feed').scrollTop,value:Number(v?.value),reading:root.querySelector('.g-metric-value')?.textContent.trim(),
            text:[...root.querySelectorAll('.g-text')].map(e=>e.innerText), visible:root.innerText,overflow:document.documentElement.scrollWidth>innerWidth,
            spots:svg?.querySelectorAll('.g-scene-spot').length||0,
            backgrounds:[...svg?.querySelectorAll('rect[x="0"][y="0"][width="100"][height="80"]')??[]].map(r=>r.getAttribute('fill')).filter(x=>x==='#2a2930'||x==='#172c38'),
            pageZoom:window.visualViewport?.scale};
        }""",PARAM)
        data.update(stage=tag,mockPosts=len(calls));result["samples"].append(data)
        check(not data["overflow"] and abs(data["pageZoom"]-1)<.02,"image control moved the page viewport horizontally or zoomed it")
        return data
    def agree(s,wanted,near=False):
        check((s["value"],float(s["reading"]))==(wanted,wanted),
            f"{s['stage']}: width parameter and same-frame Metric expected {wanted}, saw {(s['value'],s['reading'])}")
        check((OBS in s["text"])==(wanted>=60),"inline prose disagrees with the live local readout")
        check(s["left"] is not None and s["right"] is not None and s["left"]["clipId"] and s["right"]["clipId"]
            and s["left"]["clipId"]!=s["right"]["clipId"],"controlled SVG does not have separate actual clipping")
        check(s["left"]["elementCount"] and s["right"]["elementCount"],"comparison lost an authored drawing")
        l,r=s["left"]["rect"],s["right"]["rect"]
        check(l is not None and r is not None and all(abs(a-b)<=.06 for a,b in zip(l,[0,0,wanted,80]))
          and all(abs(a-b)<=.06 for a,b in zip(r,[wanted,0,100-wanted,80])),
          f"{s['stage']}: left and right view clips should partition the image at {wanted}%; saw {l} and {r}")
        if not near:check(s["viewBox"]=="0 0 100 80","comparison unexpectedly reframed whole canvas")
        check(not any(k in s["visible"] for k in ("wanshi-ui","wanshi-composition","blend,","group,0")),"protocol was printed to the reader")
    def pixel(s,x,y):
        a,d,e,f=s["matrix"];return a*x+e,d*y+f
    def points(typ,xy):
        cdp.send("Input.dispatchTouchEvent",{"type":typ,"touchPoints":[{"id":1,"x":xy[0],"y":xy[1]}] if xy is not None else []})
    def gesture(start,end,n=12):
        if touch:points("touchStart",start)
        else:page.mouse.move(*start);page.mouse.down()
        for j in range(1,n+1):
            xy=(start[0]+(end[0]-start[0])*j/n,start[1]+(end[1]-start[1])*j/n)
            if touch:points("touchMove",xy)
            else:page.mouse.move(*xy)
            page.wait_for_timeout(33)
        if touch:points("touchEnd",None)
        else:page.mouse.up()
        page.wait_for_timeout(240)
    def grab(s,n):
        inset=4 if visual_endpoints else 1
        base_pos=min(100-inset,max(inset,s["value"]))
        x,y=pixel(s,base_pos,40)
        hit=svg.evaluate("""(v,[x,y,base,wanted])=>{
          const g=v.querySelector('.g-scene-wipe-grip'),m=v.getScreenCTM(),r=g?.getBoundingClientRect();
          const p=new DOMPoint(base,40).matrixTransform(m), q=new DOMPoint(wanted,40).matrixTransform(m);
          const report=(xx,yy)=>Array.from(document.elementsFromPoint(xx,yy)).slice(0,9).map(e=>({
            tag:e.localName,cls:e.getAttribute?.('class'),source:e.outerHTML?.slice(0,100),
            viaGrip:!!e.closest?.('.g-scene-wipe-grip'),pointer:getComputedStyle(e).pointerEvents
          }));
          const gaze=report(p.x,p.y);return {sample:[x,y],current:[p.x,p.y],end:[q.x,q.y],
            firstAtSample:report(x,y)[0],stack:gaze,isGrip:!!gaze[0]?.viaGrip,
            actualGrip:g&&{outer:g.outerHTML.slice(0,150),pointer:getComputedStyle(g).pointerEvents,
              display:getComputedStyle(g).display,visibility:getComputedStyle(g).visibility,inerter:g.closest('[inert]')?.outerHTML.slice(0,120),
              bounds:r&&[r.x,r.y,r.width,r.height]},shift:[p.x-x,p.y-y]};
        }""",[x,y,base_pos,n])
        result.setdefault("hits",[]).append(hit)
        check(hit["isGrip"],"comparison divider is not a usable direct pointer target: "+repr(hit)[:1130])
        gesture(hit["current"],hit["end"])
    def receipts():
        return page.evaluate("""async head=>{
          const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
          try {const val=await new Promise((resolve,reject)=>{const r=db.transaction('kv','readonly').objectStore('kv').get('saves-record:v1:"one":messages:0');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
            return (typeof val==='string'?JSON.parse(val):val)?.find(m=>m.role==='assistant'&&m.content.includes(head))?.compositions?.filter(r=>r.submitted)?.map(r=>({submitted:r.submitted,state:r.state,phase:r.lifeRequest?.phase}))??[];
          }finally{db.close()}
        }""",HEAD)

    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1260);tap(page.locator(".send-btn:visible"))
        group.get_by_text(TAIL,exact=True).first.wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden")
        svg.wait_for();center()
        s=sample("whole-comparison-first-paint")
        check(HEAD in feed.inner_text() and TAIL in feed.inner_text() and Q in calls[0]["messages"][-1]["content"],"fixture did not use actual app or displaced story")
        if baseline or case!="full":
            check(not s["grip"] and s["left"] is None and s["right"] is None,"a passive/invalid comparison acquired a false divider")
            check(s["value"]==40 and float(s["reading"])==40,"normal image or local slider disappeared")
            if case=="invalid" and not baseline:
                check(s["spots"]==2 and s["backgrounds"]==["#2a2930"],"conflict suppressed existing spots or displayed two unaligned layers instead of the first valid picture")
            slider.press("ArrowRight")
            changed=sample("fallback-old-slider-still-runs")
            check(changed["value"]==45 and float(changed["reading"])==45,"bad divider damaged an ordinary slider")
            check(len(calls)==1 and not result["blocked"] and not result["errors"],"fallback caused an extra call or runtime error")
            result["status"]="offline measured" if baseline else "offline passed"
            return result
        system="\n".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check("wipe" in system and Q not in system,"actual provider prompt lacks general comparison semantics")
        check(s["grip"] and LEFT in s["visible"] and RIGHT in s["visible"],"graph divider or author-supplied edition labels are missing")
        agree(s,40)
        check(s["realLayers"]==["left","right"],"both authored image variants are not actually painted at their respective sides")
        page.screenshot(path=str(folder/"initial-paired-frame.png"))
        # Start a real vertical movement on the divider itself. It must
        # hand over the gesture to the reading surface, not change the image.
        x,y=pixel(s,40,42)
        if touch:gesture((x,y),(x+1,y-112))
        else:page.mouse.move(x,y);page.mouse.wheel(0,112);page.wait_for_timeout(240)
        vertical=sample("vertical-reader-swipe-from-divider")
        agree(vertical,40)
        check(vertical["scroll"]>s["scroll"]+24,"divider captured a normal vertical swipe")
        center();s=sample("before-direct-horizontal-wipe");grab(s,70)
        chosen=sample("pointer-70-percent-left")
        agree(chosen,70)
        check(abs(chosen["scroll"]-s["scroll"])<=3 and chosen["realLayers"]==["left","right"],"horizontal compare moved the story or failed actual clipping")
        grab(chosen,0)
        zero=sample("all-right-by-native-pointer")
        agree(zero,0)
        check(zero["realLayers"]==["right","right"],"zero-width variant is still hit-testable or wrong variant survived")
        grab(zero,100)
        full=sample("all-left-by-native-pointer")
        agree(full,100)
        check(full["realLayers"]==["left","left"],"right side not truly hidden at the endpoint")
        grab(full,45);reversed_motion=sample("return-from-maximum")
        agree(reversed_motion,45)
        slider.press("ArrowRight");agree(sample("native-slider-key-defines-same-clip"),50)
        slider.press("End");agree(sample("keyboard-end"),100)
        slider.press("Home");agree(sample("keyboard-home"),0)
        for _ in range(9):slider.press("ArrowRight")
        equal=sample("keyboard-return-45");agree(equal,45)
        tap(scene.get_by_role("button",name="近看",exact=True));center()
        near=sample("near-suppresses-competing-wipe-gesture");agree(near,45,near=True)
        check(not grip.is_visible(),"wipe divider also responds during camera pan")
        tap(scene.get_by_role("button",name="退出近看",exact=True));center()
        restored=sample("near-close-restores-exact-divider");agree(restored,45);expect(grip).to_be_visible()
        tap(scene.get_by_role("button",name="标注",exact=True));center()
        brush=sample("ink-suppresses-competing-wipe-gesture");agree(brush,45)
        check(not grip.is_visible(),"wipe divider steals pencil input")
        tap(scene.get_by_role("button",name="标注",exact=True));center()
        end=sample("normal-gesture-returns-after-ink");agree(end,45);expect(grip).to_be_visible()
        check(len(calls)==1,"playing with compare sent an extra model call")
        memo.fill(NOTE);memo.blur();page.wait_for_timeout(370)
        page.reload(wait_until="domcontentloaded");enter();svg.wait_for();center()
        again=sample("same-save-reopens-original-40")
        agree(again,40);expect(memo).to_have_value(NOTE)
        grab(again,75);agree(sample("unchanged-permissions-before-confirmation"),75)
        limit=2
        cta.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(220)
        hit=cta.bounding_box();x,y=hit["x"]+hit["width"]/2,hit["y"]+hit["height"]/2
        h=page.touchscreen.tap if touch else page.mouse.click
        h(x,y);h(x,y)
        group.get_by_text(ACK,exact=True).first.wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden");page.wait_for_timeout(250)
        check(len(calls)==2,"double confirmation sent the request twice or missed it")
        sent=calls[-1]["messages"]
        player=json.loads(sent[-1]["content"])["玩家输入"]
        check(player.splitlines()==[ACTION,f"便条：{NOTE}"] and sum(m["content"].count(NOTE) for m in sent)==1,"graphic comparison selection leaked into confirmed player text")
        check([m["content"] for m in sent if m["role"]=="assistant" and HEAD in m["content"]]==[reply] and all(set(m)=={"role","content"} for m in sent),"history was rewritten by an ephemeral wipe")
        rows=receipts();result["receipts"]=rows
        check(len(rows)==1 and rows[0]["phase"]=="response-saved" and json.loads(rows[0]["submitted"])=={"行动":ACTION,"便条":NOTE},"explicit confirmation has no exact authorized receipt")
        check(all(set(room)<={"行动","便条",SIG} and room.get(SIG,0)==0 for room in (rows[0].get("state") or {}).values()),"surface split or camera data replaced an authored placeholder in the real save")
        check(not result["blocked"] and not result["errors"],"unexpected external attempt or runtime error")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:1250];page.screenshot(path=str(folder/"failure.png"))
        write(folder/"visible.txt",page.locator("body").inner_text()[-2400:])
    finally:
        result["mockPOSTs"]=len(calls);write(folder/"result.json",result);ctx.close()
        print(width,case,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append")
    p.add_argument("--case",default="full",choices=("full","invalid","passive"));p.add_argument("--baseline",action="store_true");p.add_argument("--visual-endpoints",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
        try:
            proof["chromium"]=browser.version
            for w in dict.fromkeys(a.width or (320,390,1440)):
                proof["rows"].append(run(browser,app,out,w,a.case,a.baseline,a.visual_endpoints));write(out/"report.json",proof)
        finally:browser.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","offline measured") for x in proof["rows"])))
if __name__=="__main__":main()

