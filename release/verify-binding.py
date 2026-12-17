"""Inspect a built application, NOT an isolated demo. Never approves production.
Usage: CHROMIUM_BIN=... python3 release/verify-binding.py dist --wasm-sha256 SHA
Absent or mismatched expected SHA is fail-closed; --app-only is a negative control.
Run in an isolated CI environment. Only synthetic data and a local SSE fixture.
"""
import argparse, hashlib, json, mimetypes, os, re, sys
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

ORIGIN='https://release.invalid'
PREFIX='/nested/book/'
SITE=ORIGIN+PREFIX
sha=lambda b:hashlib.sha256(b).hexdigest()
# Pinned receipts for this reviewed release only. A changed module requires review,
# not copying a digest out of the untrusted dist under test.
PIN={
 'worker-server.mjs':'1db4ff50c0173de8b638cf2f8bac8c474e3c496da619d1f3c4f53cd3b9154749',
 'worker-endpoint.mjs':'2091f9819ecc2ffe8566582161cf4ace7e9ad6e3996f4cf2be86d4b2aa149f5d',
 'sgr_stream.js':'9e1694f6922c3d2a00b93db82e56ab8b7f2c2c5b3a6a8bd99645ee34da2dfe78',
}
def check(ok,why):
 if not ok:raise RuntimeError(why)
def wire(children,values=None):
 spec={'schema':'wanshi-composition','version':1,'root':{'type':'Column','children':children}}
 if values is not None:spec['state']=values
 return '\n\n'+chr(96)*3+'wanshi-ui\n'+json.dumps(spec,ensure_ascii=False,separators=(',',':'))+'\n'+chr(96)*3+'\n'
STATIC=wire([{'type':'Text','props':{'text':'雁归石渡。'}},{'type':'Text','props':{'text':'岸边有舟。'}}])
ACTION=wire([
 {'type':'Input','props':{'name':'行动'},'bind':{'value':{'state':'行动'}}},
 {'type':'Checkbox','props':{'name':'备具','options':[{'label':'木尺','value':'木尺'},{'label':'短笛','value':'短笛'}]},'bind':{'value':{'state':'备具'}}},
 {'type':'Button','props':{'label':'过渡口','action':{'type':'submitIntent','value':'确认行动'}}}
],{'行动':'','备具':[]})
FLOW=['河滩落潮。'+STATIC+'\n落笔完成。\n','从桥下经过。'+ACTION+'\n渡口正要开船。\n','船已经靠岸。\n']
BOOT=r"""
(() => {
const now=()=>performance.now(), t=window.proof={egi:[],workers:[],calls:[],writes:[],errors:[],leaks:0}
document.addEventListener('click',e=>{if(e.target.closest?.('.send-btn'))(t.taps??=[]).push(now())},true)
// A passive counter on the actual EGI exports. No substitute backend or fixture function.
if (COUNT_EGI) {
 const orig=WebAssembly.instantiate
 WebAssembly.instantiate=async function(...args) {
  const out=await Reflect.apply(orig,this,args), raw=out?.instance?.exports
  if(!raw?.egi_abi_version)return out
  const row={abi:0,measures:0,scans:0,fits:0}
  t.egi.push(row)
  crypto.subtle.digest('SHA-256',args[0]).then(d=>row.hash=Array.from(new Uint8Array(d),x=>x.toString(16).padStart(2,'0')).join('')).catch(()=>t.errors.push('EGI digest'))
  const forward=Object.create(null)
  for(const [k,fn] of Object.entries(raw)){
   const key={egi_measure:'measures',egi_scan_stream:'scans',egi_fit_receipt:'fits'}[k]
   forward[k]=!key&&k!=='egi_abi_version'?fn:(...xs)=>{
    const result=fn(...xs)
    if(key)row[key]++
    else row.abi=result
    return result
   }
  }
  return {module:out.module,instance:new Proxy(out.instance,{get(o,k){return k==='exports'?forward:Reflect.get(o,k)}})}
 }
}

if(!sessionStorage.once){
 sessionStorage.once='1'
 const state={genre:'social-mystery',phase:'life',step:1,character:{姓名:'虚构测试角色'},messages:[{role:'user',content:JSON.stringify({当前阶段:'人生 · 自由行动',玩家输入:'查看石桥。'})},{role:'assistant',content:'石桥旧事。'}],stats:{health:62,wealth:24,mood:50,wisdom:34,bond:17},decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}}
 localStorage.setItem('wanshi.saves.v1',JSON.stringify({activeId:'seed',slots:[{id:'seed',name:'测试',savedAt:'2026-01-01T00:00:00Z',state}]}))
 localStorage.setItem('wanshi.apis.v1',JSON.stringify({activeId:'fixture',items:[{id:'fixture',name:'fixture',url:'https://model.invalid/v1',key:'offline-fixture-only',model:'offline',enabled:true}]}))
}
const old=IDBObjectStore.prototype.put
IDBObjectStore.prototype.put=function(v,k) {
 const r=old.apply(this,arguments)
 if(this.name==='kv'&&k==='saves'){
  const tx={n:v?.slots?.[0]?.messageCount,at:now()};t.writes.push(tx)
  this.transaction.addEventListener('complete',()=>tx.complete=now(),{once:true})
 }
 return r
}
const contains=v=>{
 const sensitive=/雁归石渡|岸边有舟|虚构测试角色|石桥旧事|河滩落潮|从桥下经过|过渡口|短笛|offline-fixture-only|model\.invalid/
 if(ArrayBuffer.isView(v)||v instanceof ArrayBuffer)return sensitive.test(new TextDecoder().decode(v))
 if(v&&typeof v==='object')return Object.values(v).some(contains)
 return typeof v==='string'&&sensitive.test(v)
}
const Worker0=window.Worker
if(Worker0)window.Worker=new Proxy(Worker0,{construct(F,args){
 const w=Reflect.construct(F,args), row={path:new URL(args[0],location.href).pathname,module:args[1]?.type==='module',born:now(),seq:[],errors:0}
 t.workers.push(row)
 const post=w.postMessage.bind(w)
 const shape=[
  {op:'mount',seq:'0',id:1,parent:0,kind:'Column'},
  {op:'mount',seq:'1',id:2,parent:1,kind:'Text'},
  {op:'close',seq:'2',id:2},
  {op:'mount',seq:'3',id:3,parent:1,kind:'Text'},
  {op:'close',seq:'4',id:3},
  {op:'close',seq:'5',id:1}
 ].map(x=>JSON.stringify(x)).join('\n')
 let epoch,generation
 w.postMessage=(v,...rest)=>{
  const a=v?.args, op=v?.method
  epoch??=v?.epoch
  const legal=Array.isArray(a)&&a.length===2&&v.epoch===epoch&&/^[1-9]\d*$/.test(epoch)&&Object.keys(v).sort().join(',')==='args,epoch,id,method'&&
   (op==='init'||op==='begin'?a[0] instanceof Uint32Array&&a[1] instanceof (op==='init'?Uint8Array:Uint32Array)&&a.every(x=>!x.byteLength):
    op==='model_records'?a[0]===generation&&a[1]===shape:op==='finish'&&a[0]===generation&&a[1]===6n)
  row.seq.push({id:v?.id,op,time:now(),sensitive:contains(v),legal})
  return post(v,...rest)
 }
 w.addEventListener('message',e=>{
  const d=e.data, rec=row.seq.find(a=>a.id===d?.id&&!a.rx)
  if(!rec||d.epoch!==epoch){row.errors++; return}
  rec.ok=d.ok===true;rec.rx=now()
  if(!rec.ok)return
  if(rec.op==='begin'){generation=d.value;rec.ok=typeof generation==='bigint'&&generation>0;return}
  if(rec.op==='init'){try{const caps=JSON.parse(d.value);rec.ok=caps.major===1&&caps.minor===0&&(caps.features&7)===7}catch{rec.ok=false}return}
  try{
   const v=JSON.parse(d.value)
   rec.receipt=v.ok===true&&v.pressure===false&&(rec.op==='model_records'?v.accepted===6:v.latest?.epoch===epoch&&v.latest?.seq==='7')
  }catch{rec.receipt=false}
 })
 w.addEventListener('error',()=>row.errors++)
 return w
}})
const f=window.fetch.bind(window), data=TEST_RESPONSES
window.fetch=(url,options)=>{
 const u=new URL(url.url||url,location.href)
 if(u.origin===location.origin && (!options?.method||options.method==='GET'))return f(url,options)
 if(u.href!=='https://model.invalid/v1/chat/completions'||options?.method!=='POST'||t.calls.length>=data.length){t.errors.push('external or extra request');throw Error('fixture blocked')}
 const body=options.body,idx=t.calls.length
 t.calls.push({at:now(),picked:body.includes('短笛')&&body.includes('沿桥而行')})
 return Promise.resolve(new Response(new ReadableStream({start(c){
  const payload=data[idx],enc=new TextEncoder();let pos=0
  function next(){
   if(pos>=payload.length){t.calls[idx].done=now(); c.enqueue(enc.encode('data: [DONE]\n\n'));c.close();return}
   const content=payload.slice(pos,pos+=41)
   c.enqueue(enc.encode('data: '+JSON.stringify({choices:[{index:0,delta:{content},finish_reason:null}]})+'\n\n'))
   setTimeout(next,7)
  }setTimeout(next,25)
 }}),{headers:{'Content-Type':'text/event-stream'}}))
}
new MutationObserver(()=>{if(/wanshi-composition|wanshi-ui|"props":|submitIntent/.test(document.querySelector('.feed')?.textContent||''))t.leaks++}).observe(document,{subtree:true,childList:true,characterData:true})
})()
"""
def disk(ctx):
 st=ctx.storage_state(indexed_db=True)
 records=next(s['records'] for s in st['origins'][0]['indexedDB'][0]['stores'] if s['name']=='kv')
 pages=sorted((int(k['key'].rsplit(':',1)[1]),json.loads(k['value'])) for k in records if ':messages:' in str(k['key']))
 items=[m for _,page in pages for m in page]
 return {'count':len(items),'textHash':sha(json.dumps([[m['role'],m['content']] for m in items]).encode()),
  'states':[(c.get('validated') is True,bool(c.get('submitted')))for m in items for c in m.get('compositions',[])]}
def read_proof(row,expect,scope,egi):
 t=row['before']; workers=t['workers'];loads=row['loads']
 check(len(t['calls'])==3 and t['calls'][2]['picked'],'missing or repeated application submission')
 check(not t['errors'] and not t['leaks'] and not row['errors'] and not row['blocked'],'app/network issue')
 check(not row['after']['calls'] and not row['after']['workers'] and not row['after']['errors'] and not row['after']['leaks'],'replayed model or worker')
 check(row['disk']==row['reload'] and row['disk']['count']==8,'reload mutated history')
 check(row['disk']['states']==[(True,False),(True,True)],'validated/submitted receipts differ')
 check(not any(a['sensitive'] for w in workers for a in w['seq']),'synthetic privacy sentinel reached Worker')
 if egi:
  for side in [t,row['after']]:
   check(len(side['egi'])==1 and side['egi'][0].get('hash')==egi and side['egi'][0]['abi']==2,'EGI binary/ABI missing or repeated')
  # EGI boot makes one probe per function. Do not count the probes as application calls.
  check(t['egi'][0]['measures']>1 and t['egi'][0]['scans']>1,'EGI only ran the boot tests')
 if scope in ('control','single'):
  check(not workers and not loads and not row['module'],'observer present in app-only control')
  return
 check(len(workers)==1 and workers[0]['module'],'expected one application-created module Worker')
 w=workers[0]; events=w['seq']
 first=next((x.get('complete') for x in t['writes'] if x.get('n')==4),None)
 check(first and first<=w['born']<t['calls'][1]['at'],'Worker did not start after accepted commit')
 check(w['path'].startswith(PREFIX),'Worker URL not relative to production subpath')
 check(row['module']==PIN,'unreviewed worker or glue')
 check(len(loads)==1 and loads[0]['sha256']==expect,'missing or wrong pinned SGR WASM')
 check(all(a.get('legal') and a['id']==i+1 and (i==0 or events[i-1].get('rx',float('inf'))<=a['time']) for i,a in enumerate(events)),'unexpected payload, shape, or IPC sequence')
 check(w['path'].endswith('/worker-server.mjs'),'not the real R22 Worker')
 check(len([a for a in events if a['op']=='init'])==1,'worker init missing or repeated')
 if scope=='missing':
  check(loads[0]['status']==404 and len(events)==1 and events[0].get('ok') is False,'404 accepted as success')
  return
 check(loads[0]['status']==200,'normal worker asset load failed')
 check(not w['errors'] and all(a.get('ok')for a in events),'worker reply missing or rejected')
 ops=[e['op']for e in events]
 check(ops==['init','begin','model_records','finish'],'wrong RPC sequence')
 check(events[2].get('receipt') and events[3].get('receipt'),'records or finish receipt invalid')
def run(b,root,scope,expected,width,egi,single):
 r=dict(width=width,scope=scope,errors=[],blocked=[],loads=[],module={})
 ctx=b.new_context(service_workers='block',viewport={'width':width,'height':844 if width<600 else 900},is_mobile=width<600,has_touch=True,locale='zh-CN')
 def route(q):
  u=urlsplit(q.request.url);f=(root/(u.path[len(PREFIX):]or'index.html')).resolve()
  if scope=='single':
   if q.request.url==SITE and q.request.method=='GET':return q.fulfill(body=single.read_bytes(),content_type='text/html; charset=utf-8')
   r['blocked'].append('single-file dependency');return q.abort()
  if q.request.method!='GET' or not q.request.url.startswith(SITE) or not f.is_relative_to(root) or not f.is_file():
   r['blocked'].append('asset refused');return q.abort()
  data=f.read_bytes()
  if f.name in PIN:
   r['module'][f.name]=sha(data)
   if r['module'][f.name]!=PIN[f.name]: r['blocked'].append('pin mismatch');return q.abort()
  if f.name=='sgr_stream_bg.wasm':
   status=404 if scope=='missing'else 200
   if sha(data)!=expected:r['blocked'].append('wasm pin mismatch');return q.abort()
   r['loads'].append(dict(sha256=sha(data),path=u.path,status=status))
   if status!=200:return q.fulfill(status=status,body='not available',content_type='text/plain')
  return q.fulfill(body=data,content_type=mimetypes.guess_type(f.name)[0]or'application/octet-stream')
 ctx.route('**/*',route);ctx.add_init_script(BOOT.replace('TEST_RESPONSES',json.dumps(FLOW)).replace('COUNT_EGI',json.dumps(bool(egi))));p=ctx.new_page()
 p.on('pageerror',lambda e:r['errors'].append(type(e).__name__));p.set_default_timeout(6500)
 try:
  p.goto(SITE)
  box=p.locator('.composer textarea').first;send=p.locator('.send-btn.is-idle').first
  for i,phrase in enumerate(('先看一眼石桥。','拿起随身的包。')):
   box.fill(phrase);send.tap()
   p.get_by_text(['落笔完成。','渡口正要开船。'][i],exact=False).first.wait_for();send.wait_for()
   if i==0:
    p.get_by_text('雁归石渡。',exact=False).first.wait_for()
    if scope not in ('control','single'):
     try:p.wait_for_function("proof.workers.some(w=>w.seq.some(c=>c.rx&&(c.op==='finish'||!c.ok)))",timeout=3500)
     except Exception:pass
    # Different turns, not a double tap: honor the application's 400ms composer guard.
    p.wait_for_function('proof.calls.length===1 && performance.now()-proof.calls[0].at>=450')
  g=p.locator('.assistant-group').last
  g.locator('input:not([type=checkbox])').first.fill('沿桥而行')
  g.locator('label.g-option').last.tap()
  g.locator('button').filter(has_text='过渡口').first.tap()
  p.get_by_text('船已经靠岸。',exact=False).first.wait_for();send.wait_for()
  p.wait_for_timeout(180)
  r['before']=p.evaluate('proof');r['disk']=disk(ctx)
  p.reload()
  p.get_by_text('船已经靠岸。',exact=False).first.wait_for()
  p.wait_for_timeout(200)
  r['after']=p.evaluate('proof');r['reload']=disk(ctx)
  read_proof(r,expected,scope,egi)
  r['passed']=True
 except Exception as e:
  r['reason']=str(e).splitlines()[0][:190]
  try:r.setdefault('before',p.evaluate('proof'))
  except Exception:pass
 finally:ctx.close()
 return r
def main():
 p=argparse.ArgumentParser();p.add_argument('dist',type=Path);p.add_argument('--out',type=Path,required=True)
 m=p.add_mutually_exclusive_group(required=True);m.add_argument('--app-only',action='store_true');m.add_argument('--wasm-sha256')
 p.add_argument('--egi-sha256');p.add_argument('--standalone',type=Path)
 a=p.parse_args();root=a.dist.resolve()
 if a.egi_sha256:check(re.fullmatch('[a-f0-9]{64}',a.egi_sha256),'pin EGI SHA-256')
 if a.standalone:check(a.standalone.resolve()!=a.out.resolve() and a.standalone.is_file(),'bad standalone/output path')
 check((root/'index.html').is_file() and (root/'version.json').is_file(),'not a dist directory')
 check(not a.out.resolve().is_relative_to(root),'do not write to dist')
 if not a.app_only:check(re.fullmatch('[a-f0-9]{64}',a.wasm_sha256),'pin reviewed WASM SHA-256')
 report=dict(egi=a.egi_sha256,standalone=sha(a.standalone.read_bytes()) if a.standalone else None,productionApproved=False,scope='application control only' if a.app_only else 'application + post-commit SGR observer only',passed=False,rows=[])
 a.out.parent.mkdir(exist_ok=True,parents=True)
 def save():a.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
 save()
 with sync_playwright()as pp:
  b=pp.chromium.launch(executable_path=os.environ.get('CHROMIUM_BIN','/usr/bin/chromium'),args=['--host-resolver-rules=MAP * ~NOTFOUND','--disable-background-networking','--disable-sync'])
  report.update(browser=b.version,hashes={f.relative_to(root).as_posix():sha(f.read_bytes())for f in sorted(root.rglob('*'))if f.is_file() and f.resolve().is_relative_to(root)})
  modes=[('control',390)] if a.app_only else [('normal',390),('missing',390),('normal',1440)]
  if a.standalone:modes.append(('single',390))
  for scope,width in modes:
   r=run(b,root,scope,a.wasm_sha256,width,a.egi_sha256,a.standalone);report['rows'].append(r);save()
   print(scope,width,r.get('passed',False),r.get('reason',''),flush=True)
   if not r.get('passed'):break
  b.close()
 report['sameHistory']=len({r['disk']['textHash'] for r in report['rows'] if 'disk'in r})==1
 report['passed']=all(r.get('passed') for r in report['rows']) and report['sameHistory']
 save();return 0 if report['passed'] else 1
if __name__=='__main__':sys.exit(main())
