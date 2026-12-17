"""Actual file:// smoke check for the self-contained build. Only the local document is allowed."""
import sys,os,json
from playwright.sync_api import sync_playwright
import m18_generation as test
from m18_generation import f
base=f.render
def file_render(br,mode,**kwargs):
 c,p,calls,leaks,errs=base(br,'single',**kwargs)
 url=f.standalone.as_uri()
 p.route(url,lambda r:r.continue_())
 p.goto(url,wait_until='domcontentloaded')
 assert p.url==url
 return c,p,calls,leaks,errs
if __name__=='__main__':
 f.render=file_render
 results=[]
 with sync_playwright() as pw:
  b=pw.chromium.launch(executable_path=f.browser,args=['--no-sandbox','--disable-background-networking'])
  for scenario in sys.argv[3:] or ['start:length','native:401','manual:401','life:cut','life:429','life:stop']:
   out=test.one(b,'single',scenario)
   out['build']='file://';results.append(out)
   print(json.dumps(out,ensure_ascii=False),flush=True)
  b.close()
 assert results and all(r['passed'] for r in results)

