// onDone 二道终检回归：后处理合法写放行、违规逐条回滚、尾行累计量。
// 运行：bun tests/fact-gate-post-done.mjs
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
    { role: 'user', content: '买药', id: 'm3', turnId: 't2', round: 2 },
    { role: 'assistant', content: '买了。\n[摘要] 新钩子：药铺后门有人盯梢', id: 'm4', turnId: 't2', round: 2 },
  ];
  st.character = { 姓名: '沈青' };
  st.stats = { health: 75, wealth: 30, mood: 60, wisdom: 30, bond: 30 };
  st.chronicle = { 大事记: '第一行', 案底: '封存内容' };
  st.ledger = { entries: [{ id: 'e1', kind: 'income', amount: 50,
    currency: '灵石', desc: '卖药', turn: 1, at: 1, raw: '[账] 收 50' }], pending: [] };
  st.openItems = [
    { id: 1, kind: 'hook', text: '旧钩子', deadlineRound: null, createdRound: 1, status: 'open' },
    { id: 2, kind: 'promise', text: '已结承诺', deadlineRound: null, createdRound: 1, status: 'done', closedRound: 1 },
  ];
  st.openItemsNextId = 3;
  st.historySummaries = { 1: { v: 2, line: '旧摘要', fingerprint: 'fp1', assistantIndex: 1 } };
  st.mind = {
    promises: [
      { id: 'p1', kind: 'oath', text: '誓言', status: 'open' },
      { id: 'hook#1', kind: 'hook', text: '旧钩子', status: 'open' },
    ],
    promisesNextSeq: 2,
    beliefs: [{ id: 'b1', text: '信念' }],
  };
  st.inferenceAnnotations = [{ id: 'a1' }];
  return st;
};
const opts = raw => ({ text: '买药', slotId: 's1', attemptId: 'r1', raw, toolCalls: [] });
const post = (st, baseline, raw, extra = {}) =>
  gateCandidateSave(st, baseline, opts(raw), { stage: 'post-done', assistantIndex: 3, ...extra });

// 1 合法后处理全放行：立/结 openItem、摘要本轮键、mind dissolved+镜像、
// trim 删终态+evicted、ledger pending 回响（无 [账] 原文）。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.openItems[0] = { ...st.openItems[0], status: 'done', closedRound: 2 };
  st.openItems = st.openItems.filter(i => i.id !== 2);
  st.openItems.push({ id: 3, kind: 'hook', text: '药铺后门有人盯梢', deadlineRound: 5, createdRound: 2, status: 'open' });
  st.openItemsNextId = 4; st.openItemsEvicted = 1;
  st.historySummaries[3] = { v: 2, line: '买药', fingerprint: 'fp3', assistantIndex: 3 };
  st.mind.promises[1] = { ...st.mind.promises[1], status: 'dissolved' };
  st.mind.promises.push({ id: 'hook#3', kind: 'hook', text: '药铺后门有人盯梢', status: 'open' });
  st.mind.openItemsRetire = { stage: 'watch', history: [] };
  st.ledger.pending.push({ id: 'summary:9', raw: '#9已兑现', reason: '待核对' });
  const r = post(st, baseline, '买了。\n[摘要] 新钩子：药铺后门有人盯梢');
  assert.equal(r.factAllowed, true);
  assert.deepEqual(r.violations, [], JSON.stringify(r.violations));
  assert.deepEqual(r.rollbackPlan, []);
  assert.ok(r.annotations.some(a => a.target === 'open:3'), '新立钩子应有标注');
}

// 2 openItems 违规逐条：终态复活、改 text、删 open、id 复用、nextId 倒退。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.openItems[1] = { ...st.openItems[1], status: 'open' };
  st.openItems.push({ id: 2, kind: 'hook', text: '复用号', deadlineRound: null, createdRound: 2, status: 'open' });
  st.openItems.push({ id: 3, kind: 'hook', text: '合法新账', deadlineRound: null, createdRound: 2, status: 'open' });
  st.openItemsNextId = 2;
  const r = post(st, baseline, '买了。\n[摘要] 新钩子：合法新账');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.openItems.find(i => i.id === 2).status, 'done', '终态不复活');
  assert.equal(st.openItems.filter(i => i.id === 2).length, 1, '复用号隔离');
  assert.ok(st.openItems.some(i => i.id === 3), '合法新账保留');
  assert.equal(st.openItemsNextId, 3, 'nextId 倒退恢复');
}
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.openItems = st.openItems.filter(i => i.id !== 1);
  const r = post(st, baseline, '买了。');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.ok(st.openItems.some(i => i.id === 1 && i.status === 'open'), '删 open 恢复');
}

// 3 historySummaries 改非本轮键回滚、本轮键保留；本轮形状坏回滚。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.historySummaries[1] = { v: 2, line: '被改的历史', fingerprint: 'fp1', assistantIndex: 1 };
  st.historySummaries[3] = { v: 2, line: '买药', fingerprint: 'fp3', assistantIndex: 3 };
  const r = post(st, baseline, '买了。');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.historySummaries[1].line, '旧摘要');
  assert.equal(st.historySummaries[3].line, '买药');
  const st2 = base(); const b2 = snapshotCandidateBaseline(st2);
  st2.historySummaries[3] = { v: 9, line: '' };
  const r2 = post(st2, b2, '买了。');
  applyCandidateRollback(st2, r2.rollbackPlan);
  assert.equal(st2.historySummaries[3], undefined);
}

// 4 mind：改 promises 之外子字段回滚、合法 dissolved 保留、新增非 hook 隔离。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.mind.beliefs = [{ id: 'b1', text: '被改的信念' }];
  st.mind.promises[1] = { ...st.mind.promises[1], status: 'dissolved' };
  st.mind.promises.push({ id: 'p9', kind: 'debt', text: '假债', status: 'open' });
  const r = post(st, baseline, '买了。');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.mind.beliefs[0].text, '信念');
  assert.equal(st.mind.promises.find(p => p.id === 'hook#1').status, 'dissolved');
  assert.ok(!st.mind.promises.some(p => p.id === 'p9'));
}

// 5 ledger entries 被改且无 [账] → 整 ledger 回滚（出处层仍在）。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.ledger.entries[0] = { ...st.ledger.entries[0], amount: 5000 };
  const r = post(st, baseline, '买了。');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.ledger.entries[0].amount, 50);
}

// 6 尾行出处：raw 含 [角色] 放行+标注；无块回滚且不留标注。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.character = { 姓名: '沈青', 道号: '青崖' };
  const r = post(st, baseline, '买了。\n[角色] 道号：青崖');
  assert.deepEqual(r.violations, []);
  assert.ok(r.annotations.some(a => a.target === 'character:道号'));
  const st2 = base(); const b2 = snapshotCandidateBaseline(st2);
  st2.character = { 姓名: '沈青', 道号: '青崖' };
  const r2 = post(st2, b2, '买了。');
  applyCandidateRollback(st2, r2.rollbackPlan);
  assert.equal(st2.character.道号, undefined);
  assert.ok(!r2.annotations.some(a => a.target === 'character:道号'), '回滚目标不留标注');
}

// 7 chronicle 大事记经 [报] 追加放行；删基线行整册恢复。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.chronicle.大事记 = '第一行\n买药一行';
  const r = post(st, baseline, '买了。\n[报] 决定|买药');
  assert.deepEqual(r.violations, [], JSON.stringify(r.violations));
  const st2 = base(); const b2 = snapshotCandidateBaseline(st2);
  st2.chronicle.大事记 = '买药一行';
  const r2 = post(st2, b2, '买了。\n[报] 决定|买药');
  applyCandidateRollback(st2, r2.rollbackPlan);
  assert.equal(st2.chronicle.大事记, '第一行');
}

// 8 stats 累计：origin 60、门后 75、尾行 90 → 回滚到 75；无 origin 放行。
{
  const origin = base(); origin.stats.health = 60;
  const originBaseline = snapshotCandidateBaseline(origin);
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.stats.health = 90;
  const r = post(st, baseline, '买了。\n[状] 身体:+15', { originBaseline });
  applyCandidateRollback(st, r.rollbackPlan);
  assert.equal(st.stats.health, 75, '累计超 15 回滚到门后值');
  const st2 = base(); const b2 = snapshotCandidateBaseline(st2);
  st2.stats.health = 90;
  const r2 = post(st2, b2, '买了。\n[状] 身体:+15');
  assert.deepEqual(r2.violations, [], '无 origin 只对门后基线量');
}

// 9 标注账在后处理被直写伪造 → 仍冻结回滚。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.inferenceAnnotations = [{ id: 'a1' }, { id: 'fake' }];
  const r = post(st, baseline, '买了。');
  applyCandidateRollback(st, r.rollbackPlan);
  assert.deepEqual(st.inferenceAnnotations, [{ id: 'a1' }]);
}

// 10 历史前缀被后处理改写 → factAllowed=false。
{
  const st = base(); const baseline = snapshotCandidateBaseline(st);
  st.messages[0] = { ...st.messages[0], content: '被改的历史' };
  const r = post(st, baseline, '买了。');
  assert.equal(r.factAllowed, false);
}

// 11 接线源码断言：终检在存档前、刷尾后提取前；partial/meta 无终检。
{
  const app = readFileSync(new URL('../src/wanshi/App.vue', import.meta.url), 'utf8');
  const flush = app.indexOf("curParser.push('', true)");
  const gateA = app.indexOf('runPostGate();', flush);
  const extract = app.indexOf('extractTurnRegistrations(candidate');
  const gateB = app.indexOf('runPostGate();', extract);
  const save = app.indexOf('saveTurnCandidate(turn.head', gateB);
  assert.ok(flush > 0 && gateA > flush && extract > gateA, '检查点 A 在刷尾后提取前');
  assert.ok(gateB > extract && save > gateB, '检查点 B 在后处理后存档前');
  assert.equal(app.split('runPostGate();').length - 1, 2, '终检只在 complete 分支两处');
  const engine = readFileSync(new URL('../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
  assert.ok(engine.includes('lastRequestAudit.postGate'), '引擎经 audit 传终检上下文');
  assert.ok(engine.includes('raw: modelRaw'), '出处只认结算前原文');
}

console.log('fact-gate-post-done PASS');
