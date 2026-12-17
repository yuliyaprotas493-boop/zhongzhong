"""First-round browser evidence. Live calls cost provider credits; no operator retries.
Replay is offline evidence, never creative approval. Baseline-probe uses stale HTML only.
"""
import argparse, hashlib, json, mimetypes, os, subprocess, time
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
ORIGIN='http://127.0.0.1:4192'
CASES={
'city':'我来到一座繁华的修仙城池，准备在这里生活一段时间。请让我充分了解这座城池目前的情况，包括各方势力、生活成本、赚钱机会、潜在危险以及值得探索的地方。以你认为最自然、最有表现力的方式呈现。',
'plan':'我想重新规划自己接下来三年的生活，包括修炼、赚钱、交友、学习技艺和探索世界。我的时间与资源有限，希望能够直观地调整自己的安排，看看不同安排可能产生什么影响，最后再由我决定。',
'artifact':'我在一处荒废的古代遗迹中发现了一件来历不明的器物。它的材质、纹路、内部结构和运转方式都很特殊。让我能够充分观察、研究和理解它，自由决定是否触碰或使用。',
'sect':'我继承了一座濒临破产的小型宗门，目前有十七名弟子、三处产业、一笔即将到期的债务，以及两个对我们虎视眈眈的敌对势力。请让我真正接手这个宗门，充分发挥你的表达与创造能力，让我能够理解现状、分析局势并自由制定自己的计划。',
'home':'二十年后，我终于回到了故乡。母亲已经不在人世，儿时的朋友也早已搬走。我独自走进那间多年无人居住的老屋。'}
def digest(b):return hashlib.sha256(b).hexdigest()
def fixture(name):
 f=ROOT/'tests/gae14'/('report-case2.json.txt' if name=='malformed' else 'report-case2-syntax-reconstructed.json')
 return '他摊开账纸。\n```wanshi-ui\n'+f.read_text().strip()+'\n```\n账纸仍在桌上。'
def main():
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('mode',choices=['live','replay','baseline-probe']);p.add_argument('--out',type=Path,required=True);p.add_argument('--case',choices=CASES,action='append');p.add_argument('--max-requests',type=int,default=1);p.add_argument('--timeout',type=int,default=240);p.add_argument('--single',action='store_true');a=p.parse_args()
 if not 1<=a.max_requests<=10 or not 10<=a.timeout<=600:p.error('invalid request budget/timeout')
 if a.mode!='live' and a.case:p.error('replay uses report case2')
 app=ROOT/'Zhongzhong.html' if a.single or a.mode=='baseline-probe' else ROOT/'dist/index.html'
 receipt_hash=None
 if a.mode!='baseline-probe':
  subprocess.run(['node','--input-type=module','-e',"import{verifyReceipt}from './release/acceptance.mjs';import{readFileSync}from 'node:fs';verifyReceipt(process.cwd(),JSON.parse(readFileSync('release-evidence/AUTOMATED_PASS.json')))"],cwd=ROOT,check=True)
  receipt_hash=digest((ROOT/'release-evidence/AUTOMATED_PASS.json').read_bytes())
 if not app.is_file():p.error('application artifact missing')
 live=a.mode=='live';key=os.environ.get('ZZ_API_KEY','') if live else 'offline-fixture-only';model=os.environ.get('ZZ_API_MODEL','') if live else 'offline';url=os.environ.get('ZZ_API_URL','').strip().rstrip('/') if live else 'https://model.invalid/v1';u=urlsplit(url)
 if not key or not model or u.scheme!='https' or not u.hostname or u.username or u.password or u.query or u.fragment:p.error('set ZZ_API_URL (HTTPS base), ZZ_API_KEY, ZZ_API_MODEL; no URL credentials/query')
 endpoint=url if url.endswith('/chat/completions') else url+'/chat/completions'
 out=a.out.resolve()
 if out.is_relative_to(ROOT) and not out.is_relative_to(ROOT/'release-evidence'):p.error('output must be outside source or under release-evidence')
 out.mkdir(mode=0o700,parents=True,exist_ok=False)
 def redact(s):return s.replace(key,'[REDACTED]')
 def write(path,data):
  path.write_text(redact(data if isinstance(data,str) else json.dumps(data,ensure_ascii=False,indent=2)),encoding='utf-8');path.chmod(0o600)
 names=list(dict.fromkeys(a.case or CASES)) if live else ['malformed','reconstructed']
 report={'mode':a.mode,'artifact':app.name,'artifactSha256':digest(app.read_bytes()),'currentSourceReceiptVerified':a.mode!='baseline-probe','receiptSha256':receipt_hash,'model':model,'seed':'fresh isolated life save with one synthetic preceding message; not original report save','productionApproved':False,'humanReview':'NOT_RUN','rows':[{'case':n,'status':'NOT_RUN'} for n in names]}
 def checkpoint():write(out/'report.tmp',report);(out/'report.tmp').replace(out/'report.json')
 checkpoint();pref={'activeId':'fixture','items':[{'id':'fixture','name':'验收','url':url,'key':key,'model':model,'enabled':True}]}
 with sync_playwright() as pw:
  br=pw.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--no-sandbox'])
  try:
   for row in report['rows']:
    name=row['case'];folder=out/name;folder.mkdir(mode=0o700);row['status']='RUNNING';checkpoint();prompt=CASES[name] if live else CASES['plan'];write(folder/'player.txt',prompt)
    state=dict(genre='xianxia',phase='life',step=1,character={'姓名':'陆青'},stats={'health':60,'wealth':30,'mood':60,'wisdom':40,'bond':30},messages=[dict(role='assistant',content='陆青尚未作出本轮行动。',protocol=2,wireFraming=2)],decisions=[],dash=dict(items=[],people=[]),chronicle={},chronicleTurns=0,ended=False,tujian=dict(entries={},ladders={}))
    saves=dict(activeId='one',slots=[dict(id='one',name='独立验收',savedAt='2026-12-15T00:00:00Z',state=state)])
    ctx=br.new_context(viewport={'width':390,'height':844},is_mobile=True,has_touch=True,service_workers='block');page=ctx.new_page();page.set_default_timeout(15000)
    calls=[];responses={};finished=set();failures=[];blocked=[];errors=[]
    page.on('pageerror',lambda e:errors.append(redact(str(e))))
    page.on('requestfinished',lambda r:finished.add(r))
    page.on('requestfailed',lambda r:(finished.add(r),failures.append({'request':r.method,'reason':redact(str(r.failure))}) if r.url==endpoint else None))
    page.on('response',lambda r:responses.update({r.request:r}) if r.url==endpoint and r.request.method=='POST' else None)
    def route(r):
     req=r.request;u=urlsplit(req.url)
     if req.url.startswith(ORIGIN+'/'):
      f=app if u.path=='/' else (ROOT/'dist'/u.path.lstrip('/')).resolve()
      if (f==app or f.is_relative_to(ROOT/'dist')) and f.is_file():return r.fulfill(path=str(f),content_type=mimetypes.guess_type(f.name)[0] or 'application/octet-stream')
      return r.fulfill(status=404,body='')
     if req.url==endpoint and req.method in ('OPTIONS','POST'):
      headers={'access-control-allow-origin':'*','access-control-allow-methods':'POST, OPTIONS','access-control-allow-headers':'*'}
      if req.method=='OPTIONS':return r.continue_() if live else r.fulfill(status=204,headers=headers)
      if len(calls)>=a.max_requests:blocked.append('request budget exceeded');return r.abort()
      calls.append(req);write(folder/f'{len(calls):02d}-request.json',req.post_data or '')
      if live:return r.continue_()
      content=fixture(name);packet=req.post_data_json
      if packet.get('stream'):
       frames=[{'choices':[{'index':0,'delta':{'content':content[j:j+173]},'finish_reason':None}]} for j in range(0,len(content),173)];frames.append({'choices':[{'index':0,'delta':{},'finish_reason':'stop'}]})
       return r.fulfill(status=200,headers=headers,content_type='text/event-stream',body=''.join('data: '+json.dumps(x,ensure_ascii=False)+'\n\n' for x in frames)+'data: [DONE]\n\n')
      return r.fulfill(json={'choices':[{'message':{'role':'assistant','content':content},'finish_reason':'stop'}]},headers=headers)
     blocked.append('unexpected '+req.method+' '+u.scheme+'://'+str(u.hostname));return r.abort()
    page.route('**/*',route)
    seed={'wanshi.saves.v1':json.dumps(saves,ensure_ascii=False),'wanshi.apis.v1':json.dumps(pref)}
    page.add_init_script('if(!sessionStorage.firstSeed){sessionStorage.firstSeed="1";for(const [k,v] of Object.entries('+json.dumps(seed,ensure_ascii=False)+'))localStorage.setItem(k,v)}')
    start=time.monotonic()
    try:
     page.goto(ORIGIN+'/');page.locator('.resume:visible,.feed:visible').first.wait_for()
     if page.locator('.resume').is_visible():page.locator('.resume').tap()
     page.locator('.feed:visible').first.wait_for();page.locator('.composer textarea').fill(prompt);page.locator('.send-btn').tap()
     deadline=time.monotonic()+a.timeout;idle_since=None
     while time.monotonic()<deadline:
      idle=bool(calls) and all(r in finished for r in calls) and not page.locator('.stop-btn:visible,.send-btn[aria-busy=true]').count() and page.locator('.send-btn:visible').count()>0
      idle_since=(idle_since or time.monotonic()) if idle else None
      if idle_since is not None and time.monotonic()-idle_since>1:break
      page.wait_for_timeout(200)
     else:raise TimeoutError('round did not settle before deadline')
     group=page.locator('.feed:visible').first.locator('.assistant-group').last;group.wait_for();write(folder/'visible.txt',group.inner_text())
     row['dom']=group.evaluate('e=>({compositions:e.querySelectorAll(".story-composition").length,sliders:e.querySelectorAll("input[type=range]").length,inputs:e.querySelectorAll("input:not([type=range]),textarea,select").length,metrics:e.querySelectorAll(".g-metric-value").length,errors:e.querySelectorAll(".error-note").length,textLength:e.innerText.length})')
     group.scroll_into_view_if_needed();page.screenshot(path=str(folder/'mobile.png'));(folder/'mobile.png').chmod(0o600)
     row['status']='CAPTURED_REVIEW_REQUIRED' if live else 'REPLAY_CAPTURED'
    except Exception as e:row.update(status='FAILED_OR_BLOCKED',error=redact(str(e)))
    finally:
     wire=[]
     for i,r in enumerate(calls,1):
      resp=responses.get(r);entry={'request':i,'status':resp.status if resp else None,'finished':r in finished}
      if resp and r in finished:
       try:
        body=resp.body();entry['sha256']=digest(body);decoded=body.decode('utf-8');entry['redacted']=key in decoded;write(folder/f'{i:02d}-response.txt',decoded)
       except Exception as e:entry['captureError']=redact(str(e))
      wire.append(entry)
     row.update(requests=len(calls),wire=wire,blocked=blocked,networkFailures=failures,pageErrors=errors,seconds=round(time.monotonic()-start,2))
     if blocked or failures or errors or not calls or any(not w.get('sha256') or w['status']!=200 or w.get('redacted') for w in wire):row['status']='FAILED_OR_BLOCKED'
     ctx.close();checkpoint();print(name,row['status'],row.get('dom'),flush=True)
  finally:br.close()
 return 0 if all(r['status'] in ('CAPTURED_REVIEW_REQUIRED','REPLAY_CAPTURED') for r in report['rows']) else 1
if __name__=='__main__':raise SystemExit(main())
