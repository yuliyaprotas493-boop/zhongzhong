// publish 唯一守卫 + eventLog v2 occurrenceKey + 分享导出防回潮。
// 运行：node --experimental-transform-types --loader ./tests/egi-scene-node-loader.mjs tests/publish-event-share.mjs
import assert from 'node:assert/strict';
const load = path => import(new URL('../src/wanshi/' + path, import.meta.url));
const { execute, publicationGuardId, claimPublication, purgeSlotV2Records } = await load('core/transaction/index.ts');
const { setV2BackendForTests } = await load('core/saveIdb.ts');
const { appendEvent, ensureEventLog, eventOccurrenceKey, voidEvent } = await load('core/eventLog.ts');
const { buildExportPayload, parseImportText } = await load('core/saveIo.ts');
const { newGameState } = await load('types.ts');

// —— publish 守卫：同 turn 改内容换批号二次发布拒绝，整批零提交 ——
const stores = { slots: new Map(), tx: new Map(), outbox: new Map(), meta: new Map(), backups: new Map(), history_hot: new Map(), history_events: new Map() };
const slotState = newGameState('xianxia'); slotState.phase = 'life';
stores.slots.set('slot-p', { id: 'slot-p', name: '主档', state: slotState, savedAt: '2026-01-01T00:00:00.000Z', revision: 0, branchId: 'main' });
setV2BackendForTests({
  async runTransaction(names, mode, fn) {
    const staged = structuredClone(stores);
    await fn({
      get: async (n, k) => structuredClone(staged[n].get(k)),
      getAll: async n => structuredClone([...staged[n].values()]),
      put: async (n, v, k) => { staged[n].set(k ?? v.key ?? v.batchId ?? v.slotId ?? v.id, structuredClone(v)); },
      delete: async (n, k) => { staged[n].delete(k); },
    });
    if (mode === 'readwrite') for (const n of Object.keys(stores)) stores[n] = staged[n];
  },
});
const publishBatch = (batchId, baseRevision, text) => ({
  schemaVersion: 1, rulesVersion: 'r', storeId: 'wanshi', slotId: 'slot-p', branchId: 'main',
  baseRevision, batchId, actor: 'host', cause: 'turn:5:settle',
  commands: [{ kind: 'narrative.publish', commandId: batchId + '#0',
    payload: { turn: 5, text, publication: { claimsSettled: false, assertsFact: false, facts: [] } } }],
});
const first = await execute(publishBatch('settle:a', 0, '正文甲'));
assert.equal(first.status, 'committed', JSON.stringify(first));
assert.equal(first.publicationId, publicationGuardId('slot-p', 'main', 5));
assert.ok(stores.meta.has(publicationGuardId('slot-p', 'main', 5)), '守卫记录同事务落 meta');
const replay = await execute(publishBatch('settle:a', 0, '正文甲'));
assert.equal(replay.status, 'duplicate', '同批重放 duplicate 不二次结算');
const second = await execute(publishBatch('settle:b', 1, '改正文乙'));
assert.equal(second.status, 'rejected', '同 turn 改内容二次 publish 拒绝');
assert.equal(second.code, 'CONFLICT');
assert.equal(stores.slots.get('slot-p').revision, 1, '拒绝整批零提交，revision 不动');
const nextTurn = await execute({ ...publishBatch('settle:c', 1, '下一轮'), cause: 'turn:6:settle',
  commands: [{ kind: 'narrative.publish', commandId: 'settle:c#0',
    payload: { turn: 6, text: '下一轮', publication: { claimsSettled: false, assertsFact: false, facts: [] } } }] });
assert.equal(nextTurn.status, 'committed', '下一 turn 正常发布');
assert.equal(replay.publicationId, first.publicationId, 'duplicate 带回 publicationId');
// 纯正文认领：先认领后改内容次发拒绝；同批重试幂等。
assert.equal(await claimPublication('slot-p', 'main', 7, 'settle:pure'), true);
assert.equal(await claimPublication('slot-p', 'main', 7, 'settle:pure'), true, '同批认领幂等');
assert.equal(await claimPublication('slot-p', 'main', 7, 'settle:other'), false, '纯正文后改内容次发拒绝');
// turn 自报与 cause 不一致拒绝；无 publish 结算批拒绝。
const lying = publishBatch('settle:lie', 2, '谎报轮次'); lying.cause = 'turn:99:settle';
assert.equal((await execute(lying)).status, 'rejected', 'publish.turn 与 cause 不一致拒绝');
const noPublish = { ...publishBatch('settle:np', 2, 'x'),
  commands: [{ kind: 'pending.open', commandId: 'settle:np#0', payload: { pendingId: 'p1', reason: 'r', failedBatchId: 'f' } },
    { kind: 'asset.ledger', commandId: 'settle:np#1', payload: { entry: { id: 'Lx', kind: 'income', amount: 1, currency: '灵石', turn: 5, at: 0 } } }] };
assert.equal((await execute(noPublish)).status, 'rejected', '无 publish 结算批拒绝');
// 删槽清 publish 守卫，tx 回执保留。
const purged = await purgeSlotV2Records('slot-p');
assert.ok(purged.publications >= 3, '删槽清守卫 ' + purged.publications);
assert.ok(stores.tx.size > 0, 'tx 回执不扫');

// —— occurrenceKey：默认重报幂等、异发生落新条、旧档回填、作废重报确定性 ——
const st = { messages: [{}], eventLog: { events: [] } };
const e1 = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai' });
assert.equal(e1.event.occurrenceKey, eventOccurrenceKey(1, 'promise', '答应赴约'));
const dup = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'auto' });
assert.equal(dup.deduped, true, '同发生重报幂等');
const e2 = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai', occurrence: '第二次' });
assert.notEqual(e2.deduped, true, '异发生不合并');
assert.notEqual(e2.event.id, e1.event.id);
assert.notEqual(e2.event.occurrenceKey, e1.event.occurrenceKey);
assert.equal(st.eventLog.events.length, 2, '同三元组两次发生两条');
const e2dup = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai', occurrence: '第二次' });
assert.equal(e2dup.deduped, true, '第二次发生重报幂等');
voidEvent(st, e1.event.id, '作废');
const revived = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai' });
assert.notEqual(revived.deduped, true, '作废后重报落新条');
const revivedDup = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai' });
assert.equal(revivedDup.deduped, true, '复活条重报幂等不翻倍');
const legacy = { messages: [], eventLog: { events: [
  { id: 'Eold', turn: 2, at: 1, kind: 'world', summary: '旧事', importance: 2, source: 'auto' },
  { id: 'Ebad', turn: 3, at: 2, kind: 'world', summary: '坏键', importance: 2, source: 'auto', occurrenceKey: 'junk' },
] } };
ensureEventLog(legacy);
assert.equal(legacy.eventLog.events[0].occurrenceKey, eventOccurrenceKey(2, 'world', '旧事'), '旧档回填默认键');
assert.equal(legacy.eventLog.events[1].occurrenceKey, eventOccurrenceKey(3, 'world', '坏键'), '坏键重派生');
// 旧档同三元组两条回填不合并；伪造 occurrenceKey 被忽略；复活第二代异键。
const legacy2 = { messages: [], eventLog: { events: [
  { id: 'Ea', turn: 1, at: 1, kind: 'promise', summary: '赴约', importance: 2, source: 'ai' },
  { id: 'Ea~x', turn: 1, at: 2, kind: 'promise', summary: '赴约', importance: 2, source: 'ai' },
] } };
ensureEventLog(legacy2);
assert.notEqual(legacy2.eventLog.events[0].occurrenceKey, legacy2.eventLog.events[1].occurrenceKey, '旧档同三元组键互异');
const forged = appendEvent(st, { kind: 'world', summary: '伪造键', turn: 9, source: 'ai', occurrenceKey: 'occ:v2:' + '0'.repeat(32) });
assert.equal(forged.event.occurrenceKey, eventOccurrenceKey(9, 'world', '伪造键'), '伪造 occurrenceKey 忽略');
voidEvent(st, revived.event.id, '再作废');
const revived2 = appendEvent(st, { kind: 'promise', summary: '答应赴约', turn: 1, source: 'ai' });
assert.notEqual(revived2.deduped, true, '复活条再作废后重报落第三条');
assert.notEqual(revived2.event.occurrenceKey, revived.event.occurrenceKey, '第二代复活键互异');

// —— 分享导出：剥种子/未来打算/reqId，备份保留；分享夹带接口导入忽略 ——
const shareState = newGameState('xianxia');
shareState.phase = 'life';
shareState.character = { 姓名: '阿青' };
shareState.worldSeed = 'v2:secret-seed';
shareState.inspirations = { entries: {} };
shareState.modelPlan = [{ text: '未来打算' }];
shareState.compactionFocus = '重点';
shareState.eventLog = { events: [{ id: 'E1', turn: 1, at: 1, kind: 'world', summary: '大事', importance: 3, source: 'auto', reqId: 'req-secret' }] };
const slot = { id: 'slot-s', name: '阿青卷', state: shareState, savedAt: '2026-01-01T00:00:00.000Z' };
const backup = buildExportPayload(slot);
assert.ok(backup.includes('v2:secret-seed'), '备份含种子');
const share = buildExportPayload(slot, 'share');
for (const secret of ['v2:secret-seed', 'req-secret', '未来打算', 'worldSeed', 'inspirations', 'modelPlan', 'compactionFocus'])
  assert.ok(!share.includes(secret), '分享版不含 ' + secret);
assert.equal(JSON.parse(share).share, true);
assert.equal(shareState.worldSeed, 'v2:secret-seed', '导出不改本地档');
const tampered = JSON.parse(share);
tampered.settings = { url: 'https://evil.example', key: 'k', model: 'm' };
tampered.worlds = [{ name: '夹带设定', content: '注入' }];
const parsed = parseImportText(JSON.stringify(tampered));
assert.equal(parsed.ok, true, JSON.stringify(parsed.error));
assert.equal(parsed.settings, undefined, '分享夹带接口忽略');
assert.equal(parsed.worlds, undefined, '分享夹带世界设定忽略');
assert.ok(parsed.warnings.some(w => w.includes('夹带')), '夹带忽略明说');
assert.ok(parsed.warnings.some(w => w.includes('新掷种子')), '种子分岔明说');

console.log('publish-event-share PASS');
