// 承诺退场 + 版本身份回归：作废退场/双认/中文期限、[报] 兑现作废行与期限、
// 存量坏 createdRound 钳回留痕、摘要已了结降权、版本锚点组/删中间槽/相邻锚点、
// checkpoint 前缀摘要、存档版本单源 v2、钩子逾期不违约、双出口交叉同步。
// 运行：bun tests/promise-retire-variant.mjs
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};

const { parseOpenItemField, updateOpenItems, openItemLines } =
  await import('../src/wanshi/core/openItems.ts');
const { parseReportLines, applyReportLines } =
  await import('../src/wanshi/core/settlement.ts');
const { migrateStateDetailed } = await import('../src/wanshi/core/storage.ts');
const { historySummaryLines, backfillHistorySummaries } =
  await import('../src/wanshi/core/historySummary.ts');
const { variantSlots, variantMessageIndex, forkAnchorTurnId } =
  await import('../src/wanshi/core/variantGroups.ts');
const { remapAfterMessageRemoval } =
  await import('../src/wanshi/core/messageIdentity.ts');
const { prefixDigest } = await import('../src/wanshi/core/messageHistory.ts');
const { SAVE_VERSION, inspectSaveEnvelope, sealSaveEnvelope } =
  await import('../src/wanshi/core/saveEnvelope.ts');
const { SUPPORTED_VERSION } = await import('../src/wanshi/core/saveIo.ts');
const { SAVE_FORMAT_VERSION } = await import('../src/wanshi/core/saveVersion.ts');
const { advancePromises } = await import('../src/wanshi/core/mind/promiseWire.ts');
const { settleRetireTurn } = await import('../src/wanshi/core/mind/retireHost.ts');
const { CORE_CONTRACT } = await import('../src/wanshi/text/coreContract.ts');
const { SETTLEMENT_PROTOCOL } = await import('../src/wanshi/core/ablation.ts');

const user = (input) => ({
  role: 'user',
  content: JSON.stringify({ 玩家输入: input, 当前阶段: '人生 · 自由行动' }),
});
const asst = (text) => ({ role: 'assistant', content: text });
function lifeState(rounds, extra = {}) {
  const messages = [];
  for (let i = 1; i <= rounds; i++) messages.push(user(`行动${i}`), asst(`正文${i}。`));
  return {
    phase: 'life', step: 0, character: {}, stats: {}, messages, decisions: [],
    dash: { items: [], people: [] }, chronicle: {}, chronicleTurns: 0,
    ended: false, updatedAt: null, genre: 'xianxia', ...extra,
  };
}
const T = (n) => `w1:turn:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const M = (n) => `w1:message:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

// 1 合同教格式 + 作废写法；[报] 协议教兑现/作废/期限
assert.ok(CORE_CONTRACT.includes('新承诺：…，N轮内'), 'contract teaches prefix');
assert.ok(CORE_CONTRACT.includes('#N已放弃'), 'contract teaches void');
assert.ok(SETTLEMENT_PROTOCOL.includes('兑现|承诺#N'), 'report teaches resolve');
assert.ok(SETTLEMENT_PROTOCOL.includes('作废|承诺#N'), 'report teaches void');

// 2 解析：作废、段内双认、中文期限、0轮内钳1、正文里的标记不摘
{
  const p = parseOpenItemField('#2已放弃；#3已兑现，新承诺：还钱，三轮内', 'promise');
  assert.deepEqual(p.voids, [2]);
  assert.deepEqual(p.resolves, [3]);
  assert.equal(p.creates.length, 1);
  assert.equal(p.creates[0].deadlineIn, 3);
  const q = parseOpenItemField('新钩子：他说#3已兑现是假的，5轮内', 'hook');
  assert.deepEqual(q.resolves, [], 'marker inside create text not stripped');
  assert.equal(q.creates.length, 1);
  assert.equal(parseOpenItemField('新承诺：还钱，0轮内', 'promise').creates[0].deadlineIn, 1);
}

// 3 updateOpenItems：作废退场 + missed 回响 + closedRound
{
  const st = lifeState(2, {
    openItems: [
      { id: 1, kind: 'promise', text: '还钱', deadlineRound: 2, createdRound: 1, status: 'open' },
      { id: 2, kind: 'hook', text: '追查', deadlineRound: null, createdRound: 1, status: 'open' },
    ],
  });
  st.messages[3] = asst('正文。\n[摘要] 决定:: 做事 | 承诺:: #1已放弃；#9已兑现 | 钩子:: #2已失效 | 变化:: 无');
  const r = updateOpenItems(st, 3);
  assert.equal(st.openItems[0].status, 'void');
  assert.equal(st.openItems[1].status, 'void');
  assert.ok(st.openItems[0].closedRound >= 1);
  assert.deepEqual(r.missed, [{ kind: 'promise', id: 9, outcome: 'done' }]);
  assert.equal(openItemLines(st).length, 0, 'void items no longer催');
}

// 4 [报] 期限 + 兑现/作废行 + 未生效进 pending
{
  const st = lifeState(1, { chronicle: {}, openItems: [] });
  const parsed = parseReportLines('[报]\n承诺|还钱，3轮内\n钩子|追查，五轮内\n决定|出发');
  assert.equal(parsed.pending.length, 0, JSON.stringify(parsed.pending));
  const { previewCandidate } = await applyReportLines(st, parsed.lines, 2, 2);
  assert.equal(previewCandidate.openItems.length, 2);
  assert.equal(previewCandidate.openItems[0].deadlineRound,
    previewCandidate.openItems[0].createdRound + 3);
  assert.equal(previewCandidate.openItems[1].deadlineRound,
    previewCandidate.openItems[1].createdRound + 5);
  const p2 = parseReportLines('[报]\n兑现|承诺#1\n作废|钩子#2\n兑现|承诺#99');
  const r2 = await applyReportLines(previewCandidate, p2.lines, 4, 4);
  assert.equal(r2.previewCandidate.openItems[0].status, 'done');
  assert.equal(r2.previewCandidate.openItems[1].status, 'void');
  assert.ok(r2.pending.some(x => x.reason.includes('#99')), 'missed resolve echoed');
}

// 5 存量坏 createdRound 钳回 + 留痕 + 幂等；坏形状/重复 id 隔离；void 合法
{
  const st = lifeState(3, {
    chronicle: { '大事记': 'T5·[报] 承诺|还钱，3轮内' },
    openItems: [
      { id: 1, kind: 'promise', text: '还钱', deadlineRound: 99, createdRound: 90, status: 'open' },
      { id: 2, kind: 'hook', text: '旧钩', deadlineRound: null, createdRound: 1, status: 'void' },
      { id: 2, kind: 'hook', text: '重复号', deadlineRound: null, createdRound: 1, status: 'open' },
      { id: 3, kind: 'promise', text: '坏轮', deadlineRound: null, createdRound: 1.5, status: 'open' },
    ],
  });
  const { quarantined } = migrateStateDetailed(st);
  assert.equal(st.openItems.length, 2, 'dup/bad quarantined, void kept');
  assert.ok(st.openItems[0].createdRound <= 3, 'clamped to life round');
  assert.equal(st.openItems[0].deadlineRound - st.openItems[0].createdRound, 9,
    'deadline shifted by same delta');
  assert.ok(quarantined.some(q => q.kind === 'openItems-round-clamp'), 'clamp traced');
  const again = migrateStateDetailed(st);
  assert.ok(!again.quarantined.some(q => q.kind === 'openItems-round-clamp'), 'idempotent');
}

// 6 origin 形状清洗
{
  const st = lifeState(1, { messageOrigin: { parent: 42, index: 'x' } });
  migrateStateDetailed(st);
  assert.equal(st.messageOrigin, undefined);
  const st2 = lifeState(1, { messageOrigin: { parent: 'a', index: -1, anchorTurnId: T(1) } });
  migrateStateDetailed(st2);
  assert.equal(st2.messageOrigin.index, -1, 'invalidated index with anchor kept');
  const st3 = lifeState(1, { messageOrigin: { parent: 'a', index: 1, anchorTurnId: 'bogus' } });
  migrateStateDetailed(st3);
  assert.equal(st3.messageOrigin.anchorTurnId, undefined);
  assert.equal(st3.messageOrigin.index, 1);
}

// 7 摘要已了结降权标注
{
  const st = lifeState(8);
  for (let i = 1; i <= 8; i++) {
    st.messages[i * 2 - 1] = asst(
      `正文${i}。\n[摘要] 决定:: 做事${i} | 承诺:: 新承诺：还钱${i}，2轮内 | 钩子:: 无 | 变化:: 无`);
  }
  backfillHistorySummaries(st);
  st.openItems = [{ id: 1, kind: 'promise', text: '还钱1', deadlineRound: 3, createdRound: 1, status: 'done' }];
  const lines = historySummaryLines(st);
  assert.ok(lines.some(l => l.includes('承诺（已了结）：')), 'settled labelled');
  assert.ok(lines.some(l => l.includes('承诺：新承诺：还钱2')), 'open stays plain');
}

// 8 版本锚点组：相邻锚点嵌套 + 删中间槽 + 续写后代不入组
{
  const mk = (id, msgs, origin) => ({
    id, state: { ...lifeState(0), messages: msgs, ...(origin ? { messageOrigin: origin } : {}) },
  });
  const u10 = { role: 'user', content: 'u', id: M(10), turnId: T(10), round: 6 };
  const a11 = { role: 'assistant', content: 'a', id: M(11), turnId: T(10), round: 6 };
  const prefix = [user('x'), asst('y')];
  const A = mk('A', [...prefix, u10, a11]);
  // B: 在 assistant(3) 重生成，新 turnId，锚点 T10
  const B = mk('B', [...prefix, { ...u10, id: M(20), turnId: T(20) },
    { role: 'assistant', content: 'a2', id: M(21), turnId: T(20), round: 6 }],
    { parent: 'A', index: 3, anchorTurnId: T(10) });
  // C: 在 B 里编辑 user(2)，继承锚点 T10（forkAnchorTurnId 传播）
  const anchorC = forkAnchorTurnId(B.state, 2);
  assert.equal(anchorC, T(10), 'nested fork inherits anchor');
  const C = mk('C', [...prefix, { role: 'user', content: 'u3', id: M(30), turnId: T(30), round: 6 },
    { role: 'assistant', content: 'a3', id: M(31), turnId: T(30), round: 6 }],
    { parent: 'B', index: 2, anchorTurnId: anchorC });
  // D: A 的续写后代（fork 点在后面，含同轮消息）不是版本
  const D = mk('D', [...prefix, u10, a11, user('next'), asst('next')],
    { parent: 'A', index: 5, anchorTurnId: T(99) });
  const slots = [A, B, C, D];
  assert.deepEqual(variantSlots(slots, 'A', 3).map(s => s.id), ['A', 'B', 'C']);
  assert.deepEqual(variantSlots(slots, 'A', 2).map(s => s.id), ['A', 'B', 'C'],
    'adjacent user anchor same group');
  // 删中间槽 B：A 与 C 仍同组
  assert.deepEqual(variantSlots([A, C, D], 'A', 3).map(s => s.id), ['A', 'C']);
  assert.deepEqual(variantSlots([A, C, D], 'C', 3).map(s => s.id), ['A', 'C']);
  // 定位：C 的 assistant 版在下标 3
  assert.equal(variantMessageIndex(C, 3, A), 3);
  // 旧档无锚点走旧闭包
  const B2 = mk('B2', [...prefix, u10, { ...a11, content: 'old' }], { parent: 'A', index: 3 });
  assert.deepEqual(variantSlots([A, B2], 'A', 3).map(s => s.id), ['A', 'B2']);
}

// 9 remap 删版本消息本身：index 置 -1 不指向下一条
{
  const st = lifeState(3, { messageOrigin: { parent: 'A', index: 3, anchorTurnId: T(10) } });
  remapAfterMessageRemoval(st, new Set([3]));
  assert.equal(st.messageOrigin.index, -1);
  assert.equal(st.messageOrigin.anchorTurnId, T(10));
  const st2 = lifeState(3, { messageOrigin: { parent: 'A', index: 3 } });
  remapAfterMessageRemoval(st2, new Set([1]));
  assert.equal(st2.messageOrigin.index, 2);
}

// 10 checkpoint 前缀摘要：同长度不同版本不同摘要，同前缀同摘要
{
  const a = lifeState(2);
  const b = lifeState(2);
  b.messages[3] = asst('另一版正文。');
  assert.notEqual(prefixDigest(a), prefixDigest(b));
  assert.equal(prefixDigest(a, 2), prefixDigest(b, 2));
  const c = lifeState(2);
  c.messages[3] = { ...c.messages[3], id: M(7), turnId: T(7) };
  assert.notEqual(prefixDigest(a), prefixDigest(c), 'identity in digest');
}

// 11 存档版本单源 v5（违约成因新字段）；旧 v1 信封判 legacy 不判 invalid；未来 v6 newer
{
  assert.equal(SAVE_FORMAT_VERSION, 5);
  assert.equal(SAVE_VERSION, 5);
  assert.equal(SUPPORTED_VERSION, 5);
  const slots = [{ id: 's1', savedAt: '2026-01-01', revision: 1 }];
  const v1 = sealSaveEnvelope(
    { saveVersion: 1, appVersion: '1.3.164', protocolVersion: 2 }, slots, 's1');
  assert.equal(inspectSaveEnvelope({ envelope: v1, slots, activeId: 's1' }).kind, 'legacy');
  const v4 = sealSaveEnvelope(
    { saveVersion: 6, appVersion: '9.9.9', protocolVersion: 2, buildId: 'x' }, slots, 's1');
  assert.equal(inspectSaveEnvelope({ envelope: v4, slots, activeId: 's1' }).kind, 'newer');
}

// 12 钩子逾期不违约；双出口交叉同步
{
  const mind = {
    turn: 1, ledger: { facts: [], beliefs: [] },
    promises: [{
      id: 'hook#1', kind: 'hook', text: '伏笔', debtor: null, creditor: null,
      stakes: 5, interest: 0, buriedTurn: 1, dueTurn: 2, status: 'open',
      paid: 0, amount: 5, tier: 'normal', evidence: [],
    }],
  };
  const r = advancePromises({ mind }, 30);
  assert.equal(r.state.mind.promises[0].status, 'open', 'hook never breached');
  assert.equal(r.state.mind.promises[0].tier, 'pressure');

  const st = {
    mind: {
      turn: 5, ledger: { facts: [], beliefs: [] },
      promises: [
        { id: 'oath#1', kind: 'oath', text: '还钱', debtor: '甲', creditor: '乙', stakes: 5, interest: 0, buriedTurn: 1, dueTurn: 9, status: 'open', paid: 0, amount: 5, tier: 'normal', evidence: [] },
        { id: 'oath#2', kind: 'oath', text: '送信', debtor: '甲', creditor: '乙', stakes: 5, interest: 0, buriedTurn: 1, dueTurn: 9, status: 'paid', paid: 5, amount: 5, tier: 'normal', evidence: ['f_x'] },
      ],
    },
    openItems: [
      { id: 1, kind: 'promise', text: '还钱', deadlineRound: 9, createdRound: 1, status: 'done' },
      { id: 2, kind: 'promise', text: '送信', deadlineRound: 9, createdRound: 1, status: 'open' },
    ],
  };
  const out = settleRetireTurn(st, 6, { enabled: true });
  assert.equal(out.state.mind.promises[0].status, 'dissolved',
    'summary done syncs ledger (not paid)');
  assert.equal(out.state.openItems[1].status, 'done', 'ledger paid syncs openItems');
}

console.log('promise-retire-variant PASS');
