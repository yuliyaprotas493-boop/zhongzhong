#!/usr/bin/env python3
"""Offline Chromium: same text via SSE or buffered Chat Completions, no native tools or external access."""
import argparse, hashlib, json, mimetypes, re
from pathlib import Path
from urllib.parse import urlsplit, unquote
from playwright.sync_api import sync_playwright

SITE="https://m18-response-qa.invalid/isolated/"
MODEL="https://model-fixture.invalid/v1/chat/completions"
PROFILE={"activeId":"local-only","items":[{"id":"local-only","name":"仅回环夹具","url":"https://model-fixture.invalid/v1","key":"fake-placeholder-qa-only","model":"synthetic-minimum","enabled":True,"models":[{"id":"synthetic-minimum","enabled":True,"toolUse":False}]}]}
AUTHOR="夹具苏行舟"
PROSE="梅枝贴着纸窗，风过时只响了一下。守夜人把桌上的茶向我推近了半寸。"
CONT="院子里先起了脚步声。门边那盏灯没吹灭，他回手把灯罩压低了些。"
OLD="晨光爬上窗沿。"
PROMPT="我在纸窗旁听风，请如实描写眼前的一小刻，不推出更远的事。"
CONT_PROMPT="我把茶杯放回桌上，又听见了院子里的什么？"
FIELDS=["灵根","姓名","性别","年龄"]
NODES=[{"type":"Radio","props":{"name":"灵根","options":[{"value":"火","label":"火灵根"},{"value":"水","label":"水灵根"}]},"bind":{"value":{"state":"灵根"}}}]
for f in FIELDS[1:]:
 NODES.append({"type":"Input","props":{"name":f},"bind":{"value":{"state":f}}})
NODES.append({"type":"Button","props":{"label":"提交合成角色","action":{"type":"submitIntent","value":"落笔定命"}}})
FORM='山门风动。\n'+chr(96)*3+'wanshi-ui\n'+json.dumps({"schema":"wanshi-composition","version":1,"state":dict.fromkeys(FIELDS,''),"root":{"type":"Column","children":NODES}},ensure_ascii=False)+"\n"+chr(96)*3
EXISTING={"activeId":"local-slot","slots":[{"id":"local-slot","name":"纯合成已有人生","savedAt":"2026-12-16T00:00:00Z","state":{
  "genre":"xianxia","phase":"life","step":1,"character":{"姓名":AUTHOR},"stats":{"health":60,"wealth":30,"mood":60,"wisdom":40,"bond":30},
  "messages":[{"role":"assistant","content":OLD,"protocol":2,"wireFraming":2}],"decisions":[],"dash":{"items":[],"people":[]},
  "chronicle":{},"chronicleTurns":0,"ended":False,"tujian":{"entries":{},"ladders":{}}}}]}

def compact(o):return json.dumps(o,ensure_ascii=False,separators=(",",":"))

def sse(text):
 packet=lambda x: "data: "+compact(x)+"\n\n"
 d1={"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"role":"assistant","content":text[:len(text)//2]},"finish_reason":None}]}
 d2={"object":"chat.completion.chunk","choices":[{"index":0,"delta":{"content":text[len(text)//2:]},"finish_reason":None}]}
 d3={"object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}
 return packet(d1)+packet(d2)+packet(d3)+"data: [DONE]\n\n"

def json_reply(text,variant):
 d={"object":"chat.completion","choices":[{"index":0,"message":{"role":"assistant","content":text},"finish_reason":"stop"}],"usage":{"prompt_tokens":1200,"completion_tokens":321,"total_tokens":1521}}
 c=d["choices"][0]
 if variant=="json-length": c["finish_reason"]="length"
 if variant=="json-refusal": c["message"]["refusal"]="fixture refusal"
 if variant=="json-tool": c["message"]["tool_calls"]=[{"id":"not-authorized","type":"function","function":{"name":"transaction_apply","arguments":"{}"}}]
 if variant=="json-empty": c["message"]["content"]=''
 if variant=="json-other-role": c["message"]["role"]="user"
 if variant=="json-multiple": d["choices"].append({"index":1,"message":{"role":"assistant","content":"覆盖候选不得显示"},"finish_reason":"stop"})
 if variant=="json-reasoning": c["message"]["content"]=''; c["message"]["reasoning_content"]="隐形夹具字不能当正文"
 if variant=="json-markers": c["message"]["content"]='[章] 1 :: 纸窗\n[正文]\n'+text+'\n[摘要] 决定 :: 无 | 承诺 :: 无 | 钩子 :: 无 | 变化 :: 无'
 if variant=="json-mislabeled": return sse(text)
 if variant=="json-ndjson": return "\n".join(line.removeprefix("data: ") for line in sse(text).splitlines() if line.startswith("data: "))+"\n"
 if variant=="json-pretty": return json.dumps(d,ensure_ascii=False,indent=2)
 if variant=="json-too-large": c["message"]["content"]=(text+" ") * 19500
 return compact(d)

def story_text(p): return p.locator('.feed:visible .assistant-group:visible .prose-para:visible').all_inner_texts()
def status_text(p):return p.locator('.feed:visible .error-note:visible').all_inner_texts()
def within(p,fn,seconds=14):
 for _ in range(seconds*10):
  try:
   if fn():return True
  except Exception:pass
  p.wait_for_timeout(100)
 return bool(fn())

def state_head(p):
 return p.evaluate("""async()=>new Promise((resolve,reject)=>{
    const q=indexedDB.open('wanshi');
    q.onerror=()=>reject(q.error);
    q.onsuccess=()=>{const db=q.result,tx=db.transaction('kv','readonly'),k=tx.objectStore('kv');
      const read=key=>new Promise((ok,err)=>{const g=k.get(key);g.onsuccess=()=>ok(g.result);g.onerror=()=>err(g.error)});
      (async()=>{
        const raw=await read('saves');
        if(typeof raw==='string'){const x=JSON.parse(raw);db.close();return resolve(x.slots.find(i=>i.id===x.activeId)?.state??null)}
        if(raw?.format!=='slot-message-pages-v1')throw Error('unexpected save format');
        const idx=JSON.parse(raw.root),ref=raw.slots.find(i=>i.id===idx.activeId);
        if(!ref)return resolve(null);
        const pref='saves-record:v1:'+JSON.stringify(ref.id)+':';
        const h=JSON.parse(await read(pref+'header')),messages=JSON.parse((await read(pref+'messages:0'))??'[]');db.close();
        resolve({...h.state,messages});
      })().catch(e=>{db.close();reject(e)});
    };
 })""")

def run_case(browser, app, phase, kind, width=390, whole_opening=False, continuation=False):
 app=Path(app); pweb=app.is_dir()
 base={"phase":phase,"kind":kind,"width":width,"artifact_kind":"web" if pweb else "single","initial_store":"empty" if phase=="opening" else "synthetic-life","tool_use_declared":False}
 calls=[];blocked=[];errors=[]
 ctx=browser.new_context(viewport={"width":width,"height":844},is_mobile=width<500,has_touch=width<500,offline=True,service_workers="block",locale="zh-CN")
 page=ctx.new_page();page.set_default_timeout(7000)
 page.on("pageerror",lambda _e:errors.append(1))
 data={"wanshi.apis.v1":compact(PROFILE)}
 if phase=="life": data["wanshi.saves.v1"]=compact(EXISTING)
 page.add_init_script("if(!sessionStorage.seed){sessionStorage.seed='yes';for(const [k,v] of Object.entries("+compact(data)+"))localStorage.setItem(k,v);}")
 cors={"access-control-allow-origin":"*","access-control-allow-methods":"POST, OPTIONS","access-control-allow-headers":"*"}
 expected=(3 if phase=="opening" and continuation else 2 if phase=="opening" else 2 if continuation else 1)
 def route(r):
  req=r.request
  if req.method=="GET" and (req.url.startswith(SITE) or req.url=="https://m18-response-qa.invalid/favicon.ico"):
   if req.url=="https://m18-response-qa.invalid/favicon.ico":return r.fulfill(status=204)
   if req.url==SITE and not pweb:return r.fulfill(path=str(app),content_type="text/html; charset=utf-8")
   if pweb:
    rel=unquote(urlsplit(req.url).path[len('/isolated/'):]) or 'index.html'
    f=(app/rel).resolve()
    if f.is_relative_to(app.resolve()) and f.is_file():return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
  if req.url==MODEL:
   if req.method=="OPTIONS":return r.fulfill(status=204,headers=cors)
   if req.method=="POST":
    packet=req.post_data_json
    at=len(calls)
    calls.append({"stream":packet.get("stream"),"declared_tools_count":len(packet.get("tools") or []),"max_tokens":packet.get("max_tokens"),
                  "input_copies":sum((x.get('content') or '').count(AUTHOR) for x in packet.get("messages",[]) if x.get("role")=="user" and isinstance(x.get("content"),str))})
    if at>=expected:return r.fulfill(status=418,headers=cors,body='no extra synthetic replies')
    first_form=phase=="opening" and at==0
    from_end=(at==expected-1 and continuation)
    variant=("json-stop" if whole_opening and first_form else "sse" if first_form or from_end else kind)
    content=FORM if first_form else CONT if from_end else PROSE
    mimetype="text/event-stream" if variant=="sse" else "application/json; charset=utf-8"
    response_body=sse(content) if variant=="sse" else json_reply(content,variant)
    calls[-1]["response_bytes"]=len(response_body.encode())
    return r.fulfill(status=200,content_type=mimetype,headers=cors,body=response_body)
  blocked.append((req.method,urlsplit(req.url).hostname))
  return r.abort()
 ctx.route("**/*",route)
 def tap(x):
  (x.tap if width<500 else x.click)()
 def enter(t):
  page.locator('.composer textarea:visible').fill(t)
  tap(page.locator('.send-btn:visible').last)
 try:
  page.goto(SITE,wait_until="domcontentloaded")
  if phase=="opening":
   page.locator('.rail').wait_for()
   tap(page.get_by_role('button',name='全部题材',exact=True))
   tap(page.locator('[data-genre=xianxia]'))
   tap(page.locator('dialog footer button'))
   pane=page.locator('.story-composition:visible').filter(has_text='提交合成角色').last
   if not within(page,lambda:pane.count() and pane.is_visible(),7):
    base.update(form=False,prose=False,history_reload=False,notices=status_text(page));return base
   base["form"]=True;base["before_creation_submit_posts"]=len(calls)
   tap(pane.get_by_text('火灵根',exact=True))
   for k,v in [('姓名',AUTHOR),('性别','女'),('年龄','22')]:
    pane.get_by_role('textbox',name=k,exact=True).fill(v)
   base["edits_without_post"]=len(calls)==1
   tap(pane.get_by_role('button',name='提交合成角色'))
  else:
   page.locator('.composer textarea:visible').wait_for()
   enter(PROMPT)
  def completed():return page.locator('.send-btn.is-idle:visible').count() and (any(PROSE in v for v in story_text(page)) or bool(status_text(page)))
  within(page,completed,12)
  page.wait_for_timeout(370)
  t=story_text(page); errs=status_text(page)
  base.update(prose=sum(x.count(PROSE) for x in t),notices=errs,history_reload=False,after_prose_posts=len(calls),
              leaked_hidden=page.locator(".feed:visible").inner_text().find("隐形夹具字不能当正文")>=0)
  s=state_head(page)
  base["stored_prose"]=sum(str(m.get('content','')).count(PROSE) for m in (s or {}).get('messages',[]) if m.get('role')=='assistant')
  base["history_status"]=(s or {}).get("phase")
  base["same_starting_health"]=(s or {}).get('stats',{}).get('health')==60 if phase=="life" else None
  if base["prose"] and not errs or kind=="json-length" and base["prose"]:
   before=len(calls);page.reload(wait_until="domcontentloaded")
   if within(page,lambda:page.locator('.resume:visible,.feed:visible').count(),5) and page.locator(".resume:visible").count():tap(page.locator(".resume:visible").first)
   base["history_reload"]=within(page,lambda:sum(x.count(PROSE) for x in story_text(page))==1,6)
   page.wait_for_timeout(250)
   base["no_post_on_reload"]=len(calls)==before
   if continuation and not errs and base["history_reload"]:
    enter(CONT_PROMPT)
    base["continued"]=within(page,lambda:any(CONT in x for x in story_text(page)) and page.locator('.send-btn.is-idle:visible').count(),7)
  return base
 finally:
  base.update(request_count=len(calls),requests=calls,blocked_requests=blocked,page_errors=len(errors),no_automatic_repost=len(calls)<=expected)
  ctx.close()

def main():
 a=argparse.ArgumentParser()
 a.add_argument('--artifact',type=Path,required=True);a.add_argument('--chromium',type=Path,required=True)
 a.add_argument('--suite',choices=['before','after'],default='before')
 a.add_argument('--out',type=Path,required=True)
 args=a.parse_args()
 if args.suite=='before':
  cases=[('opening','sse',390,False,False),('life','sse',390,False,False),('opening','json-stop',390,False,False),('life','json-stop',390,False,False),('opening','json-stop',390,True,False)]
 else:
  cases=[('opening','json-stop',390,True,True),('life','json-stop',390,False,True),('opening','sse',320,False,False),('life','sse',1280,False,False),('life','json-markers',390,False,False)]
  if not args.artifact.is_dir():
   cases += [('life',v,390,False,False) for v in ('json-length','json-refusal','json-tool','json-empty','json-other-role','json-multiple','json-reasoning','json-mislabeled','json-ndjson','json-pretty','json-too-large')]
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=str(args.chromium),args=['--no-sandbox','--disable-background-networking'])
  results=[]
  try:
   for c in cases:
    row=run_case(b,args.artifact,*c);results.append(row);print(row['phase'],row['kind'],row.get('form'),row.get('prose'),row.get('history_reload'),row.get('request_count'),row.get('notices'),flush=True)
  finally:
   b.close()
   base=(args.artifact/'index.html') if args.artifact.is_dir() else args.artifact
   args.out.write_text(json.dumps({"suite":args.suite,"artifact":hashlib.sha256(base.read_bytes()).hexdigest(),"synthetic":True,"results":results},ensure_ascii=False,indent=2))
 if args.suite=="after":
  for row in results:
   good=row["kind"] in {"sse","json-stop","json-markers","json-mislabeled","json-ndjson","json-pretty"}
   expect_count=(2 if row["phase"]=="opening" else 1)+int("continued" in row)
   assert not row["blocked_requests"] and row["page_errors"]==0 and row["request_count"]==expect_count and row["no_automatic_repost"],row
   assert all(r["stream"] is True and r["declared_tools_count"]==0 for r in row["requests"]),row
   if good:
    assert row["prose"]==row["stored_prose"]==1 and row["history_reload"] and row["no_post_on_reload"] and not row["notices"],row
    if row["phase"]=="opening":assert row["form"] and row["edits_without_post"] and row["history_status"]=="life",row
    if row["kind"]=="json-stop":assert row.get("continued") is True,row
   elif row["kind"]=="json-length":
    assert row["prose"]==1 and row["stored_prose"]==1 and row["history_reload"] and any("长度" in x for x in row["notices"]),row
   else:
    assert not row["prose"] and not row["stored_prose"] and row["notices"] and not row["leaked_hidden"],row
    if row["kind"]=="json-too-large":assert row["requests"][0]["response_bytes"]>1024**2 and any("安全读取上限" in x for x in row["notices"]),row

if __name__=="__main__":main()
