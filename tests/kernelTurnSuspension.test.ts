// v1.3.95 第 15 项：整轮挂起 + 同 ID 恢复（Codex session/turn_suspension.rs
// 与 session/daemon_recovery.rs 的移植）。
// 验收：挂起落盘；同一 turn ID 恢复；flush 失败不取消、不存记录；
// turnId/槽对不上不认领；恢复后清掉记录（所有权转移）；缺字段不造记录。
import { expect, test } from 'bun:test';
import {
  buildSuspendedTurn, saveSuspendedTurn, loadSuspendedTurn, clearSuspendedTurn,
  suspendTurn, recoverSuspendedTurn, resumeTurnOptions,
  SUSPENDED_TURN_VERSION,
} from '../src/wanshi/core/kernel/turnSuspension';
import { SUSPENDED_TURN_KEY } from '../src/wanshi/text/storageKeys';
import type { StorageLike } from '../src/wanshi/core/kernel/adapters/browserEventStore';

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => { map.set(String(k), String(v)); },
    removeItem: (k: string) => { map.delete(String(k)); },
  };
}

const base = () => buildSuspendedTurn({
  turnId: 'Rabc123', slotId: 'slot-1', reason: 'pagehide', inputText: '往灯城去',
  sampledProse: '山风吹过。', executedCallIds: ['c0', 'c1'],
  unclaimedInputs: ['再等等'], step: 2,
});

test('挂起落盘：build/save/load 一轮，字段原样回来', () => {
  const storage = memoryStorage();
  const record = base();
  expect(record.version).toBe(SUSPENDED_TURN_VERSION);
  saveSuspendedTurn(record, storage);
  const loaded = loadSuspendedTurn(storage);
  expect(loaded).toEqual(record);
  expect(storage.getItem(SUSPENDED_TURN_KEY)).toContain('Rabc123');
});

test('load：没有、坏了、版本不对都返回 null，不抛错', () => {
  const storage = memoryStorage();
  expect(loadSuspendedTurn(storage)).toBe(null);
  storage.setItem(SUSPENDED_TURN_KEY, '{not json');
  expect(loadSuspendedTurn(storage)).toBe(null);
  storage.setItem(SUSPENDED_TURN_KEY, JSON.stringify({ version: 99, turnId: 'x', slotId: 's', inputText: 'y' }));
  expect(loadSuspendedTurn(storage)).toBe(null);
  storage.setItem(SUSPENDED_TURN_KEY, JSON.stringify({ version: 1, turnId: '', slotId: 's', inputText: 'y' }));
  expect(loadSuspendedTurn(storage)).toBe(null);
});

test('build：缺 turnId/slotId/输入直接抛错，不造记录', () => {
  expect(() => buildSuspendedTurn({ turnId: '', slotId: 's', reason: 'pagehide', inputText: 'x' })).toThrow();
  expect(() => buildSuspendedTurn({ turnId: 't', slotId: '', reason: 'pagehide', inputText: 'x' })).toThrow();
  expect(() => buildSuspendedTurn({ turnId: 't', slotId: 's', reason: 'pagehide', inputText: '' })).toThrow();
});

test('suspendTurn：先 flush 再取消——顺序是 flush、存记录、cancel', () => {
  const storage = memoryStorage();
  const order: string[] = [];
  const calls: string[] = [];
  const outcome = suspendTurn({
    flush: () => { order.push('flush'); },
    snapshot: () => { order.push('snapshot'); return base(); },
    cancel: () => { order.push('cancel'); calls.push('cancelled'); },
  }, storage);
  expect(outcome).toEqual({ status: 'suspended', turnId: 'Rabc123' });
  expect(order).toEqual(['flush', 'snapshot', 'cancel']);
  expect(calls).toEqual(['cancelled']);
  const saved = loadSuspendedTurn(storage);
  expect(saved?.turnId).toBe('Rabc123');
  expect(saved?.executedCallIds).toEqual(['c0', 'c1']);
  expect(saved?.unclaimedInputs).toEqual(['再等等']);
  clearSuspendedTurn(storage);
  expect(loadSuspendedTurn(storage)).toBe(null);
});

test('suspendTurn：flush 失败就不取消、不存记录，原轮继续跑', () => {
  const storage = memoryStorage();
  let cancelled = false;
  const outcome = suspendTurn({
    flush: () => { throw new Error('disk full'); },
    snapshot: () => base(),
    cancel: () => { cancelled = true; },
  }, storage);
  expect(outcome.status).toBe('flush-failed');
  expect(cancelled).toBe(false);
  expect(loadSuspendedTurn(storage)).toBe(null);
});

test('recoverSuspendedTurn：同一 turnId + 同一槽才认领；对不上报 mismatch', () => {
  const storage = memoryStorage();
  saveSuspendedTurn(base(), storage);
  const ok = recoverSuspendedTurn('Rabc123', 'slot-1', storage);
  expect(ok.status).toBe('ok');
  if (ok.status === 'ok') {
    expect(ok.record.inputText).toBe('往灯城去');
    const opts = resumeTurnOptions(ok.record);
    expect(opts.turnId).toBe('Rabc123');
    expect(opts.executedCallIds).toEqual(['c0', 'c1']);
    expect(opts.unclaimedInputs).toEqual(['再等等']);
  }
  expect(recoverSuspendedTurn('Rother', 'slot-1', storage).status).toBe('mismatch');
  expect(recoverSuspendedTurn('Rabc123', 'slot-2', storage).status).toBe('mismatch');
  clearSuspendedTurn(storage);
  expect(recoverSuspendedTurn('Rabc123', 'slot-1', storage).status).toBe('not-found');
});
