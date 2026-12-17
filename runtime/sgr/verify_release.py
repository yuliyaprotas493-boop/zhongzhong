"""One mandatory regression entry point. Exit 0 only for the requested scope.
Default full SGR gate fails closed if native/WASM tools are absent; even a full pass
is NOT a production integration approval. --browser-only is explicitly partial.
"""
import argparse,json,shutil,subprocess,sys,time
from pathlib import Path
ROOT=Path(__file__).resolve().parent
p=argparse.ArgumentParser();p.add_argument('--browser-only',action='store_true');a=p.parse_args()
steps=[]
report_path=ROOT/('gate-browser.json' if a.browser_only else 'gate-full.json')
def persist(done=False):
 passed=done and all(x['status']=='pass' for x in steps)
 report_path.write_text(json.dumps({'scope':'partial browser/reference only' if a.browser_only else 'SGR standalone full gate; not production integration','productionApproved':False,'complete':done,'requestedScopePassed':passed,'steps':steps},ensure_ascii=False,indent=2))

def run(name,args,cwd=ROOT,timeout=40):
 t=time.monotonic()
 try:
  r=subprocess.run(args,cwd=cwd,capture_output=True,text=True,timeout=timeout)
  steps.append(dict(name=name,status='pass' if r.returncode==0 else 'fail',returncode=r.returncode,seconds=round(time.monotonic()-t,3),stdout=r.stdout[-24000:],stderr=r.stderr[-6000:]))
 except (OSError,subprocess.TimeoutExpired) as e:steps.append(dict(name=name,status='blocked' if isinstance(e,OSError) else 'fail',error=str(e)))
 print(steps[-1]['status'],name,flush=True);persist()
if not a.browser_only:
 if not (ROOT/'rust/Cargo.lock').is_file():steps.append(dict(name='Cargo.lock',status='blocked',error='resolve and review lockfile before full gate'))
 for tool in ('cargo','rustc','wasm-pack'):
  if not shutil.which(tool):steps.append(dict(name=tool,status='blocked',error='required executable absent'))
 if steps:
  persist(True)
  for step in steps:print(step['status'],step['name'],flush=True)
  print('NO-GO full gate; use --browser-only for partial diagnostics');sys.exit(1)
for f in ('build.py','build_history.py','build_worker_demo.py','build_scope_demo.py'):
 run(f,[sys.executable,f])
for f in ('supervision_test.mjs','change_test.mjs','history_index_test.mjs'):
 run(f,['node',f])
for f in ('r11_host_test.mjs','r18_fault_test.mjs'):
 run(f,['node','tools/'+f],ROOT/'rust')
for f in ('scope_browser_test.py','worker_browser_test.py','fault_browser_test.py','history_browser_test.py','contract_test.py'):
 run(f,[sys.executable,f])
if not a.browser_only:
 if all(shutil.which(t) for t in ('cargo','rustc','wasm-pack')):
  for name,args in [('native',['cargo','test','--locked','--all-targets']),('native-wire',['cargo','test','--locked','--all-targets','--features','wire']),('wasm-check',['cargo','check','--locked','--target','wasm32-unknown-unknown','--features','wire']),('wasm-build',['wasm-pack','build','--target','web','--out-dir','browser/pkg','--','--locked','--features','wire']),('wasm-browser',[sys.executable,'tools/r16_wasm_test.py'])]:
   run(name,args,ROOT/'rust',600)
   if steps[-1]['status']!='pass':break
passed=all(x['status']=='pass' for x in steps)
persist(True)
print('PASS requested scope' if passed else 'NO-GO requested scope');sys.exit(0 if passed else 1)
