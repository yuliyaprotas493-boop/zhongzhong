"""Whole-reply integration checks. All inputs and responses below are synthetic.
No credentials, independent question bank or independent manual. Only local intercepted HTTP(S).
Tests full prose, one mixed authored surface, postscript and next turn or cancellation.
"""
from pathlib import Path
from urllib.parse import urlsplit
from hashlib import sha256
from composition_sight import sight
import argparse, json, mimetypes, os, runpy, sys, traceback
from playwright.sync_api import sync_playwright,expect
HERE=Path(__file__).resolve().parent
LIB=runpy.run_path(str(HERE/"browser-network-actions.py"))
BASE,POST,seed,sse,write,control=[LIB[k] for k in ("BASE","POST","seed","synthetic_stream","write","control")]
MOCK=runpy.run_path(str(HERE/"browser-stream-actions.py"))["MOCK"]
def digest(s):
    return sha256(s if isinstance(s,bytes) else s.encode()).hexdigest()
def paragraphs(s):
    return "\n\n".join(line.strip() for line in s.splitlines() if line.strip())
def ref(v):return dict(ref=v)
def lit(v):return dict(literal=v)
def op(k,*a):return dict(op=k,args=list(a))
FENCE=chr(96)*3
PROLOGUE=paragraphs("""
    有一年水落得晚。
    渡口的小铺关了三天，窗上贴着一张白纸，上面没有写什么时候回来。第四天我再走那条路，门框下面却有道新鲜的粉笔印，像是谁提着沉甸甸的东西，一时没腾出手来敲门。
    卖报的老人坐在河堤上，用一枚旧硬币刮鞋底的泥。报纸都让风吹散了，他没去捡，只伸出脚尖，压住一行写明日涨落的铅字。
    从前家里人说，老街淹下去的那一天，最后一班船拖了很久才开。有个女人想起晾台上还挂着两只枕套，又跑了回去。船夫把绳子在手上绕了两圈，靠着桩，什么也没说。
    听见这件事的时候我还小，觉得等两只枕套真难。后来才明白，船上坐的那些人，过了那天，大半辈子都没再见过自家的门。
    我在堤边坐到天黑。远处的石闸每隔一阵便响一声，鸭群从芦苇里慢慢游出来，最后那只总要回头，看一小圈水波怎样被岸挡了回来。
    老人说，别急，等这场风过了再看。
""")
LEAD=paragraphs("""
    第二天的雾像一块拧过的湿布。
    我沿着昨夜的粉笔印往下找，看到泥里半截发黑的铜环。二十多年前，这里该有一级石阶。小铺还没有开门，墙背后却传来一阵短促的响动，像有人把木尺在桌沿上轻轻磕了两下。
    老人已经在河边了。他看了一会儿水，问我身上有没有铅笔。我从衣袋里摸出一支短得快握不住的，拿袖口擦去笔尖沾上的一点湿灰。
    他摊开的是一张旧信封。邮戳下压着几根铅灰色的曲线，背面写有四个地方的名字，还有几道不等长的竖线。每一道线的尽头，都有一个指甲掐出来的小坑。
    “有人来问过我，那道门朝哪开。”他说这话的时候没看我。“那时我记得。现在不敢说了。”
    风把纸吹得朝上卷。我替他压好一角。两处可以辨认的旧痕，一处离岸很近，另一处则藏在向东拐去的那片浅水里。
    这张纸只记得大概，不能当成今天的水情。
""")
TAIL=paragraphs("""
    他把铅笔倒了过来。
    笔杆末端剩下的那一点软橡皮，擦不动信封上的旧字，只在我刚才写下的地方留了一道很浅的灰。河里有一只空木盆，碰在乱石上，轻轻地打了个旋。
    纸上的四处记号，第一处他还认得，第二处总说像是另一户人家的。至于那两块石板，水退时也未必看得见，每一年，淤泥总要在上面新长一层。
    我看见他把信封翻来覆去折了两下，才发现那并不是一只用过的信封。正面的邮票有半边没贴牢，邮戳是纸上的旧水印。
    “那天等船的人里，有你吗？”我问。
    他想了很久，像是在心里数清那些坐在甲板上的人究竟有几个。有人提着竹筐，有人背一把没有弦的琴。小孩子睡在铺开的棉袄上，鼻尖碰到一点潮湿的月光。
    一直等到堤上的自行车铃响了两遍，他才把纸收拢。对岸的小铺今天也没有开门。门缝下面，昨夜那一条白线被风吹得比原先短了一截。
    他没说那天谁在船上。
""")
ACK=paragraphs("""
    信封没有被他拿走。
    他把纸压在那枚旧硬币下面，朝我抬了抬手。水从石头的背面慢慢漫过来。我再看向小铺时，窗缝边已经露出了一线黄光。
    老人在堤顶等我。
""")
LAST="我走上堤，听见风从身后把纸翻了个面。那面不是空白，上面有一条铅笔轻轻拖过的灰线。老人捂住了纸角，把它朝窗台上那点亮处挪了挪。"
FIRST="我想在渡口待一会儿，听老人把这件往事讲完。"
ASK="我把纸摊开，想换着水位看那两处痕迹，再决定给他留下什么。"
NEXT="我把铅笔还给他。"
OLD="背面的船名只当草稿"
NOTE="不确定的门向先留空"
ACT="按纸上的当次记号留字"
LABEL="留在信封上"
POINT_NOTE="东边的印子靠着一截旧石墙。"
ROWS=[("渡口",2),("井台",4),("旧墙",7),("门槛",9)]
def fixture(defect=False):
    level=ref("纸上水位")
    shape=["rect,0,0,100,80,#edeae0,round=2",
           "trace,81,add(4;mul(92;$u)),add(30;mul(9;noise(4;mul(4;$u)))),#b7b2a0,w=0.5",
           "trace,81,add(4;mul(92;$u)),add(39;mul(14;noise(19;mul(5;$u)))),#b7b2a0,w=0.45",
           "line,10,65,46,31,#837362,w=1.1","line,46,31,86,19,#837362,w=1.1",
           "rect,4,$surface,92,sub(77;$surface),#b0cdd0",
           "line,4,$surface,96,$surface,#2b606a,w=0.75",
           "circle,$pin,sub($surface;4),2.4,#833e29"]
    if defect:shape.insert(2,"trace,257,mul(100;$u),div(10;0),p2")
    scene=dict(type="Scene",id="envelope",props=dict(label="旧纸上的两处痕迹",presentation="explore",
        framing="canvas",palette="mineral",params=["pin=22:22:72:50:纸上落点"],
        spots=["pin,22,22,54,岸边","pin,72,72,23,东墙"],
        relations=["let surface=sub(68;mul(6;$input1))"],
        signals=["观察处|pin","图上高度|surface"],objects=shape),bind=dict(input1={"state":"纸上水位"}))
    grid=dict(type="DataGrid",id="marks",props=dict(caption="还露在水面上的旧痕",view="table",explore=True,
        columns=["位置","余量","看得见"],filterBy="看得见",rows=[
        dict(位置=place,余量=op("subtract",lit(height),level),看得见=op("gte",lit(height),level)) for place,height in ROWS]))
    return dict(schema="wanshi-composition",version=1,
        state={"纸上水位":2,"观察处":0,"图上高度":0,"背面":'',"留字":'',"行动":''},
        root=dict(type="Column",id="fold",children=[
            scene,
            dict(type="Text",id="hint",props=dict(text=POINT_NOTE),when=op("eq",ref("观察处"),lit(72))),
            dict(type="Slider",id="rise",props=dict(name="纸上水位",label="纸上水位",unit="格",min=0,max=8,step=1),
                bind=dict(value={"state":"纸上水位"})),
            {**control("背面"),"id":"draft","when":op("lt",level,lit(5))},grid,
            {**control("留字"),"id":"memo"},
            dict(type="Button",id="pass",props=dict(label=LABEL,variant="primary",action=dict(
                type="submitIntent",value="确认行动",set=dict(key="行动",value=ACT))),
                bind=dict(disabled=dict(expression=op("or",op("lt",level,lit(5)),op("eq",ref("留字"),lit(""))))))]))


def run(browser,app,dest,width,case):
    touch=width<500
    folder=dest/(case+'-'+str(width));folder.mkdir()
    context=browser.new_context(viewport=dict(width=width,height=740 if width==320 else 844 if touch else 900),
                is_mobile=touch,has_touch=touch,service_workers="block")
    page=context.new_page();page.set_default_timeout(5700)
    cdp=context.new_cdp_session(page)
    seed(page);page.add_init_script(MOCK.replace("ENDPOINT",json.dumps(POST)))
    errors=[];blocked=[];calls=[];summaries=[];budget=1
    out=dict(width=width,case=case,errors=errors,blocked=blocked,status="failed",measurements=[])
    page.on('pageerror',lambda exc:errors.append(str(exc)[:220]))
    def route(h):
        req=h.request
        if req.url.startswith(BASE+"/"):
            url=urlsplit(req.url)
            local=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if local.is_relative_to(app.parent) and local.is_file():
                return h.fulfill(path=str(local),content_type=mimetypes.guess_type(local.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ('OPTIONS','POST'):
            headers={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=='OPTIONS':return h.fulfill(status=204,headers=headers)
            payload=req.post_data_json
            if (budget==4 and payload.get('stream') is False and len(payload.get('messages',[]))==1
                and payload['messages'][0].get('role')=='user' and payload['messages'][0].get('content','').startswith("你正在做一次上下文交接压缩。")
                and len(summaries)==0):
                summaries.append(payload);write(folder/'archive-summary-request.json',payload)
                out['archivePOSTs']=len(summaries)
                return h.fulfill(status=200,headers=headers,content_type='application/json',
                    body=json.dumps({"choices":[{"index":0,"message":{"role":"assistant","content":"我和老人看了半日的水，他让我等风过了再看。"},"finish_reason":"stop"}]},ensure_ascii=False))
            if len(calls)<budget:
                calls.append(req.post_data_json)
                write(folder/f"{len(calls)}-request.json",calls[-1])
                if len(calls)==2:
                    headers.update({'x-held':'1','access-control-expose-headers':'x-held'})
                    return h.fulfill(status=200,headers=headers,content_type="text/event-stream",body=": held\n\n")
                return h.fulfill(status=200,headers=headers,content_type="text/event-stream",
                                 body=sse({1:PROLOGUE,3:ACK,4:LAST}[len(calls)]))
        if req.method=='POST' and req.url==POST:write(folder/'unexpected-body.json',req.post_data_json)
        blocked.append(req.url)
        return h.abort()
    context.route("**/*",route)
    feed=page.locator(".feed:visible").first
    send=page.locator(".send-btn:visible")
    page.add_init_script("""window.__touchProof=[];
      for(const type of ['touchstart','touchend','click','pointerdown','pointerup']){
        document.addEventListener(type,e=>{let b=e.target.closest('button');if(!b)return;
            window.__touchProof.push([type,e.timeStamp,e.isTrusted,b.className,b.textContent,b.getBoundingClientRect().top]);},{capture:true,passive:true});
      }""")
    composer=page.locator(".composer textarea")
    stop=page.locator(".stop-btn:visible")
    def post(text):
        composer.fill("")
        composer.press_sequentially(text,delay=21)
        expect(send).to_be_enabled()
        press(send)
    def frame(text="",done=False):
        assert page.evaluate("chunk=>window.releaseChunk(chunk)",[text,done])
    def idle():
        expect(stop).to_have_count(0,timeout=10000)
        expect(send).to_have_count(1)
    def settle(el,center=True):
        return el.evaluate("""async (e,center)=>{
            if(center)e.scrollIntoView({behavior:'instant',block:'center',inline:'nearest'});
            let prev=0,c=0,b;
            for(let n=0;n<32;n++){
              await new Promise(requestAnimationFrame);
              b=e.getBoundingClientRect();
              if(Math.abs(b.top-prev)<.5)c++;else c=0;
              if(c>=3)break;
              prev=b.top;
            }
            let x=(b.left+b.right)/2,y=(b.top+b.bottom)/2,t=document.elementFromPoint(x,y);
            return {x,y,left:b.left,top:b.top,width:b.width,height:b.height,hit:e.contains(t),cover:t?.tagName+' '+(t?.className?.baseVal||t?.className)};
        }""",center)
    def press(el):
        pos=settle(el)
        assert pos['hit'],pos
        (page.touchscreen.tap if touch else page.mouse.click)(pos['x'],pos['y'])
    def slide(a,b):
        x,y=a; ex,ey=b
        if touch:
            def fire(name,*p):
                points=[dict(x=p[0],y=p[1],id=23,radiusX=1,radiusY=1,force=.7)] if p else []
                cdp.send('Input.dispatchTouchEvent',dict(type=name,touchPoints=points))
            fire('touchStart',x,y)
            for i in range(1,13):
                fire('touchMove',x+(ex-x)*i/12,y+(ey-y)*i/12)
            page.wait_for_timeout(100)
            fire('touchEnd')
        else:
            page.mouse.move(x,y)
            page.mouse.down();page.mouse.move(ex,ey,steps=12);page.mouse.up()
    def scrollTop():
        return feed.evaluate('e=>e.scrollTop')
    def notePoint(label,el):
        b=el.evaluate("""e=>{
            let f=document.querySelector('.feed'),c=document.querySelector('.composer-wrap'),r=e.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2,at=document.elementFromPoint(x,y),top=f.getBoundingClientRect().top,end=Math.min(f.getBoundingClientRect().bottom,c?.getBoundingClientRect().top||innerHeight,innerHeight);
            return {top:r.top,bottom:r.bottom,x,y,hit:e.contains(at),cover:at?.className||'',active:document.activeElement===e,
                    scroll:f.scrollTop,max:f.scrollHeight-f.clientHeight,
                    start:top,end,clear:r.top>=top&&r.bottom<=end};
        }""")
        out.setdefault('positions',[]).append(dict(label=label,**b))
        return b
    def check(ok,why):
        if not ok:out.setdefault("observedIssues",[]).append(why)
    def observe(stage,root,marks=()):
        data=sight(page,root,marks=marks)
        write(folder/(stage+'.layout.json'),data)
        visibleBottom=page.evaluate("""()=>Math.min(document.querySelector('.feed').getBoundingClientRect().bottom,
            document.querySelector('.composer-wrap')?.getBoundingClientRect().top||innerHeight,innerHeight)""")
        visibleTop=feed.evaluate('e=>Math.max(e.getBoundingClientRect().top,visualViewport?.offsetTop||0)')
        inset=[r for r in data['controls']['blocked'] if visibleTop<=r['point'][1]<visibleBottom]
        out.setdefault("layout",[]).append({"stage":stage,
            "paintedOverflow":{k:data['overflow'][k] for k in ('pagePx','viewportPx','rootPx')},
            "marks":{m:v['state'] for m,v in data['marks'].items()},
            "reachable":data['controls']['reachable'],"insetBlocked":len(inset),
            "outsideReadingArea":len(data['controls']['blocked'])-len(inset),"peerOverlap":len(data['overlaps'])})
        check(all(data['overflow'][k]<=1 for k in ('pagePx','viewportPx','rootPx')),stage+": horizontal overflow")
        check(not data['overlaps'],stage+": neighboring content overlaps")
        check(not inset,stage+": covered control inside reading area")
        return data
    def mustFollow(stage):
        # The send control tracks the transaction. Scrolling is independent;
        # observe until two consecutive bottom frames or fail with the timeline.
        frames=feed.evaluate("""async e=>{
          const rows=[],start=performance.now();let n=0;
          do{
            let gap=e.scrollHeight-e.clientHeight-e.scrollTop;
            rows.push([Math.round(performance.now()-start),gap,e.scrollHeight,e.scrollTop]);
            if(Math.abs(gap)<=2)n++;else n=0;
            if(n===2)break;
            await new Promise(requestAnimationFrame);
          } while(performance.now()-start<1250);
          return rows;
        }""")
        out.setdefault("followEnd",{})[stage]=frames
        check(len(frames)>1 and all(abs(x[1])<=2 for x in frames[-2:]),'explicit send failed to follow: '+stage)
    def readMark(stage,root,phrase):
        target=root.get_by_text(phrase,exact=True)
        expect(target).to_have_count(1)
        trace=[]
        for _ in range(12):
            b=settle(target,False)
            n=notePoint('read:'+stage,target)
            trace.append([n['top'],n['bottom'],n['scroll']])
            if n['clear'] and n['hit']:break
            mid=(n['start']+n['end'])/2
            delta=n['y']-mid
            distance=(1 if delta>0 else -1)*min(max(85,abs(delta)),(n['end']-n['start'])*0.49)
            x=width*.76
            if touch:slide((x,mid+distance/2),(x,mid-distance/2))
            else:
                page.mouse.move(x,mid)
                page.mouse.wheel(0,round(distance))
        out.setdefault("realReading",{})[stage]=trace
        data=observe('read-'+stage,root,[phrase])
        seen=data['marks'][phrase]
        check(seen['count']==1 and seen['state']=='visible',stage+': phrase not fully visible')
        page.screenshot(path=str(folder/('read-'+stage+'.png')))
    def validateOrder(group,stopped=False):
        # Compare text and surface order before and after remount. Do not rely
        # on the concatenated feed text, off-screen paragraphs may be deferred.
        actual=group.evaluate("""e=>Array.from(e.querySelectorAll('.prose-para,.story-composition'))
                                  .map(n=>n.matches('.story-composition')?'::surface':n.textContent.trim())""")
        expected=LEAD.split("\n\n")+([] if stopped else ['::surface'])+TAIL.split("\n\n")
        if actual!=expected: write(folder/'article-diff.json',dict(actual=actual,expected=expected))
        check(actual==expected,'paragraph order or control boundary changed')
        out.setdefault('orderedContent',[]).append(digest('\n'.join(actual)))
    def scan(stage,root,marks=()):
        summary=root.evaluate("""e=>{const b=e.getBoundingClientRect();return {
          pageX:document.documentElement.scrollWidth-innerWidth,
          feedX:e.closest('.feed').scrollWidth-e.closest('.feed').clientWidth,
          rootX:e.scrollWidth-e.clientWidth, left:b.left,right:b.right,
          visible:e.innerText.trim().length,bodyLength:e.textContent.length,
          editors:e.querySelectorAll('input').length, surfaces:e.querySelectorAll('.story-composition').length,
          leaked:/wanshi-ui|submitIntent|wanshi-composition|[~]{3}|[\\x60]{3}/.test(e.innerText)
        }}""")
        observe(stage,root,marks)
        out['measurements'].append(dict(stage=stage,**summary))
        assert summary['pageX']<=1 and summary['feedX']<=1 and summary['rootX']<=1 and not summary['leaked'],(stage,summary)
        page.screenshot(path=str(folder/(stage+'.png')))
    def fullText(root):
        return root.evaluate("e=>[...e.querySelectorAll('.prose-para')].map(p=>p.textContent.trim()).join('|')")
    def hasAll(root,content):
        text=fullText(root)
        for line in content.split("\n\n"):
            assert text.count(line)==1,(line[:16],text[:32],text[-42:])
    def submitText(packet):
        return json.loads(packet['messages'][-1]['content'])['玩家输入']
    def runStill():
        return len(calls)==2 and not errors and not blocked and stop.count()==1
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator("#zz-boot-loading").wait_for(state="detached")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume:visible").count():press(page.locator(".resume:visible"))
        feed.wait_for()
        post(FIRST)
        pure=feed.locator(".assistant-group").filter(has_text=PROLOGUE.splitlines()[0]).last
        pure.get_by_text(PROLOGUE.splitlines()[-1],exact=True).wait_for()
        idle()
        assert len(calls)==1 and submitText(calls[0])==FIRST and not errors and not blocked
        hasAll(pure,PROLOGUE)
        expect(pure.locator('.story-composition,.g-composition')).to_have_count(0)
        mustFollow("opening")
        scan("prose",pure,[PROLOGUE.splitlines()[-1]])
        readMark('opening',pure,PROLOGUE.splitlines()[0])
        readMark('past',pure,PROLOGUE.splitlines()[-1])
        budget=2
        post(ASK)
        page.wait_for_function("typeof window.releaseChunk==='function'")
        assert len(calls)==2 and submitText(calls[1])==ASK
        assert PROLOGUE.splitlines()[-1] in json.dumps(calls[1]["messages"],ensure_ascii=False)
        modelFrame=fixture(defect=case=="fault")
        body=FENCE+"wanshi-ui\n"+json.dumps(modelFrame,ensure_ascii=False,separators=(',',':'))+"\n"
        out['fixtureSha256']=digest(LEAD+"\n\n"+body+FENCE+"\n\n"+TAIL)
        frame(LEAD+'\n\n'+body[:len(body)//2])
        group=feed.locator(".assistant-group").filter(has_text=LEAD.splitlines()[0]).last
        group.get_by_text(LEAD.splitlines()[-1],exact=True).wait_for()
        expect(group.locator('.story-composition :enabled:not([inert] *)')).to_have_count(0)
        scan("partial",group,[LEAD.splitlines()[-1]])
        assert runStill()
        frame(body[len(body)//2:]+FENCE+'\n\n')
        panel=group.locator(".story-composition").last
        surface=panel.locator("svg.g-scene-view")
        selector=panel.get_by_role("slider",name="纸上水位",exact=True)
        mark=surface.locator('.g-scene-spot').last
        memo=panel.get_by_placeholder("留字")
        priv=panel.get_by_placeholder("背面")
        heading=panel.locator('.g-data-title')
        confirm=panel.get_by_role('button',name=LABEL,exact=True)
        selector.wait_for()
        expect(selector).to_be_enabled()
        expect(confirm).to_be_disabled()
        expect(mark).to_have_attribute('aria-pressed','false')
        expect(heading).to_have_count(4)
        assert runStill()
        warning=panel.get_by_text("图形不完整，1 处未能画出。",exact=True)
        expect(warning).to_have_count(1 if case=="fault" else 0)
        assert surface.locator('polyline').count()>=2
        hasAll(group,LEAD)
        spotValue=panel.get_by_role('slider',name='纸上落点',exact=True)
        press(mark)
        expect(mark).to_have_attribute("aria-pressed","true")
        expect(spotValue).to_have_value("72")
        expect(panel.get_by_text(POINT_NOTE,exact=True)).to_have_count(1)
        scan('selected',group,[POINT_NOTE])
        press(priv)
        priv.fill(OLD)
        priv.blur()
        val=int(selector.input_value())
        def geometry():
            return surface.evaluate("""e=>{let c=[...e.querySelectorAll('circle')].find(x=>x.getAttribute('r')==='2.4');return c?[Number(c.getAttribute('cx')),Number(c.getAttribute('cy'))]:null}""")
        out['firstGeometry']=geometry()
        out['clearedModelPreselection']=val==0
        assert val==0 and out['firstGeometry']==[72,64],out['firstGeometry']
        pos=settle(selector)
        assert pos['hit']
        top=scrollTop()
        if touch:
            slide((pos['x'],pos['y']),(pos['x']+3,pos['y']-124))
        else:
            page.mouse.move(pos['x'],pos['y'])
            page.mouse.wheel(0,154)
        page.wait_for_function('(a)=>Math.abs(document.querySelector(".feed").scrollTop-a)>34',arg=top)
        out['verticalDelta']=scrollTop()-top
        assert int(selector.input_value())==val
        def seeBoth():
            # Keep the article's own scroll; place the active track toward
            # the bottom of the unobscured area as a person viewing the drawing
            # and setting the level at the same time would do.
            for attempt in range(7):
                p=settle(selector,False)
                edge=selector.evaluate("""e=>Math.min(document.querySelector('.feed').getBoundingClientRect().bottom,
                       document.querySelector('.composer-wrap')?.getBoundingClientRect().top||innerHeight,innerHeight)""")
                delta=p['y']-(edge-62)
                if abs(delta)<22 and p['hit']:break
                mid=(edge+52)/2
                distance=min(max(62,abs(delta)),edge*.46)*(1 if delta>0 else -1)
                if touch:
                    slide((width*.65,mid+distance/2),(width*.65,mid-distance/2))
                else:
                    page.mouse.move(width*.65,mid)
                    page.mouse.wheel(0,round(distance))
            return settle(selector,False)
        def coupling(stage):
            p=notePoint(stage,selector)
            g=surface.evaluate("""e=>{const c=Array.from(e.querySelectorAll('circle')).find(x=>x.getAttribute('r')==='2.4');
              const r=c.getBoundingClientRect(), v=e.getBoundingClientRect();
              return {t:r.top,b:r.bottom,x:r.left,w:r.width,canvasTop:v.top,canvasBottom:v.bottom}}""")
            out.setdefault('coupled',[]).append(dict(stage=stage,thumb=p['y'],**g))
            check(p['clear'] and p['hit'] and p['start']<=g['t']<=g['b']<=p['end'] and 0<=g['x']<g['x']+g['w']<=width,
                  'simultaneous read and adjustment '+stage)
            page.screenshot(path=str(folder/(stage+'.png')))
        def dragLevel(before,after):
            p=seeBoth()
            coupling(f"level-{before}-{after}-in")
            assert p['hit']
            def point(level):
                return (p['left']+10+(p['width']-20)*level/8,p['y'])
            top=scrollTop()
            z=notePoint('drag-start-'+str(before),selector)
            slide(point(before),point(after))
            expect(selector).to_have_value(str(after))
            z2=notePoint('drag-end-'+str(after),selector)
            coupling(f"level-{before}-{after}-out")
            # Shrinking a filtered result may clamp scrollTop at the document's
            # physical end. Do not count this as a native vertical gesture.
            clamp=max(0,top-z2['max'])
            check(abs(z2['scroll']-top+clamp)<=2,'unintended scroll during drag')
            check(abs(z['top']-z2['top']+clamp)<=2 and z2['hit'] and abs(z['top']-z2['top'])<z2['bottom']-z2['top'],'thumb moved outside its hit area')
        dragLevel(0,6)
        expect(priv).to_have_count(0)
        expect(heading).to_have_count(2)
        out['adjustedGeometry']=geometry()
        assert out['adjustedGeometry']==[72,28],out['adjustedGeometry']
        assert heading.all_text_contents()==['旧墙','门槛']
        scan("filtered",group)
        dragLevel(6,2)
        expect(priv).to_have_value(OLD)
        expect(heading).to_have_count(4)
        dragLevel(2,6)
        expect(priv).to_have_count(0)
        expect(heading).to_have_count(2)
        query=panel.get_by_role("searchbox",name="搜索当前数据",exact=True)
        press(query);query.fill("不可能出现的印记")
        expect(panel.locator(".g-data-empty")).to_have_count(1)
        query.fill('墙')
        expect(heading).to_have_count(1)
        expect(panel.locator('table button.g-data-title')).to_have_count(0)
        expect(panel.locator('table .g-data-details')).to_have_count(0)
        expect(panel.locator("tbody tr td")).to_have_text("1")
        press(panel.get_by_role("button",name="列表视图",exact=True))
        expect(query).to_have_value('墙')
        expect(heading).to_have_count(1)
        press(heading.first)
        expect(heading.first).to_have_attribute('aria-expanded','true')
        details=panel.locator('.g-data-details')
        expect(details.locator('dd')).to_have_text(['1'])
        press(panel.get_by_role("button",name="表格视图",exact=True))
        expect(panel.locator('table .g-data-details,table button.g-data-title')).to_have_count(0)
        expect(panel.locator("tbody tr td")).to_have_text("1")
        press(panel.get_by_role("button",name="列表视图",exact=True))
        expect(heading.first).to_have_attribute("aria-expanded","true")
        expect(details.locator('dd')).to_have_text(['1'])
        scan("expanded",group)
        press(memo);memo.fill(NOTE)
        memo.evaluate('e=>e.setSelectionRange(3,3)')
        pin=memo.element_handle()
        svg=surface.element_handle()
        pose=settle(memo)
        assert pose['hit']
        assert runStill()
        expect(confirm).to_be_disabled()
        notePoint("memo-start",memo)
        pin.evaluate("""el=>{
          const feed=document.querySelector('.feed'),wrap=document.querySelector('.composer-wrap');
          const frames = window.__mixedFrames = {on:true,rows:[]};
          let last='';
          function probe(){
            if(!frames.on || frames.rows.length>1000) return;
            const r=el.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;
            const end=Math.min(feed.getBoundingClientRect().bottom, wrap.getBoundingClientRect().top,innerHeight);
            const row=[r.top,r.bottom,feed.scrollTop,feed.scrollHeight,el.isConnected,el===document.activeElement,
               el.selectionStart,el.selectionEnd,el.contains(document.elementFromPoint(x,y)),
               r.top>=feed.getBoundingClientRect().top&&r.bottom<=end];
            frames.samples=(frames.samples||0)+1;
            if(last!==JSON.stringify(row)){last=JSON.stringify(row);frames.rows.push(row)}
            if(frames.samples<1200)requestAnimationFrame(probe);
          }
          probe();
        }""")
        frame(TAIL[:len(TAIL)//2])
        group.get_by_text(TAIL.splitlines()[0],exact=True).wait_for()
        assert pin.evaluate("e=>e.isConnected&&document.activeElement===e&&e.selectionStart===3&&e.selectionEnd===3")
        assert runStill()
        expect(confirm).to_be_disabled()
        expect(query).to_have_value('墙')
        expect(heading.first).to_have_attribute('aria-expanded','true')
        notePoint("memo-middle",memo)
        frame(TAIL[len(TAIL)//2:])
        group.get_by_text(TAIL.splitlines()[-1],exact=True).wait_for()
        assert runStill()
        expect(confirm).to_be_disabled()
        check(abs(settle(memo,False)['top']-pose['top'])<=2,'stream displacement')
        notePoint('memo-before-end',memo)
        scan("before-end",group)
        validateOrder(group)
        if case=="stop":
            page.evaluate('()=>{window.__mixedFrames.on=false}')
            press(stop)
        else:frame(done=True)
        idle()
        expect(group.get_by_text(TAIL.splitlines()[-1],exact=True)).to_be_visible()
        hasAll(group,LEAD);hasAll(group,TAIL);hasAll(pure,PROLOGUE)
        assert len(calls)==2 and not blocked and not errors


        timeline=page.evaluate('()=>{const s=window.__mixedFrames;s.on=false;return s}')
        write(folder/'held-editor.json',timeline)
        out['frameSamples']=timeline['samples']
        out['maxCaretDrift']=max(abs(a[0]-pose['top']) for a in timeline['rows'])
        check(all(a[4:]==[True,True,3,3,True,True] for a in timeline['rows']),'field lost during animation')
        check(out['maxCaretDrift']<=2,'caret moved during animation')
        validateOrder(group,case=="stop")
        if case=="stop":
            out['disabledAfterStop']=group.locator('button[data-submit]:enabled:not([inert] *)').count()==0
            assert out['disabledAfterStop']
            expect(group.get_by_text("本次交互未提交。",exact=True)).to_have_count(1)
            expect(group.get_by_role("button",name="继续生成",exact=True)).to_be_enabled()
            expect(group.locator(".story-composition")).to_have_count(0)
            assert NOTE not in json.dumps(calls,ensure_ascii=False) and OLD not in json.dumps(calls,ensure_ascii=False)
            scan("stopped",group)
            readMark('stopped-tail',group,TAIL.splitlines()[-1])
            page.reload(wait_until='domcontentloaded')
            page.locator('#zz-boot-loading').wait_for(state="detached")
            if page.locator(".resume:visible").count():press(page.locator(".resume:visible"))
            feed.wait_for()
            group.get_by_text(TAIL.splitlines()[-1],exact=True).wait_for()
            hasAll(group,LEAD);hasAll(group,TAIL)
            assert group.locator('button[data-submit]:enabled:not([inert] *)').count()==0
            assert len(calls)==2 and not blocked and not errors
            validateOrder(group,True)
            expect(group.get_by_text("本次交互未提交。",exact=True)).to_have_count(1)
            expect(group.get_by_role("button",name="继续生成",exact=True)).to_be_enabled()
            expect(group.locator(".story-composition")).to_have_count(0)
            assert NOTE not in json.dumps(calls,ensure_ascii=False) and OLD not in json.dumps(calls,ensure_ascii=False)
            out["withdrawnOnStop"]=True
            scan("reloaded-stop",group,[TAIL.splitlines()[-1]])
        else:
            expect(confirm).to_be_enabled()
            assert pin.evaluate("e=>e.isConnected&&document.activeElement===e&&e.selectionStart===3&&e.selectionEnd===3")
            assert svg.evaluate("e=>e.isConnected")
            expect(query).to_have_value("墙")
            expect(heading.first).to_have_attribute("aria-expanded","true")
            expect(memo).to_have_value(NOTE)
            expect(spotValue).to_have_value("72")
            expect(selector).to_have_value("6")
            expect(panel.get_by_text(POINT_NOTE,exact=True)).to_have_count(1)
            assert geometry()==[72,28]
            settled=settle(memo,False)
            out['finalEditorDrift']=settled['top']-pose['top']
            notePoint('memo-after-end',memo)
            check(abs(out['finalEditorDrift'])<=2 and settled['hit'],'final displacement')
            scan("complete",group)
            readMark('tail-end',group,TAIL.splitlines()[-1])
            readMark('before-controls',group,LEAD.splitlines()[-1])
            readMark('after-controls',group,TAIL.splitlines()[0])
            expect(memo).to_have_value(NOTE)
            expect(heading.first).to_have_attribute("aria-expanded","true")
            assert len(calls)==2 and not summaries and not blocked and not errors
            budget=3
            p=settle(confirm)
            assert p['hit']
            for _ in range(2):
                (page.touchscreen.tap if touch else page.mouse.click)(p['x'],p['y'])
            ack=feed.locator('.assistant-group').filter(has_text=ACK.splitlines()[0]).last
            ack.get_by_text(ACK.splitlines()[-1],exact=True).wait_for()
            idle()
            assert len(calls)==3 and not blocked and not errors
            value=submitText(calls[2])
            out['explicitFields']=value.splitlines()
            assert value.splitlines()==[ACT,'纸上水位：6','留字：'+NOTE],value
            assert json.dumps(calls[2],ensure_ascii=False).count(NOTE)==1
            assert OLD not in json.dumps(calls[2],ensure_ascii=False)
            assert '不可能出现的印记' not in json.dumps(calls[2],ensure_ascii=False)
            out['nextStoryComplete']=True
            hasAll(ack,ACK);hasAll(group,LEAD);hasAll(group,TAIL)
            mustFollow("confirmed")
            scan("confirmed",ack,[ACK.splitlines()[-1]])
            readMark('next',ack,ACK.splitlines()[-1])
            assert not summaries
            budget=4
            post(NEXT)
            feed.get_by_text(LAST,exact=True).wait_for()
            idle()
            assert len(calls)==4 and not blocked and not errors
            mustFollow("new-input")
            history=json.dumps(calls[3]['messages'],ensure_ascii=False)
            assert OLD not in history and '不可能出现的印记' not in history
            archived=json.dumps(summaries,ensure_ascii=False)
            assert len(summaries)==1 and OLD not in archived and NOTE not in archived
            assert history.count(NOTE)==1 and ACK.splitlines()[-1] in history and TAIL.splitlines()[-1] in history
            page.reload(wait_until='domcontentloaded')
            page.locator('#zz-boot-loading').wait_for(state="detached")
            if page.locator(".resume:visible").count():press(page.locator(".resume:visible"))
            feed.wait_for()
            feed.get_by_text(LAST,exact=True).wait_for()
            hasAll(ack,ACK);hasAll(group,LEAD);hasAll(group,TAIL)
            expect(group.locator('button[data-submit]:enabled:not([inert] *)')).to_have_count(0)
            assert len(calls)==4 and not errors and not blocked
            scan("after-reload",group)
            validateOrder(group)
            readMark('reloaded-end',group,TAIL.splitlines()[-1])
        assert all(OLD not in json.dumps(t,ensure_ascii=False) for t in summaries)
        assert not out.get('observedIssues'),out.get('observedIssues')
        out['status']="offline passed"
    except Exception as exc:
        out['failure']=str(exc)[:680]
        out['traceback']=traceback.format_exc()
        out['touchProof']=page.evaluate('window.__touchProof')
        try:
            write(folder/'failure-outline.json',feed.evaluate("""e=>[...e.querySelectorAll('.story-composition,.prose-para,.g-scene-wrap,.send-btn,.stop-btn')].map(x=>[x.className,x.textContent.slice(0,180)])"""))
            page.screenshot(path=str(folder/'failure.png'))
        except Exception:pass
    finally:
        out['mockPOSTs']=len(calls)
        context.close()
        write(folder/'result.json',out)
    return out

if __name__=='__main__':
    p=argparse.ArgumentParser()
    p.add_argument('--app',type=Path,required=True)
    p.add_argument('--out',type=Path,required=True)
    p.add_argument('--case',choices=('clean','fault','stop'),action='append')
    p.add_argument('--width',choices=(320,390,1440),type=int,action='append')
    a=p.parse_args()
    app=a.app.resolve()
    baseSHA=digest(app.read_bytes())
    a.out.mkdir(mode=0o700)
    with sync_playwright() as pw:
        browser=pw.chromium.launch(executable_path=os.environ['CHROMIUM_BIN'],args=['--no-sandbox','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND'])
        rows=[]
        for case in a.case or ('clean','fault','stop'):
            for width in a.width or (320,390,1440):
                r=run(browser,app,a.out,width,case)
                rows.append(r)
                print(case,width,r['status'],r.get('failure','')[:130],flush=True)
                write(a.out/'report.json',dict(appSha256=baseSHA,scriptSha256=digest(Path(__file__).read_bytes()),sightSha256=digest((HERE/"composition_sight.py").read_bytes()),chromium=browser.version,rows=rows,offlineOnly=True))
        assert digest(app.read_bytes())==baseSHA
        browser.close()
    raise SystemExit(int(any(row["status"]!="offline passed" for row in rows)))

