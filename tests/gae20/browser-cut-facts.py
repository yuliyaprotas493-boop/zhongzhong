"""Intercepted browser replay: a partial reply may keep closed facts, not advertise unfinished ones."""
import argparse, json, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
QA = runpy.run_path(str(ROOT / 'tests/gae20/browser-actions.py'))
BASE, POST, write, check, digest = (QA[k] for k in ('BASE', 'POST', 'write', 'check', 'digest'))
EDIT = runpy.run_path(str(ROOT/'tests/gae20/browser-edit-actions.py'))
QUESTION,UPDATE,NOTE,ACK,FENCE = (EDIT[k] for k in ('QUESTION','UPDATE','NOTE','ACK','FENCE'))
CASES=('partial-role','partial-status','closed-role','complete')

def run(browser, app, out, case, width, height):
    folder = out / f"{case}-{width}"
    folder.mkdir(mode=0o700)
    touch = width == 390
    ctx = browser.new_context(viewport=dict(width=width, height=height),
                              is_mobile=touch,has_touch=touch,service_workers='block',accept_downloads=False)
    page = ctx.new_page()
    page.set_default_timeout(6500)
    QA['seed'](page)
    hold=runpy.run_path(str(ROOT/"tests/gae20/browser-stream-actions.py"))["MOCK"]
    page.add_init_script(hold.replace("ENDPOINT",json.dumps(POST)))
    replies=EDIT['fixtures']('delta')
    # Exercise both valid production channels, holding the stream open until player Stop.
    changes = "\n[状] 身体:+2 · 财产:-3 · 心性:0 · 见识:+1"
    replies[1] += changes + ("" if case=="partial-status" else "\n[时] 推进3天\n[角色] 道号 :: 雪桥客")
    if case in ("closed-role","complete"): replies[1] += "\n"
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
        page.wait_for_timeout(120)
        tap(page.locator('.send-btn'))
        idle(replies[idx-1].splitlines()[-1])
        check(len(calls)==idx,"unexpected extra request")
        check(calls[-1]['messages'][-1]['role']=='user' and prompt in calls[-1]['messages'][-1]['content'],"input missing")
        write(folder/f"visible-{idx}.txt",group.inner_text())
        write(folder/f"synthetic-wire-{idx}.txt", QA["stream"](replies[idx-1]))
        page.wait_for_timeout(150)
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
        def check_form(stage,metric):
            feed.get_by_placeholder('便条').first.wait_for()
            page.wait_for_timeout(240)
            panel=feed.locator('.story-composition').filter(has=page.get_by_placeholder('便条')).first
            values=[panel.locator("input[type=range]").input_value(),panel.locator(".g-metric-value").inner_text().strip(),panel.get_by_placeholder('便条').input_value()]
            row['samples'].append(dict(stage=stage,fields=values))
            page.screenshot(path=str(folder/(stage+'.png')))
            check(values==["6",metric,NOTE],stage+": previous choice, formula or unsent note lost")
        check_form("before","10")
        check(len(calls)==1,"editing spent a request")
        limit=2
        page.locator('.composer textarea').fill(UPDATE)
        page.wait_for_timeout(160)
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
        def frame(text,done=False):
            check(page.evaluate("payload=>window.releaseChunk(payload)",[text,done]),"stream closed early")
        frame(prefix+"\n")
        group.get_by_text("车厢又空出三只方格。",exact=False).first.wait_for()
        frame(FENCE+tail)
        group.get_by_text("老站外的钟慢了五分钟。",exact=False).first.wait_for()
        check_form("closed","7")
        if case=='complete':
            frame("",True)
            idle("老站外的钟慢了五分钟。")
        else:
            tap(page.locator('.stop-btn:visible'))
            page.locator('.stop-btn:visible').wait_for(state='hidden')
        check(len(calls)==2 and not row['requestExposesDraft'],"cancel caused action or exposed draft")
        page.wait_for_timeout(470)
        page.reload(wait_until="domcontentloaded")
        enter()
        check_form("reopened","7" if case=="complete" else "10")
        send("先不要发车，也不要调整车上的货。",3)
        packet = calls[2]['messages']
        after=json.loads(packet[-1]['content'])
        row["afterStop"]=after
        history = '\n'.join(p["content"] for p in packet if p['role']=='assistant')
        row['historyRole']="雪桥客" in history
        row['historyStatus']="[状] 身体:+2" in history
        roleClosed=case in ("closed-role","complete")
        statsClosed=case!="partial-status"
        check(after["创角进度"].get("道号")==("雪桥客" if roleClosed else None),"wrong saved identity")
        originalState=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30)
        settledState=dict(health=62,wealth=27,mood=60,wisdom=41,bond=30)
        check(after["五维状态"]==(settledState if statsClosed else originalState),"wrong saved player facts")
        check("老站外的钟慢了五分钟。" in history,"story removed by stop")
        check(row["historyRole"]==roleClosed and row["historyStatus"]==statsClosed,"next request contradicts saved facts")
        serialized=json.dumps(packet,ensure_ascii=False)
        check((roleClosed or "雪桥客" not in serialized) and (statsClosed or "[状] 身体:+2" not in serialized),"uncommitted value leaked into request")
        check(NOTE not in serialized and not any(o['draft'] for o in row['autoSummary']),"unsent note leaked")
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
            page.wait_for_timeout(80)
        ctx.close()
        write(folder/'result.json',row)
    print(folder.name,row['status'],row.get('failure',''),flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--case", choices=CASES, action="append")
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
                for case in dict.fromkeys(args.case or CASES):
                    rows.append(run(browser, app, out, case, width, height))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())


