from pathlib import Path
import re,json
root=Path(__file__).parent;base=root/'rust/browser'
def inline(name):
 s=(base/name).read_text();s=re.sub(r'^import .*?;\s*$', '',s,flags=re.M);return re.sub(r'\bexport (?=(?:async )?(?:function|class|const))','',s)
worker=inline('worker-endpoint.mjs')+'\n'+inline('worker-fixture.mjs')+'\ninstallEndpoint(self,makeFixture);'
main='\n'.join(inline(n) for n in ['compat.mjs','projection.mjs','records.mjs','worker-client.mjs','host.mjs','supervision-reference.mjs'])
s=(root/'scope-demo.template.html').read_text().replace('/* INLINE */',main).replace('/* WORKER */',json.dumps(worker,ensure_ascii=False))
(root/'scope-demo.html').write_text(s)
