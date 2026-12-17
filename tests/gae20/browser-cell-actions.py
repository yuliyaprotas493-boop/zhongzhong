"""Offline single-state binding replay: relation between numeric readouts, tables and plotted geometry."""
import argparse, hashlib, json, mimetypes, os, runpy, time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
QA = runpy.run_path(str(ROOT / 'tests/gae20/browser-actions.py'))
BASE, POST, write, check, digest = (QA[k] for k in ('BASE', 'POST', 'write', 'check', 'digest'))
QUESTION = "末班邮车还有二十四分钟走。九十六张寻人启事，一台每分钟印一张。我想自己试试开几台，整批赶不上就先发一半。"
ANSWER = "我按下铜键。窗格轻轻地颤起来，最上头那张纸还带着墨的温度。"
BUTTON = "开机"
ACTION = "依此开动印机"
def ref(k): return {"ref":k}
def op(name,*args): return dict(op=name,args=list(args))
def panel(count):
    elapsed=op('divide',ref('总张'),ref('机台'))
    half=op('divide',elapsed,dict(literal=2))
    late=op('lte',elapsed,ref('车前'))
    control= (dict(type="Slider",props=dict(name="机台",label="开几台印机",min=count,max=8,step=1,unit="台"),
             bind=dict(value={"state":"机台"})) if isinstance(count,int) else 
             dict(type="Input",props={"name":"机台","type":"number","label":"开几台印机"},bind=dict(value={"state":"机台"})))
    use_type = op("lte", ref("总张"), dict(literal=48))
    # Local override of 总张 checks frame scope. Nothing is written through to storage.
    return dict(schema="wanshi-composition",version=1,
        state={"机台":count,"总张":96,"车前":24,"印纹":"雕花","私注":"不要送出"},
        root=dict(type="Column",children=[
        control,
        dict(type="Metric",props=dict(label="整套印完",unit="分钟"), bind=dict(value={"expression":elapsed})),
        dict(type="DataGrid",props=dict(columns=['份别','张数','分钟','赶车'],
             rows=[{'份别':'整批','张数':ref('总张'),'分钟':elapsed,'赶车':late},
                   {'份别':'半批','张数':48,'分钟':half,'赶车':op('lte',half,ref('车前'))}])),
        dict(type="FChart",props=dict(kind="mirror",palette="mineral",label="预计印时与发车倒计时",
             unit="分",labels=["用时","余时"],
             data=[dict(label="整批",values=[elapsed,ref("车前")]),dict(label="半批",values=[half,ref("车前")])])),
        dict(type="Column",state={"总张":48,"印纹":"活字"},children=[
          dict(type="DataGrid",props=dict(columns=["先送","印版","分钟","制式","直读","转读","抬头"],rows=[{
              "先送":ref("总张"), "印版":ref("印纹"), "分钟":elapsed,
              "制式":op("if",use_type,dict(literal="活字"),dict(literal="雕版")),
              "直读":ref("私注"), "转读":op("if",use_type,ref("私注"),dict(literal="公开")),
              "抬头":dict(literal="晨刊")
          }]))
        ]),
        dict(type="Button",props=dict(label=BUTTON,action=dict(type="submitIntent",value=ACTION)))
    ]))
FENCE = chr(96)*3
def packet(count):
    return "十点三十六。最后一班车已停到街对面。\n" + FENCE + "wanshi-ui\n" + json.dumps(panel(count),ensure_ascii=False) + "\n" + FENCE + "\n老师傅把手从铜键上移开。"


def run(browser, app, out, case, width, height):
    folder = out / f"{case}-{width}"
    folder.mkdir(mode=0o700)
    touch = width == 390
    ctx = browser.new_context(viewport=dict(width=width, height=844 if touch else 900),
                              is_mobile=touch,has_touch=touch,service_workers='block',accept_downloads=False)
    page = ctx.new_page()
    page.set_default_timeout(6500)
    QA['seed'](page)
    initial={"valid":2,"zero":0,"blank":""}[case]
    prompt,reply = QUESTION,packet(initial)
    row = dict(case=case,width=width,status='failed',blocked=[],errors=[],samples=[],fixtureSha256=digest(reply.encode()))
    calls,limit = [],1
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
            calls.append(req.post_data_json)
            if len(calls) <= limit:
                return rt.fulfill(status=200, headers=h, content_type='text/event-stream',
                                  body=QA["stream"](reply if len(calls)==1 else ANSWER))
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

    def sample(value,stage):
        page.wait_for_timeout(310)
        proof=group.evaluate("""g=>({
          metric:[...g.querySelectorAll('.g-metric-value')].map(e=>e.innerText),
          tables:[...g.querySelectorAll('table')].map(t=>[...t.tBodies[0].rows].map(r=>[...r.cells].map(c=>c.innerText))),
          bars:[...g.querySelectorAll('.g-fchart-bar')].map(e=>Number(e.getAttribute('width'))),
          data:[...g.querySelectorAll('.g-fchart-details li')].map(e=>e.textContent),
          text:g.innerText,
          slider:g.querySelector('input[type=range],input[type=number]')?.value
        })""")
        proof.update(stage=stage,expected=value,posts=len(calls))
        row["samples"].append(proof)
        html=group.inner_html()
        write(folder/(stage+".html"),html)
        page.screenshot(path=str(folder/(stage+".png")))
        errors=[]
        def expect(ok,msg):
            if not ok: errors.append(msg)
        expect(proof.get('slider')==str(value),"missing or stale edit")
        expect(len(calls)==1,"editing caused network")
        expect("不要送出" not in html and "雕花" not in html, "private state appeared in DOM or attributes")
        expect(not any(tag in proof['text'] for tag in ('NaN','[object Object]','Infinity','wanshi-ui','"expression"','"props"','不要送出')),"protocol/private text leak")
        if value:
            cells=[[c[:] for c in t] for t in proof['tables']]
            for t in cells:
                for line in t:
                    if line:line[-1]={'是':'true','否':'false'}.get(line[-1],line[-1])
            a,b=96//value,48//value
            expect(proof['metric']==[str(a)],'metric')
            expect(cells==[[['整批','96',str(a),str(a<=24).lower()],['半批','48',str(b),str(b<=24).lower()]],[['48','—',str(b),'活字','—','—','晨刊']]],'table data or shadow scope')
            expect(proof['data']==[f'整批：{a}, 24分',f'半批：{b}, 24分'],'chart disclosure')
            expect(len(proof['bars'])==4 and all(abs(w-34*n/max(24,a))<.06 for w,n in zip(proof['bars'],(a,24,b,24))),'chart geometry')
        else:
            expect(not proof['bars'] and not proof['data'],'invented or stale chart')
            expect(proof['tables']==[[['整批','96','—','—'],['半批','48','—','—']],[['48','—','—','活字','—','—','晨刊']]],"invalid cell should be empty, not invented or stale")
            expect(not any(n in ['0','48','24','16','12','8'] for n in proof['metric']),'invalid metric')
        proof["errors"]=errors

    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        enter()
        page.locator(".composer textarea").fill(prompt)
        page.wait_for_timeout(1250)
        tap(page.locator('.send-btn'))
        idle(reply.splitlines()[-1])
        write(folder/"visible.txt",group.inner_text())
        check(calls[0].get('stream') and calls[0]['messages'][-1]['role']=='user' and prompt in calls[0]['messages'][-1]['content'],"input missing")
        sample(initial,'first')
        slider=group.locator('input[type=range],input[type=number]')
        for value in ((4,6,2,3) if initial==2 else (4,6,0,3)):
            if case=='blank':
                slider.fill(str(value))
                slider.blur()
            else:
                slider.press('Home')
                for i in range(value-initial): slider.press("ArrowRight")
            sample(value,f"adjust-{value}")
            page.wait_for_timeout(460)
        page.reload(wait_until='domcontentloaded')
        enter()
        group.locator("input[type=range],input[type=number]").wait_for()
        sample(3,'restored')
        page.wait_for_timeout(600)
        limit=2
        tap(group.get_by_role("button",name=BUTTON))
        idle(ANSWER)
        check(len(calls)==2,"submission count")
        decision=json.loads(calls[-1]['messages'][-1]['content'])['玩家输入']
        row['decision']=decision
        check(decision.splitlines()==[ACTION,'机台：3'],"wrong action or authority")
        check(not row['blocked'] and not row['errors'], "browser or route error")
        check(not any(s['errors'] for s in row['samples']), "measurement mismatch")
        row['status']='offline passed'
    except Exception as exc:
        row['failure']=str(exc)[:350]
        if not page.is_closed():
            write(folder/'body.txt',page.locator('body').inner_text()[-1460:])
            page.screenshot(path=str(folder/'failure.png'))
    finally:
        row.update(mockPOSTs=len(calls))
        if not page.is_closed():
            page.wait_for_timeout(2350)
        ctx.close()
        write(folder/'result.json',row)
    print(folder.name,row['status'],row.get('failure',''),flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--case", choices=("valid","zero","blank"), action="append")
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
                for case in dict.fromkeys(args.case or ("valid","zero","blank")):
                    rows.append(run(browser, app, out, case, width, height))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())



