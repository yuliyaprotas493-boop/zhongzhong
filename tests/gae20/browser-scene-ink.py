"""Offline genuine Chromium pointer gestures on a model-supplied Scene ink layer."""
import argparse,json,mimetypes,os,re,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="暴雨停后，浮桥边只剩一块旧巡堤图。我要先在图上划线标出绕开的积水，闲着看看浮标能挪到哪里，最后才决定。"
HEAD="水线上沿已经退过一条白杠，泥里掺着昨夜的芒草。"
TAIL="值班簿搁在栏杆上，纸张受潮，卷成一个角。"
ACK="我把纸压在水壶底。他折回去，将灯取了过来。"
NOTE="夜里不要解掉桥西侧的系绳"
CTA,ACTION="定下巡堤安排","巡堤按此决定"
FENCE=chr(96)*3
DRAFT_KEY="wanshi.genui.v2.block:"
def specimen(ink=True):
    props=dict(label="浮桥的旧巡堤图",presentation="explore",palette="mineral",framing="canvas",
      params=["x=31:10:90:1:浮标横移","y=42:12:70:1:浮标纵移"],handles=["x|y|移动浮标"],
      objects=["rect,5,8,90,64,p0","line,10,65,$x,$y,p1","line,13,25,91,25,p2","circle,$x,$y,3,p3","line,14,58,86,58,p2"],
      readouts=["离岸距离|sub($x;10)|格"])
    if ink:props["ink"]=True
    return dict(schema="wanshi-composition",version=1,state={"便条":"","行动":""},root=dict(type="Column",id="river",children=[
      dict(type="Scene",id="river-map",props=props),
      dict(type="Input",id="handoff",props=dict(name="便条",label="下一班留言",placeholder="下一班留言"),bind=dict(value={"state":"便条"})),
      dict(type="Button",id="confirm",props=dict(label=CTA,variant="primary",
        action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION)))),
    ]))
def response(ink=True):
    return HEAD+"\n"+FENCE+"wanshi-ui\n"+json.dumps(specimen(ink),ensure_ascii=False)+"\n"+FENCE+"\n"+TAIL+"\n"+"堤边的人缓缓将脚从积水里抽出来。\n"*3
def seed(page):
    data={
      "wanshi.saves.v1":json.dumps(dict(activeId="one",slots=[dict(id="one",name="巡堤",savedAt="2026-12-15T00:00:00Z",state=dict(
        genre="entertainment",phase="life",step=1,character={"姓名":"许渡"},stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),
        messages=[dict(role="assistant",content="桥栏的油漆有一片发白，像剩下来的潮水。",protocol=2,wireFraming=2)],
        decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={})
      ))]),ensure_ascii=False),
      "wanshi.apis.v1":json.dumps(dict(activeId="fixture",items=[dict(id="fixture",name="模拟",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)]))
    }
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")
def run(browser,app,out,width,baseline,passive,layerSelector,provisional):
    touch=width<500
    folder=out/((("baseline" if baseline else "passive" if passive else "wet-map")+f"-{width}"))
    folder.mkdir(mode=0o700)
    ctx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),is_mobile=touch,has_touch=touch,
      service_workers="block",accept_downloads=False)
    if not touch:ctx.grant_permissions(["clipboard-read","clipboard-write"],origin=BASE)
    page=ctx.new_page();page.set_default_timeout(6500)
    calls=[];limit=1;first=response(not passive)
    result=dict(width=width,baseline=baseline,passive=passive,status="failed",errors=[],blocked=[],samples=[],fixtureSha256=digest(first.encode()))
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:200]))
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
    page.add_init_script("""window.__inkEvents=[];for(const type of ['pointerdown','pointerup','pointermove','pointercancel','gotpointercapture','lostpointercapture','touchstart','touchend','touchcancel']) document.addEventListener(type,e=>{
      const p=e.changedTouches?.[0]??e;
      const target=document.elementFromPoint(p.clientX??0,p.clientY??0);
      const id=n=>n?.getAttribute?.('class')||n?.localName;
      window.__inkEvents.push({t:Math.round(performance.now()),type,x:p.clientX,y:p.clientY,
        target:id(e.target),hit:id(target),primary:e.isPrimary,kind:e.pointerType});
    },true)""")
    cdp=ctx.new_cdp_session(page)
    feed=page.locator(".feed:visible").first
    panel=feed.locator(".story-composition").first
    scene=panel.locator(".g-scene-wrap")
    svg=scene.locator("svg.g-scene-view")
    group=feed.locator(".assistant-group").last
    layer=scene.locator(layerSelector)
    marker=scene.get_by_role("button",name="标注",exact=True)
    undo=scene.get_by_role("button",name="撤回",exact=True)
    clear=scene.get_by_role("button",name="清空",exact=True)
    reset=scene.get_by_role("button",name="复原",exact=True)
    memo=panel.get_by_placeholder("下一班留言")
    submit=panel.get_by_role("button",name=CTA,exact=True)
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def centered():
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(235)
    def coords(sequence):
        return svg.evaluate("""(v,pts)=>pts.map(([x,y])=>{const q=new DOMPoint(x,y).matrixTransform(v.getScreenCTM());return [q.x,q.y]})""",sequence)
    def gesture(samples,between=None,cancel=False):
        screen=coords(samples)
        x,y=screen[0]
        viewport=page.evaluate("""([x,y])=>{
          const p=document.elementFromPoint(x,y),g=document.querySelector('.g-ink-target'), b=g?.getBoundingClientRect();
          return {hit:p?.getAttribute('class')||p?.localName,canvas:b&&[b.x,b.y,b.width,b.height],rect:g?.outerHTML.slice(0,270),x,y};
        }""",[x,y])
        result.setdefault("gestureStarts",[]).append(viewport)
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x,"y":y,"id":1}]})
        else:page.mouse.move(x,y);page.mouse.down()
        for i,(x,y) in enumerate(screen[1:],1):
            if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":x,"y":y,"id":1}]})
            else:page.mouse.move(x,y)
            page.wait_for_timeout(27)
            if between is not None and i==2:between()
        page.wait_for_timeout(55)
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchCancel" if cancel else "touchEnd","touchPoints":[]})
        else:page.mouse.up()
        page.wait_for_timeout(230)
        return screen
    def storage():
        return page.evaluate("(p)=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(p)).sort().map(k=>[k,localStorage.getItem(k)]))",DRAFT_KEY)
    def sample(tag):
        z=scene.evaluate("""(s,paths)=>{
          const m=s.querySelector('.g-scene-grip')?.transform.baseVal.getItem(0).matrix;
          const ink=s.querySelector(paths), v=s.querySelector('.g-scene-view');
          const lines=ink?[...ink.querySelectorAll('.g-ink-stroke')].map(n=>{
             const paths=[...n.querySelectorAll('path[d]')].map(p=>p.getAttribute('d'));
             return {d:paths[0],copies:paths.length,matched:!!paths[0]&&paths.every(p=>p===paths[0])};
          }):[];
          const b=v.getBoundingClientRect();
          return {xy:m?[m.e,m.f]:null,marks:lines,livePaths:ink?.querySelectorAll('path[d]').length??0,scroll:s.closest('.feed').scrollTop,
            layerHidden:ink?.getAttribute('aria-hidden'),vpos:[b.x,b.y,b.width,b.height],
            overflow:document.documentElement.scrollWidth>innerWidth};
        }""",layerSelector)
        z.update(stage=tag,posts=len(calls));result["samples"].append(z)
        check(not z["overflow"],"app gained horizontal overflow")
        return z
    def native_receipt():
        return page.evaluate("""async head=>{
          const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
          try {
            const get=(k)=>new Promise((resolve,reject)=>{const r=db.transaction('kv','readonly').objectStore('kv').get(k);r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
            const raw=await get('saves-record:v1:"one":messages:0');
            const p=typeof raw==='string'?JSON.parse(raw):raw;
            const receipts=p?.find(m=>m.role==='assistant'&&m.content.includes(head))?.compositions?.filter(x=>x.submitted);
            return receipts?.map(r=>({submitted:r.submitted,state:r.state,phase:r.lifeRequest?.phase}))??[];
          } finally{db.close()}
        }""",HEAD)
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1280);tap(page.locator(".send-btn:visible"))
        group.get_by_text(TAIL,exact=True).wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden")
        svg.wait_for()
        check(len(calls)==1 and Q in calls[0]["messages"][-1]["content"],"fixture request did not use the app's actual composer")
        centered();initial=sample("default-view")
        check(initial["xy"]==[31,42] and initial["marks"]==[],"scene position or ink drifted at first paint")
        if baseline or passive:
            check(not marker.count() and not undo.count() and not clear.count(),"ordinary scene acquired a compulsory drawing tool")
            page.screenshot(path=str(folder/"default-view.png"))
            check(not result["errors"] and not result["blocked"],"unexpected browser error or contact")
            result["status"]="baseline captured" if baseline else "offline passed"
            return result
        expect(marker).to_have_attribute("aria-pressed","false")
        s="".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        brief=re.search(r'\bink\s*[:=：]\s*true(.{0,215})',s)
        result["modelSupplied"]=bool(brief and all(word in brief.group(0) for word in ("标注","撤回","清空","不入确认","存档","模型请求")))
        check(Q not in s,"fixture-specific input entered system instructions")
        check(provisional or result["modelSupplied"],"the actual model prompt lacks the generic annotation capability")
        if touch:gesture([(83,64),(83,58),(83,50),(83,43),(83,34),(83,24),(83,17)])
        else:
            box=svg.bounding_box();page.mouse.move(box["x"]+box["width"]/2,box["y"]+box["height"]/2);page.mouse.wheel(0,210);page.wait_for_timeout(280)
        ordinary=sample("ordinary-scroll")
        check(ordinary["scroll"]>=initial["scroll"]+24 and not ordinary["marks"] and ordinary["xy"]==[31,42],"ink toggle off stole normal scrolling, drew, or moved the handle")
        draft=storage()
        tap(marker);expect(marker).to_have_attribute("aria-pressed","true");centered()
        started=sample("draw-mode")
        def live_mark():
            check(sample("live-while-down")["livePaths"]>0,"ink was not visible during a real held gesture")
        gesture([(31,42),(35,43),(40,44),(47,52),(52,55),(58,50),(65,42)],live_mark)
        stroke=sample("line")
        check(len(stroke["marks"])==1 and stroke["xy"]==[31,42],"one act should draw one mark, not commandeer the draggable pin")
        check(abs(stroke["scroll"]-started["scroll"])<3,"canvas dragged the page while drawing")
        check(stroke["layerHidden"]=="true","decorative ink entered assistive reading order")
        marker_signature=stroke["marks"][0]
        check(marker_signature["copies"]==2 and marker_signature["matched"],"ink edges and its visual support diverged")
        gesture([(70,32)])
        both=sample("line-and-spot")
        check(len(both["marks"])==2 and both["marks"][0]==marker_signature and both["marks"][1]!=marker_signature,"tap failed to leave one additional point")
        check(storage()==draft and len(calls)==1,"drawing wrote to draft or contacted the model")
        page.screenshot(path=str(folder/"hand-drawn.png"))
        tap(marker);expect(marker).to_have_attribute("aria-pressed","false");centered()
        closed=sample("pen-off-keeps-marks")
        check(closed["marks"]==both["marks"],"closing the pen discarded the sketch or renumbered existing marks")
        gesture([(31,42),(33,43),(35,45),(37,46),(40,47),(43,48),(44,49)])
        reposition=sample("pin-repositioned-with-ink")
        check(reposition["xy"]==[44,49] and reposition["marks"]==both["marks"],"pen and model point cannot coexist, or model parameter dragged annotations")
        check(storage()==draft and len(calls)==1,"drag/draw was mistaken for confirmation")
        tap(marker);expect(marker).to_have_attribute("aria-pressed","true")
        tap(undo);only=sample("undo")
        check(only["marks"]==[marker_signature],"undo removed other marks or restored a stale patch")
        tap(clear);check(sample("clear")["marks"]==[],"clear left old marks")
        tap(undo);check(sample("undo-clearing")["marks"]==[marker_signature],"one undo should recover the emptied sketch")
        tap(clear);check(sample("clear-again")["marks"]==[],"second clear left changes")
        centered();gesture([(41,25),(44,22),(47,20),(52,19),(55,20)])
        check(len(sample("new-after-clear")["marks"])==1,"paint stopped working after clear")
        tap(reset);resetScene=sample("reset")
        check(resetScene["xy"]==[31,42] and not resetScene["marks"],"reset didn't clear ink and restore authored coordinates")
        if marker.get_attribute("aria-pressed")!="true":tap(marker)
        centered();gesture([(42,27),(44,25),(48,21),(55,23)])
        after_diagonal=sample("diagonal-after-restore")
        check(len(after_diagonal["marks"])==1,"unable to draw a diagonal after restore")
        gesture([(71,62),(71,54),(71,48),(71,41),(71,34),(71,28),(71,20),(71,13)])
        lastmark=sample("long-vertical-while-drawing")
        check(len(lastmark["marks"])==2 and lastmark["marks"][0]==after_diagonal["marks"][0],"vertical stroke was stolen or distorted")
        check(abs(after_diagonal["scroll"]-lastmark["scroll"])<3,"drawing a vertical stroke scrolled the page")
        if touch:
            gesture([(21,52),(24,48),(29,45),(33,44)],cancel=True)
            check(sample("cancelled-stroke")["marks"]==lastmark["marks"],"aborted pointer left an accidental visible mark")
            gesture([(50,-3),(50,-8),(50,-15),(50,-24),(50,-32),(50,-41)])
            outside=sample("outside-drawing-area-still-scrolls")
            check(outside["marks"]==lastmark["marks"] and outside["scroll"]>=lastmark["scroll"]+24,"ink extends outside the canvas or blocks normal scrolling")
        selected=scene.evaluate("""el=>{
          const range=document.createRange();range.selectNodeContents(el);const s=getSelection();s.removeAllRanges();s.addRange(range);return s.toString();
        }""")
        check("浮桥的旧巡堤图" in selected and len(selected)<220 and not any(str(v) in selected for mark in lastmark["marks"] for v in (mark["d"],mark.get("points")) if v),"DOM copy emitted annotations")
        if not touch:
            page.keyboard.press("Control+c")
            pasted=page.evaluate("async()=>await navigator.clipboard.readText()")
            check("浮桥的旧巡堤图" in pasted and len(pasted)<260 and not any(str(v) in pasted for mark in lastmark["marks"] for v in (mark["d"],mark.get("points")) if v),"clipboard contained visual ink records")
        page.evaluate("getSelection().removeAllRanges()")
        memo.fill(NOTE);memo.blur();page.wait_for_timeout(370)
        write(folder/"pointer-events-before-reload.json",page.evaluate("()=>window.__inkEvents??[]"))
        page.reload(wait_until="domcontentloaded");enter();svg.wait_for();centered()
        recovered=sample("reload")
        check(not recovered["marks"] and recovered["xy"]==[31,42],"saved game rehydrated a temporary drawing")
        expect(marker).to_have_attribute("aria-pressed","false")
        expect(memo).to_have_value(NOTE)
        tap(marker);centered();gesture([(61,43),(64,39),(68,38),(72,42)])
        alive=sample("ink-visible-before-explicit-confirm")
        check(len(alive["marks"])==1 and len(calls)==1,"local pencil has an outbound action")
        limit=2
        submit.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(230)
        rect=submit.bounding_box();x=rect["x"]+rect["width"]/2;y=rect["y"]+rect["height"]/2
        handler=page.touchscreen.tap if touch else page.mouse.click
        handler(x,y);handler(x,y)
        group.get_by_text(ACK,exact=True).wait_for();page.locator(".stop-btn:visible").wait_for(state="hidden")
        check(len(calls)==2,"confirmation created multiple requests or never requested")
        messages=calls[1]["messages"];value=json.loads(messages[-1]["content"])["玩家输入"]
        check(value.splitlines()==[ACTION,f"便条：{NOTE}"] and sum(m["content"].count(NOTE) for m in messages)==1,"only player-confirmed text may leave")
        check([m["content"] for m in messages if m["role"]=="assistant" and HEAD in m["content"]]==[first] and all(set(m)=={"role","content"} for m in messages),"existing model output was polluted by ink state")
        page.wait_for_timeout(230)
        receipts=native_receipt();result["receipt"]=receipts
        check(len(receipts)==1 and receipts[0]["phase"]=="response-saved" and json.loads(receipts[0]["submitted"])=={"行动":ACTION,"便条":NOTE},"exactly one durable, authorized receipt required")
        check(all(set(room)<={"行动","便条"} for room in (receipts[0].get("state") or {}).values()),"annotation became a new save field")
        check(not result["errors"] and not result["blocked"],"unexpected browser error or attempted outbound access")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:900]
        if not page.is_closed():
            write(folder/"visible.txt",page.locator("body").inner_text()[-2350:])
            page.screenshot(path=str(folder/"failure.png"))
    finally:
        result["mockPOSTs"]=len(calls)
        if not page.is_closed():
            write(folder/"pointer-events.json",page.evaluate("()=>window.__inkEvents??[]"))
        write(folder/"result.json",result);ctx.close()
        print(width,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append")
    p.add_argument("--layer",default=".g-scene-ink");p.add_argument("--baseline",action="store_true");p.add_argument("--passive",action="store_true");p.add_argument("--provisional",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
        try:
            proof["chromium"]=b.version
            for w in dict.fromkeys(a.width or (320,390,1440)):
                proof["rows"].append(run(b,app,out,w,a.baseline,a.passive,a.layer,a.provisional))
                write(out/"report.json",proof)
        finally:b.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","baseline captured") for x in proof["rows"])))
if __name__=="__main__":main()

