"""Independent reader-scale for the jump control. Local synthetic SSE only."""
import argparse,json,math,mimetypes,os,re,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect,sync_playwright

QA=runpy.run_path(str(Path(__file__).with_name("browser-actions.py")))
BASE,POST,digest,write,check=[QA[k] for k in ("BASE","POST","digest","write","check")]
Q="科考队要在山站等天光，我接过最后一班。窗上全是水汽。我能不能在交班前分清哪一道是山，哪一道只是雾？"
HEAD="他伸手在窗上擦了一下。近处的纹路散开了，最远那一道却没有随指尖挪动。"
TAIL="上一班的灯还亮着。再过一会儿，就能把山的位置还给白天。"
ACK="他把我的纸折了一下，夹在值班簿最末一页。"
NOTE="把没有移动的一道留给白班"
CTA,ACTION="留在值班簿","留下窗沿的交班观察"
FENCE=chr(96)*3
DRAFT_KEY="wanshi.genui.v2.block:"
def seed(page):
    data={
      "wanshi.saves.v1":json.dumps(dict(activeId="one",slots=[dict(id="one",name="山站",savedAt="2026-12-15T00:00:00Z",state=dict(
        genre="treasure-expedition",phase="life",step=1,character={"姓名":"齐霜"},stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),
        messages=[dict(role="assistant",content="调匀的水漫过木槽，露出一点白纸屑。",protocol=2,wireFraming=2)],
        decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={})
      ))]),ensure_ascii=False),
      "wanshi.apis.v1":json.dumps(dict(activeId="fixture",items=[dict(id="fixture",name="模拟",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)]))
    }
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")
CONTROL="雾的厚薄"
FENCE=chr(96)*3
def response():
    # Colors are semantic in this illustration, not new defaults for the renderer.
    primary="add(add(49;neg(mul(11;sin(mul(206;$u)))));mul(6;sub(noise(71;mul(4.2;$u));0.5)))"
    near="add(add(add(47;mul(0.72;$i));neg(mul(7;sin(mul(212;$u)))));mul($mist;sub(noise(add(41;$i);add(mul(3.2;$u);mul(.32;$scene_time)));0.5)))"
    x="add(7;mul(86;$u))"
    art=dict(label="窗沿的一笔",presentation="explore",framing="canvas",ink=True,
       params=["mist=8:2:20:1:"+CONTROL],tracks=["clock=on","duration=5","step=0.5"],
       objects=[
         "rect,4,5,92,69,linear(0;0;0;1;0:#192b38;0.55:#344c54;1:#55736a),round=1.2",
         "ellipse,72,25,14,13,radial(0.5;0.5;0.5;0:#dac6ab:0.34;1:#b5b7a4:0)",
         "circle,72,24,1.7,#e4d0ac,o=0.85",
         "path,M 4 56|Q 24 43 38 42|Q 51 36 63 41|Q 77 50 96 46|L 96 74|L 4 74|Z,#263d43",
         "path,M 4 65|Q 21 62 29 53|Q 38 44 50 45|Q 67 57 96 57|L 96 74|L 4 74|Z,#20353b",
         f"repeat:18:trace,128,{x},{near},#a1b8b5,w=0.15,o=0.24",
         f"trace,128,{x},{primary},#f0deba,w=0.38,o=0.91"
       ])
    frame=dict(schema="wanshi-composition",version=1,state={"交班备注":"","行动":""},root=dict(type="Column",id="station-window",children=[
      dict(type="Scene",id="sky",props=art),
      dict(type="Text",id="clue",props=dict(text="最亮的线没有动。其余的薄纹，随雾挪开。")),
      dict(type="Input",id="note",props=dict(name="交班备注",label="给下一班",placeholder="给下一班"),bind=dict(value={"state":"交班备注"})),
      dict(type="Button",id="finish",props=dict(label=CTA,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION)))),
    ]))
    return HEAD+"\n\n"+FENCE+"wanshi-ui\n"+json.dumps(frame,ensure_ascii=False)+"\n"+FENCE+"\n\n"+TAIL

BEFORE = (
  "值守簿翻开在去年的最后一页，压住纸脚的是一把没有齿的钥匙。钟比实际时间快一刻，他说山顶的钟总该替人着急一些。"
  "昨晚的无线电一直没开，铁壳上落了薄薄一层白霜。站里的人经过，都把手放上去摸一摸，好像那声音还从里面过。"
  "山门外的杉木只剩三棵，不高，松着枝子，倒比廊上钉死的风绳站得稳。",
  "我翻到他最后画的那道线。先是又粗又黑的一段，随后手像让冷风扎了一下，轻轻往上提。"
  "旁边写了两个小字：不明。不是忘记了，是还没看清。他那一班没有人替，就一直等到早上。",
  "今天也看不见望台下面的栈桥。我俯身贴近玻璃，窗上的水珠沿着旧漆往下走了一寸。"
  "远处那一道反而不动，像昨夜有人用指甲在黑纸背上刮出的一笔。先留着不管，让雾自己再过一遍。",
)
AFTER = (
  "雾里有车上来。轮胎碾过碎石，响了一阵就停了；司机没有马上开门，先打灭顶灯。"
  "那会儿屋里也恰好静，只有登记台下的暖水瓶喀一声松开了木塞。",
  "这不是第一天进山，也不会是最后一天。可我想起出门时，领队把唯一一支好写的笔递给我。"
  "他没说‘把事情记全’，只说拿出笔来想一想，哪些是眼睛看见的，哪些还没有看见。",
  "我把那句不动的线留在纸上。别的先不写。看天许久，左边的雾仍从谷口沿着木屋缓缓移上来。"
  "屋顶一块松瓦响了两下，有人披着旧毯下床去扶。山本身没有发出声音。",
  "后来，纸上多了一处手指叠过的折痕。等风吹走窗上的最后一层白气，它也还在。"
  "我合上簿子，把椅背让给来换班的人，听他慢慢念出墙上的时间。",
)
END="白班的人到了。他没有问我山里藏着什么，只问那条不动的线该写到哪一格。"
def long_response():
    old=response()
    before=HEAD+"\n\n"+"\n\n".join(BEFORE)+"\n\n"
    after=TAIL+"\n\n"+"\n\n".join(AFTER)+"\n\n"+END
    return old.replace(HEAD+"\n\n",before,1).replace(TAIL,after,1)
DOM_RANGE=r"""
(args)=>{
 const feed=document.querySelector(".tab-pane.pane-settled .feed")??document.querySelector('.tab-pane .feed');
 const jump=document.querySelector(args.selector);
 const vb=feed?.getBoundingClientRect();
 const box=q=>q?[q.left,q.top,q.right,q.bottom]:null;
 const v=jump?.getBoundingClientRect();
 const cs=jump?getComputedStyle(jump):null;
 const isVisible=!!v&&v.width>0&&v.height>0&&jump.getAttribute("aria-hidden")!=="true"&&cs.visibility!=="hidden"&&Number(cs.opacity)>=0.55;
 const midX=v?(v.left+v.right)/2:0,midY=v?(v.top+v.bottom)/2:0;
 const radius=v?Math.min(v.width,v.height)/2:0;
 const round=!!v&&Number.parseFloat(cs.borderTopLeftRadius) >= Math.min(v.width,v.height)/2 - .5;
 const cap=(n,a,b)=>Math.max(a,Math.min(b,n));
 const seen=r=>r&&vb&&r.right>0&&r.left<innerWidth&&r.bottom>vb.top&&r.top<vb.bottom;
 const intersect=r=>isVisible&&r.right>v.left&&r.left<v.right&&r.bottom>v.top&&r.top<v.bottom&&
     (!round||(midX-cap(midX,r.left,r.right))**2+(midY-cap(midY,r.top,r.bottom))**2<radius**2);
 const pick=r=>[cap(midX,r.left+.15,r.right-.15),cap(midY,r.top+.15,r.bottom-.15)];
 const point=(x,y)=>document.elementFromPoint(x,y)?.closest(args.selector)===jump;
 const visible=el=>el.getClientRects().length&&getComputedStyle(el).visibility!=="hidden";
 const text=[],controls=[],covers=[];
 if(isVisible&&feed){
   const range=document.createRange();
   const walker=document.createTreeWalker(feed,NodeFilter.SHOW_TEXT);
   for(let n=walker.nextNode();n;n=walker.nextNode()){
    const el=n.parentElement, data=n.nodeValue??"";
    if(!el||!data.trim()||!el.closest(".prose-para,.g-text,.g-scene-caption,.rich-heading")
       ||el.closest("[aria-hidden=true],.g-ink-tools"))continue;
    range.selectNodeContents(n);
    if(![...range.getClientRects()].some(r=>seen(r)&&intersect(r)))continue;
    let offset=0;
    for(const ch of data){
      const next=offset+ch.length;
      if(!ch.trim()){offset=next;continue;}
      range.setStart(n,offset);range.setEnd(n,next);
      for(const r of range.getClientRects()){
       if(!seen(r)||!intersect(r))continue;
       const [x,y]=pick(r);
       const stack=document.elementsFromPoint(x,y);
       if(point(x,y)&&stack.some(under=>under===el||el.contains(under))){
        text.push({ch,lineY:Math.round(r.top),left:Math.round(r.left),
          fragment:data.slice(Math.max(0,offset-16),Math.min(data.length,next+16)),
          cls:el.className,insideScene:!!el.closest(".story-composition")});
       }
      }
      offset=next;
    }
   }
   for(const el of document.querySelectorAll(".feed :is(input,textarea,select,button,[role=slider],.g-scene-grip),.story-bar button,.composer button")){
     if(el===jump||jump.contains(el)||!visible(el)||el.closest("[inert],[aria-hidden=true]"))continue;
     const r=el.getBoundingClientRect();
     if(!intersect(r))continue;
     const [x,y]=pick(r);
     const underneath=document.elementsFromPoint(x,y).some(n=>n===el||el.contains(n));
     const item={label:el.getAttribute('aria-label')||el.innerText||el.getAttribute('title')||el.localName,
       box:box(r),region:el.closest('.story-composition')?'scene':el.closest('.composer')?'composer':el.closest('.story-bar')?'header':'reader',
       nativeDisabled:el.matches(':disabled'),actualHit:point(x,y),underneath};
     controls.push(item);
     if(item.actualHit&&item.underneath&&!item.nativeDisabled)covers.push(item);
   }
 }
 const scene=feed?.querySelector(".g-scene-wrap");
 return {scroll: feed?.scrollTop, distance:feed?feed.scrollHeight-feed.clientHeight-feed.scrollTop:null,
   arrow:box(v),jumpVisible:isVisible,head:box(scene?.querySelector(".g-scene-caption")?.getBoundingClientRect()),
   canvas:box(scene?.querySelector(".g-scene-view")?.getBoundingClientRect()),
   viewport:[innerWidth,innerHeight], text, controls, actionableBlocked:covers};
}
"""
def run(browser,app,out,width,selector,expect_clean):
    touch=width<500; folder=out/f"reader-{width}";folder.mkdir(mode=0o700)
    ctx=browser.new_context(viewport={"width":width,"height":790 if width==320 else 844 if touch else 900},
       is_mobile=touch,has_touch=touch,service_workers="block",accept_downloads=False)
    page=ctx.new_page();page.set_default_timeout(7500);seed(page)
    cdp=ctx.new_cdp_session(page)
    calls=[];body=long_response()
    result=dict(status="failed",width=width,synthetic=True,actualModel=False,actualDevices=False,fixtureSha256=digest(body.encode()),
      errors=[],blocked=[],samples=[],interactions={})
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:220]))
    def route(r):
        req=r.request;url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return r.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return r.fulfill(status=204,headers=headers)
            calls.append(req.post_data_json)
            if len(calls)==1:return r.fulfill(status=200,headers=headers,content_type="text/event-stream",body=QA["stream"](body))
        result["blocked"].append(req.method+" "+str(url.hostname));return r.abort()
    ctx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    jump=page.locator(selector).first
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def snapshot(stage):
        r=page.evaluate(DOM_RANGE,{"selector":selector})
        r["stage"]=stage;result["samples"].append(r);return r
    def native_scroll_up(amount):
        x=min(width*.20,72)
        if touch:
            start=220 if width<500 else 275
            end=start+min(amount,340)
            cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x,"y":start,"id":1}]})
            for i in range(1,10):
                y=start+(end-start)*i/9
                cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":x,"y":y,"id":1}]})
                page.wait_for_timeout(31)
            cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        else:
            # Inside the live reading column, never over header controls.
            bbox=feed.bounding_box()
            page.mouse.move(bbox["x"]+bbox["width"]*.23,bbox["y"]+bbox["height"]*.43)
            page.mouse.wheel(0,-amount)
        page.wait_for_timeout(325)
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1280);tap(page.locator(".send-btn:visible"))
        feed.locator(".assistant-group").last.get_by_text(END,exact=False).first.wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden")
        page.wait_for_timeout(580)
        beginning=snapshot("latest-before-reading")
        check(len(calls)==1 and beginning["distance"]<12,"beginning did not naturally finish at the latest response")
        saw_arrow=saw_scene=saw_first_prose=False
        text_path=control_path=False
        for i in range(24):
            old=result["samples"][-1]
            amount=115 if old.get("canvas") is None or old["canvas"][1]<inner_screen_lower(old) else 73
            native_scroll_up(amount)
            s=snapshot("native-up-"+str(i+1))
            saw_arrow|=s["jumpVisible"]
            c=s.get("canvas")
            saw_scene|=bool(c and c[1]<s["viewport"][1]*.63 and c[3]>s["viewport"][1]*.28)
            saw_first_prose|=bool(c and c[1]>s["viewport"][1]*.55 and s["scroll"]<beginning["scroll"]-150)
            if s["text"] and not text_path:
                page.screenshot(path=str(folder/"arrow-covers-text.png"));text_path=True
            if s["actionableBlocked"] and not control_path:
                page.screenshot(path=str(folder/"arrow-blocks-control.png"));control_path=True
            if (saw_arrow and saw_scene and saw_first_prose and s["scroll"]<70) or (i>3 and s["scroll"]<=3):break
        result["landmarks"]=dict(arrow=saw_arrow,scene=saw_scene,firstProse=saw_first_prose)
        check(saw_arrow and saw_scene and saw_first_prose and result["samples"][-1]["scroll"]<beginning["scroll"]-150,
          "native reading gesture never exercised all host landmarks")
        result["diagnosis"]={
          "glyphCount":sum(len(s["text"]) for s in result["samples"]),
          "blockedControlsCount":sum(len(s["actionableBlocked"]) for s in result["samples"]),
          "textSamples":[{"at":s["stage"],"glyphs":s["text"]} for s in result["samples"] if s["text"]][:8],
          "controlSamples":[{"at":s["stage"],"hits":s["actionableBlocked"]} for s in result["samples"] if s["actionableBlocked"]][:8],
        }
        reading_before_shell=snapshot("reader-before-shell-controls")
        check(reading_before_shell["jumpVisible"] and reading_before_shell["distance"]>25,"shell controls not exercised while reading above latest")
        more=page.get_by_role("button",name="更多工具",exact=True);tap(more)
        expect(more).to_have_attribute("aria-expanded","true")
        page.get_by_role("button",name="展开编辑",exact=True).wait_for()
        page.get_by_role("button",name="正文排版",exact=True).wait_for()
        result["interactions"]["more"]=True
        tap(more);expect(more).to_have_attribute("aria-expanded","false")
        closed=page.get_by_role("button",name="关闭菜单",exact=True)
        for name,loc in [
          ("menu", page.get_by_role("button",name="打开菜单",exact=True)),
          ("title", page.locator(".story-bar__title-button")),
        ]:
          tap(loc);closed.wait_for();page.locator(".story-drawer-layer.open").wait_for()
          page.locator(".story-drawer").get_by_role("button",name="存档",exact=True).wait_for()
          tap(closed);page.locator(".story-drawer-layer.open").wait_for(state="hidden")
          result["interactions"][name]=True
        tap(page.locator(".story-bar").get_by_role("button",name="设置",exact=True))
        settings=page.get_by_role("region",name="设置",exact=True);settings.wait_for()
        tap(settings.get_by_role("button",name="关闭设置",exact=True).first)
        settings.wait_for(state="hidden");result["interactions"]["settings"]=True
        shell_after=snapshot("reader-after-shell-controls")
        check(shell_after["distance"]>25,"opening existing shell controls unexpectedly jumped reading to the end")
        if not shell_after["jumpVisible"]:native_scroll_up(65)
        target=page.locator(selector).first
        expect(target).to_have_attribute("aria-hidden","false")
        tap(target)
        page.wait_for_function("""()=>{const f=document.querySelector('.tab-pane.pane-settled .feed')??document.querySelector('.tab-pane .feed');return f && f.scrollHeight-f.clientHeight-f.scrollTop<=4}""")
        last=snapshot("clicked-to-latest")
        check(last["distance"]<=4 and not last["jumpVisible"],"back-to-latest did not hide at the actual end")
        result["interactions"]["jumped"]=True
        check(len(calls)==1 and not result["errors"] and not result["blocked"],"reader controls caused an extra request or browser error")
        if expect_clean:
          check(result["diagnosis"]["glyphCount"]==0 and result["diagnosis"]["blockedControlsCount"]==0,"still obscures actual reader content")
        result["status"]="offline measured"
    except Exception as e:
        result["failure"]=str(e)[:1250];page.screenshot(path=str(folder/"failure.png"))
    finally:
        result["mockPOSTs"]=len(calls);write(folder/"result.json",result);ctx.close()
        print(width,result["status"],result.get("failure",""),flush=True)
    return result
def inner_screen_lower(s):
    return s["viewport"][1]*.58
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append")
    p.add_argument("--selector",default=".jump-bottom");p.add_argument("--expect-clean",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
      b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        proof["chromium"]=b.version
        for w in dict.fromkeys(a.width or (320,390,1440)):
            proof["rows"].append(run(b,app,out,w,a.selector,a.expect_clean))
            write(out/"report.json",proof)
      finally:b.close()
    raise SystemExit(int(any(x["status"]!="offline measured" for x in proof["rows"])))
if __name__=="__main__":main()

