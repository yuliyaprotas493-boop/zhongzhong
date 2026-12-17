"""Two original offline fixtures, no model or live creativity claims."""
import argparse, hashlib, json, mimetypes, os, runpy, time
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
def panel(case,rev):
    new = rev==2
    rootid="nightvan"
    slider=dict(type="Slider",id="north",props=dict(name="北坡", label="北坡",min=0,max=(4 if new and case=='domain' else 13),step=1,unit="箱"),
                bind=dict(value={"state":"北坡"}))
    note=dict(type="Input",id="memo",props=dict(name="便条",label="给司机的话",placeholder="便条"),bind=dict(value={"state":"便条"}))
    value=dict(type="Metric",id="balance",props=dict(label="老站",unit="箱"),bind=dict(value={"expression":{"op":"subtract","args":[{"literal":13 if new else 16},{"ref":"北坡"}]}}))
    action=dict(type="Button",id="leave",props=dict(label=BUTTON,action=dict(type="submitIntent",value=ACTION)))
    body=[slider,value,note,action] if not new else [slider,note,value,action]
    doc=dict(schema="wanshi-composition",version=1,state={"北坡":0,"便条":"","私下备注":"不应转交"},
             root=dict(type='Column',id=rootid,children=body))
    if new and case!="fresh":doc["continueFrom"]=rootid
    if new:
        if case=='label': note['props']['label']='给修车工的话'
        if case=='id': note['id']='newmemo'
        if case=='alien': doc['root']['id']='another-van'
        if case=='disabled': note['props']['disabled']=True
        if case=='bound': note['bind']['value']['state']='别处'; doc['state']['别处']=''
    head,tail=("车厢又空出三只方格。","老站外的钟慢了五分钟。") if new else ("司机递来一张对折的纸。","有一粒雪落在纸上。")
    return head+"\n"+FENCE+"wanshi-ui\n"+json.dumps(doc,ensure_ascii=False)+"\n"+FENCE+"\n"+tail

def run(browser, app, out, case, width, height):
    folder = out / f"{case}-{width}"
    folder.mkdir(mode=0o700)
    touch = width == 390
    ctx = browser.new_context(viewport=dict(width=width, height=844 if touch else 900),
                              is_mobile=touch,has_touch=touch,service_workers='block',accept_downloads=False)
    page = ctx.new_page()
    page.set_default_timeout(6500)
    QA['seed'](page)
    replies=[panel(case,1),panel(case,2),ACK,PROSE]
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
        page.wait_for_timeout(200)

    def send(prompt,idx):
        nonlocal limit
        limit=idx
        page.locator(".composer textarea").fill(prompt)
        page.wait_for_timeout(200)
        tap(page.locator('.send-btn'))
        idle(replies[idx-1].splitlines()[-1])
        check(len(calls)==idx,"unexpected extra request")
        check(calls[-1]['messages'][-1]['role']=='user' and prompt in calls[-1]['messages'][-1]['content'],"input missing")
        write(folder/f"visible-{idx}.txt",group.inner_text())
        write(folder/f"synthetic-wire-{idx}.txt", QA["stream"](replies[idx-1]))
        page.wait_for_timeout(200)
    def sample(stage):
        page.wait_for_timeout(200)
        obs=group.evaluate("""g=>({
                metrics:[...g.querySelectorAll('.g-metric-value')].map(x=>x.innerText),
                north:g.querySelector('input[type=range]')?.value,
                note:g.querySelector('input[type=text]')?.value,
                formCount:document.querySelectorAll('.feed .story-composition').length,
                activeControls:[...document.querySelectorAll('.feed .story-composition input:enabled')].filter(x=>!x.closest('[inert]')).length,
                continued:g.closest('.feed').dataset.k3Continued,
                rejected:g.closest('.feed').dataset.k3Rejected,
                text:g.innerText.slice(-490)
            })""")
        obs.update(stage=stage,posts=len(calls))
        row["samples"].append(obs)
        page.screenshot(path=str(folder/(stage+'.png')))
        return obs
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        enter()
        send(QUESTION,1)
        slider = group.locator("input[type=range]")
        comment = group.get_by_placeholder("便条")
        for _ in range(6):slider.press("ArrowRight")
        comment.fill(NOTE)
        comment.blur()
        first=sample('edited')
        check(first.get('north')=='6' and first.get('note')==NOTE and first.get('metrics')==['10'] and len(calls)==1, "first step")
        original=slider.element_handle()
        page.wait_for_timeout(200)
        send(UPDATE,2)
        after=sample('second')
        row['oldConnected']=original.evaluate("e=>e.isConnected")
        row['oldIsNew']=original.evaluate("e=>e===[...document.querySelectorAll('.feed .assistant-group')].at(-1)?.querySelector('input[type=range]')")
        row['oldFocus']=original.evaluate("""e=>{const s=e.value;e.focus({preventScroll:true});return {inert:!!e.closest('[inert]'),disabled:e.disabled,canFocus:document.activeElement===e,value:s}}""")
        if row['oldFocus']['canFocus']:
            page.keyboard.press('ArrowRight')
            page.wait_for_timeout(150)
            row['oldFocus']['change']=original.evaluate('e=>e.value')
            page.keyboard.press('ArrowLeft')
        row['systemBytes']=[len(m['messages'][0]['content'].encode()) for m in calls]
        wire=json.dumps(calls[1],ensure_ascii=False)
        row.update(requestBindsId=('nightvan' in wire),requestExposesDraft=(NOTE in wire),capabilityAdvertised=('continueFrom' in wire))
        page.wait_for_timeout(200)
        page.reload(wait_until='domcontentloaded')
        enter()
        group.get_by_text(replies[1].splitlines()[-1],exact=False).first.wait_for()
        restored=sample('restored')
        page.wait_for_timeout(200)
        if case=="same":
            limit=3
            tap(group.get_by_role("button",name=BUTTON))
            idle(ACK)
            check(len(calls)==3,'duplicate decision or missing action')
            decision=json.loads(calls[2]['messages'][-1]['content'])['玩家输入']
            row['decision']=decision
            send(LITERATURE,4)
            check(all(p in group.inner_text() for p in PROSE.split('\n\n')) and not group.locator('.story-composition, input, select, textarea, .choices').count(), "unexpected literary extras")
            row['literary']=True
            check(all(t.get('note')==NOTE and t.get('north')=='6' and t.get('metrics')==['7'] for t in (after,restored)), "continuation lost authorized edits")
            check(decision.splitlines()==[ACTION,'北坡：6','便条：'+NOTE], "wrong action or authority")
        if case=="fresh":
            check(all(t.get('note')=='' and t.get('north')=='0' for t in (after,restored)), "implicit continuation")
        if case=="domain":
            check(all(t.get('north')=='0' for t in (after,restored)),"range-incompatible carry")
        if case in ('label','id','disabled','bound'):
            check(all(t.get('note')=='' and t.get('north')=='6' for t in (after,restored)), "reused nonmatching or lost matching field")
        if case=='alien':
            check(all(t.get('note')=='' and t.get('north')=='0' for t in (after,restored)), "wrong root continuation")
        if case=='domain':
            check(all(t.get('note')==NOTE for t in (after,restored)),"unrelated safe field lost")
        check(not row['requestExposesDraft'] and not row['blocked'] and not row['errors'],"leaked draft, unexpected request or error")
        row["status"]="offline passed"
    except Exception as exc:
        row['failure']=str(exc)[:350]
        if not page.is_closed():
            write(folder/'body.txt',page.locator('body').inner_text()[-1460:])
            page.screenshot(path=str(folder/'failure.png'))
    finally:
        row.update(mockPOSTs=len(calls)+len(row["autoSummary"]),actionPOSTs=len(calls))
        if not page.is_closed():
            page.wait_for_timeout(200)
        ctx.close()
        write(folder/'result.json',row)
    print(folder.name,row['status'],row.get('failure',''),flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--case", choices=("same","fresh","domain","id","bound","label","alien","disabled"), action="append")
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
                for case in dict.fromkeys(args.case or ("same","fresh","domain","id","bound","label","alien","disabled")):
                    rows.append(run(browser, app, out, case, width, height))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())


