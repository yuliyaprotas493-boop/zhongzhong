// 候选原子性回归：纯正文发布守卫暂存、保存失败不卡死、
// 原子拒绝不另写诊断、事实门前置。运行：bun tests/candidate-atomicity.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { submitSettledTurn } =
  await import('../src/wanshi/core/settlement.ts');
const { discardStagedTurn, executeTurnSnapshot, hasStagedTurn,
  publicationGuardId } =
  await import('../src/wanshi/core/transaction/index.ts');
const { setSavesJsonBackendForTests, setV2BackendForTests } =
  await import('../src/wanshi/core/saveIdb.ts');
const { newGameState } = await import('../src/wanshi/types.ts');

const stores = { kv: new Map(), slots: new Map(), tx: new Map(),
  outbox: new Map(), meta: new Map(), backups: new Map(),
  history_hot: new Map(), history_events: new Map() };
const slotState = newGameState('xianxia');
slotState.phase = 'life';
slotState.messages = [{ role: 'user', content: '继续' }];
stores.slots.set('slot-a', { id: 'slot-a', name: '主档',
  state: structuredClone(slotState),
  savedAt: '2026-01-01T00:00:00.000Z', revision: 0, branchId: 'main' });
setSavesJsonBackendForTests({ supported: true,
  readSavesJson: async () => stores.kv.get('saves') ?? null,
  writeSavesJson: async () => {},
  writeSavesJsonIfChanged: async () => true,
  deleteSavesJson: async () => {},
  compareAndSwapSavesJson: async () => true });
setV2BackendForTests({
  async runTransaction(names, mode, fn) {
    const staged = structuredClone(stores);
    await fn({
      get: async (n, k) => structuredClone(staged[n].get(k)),
      getAll: async n => structuredClone([...staged[n].values()]),
      put: async (n, v, k) => {
        staged[n].set(k ?? v.key ?? v.batchId ?? v.slotId ?? v.id,
          structuredClone(v));
      },
      delete: async (n, k) => { staged[n].delete(k); },
    });
    if (mode === 'readwrite')
      for (const n of Object.keys(stores)) stores[n] = staged[n];
  },
});

const pureTurn = async (raw, batchId) => {
  const state = structuredClone(slotState);
  const working = structuredClone(slotState);
  await submitSettledTurn({ atomicCandidate: true, state, working,
    plan: null, timelineCommands: [], crisisCommands: [],
    slotId: 'slot-a', batchId, turn: 1, raw,
    submit: async () => { throw new Error('纯正文不应调结算门'); } });
  return state;
};

// 预检只暂存不写守卫；候选放弃后改内容重试不被卡死。
const first = await pureTurn('正文甲', 'settle:a');
assert.equal(hasStagedTurn(first), true);
assert.equal(stores.meta.size, 0, '保存前守卫不落盘');
discardStagedTurn(first);
assert.equal(hasStagedTurn(first), false);
const second = await pureTurn('改正文乙', 'settle:b');
assert.equal(stores.meta.size, 0);
second.messages.push({ role: 'assistant', content: '改正文乙' });
assert.equal(await executeTurnSnapshot(second, 'slot-a',
  { expected: null, json: '{"slots":[]}' }), true);
assert.equal(stores.meta.get(publicationGuardId('slot-a', 'main', 1))
  .batchId, 'settle:b', '守卫随快照同事务落盘');
await assert.rejects(() => pureTurn('再改正文丙', 'settle:c'),
  /已经发布过/, '真保存后改内容次发仍拒绝');

// 原子结算被拒不另写诊断批，避免 v2 与 kv 快照分叉。
{
  const state = structuredClone(slotState);
  const working = structuredClone(slotState);
  let submitCalls = 0;
  await assert.rejects(() => submitSettledTurn({
    atomicCandidate: true, state, working, plan: null,
    timelineCommands: [{ kind: 'bogus.kind', commandId: 'x#0',
      payload: {} }],
    crisisCommands: [], slotId: 'slot-a', batchId: 'settle:bad',
    turn: 1, raw: '正文',
    submit: async () => { submitCalls++; return { status: 'committed' }; },
  }), /结算被提交门拒绝/);
  assert.equal(submitCalls, 0, '原子拒绝不写诊断批');
  assert.equal(hasStagedTurn(state), false);
}

// 事实门在结算提交前；旧路克隆结算、成功后才记 logicalId。
const engine = readFileSync(new URL(
  '../src/wanshi/core/engine.ts', import.meta.url), 'utf8');
assert.ok(engine.indexOf('candidateGateResult = gateCandidateSave')
  < engine.indexOf('await submitSettledTurn'), '事实门前置于外部写');
assert.ok(engine.includes(
  "const working = st.phase === 'character' ? st : safeClone(st);"),
  '旧路克隆结算');
assert.ok(engine.indexOf('if (settledNow && opts.logicalId)')
  > engine.indexOf('const result = await settleTurn(working'),
  '旧路结算成功后才记 logicalId');

console.log('candidate-atomicity PASS');
