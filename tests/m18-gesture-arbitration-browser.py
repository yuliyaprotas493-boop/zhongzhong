"""Synthetic geometry; no model, credential, external endpoints, permission or user save."""
import argparse, json, math, mimetypes, os, re, io, hashlib, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect
from PIL import Image

ROOT=Path(__file__).resolve().parents[1]
HEAD="架上有两件笔直的样物，只供观察。"
D=json.dumps
CROSS={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
SITE="https://mesh-check.invalid";POST="https://mesh-transport.invalid/v1/chat/completions"
# Actual z test: near green triangle submitted BEFORE rear gold. Same screen centre.
DEPTH={"view":[0,0],"vertices":[[-1,-0.85,.52],[1,-0.85,.52],[0,1,.52],[-1,-.85,-.48],[1,-.85,-.48],[0,1,-.48]],"faces":[[0,1,2,"#35B49B"],[3,4,5,"#E99D48"]]}
# Three-dimensional asymmetric tapered, beveled block with face colours; not the real blind item.
POINTS=[[-1,-.7,-.8],[1,-.7,-.8],[1,.45,-.8],[-1,.45,-.8],[-.9,-.55,.78],[1,-.55,.78],[.75,.28,.78],[-.65,.6,.78]]
FACES=[(0,1,2,3,"#506A7D"),(4,7,6,5,"#A06252"),(0,3,7,4,"#9B8B6B"),(1,5,6,2,"#677C8A"),(0,4,5,1,"#3B5264"),(3,2,6,7,"#C9AD83")]
WEDGE={"view":[33,17],"vertices":POINTS,"faces":[[i,j,k,h] for a,b,c,d,h in FACES for i,j,k in [(a,b,c),(a,c,d)]]}
def scene(id,text,m):return {"type":"Scene","id":id,"props":{"label":text,"objects":[],"mesh3d":m}}
def reply():
 e={"schema":"wanshi-composition","version":1,"state":{},"root":{"type":"Column","id":"safe-mesh-fixtures","children":[
 scene("depth-box","前后色片",DEPTH),scene("length-block","截棱方石",WEDGE),
 {"type":"Scene","id":"old-ordinary-drawing","props":{"label":"原矢量保持","objects":["circle,50,40,12,#59778C"]}},
 {"type":"Scene","id":"reject-bad-geometry-preserve-svg","props":{"label":"坏几何仅退原透图","objects":["rect,33,25,34,30,#AE8269"],"mesh3d":{**WEDGE,"faces":[[0,1,999,"#FFFFFF"]]}}}
 ]}}
 return "[章] 1 :: 观察架\n\n"+HEAD+"\n\n"+chr(96)*3+"wanshi-ui\n"+D(e,ensure_ascii=False)+"\n"+chr(96)*3+"\n\n[状] 身体:0 · 财产:0 · 心性:0 · 见识:0\n[时] 推进0天"

def serve(app,r,calls,errors,frames,loads):
 req=r.request;u=urlsplit(req.url)
 if req.url.startswith(SITE+"/") and req.method=="GET":
  if app.is_file():
   if u.path=="/":return r.fulfill(path=str(app),content_type="text/html; charset=utf-8")
  else:
   f=(app/u.path.lstrip("/")).resolve() if u.path!="/" else app/"index.html"
   if f.is_relative_to(app) and f.is_file():
    loads.append(u.path)
    return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or "application/octet-stream")
  if u.path in ("/version.json","/favicon.ico"):return r.fulfill(status=404,body="")
 if req.url==POST:
  if req.method=="OPTIONS":return r.fulfill(status=204,headers=CROSS)
  if req.method=="POST":
   calls.append(req.post_data_json)
   if len(calls)==1:return r.fulfill(status=200,headers=CROSS,content_type="text/event-stream",body=frames)
 errors.append([req.method,u.hostname,u.path]);r.abort()

def run(browser,app,out,w,no_gpu):
 ctx=browser.new_context(viewport={"width":w,"height":780 if w<500 else 900},has_touch=w<500,is_mobile=w<500,offline=True,service_workers="block")
 page=ctx.new_page();page.set_default_timeout(12500)
 calls=[];errors=[];loads=[];pageerrors=[]
 d={"width":w,"disabledGPU":no_gpu,"assertions":[],"failures":[],"assets":loads,"external":errors,"pageErrors":pageerrors}
 def ck(name,good):
  d["assertions"].append([name,bool(good)])
  if not good:d["failures"].append(name)
 page.on("pageerror",lambda e:pageerrors.append(str(e)[:350]))
 state={"genre":"xianxia","phase":"life","step":2,"character":{"姓名":"林澄"},"stats":{"health":60,"wealth":30,"mood":60,"wisdom":40,"bond":30},
 "messages":[{"role":"user","content":"门外。","protocol":2,"wireFraming":2},{"role":"assistant","content":"走到木门前。","protocol":2,"wireFraming":2}],"decisions":[],"dash":{"items":[],"people":[]},"chronicle":{},"chronicleTurns":0,"ended":False,"tujian":{"entries":{},"ladders":{}}}
 profile={"activeId":"sandbox","items":[{"id":"sandbox","enabled":True,"name":"隔离执行","url":"https://mesh-transport.invalid/v1","key":"synthetic-inert","model":"fixture","models":[{"id":"fixture","enabled":True,"toolUse":False}],"thinking":"low"}]}
 slots={"activeId":"slot-a","slots":[{"id":"slot-a","name":"器物架","savedAt":"2026-12-17T00:00:00Z","state":state}]}
 seed={"wanshi.saves.v1":D(slots,ensure_ascii=False),"wanshi.apis.v1":D(profile)}
 instrumentation="""(()=>{let creations=0,draws=0,depths=[];const old=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...a){if(t!=="webgl")return old.call(this,t,...a);creations++;const gl=old.call(this,t,...a);if(gl){depths.push(gl.getParameter(gl.DEPTH_BITS));const paint=gl.drawArrays.bind(gl);gl.drawArrays=(...args)=>{draws++;return paint(...args);};}return gl;};window.meshProof=()=>[creations,draws,depths];})();"""
 page.add_init_script(instrumentation+"if(window===top && location.origin==="+D(SITE)+"&&!sessionStorage.seed){sessionStorage.seed='1';for(const[k,v]of Object.entries("+D(seed)+"))localStorage.setItem(k,v);}")
 raw=reply();parts=[raw[i:i+78] for i in range(0,len(raw),78)]
 frames=''.join('data: '+D({"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":s},"finish_reason":None}]},ensure_ascii=False)+'\n\n' for s in parts)
 frames+='data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'
 ctx.route("**/*",lambda r:serve(app,r,calls,errors,frames,loads))
 def tap(q):q.scroll_into_view_if_needed();(q.tap if w<500 else q.click)()
 def render_count():return page.evaluate("window.meshProof()")
 def measure(node):return [round(float(node.get_attribute('data-'+x)),2) for x in ("yaw","pitch")]
 report_name="mesh-"+str(w)+("-no-gpu" if no_gpu else "")
 try:
  page.goto(SITE+"/",wait_until="domcontentloaded")
  page.locator(".resume:visible,.feed:visible").first.wait_for()
  if page.locator(".resume:visible").count():tap(page.locator(".resume:visible").first)
  page.locator(".composer textarea").fill("先看看观察架这两种物件，别搬也别修。")
  ck("no 3D lazy asset at boot",not any("SceneMeshOrbit" in item for item in loads))
  tap(page.locator(".send-btn:visible"))
  page.locator(".stop-btn:visible").wait_for(state="hidden")
  group=page.locator(".feed:visible .assistant-group").filter(has_text=HEAD).last
  m=group.locator(".g-mesh-orbit").filter(has_text="前后色片")
  m.wait_for();other=group.locator(".g-mesh-orbit").filter(has_text="截棱方石")
  page.wait_for_timeout(650) # read after automatic post-stream positioning, before explicit interaction
  d["feedAfterRendering"]=page.locator(".feed:visible").evaluate("e=>[e.scrollTop,e.scrollHeight,e.clientHeight]")
  ck("serialised mesh instructions appear in actual capability supply",len(calls)==1 and "可用 objects:[] 与 mesh3d:" in calls[0]["messages"][0]["content"])
  ck("two independent authored meshes; both static without a click",m.get_attribute("data-view-mode")==other.get_attribute("data-view-mode")=="poster" and render_count()[0]==0)
  ck("old 2D and malformed geometry sibling fall back with no fake mesh",group.locator("svg.g-scene-view").count()==2 and group.locator(".g-mesh-orbit").count()==2)
  ck("human output doesn't expose protocol",not re.search('wanshi-ui|mesh3d|\\[计\\]',group.inner_text()))
  start=render_count()
  saved_state=runpy.run_path(str(ROOT/'tests/m18-buffered-chat-browser.py'))['state_head']
  def canonical():
   s=saved_state(page)
   return {k:s.get(k) for k in ('step','time','stats','character','messages','decisions','dash','chronicle')}
  official=canonical()
  stage_first=m.locator(".g-mesh-stage")
  def centre_n(n):
   n.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(110)
  centre_n(stage_first)
  def real_touch(n,dx,dy):
   r=n.bounding_box();x=r["x"]+(r["width"]-dx)/2;y=r["y"]+(r["height"]-dy)/2
   cdp=ctx.new_cdp_session(page)
   def send(typ,x=None,y=None):
    cdp.send("Input.dispatchTouchEvent",{"type":typ,"touchPoints":[] if x is None else [{"x":x,"y":y,"id":1}]})
   send("touchStart",x,y)
   for i in range(1,9):
    send("touchMove",x+dx*i/8,y+dy*i/8);page.wait_for_timeout(28)
   send("touchEnd");page.wait_for_timeout(170)
  feed=page.locator(".feed:visible")
  if w<500 and not no_gpu:
   s0=feed.evaluate("e=>e.scrollTop")
   real_touch(stage_first,2,-110)
   s1=feed.evaluate("e=>e.scrollTop")
   d["verticalScrollPx"]=s1-s0
   ck("natural vertical swipe from inside a static figure really scrolls prose, no native GPU or camera",s1>s0+40 and render_count()[0]==0 and measure(m)==[0,0])
   centre_n(stage_first);stage_first.tap()
   ck("tap without a horizontal drag does not activate GPU",render_count()[0]==0 and m.get_attribute("data-view-mode")=="poster")
  if no_gpu:
   real_touch(stage_first,70,2)
   expect(m.get_by_role("status")).to_contain_text("暂不能实时转动")
   ck("disabled GPU: horizontal attempt keeps pose and authored figure static with explicit notice",m.get_attribute("data-view-mode")=="poster" and m.locator('svg polygon').count()>=2 and render_count()[1]==0 and measure(m)==[0,0])
   tap(m.get_by_role("button",name="转动观察"))
   expect(m.get_by_role("status")).to_contain_text("暂不能实时转动")
  else:
   tap(m.get_by_role("button",name="转动观察"))
   expect(m).to_have_attribute("data-view-mode","perspective")
   mc=m.locator("canvas")
   page.wait_for_timeout(180)
   bytes0=mc.screenshot(path=str(out/(report_name+"-depth.png")))
   im=Image.open(io.BytesIO(bytes0)).convert('RGB')
   mid=im.getpixel((im.width//2,im.height//2));d["frontDepthPixel"]=mid
   ck("near green occludes later rear gold; real nonzero WebGL depth",mid[1]>mid[0]*1.35 and mid[2]>mid[0]*1.2 and all(x>=16 for x in render_count()[2]))
   b0=render_count();page.wait_for_timeout(200);ck("no idle frame pumping",render_count()[1]==b0[1])
   tap(m.get_by_role("button",name="结束转动"))
   tap(other.get_by_role("button",name="转动观察"));expect(other).to_have_attribute("data-view-mode","perspective")
   stage=other.locator(".g-mesh-stage");stage.scroll_into_view_if_needed()
   if w>=500:ck("starting inspection moves keyboard focus into the figure",stage.evaluate("e=>e===document.activeElement"))
   canvas=other.locator("canvas");page.wait_for_timeout(140)
   image0=canvas.screenshot(path=str(out/(report_name+"-3d-start.png")))
   before=measure(other);dc=render_count()[1]
   bb=stage.bounding_box();x=bb["x"]+bb["width"]*.37;y=bb["y"]+bb["height"]*.44
   if w<500:
    cdp=ctx.new_cdp_session(page)
    def touch(mode,px=0,py=0):cdp.send("Input.dispatchTouchEvent",{"type":mode,"touchPoints":[] if mode=="touchEnd" else [{"id":1,"x":px,"y":py}]})
    touch("touchStart",x,y)
    for j in range(1,9):touch("touchMove",x+j*11,y+j*6);page.wait_for_timeout(27)
    touch("touchEnd")
   else:
    stage.press("Shift+ArrowRight");stage.press("Shift+ArrowDown")
   page.wait_for_timeout(145)
   after=measure(other);image1=canvas.screenshot(path=str(out/(report_name+"-3d-drag.png")))
   ck("actual input changes both orbit axes and rendered pixels",after[0]>before[0]+15 and after[1]>before[1]+15 and image0!=image1 and render_count()[1]>dc)
   ck("no page pinch zoom or horizontal viewport overflow",page.evaluate("visualViewport.scale===1&&document.documentElement.scrollWidth<=innerWidth"))
   ck("first figure's pose unchanged while second moves",measure(m)==[0,0])
   nav=page.get_by_role("navigation",name="底部导航")
   tap(nav.get_by_role("button",name="正文",exact=True))
   reader=page.get_by_label("本章正文");reader.wait_for()
   expect(reader.get_by_text(HEAD,exact=True)).to_be_visible()
   ck("actual reader available while looking",reader.get_by_text(HEAD,exact=True).count()==1)
   tap(nav.get_by_role("button",name="叙事",exact=True))
   ck("came back to same observed pose",measure(other)==after)
   ck("local controls still safe and no new authorization",not group.get_by_text("确认",exact=True).count())
   d["motions"]={"before":before,"after":after}
  ck("camera and reading preserve the existing canonical save",official==canonical())
  ck("only original local request and no page errors/external",len(calls)==1 and not errors and not pageerrors)
  d["glCounters"]=render_count()
 except Exception as exc:
  d["error"]=str(exc)
  try:d["afterError"]={"gl":render_count(),"figures":page.locator(".g-mesh-orbit").evaluate_all("a=>a.map(f=>[f.dataset.viewMode,f.getBoundingClientRect().toJSON()])")}
  except Exception:pass
  try:page.screenshot(path=str(out/(report_name+"-first-error.png")))
  except Exception:pass
 finally:
  d["postCount"]=len(calls);(out/(report_name+".json")).write_text(D(d,ensure_ascii=False,indent=2));ctx.close()
 print(D(d,ensure_ascii=False),flush=True)
 return not(d["failures"] or d.get("error"))
if __name__=="__main__":
 p=argparse.ArgumentParser();p.add_argument("app",type=Path);p.add_argument("out",type=Path);p.add_argument("--no-gpu",action="store_true");p.add_argument("--width",type=int,default=320);a=p.parse_args()
 a.out.mkdir(exist_ok=True)
 flags=["--no-sandbox","--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"]
 flags+=["--disable-webgl"] if a.no_gpu else ["--use-angle=swiftshader","--enable-unsafe-swiftshader"]
 with sync_playwright() as p:
  b=p.chromium.launch(executable_path=os.environ["CHROMIUM_BIN"],args=flags);ok=run(b,a.app.resolve(),a.out.resolve(),a.width,a.no_gpu);b.close()
  if not ok:raise SystemExit(1)
