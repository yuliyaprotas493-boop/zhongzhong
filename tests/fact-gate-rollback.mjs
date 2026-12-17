// 事实门真门回归：出处+不变量、字段级回滚保正文。运行：bun tests/fact-gate-rollback.mjs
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
  st.chronicle = { 大事记: '第一行\n第二行', 案底: '封存内容' };
  st.dash = { items: [{ name: '灵石袋', qty: 1 }], people: [{ name: '阿婆', val: 10 }] };
  st.ledger = { entries: [{ id: 'e1', kind: 'income', amount: 50,
    currency: '灵石', desc: '卖药', turn: 1, at: 1, raw: '[账] 收 50' }],
    pending: [] };
  st.eventLog = { events: [{ id: 'ev1', kind: 'world', summary: '抵达坊市',
    turn: 1, at: 1, source: 'ai', status: 'active', importance: 2 }] };
  st.openItems = [{ id: 1, kind: 'hook', text: '旧钩子', status: 'open',
    createdRound: 1 }];
  st.openItemsNextId = 2;
  return st;
};
const gate = (st, baseline, raw) => gateCandidateSave(st, baseline,
  { text: '继续', slotId: 'slot-a', attemptId: 'R1', raw });

// 合法模型块写入放行：[角色]/[卷宗]/[状] 在原文，值合法 → 零回滚。
{
  const st = base();
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.character.道号 = '青冥';
  st.chronicle.人物志 = '阿婆：卖药人';
  st.stats.health = 55;
  const result = gate(st, baseline,
    '正文。\n[角色] 道号::青冥\n[卷宗] 人物志::阿婆：卖药人\n[状] 身体:-5');
  assert.equal(result.factAllowed, true);
  assert.deepEqual(result.violations, []);
  assert.deepEqual(result.rollbackPlan, []);
  assert.equal(result.inferenceLabelled, 2, '新增键仍记推断标注');
}

// 无出处变更整字段回滚，正文与消息不动。
{
  const st = base();
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.character.姓名 = '被改名';
  st.dash.items.push({ name: '凭空剑', qty: 1 });
  const raw = '只是正文，没有协议块。';
  const result = gate(st, baseline, raw);
  assert.equal(result.factAllowed, true, '字段回滚不丢正文');
  assert.ok(result.violations.some(v => v.code === 'no-provenance'));
  applyCandidateRollback(st, result.rollbackPlan);
  assert.equal(st.character.姓名, '沈青');
  assert.equal(st.dash.items.length, 1);
  assert.equal(st.messages.length, 3);
}

// 不变量逐键回滚：stats 跳变、危险键、大事记删行、案底改、终态复活。
{
  const st = base();
  st.ended = false;
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.stats.health = 100; // 60→100 跳变 >15
  st.stats.mood = 65; // 合法保留
  st.character['__proto__'] = 'x';
  st.chronicle.大事记 = '第一行';
  st.chronicle.案底 = '被改';
  const result = gate(st, baseline,
    '[状] 身体:+40 · 心性:+5\n[角色] __proto__::x\n[卷宗] 大事记::第一行\n[卷宗] 案底::被改');
  applyCandidateRollback(st, result.rollbackPlan);
  assert.equal(st.stats.health, 60);
  assert.equal(st.stats.mood, 65, '合法键保留');
  assert.equal(Object.hasOwn(st.character, '__proto__'), false);
  assert.equal(st.chronicle.大事记, '第一行\n第二行');
  assert.equal(st.chronicle.案底, '封存内容');
}

// append-only：既有流水改删恢复、新坏流水隔离进 pending、事件终态复活恢复。
{
  const st = base();
  st.eventLog.events[0].status = 'void';
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.ledger.entries[0].amount = 9999;
  st.ledger.entries.push({ id: 'e2', kind: 'income', amount: -5,
    currency: '灵石', desc: '坏账', turn: 2, at: 2, raw: '[账] 收 -5' });
  st.eventLog.events[0].status = 'active';
  st.eventLog.events.push({ id: 'ev2', kind: 'bogus', summary: '坏事件',
    turn: 2, at: 2, source: 'ai', status: 'active' });
  const result = gate(st, baseline, '[账] 收 -5');
  applyCandidateRollback(st, result.rollbackPlan);
  assert.equal(st.ledger.entries.length, 1);
  assert.equal(st.ledger.entries[0].amount, 50);
  assert.equal(st.ledger.pending.length, 1, '坏流水进待核对不静默吞');
  assert.equal(st.eventLog.events.length, 1);
  assert.equal(st.eventLog.events[0].status, 'void');
}

// 门前冻结字段被改回滚；半截终局整组回滚；[终] 齐全放行。
{
  const st = base();
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  st.openItems[0].status = 'done';
  st.ended = true; // phase 未同步
  const result = gate(st, baseline, '正文[终]');
  applyCandidateRollback(st, result.rollbackPlan);
  assert.equal(st.openItems[0].status, 'open');
  assert.equal(st.ended, false);
  assert.equal(st.phase, 'life');

  const st2 = base();
  const baseline2 = snapshotCandidateBaseline(st2);
  st2.messages.push({ role: 'user', content: '继续' });
  st2.ended = true;
  st2.phase = 'ended';
  const ok = gate(st2, baseline2, '终局正文\n[终] 寿终');
  assert.deepEqual(ok.rollbackPlan, [], '[终] 齐全放行');
}

// 历史前缀被改 → factAllowed=false（唯一整轮拦）；存量违规不翻旧账。
{
  const st = base();
  st.stats.health = 150; // 存量坏值
  const baseline = snapshotCandidateBaseline(st);
  st.messages.push({ role: 'user', content: '继续' });
  const ok = gate(st, baseline, '正文');
  assert.equal(ok.factAllowed, true);
  assert.deepEqual(ok.rollbackPlan, [], '存量违规不修不拦');

  st.messages[0].content = '被改写的历史';
  const bad = gate(st, baseline, '正文');
  assert.equal(bad.factAllowed, false);
  assert.ok(bad.deniedReasons.some(r => r.includes('历史消息前缀')));
}

// 引擎接线：门带 raw、回滚在克隆 working 前单次应用。
const engine = readFileSync(new URL(
  '../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
assert.ok(engine.includes('attemptId: reqId, raw: modelRaw, toolCalls: attemptToolCalls }'), '预检门带原文核出处');
assert.ok(engine.indexOf('applyCandidateRollback(st, candidateGateResult.rollbackPlan)')
  < engine.indexOf('const working = safeClone(st)'), '回滚在克隆 working 前');
assert.equal(engine.split('applyCandidateRollback(st,').length - 1, 1,
  '回滚只应用一次，诊断门不二次应用');

console.log('fact-gate-rollback PASS');
