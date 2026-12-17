// 确定性批号 + 历史补写 + 种子独立熵 + eventLog 合并止血回归。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/deterministic-batch-history-seed.mjs
import assert from 'node:assert/strict';
const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const { deterministicBatchId, semanticBatchHash, hashBatch } = await load('core/transaction/index.ts');
const { queueHistoryDraft, queueMissingHistoryDrafts, peekPendingHistory, resetPendingHistoryForTests } = await load('core/history/pending.ts');
const { mintFreshWorldSeed, deriveSlotSeed } = await load('core/random/worldSeed.ts');
const { appendEvent, voidEvent } = await load('core/eventLog.ts');

// 确定性批号：同内容同号、改内容异号
assert.equal(
  deterministicBatchId('settle', { slotId: 's1', turn: 3, raw: '正文' }),
  deterministicBatchId('settle', { slotId: 's1', turn: 3, raw: '正文' }));
assert.notEqual(
  deterministicBatchId('settle', { slotId: 's1', turn: 3, raw: '正文' }),
  deterministicBatchId('settle', { slotId: 's1', turn: 3, raw: '改正文' }));

// 语义哈希：baseRevision/at/commandId 不同同语义；改载荷异语义
const batch = (batchId, baseRevision, at, amount) => ({
  schemaVersion: 1, rulesVersion: 'r', storeId: 'wanshi', slotId: 's1', branchId: 'main',
  baseRevision, batchId, actor: 'host', cause: 'turn-save',
  commands: [
    { kind: 'asset.ledger', commandId: batchId + '#0', businessKey: 'L1', payload: { entry: { id: 'L1', amount, at } } },
    { kind: 'narrative.publish', commandId: batchId + '#1', payload: { turn: 3, text: '正文', facts: [batchId + '#0'] } },
  ],
});
const a = batch('settle:aaa', 5, 1000, 10);
const b = batch('settle:aaa', 6, 2000, 10);
assert.notEqual(hashBatch(a), hashBatch(b), '精确哈希含 baseRevision/at 必不同');
assert.equal(semanticBatchHash(a), semanticBatchHash(b), '同语义重试语义哈希相同');
assert.notEqual(semanticBatchHash(a), semanticBatchHash(batch('settle:aaa', 5, 1000, 11)), '改金额语义必变');

// 历史补攒：旧日志有、已提交无 → 补攒；已提交有 → 不补；重复扫描不翻倍
resetPendingHistoryForTests();
const state = {
  messages: [],
  eventLog: { events: [
    { id: 'E1', turn: 1, at: 1, kind: 'promise', summary: '答应赴约', importance: 2, source: 'ai', entities: ['甲'] },
    { id: 'E2', turn: 2, at: 2, kind: 'death', summary: '护卫战死', importance: 3, source: 'auto', status: 'void' },
    { id: 'E3', turn: 3, at: 3, kind: 'promise', summary: '已归档', importance: 2, source: 'ai' },
  ] },
};
assert.equal(queueMissingHistoryDrafts(state, new Set(['E3']), new Set()), 3, 'E1 补一条、E2 补 v1+void v2');
assert.equal(peekPendingHistory(state).drafts.length, 3);
assert.equal(queueMissingHistoryDrafts(state, new Set(['E3']), new Set()), 0, '重复扫描零新增');
assert.equal(queueMissingHistoryDrafts(state, new Set(), new Set(['1|promise|答应赴约', '3|promise|已归档'])), 0, '三元组已提交不补、待办内不重复');

// 转记口径：同 legacyId 先 v1 后 close 走 queueHistoryDraft 不丢 v2
resetPendingHistoryForTests();
const state2 = { messages: [], eventLog: { events: [] } };
queueHistoryDraft(state2, { legacyId: 'E9', kind: 'promise', summary: '赴约', source: 'ai', turn: 1, at: 1 });
queueHistoryDraft(state2, { legacyId: 'E9', kind: 'promise', summary: '赴约', source: 'ai', turn: 2, at: 2, status: 'closed' });
assert.equal(peekPendingHistory(state2).drafts.length, 2, 'v1+v2 都在');
assert.equal(peekPendingHistory(state2).drafts[1].draft.status, 'closed');

// 种子独立熵：现掷两次不同、带 v2 前缀、不等于槽号派生
const s1 = mintFreshWorldSeed(); const s2 = mintFreshWorldSeed();
assert.ok(s1.startsWith('v2:') && s1.length === 67);
assert.notEqual(s1, s2);
assert.notEqual(s1, deriveSlotSeed('w1:save:test'));

// eventLog 止血：importance 取 max；void 后同简述重报落新条不吞
const st = { messages: [{}], eventLog: { events: [] } };
const first = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai', importance: 1, entities: ['甲'] });
assert.equal(first.ok, true);
const again = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'auto', importance: 3, entities: ['乙'] });
assert.equal(again.deduped, true);
assert.equal(st.eventLog.events.length, 1);
assert.equal(st.eventLog.events[0].importance, 3, 'importance 取 max 不被先到压住');
voidEvent(st, first.event.id, '作废测试');
const revived = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai', importance: 2 });
assert.equal(revived.ok, true);
assert.notEqual(revived.deduped, true, 'void 后重报不 dedup 吞掉');
assert.equal(st.eventLog.events.length, 2, '新事实落新条、旧 void 条保留');

console.log('deterministic-batch-history-seed PASS');
