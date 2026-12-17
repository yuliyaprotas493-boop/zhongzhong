"""Actual production Scene in Chromium; local SSE and desktop/touch emulation only."""
import argparse
import json
import mimetypes
import os
import runpy
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SUPPORT = runpy.run_path(str(ROOT / "tests/gae20/browser-network-actions.py"))
BASE, POST = SUPPORT["BASE"], SUPPORT["POST"]
HEAD, TAIL = "打开一张未定论的曲线。", "这一页到此结束。"
DURATION, STEP = 8.05, 0.75
FENCE = chr(96) * 3
SPEC = {"schema": "wanshi-composition", "version": 1, "root": {
    "type": "Scene", "props": {
        "label": "曲线演示（假设）",
        "objects": ["path,M 10 70|Q 50 70 90 20,none,s=p1",
                    "circle,add(10;mul(80;$scene_progress)),sub(70;mul(50;$scene_progress;$scene_progress)),3,p2"],
        "tracks": ["step=.75", "duration=8.05", "clock=on", "mode=hypothesis", "cue=0.75|出现首个标记"],
        "readouts": ["时间|$scene_time|秒", "进度|mul(100;$scene_progress)|%", "模型量|mul($scene_progress;$scene_progress)"],
    },
}}
LONG = "\n\n".join(f"第{i}段。未录入的场外记事不会成为这张图的已知量。" * 4 for i in range(20))
REPLY = "\n".join([HEAD, FENCE + "wanshi-ui", json.dumps(SPEC, ensure_ascii=False), FENCE, "", LONG, "", TAIL])


def run(browser, app, out, width, height):
    mobile = width < 500
    ctx = browser.new_context(viewport={"width": width, "height": height}, is_mobile=mobile, has_touch=mobile,
                              service_workers="block", reduced_motion="no-preference")
    page = ctx.new_page()
    page.set_default_timeout(8500)
    calls, leaks, errors = [], [], []
    row = {"viewport": [width, height], "touchEmulation": mobile, "steps": [], "status": "failed",
           "unexpected": leaks, "pageErrors": errors}
    SUPPORT["seed"](page)
    page.add_init_script("""(()=> {
      let hidden=false; Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
      window.sceneTestHidden=x=>{hidden=x;document.dispatchEvent(new Event('visibilitychange'))};
    })()""")
    page.on("pageerror", lambda e: errors.append(str(e)[:300]))

    def route(handler):
        req = handler.request
        url = urlsplit(req.url)
        if req.url.startswith(BASE + "/"):
            path = app if url.path == "/" else (app.parent / url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return handler.fulfill(path=str(path),
                                       content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url == POST and req.method in ("OPTIONS", "POST"):
            headers = {"access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS",
                       "access-control-allow-headers": "*"}
            if req.method == "OPTIONS":
                return handler.fulfill(status=204, headers=headers)
            if not calls:
                calls.append(req.post_data_json)
                return handler.fulfill(status=200, headers=headers, content_type="text/event-stream",
                                       body=SUPPORT["synthetic_stream"](REPLY))
        leaks.append(req.url)
        return handler.abort()

    ctx.route("**/*", route)
    feed = page.locator(".feed:visible").first
    wrap = feed.locator(".g-scene-wrap").last
    scrub = wrap.locator(".g-scene-scrub")
    play = wrap.get_by_role("button", name="播放", exact=True)
    pause = wrap.get_by_role("button", name="暂停", exact=True)
    next_ = wrap.get_by_role("button", name="下一步", exact=True)
    prev = wrap.get_by_role("button", name="上一步", exact=True)
    reset = wrap.get_by_role("button", name="复原", exact=True)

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

    def activate(target):
        if mobile and target is reset:
            ready_for_pointer(reset)
        (target.tap if mobile else target.click)()

    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():
            activate(page.locator(".resume"))
        feed.wait_for()

    def frame(value=None):
        data = wrap.evaluate("""w=>{const f=w.querySelector('figure'), c=f.querySelector('svg circle');
         return {t:Number(w.querySelector('input.g-scene-scrub').value),published:Number(f.dataset.time),
            x:Number(c.getAttribute('cx')),y:Number(c.getAttribute('cy')),
            numbers:[...f.querySelectorAll('dd')].map(n=>parseFloat(n.textContent))};}""")
        t = data["t"]
        if value is not None:
            assert abs(t - value) < .000001, data
        p = t / DURATION
        assert abs(data["published"] - t) <= .006, data
        assert abs(data["x"] - (10 + 80 * p)) <= .006 and abs(data["y"] - (70 - 50 * p * p)) <= .006, data
        assert all(abs(a - b) <= .006 for a, b in zip(data["numbers"], [t, p*100, p*p], strict=True)), data
        return t

    def begin():
        start = frame()
        play.scroll_into_view_if_needed()
        activate(play)
        expect(pause).to_be_visible()
        page.wait_for_function("([el,at]) => Number(el.value)>at", arg=[scrub.element_handle(), start])
        return start

    def quiet(kind):
        expect(wrap.locator(".g-scene-play")).to_have_text("播放")
        stop = frame()
        page.wait_for_timeout(190)
        frame(stop)
        row["steps"].append({"paused": kind, "position": stop})

    try:
        page.goto(BASE + "/", wait_until="domcontentloaded")
        enter()
        page.locator(".composer textarea").fill("让我看看这个关系的演示。")
        activate(page.locator(".send-btn"))
        expect(feed.get_by_text(TAIL, exact=True)).to_be_visible(timeout=12000)
        expect(page.locator(".stop-btn:visible,.send-btn[aria-busy=true]")).to_have_count(0, timeout=10000)
        expect(prev).to_be_disabled()
        frame(0)
        activate(next_)
        frame(STEP)
        expect(wrap.locator('.g-scene-cue[data-current="true"]')).to_have_text("出现首个标记")
        scrub.press("ArrowRight")
        frame(2 * STEP)
        scrub.press("End")
        frame(DURATION)
        expect(next_).to_be_disabled()
        activate(prev)
        frame(DURATION - STEP)
        activate(reset)
        frame(0)
        # Use a trusted track tap/click, not a scripted value assignment.
        ready_for_pointer(scrub)
        if mobile:
            box = scrub.bounding_box()
            page.touchscreen.tap(box["x"] + .53 * box["width"], box["y"] + box["height"] / 2)
        else:
            scrub.click(position={"x": scrub.bounding_box()["width"] * .53, "y": scrub.bounding_box()["height"] / 2})
        assert 2.5 < frame() < 6, "native time track did not scrub"
        activate(reset)
        frame(0)
        row["steps"].append({"step": STEP, "end": DURATION, "nativeKeyboardAndPointer": True})
        parent_scroll = not page.evaluate("document.documentElement.scrollWidth > innerWidth")
        assert parent_scroll
        begin()
        pause.press("Enter")
        quiet("user keyboard (native button)")
        begin()
        feed.evaluate("f=>f.scrollTop=f.scrollHeight")
        quiet("out of viewport")
        begin()
        wrap.evaluate("e=>e.style.visibility='hidden'")
        quiet("hidden while still attached")
        wrap.evaluate("e=>e.style.removeProperty('visibility')")
        begin()
        page.evaluate("sceneTestHidden(true)")
        quiet("visibilitychange")
        page.evaluate("sceneTestHidden(false)")
        quiet("visible again, no auto-resume")
        before = begin()
        assert frame() < before + .5, "hidden interval was included in the timeline"
        page.evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide',{persisted:true}))")
        quiet("pagehide")
        begin()
        page.emulate_media(reduced_motion="reduce")
        quiet("system reduced motion while playing")
        before = frame()
        activate(next_)
        frame(min(before + STEP, DURATION))
        activate(reset)
        frame(0)
        begin()
        activate(pause)
        quiet("explicit play/pause even under reduced motion")
        page.emulate_media(reduced_motion="no-preference")
        quiet("no preference again, no auto-resume")
        # Switching away unmounts or hides the actual narrative surface.
        begin()
        reader = page.get_by_role("button", name="正文", exact=True).last
        activate(reader)
        expect(feed).to_have_count(0)
        story = page.get_by_role("button", name="叙事", exact=True).last
        activate(story)
        quiet("return from reader")
        begin()
        page.reload(wait_until="domcontentloaded")
        enter()
        expect(wrap.get_by_text("曲线演示（假设）", exact=True)).to_be_visible()
        frame(0)
        quiet("fresh local clock after reload")
        assert len(calls) == 1 and not errors and not leaks
        row["status"] = "passed (offline)"
        wrap.scroll_into_view_if_needed()
        page.screenshot(path=str(out / f"scene-{width}.png"))
    except Exception as e:
        row["failure"] = str(e)
        if not page.is_closed():
            page.screenshot(path=str(out / f"failure-{width}.png"))
    finally:
        row["interceptedPOSTs"] = len(calls)
        ctx.close()
    print(width, row["status"], row.get("failure", ""), flush=True)
    return row


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--app", default=ROOT / "dist/index.html", type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args()
    app, out = args.app.resolve(), args.out.resolve()
    if not app.is_file() or out.is_relative_to(ROOT):
        ap.error("supply a built webpage and fresh output directory outside source")
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    rows = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium"),
                                     args=["--no-sandbox", "--disable-background-networking"])
        for width, height in [(1440, 900), (390, 844)]:
            rows.append(run(browser, app, out, width, height))
        report = dict(offlineOnly=True, productionApproved=False, chromium=browser.version, rows=rows,
                      buildSha256=SUPPORT["sha"](app.read_bytes()), suiteSha256=SUPPORT["sha"](Path(__file__).read_bytes()))
        SUPPORT["write"](out / "report.json", report)
        browser.close()
    return int(any(r["status"] != "passed (offline)" for r in rows))


if __name__ == "__main__":
    raise SystemExit(main())

