// v1.3.96 挂起轮次自动恢复开关（设置「功能试用」页）验收。
// 开关只管“恢复”不管“挂起”：关了就不自动恢复、挂起记录留着；默认开。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';
import {
  buildSuspendedTurn, saveSuspendedTurn, loadSuspendedTurn,
  isSuspendResumeEnabled, setSuspendResumeEnabled,
} from '../src/wanshi/core/kernel/turnSuspension';

/* —— localStorage 与 fetch 内存 mock（每个测试开头重指，避免全量跑时别的文件插队） —— */
const mem = new Map<string, string>();
const mockStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
const encoder = new TextEncoder();
let fetchCalls = 0;
const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
function streamOf(payload: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
}
function sseText(text: string): unknown {
  const payload = frame({ delta: { content: text }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';

function resetStore() {
  (globalThis as unknown as Record<string, unknown>).localStorage = mockStorage;
  (globalThis as unknown as Record<string, unknown>).fetch = async () => { fetchCalls++; return sseText(PROSE); };
  mem.clear();
  fetchCalls = 0;
  saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });
}

function makeEngine(errors: string[], doneCount: { n: number }) {
  const engine = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) {
      doneCount.n++;
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  return engine;
}

function saveRecord(slotId: string) {
  saveSuspendedTurn(buildSuspendedTurn({
    turnId: 'Rlabs', slotId, reason: 'pagehide', inputText: '继续',
    sampledProse: '', executedCallIds: [], unclaimedInputs: [], step: 1,
  }));
}

test('没存过开关 = 默认开；存 0 关、存 1 开', () => {
  resetStore();
  expect(isSuspendResumeEnabled()).toBe(true);
  expect(isSuspendResumeEnabled(mockStorage)).toBe(true);
  setSuspendResumeEnabled(false, mockStorage);
  expect(isSuspendResumeEnabled(mockStorage)).toBe(false);
  setSuspendResumeEnabled(true, mockStorage);
  expect(isSuspendResumeEnabled(mockStorage)).toBe(true);
});

test('开关切换写盘读盘一致（经全局 localStorage）', () => {
  resetStore();
  setSuspendResumeEnabled(false);
  expect(isSuspendResumeEnabled()).toBe(false);
  expect(mem.get('wanshi.suspend-resume.v1')).toBe('0');
  setSuspendResumeEnabled(true);
  expect(isSuspendResumeEnabled()).toBe(true);
  expect(mem.get('wanshi.suspend-resume.v1')).toBe('1');
});

test('开关关了：resumeSuspendedTurn 直接返回、不清挂起记录、不发请求', async () => {
  resetStore();
  saveRecord('kernel-labs-off');
  setSuspendResumeEnabled(false);
  const st = newGameState();
  st.phase = 'life';
  const errors: string[] = [];
  const doneCount = { n: 0 };
  const engine = makeEngine(errors, doneCount);
  const ret = engine.resumeSuspendedTurn(st, 'kernel-labs-off');
  expect(ret).toBeUndefined();
  expect(fetchCalls).toBe(0);
  expect(doneCount.n).toBe(0);
  const kept = loadSuspendedTurn();
  expect(kept).not.toBeNull();
  expect(kept?.turnId).toBe('Rlabs');
});

test('开关开着：恢复照常走（记录清掉、发请求）', async () => {
  resetStore();
  saveRecord('kernel-labs-on');
  expect(isSuspendResumeEnabled()).toBe(true);
  const st = newGameState();
  st.phase = 'life';
  st.messages.push({ role: 'user', content: '继续' });
  const errors: string[] = [];
  const doneCount = { n: 0 };
  const engine = makeEngine(errors, doneCount);
  await engine.resumeSuspendedTurn(st, 'kernel-labs-on');
  expect(fetchCalls).toBeGreaterThan(0);
  expect(loadSuspendedTurn()).toBeNull();
  expect(errors).toEqual([]);
  expect(doneCount.n).toBe(1);
}, 10000);

test('开关关了再开：留着的记录下次还能恢复', async () => {
  resetStore();
  saveRecord('kernel-labs-reopen');
  setSuspendResumeEnabled(false);
  const st = newGameState();
  st.phase = 'life';
  st.messages.push({ role: 'user', content: '继续' });
  const errors: string[] = [];
  const doneCount = { n: 0 };
  const engine = makeEngine(errors, doneCount);
  expect(engine.resumeSuspendedTurn(st, 'kernel-labs-reopen')).toBeUndefined();
  expect(loadSuspendedTurn()).not.toBeNull();
  setSuspendResumeEnabled(true);
  await engine.resumeSuspendedTurn(st, 'kernel-labs-reopen');
  expect(fetchCalls).toBeGreaterThan(0);
  expect(loadSuspendedTurn()).toBeNull();
  expect(errors).toEqual([]);
}, 10000);
