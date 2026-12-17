// checkpoint 焦点身份 + 现压失败负缓存 + per-slot 互斥 + 非安全上下文 crypto 回退。
// 运行：bun tests/checkpoint-focus-mutex-crypto.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const store = new Map();
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};
// 非安全上下文形状：只有 getRandomValues，没有 subtle / randomUUID。
const realCrypto = globalThis.crypto;
Object.defineProperty(globalThis, 'crypto', {
  value: { getRandomValues: arr => realCrypto.getRandomValues(arr) },
  configurable: true,
});

const cp = await import('../src/wanshi/core/kernel/adapters/summaryCheckpoint.ts');
const { tryCompactHistory } = await import('../src/wanshi/core/kernel/compaction.ts');
const { measureText } = await import('../src/wanshi/core/requestBudget.ts');
const { secureUuid, secureUuidOrToken } = await import('../src/wanshi/core/random/secure.ts');
const { createStableId, isStableId } = await import('../src/wanshi/core/ids/id.ts');
const { issueTaskId, isTaskId } = await import('../src/wanshi/core/tasks/id.ts');
const { sha256Hex } = await import('../src/wanshi/core/history/canonical.ts');
const { crisisFingerprint } = await import('../src/wanshi/core/crisis.ts');
const { backfillLegacyId } = await import('../src/wanshi/core/ids/legacy.ts');
const { deriveSeed, deriveSeedSync } = await import('../src/wanshi/core/random/index.ts');
const { newReportId } = await import('../src/wanshi/core/migration/types.ts');

const hist = (...texts) => texts.map((t, i) => ({ role: i % 2 ? 'assistant' : 'user', content: t }));
const msgs = hist('一'.repeat(500), '二'.repeat(500), '三'.repeat(500), '四'.repeat(500));

// 1 焦点参与身份：同焦点复用、改焦点不复用、trim/超500同口径、旧存量无 focus 只认空焦点
{
  assert.equal(await cp.saveCheckpoint('s-focus', 'm', 'xianxia', msgs, 4, '摘要', null, '  和师父的约定  '), true);
  assert.ok(await cp.loadCheckpoint('s-focus', 'm2', 'xianxia', msgs, 4, '和师父的约定'), 'same focus reuses across models');
  assert.equal(await cp.loadCheckpoint('s-focus', 'm', 'xianxia', msgs, 4, '欠的灵石'), null, 'changed focus must not reuse');
  assert.equal(await cp.loadCheckpoint('s-focus', 'm', 'xianxia', msgs, 4), null, 'cleared focus must not reuse focused summary');
  // 旧存量（无 focus 字段）
  const raw = JSON.parse(store.get('wanshi.compaction.v3.s-focus'));
  assert.ok(!('focus' in raw) && typeof raw.focusHash === 'string', 'focus stored as hash only');
  delete raw.focusHash;
  store.set('wanshi.compaction.v3.s-focus', JSON.stringify(raw));
  assert.equal(await cp.loadCheckpoint('s-focus', 'm', 'xianxia', msgs, 4), null, 'legacy unknown focus never matches');
  assert.equal(await cp.loadCheckpoint('s-focus', 'm', 'xianxia', msgs, 4, '新焦点'), null);
  assert.equal(cp.normalizeCompactionFocus('  ' + 'x'.repeat(600)), 'x'.repeat(500));
  console.log('checkpoint-focus OK');
}

// 2 负缓存：同身份挡、历史/模型/焦点变放行、过期放行、退避翻倍、成功清除
{
  const id = { model: 'm1', genre: 'xianxia', focus: '焦点', endpoint: 'https://a.example/v1', thresholdChars: 3000, limit: 4000 };
  const t0 = 1_000_000;
  cp.recordCompactionFailure('s-fail', id, 'summary-invalid', t0);
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', id, t0), 300_000);
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', { ...id, model: 'm2' }, t0), 0, 'model change releases');
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', { ...id, focus: '别的' }, t0), 0, 'focus change releases');
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', { ...id, endpoint: 'https://b.example/v1' }, t0), 0, 'endpoint change releases');
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', { ...id, thresholdChars: 6000 }, t0), 0, 'budget change releases');
  // 身份不绑历史：追加一轮/窗口滑动后仍挡（跨轮命中是负缓存的意义）
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', id, t0 + 300_001), 0, 'expiry releases');
  cp.recordCompactionFailure('s-fail', id, 'summary-invalid', t0 + 300_001);
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', id, t0 + 300_001), 600_000, 'backoff doubles');
  await cp.saveCheckpoint('s-fail', 'm1', 'xianxia', msgs, 4, '摘要', null, '焦点');
  assert.equal(cp.compactionFailureRetryAfterMs('s-fail', id, t0), 0, 'success clears');
  console.log('negative-cache OK');
}

// 3 allowFresh=false：坏 checkpoint 不调模型、好 checkpoint 仍复用且不推进
{
  const many = [];
  for (let i = 0; i < 10; i++) many.push({ role: i % 2 ? 'assistant' : 'user', content: `第${i}条` + '文'.repeat(800) });
  many.push({ role: 'user', content: '当前输入' });
  let calls = 0;
  const summarize = async () => { calls++; return '新摘要。'; };
  const bad = await tryCompactHistory({
    history: many, limit: 3000, measureHistory: h => measureText(h), summarize,
    checkpoint: { end: 4, summary: '[账] 坏摘要', replacedChars: 3200 }, allowFresh: false,
  });
  assert.equal(bad.applied, false);
  assert.equal(bad.reason, 'negative-cache');
  assert.equal(calls, 0, 'no paid fresh under negative cache');
  const good = await tryCompactHistory({
    history: many, limit: 3000, measureHistory: h => measureText(h), summarize,
    checkpoint: { end: 2, summary: '旧摘要短。', replacedChars: 1600 }, allowFresh: false,
  });
  assert.equal(good.applied, true, 'checkpoint reuse still allowed');
  assert.equal(good.summarySource, 'checkpoint');
  assert.equal(calls, 0, 'no fresh advance under negative cache');
  // 推进失败要带 freshFailure 供记录，复用结果照常返回
  const advanceFail = await tryCompactHistory({
    history: many, limit: 3000, measureHistory: h => measureText(h),
    summarize: async () => '[账] 坏摘要',
    checkpoint: { end: 2, summary: '旧摘要短。', replacedChars: 1600 },
  });
  assert.equal(advanceFail.applied, true);
  assert.equal(advanceFail.summarySource, 'checkpoint');
  assert.equal(advanceFail.freshFailure, 'summary-invalid');
  console.log('allow-fresh-gate OK');
}

// 4 per-slot 互斥：同槽第二个拿不到、异槽互不阻塞、释放幂等、释放后可再拿
{
  const a = await cp.acquireBackgroundCompactionSlot('slot-a');
  assert.ok(a);
  assert.equal(await cp.acquireBackgroundCompactionSlot('slot-a'), null, 'same slot blocked');
  const b = await cp.acquireBackgroundCompactionSlot('slot-b');
  assert.ok(b, 'different slot independent');
  assert.equal(cp.isBackgroundCompactionRunning('slot-a'), true);
  a.release(); a.release();
  assert.equal(cp.isBackgroundCompactionRunning('slot-a'), false);
  const a2 = await cp.acquireBackgroundCompactionSlot('slot-a');
  assert.ok(a2, 'reacquire after release');
  a2.release(); b.release();
  console.log('slot-mutex OK');
}

// 5 Web Locks 跨标签页：锁被占拿不到、释放后可拿
{
  const held = new Set();
  Object.defineProperty(globalThis, 'navigator', {
    value: {
      locks: {
        request: async (name, _opts, cb) => {
          if (held.has(name)) return cb(null);
          held.add(name);
          try { return await cb({ name }); } finally { held.delete(name); }
        },
      },
    },
    configurable: true,
  });
  const first = await cp.acquireBackgroundCompactionSlot('slot-web');
  assert.ok(first);
  // 模拟另一标签页：本地登记表没有它，但 Web Lock 被占
  const second = await cp.acquireBackgroundCompactionSlot('slot-web');
  assert.equal(second, null);
  first.release();
  await new Promise(r => setTimeout(r, 10));
  const third = await cp.acquireBackgroundCompactionSlot('slot-web');
  assert.ok(third, 'web lock reacquire after release');
  third.release();
  await new Promise(r => setTimeout(r, 10));
  console.log('web-lock-mutex OK');
}

// 6 非安全上下文 crypto 回退：UUID/稳定 ID/任务 ID/指纹/派生全可用且结果与标准一致
{
  assert.match(secureUuid(), /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.ok(secureUuidOrToken('cmp-').startsWith('cmp-'), 'prefix kept');
  assert.ok(isStableId(createStableId('save'), 'save'));
  assert.ok(isTaskId(issueTaskId()));
  assert.notEqual(createStableId('save'), createStableId('save'));
  const expect = createHash('sha256').update('种种').digest('hex');
  assert.equal(await sha256Hex('种种'), expect, 'sync sha256 matches standard');
  assert.equal(await crisisFingerprint({ a: 1 }), createHash('sha256').update(JSON.stringify({ a: 1 })).digest('hex'));
  const legacy = await backfillLegacyId({
    kind: 'message', sourceFingerprint: 'fp', position: ['slot', 'messages', '0'],
    migrationVersion: 'v1', identityKnown: true,
  });
  assert.equal(legacy.status, 'mapped');
  const asyncSeed = await deriveSeed('seed', 'combat', 'e', 'a', 'main', 'k');
  const syncSeed = deriveSeedSync('seed', 'combat', 'e', 'a', 'main', 'k');
  assert.deepEqual(asyncSeed, syncSeed);
  assert.ok(newReportId().startsWith('mig-'));
  assert.notEqual(newReportId(), newReportId());
  // checkpoint 在无 subtle 下存取往返
  assert.equal(await cp.saveCheckpoint('s-insecure', 'm', 'xianxia', msgs, 4, '摘要'), true);
  assert.ok(await cp.loadCheckpoint('s-insecure', 'm', 'xianxia', msgs, 4));
  console.log('insecure-crypto-fallback OK');
}

console.log('checkpoint-focus-mutex-crypto ALL OK');
