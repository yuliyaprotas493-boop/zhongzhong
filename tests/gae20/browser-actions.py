"""Offline browser regression. No provider URL, secrets, real generations or gate approval.
Requires a current web build, Python 3.10+, Playwright and CHROMIUM_BIN.
From the project root: python tests/gae20/browser-actions.py --out ../action-check
"""
import argparse
import hashlib
import json
import mimetypes
import os
import runpy
import time
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
FIRST = runpy.run_path(str(ROOT / "tests/gae20/browser-first.py"))
CASES = FIRST["CASES"]
BASE = "http://127.0.0.1:4192"
MODEL = "https://model.invalid/v1"
POST = MODEL + "/chat/completions"
ACK = "已记录选择。"
PRIVATE = "不应转换为玩家输入"
MAIL = ("blind", "pick", "hidden")
PLANS = ("plan", "wide")
INTERACTIVE = PLANS + MAIL
ALL = (*CASES, "wide", *MAIL, "malformed")


def check(ok, reason):
    if not ok:
        raise AssertionError(reason)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def write(path, data):
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, indent=2)
    path.write_text(text, encoding="utf-8")
    path.chmod(0o600)


def form_field(key, **options):
    return dict(type="Input", props=dict(name=key, label=key, placeholder=key),
                bind=dict(value=dict(state=key)), **options)


def intent(label, value, key, extra):
    return dict(type="Button", props=dict(label=label, action=dict(
        type="submitIntent", value=value, set=dict(key=key, value=extra))))


def fixtures(case):
    # These fixtures exist only in this test. Four creative cases test the request
    # path only; no model, artistic claims, or predetermined UI for those prompts.
    if case not in INTERACTIVE and case != "malformed":
        return "request only", "纸页安静地留在这里。"
    if case in ("plan", "malformed"):
        return ("reconstructed" if case == "plan" else "malformed"), FIRST["fixture"](case)
    private = form_field("禁用")
    private["props"]["disabled"] = True
    controls = [
        form_field("未显", when={"literal": False}), private,
        dict(type="Column", state={"院内值": ""}, children=[form_field("院内值")]),
    ]
    if case == "wide":
        path = ROOT / "tests/gae14/report-case2-syntax-reconstructed.json"
        doc = json.loads(path.read_text(encoding="utf-8"))
        doc["state"].update({"尾部输入": "", "附加选择": "", "藏页": "背页旧签", "未显": "", "禁用": ""})
        kids = doc["root"]["children"]
        kids[-1:-1] = [form_field("尾部输入"), *controls]
        kids[-1]["props"]["action"]["set"] = {"key": "附加选择", "value": "确认传递的参数"}
        kids.append(intent("另一个按钮", "另一条路", "附加选择", "第2种参数"))
        start, end = "他摊开账纸。", "账纸仍在桌上。"
    else:
        # Unrelated keys, prompt, grouping, names, action vocabulary and button order.
        state = {"款识": "", "藏页": "背页旧签", "备用": "保密", "旧印": "", "留白": "", "调门": "",
                 "旧版": "", "锁记": "", "姓名录": "", "未显": "", "禁用": "", "归档栏": ""}
        if case == "hidden":
            # Fewer than nine slots: type a value, then make its control disappear.
            state = {"款识": "", "姓名录": "", "院内值": "", "归档栏": ""}
            controls = [form_field("院内值", when={"op": "eq", "args": [{"ref": "行动"}, {"literal": ""}]})]
        controls.insert(0, dict(type="Grid", props=dict(columns=2),
                                children=[form_field("款识"), form_field("姓名录")]))
        if case in ("pick", "hidden"):
            state["行动"] = ""
            controls += [
                dict(type="Button", props=dict(label="挑一封", action=dict(
                    type="updateLocalState", key="行动", value="沿岬角捎往南屿"))),
                intent("落下邮戳", "确认行动", "归档栏", "手写封"),
            ]
        else:
            controls += [intent("留在纸上", "寄存一枝鸢尾", "归档栏", "近岸"),
                         intent("送往山间", "借候鸟之路送信", "归档栏", "远岭")]
        doc = dict(schema="wanshi-composition", version=1, state=state,
                   root=dict(type="Column", children=controls))
        start, end = "一张没写日期的薄笺。", "落款处尚有余白。"
    return "synthetic", start + "\n```wanshi-ui\n" + json.dumps(doc, ensure_ascii=False) + "\n```\n" + end


def seed(page):
    pref = dict(activeId="fixture", items=[dict(id="fixture", name="验收", url=MODEL,
                key="offline-fixture-only", model="offline", enabled=True)])
    state = dict(genre="xianxia", phase="life", step=1, character={"姓名": "陆青"},
                 stats=dict(health=60, wealth=30, mood=60, wisdom=40, bond=30),
                 messages=[dict(role="assistant", content="陆青尚未作出本轮行动。", protocol=2, wireFraming=2)],
                 decisions=[], dash=dict(items=[], people=[]), chronicle={}, chronicleTurns=0,
                 ended=False, tujian=dict(entries={}, ladders={}))
    saves = dict(activeId="one", slots=[dict(id="one", name="独立验收",
                 savedAt="2026-12-15T00:00:00Z", state=state)])
    data = {"wanshi.saves.v1": json.dumps(saves, ensure_ascii=False),
            "wanshi.apis.v1": json.dumps(pref)}
    page.add_init_script('if(window===top && location.origin===' + json.dumps(BASE) +
                         '&&!sessionStorage.firstSeed){sessionStorage.firstSeed="1";'
                         'for(const [k,v] of Object.entries(' + json.dumps(data, ensure_ascii=False) +
                         '))localStorage.setItem(k,v)}')


def stream(text):
    frames = [{"choices": [{"index": 0, "delta": {"content": text[i:i + 173]}, "finish_reason": None}]}
              for i in range(0, len(text), 173)]
    frames.append({"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]})
    return "".join("data: " + json.dumps(x, ensure_ascii=False) + "\n\n" for x in frames) + "data: [DONE]\n\n"


def run(browser, app, directory, case, width, height):
    folder = directory / f"{case}-{width}"
    folder.mkdir(mode=0o700)
    prompt = "我想给远处的人捎一封信。引我做一次决定。" if case in MAIL else CASES.get(case, CASES["plan"])
    kind, first = fixtures(case)
    touch = width < 500
    context = browser.new_context(viewport=dict(width=width, height=height), is_mobile=touch,
                                  has_touch=touch, service_workers="block", accept_downloads=False)
    page = context.new_page()
    page.set_default_timeout(9000)
    seed(page)
    calls, errors, blocked, finished = [], [], [], set()
    row = dict(case=case, width=width, fixture=kind, inputSHA256=digest(prompt.encode()),
               blocked=blocked, errors=errors, status="failed")
    allowed = 1
    page.on("pageerror", lambda exc: errors.append(str(exc)[:300]))
    page.on("requestfinished", lambda req: finished.add(req))
    def failed(req):
        # Chromium sometimes reports ERR_ABORTED when the SSE reader stops at
        # [DONE]. Retain the signal; require a 200 response and final rendered content.
        finished.add(req)
        if req.url != POST:
            return
        response = req.response()
        reason = req.failure or ""
        row.setdefault("readerEnd", []).append(reason)
        if not response or response.status != 200 or reason != "net::ERR_ABORTED":
            errors.append("failed mock POST: " + reason)

    page.on("requestfailed", failed)

    def route(rt):
        req = rt.request
        url = urlsplit(req.url)
        if req.url.startswith(BASE + "/"):
            path = app if url.path == "/" else (app.parent / url.path.lstrip("/")).resolve()
            if path.is_relative_to(app.parent) and path.is_file():
                return rt.fulfill(path=str(path), content_type=mimetypes.guess_type(path.name)[0] or "application/octet-stream")
        if req.url == POST and req.method in ("OPTIONS", "POST"):
            headers = {"access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS",
                       "access-control-allow-headers": "*"}
            if req.method == "OPTIONS":
                return rt.fulfill(status=204, headers=headers)
            if len(calls) >= allowed:
                blocked.append("extra POST")
                return rt.abort()
            calls.append(req)
            write(folder / f"{len(calls)}-request.json", req.post_data)
            # Retain the exact authored mock wire bytes, not CDP's evictable response buffer.
            wire = stream(first if len(calls) == 1 else ACK)
            write(folder / f"{len(calls)}-synthetic-sse.txt", wire)
            return rt.fulfill(status=200, headers=headers, content_type="text/event-stream", body=wire)
        blocked.append(req.method + " " + str(url.hostname) + url.path[:120])
        return rt.abort()

    context.route("**/*", route)

    def tap(locator):
        (locator.tap if touch else locator.click)()

    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():
            tap(page.locator(".resume"))
        page.locator(".feed:visible").first.wait_for()

    def settled(count):
        end = time.monotonic() + 10
        idle_since = None
        while time.monotonic() < end:
            ready = len(calls) == count and all(req in finished for req in calls)
            ready = ready and not page.locator(".stop-btn:visible,.send-btn[aria-busy=true]").count()
            ready = ready and page.locator(".send-btn:visible").count()
            idle_since = (idle_since or time.monotonic()) if ready else None
            if idle_since and time.monotonic() - idle_since > .5:
                return
            page.wait_for_timeout(75)
        raise TimeoutError("round did not settle")

    def read_ack():
        # Offscreen content-visibility:auto nodes have textContent but may not be
        # painted. Scroll to the reply, then assert its drawn text after layout.
        ack = page.locator(".feed:visible .assistant-group").last.get_by_text(ACK, exact=False).first
        ack.wait_for()
        ack.scroll_into_view_if_needed()
        page.wait_for_function("([e, t]) => e.innerText.includes(t)", arg=[ack.element_handle(), ACK])
        check(ACK in ack.inner_text(), "reply missing after scroll")

    def metrics(group):
        return group.locator(".g-metric-value").all_inner_texts()

    try:
        write(folder / "player.txt", prompt)
        page.goto(BASE + "/", wait_until="domcontentloaded")
        enter()
        page.locator(".composer textarea").fill(prompt)
        tap(page.locator(".send-btn"))
        settled(1)
        group = page.locator(".feed:visible .assistant-group").last
        group.wait_for()
        visible = group.inner_text()
        write(folder / "visible.txt", visible)
        req = calls[0].post_data_json
        messages = req["messages"]
        row["playerCopies"] = {role: sum(m["content"].count(prompt) for m in messages if m["role"] == role)
                               for role in sorted({m["role"] for m in messages})}
        check(req.get("stream") and messages[-1]["role"] == "user" and prompt in messages[-1]["content"]
              and sum(row["playerCopies"].values()) == 1, "player text missing or duplicated")
        check(not any(s in visible for s in ("wanshi-composition", "wanshi-ui", '"schema"', '"state"', '"props"')),
              "protocol leaked to reader")
        check(first.splitlines()[-1] in visible, "prose after fixture missing")
        page.screenshot(path=str(folder / "screen.png"))
        if case in INTERACTIVE:
            if case in PLANS:
                sliders = group.locator("input[type=range]")
                for i in (0, 5):
                    s = sliders.nth(i)
                    s.press("Home")
                    s.press("PageUp")
                    s.press("PageUp")
                field = group.locator("input[type=number]").first
                field.fill("119")
                field.blur()
                if case == "wide":
                    group.get_by_placeholder("尾部输入").fill("必须带上")
                    group.get_by_placeholder("院内值").fill(PRIVATE)
                row["calculated"] = metrics(group)
                if case == "plan":
                    # Keyboard navigation must not place an active field behind floating controls.
                    sliders.first.evaluate("s=>s.scrollIntoView({block:'center',behavior:'instant'})")
                    sliders.first.focus()
                    row["tabHits"] = []
                    for step in range(8):
                        if step:
                            page.keyboard.press("Tab")
                        page.wait_for_timeout(260)
                        hit = group.evaluate("""group => {
                            const f = document.activeElement, r = f.getBoundingClientRect();
                            const h = document.elementFromPoint(r.x + r.width/2, r.y + r.height/2);
                            return {type:f.type, name:f.name || f.innerText.slice(0,16),
                                    hit:group.contains(f) && f.contains(h), target:h?.closest('button')?.className || h?.tagName};
                        }""")
                        row["tabHits"].append(hit)
                    check(all(h["hit"] for h in row["tabHits"]), "keyboard target covered by another control")
                    check([h["type"] for h in row["tabHits"]] == ["range"]*6+["number","button"], "focus skipped a field")
                    feed = page.locator(".feed:visible").first
                    feed.evaluate("f=>f.scrollTo({top:0,behavior:'instant'})")
                    page.wait_for_timeout(280)
                    gap = "f=>f.scrollHeight-f.clientHeight-f.scrollTop"
                    row["jumpBefore"] = feed.evaluate(gap)
                    check(row["jumpBefore"] > 60, "fixture does not exercise scrolling")
                    page.evaluate("document.activeElement.blur()")
                    jump = page.get_by_role("button", name="回到底部", exact=True)
                    jump.wait_for()
                    tap(jump)
                    page.wait_for_function("f=>Math.abs(f.scrollHeight-f.clientHeight-f.scrollTop)<2",
                                           arg=feed.element_handle(), timeout=1800)
                    row["jumpAfter"] = feed.evaluate(gap)
                    jump.wait_for(state="hidden")
                check(row["calculated"][:3] == ["12", "144", "432"], "incorrect totals")
                alternate = case == "wide" and not touch
                button = "另一个按钮" if alternate else "采用这一版三年规划"
                action = "另一条路" if alternate else "采用当前三年规划"
                fields = ["修炼：12", "谋生：0", "交友：0", "技艺：0", "探索：0", "月灵石：4", "起始灵石：119"]
                if case == "wide":
                    fields += ["尾部输入：必须带上", "附加选择：" + ("第2种参数" if alternate else "确认传递的参数")]
            else:
                if not touch:
                    page.reload(wait_until="domcontentloaded")
                    enter()
                group.get_by_placeholder("款识").fill("渡口来信")
                group.get_by_placeholder("姓名录").fill("叶唱")
                group.get_by_placeholder("院内值").fill(PRIVATE)
                if case in ("pick", "hidden"):
                    tap(group.get_by_role("button", name="挑一封"))
                    if case == "hidden":
                        group.get_by_placeholder("院内值").wait_for(state="hidden")
                    button, action, archive = "落下邮戳", "沿岬角捎往南屿", "手写封"
                elif touch:
                    button, action, archive = "留在纸上", "寄存一枝鸢尾", "近岸"
                else:
                    button, action, archive = "送往山间", "借候鸟之路送信", "远岭"
                fields = ["款识：渡口来信", "姓名录：叶唱", "归档栏：" + archive]
            submit = group.get_by_role("button", name=button)
            row["submitPaint"] = submit.evaluate("""e => {
                const s = getComputedStyle(e);
                return [s.color, s.backgroundColor];
            }""")
            page.screenshot(path=str(folder / "changed.png"))
            check(row["submitPaint"][0] != row["submitPaint"][1], "submit text and background are identical")
            check(len(calls) == 1 and not blocked, "editing or choosing sent a request")
            if case == "plan" and not touch:
                page.mouse.move(8, 8)
                page.wait_for_timeout(460)
                box = submit.bounding_box()
                center = (box["x"]+box["width"]/2, box["y"]+box["height"]/2)
                def hover_hit():
                    return submit.evaluate("""el=>{
                        const r=el.getBoundingClientRect(), hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                        const m=document.querySelector('.message-tools');
                        return {hit:el.contains(hit), target:hit?.closest('button')?.getAttribute('aria-label'),
                                tools:m?.className, box:[r.x,r.y,r.width,r.height]};
                    }""")
                row["hoverBefore"]=hover_hit()
                page.mouse.move(*center)
                page.wait_for_timeout(380)
                row["hoverAfter"]=hover_hit()
                page.mouse.move(8,8)
                page.wait_for_timeout(500)
                page.mouse.move(center[0]-300,center[1]-100)
                page.wait_for_timeout(280)
                page.mouse.move(*center,steps=8)
                page.wait_for_timeout(380)
                row["hoverAcross"]=hover_hit()
                check(row["hoverAfter"]["hit"] and row["hoverAcross"]["hit"], "hover menu covered the intended action")
            if case == "plan":
                prose = group.locator(".prose").last
                prose.scroll_into_view_if_needed()
                if touch:
                    point = prose.bounding_box()
                    cdp = context.new_cdp_session(page)
                    cdp.send("Input.dispatchTouchEvent", {"type":"touchStart", "touchPoints":[{
                        "x":point["x"]+point["width"]/2, "y":point["y"]+point["height"]/2}]})
                    page.wait_for_timeout(520)
                    cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd", "touchPoints":[]})
                    cdp.detach()
                else:
                    prose.click(button="right")
                menu = page.locator(".message-tools.open")
                copy = menu.get_by_role("button", name="复制全文", exact=True)
                copy.wait_for(timeout=1500)
                row["manualMenu"] = "touch" if touch else "right-click"
                copy.press("Escape")
                menu.wait_for(state="hidden")
                page.wait_for_timeout(200)
                check(len(calls)==1 and not blocked, "menu or navigation produced a request")
            allowed = 2
            tap(submit)
            settled(2)
            read_ack()
            row["decision"] = json.loads(calls[1].post_data_json["messages"][-1]["content"])["玩家输入"]
            lines = row["decision"].splitlines()
            check(lines[0] == action and sorted(lines[1:]) == sorted(fields), "wrong action or unauthorized fields")
            page.reload(wait_until="domcontentloaded")
            enter()
            read_ack()
            old = page.locator(".feed:visible .assistant-group").filter(has_text=first.splitlines()[0]).first
            old.wait_for()
            if case in PLANS:
                row["restored"] = old.locator("input[type=range]").evaluate_all("xs => xs.map(x => x.value)")
                check(row["restored"] == ["12", "0", "0", "0", "0", "4"] and
                      old.locator("input[type=number]").first.input_value() == "119", "restored values differ")
            else:
                check(old.get_by_placeholder("款识").input_value() == "渡口来信" and
                      old.get_by_placeholder("姓名录").input_value() == "叶唱", "restored text differs")
            page.screenshot(path=str(folder / "restored.png"))
        # The final user text alone is not the entire request. The save's prior
        # assistant messages must not smuggle local receipts or private input
        # through another field. These fixtures have no provider tool messages.
        row["wireAudit"] = []
        for i, call in enumerate(calls, 1):
            packet = call.post_data_json
            extras = sorted({k for m in packet["messages"] for k in m if k not in ("role", "content")})
            private = PRIVATE in json.dumps(packet, ensure_ascii=False)
            row["wireAudit"].append(dict(request=i, extraMessageKeys=extras, privateValue=private))
        check(not any(r["privateValue"] for r in row["wireAudit"]), "private input in outbound packet")
        check(not any(r["extraMessageKeys"] for r in row["wireAudit"]), "local metadata in outbound history")
        check(not errors and not blocked, "unexpected request or browser error")
        row["status"] = "offline passed"
    except Exception as exc:
        row["failure"] = str(exc)[:500]
        if not page.is_closed():
            page.screenshot(path=str(folder / "failure.png"))
    finally:
        row["mockPOSTs"] = len(calls)
        context.close()
        write(folder / "result.json", row)
    print(folder.name, row["status"], row.get("failure", ""), flush=True)
    return row


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path)
    parser.add_argument("--app", type=Path, default=ROOT / "dist/index.html")
    parser.add_argument("--case", choices=ALL, action="append")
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
            for width, height in [(1440, 900), (390, 844)]:
                for case in dict.fromkeys(args.case or ALL):
                    rows.append(run(browser, app, out, case, width, height))
                    write(out / "report.json", report)
        finally:
            browser.close()
    return int(any(row["status"] != "offline passed" for row in rows))


if __name__ == "__main__":
    raise SystemExit(main())
