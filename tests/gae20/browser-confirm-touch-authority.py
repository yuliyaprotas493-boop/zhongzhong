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


def run(browser,app,out,width,mode,flow,record=False,activation="touch",skip_fault_probe=False):
    h=794 if width==320 else 844 if width==390 else 900
    folder=out/f"{flow}-{mode}-{width}-{activation}"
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
    page.add_init_script('(() => {\n  let current;\n  const snapshot=()=>{\n    const btn=document.querySelector(\'.stop-btn\');\n    const send=document.querySelector(\'.send-btn\');\n    const pane=document.querySelector(\'.composer,.chat-composer\');\n    const saving=pane?.querySelector(\'.stop-btn.is-saving[aria-busy="true"]:disabled\');\n    const input=pane?.querySelector(\'textarea\');\n    return {\n      doc:window.__qaDocNonce,\n      stopVisible:!!btn?.getClientRects().length && getComputedStyle(btn).visibility===\'visible\',\n      stopText:btn?.innerText||btn?.getAttribute(\'aria-label\')||btn?.getAttribute(\'title\'),\n      sendPresent:!!send?.getClientRects().length, sendDisabled:!!send?.disabled, sendText:send?.innerText||send?.getAttribute(\'aria-label\')||send?.getAttribute(\'title\'),\n      savingPresent:!!saving?.getClientRects().length,savingText:saving?.innerText,savingLabel:saving?.getAttribute(\'aria-label\'),\n      inputData:input?.value,inputDisabled:!!input?.disabled,activation:navigator.userActivation?.hasBeenActive,\n      composer:pane?.innerText, active:!!current && !current.released,\n      events:current?.events.slice()??[], age:current?performance.now()-current.created:null\n    };\n  };\n  window.__qaDocNonce=Math.random().toString(36).slice(2);\n  window.__qaHoldSnapshot=snapshot;\n  window.__qaNativeHoldBegin=async()=>{\n    if(current&&!current.released)throw Error("only one synthetic storage hold");\n    const db=await new Promise((resolve,reject)=>{\n      const r=indexedDB.open(\'wanshi\');r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result);\n    });\n    if(!db.objectStoreNames.contains(\'kv\')){db.close();throw Error("test fake archive lacks kv");}\n    const tx=db.transaction([\'kv\'],\'readwrite\');\n    const st=tx.objectStore(\'kv\');\n    let ownsResolve,ownsReject,endResolve;\n    const owns=new Promise((resolve,reject)=>{ownsResolve=resolve;ownsReject=reject;});\n    const end=new Promise(resolve=>{endResolve=resolve;});\n    const h=current={created:performance.now(),released:false,events:[],end};\n    const log=(k)=>h.events.push({k,t:performance.now()});\n    function finish(status){\n      h.released=true;\n      log(status);db.close();endResolve(status);\n    }\n    tx.addEventListener(\'complete\',()=>finish(\'synthetic-blocker-committed\'),{once:true});\n    tx.addEventListener(\'abort\',()=>finish(\'synthetic-blocker-aborted\'),{once:true});\n    function pump(){\n      if(h.released)return;\n      if(performance.now()-h.created>8000){h.released=true;log(\'hard-safety-limit\');return;}\n      const req=st.get(\'offline-qa-unused-probe-key\');\n      req.addEventListener(\'success\',()=>{if(h.events.length===0){log(\'first-native-read-active\');ownsResolve(\'locked\');}pump();},{once:true});\n      req.addEventListener(\'error\',()=>ownsReject(req.error),{once:true});\n    }\n    pump();\n    return await owns;\n  };\n  window.__qaReleaseHeldStore=async()=>{\n    if(!current)return "none";\n    current.released=true;\n    current.events.push({k:\'explicit-hold-release\',t:performance.now()});\n    return await current.end;\n  };\n})()')
    front=HEAD+"\n"+FENCE+"wanshi-ui\n"+json.dumps(compose(mode),ensure_ascii=False)+"\n"+FENCE+"\n"
    row=dict(width=width,mode=mode,flow=flow,activation=activation,status="failed",blocked=[],errors=[],samples=[],fixtureSha256=digest((front+TAIL).encode()))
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

    guard_expected = os.environ.get("QA_EXPECT","loss")
    saving = page.locator('.composer .stop-btn.is-saving[aria-busy="true"]:disabled')
    def guard_reload(needle):
        # The artificial transaction is still active. Product source, request
        # payloads and native dialog behavior have not been substituted.
        page.wait_for_timeout(120)
        if guard_expected=="guard":
            saving.wait_for(state="visible")
            expect(saving).to_have_text("保存中")
            expect(saving).to_have_attribute("aria-label","正在保存本轮，完成前请勿刷新")
            scratch=page.locator(".composer textarea")
            check(scratch.is_enabled(),"player lost ability to prepare the next draft while saving")
            scratch.fill("暂留的下一条（不会发送）")
        row["heldUI"]=page.evaluate("()=>window.__qaHoldSnapshot()")
        held=row["heldUI"]
        check(held["active"] and held["activation"],"native lock or genuine tap activation missing before reload")
        dialogs=[]
        def choose_stay(d):
            dialogs.append({"kind":d.type,"message":d.message})
            d.dismiss()
        page.once("dialog",choose_stay)
        try:
            page.reload(wait_until="domcontentloaded",timeout=2700)
        except Exception as e:
            row["firstReloadReturn"]=str(e)[:420]
        if not dialogs:page.remove_listener("dialog",choose_stay)
        row["holdDialogs"]=dialogs
        row["duringHoldAfterReload"]=page.evaluate("()=>window.__qaHoldSnapshot()")
        same=held["doc"]==row["duringHoldAfterReload"]["doc"]
        row["sameDocumentAfterDeclining"]=same
        if guard_expected=="loss":
            check(not same and not dialogs,"negative comparator unexpectedly blocked navigation")
            enter();panel.wait_for()
            row["tailAfterReload"]=group.get_by_text(needle).count()>0
            row["olderDraftAfterReload"]=panel.get_by_placeholder("播报备注").input_value()
            check(not row["tailAfterReload"] and row["olderDraftAfterReload"]==NOTE,
                 "holding native kv did not produce the specific response-loss window")
            check(len(calls)==2 and not row["blocked"] and not row["errors"],"unexpected provider traffic or errors")
        else:
            check(same and len(dialogs)==1 and dialogs[0]["kind"]=="beforeunload","the real browser ignored choosing stay")
            check(held["savingPresent"] and held["inputData"]=="暂留的下一条（不会发送）" and (not held["sendPresent"] or held["sendDisabled"]),
                 "during save the status was absent or nonempty input could be sent")
            mark_native=page.evaluate("()=>window.__qaReleaseHeldStore()")
            row["releasedProtocol"]=mark_native
            check(mark_native=="synthetic-blocker-committed","native readwrite delay did not release")
            # UI is the sole ready signal for the following reload. Do not
            # wait for storage here, which could conceal the exact regression.
            stop.wait_for(state="hidden")
            page.locator(".composer .send-btn").wait_for(state="visible")
            dialogs=[]
            page.once("dialog",choose_stay)
            page.reload(wait_until="domcontentloaded",timeout=5000)
            if not dialogs:page.remove_listener("dialog",choose_stay)
            row["ordinaryReloadDialogs"]=dialogs
            check(not dialogs,"unload warning didn't clear after the product presented send again")
            enter();panel.wait_for()
            exact=group.get_by_text(needle,exact=True)
            expect(exact).to_be_attached()
            # A restored historical paragraph can have real DOM text but no
            # rendered innerText until its deferred paint region is visited.
            probe = """e=>{
              const r=e.getBoundingClientRect(), f=e.closest('.feed');
              const fr=f.getBoundingClientRect(), layers=[];
              for(let x=e;x&&x!==f;x=x.parentElement){
                const s=getComputedStyle(x);
                if(s.contentVisibility!=='visible') layers.push({
                  class:x.className,mode:s.contentVisibility,
                  painted:x.checkVisibility?.({contentVisibilityAuto:true}),
                  y:x.getBoundingClientRect().y
                });
              }
              function bottomLimit(selector){
                return [...document.querySelectorAll(selector)].flatMap(x=>{
                  const s=getComputedStyle(x), b=x.getBoundingClientRect();
                  if(s.visibility!=='visible'||Number(s.opacity)<.02||x.closest('[inert]')||
                     b.height<=1||b.width<30||b.bottom<=fr.y||b.top<=fr.y+12||b.top>=fr.bottom||
                     b.right<=fr.left||b.left>=fr.right)return [];
                  return [{kind:selector,top:b.top,bottom:b.bottom,left:b.left,right:b.right}];
                });
              }
              const overlays=bottomLimit('.composer-wrap').concat(bottomLimit('.composer'),bottomLimit('.tabbar'));
              const vv=window.visualViewport;
              const realTop=Math.max(fr.top,0,vv?.offsetTop??0), realBottom=Math.min(fr.bottom,innerHeight,
                    vv?vv.offsetTop+vv.height:innerHeight,...overlays.map(x=>x.top));
              const walker=document.createTreeWalker(e,NodeFilter.SHOW_TEXT);
              const spans=[];
              while(walker.nextNode()){
                const node=walker.currentNode, content=node.data;
                const first=content.search(/\S/u);
                if(first>=0) spans.push([node,first,content.trimEnd().length-1]);
              }
              function hit(spec,last){
                if(!spec)return null;
                const [node,first,lastIndex]=spec,i=last?lastIndex:first;
                const range=document.createRange();
                range.setStart(node,i);range.setEnd(node,i+1);
                const p=range.getBoundingClientRect(), x=p.x+p.width/2,y=p.y+p.height/2;
                const top=document.elementFromPoint(x,y);
                return {glyph:node.data[i],x,y,width:p.width,height:p.height,
                  within:p.top>=realTop+1&&p.bottom<=realBottom-1,
                  hitsProse:top===e||!!top&&e.contains(top),
                  hit:top?{tag:top.tagName,cls:typeof top.className==='string'?top.className:top.getAttribute('class')}:null};
              }
              return {raw:e.textContent,rendered:e.innerText,x:r.x,y:r.y,width:r.width,height:r.height,
                feed:{x:fr.x,y:fr.y,bottom:fr.bottom,width:fr.width,scrollTop:f.scrollTop},
                reading:{top:realTop,bottom:realBottom,overlays},
                glyphs:[hit(spans[0],false),hit(spans.at(-1),true)],layers};
            }"""
            row["tailMountedBeforeScroll"]=exact.evaluate(probe)
            row["tailAfterReload"]=row["tailMountedBeforeScroll"]["raw"]==needle
            row["olderDraftAfterReload"]=panel.get_by_placeholder("播报备注").input_value()
            check(row["tailAfterReload"],"ready-state immediate refresh dropped the exact reply from the actual history DOM")
            gestures=[]
            cdp=ctx.new_cdp_session(page) if touch else None
            def gesture(down,snap):
                fr=snap["feed"]; length=max(130,min(235,(fr["bottom"]-fr["y"])*.44)); mid=(fr["y"]+fr["bottom"])/2
                start=mid+length/2 if down else mid-length/2
                end=start-length if down else start+length
                x=fr["x"]+min(19,fr["width"]*.07)
                if cdp:
                    def push(kind,y):
                        cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[] if y is None else [{'x':x,'y':y,'id':1}]})
                    push('touchStart',start)
                    for k in range(1,10):
                        push('touchMove',start+(end-start)*k/9);page.wait_for_timeout(18)
                    push('touchEnd',None)
                else:
                    page.mouse.move(x,mid);page.mouse.wheel(0,280 if down else -280)
                page.wait_for_timeout(180)
                moved=exact.evaluate(probe)
                gestures.append({"from":fr["scrollTop"],"to":moved["feed"]["scrollTop"],"towardEnd":down})
                return moved
            snap=row["tailMountedBeforeScroll"]
            # Stress replay can deliberately read further up after the same
            # genuine fast reload, to record DOM vs deferred rendered text.
            if os.environ.get("QA_DEFERRED_STRESS")=="1":
                for _ in range(3):
                    if snap["feed"]["scrollTop"]<=2:break
                    snap=gesture(False,snap)
                row["tailDuringDeliberateTopScroll"]=snap
            def painted(s):
                return s["rendered"]==needle and s["height"]>0 and all(
                    g and g["within"] and g["hitsProse"] and g["width"]>0 and g["height"]>0
                    for g in s["glyphs"])
            for _ in range(9):
                if painted(snap):
                    break
                snap=gesture(snap["y"]>=snap["reading"]["top"]+2,snap)
            row["readerGesturesAfterReload"]=gestures
            row["tailPaintedAfterGestures"]=snap
            row["sameModelReplyAfterOrdinaryReload"]=snap["rendered"]
            check(painted(snap),"reply existed in the DOM but its first and last glyph were never painted and hit-tested within the unobscured reading viewport")
            page.screenshot(path=str(folder/"paint-verified.png"))

            # Storage is inspected only after navigation and visible text checks,
            # never before the critical immediate reload.
            row["durableTailRecordsAfterReload"]=page.evaluate("""needle=>new Promise((resolve,reject)=>{
              const open=indexedDB.open('wanshi');
              open.onerror=()=>reject(open.error);
              open.onsuccess=()=>{
                const db=open.result,tx=db.transaction(['kv'],'readonly'),store=tx.objectStore('kv');
                const records=store.getAll(),keys=store.getAllKeys();
                tx.oncomplete=()=>{
                  const matches=[];
                  records.result.forEach((v,i)=>{
                    const key=String(keys.result[i]);
                    if(key.startsWith('saves-record:v1:')&&key.includes(':messages:')&&JSON.stringify(v).includes(needle))matches.push(key);
                  });
                  db.close();resolve(matches);
                };
                tx.onabort=()=>{db.close();reject(tx.error);};
              };
            })""",needle)
            check(len(row["durableTailRecordsAfterReload"])==1 and row["olderDraftAfterReload"]==NOTE and len(calls)==2,
                  "original response was not durably saved exactly once, draft changed, or duplicate model action")
            check(not row["blocked"] and not row["errors"],"unexpected network or exception")
        row["status"]="offline passed";return row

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
        tap(btn(RATIO));sample(4,7,True,"recovered-ratio",False,div=2,calculate=True,preserve=True)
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
                check(page.evaluate("()=>window.__qaNativeHoldBegin()")=="locked","could not obtain native control transaction")
                tap(stop)
                return guard_reload(STOP_TEXT)
            else:
                edits=[dict(replace="mix-head",node=dict(type="Title",id="mix-head",props=dict(text=UPDATED_TITLE)))]
                if flow in ("rewire","unit"):
                    node=next(n for n in compose(mode)["root"]["children"] if n.get("id")==("weave" if flow=="rewire" else "a"))
                    if flow=="rewire":node["props"]["action"]["set"][1]["expression"]["args"][1]["literal"]=2
                    else:node["props"]["unit"]="帧"
                    edits.append(dict(replace=node["id"],node=node))
                envelope=dict(schema="wanshi-composition",version=1,continueFrom="splice",edits=edits)
                update=CONTINUE_TEXT+"\n"+FENCE+"wanshi-ui\n"+json.dumps(envelope,ensure_ascii=False)+"\n"+FENCE+"\n"+CONTINUE_PROSE
                check(page.evaluate("()=>window.__qaNativeHoldBegin()")=="locked","could not obtain native control transaction")
                check(page.evaluate("v=>window.releaseChunk([v,true])",update),"failed to release continuation")
                group.get_by_text(CONTINUE_PROSE).wait_for()
                return guard_reload(CONTINUE_PROSE)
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
            tap(old)
            prev=feed.locator(".revision-previous").first
            row["previous"]=prev.evaluate("""p=>({values:[...p.querySelectorAll('.g-metric-value')].map(e=>e.textContent.trim()), title:p.querySelector('.g-title')?.textContent, frozen:!!p.closest('[inert]')})""")
            check(row["previous"]=={"values":["4","7","11"],"title":"两条轨，半秒风声","frozen":True},"original calculated draft rewrote or regained permission when viewed")
            tap(feed.get_by_role("button",name="收起上版",exact=True))
        if activation == "touch" and width == 320 and flow == "confirm" and mode == "clean":
            cdp=ctx.new_cdp_session(page)
            journal=[]
            row["gestureJournal"]=journal
            page.evaluate("""()=>{
              window.__intentTrace=[];
              for(const type of ['pointerdown','pointerup','pointercancel','touchstart','touchend','touchcancel','click','scroll'])
                document.addEventListener(type,e=>{
                  const p=e.changedTouches?.[0]||e,x=p.clientX||0,y=p.clientY||0;
                  const b=e.target.closest?.('button');
                  const at=document.elementFromPoint(x,y)?.closest('button');
                  window.__intentTrace.push({type,trusted:e.isTrusted,actual:b?.textContent.trim()||null,
                    hit:at?.textContent.trim()||null,x,y,pointerType:e.pointerType??null,pointerId:e.pointerId??null,detail:e.detail??null, firesTouchEvents:e.sourceCapabilities?.firesTouchEvents??null,scroll:document.querySelector('.feed')?.scrollTop});
                },{capture:true,passive:true});
            }""")
            def aligned(room=0):
                return page.evaluate("""async ([ratio,go,room])=>{
                   const by=s=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===s&&!b.disabled);
                   const a=by(ratio),b=by(go);
                   b.scrollIntoView({block:'center',behavior:'instant'});
                   if(room)document.querySelector('.feed').scrollBy({top:-room,behavior:'instant'});
                   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
                   return [a,b].map(e=>{
                      const r=e.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
                      if(!e.contains(document.elementFromPoint(x,y))) throw Error('button not hittable: '+e.textContent);
                      return [x,y];
                   });
                }""",[RATIO,GO,room])
            def touch(kind,p=None):
                cdp.send('Input.dispatchTouchEvent',{'type':kind,'touchPoints':[] if p is None else [
                    {'x':p[0],'y':p[1],'id':13,'radiusX':1,'radiusY':1,'force':0.7}]})
            def scenario(name,start_idx,end,shift=False):
                a,b=aligned(86 if shift else 0)
                sta=[a,b][start_idx]; end=end(a,b)
                page.evaluate('()=>window.__intentTrace.length=0')
                touch('touchStart',sta)
                if shift:
                    page.evaluate("""delta=>document.querySelector('.feed').scrollBy({top:delta,behavior:'instant'})""", b[1]-a[1])
                    page.wait_for_timeout(100)
                    actual=page.evaluate("p=>document.elementFromPoint(...p)?.closest('button')?.textContent.trim()",sta)
                    check(actual==GO,"held coordinate did not shift from calculation to confirmation: "+str(actual))
                else:
                    for i in range(1,9):
                        touch('touchMove',[sta[k]+(end[k]-sta[k])*i/8 for k in range(2)])
                        page.wait_for_timeout(14)
                touch('touchEnd')
                page.wait_for_timeout(280)
                step={'name':name,'start':sta,'end':end,'postCount':len(calls),'events':page.evaluate('()=>window.__intentTrace')}
                journal.append(step)
                e=step['events']
                check(any(z['trusted'] and z['type']=='pointerdown' and z['actual']==([RATIO,GO][start_idx]) for z in e), "not actually started on intended control: "+name)
                check(len(calls)==1 and not row["blocked"],"unexpected submit: "+name)
            scenario('calculate-down-confirm-up',0,lambda a,b:b)
            scenario('confirm-down-calculate-up',1,lambda a,b:a)
            scenario('confirm-down-drag-outside',1,lambda a,b:[min(312,b[0]+110),b[1]+12])
            scenario('vertical-swipe-through-confirm',1,lambda a,b:[b[0],b[1]-170])
            scenario('horizontal-swipe-across-confirm',1,lambda a,b:[b[0]-115,b[1]])
            if not skip_fault_probe:
                scenario('calculate-down-layout-shifts-confirm-under-still-finger',0,lambda a,b:a,True)
            row['preIntentPosts']=len(calls)
            a,b=aligned()
            page.evaluate('()=>window.__intentTrace.length=0')
        if record:
            btn(SWAP).evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(300)
            page.screenshot(path=str(folder/"same-composition.png"))
        go=btn(GO);go.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})");page.wait_for_timeout(160)
        box=go.bounding_box();x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
        check(go.evaluate("(e,p)=>e.contains(document.elementFromPoint(...p))",[x,y]),"stable confirmation baseline target not actually hit")
        hit=(page.touchscreen.tap if touch else page.mouse.click)
        if activation=="keyboard":
            page.evaluate("""()=>{
              window.__keyboardTrace=[];
              document.addEventListener('click',e=>{
                const b=e.target.closest?.('button');
                if(b)window.__keyboardTrace.push({text:b.textContent.trim(),trusted:e.isTrusted,
                  pointerType:e.pointerType??null,pointerId:e.pointerId??null,detail:e.detail,
                  firesTouchEvents:e.sourceCapabilities?.firesTouchEvents??null});
              },true);
            }""")
            go.focus()
            check(go.evaluate('e=>e===document.activeElement'),"keyboard confirmation not focused")
            page.keyboard.press('Enter')
            row['keyboardTrace']=page.evaluate('()=>window.__keyboardTrace')
            check(any(e['trusted'] and e['text']==GO and e['detail']==0 for e in row['keyboardTrace']),"not a trusted keyboard activation")
        else:
            hit(x,y);hit(x,y)
        group.get_by_text(ACK).wait_for()
        stop.wait_for(state="hidden")
        if "gestureJournal" in row: row["actualConfirmationTrace"]=page.evaluate("()=>window.__intentTrace")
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
    p.add_argument("--activation",choices=("touch","keyboard"),action="append")
    p.add_argument("--diagnose-positive-only",action="store_true",help="Explicitly isolate the positive baseline on vulnerable builds; not acceptance.")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,exist_ok=False,mode=0o700)
    r={"offlineOnly":True,"diagnosePositiveOnly":a.diagnose_positive_only,"appSha256":digest(app.read_bytes()),"scriptSha256":digest(Path(__file__).read_bytes()),"rows":[]}
    with sync_playwright() as pw:
      b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking","--host-resolver-rules=MAP * ~NOTFOUND"])
      try:
        r["chromium"]=b.version
        for width in dict.fromkeys(a.width or (320,)):
            for mode in dict.fromkeys(a.case or ("clean",)):
                for flow in dict.fromkeys(a.flow or ("confirm",)):
                    for activation in dict.fromkeys(a.activation or ("touch","keyboard")):
                        r["rows"].append(run(b,app,out,width,mode,flow,a.record,activation,a.diagnose_positive_only))
                        write(out/"report.json",r)
      finally:b.close()
    raise SystemExit(int(any(x["status"]!="offline passed" for x in r["rows"])))
if __name__=="__main__":main()

