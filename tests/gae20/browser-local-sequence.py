"""Synthetic radio-editing story: atomic, user-triggered local math before and after the final token."""
import argparse,json,mimetypes,os,runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright,expect

ROOT=Path(__file__).resolve().parents[2]
Q=runpy.run_path(str(ROOT/"tests/gae20/browser-model-choices.py"))
BASE,POST,write,check,digest,MOCK,lit,ref,op,bind,expr,FENCE=[Q[k] for k in ("BASE","POST","write","check","digest","MOCK","lit","ref","op","bind","expr","FENCE")]
QA=Q["QA"]
QUESTION="午夜电台收到一份旧磁带。两条轨原来分别在第2秒、第5秒，我想反复换个衔接：前轨换到原来的后轨，后轨留在旧前轨再往后一秒。试到满意才播。"
ACK="调音台的红灯这才亮起。"
CONTINUE_QUESTION="不要播出。节目组想把上一张试拼台的章名换成‘等风停’，不动两条轨的试拼结果。"
CONTINUE_TEXT="她翻出另一张空纸签。"
CONTINUE_PROSE="海堤上的灯慢慢暗了。"
STOP_TEXT="她没有碰控制台，只把窗边的开关按下。"
UPDATED_TITLE="等风停"
HEAD="赵雁把最干净的两段磁带拿出来，留出短短的一格白。"
TAIL="\n窗外的公共汽车鸣了一声笛。"
SWAP, RATIO, GO="试拼一次","试算等分","播出此版"
ACT="按此剪辑播出"
NA="非法局部"
NOTE="纸本留白"
def compose(case):
    a,b,seen,unused,mark,div="前轨","后轨","交叠","静默见证","页签","格距"
    born={a:2,b:5,seen:False,unused:7,mark:0,div:0,"播报备注":"","行动":""}
    aw=op("add",ref(a),lit(1))
    weave=op("sum",ref(a),ref(b))
    def action(label,pairs,key):
        return dict(type="Button",id=key,props=dict(label=label,action={"type":"updateLocalState","set":[{"key":k,"expression":v} for k,v in pairs]}))
    if case=="bad":
        # One invalid operand must prevent all siblings from writing, never
        # reset the already-existing local state / active narrative, or submit.
        nodes=[action("未知字段",[(a,lit(40)),(b,ref("无此磁道"))],"bad-ref"),
               action("不能写字串",[(a,lit(41)),(b,lit(NA))],"bad-type"),
               action("不能预替玩家决定",[(a,lit(42)),("行动",lit(NA))],"bad-action"),
               action("不能抹用户取值",[(a,lit(43)),(div,lit(7))],"bad-input")]
    else: nodes=[]
    nodes += [
        dict(type="Title",id="mix-head",props=dict(text="两条轨，半秒风声")),
        action(SWAP,[(a,ref(b)),(b,aw),(seen,op("gt",ref(a),ref(b))),(unused,op("add",ref(unused),lit(1)))],"weave"),
        dict(type="Caption",when=ref(seen),props=dict(text="前一版的前轨比后轨更迟。")),
        dict(type="Metric",id="a",props=dict(label=a,unit="秒"),bind=bind("value",a)),
        dict(type="Metric",id="b",props=dict(label=b,unit="秒"),bind=bind("value",b)),
        dict(type="Metric",id="sum",props=dict(label="合计",unit="秒"),bind=expr("value",weave)),
        dict(type="DataGrid",id="current",props=dict(columns=["轨序","时刻"],rows=[{"轨序":a,"时刻":ref(a)},{"轨序":b,"时刻":ref(b)}])),
        dict(type="FChart",id="curve",props=dict(kind="mirror",palette="mineral",label="两个接点",unit="秒",labels=["前轨","后轨"],data=[
            dict(label="试拼",values=[ref(a),ref(b)]),dict(label="基准",values=[2,5])])),
        dict(type="Metric",id="inhibit",when=lit(False),props=dict(label="不公开试算",unit="次"),bind=bind("value",unused)),
        dict(type="Input",id="note",props=dict(name="播报备注",label="播报备注",placeholder="播报备注"),bind=bind("value","播报备注")),
        dict(type="Slider",id="divisor",props=dict(name=div,label="另一段暂分几格",min=0,max=4,step=1,unit="格"),bind=bind("value",div)),
        action(RATIO,[(mark,op("divide",lit(12),ref(div)))],"maybe"),
        dict(type="Caption",id="quarter",when=op("eq",ref(mark),lit(6)),props=dict(text="这段可以平分成两个六秒。")),
        dict(type="Button",id="live",props=dict(label=GO,variant="primary",action=dict(type="submitIntent",value=ACT if case=="custom" else "确认行动",set=dict(key="行动",value=ACT))))
    ]
    return dict(schema="wanshi-composition",version=1,state=born,root=dict(type="Column",id="splice",children=nodes))


def run(browser,app,out,width,mode,flow,record=False):
    h=794 if width==320 else 844 if width==390 else 900
    folder=out/f"{flow}-{mode}-{width}"
    folder.mkdir(mode=0o700)
    touch=width<500
    vid=dict(record_video_dir=str(folder),record_video_size=dict(width=width,height=h)) if record else {}
    ctx=browser.new_context(viewport=dict(width=width,height=h),is_mobile=touch,has_touch=touch,service_workers="block",accept_downloads=False,**vid)
    page=ctx.new_page()
    page.set_default_timeout(6200)
    QA["seed"](page)
    # Alter only synthetic seed's genre and title before app init.
    page.add_init_script("""if(location.origin===%s){let s=JSON.parse(localStorage.getItem('wanshi.saves.v1')||'null');if(s){for(const x of s.slots) x.state.genre='entertainment';localStorage.setItem('wanshi.saves.v1',JSON.stringify(s));}}"""%json.dumps(BASE))
    page.add_init_script(MOCK.replace("ENDPOINT",json.dumps(POST)))
    front=HEAD+"\n"+FENCE+"wanshi-ui\n"+json.dumps(compose(mode),ensure_ascii=False)+"\n"+FENCE+"\n"
    row=dict(width=width,mode=mode,flow=flow,status="failed",blocked=[],errors=[],samples=[],fixtureSha256=digest((front+TAIL).encode()))
    calls=[]
    editing=flow!="confirm"
    page.on("pageerror",lambda e:row['errors'].append(str(e)[:250]))
    def route(rt):
        req=rt.request
        url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            h={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*","access-control-expose-headers":"x-held"}
            if req.method=="OPTIONS":
                return rt.fulfill(status=204,headers=h)
            calls.append(req.post_data_json)
            write(folder/f"call-{len(calls)}.json",calls[-1])
            if len(calls)==1 or editing and len(calls)==2:
                return rt.fulfill(status=200,headers={**h,"x-held":"1"},content_type="text/event-stream",body=": held\n\n")
            if len(calls)==(2 if flow in ("confirm","stop") else 3):
                return rt.fulfill(status=200,headers=h,content_type="text/event-stream",body=QA["stream"](ACK))
        row["blocked"].append(req.method+" "+str(url.hostname))
        return rt.abort()
    ctx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    panel=feed.locator(".story-composition").first
    group=feed.locator(".assistant-group").last
    stop=page.locator(".stop-btn:visible")
    tap=lambda loc: (loc.tap if touch else loc.click)()
    btn=lambda name:panel.get_by_role("button",name=name,exact=True)
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def sample(a,b,shared,label,pending,div=0,calculate=False,preserve=None):
        page.wait_for_timeout(125)
        snap=panel.evaluate("""p=>{
          let controls=Object.fromEntries([...p.querySelectorAll('button')].map(e=>[e.getAttribute('aria-label')||e.textContent.trim(), e.disabled]));
          return {values:[...p.querySelectorAll('.g-metric-value')].map(e=>e.innerText),
                  cells:[...p.querySelectorAll('tbody tr')].map(e=>[...e.cells].map(c=>c.innerText)),
                  bars:[...p.querySelectorAll('.g-fchart-bar')].map(e=>Number(e.getAttribute('width'))),
                  series:[...p.querySelectorAll('.g-fchart-details li')].map(e=>e.textContent),
                  controls, text:p.innerText, div:p.querySelector('input[type=range]')?.value,
                  memo:p.querySelector('input[type=text]')?.value, same:p===window.__mixingPanel,
                  life:p.closest('[inert]')===null};
        }""")
        snap.update(label=label,posts=len(calls));row["samples"].append(snap)
        check(snap["values"]==[str(a),str(b),str(a+b)],f"{label}: non-atomic tuple expected {(a,b)}, got {snap['values']}")
        check(snap["cells"]==[["前轨",str(a)],["后轨",str(b)]] and snap["series"]==[f"试拼：{a}, {b}秒","基准：2, 5秒"],f"{label}: charts are not reactive")
        check(len(snap["bars"])==4 and all(abs(w-34*n/max(a,b,5))<.07 for w,n in zip(snap["bars"],[a,b,2,5])),"misleading geometry")
        check(("前一版的前轨比后轨更迟。" in snap["text"])==shared,"boolean local result not atomic")
        check(snap["controls"].get(GO) is pending,"confirmation permitted during streaming or blocked after")
        check(snap["controls"].get(SWAP) is False and snap["life"],"local math blocked")
        check((RATIO not in snap["controls"] or snap["controls"][RATIO] is True) if div==0 else snap["controls"].get(RATIO) is False,"invalid denominator didn't disable locally, or it stayed disabled after recovery")
        check(snap["div"]==str(div) and ("这段可以平分成两个六秒。" in snap["text"])==calculate,"invalid denominator wrote value or displayed stale output")
        check("静默见证" not in snap["text"] and "不公开试算" not in snap["text"] and NA not in snap["text"],"internal state escaped")
        if preserve is not None:
            check(snap["same"]==preserve,"replaced the panel unexpectedly")
        check(len(calls)==1,"local math sent a model request")
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(QUESTION)
        page.wait_for_timeout(1280);tap(page.locator(".send-btn:visible"))
        page.wait_for_function("typeof window.releaseChunk==='function'")
        check(page.evaluate("v=>window.releaseChunk([v,false])",front[:len(front)//2]),"failed to release incomplete fence")
        page.wait_for_timeout(125)
        check(not btn(SWAP).count() or btn(SWAP).first.is_disabled() or btn(SWAP).first.evaluate("e=>!!e.closest('[inert]')"),"unclosed fence permitted local action")
        check(page.evaluate("v=>window.releaseChunk([v,false])",front[len(front)//2:]),"failed to close frame")
        panel.wait_for()
        panel.evaluate("p=>window.__mixingPanel=p")
        sample(2,5,False,"pending-initial",True,preserve=True)
        if mode=="bad":
            for label in ("未知字段","不能写字串","不能预替玩家决定","不能抹用户取值"):
                if btn(label).count():
                    check(btn(label).is_disabled() or btn(label).evaluate("e=>!!e.closest('[inert]')"),"invalid batch still interactive: "+label)
            sample(2,5,False,"invalid-batches-still-untouched",True,preserve=True)
        slider=panel.get_by_role("slider",name="另一段暂分几格")
        wires=[m["content"] for m in calls[0]["messages"] if m["role"]=="system"]
        check(sum(x.count("批量试算") for x in wires)==1 and "隐藏项、私有中间量" in "".join(wires),"model's actual request did not advertise the capabilities")
        check(all(QUESTION not in x for x in wires),"synthetic task leaked into system instructions")
        tap(btn(SWAP));sample(5,3,False,"pending-click-1",True,preserve=True)
        tap(btn(SWAP));sample(3,6,True,"pending-click-2",True,preserve=True)
        tap(btn(SWAP))
        check(page.evaluate("v=>window.releaseChunk([v,true])",TAIL),"failed to release final token")
        stop.wait_for(state="hidden")
        group.get_by_text(TAIL.strip()).wait_for()
        sample(6,4,False,"after-final-click-3",False,preserve=True)
        tap(btn(SWAP));sample(4,7,True,"after-final-click-4",False,preserve=True)
        slider.press("ArrowRight");slider.press("ArrowRight")
        ratio=btn(RATIO)
        cdp=ctx.new_cdp_session(page)
        for _ in range(6):
            g=ratio.evaluate("""e=>{const r=e.getBoundingClientRect(),f=e.closest('.feed').getBoundingClientRect(),
              c=document.querySelector('.composer-wrap').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2,
              left:f.left,top:f.top,bottom:Math.min(f.bottom,c.top),hit:e.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),a:r.top,b:r.bottom}}""")
            row.setdefault("physicalRatio",[]).append(g)
            if g["hit"] and g["a"]>=g["top"] and g["b"]<g["bottom"]:break
            mid=(g["top"]+g["bottom"])/2
            direction=-1 if g["y"]>=g["bottom"]-25 else 1
            def send(k,y=None):
                cdp.send("Input.dispatchTouchEvent",{"type":k,"touchPoints":[] if y is None else [{"id":1,"x":g["left"]+12,"y":y}]})
            if not touch:
                page.mouse.move(g["left"]+12,mid);page.mouse.wheel(0,-direction*150);page.wait_for_timeout(750);continue
            send("touchStart",mid)
            for j in range(1,13):
                send("touchMove",mid+direction*j*12);page.wait_for_timeout(25)
            send("touchEnd");page.wait_for_timeout(750)
        check(g["hit"] and g["a"]>=g["top"] and g["b"]<g["bottom"],"ratio button not in unobstructed viewport")
        h=ratio.bounding_box()
        check(abs(h['y']+h['height']/2-g['y'])<.5,"ratio moves before touch")
        (page.touchscreen.tap if touch else page.mouse.click)(g["x"],g["y"])
        sample(4,7,True,"recovered-ratio",False,div=2,calculate=True,preserve=True)
        memo=panel.get_by_placeholder("播报备注");memo.fill(NOTE);memo.blur()
        page.wait_for_timeout(430)
        page.reload(wait_until="domcontentloaded");enter();panel.wait_for()
        sample(4,7,True,"reopened",False,div=2,calculate=True,preserve=False)
        expect(memo).to_have_value(NOTE)
        if editing:
            page.locator(".composer textarea").fill(CONTINUE_QUESTION)
            page.wait_for_timeout(250);tap(page.locator(".send-btn:visible"))
            page.wait_for_function("typeof window.releaseChunk==='function'")
            check(len(calls)==2 and NOTE not in json.dumps(calls[1],ensure_ascii=False),"draft went to provider before approval")
            if flow=="stop":
                check(page.evaluate("v=>window.releaseChunk([v,false])",STOP_TEXT),"failed to release stopped text")
                group.get_by_text(STOP_TEXT).wait_for()
                tap(stop);stop.wait_for(state="hidden")
                page.wait_for_timeout(340)
            else:
                edits=[dict(replace="mix-head",node=dict(type="Title",id="mix-head",props=dict(text=UPDATED_TITLE)))]
                if flow in ("rewire","unit"):
                    node=next(n for n in compose(mode)["root"]["children"] if n.get("id")==("weave" if flow=="rewire" else "a"))
                    if flow=="rewire":node["props"]["action"]["set"][1]["expression"]["args"][1]["literal"]=2
                    else:node["props"]["unit"]="帧"
                    edits.append(dict(replace=node["id"],node=node))
                envelope=dict(schema="wanshi-composition",version=1,continueFrom="splice",edits=edits)
                update=CONTINUE_TEXT+"\n"+FENCE+"wanshi-ui\n"+json.dumps(envelope,ensure_ascii=False)+"\n"+FENCE+"\n"+CONTINUE_PROSE
                check(page.evaluate("v=>window.releaseChunk([v,true])",update),"failed to release continuation")
                group.get_by_text(CONTINUE_PROSE).wait_for()
                stop.wait_for(state="hidden")
            page.reload(wait_until="domcontentloaded");enter();panel.wait_for()
            expect(group.get_by_text(STOP_TEXT if flow=="stop" else CONTINUE_PROSE)).to_be_visible()
            reading=panel.evaluate("""p=>({a:[...p.querySelectorAll('.g-metric-value')].map(e=>e.textContent.trim()),title:p.querySelector('.g-title')?.textContent,memo:p.querySelector('input[type=text]')?.value,frozen:!!p.querySelector('button[data-submit]')?.closest('[inert]'),plot:[...p.querySelectorAll('.g-fchart-details li')].map(e=>e.textContent)})""")
            row["history"]=reading
            expected=["2","5","7"] if flow in ("rewire","unit") else ["4","7","11"]
            a,b,_=expected
            check(reading["a"]==expected and reading["plot"]==[f"试拼：{a}, {b}秒","基准：2, 5秒"],"calculated draft did not respect "+flow+" authority: "+str(reading))
            check(reading["memo"]==NOTE,"ordinary visible draft lost")
            check(reading["title"]==(UPDATED_TITLE if flow!="stop" else "两条轨，半秒风声"),"unexpected composition title change")
            if flow=="stop":
                check(reading["frozen"],"aborted follow-up revived previous authority")
                target=btn(GO)
                if target.count():
                    pos=target.bounding_box()
                    if pos:
                        (page.touchscreen.tap if touch else page.mouse.click)(pos['x']+pos['width']/2,pos['y']+pos['height']/2)
                        page.wait_for_timeout(280)
                check(len(calls)==2 and not row["blocked"] and not row["errors"],"stopped replay regains outbound authority")
                row["status"]="offline passed";return row
            check(not reading["frozen"],"continued exact identity was frozen")
            old=feed.get_by_role("button",name="对照上版",exact=True)
            geo="""el=>{const f=el.closest('.feed'),r=f.getBoundingClientRect(),b=el.getBoundingClientRect();
              const c=document.querySelector('.composer-wrap').getBoundingClientRect(),n=document.querySelector('.tabbar').getBoundingClientRect();
              return {x:r.x+8,top:r.top,bottom:Math.min(r.bottom,c.top,n.top),target:b.y+b.height/2,y:b.y,scroll:f.scrollTop};}"""
            log=[old.evaluate(geo)]
            cdp=ctx.new_cdp_session(page)
            for _ in range(6):
                g=log[-1]
                if g["top"]+28<g["target"]<g["bottom"]-28:break
                mid=(g["top"]+g["bottom"])/2
                direction=-1 if g["target"]>=g["bottom"]-28 else 1
                def point(kind,y=None):
                    cdp.send("Input.dispatchTouchEvent",{"type":kind,"touchPoints":[] if y is None else [{"x":g["x"],"y":y,"id":1}]})
                point("touchStart",mid)
                for i in range(1,13):
                    point("touchMove",mid+direction*i*13);page.wait_for_timeout(20)
                point("touchEnd")
                page.wait_for_timeout(240);log.append(old.evaluate(geo))
            stable=0
            for _ in range(25):
                page.wait_for_timeout(80)
                log.append(old.evaluate(geo))
                stable=stable+1 if abs(log[-2]["scroll"]-log[-1]["scroll"])<.5 else 0
                if stable>=3:break
            check(stable>=3,"reading never settled after restore or touch")
            page.wait_for_timeout(1000)
            log.append(old.evaluate(geo))
            row["naturalScrollFrames"]=log
            check(abs(log[-1]["scroll"]-log[-2]["scroll"])<2,"reading pulled away after real scroll")
            check(log[-1]["top"]+25<log[-1]["target"]<log[-1]["bottom"]-25,"button not reachable above composer by real scroll")
            point=old.evaluate("""async el=>{
              const sample=()=>{
                const r=el.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;
                const hit=document.elementFromPoint(x,y);
                return {x,y,w:r.width,h:r.height,hit:!!hit&&el.contains(hit),
                  inside:r.left>=0&&r.top>=el.closest('.feed').getBoundingClientRect().top&&r.right<=innerWidth&&
                    r.bottom<=Math.min(innerHeight,document.querySelector('.composer-wrap').getBoundingClientRect().top,
                      document.querySelector('.tabbar').getBoundingClientRect().top),
                  live:el.isConnected&&!el.disabled&&!el.closest('[inert]')};
              };
              const frame=()=>new Promise(r=>requestAnimationFrame(r));
              let first=null,second=null,stable=false,frameCount=0;
              const started=performance.now(),frames=[];
              const valid=p=>p.hit&&p.inside&&p.live&&p.w>0&&p.h>0;
              while(frameCount<40&&performance.now()-started<2000){
                await frame(); second=sample(); frames.push(second);frameCount++;
                if(first&&valid(first)&&valid(second)&&['x','y','w','h'].every(k=>Math.abs(first[k]-second[k])<.5)){stable=true;break;}
                if(frameCount<40)first=second;
              }
              return {first,second,stable,frameCount,frames};
            }""")
            row["revisionTapGeometry"]=point
            check(point["stable"] and all(p["hit"] and p["inside"] and p["live"] and p["w"]>0 and p["h"]>0
                  for p in (point["first"],point["second"])),"previous revision button not stable and physically exposed")
            p=point["second"]
            (page.touchscreen.tap if touch else page.mouse.click)(p["x"],p["y"])
            prev=feed.locator(".revision-previous").first
            row["previous"]=prev.evaluate("""p=>({values:[...p.querySelectorAll('.g-metric-value')].map(e=>e.textContent.trim()), title:p.querySelector('.g-title')?.textContent, frozen:!!p.closest('[inert]')})""")
            check(row["previous"]=={"values":["4","7","11"],"title":"两条轨，半秒风声","frozen":True},"original calculated draft rewrote or regained permission when viewed")
            tap(feed.get_by_role("button",name="收起上版",exact=True))
        if record:
            btn(SWAP).evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(300)
            page.screenshot(path=str(folder/"same-composition.png"))
        go=btn(GO);go.evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(160)
        box=go.bounding_box();x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
        hit=(page.touchscreen.tap if touch else page.mouse.click)
        hit(x,y);hit(x,y)
        group.get_by_text(ACK).wait_for()
        stop.wait_for(state="hidden")
        check(len(calls)==(2 if flow=="confirm" else 3),"not exactly one actual handoff")
        sent=json.loads(calls[-1]["messages"][-1]["content"])["玩家输入"]
        row["decision"]=sent
        values=sent.splitlines()
        expected={"格距：2",f"播报备注：{NOTE}"}
        if flow not in ("rewire","unit"):expected|={"前轨：4","后轨：7"}
        check(values and values[0]==ACT and set(values[1:])==expected,"changed closed/visible result not forwarded or hidden value forwarded: "+sent)
        check(NOTE not in json.dumps(calls[:-1],ensure_ascii=False),"unconfirmed note in model request")
        check(not row["blocked"] and not row["errors"],"unexpected external requests or JS exceptions")
        row["status"]="offline passed"
    except Exception as e:
        row["failure"]=str(e)[:800]
        if not page.is_closed():
            write(folder/"last-visible.txt",page.locator("body").inner_text()[-2200:])
            page.screenshot(path=str(folder/"failure.png"))
    finally:
        row["mockPOSTs"]=len(calls)
        write(folder/"result.json",row)
        page.wait_for_timeout(400);ctx.close()
    print(folder.name,row["status"],row.get("failure",""),flush=True)
    return row

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append");p.add_argument("--case",choices=("clean","bad","custom"),action="append")
    p.add_argument("--record",action="store_true");p.add_argument("--flow",choices=("stop","carry","rewire","unit","confirm"),action="append")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,exist_ok=False,mode=0o700)
    r={"offlineOnly":True,"appSha256":digest(app.read_bytes()),"scriptSha256":digest(Path(__file__).read_bytes()),"rows":[]}
    with sync_playwright() as pw:
      b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        r["chromium"]=b.version
        for width in dict.fromkeys(a.width or (320,390,1440)):
            for mode in dict.fromkeys(a.case or ("clean","bad")):
                for flow in dict.fromkeys(a.flow or ("confirm",)):
                    r["rows"].append(run(b,app,out,width,mode,flow,a.record))
                    write(out/"report.json",r)
      finally:b.close()
    raise SystemExit(int(any(x["status"]!="offline passed" for x in r["rows"])))
if __name__=="__main__":main()

