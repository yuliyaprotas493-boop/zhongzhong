// pendingHistory sidecar 回滚清理回归。运行：bun tests/pending-history-purge.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { applyCandidateRollback, gateCandidateSave, snapshotCandidateBaseline } =
  await import('../src/wanshi/core/awareness/wire.ts');
const { queueHistoryDraft, queueHistoryLifecycleDraft, peekPendingHistory,
  purgePendingHistory, recordUnverifiedTimeSpan, noteTimelineTransition,
  markPendingHistory, rollbackPendingHistory } =
  await import('../src/wanshi/core/history/pending.ts');
const { newGameState } = await import('../src/wanshi/types.ts');

const base = () => {
  const st = newGameState('xianxia');
  st.phase = 'life';
  st.messages = [
    { role: 'user', content: '去坊市', id: 'm1', turnId: 't1', round: 1 },
    { role: 'assistant', content: '到了。', id: 'm2', turnId: 't1', round: 1 },
  ];
  st.eventLog = { events: [{ id: 'ev1', kind: 'world', summary: '抵达坊市',
    turn: 1, at: 1, source: 'ai', status: 'active', importance: 2 }] };
  return st;
};
const queue = (st, id, summary, extra = {}) => queueHistoryDraft(st, {
  legacyId: id, kind: 'world', summary, source: 'ai', turn: 2, at: 2, ...extra,
});

// 新事件形状非法被事实门隔离 → 草案同批清掉，合法草案保留。
{
  const st = base();
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.eventLog.events.push(
    { id: 'ev-bad', kind: '不存在的类型', summary: '坏事件', turn: 2, at: 2, source: 'ai', status: 'active' },
    { id: 'ev-ok', kind: 'world', summary: '好事件', turn: 2, at: 2, source: 'ai', status: 'active' },
  );
  queue(st, 'ev-bad', '坏事件');
  queue(st, 'ev-ok', '好事件');
  const result = gateCandidateSave(st, baseline,
    { text: '继续', slotId: 's', attemptId: 'R1', raw: '正文。' });
  applyCandidateRollback(st, result.rollbackPlan);
  assert.deepEqual(st.eventLog.events.map(e => e.id), ['ev1', 'ev-ok']);
  assert.deepEqual(peekPendingHistory(st).drafts.map(d => d.legacyId), ['ev-ok'],
    '被隔离事件的草案必须清掉，不许 flush 复活');
}

// 终态复活被恢复原条 → 生命周期草案清掉；摘要被改恢复 → 草案清掉。
{
  const st = base();
  st.eventLog.events[0].status = 'void';
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.eventLog.events[0].status = 'active';
  st.eventLog.events[0].summary = '改过的摘要';
  queue(st, 'ev1', '改过的摘要');
  queueHistoryLifecycleDraft(st, {
    legacyId: 'ev1', revisesLegacyId: 'ev1', kind: 'world', summary: '改过的摘要',
    source: 'ai', turn: 2, at: 2, status: 'void',
  });
  const result = gateCandidateSave(st, baseline,
    { text: '继续', slotId: 's', attemptId: 'R1', raw: '正文。' });
  applyCandidateRollback(st, result.rollbackPlan);
  assert.equal(st.eventLog.events[0].status, 'void');
  assert.equal(st.eventLog.events[0].summary, '抵达坊市');
  assert.equal(peekPendingHistory(st).drafts.length, 0,
    '与恢复后事件不一致的草案全清');
}

// 合法了结：事件 closed + 生命周期草案一致 → 保留；跨度不误清。
{
  const st = base();
  st.eventLog.events[0].status = 'closed';
  queueHistoryLifecycleDraft(st, {
    legacyId: 'ev1', revisesLegacyId: 'ev1', kind: 'world', summary: '抵达坊市',
    source: 'ai', turn: 2, at: 2, status: 'closed',
  });
  recordUnverifiedTimeSpan(st, { days: '3', raw: '[时] 3', turn: 2, at: 2 });
  assert.equal(purgePendingHistory(st), 0);
  assert.equal(peekPendingHistory(st).drafts.length, 1);
  assert.equal(peekPendingHistory(st).spans.length, 1, '待核对跨度不随事件回滚清理');
}

// 转界被回滚（分支不一致）→ note 清掉。
{
  const st = base();
  st.timeline = { iteration: 2 };
  noteTimelineTransition(st, 'next', 2);
  st.timeline = { iteration: 1 };
  assert.equal(purgePendingHistory(st), 1);
  assert.equal(peekPendingHistory(st).notes.length, 0);
}

// 解析事务回滚：事务内攒的跨度/草案截回标记前，标记前保留。
{
  const st = base();
  recordUnverifiedTimeSpan(st, { days: '1', raw: '[时] 1', turn: 1, at: 1 });
  const mark = markPendingHistory(st);
  recordUnverifiedTimeSpan(st, { days: '9', raw: '[时] 9', turn: 2, at: 2 });
  queue(st, 'ev1', '抵达坊市');
  rollbackPendingHistory(st, mark);
  assert.deepEqual(peekPendingHistory(st).spans.map(s => s.days), ['1'],
    '事务回滚后本事务跨度不许残留落盘');
  assert.equal(peekPendingHistory(st).drafts.length, 0);
  const parser = readFileSync(new URL('../src/wanshi/protocol/parser.ts', import.meta.url), 'utf8');
  assert.ok(parser.includes('rollbackPendingHistory(this.ctx.state, tx.pendingMark)'),
    'rollbackTx 须同批回滚 sidecar');
}

// 接线：回滚入口与落盘前都对账。
{
  const wire = readFileSync(new URL('../src/wanshi/core/awareness/wire.ts', import.meta.url), 'utf8');
  const storage = readFileSync(new URL('../src/wanshi/core/storage.ts', import.meta.url), 'utf8');
  assert.ok(wire.includes('purgePendingHistory(state)'), 'applyCandidateRollback 须清 sidecar');
  assert.ok(storage.includes('purgePendingHistory(state)'), 'commitTurnHistory 落盘前须对账');
}

console.log('PASS pending-history-purge');
