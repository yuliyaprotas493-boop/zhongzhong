// 兑现回响 + breached 迟到补兑 + 终态容量帽/单调计数器回归。
// 运行：bun tests/echo-latepay-capacity.mjs
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};

const { allocOpenItemId, trimTerminalOpenItems, recordMissedOpenItemEcho,
  updateOpenItems, OPEN_ITEMS_TERMINAL_CAP } =
  await import('../src/wanshi/core/openItems.ts');
const { migrateStateDetailed } = await import('../src/wanshi/core/storage.ts');
const { buryPromise, payoffPromise, advancePromises, promiseOnDeath,
  projectPromises, PROMISE_PROJECTION_ALL } =
  await import('../src/wanshi/core/mind/promiseWire.ts');
const { settleLedgerSettlementLines } =
  await import('../src/wanshi/core/mind/ledgerSettle.ts');
const { settleRetireTurn, shouldRetireOpenItemPromises } =
  await import('../src/wanshi/core/mind/retireHost.ts');
const { MIND_SETTLEMENT_CONTRACT_TEXT } =
  await import('../src/wanshi/core/mind/sceneGateWire.ts');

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
const mindState = (promises, extra = {}) => ({
  mind: {
    version: 1, turn: 20, ledger: { facts: [], beliefs: [] },
    promises, ...extra,
  },
});
const promise = (over = {}) => ({
  id: 'debt#1', kind: 'debt', text: '还三块灵石', debtor: '甲', creditor: '乙',
  stakes: 3, interest: 0, buriedTurn: 1, dueTurn: 3, status: 'open',
  paid: 0, amount: 3, tier: 'normal', evidence: [], ...over,
});

// 1 missed 回响：真 missed 进 pending、假 missed 过滤、原因细分、去重
{
  const st = lifeState(2, {
    openItems: [
      { id: 1, kind: 'promise', text: '还钱', deadlineRound: null, createdRound: 1, status: 'done', closedRound: 2 },
      { id: 2, kind: 'hook', text: '追查', deadlineRound: null, createdRound: 1, status: 'done', closedRound: 1 },
      { id: 3, kind: 'hook', text: '伏笔', deadlineRound: null, createdRound: 1, status: 'open' },
    ],
    mind: { version: 1, turn: 2, ledger: { facts: [], beliefs: [] },
      promises: [{ ...promise(), id: 'hook#7', kind: 'hook', text: '旧钩',
        debtor: null, creditor: null, status: 'dissolved' }] },
  });
  const missed = [
    { kind: 'promise', id: 1, outcome: 'done' },   // 同轮先结：假
    { kind: 'hook', id: 7, outcome: 'done' },      // 退役直达已结：假
    { kind: 'hook', id: 2, outcome: 'done' },      // 已结重复报：真
    { kind: 'promise', id: 3, outcome: 'done' },   // 种类反：真
    { kind: 'promise', id: 9, outcome: 'void' },   // 号不存在：真
  ];
  assert.equal(recordMissedOpenItemEcho(st, missed, 3), 3);
  assert.equal(st.ledger.pending.length, 3);
  assert.ok(st.ledger.pending[0].reason.includes('已了结'));
  assert.ok(st.ledger.pending[1].reason.includes('种类反'));
  assert.ok(st.ledger.pending[2].reason.includes('不在未了结清单'));
  assert.equal(recordMissedOpenItemEcho(st, missed, 3), 0, 'deterministic id dedupe');
  assert.equal(st.ledger.pending.length, 3);
}

// 2 单调号：清掉最大号不复用；终态帽裁最旧、open/dirty 不动、计数
{
  const st = { openItems: [
    { id: 5, kind: 'hook', text: 'a', deadlineRound: null, createdRound: 1, status: 'done', closedRound: 2 },
  ], openItemsNextId: 6 };
  st.openItems = [];
  assert.equal(allocOpenItemId(st), 6, 'no reuse after prune');
  assert.equal(st.openItemsNextId, 7);
  const many = { openItems: [] };
  for (let i = 1; i <= OPEN_ITEMS_TERMINAL_CAP + 3; i++)
    many.openItems.push({ id: i, kind: 'hook', text: `t${i}`,
      deadlineRound: null, createdRound: 1, status: 'done', closedRound: i });
  many.openItems.push({ id: 999, kind: 'promise', text: 'open',
    deadlineRound: null, createdRound: 1, status: 'open' });
  assert.equal(trimTerminalOpenItems(many, new Set([1])), 2,
    'dirty exempt soft cap');
  assert.ok(many.openItems.some(i => i.id === 1), 'dirty kept');
  assert.ok(many.openItems.some(i => i.id === 999), 'open kept');
  assert.equal(many.openItemsEvicted, 2);
  assert.equal(allocOpenItemId(many), 1000);
}

// 3 旧档回填四源下限 + 坏计数器修复 + 存量超帽裁剪
{
  const st = lifeState(2, {
    openItems: [
      { id: 4, kind: 'hook', text: '在', deadlineRound: null, createdRound: 1, status: 'open' },
      { id: 30, kind: 'bogus', text: '坏', deadlineRound: null, createdRound: 1, status: 'open' },
    ],
    chronicle: { '大事记': 'T2·[报] 兑现|承诺#12' },
    historySummaries: { 1: { line: 'x', promise: '#20已兑现' } },
    mind: { version: 1, turn: 2, ledger: { facts: [], beliefs: [] },
      promises: [{ ...promise(), id: 'hook#25', kind: 'hook', text: '镜',
        debtor: null, creditor: null, buriedTurn: 1, dueTurn: null }] },
    openItemsNextId: '坏',
  });
  const { state } = migrateStateDetailed(st);
  assert.equal(state.openItemsNextId, 31, 'raw max id floor wins');
  assert.equal(state.openItems.length, 1, 'bad item quarantined');
}

// 4 breached 迟到补兑：部分付保持 breached、足额 paid+痕迹、额冻结
{
  let st = mindState([promise({ interest: 0.1 })]);
  st = advancePromises(st, 20).state;
  let p = st.mind.promises[0];
  assert.equal(p.status, 'breached');
  assert.equal(p.breachedTurn, 20);
  const frozen = p.amount;
  assert.ok(st.mind.ledger.facts.some(f => f.id === 'breach_debt_1'));
  const partial = payoffPromise(st, 'debt#1',
    { evidence: '先还一点', amount: 1, turn: 30 });
  assert.ok(partial.ok);
  p = partial.state.mind.promises[0];
  assert.equal(p.status, 'breached', 'partial keeps breached');
  assert.equal(p.amount, frozen, 'amount frozen at breach, no interest jump');
  const full = payoffPromise(partial.state, 'debt#1',
    { evidence: '余款结清', turn: 31 });
  assert.ok(full.ok);
  p = full.state.mind.promises[0];
  assert.equal(p.status, 'paid');
  assert.equal(p.tier, 'breach', 'late mark kept');
  assert.equal(p.breachedTurn, 20);
  assert.equal(p.paidTurn, 31);
  assert.ok(full.state.mind.ledger.facts.some(f => f.id === 'breach_debt_1'),
    'breach fact kept');
  assert.ok(full.state.mind.ledger.facts.some(f => f.id === 'latepaid_debt_1'));
  assert.ok(full.state.mind.ledger.beliefs.some(b => b.holder === '乙'
    && b.text.includes('迟到补兑')));
  // 同文 breached 未清不得另立新账
  const dup = buryPromise(st, { kind: 'debt', text: '还三块灵石',
    debtor: '甲', creditor: '乙', turn: 21 });
  assert.equal(dup.reason, 'dup');
}

// 5 [诺结] 匹配 breached 唯一才结；多候选/改期 breached 计回响不静默
{
  const breached = promise({ status: 'breached', tier: 'breach', breachedTurn: 12 });
  const r = settleLedgerSettlementLines(mindState([breached]),
    '[诺结] 还三块灵石|据:当面结清', 20, ['甲', '乙']);
  assert.equal(r.state.mind.promises[0].status, 'paid');
  const multi = settleLedgerSettlementLines(
    mindState([breached, promise({ id: 'debt#2' })]),
    '[诺结] 还三块灵石|据:当面结清', 20, ['甲', '乙']);
  assert.ok((multi.omittedLines ?? 0) >= 1, 'ambiguous counts echo');
  assert.equal(multi.state.mind.promises[0].status, 'breached');
  const renego = settleLedgerSettlementLines(mindState([breached]),
    '[诺改] 还三块灵石|延:3轮|许:乙', 20, ['甲', '乙']);
  assert.ok((renego.omittedLines ?? 0) >= 1, 'breached renego not silent');
  assert.equal(renego.state.mind.promises[0].status, 'breached');
  assert.ok(MIND_SETTLEMENT_CONTRACT_TEXT.includes('已违约的后来真兑现了'),
    'contract teaches late payoff');
}

// 6 投影展示 breached；退役判定 breached 算未清
{
  const st = mindState([promise({ status: 'breached', tier: 'breach', breachedTurn: 12 })]);
  const proj = projectPromises(st,
    { turn: 20, presentAgents: PROMISE_PROJECTION_ALL });
  assert.ok(proj.text.includes('已违约') && proj.text.includes('仍可补兑'));
  const retireState = { ...st, mind: { ...st.mind,
    openItemsRetire: { phase: 'readonly-archive' } } };
  assert.equal(shouldRetireOpenItemPromises(retireState, true, false), false,
    'breached counts as unsettled');
}

// 7 死亡：breached debt 转继承人；欠誓者亡违约留事实
{
  const st = mindState([promise({ status: 'breached', tier: 'breach', breachedTurn: 12 })]);
  const r = promiseOnDeath(st, '乙', { heir: '丙', turn: 20 });
  assert.equal(r.state.mind.promises[0].creditor, '丙');
  assert.equal(r.state.mind.promises[0].status, 'breached');
  const oath = mindState([promise({ id: 'oath#1', kind: 'oath', text: '守山门' })]);
  const r2 = promiseOnDeath(oath, '甲', { turn: 20 });
  assert.equal(r2.state.mind.promises[0].status, 'breached');
  assert.equal(r2.state.mind.promises[0].breachedTurn, 20);
  assert.ok(r2.state.mind.ledger.facts.some(f => f.id === 'breach_oath_1'));
}

// 8 seq 单调：淘汰最大终态后不复用；读档回填含事实下限
{
  let st = mindState([], { promisesNextSeq: 41 });
  const r = buryPromise(st, { kind: 'debt', text: '新账',
    debtor: '甲', creditor: '乙', turn: 20 });
  assert.equal(r.id, 'debt#41');
  assert.equal(r.state.mind.promisesNextSeq, 42);
  const legacy = lifeState(2, {
    mind: { version: 1, turn: 20,
      ledger: { facts: [{ id: 'breach_debt_33', text: '甲违了「旧」', turn: 12 }],
        beliefs: [] },
      promises: [promise({ buriedTurn: 1 })] },
  });
  const { state } = migrateStateDetailed(legacy);
  assert.equal(state.mind.promisesNextSeq, 34, 'fact suffix floor');
}

// 9 同文钩子了结→终态裁掉→重立：镜像新建不恒脏
{
  const st = {
    openItems: [{ id: 9, kind: 'hook', text: '伏笔', deadlineRound: null,
      createdRound: 5, status: 'open' }],
    mind: { version: 1, turn: 5, ledger: { facts: [], beliefs: [] },
      promises: [{ ...promise(), id: 'hook#3', kind: 'hook', text: '伏笔',
        debtor: null, creditor: null, status: 'dissolved', buriedTurn: 1,
        dueTurn: null }] },
  };
  const r = settleRetireTurn(st, 5, { enabled: true });
  const hooks = r.state.mind.promises.filter(p => p.kind === 'hook');
  assert.equal(hooks.length, 2, 'new mirror built');
  assert.ok(hooks.some(p => p.id === 'hook#9' && p.status === 'open'));
  assert.equal(r.state.mind.promisesNextSeq, 10, 'mirror advances seq');
}

console.log('echo-latepay-capacity PASS');
