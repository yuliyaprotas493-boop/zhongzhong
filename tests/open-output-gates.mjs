// 表达全放开四关口回归（2026-12-15 接力）：协议块保全 / 未知占位 / 表达式降级 / metadata-ref 宽容
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/open-output-gates.mjs
import assert from 'node:assert/strict';
import { pruneCompositionSpec, prunedOf } from '../src/wanshi/genui/pruneComposition.ts';
import { normalizeCompositionSpec } from '../src/wanshi/genui/normalizeComposition.ts';
import { setOpenOutputOverride } from '../src/wanshi/core/openOutputConfig.ts';
import { parseLine, readNarrativeBlocks } from '../src/wanshi/protocol/parser.ts';

const env = (children, state = {}) => ({ schema: 'wanshi-composition', version: 1, state, root: { type: 'Column', children } });
const allText = (n, out = []) => { if (!n || typeof n !== 'object') return out; if (typeof n.props?.text === 'string') out.push(n.props.text); if (typeof n.props?.label === 'string') out.push(n.props.label); (n.children ?? []).forEach(c => allText(c, out)); return out; };
const types = (n, out = []) => { if (!n || typeof n !== 'object') return out; out.push(n.type); (n.children ?? []).forEach(c => types(c, out)); return out; };

// 1 未知类型：无 label 无子节点也不消失，占位保留，类型留在诊断，子节点保留
{
  const doc = env([{ type: 'SparkleCard', props: { mood: '雨夜' }, children: [{ type: 'Text', props: { text: '子内容' } }] }, { type: 'Nope' }]);
  pruneCompositionSpec(doc);
  const t = allText(doc.root).join('|');
  assert.equal(t,'部分界面暂不可用|子内容|部分界面暂不可用');
  for (const type of ['SparkleCard','Nope']) assert.ok(prunedOf(doc).some(item=>item.type===type));
  console.log('01 unknown placeholder OK', t);
}
// 2 表达式降级：除零绑定节点保留给安全值；when 坏分支保留可见；未知 ref 自动补声明
{
  const doc = env([
    { type: 'Metric', props: { label: '灵石' }, bind: { value: { expression: { op: 'divide', args: [{ literal: 10 }, { literal: 0 }] } } } },
    { type: 'Text', props: { text: '分支文字' }, when: { op: 'bogusOp', args: [{ ref: 'missingKey' }] } },
    { type: 'Metric', props: { label: '修为' }, bind: { value: { expression: { op: 'add', args: [{ ref: 'undeclaredNum' }, { literal: 1 }] } } } },
  ]);
  pruneCompositionSpec(doc);
  assert.ok(types(doc.root).filter(x => x === 'Metric').length === 0, `invalid metric masquerading as valid ${JSON.stringify(doc.root)}`);
  assert.ok(!allText(doc.root).join('|').includes('分支文字'), 'invalid guard leaked');
  assert.ok(!('undeclaredNum' in doc.state) && !('missingKey' in doc.state), `invented reference ${JSON.stringify(doc.state)}`);
  console.log('02 expression degrade OK', JSON.stringify(prunedOf(doc).map(p => p.reason)));
}
// 3 metadata/ref 宽容：多余节点键/prop 原文保留；bind.state 未声明自动补声明控件保留；复合 state 保为文本
{
  const doc = env([
    { type: 'Input', props: { name: 'heroName', label: '姓名', flavorNote: '雨夜出身' }, moodTag: '孤勇', bind: { value: { state: 'heroName' } } },
  ], { profile: { sect: '青云', rank: 3 } });
  pruneCompositionSpec(doc);
  const t = allText(doc.root).join('|');
  assert.ok(types(doc.root).includes('Input'), `input lost ${JSON.stringify(doc.root)}`);
  assert.ok('heroName' in doc.state, 'bind ref not auto-declared');
  assert.ok(t.includes('雨夜出身') && t.includes('孤勇'), `metadata not preserved: ${t}`);
  assert.ok(typeof doc.state.profile === 'string' && doc.state.profile.includes('青云'), `composite state lost ${JSON.stringify(doc.state)}`);
  console.log('03 metadata/ref OK', t);
}
// 4 协议块保全：未知标记进可见正文（parseLine + 只读面），已知内部标记仍剥离，[密] 永不进正文
{
  const ctx = { blocks: [], state: { phase: 'life', genre: 'xianxia', messages: [], dash: { items: [], people: [] } }, lastProse: null, lastThink: null, ledgerIndex: null, ledgerOrdinal: 0, ledgerSeen: new Set() };
  parseLine('[新奇标记] 雨声敲窗，他抬起头。', ctx);
  assert.ok(ctx.blocks.some(b => b.type === 'prose' && b.text.includes('雨声敲窗')), `protocol prose lost ${JSON.stringify(ctx.blocks)}`);
  const blocks = readNarrativeBlocks('[账] 灵石-5\n[自创段] 山门外有人等他。\n[密] 秘密内容');
  const joined = blocks.map(b => b.text ?? '').join('|');
  assert.ok(joined.includes('山门外有人等他'), `narrative unknown lost: ${joined}`);
  assert.ok(!joined.includes('灵石-5') && !joined.includes('秘密内容'), `internal/secret leaked: ${joined}`);
  console.log('04 protocol preserve OK', joined);
}
// 5 安全底线：占位/保全文本消毒脚本与密钥
{
  const doc = env([{ type: 'EvilCard', props: { text: '<script>alert(1)</script>雨夜 sk-1234567890abcdef' } }]);
  pruneCompositionSpec(doc);
  const t = allText(doc.root).join('|');
  assert.ok(!t.includes('<script>') && !t.includes('sk-1234567890abcdef'), `sanitize failed: ${t}`);
  console.log('05 sanitize OK', t);
}
// 6 一键收回：严格档未知无 label 节点剪掉、when 坏整支剪
{
  setOpenOutputOverride(false);
  try {
    const doc = env([{ type: 'Nope' }, { type: 'Text', props: { text: '隐藏' }, when: { op: 'bogusOp', args: [] } }]);
    pruneCompositionSpec(doc);
    assert.ok(!allText(doc.root).join('|').includes('Nope'), 'strict unknown should prune');
    assert.ok(!allText(doc.root).join('|').includes('隐藏'), 'strict when should prune');
  } finally { setOpenOutputOverride(null); }
  console.log('06 strict rollback OK');
}
// 7 normalize 全链路：创角形控件 + 未知兄弟不整树判死
{
  const doc = env([
    { type: 'Input', props: { name: 'heroName', label: '姓名' }, bind: { value: { state: 'heroName' } } },
    { type: 'Radio', props: { name: 'path', label: '来路', options: [{ value: 'a', label: '山村' }, { value: 'b', label: '世家' }] }, bind: { value: { state: 'path' } } },
    { type: 'DreamGate', props: { text: '梦门' } },
  ]);
  normalizeCompositionSpec(doc);
  const t = types(doc.root).join(',');
  assert.ok(t.includes('Input') && t.includes('Radio'), `creation controls lost: ${t}`);
  console.log('07 normalize chain OK', t, allText(doc.root).join('|'));
}
console.log('open-output-gates ALL PASS');
