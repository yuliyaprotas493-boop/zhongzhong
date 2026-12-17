globalThis.__RUST_GENUI_ENABLED__=false; globalThis.__EGI_RUST_ENABLED__=false; globalThis.__SGR_AUDIT_ENABLED__=false; globalThis.__BUILD_ID__='test'; globalThis.__HOME_GENRES__=[];
import { readFileSync } from 'node:fs';
import { newCtx } from '../src/wanshi/protocol/parser.ts';
import { GenuiMessageStream, parseAssistantV2Compositions } from '../src/wanshi/genui/messageKernel.ts';
const raw = readFileSync(process.argv[2], 'utf8');
const state = { phase:'character', genre:'xianxia', step:1, character:{}, stats:{health:60,wealth:30,mood:60,wisdom:40,bond:30},
 messages:[{role:'assistant',content:'山门初启。',protocol:2},{role:'user',content:'开始'}],
 decisions:[], dash:{items:[],people:[]}, chronicle:{}, chronicleTurns:0, ended:false, tujian:{entries:{},ladders:{}} };
const ctx = newCtx(state, 1);
const stream = new GenuiMessageStream(ctx, undefined, false, true, true, true);
for (let i=0;i<raw.length;i+=400) stream.push(raw.slice(i,i+400), false, true);
stream.push('', true);
console.log('deferred', stream.deferredComposition, 'fenceFailed', stream.fenceFailed, 'comps', stream.compositions?.length, 'blocks', ctx.blocks.map(b=>b.type));
state.messages.push({role:'assistant',content:raw,protocol:2,wireFraming:2});
const host = { save:{id:'one',state}, genre:'xianxia', messageId:'2', mode:'live', isVisible:()=>true, onIntent:()=>{} };
try {
  const mounted = parseAssistantV2Compositions(raw, newCtx(structuredClone(state), 2), host, true, stream.morphHandoff());
  console.log('mounted failed', mounted.failed, 'failedIdx', mounted.failedIndices, 'comps', mounted.compositions.map(c=>c.kind+':'+(c.spec?.root?.type)), 'blocks', mounted.blocks.map(b=>b.type));
} catch(e) { console.log('mount throw', e.stack); }
