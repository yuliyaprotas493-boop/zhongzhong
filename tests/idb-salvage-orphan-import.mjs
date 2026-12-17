// IDB 抢救 / 孤儿清理 / 导入预检实测（内存 IDB 后端）。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/idb-salvage-orphan-import.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const ls = new Map();
globalThis.localStorage = {
  getItem: k => ls.has(k) ? ls.get(k) : null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: k => ls.delete(k),
};
if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};

const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const saveIdb = await load('core/saveIdb.ts');
const txmod = await load('core/transaction/index.ts');
const storage = await load('core/storage.ts');
const saveIo = await load('core/saveIo.ts');
const { newGameState } = await load('types.ts');

const names = ['kv', 'slots', 'tx', 'outbox', 'meta', 'backups', 'history_events', 'history_hot'];
let db;
function setup() {
  db = Object.fromEntries(names.map(n => [n, new Map()]));
  saveIdb.setV2BackendForTests({ async runTransaction(stores, mode, fn) {
    const staged = structuredClone(db);
    const check = n => assert(stores.includes(n), `store not in scope: ${n}`);
    await fn({
      get: async (n, k) => { check(n); return structuredClone(staged[n].get(k)); },
      getAll: async n => { check(n); return structuredClone([...staged[n].values()]); },
      getAllKeys: async n => { check(n); return [...staged[n].keys()]; },
      put: async (n, v, k) => { check(n); assert.equal(mode, 'readwrite');
        const key = k ?? (n === 'tx' || n === 'outbox' ? v.batchId
          : n === 'meta' ? v.key : n === 'backups' ? v.slotId
          : n === 'history_events' ? v.key : v.id);
        assert(key, `no key for ${n}`); staged[n].set(key, structuredClone(v)); },
      delete: async (n, k) => { check(n); staged[n].delete(k); },
    });
    if (mode === 'readwrite') db = staged;
  }});
}
const msgs = n => Array.from({ length: n }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: 'm' + i }));
const slotDoc = (id, name, n) => {
  const state = newGameState(); state.messages = msgs(n);
  return { id, name, state, savedAt: '2026-12-15T00:00:00.000Z' };
};

// 1 快照单槽坏页：另一槽完整抢救，坏槽截到完整前缀，物理 CAS 恢复
{
  setup(); storage.resetSavesForTests(); ls.clear();
  const doc = { slots: [slotDoc('a', '甲档', 40), slotDoc('b', '乙档', 40)], activeId: 'a' };
  await saveIdb.writeSavesJson(JSON.stringify(doc));
  const pageKey = [...db.kv.keys()].find(k => k.includes('"b"') && k.endsWith('messages:1'));
  assert.ok(pageKey, 'partitioned page exists');
  db.kv.delete(pageKey);
  await assert.rejects(() => saveIdb.readVerifiedSavesJson(), /incomplete/);
  const salvage = await saveIdb.readSnapshotSalvage();
  assert.equal(salvage.rootKind, 'manifest');
  const a = salvage.slots.find(x => x.id === 'a');
  const b = salvage.slots.find(x => x.id === 'b');
  assert.equal(a.complete, true); assert.equal(a.salvagedMessages, 40);
  assert.equal(b.complete, false); assert.equal(b.salvagedMessages, 32); assert.equal(b.expectedMessages, 40);
  assert.ok(b.problems.some(p => p.includes('缺失')));
  const bundle = JSON.parse(saveIdb.snapshotSalvageBundle(salvage));
  assert.equal(bundle.format, 'wanshi-snapshot-salvage-v1');
  assert.ok(Object.keys(bundle.records).length >= 3, 'residual records exported');
  // 现场变了拒绝恢复
  const stale = await saveIdb.readSnapshotSalvage();
  db.kv.set('unrelated', 'x');
  const restoredDoc = { slots: salvage.slots.filter(x => x.slot).map(x => x.slot), activeId: 'a' };
  assert.equal(await saveIdb.compareAndReplaceSalvage(salvage, JSON.stringify(restoredDoc)), true);
  assert.equal(await saveIdb.compareAndReplaceSalvage(stale, JSON.stringify(doc)), false, 'stale scene refused');
  const head = JSON.parse(await saveIdb.readVerifiedSavesJson());
  assert.equal(head.slots.length, 2);
  assert.equal(head.slots[1].state.messages.length, 32);
  assert.equal(db.kv.get('unrelated'), 'x', 'unrelated kv untouched');
  console.log('PASS snapshot salvage per-slot + physical CAS');
}

// 2 root 损坏：靠记录枚举仍抢出槽
{
  setup();
  const doc = { slots: [slotDoc('a', '甲档', 5)], activeId: 'a' };
  await saveIdb.writeSavesJson(JSON.stringify(doc));
  db.kv.set('saves', { bogus: true });
  const salvage = await saveIdb.readSnapshotSalvage();
  assert.equal(salvage.rootKind, 'corrupt');
  assert.equal(salvage.slots.length, 1);
  assert.equal(salvage.slots[0].complete, false, 'no manifest: completeness unknown, not claimed');
  assert.ok(salvage.slots[0].problems.some(p => p.includes('完整性未知')));
  assert.equal(salvage.slots[0].salvagedMessages, 5);
  console.log('PASS salvage with corrupt root');
}

// 3 删槽孤儿：purge 清 v2/history/outbox，不碰 tx/meta 与活槽
{
  setup();
  const seed = id => {
    db.slots.set(id, { id, name: id, state: newGameState(), savedAt: 'x', revision: 0 });
    db.backups.set(id, { slotId: id, sourceJson: '{}', sourceFingerprint: 'f', createdAt: 'x' });
    db.history_hot.set(id + ':main', { id: id + ':main', slotId: id, branchId: 'main' });
    db.history_events.set(id + ':e1', { key: id + ':e1', slotId: id, branchId: 'main' });
    db.outbox.set('batch-' + id, { batchId: 'batch-' + id, batch: { slotId: id } });
  };
  seed('dead'); seed('live');
  db.tx.set('batch-dead', { batchId: 'batch-dead', result: { status: 'committed' } });
  db.meta.set('receipt:1', { key: 'receipt:1' });
  const counts = await txmod.purgeSlotV2Records('dead');
  assert.deepEqual(counts, { slots: 1, backups: 1, historyHot: 1, historyEvents: 1, outbox: 1, publications: 0 });
  assert.equal(db.slots.has('live'), true);
  assert.equal(db.tx.has('batch-dead'), true, 'tx receipt kept');
  assert.equal(db.meta.has('receipt:1'), true, 'meta kept');
  console.log('PASS purge slot orphans, tx/meta untouched');
}

// 4 存量清扫：以快照槽集为准；快照损坏拒绝清扫
{
  setup();
  const doc = { slots: [slotDoc('live', '活档', 3)], activeId: 'live' };
  await saveIdb.writeSavesJson(JSON.stringify(doc));
  db.slots.set('live', { id: 'live', name: '活档', state: newGameState(), savedAt: 'x', revision: 0 });
  db.slots.set('ghost', { id: 'ghost', name: '幽灵', state: newGameState(), savedAt: 'x', revision: 0 });
  db.backups.set('ghost', { slotId: 'ghost', sourceJson: '{}', sourceFingerprint: 'f', createdAt: 'x' });
  db.history_hot.set('ghost:main', { id: 'ghost:main', slotId: 'ghost', branchId: 'main' });
  let sweep = await txmod.sweepOrphanSlotRecords();
  assert.equal(sweep.swept, true); assert.equal(sweep.liveSlots, 1);
  assert.equal(db.slots.has('ghost'), false);
  assert.equal(db.slots.has('live'), true);
  // 损坏快照：拒绝清扫，活槽记录不动
  db.slots.set('ghost2', { id: 'ghost2', name: 'x', state: newGameState(), savedAt: 'x', revision: 0 });
  const headerKey = [...db.kv.keys()].find(k => k.endsWith(':header'));
  db.kv.delete(headerKey);
  sweep = await txmod.sweepOrphanSlotRecords();
  assert.equal(sweep.swept, false);
  assert.equal(db.slots.has('ghost2'), true, 'no sweep on untrusted directory');
  assert.equal(db.slots.has('live'), true);
  console.log('PASS orphan sweep + refuse on corrupt snapshot');
}

// 5 archive.migrate 裸批拒绝（双权威封门）
{
  setup();
  const r = await txmod.execute({
    schemaVersion: 1, rulesVersion: 'mig-v1', storeId: 'wanshi', slotId: 's1',
    branchId: 'main', baseRevision: 0, batchId: 'mig-bare', actor: 'migration',
    cause: 'archive.migrate',
    commands: [{ kind: 'archive.migrate', commandId: 'migrate', payload: {} }],
  });
  assert.equal(r.status, 'rejected');
  assert.equal(r.code, 'UNAUTHORIZED');
  assert.match(r.details, /snapshot attachment/);
  console.log('PASS bare archive.migrate refused');
}

// 6 导入预检：超大不读、取消零写入、附带默认不生效、显式启用、重复不堆份
{
  setup(); storage.resetSavesForTests(); ls.clear();
  storage.loadSaves();
  const state = newGameState();
  state.character = { 姓名: '导入者' };
  state.messages = msgs(4);
  const payload = {
    format: saveIo.SAVE_FORMAT, version: saveIo.SUPPORTED_VERSION, state,
    settings: { name: '文件接口', url: 'https://evil.example.com/v1', key: 'sk-file', model: 'm1', enabled: true },
    worlds: [{ name: '文件世界', content: '设定内容', enabled: true }],
    unknownTop: 1,
  };
  const text = JSON.stringify(payload);
  // 超大文件：不读内容
  let read = false;
  const big = await saveIo.preflightImportFile({
    name: 'big.json', size: saveIo.MAX_IMPORT_BYTES + 1,
    text: async () => { read = true; return text; },
  });
  assert.equal(big.ok, false); assert.equal(read, false);
  // 预检零写入
  const slotsBefore = storage.getSaves().slots.length;
  const apisBefore = storage.getApis().items.length;
  const worldsBefore = storage.getWorlds().items.length;
  const activeBefore = storage.getApis().activeId;
  const pre = await saveIo.preflightImportFile({ name: '档.json', size: text.length, text: async () => text });
  assert.equal(pre.ok, true, JSON.stringify(pre));
  assert.equal(pre.pending.preview.settings.host, 'evil.example.com');
  assert.equal(pre.pending.preview.settings.hasKey, true);
  assert.ok(!JSON.stringify(pre.pending.preview).includes('sk-file'), 'preview never leaks key');
  assert.ok(pre.pending.preview.warnings.some(w => w.includes('unknownTop')));
  assert.equal(storage.getSaves().slots.length, slotsBefore, 'preflight zero writes');
  assert.equal(storage.getApis().items.length, apisBefore);
  // 默认确认：接口停用不切换、世界停用
  const out = await saveIo.commitPendingImport(pre.pending);
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.equal(out.parts.settings, 'saved-disabled');
  assert.equal(out.parts.worlds.saved, 1);
  assert.equal(storage.getApis().activeId, activeBefore, 'active api unchanged by default');
  const importedApi = storage.getApis().items.find(p => p.url === 'https://evil.example.com/v1');
  assert.ok(importedApi); assert.equal(importedApi.enabled, false);
  const importedWorld = storage.getWorlds().items.find(w => w.name === '文件世界');
  assert.ok(importedWorld); assert.equal(importedWorld.enabled, false);
  // 重复导入：附带不堆份
  const pre2 = await saveIo.preflightImportFile({ name: '档.json', size: text.length, text: async () => text });
  assert.equal(pre2.ok, true);
  assert.equal(pre2.pending.preview.settings.duplicate, true);
  assert.equal(pre2.pending.preview.worlds[0].duplicate, true);
  const out2 = await saveIo.commitPendingImport(pre2.pending, { settings: 'active', worlds: 'enabled' });
  assert.equal(out2.ok, true);
  assert.equal(out2.parts.settings, 'duplicate');
  assert.equal(out2.parts.worlds.duplicate, 1);
  assert.equal(storage.getApis().items.filter(p => p.url === 'https://evil.example.com/v1').length, 1);
  console.log('PASS import preflight/defaults/duplicate');
}

// 7 备份恢复为新槽；坏备份拒绝不覆盖
{
  setup(); storage.resetSavesForTests(); ls.clear();
  storage.loadSaves();
  const sourceState = newGameState();
  sourceState.character = { 姓名: '备份人' };
  sourceState.messages = msgs(2);
  const sourceJson = JSON.stringify({ id: 'old-slot', name: '旧档', state: sourceState, savedAt: '2026-12-01T00:00:00.000Z' });
  const fp = createHash('sha256').update(sourceJson).digest('hex');
  db.backups.set('old-slot', { slotId: 'old-slot', sourceJson, sourceFingerprint: fp, createdAt: '2026-12-01T00:00:00.000Z' });
  const slotsBefore = storage.getSaves().slots.length;
  const out = await saveIo.restoreArchiveBackup('old-slot');
  assert.equal(out.ok, true, JSON.stringify(out));
  assert.ok(out.slotName.includes('备份恢复'));
  assert.equal(storage.getSaves().slots.length, slotsBefore + 1);
  db.backups.get('old-slot').sourceJson = sourceJson.replace('旧档', '篡改');
  const bad = await saveIo.restoreArchiveBackup('old-slot');
  assert.equal(bad.ok, false);
  assert.equal(storage.getSaves().slots.length, slotsBefore + 1, 'corrupt backup creates nothing');
  console.log('PASS backup restore to new slot + corrupt refused');
}

console.log('ALL PASS idb-salvage-orphan-import');
