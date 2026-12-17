"""Real Chromium regression for network choices; model responses are local fixtures.
Run from the source root: CHROMIUM_BIN=/path/to/chromium python \
tests/gae20/browser-network-actions.py --out ../network-browser-report
Requires a built dist, Python 3.10+ and Playwright. No real account or network.
"""
import argparse
import hashlib
import json
import mimetypes
import os
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

BASE, MODEL = "http://127.0.0.1:4297", "https://network-model.invalid/v1"
POST = MODEL + "/chat/completions"
ROOT = Path(__file__).resolve().parents[2]
START, FINISH = "一张观测图留在桌上。", "图纸上还有未干的墨。"
ACK = "已记录独立确认。"
PROMPT = "先看窗边那份观测记录。"
PRIVATE, STALE = "局部草记_禁止提交", "已隐藏内容_禁止提交"
FIRST, SECOND = "苔纹", "窗光"
TITLE = "观测关系"
DETAILS = {FIRST: "苔纹细节：近窗一组", SECOND: "窗光细节：背阴两组"}
ACTION = "照明以后继续记录"
CONFIRM = "登记这个方向"


def ref(key):
    return {"ref": key}


def eq(key, value):
    return {"op": "eq", "args": [ref(key), {"literal": value}]}


def text(value, when=None):
    return {"type": "Text", "props": {"text": value}, **({"when": when} if when else {})}


def control(key):
    return dict(type="Input", props=dict(name=key, label=key, placeholder=key),
                bind=dict(value=dict(state=key)))


def graph(title, key, items=(FIRST, SECOND)):
    return dict(type="FChart", props=dict(kind="network", label=title, name=title,
                data=[dict(label=name, values=[i + 1]) for i, name in enumerate(items)],
                labels=[items[0] + ">" + items[1]]),
                bind=dict(value=dict(state=key)))


def fixture():
    nodes = [
        graph(TITLE, "观测对象"),
        *(text(value, eq("观测对象", key)) for key, value in DETAILS.items()),
        dict(type="Metric", props=dict(label="当前观察"),
             bind=dict(value=dict(expression=ref("观测对象")))),
        # Neither an action key nor a shared formal input may gain chart writes.
        graph("正式动作不是观察", "行动", ("一盏灯", "一张桌")),
        graph("表单字段不是观察", "记录方式", ("记在墙", "记在纸")),
        control("记录方式"),
        {**control("临时笔记"), "when": eq("观测对象", FIRST)},
        dict(type="Column", state={"草记": ""}, children=[control("草记")]),
        dict(type="Button", props=dict(label=CONFIRM, action=dict(
            type="submitIntent", value="确认行动", set=dict(key="行动", value=ACTION))),
            when=eq("观测对象", SECOND)),
    ]
    doc = dict(schema="wanshi-composition", version=1,
               state={"观测对象": "", "行动": "", "记录方式": "", "临时笔记": ""},
               root=dict(type="Column", children=nodes))
    fence = chr(96) * 3
    return "\n".join([START, fence + "wanshi-ui", json.dumps(doc, ensure_ascii=False), fence, FINISH])


def seed(page):
    prefs = dict(activeId="fixture", items=[dict(id="fixture", name="离线验收", url=MODEL,
                 key="never-sent-outside-browser", model="offline", enabled=True)])
    state = dict(genre="xianxia", phase="life", step=1, character={"姓名": "陆青"},
                 stats=dict(health=60, wealth=30, mood=60, wisdom=40, bond=30),
                 messages=[dict(role="assistant", content="验收从一个独立存档开始。", protocol=2, wireFraming=2)],
                 decisions=[], dash=dict(items=[], people=[]), chronicle={}, chronicleTurns=0,
                 ended=False, tujian=dict(entries={}, ladders={}))
    saves = dict(activeId="one", slots=[dict(id="one", name="独立验收",
                 savedAt="2026-12-15T00:00:00Z", state=state)])
    data = {"wanshi.saves.v1": json.dumps(saves, ensure_ascii=False), "wanshi.apis.v1": json.dumps(prefs)}
    page.add_init_script('if(window===top && location.origin===' + json.dumps(BASE) +
                         '&&!sessionStorage.firstSeed){sessionStorage.firstSeed="1";'
                         'for(const [k,v] of Object.entries(' + json.dumps(data, ensure_ascii=False) +
                         '))localStorage.setItem(k,v)}')


def synthetic_stream(prose):
    parts = [dict(delta=dict(content=prose[i:i + 173]), finish_reason=None)
             for i in range(0, len(prose), 173)]
    parts.append(dict(delta={}, finish_reason="stop"))
    return "".join("data: " + json.dumps({"choices": [{"index": 0, **p}]}, ensure_ascii=False)
                   + "\n\n" for p in parts) + "data: [DONE]\n\n"


def sha(bytes_):
    return hashlib.sha256(bytes_).hexdigest()


def write(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def run(browser, app, out, width, height):
    touch = width < 500
    folder = out / str(width)
    folder.mkdir()
    context = browser.new_context(viewport=dict(width=width, height=height), is_mobile=touch,
                                  has_touch=touch, accept_downloads=False, service_workers="block")
    page = context.new_page()
    page.set_default_timeout(9000)
    seed(page)
    calls, blocked, errors = [], [], []
    row = dict(width=width, height=height, touchEmulation=touch, steps=[],
               unexpected=blocked, pageErrors=errors, status="failed")
    limit = 1
    page.on("pageerror", lambda exc: errors.append(str(exc)[:300]))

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
            if len(calls) < limit:
                calls.append(req.post_data_json)
                write(folder / f"{len(calls)}-request.json", calls[-1])
                return handler.fulfill(status=200, headers=headers, content_type="text/event-stream",
                                       body=synthetic_stream(fixture() if len(calls) == 1 else ACK))
        blocked.append(f"{req.method} {url.netloc}{url.path}")
        return handler.abort()

    context.route("**/*", route)

    def activate(target):
        (target.tap if touch else target.click)()

    def enter():
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():
            activate(page.locator(".resume"))
        page.locator(".feed:visible").first.wait_for()

    groups = page.locator(".feed:visible .assistant-group")
    group = groups.filter(has_text=START).last
    graph_ = group.locator("figure.g-fchart").filter(has_text=TITLE)
    picker = graph_.get_by_role("combobox")
    button = group.get_by_role("button", name=CONFIRM, exact=True)

    def point(name):
        return graph_.get_by_role("radio", name=name, exact=True)

    def detail(name, method):
        expect(group.get_by_text(DETAILS[name], exact=True)).to_be_visible()
        expect(group.get_by_text(DETAILS[FIRST if name == SECOND else SECOND], exact=True)).to_have_count(0)
        expect(group.locator(".g-metric-value")).to_have_text(name)
        expect(picker).to_have_value(name)
        expect(point(name)).to_have_attribute("aria-checked", "true")
        assert len(calls) == 1 and not blocked, "a local selection tried to send a message"
        row["steps"].append({"method": method, "observed": name})

    try:
        page.goto(BASE + "/", wait_until="domcontentloaded")
        enter()
        page.locator(".composer textarea").fill(PROMPT)
        activate(page.locator(".send-btn"))
        expect(group.get_by_text(FINISH, exact=True)).to_be_visible(timeout=12000)
        expect(page.locator(".stop-btn:visible,.send-btn[aria-busy=true]")).to_have_count(0, timeout=10000)
        expect(picker).to_have_value("")
        expect(button).to_have_count(0)
        assert len(calls) == 1 and not blocked
        for bad in ("正式动作不是观察", "表单字段不是观察"):
            static = group.locator("figure.g-fchart").filter(has_text=bad)
            expect(static).to_be_visible()
            expect(static.locator(".g-fchart-node")).to_have_count(2)
            expect(static.get_by_role("radio")).to_have_count(0)
            unauthorized_select = static.get_by_role("combobox")
            if unauthorized_select.count():
                expect(unauthorized_select).to_be_disabled()
            row["steps"].append({"readonly": bad, "selectorVisible": bool(unauthorized_select.count())})
            activate(static.locator(".g-fchart-node").first)
            assert len(calls) == 1 and not blocked
        expect(picker).to_have_value("")

        activate(point(FIRST))
        detail(FIRST, "touch" if touch else "pointer")
        expect(button).to_have_count(0)
        hidden = group.get_by_placeholder("临时笔记")
        hidden.fill(STALE)
        expect(hidden).to_have_value(STALE)
        point(FIRST).press("ArrowRight")
        detail(SECOND, "keyboard")
        expect(point(SECOND)).to_be_focused()
        expect(button).to_be_visible()
        picker.select_option(FIRST)
        detail(FIRST, "native HTML select change")
        expect(button).to_have_count(0)
        picker.select_option(SECOND)
        detail(SECOND, "native HTML select change")
        if touch:
            width_ = picker.bounding_box()["height"]
            assert width_ >= 44, f"native touch target {width_} px"
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), "page spills horizontally"

        graph_.scroll_into_view_if_needed()
        page.screenshot(path=str(folder / "graph-selected.png"))
        expect(hidden).to_have_count(0)
        group.get_by_placeholder("记录方式").fill("写在纸上")
        group.get_by_placeholder("草记").fill(PRIVATE)
        button.scroll_into_view_if_needed()
        page.screenshot(path=str(folder / "selected.png"))
        limit = 2
        box = button.bounding_box()
        assert box, "confirmation has no painted box"
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        assert button.evaluate("(el, [x,y]) => el.contains(document.elementFromPoint(x,y))", [x,y])
        if touch:
            for _ in range(2):
                page.touchscreen.tap(x, y)
        else:
            page.mouse.dblclick(x, y, delay=28)
        reply = groups.last.get_by_text(ACK, exact=True)
        reply.wait_for(state="visible", timeout=12000)
        reply.scroll_into_view_if_needed()
        expect(page.locator(".stop-btn:visible,.send-btn[aria-busy=true]")).to_have_count(0, timeout=10000)
        assert len(calls) == 2 and not blocked
        fields = json.loads(calls[1]["messages"][-1]["content"])["玩家输入"].splitlines()
        assert fields[0] == ACTION and fields[1:] == ["记录方式：写在纸上"], fields
        for packet in calls:
            messages = packet["messages"]
            assert all(set(message) == {"role", "content"} for message in messages)
            payload = json.dumps(packet, ensure_ascii=False)
            assert PRIVATE not in payload and STALE not in payload
        assert all(value not in "\n".join(fields) for value in (FIRST, SECOND, "观测对象", "草记"))
        originals = [m["content"] for m in calls[1]["messages"] if m["role"] == "assistant" and m["content"].startswith(START)]
        assert len(originals) == 1, "missing original assistant graph"
        published = json.loads(next(line for line in originals[0].splitlines() if line.startswith("{\"schema\"")))
        assert published["state"] == {"观测对象": "", "行动": "", "记录方式": "", "临时笔记": ""}, "local draft leaked into authored history"
        row["authoredHistoryUnchanged"] = True
        row["confirmed"] = fields
        page.reload(wait_until="domcontentloaded")
        enter()
        reply.wait_for(state="visible")
        expect(point(FIRST)).to_have_count(0)
        if picker.count():
            expect(picker).to_be_disabled()
        # App freezes committed history with a real inert ancestor. Its
        # descendants need not have individual disabled attributes.
        expect(group.locator(".composition-marker")).to_have_text("已提交")
        expect(group.locator(".g-metric-value")).to_have_text(SECOND)
        old_button = group.locator("button[data-submit]").filter(has_text=CONFIRM)
        read_only = old_button.evaluate("""el => {
          const frozen = Boolean(el.closest('[inert]')) || el.disabled;
          el.focus();
          return {frozen, focusable:document.activeElement === el};
        }""")
        assert read_only == {"frozen": True, "focusable": False}, read_only
        for old in (graph_.locator(".g-fchart-node").first, old_button):
            old.scroll_into_view_if_needed()
            box = old.bounding_box()
            assert box
            x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
            if touch:
                page.touchscreen.tap(x,y)
            else:
                page.mouse.click(x,y)
        expect(group.locator(".g-metric-value")).to_have_text(SECOND)
        page.wait_for_timeout(220)
        assert len(calls) == 2 and not blocked, "historical chart tried to submit or restore a request"
        row["persisted"] = True
        assert not errors, errors
        row["status"] = "passed (offline)"
    except Exception as exc:
        row["failure"] = str(exc)
        if not page.is_closed():
            page.screenshot(path=str(folder / "failure.png"))
        row["rendered"] = (group.all_text_contents() or page.locator("body").all_text_contents())[-1][:2200]
    finally:
        row["interceptedPOSTs"] = len(calls)
        context.close()
        write(folder / "result.json", row)
    print(width, row["status"], row.get("failure", ""), flush=True)
    return row


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--app", default=ROOT / "dist/index.html", type=Path)
    ap.add_argument("--out", required=True, type=Path)
    args = ap.parse_args()
    app, out = args.app.resolve(), args.out.resolve()
    if not app.is_file() or out.is_relative_to(ROOT):
        ap.error("supply a built webpage and new output directory outside source")
    out.mkdir(parents=True, mode=0o700)
    rows = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=os.environ.get("CHROMIUM_BIN", "/usr/bin/chromium"),
                                     args=["--no-sandbox", "--disable-background-networking"])
        for width, height in [(1440, 900), (390, 844)]:
            rows.append(run(browser, app, out, width, height))
        report = dict(offlineOnly=True, productionApproved=False, chromium=browser.version, rows=rows,
                      buildSha256=sha(app.read_bytes()), suiteSha256=sha(Path(__file__).read_bytes()))
        write(out / "report.json", report)
        browser.close()
    return int(any(r["status"] != "passed (offline)" for r in rows))


if __name__ == "__main__":
    raise SystemExit(main())

