import assert from 'node:assert/strict';
import {performance} from 'node:perf_hooks';
import {bareEnvelope,leadingWireEnvelope,scanFences,knownEnvelopeTag,FENCE_OPEN_RE,looksLikeEnvelopeBody,changedFenceIdentity,countEnvelopeFences,startsNextEnvelope,fenceTag} from '../src/wanshi/genui/fenceAlias.ts';
import {buildPanelContext,buildHostContext} from '../src/wanshi/genui/host/context.ts';
// Exact previous identity algorithm, as a differential oracle for small inputs.
function previousIdentity(content){
 if(bareEnvelope(content))return false;
 if(leadingWireEnvelope(content))return true;
 const lines=content.split(/\r?\n/),old=[];
 const suspected=body=>/"schema"\s*:\s*"wanshi-composition"/.test(body)||looksLikeEnvelopeBody(body);
 for(let i=0;i<lines.length;i++){
  const open=FENCE_OPEN_RE.exec(lines[i]);if(!open)continue;
  const tag=(open[1]??'').toLowerCase();let end=i+1;
  while(end<lines.length&&!/```\s*$/.test(lines[end]))end++;
  const prefix=lines.slice(i+1,end).join('\n');if(!knownEnvelopeTag(tag)&&!suspected(prefix))continue;
  const tail=lines[end]?.replace(/```\s*$/,'')??'';
  const body=prefix+(tail.trim()?(prefix?'\n':'')+tail:'');const closed=end<lines.length;
  if(!knownEnvelopeTag(tag)&&closed&&!suspected(body)){i=end;continue;}
  old.push({start:i,end:Math.min(end+1,lines.length),body,closed});i=end;
 }
 const next=[...scanFences(lines)].filter(s=>s.envelope);
 return old.length!==next.length||old.some((s,i)=>s.start!==next[i].start||s.end!==next[i].end||s.body!==next[i].body||s.closed!==next[i].closed);
}
const fence='```wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:'有效'}}})+'\n```';
let seed=613;
const rnd=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
const lines=['',' ', '正文','```js','```json','```wanshi-ui','```genui','```','{','}', '{"root":{"type":"Text"},"version":1}', 'abc "schema": "wanshi-composition"', 'x }```',fence];
for(let i=0;i<3000;i++){
 const content=Array.from({length:1+rnd(45)},()=>lines[rnd(lines.length)]).join(i%2?'\n':'\r\n');
 assert.equal(changedFenceIdentity(content),previousIdentity(content),`identity differential ${i}`);
 const preceding=content.split(/\r?\n/),line=lines[rnd(lines.length)],tag=['js','json','genui','wanshi-ui',''][rnd(5)];
 assert.equal(startsNextEnvelope(line,tag,preceding),knownEnvelopeTag(fenceTag(line))&&(knownEnvelopeTag(tag)||looksLikeEnvelopeBody(preceding.join('\n'))));
}
// 100x increase in open-label count; ordinary code cannot accidentally acquire a grant.
const ordinary=n=>Array(n).fill('```js\nconsole.log(123)').join('\n');
assert.equal(changedFenceIdentity(ordinary(100)),false);
assert.equal(changedFenceIdentity(ordinary(10000)),false);
const mixed='```js\nconsole.log(123)\n'+Array(10000).fill('```wanshi-ui\nexample').join('\n')+'\n```\n'+fence;
assert.equal(countEnvelopeFences(mixed),1);
// Legacy ambiguity under overlapping object-shaped prefixes must fail closed.
const hostile=Array(10000).fill('```js\n{').join('\n');
assert.equal(changedFenceIdentity(hostile),true);
const message={role:'assistant',protocol:2,content:fence+'\n'+fence};
const state={phase:'life',ended:false,messages:[message],character:{},dash:{items:[],people:[]},stats:{}};
const save={id:'omega06',state};
const context=(fenceIndex=0,messageId='0',now=0)=>buildPanelContext({save,genre:'wuxia',messageId,fenceIndex,now});
const granted=(index=0)=>context(index).allowedIntents.length===1;
assert.equal(granted(1),true);assert.equal(granted(2),false);
message.content=fence;assert.equal(granted(1),false);
message.compositions=[{},{}];assert.equal(granted(1),true);message.compositions=[];assert.equal(granted(1),false);
message.content=fence+'\n'+fence;assert.equal(granted(1),true);
const g1=context(1,'0',5),g2=context(1,'0',15);
assert.notEqual(g1.capabilities[0],g2.capabilities[0]);assert.equal(g2.capabilities[0].policy.expiresAt-g1.capabilities[0].policy.expiresAt,10);
state.ended=true;assert.equal(granted(),false);state.ended=false;
state.messages.push({role:'assistant',protocol:2,content:fence});assert.equal(granted(),false);assert.equal(context(0,'1').allowedIntents.length,1);
state.messages.pop();message.role='user';assert.equal(granted(),false);message.role='assistant';message.protocol=1;assert.equal(granted(),false);message.protocol=2;
state.phase='character';assert.equal(context().capabilities[0].scope,'creation');state.phase='life';
save.id='next';assert.equal(context().capabilities[0].saveId,'next');
state.stats.health=10;assert.equal(context().world.stats.health,10);state.stats.health=20;assert.equal(context().world.stats.health,20);
assert.equal(buildHostContext({save,genre:'wuxia',messageId:'0',fenceIndex:1}).allowedIntents.length,1);
// Benchmark pure count work with 100 and 1000 panels, not whole-render speed.
const long=Array(3000).fill('一行普通小说正文，保留所有字句。').join('\n')+'\n'+Array(100).fill(fence).join('\n');
message.content=long;
const repetitions=1000;
const baseline=()=>{let sum=0;for(let i=0;i<repetitions;i++)sum+=countEnvelopeFences(long);return sum;};
const current=()=>{let sum=0;for(let i=0;i<repetitions;i++)sum+=context(i%100).allowedIntents.length;return sum;};
assert.equal(current(),repetitions);
if(process.env.EGI_OMEGA06_BENCH==='1'){
 let t=performance.now();assert.equal(baseline(),repetitions*100);const oldMs=performance.now()-t;
 t=performance.now();assert.equal(current(),repetitions);const newMs=performance.now()-t;
 console.log(`INFO ${long.length} UTF-16 units, 1000 repeated full counts vs cached current authority: ${oldMs.toFixed(2)} ms vs ${newMs.toFixed(2)} ms (${(oldMs/newMs).toFixed(1)}x; not whole-render speed)`);
}

console.log('PASS Omega06: 3000 historical identity parity cases, 100x open-label scale, bounded ambiguous legacy identity, current receipt/content/phase/role/save/TTL/facts freshness, 1000 panel authority checks.');
