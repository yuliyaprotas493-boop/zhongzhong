import assert from 'node:assert/strict';
import { newCtx, parseLine, readNarrativeBlocks } from '../src/wanshi/protocol/parser.ts';

const quote='> 两条渡签夹在旧信里。';
const hidden=['> 未标记的旧思考。','[密] 未授权的内部字段。'];
const scene=[hidden[0],'灯火落在纸上。',...['正文','叙事','故事'].map(h=>'['+h+'] '+quote),hidden[1],'一根灯芯折了。'];
const f='\x60\x60\x60';
const inside=['未闭合的文档内字段。','已闭合的文档内字段。'];
const blocks=readNarrativeBlocks(scene.join('\n')+'\n'+f+'wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:inside[1]}}})+'\n'+f+'\n'+f+'wanshi-ui\n'+JSON.stringify({schema:'wanshi-composition',version:1,root:{type:'Text',props:{text:inside[0]}}}));
assert.deepEqual(blocks, [{kind:'prose',text:['灯火落在纸上。',quote,quote,quote,'一根灯芯折了。'].join('\n')}]);
const ctx=newCtx({phase:'life',messages:[]},0,true);
for (const line of scene) parseLine(line,ctx);
assert.equal(ctx.blocks.filter(b=>b.type==='think').length,1);
assert.equal(ctx.blocks.filter(b=>b.type==='choices').length,0);
assert.equal(ctx.blocks.filter(b=>b.type==='prose').map(b=>b.text).join('\n').split(quote).length-1,3);
console.log('Explicit story quotes remain prose in chat and reader; bare thoughts and closed/unclosed GenUI/private fields remain excluded.');
