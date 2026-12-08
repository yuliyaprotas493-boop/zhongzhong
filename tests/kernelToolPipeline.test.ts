// 批 B（v1.3.58）：Hook 层 + 执行管线。
// 验收：守卫打回（单调否决，后面的监听器翻不回来）；输出契约失败；
// 超大回执截断（预览 + 指针进预算，工具实际返回值不变）；
// PreToolUse / PostToolUse / Stop 各一个用例；execTool 包装的回调语义不变。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { execTool, guardTool, runToolBody, createGameToolPipeline, TOOL_DEFINITIONS, type ToolGuardDenial } from '../src/wanshi/core/tools';
import { createHookBus, type HookBus } from '../src/wanshi/core/kernel/hooks';
import { createToolPipeline, TOOL_RECEIPT_TRUNCATE_AT, TOOL_RECEIPT_PREVIEW_CHARS, type ToolPipeline } from '../src/wanshi/core/kernel/toolPipeline';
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

/** 真守卫 + 真处理函数的管线（走 tools.ts 的接线）。 */
function gamePipeline(bus?: HookBus): { pipeline: ToolPipeline; bus: HookBus } {
  const b = bus ?? createHookBus();
  return { pipeline: createGameToolPipeline(b), bus: b };
}

/** 桩守卫 + 桩处理函数的管线（只验 Hook 行为，不碰真实工具）。 */
function stubPipeline(opts?: {
  dispatch?: (input: { state: GameState; name: string; args: unknown }) => { receipt: string; invalidOutput: boolean };
  guard?: (name: string) => ToolGuardDenial | undefined;
  bus?: HookBus;
}): { pipeline: ToolPipeline; bus: HookBus; dispatchCalls: { name: string }[] } {
  const bus = opts?.bus ?? createHookBus();
  const dispatchCalls: { name: string }[] = [];
  const pipeline = createToolPipeline({
    bus,
    guard: (name, args) => opts?.guard?.(name),
    dispatch: (input) => {
      dispatchCalls.push({ name: input.name });
      return opts?.dispatch?.(input) ?? { receipt: 'stub-ok', invalidOutput: false };
    },
  });
  return { pipeline, bus, dispatchCalls };
}

const PROSE = '山风吹过，沈衡握紧了盐册。';

test('PreToolUse：第一个否决即定局，处理函数不执行，后面的 allow 翻不回来', () => {
  const { pipeline, dispatchCalls } = stubPipeline();
  let secondListenerCalled = 0;
  pipeline.bus.onPreToolUse(call => {
    if (call.name === 'ev_query') return { kind: 'deny', reason: '测试否决' };
    return undefined;
  });
  pipeline.bus.onPreToolUse(() => {
    secondListenerCalled++;
    return { kind: 'allow' };
  });
  const st = newGameState();
  const out = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(out.denied).toMatchObject({ name: 'ev_query', code: 'INVALID_ARGS', reason: '测试否决' });
  expect(out.receipt).toContain('测试否决');
  expect(out.invalidOutput).toBe(false);
  expect(dispatchCalls).toEqual([]);
  expect(secondListenerCalled).toBe(0);
});

test('守卫打回是单调否决：PreToolUse 放行 + PostToolUse 接受都翻不回来', () => {
  const bus = createHookBus();
  const { pipeline } = gamePipeline(bus);
  let preCalled = 0;
  let postCalled = 0;
  bus.onPreToolUse(() => { preCalled++; return { kind: 'allow' }; });
  bus.onPostToolUse(() => { postCalled++; return { kind: 'accept' }; });
  const st = newGameState();
  const out = pipeline.run({ state: st, name: 'tj_upsert_entry', args: { name: '待定', kind: '法宝', grade: '凡品', desc: '构成：铁；来历：山里；短板：怕水' } });
  expect(preCalled).toBe(1);
  expect(postCalled).toBe(1);
  expect(out.denied).toMatchObject({ name: 'tj_upsert_entry', code: 'INVALID_ARGS' });
  expect(out.receipt).toContain('待定');
  expect(st.tujian?.entries['待定']).toBeUndefined();
});

test('输出契约失败：回执不合约，未写入状态，invalidOutput 置位', () => {
  const definition = TOOL_DEFINITIONS.find(d => d.name === 'tj_upsert_entry')!;
  const schema = definition.output_schema!;
  definition.output_schema = { ...schema, pattern: '^不匹配的回执$' };
  try {
    const { pipeline } = gamePipeline();
    const st = newGameState();
    const out = pipeline.run({ state: st, name: 'tj_upsert_entry', args: { name: '青霜剑', kind: '法宝', grade: '凡品', desc: '构成：沉铁剑身嵌有青色灵石；来历：北山铸剑师在春日打制；短板：潮湿天气无法凝聚剑气' } });
    expect(out.receipt).toBe('工具执行失败：返回值不符合输出契约，未写入状态。');
    expect(out.invalidOutput).toBe(true);
    expect(out.denied).toBeUndefined();
    expect(st.tujian?.entries['青霜剑']).toBeUndefined();
  } finally {
    definition.output_schema = schema;
  }
});

test('execTool 包装：onDenial / onInvalidOutput 回调语义与原来一致', () => {
  const st = newGameState();
  const denials: ToolGuardDenial[] = [];
  let invalidOutputs = 0;
  const reply = execTool(st, 'tj_upsert_entry', { name: '待定', kind: '法宝', grade: '凡品', desc: '构成：铁；来历：山里；短板：怕水' }, undefined, d => denials.push(d), () => { invalidOutputs++; });
  expect(reply).toContain('待定');
  expect(denials).toHaveLength(1);
  expect(denials[0]).toMatchObject({ name: 'tj_upsert_entry', code: 'INVALID_ARGS' });
  expect(invalidOutputs).toBe(0);
  // 题材不提供时调 onInvalidOutput，不调 onDenial。
  const st2 = newGameState();
  st2.genre = 'wuxia';
  const denials2: ToolGuardDenial[] = [];
  let invalidOutputs2 = 0;
  const reply2 = execTool(st2, 'read_story', { section: '主持总则' }, undefined, d => denials2.push(d), () => { invalidOutputs2++; });
  expect(reply2).toBe('本局题材不提供此工具。');
  expect(denials2).toEqual([]);
  expect(invalidOutputs2).toBe(1);
});

test('超大回执截断：预览 + 指针进预算，处理函数实际返回值不变', () => {
  const full = 'x'.repeat(40000);
  let dispatchedValue = '';
  const { pipeline } = stubPipeline({
    dispatch: () => { dispatchedValue = full; return { receipt: full, invalidOutput: false }; },
  });
  const st = newGameState();
  const out = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(out.truncated).toBe(true);
  expect(out.receipt.startsWith('x'.repeat(TOOL_RECEIPT_PREVIEW_CHARS))).toBe(true);
  expect(out.receipt).toContain('共 40000 字');
  expect(out.receipt.length).toBeLessThan(full.length);
  expect(out.denied).toBeUndefined();
  expect(out.invalidOutput).toBe(false);
  // 处理函数实际返回的值没变（只截了给模型的文本）。
  expect(dispatchedValue).toBe(full);
  expect(dispatchedValue.length).toBe(40000);
});

test('截断边界：正好 35000 字不截，35001 字截', () => {
  const { pipeline } = stubPipeline({
    dispatch: (input) => ({ receipt: 'y'.repeat(input.name === 'ev_query' ? 35000 : 35001), invalidOutput: false }),
  });
  const st = newGameState();
  const at = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(at.truncated).toBe(false);
  expect(at.receipt.length).toBe(TOOL_RECEIPT_TRUNCATE_AT);
  const over = pipeline.run({ state: st, name: 'ev_record', args: { kind: 'promise', summary: 'z' } });
  // ev_record 是写工具，桩 dispatch 按名字返回 35001 字回执（不走真实处理函数）。
  expect(over.truncated).toBe(true);
  expect(over.receipt).toContain('共 35001 字');
});

test('合法长回执不截断：导演合同参考手册短版约 4 千字，整段进预算', () => {
  const { pipeline } = gamePipeline();
  const st = newGameState();
  const out = pipeline.run({ state: st, name: 'read_components', args: { section: '导演合同参考手册' } });
  expect(out.truncated).toBe(false);
  expect(out.receipt.length).toBeGreaterThan(3000);
  // 章节名是书里的索引键，正文内容以手册短版标题开头，且末尾带“当轮有效”后缀（整段都在）。
  expect(out.receipt).toContain('## 一、优先级与工作方式');
  expect(out.receipt).toContain('当轮有效');
  expect(out.denied).toBeUndefined();
});

test('PostToolUse：accept 替换内容 / block 拦下', () => {
  const acceptBus = createHookBus();
  const { pipeline: acceptPipeline } = stubPipeline({ bus: acceptBus });
  acceptBus.onPostToolUse(() => ({ kind: 'accept', content: '替换后的回执' }));
  const st = newGameState();
  const accepted = acceptPipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(accepted.receipt).toBe('替换后的回执');
  expect(accepted.blocked).toBe(false);
  expect(accepted.truncated).toBe(false);
  expect(accepted.denied).toBeUndefined();

  const blockBus = createHookBus();
  const { pipeline: blockPipeline } = stubPipeline({ bus: blockBus });
  blockBus.onPostToolUse(() => ({ kind: 'block', feedback: '不许这样' }));
  const blocked = blockPipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(blocked.receipt).toBe('不许这样');
  expect(blocked.blocked).toBe(true);
  expect(blocked.denied).toBeUndefined();
});

test('ask 无审批服务时降级为 deny（APPROVAL_UNAVAILABLE），处理函数不执行', () => {
  const { pipeline, dispatchCalls } = stubPipeline();
  pipeline.bus.onPreToolUse(() => ({ kind: 'ask', reason: '要审批' }));
  const st = newGameState();
  const out = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(out.denied).toMatchObject({ name: 'ev_query', code: 'APPROVAL_UNAVAILABLE' });
  expect(out.receipt).toContain('没有可用的审批通道');
  expect(dispatchCalls).toEqual([]);
});

test('监听器抛错被 containment 吃掉，不炸整轮', () => {
  const { pipeline, dispatchCalls } = stubPipeline();
  pipeline.bus.onPreToolUse(() => { throw new Error('监听器坏了'); });
  pipeline.bus.onPostToolUse(() => { throw new Error('监听器坏了'); });
  const st = newGameState();
  const out = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(out.receipt).toBe('stub-ok');
  expect(out.denied).toBeUndefined();
  expect(dispatchCalls).toHaveLength(1);
});

test('Stop：总线级发一次，监听器收到一次', () => {
  const bus = createHookBus();
  const seen: { reason: string; saved: boolean }[] = [];
  const off = bus.onStop(info => seen.push(info));
  bus.emitStop({ reason: 'completed', saved: true });
  expect(seen).toEqual([{ reason: 'completed', saved: true }]);
  off();
  bus.emitStop({ reason: 'completed', saved: true });
  expect(seen).toHaveLength(1);
});

test('Stop：引擎跑完一轮正文，attempt 结束时发一次 Stop', async () => {
  const encoder = new TextEncoder();
  const frame = (choice: object) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`;
  const streamOf = (payload: string) => new ReadableStream<Uint8Array>({ start(c) { c.enqueue(encoder.encode(payload)); c.close(); } });
  const sseText = (text: string) => {
    const payload = frame({ delta: { content: text }, index: 0 })
      + frame({ delta: {}, finish_reason: 'stop' })
      + 'data: [DONE]\n\n';
    return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
  };
  const prevFetch = globalThis.fetch;
  (globalThis as unknown as Record<string, unknown>).fetch = async () => sseText(PROSE);
  try {
    const st = newGameState();
    st.phase = 'character';
    const stops: { reason: string; saved: boolean }[] = [];
    let doneCalls = 0;
    const engine = new Engine({
      onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
      onError() {}, onNotice() {},
      onDone(_raw, complete, _idx, noteSaved) { doneCalls++; if (complete) noteSaved?.(); },
      onPlanChange() {},
    });
    engine.getWorlds = () => [];
    engine.kernelHookBus.onStop(info => stops.push(info));
    await engine.send(st, '继续', { slotId: 'kernel-pipeline-stop', logicalId: Symbol() });
    expect(doneCalls).toBe(1);
    expect(st.messages.some(m => m.role === 'assistant' && m.content === PROSE)).toBe(true);
    expect(stops).toHaveLength(1);
    expect(stops[0]?.reason).toBe('completed');
  } finally {
    (globalThis as unknown as Record<string, unknown>).fetch = prevFetch;
  }
});

test('守卫与处理函数可直接复用：guardTool / runToolBody 导出可用', () => {
  const st = newGameState();
  expect(guardTool('ev_close', {}, null, 'xianxia')).toMatchObject({ code: 'INVALID_ARGS' });
  expect(guardTool('ev_query', {}, null, 'xianxia')).toBeUndefined();
  const out = runToolBody(st, 'ev_query', {});
  expect(typeof out.receipt).toBe('string');
  expect(out.invalidOutput).toBe(false);
});
