"""Only the region tool, no form or other pointer tools, during held local SSE."""
import argparse,json,mimetypes,os,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).parent
S=runpy.run_path(str(ROOT/"browser-scene-brush.py"))
BASE,POST,Q,HEAD,TAIL,OBS,FENCE,digest,write,check=[S[k] for k in ("BASE","POST","Q","HEAD","TAIL","OBS","FENCE","digest","write","check")]
MOCK=runpy.run_path(str(ROOT/"browser-stream-actions.py"))["MOCK"]
END="掌心的水渍终于干了，再回来时，我们听见了另一段更低的音。"
LATE="窗外风吹过栏柱之间，她只记了时间，没有替回声猜一个名字。"
def run(browser,app,out,width,baseline):
    tile=out/f"{width}";tile.mkdir(mode=0o700)
    touch=width<500
    ctx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),is_mobile=touch,has_touch=touch,service_workers="block")
    page=ctx.new_page();page.set_default_timeout(7500)
    S["seed"](page);page.add_init_script(MOCK.replace("ENDPOINT",json.dumps(POST)))
    panel=S["specimen"]("full");kids=panel["root"]["children"];panel["root"]["children"]=[kids[i] for i in (0,1,3)];panel["state"]={k:0 for k in S["KEYS"]};props=kids[0]["props"];props.pop("ink");props.pop("lens")
    spec=json.dumps(panel,ensure_ascii=False)
    result=dict(width=width,status="failed",errors=[],blocked=[],samples=[],fixtureSha256=digest(spec.encode()))
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:230]))
    calls=[]
    def route(rt):
        req=rt.request;u=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if u.path=="/" else (app.parent/u.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("OPTIONS","POST"):
            hdr={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*","access-control-expose-headers":"x-held"}
            if req.method=="OPTIONS":return rt.fulfill(status=204,headers=hdr)
            calls.append(req.post_data_json);write(tile/f"post-{len(calls)}.json",calls[-1])
            if len(calls)==1:return rt.fulfill(status=200,headers={**hdr,"x-held":"1"},content_type="text/event-stream",body=": held\n\n")
        result["blocked"].append(req.method+" "+str(u.hostname));return rt.abort()
    ctx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    active=page.locator(".stop-btn:visible")
    scene=feed.locator(".g-scene-wrap").first
    svg=scene.locator("svg.g-scene-view")

    def release(content="",done=False):
        check(page.evaluate("(c)=>window.releaseChunk(c)",[content,done]),"mock stream unexpectedly closed")
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()

    def snap(stage):
        z=feed.evaluate("""(f,names)=>{
          const g=f.querySelector('.g-scene-wrap'),s=g?.querySelector('svg.g-scene-view'),box=s?.querySelector('rect.g-scene-brush-box'),area=f.querySelector('.g-metric-value');
          const t=s?.querySelector('rect.g-scene-brush-target');
          const values=names.map(n=>g?.querySelector('input[aria-label="'+n+'"]')).map(el=>el?Number(el.value):null);
          return {visible:!!s?.getClientRects().length,same:!!s&&s===window.__streamAcousticProbe,
            target:!!t&&!!t.getClientRects().length&&!t.closest('[inert]'),rect:box&&['x','y','width','height'].map(k=>Number(box.getAttribute(k))),
            values,area:area?Number(area.textContent):null,text:f.innerText};
        }""",S["NAMES"])
        z.update(stage=stage,streamOpen=active.count()>0,mockPosts=len(calls));result["samples"].append(z)
        check(not any(x in z["text"] for x in ("wanshi-ui","wanshi-composition",'"props"')),"unfinished source code leaked visually")
        return z
    def draw():
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(150)
        cdp=ctx.new_cdp_session(page)
        d=svg.evaluate("""v=>{const m=v.getScreenCTM(),a=new DOMPoint(92,66).matrixTransform(m),b=new DOMPoint(54,14).matrixTransform(m);
          return {a:[a.x,a.y],b:[b.x,b.y],hits:!!document.elementFromPoint(a.x,a.y)?.closest('.g-scene-brush-target')};}""")
        check(d["hits"],"finished drawing target not physically reachable")
        a,b=d["a"],d["b"]
        def signal(type,x,y):
            cdp.send("Input.dispatchTouchEvent",{"type":type,"touchPoints":[dict(x=x,y=y,id=1)] if x is not None else []})
        if touch:signal("touchStart",*a)
        else:page.mouse.move(*a);page.mouse.down()
        for i in range(1,12):
            p=[a[j]+(b[j]-a[j])*i/11 for j in (0,1)]
            if touch:signal("touchMove",*p)
            else:page.mouse.move(*p)
            page.wait_for_timeout(28)
        if touch:signal("touchEnd",None,None)
        else:page.mouse.up()
        page.wait_for_timeout(175)
    def selected(s):
        a,b,c,d=S["REVERSE"]
        check(s["same"] and s["values"]==[a,b,c,d] and s["rect"]==[a,b,c-a,d-b] and s["area"]==(c-a)*(d-b) and OBS in s["text"],f"{s['stage']}: region, data and original SVG not preserved")
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for();page.locator("#zz-boot-loading").wait_for(state="detached")
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1280);tap(page.locator(".send-btn:visible"))
        page.wait_for_function("typeof window.releaseChunk === 'function'")
        release(HEAD+"\n\n"+S["BEFORE"]+"\n\n"+FENCE+"wanshi-ui\n"+spec[:len(spec)//2])
        feed.get_by_text(HEAD,exact=True).first.wait_for();page.wait_for_timeout(285)
        incomplete=snap("unclosed-region")
        check(incomplete["streamOpen"] and not incomplete["target"],"half-written diagram received active brush ownership")
        release(spec[len(spec)//2:]+"\n"+FENCE+"\n\n"+TAIL)
        svg.wait_for();active.wait_for();feed.get_by_text(TAIL,exact=True).first.wait_for()
        closed=snap("closed-region-only")
        check(closed["streamOpen"] and closed["visible"] and closed["area"]==1200,"complete read-only graphic did not mount before next prose")
        start=scene.get_by_role("button",name="框选",exact=True)
        if baseline:
            check(not start.count() and not closed["target"],"old version unexpectedly had its own region interaction")
            release("\n\n"+END,True);active.wait_for(state="hidden")
            check(len(calls)==1 and not result["errors"] and not result["blocked"],"baseline provider traffic or runtime error")
            result["status"]="offline measured";return result
        tap(start);svg.evaluate("el=>window.__streamAcousticProbe=el")
        draw()
        chosen=snap("region-selected-before-tail");selected(chosen);check(chosen["streamOpen"],"actual input happened only after terminal frame")
        release("\n\n"+LATE+"\n\n");feed.get_by_text(LATE,exact=True).first.wait_for()
        mid=snap("text-arrived-no-new-region");selected(mid);check(mid["streamOpen"],"expected held intermediate output")
        release(END,True);active.wait_for(state="hidden");feed.get_by_text(END,exact=True).first.wait_for()
        done=snap("same-region-after-writing");selected(done);check(not done["streamOpen"],"provider mock never settled")
        check(len(calls)==1 and not result["errors"] and not result["blocked"],"local selection produced extra requests or runtime errors")
        page.screenshot(path=str(tile/"finished-region-same-frame.png"))
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:1250];page.screenshot(path=str(tile/"failure.png"))
    finally:
        result["mockPOSTs"]=len(calls);write(tile/"result.json",result);ctx.close()
        print(width,result["status"],result.get("failure",""),flush=True)
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append");p.add_argument("--baseline",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,mode=0o700,exist_ok=False)
    proof=dict(offlineOnly=True,actualDevices=False,actualModel=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
        try:
            proof["chromium"]=browser.version
            for w in dict.fromkeys(a.width or (390,)):
                proof["rows"].append(run(browser,app,out,w,a.baseline));write(out/"report.json",proof)
        finally:browser.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","offline measured") for x in proof["rows"])))
if __name__=="__main__":main()

