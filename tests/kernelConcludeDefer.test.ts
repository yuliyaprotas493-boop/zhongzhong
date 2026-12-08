// v1.3.93 第 11 项：concludeTurn（写完即收尾）+ deferContext（结果带到下一请求）
// （DSH contracts.ts / pipeline.ts 的移植）。
// 验收：成功结果收尾（concludesTurn true）、失败结果不收尾（false）、
// defer 的消息只在结果之后追加（调用顺序，下一请求里跟在工具回执后面）、
// 失败结果上 defer 的话仍保留（DSH：additionalContexts 在失败结果上同样存在）。
import { afterAll, expect, test } from 'bun:test';
import { createToolPipeline, type ToolDispatcher } from '../src/wanshi/core/kernel/toolPipeline';
import { runToolBody } from '../src/wanshi/core/tools';
import { toolRegistry, type ToolHandlerContext } from '../src/wanshi/core/kernel/toolRegistry';
import { assembleContext, measureUnfitted } from '../src/wanshi/core/kernel/context';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

/* —— localStorage 内存 mock（须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

/* —— 探针工具（只活在本文件：注册完跑完就注销——bun 的模块缓存是跨测试文件共享的，
 * 注册会污染别的文件，kernelToolRegistry 的 xianxia view 会从 23 变成 25） —— */
afterAll(() => {
  toolRegistry.unregister('test_probe_conclude');
  toolRegistry.unregister('test_probe_conclude_fail');
});
function probeRead(_st: GameState, args: Record<string, unknown>, ctx: ToolHandlerContext): string {
  if (typeof args.defer === 'string') ctx.deferContext(args.defer);
  if (args.conclude === true) ctx.concludeTurn();
  return 'probe-ok';
}
function probeWrite(_st: GameState, args: Record<string, unknown>, ctx: ToolHandlerContext): { receipt: string } | { error: string } {
  if (typeof args.defer === 'string') ctx.deferContext(args.defer);
  if (args.conclude === true) ctx.concludeTurn();
  return { error: '探针失败' };
}
toolRegistry.register({
  name: 'test_probe_conclude',
  spec: { description: '测试探针：读工具', parameters: { type: 'object', properties: {}, required: [] } },
  exposure: 'direct',
  handler: probeRead,
  phases: ['character', 'life'],
  outputSchema: { type: 'string', minLength: 1 },
});
toolRegistry.register({
  name: 'test_probe_conclude_fail',
  spec: { description: '测试探针：写工具（总失败）', parameters: { type: 'object', properties: {}, required: [] } },
  exposure: 'direct',
  handler: probeWrite,
  phases: ['character', 'life'],
  writes: 'events',
  outputSchema: { type: 'string', minLength: 1 },
});

function stubPipeline(dispatch: ToolDispatcher) {
  return createToolPipeline({ guard: () => undefined, dispatch });
}

test('成功结果收尾：处理函数调 concludeTurn，管线结果 concludesTurn 为 true', () => {
  const pipeline = stubPipeline(input => {
    input.toolCtx.concludeTurn();
    return { receipt: 'stub-ok', invalidOutput: false };
  });
  const out = pipeline.run({ state: newGameState(), name: 'ev_query', args: {} });
  expect(out.concludesTurn).toBe(true);
  expect(out.invalidOutput).toBe(false);
  expect(out.deferredContexts).toEqual([]);
});

test('失败结果不收尾：invalidOutput 时 concludeTurn 不生效', () => {
  const pipeline = stubPipeline(input => {
    input.toolCtx.concludeTurn();
    return { receipt: 'bad', invalidOutput: true };
  });
  const out = pipeline.run({ state: newGameState(), name: 'ev_query', args: {} });
  expect(out.concludesTurn).toBe(false);
  expect(out.invalidOutput).toBe(true);
});

test('defer 的话按调用顺序带走，失败结果上也保留', () => {
  const pipeline = stubPipeline(input => {
    input.toolCtx.deferContext('第一句');
    input.toolCtx.deferContext('第二句');
    return { receipt: 'bad', invalidOutput: true };
  });
  const out = pipeline.run({ state: newGameState(), name: 'ev_query', args: {} });
  expect(out.deferredContexts).toEqual(['第一句', '第二句']);
  expect(out.concludesTurn).toBe(false);
});

test('否决的调用没有 defer/conclude：处理函数没跑，标记全是空', () => {
  const pipeline = createToolPipeline({
    guard: () => ({ code: 'INVALID_ARGS', reason: '测试否决' }),
    dispatch: input => {
      input.toolCtx.concludeTurn();
      return { receipt: 'stub-ok', invalidOutput: false };
    },
  });
  const out = pipeline.run({ state: newGameState(), name: 'ev_query', args: {} });
  expect(out.denied).toBeDefined();
  expect(out.concludesTurn).toBe(false);
  expect(out.deferredContexts).toEqual([]);
});

test('runToolBody：读工具成功时 conclude 生效、defer 带走；写工具失败时 conclude 不生效、defer 仍保留', () => {
  const st = newGameState();
  const ok = runToolBody(st, 'test_probe_conclude', { defer: '跟进：下轮先看这条', conclude: true });
  expect(ok.invalidOutput).toBe(false);
  expect(ok.receipt).toBe('probe-ok');
  expect(ok.concludesTurn).toBe(true);
  expect(ok.deferredContexts).toEqual(['跟进：下轮先看这条']);
  const failed = runToolBody(st, 'test_probe_conclude_fail', { defer: '失败也带话', conclude: true });
  expect(failed.receipt).toBe('探针失败');
  expect(failed.concludesTurn).toBe(false);
  expect(failed.deferredContexts).toEqual(['失败也带话']);
});

test('下一请求：defer 的消息跟在工具回执后面进请求，不插队；计量也含它', () => {
  const round = {
    call: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'ev_query', arguments: '{}' } }] },
    replies: [{ role: 'tool', tool_call_id: 'c1', content: '查无结果' }],
    deferred: [{ role: 'user', content: '跟进：下轮先看这条' }],
  };
  const input = {
    sections: [],
    context: { priorityCount: 0, required: {}, tiers: [] },
    base: {},
    history: [{ role: 'user', content: '继续' }],
    rounds: [round],
    limit: 50000,
  };
  const assembled = assembleContext(input);
  const messages = assembled.messages as { role: string; content?: string; tool_call_id?: string }[];
  const replyIndex = messages.findIndex(m => m.tool_call_id === 'c1');
  const deferredIndex = messages.findIndex(m => m.role === 'user' && m.content === '跟进：下轮先看这条');
  expect(replyIndex).toBeGreaterThanOrEqual(0);
  expect(deferredIndex).toBe(replyIndex + 1);
  // 没带 defer 的同一批：回执后面没有多余的 user 消息
  const plain = assembleContext({ ...input, rounds: [{ call: round.call, replies: round.replies }] });
  const plainMessages = plain.messages as { role: string; content?: string }[];
  expect(plainMessages.some(m => m.role === 'user' && m.content === '跟进：下轮先看这条')).toBe(false);
  // 计量含 defer 的字
  expect(measureUnfitted(input).chars).toBeGreaterThan(measureUnfitted({ ...input, rounds: [{ call: round.call, replies: round.replies }] }).chars);
});
