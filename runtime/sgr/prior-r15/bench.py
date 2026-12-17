from pathlib import Path
from playwright.sync_api import sync_playwright
import json, statistics
p=Path(__file__).parent
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox']);page=b.new_page();page.set_content((p/'demo.html').read_text());page.wait_for_selector('.sgr-toggle input');
 r=page.evaluate('''async source=>{
 const u=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));const {Projection:Old}=await import(u);URL.revokeObjectURL(u);const {Projection:New,timeline,pack}=window.__r15;
 const m=(id,kind,parent=null,data=null)=>({op:'mount',id,kind,parent,binding:null,data});const a=(id,text)=>({op:'append',id,text});const c=id=>({op:'close',id});const f=(g,patches)=>({generation:String(g),patches});const packet=(seq,frames)=>({stamp:{epoch:'1',seq:String(seq)},frames,state:[],topology:null});
 function create(P){const root=document.createElement('div');return {root,proj:new P(root,'1')}}
 function textCase(P,n,history=0){const {root,proj}=create(P);for(let i=1;i<=history;i++)proj.receive(packet(i,[f(i,[m(1,'Text'),a(1,'既有正文'),c(1),{op:'commit'}])]));const g=history+1;proj.receive(packet(g,[f(g,[m(1,'Text')])]));const node=root.lastElementChild.firstElementChild.firstChild;const p=packet(g+1,[f(g,Array.from({length:n},()=>a(1,'字')))]);return {root,proj,node,p,g}}
 function selectionCase(P,n){const {root,proj}=create(P);const patches=[m(1,'Choice')];for(let i=0;i<n;i++)patches.push(m(i+2,'Option',1,{label:'选项'+i}),c(i+2));patches.push(c(1),{op:'commit'});proj.receive(packet(1,[f(1,patches)]));return {root,options:[...root.querySelectorAll('button')]}}
 function textRun(P,n,rounds,history=0){let elapsed=0;for(let i=0;i<rounds;i++){const x=textCase(P,n,history);const t=performance.now();x.proj.receive(x.p);elapsed+=performance.now()-t;if(x.node.data!=='字'.repeat(n))throw Error('text differs');}return elapsed/rounds}
 function choiceRun(P,n,rounds,observe=false){const x=selectionCase(P,n);x.options[0].click();const observer=observe?new MutationObserver(()=>{}):null;observer?.observe(x.root,{subtree:true,attributes:true,attributeFilter:["aria-pressed"]});const t=performance.now();for(let i=0;i<rounds;i++){x.options[(i+1)%n].click();if(observer)observer.takeRecords();}const elapsed=performance.now()-t;observer?.disconnect();if(x.options.filter(e=>e.getAttribute('aria-pressed')==='true').length!==1)throw Error('selection');return elapsed/rounds}
 function changes(P,n,choice=false){if(choice){const x=selectionCase(P,n);x.options[0].click();const obs=new MutationObserver(()=>{});obs.observe(x.root,{subtree:true,attributes:true,attributeFilter:['aria-pressed']});x.options[1].click();return obs.takeRecords().length;}const x=textCase(P,n);const obs=new MutationObserver(()=>{});obs.observe(x.root,{subtree:true,characterData:true});x.proj.receive(x.p);return obs.takeRecords().length;}
 function scene(P){const {root,proj}=create(P);const frames=timeline();let seq=1;for(let i=0;i<frames.length;i+=12)proj.receive(packet(seq++,pack(frames.slice(i,i+12))));return root.innerHTML;}
 const equal=scene(Old)===scene(New);if(!equal)throw Error('scene mismatch');
 const checks=[];function check(name,fn){fn();checks.push(name)}
 check('atomic invalid suffix',()=>{const x=textCase(New,1);x.p.frames[0].patches.push(a(1,''));let rejected=false;try{x.proj.receive(x.p)}catch{rejected=true}if(!rejected||x.proj.cursor!==1n||x.node.data!=='')throw Error('atomic')});
 check('limit atomic',()=>{const x=textCase(New,2001);let rejected=false;try{x.proj.receive(x.p)}catch{rejected=true}if(!rejected||x.proj.cursor!==1n||x.node.data!=='')throw Error('limit')});
 check('duplicate',()=>{const x=textCase(New,20);x.proj.receive(x.p);if(x.proj.receive(x.p)!=='duplicate'||x.node.data.length!==20)throw Error('dup')});
 check('closed node',()=>{const x=textCase(New,1);x.proj.receive(packet(2,[f(1,[c(1),{op:'commit'}])]));let rejected=false;try{x.proj.receive(packet(3,[f(1,[a(1,'x')])]))}catch{rejected=true}if(!rejected)throw Error('closed')});
 check('mixed packet fallback',()=>{const x=textCase(New,1);x.p.frames[0].patches.push(c(1),{op:'commit'});x.proj.receive(x.p);if(x.node.data!=='字'||x.proj.generations.get('1').status!=='committed')throw Error('mixed')});
 check('long history isolated',()=>{const x=textCase(New,32,500);const first=x.root.firstElementChild;x.proj.receive(x.p);if(first!==x.root.firstElementChild||x.root.children.length!==501||x.node.data.length!==32)throw Error('history')});
 check('multiple fields keep scope',()=>{const x=selectionCase(New,100);x.options[0].click();x.options[99].click();x.options[99].click();if(x.options[0].getAttribute('aria-pressed')!=='false'||x.options[99].getAttribute('aria-pressed')!=='true')throw Error('selection')});
 check('utf16 length',()=>{const x=textCase(New,1);x.p.frames[0].patches=[a(1,'𠮷'),a(1,'🙂')];x.proj.receive(x.p);if(x.node.data!=='𠮷🙂'||x.proj.generations.get('1').nodes.get(1).units!==4)throw Error('unicode')});
 const scenarios=[['text_1',P=>textRun(P,1,800)],['text_32',P=>textRun(P,32,400)],['text_1500',P=>textRun(P,1500,80)],['choice_100',P=>choiceRun(P,100,1500)],['choice_100_observed',P=>choiceRun(P,100,1500,true)]];
 const samples={};for(const [name,run] of scenarios){run(Old);run(New);samples[name]=[];for(let i=0;i<7;i++){const out={};for(const [key,P] of i%2?[['new',New],['old',Old]]:[['old',Old],['new',New]])out[key]=run(P);samples[name].push(out)}}
 return {equal,checks,samples,mutations:{text1500:[changes(Old,1500),changes(New,1500)],choice100:[changes(Old,100,true),changes(New,100,true)]}};
 }''',(p/'baseline/projection.mjs').read_text());b.close()
for k,v in r['samples'].items():
 old=statistics.median(x['old'] for x in v);new=statistics.median(x['new'] for x in v);r.setdefault('medians',{})[k]={'old_ms':old,'new_ms':new,'speedup':old/new if new else None}
(p/'bench.json').write_text(json.dumps(r,ensure_ascii=False,indent=2));print(json.dumps({k:v for k,v in r.items() if k!='samples'},ensure_ascii=False,indent=2))
