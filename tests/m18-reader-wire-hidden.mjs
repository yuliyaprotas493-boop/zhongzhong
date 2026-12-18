import assert from 'node:assert/strict';
import {newCtx,parseLine,readNarrativeBlocks} from '../src/wanshi/protocol/parser.ts';
import {readChapters} from '../src/wanshi/core/chapters.ts';
import {parseSummaryBlock} from '../src/wanshi/core/historySummary.ts';
import {setOpenOutputOverride} from '../src/wanshi/core/openOutputConfig.ts';
import {newGameState} from '../src/wanshi/types.ts';

const rows=[
 '[章] 1 :: 瓦声',
 '窗沿下响了两声。',
 '[摘要] 决定 :: 没开门 | 承诺 :: 无 | 钩子 :: 无 | 变化 :: 留下那一页。',
 '- 【险】 danger=ordinary retreat=open',
 '• [果] {"summary":"收下了纸页"}',
 '[界] {"move":"anchor","reason":"进入回廊"}',
 '我把那张写着［摘要］的纸塞进抽屉。',
 '[新奇标记] 驼铃响了。',
 '[正文] [摘要] 是书上已有的篇名。',
 '[叙事] > 她给那封信添了一句话。',
 '门后又响了一声。',
];
const wire=rows.join('\n');
const truth=[
 '窗沿下响了两声。','我把那张写着［摘要］的纸塞进抽屉。','驼铃响了。',
 '[摘要] 是书上已有的篇名。','> 她给那封信添了一句话。','门后又响了一声。'
];
const g=newGameState();g.phase='life';g.messages=[{role:'assistant',content:wire,protocol:2,wireFraming:2}];
const original=JSON.stringify(g);
function verify(open){
 setOpenOutputOverride(open);
 const expected=truth.filter(t=>open||t!=='驼铃响了。');
 const blocks=readNarrativeBlocks(wire);
 assert.deepEqual(blocks[0],{kind:'heading',number:1,title:'瓦声'});
 assert.deepEqual(blocks.slice(1).flatMap(x=>x.text.split('\n')),expected);
 const chapters=readChapters({...g,messages:[{...g.messages[0]}]});
 assert.deepEqual(chapters.chapters[0].paragraphs,expected);
 assert.equal(chapters.total,expected.reduce((n,t)=>n+Array.from(t.replace(/\s/gu,'')).length,0));
 const display=newCtx(g,0);
 for(const row of rows)parseLine(row,display);
 assert.deepEqual(display.blocks.filter(b=>b.type==='prose').flatMap(b=>b.text.split('\n')),expected);
 assert.equal(parseSummaryBlock(wire).change,'留下那一页');
 assert.equal(JSON.stringify(g),original);
}
try {verify(true);verify(false);} finally {setOpenOutputOverride(null);}
console.log('PASS: hidden records not read or counted; explicit literature, open output and raw history are preserved.');
