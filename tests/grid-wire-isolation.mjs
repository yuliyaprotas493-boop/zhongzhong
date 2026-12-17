// node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/grid-wire-isolation.mjs
import assert from 'node:assert/strict';
import { parseCompositionMessage } from '../src/wanshi/genui/parser/index.ts';
import { projectGrid } from '../src/wanshi/genui/primitives/gridView.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';

const fence = '```';
const before = '留白。\n' + fence + 'json\n[{"笔记":"原文"}]\n' + fence + '\n';
const after = '\n晚钟。';
const neighbor = { type:'DataGrid', props:{ columns:['名','值'], rows:[['甲',0]] } };
function frame(props, type='DataGrid') {
  const root = { type:'Column', children:[{ type:'Text', props:{ text:'题记' } }, { type, props }, neighbor] };
  const wire = JSON.stringify({ schema:'wanshi-composition', version:1, root });
  const {parts,failed} = parseCompositionMessage(before + fence + 'wanshi-ui\n' + wire + '\n' + fence + after, true);
  assert.equal(failed, false);
  assert.equal(parts.filter(p=>p.kind==='text').map(p=>p.text).join(''), before + after.trimStart());
  const {spec} = parts.find(p=>p.kind==='composition');
  const ix = indexComposition(spec);
  validateCompositionFrame(spec, {mode:'live'}, createRoomState(ix,{persist:false}), ix);
  const [title,grid,tail] = spec.root.children;
  assert.equal(title.props.text, '题记');
  assert.equal(tail.type, 'DataGrid');
  assert.deepEqual(tail.props.rows, [{名:'甲',值:0}]);
  return grid;
}

const labels = ['col1','2 月','份额 (%)','列 可见'];
const rows = [['乙',8,4,true],['隐藏行',3,0,false],['甲',4,2,true]];
for (const type of ['DataGrid','Table']) {
  const grid = frame({ columns:labels, rows, filterBy:'列 可见', orderBy:'2 月' },type);
  assert.equal(grid.type,'DataGrid');
  const {columns,records} = projectGrid(grid.props);
  assert.deepEqual(columns.map(c=>c.label),labels.slice(0,3));
  assert.deepEqual(records.map(r=>columns.map(c=>r.row[c.key])),[['甲',4,2],['乙',8,4]]);
  const canonical = { columns:[{key:'city',label:'试点 1'}], rows:[{city:'已确认'}] };
  const valid = frame(canonical,type);
  assert.deepEqual(valid.props.columns,canonical.columns);
  assert.deepEqual(valid.props.rows,canonical.rows);
}
for(const props of [
  {columns:['同 名','同 名'],rows:[['不可见',7]]},
  {columns:['名称','价格'],rows:[['不可见']]},
  {columns:['名称'],rows:[['不可见',42]]},
  {columns:[null],rows:[['不可见']]},
  {columns:[' '],rows:[['不可见']]},
  {columns:['日 期'],rows:[{col1:'不可见'}]},
  {columns:['名称','标 志'],rows:[['不可见',true]],filterBy:'col1'},
  {columns:['名称','标 志'],rows:[['不可见',true]],filterBy:'缺列'},
]) {
  const bad = frame(props);
  assert.equal(bad.type,'Caption');
  assert.equal(bad.props.text,'数据暂不可用');
}
console.log('PASS grid-wire-isolation: positional headings, order + visibility, canonical rows, malformed siblings, literal code and prose');
