"""Image comparison with no form, lens or pen during held local SSE."""
import argparse,json,mimetypes,os,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).parent
S=runpy.run_path(str(ROOT/"browser-scene-wipe.py"))
BASE,POST,Q,HEAD,TAIL,OBS,FENCE,digest,write,check=[S[k] for k in ("BASE","POST","Q","HEAD","TAIL","OBS","FENCE","digest","write","check")]
MOCK=runpy.run_path(str(ROOT/"browser-stream-actions.py"))["MOCK"]
END="放映机松开，纸票才从盒底缓慢地滑了出来。"
LATE="另一卷铁盒搭在落毛毡的木柜上，底下还藏着交换过的钥匙。"
def run(browser,app,out,width,baseline):
    tile=out/f"{width}";tile.mkdir(mode=0o700)
    touch=width<500
    ctx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),is_mobile=touch,has_touch=touch,service_workers="block")
    page=ctx.new_page();page.set_default_timeout(7500)
    S["seed"](page);page.add_init_script(MOCK.replace("ENDPOINT",json.dumps(POST)))
    panel=S["specimen"]("full");panel["root"]["children"]=panel["root"]["children"][:3];panel["state"]={S["SIG"]:0};props=panel["root"]["children"][0]["props"];props.pop("ink");props.pop("lens")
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
        v=feed.evaluate("""f=>{
          const g=f.querySelector('.g-scene-wrap'),s=g?.querySelector('svg.g-scene-view'), grip=s?.querySelector('.g-scene-wipe-grip');
          const right=s?.querySelector('.g-scene-wipe-right'), left=s?.querySelector('.g-scene-wipe-left');
          const clip=k=>{const ref=k?.getAttribute('clip-path')?.match(/#([^'")]+)/)?.[1];const r=ref?document.getElementById(ref)?.querySelector('rect'):null;
                 return r&&[Number(r.getAttribute('x')),Number(r.getAttribute('width'))];};
          const range=g?.querySelector('input[type=range]'), read=f.querySelector('.g-metric-value');
          return {visible:!!s?.getClientRects().length,blocked:!grip||!!grip.closest('[inert]')||getComputedStyle(grip).pointerEvents==='none',
            same:!!s&&s===window.__olderFilm,clip:[clip(left),clip(right)],value:range?Number(range.value):null,
            metric:read?Number(read.textContent.trim()):null,text:f.innerText};
        }""")
        v.update(stage=stage,streamOpen=active.count()>0,mockPosts=len(calls));result["samples"].append(v)
        check(not any(term in v["text"] for term in ("wanshi-ui","wanshi-composition",'"props"')),"raw comparison protocol leaked")
        return v
    def direct_wipe(n):
        svg.evaluate("v=>v.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(160)
        points=svg.evaluate("""(v,n)=>{const m=v.getScreenCTM(),p=new DOMPoint(40,43).matrixTransform(m),q=new DOMPoint(n,43).matrixTransform(m);
          return {start:[p.x,p.y],end:[q.x,q.y],onGrip:!!document.elementFromPoint(p.x,p.y)?.closest('.g-scene-wipe-grip')};}""",n)
        check(points["onGrip"],"closed-frame wipe is not physically reachable")
        cdp=ctx.new_cdp_session(page);a,b=points["start"],points["end"]
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[dict(x=a[0],y=a[1],id=1)]})
        else:page.mouse.move(*a);page.mouse.down()
        for i in range(1,12):
            x=a[0]+(b[0]-a[0])*i/11;y=a[1]
            if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[dict(x=x,y=y,id=1)]})
            else:page.mouse.move(x,y)
            page.wait_for_timeout(32)
        if touch:cdp.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        else:page.mouse.up()
        page.wait_for_timeout(190)
    def expected(s,n):
        check(s["value"]==s["metric"]==n and s["clip"]==[[0,n],[n,100-n]] and ((OBS in s["text"])==(n>=60)),
              f"{s['stage']}: real crop, current readout and composed text diverged")
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1280);tap(page.locator(".send-btn:visible"))
        page.wait_for_function("typeof window.releaseChunk === 'function'")
        release(HEAD+"\n\n"+S["BEFORE"]+"\n\n"+FENCE+"wanshi-ui\n"+spec[:len(spec)//2])
        feed.get_by_text(HEAD,exact=True).first.wait_for();page.wait_for_timeout(290)
        half=snap("half-authored");check(half["streamOpen"] and half["blocked"],"unclosed frame already took a pointer")
        release(spec[len(spec)//2:]+"\n"+FENCE+"\n\n"+TAIL)
        svg.wait_for();active.wait_for();feed.get_by_text(TAIL,exact=True).first.wait_for()
        ready=snap("closed-fence-real-piece");check(ready["visible"] and ready["streamOpen"] and ready["metric"]==40,"closed comparison not mounted")
        if baseline:
            check(ready["blocked"],"old application somehow has a live comparison")
            release("\n\n"+END,True);active.wait_for(state="hidden")
            check(len(calls)==1 and not result["errors"] and not result["blocked"],"bad reference traffic")
            result["status"]="offline measured";return result
        check(not ready["blocked"],"wipe-only diagram excluded from local interaction while generation is still active")
        expected(ready,40)
        svg.evaluate("el=>window.__olderFilm=el")
        direct_wipe(75)
        in_progress=snap("75-while-text-still-held");check(in_progress["streamOpen"] and in_progress["same"],"drag before settlement was never tested")
        expected(in_progress,75)
        release("\n\n"+LATE+"\n\n");feed.get_by_text(LATE,exact=True).first.wait_for()
        more=snap("one-more-paragraph");check(more["streamOpen"] and more["same"],"new text remounted completed comparison")
        expected(more,75)
        release(END,True);active.wait_for(state="hidden");feed.get_by_text(END,exact=True).first.wait_for()
        end=snap("last-word-identical-vector");check(end["same"] and not end["streamOpen"],"final frame replaced drawing")
        expected(end,75)
        check(not feed.locator(".story-composition textarea,.story-composition input:not([type=range])").count(),"fixture unexpectedly contains a form")
        check(len(calls)==1 and not result["errors"] and not result["blocked"],"local comparison produced a second external request or a runtime error")
        page.screenshot(path=str(tile/"same-film-after-last-word.png"))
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

