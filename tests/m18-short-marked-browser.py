"""Synthetic equivalent prose shapes through the exact ordinary/first chapter UI."""
import argparse,hashlib,importlib.util,json
from pathlib import Path
from playwright.sync_api import sync_playwright
a=argparse.ArgumentParser()
a.add_argument("--driver",type=Path,required=True);a.add_argument("--app",type=Path,required=True)
a.add_argument("--chromium",required=True);a.add_argument("--out",type=Path,required=True)
a.add_argument("--suite",choices=["before","after"],required=True)
args=a.parse_args()
spec=importlib.util.spec_from_file_location("h",args.driver)
h=importlib.util.module_from_spec(spec);spec.loader.exec_module(h)
h.PROSE="门开了。"
old_sse,old_json=h.sse,h.json_reply
core=[("life","sse",""),("life","sse","[正文]"),("opening","json-stop","[正文]"),("life","json-stop","[叙事]"),("life","sse","[故事]")]
extended=[("opening","sse",""),("life","json-stop",""),("life","json-stop","[状态]"),("life","json-stop","[正文][状态]"),("life","json-stop","[正文]空")]
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=args.chromium,args=["--no-sandbox","--disable-background-networking"])
 try:
  for phase,kind,mark in core+(extended if args.suite=="after" else []):
   # Rebind response format without changing the actual text the browser must find.
   def payload(content,tag=mark):
    if content!=h.PROSE:return content
    if tag=="[正文]空":return '[正文]'
    return tag+content
   h.sse=lambda content:old_sse(payload(content))
   h.json_reply=lambda content,variant:old_json(payload(content),variant)
   row=h.run_case(b,args.app,phase,kind,390)
   row["marker"]=mark
   results.append(row)
   print(phase,kind,mark,row.get("prose"),row.get("stored_prose"),row.get("history_reload"),row["request_count"],row.get("notices"),flush=True)
 finally:
  b.close()
  seed=args.app/'index.html' if args.app.is_dir() else args.app
  args.out.write_text(json.dumps({"synthetic":True,"suite":args.suite,"artifact":hashlib.sha256(seed.read_bytes()).hexdigest(),"results":results},ensure_ascii=False,indent=2))
if args.suite=="after":
 for r in results:
  assert not r["blocked_requests"] and r["page_errors"]==0,r
  assert all(q["declared_tools_count"]==0 for q in r["requests"]),r
  if r["marker"] in {"[状态]","[正文][状态]","[正文]空"}:
   assert not r.get("prose") and not r.get("stored_prose"),r
  else:
   assert r["prose"]==r["stored_prose"]==1 and r["history_reload"] and r["no_post_on_reload"] and not r["notices"],r
   assert r["request_count"]==(2 if r["phase"]=="opening" else 1),r
