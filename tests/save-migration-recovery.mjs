// 存档迁移与异常恢复实测：深层形状修复、未来版本区分、放弃出路、设置深层过滤。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/save-migration-recovery.mjs
import assert from 'node:assert/strict';

// localStorage 桩（storage.ts 在 import 时注册 storage 事件监听，需要 addEventListener）
const ls = new Map();
globalThis.localStorage = {
  getItem: k => ls.has(k) ? ls.get(k) : null,
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: k => ls.delete(k),
};
if (typeof globalThis.addEventListener !== 'function') globalThis.addEventListener = () => {};

const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const storage = await load('core/storage.ts');
const { newGameState } = await load('types.ts');
const { sealSaveEnvelope } = await load('core/saveEnvelope.ts');
const { ensureTujian } = await load('core/tujian.ts');

// 1 深层坏字段逐条隔离，好内容保留，不抛错
{
  const s = newGameState();
  s.phase = 'bogus'; s.ended = 'false'; s.step = Infinity;
  s.stats = { health: Infinity, wealth: 30, mood: '满' };
  s.messages = [null, { role: 'user', content: '好' }, { role: 'assistant', content: null }, { role: 'user', content: '图', images: 123 }];
  s.decisions = [null, { type: 'x', text: 'y', at: 1 }];
  s.dash = { items: [null, { name: '剑', qty: Infinity, desc: 5 }], people: [null, { name: '甲', val: '高' }] };
  s.chronicle = { 大事记: '文本', 悬钩册: 123 };
  s.modelPlan = [null, { content: '打算', status: '进行' }];
  s.openingDraws = {};
  s.timeline = 'x';
  s.inspirations = { entries: { x: null, y: { name: 'y', text: 't', usableAt: 'u', status: '未用' } } };
  s.ledger = { entries: [
    { id: 'a', kind: 'income', amount: 100 },
    { id: 'a', kind: 'income', amount: 100 },
    { id: 'b', kind: 'bogus', amount: 50 },
    { id: 'c', kind: 'expense', amount: -5 },
    { id: 'd', kind: 'income', amount: Infinity },
  ] };
  const { state, quarantined } = storage.migrateStateDetailed(s);
  assert.equal(state.phase, 'character');
  assert.equal(state.ended, false);
  assert.equal(state.step, 0);
  assert.deepEqual(state.stats, { wealth: 30 });
  assert.equal(state.messages.length, 2);
  assert.equal(state.messages[1].images, undefined);
  assert.equal(state.decisions.length, 1);
  assert.equal(state.dash.items.length, 1); assert.equal(state.dash.items[0].qty, 1);
  assert.equal(state.dash.people.length, 1); assert.equal(state.dash.people[0].val, 0);
  assert.deepEqual(state.chronicle, { 大事记: '文本' });
  assert.equal(state.modelPlan.length, 1);
  assert.equal(state.openingDraws, undefined);
  assert.equal(state.timeline, undefined);
  assert.deepEqual(Object.keys(state.inspirations.entries), ['y']);
  assert.equal(state.ledger.entries.length, 1, '重复/未知/负数/Infinity 账目全隔离，只留第一条');
  assert.ok(quarantined.length >= 12, `隔离留痕 ${quarantined.length}`);
  JSON.stringify(state); // Infinity 不再静默变 null
  console.log('PASS deep sanitize');
}

// 2 数组冒充容器 + 图鉴梯子坏形状不抛
{
  const s = newGameState();
  s.dash = []; s.character = [];
  s.tujian = { ladders: { 人物: {} }, entries: { x: null, y: { name: 'y', kind: '人物', grade: '凡品', desc: 123 }, z: { name: 'z', kind: '人物', grade: '凡品', desc: '好', aliases: 'x' } } };
  const { state } = storage.migrateStateDetailed(s);
  assert.deepEqual(state.dash, { items: [], people: [] });
  assert.deepEqual(state.character, {});
  assert.deepEqual(Object.keys(state.tujian.entries), ['z']);
  assert.equal(state.tujian.entries.z.aliases, undefined);
  assert.ok(Array.isArray(state.tujian.ladders['人物']));
  ensureTujian(state); // 再跑不抛
  console.log('PASS array containers + tujian');
}

// 3 legacy 档隔离时迁移前原文另存；current 档非活动槽深层坏也修
{
  storage.resetSavesForTests(); ls.clear();
  const bad = newGameState(); bad.messages = [null, { role: 'user', content: '留' }];
  const good = newGameState(); good.messages = [{ role: 'user', content: '好槽' }];
  const doc = { slots: [
    { id: 's1', name: '一', state: good, savedAt: '2026-01-01' },
    { id: 's2', name: '二', state: bad, savedAt: '2026-01-01' },
  ], activeId: 's1' };
  ls.set('wanshi.saves.v1', JSON.stringify(doc));
  storage.loadSaves();
  assert.equal(storage.isSavesCorrupt(), false);
  assert.equal(storage.getSaves().slots[1].state.messages.length, 1, '非活动槽也修');
  assert.ok(storage.getPreMigrationBackup()?.includes('"s2"'), '迁移前原文另存');
  assert.ok(storage.getLastEnvelopeMigration()?.quarantined.length >= 1);
  console.log('PASS legacy backup + all-slot repair');
}

// 4 未来版本档：区分 newer，不当损坏；放弃出路保留备份、清保护态
{
  storage.resetSavesForTests(); ls.clear();
  const slot = { id: 's1', name: '未来档', state: newGameState(), savedAt: '2026-01-01' };
  const envelope = sealSaveEnvelope(
    { saveVersion: 99, appVersion: '9.9.9', protocolVersion: 2 },
    [{ id: 's1', savedAt: '2026-01-01' }], 's1');
  ls.set('wanshi.saves.v1', JSON.stringify({ envelope, slots: [slot], activeId: 's1' }));
  storage.loadSaves();
  assert.equal(storage.isSavesCorrupt(), true);
  assert.equal(storage.getSavesCorruptInfo()?.reason, 'newer');
  assert.equal(storage.persistSaves(), false, '保护态不写盘');
  assert.equal(await storage.abandonCorruptSaves(), true);
  assert.equal(storage.isSavesCorrupt(), false);
  assert.ok(ls.get('wanshi.saves.corrupt.v1')?.includes('未来档'), '损坏/未来原文备份保留');
  const fresh = JSON.parse(ls.get('wanshi.saves.v1'));
  assert.equal(fresh.slots.length, 1); assert.equal(fresh.slots[0].state, null);
  assert.ok(fresh.envelope, '新档盖当前信封');
  console.log('PASS newer distinction + abandon');
}

// 5 真损坏：reason=corrupt，放弃后可重新开始
{
  storage.resetSavesForTests(); ls.clear();
  ls.set('wanshi.saves.v1', '{坏了');
  storage.loadSaves();
  assert.equal(storage.getSavesCorruptInfo()?.reason, 'corrupt');
  assert.equal(await storage.abandonCorruptSaves(), true);
  assert.equal(storage.isSavesCorrupt(), false);
  assert.equal(ls.get('wanshi.saves.corrupt.v1'), '{坏了');
  console.log('PASS corrupt abandon');
}

// 6 世界设定/接口深层过滤：坏条目、重复 id、垃圾类型不进内存
{
  ls.clear();
  ls.set('wanshi.worlds.v1', JSON.stringify({ items: [
    null, { id: 'w1', name: '甲', content: '文', enabled: true },
    { id: 'w1', name: '重复', content: '文' },
    { id: 'w2', name: '乙', content: null },
    { id: 'w3', name: '丙', content: 'x'.repeat(21000) },
  ] }));
  storage.loadWorlds();
  const worlds = storage.getWorlds().items;
  assert.deepEqual(worlds.map(w => w.id), ['w1', 'w3']);
  assert.equal(worlds[1].content.length, 20000);
  assert.equal(worlds[1].contentOmittedChars, 1000);
  ls.set('wanshi.apis.v1', JSON.stringify({ activeId: 'a1', items: [
    { id: 'a1', name: 123, url: 'https://x', key: 'k', model: 'm', models: [{ id: 'm', enabled: true }] },
    { id: 'a1', name: '重复', url: 'https://y', key: 'k', model: 'm' },
    null,
  ] }));
  storage.loadApis({ name: '默认', url: '', key: '', model: '' });
  const apis = storage.getApis().items;
  assert.equal(apis.filter(a => a.id === 'a1').length, 1);
  assert.equal(typeof apis.find(a => a.id === 'a1').name, 'string');
  console.log('PASS worlds/apis sanitize');
}
console.log('ALL PASS save-migration-recovery');
