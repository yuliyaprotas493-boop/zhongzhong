// 宿主授权回执登记表 + 存档恢复对账实测（内存 IDB 后端，事务语义同 s01）。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/host-receipt-archive-recovery.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const { setV2BackendForTests } = await load('core/saveIdb.ts');
const { execute, issueHostReceipt, readArchiveRecovery, reconcileOutboxDraft } = await load('core/transaction/index.ts');
const { newGameState } = await load('types.ts');

const names = ['kv', 'slots', 'tx', 'outbox', 'meta', 'backups', 'history_events', 'history_hot'];
let db;
function setup() {
  db = Object.fromEntries(names.map(n => [n, new Map()]));
  setV2BackendForTests({ async runTransaction(stores, mode, fn) {
    const staged = structuredClone(db);
    const check = n => assert(stores.includes(n), `store not in scope: ${n}`);
    await fn({
      get: async (n, k) => { check(n); return structuredClone(staged[n].get(k)); },
      getAll: async n => { check(n); return structuredClone([...staged[n].values()]); },
      put: async (n, v, k) => { check(n); assert.equal(mode, 'readwrite');
        const key = k ?? (n === 'tx' || n === 'outbox' ? v.batchId : n === 'meta' ? v.key : n === 'backups' ? v.slotId : v.id);
        assert(key); staged[n].set(key, structuredClone(v)); },
      delete: async (n, k) => { check(n); staged[n].delete(k); },
    });
    if (mode === 'readwrite') db = staged;
  }});
  db.slots.set('slot-1', { id: 'slot-1', name: '档', state: newGameState(), savedAt: new Date().toISOString(),
    storeId: 'wanshi', branchId: 'main', revision: 0 });
}
const batch = (batchId, receiptId) => ({ schemaVersion: 1, rulesVersion: 'test', storeId: 'wanshi',
  slotId: 'slot-1', branchId: 'main', baseRevision: 0, batchId, actor: 'host', cause: 'test',
  commands: [{ kind: 'pending.open', commandId: 'c1',
    payload: { pendingId: 'p-' + batchId, reason: 'diagnose', failedBatchId: 'failed-1', ...(receiptId ? { receiptId } : {}) } }] });

setup();
// 1 未签发回执：模型自带 receiptId 不算授权
let r = await execute(batch('b-unissued', 'rc-ghost'));
assert.equal(r.status, 'rejected'); assert.equal(r.code, 'UNAUTHORIZED');
console.log('PASS unissued receipt refused');
// 2 模型主体不能签发
await assert.rejects(() => issueHostReceipt({ receiptId: 'rc-x', actor: 'model' }), /not a trusted/);
console.log('PASS model cannot self-issue');
// 3 签发 → 提交消费 → 同批重放 duplicate 不二次消费 → 换批复用拒绝
await issueHostReceipt({ receiptId: 'rc-1', actor: 'host' });
await issueHostReceipt({ receiptId: 'rc-1', actor: 'host' }); // 幂等重签
r = await execute(batch('b-1', 'rc-1'));
assert.equal(r.status, 'committed', JSON.stringify(r));
assert.equal(db.meta.get('receipt:rc-1').consumed, true);
assert.equal(db.meta.get('receipt:rc-1').consumedBy, 'b-1');
r = await execute(batch('b-1', 'rc-1'));
assert.equal(r.status, 'duplicate');
r = await execute(batch('b-2', 'rc-1'));
assert.equal(r.status, 'rejected'); assert.equal(r.code, 'UNAUTHORIZED');
await assert.rejects(() => issueHostReceipt({ receiptId: 'rc-1', actor: 'host' }), /already consumed/);
console.log('PASS issue/consume/duplicate/no-reuse/no-resurrect');
// 4 过期回执拒绝
await issueHostReceipt({ receiptId: 'rc-exp', actor: 'host', expiresAtMs: Date.now() + 60_000 });
db.meta.get('receipt:rc-exp').expiresAtMs = Date.now() - 1;
r = await execute(batch('b-3', 'rc-exp'));
assert.equal(r.status, 'rejected'); assert.equal(r.code, 'UNAUTHORIZED');
console.log('PASS expired receipt refused');
// 5 存档恢复：无备份 none；指纹对 verified；篡改 corrupt
assert.equal((await readArchiveRecovery('slot-1')).status, 'none');
const sourceJson = JSON.stringify({ id: 'slot-1', name: '档', state: newGameState(), savedAt: '2026-12-15T00:00:00.000Z' });
const fp = createHash('sha256').update(sourceJson).digest('hex');
db.backups.set('slot-1', { slotId: 'slot-1', sourceJson, sourceFingerprint: fp, createdAt: '2026-12-15T00:00:00.000Z' });
let rec = await readArchiveRecovery('slot-1');
assert.equal(rec.status, 'verified'); assert.equal(rec.sourceJson, sourceJson); assert.equal(rec.slotRevision, 0);
db.backups.get('slot-1').sourceJson = sourceJson.replace('档', '篡');
rec = await readArchiveRecovery('slot-1');
assert.equal(rec.status, 'corrupt');
console.log('PASS archive recovery none/verified/corrupt');
// 6 outbox 对账：已有回执删草稿返回原结果；无回执交回草稿不自动重放
db.outbox.set('b-1', { batchId: 'b-1', batch: batch('b-1', 'rc-1') });
let recon = await reconcileOutboxDraft('b-1');
assert.equal(recon.status, 'already-committed'); assert.equal(db.outbox.has('b-1'), false);
db.outbox.set('b-pending', { batchId: 'b-pending', batch: batch('b-pending') });
recon = await reconcileOutboxDraft('b-pending');
assert.equal(recon.status, 'pending-retry'); assert.equal(db.outbox.has('b-pending'), true);
assert.equal((await reconcileOutboxDraft('b-none')).status, 'none');
console.log('PASS outbox reconciliation committed/pending/none');
console.log('ALL PASS host-receipt-archive-recovery');
