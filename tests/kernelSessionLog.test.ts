// 批 C（v1.3.59）会话日志单测：append-only + surface 派生 + 请求信封 + 审计工具快照。
// 内存 store / 内存 localStorage，不碰真实 localStorage。
import { expect, test } from 'bun:test';
import {
  SessionLog, canonicalHeader, deriveAttemptSummaries, foldRequestHeader, headerEquals,
  type RequestHeader,
} from '../src/wanshi/core/kernel/sessionLog';
import { AttemptLog } from '../src/wanshi/core/kernel/events';
import { createBrowserEventStore, kernelEventStore, type StorageLike } from '../src/wanshi/core/kernel/adapters/browserEventStore';
import { auditDirectorTurn, readDirectorAuditOverview } from '../src/wanshi/core/directorLog';
import { Engine } from '../src/wanshi/core/engine';
import { getTurnTools, READ_TOOL_NAMES } from '../src/wanshi/core/tools';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => { map.set(String(k), String(v)); },
    removeItem: (k: string) => { map.delete(String(k)); },
  };
}

const userMsg = (content: string) => ({ role: 'user', content });
const assistantMsg = (content: string) => ({ message: { role: 'assistant', content } });

test('deriveMessages：只追加不重建，内容不变时复用同一批冻结消息对象', () => {
  const log = new SessionLog();
  log.append('user/message', userMsg('你好'), { surfaceOp: 'append' });
  log.append('assistant/message', assistantMsg('在'), { surfaceOp: 'append' });
  const first = log.deriveMessages();
  expect(first.length).toBe(2);
  expect(first.map(m => m.seq)).toEqual([0, 1]);
  const second = log.deriveMessages();
  expect(second.length).toBe(2);
  expect(second).not.toBe(first); // 返回的数组每次都是新快照
  expect(second[0]).toBe(first[0]); // 里面的消息对象是同一批，没重建
  expect(second[1]).toBe(first[1]);
  log.append('user/message', userMsg('再问'), { surfaceOp: 'append' });
  const third = log.deriveMessages();
  expect(third.length).toBe(3);
  expect(third[0]).toBe(first[0]);
  expect(third[1]).toBe(first[1]);
  expect(Object.isFrozen(third[0])).toBe(true);
});

test('replace 换代重建：被影子节点退出派生，未被影子的节点复用原对象', () => {
  const log = new SessionLog();
  log.append('user/message', userMsg('一'), { surfaceOp: 'append' });
  log.append('user/message', userMsg('二'), { surfaceOp: 'append' });
  log.append('assistant/message', assistantMsg('三'), { surfaceOp: 'append' });
  const before = log.deriveMessages();
  expect(before.map(m => m.seq)).toEqual([0, 1, 2]);
  // DSH 里 replace 由 user/message（压缩检查点消息）承载；assistant/message 嵌着自己的源流，
  // 不许带 sourceEventSeqs，所以不能由它做 replace。
  log.append('user/message', userMsg('摘要'), {
    surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 },
    sourceEventSeqs: [1, 2],
  });
  const after = log.deriveMessages();
  expect(after.map(m => m.seq)).toEqual([0, 3]);
  expect(after[0]).toBe(before[0]);
  expect(log.replaceGeneration).toBe(1);
  expect(log.contentGeneration).toBe(1);
  expect(log.events.length).toBe(4); // 原日志一条不少，replace 只改 surface
});

test('非五种事件带 surfaceOp 被拒绝；产消息事件缺标记被拒绝；未知类型缺省拒绝重建', () => {
  const log = new SessionLog();
  expect(() => log.append('step-start', { step: 0 }, { surfaceOp: 'append' })).toThrow(/not surface-eligible/);
  expect(() => log.append('step-start', { step: 0 }, { sourceEventSeqs: [0] })).toThrow(/not surface-eligible/);
  expect(() => log.append('user/message', userMsg('x'))).toThrow(/requires a surfaceOp/);
  expect(() => log.append('mystery/event', {})).toThrow(/not a known type/);
  log.append('attempt-start', { phase: 'life' }); // 日志类事件不带标记，通过
  log.append('mystery/event', {}, { ignorable: true }); // 明确标可忽略的才放行
  expect(log.events.length).toBe(2); // 失败的追加没进日志
  expect(log.deriveMessages()).toEqual([]);
});

test('审计信封：含模型、温度、工具集快照；reason 按与上一条的关系自动定；空工具列表视同缺失', () => {
  const log = new SessionLog();
  expect(log.foldRequestHeader()).toBeUndefined();
  const first = log.appendRequestHeader({ model: 'glm-5.3-flash', temperature: null }, ['ev_query', 'tool_search']);
  expect(first).toBeDefined();
  expect((first!.data as { reason: string }).reason).toBe('initial');
  expect(log.foldRequestHeader()).toEqual({ config: { model: 'glm-5.3-flash', temperature: null }, tools: ['ev_query', 'tool_search'] });
  const second = log.appendRequestHeader({ model: 'glm-5.3-flash', temperature: null }, ['ev_query', 'tool_search']);
  expect((second!.data as { reason: string }).reason).toBe('series');
  const third = log.appendRequestHeader({ model: 'glm-5.3-flash', temperature: null }, ['ev_query']);
  expect((third!.data as { reason: string }).reason).toBe('change');
  expect(log.foldRequestHeader()?.tools).toEqual(['ev_query']);
  const empty = log.appendRequestHeader({ model: 'gemini-3.8-flash', temperature: 0.9 }, []);
  expect((empty!.data as { header: RequestHeader }).header).not.toHaveProperty('tools');
  expect(log.foldRequestHeader()).toEqual({ config: { model: 'gemini-3.8-flash', temperature: 0.9 } });
  expect(headerEquals(
    { config: { model: 'm', temperature: null }, tools: [] },
    { config: { model: 'm', temperature: null } },
  )).toBe(true);
  expect(headerEquals(
    { config: { model: 'm', temperature: null }, tools: ['a'] },
    { config: { model: 'm', temperature: null }, tools: ['b'] },
  )).toBe(false);
  expect(canonicalHeader({ config: { model: 'm', temperature: 0.9 }, tools: [] })).not.toHaveProperty('tools');
});

test('日志 append-only：replace 漏引被影子节点就拒绝，失败的追加不进日志；引用全了才采用', () => {
  const log = new SessionLog();
  log.append('user/message', userMsg('一'), { surfaceOp: 'append' });
  log.append('user/message', userMsg('二'), { surfaceOp: 'append' });
  log.append('assistant/message', assistantMsg('三'), { surfaceOp: 'append' });
  expect(() => log.append('user/message', userMsg('摘要'), {
    surfaceOp: { op: 'replace', startSeq: 0, endSeq: 2 },
    sourceEventSeqs: [0, 1], // 漏了 2
  })).toThrow(/must include every shadowed/);
  expect(log.events.length).toBe(3);
  expect(log.surfaceNodes).toEqual([0, 1, 2]);
  log.append('user/message', userMsg('摘要'), {
    surfaceOp: { op: 'replace', startSeq: 0, endSeq: 2 },
    sourceEventSeqs: [0, 1, 2],
  });
  expect(log.events.length).toBe(4);
  expect(log.surfaceNodes).toEqual([3]);
  expect(log.deriveMessages().map(m => m.seq)).toEqual([3]);
  // 区间已不在 surface 上 → 拒绝
  expect(() => log.append('user/message', userMsg('再摘要'), {
    surfaceOp: { op: 'replace', startSeq: 1, endSeq: 2 },
    sourceEventSeqs: [1, 2],
  })).toThrow(/not found in surface/);
  expect(log.events.length).toBe(4);
});

test('从已存事件重建：seq 不连续或坏事件直接抛错，不静默丢弃', () => {
  const log = new SessionLog();
  log.append('user/message', userMsg('一'), { surfaceOp: 'append' });
  log.append('assistant/message', assistantMsg('二'), { surfaceOp: 'append' });
  const restored = SessionLog.fromEvents(log.events);
  expect(restored.deriveMessages().map(m => m.seq)).toEqual([0, 1]);
  expect(() => SessionLog.fromEvents([
    { seq: 0, time: 1, type: 'user/message', data: userMsg('一'), surfaceOp: 'append' },
    { seq: 2, time: 2, type: 'user/message', data: userMsg('二'), surfaceOp: 'append' },
  ])).toThrow(/not contiguous/);
  expect(() => SessionLog.fromEvents([
    { seq: 0, time: 1, type: 'step-start', data: { step: 0 }, surfaceOp: 'append' },
  ])).toThrow(/not surface-eligible/);
});

test('deriveAttemptSummaries 与旧 listRecent 逐项一致（同一批已存事件）', async () => {
  const store = createBrowserEventStore(memoryStorage());
  const log1 = new AttemptLog(store, { slotId: 's1', attemptId: 'A1' });
  log1.append({ type: 'attempt-start', data: { phase: 'life', isRetry: false, workflow: 'A', model: 'm', thinking: 'low' } });
  log1.append({ type: 'step-start', data: { step: 0, phase: 'request', thinking: 'low' } });
  log1.append({ type: 'step-end', data: { step: 0, result: 'delivered', toolCalls: 0, proseChars: 10, reasoningChars: 0, ms: 5 } });
  log1.append({ type: 'attempt-end', data: { reason: 'completed', saved: true, canRetry: false, plan: [] } });
  const log2 = new AttemptLog(store, { slotId: 's1', attemptId: 'A2' });
  log2.append({ type: 'attempt-start', data: { phase: 'character', isRetry: false, workflow: 'A', model: 'm', thinking: 'medium' } });
  log2.append({ type: 'step-start', data: { step: 0, phase: 'request', thinking: 'medium' } });
  await log1.flush();
  await log2.flush();
  const all = await store.readAll();
  expect(all.length).toBe(6);
  const viaSessionLog = deriveAttemptSummaries(all, store.currentAttemptId(), 10);
  const viaStore = await store.listRecent(10);
  expect(viaSessionLog).toEqual(viaStore);
  const byId = new Map(viaSessionLog.map(a => [a.attemptId, a]));
  expect(byId.get('A1')?.status).toBe('completed');
  expect(byId.get('A1')?.saved).toBe(true);
  expect(byId.get('A2')?.status).toBe('running'); // A2 是当前尝试，未结束就是进行中
});

test('导演审计记录里存工具快照，概览能按轮次重建模型、温度、工具清单', () => {
  const storage = memoryStorage();
  auditDirectorTurn({
    turnId: 'T1', raw: '', blocks: [],
    audit: { systemPrompt: 'sys', contractVersion: '2.2.0', model: 'glm-5.3-flash', temperature: null, tools: ['ev_query', 'tj_upsert_entry'] },
  }, storage);
  const overview = readDirectorAuditOverview(storage);
  expect(overview.entries.length).toBe(1);
  expect(overview.entries[0].model).toBe('glm-5.3-flash');
  expect(overview.entries[0].temperature).toBeNull();
  expect(overview.entries[0].tools).toEqual(['ev_query', 'tj_upsert_entry']);
  // 折叠同一批信封事件也能重建最后生效的信封
  expect(foldRequestHeader([
    { seq: 0, time: 1, type: 'request/header', data: { reason: 'initial', header: { config: { model: 'glm-5.3-flash', temperature: null }, tools: ['ev_query'] } } },
    { seq: 1, time: 2, type: 'request/header', data: { reason: 'series', header: { config: { model: 'glm-5.3-flash', temperature: null }, tools: ['ev_query', 'tj_upsert_entry'] } } },
  ])).toEqual({ config: { model: 'glm-5.3-flash', temperature: null }, tools: ['ev_query', 'tj_upsert_entry'] });
});

/* —— 引擎级：mock fetch SSE，直接驱动 Engine —— */
const encoder = new TextEncoder();
(globalThis as unknown as Record<string, unknown>).fetch = async () => {
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const payload = frame({ delta: { content: '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路 :: 往灯城去 :: steady\n[选] 回头看看 :: 确认没人跟踪 :: steady' }, index: 0 })
    + frame({ delta: {}, finish_reason: 'stop' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } }), text: async () => '' };
};
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

test('引擎级：审计里工具快照与本圈注册表快照一致；落盘的内核事件类型与顺序不变', async () => {
  const st = newGameState();
  let capturedAudit: { model?: string; temperature?: number | null; tools?: readonly string[] } | undefined;
  let attemptId = '';
  const engine = new Engine({
    onAttempt(a) { attemptId = a.attemptId; },
    onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError() {}, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved, _attempt, audit) {
      capturedAudit = audit;
      if (complete) noteSaved?.();
    },
    onPlanChange() {},
  }, { budgetConfig: { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 } });
  engine.getWorlds = () => [];
  await engine.send(st, '创角第一轮', { slotId: 'kernel-sessionlog', logicalId: Symbol() });
  expect(capturedAudit).toBeDefined();
  expect(capturedAudit!.model).toBe('m');
  expect(capturedAudit!.temperature).toBeNull(); // 工具轮请求本身不带温度
  const expectedTools = [...getTurnTools(new Set(READ_TOOL_NAMES), 'xianxia', 'character').names].sort(); // v1.3.130：读工具首轮即预加载
  expect([...(capturedAudit!.tools ?? [])].sort()).toEqual(expectedTools);
  // 落盘的内核事件：仍是旧的 8 种类型，顺序是尝试起止配对；没有 request/header 漏进诊断日志
  const stored = await kernelEventStore.read('kernel-sessionlog', attemptId);
  expect(stored.length).toBeGreaterThan(0);
  expect(stored[0].type).toBe('attempt-start');
  expect(stored[stored.length - 1].type).toBe('attempt-end');
  const types = stored.map(e => e.type);
  expect(types).toContain('step-start');
  expect(types).toContain('step-end');
  expect(types).toContain('save');
  expect(new Set(types).size).toBeLessThanOrEqual(8);
  for (const e of stored) {
    expect(['attempt-start', 'attempt-end', 'step-start', 'step-end', 'tool-result', 'budget-stop', 'plan-change', 'save']).toContain(e.type);
  }
  expect(stored.filter(e => e.type === 'attempt-end')[0].data).toMatchObject({ reason: 'completed', saved: true });
});
