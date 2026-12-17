// E13 解绑 + 消融假开关清理 + 提交/回执防回潮。
import assert from 'node:assert';
import { ABLATION_DEFAULT, ABLATION_PRESETS, isE13Ablation } from '../src/wanshi/core/ablationConfig.ts';
import { coreRulesFor, settlementContractView } from '../src/wanshi/core/ablation.ts';
import { CORE_CONTRACT } from '../src/wanshi/text/coreContract.ts';
import { BARE_RETRY_CONTRACT, CORE_CONTRACT_FINAL_VIEW } from '../src/wanshi/text/fallbackPrompt.ts';
import { readCrisis } from '../src/wanshi/core/crisis.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { dispatchAction } from '../src/wanshi/genui/actions/index.ts';
import { inspectCreation, collectCreationComposition } from '../src/wanshi/genui/creationContract.ts';
import { newCtx, parseLine } from '../src/wanshi/protocol/parser.ts';
import { newGameState } from '../src/wanshi/types.ts';

// 判定只认 settlement；预设 E13 = 生产默认 + 结算，假开关预设与 E0 等价。
assert.equal(isE13Ablation({ ...ABLATION_DEFAULT, settlement: true }), true);
assert.equal(isE13Ablation(ABLATION_DEFAULT), false);
assert.deepEqual(ABLATION_PRESETS.E13, { ...ABLATION_DEFAULT, settlement: true });
assert.deepEqual(ABLATION_PRESETS.E1, ABLATION_PRESETS.E0);
assert.deepEqual(ABLATION_PRESETS.E5, ABLATION_PRESETS.E0);
assert.equal('options130' in ABLATION_DEFAULT, false);
assert.equal('minimal' in ABLATION_DEFAULT, false);

// 结算视图：只换结算块，创作/章长/风险口径保留，旧结算格式不残留。
const settled = coreRulesFor(ABLATION_PRESETS.E13);
assert.ok(settled.includes('[报]\n决定|'));
assert.ok(settled.includes('→ [报] 结算行'));
assert.ok(!settled.includes('[状] 身体:+n'));
assert.ok(!settled.includes('摘要字段固定'));
assert.ok(!settled.includes('[卷宗] 册名 ::'));
assert.ok(settled.includes('[计] 经营'));
assert.ok(settled.includes('[章] 章号'));
assert.ok(settled.includes('danger=ordinary|grave|lethal'));
const plain = coreRulesFor(ABLATION_DEFAULT);
assert.ok(plain.includes('[状] 身体:+n'));
assert.ok(!plain.includes('## v2 结算传输层'));
// 重试极简合同与末段索引同样换口径。
const bare = settlementContractView(BARE_RETRY_CONTRACT);
assert.ok(bare.includes('[报]\n决定|'));
assert.ok(!bare.includes('[状] 身体:+n'));
const finalView = settlementContractView(CORE_CONTRACT_FINAL_VIEW);
assert.ok(finalView.includes('→ [报] 结算行'));
assert.ok(!finalView.includes('[摘要]。旧块'));

// 危机裁决独立于界面格式；不从正文推断应补生成。
const crisisLegacy = '桥头火势逼近，退路只剩窄巷。\n[险] danger=grave retreat=open leverage=窄巷\n[选] 冲过去 :: risky';
assert.equal(readCrisis(crisisLegacy)?.danger, 'grave'); // 裁决不看交互格式
assert.equal(readCrisis('桥头火势逼近，退路只剩窄巷。\n[险] danger=grave retreat=open leverage=窄巷')?.danger, 'grave');

// submitIntent 自带 set 不被方向覆盖：归一后两项都在，点击一起落。
const doc = {
  schema: 'wanshi-composition', version: 1,
  state: { 行动: '', 数量: 0 },
  root: { type: 'Container', children: [
    { type: 'Button', props: { label: '买三斤', action: { type: 'submitIntent', value: '买三斤米', set: { key: '数量', value: 3 } } },
      children: [{ type: 'Text', props: { text: '买三斤' } }] },
  ] },
};
normalizeCompositionSpec(doc);
const action = doc.root.children[0].props.action;
assert.equal(action.value, '确认行动');
assert.deepEqual(action.set, [{ key: '数量', value: 3 }, { key: '行动', value: '买三斤米' }]);
const landed = {};
const fakeState = { set: (k, v) => { landed[k] = v; return true; } };
const dispatched = dispatchAction(action, fakeState, {
  component: 'Button', visible: true, disabled: false, userInitiated: true, allowedIntents: ['确认行动'],
});
assert.equal(dispatched.ok, true);
assert.deepEqual(landed, { 数量: 3, 行动: '买三斤米' });

// 创角 Checkbox/Slider 不再判死，提交值正确转换。
const creation = {
  schema: 'wanshi-composition', version: 1,
  state: { 喜好: [], 年龄: 18, 称呼: '' },
  root: { type: 'Column', children: [
    { type: 'Checkbox', props: { name: '喜好', options: [{ value: '茶', label: '茶' }, { value: '酒', label: '酒' }] }, bind: { value: { state: '喜好' } } },
    { type: 'Slider', props: { name: '年龄', min: 10, max: 80, step: 1 }, bind: { value: { state: '年龄' } } },
    { type: 'Input', props: { name: '称呼' }, bind: { value: { state: '称呼' } } },
    { type: 'Button', props: { action: { type: 'submitIntent', value: '落笔定命' } }, children: [{ type: 'Text', props: { text: '就这样' } }] },
  ] },
};
const coverage = inspectCreation(creation, 'modern');
assert.deepEqual(coverage.errors, []);
assert.equal(coverage.complete, true);
const collected = collectCreationComposition(creation, { 喜好: ['茶', '酒'], 年龄: 25, 称呼: '阿青' }, 'modern');
assert.equal(collected.ok, true, collected.errors.join(';'));
assert.equal(collected.answers['喜好'], '茶、酒');
assert.equal(collected.answers['年龄'], '25');

// [角色] 写偏接住、丢弃明示回执、空值不噪声。
const st = newGameState('modern');
st.phase = 'life';
const ctx = newCtx(st);
parseLine('[角色] 称呼：阿青', ctx);
assert.equal(st.character['称呼'], '阿青');
parseLine('[角色] 道号 :: 青衫客', ctx);
assert.equal(st.character['道号'], '青衫客'); // 键按本局自定，程序不替世界决定
parseLine('[角色] __proto__ :: x', ctx);
parseLine('[角色] 没有分隔的一行', ctx);
parseLine('[角色] 备注 :: 无', ctx);
const rows = ctx.blocks.flatMap(b => b.type === 'ledger' ? b.rows : []);
assert.ok(rows.some(r => r.includes('名籍未入档') && r.includes('键不合法')), rows.join('|'));
assert.ok(rows.some(r => r.includes('名籍未写入') && r.includes('原值保留')), rows.join('|'));
assert.ok(rows.some(r => r.includes('名籍未入档') && r.includes('缺键值分隔')), rows.join('|'));
assert.equal(rows.filter(r => r.includes('备注')).length, 1); // 空值明示未写入

console.log('e13-ablation-receipt PASS');

// 守卫认方向按钮提交路径，不误报还差行动。
import { analyzeLifeCompositionSubmit } from '../src/wanshi/interactionGuards.ts';
const guard = analyzeLifeCompositionSubmit(doc, { 行动: '', 数量: 0 });
assert.equal(guard.hasActionPath, true);
assert.equal(guard.canSubmit, true);
assert.equal(guard.notice, '');
