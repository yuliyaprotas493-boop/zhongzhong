"""Read one continuous seeded local paragraph through the real app settings UI.
Chromium desktop and touch emulation; no provider requests or external service.
"""
import argparse
import hashlib
import json
import mimetypes
import os
import traceback
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import expect, sync_playwright

BASE = "http://127.0.0.1:4697"
START = "回汊石桥的夜航记录从这一段开始。"
END = "最后一行，记在潮退之后。"
PARAGRAPH = START + "".join(
    f"第{i}夜，沿堤的灯没有灭。潮声绕过空屋，摆渡人摸到绳结，给没有寄出的信留了个位置。"
    for i in range(1, 118)
) + END
PROSE = "雨脚过河，岸上有人撑伞。\n\n"+PARAGRAPH+"\n\n他把未读的两封信收回衣袋，走向天亮。"
DATA = {
    "activeId": "anchor-a",
    "slots": [dict(id="anchor-a", name="验收用长段", savedAt="2026-12-15T00:00:00Z",
                   state=dict(genre="xianxia",phase="life",step=3,character={"姓名":"陆青"},
                              stats=dict(health=60,wealth=30,mood=60,wisdom=40,bond=30),
                              messages=[dict(role="assistant",content=PROSE,protocol=2,wireFraming=2)],
                              decisions=[],dash=dict(items=[],people=[]),chronicle={},
                              chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={})))]
}
# Use the character at a real visible line at the top of the reading viewport.
# The same UTF-16 offset in the unchanged original paragraph survives CSS reflow.
PROBE = r"""([start,end,at])=>{
 const feed=document.querySelector('.feed');
 const all=[...feed.querySelectorAll('p,.prose-para,.prose,.assistant-group')];
 const matches=all.filter(n=>n.textContent.includes(start)&&n.textContent.includes(end));
 const para=matches.sort((a,b)=>a.textContent.length-b.textContent.length || (a.contains(b)?1:-1))[0];
 if(!para) return {missing:'long paragraph'};
 const fr=feed.getBoundingClientRect(),pr=para.getBoundingClientRect();
 const composer=document.querySelector('.composer-wrap')?.getBoundingClientRect();
 const usableBottom=Math.min(fr.bottom,composer&&composer.top>fr.top?composer.top:fr.bottom);
 const fullyVisible=box=>box.height>0&&box.width>0&&box.top>=fr.top&&box.bottom<=usableBottom&&box.left>=fr.left&&box.right<=fr.right;
 const glyphRange=(node,at)=>{
   if(at<0||at>=node.length)return null;
   const r=document.createRange(), units=(node.data.codePointAt(at)??0)>0xffff?2:1;
   r.setStart(node,at);r.setEnd(node,at+units);
   return r;
 };
 const fullText=para.textContent;
 const startAt=fullText.indexOf(start), endAt=fullText.indexOf(end,startAt)+end.length;
 const allText=fullText.slice(startAt,endAt);
 const walker=document.createTreeWalker(para,NodeFilter.SHOW_TEXT);
 const strings=[];
 for(let n;(n=walker.nextNode());)strings.push(n);
 let offset=at;
 if(offset===null){
  for(let y=Math.round(fr.top)+24;y<Math.min(fr.bottom-60,fr.top+160) && offset===null;y+=9){
   for(let x=Math.max(fr.x,pr.x)+20;x<Math.min(fr.right,pr.right)-12;x+=27){
    const r=document.caretRangeFromPoint(x,y);
    if(!r || !para.contains(r.startContainer) || r.startContainer.nodeType!==3)continue;
    // Select only a glyph the reader can actually see, before any action.
    // The order doesn't depend on the later layout or its measured result.
    const glyph=glyphRange(r.startContainer,r.startOffset);
    if(!glyph || !fullyVisible(glyph.getBoundingClientRect()))continue;
    const prefix=document.createRange();prefix.selectNodeContents(para);prefix.setEnd(r.startContainer,r.startOffset);
    const point=prefix.toString().length-startAt;
    if(point<=0 || point>=allText.length)continue;
    offset=point;break;
   }
  }
 }
 if(offset===null)return {missing:'visible character',scrollTop:feed.scrollTop,paragraphTop:pr.top,paragraphBottom:pr.bottom};
 let remaining=offset+startAt,node;
 for(const n of strings){if(remaining<n.length){node=n;break;}remaining-=n.length;}
 if(!node)return {missing:'saved character',offset};
 const r=glyphRange(node,remaining);
 if(!r)return {missing:'saved character range',offset};
 const box=r.getBoundingClientRect(), cs=getComputedStyle(node.parentElement?.closest('p,.prose-para,.prose')??node.parentElement);
 return {offset,textLength:allText.length,character:allText[offset],context:allText.slice(offset-12,offset+13),
         top:box.top-fr.top, bottom:box.bottom-fr.top, left:box.left,
         visible:fullyVisible(box), scrollTop:feed.scrollTop,
         fontPx:parseFloat(cs.fontSize),linePx:parseFloat(cs.lineHeight),width:fr.width,
         logicalHeight:feed.clientHeight,paragraphHeight:pr.height};
}"""
def measure(page, at=None):
    data = page.evaluate(PROBE,[START,END,at])
    assert "missing" not in data,data
    return data

def layout(page, at=None):
    page.evaluate("()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))")
    return measure(page,at)

def move_to_middle(page, width, height, is_touch):
    y = page.evaluate("""([start,end])=>{
      const f=document.querySelector('.feed'),p=[...f.querySelectorAll('p,.prose-para,.prose,.assistant-group')]
         .filter(e=>e.textContent.includes(start)&&e.textContent.includes(end))
         .sort((a,b)=>a.textContent.length-b.textContent.length || (a.contains(b)?1:-1))[0];
      const a=p.getBoundingClientRect(),b=f.getBoundingClientRect(); f.scrollTop+=a.top-b.top+a.height*.44;
      return Math.round(Math.min(b.bottom-85,b.top+210));
    }""",[START,END])
    if is_touch:
        cd = page.context.new_cdp_session(page)
        x=round(width*.75)
        cd.send("Input.dispatchTouchEvent",{"type":"touchStart","touchPoints":[{"x":x,"y":y}]})
        for d in (18,42,70,95):
            page.wait_for_timeout(20)
            cd.send("Input.dispatchTouchEvent",{"type":"touchMove","touchPoints":[{"x":x,"y":y+d}]})
        cd.send("Input.dispatchTouchEvent",{"type":"touchEnd","touchPoints":[]})
        page.wait_for_timeout(450)
        cd.detach()
    else:
        page.mouse.move(round(width*.5),y)
        page.mouse.wheel(0,-100)
        page.wait_for_timeout(230)

def same_offset(before, after):
    keys=("offset","character","context","textLength")
    before_key=tuple(before[k] for k in keys)
    after_key=tuple(after[k] for k in keys)
    same_character=before_key==after_key
    return dict(before=before,after=after,deltaPx=after["top"]-before["top"],sameCharacter=same_character)

def row(browser,app,out,width,height,without_scrollend=False):
    touch=width<500
    ctx=browser.new_context(viewport={"width":width,"height":height},is_mobile=touch,has_touch=touch,
                            service_workers="block",reduced_motion="reduce")
    page=ctx.new_page();page.set_default_timeout(8000)
    unexpected=[];errors=[]
    r=dict(width=width,height=height,touchEmulation=touch,status="failed",unexpected=unexpected,pageErrors=errors)
    page.on("pageerror",lambda e:errors.append(str(e)[:300]))
    def route(req):
        p=urlsplit(req.request.url)
        if req.request.url.startswith(BASE+"/"):
            f=app if p.path=="/" else (app.parent / p.path.lstrip("/")).resolve()
            if f.is_relative_to(app.parent) and f.is_file():
                return req.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        unexpected.append(f"{req.request.method} {p.netloc}{p.path}")
        return req.abort()
    ctx.route("**/*",route)
    # Reproduce an engine that cannot deliver scrollend before a layout change.
    # Native scroll/touch/resize and the reader all run as usual. Do not mock
    # geometry or otherwise change the page's implementation.
    if without_scrollend:
        page.add_init_script("""window.addEventListener("scrollend",
            e => e.stopImmediatePropagation(), {capture:true})""")
    page.add_init_script("if (window===top && !sessionStorage.seedReader) { sessionStorage.seedReader='1';"
                         +"localStorage.setItem('wanshi.saves.v1',JSON.stringify("+json.dumps(DATA,ensure_ascii=False)+")) }")
    def activate(loc):
        (loc.tap if touch else loc.click)()
    def leave_settings():
        view=page.locator(".settings-view:visible")
        for _ in range(3):
            if not view.is_visible():break
            back=view.locator(".settings-page:not([inert]) .settings-back")
            label=back.get_attribute("aria-label")
            activate(back)
            if label in {"关闭设置","收起设置"}:break
        view.wait_for(state="hidden")
    try:
        page.goto(BASE+"/",wait_until="domcontentloaded")
        page.locator(".resume:visible,.feed:visible").first.wait_for()
        if page.locator(".resume").is_visible():activate(page.locator(".resume"))
        feed=page.locator(".feed:visible");feed.wait_for()
        expect(feed.get_by_text(END,exact=False).last).to_be_visible()
        move_to_middle(page,width,height,touch)
        before=layout(page)
        assert before["visible"] and before["paragraphHeight"]>before["logicalHeight"]*1.4 and before["offset"]>150,before
        page.screenshot(path=str(out/f"{width}-before.png"))
        activate(page.get_by_role("button",name="更多工具",exact=True))
        activate(page.locator(".pr-menu:visible").get_by_role("button",name="正文排版",exact=True))
        setting=page.locator(".settings-view:visible")
        settings=setting.locator(".settings-page:not([inert])")
        font=settings.get_by_role("slider",name="字号",exact=False)
        spacing=settings.get_by_role("slider",name="行距",exact=False)
        beforeValues=[font.input_value(),spacing.input_value()]
        for loc in (font,spacing):
            if touch:
                loc.scroll_into_view_if_needed();box=loc.bounding_box()
                page.touchscreen.tap(box["x"]+box["width"]*.94,box["y"]+box["height"]*.5)
            else:
                loc.press("End")
        afterValues=[font.input_value(),spacing.input_value()]
        assert all(int(post)>int(pre) for pre,post in zip(beforeValues,afterValues,strict=True)),(beforeValues,afterValues)
        r["controlValues"]=[beforeValues,afterValues]
        leave_settings()
        page.wait_for_timeout(240)
        after=layout(page,before["offset"])
        assert after["fontPx"]>before["fontPx"] and after["linePx"]>before["linePx"],(before,after)
        r["typography"]=same_offset(before,after)
        page.screenshot(path=str(out/f"{width}-after.png"))
        # Width is a secondary measure. Reposition to a known actual character
        # so an already-lost typography anchor cannot taint this observation.
        move_to_middle(page,width,height,touch)
        if without_scrollend and width==320:
            # End a glide in sub-tolerance increments at a real line boundary.
            # Derive it from the visible text, not a string/character fixture.
            seen=layout(page)
            boundary=round(seen["scrollTop"] + seen["top"])
            for delta in (5,1,-1,-3):
                page.evaluate("y=>document.querySelector('.feed').scrollTop=y",boundary+delta)
                page.evaluate("()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
            r["fineTail"]=dict(previousTop=seen["scrollTop"],line=boundary,offsets=[5,1,-1,-3])
        beforeWidth=layout(page)
        resized=430 if touch else 860
        page.set_viewport_size(dict(width=resized,height=height))
        page.wait_for_timeout(230)
        r["widthChange"]=same_offset(beforeWidth,layout(page,beforeWidth["offset"]))
        try:
            move_to_middle(page,resized,height,touch)
            startTheme=layout(page)
            activate(page.locator(".story-options:visible"))
            live=page.locator(".settings-view:visible .settings-page:not([inert])")
            activate(live.get_by_role("button",name="外观",exact=False))
            mist=live.get_by_role("radio",name="雾面",exact=False)
            expect(mist).to_have_attribute("aria-checked","false")
            activate(mist)
            expect(mist).to_have_attribute("aria-checked","true")
            leave_settings()
            page.wait_for_timeout(230)
            r["themeChange"]=same_offset(startTheme,layout(page,startTheme["offset"]))
        except Exception as e:
            r["themeNotVerified"]=str(e)
        assert not unexpected and not errors,(unexpected,errors)
        def passes(name):
            q=r.get(name)
            return bool(q and q["sameCharacter"] and q["before"]["visible"] and q["after"]["visible"] and abs(q["deltaPx"])<=2)
        r["failedGates"]=[name for name in ("typography","widthChange","themeChange") if not passes(name)]
        r["status"]="failed reading anchor" if r["failedGates"] else "passed (offline)"
    except Exception as e:
        r["failure"]=str(e)
        r["traceback"]=traceback.format_exc()
        page.screenshot(path=str(out/f"{width}-failure.png"))
    finally:
        ctx.close()
    return r

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--app",type=Path,required=True)
    ap.add_argument("--out",type=Path,required=True)
    ap.add_argument("--without-scrollend",action="store_true",help="withhold scrollend; retain native scrolling and all three checks")
    ap.add_argument("--surface",choices=("compact","touch","desktop"),action="append")
    ns=ap.parse_args();app=ns.app.resolve();out=ns.out.resolve()
    out.mkdir(mode=0o700,parents=True)
    rows=[]
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=os.environ["CHROMIUM_BIN"],
            args=["--no-sandbox","--disable-background-networking"])
        for surface in ns.surface or ("compact","touch","desktop"):
            w,h={"compact":(320,700),"touch":(390,844),"desktop":(1440,900)}[surface]
            x=row(b,app,out,w,h,ns.without_scrollend);rows.append(x)
            print(w,x["status"],x.get("failedGates"),x.get("controlValues"),x.get("typography",{}).get("deltaPx"),x.get("failure"),flush=True)
        report=dict(offlineOnly=True,withoutScrollend=ns.without_scrollend,scriptSha256=hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),chromium=b.version,appSha256=hashlib.sha256(app.read_bytes()).hexdigest(),rows=rows)
        (out/"report.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")
        b.close()
    return int(any(r["status"]!="passed (offline)" for r in rows))
if __name__=="__main__":
    raise SystemExit(main())
