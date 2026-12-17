"""Same Scene and story with no host writable form: real input during held offline SSE."""
import argparse,json,mimetypes,os,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT=Path(__file__).parent
S=runpy.run_path(str(ROOT/"browser-scene-near.py"))
BASE,POST,Q,HEAD,TAIL,OBS,FENCE,digest,write,check=[S[k] for k in ("BASE","POST","Q","HEAD","TAIL","OBS","FENCE","digest","write","check")]
MOCK=runpy.run_path(str(ROOT/"browser-stream-actions.py"))["MOCK"]
END="抄完最后一划后，窗户缝里才传来一声原本很轻的门响。"
LATE="灰屑落在玻璃的边缘，像旧纸里夹着一点细沙。"
def run(browser,app,out,width,baseline):
    tile=out/f"{width}";tile.mkdir(mode=0o700)
    touch=width<500
    ctx=browser.new_context(viewport=dict(width=width,height=790 if width==320 else 844 if touch else 900),is_mobile=touch,has_touch=touch,service_workers="block")
    page=ctx.new_page();page.set_default_timeout(7500)
    S["seed"](page);page.add_init_script(MOCK.replace("ENDPOINT",json.dumps(POST)))
    panel=S["specimen"]("full");panel["root"]["children"]=panel["root"]["children"][:3];panel["state"]={"反光角":0}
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
    start_lens=scene.get_by_role("button",name="近看",exact=True)
    pin=scene.locator(".g-scene-spot").last
    def release(content="",done=False):
        check(page.evaluate("(c)=>window.releaseChunk(c)",[content,done]),"mock stream already closed")
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if touch else loc.click)()
    def native_click(loc):
        loc.evaluate("el=>el.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(150)
        r=loc.bounding_box();x,y=r["x"]+r["width"]/2,r["y"]+r["height"]/2
        (page.touchscreen.tap if touch else page.mouse.click)(x,y)
    def snapshot(stage):
        v=feed.evaluate("""f=>{
         const g=f.querySelector('.g-scene-wrap'), s=g?.querySelector('svg.g-scene-view'), pin=s?.querySelector('.g-scene-spot');
         const opt=[...g?.querySelectorAll('button')??[]].find(b=>b.textContent.trim()=='近看'||b.textContent.trim()=='退出近看');
         return {visible:!!s?.getClientRects().length,rootInert:!!g?.closest('[inert]'),pinInert:!pin||!!pin.closest('[inert]'),
           optBlocked:!opt||opt.disabled||!!opt.closest('[inert]'),sameSvg:!!s&&s===window.__testStreamCanvas,
           geometric:s?.getAttribute('viewBox'),near:s?.dataset.near??null,point:s?.querySelector('.g-scene-spot[aria-pressed="true"]')?.getAttribute('aria-label'),
           metric:f.querySelector('.g-metric-value')?.textContent.trim(),story:f.innerText,focus:document.activeElement?.closest('.g-scene-wrap')===g};
        }""")
        v.update(stage=stage,streamOpen=active.count()>0,mockPosts=len(calls))
        result["samples"].append(v);check(not any(term in v["story"] for term in ("wanshi-ui","wanshi-composition",'"props"')),"raw protocol leaked")
        return v
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
        page.locator(".composer textarea").fill(Q);page.wait_for_timeout(1250);tap(page.locator(".send-btn:visible"))
        page.wait_for_function("typeof window.releaseChunk === 'function'")
        release(HEAD+"\n\n"+S["BEFORE"]+"\n\n"+FENCE+"wanshi-ui\n"+spec[:len(spec)//2])
        feed.get_by_text(HEAD,exact=True).first.wait_for()
        page.wait_for_timeout(300)
        half=snapshot("incomplete-fence");check(half["streamOpen"] and half["optBlocked"] and half["pinInert"],"an incomplete scene exposed live choices")
        release(spec[len(spec)//2:]+"\n"+FENCE+"\n\n"+TAIL)
        svg.wait_for();feed.get_by_text(TAIL,exact=True).first.wait_for();active.wait_for()
        page.wait_for_timeout(250)
        complete=snapshot("closed-fence-with-tail-open")
        check(complete["visible"] and complete["metric"]=="25" and complete["streamOpen"],"closed read-only Scene didn't render before next text")
        if baseline:
            check(complete["optBlocked"] and complete["pinInert"],"older build is unexpectedly interactive while sending")
            native_click(svg)
            blocked=snapshot("old-physical-tap-rejected")
            check(blocked["near"] is None and blocked["metric"]=="25","baseline allowed lens on an inert picture")
            release("\n\n"+END,True);active.wait_for(state="hidden")
            start_lens.wait_for();tap(start_lens)
            check(snapshot("old-lens-available-only-after-stop")["near"]=="true","the baseline was using a fixture unsupported even at settlement")
            check(len(calls)==1 and not result["errors"] and not result["blocked"],"baseline external traffic or JS error")
            result["status"]="offline measured"
            return result
        check(not complete["optBlocked"] and not complete["pinInert"],"finished read-only Scene was still unusable during the long reply")
        expect_pin=pin.get_attribute("aria-label")
        check(expect_pin=="右端落款","real end pin was not recognized")
        native_click(pin)
        turned=snapshot("pin-picked-while-other-prose-held")
        check(turned["metric"]=="55" and turned["point"]=="右端落款" and OBS in turned["story"] and turned["streamOpen"],"live map pin failed to change the real illumination, local readout and story footnote")
        tap(start_lens)
        zoom=scene.get_by_role("button",name="放大",exact=True);tap(zoom)
        svg.evaluate("el=>window.__testStreamCanvas=el")
        changed=snapshot("native-near-moving-while-stream-held")
        check(changed["near"]=="true" and changed["geometric"] not in ("0 0 100 80","18.75 15 62.5 50")
              and changed["streamOpen"] and changed["sameSvg"],"the view was not usable before the last text")
        release("\n\n"+LATE+"\n\n")
        feed.get_by_text(LATE,exact=True).first.wait_for()
        more=snapshot("middle-tail-arrived")
        check(more["streamOpen"] and more["sameSvg"] and more["geometric"]==changed["geometric"] and more["metric"]=="55","intermediate prose replaced or reset the visible local work")
        release(END,True)
        active.wait_for(state="hidden");feed.get_by_text(END,exact=True).first.wait_for()
        settled=snapshot("settled-same-camera")
        check(settled["sameSvg"] and settled["near"]=="true" and settled["geometric"]==changed["geometric"]
              and settled["metric"]=="55" and OBS in settled["story"] and not settled["streamOpen"],"last generation frame remounted the Scene or forgot the local view")
        check(not feed.locator(".story-composition textarea,.story-composition input:not([type=range])").count(),"fixture contains a hidden host input")
        check(len(calls)==1 and not result["errors"] and not result["blocked"],"local graphics triggered an extra request or exception")
        page.screenshot(path=str(tile/"continues-after-last-word.png"))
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
            for w in dict.fromkeys(a.width or (390,1440)):
                proof["rows"].append(run(browser,app,out,w,a.baseline));write(out/"report.json",proof)
        finally:browser.close()
    raise SystemExit(int(any(x["status"] not in ("offline passed","offline measured") for x in proof["rows"])))
if __name__=="__main__":main()

