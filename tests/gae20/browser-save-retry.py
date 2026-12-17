"""Offline native IndexedDB abort/retry and hard reload; no player data."""
import argparse, hashlib, json, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

def run(browser, app, support, width):
    base, post = support["BASE"], support["POST"]
    ctx=browser.new_context(viewport=dict(width=width,height=844 if width<500 else 900),has_touch=width<500,is_mobile=width<500,service_workers="block")
    page=ctx.new_page()
    support["seed"](page)
    first="竹灯照见记录开头。"; tail="末页印记为水色琥珀。"; prompt="查对这一页验收记录。"
    calls=[]; unexpected=[]; errors=[]
    page.on("pageerror",lambda e:errors.append(str(e)))
    def route(h):
        r=h.request
        if r.url.startswith(base+"/"):
            path=urlsplit(r.url).path
            f=app if path=="/" else (app.parent/path.lstrip("/")).resolve()
            if f.is_relative_to(app.parent) and f.is_file():
                return h.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        if r.url==post and r.method in ("POST","OPTIONS"):
            headers={"access-control-allow-origin":"*","access-control-allow-headers":"*","access-control-allow-methods":"POST,OPTIONS"}
            if r.method=="OPTIONS":return h.fulfill(status=204,headers=headers)
            calls.append(r.post_data_json)
            return h.fulfill(status=200,headers=headers,content_type="text/event-stream",body=support["synthetic_stream"](first+"\n\n"+tail))
        unexpected.append(r.url)
        h.abort()
    ctx.route("**/*",route)
    def open_story():
        page.goto(base+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():page.locator(".resume").click()
        return page.locator(".feed:visible")
    try:
        feed=open_story()
        expect(feed.get_by_text("验收从一个独立存档开始。")).to_be_visible()
        page.evaluate("""marker=>{
          const put=IDBObjectStore.prototype.put, get=IDBObjectStore.prototype.get;
          window.saveFault={aborts:0,holds:0,settled:false,phase:'abort'};
          const state=window.saveFault;
          const seen=new WeakSet();
          IDBObjectStore.prototype.put=function(value,...args){
            const tx=this.transaction, result=put.call(this,value,...args);
            if(seen.has(tx)||!JSON.stringify(value)?.includes(marker))return result;
            seen.add(tx);
            if(state.phase==='abort'){
              state.aborts++; state.phase='wait';
              result.addEventListener('success',()=>tx.abort(),{once:true});
            } else if(state.phase==='hold'){
              state.holds++;state.phase='done';
              tx.addEventListener('complete',()=>state.settled=true,{once:true});
              const store=this, limit=performance.now()+800;
              const keep=()=>{if(performance.now()<limit&&!state.release) get.call(store,'__offline_retry_hold__').onsuccess=keep;};
              result.addEventListener('success',keep,{once:true});
            }
            return result;
          };
        }""",tail)
        page.locator(".composer textarea").fill(prompt)
        page.locator(".send-btn").click()
        expect(feed.get_by_text(first,exact=True)).to_be_visible()
        expect(feed.get_by_text(tail,exact=True)).to_be_visible()
        retry=feed.get_by_role("button",name="重试保存（不重新生成）",exact=True)
        expect(retry).to_be_visible(timeout=12000)
        expect(feed.get_by_text("本轮未保存",exact=False).first).to_be_visible()
        assert page.evaluate("saveFault.aborts")==1
        assert len(calls)==1
        dialogs=[]
        def stay(d):
            dialogs.append(d.type)
            d.dismiss()
        page.once("dialog",stay)
        page.evaluate("()=>{setTimeout(()=>{location.reload()},0)}")
        page.wait_for_function("window.saveFault && saveFault.aborts===1")
        for _ in range(15):
            if dialogs: break
            page.wait_for_timeout(50)
        assert dialogs==["beforeunload"],dialogs
        expect(feed.get_by_text(tail,exact=True)).to_be_visible()
        page.evaluate("saveFault.phase='hold'")
        retry.click()
        pending=feed.get_by_role("button",name="正在保存…",exact=True)
        expect(pending).to_be_disabled(timeout=5000)
        page.wait_for_function("saveFault.holds===1")
        badge=page.locator('.composer .stop-btn.is-saving[aria-busy="true"]:disabled')
        expect(badge).to_be_visible()
        expect(badge).to_contain_text("保存中")
        expect(feed.get_by_text(tail,exact=True)).to_be_visible()
        page.evaluate("saveFault.release=true")
        expect(retry).to_have_count(0,timeout=12000)
        assert page.evaluate("saveFault.settled")
        feed=open_story()
        expect(feed.get_by_text(first,exact=True)).to_have_count(1)
        expect(feed.get_by_text(tail,exact=True)).to_have_count(1)
        assert len(calls)==1 and not unexpected and not errors,(len(calls),unexpected,errors)
        return dict(width=width,status="passed (offline)",abortedNativeTransaction=1,heldRetryTransaction=1,posts=len(calls),nativeBeforeunloadStayed=True,composerSavingConfirmed=True)
    finally:
        ctx.close()

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--support",type=Path,default=Path(__file__).with_name("browser-network-actions.py"))
    p.add_argument("--out",type=Path,required=True);p.add_argument("--width",type=int,action="append");a=p.parse_args()
    app=a.app.resolve();a.out.mkdir(parents=True)
    helper=runpy.run_path(str(a.support.resolve()))
    with sync_playwright() as w:
        b=w.chromium.launch(executable_path=os.environ["CHROMIUM_BIN"],args=["--no-sandbox","--disable-background-networking"])
        rows=[run(b,app,helper,ww) for ww in (a.width or [390,1440])]
        report=dict(appSha256=hashlib.sha256(app.read_bytes()).hexdigest(),scriptSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),offlineOnly=True,rows=rows)
        (a.out/"report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2))
        print(report);b.close()
