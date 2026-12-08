// v1.3.82：切后台自动暂停、切回来自动续。
// 验收：生成中切后台 → 引擎进暂停态，看门狗不触发；等 130 秒（超 120 秒）→ 仍未停；
// 切回来 → 自动续上，正文照常出并保存。用户手动暂停后切后台再切回来：不自动续。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { bindVisibilityAutoPause } from '../src/wanshi/core/kernel/visibilityPause';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* —— 假 document —— */
class FakeDoc {
  hidden = false;
  private listeners = new Set<() => void>();
  addEventListener(_t: string, fn: () => void) { this.listeners.add(fn); }
  removeEventListener(_t: string, fn: () => void) { this.listeners.delete(fn); }
  setHidden(v: boolean) { this.hidden = v; this.listeners.forEach(f => f()); }
}

/* —— 假引擎（只测绑定逻辑） —— */
class StubEngine {
  streaming = false;
  paused = false;
  pauseCalls = 0;
  resumeCalls = 0;
  pause() { if (this.streaming && !this.paused) { this.paused = true; this.pauseCalls++; } }
  resume() { if (!this.paused) return; this.paused = false; this.resumeCalls++; }
}

test('切后台时正在生成 → 自动暂停；切回来 → 自动续上', () => {
  const doc = new FakeDoc();
  const engine = new StubEngine();
  engine.streaming = true;
  const unbind = bindVisibilityAutoPause(engine, doc);
  doc.setHidden(true);
  expect(engine.paused).toBe(true);
  expect(engine.pauseCalls).toBe(1);
  doc.setHidden(false);
  expect(engine.paused).toBe(false);
  expect(engine.resumeCalls).toBe(1);
  unbind();
});

test('没在生成时切后台 → 不暂停；切回来 → 不续', () => {
  const doc = new FakeDoc();
  const engine = new StubEngine();
  const unbind = bindVisibilityAutoPause(engine, doc);
  doc.setHidden(true);
  expect(engine.pauseCalls).toBe(0);
  doc.setHidden(false);
  expect(engine.resumeCalls).toBe(0);
  unbind();
});

test('用户手动暂停后切后台再切回来 → 不自动续，仍停在暂停态', () => {
  const doc = new FakeDoc();
  const engine = new StubEngine();
  engine.streaming = true;
  engine.pause(); // 手动暂停
  expect(engine.pauseCalls).toBe(1);
  const unbind = bindVisibilityAutoPause(engine, doc);
  doc.setHidden(true);
  expect(engine.pauseCalls).toBe(1); // 没再调 pause，没记标记
  doc.setHidden(false);
  expect(engine.paused).toBe(true);
  expect(engine.resumeCalls).toBe(0);
  unbind();
});

test('解绑后切后台不再有动作', () => {
  const doc = new FakeDoc();
  const engine = new StubEngine();
  engine.streaming = true;
  const unbind = bindVisibilityAutoPause(engine, doc);
  unbind();
  doc.setHidden(true);
  expect(engine.pauseCalls).toBe(0);
});

/* —— 真引擎验收：暂停时看门狗不掐，130 秒后切回来照常出正文 —— */
const encoder = new TextEncoder();
const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;

/** 只在测试驱动时才吐数据的流：先卡住不动，resume 后再喂正文。 */
function stalledStream(): { response: unknown; feedProse: () => void } {
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(c) { controller = c; },
    pull() { /* 卡住：不吐数据，等测试喂 */ },
  });
  return {
    response: { ok: true, status: 200, body: stream, text: async () => '' },
    feedProse() {
      const payload = frame({ delta: { content: PROSE }, index: 0 })
        + frame({ delta: {}, finish_reason: 'stop' })
        + 'data: [DONE]\n\n';
      controller!.enqueue(encoder.encode(payload));
      controller!.close();
    },
  };
}

test('真引擎：切后台暂停 130 秒看门狗不掐，切回来自动续上、正文照常保存', async () => {
  const origNow = performance.now;
  let fakeNow = 1_000_000;
  (performance as unknown as Record<string, unknown>).now = () => fakeNow;
  try {
    const stalled = stalledStream();
    (globalThis as unknown as Record<string, unknown>).fetch = async () => stalled.response;
    const doc = new FakeDoc();
    const errors: string[] = [];
    let doneCalls = 0;
    const st: GameState = newGameState();
    st.phase = 'character';
    const engine = new Engine({
      onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
      onError(t) { errors.push(t); }, onNotice() {},
      onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
      onPlanChange() {},
    }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
    engine.getWorlds = () => [];
    const unbind = bindVisibilityAutoPause(engine, doc);
    const sendPromise = engine.send(st, '创角第二轮', { slotId: 'kernel-bg-pause', logicalId: Symbol() });
    // 等引擎进生成态
    for (let i = 0; i < 50 && !engine.streaming; i++) await new Promise(r => setTimeout(r, 20));
    expect(engine.streaming).toBe(true);
    // 切后台 → 自动暂停
    doc.setHidden(true);
    expect(engine.paused).toBe(true);
    // 假时钟前进 130 秒（超 120 秒看门狗线），等一个真看门狗 tick（4 秒间隔）
    fakeNow += 130_000;
    await new Promise(r => setTimeout(r, 5000));
    expect(engine.streaming).toBe(true);
    expect(engine.paused).toBe(true);
    expect(errors).toEqual([]);
    expect(doneCalls).toBe(0);
    // 切回来 → 自动续上，再喂正文
    doc.setHidden(false);
    expect(engine.paused).toBe(false);
    stalled.feedProse();
    await sendPromise;
    expect(errors).toEqual([]);
    expect(doneCalls).toBe(1);
    expect(st.messages.length).toBe(2);
    expect(st.messages[1].role).toBe('assistant');
    unbind();
  } finally {
    (performance as unknown as Record<string, unknown>).now = origNow;
  }
}, 20000); // 等一个 4 秒看门狗 tick，超 bun 默认 5 秒超时

test('真引擎：手动暂停后切后台再切回来 → 不自动续', async () => {
  const stalled = stalledStream();
  (globalThis as unknown as Record<string, unknown>).fetch = async () => stalled.response;
  const doc = new FakeDoc();
  const errors: string[] = [];
  const st: GameState = newGameState();
  st.phase = 'character';
  const engine = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone() {}, onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  const unbind = bindVisibilityAutoPause(engine, doc);
  const sendPromise = engine.send(st, '创角第二轮', { slotId: 'kernel-bg-pause-manual', logicalId: Symbol() });
  for (let i = 0; i < 50 && !engine.streaming; i++) await new Promise(r => setTimeout(r, 20));
  expect(engine.streaming).toBe(true);
  engine.pause(); // 手动暂停
  expect(engine.paused).toBe(true);
  doc.setHidden(true);
  doc.setHidden(false);
  expect(engine.paused).toBe(true); // 没自动续
  engine.stop();
  await sendPromise;
  unbind();
});

/* —— v1.3.82 追加：流中途断开也要自动重发 —— */
/** 先吐半截正文、再抛 network error 的流（模拟切后台回来连接被掐断）。 */
function breakingStream(): unknown {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull(c) {
      if (sent === 0) {
        c.enqueue(encoder.encode(frame({ delta: { content: '半截正文' }, index: 0 })));
        sent++;
      } else {
        throw new TypeError('network error');
      }
    },
  });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}
function sseTextFull(text: string): unknown {
  const payload = frame({ delta: { content: text }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}
function streamOf(payload: string): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
}

test('流中途 network error → 自动重发整圈，正文照常出并保存', async () => {
  let fetchCalls = 0;
  (globalThis as unknown as Record<string, unknown>).fetch = async () => {
    fetchCalls++;
    return fetchCalls === 1 ? breakingStream() : sseTextFull(PROSE);
  };
  const errors: string[] = [];
  let doneCalls = 0;
  let discardCalls = 0;
  const st: GameState = newGameState();
  st.phase = 'character';
  const engine = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDiscardDraft() { discardCalls++; },
    onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
    onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  await engine.send(st, '创角第二轮', { slotId: 'kernel-bg-stream-retry', logicalId: Symbol() });
  expect(fetchCalls).toBe(2); // 断了一次，重发一次
  expect(discardCalls).toBe(1); // 半截草稿被丢掉
  expect(errors).toEqual([]);
  expect(doneCalls).toBe(1);
  expect(st.messages.length).toBe(2);
  expect(st.messages[1].role).toBe('assistant');
  expect(st.messages[1].content).toContain('山风吹过');
}, 15000); // 第一次重发等 1 秒，超默认 5 秒也够用，留足余量

test('流中途 AbortError → 不重发，只发一次请求', async () => {
  let fetchCalls = 0;
  const stream = new ReadableStream<Uint8Array>({
    async pull() { throw new DOMException('The operation was aborted.', 'AbortError'); },
  });
  (globalThis as unknown as Record<string, unknown>).fetch = async () => {
    fetchCalls++;
    return { ok: true, status: 200, body: stream, text: async () => '' };
  };
  let doneCalls = 0;
  let doneComplete = false;
  const st: GameState = newGameState();
  st.phase = 'character';
  const engine = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError() {}, onNotice() {},
    onDone(_raw, complete) { doneCalls++; doneComplete = complete; },
    onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  await engine.send(st, '创角第二轮', { slotId: 'kernel-bg-stream-abort', logicalId: Symbol() });
  expect(fetchCalls).toBe(1);
  expect(doneCalls).toBe(1);
  expect(doneComplete).toBe(false);
}, 15000);
