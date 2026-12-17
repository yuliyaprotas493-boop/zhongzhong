"""Indirectly observe the first true app child and detached startup overlay, with fresh disposable saved-browser contexts."""
import argparse,json,mimetypes,os,runpy,statistics
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

W=runpy.run_path(str(Path(__file__).with_name("browser-scene-wipe.py")))
BASE,write,digest,check=[W[k] for k in ("BASE","write","digest","check")]
PROBE=r"""(() => {
   const clock=()=>performance.now();
   const s=window.__independentBoot={appFirst:null,overlayAdded:null,overlayGone:null,childCount:null,stages:[]};
   const app=()=>document.getElementById("app");
   const box=()=>document.getElementById("zz-boot-loading");
   const o=new MutationObserver(records=>{
     const now=clock();
     for(const r of records)for(const node of r.addedNodes){
       const ov=node.nodeType===1&&(node.id==="zz-boot-loading"?node:node.querySelector("#zz-boot-loading"));
       if(ov&&s.overlayAdded===null){s.overlayAdded=now;s.stages.push(["overlay-added",now]);}
     }
     if(s.overlayAdded===null&&box()){s.overlayAdded=now;s.stages.push(["overlay-added",now]);}
     const n=app();
     if(s.appFirst===null&&n?.childElementCount>0){
       s.appFirst=now;s.childCount=n.childElementCount;s.stageAtFirst=window.__zzBoot?.stage??null;
       s.stages.push(["first-child",now]);
     }
     if(s.overlayAdded!==null&&s.overlayGone===null&&!box()){
       s.overlayGone=now;s.stages.push(["overlay-detached",now]);s.stageAtDetach=window.__zzBoot?.stage??null;
     }
     if(s.appFirst!==null&&s.overlayGone!==null){
       s.extraMs=s.overlayGone-s.appFirst;o.disconnect();
     }
   });
   o.observe(document,{childList:true,subtree:true});
})();"""
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--samples",type=int,default=5,choices=(3,4,5));p.add_argument("--width",type=int,default=390,choices=(320,390,1440))
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(mode=0o700,parents=True,exist_ok=False)
    proof=dict(actualDevices=False,actualModel=False,offlineOnly=True,width=a.width,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
      browser=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        proof["chromium"]=browser.version
        for index in range(1,a.samples+1):
          touch=a.width<500
          cx=browser.new_context(viewport=dict(width=a.width,height=844 if touch else 900),has_touch=touch,is_mobile=touch,service_workers="block")
          page=cx.new_page();page.set_default_timeout(8000)
          row=dict(sample=index,status="failed",errors=[],blocked=[],postRequests=0)
          try:
            W["seed"](page);page.add_init_script(PROBE)
            page.on("pageerror",lambda e:row["errors"].append(str(e)[:220]))
            def route(r):
              req=r.request;u=urlsplit(req.url)
              if req.method=="POST":row["postRequests"]+=1
              if req.url.startswith(BASE+"/"):
                item=app if u.path=="/" else (app.parent/u.path.lstrip("/")).resolve()
                if item.is_relative_to(app.parent) and item.is_file():
                    return r.fulfill(path=str(item),content_type=mimetypes.guess_type(item.name)[0] or "application/octet-stream")
              row["blocked"].append(req.method+" "+str(u.hostname));return r.abort()
            cx.route("**/*",route)
            page.goto(BASE+"/",wait_until="domcontentloaded")
            page.wait_for_function("Number.isFinite(window.__independentBoot?.extraMs)")
            row.update(page.evaluate("()=>window.__independentBoot"))
            check(row["appFirst"]>=row["overlayAdded"] and row["extraMs"]>=0 and row["childCount"]>0,
               "measured event order is not a genuine app mount followed by overlay detachment")
            check(not row["errors"] and not row["blocked"] and not row["postRequests"],"unexpected traffic or runtime error")
            row["status"]="offline measured"
            print(index,round(row["appFirst"],3),round(row["overlayGone"],3),round(row["extraMs"],3),flush=True)
          except Exception as e:
            row["failure"]=str(e)[:900]
            print(index,"failed",row["failure"],flush=True)
          finally:
            proof["rows"].append(row);write(out/"report.json",proof);cx.close()
        if all(r["status"]=="offline measured" for r in proof["rows"]):
          ms=[r["extraMs"] for r in proof["rows"]];proof.update(minMs=min(ms),medianMs=statistics.median(ms),maxMs=max(ms))
          write(out/"report.json",proof)
      finally:browser.close()
    raise SystemExit(int(any(r["status"]!="offline measured" for r in proof["rows"])))
if __name__=="__main__":main()

