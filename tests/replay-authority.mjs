// 确定性回放 + 统一权威状态回归。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/replay-authority.mjs
import assert from 'node:assert/strict';
const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const { ReplayRecorder } = await load('core/replay/recorder.ts');
const { createReplayModel, replayFixtureChunks, ReplaySampleMissingError } = await load('core/replay/replayAdapter.ts');
const { buildFixture, validateFixture } = await load('core/replay/fixture.ts');
const { syncSlotRecordsFromSnapshotInTx } = await load('core/saveIdb.ts');

const memStore = () => {
  const map = new Map();
  return { getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: k => map.delete(k) };
};
const meta = { requestId: 'R1', turnId: 'R1', generationId: 'R1:round-0', phase: 'character', model: 'm', ablation: null, isE13: false };

// 失败封存 + R1 脱敏
{
  const rec = new ReplayRecorder({ enabled: true, phases: ['character'], maxFixtures: 5 }, memStore());
  assert.equal(rec.beginGeneration(meta), true);
  rec.recordRequest('{"model":"m"}');
  rec.recordStreamEvent({ kind: 'text-delta', text: 'Bearer abcdefgh12345678 你好' });
  const gen = rec.failGeneration({ rawText: '半截', finishReason: null, outcome: 'http-error' });
  assert.equal(gen.outcome, 'http-error');
  assert.ok(!JSON.stringify(gen.r1Events).includes('abcdefgh12345678'), 'R1 不许明文凭证');
  assert.equal(rec.listRecent().length, 1, '失败样本照样落盘');
  // 失败样本回放默认拒绝，显式 allowPartial 才放行
  const fixture = buildFixture({ fixtureId: 'f1', source: 'mock', generation: gen, initialState: { genre: 'xianxia', mechanism: null, phase: 'character', messageCount: 0, hasCharacter: false } });
  assert.throws(() => createReplayModel(fixture), ReplaySampleMissingError);
  assert.ok(createReplayModel(fixture, { allowPartial: true }));
  assert.throws(() => replayFixtureChunks(fixture), ReplaySampleMissingError);
  assert.equal(validateFixture(fixture).ok, false, '失败样本校验不通过');
}

// 截断/无 completed 拒绝；完整样本可回放且两次一致
{
  const base = {
    fixtureVersion: 1, generationId: 'g', requestId: 'R', turnId: 'R', phase: 'character', model: 'm',
    ablation: null, isE13: false, requestRaw: '{}', request: null, sendAttempts: 1,
    r0Frames: [], r0Layer: 'sse-data-line', r0Truncated: false, r1Truncated: false,
    rawText: '你好', finishReason: 'stop', redactions: 0, recordedAt: '2026-12-15T00:00:00Z', outcome: 'ok',
  };
  const init = { genre: 'xianxia', mechanism: null, phase: 'character', messageCount: 0, hasCharacter: false };
  const truncated = buildFixture({ fixtureId: 'f2', source: 'mock', generation: { ...base, r1Truncated: true, r1Events: [{ kind: 'text-delta', text: '你' }] }, initialState: init });
  assert.throws(() => createReplayModel(truncated), /截断/);
  const partial = buildFixture({ fixtureId: 'f3', source: 'mock', generation: { ...base, r1Events: [{ kind: 'text-delta', text: '你好' }] }, initialState: init });
  assert.throws(() => createReplayModel(partial), /completed/);
  const empty = buildFixture({ fixtureId: 'f4', source: 'mock', generation: { ...base, r1Events: [], rawText: '' }, initialState: init });
  assert.throws(() => replayFixtureChunks(empty), ReplaySampleMissingError);
  const full = buildFixture({ fixtureId: 'f5', source: 'mock', generation: { ...base, r1Events: [{ kind: 'text-delta', text: '你好' }, { kind: 'completed', endTurn: true, finishReason: 'stop' }] }, initialState: init });
  const collect = async () => { const out = []; for await (const ev of createReplayModel(full).generate()) out.push(ev); return out; };
  assert.deepEqual(await collect(), await collect(), '同夹具回放两次事件逐个相同');
  assert.equal(validateFixture(full).ok, true);
}

// 裸 CAS 权威同步：原生槽入册、改动同步 revision+1、删槽同删、迁移记录保留
{
  const slots = new Map();
  const tx = {
    get: async (n, k) => { assert.equal(n, 'slots'); return structuredClone(slots.get(k)); },
    put: async (n, v) => { assert.equal(n, 'slots'); slots.set(v.id, structuredClone(v)); },
    delete: async (n, k) => { assert.equal(n, 'slots'); slots.delete(k); },
  };
  const snap = (list) => JSON.stringify({ slots: list, activeId: list[0]?.id ?? null });
  const s1 = { id: 'a', name: '甲', state: { worldSeed: 'seed-a', messages: [] }, savedAt: '2026-12-15T00:00:00Z', storeId: 'wanshi', branchId: 'main', revision: 0, canonicalSaveId: 'a' };
  await syncSlotRecordsFromSnapshotInTx(tx, null, snap([s1]));
  assert.equal(slots.get('a').revision, 0, '原生槽首次保存入册');
  assert.equal(slots.get('a').worldSeed, 'seed-a');
  slots.get('a').migration = { reportId: 'r1' };
  const s1b = { ...s1, state: { worldSeed: 'seed-a', messages: [{ role: 'user', content: 'hi' }] } };
  await syncSlotRecordsFromSnapshotInTx(tx, snap([s1]), snap([s1b]));
  assert.equal(slots.get('a').revision, 1, '改动同步 revision+1');
  assert.equal(slots.get('a').state.messages.length, 1, '门内基线跟上快照，不再是子集投影');
  assert.equal(slots.get('a').migration.reportId, 'r1', '迁移记录保留');
  await syncSlotRecordsFromSnapshotInTx(tx, snap([s1b]), snap([s1b]));
  assert.equal(slots.get('a').revision, 1, '无变化不 bump');
  await syncSlotRecordsFromSnapshotInTx(tx, snap([s1b]), snap([]));
  assert.equal(slots.has('a'), false, '删槽同事务删记录');
}

console.log('replay-authority PASS');
