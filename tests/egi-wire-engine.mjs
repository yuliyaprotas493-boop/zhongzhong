// Real Engine integration gate. No external network or player saves; actual project dependencies required.
import assert from 'node:assert/strict';
const memory=new Map();
globalThis.localStorage={getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v)),removeItem:k=>memory.delete(k)};
globalThis.fetch=()=>{throw Error('external network forbidden')};
const {Engine}=await import('../src/wanshi/core/engine.ts');
const {getApis, switchApi}=await import('../src/wanshi/core/storage.ts');
const api=getApis();
const seed=()=>({genre:'social-mystery',phase:'life',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[{role:'assistant',protocol:2,content:'天已亮。'}],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}});
const packet=(delta,finish_reason=null)=>({choices:[{index:0,delta,finish_reason}]});
const line=p=>'data: '+JSON.stringify(p)+'\r\n\r\n';
const multiline=p=>JSON.stringify(p,null,2).split('\n').map(x=>'data: '+x).join('\r\n')+'\r\n\r\n';
const done='data: [DONE]\r\n\r\n';
const prose='我们在渡口停下。🐲';
for(const scenario of ['multiline','ndjson','ndjson-error','mixed-framing','truncated','unknown-finish','unfinished-tool','switch','aba','new-model']){
 const cfg={id:'fixture',name:'mock',url:'https://egi-wire.invalid/v1',key:'offline',enabled:true,model:'one',models:[{id:'one',enabled:true},{id:'two',enabled:true}]};
 if(scenario==='new-model')cfg.model='two';
 api.items=[cfg,{...cfg,id:'fixture-backup',model:'two'}];api.activeId=cfg.id;
 let requests=0,visible='',results=[],errors=[],reasoning='';
 const st=seed(),empty=()=>{};
 const engine=new Engine({onDelta:s=>{visible+=s;if(scenario==='switch')api.items[0].model='two';if(scenario==='aba'){assert.equal(switchApi('fixture-backup'),true);assert.equal(switchApi(cfg.id),true);}},onThinkToken:s=>reasoning+=s,onStatus:empty,onThinking:empty,onClearThinking:empty,onPhase:empty,onNotice:empty,onError:s=>errors.push(s),onDone:(raw,complete,_i,note)=>{results.push({raw,complete});if(complete)note?.();}});
 globalThis.fetch=async(url,opts)=>{
  assert.ok(url.startsWith(cfg.url+'/'));assert.equal(++requests,1);const body=JSON.parse(opts.body);assert.equal(body.model,scenario==='new-model'?'two':'one');
  let wire=multiline(packet({reasoning:'先想一想'}))+multiline(packet({content:[{type:'text',text:prose}]}));
  if(scenario==='truncated')wire+= 'data: {"choices":';
  else if(scenario==='unknown-finish')wire+=line(packet({},'unknown'))+done;
  else if(scenario==='unfinished-tool')wire+=line(packet({tool_calls:[{index:0,id:'c',function:{name:'tj_upsert_state',arguments:'{"name":"身体","value":"1"}'}}]}))+done;
  else wire+=line(packet({},'stop'))+done;
  if(scenario==='ndjson'||scenario==='ndjson-error'||scenario==='mixed-framing') {
   const bare=p=>JSON.stringify(p)+'\r\n';
   wire=bare(packet({reasoning:'先想一想'}))+bare(packet({content:[{type:'text',text:prose}]}));
   if(scenario==='ndjson-error')wire+=bare({type:'error'})+bare(packet({},'stop'));
   else if(scenario==='mixed-framing')wire+=line(packet({},'stop'))+done;
   else wire+=bare(packet({},'stop'))+'[DONE]\r\n';
  }
  return new Response(new ReadableStream({start(c){const bytes=new TextEncoder().encode(wire);for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.slice(i,i+7));c.close();}}));
 };
 await engine.send(st,'我停下来看看。',{slotId:'egi-wire-'+scenario,logicalId:Symbol(),allowRetry:true});
 assert.equal(engine.streaming,false,scenario);assert.equal(results.length,1,scenario);assert.equal(requests,1,scenario);
 const good=['multiline','ndjson','new-model'].includes(scenario);
 assert.equal(results[0].complete,good,scenario);assert.equal(st.stats.health,60,scenario);
 if(good){assert.equal(visible,prose);assert.equal(reasoning,'先想一想');assert.equal(errors.length,0);assert.ok(results[0].raw.includes(prose));}
 else {assert.ok(errors.length,scenario);if(scenario==='switch'||scenario==='aba')assert.equal(results[0].raw,'');}
 console.log('PASS Engine mock gateway:',scenario);
}
