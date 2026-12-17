// 保存重试 + 创角孤儿回归：创角登记只暂存随候选同事务落盘；
// 写盘失败后同一候选对盘重试，不重新生成、不留孤儿人物。
// 运行：bun tests/save-retry-creation-orphan.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const s = await import('../src/wanshi/core/storage.ts');
const dbmod = await import('../src/wanshi/core/saveIdb.ts');
const { newGameState } = await import('../src/wanshi/types.ts');
const { currentSaveEnvelope } = await import('../src/wanshi/core/saveEnvelope.ts');
const { characterGateForSlot, registerFamilyFromRelations, registerProtagonist } =
  await import('../src/wanshi/core/characterRegistration.ts');
const { discardStagedTurn, hasStagedTurn, submitTurnRegistration } =
  await import('../src/wanshi/core/transaction/index.ts');

const names = ['kv', 'slots', 'tx', 'outbox', 'meta', 'backups', 'history_events', 'history_hot'];
let db, fail;
function setup() {
  db = Object.fromEntries(names.map(n => [n, new Map()])); fail = null;
  globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  globalThis.indexedDB = {};
  s.resetSavesForTests();
  dbmod.setSavesJsonBackendForTests(null);
  dbmod.setV2BackendForTests({ async runTransaction(stores, mode, fn) {
    const staged = structuredClone(db);
    await fn({
      get: async (n, k) => { assert(stores.includes(n)); return structuredClone(staged[n].get(k)); },
      getAll: async n => { assert(stores.includes(n)); return structuredClone([...staged[n].values()]); },
      getAllKeys: async n => { assert(stores.includes(n)); return [...staged[n].keys()]; },
      put: async (n, v, k) => {
        assert(stores.includes(n)); assert.equal(mode, 'readwrite');
        const key = k ?? (n === 'tx' || n === 'outbox' ? v.batchId : n === 'history_events' ? v.key : n === 'meta' ? v.key : n === 'backups' ? v.slotId : v.id);
        assert(key);
        if (fail?.('put', n, key)) throw Error('injected put ' + n);
        staged[n].set(key, structuredClone(v));
      },
      delete: async (n, key) => { assert(stores.includes(n)); staged[n].delete(key); },
    });
    if (mode === 'readwrite') db = staged;
  } });
}

setup();
const state0 = newGameState('xianxia');
state0.phase = 'character';
state0.updatedAt = '2026-01-01T00:00:00.000Z';
state0.worldSeed = 'fixture-seed';
state0.messages = [{ role: 'assistant', content: '创角表单' }];
const slots0 = [{ id: 's:main', name: '主档', state: state0, savedAt: state0.updatedAt }];
db.kv.set('saves', JSON.stringify({ envelope: currentSaveEnvelope(slots0, 's:main'), slots: slots0, activeId: 's:main' }));
await s.bootSaves();
const current = s.activeSlot().state;
current.updatedAt = '2026-01-02T00:00:00.000Z';
assert.equal(await s.saveStateConfirmed(current), true, '首写迁移到记录层');
assert.ok(db.slots.get('s:main'), '槽记录已入册');

const peopleInSlot = () => Object.values(db.slots.get('s:main')?.state?.tujian?.characters?.people ?? {})
  .flatMap(p => p.names?.map(n => n.value) ?? []);

// 创角候选：登记只暂存，保存前槽里没有人。
const head = s.captureTurnHead(current);
const candidate = structuredClone(current);
candidate.phase = 'life';
candidate.character = { 姓名: '沈青', 出身: '坊市人家', 性别: '女' };
candidate.dash = { items: [], people: [{ name: '沈母', role: '母亲', note: '守着小摊' }] };
candidate.messages.push({ role: 'user', content: '落笔定命' }, { role: 'assistant', content: '第一章正文' });
candidate.updatedAt = '2026-01-03T00:00:00.000Z';
const gate = characterGateForSlot('s:main', batch => submitTurnRegistration(candidate, batch), { branchId: 'main' });
assert.equal(await registerProtagonist(candidate, gate), true);
assert.deepEqual(await registerFamilyFromRelations(candidate, gate), ['沈母']);
assert.equal(hasStagedTurn(candidate), true, '登记已暂存进候选');
assert.ok(!peopleInSlot().includes('沈青') && !peopleInSlot().includes('沈母'),
  '候选保存前登记不落盘，无孤儿');

// 写盘失败：整事务回滚，登记仍不在槽里，写入封锁为 unavailable。
fail = (op, n) => op === 'put' && n === 'slots';
assert.equal(await s.saveTurnCandidate(head, current, candidate), 'failed');
assert.ok(s.getSaveWriteBlockReason(), '失败后封写');
assert.ok(!peopleInSlot().includes('沈青'), '保存失败不留孤儿人物');
assert.equal(hasStagedTurn(candidate), true, '暂存保留待重试保存');

// 对盘重试同一候选：盘上仍是旧头，解封重写，登记随快照同事务落盘。
fail = null;
assert.equal(await s.saveTurnCandidate(head, current, candidate), 'saved', '重试保存成功');
assert.equal(s.getSaveWriteBlockReason(), null, '对盘确认后解封');
assert.ok(peopleInSlot().includes('沈青') && peopleInSlot().includes('沈母'),
  '登记随候选落盘');
discardStagedTurn(candidate);

// 放弃候选：暂存丢弃，登记永不落盘。
const current2 = s.activeSlot().state;
const candidate2 = structuredClone(current2);
candidate2.dash.people.push({ name: '沈父', role: '父亲', note: '走镖多年' });
const gate2 = characterGateForSlot('s:main', batch => submitTurnRegistration(candidate2, batch), { branchId: 'main' });
assert.deepEqual(await registerFamilyFromRelations(candidate2, gate2), ['沈父']);
assert.equal(hasStagedTurn(candidate2), true);
discardStagedTurn(candidate2);
assert.equal(hasStagedTurn(candidate2), false);
assert.ok(!peopleInSlot().includes('沈父'), '放弃候选不留孤儿');

// 界面与引擎接线：创角走暂存门、保存失败保留候选、重试保存入口在。
const app = readFileSync(new URL('../src/wanshi/App.vue', import.meta.url), 'utf8');
assert.ok(app.includes('batch => submitTurnRegistration(candidate, batch)'), '创角登记走暂存门');
assert.ok(!app.includes('characterGateForSlot(activeSlot()?.id, execute)'), '创角不再直写提交门');
assert.ok(app.includes('重试保存（不重新生成）'), '重试保存入口');
assert.ok(app.includes('saveRetryTurn.value = { turn, candidate'), '保存失败保留候选');
const engine = readFileSync(new URL('../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
assert.ok(engine.includes('!retainStagedForSaveRetry'), '保留候选时引擎不丢暂存');

console.log('save-retry-creation-orphan PASS');
