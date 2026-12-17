// 违约通知事件回归：富事件 + outbox 落档 + 到场送达 + ack。
// 运行：bun tests/promise-breach-notice.mjs
import assert from 'node:assert/strict';

const { settleLedgerSettlementLines } =
  await import('../src/wanshi/core/mind/ledgerSettle.ts');
const { settleMindHostTurn } =
  await import('../src/wanshi/core/mind/hostWire.ts');
const { buildMindHostProjectionBlocks } =
  await import('../src/wanshi/core/mind/projectionHost.ts');
const { advancePromises, projectPromises, PROMISE_PROJECTION_ALL,
  renegotiatePromise } =
  await import('../src/wanshi/core/mind/promiseWire.ts');
const { MIND_SETTLEMENT_CONTRACT_TEXT } =
  await import('../src/wanshi/core/mind/sceneGateWire.ts');
const { migrateStateDetailed } = await import('../src/wanshi/core/storage.ts');
const { SAVE_FORMAT_VERSION } = await import('../src/wanshi/core/saveVersion.ts');

const mindState = (promises, extra = {}) => ({
  mind: {
    version: 1, turn: 20, ledger: { facts: [], beliefs: [] },
    promises, ...extra,
  },
});
const promise = (over = {}) => ({
  id: 'debt#1', kind: 'debt', text: '还三块灵石', debtor: '甲',
  creditor: '乙', stakes: 3, interest: 0, buriedTurn: 1, dueTurn: 3,
  status: 'open', paid: 0, amount: 3, tier: 'pressure', evidence: [],
  ...over,
});
const confirmed = {
  sceneParseRate: 0.95, sceneF1: 0.9, spuriousLines: 0,
  sampleCount: 30, verifiedAt: '2026-12-15',
};
const blocksOf = (state, input) => buildMindHostProjectionBlocks(
  state, { turn: 21, ...input }, { enabled: true }).blocks;
const noticeBlock = (state, input) => blocksOf(state, input)
  .find(b => b.key === 'mindPromiseBreachNotice');

// 1 逾期轮轨违约：富事件 + outbox + host 透传；重放零增量
{
  assert.ok(MIND_SETTLEMENT_CONTRACT_TEXT.includes('违约通知'),
    '合同教违约通知下文');
  const host = settleMindHostTurn(mindState([promise()], { turn: 11 }),
    { text: '正文。', turnId: 11, knownAgents: ['甲', '乙'] },
    { enabled: true });
  assert.equal(host.promiseEvents.length, 1);
  const e = host.promiseEvents[0];
  assert.equal(e.id, 'debt#1');
  assert.equal(e.cause, 'overdue-turn');
  assert.equal(e.fromTier, 'pressure');
  assert.equal(e.tier, 'breach');
  assert.equal(e.overdueTurns, 8);
  assert.equal(e.overdueTicks, null);
  assert.equal(e.debtor, '甲');
  assert.equal(e.creditor, '乙');
  const p = host.state.mind.promises[0];
  assert.equal(p.status, 'breached');
  assert.equal(p.breachCause, 'overdue');
  assert.equal(host.state.mind.promiseNotices.length, 1);
  assert.equal(host.state.mind.promiseNotices[0].turn, 11);
  // 重放：无新事件、通知不翻倍、事实不翻倍
  const again = settleMindHostTurn(host.state,
    { text: '正文。', turnId: 11, knownAgents: ['甲', '乙'] },
    { enabled: true });
  assert.equal(again.promiseEvents.length, 0);
  assert.equal(again.state.mind.promiseNotices.length, 1);
  assert.equal(again.state.mind.ledger.facts
    .filter(f => f.id === 'breach_debt_1').length, 1);
  // 关时事件为空、状态同引用
  const offState = mindState([promise()], { turn: 11 });
  const off = settleMindHostTurn(offState,
    { text: '正文。', turnId: 11 }, { enabled: false });
  assert.equal(off.state, offState);
  assert.deepEqual(off.promiseEvents, []);
}

// 2 天轨违约：overdueTicks 真值，投影显示天数不显示 ?
{
  const st = mindState([promise({
    dueTurn: null, dueTick: 10, tier: 'pressure',
  })], { worldTime: { tick: 26 } });
  st.mind.turn = 11;
  const r = settleLedgerSettlementLines(st, '正文。', 11, ['甲', '乙']);
  assert.equal(r.promiseEvents[0].cause, 'overdue-tick');
  assert.equal(r.promiseEvents[0].overdueTicks, 16);
  assert.equal(r.promiseEvents[0].overdueTurns, null);
  const proj = projectPromises(r.state, {
    turn: 12, nowTick: 26, presentAgents: PROMISE_PROJECTION_ALL,
  });
  assert.ok(proj.text.includes('逾期8天'), proj.text);
  assert.ok(!proj.text.includes('?'), '不再逾期?轮');
  assert.ok(proj.text.includes('甲欠乙'), '投影带当事人');
  assert.ok(proj.text.includes('逾期未兑'), '投影带成因');
}

// 3 死亡违约：欠誓者亡发事件+通知；债欠方亡/债权人亡消解不发
{
  const oath = promise({ id: 'oath#2', kind: 'oath', text: '守山门三年',
    dueTurn: 99, tier: 'normal' });
  const r = settleLedgerSettlementLines(mindState([oath]), '正文。', 20,
    ['甲', '乙'], null, ['甲']);
  assert.equal(r.promiseEvents.length, 1);
  assert.equal(r.promiseEvents[0].cause, 'death');
  assert.equal(r.promiseEvents[0].overdueTurns, -79, '未到期负值不钳');
  assert.equal(r.state.mind.promises[0].breachCause, 'death');
  assert.equal(r.state.mind.promiseNotices[0].cause, 'death');
  // debt 欠方亡不违约
  const debt = settleLedgerSettlementLines(mindState([promise({ dueTurn: 99, tier: 'normal' })]),
    '正文。', 20, ['甲', '乙'], null, ['甲']);
  assert.equal(debt.state.mind.promises[0].status, 'open');
  assert.equal(debt.promiseEvents.filter(e => e.tier === 'breach').length, 0);
  // 债权人亡 oath 消解不发违约
  const diss = settleLedgerSettlementLines(mindState([oath]), '正文。', 20,
    ['甲', '乙'], null, ['乙']);
  assert.equal(diss.state.mind.promises[0].status, 'dissolved');
  assert.equal(diss.promiseEvents.length, 0);
  // 同亡两种供给顺序结果一致：违约优先
  for (const dead of [['甲', '乙'], ['乙', '甲']]) {
    const both = settleLedgerSettlementLines(mindState([oath]),
      '正文。', 20, ['甲', '乙'], null, dead);
    assert.equal(both.state.mind.promises[0].status, 'breached',
      `同亡顺序 ${dead} 违约优先`);
    assert.equal(both.state.mind.promiseNotices.length, 1);
  }
  // 自誓亡消解不违约
  const self = settleLedgerSettlementLines(mindState([
    promise({ id: 'oath#3', kind: 'oath', text: '自律', debtor: '甲',
      creditor: '甲', dueTurn: 99, tier: 'normal' }),
  ]), '正文。', 20, ['甲'], null, ['甲']);
  assert.equal(self.state.mind.promises[0].status, 'dissolved');
  assert.equal(self.promiseEvents.length, 0);
  // 当轮新立对亡者 oath：第二遍处置违约且只发一次
  const fresh = settleLedgerSettlementLines(mindState([]),
    '[诺] 守山门|类:誓|欠:甲|对:乙|后:9轮', 20,
    ['甲', '乙'], null, ['甲']);
  assert.equal(fresh.state.mind.promises[0].status, 'breached');
  assert.equal(fresh.promiseEvents.filter(e => e.tier === 'breach').length, 1);
  assert.equal(fresh.state.mind.promiseNotices.length, 1);
}

// 4 送达门：不在场不泄漏不报数；到场详细；weak 主角本人送达
{
  const breached = settleLedgerSettlementLines(mindState([promise()], { turn: 11 }),
    '正文。', 11, ['甲', '乙']).state;
  const absent = noticeBlock(breached, {
    capabilityProfile: confirmed,
    scene: { present: ['丙'], departed: [] },
  });
  assert.equal(absent, undefined, '当事人不在场不送达');
  const presentBlocks = blocksOf(breached, {
    capabilityProfile: confirmed,
    scene: { present: ['乙'], departed: [] },
  });
  const present = presentBlocks
    .find(b => b.key === 'mindPromiseBreachNotice');
  assert.ok(present.lines.join('\n').includes('[debt#1·违约通知]'));
  assert.ok(present.lines.join('\n').includes('仍未了结'));
  assert.ok(present.lines.join('\n').includes('只有当事人知情'));
  const promiseBlock = presentBlocks.find(b => b.key === 'mindPromises');
  assert.ok(!promiseBlock?.lines.join('\n').includes('已违约'),
    '通知覆盖时 breached 行抑制不讲两遍');
  assert.ok(present.lines.join('\n').includes('还三块灵石'));
  const weakProtag = noticeBlock(breached, { protagonist: '乙' });
  assert.ok(weakProtag, 'weak 时主角本人是当事人照送');
  const weakOther = noticeBlock(breached, { protagonist: '丙' });
  assert.equal(weakOther, undefined, 'weak 非主角不泄漏');
  // 同轮不送（下一轮起）
  const sameTurn = buildMindHostProjectionBlocks(breached, {
    turn: 11, protagonist: '乙',
  }, { enabled: true }).blocks
    .find(b => b.key === 'mindPromiseBreachNotice');
  assert.equal(sameTurn, undefined);
}

// 5 ack：真注入逐条删，未送达保留；同轮新通知不被旧 ack 误删
{
  const breached = settleLedgerSettlementLines(mindState([promise()], { turn: 11 }),
    '正文。', 11, ['甲', '乙']).state;
  const kept = settleMindHostTurn(breached,
    { text: '正文。', turnId: 12, knownAgents: ['甲', '乙'],
      promiseNoticeDeliveredIds: [] }, { enabled: true });
  assert.equal(kept.state.mind.promiseNotices.length, 1, '未送达保留');
  const acked = settleMindHostTurn(breached,
    { text: '正文。', turnId: 12, knownAgents: ['甲', '乙'],
      promiseNoticeDeliveredIds: ['debt#1'] }, { enabled: true });
  assert.equal(acked.state.mind.promiseNotices, undefined, 'ack 后删净');
  // ack id 与本轮新违约同 id（turn 不早于本轮）不误删
  const fresh = settleMindHostTurn(mindState([promise()], { turn: 11 }),
    { text: '正文。', turnId: 11, knownAgents: ['甲', '乙'],
      promiseNoticeDeliveredIds: ['debt#1'] }, { enabled: true });
  assert.equal(fresh.state.mind.promiseNotices.length, 1);
}

// 6 改期双轨同延：只延轮不让天轨同轮违约
{
  const st = mindState([promise({ dueTurn: 10, dueTick: 20 })]);
  const r = renegotiatePromise(st, 'debt#1',
    { byCreditor: '乙', extendBy: 5, turn: 9 });
  assert.equal(r.state.mind.promises[0].dueTurn, 15);
  assert.equal(r.state.mind.promises[0].dueTick, 30, '天轨同延');
  const adv = advancePromises(r.state, 11, 22);
  assert.notEqual(adv.state.mind.promises[0].status, 'breached');
}

// 7 同文异账第二次违约事实/信念不被文本去重吞；继承人信念
{
  const first = settleLedgerSettlementLines(mindState([promise()], { turn: 11 }),
    '正文。', 11, ['甲', '乙']).state;
  // 补兑结清后异轮重立同文再违约
  const paid = settleLedgerSettlementLines(first,
    '[诺结] 还三块灵石|据:当面还清', 12, ['甲', '乙']).state;
  const reborn = settleLedgerSettlementLines(paid,
    '[诺] 还三块灵石|类:债|欠:甲|对:乙|后:1轮|额:3', 13,
    ['甲', '乙']).state;
  const second = settleLedgerSettlementLines(reborn, '正文。', 22,
    ['甲', '乙']).state;
  const breachFacts = second.mind.ledger.facts
    .filter(f => f.id.startsWith('breach_'));
  assert.equal(breachFacts.length, 2, '同文两次违约各记事实');
  assert.equal(second.mind.ledger.beliefs
    .filter(b => b.holder === '乙' && b.text.includes('违了')).length, 2);
  // breached debt 债权人亡转继承人：继承人有信念、通知债权人更新
  const inherited = settleLedgerSettlementLines(first,
    '[承] 乙|承:丙', 12, ['甲', '乙', '丙'], null, ['乙']).state;
  assert.equal(inherited.mind.promises[0].creditor, '丙');
  assert.ok(inherited.mind.ledger.beliefs.some(
    b => b.holder === '丙' && b.text.includes('违了')), '继承人信念');
  assert.equal(inherited.mind.promiseNotices[0].creditor, '丙');
}

// 8 hook 封顶 pressure 无通知；迁移与版本
{
  const hook = settleLedgerSettlementLines(mindState([
    promise({ id: 'hook#9', kind: 'hook', text: '井底有声',
      debtor: null, creditor: null }),
  ]), '正文。', 30, []);
  assert.equal(hook.state.mind.promises[0].status, 'open');
  assert.equal(hook.state.mind.promiseNotices, undefined);

  assert.equal(SAVE_FORMAT_VERSION, 5);
  const breached = settleLedgerSettlementLines(mindState([promise()], { turn: 11 }),
    '正文。', 11, ['甲', '乙']).state;
  const life = {
    phase: 'life', step: 0, character: {}, stats: {},
    messages: [{ role: 'assistant', content: '开场。' }],
    decisions: [], dash: { items: [], people: [] }, chronicle: {},
    chronicleTurns: 0, ended: false, genre: 'xianxia',
    mind: breached.mind,
  };
  const mig = migrateStateDetailed(structuredClone(life)).state;
  assert.equal(mig.mind.promises[0].breachCause, 'overdue', '成因过迁移');
  assert.equal(mig.mind.promiseNotices.length, 1, '通知过迁移');
  const bad = structuredClone(life);
  bad.mind.promiseNotices[0].cause = 'bogus';
  bad.mind.promises[0].breachCause = 'bogus';
  const mig2 = migrateStateDetailed(bad).state;
  assert.equal(mig2.mind.promiseNotices, undefined, '坏通知隔离');
  assert.equal(mig2.mind.promises.length, 0, '坏成因整条隔离');
  // 旧账无成因投影明说未明不猜
  const legacy = mindState([promise({ status: 'breached',
    tier: 'breach', breachedTurn: 11 })]);
  const proj = projectPromises(legacy,
    { turn: 12, presentAgents: PROMISE_PROJECTION_ALL });
  assert.ok(proj.text.includes('成因未明'), proj.text);
}

// 9 信念去重：通知真展示时债权人程序信念不重复讲；
// 第三方/债务人同文信念保留；ack 后信念恢复唯一提及；
// 总预算拒通知时 fallback 恢复全量，宁双不藏。
{
  const breached = settleLedgerSettlementLines(mindState([promise()], { turn: 11 }),
    '正文。', 11, ['甲', '乙']).state;
  breached.mind.ledger.beliefs.push(
    { id: 'other-yi', holder: '乙', text: '甲明日会来', conf: 0.9, turn: 11 },
    { id: 'third', holder: '丙', text: '甲违了「还三块灵石」', conf: 0.8, turn: 11 },
    { id: 'debtor', holder: '甲', text: '甲违了「还三块灵石」', conf: 0.8, turn: 11 },
  );
  const blocks = blocksOf(breached, {
    capabilityProfile: confirmed,
    scene: { present: ['甲', '乙', '丙'], departed: [] },
  });
  const belief = blocks.find(b => b.key === 'mindBeliefs');
  const beliefText = belief.lines.join('\n');
  assert.ok(!beliefText.includes('乙认为：甲违了'), beliefText);
  assert.ok(beliefText.includes('乙认为：甲明日会来'), beliefText);
  assert.ok(beliefText.includes('丙认为：甲违了'), beliefText);
  assert.ok(beliefText.includes('甲认为：甲违了'), beliefText);
  assert.ok(belief.fallback.lines.join('\n').includes('乙认为：甲违了'),
    'fallback 带未排除全量');
  assert.ok(breached.mind.ledger.beliefs.some(b => b.holder === '乙'
    && b.text.includes('违了')), '投影去重不删账');
  const acked = structuredClone(breached);
  delete acked.mind.promiseNotices;
  const after = blocksOf(acked, {
    capabilityProfile: confirmed,
    scene: { present: ['乙'], departed: [] },
  }).find(b => b.key === 'mindBeliefs');
  assert.ok(after.lines.join('\n').includes('乙认为：甲违了'),
    'ack 后信念恢复');
  const { budgetRequest } = await import('../src/wanshi/core/requestBudget.ts');
  const notice = blocks.find(b => b.key === 'mindPromiseBreachNotice');
  const out = budgetRequest({}, {
    priorityCount: 1, required: {}, tiers: [{ ...notice, max: 50 }, belief],
  }, [{ role: 'user', content: '继续' }], [], 700);
  const system = JSON.stringify(out);
  assert.ok(system.includes('乙认为：甲违了'),
    '通知被总预算拒时信念 fallback 恢复');
}

console.log('promise-breach-notice PASS');
