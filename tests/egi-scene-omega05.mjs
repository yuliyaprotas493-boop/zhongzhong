import assert from 'node:assert/strict';
import { RecoveryPass, RecoveryFenceIndex, RECOVERY_LIMITS } from '../src/wanshi/genui/fallback/recoveryPass.ts';
import { GenuiMessageStream } from '../src/wanshi/genui/messageKernel.ts';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { InpageSession } from '../src/wanshi/inpage/session.ts';
import { checkComposition } from '../src/wanshi/genui/validation/index.ts';
import { renderComposition } from '../src/wanshi/genui/renderer/index.ts';
globalThis.__RUST_GENUI_ENABLED__=false;
const env=root=>({schema:'wanshi-composition',version:1,root});
const fence=root=>'```wanshi-ui\n'+JSON.stringify(env(root))+'\n```';
const col=(...children)=>({type:'Column',children});
const text=t=>({type:'Text',props:{text:t}});
const bad={type:'Unknown'};
const local={...col({type:'Slider',props:{name:'数量',min:0,max:10,step:1},bind:{value:{state:'q'}}},{type:'Metric',props:{label:'数量'},bind:{value:{state:'q'}}}),state:{q:3}};
const raw=fence(col(text('原始摘录'),local,bad));
const normal=fence(text('有效后作'));
const source=Array.from({length:40},()=>raw).join('\n')+'\n'+normal+'\n尾文。';
const index=new RecoveryFenceIndex(source);
assert.ok(index.matches(raw,39));assert.ok(index.matches(raw,0));assert.ok(!index.matches(raw,40));assert.ok(index.matches(normal,40));index.close();assert.ok(!index.matches(raw,0));
const pass=new RecoveryPass(source);
assert.equal(pass.read(source+'x',raw,0),undefined);
for(let i=0;i<40;i++)assert.equal(!!pass.read(source,raw,i),i<RECOVERY_LIMITS.attempts);
assert.equal(pass.usage.attempts,RECOVERY_LIMITS.attempts);assert.equal(pass.usage.chars,raw.length*RECOVERY_LIMITS.attempts);
assert.equal(pass.read(source,raw,0),undefined);for(let i=0;i<RECOVERY_LIMITS.checks;i++)assert.ok(pass.takeCheck());assert.ok(!pass.takeCheck());pass.close();assert.ok(!pass.read(source,raw,0));
const large=fence(col(text('x'.repeat(240000)),bad));const largeSource=Array(5).fill(large).join('\n');const bytes=new RecoveryPass(largeSource);
for(let i=0;i<5;i++)assert.equal(!!bytes.read(largeSource,large,i),i<4);assert.equal(bytes.usage.attempts,4);assert.ok(bytes.usage.chars<=RECOVERY_LIMITS.chars);
let writes=0,actions=0;
function run(input,chunks){
 const message={role:'assistant',protocol:2,wireFraming:2,wireNormalization:1,content:input};
 const state={phase:'life',genre:'wuxia',step:1,character:{姓名:'林叶'},stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},messages:[message],decisions:[],dash:{items:[],people:[]},chronicle:{},chronicleTurns:0,ended:false,tujian:{entries:{},ladders:{}}};
 const ctx=newCtx(state,0),host={save:{id:'omega05',state},genre:'wuxia',messageId:'0',mode:'live',storage:{getItem:()=>null,setItem:()=>writes++,removeItem:()=>writes++},isVisible:()=>true,onIntent:()=>actions++};
 const before=JSON.stringify(state),stream=new GenuiMessageStream(ctx,host);
 if(chunks){for(const c of chunks)stream.push(c);stream.push('',true);}else stream.processCompleteMessage(input);
 assert.equal(JSON.stringify(state),before);
 // 节点级修剪成功时根本不进恢复岛：recoveryPass 不创建、不消耗预算；
 // 真整树失败走恢复时，pass 必须已耗尽关闭（不留迟到恢复入口）。
 assert.ok(!stream.recoveryPass||stream.recoveryPass.exhausted);
 return {stream,ctx,state,host,message,parts:stream.compositions};
}
// 40 个带未知节点的围栏现在逐个修剪挂载（未知节点剪掉、本地子树保留），
// 不再整树失败、不再走恢复岛预算，后作与尾文照常独立保留。
const many=run(source);assert.equal(many.stream.fenceFailed,false);assert.equal(many.stream.recoveryPass,undefined);
assert.equal(many.parts.filter(p=>p.isolatedRecovery).length,0);
assert.equal(many.parts.filter(p=>p.kind==='composition').length,41);
assert.deepEqual(many.parts.map(p=>p.fenceIndex),Array.from({length:41},(_,i)=>i));
for(const p of many.parts.slice(0,40)){const s=JSON.stringify(p.spec);assert.ok(s.includes('原始摘录')&&s.includes('"Slider"')&&s.includes('"Metric"'),'pruned fence lost sibling/local subtree');assert.ok(!s.includes('"Unknown"'),'unknown node survived pruning');}
assert.match(many.ctx.blocks.map(b=>b.text).join('\n'),/尾文。/);assert.equal(many.ctx.blocks.filter(b=>b.text?.includes('原始摘录')).length,0);
const wide=fence(col(...Array.from({length:55},()=>({type:'Grid',props:{},children:[bad]})),local));
const hostile=Array(5).fill(wide).join('\n')+'\n'+raw+'\n'+normal+'\n尾文。';
const result=run(hostile);assert.equal(result.stream.fenceFailed,false);assert.equal(result.stream.recoveryPass,undefined,'pruned hostile fences consumed recovery budget');
assert.equal(result.parts.filter(p=>p.isolatedRecovery).length,0);assert.equal(result.parts.filter(p=>p.kind==='composition').length,7);
assert.ok(result.parts.some(p=>p.kind==='composition'&&p.fenceIndex===6));
assert.match(result.ctx.blocks.map(b=>b.text).join('\n'),/尾文。/);
const snap=r=>JSON.stringify([r.ctx.blocks.map(b=>b.text),r.parts.map(p=>[p.kind,p.fenceIndex,p.isolatedRecovery,p.spec]),r.stream.recoveryPass?.usage??null,r.stream.fenceFailed]);
let seed=15;for(let i=0;i<20;i++){const chunks=[];for(let at=0;at<hostile.length;){seed=(Math.imul(seed,1664525)+1013904223)>>>0;const n=1+seed%500;chunks.push(hostile.slice(at,at+n));at+=n;}assert.equal(snap(run(hostile,chunks)),snap(result));}
// 单个未知节点围栏：修剪后正常挂载，不再是隔离恢复岛。
const single=run(raw);assert.equal(single.stream.fenceFailed,false);assert.equal(single.parts.filter(p=>p.isolatedRecovery).length,0);
assert.equal(single.parts.filter(p=>p.kind==='composition').length,1);
assert.ok(!JSON.stringify(single.parts[0].spec).includes('"Unknown"'));
// 真整树失败（宿主 data guard 无从解析）仍走恢复岛：guard 按钮不进岛，
// 岛内本地事件在原文/存档身份变化或本局结束后必须被拦，且零宿主写。
const guardBad={type:'Button',props:{label:'确认',action:{type:'submitIntent',value:'确认行动'}},bind:{disabled:{data:'stats.missing'}}};
const islandRaw=fence(col(text('原始摘录'),local,guardBad));
const r=run(islandRaw),island=r.parts.find(p=>p.isolatedRecovery);assert.ok(island);assert.equal(r.stream.fenceFailed,true);
assert.ok(r.ctx.blocks.some(b=>b.text.includes('原始摘录')),'readable excerpt lost');
assert.ok(!JSON.stringify(island.spec).includes('"Button"'),'guard Button recovered into island');
const draw=island.vnode.children[1].children.default()[0].type.setup();
function find(n,name){if(!n||typeof n!=='object')return;if(n.type?.name===`Genui${name}`)return n;for(const c of Array.isArray(n.children)?n.children:n.children?.default?.()??[]){const v=find(c,name);if(v)return v;}}
const emit=v=>find(draw(),'Slider').props.onAction({component:'Slider',prop:'value',value:v,userInitiated:true});const current=()=>find(draw(),'Metric').props.value;
assert.equal(current(),3);emit(5);assert.equal(current(),5);r.message.content+='变化';emit(7);assert.equal(current(),5);r.message.content=islandRaw;r.state.ended=true;emit(8);assert.equal(current(),5);r.state.ended=false;r.host.save.id='new';emit(9);assert.equal(current(),5);
// Validation-only sessions revoke their grants, without touching the real render.
const destroyed=[];const destroy=InpageSession.prototype.destroy;InpageSession.prototype.destroy=function(){destroy.call(this);destroyed.push(this);};
try{
 const spec=env(text('正常'));const runtime={mode:'live',allowedIntents:['确认'],onIntent:()=>actions++};
 assert.ok(checkComposition(spec,{},runtime,{submission:false}).ok);assert.equal(destroyed.length,1);assert.equal(destroyed[0].destroyed,true);assert.equal(destroyed[0].dispatchIntent('确认'),false);
 const shown=renderComposition(spec,'',runtime);assert.ok(shown.ok);assert.equal(shown.session.isLive,true);assert.equal(destroyed.length,1);shown.session.destroy();
}finally{InpageSession.prototype.destroy=destroy;}
assert.equal(writes,0);assert.equal(actions,0);
console.log('PASS Omega05: RecoveryPass shared admission limits (direct), 40 pruned fences mount without consuming recovery budget, 20 randomized multi-fault streams, true-failure island late local events blocked, validation session disposal, independent subsequent works, zero host writes/actions (mock Vue).');
