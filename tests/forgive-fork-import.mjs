// 原谅消解 + fork 历史点复制 + 重复导入去重回归。
// 运行：bun tests/forgive-fork-import.mjs
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};

// 最小 fake IDB：只够 messageHistory 的 points 店
// （open/upgrade、put/get/getAll/getAllKeys/delete、tx 完成）。
const idbData = new Map(); // JSON.stringify(key) -> [key, value]
globalThis.IDBKeyRange = { bound: (lo, hi) => ({ lo, hi }) };
function fakeRequest(run) {
  const req = {};
  queueMicrotask(() => {
    try { req.result = run(); req.onsuccess?.(); }
    catch (e) { req.error = e; req.onerror?.(); }
  });
  return req;
}
globalThis.indexedDB = {
  open() {
    const req = {};
    queueMicrotask(() => {
      const db = {
        close() {},
        createObjectStore() {},
        transaction() {
          const tx = {};
          const objectStore = () => ({
            put: (v, k) => fakeRequest(() => {
              idbData.set(JSON.stringify(k), [k, structuredClone(v)]);
            }),
            get: k => fakeRequest(() =>
              structuredClone(idbData.get(JSON.stringify(k))?.[1])),
            getAll: () => fakeRequest(() =>
              [...idbData.values()].map(([, v]) => structuredClone(v))),
            getAllKeys: () => fakeRequest(() =>
              [...idbData.values()].map(([k]) => structuredClone(k))),
            delete: range => fakeRequest(() => {
              for (const [ks, [k]] of [...idbData]) {
                if (Array.isArray(k) && k[0] === range.lo[0]
                  && k[1] >= range.lo[1] && k[1] <= range.hi[1])
                  idbData.delete(ks);
              }
            }),
          });
          tx.objectStore = objectStore;
          queueMicrotask(() => queueMicrotask(() => tx.oncomplete?.()));
          return tx;
        },
      };
      req.result = db;
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};

const { settleLedgerSettlementLines } =
  await import('../src/wanshi/core/mind/ledgerSettle.ts');
const { projectPromises, PROMISE_PROJECTION_ALL } =
  await import('../src/wanshi/core/mind/promiseWire.ts');
const { MIND_SETTLEMENT_CONTRACT_TEXT } =
  await import('../src/wanshi/core/mind/sceneGateWire.ts');
const { settleRetireTurn } =
  await import('../src/wanshi/core/mind/retireHost.ts');
const { stripMindSettlementText } =
  await import('../src/wanshi/protocol/parser.ts');
const { migrateStateDetailed } = await import('../src/wanshi/core/storage.ts');
const { SAVE_FORMAT_VERSION } = await import('../src/wanshi/core/saveVersion.ts');
const { checkpoint, point, copyForkPoints, forgetPoints, prefixDigest } =
  await import('../src/wanshi/core/messageHistory.ts');
const { stateIdentityFingerprint, detachDuplicateIdentity } =
  await import('../src/wanshi/core/saveIo.ts');
const { variantSlots } = await import('../src/wanshi/core/variantGroups.ts');

const mindState = (promises, extra = {}) => ({
  mind: {
    version: 1, turn: 20, ledger: { facts: [], beliefs: [] },
    promises, ...extra,
  },
});
const promise = (over = {}) => ({
  id: 'debt#1', kind: 'debt', text: '还三块灵石', debtor: '甲', creditor: '乙',
  stakes: 3, interest: 0, buriedTurn: 1, dueTurn: 3, status: 'breached',
  paid: 0, amount: 3, tier: 'breach', evidence: [], breachedTurn: 11, ...over,
});

// 1 原谅消解：breached 债权人原谅 → dissolved，违约事实保留
{
  assert.ok(MIND_SETTLEMENT_CONTRACT_TEXT.includes('[诺免] 内容|许:债权人|据:证据'),
    '合同教诺免');
  assert.equal(stripMindSettlementText('正文。\n[诺免] 还三块灵石|许:乙|据:当面说算了'),
    '正文。', '诺免行不进展示');
  // 许≠债权人：计回响、账不动
  const bad = settleLedgerSettlementLines(mindState([promise()]),
    '[诺免] 还三块灵石|许:丙|据:丙说算了', 20, ['甲', '乙', '丙']);
  assert.equal(bad.state.mind.promises[0].status, 'breached');
  assert.ok((bad.omittedInvalidLines ?? 0) >= 1, '非债权人原谅计回响');
  // 无据不消解
  const noEv = settleLedgerSettlementLines(mindState([promise()]),
    '[诺免] 还三块灵石|许:乙', 20, ['甲', '乙']);
  assert.equal(noEv.state.mind.promises[0].status, 'breached');
  // 正主原谅
  const st = mindState([promise()]);
  st.mind.ledger.facts.push(
    { id: 'breach_debt_1', text: '甲违了「还三块灵石」', turn: 11 });
  const r = settleLedgerSettlementLines(st,
    '[诺免] 还三块灵石|许:乙|据:乙当面说不用还了', 20, ['甲', '乙']);
  const p = r.state.mind.promises[0];
  assert.equal(p.status, 'dissolved');
  assert.equal(p.forgivenBy, '乙');
  assert.equal(p.dissolvedTurn, 20);
  assert.equal(p.breachedTurn, 11, '违约痕迹保留');
  assert.ok(r.state.mind.ledger.facts.some(f => f.id === 'breach_debt_1'),
    '违约事实不删');
  assert.ok(r.state.mind.ledger.facts.some(f => f.id === 'forgiven_debt_1'),
    '原谅另记事实');
  assert.ok(r.state.mind.ledger.beliefs.some(b => b.holder === '乙'
    && b.text.includes('原谅')), '债权人信念更新');
  assert.ok(r.state.mind.ledger.beliefs.some(b => b.holder === '甲'
    && b.text.includes('原谅')), '债务人信念更新');
  assert.equal(p.dissolveEvidence, '乙当面说不用还了');
  // 消解后不再投影催讨
  const proj = projectPromises(r.state,
    { turn: 21, presentAgents: PROMISE_PROJECTION_ALL });
  assert.ok(!proj.text.includes('还三块灵石'), '原谅后不催');
  // 重放零增量：已 dissolved 再写诺免无候选、不报错不翻倍
  const again = settleLedgerSettlementLines(r.state,
    '[诺免] 还三块灵石|许:乙|据:乙当面说不用还了', 20, ['甲', '乙']);
  assert.equal(again.state.mind.ledger.facts
    .filter(f => f.id === 'forgiven_debt_1').length, 1);
  // open 誓也可免；hook 无债权人不可免
  const open = settleLedgerSettlementLines(mindState([
    promise({ id: 'oath#2', kind: 'oath', text: '守山门三年',
      status: 'open', tier: 'normal', breachedTurn: undefined }),
    promise({ id: 'hook#3', kind: 'hook', text: '井底有声',
      debtor: null, creditor: null, status: 'open', tier: 'normal',
      breachedTurn: undefined }),
  ]), '[诺免] 守山门三年|许:乙|据:乙放他下山\n[诺免] 井底有声|许:乙|据:算了',
  20, ['甲', '乙']);
  assert.equal(open.state.mind.promises[0].status, 'dissolved');
  assert.equal(open.state.mind.promises[1].status, 'open', '钩子不走诺免');
  assert.ok((open.omittedInvalidLines ?? 0) >= 1);
  // openItems 同步 void（双出口交叉同步认 dissolved）
  const sync = settleRetireTurn({
    ...r.state,
    openItems: [{ id: 1, kind: 'promise', text: '还三块灵石',
      deadlineRound: null, createdRound: 1, status: 'open' }],
  }, 20, { enabled: true });
  assert.equal(sync.state.openItems[0].status, 'void', '原谅同步清单作废');
  // 存档版本与迁移白名单
  assert.equal(SAVE_FORMAT_VERSION, 5);
  const life = {
    phase: 'life', step: 0, character: {}, stats: {},
    messages: [{ role: 'assistant', content: '开场。' }],
    decisions: [], dash: { items: [], people: [] }, chronicle: {},
    chronicleTurns: 0, ended: false, genre: 'xianxia',
    mind: r.state.mind,
  };
  const mig = migrateStateDetailed(structuredClone(life)).state;
  assert.equal(mig.mind.promises[0].forgivenBy, '乙', '新字段过迁移');
  const badMig = structuredClone(life);
  badMig.mind.promises[0].forgivenBy = '丙';
  const mig2 = migrateStateDetailed(badMig).state;
  assert.equal(mig2.mind.promises.length, 0, 'forgivenBy≠债权人隔离');
}

// 2 fork 历史点复制 + 父链回退
const T = n => `w1:turn:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const M = n => `w1:message:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
function gameState(rounds, extra = {}) {
  const messages = [];
  for (let i = 1; i <= rounds; i++) {
    messages.push({ role: 'user', content: `行动${i}`,
      id: M(i * 2 - 1), turnId: T(i), round: i });
    messages.push({ role: 'assistant', content: `正文${i}。`,
      id: M(i * 2), turnId: T(i), round: i });
  }
  return {
    phase: 'life', step: 0, character: {}, stats: {}, messages,
    decisions: [], dash: { items: [], people: [] }, chronicle: {},
    chronicleTurns: 0, ended: false, genre: 'xianxia',
    worldSeed: 'seed-1', ...extra,
  };
}
{
  const parent = gameState(5);
  for (const n of [2, 4, 6, 8, 10])
    await checkpoint('parent', { ...parent, messages: parent.messages.slice(0, n) });
  // 在 n=6 fork
  const fork = { ...parent, messages: parent.messages.slice(0, 6),
    messageOrigin: { parent: 'parent', index: 5, anchorTurnId: T(3) } };
  assert.equal(await copyForkPoints('parent', 'child', fork), true);
  const childKeys = [...idbData.values()].map(([k]) => k)
    .filter(k => k[0] === 'child').map(k => k[1]).sort((a, b) => a - b);
  assert.deepEqual(childKeys, [2, 4, 6], '只复制 fork 点及以前，不带分叉未来');
  assert.equal((await point('child', fork, 2)).messages.length, 2);
  assert.equal((await point('child', fork, 4)).messages.length, 4);
  // 删父槽后子槽点仍在
  await forgetPoints('parent');
  assert.equal((await point('child', fork, 4)).messages.length, 4,
    '删父槽不丢子槽历史点');
  // 旧 fork（没复制过）靠父链回退
  await checkpoint('parent2', { ...parent, messages: parent.messages.slice(0, 2) });
  const oldFork = { ...parent, messages: parent.messages.slice(0, 6),
    messageOrigin: { parent: 'parent2', index: 5, anchorTurnId: T(3) } };
  assert.equal((await point('oldchild', oldFork, 2)).messages.length, 2,
    '旧 fork 父链回退命中');
  // 编辑 assistant：父槽同长旧文点不进子槽，子槽该长是新文
  const edited = gameState(2);
  edited.messages[3] = { ...edited.messages[3], content: '改过的正文。',
    id: M(99) };
  await checkpoint('parent3', gameState(2));
  await checkpoint('parent3', { ...gameState(2),
    messages: gameState(2).messages.slice(0, 2) });
  assert.equal(await copyForkPoints('parent3', 'child3', edited), true);
  const at4 = [...idbData.values()]
    .find(([k]) => k[0] === 'child3' && k[1] === 4);
  assert.equal(at4[0][2], prefixDigest(edited, 4), '子槽当长是新文点');
  assert.equal((await point('child3', edited, 2)).messages.length, 2);
}

// 旧档首轮：正文快照先写入，再由正式候选回填旧消息身份。
// 原始快照中的账目必须来自原件，不能从当前状态裁掉尾巴伪造。
{
  const { backfillMessageIdentity } = await import('../src/wanshi/core/messageIdentity.ts');
  const original = gameState(0, { stats:{ wealth:17 },
    messages:[{role:'assistant',content:'旧书店。'}] });
  await checkpoint('legacy',original);
  const current = structuredClone(original);
  backfillMessageIdentity(current);
  current.stats.wealth=321;
  current.messages.push(...gameState(1).messages);
  const before = structuredClone(current);
  const revived=await point('legacy',current,1);
  assert.equal(revived?.stats.wealth,17);
  assert.equal(revived.messages[0].id,current.messages[0].id);
  assert.deepEqual(current,before);
  for (const change of [
    s=>s.worldSeed='seed-2',
    s=>s.messages[0].content='另一本书。',
    s=>s.messages[0].id=M(97),
    s=>s.messages[0].turnId=T(55),
    s=>s.messages[0].silent=true,
  ]){
    const foreign=structuredClone(current);change(foreign);
    assert.equal(await point('legacy',foreign,1),undefined,'不接受异世界、异正文或同文异版');
  }
  const stored=[...idbData.values()].find(([k])=>k[0]==='legacy')[1];
  const digest=stored.digest;
  stored.digest='bad';
  assert.equal(await point('legacy',current,1),undefined,'拒绝自身摘要错误的记录');
  stored.digest=digest;
  assert.equal(await copyForkPoints('legacy','legacy-child',current),true);
  await forgetPoints('legacy');
  // 即便旧状态的摘要排在已编号版本之后，也不允许旧账覆盖精确匹配。
  const exact=structuredClone(revived);
  exact.stats.wealth=55;
  await checkpoint('both',exact);
  await checkpoint('both',original);
  assert.equal((await point('both',current,1)).stats.wealth,55);
  assert.equal(await copyForkPoints('both','both-child',current),true);
  assert.equal((await point('both-child',current,1)).stats.wealth,55);
  const copied=await point('legacy-child',current,1);
  assert.equal(copied?.stats.wealth,17);
  assert.equal(copied.messages[0].id,current.messages[0].id);
}

// 3 重复导入：指纹判重 + 脱钩不计版本
{
  const a = gameState(3, {
    messageOrigin: { parent: 'orig', index: 5, anchorTurnId: T(3) },
    updatedAt: '2026-12-15T00:00:00.000Z',
  });
  const b = structuredClone(a);
  delete b.updatedAt; // 导出删 updatedAt，指纹不受影响
  assert.equal(stateIdentityFingerprint(a), stateIdentityFingerprint(b),
    '同内容同指纹（updatedAt 不进）');
  const c = structuredClone(a);
  c.messages[5].content = '不一样的正文。';
  assert.notEqual(stateIdentityFingerprint(a), stateIdentityFingerprint(c));
  const detached = detachDuplicateIdentity(a);
  assert.equal(detached.messageOrigin, undefined);
  assert.equal(detached.worldSeed, 'seed-1', '复制保留种子');
  assert.deepEqual(detached.messages.map(m => m.round),
    a.messages.map(m => m.round), '轮号保留');
  assert.ok(detached.messages.every((m, i) => m.id !== a.messages[i].id
    && m.turnId !== a.messages[i].turnId), '消息身份全换');
  assert.equal(detached.messages[0].turnId, detached.messages[1].turnId,
    '同轮仍同 turnId');
  // 脱钩副本不与原槽计成两个版本；未脱钩的逐字副本会（对照）
  const slots = [
    { id: 'orig', state: a },
    { id: 'copy', state: detached },
    { id: 'rawcopy', state: structuredClone(a) },
  ];
  assert.deepEqual(variantSlots(slots, 'orig', 5).map(s => s.id),
    ['orig'], '脱钩副本不入组，存量逐字副本折叠');
}

// 4 审计补漏：threat 撤回门、亡者原谅、部分段、存量副本折叠
{
  const threat = settleLedgerSettlementLines(mindState([
    promise({ id: 'threat#1', kind: 'threat', text: '不还就砸店',
      status: 'open', tier: 'normal', breachedTurn: undefined, dueTurn: null }),
  ]), '[诺免] 不还就砸店|许:乙|据:乙说算了', 20, ['甲', '乙']);
  assert.equal(threat.state.mind.promises[0].status, 'open',
    '债权人原谅消不掉威胁');
  const withdrawn = settleLedgerSettlementLines(mindState([
    promise({ id: 'threat#1', kind: 'threat', text: '不还就砸店',
      status: 'open', tier: 'normal', breachedTurn: undefined, dueTurn: null }),
  ]), '[诺免] 不还就砸店|许:甲|据:甲当面撤回', 20, ['甲', '乙']);
  assert.equal(withdrawn.state.mind.promises[0].status, 'dissolved',
    '发威胁者撤回可免');
  const deadForgive = settleLedgerSettlementLines(mindState([promise()]),
    '[诺免] 还三块灵石|许:乙|据:乙托梦说算了', 20, ['甲', '乙'], null, ['乙']);
  assert.equal(deadForgive.state.mind.promises[0].status, 'breached',
    '亡者不能原谅');
  const partial = settleLedgerSettlementLines(mindState([promise()]),
    '[诺免] 还三块灵石|许:乙|据:免一半|付:1', 20, ['甲', '乙']);
  assert.equal(partial.state.mind.promises[0].status, 'breached',
    '部分减免段整行拒');
  // 存量逐字副本/祖先快照在版本组折叠，代表优先 active
  const a = gameState(3, {
    messageOrigin: { parent: 'orig', index: 5, anchorTurnId: T(3) } });
  const rawCopy = structuredClone(a);
  const ancestor = { ...gameState(2),
    messageOrigin: { parent: 'orig', index: 3, anchorTurnId: T(2) } };
  const slots = [
    { id: 'orig', state: a },
    { id: 'rawcopy', state: rawCopy },
    { id: 'ancestor', state: ancestor },
  ];
  assert.deepEqual(variantSlots(slots, 'orig', 5).map(s => s.id),
    ['orig'], '存量副本与祖先快照不计版本');
  assert.deepEqual(variantSlots(slots, 'rawcopy', 5).map(s => s.id),
    ['rawcopy'], '代表优先当前槽');
}

console.log('forgive-fork-import PASS');
