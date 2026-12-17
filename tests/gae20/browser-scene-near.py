"""Offline real-input test for model-authored native Scene pins and camera. No provider/key is accessed."""
import argparse,json,math,mimetypes,os,re,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="修复工作间收来一块南门拆下的黄铜铭牌。先别抛光。我想从近处看看旧刻痕，再挑一个光位核对落款；最后给下一班留句话。"
HEAD="纸箱放在桌角。油纸撕开一点，底下露出一截被反复擦过的黄铜。"
TAIL="等玻璃上的灰落定，才从镜下把旧铭文抄进记录册。"
ACK="我把黄铜片向灯柱移了一寸，在纸角添上了工作间的日期。"
NOTE="先封存南门铭牌表面，别抛掉最后一划"
CTA,ACTION="提交本轮留档","南门铭文按现状留档"
MARKS=("左槽微光","中央深痕","右端落款")
COORDS=((26,35),(52,28),(74,52))
PVALS=(15,35,55)
OBS="斜光落下来，最后一划并没有连上前面的字。"
FENCE=chr(96)*3
DRAFT_KEY="wanshi.genui.v2.block:"
def lit(v):return {"literal":v}
def ref(k):return {"ref":k}
def op(k,*args):return {"op":k,"args":list(args)}
def specimen(case):
    props=dict(label="南门旧铭文",presentation="explore",framing="canvas",palette="mineral",
      params=["slant=25:5:65:10:斜照角度"],signals=["反光角|slant"],
      objects=[
        "rect,4,7,92,66,linear(0;0;1;1;0:#222c31;0.5:#3b413f;1:#24282a),round=1.5",
        "rect,14,19,72,42,linear(0;0;1;1;0:#9c794f;0.45:#bb9e70;1:#71634f),round=2",
        "rect,17,22,66,36,none,s=#ebcb99,w=0.3,round=1",
        "circle,52,40,1.4,#d5ae73",
        "line,20,37,79,36,#8d6d50,w=0.4","line,25,36,25,49,#4d4036,w=0.65",
        "line,39,33,42,41,#5a4536,w=0.65","line,41,42,49,42,#524032,w=0.65",
        "line,58,36,65,32,#5a463a,w=0.9","line,62,37,59,46,#4e4039,w=0.75",
        "line,71,49,75,47,#4e4039,w=0.54","line,75,49,76,53,#42362f,w=0.57",
        "ellipse,add(13;$slant),33,14,12,radial(0.5;0.5;0.5;0:#efcf93:0.46;1:#e9c994:0)",
        "circle,add(13;$slant),61,1.2,#e7c391",
      ])
    if case!="passive":
        props["lens"]=True
        props["spots"]=[f"slant,{v},{x},{y},{label}" for v,(x,y),label in zip(PVALS,COORDS,MARKS)]
        if case=="invalid":props["spots"][1]="slant,36,52,28,并不落在格点"
    return dict(schema="wanshi-composition",version=1,state={"反光角":0,"传话":"","行动":""},
        root=dict(type="Column",id="restoration",children=[
          dict(type="Scene",id="etched-board",props=props),
          dict(type="Metric",id="ambient",props=dict(label="铭面当前斜照",unit="度"),bind={"value":{"expression":ref("反光角")}}),
          dict(type="Text",id="last-cut",when=op("gte",ref("反光角"),lit(45)),props=dict(text=OBS)),
          dict(type="Input",id="final-note",props=dict(name="传话",label="给修复班的便笺",placeholder="给修复班的便笺"),bind=dict(value={"state":"传话"})),
          dict(type="Button",id="commit",props=dict(label=CTA,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION)))),
        ]))
BEFORE=("桌上只剩一把平锉和半支炭笔。师傅以前说，真正该记下的是磨损，不是让它看起来像刚铸好。"
        "我从架上取下一片干净玻璃，把纸铺在下面。谁把那条缝塞上了，我还没想起来。")
AFTER=("上一个修复员写过几字，开头是放在原处，字在纸沿翘了起来。有人随后补过漆，漆遮住一半，却又没有把它刮净。"
       "房间里没有钟。他把长桌推回窗下，等影子重新落到水盆背后。有人来问是否已经读出年份；我们还不急着应声。")
def response(case):
    return HEAD+"\n\n"+BEFORE+"\n\n"+FENCE+"wanshi-ui\n"+json.dumps(specimen(case),ensure_ascii=False)+"\n"+FENCE+"\n\n"+TAIL+"\n\n"+AFTER+"\n\n"+AFTER
def seed(page):
    pref=dict(activeId="fixture",items=[dict(id="fixture",name="验收",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)])
    state=dict(genre="treasure-expedition",phase="life",step=1,character={"姓名":"宋词"},
      stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),messages=[dict(role="assistant",content="工作间的灯柱还冷着。",protocol=2,wireFraming=2)],
      decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId="one",slots=[dict(id="one",name="修复工作间",savedAt="2026-12-15T00:00:00Z",state=state)])
    data={"wanshi.saves.v1":json.dumps(saves,ensure_ascii=False),"wanshi.apis.v1":json.dumps(pref)}
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")
def ready(browser,app,folder,width,reply,result):
    touch=width<500
    ctx=browser.new_context(viewport={"width":width,"height":790 if width==320 else 844 if touch else 900},
       is_mobile=touch,has_touch=touch,service_workers="block",accept_downloads=False)
    page=ctx.new_page();page.set_default_timeout(7300);seed(page)
    calls=[];limit=[1]
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:230]))
    def route(r):
        req=r.request;u=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            item=app if u.path=="/" else (app.parent/u.path.lstrip("/")).resolve()
            if item.is_relative_to(app.parent) and item.is_file():
                return r.fulfill(path=str(item),content_type=mimetypes.guess_type(item.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return r.fulfill(status=204,headers=headers)
            calls.append(req.post_data_json);write(folder/f"post-{len(calls)}.json",calls[-1])
            if len(calls)<=limit[0]:return r.fulfill(status=200,headers=headers,content_type="text/event-stream",body=QA["stream"](reply if len(calls)==1 else ACK))
        result["blocked"].append(req.method+" "+str(u.hostname));return r.abort()
    ctx.route("**/*",route)
    return ctx,page,calls,limit

def run(browser,app,out,width,case,controls,baseline):
    folder=out/f"{case}-{width}";folder.mkdir(mode=0o700)
    reply=response(case);touch=width<500
    result=dict(width=width,case=case,status="failed",errors=[],blocked=[],samples=[],fixtureSha256=digest(reply.encode()))
    ctx,page,calls,limit=ready(browser,app,folder,width,reply,result)
    cdp=ctx.new_cdp_session(page)
    feed=page.locator(".feed:visible").first
    panel=feed.locator(".story-composition").first
    group=feed.locator(".assistant-group").last
    scene=panel.locator(".g-scene-wrap").first
    svg=scene.locator("svg.g-scene-view")
    slider=scene.get_by_role("slider",name="斜照角度",exact=True)
    memo=panel.get_by_placeholder("给修复班的便笺")
    cta=panel.get_by_role("button",name=CTA,exact=True)
    lens=scene.get_by_role("button",name=controls["lens"],exact=True)
    close=scene.get_by_role("button",name=controls["close"],exact=True)
    reset_view=scene.get_by_role("button",name=controls["reset"],exact=True)
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def center():
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})")
        page.wait_for_timeout(110)
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def graphic(i):
        return svg.locator(".g-scene-spot").nth(i)
    def option(i):
        return scene.locator(".g-scene-spots").get_by_role("button",name=MARKS[i],exact=True)
    def sample(tag):
        page.wait_for_timeout(100)
        s=panel.evaluate("""root=>{
          const g=root.querySelector('.g-scene-wrap'),v=g?.querySelector('svg.g-scene-view'),
            anchor=v?.querySelector('circle[cx="52"][cy="40"][r="1.4"]'),
            ray=v?.querySelector('circle[cy="61"][r="1.2"]'), cam=anchor?.getScreenCTM();
          const pose=cam?[cam.a,cam.b,cam.c,cam.d,cam.e,cam.f]:null;
          const b=v?.getBoundingClientRect(),f=g?.closest('.feed');
          const names=nodes=>[...nodes].map(p=>({
            label:p.getAttribute('aria-label')||p.textContent.trim(),selected:p.getAttribute('aria-pressed'),
            disabled: p.matches(':disabled')||p.getAttribute('aria-disabled')==='true'||p.closest('[inert]')!==null,
            css:getComputedStyle(p).pointerEvents,tab:p.getAttribute('tabindex')
          }));
          return {pose,viewBox:v?.getAttribute('viewBox'),canvas:b&&[b.x,b.y,b.width,b.height],
            dt:f?.scrollTop,bottom:f&&f.scrollHeight-f.clientHeight-f.scrollTop,
            parameter:Number(g?.querySelector('input[aria-label="斜照角度"]')?.value),
            reading:root.querySelector('.g-metric-value')?.textContent.trim(), ray:Number(ray?.getAttribute('cx')),
            text:[...root.querySelectorAll('.g-text')].map(n=>n.innerText), visible:root.innerText,
            pins:names(v?.querySelectorAll('.g-scene-spot')??[]), choices:names(g?.querySelectorAll('.g-scene-spot-button')??[]),
            overflow:document.documentElement.scrollWidth>innerWidth,zoomNative:window.visualViewport?.scale};
        }""")
        s.update(stage=tag,mockPosts=len(calls));result["samples"].append(s)
        check(s["pose"] is not None,"static vector anchor or actual camera is absent")
        check(not s["overflow"] and abs(s["zoomNative"]-1)<.015,"scene gesture caused page zoom or overflow")
        return s
    def agree(s,v,armed=False):
        check((s["parameter"],float(s["reading"]),s["ray"])==(v,v,v+13),f"{s['stage']}: expected {v} for physical light, parameter and metric, saw {(s['parameter'],s['reading'],s['ray'])}")
        check((OBS in s["text"])==(v>=45),"same-frame authored Text.when disagrees with scene parameter")
        if case=="full" and not baseline:
            for kind in ("choices",) if armed else ("pins","choices"):
                check(len(s[kind])==len(MARKS) and [p["label"] for p in s[kind]]==list(MARKS),"authored map choices missing or reordered")
                check([p["selected"] for p in s[kind]]==["true" if j==v else "false" for j in PVALS],"spatial and text choice indicators disagree")
        check(not any(x in s["visible"] for x in ("wanshi-ui",'"signals"','"spots"','slant,35','反光角|slant')),"model source protocol is visible to the reader")
    def touch_points(typ,points):
        cdp.send("Input.dispatchTouchEvent",{"type":typ,"touchPoints":[{"x":x,"y":y,"id":i+1} for i,(x,y) in enumerate(points)]})
    def drag(a,b):
        if touch:touch_points("touchStart",[a])
        else:page.mouse.move(*a);page.mouse.down()
        for n in range(1,11):
            x=a[0]+(b[0]-a[0])*n/10;y=a[1]+(b[1]-a[1])*n/10
            if touch:touch_points("touchMove",[(x,y)])
            else:page.mouse.move(x,y)
            page.wait_for_timeout(31)
        if touch:touch_points("touchEnd",[])
        else:page.mouse.up()
        page.wait_for_timeout(220)
    def pinch(x,y):
        for j in range(12):
            span=22+18*j/11; done=[(x-span,y),(x+span,y)]
            if j==0:touch_points("touchStart",done)
            else:touch_points("touchMove",done)
            page.wait_for_timeout(41)
        touch_points("touchEnd",[]);page.wait_for_timeout(160)
    def point_hit(loc):
        # Act on the SVG group using its actual painted centre, not JS dispatch.
        p=loc.evaluate("""e=>{const b=e.getBoundingClientRect(),x=(b.left+b.right)/2,y=(b.top+b.bottom)/2;
          const k=document.elementFromPoint(x,y);return {x,y,hit:k===e||e.contains(k),name:k?.getAttribute('aria-label')||k?.localName};}""")
        result.setdefault("pointHits",[]).append(p)
        return p
    def physical_click(x,y):
        (page.touchscreen.tap if touch else page.mouse.click)(x,y)
    def storage():
        return page.evaluate("(p)=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith(p)).sort().map(k=>[k,localStorage.getItem(k)]))",DRAFT_KEY)
    def native_receipt():
        return page.evaluate("""async head=>{
           const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('wanshi');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
           try{const raw=await new Promise((resolve,reject)=>{const r=db.transaction('kv','readonly').objectStore('kv').get('saves-record:v1:"one":messages:0');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)});
             const m=(typeof raw==='string'?JSON.parse(raw):raw)?.find(m=>m.role==='assistant'&&m.content.includes(head));
             return (m?.compositions??[]).filter(c=>c.submitted).map(c=>({submitted:c.submitted,state:c.state,phase:c.lifeRequest?.phase}));
           }finally{db.close()}
         }""",HEAD)
    def same_viz(a,b,eps=1.4): 
        return all(abs(x-y)<eps for x,y in zip(a["pose"],b["pose"]))
    def local_point(s,px,py):
        a,b,c,d,e,f=s["pose"];det=a*d-b*c
        return ((d*(px-e)-c*(py-f))/det,(a*(py-f)-b*(px-e))/det)
    def delta_scale(a,b):return math.hypot(*b["pose"][:2])/math.hypot(*a["pose"][:2])
    def zoom_home_by_double_click(s):
        x,y,w,h=s["canvas"];px=x+.54*w;py=y+.38*h
        if touch:
            physical_click(px,py);page.wait_for_timeout(80);physical_click(px,py)
        else:page.mouse.dblclick(px,py,delay=50)
        page.wait_for_timeout(170)

    def range_at(s,fracx,fracy):
        x,y,w,h=s["canvas"];return x+w*fracx,y+h*fracy
    def viewport_drag(s,dx=0,dy=-84,outside=False):
        x,y,w,h=s["canvas"]
        p=(x+w*.52,y-14) if outside else (x+w*.53,y+h*.66)
        if touch:drag(p,(p[0]+dx,p[1]+dy))
        else:
            page.mouse.move(*p);page.mouse.wheel(0,abs(dy));page.wait_for_timeout(240)
    def compare_cam(a,b,eps=1.8):
        av=a["pose"][:4]+[a["pose"][4]-a["canvas"][0],a["pose"][5]-a["canvas"][1]]
        bv=b["pose"][:4]+[b["pose"][4]-b["canvas"][0],b["pose"][5]-b["canvas"][1]]
        return all(abs(x-y)<eps for x,y in zip(av,bv)) and abs(delta_scale(a,b)-1)<.02

    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1270);tap(page.locator(".send-btn:visible"))
        group.get_by_text(TAIL,exact=True).first.wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden");svg.wait_for()
        initial=sample("whole-plate-at-entry");agree(initial,25)
        check(len(calls)==1 and Q in calls[0]["messages"][-1]["content"],"browser fixture never passed through product request path")
        check(HEAD in feed.inner_text() and TAIL in feed.inner_text(),"scene moved out of narrative")
        if baseline or case=="passive":
            check(not lens.count() and not initial["pins"] and not initial["choices"],"old/ordinary scenes have a mandatory lens or discovery targets")
            result["status"]="offline measured" if baseline else "offline passed"
            return result
        system="\n".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check("lens" in system and "spots" in system and Q not in system,"real first production request does not teach generic lens/spot authoring")
        lens.wait_for()
        if case=="invalid":
            check(not initial["pins"] and not initial["choices"],"bad protocol created a partially active affordance")
            slider.press("ArrowRight");agree(sample("malformed-pins-do-not-disable-slider"),35)
            check(len(calls)==1 and not result["errors"] and not result["blocked"],"single invalid coordinate disrupted app or contacted a service")
            result["status"]="offline passed"
            return result
        draft=storage()
        center();default=sample("native-reading-before-explicit-lens")
        viewport_drag(default)
        passive=sample("default-swipe-remains-reader-scroll")
        check(passive["dt"]>default["dt"]+25 and compare_cam(default,passive),"non-activated map grabbed vertical reading gesture")
        center()
        pin=graphic(2);expect(pin).to_have_attribute("aria-label",MARKS[2])
        shot=point_hit(pin);check(shot["hit"],"the visible map pin cannot receive a real input")
        physical_click(shot["x"],shot["y"])
        agree(sample("map-pin-updates-lensless-light"),55)
        tap(option(0));agree(sample("equivalent-caption-updates-pin-and-light"),15)
        if not touch:
            pin=graphic(1);pin.focus();pin.press("Enter")
            agree(sample("svg-pin-is-keyboard-operable"),35)
            option(0).focus();option(0).press("Space")
            agree(sample("caption-space-has-same-effect"),15)
        pinpos=sample("selected-pin-before-camera")
        tap(lens);center();armed=sample("lens-enabled-only-explicitly")
        agree(armed,15,armed=True)
        check(abs(delta_scale(pinpos,armed)-1.6)<.04,"explicit near mode did not start at the intended gentle 1.6× magnification")
        expect(option(2)).to_be_disabled()
        check(not svg.locator(".g-scene-spot").count(),"painting or direct near view left active pins in the drawing")
        gx,gy=COORDS[2]
        a,b,c,d,e,f=armed["pose"]
        physical_click(a*gx+c*gy+e,b*gx+d*gy+f)
        agree(sample("armed-map-click-is-camera-only"),15,armed=True)
        if touch:
            center();base=sample("before-two-finger-midpoint")
            px,py=range_at(base,.56,.52);mp_before=local_point(base,px,py);pinch(px,py)
            magnified=sample("after-real-two-finger-expansion")
            agree(magnified,15,armed=True)
            check(delta_scale(base,magnified)>1.27,"two-finger movement did not magnify actual vector geometry")
            check(abs(base["dt"]-magnified["dt"])<=3,"pinching moved the story")
            mp_after=local_point(magnified,px,py)
            result["anchorDrift"]={"before":mp_before,"after":mp_after,"distanceSvg":math.dist(mp_before,mp_after)}
            check(math.dist(mp_before,mp_after)<2.1,"the off-centre midpoint dragged away from its actual landmark")
        else:
            base=sample("before-keyboard-lens")
            regional=scene.locator(controls["target"]).first
            regional.focus()
            regional.press("Shift+Equal")
            magnified=sample("after-keyboard-plus")
            check(delta_scale(base,magnified)>1.08,"keyboard equivalent did not zoom the actual drawing")
            regional.press("ArrowRight")
            panned=sample("after-keyboard-direction")
            check(abs(panned["pose"][4]-magnified["pose"][4])>4,"keyboard zoom worked but directional equivalent did not pan")
            regional.press("Minus")
            lesser=sample("after-keyboard-minus")
            check(delta_scale(lesser,panned)>1.08,"keyboard minus did not reduce scale")
            regional.press("Digit0")
            home=sample("after-keyboard-zero")
            check(compare_cam(default,home),"keyboard zero did not return to original camera")
            regional.press("Shift+Equal");regional.press("Shift+Equal")
            magnified=sample("zoom-before-real-mouse-pan")
        center();panbase=sample("before-single-pointer-camera-pan")
        px,py=range_at(panbase,.50,.57)
        drag((px,py),(px+35,py-30))
        panned=sample("after-single-pointer-camera-pan")
        agree(panned,15,armed=True)
        check(abs(delta_scale(panbase,panned)-1)<.035,"panning altered camera magnification")
        check(abs(panbase["dt"]-panned["dt"])<=3 and abs(panned["pose"][4]-panbase["pose"][4])>9 and abs(panned["pose"][5]-panbase["pose"][5])>9,"real drag failed to move image independently of the story")
        page.screenshot(path=str(folder/"close-view-after-pan.png"))
        viewport_drag(panned,outside=True)
        around=sample("scroll-outside-even-while-near")
        check(around["dt"]>panned["dt"]+25 and compare_cam(around,panned),"near mode intercepted scrolling that started outside the SVG")
        center();before_home=sample("before-double-click-recenter")
        zoom_home_by_double_click(before_home)
        recentered=sample("native-double-click-returns-to-whole-view")
        agree(recentered,15,armed=True)
        check(compare_cam(default,recentered),"double tap or mouse double click did not restore the original camera")
        if touch:
            # At whole view no one-finger camera pan is possible. The next
            # vertical stroke must scroll prose even if the toolbar is offscreen.
            direction=-84 if recentered["bottom"]>=66 else 84
            rx,ry=range_at(recentered,.48,.51)
            drag((rx,ry),(rx,ry+direction))
            reading=sample("one-finger-reading-at-whole-view")
            check((reading["dt"]-recentered["dt"])*direction < -25*abs(direction) and compare_cam(recentered,reading),
              "whole-view camera trapped the vertical reading gesture")
            center();recentered=sample("whole-view-still-armed")
            px,py=range_at(recentered,.51,.49);pinch(px,py)
        else:
            scene.locator(controls["target"]).first.press("Shift+Equal")
        check(delta_scale(recentered,sample("second-zoom-before-explicit-close"))>1.06,"camera did not reactivate after a reset")
        if touch:tap(close)
        else:scene.locator(controls["target"]).first.press("Escape")
        center()
        closed=sample("lens-closed-original-scale")
        agree(closed,15)
        check(compare_cam(default,closed) and not closed["choices"][2]["disabled"],"closing camera leaves the canvas zoomed or the authored path blocked")
        expect(lens).to_be_visible()
        tap(option(2));agree(sample("reader-can-select-again-after-camera-close"),55)
        check(storage()==draft and len(calls)==1,"camera or pin choices became written player state or model work")
        memo.fill(NOTE);memo.blur();page.wait_for_timeout(380)
        page.reload(wait_until="domcontentloaded");enter();svg.wait_for();center()
        after_reload=sample("same-save-reload-resets-only-exploration")
        check(compare_cam(default,after_reload),"a transient camera reappeared after loading the save")
        agree(after_reload,25);expect(memo).to_have_value(NOTE)
        tap(option(2));agree(sample("valid-opt-in-just-before-confirm"),55)
        limit[0]=2
        cta.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(200)
        rect=cta.bounding_box();x=rect["x"]+rect["width"]/2;y=rect["y"]+rect["height"]/2
        physical_click(x,y);physical_click(x,y)
        group.get_by_text(ACK,exact=True).first.wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden");page.wait_for_timeout(240)
        check(len(calls)==2,"confirm sent another request or never sent")
        sent=calls[1]["messages"];incoming=json.loads(sent[-1]["content"])["玩家输入"]
        check(incoming.splitlines()==[ACTION,f"传话：{NOTE}"] and sum(m["content"].count(NOTE) for m in sent)==1,"anything other than the explicit player approval was taken as confirmed")
        check([m["content"] for m in sent if m["role"]=="assistant" and HEAD in m["content"]]==[reply] and all(set(m)=={"role","content"} for m in sent),"already-authored source/history was rewritten by a camera lens or spot")
        receipts=native_receipt();result["receipt"]=receipts
        check(len(receipts)==1 and receipts[0]["phase"]=="response-saved" and json.loads(receipts[0]["submitted"])=={"行动":ACTION,"传话":NOTE},"one confirmed real database receipt should only record explicit choice and note")
        check(all(set(room)<={"行动","传话","反光角"} and room.get("反光角",0)==0 for room in (receipts[0].get("state") or {}).values()),"camera state or a live display value replaced the zero authored placeholder in the durable receipt")
        check(not result["errors"] and not result["blocked"],"unexpected page errors or external attempts")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:1250];page.screenshot(path=str(folder/"failure.png"))
        write(folder/"visible.txt",page.locator("body").inner_text()[-2200:])
    finally:
        result["mockPOSTs"]=len(calls);write(folder/"result.json",result);ctx.close()
        print(width,case,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append")
    p.add_argument("--case",default="full",choices=("full","invalid","passive"))
    p.add_argument("--open-label",default="近看");p.add_argument("--close-label",default="退出近看")
    p.add_argument("--reset-label",default="恢复全图");p.add_argument("--target",default='svg.g-scene-view[tabindex="0"]')
    p.add_argument("--baseline",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
      browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        proof["chromium"]=browser.version
        for w in dict.fromkeys(a.width or (320,390,1440)):
            proof["rows"].append(run(browser,app,out,w,a.case,dict(lens=a.open_label,close=a.close_label,reset=a.reset_label,target=a.target),a.baseline))
            write(out/"report.json",proof)
      finally:browser.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","offline measured") for x in proof["rows"])))
if __name__=="__main__":main()

