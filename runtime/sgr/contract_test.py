from pathlib import Path
from playwright.sync_api import sync_playwright
import json,re
p=Path(__file__).parent
records=[json.loads(l) for l in (p/'rust/fixtures/structured.jsonl').read_text().splitlines()]
assert (p/'projection.mjs').read_bytes()==(p/'rust/browser/projection.mjs').read_bytes()
# This checks correspondence of type names, not Rust compilation or runtime semantics.
rs=(p/'rust/src/component.rs').read_text(); enum=set(re.search(r'enum ComponentKind \{(.*?)\}',rs).group(1).replace(' ','').split(','))
js=(p/'projection.mjs').read_text(); tags=set(re.findall(r'(\w+):\s*\x27[^\x27]+\x27',re.search(r'const tags=\{(.*?)\};',js).group(1)))
assert enum==tags
results=[]
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
 for width in [375,900]:
  page=b.new_page(viewport={'width':width,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
  css=(p/'demo.template.html').read_text().split('<style>',1)[1].split('</style>',1)[0]
  page.set_content('<style>'+css+'</style><main><div id="out"></div></main>')
  page.add_script_tag(content=js.replace('export class Projection','window.Projection=class Projection'))
  result=page.evaluate('''(records)=>{
   let checks=0;const assert=(x,msg)=>{if(!x)throw Error(msg);checks++};const root=document.querySelector('#out');const p=new Projection(root,'1');let n=0;const send=patch=>p.receive({stamp:{epoch:'1',seq:String(++n)},frames:[{generation:'1',patches:[patch]}],state:[],topology:null});
   const convert=r=>{const {op,seq,id,parent,kind,text,...data}=r;return op==='mount'?{op,id,parent:parent||null,kind,binding:null,data:Object.keys(data).length?data:null}:op==='append'?{op,id,text}:{op,id}};
   let saved,firstOption;
   for(const record of records){send(convert(record));if(record.kind==='Option'&&!firstOption){firstOption=root.querySelector('.sgr-option');firstOption.click();saved=firstOption;}}
   assert(firstOption===root.querySelector('.sgr-option'),'stable option DOM');assert(firstOption.getAttribute('aria-pressed')==='true','selection preserved');
   assert(root.querySelectorAll('.sgr-bar').length===2,'bars');assert(root.querySelectorAll('.sgr-mappoint').length===2,'points');assert(root.querySelectorAll('.sgr-table td').length===2,'cells');assert(root.querySelectorAll('.sgr-table th').length===2,'headers');assert(root.querySelector('.sgr-stat').textContent.includes('36'),'stat');assert(root.querySelector('.sgr-range input').value==='15','range');
   send({op:'commit'});assert(p.generations.get('1').status==='committed','commit');assert(root.querySelector('.sgr-text').textContent.includes('缆绳'),'text');
   const second=root.querySelectorAll('.sgr-option')[1];second.click();assert(firstOption.getAttribute('aria-pressed')==='false'&&second.getAttribute('aria-pressed')==='true','local selection without note element');
   assert(document.documentElement.scrollWidth<=innerWidth,'width');
   let invalid=[{op:'mount',id:1,parent:null,kind:'Bar',binding:null,data:{label:'bad',value:2,max:10}},{op:'mount',id:1,parent:null,kind:'Range',binding:null,data:{label:'bad',min:0,max:10,value:11}},{op:'mount',id:1,parent:null,kind:'Stat',binding:null,data:{label:'bad',value:1.5,unit:'x'}},{op:'mount',id:1,parent:null,kind:'Stat',binding:null,data:{label:'bad',value:1,unit:'x',when:false}}];
   for(const patch of invalid){const target=document.createElement('div'),q=new Projection(target,'2');let caught=false;try{q.receive({stamp:{epoch:'2',seq:'1'},frames:[{generation:'1',patches:[patch]}],state:[],topology:null})}catch{caught=true}assert(caught&&q.cursor===0n&&target.childNodes.length===0,'atomic invalid reject');}
   return {checks,records:records.length,nodes:root.querySelectorAll('[data-id]').length};
  }''',records)
  assert not errors,errors
  results.append({'width':width,**result});page.close()
 b.close()
report={'static_kind_count':len(enum),'model_fixture_kind_count':len({r['kind'] for r in records if r['op']=='mount'}),'browser_results':results,'rust_executed':False,'fixture_source':'synthetic flat records; browser tests construct expected patches independently, do not execute Rust'}
(p/'contract-verification.json').write_text(json.dumps(report,ensure_ascii=False,indent=2));print(json.dumps(report,ensure_ascii=False,indent=2))
