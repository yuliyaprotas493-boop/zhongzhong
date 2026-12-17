// node --experimental-transform-types --loader ./tests/s-series-resolve.mjs tests/partial-history.mjs
import assert from 'node:assert/strict';
import { modelHistoryText } from '../src/wanshi/core/kernel/proseFraming.ts';
import { previousStory } from '../src/wanshi/core/kernel/turnRead.ts';
const storage = new Map();
globalThis.localStorage={getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,String(v)),removeItem:k=>storage.delete(k)};
globalThis.fetch=async()=>{throw Error('outside network disabled')};
const {Engine}=await import('../src/wanshi/core/engine.ts');
const {getApis,setBudgetMode}=await import('../src/wanshi/core/storage.ts');
const {newGameState}=await import('../src/wanshi/types.ts');
const {stampNewMessage}=await import('../src/wanshi/core/messageIdentity.ts');
const {GAME_TOOL_REGISTRATIONS}=await import('../src/wanshi/core/kernel/toolRegistry.ts');
const {summarizeRound}=await import('../src/wanshi/core/historySummary.ts');
const role='[角色] 道号 :: 未签认名号XS493';
const user={role:'user', content:JSON.stringify({当前阶段:'人生 · 自由修仙', 玩家输入:'把信带回去。'})};
const fence=String.fromCharCode(96).repeat(3);
const interrupted=content=>Object.freeze({role:'assistant',content,silent:true});
for(const s of ['雨还没有停','窗前。他写道：'+role,'> '+role,'「'+role+'」','［来人］从桥头走过。','【眉批】待校','[章] 雪天','[正文] 这是我的信。',fence+'text\n'+role, fence+'x\n'+role, '~~~~\n'+role, fence+fence+'\n'+fence+'\n'+role,'\n'+role+'\n','\r\n'+role+'\r\n']) {
 assert.equal(modelHistoryText(interrupted(s)),s,s);
}
for(const s of [role,'[时] 推进0.5天','[状] 身体:+2','- [角色] 姓名 :: 林','【角色】 姓名 :: 林','[账] 甲','[卷宗] 乙','[摘要] 变化 :: 霜落','·[摘要] 变化 :: 未确认','-[摘要] 钩子 :: 未确认']) {
 const prefix='借书卡还在。\n'+fence+'text\n'+role+'\n'+fence+'\r\n';
 const part=interrupted(prefix+s);
 assert.equal(modelHistoryText(part),prefix);
 assert.equal(previousStory([part,user],0),prefix);
 assert.equal(modelHistoryText({...part,role:'user'}),prefix+s);
 assert.equal(modelHistoryText({...part,silent:false}),prefix+s);
 assert.equal(modelHistoryText(interrupted(prefix+s+'\n')),prefix+s+'\n');
}
const st0=newGameState('social-mystery');
st0.phase='life';
st0.messages=[{...user,round:1},{...interrupted('门没关。\n'+role),round:1}];
const read=GAME_TOOL_REGISTRATIONS.find(r=>r.name==='read_history').handler;
const old=read(st0,{round:1},{});
assert.ok(old.includes('门没关。')&&!old.includes('未签认名号XS493'),old);
st0.messages[1]={...interrupted('门没关。\n[摘要] 决定 :: 只等一等 | 承诺 :: 无 | 钩子 :: 无 | 变化 :: 未签认名号XS493'),round:1};
assert.ok(!JSON.stringify(summarizeRound(st0,1)).includes('未签认名号XS493'));
setBudgetMode('35k');
const api={id:'fixture',name:'mock',url:'https://compaction.invalid/v1',key:'fixture',enabled:true,model:'one',models:[{id:'one',enabled:true,toolUse:false}]};
Object.assign(getApis(),{items:[api],activeId:api.id});
const noop=()=>{},clean='陆青尚未作出本轮行动。'.repeat(210);
const st=newGameState('social-mystery');
st.phase='life';st.step=2;st.character={姓名:'陆青'};
const push=(role,content,silent=false)=>st.messages.push(stampNewMessage(st,{role,content,silent,...(role==='assistant'?{protocol:2}:{})}));
push('assistant',clean+'\n'+role,true);
push('user','沿江走。');push('assistant','桥头还有一盏灯。');
push('user','过桥看看。');push('assistant','船带来一封信。');
const sent=[],errors=[],done=[];
globalThis.fetch=async(url,opts)=>{
 assert.equal(url,api.url+'/chat/completions');
 const body=JSON.parse(opts.body);sent.push(body);
 if(!body.stream)return Response.json({choices:[{message:{content:'陆青尚未行动。'}}]});
 return new Response('data: '+JSON.stringify({choices:[{index:0,delta:{content:'信到了。'},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
};
const e=new Engine({onThinkToken:noop,onDelta:noop,onStatus:noop,onThinking:noop,onClearThinking:noop,onPhase:noop,
 onNotice:noop,onError:s=>errors.push(s),onDone(_raw,complete,_i,save){done.push(complete);if(complete) save?.()}});
await e.send(st,'拆开信。',{slotId:'unclosed-fact',logicalId:Symbol(),allowRetry:false});
await new Promise(setImmediate);
assert.deepEqual(errors,[]);assert.deepEqual(done,[true]);
assert.equal(st.messages[0].content,clean+'\n'+role,'archive mutated');
assert.equal(sent.length,2);
assert.ok(sent.some(p=>p.stream===true));
assert.ok(sent.some(p=>p.stream===false && p.messages[0].content.includes(clean)),'real compaction not exercised');
assert.ok(!JSON.stringify(sent).includes('未签认名号XS493'),'unclosed fact in model or compactor request');
console.log('PASS partial history: role, prior, quotes, fences, archive, read_history, local summary and actual Engine compaction (2 local requests)');

