"""Real Chromium receiver tests, synthetic wire fixtures; NOT Rust/WASM tests."""
from pathlib import Path
from playwright.sync_api import sync_playwright
import base64
root=Path(__file__).resolve().parents[1]
module='data:text/javascript;base64,'+base64.b64encode((root/'browser/projection.mjs').read_bytes()).decode()
with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path='/usr/bin/chromium',args=['--no-sandbox'])
    for width in (390,1280):
        page=b.new_page(viewport={'width':width,'height':844})
        page.set_content('<!doctype html><body></body>')
        result=page.evaluate('''async module=>{
          const {Projection}=await import(module);const root=document.createElement('main');document.body.append(root);let edits=[];const p=new Projection(root,'9007199254740993',(...a)=>edits.push(a));
          const m=(id,kind,parent=null,binding=null)=>({op:'mount',id,kind,parent,binding});const a=(id,text)=>({op:'append',id,text});const c=id=>({op:'close',id});const f=(generation,...patches)=>({generation:String(generation),patches});const pkt=(seq,frames=[],state=[])=>({stamp:{epoch:p.epoch,seq:String(seq)},frames,state,topology:null});const assert=(v,msg)=>{if(!v)throw Error(msg)};let tests=[];const pass=(v,msg)=>{assert(v,msg);tests.push(msg)};const rejects=(fn,msg)=>{let ok=false;try{fn()}catch{ok=true}pass(ok,msg)};
          p.receive(pkt(1,[f(1,m(1,'Toggle',null,{field:1,label:'探索',value:false,version:'0'}),c(1),{op:'commit'})]));const input=root.querySelector('input');input.focus();pass(!input.disabled,'committed toggle active');input.click();pass(edits.length===1&&edits[0][0]===1&&edits[0][1]==='0'&&edits[0][2]===true&&!input.checked,'edit uses authoritative version');
          p.receive(pkt(2,[],[{field:1,owner:'Player',value:true,version:'1'}]));pass(input.checked,'authoritative state applied');
          p.receive(pkt(3,[f(2,m(1,'Column'),m(2,'Text',1),a(2,'夜'))]));const text=root.querySelector('article[data-generation="2"] p');pass(text.textContent==='夜','partial text visible');
          const observer=new MutationObserver(()=>{});observer.observe(root,{subtree:true,childList:true,characterData:true});const packet4=pkt(4,[f(2,a(2,'🌙<script>alert(1)</script>'))]);p.receive(packet4);const mutations=observer.takeRecords();pass(mutations.length===1&&mutations[0].type==='characterData','append updates one text node');pass(root.querySelector('article[data-generation="2"] p')===text&&root.querySelector('input')===input&&input.checked,'DOM identity and selection survive append');pass(document.activeElement===input,'focus survives append');pass(!root.querySelector('script')&&text.textContent.includes('<script>'),'HTML remains literal');pass(p.receive(packet4)==='duplicate'&&text.textContent.match(/🌙/gu).length===1,'duplicate idempotent');
          rejects(()=>p.receive(pkt(6,[f(2,a(2,'missing'))])),'gap rejected');pass(p.cursor===4n,'gap leaves cursor');
          rejects(()=>p.receive(pkt(5,[f(2,a(2,'must not appear'),m(9,'Text',999))])),'invalid packet rejected');pass(!text.textContent.includes('must not appear')&&p.cursor===4n,'preflight prevents partial mutation');
          p.receive(pkt(5,[f(3,m(1,'Title'),a(1,'独立'))]));p.receive(pkt(6,[f(2,{op:'abort'}),f(3,c(1),{op:'commit'})]));pass(!root.querySelector('article[data-generation="2"]')&&root.querySelector('article[data-generation="3"]').textContent==='独立','local abort preserves other branch');pass(input.checked&&document.activeElement===input,'player state and focus survive abort');
          rejects(()=>p.receive(pkt(7,[f(3,a(1,'late'))])),'terminal generation rejects append');
          rejects(()=>p.receive({...pkt(7),stamp:{epoch:'1',seq:'7'}}),'epoch mismatch rejected');
          p.receive(pkt(7,[f(4,m(1,'Toggle',null,{field:1,label:'重复绑定',value:false,version:'0'}))]));const second=root.querySelector('article[data-generation="4"] input');pass(second.disabled&&second.checked,'provisional control disabled and current state used');p.receive(pkt(8,[f(4,{op:'abort'})]));pass(p.bindings.get(1).size===1,'abort releases binding');
          observer.disconnect();return tests;
        }''',module)
        print(f'{width}px: {len(result)} assertions passed: '+', '.join(result)); page.close()
    b.close()

