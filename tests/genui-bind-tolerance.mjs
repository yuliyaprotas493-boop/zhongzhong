// 绑定宽容实测：数值绑文字位、数字字符串绑数值位、"false" 绑布尔位、
// Slider 绑空串、选项带 detail、Checkbox 绑字符串——都不整树失败。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/genui-bind-tolerance.mjs
import assert from 'node:assert/strict';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { indexComposition } from '../src/wanshi/genui/state/scope.ts';
import { createRoomState } from '../src/wanshi/genui/isolation/rooms.ts';
import { validateCompositionFrame } from '../src/wanshi/genui/renderer/validation.ts';
import { coercePropValue } from '../src/wanshi/genui/fieldValidation.ts';
import { buildUserContext } from '../src/wanshi/core/userContext.ts';
import { CREATION_RULES } from '../src/wanshi/text/creationRules.ts';

const cases = {
  textBindNumber: { schema: 'wanshi-composition', version: 1, state: { n: 42 }, root: { type: 'Text', bind: { text: { state: 'n' } } } },
  gaugeBindString: { schema: 'wanshi-composition', version: 1, state: { n: '42' }, root: { type: 'Gauge', props: { label: 'x', max: 100 }, bind: { value: { state: 'n' } } } },
  gaugeOverMax: { schema: 'wanshi-composition', version: 1, state: { n: 150 }, root: { type: 'Gauge', props: { label: 'x', max: 100 }, bind: { value: { state: 'n' } } } },
  disabledBindString: { schema: 'wanshi-composition', version: 1, state: { off: 'false' }, root: { type: 'Button', props: { label: '去', action: { type: 'submitIntent', value: '确认行动' } }, bind: { disabled: { state: 'off' } } } },
  sliderBindEmpty: { schema: 'wanshi-composition', version: 1, state: { n: '' }, root: { type: 'Slider', props: { name: 'n', label: '量', min: 0, max: 10, step: 1 }, bind: { value: { state: 'n' } } } },
  sliderOffGrid: { schema: 'wanshi-composition', version: 1, state: { n: 7 }, root: { type: 'Slider', props: { name: 'n', label: '量', min: 0, max: 10, step: 2 }, bind: { value: { state: 'n' } } } },
  radioOptionDetail: { schema: 'wanshi-composition', version: 1, state: { pick: '不存在' }, root: { type: 'Radio', props: { name: 'pick', options: [{ value: 'a', label: '甲', detail: '说明' }, { value: 'b', label: '乙', description: 'x' }] }, bind: { value: { state: 'pick' } } } },
  checkboxBindString: { schema: 'wanshi-composition', version: 1, state: { pick: '' }, root: { type: 'Checkbox', props: { name: 'pick', options: [{ value: 'a', label: '甲' }, { value: 'b', label: '乙' }] }, bind: { value: { state: 'pick' } } } },
};
for (const [name, doc] of Object.entries(cases)) {
  normalizeCompositionSpec(doc);
  const ix = indexComposition(doc), st = createRoomState(ix, { persist: false });
  validateCompositionFrame(doc, { mode: 'live' }, st, ix);
  console.log(name, 'OK');
}
assert.equal(coercePropValue('string', 42), '42');
assert.equal(coercePropValue('number', '42'), 42);
assert.equal(coercePropValue('boolean', 'false'), false);
assert.deepEqual(coercePropValue('Option[]', [{ value: 'a', label: '甲', detail: '说明' }]), [{ value: 'a', label: '甲 :: 说明' }]);

// 创角不喂固定字段表，落笔定命只作内部值
const ctx = buildUserContext('开始', { genre: 'xianxia', phase: 'character', character: {}, stats: {}, decisions: [] });
assert.ok(!ctx.includes('灵根') && !ctx.includes('字段'), ctx);
assert.ok(CREATION_RULES.includes('绝不出现在正文'));
assert.ok(!CREATION_RULES.includes('姓名') && !CREATION_RULES.includes('灵根'));
console.log('creation-free OK');
