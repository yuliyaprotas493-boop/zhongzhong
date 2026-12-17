"""Metadata check only. Requires independently trusted, immutable local dependencies."""
import json,sys
from pathlib import Path
def check(ok, reason):
 if not ok:sys.exit(reason)
def load(path):return json.loads(Path(path).read_text(encoding='utf-8'))
manifest=load('package.json')
locked=load('package-lock.json')['packages']
present=load('node_modules/.package-lock.json')['packages']
for group in ('dependencies','devDependencies','optionalDependencies'):
 check(manifest.get(group,{})==locked[''].get(group,{}),'lock drift '+group)
for name,entry in locked.items():
 if name and not entry.get('optional'):check(name in present,'missing '+name)
for name,entry in present.items():
 check(name in locked and name.startswith('node_modules/') and '..' not in Path(name).parts and not entry.get('link'),'unknown dependency')
 for attr in ['version','integrity','resolved']:
  check(entry.get(attr)==locked[name].get(attr),'metadata drift '+name+' '+attr)
 check(entry.get('integrity') or locked[name].get('inBundle'),'missing integrity '+name)
 check(load(Path(name)/'package.json')['version']==entry['version'],'version drift '+name)
print('Preinstalled dependency metadata matches lock:',len(present),'entries. No install attempted; this is not an integrity attestation.')
