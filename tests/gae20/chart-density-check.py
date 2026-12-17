"""Offline fixture only. Existing browser-actions.py isolated Chromium driver; no live service."""
import argparse, hashlib, json, mimetypes, os, runpy, time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
QA = runpy.run_path(str(ROOT / 'tests/gae20/browser-actions.py'))
BASE, POST, write, check, digest = (QA[k] for k in ('BASE', 'POST', 'write', 'check', 'digest'))
QUESTION = "帮我读一读邮车沿途的记录。"
FENCE=chr(96)*3
def run(browser, app, out, case, width, height):
    folder = out / f"{case}-{width}"
    folder.mkdir(mode=0o700)
    touch = width < 500
    ctx = browser.new_context(viewport=dict(width=width, height=844 if touch else 900),
                              is_mobile=touch,has_touch=touch,service_workers='block',accept_downloads=False)
    page = ctx.new_page()
    page.set_default_timeout(6500)
    QA['seed'](page)
    prompt=QUESTION
    def make_density():
        node = dict(schema="wanshi-composition",version=1,state={},root=dict(type='Column'))
        titles = ["浸纸","抄印","山脚的纸筏先行备用","大雪关山后的留用底稿","大字本与盲文版","明天再送的平信","夜校的手写简讯"]
        rows=[dict(label=t,values=[i+1,9-i]) for i,t in enumerate(titles)]
        plain=[dict(label=t,values=[i+1,4+i,7+i]) for i,t in enumerate(titles)]
        def chart(kind,data,labels):
            return dict(type="FChart",props=dict(kind=kind, label=kind, data=data,labels=labels))
        node['root']['children'] = [
              chart('mirror',rows,["昨日电报","今日"]),
              chart('mirror',[dict(label=("城里等信的读者"+str(i+1)) if i>0 else "超长中文标题字很长也不省略掉语义内容或遮住上一排的数据与图形",values=[i+1,3*i+2]) for i in range(20)],["正在等信的读者","已经收到回信的读者"]),
              chart('rank',plain,["星期一","星期二","星期三"]),
              chart('stack',plain,["星期一","星期二","星期三"]),
              chart('matrix',plain,["星期一","星期二","星期三"]),
              chart('network',rows,[str(i)+'>'+str(i+1)+':1' for i in range(6)]) ]
        if case=='pressure':
            d1=[dict(label='问讯处长名称'+str(i+1),values=[(i+j)%23+1 for j in range(12)]) for i in range(20)]
            dates=['第'+str(i+1)+'个寒暑' for i in range(12)]
            d2=[dict(label='第'+str(i+1)+'封信',values=[i%5]) for i in range(20)]
            node['root']['children'][2:]=[chart('rank',d1,dates),chart('stack',d1,dates),
                chart('matrix',d1,dates),chart('network',d2,['0>'+str(i)+':1' for i in range(1,20)])]
        return "一箱旧书，几页零散的记录。\n"+FENCE+"wanshi-ui\n"+json.dumps(node,ensure_ascii=False)+"\n"+FENCE+"\n站长在窗边看了许久。"
    reply=make_density()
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
                                  body=QA["stream"](reply))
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

    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        enter()
        page.locator(".composer textarea").fill(prompt)
        tap(page.locator('.send-btn'))
        idle(reply.splitlines()[-1])
        write(folder/"visible.txt", group.inner_text())
        views=group.locator('.g-fchart-view')
        check(views.count()==6,'missing charts:'+str(views.count()))
        for i in range(6):
            view=views.nth(i)
            view.evaluate("el=>el.scrollIntoView({block:'start',behavior:'instant'})")
            page.wait_for_timeout(210)
            row['samples'].append(view.evaluate("""v=>{
              const box=v.getBoundingClientRect();
              const names=[...v.querySelectorAll('span,text,td,th')].filter(e=>e.textContent.trim());
              const labels=names.map(x=>x.getBoundingClientRect());
              const collisions=[...v.querySelectorAll('.g-fchart-node circle')].map(c=>c.getBoundingClientRect());
              const scrollable=[v,...v.querySelectorAll('div')].filter(e=>e.scrollWidth>e.clientWidth+1&&getComputedStyle(e).overflowX==='auto');
              const panning=scrollable.map(el=>{el.scrollLeft=el.scrollWidth; const x=el.scrollLeft;el.scrollLeft=0;return x;});
              const boxes=[...v.querySelectorAll('.g-fchart-bar')].map(x=>x.getBoundingClientRect());
              const overlap=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>0.8&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>0.8;
              return {kind:v.dataset.kind, labels:labels.length, bars:boxes.length, size:[box.width,box.height],
                svgOutside:names.filter(e=>{if(!(e instanceof SVGTextElement))return false;
                  const r=e.getBoundingClientRect(),p=e.ownerSVGElement.getBoundingClientRect();
                  return r.left<p.left-1||r.right>p.right+1||r.top<p.top-1||r.bottom>p.bottom+1}).length,
                clipping:names.filter(e=>e instanceof HTMLElement&&e.clientWidth&& (e.scrollWidth>e.clientWidth+2 || e.scrollHeight>e.clientHeight+2)).length,
                localScroll:panning,
                maxWidth:v.clientWidth,
                badGeometry:boxes.filter(b=>!Number.isFinite(b.width)||b.width<=0).length,
                lines:v.querySelectorAll('.g-fchart-line').length,
                cells:v.querySelectorAll('.g-fchart-cell').length,
                edges:v.querySelectorAll('.g-fchart-edge').length,
                nodes:collisions.length,
                nodeOverlap:collisions.reduce((sum,a,k)=>sum+collisions.slice(k+1).filter(b=>overlap(a,b)).length,0),
                overflow:labels.filter(a=>a.left<box.left-1||a.right>box.right+1||a.top<box.top-1||a.bottom>box.bottom+1).length,
                textOverlap:labels.reduce((sum,a,k)=>sum+labels.slice(k+1).filter(b=>overlap(a,b)).length,0),
                textOverBars:labels.filter(a=>boxes.some(b=>overlap(a,b))).length,
                body:document.documentElement.scrollWidth>innerWidth+1}
            }"""))
            page.screenshot(path=str(folder/(str(i)+'.png')))
        for i, bars in [(0,14),(1,40)]:
            item=row['samples'][i]
            check(item['bars']==bars and not any(item[k] for k in ['overflow','textOverlap','textOverBars','body']),"mirror interference")
        n,c=(7,3) if case=='charts' else (20,12)
        one,two,rank,stack,matrix,network=row['samples']
        check((rank['lines'],stack['bars'],matrix['cells'],network['nodes'],network['edges'])==(n,n*c,n*c,n,n-1),'lost mark')
        check([r['labels'] for r in row['samples']]==[23,62,n+c,n+c,n*c+n+c,2*n],'lost label')
        for s in row['samples']:
            check(not any(s[k] for k in ['body','textOverlap','textOverBars','nodeOverlap','clipping','badGeometry','svgOutside']),s['kind']+' overlap or collapse')
            check(not s['overflow'] or all(r>0 for r in s['localScroll']) and s['localScroll'],s['kind']+' inaccessible overflow')
        if case=='pressure' and touch:
            check(all(r['localScroll'] for r in [rank,stack,matrix]),'lost local scroller')
        check(not row['blocked'] and not row['errors'] and len(calls)==1,'extra request or browser error')
        row['status']='offline passed'
    except Exception as exc:
        row['failure']=str(exc)[:350]
        if not page.is_closed():
            write(folder/'body.txt',page.locator('body').inner_text()[-1460:])
            page.screenshot(path=str(folder/'failure.png'))
    finally:
        row.update(mockPOSTs=len(calls))
        if not page.is_closed():
            pass
        ctx.close()
        write(folder/'result.json',row)
    print(folder.name,row['status'],row.get('failure',''),flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--case", choices=("charts","pressure"), action="append")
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
            for width, height in [(320, 700), (390, 844), (1440, 900)]:
                for case in dict.fromkeys(args.case or ("charts","pressure")):
                    rows.append(run(browser, app, out, case, width, height))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())


