import assert from 'node:assert/strict';
import { expandPanelEdit, expandPanelEdits, withoutIncompleteEdits } from '../src/wanshi/genui/editWire.ts';
import { parseCompositionMessage } from '../src/wanshi/genui/parser/index.ts';
import { COMPOSITION_LIMITS } from '../src/wanshi/genui/schema/composition.ts';
import { MAX_WIRE_FENCE_CHARS } from '../src/wanshi/genui/wireBudget.ts';

const id = 'observations.v2', ticks = '\x60\x60\x60', text = (id,text) => ({type:'Text',id,props:{text}});
const metric = (id,label,value) => ({type:'Metric',id,props:{label,value}});
const panel = {schema:'wanshi-composition',version:1,state:{count:3,remark:'原始设定'},root:{
 type:'Column',id,props:{gap:2},children:[
  text('context','上下文保留'), metric('balance','初始读数',3), text('remove-me','下一轮删去'),
  {type:'Column',id:'side',state:{inner:2},children:[metric('side-reading','子房读数',2)]},
  {type:'Column',id:'closed-branch',when:{literal:false},children:[text('closed-child','未展示分支')]},
 ]}};
const previous = key => key === id ? JSON.stringify(panel) : undefined;
const edit = (...edits) => ({schema:panel.schema,version:1,continueFrom:id,edits});
const json = JSON.stringify;
const raw = json(edit({replace:'balance',node:metric('balance','新读数',5)},{remove:'remove-me'},
 {after:'context',node:text('additional','插入的说明')},{append:'side',node:text('side-note','追加说明')}));
const result = expandPanelEdit(raw,previous);
assert.ok(result);
const expanded = JSON.parse(result);
assert.deepEqual(expanded, {...panel,root:{...panel.root,children:[
 panel.root.children[0],text('additional','插入的说明'),metric('balance','新读数',5),
 {...panel.root.children[3],children:[panel.root.children[3].children[0],text('side-note','追加说明')]},
 panel.root.children[4],
]},continueFrom:id,revisionOf:id});
assert.equal(Object.hasOwn(expanded,'edits'),false);
assert.equal(expandPanelEdit(result,previous),undefined);
assert.deepEqual(JSON.parse(expandPanelEdit(json(edit({replace:'additional',node:text('additional','再次续写')})),()=>result)).root.children[1],text('additional','再次续写'));
const scoped = JSON.parse(expandPanelEdit(json(edit({replace:'side',node:{
 type:'Column',id:'side',children:[text('side-next','子房新说明')]
}})),previous));
assert.deepEqual(scoped.root.children[3].state,{inner:2},'replacement preserved exact existing local state');

let requested = 0;
const read = key => { requested++; return previous(key); };
for (const illegal of [
 {...edit({remove:'context'}),state:{count:10}}, {...edit({remove:'context'}),revisionOf:id},
 {...edit({remove:'context'}),root:panel.root}, {...edit({remove:'context'}),version:2},
 {...edit({remove:'context'}),continueFrom:'bad.id'},
 edit(), edit(...Array(17).fill({remove:'context'})), edit({remove:'context',node:text('bad','x')}),
 edit({replace:'context',remove:'balance',node:text('context','x')}),
 edit({replace:'context',node:text('other','换错身份')}),
 edit({replace:'context',node:{...text('context','新章'),props:{text:'新章',unknownField:'多余'}}}),
 edit({replace:'context',node:{type:'Text',id:'context'}}),
 edit({replace:'context',node:text('context','长'.repeat(COMPOSITION_LIMITS.maxString+1))}),
 edit({append:'side',node:{...text('side-new','x'),state:{newKey:'不能伪造'}}}),
 edit({append:'side',node:{type:'Text',props:{text:'缺少新 id'}}}),
 edit({append:'side',node:{...text('side-new','x'),repeat:'items'}}),
 edit({replace:'context',node:text('context','a')},{remove:'context'}),
]) assert.equal(expandPanelEdit(json(illegal),read),undefined,JSON.stringify(illegal).slice(0,170));
const dupKey = raw.replace('"version":1','"version":2,"vers\\u0069on":1');
assert.equal(expandPanelEdit(dupKey,read),undefined);
assert.equal(expandPanelEdit(raw.replace('"value":5','"value":1e999'),read),undefined);
assert.equal(expandPanelEdit(raw.replace('"value":5','"value":5,"__proto__":{"invalid":true}'),read),undefined);
assert.equal(expandPanelEdit(raw.slice(0,-1),read),undefined);
assert.equal(expandPanelEdit(' '.repeat(MAX_WIRE_FENCE_CHARS)+raw,read),undefined);
assert.equal(requested,0,'invalid wire must not consult the host for a prior panel');

for (const illegal of [
 edit({remove:'balance'},{remove:'missing'}),
 edit({remove:id}), edit({replace:id,node:{type:'Column',id,children:[text('new','x')]}}),
 edit({after:id,node:text('new','x')}),
 edit({append:'balance',node:text('new','x')}),
 edit({replace:'balance',node:text('balance','更换了节点类型')}),
 edit({append:'side',node:text('context','抢占旧 id')}),
 edit({after:'balance',node:text('extra','甲')},{append:'side',node:text('extra','重复 id')}),
 edit({append:'closed-branch',node:text('extra','守卫下不可续接')}),
 edit({replace:'closed-child',node:text('closed-child','越过祖先条件')}),
 edit({remove:'closed-branch'}), edit({remove:'side'}),
 edit({replace:'side-reading',node:metric('side-reading','改',9)},{replace:'side',node:{type:'Column',id:'side'}}),
 edit({replace:'side',node:{type:'Column',id:'side'}},{remove:'side-reading'}),
]) {
 const old = previous(id);
 assert.equal(expandPanelEdit(json(illegal),previous),undefined,JSON.stringify(illegal).slice(0,170));
 assert.equal(previous(id),old);
}

const malformed = structuredClone(panel); malformed.root.children.push(text('balance','重复旧 id'));
for (const prior of [
 undefined, json(malformed), json({...panel,root:{...panel.root,id:'another-panel'}}),
 json({...panel,root:{...panel.root,when:{literal:false}}}),
 json({...panel,config:{}}), json(panel).replace('"count":3','"count":1e999'),
]) assert.equal(expandPanelEdit(raw,()=>prior),undefined);
assert.equal(expandPanelEdit(raw,()=>{throw Error('host unavailable');}),undefined);

const fence = (body,tag='wanshi-ui',eol='\n') => ticks+tag+eol+body+eol+ticks;
const ordinary = '正文包含字符串 "edits" 和 "continueFrom"，不能执行。';
const eol = '\r\n';
const source = ordinary+eol+fence(raw,'wanshi-ui',eol)+eol+'保留后文\n';
const replacement = expandPanelEdits(source,previous);
assert.equal(withoutIncompleteEdits(source),ordinary+eol+'保留后文\n');
assert.equal(withoutIncompleteEdits(source+fence(json(panel))),ordinary+eol+'保留后文\n'+fence(json(panel)));
assert.equal(withoutIncompleteEdits('开头\n'+fence(raw).slice(0,-10)),'开头\n');
assert.equal(withoutIncompleteEdits(fence(raw)),'');
assert.equal(withoutIncompleteEdits(replacement),replacement);

assert.equal(replacement,ordinary+eol+fence(result,'wanshi-ui',eol)+eol+'保留后文\n');
const mountedSpec = parseCompositionMessage(replacement,false);
assert.equal(mountedSpec.failed,false);
assert.equal(mountedSpec.parts.find(x=>x.kind==='composition')?.spec.root.id,id);
assert.deepEqual(mountedSpec.parts.find(x=>x.kind==='composition')?.spec.state,panel.state);

let callbacks=0;
const counted = key => { callbacks++; return previous(key); };
const quoted = fence(raw).split('\n').map(l=>'> '+l).join('\n');
const longBlock = ticks+'\x60text\n'+fence(raw)+'\n'+ticks+'\x60';
const tildeBlock = '~~~ text\n'+fence(raw)+'\n~~~';
const codeBlock = ticks+'js demo\n'+ticks+'wanshi-ui\n'+raw+'\n'+ticks;
const cases = [
 raw, ordinary, quoted, longBlock, tildeBlock, codeBlock,
 fence(raw,'json'), fence(raw,'wanshi-composition'), fence(raw,'WANSHI-UI'),
 fence(raw.replace('"version":1','"version":1,')),
 fence(raw).slice(0,-1), ticks+'wanshi-ui\n'+raw+ticks,
 '    '+fence(raw).split('\n').join('\n    '),
];
for (const content of cases) assert.equal(expandPanelEdits(content,counted),content);
assert.equal(callbacks,0,'inert fences must not consult previous state');
for(const sample of [ordinary,quoted,longBlock,tildeBlock,codeBlock]) assert.equal(withoutIncompleteEdits(sample),sample);
for (const prefix of [ordinary,quoted,longBlock,tildeBlock,codeBlock])
 assert.equal(expandPanelEdits(prefix+'\n'+fence(raw),previous),prefix+'\n'+fence(result));
const two = fence(raw)+'\n留白\n'+fence(raw);
assert.equal(expandPanelEdits(two,counted),fence(result)+'\n留白\n'+fence(raw));
assert.equal(callbacks,1,'only first explicit edit is expanded');
const invalidFirst = fence(json(edit({remove:'missing'})))+'\n'+fence(raw);
assert.equal(expandPanelEdits(invalidFirst,previous),invalidFirst);
console.log('PASS edit wire: atomic edits, exact stable IDs, stable root/room state, caps, hostile/malformed shapes, literal framing, normal parser admission.');

