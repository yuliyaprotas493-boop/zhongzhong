// bun tests/history_projection.mjs [REFERENCE=/absolute/D optional]. No network, model, or real saves.
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import * as next from '../src/wanshi/core/historySummary.ts';
const old = process.env.REFERENCE
  ? await import(resolve(process.env.REFERENCE, 'src/wanshi/core/historySummary.ts')) : next;
const digest=createHash('sha256');
let checks=0;
function compare(st,start) {
  const before=JSON.stringify(st);
  const full=old.coveredAssistantIndices(st);
  const lines=old.historySummaryLines(st);
  const win=full.filter(i=>i>=start);
  assert.deepEqual(next.coveredAssistantIndices(st),full);
  assert.deepEqual(next.coveredAssistantIndices(st,start),win);
  if(st.messages.length<76)assert.deepEqual(next.coveredAssistantIndicesFullScan(st),full);
  assert.deepEqual(next.historySummaryLines(st),lines);
  assert.equal(JSON.stringify(st),before);
  digest.update(JSON.stringify([start,lines,full]));
  checks++;
}
let seed=20261214;
const pick=n=>Math.floor(((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296)*n);
const alphabet=['旧港','甲','。','\\','"','😀','\u0000','𠮷','\udbff','\udc00','\udbff\udbff','沿用','无','#1已还','新承诺：','；','\u2028'];
const txt=()=>Array.from({length:1+pick(36)},()=>alphabet[pick(alphabet.length)]).join('');
for(let j=0;j<130;j++) {
  const st={messages:[],historySummaries:{}};
  const n=[4,5,20,41,78,80,100,107,174,277][j%10]+pick(4);
  if(j%7===1)st.timeline={boundary:pick(2*n)};
  for(let i=1;i<=n;i++) {
    const input=j%6===0?'取信':j%6===1?('甲'.repeat(198)+'😀'):txt().repeat(1+pick(3));
    const info=j%6===0?'': '\n[摘要] 承诺 :: '+txt()+' | 钩子 :: '+txt()+' | 变化 :: '+txt();
    const a={role:'user',content:JSON.stringify({当前阶段:pick(11)?'人生 · 自由行动':'创角',玩家输入:input})};
    const b={role:'assistant',content:'灯熄了。'+info};
    if(!pick(29))a.turnKind=b.turnKind='meta';
    if(!pick(19))st.messages.push({role:'assistant',content:'独白。'});
    st.messages.push(a,b);
    const k=st.messages.length-1, r=old.summarizeRoundFullScan(st,k);
    if(!r)continue;
    if(j%6===0)r.v=1;
    if(!pick(9))delete r.trunc;
    if(!pick(16))r.fingerprint='x';
    st.historySummaries[k]=r;
  }
  if(j%2===0)st.messages.push({role:'user',content:'{}'});
  if(j%15===0)delete st.historySummaries;
  const window=()=>Math.max(0,st.messages.length-24-pick(6));
  compare(st,window());
  if(j%4===0) {
    const mid=st.messages.length>>1;
    st.messages[mid]={...st.messages[mid],content:'替换消息'};
    compare(st,window());
    st.messages.length=mid;
    compare(st,window());
  }
}
const summary=digest.digest('hex');
console.log(JSON.stringify({checks,summary,reference:old!==next}));

// Golden digest from the unmodified D implementation, including all truncation notices.
assert.equal(summary,'f36b9cda880e9924b1d7d4e97b53078b4a239d731f903a154b78dab3ac537297');
