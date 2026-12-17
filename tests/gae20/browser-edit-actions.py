"""Offline replay: actual controls, focus, revision history & player approval. Not a model or hardware test."""
import argparse, json, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
QA = runpy.run_path(str(ROOT / 'tests/gae20/browser-actions.py'))
BASE, POST, write, check, digest = (QA[k] for k in ('BASE', 'POST', 'write', 'check', 'digest'))
QUESTION = "雪下起来了。明早的流动书车还装得下十六箱书，北坡与老站都有人等。我想亲手分一分，留句给司机的话，先不发车。"
UPDATE = "沿用刚才那份，学校临时要走三箱。只改留给老站的数，我写的便条和北坡的份额都不要动，也先别发车。"
NOTE = "别把伞忘在桥洞里"
LITERATURE = "卸完最后一箱，车灯灭了。我在老站的门口多站了一会儿。"
PROSE = "门闩里卡着一张借书卡。\n\n我把它抽出来，背面有一行歪歪斜斜的小字：还书的那天，还能下这么大的雪吗？\n\n我把卡片塞回去，让露在外面的那一角朝下。"
BUTTON = "发车"
ACTION = "按登记数发车"
ACK = "雪刷一摆，司机把车开出了院门。"
FENCE = chr(96)*3
def fixtures(case):
    def metric(total):
        return dict(type="Metric",id="balance",props=dict(label="老站",unit="箱"),
                    bind=dict(value={"expression":{"op":"subtract","args":[{"literal":total},{"ref":"北坡"}]}}))

    slider=dict(type="Slider",id="north",props=dict(name="北坡", label="北坡",min=0,max=13,step=1,unit="箱"),
                bind=dict(value={"state":"北坡"}))
    note=dict(type="Input",id="memo",props=dict(name="便条",label="给司机的话",placeholder="便条"),bind=dict(value={"state":"便条"}))
    action=dict(type="Button",id="leave",props=dict(label=BUTTON,action=dict(type="submitIntent",value=ACTION)))
    body=[slider,metric(16),note,action]
    edits=[dict(replace="balance",node=metric(13))]
    if case=="quad":
        body.append(dict(type="Caption",id="weather",props={"text":"雪太密，尚不知路通不通。"}))
        edits += [dict(remove="weather"),
                  dict(after="north",node=dict(type="Text",id="inform",props=dict(text="三箱归学校，门口有人接。"))),
                  dict(append="nightvan",node=dict(type="Caption",id="route",props=dict(text="北坡小路已通。")))]
    def answer(head,tail,**fields):
        doc=dict(schema="wanshi-composition",version=1,**fields)
        return head+"\n"+FENCE+"wanshi-ui\n"+json.dumps(doc,ensure_ascii=False)+"\n"+FENCE+"\n"+tail

    replies=[answer("司机递来一张对折的纸。","有一粒雪落在纸上。",state={"北坡":0,"便条":"","私下备注":"不应转交"},
                    root=dict(type='Column',id="nightvan",children=body)),
             answer("车厢又空出三只方格。","老站外的钟慢了五分钟。",continueFrom="nightvan",edits=edits)]
    if case=="chain":
        replies.append(answer("还有两箱，学校自己能送。","车窗上的雪渐渐化了。",continueFrom="nightvan",
                              edits=[dict(replace="balance",node=metric(15))]))
    return replies+[ACK,PROSE]

def run(browser, app, out, case, width, height, record):
    folder = out / f"{case}-{width}"
    folder.mkdir(mode=0o700)
    touch = width == 390
    video = dict(record_video_dir=str(folder), record_video_size=dict(width=width,height=height)) if record else {}
    ctx = browser.new_context(viewport=dict(width=width, height=height),
                              is_mobile=touch,has_touch=touch,service_workers='block',accept_downloads=False,**video)
    page = ctx.new_page()
    page.set_default_timeout(6500)
    QA['seed'](page)
    hold=runpy.run_path(str(ROOT/"tests/gae20/browser-stream-actions.py"))["MOCK"]
    page.add_init_script(hold.replace("ENDPOINT",json.dumps(POST)))
    replies=fixtures(case)
    reply='\n'.join(replies)
    row = dict(case=case,width=width,status='failed',blocked=[],errors=[],samples=[],fixtureSha256=digest(reply.encode()))
    calls,limit = [],1
    row['autoSummary']=[]
    page.on("pageerror", lambda e: row['errors'].append(str(e)[:180]))

    def route(rt):
        req = rt.request
        url = urlsplit(req.url)
        if req.url.startswith(BASE + '/'):
            path = app if url.path == "/" else (app.parent / url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path),content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url == POST and req.method in ('OPTIONS','POST'):
            h = {'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
            if req.method == 'OPTIONS':
                return rt.fulfill(status=204, headers=h)
            pkt=req.post_data_json
            if pkt.get("stream") is False and len(pkt["messages"])==1 and pkt["messages"][0]["content"].startswith("你正在做一次上下文交接压缩"):
                row["autoSummary"].append(dict(requestAfter=len(calls),bytes=len(req.post_data.encode()),inputLength=len(pkt["messages"][0]["content"].split("---")[-1]),draft=NOTE in req.post_data))
                write(folder/f"automatic-{len(row['autoSummary'])}.json",pkt)
                return rt.fulfill(status=200,headers=h,content_type="application/json",
                      body=json.dumps({"choices":[{"message":{"role":"assistant","content":"陆青尚未作出本轮行动。"},"finish_reason":"stop"}]}))
            calls.append(pkt)
            write(folder/f"mock-call-{len(calls)}.json",req.post_data_json)
            if len(calls)==2 and limit==2:
                return rt.fulfill(status=200,headers={**h,"x-held":"1","access-control-expose-headers":"x-held"},
                                  content_type="text/event-stream", body=": held\n\n")
            if len(calls) <= limit:
                return rt.fulfill(status=200, headers=h, content_type='text/event-stream',
                                  body=QA["stream"](replies[len(calls)-1]))
        row['blocked'].append(req.method + " " + str(url.hostname))
        return rt.abort()

    ctx.route("**/*",route)
    feed = page.locator(".feed:visible").first
    group = feed.locator(".assistant-group").last

    def tap(loc):
        (loc.tap if touch else loc.click)()

    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():
            tap(page.locator(".resume"))
        feed.wait_for()

    def idle(expected):
        group.get_by_text(expected,exact=False).first.wait_for()
        page.locator(".stop-btn:visible").wait_for(state="hidden")
        page.locator(".send-btn:visible").wait_for()
        page.wait_for_timeout(340)

    def send(prompt,idx):
        nonlocal limit
        limit=idx
        page.locator(".composer textarea").fill(prompt)
        page.wait_for_timeout(1800 if record else 120)
        tap(page.locator('.send-btn'))
        idle(replies[idx-1].splitlines()[-1])
        check(len(calls)==idx,"unexpected extra request")
        check(calls[-1]['messages'][-1]['role']=='user' and prompt in calls[-1]['messages'][-1]['content'],"input missing")
        write(folder/f"visible-{idx}.txt",group.inner_text())
        write(folder/f"synthetic-wire-{idx}.txt", QA["stream"](replies[idx-1]))
        page.wait_for_timeout(1150 if record else 150)
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        enter()
        send(QUESTION,1)
        slider = group.locator("input[type=range]")
        comment = group.get_by_placeholder("便条")
        for _ in range(6):slider.press("ArrowRight")
        comment.fill(NOTE)
        comment.blur()
        page.wait_for_timeout(320)
        parent=feed.locator('.story-composition').first
        original=parent.element_handle()
        original.evaluate("""p=>{
          const input = p.querySelector('input[type=text]'), range=p.querySelector('input[type=range]');
          const audit=window.__continuationAudit={p,input,range, evicted:[], detachments:0};
          const observer=new MutationObserver(records=>{
            for(const mutation of records)for(const n of mutation.removedNodes){
              if(n===input||n.contains(input))audit.evicted.push('memo');
              if(n===range||n.contains(range))audit.evicted.push('slider');
              if(n===p||n.contains(p))audit.detachments++;
            }
          });
          observer.observe(document.querySelector('.feed'),{childList:true,subtree:true});
          audit.mo=observer;
        }""")
        def inspect(stage):
            page.wait_for_timeout(300)
            obs=feed.evaluate("""f=>{
              const q=(s)=>[...f.querySelectorAll(s)].filter(x=>x.getClientRects().length);
              const all=q('.story-composition');
              const can=e=>!!e&&!e.closest('[inert],:disabled,[aria-disabled=true]')&&getComputedStyle(e).pointerEvents!=='none';
              const sections=all.map(p=>{
                const a=p.querySelector('input[type=range]'), b=p.querySelector('input[type=text]');
                const ok=[...p.querySelectorAll('button')].find(b=>b.textContent.trim()==='发车');
                const audit=window.__continuationAudit;
                const group=p.closest('.assistant-group');
                return {
                  group:group?.dataset.groupId,text:p.innerText.slice(-390),
                  metric:p.querySelector('.g-metric-value')?.textContent.trim(),
                  north:a?.value, note:b?.value, active:can(a)&&can(b), submit:can(ok),
                  sameRoot:audit?.p===p,sameRange:audit?.range===a,sameText:audit?.input===b,
                  focused:b&&b===document.activeElement,
                  caret:b&&[b.selectionStart,b.selectionEnd,b.selectionDirection],
                  offset: b&&Math.round(b.getBoundingClientRect().top-group.getBoundingClientRect().top),
                  viewport:b&&Math.round(b.getBoundingClientRect().top)
                };
              });
              const a=window.__continuationAudit;
              return {sections,evicted:a?.evicted,detachments:a?.detachments,
                activeTag:document.activeElement?.className,visible:f.innerText.slice(-460)};
            }""")
            obs.update(stage=stage,posts=len(calls))
            row["samples"].append(obs)
            page.screenshot(path=str(folder/(stage+'.png')))
            check(not any(s in obs['visible'] for s in ('wanshi-ui','"edits"','"replace"','wanshi-composition')),'raw protocol visible')
            return obs
        def allowed(s):
            return [x for x in s["sections"] if x['active']]
        def active(stage, metric="7", amount="6", same=True):
            snap=inspect(stage)
            items=allowed(snap)
            check(len(items)==1 and len(snap["sections"])==1, stage+": there must be one active panel")
            n=items[0]
            check(n.get('note')==NOTE and n.get('north')==amount and n.get('metric')==metric,stage+": draft values or formula lost")
            if case=="quad" and stage!="before":
                check(all(t in n["text"] for t in ("三箱归学校，门口有人接。","北坡小路已通。")) and "雪太密" not in n["text"], stage+": partial application of four edits")
            check(n['submit'],stage+": not able to authorize")
            if same:
                check(n['sameRoot'] and n['sameText'] and n['sameRange'] and not snap['detachments'] and not snap['evicted'],stage+": controls replaced")
            return n
        def compare(stage, same=True, index=-1, orig="10", current="7", posts=2):
            controls=feed.locator(".revision-link").nth(index)
            opener=controls.get_by_role("button",name="对照上版",exact=True)
            check(opener.get_attribute("aria-expanded")=="false",stage+": wrong toggle state")
            opener.scroll_into_view_if_needed()
            tap(opener)
            expanded=inspect(stage+"-compare")
            prev=controls.locator(".revision-previous")
            check(len(allowed(expanded))==1 and len(expanded["sections"])==2,stage+": expected a single authority")
            check(prev.evaluate("""p=>{const x=p.querySelector('input');x.focus({preventScroll:true});
                return !!p.closest('[inert]')&&document.activeElement!==x}"""),stage+": editable previous version")
            old=next(p for p in expanded["sections"] if not p['active'])
            if case=="quad":check("雪太密" in old["text"] and "北坡小路已通" not in old["text"],stage+": action leaked into history")
            check(not old["submit"] and old['metric']==orig and old['north']=="6" and old['note']==NOTE,
                  stage+": comparison failed to show original draft")
            close=controls.get_by_role("button",name="收起上版",exact=True)
            check(close.get_attribute("aria-expanded")=="true",stage+": wrong toggle state")
            tap(close)
            prev.wait_for(state="detached")
            visit=controls.get_by_role("button",name="查看更新",exact=False)
            tap(visit)
            check(visit.evaluate("""b=>{const t=document.getElementById(b.getAttribute('aria-controls'));
               return !!t&&t===document.activeElement&&t.matches('.story-composition')&&!!t.querySelector('input[type=text]')}"""),stage+": target focus")
            active(stage+"-visit",metric=current,same=same)
            check(len(calls)==posts,stage+": comparison changed request count")
        def frame(text,done=False):
            check(page.evaluate("payload=>window.releaseChunk(payload)",[text,done]),"stream closed early")
        active("before","10")
        check(len(calls)==1,"editing spent a request")
        limit=2
        page.locator('.composer textarea').fill(UPDATE)
        page.wait_for_timeout(1050 if record else 160)
        tap(page.locator('.send-btn'))
        page.wait_for_function("typeof window.releaseChunk==='function'")
        check(len(calls)==2 and UPDATE in calls[1]['messages'][-1]['content'],'second player text not received')
        row['requestExposesDraft']=NOTE in json.dumps(calls[1],ensure_ascii=False)
        row['idInContext']="nightvan" in json.dumps(calls[1],ensure_ascii=False)
        row['capability']='continueFrom' in json.dumps(calls[1],ensure_ascii=False) and 'edits' in calls[1]["messages"][0]["content"]
        check(row['idInContext'] and row['capability'],"request lacks identity or editing protocol")
        row['editWireBytes']=len(replies[1].encode())
        write(folder/"synthetic-wire-2.txt",replies[1])
        prefix,tail=replies[1].rsplit("\n"+FENCE,1)
        frame(prefix+"\n")
        group.get_by_text("车厢又空出三只方格。",exact=False).first.wait_for()
        opened=inspect('unclosed')
        check(not any(p['submit'] or p.get('metric')=='7' for p in opened["sections"]),"unclosed patch took effect")
        frame(FENCE+tail+'\n')
        group.get_by_text("老站外的钟慢了五分钟。",exact=False).first.wait_for()
        closed=inspect('closed')
        check(not any(p["submit"] for p in closed["sections"]),"premature submit")
        check(len(calls)==2 and not row['requestExposesDraft'],'request count or unconfirmed memo exposure')
        target=allowed(closed)
        check(len(target)==1 and target[0]["metric"]=="7" and target[0]["sameText"] and target[0]["sameRange"],"live edit unavailable or replaced")
        if target:
            held=page.evaluate("""()=>{
              const e=[...document.querySelectorAll('.feed .story-composition input[type=text]')].find(x=>x.getClientRects().length&&!x.closest('[inert],:disabled,[aria-disabled=true]'));
              if(!e)return false;
              e.focus({preventScroll:true});e.setSelectionRange(2,5,'backward');
              return e===document.activeElement;
            }""")
            check(held,"could not select pending draft text")
            inspect('cursor')
        if case=='stop':
            tap(page.locator('.stop-btn:visible'))
            page.locator('.stop-btn:visible').wait_for(state='hidden')
            stopped=inspect('stopped')
            check(not any(p.get("metric")=="7" and p["submit"] for p in stopped["sections"]), "cancel committed changes")
            check(len(calls)==2, "cancel caused network action")
            page.reload(wait_until="domcontentloaded")
            enter()
            reloaded=inspect('reopened')
            check(not any(p.get("metric")=="7" and p["submit"] for p in reloaded["sections"]), "cancel persisted a new authority")
            check(any(p.get("metric")=="10" and p.get("note")==NOTE and p.get('north')=='6' for p in reloaded['sections']),"cancel lost prior draft")
        else:
            frame("",True)
            idle(replies[1].splitlines()[-1])
            done=active("settled")
            row["streamSelectionHeld"]=held
            if held:check(done["focused"] and done["caret"]==[2,5,"backward"],"caret replaced during final handoff")
            check(QUESTION in feed.inner_text() and UPDATE in feed.inner_text() and "有一粒雪落在纸上。" in feed.inner_text(),"history vanished")
            compare("settled")
            live=feed.get_by_role('slider')
            live.press("ArrowRight")
            active("recalc","6","7")
            live.press("ArrowLeft")
            active("reverted")
            check(len(calls)==2,"editing made an extra request")
            if case=="chain":
                send("学校又退回两箱，放去老站。原来写的都留着，别发车。",3)
                check(NOTE not in json.dumps(calls[2],ensure_ascii=False),"third turn leaked private note")
                active("twice","9")
                check(feed.locator(".revision-link").count()==2,"revision not chained in place")
                compare("original",index=0,current="9",posts=3)
                compare("middle",orig="7",current="9",posts=3)
            turns=3 if case=="chain" else 2
            metric,prior=("9","7") if turns==3 else ("7","10")
            page.wait_for_timeout(680)
            page.reload(wait_until="domcontentloaded")
            enter()
            group.get_by_text(replies[turns-1].splitlines()[-1],exact=False).first.wait_for()
            active("restored",metric,same=False)
            compare("restored",same=False,orig=prior,current=metric,posts=turns)
            limit=turns+1
            tap(feed.get_by_role("button",name=BUTTON,exact=True))
            idle(ACK)
            check(len(calls)==turns+1,"duplicate or missing decision")
            decision=json.loads(calls[turns]['messages'][-1]['content'])['玩家输入']
            row["decision"]=decision
            check(decision.splitlines()==[ACTION,'北坡：6','便条：'+NOTE],"wrong action, permission or state")
            send(LITERATURE,turns+2)
            check(all(t in group.inner_text() for t in PROSE.split('\n\n')) and not group.locator('.story-composition, input, select, textarea, .choices').count(), "unexpected literary extras")
            row['literary']=True
            inspect('literature')
            check(len(calls)==turns+2 and not any(o['draft'] and o['requestAfter']<turns+1 for o in row['autoSummary']),"unexpected summary disclosure or request")
        check(not row['blocked'] and not row['errors'],"unexpected request or browser failure")
        row["status"]="offline passed"
    except Exception as exc:
        row['failure']=str(exc)[:350]
        if not page.is_closed():
            write(folder/'body.txt',page.locator('body').inner_text()[-1460:])
            page.screenshot(path=str(folder/'failure.png'))
    finally:
        row.update(mockPOSTs=len(calls)+len(row["autoSummary"]),actionPOSTs=len(calls))
        if not page.is_closed():
            page.wait_for_timeout(2350 if record else 80)
        ctx.close()
        write(folder/'result.json',row)
    print(folder.name,row['status'],row.get('failure',''),flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--case", choices=("delta","stop","quad","chain"), action="append")
    parser.add_argument("--record", action="store_true", help="Record an uncut replay in Playwright (requires its ffmpeg).")
    args = parser.parse_args()
    app, out = args.app.resolve(), args.out.resolve()
    if not app.is_file() or out.is_relative_to(ROOT):
        parser.error("supply a built index.html and a fresh output directory outside the project")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    rows = []
    report = dict(offlineOnly=True, productionApproved=False, appSha256=digest(app.read_bytes()),
                  scriptSha256=digest(Path(__file__).read_bytes()), rows=rows)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium"),
                                     args=["--no-sandbox", "--disable-background-networking"])
        try:
            report["chromium"] = browser.version
            for width, height in [(390, 844), (1440, 900)]:
                for case in dict.fromkeys(args.case or ("delta","stop","quad","chain")):
                    rows.append(run(browser, app, out, case, width, height, args.record))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())


