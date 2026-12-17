"""Offline browser exercise: a public observatory's model-authored table can be explored without sending or storing a game action."""
import argparse, json, mimetypes, os, re, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

ROOT=Path(__file__).resolve().parents[2]
QA=runpy.run_path(str(ROOT/"tests/gae20/browser-actions.py"))
BASE, POST, write, check, digest = (QA[k] for k in ("BASE","POST","write","check","digest"))
Q="学校今天开放西楼的旧天文台。风会变，希望看看哪些镜还能用、架好要多久。让我自己筛、排序和看看来历，排好再通知值班同学。"
FIRST="雨刚停，顶楼的栏杆还湿着。\n\n看门人把一只手电搁在长椅上。"
AFTER="第二道窗一开，几颗星刚好从缝里出来。"
ACK="窗外的钟没有响。值班同学把门栓托稳，让最后一拨人轻轻进来。"
TITLE="今晚，借哪一架镜"
PRIVATE="馆内封簿不要透露"
NOTE="给靠栏杆的小朋友留把椅子"
BUTTON="告诉值班同学"
ACTION="确认观察开窗"
WIND="风级"
MAIN="镜名"
TIME="准备"
WHERE="架设处"
NOTES="来历"
TRUTH="可排"
WEST, NORTH, MID="西廊折镜","北台立镜","中穹长镜"
HIDDEN=("封存教具","待鉴定物")
WEST_NOTE="木脚来自旧礼堂座椅"
NORTH_NOTE="冷光小室，转台已调"
MID_NOTE="圆窗朝南，净高两米"
MARKS={WEST:WEST_NOTE,NORTH:NORTH_NOTE,MID:MID_NOTE}
FENCE=chr(96)*3
DUP="校准块"
DUP_NOTE=("观测位，架过木栅","库门旁，领片才放行")
def lit(v):return {"literal":v}
def ref(k):return {"ref":k}
def op(k,*v):return dict(op=k,args=list(v))

def draft(mode, stress=False):
    def when(limit):return op("lte",ref(WIND),lit(limit))
    table=dict(type="DataGrid",id="roster",props=dict(explore=True,view=mode,orderBy=TIME,descending=(mode=="list"),filterBy=TRUTH,
      caption="可借的观测镜",columns=[dict(key=k,label=l) for k,l in ((MAIN,"器材"),(TIME,"准备（分钟）"),(WHERE,"架设处"),(NOTES,"来历"),(TRUTH,"可排"))],rows=[
       {MAIN:NORTH,TIME:9,WHERE:"北台",NOTES:NORTH_NOTE,TRUTH:when(6)},
       {MAIN:WEST,TIME:op("add",lit(4),op("multiply",lit(3),ref(WIND))),WHERE:"西廊",NOTES:WEST_NOTE,TRUTH:when(5)},
       {MAIN:MID,TIME:12,WHERE:"中穹",NOTES:MID_NOTE,TRUTH:when(3)},
       {MAIN:HIDDEN[0],TIME:1,WHERE:"封存间",NOTES:ref("私簿"),TRUTH:False},
       {MAIN:HIDDEN[1],TIME:2,WHERE:"旧报箱",NOTES:ref("私簿")},
      ]))
    if mode=="duplicate":
        table["props"]["view"]="table"
        table["props"]["rows"]=[{MAIN:DUP,TIME:4,WHERE:"东观测位",NOTES:DUP_NOTE[0],TRUTH:when(3)},{MAIN:DUP,TIME:9,WHERE:"西库门",NOTES:DUP_NOTE[1],TRUTH:when(6)}]
    if mode=="plain":
        for k in ("explore","view","orderBy","descending","filterBy"):
            table["props"].pop(k)
    if stress:
        table["props"]["rows"]=[{MAIN:f"编号{n:02d}校准镜",TIME:51-n,WHERE:"北平台" if n%2 else "东平台",NOTES:f"清点记录{n:02d}",TRUTH:op("or",op("lte",ref(WIND),lit(2)),lit(n%2==0))} for n in range(1,51)]
    nodes=[dict(type="Title",props=dict(text=TITLE)),
      dict(type="Slider",id="wind",props=dict(name=WIND,label="试试风大几级",min=0,max=8,step=1,unit="级"),bind=dict(value={"state":WIND})),
      table,
      dict(type="Input",id="memo",props=dict(name="便条",label="给值班同学留一句",placeholder="给值班同学留一句"),bind=dict(value={"state":"便条"})),
      dict(type="Button",id="tell",props=dict(label=BUTTON,variant="primary",action=dict(type="submitIntent",value="确认行动",set=dict(key="行动",value=ACTION))))]
    envelope=dict(schema="wanshi-composition",version=1,state={WIND:0,"私簿":PRIVATE,"便条":"","行动":""},root=dict(type="Column",id="star-cabinet",children=nodes))
    return FIRST+"\n"+FENCE+"wanshi-ui\n"+json.dumps(envelope,ensure_ascii=False)+"\n"+FENCE+"\n"+AFTER


def seed(page):
    # No persistent profile, account or user-owned data are loaded.
    prefs=dict(activeId="fixture", items=[dict(id="fixture",name="验收",url=QA["MODEL"],key="offline-fixture-only",model="offline",enabled=True)])
    state=dict(genre="campus",phase="life",step=1,character={"姓名":"常雨"},
      stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),
      messages=[dict(role="assistant",content="西楼的台阶没有刷漆。",protocol=2,wireFraming=2)],decisions=[],
      dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId="one",slots=[dict(id="one",name="西楼的风",savedAt="2026-12-15T00:00:00Z",state=state)])
    data={"wanshi.saves.v1":json.dumps(saves,ensure_ascii=False),"wanshi.apis.v1":json.dumps(prefs)}
    page.add_init_script("if(window===top&&location.origin==="+json.dumps(BASE)+"&&!sessionStorage.firstSeed){sessionStorage.firstSeed='1';const x="+json.dumps(data,ensure_ascii=False)+";for(const [k,v] of Object.entries(x)) localStorage.setItem(k,v);}")


def run(browser,app,out,width,mode,baseline,stress=False,clear_button=False):
    name=f"{'stress-' if stress else ''}{mode}-{width}"
    folder=out/name; folder.mkdir(mode=0o700)
    mobile=width<500
    height=790 if width==320 else 844 if width==390 else 900
    ctx=browser.new_context(viewport={"width":width,"height":height},is_mobile=mobile,has_touch=mobile,service_workers="block")
    page=ctx.new_page();page.set_default_timeout(6500)
    seed(page)
    packet=draft(mode,stress)
    cases={"first":packet,"commit":ACK}
    calls=[]
    result=dict(width=width,mode=mode,status="failed",baseline=baseline,stress=stress,fixtureSha256=digest(packet.encode()),samples=[],errors=[],blocked=[])
    page.on("pageerror",lambda e:result["errors"].append(str(e)[:240]))
    limit=1
    def route(rt):
        req=rt.request;url=urlsplit(req.url)
        if req.url.startswith(BASE+"/"):
            path=app if url.path=="/" else (app.parent/url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url==POST and req.method in ("POST","OPTIONS"):
            h={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
            if req.method=="OPTIONS":return rt.fulfill(status=204,headers=h)
            calls.append(req.post_data_json)
            write(folder/f"post-{len(calls)}.json",calls[-1])
            if len(calls)<=limit:
                t=packet if len(calls)==1 else ACK
                return rt.fulfill(status=200,headers=h,content_type="text/event-stream",body=QA["stream"](t))
        result["blocked"].append(req.method+" "+str(url.hostname));return rt.abort()
    ctx.route("**/*",route)
    feed=page.locator(".feed:visible").first
    group=feed.locator(".assistant-group").last
    panel=feed.locator(".story-composition").first
    table=panel.get_by_role("table")
    search=panel.get_by_role("searchbox",name="搜索当前数据")
    slider=panel.get_by_role("slider",name="试试风大几级")
    view={"table":panel.get_by_role("button",name="表格视图",exact=True),"list":panel.get_by_role("button",name="列表视图",exact=True)}
    rowbtn=lambda label:panel.get_by_role("button",name=label,exact=True)
    cta=panel.get_by_role("button",name=BUTTON,exact=True)
    clear=panel.get_by_role("button",name="清空搜索",exact=True)
    names=(WEST,NORTH,MID)
    rowfind=panel.get_by_role("button",name=re.compile(r"^(西廊折镜|北台立镜|中穹长镜)$"))
    def tap(loc):
        loc.scroll_into_view_if_needed();(loc.tap if mobile else loc.click)()
    def settle(user=False):
        page.locator(".stop-btn:visible").wait_for(state="hidden")
        page.locator(".send-btn:visible").wait_for()
    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():tap(page.locator(".resume"))
        feed.wait_for()
    def draft_store():
        return page.evaluate("""()=>Object.fromEntries(Object.keys(localStorage).filter(k=>k.startsWith('wanshi.genui.v2.block:')).sort().map(k=>[k,localStorage.getItem(k)]))""")
    def setwind(n):
        slider.press("Home")
        for _ in range(n):slider.press("ArrowRight")
        expect(slider).to_have_value(str(n))
    def query(q):
        search.fill(q)
        page.wait_for_timeout(200)
    def read(stage):
        page.wait_for_timeout(200)
        obs=panel.evaluate("""p=>{
          const byName=(x)=>x.getAttribute('aria-label')||x.textContent.trim();
          const seen=e=>!e.closest('[hidden]')&&e.getClientRects().length>0;
          return {search:[...p.querySelectorAll('input[type=search]')].filter(seen).map(e=>({v:e.value,label:byName(e)})),
            buttons:[...p.querySelectorAll('button[aria-expanded]')].filter(seen).map(e=>({name:byName(e),expanded:e.getAttribute('aria-expanded'),controls:e.getAttribute('aria-controls')})),
            sort:[...p.querySelectorAll('th[aria-sort]')].filter(seen).map(e=>[e.textContent.trim(),e.getAttribute('aria-sort')]),
            scroll:p.closest('.feed')?.scrollTop, over:document.documentElement.scrollWidth>innerWidth,
            actualTables:[...p.querySelectorAll('table')].filter(seen).map(t=>[...t.tBodies[0].rows].map(r=>[...r.cells].map(c=>c.innerText.trim()))),
            article:p.innerText, deepest:[...p.querySelectorAll('[role=status],[aria-live]')].map(e=>e.innerText.trim()),
            wind:p.querySelector('input[type=range]')?.value, input:p.querySelector('input[placeholder="给值班同学留一句"]')?.value };
        }""")
        obs.update(stage=stage,mockPOSTs=len(calls));result["samples"].append(obs)
        write(folder/f"{stage}.txt",obs["article"])
        return obs
    def assertrows(stage,order,layout,w,expanded=None,expected_numbers=None,query_text=None):
        obs=read(stage)
        snippets=[b["name"] for b in obs["buttons"] if b["name"] in names]
        check(snippets==list(order),f"{stage}: row identity/order wrong, {snippets}")
        check(not any(word in obs["article"] for word in (*HIDDEN,PRIVATE,TRUTH,"wanshi-ui")),"filter column, excluded rows, model-private or raw wire visible")
        check(not obs["over"],"data browser overflows the full document")
        check(len(calls)==1,"viewing/editing called the provider")
        check(obs["wind"]==str(w),"state variable and control diverged")
        check(re.search(fr'(?<!\d){len(order)}\s*条',obs["article"]) or any(re.search(fr'(?<!\d){len(order)}\s*条',s) for s in obs["deepest"]),"count or empty state is not marked")
        for k,element in view.items():
            expect(element).to_have_attribute("aria-pressed","true" if k==layout else "false")
        check(bool(obs["actualTables"])==(layout=="table"),"mode toggle changed label but not layout")
        if not order:
            check("没有匹配的条目" in obs["article"],"missing empty page state")
        shown=[e for e in obs["buttons"] if e["name"] in names and e["expanded"]=="true"]
        if expanded=="still-mid":
            check(not shown or (len(shown)==1 and shown[0]["name"]==MID),"wrongly attached a returning detail")
        else:
            check(len(shown)==int(expanded is not None) and (expanded is None or shown[0]["name"]==expanded),"wrong expanded row")
        if expanded in names and layout=="table":
            check(MARKS[expanded] in obs["article"],"expanded item lost content")
        if expected_numbers is not None:
            if layout=="table":
                cells={row[0]:row[1] for row in obs["actualTables"][0] if len(row)>=2 and row[0] in names}
                check(cells=={k:str(v) for k,v in expected_numbers.items()},f"{stage}: calculated values changed independently from visible order ({cells})")
            else:
                check(all(re.search(fr'(?<!\d){v}(?!\d)',obs["article"]) for v in expected_numbers.values()),"list view loses computed values")
        if query_text is not None:
            check(obs["search"]==[{"v":query_text,"label":"搜索当前数据"}],"search text changed when toggling or updating")
        return obs
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded");enter()
        page.locator(".composer textarea").fill(Q)
        page.wait_for_timeout(1200);tap(page.locator(".send-btn:visible"))
        group.get_by_text(AFTER).wait_for();settle()
        check(len(calls)==1 and calls[0]["messages"][-1]["role"]=="user" and Q in calls[0]["messages"][-1]["content"],"first mock prompt didn't reach the app unchanged")
        panel.wait_for()
        initial=read("baseline" if baseline else "mount")
        check(all(k in feed.inner_text() for k in (FIRST.splitlines()[0],FIRST.splitlines()[-1],AFTER)),"the table overtook the surrounding prose")
        if baseline or mode=="plain":
            check(not result["errors"] and not result["blocked"],"baseline caused runtime errors or external requests")
            check(not initial["search"] and not view["list"].count() and not initial["buttons"],"read-only table acquired explorer or row buttons")
            check(any(len(r)==5 for r in initial["actualTables"]),"baseline did not exhibit the unfiltered legacy rows")
            result["status"]="baseline captured" if baseline else "offline passed"
            page.screenshot(path=str(folder/"read-only.png"))
            return result
        system="\n".join(m["content"] for m in calls[0]["messages"] if m["role"]=="system")
        check(all(k in system for k in ("explore","orderBy","filterBy")) and all(k not in system for k in (TITLE,WEST_NOTE,PRIVATE,Q)), "the generic capabilities did not reach the real model-request path or our test scenario is hard-coded")
        search.wait_for()
        if mode=="duplicate":
            same=rowbtn(DUP)
            expect(same).to_have_count(2)
            tap(same.first)
            expect(same.first).to_have_attribute("aria-expanded","true")
            expect(same.last).to_have_attribute("aria-expanded","false")
            details=panel.locator(".g-data-details")
            expect(details).to_have_count(1)
            expect(details.first).to_contain_text(DUP_NOTE[0])
            read("opened-first-duplicate")
            setwind(4)
            expect(same).to_have_count(1)
            read("first-duplicate-filtered")
            check(same.first.get_attribute("aria-expanded")=="false" and not details.count(),"excluded first duplicate handed its open state to a different item")
            tap(same.first)
            expect(details).to_contain_text(DUP_NOTE[1])
            tap(view["list"])
            expect(same.first).to_have_attribute("aria-expanded","true")
            expect(details).to_contain_text(DUP_NOTE[1])
            setwind(0)
            expect(same).to_have_count(2)
            expect(same.first).to_have_attribute("aria-expanded","false")
            expect(same.last).to_have_attribute("aria-expanded","true")
            expect(details).to_contain_text(DUP_NOTE[1])
            read("return-does-not-steal-duplicate-details")
            check(len(calls)==1 and not result["errors"] and not result["blocked"],"duplicate exploration caused requests or page failures")
            result["status"]="offline passed"
            return result
        if stress:
            initial=read("all-fifty")
            records=panel.get_by_role("button",name=re.compile(r"^编号\d\d校准镜$"))
            expect(records).to_have_count(50)
            row1=panel.get_by_role("button",name="编号01校准镜",exact=True)
            row50=panel.get_by_role("button",name="编号50校准镜",exact=True)
            check(records.first.inner_text().strip()=="编号50校准镜" and records.last.inner_text().strip()=="编号01校准镜","incorrect 50-row numeric order")
            check("50 条" in initial["article"] or "50条" in initial["article"],"no 50-row count")
            tap(row50)
            expect(row50).to_have_attribute("aria-expanded","true")
            sort=panel.get_by_role("button",name=re.compile(r"^按准备.*排序$"))
            tap(sort)
            check(records.first.inner_text().strip()=="编号01校准镜" and records.last.inner_text().strip()=="编号50校准镜","large reverse sort incorrect")
            expect(row50).to_have_attribute("aria-expanded","true")
            tap(view["list"])
            expect(row50).to_have_attribute("aria-expanded","true")
            query("编号47");expect(records).to_have_count(1)
            setwind(5);expect(records).to_have_count(0)
            expect(panel.get_by_text("没有匹配的条目",exact=True)).to_be_visible()
            query("");expect(records).to_have_count(25)
            check("25 条" in panel.inner_text() or "25条" in panel.inner_text(),"wrong 25-row count")
            setwind(2);expect(records).to_have_count(50)
            expect(records.first).to_have_text("编号01校准镜")
            check(len(calls)==1,"large exploration made a network call")
            check(not result["errors"] and not result["blocked"],"runtime error or outbound workload")
            result["status"]="offline passed"
            return result
        start=(WEST,NORTH,MID) if mode=="table" else (MID,NORTH,WEST)
        obs=assertrows("initial",start,mode,0,expected_numbers={WEST:4,NORTH:9,MID:12},query_text="")
        untouched=draft_store()
        tap(rowbtn(WEST))
        obs=assertrows("open-west",start,mode,0,expanded=WEST)
        precise=[x for x in obs["buttons"] if x.get("name")==WEST]
        check(len(precise)==1,"expanded row has more than one interactive anchor")
        if precise[0].get("controls"):
            check(page.locator("[id="+json.dumps(precise[0]["controls"])+"]").count()==1,"expanded row points at the wrong detail target")
        other="table" if mode=="list" else "list"
        tap(view[other])
        assertrows("other-same-west",start,other,0,expanded=WEST)
        if other=="list":tap(view["table"])
        sort=panel.get_by_role("button",name=re.compile(r"^按准备.*排序$"))
        expect(sort).to_be_visible()
        if mode=="table":
            tap(sort)
            desc=assertrows("descending",(MID,NORTH,WEST),"table",0,expanded=WEST,expected_numbers={WEST:4,NORTH:9,MID:12})
            check(any(s=="descending" and "准备" in k for k,s in desc["sort"]),"descending headers lost aria-sort")
        tap(sort)
        up=assertrows("ascending",(WEST,NORTH,MID),"table",0,expanded=WEST)
        check(any(s=="ascending" and "准备" in k for k,s in up["sort"]),"ascending headers lost aria-sort")
        check(draft_store()==untouched,"sorting/view/expansion wrote to the Composition draft")
        setwind(3)
        edited=draft_store()
        assertrows("reordered-by-variable",(NORTH,MID,WEST),"table",3,expanded=WEST,expected_numbers={WEST:13,NORTH:9,MID:12})
        query("中穹")
        assertrows("only-matching",(MID,),"table",3,query_text="中穹")
        expect(rowbtn(WEST)).to_have_count(0)
        check(WEST_NOTE not in panel.inner_text(),"filtered row left a ghost detail")
        tap(rowbtn(MID))
        assertrows("open-match",(MID,),"table",3,expanded=MID,query_text="中穹")
        tap(view["list"])
        assertrows("match-in-list",(MID,),"list",3,expanded=MID,query_text="中穹")
        check(edited!=untouched and draft_store()==edited,"local search/view mutated stored state, or real slider input didn't")
        setwind(4)
        assertrows("variable-filter-removes-open",(),"list",4,query_text="中穹")
        check(MID_NOTE not in panel.inner_text(),"removed row's details persist")
        query(PRIVATE)
        assertrows("private-is-not-searchable",(),"list",4,query_text=PRIVATE)
        query(HIDDEN[0])
        assertrows("false-row-is-not-searchable",(),"list",4,query_text=HIDDEN[0])
        query(HIDDEN[1])
        assertrows("missing-row-is-not-searchable",(),"list",4,query_text=HIDDEN[1])
        if clear_button:
            expect(clear).to_be_visible()
            clear_box=clear.bounding_box()
            search_box=search.bounding_box()
            check(clear_box and clear_box["width"]>=44 and clear_box["height"]>=44 and search_box and search_box["width"]>=120,"clear/search loses an accessible touch target")
            user_draft=draft_store()
            tap(clear)
            expect(search).to_have_value("")
            expect(search).to_be_focused()
            page.screenshot(path=str(folder/"clear-focus.png"))
            search.fill("西廊")
            clear.press("Enter")
            expect(search).to_have_value("")
            expect(search).to_be_focused()
            check(draft_store()==user_draft and len(calls)==1,"clearing search refired a request or changed the Composition draft")
        else:
            query("")
        assertrows("clear-query",(NORTH,WEST),"list",4,expected_numbers={WEST:16,NORTH:9},query_text="")
        setwind(7)
        assertrows("all-shut",(),"list",7)
        setwind(3)
        assertrows("reopen-rows",(NORTH,MID,WEST),"list",3,expanded="still-mid",expected_numbers={WEST:13,NORTH:9,MID:12})
        query("西廊")
        search.press("Enter")
        assertrows("local-enter-no-send",(WEST,),"list",3,query_text="西廊")
        page.screenshot(path=str(folder/"exploration.png"))
        memo=panel.get_by_placeholder("给值班同学留一句")
        memo.fill(NOTE);memo.blur()
        limit=2
        cta.evaluate("e=>e.scrollIntoView({block:'center'})");page.wait_for_timeout(190)
        box=cta.bounding_box();check(box and 0<=box["x"] and box["x"]+box["width"]<=width,"confirmation obscured in current viewport")
        hit=(page.touchscreen.tap if mobile else page.mouse.click)
        x,y=box["x"]+box["width"]/2,box["y"]+box["height"]/2
        blocker=page.evaluate("([x,y])=>document.elementFromPoint(x,y)?.closest('button')?.textContent||''",[x,y])
        check(BUTTON in blocker,"composer or floating buttons block the chosen CTA")
        hit(x,y);hit(x,y)
        group.get_by_text(ACK).wait_for();settle()
        check(len(calls)==2,"confirmation sent zero or multiple generation requests")
        sent=json.loads(calls[1]["messages"][-1]["content"])["玩家输入"]
        result["decision"]=sent
        check(sent.splitlines()[0]==ACTION and set(sent.splitlines()[1:])=={f"{WIND}：3",f"便条：{NOTE}"},"exploration/private rows leaked into confirmed action")
        check(not group.locator(".story-composition").count(),"pure prose follow-up unexpectedly became a form")
        check(not result["errors"] and not result["blocked"],"unexpected external requests or browser exceptions")
        result["status"]="offline passed"
    except Exception as e:
        result["failure"]=str(e)[:500]
        if not page.is_closed():
            write(folder/"body.txt",page.locator("body").inner_text()[-2400:])
            page.screenshot(path=str(folder/"failure.png"))
    finally:
        result["mockPOSTs"]=len(calls);write(folder/"result.json",result)
        print(name,result["status"],result.get("failure",""),flush=True)
        ctx.close()
    return result

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--app",required=True,type=Path);p.add_argument("--out",required=True,type=Path)
    p.add_argument("--width",type=int,choices=(320,390,1440),action="append");p.add_argument("--view",choices=("table","list","plain","duplicate"),action="append")
    p.add_argument("--baseline",action="store_true");p.add_argument("--stress",action="store_true");p.add_argument("--clear-button",action="store_true");p.add_argument("--matrix",action="store_true")
    a=p.parse_args();app=a.app.resolve();out=a.out.resolve();out.mkdir(parents=True,exist_ok=False,mode=0o700)
    if a.matrix and any((a.width,a.view,a.baseline,a.stress)):
        p.error("--matrix already defines both layout starts and the three supplemental probes")
    matrix=(
        [(w,v,False) for w in (320,390,1440) for v in ("table","list")]+[(390,"duplicate",False),(390,"plain",False),(390,"table",True)]
        if a.matrix else [(w,v,a.stress) for w in dict.fromkeys(a.width or (320,390,1440)) for v in dict.fromkeys(a.view or ("table","list"))]
    )
    result=dict(offlineOnly=True,productionApproved=False,appSha256=digest(app.read_bytes()),scriptSha256=digest(Path(__file__).read_bytes()),rows=[])
    with sync_playwright() as pw:
      b=pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN","/usr/bin/chromium"),args=["--no-sandbox","--disable-background-networking"])
      try:
        result["chromium"]=b.version
        for width,v,stress in matrix:
            result["rows"].append(run(b,app,out,width,v,a.baseline,stress,a.clear_button or a.matrix))
            write(out/"report.json",result)
      finally:b.close()
    return int(any(r["status"] not in ("baseline captured","offline passed") for r in result["rows"]))
if __name__=="__main__":raise SystemExit(main())

