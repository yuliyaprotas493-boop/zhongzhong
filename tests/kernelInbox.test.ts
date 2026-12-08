// 批 D（v1.3.60）：收件箱（照 DSH 的 agent-loop/inbox.ts 抄）+ 引擎接线。
// inbox：两列 + splice 事件 + claim 语义；engine：inject 不唤醒、steer/followup 立即开一轮、
// 忙时排队等 drain、已 abort 期间的 steer 重分类为 next-turn。
import { expect, test } from 'bun:test';
import { GameInbox, foldInboxSummaries, type InboxInput, type InboxSplice } from '../src/wanshi/core/kernel/inbox';
import { Engine, type TurnAuditContext } from '../src/wanshi/core/engine';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* —— mock fetch —— */
const encoder = new TextEncoder();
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
/** 慢流：等 delayMs 后才出正文（保证 send 时还在 streaming）。 */
function sseTextDelayed(text: string, delayMs: number): unknown {
  const payload = frame({ delta: { content: text }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  const stream = new ReadableStream<Uint8Array>({
    async start(c) {
      await new Promise(r => setTimeout(r, delayMs));
      c.enqueue(encoder.encode(payload));
      c.close();
    },
  });
  return { ok: true, status: 200, body: stream, text: async () => '' };
}
const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady';
let responder: (index: number) => unknown = () => sseText(PROSE);
let fetchCalls = 0;
(globalThis as unknown as Record<string, unknown>).fetch = async () => responder(fetchCalls++);

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<boolean> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) return false;
    await new Promise(r => setTimeout(r, 10));
  }
  return true;
}

function input(id: string, text: string): InboxInput {
  return { id, state: newGameState(), text, opts: {} };
}

function makeEngine() {
  const dones: { raw: string; complete: boolean; audit?: TurnAuditContext }[] = [];
  const errors: string[] = [];
  const engine = new Engine({
    onAttempt() {},
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(raw, complete, _idx, noteSaved, _attempt, audit) {
      dones.push({ raw, complete, audit });
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  return { engine, dones, errors };
}

test('inbox 两列：next-turn 与 next-step 各自排队，互不干扰', () => {
  const inbox = new GameInbox();
  inbox.append('next-turn', input('t1', '玩家输入'));
  inbox.append('next-step', input('s1', '注入上下文'));
  expect(inbox.nextTurnItems.map(i => i.id)).toEqual(['t1']);
  expect(inbox.nextStepItems.map(i => i.id)).toEqual(['s1']);
  expect(inbox.hasPending).toBe(true);
});

test('inbox splice：每次变更都发一条 agent/inbox/spliced 事件（含 target/start/removedCount/inserted）', () => {
  const events: unknown[] = [];
  const inbox = new GameInbox(event => events.push(event));
  inbox.append('next-turn', input('t1', '第一条'));
  inbox.append('next-turn', input('t2', '第二条'));
  inbox.remove('t1');
  expect(events).toEqual([
    { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [{ id: 't1', text: '第一条' }] } },
    { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 1, inserted: [{ id: 't2', text: '第二条' }] } },
    { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, removedCount: 1, inserted: [], outcome: 'canceled' } },
  ]);
  // fold：重放 splice 重建待处理摘要。
  const folded = foldInboxSummaries(events as { type: string; data: InboxSplice }[]);
  expect(folded['next-turn']).toEqual([{ id: 't2', text: '第二条' }]);
  expect(folded['next-step']).toEqual([]);
});

test('inbox claim：取全部 next-step + 至多一个 next-turn；claim 后不再重复取', () => {
  const events: unknown[] = [];
  const inbox = new GameInbox(event => events.push(event));
  inbox.append('next-step', input('s1', '上下文一'));
  inbox.append('next-step', input('s2', '上下文二'));
  inbox.append('next-turn', input('t1', '玩家输入一'));
  inbox.append('next-turn', input('t2', '玩家输入二'));
  const batch = inbox.claim('next-turn', 1);
  expect(batch.map(i => i.id)).toEqual(['s1', 's2', 't1']);
  expect(inbox.nextStepItems).toEqual([]);
  expect(inbox.nextTurnItems.map(i => i.id)).toEqual(['t2']);
  // claimed 事件按认领顺序发。
  const claimedIds = events
    .filter(e => (e as { type: string }).type === 'agent/inbox/claimed')
    .map(e => (e as { data: { message: { id: string } } }).data.message.id);
  expect(claimedIds).toEqual(['s1', 's2', 't1']);
  // 再 claim 一次只剩 t2。
  const batch2 = inbox.claim('next-turn', 2);
  expect(batch2.map(i => i.id)).toEqual(['t2']);
  expect(inbox.hasPending).toBe(false);
});

test('inbox claim 只取 next-step：target 不是 next-turn 时不消耗排队的轮次', () => {
  const inbox = new GameInbox();
  inbox.append('next-step', input('s1', '上下文'));
  inbox.append('next-turn', input('t1', '玩家输入'));
  const batch = inbox.claim('next-step', 1);
  expect(batch.map(i => i.id)).toEqual(['s1']);
  expect(inbox.nextTurnItems.map(i => i.id)).toEqual(['t1']);
});

test('inbox 重复 id 抛错：两列之间也不许重复', () => {
  const inbox = new GameInbox();
  inbox.append('next-turn', input('same', '第一条'));
  expect(() => inbox.append('next-step', input('same', '第二条'))).toThrow('message "same" is already pending');
  expect(inbox.nextStepItems).toEqual([]);
});

test('inbox clear：先清 next-step 再清 next-turn', () => {
  const targets: string[] = [];
  const inbox = new GameInbox(event => {
    if (event.type === 'agent/inbox/spliced') targets.push(event.data.target);
  });
  inbox.append('next-turn', input('t1', '玩家输入'));
  inbox.append('next-step', input('s1', '上下文'));
  inbox.clear();
  expect(inbox.hasPending).toBe(false);
  // 最后一批 splice 事件是先 next-step、后 next-turn 的清空。
  expect(targets.slice(-2)).toEqual(['next-step', 'next-turn']);
});

test('inbox fold：越界 splice 与重复 id 的历史直接抛错，不静默丢弃', () => {
  expect(() => foldInboxSummaries([
    { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 5, inserted: [{ id: 'x', text: '越界' }] } },
  ])).toThrow('invalid inbox splice');
  expect(() => foldInboxSummaries([
    { type: 'agent/inbox/spliced', data: { target: 'next-turn', start: 0, inserted: [{ id: 'x', text: '一条' }] } },
    { type: 'agent/inbox/spliced', data: { target: 'next-step', start: 0, inserted: [{ id: 'x', text: '重复' }] } },
  ])).toThrow('message "x" is already pending');
});

test('inbox replace/remove：不在队里的 id 返回 false', () => {
  const inbox = new GameInbox();
  inbox.append('next-turn', input('t1', '玩家输入'));
  expect(inbox.replace('nope', input('t2', '替换'))).toBe(false);
  expect(inbox.remove('nope')).toBe(false);
  expect(inbox.replace('t1', input('t2', '替换'))).toBe(true);
  expect(inbox.nextTurnItems.map(i => i.id)).toEqual(['t2']);
  expect(inbox.remove('t2')).toBe(true);
  expect(inbox.hasPending).toBe(false);
});

test('engine inject：只排队，不唤醒驱动（不发请求）', async () => {
  fetchCalls = 0;
  responder = () => sseText(PROSE);
  const { engine } = makeEngine();
  const st = newGameState();
  engine.inject(st, '注入的上下文', {});
  expect(engine.inbox.nextStepItems).toHaveLength(1);
  expect(engine.inbox.hasPending).toBe(true);
  await new Promise(r => setTimeout(r, 50));
  expect(fetchCalls).toBe(0);
});

test('engine followup：空闲时立即开一轮（发请求、出正文、保存）', async () => {
  fetchCalls = 0;
  responder = () => sseText(PROSE);
  const st = newGameState();
  const { engine, dones } = makeEngine();
  const p = engine.followup(st, '继续赶路', { slotId: 't-followup', logicalId: Symbol() });
  expect(p).toBeDefined();
  await p;
  expect(fetchCalls).toBe(1);
  expect(dones).toHaveLength(1);
  expect(dones[0]?.complete).toBe(true);
  expect(dones[0]?.raw).toBe(PROSE);
  expect(st.messages.length).toBe(2);
  expect(engine.inbox.hasPending).toBe(false);
});

test('engine steer：空闲时立即开一轮，本轮输入就是注入的上下文', async () => {
  fetchCalls = 0;
  responder = () => sseText(PROSE);
  const st = newGameState();
  const { engine, dones } = makeEngine();
  await engine.steer(st, '天色忽然暗了下来', { slotId: 't-steer', logicalId: Symbol() });
  expect(fetchCalls).toBe(1);
  expect(dones).toHaveLength(1);
  expect(dones[0]?.complete).toBe(true);
  // 用户消息里带注入上下文（buildUserContext 的 注入上下文 字段）。
  const userContent = st.messages[0]?.content as string;
  expect(userContent).toContain('天色忽然暗了下来');
  expect(engine.inbox.hasPending).toBe(false);
});

test('engine 忙时排队：streaming 时 send 进队不丢，当前轮结束后的 drain 接着开下一轮', async () => {
  fetchCalls = 0;
  let call = 0;
  responder = () => (call++ === 0 ? sseTextDelayed(PROSE, 150) : sseText(PROSE));
  const st = newGameState();
  const { engine, dones } = makeEngine();
  const first = engine.send(st, '第一轮', { slotId: 't-queue', logicalId: Symbol() });
  expect(await waitFor(() => engine.streaming, 2000)).toBe(true);
  // 忙时再发一轮：不该停掉当前轮，输入进队。
  engine.send(st, '第二轮', { slotId: 't-queue', logicalId: Symbol() });
  expect(engine.inbox.nextTurnItems).toHaveLength(1);
  expect(engine.inbox.nextTurnItems[0]?.text).toBe('第二轮');
  await first;
  // 第一轮完成；drain 接着开第二轮，等它完成。
  expect(await waitFor(() => dones.length >= 2, 5000)).toBe(true);
  expect(fetchCalls).toBe(2);
  expect(dones[1]?.complete).toBe(true);
  expect(st.messages.length).toBe(4);
  expect(engine.inbox.hasPending).toBe(false);
});

test('engine steer 在已 abort 的活动期间到达时重分类为 next-turn', async () => {
  fetchCalls = 0;
  let call = 0;
  responder = () => (call++ === 0 ? sseTextDelayed(PROSE, 200) : sseText(PROSE));
  const st = newGameState();
  const { engine, dones } = makeEngine();
  const first = engine.send(st, '第一轮', { slotId: 't-abort', logicalId: Symbol() });
  expect(await waitFor(() => engine.streaming, 2000)).toBe(true);
  engine.stop();
  engine.steer(st, '转向的上下文', { slotId: 't-abort', logicalId: Symbol() });
  // 重分类：进了 next-turn，不是 next-step。
  expect(engine.inbox.nextTurnItems.map(i => i.text)).toEqual(['转向的上下文']);
  expect(engine.inbox.nextStepItems).toEqual([]);
  await first;
  // drain 接着开排队的那轮。
  expect(await waitFor(() => dones.length >= 2, 5000)).toBe(true);
  expect(fetchCalls).toBe(2);
  expect(dones[1]?.complete).toBe(true);
});
