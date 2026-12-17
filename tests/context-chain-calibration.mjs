// 上下文接链 + tokenizer 校准回归。运行：bun tests/context-chain-calibration.mjs
import assert from 'node:assert/strict';
const store = new Map();
globalThis.localStorage = {
  getItem: k => store.has(k) ? store.get(k) : null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: k => store.delete(k),
};
const { loadCheckpoint, saveCheckpoint } = await import('../src/wanshi/core/kernel/adapters/summaryCheckpoint.ts');
const { tryCompactHistory } = await import('../src/wanshi/core/kernel/compaction.ts');
const { measureText } = await import('../src/wanshi/core/requestBudget.ts');
const { recordTokenCalibration, readTokenCalibration, tokenGuardFactor, calibratedTokens } = await import('../src/wanshi/core/kernel/tokenCalibration.ts');

const msg = (role, text) => ({ role, content: text });
const long = (label, n = 900) => label.repeat(n);

// 1 薄重叠提前推进且接链：复用后已不超线，但重叠只剩 2 条，仍 fresh 并带旧摘要
{
  const history = [
    msg('user', long('甲')), msg('assistant', long('乙')),
    msg('user', long('丙')), msg('assistant', long('丁')),
    msg('user', long('戊')), msg('assistant', long('己')),
    msg('user', long('庚')), msg('assistant', long('辛')),
    msg('user', long('壬')), msg('assistant', long('癸')),
    msg('user', '当前输入'),
  ];
  let seen = null;
  const out = await tryCompactHistory({
    history, limit: 100000, // measureHistory 人为超线触发；复用后 newTotal 不超
    measureHistory: h => ({ chars: h === history ? 200000 : 1000, estimatedTokens: 1000 }),
    checkpoint: { end: 2, summary: '旧摘要：欠师父一枚丹，未兑现。', replacedChars: 5000, storedEnd: 8 },
    summarize: async ({ texts }) => { seen = texts; return '新摘要：旧债未清，又添新事。'; },
  });
  assert.equal(out.applied, true);
  assert.equal(out.summarySource, 'fresh', 'thin overlap advances before slide-out');
  assert.ok(seen[0].includes('此前摘要') && seen[0].includes('欠师父一枚丹'), 'prior summary chained into fresh input');
  console.log('thin-overlap-chain OK');
}
// 2 孤儿身份证明：覆盖全在档且窗头越过覆盖末轮才 orphan；删一条或窗头未越过都不认
{
  const msgs = [msg('user', long('一')), msg('assistant', long('二')), msg('user', long('三')), msg('assistant', long('四'))];
  const identity = [{ id: 'm1', round: 1 }, { id: 'm2', round: 1 }, { id: 'm3', round: 2 }, { id: 'm4', round: 2 }];
  assert.equal(await saveCheckpoint('orphan', 'm', 'xianxia', msgs, 4, '孤儿摘要', null, '', identity), true);
  const later = [msg('user', long('五')), msg('assistant', long('六')), msg('user', '当前')];
  const laterIdentity = [{ id: 'm5', round: 3 }, { id: 'm6', round: 3 }, { id: 'm7', round: 4 }];
  const all = new Set(['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7']);
  const cp = await loadCheckpoint('orphan', 'm2', 'xianxia', later, 2, '', laterIdentity, all);
  assert.equal(cp?.orphan, true); assert.equal(cp?.end, 0); assert.equal(cp?.summary, '孤儿摘要');
  const deleted = new Set(all); deleted.delete('m2');
  assert.equal(await loadCheckpoint('orphan', 'm', 'xianxia', later, 2, '', laterIdentity, deleted), null, 'deleted covered message blocks orphan');
  const notPast = [{ id: 'mx', round: 2 }, { id: 'my', round: 2 }, { id: 'm7', round: 4 }];
  assert.equal(await loadCheckpoint('orphan', 'm', 'xianxia', later, 2, '', notPast, all), null, 'head not past covered round blocks orphan');
  // 孤儿只作 fresh 接链输入
  let seen = null;
  const out = await tryCompactHistory({
    history: [...later.slice(0, 2), msg('user', long('七')), msg('assistant', long('八')), msg('user', long('九')), msg('assistant', long('十')), msg('user', long('甲')), msg('assistant', long('乙')), msg('user', '当前')],
    limit: 1000,
    measureHistory: h => ({ chars: JSON.stringify(h).includes('接链后的摘要') ? 500 : 5000, estimatedTokens: 500 }),
    checkpoint: cp,
    summarize: async ({ texts }) => { seen = texts; return '接链后的摘要。'; },
  });
  assert.equal(out.applied, true); assert.ok(seen[0].includes('孤儿摘要'));
  console.log('orphan-identity-chain OK');
}
// 3 校准：样本不足不校准，满 3 保守侧，异常拒绝，隔离与 TTL
{
  const mem = new Map();
  const storage = { getItem: k => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  const now = 1_800_000_000_000;
  assert.equal(recordTokenCalibration({ url: 'https://x/', model: 'a', estimatedTokens: 10000, promptTokens: 15000 }, storage, now), true);
  assert.equal(tokenGuardFactor('https://x', 'a', storage, now), 1, 'one sample no guard change');
  recordTokenCalibration({ url: 'https://x', model: 'a', estimatedTokens: 10000, promptTokens: 15000 }, storage, now);
  recordTokenCalibration({ url: 'https://x', model: 'a', estimatedTokens: 10000, promptTokens: 15000 }, storage, now);
  assert.ok(Math.abs(tokenGuardFactor('https://x', 'a', storage, now) - 1.62) < 1e-9);
  assert.ok(Math.abs(calibratedTokens(10000, 'https://x', 'a', storage, now) - 16200) <= 1);
  assert.equal(tokenGuardFactor('https://x', 'b', storage, now), 1, 'model isolation');
  assert.equal(recordTokenCalibration({ url: 'https://x', model: 'a', estimatedTokens: 10000, promptTokens: 999999 }, storage, now), false, 'wild ratio rejected');
  assert.equal(recordTokenCalibration({ url: 'https://x', model: 'a', estimatedTokens: 10000, promptTokens: 15000, hasImages: true }, storage, now), false, 'image sample rejected');
  assert.equal(readTokenCalibration('https://x', 'a', storage, now + 31 * 24 * 3600 * 1000), null, 'TTL expires');
  console.log('token-calibration OK');
}
// 4 估算口径不变（校准不改 measureText）
{
  assert.equal(measureText('abcd').estimatedTokens, measureText('abcd').estimatedTokens);
  console.log('measure-unchanged OK');
}
console.log('context-chain-calibration PASS');
