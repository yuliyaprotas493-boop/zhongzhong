// 强模型跨题材实测三毛病回归（2026-12-15）：
// ① 模型预填决定类控件（报告档位/陪护拉满/答辩开关）程序清零，事实值不动，历史回放不碰；
// ② Scene 写偏（s:p1/o:0.6/裸 dash/s 与色拆格/if 条件色粘连透明度/空格 path/$语义名）图元不丢；
// ③ 运算别名两套词互通（Scene subtract/$mul，外层 sub）。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/prefill-scene-op-alias.mjs
import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { renderScene } from '../src/wanshi/genui/primitives/sceneView.ts';
import { evalSceneExpr } from '../src/wanshi/genui/primitives/sceneMath.ts';

const modern = () => ({ schema: 'wanshi-composition', version: 1,
  state: { report_quality: 'high', intern_focus: true, care_intensity: 21, budget: 21, picks: ['a'], note: '替你写好' },
  root: { type: 'Column', children: [
    { type: 'Radio', props: { name: 'report', options: [{ value: 'high', label: '认真' }, { value: 'low', label: '糊弄' }] }, bind: { value: { state: 'report_quality' } } },
    { type: 'Checkbox', props: { name: 'intern', options: [{ value: 'true', label: '答辩' }] },
      bind: { value: { derived: { op: 'if', args: [{ ref: 'intern_focus' }, { literal: ['true'] }, { literal: [] }] } } } },
    { type: 'Checkbox', props: { name: 'picks', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }] }, bind: { value: { state: 'picks' } } },
    { type: 'Slider', props: { name: 'care', min: 0, max: 21, step: 1, label: '陪护' }, bind: { value: { state: 'care_intensity' } } },
    { type: 'Input', props: { name: 'note', label: '备注' }, bind: { value: { state: 'note' } } },
    { type: 'Metric', props: { label: '上限' }, bind: { value: { state: 'budget' } } },
    { type: 'Metric', props: { label: '余量' }, bind: { value: { expression: { op: 'sub', args: [{ ref: 'budget' }, { ref: 'care_intensity' }] } } } },
    { type: 'Button', props: { label: '确定', action: { type: 'submitIntent', value: '确认行动' } } },
  ] } });

const doc = modern();
normalizeCompositionSpec(doc);
assert.deepEqual(doc.state, { report_quality: '', intern_focus: false, care_intensity: 0, budget: 21, picks: [], note: '' });
const ix = indexComposition(doc), st = createRoomState(ix, { persist: false });
validateCompositionFrame(doc, { mode: 'live' }, st, ix);
console.log('prefill cleared, fact kept, live valid OK');

const replay = modern();
normalizeCompositionSpec(replay, true);
assert.equal(replay.state.report_quality, 'high');
assert.equal(replay.state.care_intensity, 21);
console.log('historical replay keeps player values OK');

// Scene 写偏全集（实测原文）
const sceneDoc = { schema: 'wanshi-composition', version: 1, state: { buy_f: true },
  root: { type: 'Scene', props: { label: '图', objects: [
    'rect,5,10,90,60,none,s:p1,dash',
    'circle,20,40,4,p3,o:0.6',
    'arrow,25,38,75,22,p2,s:p2',
    'path,M 70 70 L 90 70 L 90 80 L 70 80 Z,p5,o:0.3',
    'rect,10,20,80,40,none,s,p1,round=4',
    'circle,20,50,5,if($buy_f;p4;p1o0.3)',
    'rect,8,23,$mul($input1;2),9,#4A6FA5',
    'line,60,20,60,50,role-warning,dash',
  ] }, bind: { input1: { state: 'buy_f' } } } };
normalizeCompositionSpec(sceneDoc);
assert.ok(sceneDoc.root.props.objects[5].includes('$input1'), sceneDoc.root.props.objects[5]);
for (const input1 of [1, 0]) {
  const v = renderScene({ ...sceneDoc.root.props, input1 });
  assert.equal(v.props['data-invalid-count'], undefined, `input1=${input1}`);
}
console.log('scene deviations render, semantic alias rewritten OK');

// 运算别名
for (const [expr, want] of [['sub(21;$x)', 16], ['subtract(21;$x)', 16], ['minus(21;$x)', 16],
  ['mul($x;2)', 10], ['multiply($x;2)', 10], ['$mul($x;2)', 10], ['times($x;2)', 10],
  ['div(10;2)', 5], ['divide(10;2)', 5], ['plus(1;2)', 3], ['add(1;2)', 3]])
  assert.equal(evalSceneExpr(expr, { x: 5 }), want, expr);
console.log('scene op aliases OK');

// repeat 表达式次数 + group 体 + 中缀 */% + 括号（现代日历实测原文）
const cal = renderScene({ label: '日历', input1: 12, input2: 8, objects: [
  'repeat:21:group,$i*14%98,floor($i/7)*15,1,1,0|rect,0,0,12,12,p0,round=2|end',
  'repeat:$input1:group,$i*14%98,floor($i/7)*15,1,1,0|rect,0,0,12,12,role-accent,o=0.6,round=2|end',
  'repeat:$input2:group,($i+$input1)*14%98,floor(($i+$input1)/7)*15,1,1,0|rect,0,0,12,12,role-positive,o=0.6,round=2|end',
] });
assert.equal(cal.props['data-invalid-count'], undefined);
const calEmpty = renderScene({ label: '日历', input1: 0, input2: 0, objects: [
  'repeat:$input1:group,$i*14%98,0,1,1,0|rect,0,0,12,12,p1|end',
  'rect,0,0,10,10,p0',
] });
assert.equal(calEmpty.props['data-invalid-count'], undefined);
assert.equal(evalSceneExpr('$i*14%98', { i: 7 }), 0);
assert.equal(evalSceneExpr('($i+$input1)*14%98', { i: 1, input1: 12 }), 84);
console.log('repeat expression/group/infix OK');
console.log('PASS prefill-scene-op-alias');
