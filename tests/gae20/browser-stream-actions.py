"""Black-box streaming check, fixture only. No external service or private state."""
import argparse, json, mimetypes, os, runpy
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
QA = runpy.run_path(str(ROOT / "tests/gae20/browser-actions.py"))
BASE, POST, ACK, CASES, write, check, digest = (QA[k] for k in ("BASE", "POST", "ACK", "CASES", "write", "check", "digest"))
BUTTON = "采用这一版三年规划"
OTHER = "石桥以东，只余碧水。"
FOLLOW = "纸上又添了一行字。"
END = "风停了。"
# All app POSTs go through Playwright's .invalid route. Keep only the
# first mocked response open and let the test explicitly release each frame.
MOCK = r"""
(endpoint => {
  const baseFetch = window.fetch;
  window.fetch = async (input, init) => {
    const res = await baseFetch.call(window, input, init);
    if (res.url !== endpoint || res.headers.get('x-held') !== '1') return res;
    const signal = init?.signal ?? input?.signal;
    const encoder = new TextEncoder();
    let ctl, closed = false;
    const body = new ReadableStream({
      start(c) { ctl = c },
      cancel() { closed = true }
    });
    const cancel = () => {
      if (!closed) { closed = true; ctl.error(new DOMException('Aborted','AbortError')) }
    };
    signal?.addEventListener('abort', cancel, {once:true});
    if (signal?.aborted) cancel();
    window.releaseChunk = ([text, done]) => {
      if (closed) return false;
      const frame = (delta, reason) => 'data: ' + JSON.stringify({choices:[{index:0,delta,finish_reason:reason}]}) + '\n\n';
      if (text) ctl.enqueue(encoder.encode(frame({content:text},null)));
      if (done) {
        ctl.enqueue(encoder.encode(frame({},'stop') + 'data: [DONE]\n\n'));
        closed = true; ctl.close();
      }
      return true;
    };
    return new Response(body, {status:200,headers:{'content-type':'text/event-stream'}});
  }
})(ENDPOINT);
"""


def run(browser, app, out, mode, width):
    folder = out / f"{mode}-{width}"
    folder.mkdir(mode=0o700)
    mobile = width == 390
    ctx = browser.new_context(viewport=dict(width=width, height=844 if mobile else 900),
                              is_mobile=mobile, has_touch=mobile, service_workers="block")
    page = ctx.new_page()
    page.set_default_timeout(6500)
    QA['seed'](page)
    page.add_init_script(MOCK.replace("ENDPOINT", json.dumps(POST)))
    row = dict(mode=mode, width=width, status="failed", errors=[], blocked=[], snapshots=[])
    page.on("pageerror", lambda e: row["errors"].append(str(e)[:250]))
    calls, limit = [], 1

    def route(rt):
        req = rt.request
        url = urlsplit(req.url)
        if req.url == BASE + "/seed":
            return rt.fulfill(content_type="text/html", body="<html></html>")
        if req.url.startswith(BASE + "/"):
            path = app if url.path == "/" else (app.parent / url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path), content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url == POST and req.method in ("OPTIONS", "POST"):
            h = {"access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS",
                 "access-control-allow-headers": "*", "access-control-expose-headers": "x-held"}
            if req.method == "OPTIONS":
                return rt.fulfill(status=204, headers=h)
            calls.append(req.post_data_json)
            if len(calls) <= limit:
                initial = len(calls) == 1
                return rt.fulfill(status=200, headers={**h,"x-held":"1" if initial else "0"},
                                  content_type="text/event-stream", body=": held\n\n" if initial else QA["stream"](ACK))
        row["blocked"].append(req.method + " " + str(url.hostname) + url.path[:100])
        return rt.abort()

    ctx.route("**/*", route)
    feed = page.locator(".feed:visible").first
    sliders = feed.locator("input[type=range]")
    submit = feed.get_by_role("button", name=BUTTON, exact=True)
    stop = page.locator(".stop-btn:visible")

    def ready_for_pointer(target):
        # Locator tap may start a smooth scroll and reuse an old pixel.
        # Settle the viewport only, then demand that the native target is
        # physically reachable. Never dispatch a synthetic button event.
        ready = target.evaluate('''async el => {
            el.scrollIntoView({block:"center",inline:"nearest",behavior:"instant"});
            const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
            let previous, stable=0;
            for(let i=0;i<60;++i) {
                await frame();
                const b=el.getBoundingClientRect(), x=b.x+b.width/2, y=b.y+b.height/2;
                if(el.isConnected && b.width>0 && b.height>0 && el.contains(document.elementFromPoint(x,y)) &&
                   previous && Math.abs(x-previous.x)<.25 && Math.abs(y-previous.y)<.25) {
                    if(++stable===2)return true;
                } else stable=0;
                previous={x,y};
            }
            return false;
        }''')
        assert ready, 'initial target obscured or still moving'

    def tap(x):
        if mobile and x is submit:
            ready_for_pointer(submit)
        (x.tap if mobile else x.click)()

    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():
            tap(page.locator(".resume"))
        feed.wait_for()

    def reload():
        page.reload(wait_until="domcontentloaded")
        enter()

    def release(text="", done=False):
        return page.evaluate("chunk => window.releaseChunk(chunk)", [text, done])

    def snapshot(stage):
        s = feed.evaluate("""e => {
          const $ = q => [...e.querySelectorAll(q)];
          const displayed = n => !!n.getClientRects().length;
          const disabled = n => !!n.closest(':disabled,[aria-disabled=true],[inert]') || getComputedStyle(n).pointerEvents === 'none';
          return {sliders: $('input[type=range]').filter(displayed).map(n => [n.value, disabled(n)]),
            metrics: $('.g-metric-value').filter(displayed).map(n=>n.textContent.trim()),
            submits: $('button').filter(n=>displayed(n) && n.textContent.includes('采用这一版三年规划')).map(disabled),
            text:e.innerText.slice(-600)};
        }""")
        s.update(stage=stage, posts=len(calls), running=stop.count())
        row["snapshots"].append(s)
        check(not any(t in s["text"] for t in ["wanshi-ui", "wanshi-composition", '"schema"', '"props"']), "raw protocol on screen")
        return s

    def settle():
        stop.wait_for(state="hidden")
        page.locator(".send-btn:visible").wait_for()
        page.wait_for_timeout(380)

    def edits(s):
        check(len(s["sliders"]) == 6 and s["sliders"][0][0] == str(value), "slider not retained: " + s["stage"])
        check(s["metrics"][:3] == [str(value), "0", str(value * 36)], "totals not retained: " + s["stage"])

    def switch():
        tap(page.get_by_role("button", name="打开菜单", exact=True).first)
        tap(page.locator(".story-drawer").get_by_role("button", name="存档", exact=True))
        card = page.locator(".save-card").filter(has_text="隔离乙")
        tap(card.get_by_role("button", name="载入存档"))
        feed.get_by_text(OTHER, exact=False).first.wait_for()

    try:
        page.goto(BASE + "/seed")
        page.evaluate("""other => {
          const k='wanshi.saves.v1', saves=JSON.parse(localStorage.getItem(k)), alt=structuredClone(saves.slots[0]);
          alt.id='two'; alt.name='隔离乙'; alt.state.character.姓名='白石'; alt.state.messages[0].content=other;
          saves.slots.push(alt); localStorage.setItem(k,JSON.stringify(saves));
        }""", OTHER)
        page.goto(BASE + "/", wait_until="domcontentloaded")
        enter()
        page.locator(".composer textarea").fill(CASES["plan"])
        tap(page.locator(".send-btn"))
        page.wait_for_function("typeof window.releaseChunk === 'function'")
        check(calls[0].get("stream") is True, "production stream disabled")
        fixture = QA["fixtures"]("plan")[1]
        if mode == "cursor":
            doc = json.loads((ROOT / "tests/gae14/report-case2-syntax-reconstructed.json").read_text(encoding="utf-8"))
            doc["state"]["款识"] = ""
            doc["root"]["children"].insert(0, QA["form_field"]("款识"))
            fence = chr(96)*3
            fixture = "他摊开账纸。\n" + fence + "wanshi-ui\n" + json.dumps(doc, ensure_ascii=False) + "\n" + fence + "\n账纸仍在桌上。"
        prefix, tail = fixture.rsplit("\n" + chr(96)*3, 1)
        row["fixtureSha256"] = digest(fixture.encode())
        check(release(prefix + "\n"), "first chunk unavailable")
        feed.get_by_text("他摊开账纸。", exact=False).first.wait_for()
        page.wait_for_timeout(360)
        s = snapshot("open")
        check(s["running"] and not any(not disabled for _, disabled in s["sliders"]) and
              not any(not disabled for disabled in s["submits"]), "unfinished panel became editable")
        check(release(chr(96)*3 + tail + "\n" + FOLLOW), "close unavailable")
        feed.get_by_text(FOLLOW, exact=False).first.wait_for()
        page.wait_for_timeout(350)
        s = snapshot("closed")
        check(s["running"] and len(s["sliders"]) == 6 and not s["sliders"][0][1], "closed panel not editable during stream")
        preview = row["snapshots"][0]
        if len(preview["sliders"]) == 6:
            check([x[0] for x in preview["sliders"]] == [x[0] for x in s["sliders"]], "preview value changed without user input")
        check(s["submits"] == [True], "confirmation must be present but disabled")
        first = sliders.first
        first.scroll_into_view_if_needed()
        handle = first.element_handle()
        if mobile:
            box = first.bounding_box()
            first.tap(position={"x": round(box["width"] * .24), "y": round(box["height"] / 2)})
        else:
            first.press("Home")
            first.press("PageUp")
            first.press("PageUp")
        page.wait_for_timeout(180)
        value = int(first.input_value())
        check(0 < value < 30, "slider interaction was ignored")
        edits(snapshot("edited"))
        check(len(calls) == 1, "editing sent new request")
        if mode == "multi":
            # A second, unrelated panel closes while the first one is being read.
            second = QA['fixtures']("hidden")[1]
            check(release("\n" + second + "\n" + END), "second transmission blocked")
            feed.get_by_text(END, exact=False).first.wait_for()
            choose = feed.get_by_role("button", name="挑一封", exact=True)
            confirm = feed.get_by_role("button", name="落下邮戳", exact=True)
            name = feed.get_by_placeholder("款识")
            secret = feed.get_by_placeholder("院内值")
            name.wait_for()
            check(not name.is_disabled() and choose.is_enabled() and confirm.is_disabled(), "wrong permissions on new panel")
            name.fill("山雨")
            secret.fill(QA["PRIVATE"])
            if mobile: ready_for_pointer(choose)
            tap(choose)
            secret.wait_for(state="hidden")
            edits(snapshot("both"))
            check(handle.evaluate("e=>e.isConnected"), "first input was remounted by second panel")
            check(len(calls) == 1, "editing second panel sent a request")
            check(release(done=True), "could not finish both panels")
            settle()
            edits(snapshot("after both"))
            row["secondName"] = name.input_value()
            check(name.input_value() == "山雨" and not secret.is_visible(), "conditional state lost")
            reload()
            name.wait_for()
            edits(snapshot("restored both"))
            check(name.input_value() == "山雨" and not secret.is_visible(), "reply state not restored")
            check(len(calls) == 1, "extra POST after reloading two panels")
            limit = 2
            if mobile: ready_for_pointer(confirm)
            tap(confirm)
            feed.get_by_text(ACK, exact=False).first.wait_for()
            settle()
            check(len(calls) == 2, "unexpected second-panel calls")
            decision = json.loads(calls[1]["messages"][-1]["content"])["玩家输入"]
            row["decision"] = decision
            check(decision.splitlines()[0] == "沿岬角捎往南屿" and "款识：山雨" in decision.splitlines() and "修炼：" not in decision and QA["PRIVATE"] not in json.dumps(calls,ensure_ascii=False),
                  "mixed first or hidden state into second submission")
        if mode in ("commit", "rapid", "cursor"):
            if mode == "cursor":
                first = feed.get_by_placeholder("款识")
                first.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
                tap(first)
                page.keyboard.insert_text("渡口来信")
                first.press("ArrowLeft")
                first.press("ArrowLeft")
                page.wait_for_timeout(210)
                handle = first.element_handle()
            def observe(label):
                box = first.bounding_box()
                row.setdefault("continuity", {})[label] = {
                    "top": box["y"] if box else None,
                    "sameElement": first.evaluate("(el,old)=>el===old", handle),
                    "focused": first.evaluate("el=>document.activeElement===el"),
                    "selection": first.evaluate("el=>[el.selectionStart, el.selectionEnd]"),
                }
            observe("edited")
            check(release("\n" + END), "text continuation blocked")
            feed.get_by_text(END, exact=False).first.wait_for()
            s = snapshot("continued")
            edits(s)
            check(s["submits"] == [True] and s["running"] == 1, "confirm enabled before terminal frame")
            observe("continued")
            check(release(done=True), "terminal blocked")
            settle()
            s = snapshot("settled")
            edits(s)
            check(s["submits"] == [False] and not s["running"], "commit never enabled")
            observe("settled")
            early, later = row["continuity"]["edited"], row["continuity"]["settled"]
            if mode != "cursor" and early["focused"]:
                check(later["focused"], "keyboard focus lost at terminal frame")
            check(abs(later["top"] - early["top"]) <= 2, "control jumped after final frame")
            if mode == "cursor":
                check(row["continuity"]["edited"]["selection"] == [2, 2], "could not set text cursor")
                check(first.input_value() == "渡口来信", "unfinished text was discarded")
                page.keyboard.insert_text("新")
                check(first.input_value() == "渡口新来信", "typing lost its caret at terminal frame")
                first.blur()
            reload()
            sliders.first.wait_for()
            edits(snapshot("restored"))
            if mode == "cursor":
                check(feed.get_by_placeholder("款识").input_value() == "渡口新来信", "text missing after reload")
            check(len(calls) == 1, "reload sent a request")
            # On reload the product intentionally restores the reading line.
            # A real reader's scroll should supersede that work; jumping with
            # a DOM API, unlike this first gesture, carries no reader intent.
            row["resumeGesture"] = submit.evaluate("""e => {
                const f=e.closest('.feed'),b=e.getBoundingClientRect();
                window.scrollProbe=[];
                f.addEventListener('scroll', () => window.scrollProbe.push([performance.now(),f.scrollTop,e.getBoundingClientRect().top]),{passive:true});
                return {started:performance.now(),startTop:f.scrollTop,startButtonY:b.y}
            }""")
            if mobile:
                cdp=ctx.new_cdp_session(page)
                def finger(kind,points):
                    cdp.send("Input.dispatchTouchEvent",dict(type=kind,touchPoints=points))
                finger("touchStart",[dict(x=12,y=530,id=1)])
                for n in range(1,10):
                    finger("touchMove",[dict(x=12,y=530-30*n,id=1)])
                page.wait_for_timeout(130)
                finger("touchEnd",[])
                cdp.detach()
            else:
                page.mouse.move(400,540)
                page.mouse.wheel(0,510)
            page.wait_for_function("()=>window.scrollProbe.length>0")
            row["resumeGesture"].update(events=page.evaluate("()=>window.scrollProbe.slice(-12)"))
            limit = 2
            if mode == "rapid":
                submit.evaluate("e=>e.scrollIntoView({block:'center',behavior:'instant'})")
                submit.click(trial=True)
                page.wait_for_timeout(240)
                rect = submit.bounding_box()
                x, y = rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2
                check(submit.evaluate("(e,[x,y])=>e.contains(document.elementFromPoint(x,y))", [x,y]), "button occluded before second tap")
                page.evaluate("""() => {window.pointerTargets=[]; document.addEventListener('pointerdown', e => {
                    window.pointerTargets.push(e.target.closest('button')?.innerText ?? e.target.tagName);
                }, true)}""")
                if mobile:
                    page.touchscreen.tap(x, y)
                    page.touchscreen.tap(x, y)
                else:
                    page.mouse.dblclick(x, y, delay=12)
                row["pointerTargets"] = page.evaluate("window.pointerTargets")
                check(len(row["pointerTargets"]) >= 2 and BUTTON in row["pointerTargets"][0], "second pointer event not exercised")
            else:
                tap(submit)
            feed.get_by_text(ACK, exact=False).first.wait_for()
            settle()
            check(len(calls) == 2, "wrong commit count")
            decision = json.loads(calls[1]["messages"][-1]["content"])["玩家输入"]
            row["decision"] = decision
            if mode == "cursor":
                check("款识：渡口新来信" in decision.splitlines(), "outbound text was stale")
            check(decision.splitlines()[0] == "采用当前三年规划" and f"修炼：{value}" in decision.splitlines(), "commit dropped choice")
        elif mode == "switch":
            tap(stop)
            settle()
            check(not release("不应跨档写入", True), "aborted response still writable")
            switch()
            reload()
            feed.get_by_text(OTHER, exact=False).first.wait_for()
            s = snapshot("other")
            check(not s["sliders"] and not s["submits"] and "不应跨档" not in s["text"] and "账纸" not in s["text"], "leak across saves")
            check(len(calls) == 1, "cancel or switch submitted a request")
        check(not row["errors"] and not row["blocked"], "page errors or unexpected network")
        row["status"] = "offline passed"
    except Exception as exc:
        row["failure"] = str(exc)[:400]
        if not page.is_closed():
            write(folder / "shown.txt", page.locator("body").inner_text()[:2000])
            page.screenshot(path=str(folder / "failure.png"))
    finally:
        row["mockPOSTs"] = len(calls)
        ctx.close()
        write(folder / "result.json", row)
    print(folder.name, row["status"], row.get("failure",""), flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--mode", choices=["commit", "switch", "rapid", "cursor", "multi"], action="append")
    parser.add_argument("--width", choices=[390, 1440], type=int, action="append")
    args = parser.parse_args()
    app, out = args.app.resolve(), args.out.resolve()
    if not app.is_file() or out.is_relative_to(ROOT):
        parser.error("supply a built index.html and fresh output directory outside the project")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    rows = []
    report = dict(offlineOnly=True, productionApproved=False, appSha256=digest(app.read_bytes()),
                  scriptSha256=digest(Path(__file__).read_bytes()), rows=rows)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium"),
                                     args=["--no-sandbox", "--disable-background-networking"])
        try:
            report["chromium"] = browser.version
            for width in dict.fromkeys(args.width or [390, 1440]):
                for mode in dict.fromkeys(args.mode or ["commit", "switch", "rapid", "cursor", "multi"]):
                    rows.append(run(browser, app, out, mode, width))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())
