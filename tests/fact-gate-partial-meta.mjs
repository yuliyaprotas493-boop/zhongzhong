// partial/meta 同门回归：中断轮同结算前口径、场外轮全冻结。
// 运行：bun tests/fact-gate-partial-meta.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { applyCandidateRollback, gateCandidateSave, snapshotCandidateBaseline } =
  await import('../src/wanshi/core/awareness/wire.ts');
const { newGameState } = await import('../src/wanshi/types.ts');

const base = () => {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.messages = [
    { role: 'user', content: '去坊市', id: 'm1', turnId: 't1', round: 1 },
    { role: 'assistant', content: '到了。', id: 'm2', turnId: 't1', round: 1 },
  ];
  st.character = { 姓名: '沈青' };
  st.stats = { health: 75, wealth: 30, mood: 60, wisdom: 30, bond: 30 };
  st.chronicle = { 大事记: '第一行' };
  st.ledger = { entries: [], pending: [] };
  st.openItems = [{ id: 1, kind: 'hook', text: '旧钩子', deadlineRound: null, createdRound: 1, status: 'open' }];
  st.openItemsNextId = 2;
  st.historySummaries = {};
  st.inferenceAnnotations = [{ id: 'a1' }];
  return st;
};
const opts = (raw, toolCalls = []) => ({ text: '买药', slotId: 's1', attemptId: 'r1', raw, toolCalls });
const partial = (st, b, raw, tc) => gateCandidateSave(st, b, opts(raw, tc), { stage: 'partial' });
const meta = (st, b, raw, tc) => gateCandidateSave(st, b, opts(raw, tc), { stage: 'meta' });

// 1 partial 合法闭合行放行 + 标注行号。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  st.character['道号'] = '青岚'; st.stats.health = 90;
  st.messages.push({ role: 'assistant', content: 'x', silent: true });
  const r = partial(st, b, '正文。\n[角色] 道号：青岚\n[状] 健康+15\n');
  assert.equal(r.factAllowed, true);
  assert.deepEqual(r.violations, [], JSON.stringify(r.violations));
  assert.ok(r.annotations.some(a => a.target === 'character:道号'));
}
// 2 未闭合尾行不发证；加换行对照放行。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  st.character['道号'] = '青岚';
  const r = partial(st, b, '正文。\n[角色] 道号：青岚');
  assert.ok(r.violations.some(v => v.code === 'no-provenance'));
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.character['道号'], undefined);
  assert.ok(!r.annotations.some(a => a.target === 'character:道号'));
  const st2 = base(); const b2 = snapshotCandidateBaseline(st2);
  st2.character['道号'] = '青岚';
  assert.deepEqual(partial(st2, b2, '正文。\n[角色] 道号：青岚\n').violations, []);
}
// 3 partial 冻结后处理字段 + 无 post-done 豁免。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  st.openItems.push({ id: 2, kind: 'hook', text: '新钩子', deadlineRound: null, createdRound: 2, status: 'open' });
  st.historySummaries[2] = { v: 2, line: 'x', fingerprint: 'f', assistantIndex: 2 };
  st.ledger.pending.push({ id: 'p1', raw: 'x', reason: '待核对' });
  st.chronicle['大事记'] = '第一行\n第二行';
  const r = partial(st, b, '正文。\n[报] 决定|买药\n');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.openItems.length, 1);
  assert.deepEqual(st.historySummaries, {});
  assert.deepEqual(st.ledger.pending, []);
  assert.equal(st.chronicle['大事记'], '第一行');
}
// 4 partial stats 累计超帽回滚；半截终局 phase 连带回滚。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  st.stats.health = 91; st.phase = 'ended';
  const r = partial(st, b, '正文。\n[终] 死了');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.stats.health, 75);
  assert.equal(st.phase, 'life');
  assert.notEqual(st.ended, true);
}
// 5 partial 历史前缀改写 factAllowed=false，plan 仍产出。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  st.messages[0] = { ...st.messages[0], content: '改写' };
  st.stats.health = 99;
  const r = partial(st, b, '正文。\n');
  assert.equal(r.factAllowed, false);
  assert.ok(r.rollbackPlan.length > 0);
}
// 6 meta 零 diff + 场外引文协议块：零违规、标注恒空。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  const r = meta(st, b, '讲解：[角色] 道号：x\n[账] 收 50\n[终] 结束\n');
  assert.equal(r.factAllowed, true);
  assert.deepEqual(r.violations, []);
  assert.deepEqual(r.annotations, []);
  assert.equal(r.inferenceLabelled, 0);
}
// 7 meta 逐类 diff 全回滚，raw 带块也不发证，误传 toolCalls 标注仍空。
{
  const st = base(); const b = snapshotCandidateBaseline(st);
  st.character['道号'] = '青岚'; st.stats.health = 80; st.step = (st.step ?? 0) + 1;
  st.openItems.push({ id: 2, kind: 'hook', text: 'x', deadlineRound: null, createdRound: 2, status: 'open' });
  st.inferenceAnnotations = [{ id: 'fake' }];
  const r = meta(st, b, '[角色] 道号：青岚\n[状] 健康+5\n',
    [{ callId: 'c1', toolName: 'ev_record', args: { summary: 'x' }, attemptId: 'r1' }]);
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.character['道号'], undefined);
  assert.equal(st.stats.health, 75);
  assert.equal(st.openItems.length, 1);
  assert.deepEqual(st.inferenceAnnotations, [{ id: 'a1' }]);
  assert.deepEqual(r.annotations, []);
  assert.ok(r.violations.every(v => v.code === 'meta-frozen' || v.code === 'immutable' || v.code === 'step-invalid' || v.code === 'half-ending' || v.code === 'phase-regress'), JSON.stringify(r.violations));
}
// 8 meta 存量坏值不翻旧账。
{
  const st = base(); st.stats.health = 999;
  const b = snapshotCandidateBaseline(st);
  assert.deepEqual(meta(st, b, '场外聊聊。').violations, []);
}
// 9 接线断言：engine saveGate、App 两分支顺序、retry 不重跑、强制 story。
{
  const engine = readFileSync(new URL('../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/wanshi/App.vue', import.meta.url), 'utf8');
  assert.ok(engine.includes('lastRequestAudit.saveGate = {'));
  assert.ok(engine.includes('toolCalls: [...attemptToolCalls]'));
  assert.ok(engine.includes('lastRequestAudit?.saveGate'));
  const metaAt = app.indexOf("runSaveGate('meta')");
  const partialAt = app.indexOf("runSaveGate('partial')");
  assert.ok(metaAt > 0 && partialAt > metaAt);
  assert.ok(app.indexOf('finishPartial()') < partialAt);
  assert.ok(partialAt < app.indexOf('saveTurnCandidate', partialAt));
  assert.ok(app.includes("lifeRequest || opts.choice || create ? 'story'"));
  const retry = app.slice(app.indexOf('async function retrySave'));
  const retryBody = retry.slice(0, retry.indexOf('\n}\n'));
  assert.ok(!retryBody.includes('gateCandidateSave') && !retryBody.includes('runSaveGate'),
    '保存重试不重跑门');
}
console.log('fact-gate-partial-meta PASS');
