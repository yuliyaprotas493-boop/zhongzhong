// v1.3.76 打算工具：模型自己列打算、自己打勾（DSH todo_write 的形状：整表替换）。
// 验收：注册表校验（空内容/重复内容/坏状态/超 5 项/非数组打回、整表替换成功、回执合 pattern）；
// 提示词 tier（有打算时进、无时无）；引擎 mock 两轮（第 1 轮列打算、第 2 轮请求里看到上一轮
// 打算并更新其中一项状态、存档 st.modelPlan 反映更新、正文保存）；onPlanChange 快照带 modelPlan。
import { expect, test } from 'bun:test';
import { Engine } from '../src/wanshi/core/engine';
import { execTool } from '../src/wanshi/core/tools';
import { requestContext } from '../src/wanshi/core/prompt';
import { toolRegistry } from '../src/wanshi/core/kernel/toolRegistry';
import { modelPlanToPublic, type PlanSnapshot } from '../src/wanshi/core/kernel/plan';
import { saveApiProfile } from '../src/wanshi/core/storage';
import { newGameState, type GameState } from '../src/wanshi/types';

const mem = new Map<string, string>();
const ls = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};
(globalThis as unknown as Record<string, unknown>).localStorage = ls;
(globalThis as unknown as Record<string, unknown>).window = { localStorage: ls };
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

const encoder = new TextEncoder();
let responder: (index: number) => unknown = () => sseText('正文');
let fetchCalls = 0;
const requestBodies: string[] = [];
(globalThis as unknown as Record<string, unknown>).fetch = async (_url: unknown, init?: { body?: unknown }) => {
  fetchCalls++;
  if (typeof init?.body === 'string') requestBodies.push(init.body);
  return responder(fetchCalls - 1);
};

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
function sseToolCalls(calls: { name: string; args: Record<string, unknown> }[]): unknown {
  const tcs = calls.map((c, i) => ({ index: i, id: 'c' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
  const payload = frame({ delta: { tool_calls: tcs }, index: 0 })
    + frame({ delta: {}, finish_reason: 'tool_calls' })
    + 'data: [DONE]\n\n';
  return { ok: true, status: 200, body: streamOf(payload), text: async () => '' };
}

function parsed(body: string): { tools?: { function?: { name?: string } }[]; messages?: { role?: string; content?: string }[] } {
  return JSON.parse(body);
}
function systemText(body: string): string {
  return parsed(body).messages?.[0]?.content ?? '';
}

const PROSE = '山风吹过，沈衡握紧了盐册。\n[选] 继续赶路:: 往灯城去:: steady\n[选] 回头看看:: 确认没人跟踪:: steady';
const LOOSE = { maxToolCallsPerStep: 10, maxNoProgressSteps: 3 };

function engine() {
  const errors: string[] = [];
  const done = { calls: 0 };
  const snapshots: PlanSnapshot[] = [];
  const eng = new Engine({
    onAttempt() {}, onDelta() {}, onThinkToken() {}, onStatus() {}, onPhase() {}, onThinking() {}, onClearThinking() {},
    onError(t) { errors.push(t); }, onNotice() {},
    onDone(_raw, complete, _idx, noteSaved) { done.calls++; if (complete) noteSaved?.(); },
    onPlanChange(s) { snapshots.push(s); },
  }, { budgetConfig: LOOSE });
  eng.getWorlds = () => [];
  return { eng, errors, done, snapshots };
}

test('注册表：plan_update 整表替换成功，校验打回且不写状态', () => {
  expect(toolRegistry.view('wuxia').has('plan_update')).toBe(true);
  const st: GameState = newGameState();
  const ok = execTool(st, 'plan_update', { items: [
    { content: '摸清灯城的规矩', status: '待办' },
    { content: '跟上沈衡', status: '进行中' },
  ] });
  expect(ok).toBe('已更新打算：2 项（待办 1 项，进行中 1 项，已完成 0 项）。');
  expect(st.modelPlan).toEqual([
    { content: '摸清灯城的规矩', status: '待办' },
    { content: '跟上沈衡', status: '进行中' },
  ]);
  // 整表替换：再调一次，旧表被整张换掉。
  const ok2 = execTool(st, 'plan_update', { items: [{ content: '摸清灯城的规矩', status: '已完成' }] });
  expect(ok2).toContain('已更新打算：1 项');
  expect(st.modelPlan).toEqual([{ content: '摸清灯城的规矩', status: '已完成' }]);
  // 空数组清掉打算。
  expect(execTool(st, 'plan_update', { items: [] })).toContain('已更新打算：0 项');
  expect(st.modelPlan).toEqual([]);
  // 校验打回：打回不写状态。
  expect(execTool(st, 'plan_update', { items: '不是数组' })).toContain('须是数组');
  expect(execTool(st, 'plan_update', { items: [{ content: '  ', status: '待办' }] })).toContain('不能为空');
  expect(execTool(st, 'plan_update', { items: [
    { content: '同一句', status: '待办' },
    { content: '同一句', status: '进行中' },
  ] })).toContain('不能重复');
  expect(execTool(st, 'plan_update', { items: [{ content: '一句', status: '想做' }] })).toContain('只能是');
  expect(execTool(st, 'plan_update', { items: [
    { content: '一', status: '待办' }, { content: '二', status: '待办' }, { content: '三', status: '待办' },
    { content: '四', status: '待办' }, { content: '五', status: '待办' }, { content: '六', status: '待办' },
  ] })).toContain('最多 5 项');
  expect(st.modelPlan).toEqual([]);
});

test('提示词：有打算时进 tier、无时无', () => {
  const st: GameState = newGameState();
  st.phase = 'life';
  const ctx0 = requestContext(st, false, 'A', '继续', '', [], undefined, new Set(['tool_search']));
  expect(ctx0.tiers.find(t => t.key === 'modelPlan')?.lines).toEqual([]);
  st.modelPlan = [
    { content: '摸清灯城的规矩', status: '待办' },
    { content: '跟上沈衡', status: '进行中' },
  ];
  const ctx1 = requestContext(st, false, 'A', '继续', '', [], undefined, new Set(['tool_search']));
  const tier = ctx1.tiers.find(t => t.key === 'modelPlan');
  expect(tier?.heading).toContain('上一轮的打算');
  expect(tier?.lines).toEqual(['待办：摸清灯城的规矩', '进行中：跟上沈衡']);
});

test('映射：modelPlanToPublic 按序编号、状态映射三态', () => {
  expect(modelPlanToPublic([
    { content: '甲', status: '待办' },
    { content: '乙', status: '进行中' },
    { content: '丙', status: '已完成' },
  ])).toEqual([
    { id: 'model-plan-0', label: '甲', status: 'pending' },
    { id: 'model-plan-1', label: '乙', status: 'in_progress' },
    { id: 'model-plan-2', label: '丙', status: 'complete' },
  ]);
  expect(modelPlanToPublic([])).toEqual([]);
});

test('引擎：两轮——第 1 轮列打算，第 2 轮看到上一轮的打算并更新其中一项', async () => {
  const st: GameState = newGameState();
  st.phase = 'life';
  fetchCalls = 0;
  requestBodies.length = 0;
  responder = (i: number) => {
    if (i === 0) return sseToolCalls([{ name: 'plan_update', args: { items: [
      { content: '摸清灯城的规矩', status: '待办' },
      { content: '跟上沈衡', status: '进行中' },
    ] } }]);
    if (i === 2) return sseToolCalls([{ name: 'plan_update', args: { items: [
      { content: '摸清灯城的规矩', status: '已完成' },
      { content: '跟上沈衡', status: '进行中' },
    ] } }]);
    return sseText(PROSE);
  };
  const run = engine();
  await run.eng.send(st, '继续', { slotId: 'kernel-plan-1', logicalId: Symbol() });
  expect(run.errors).toEqual([]);
  expect(fetchCalls).toBe(2);
  expect(st.modelPlan).toEqual([
    { content: '摸清灯城的规矩', status: '待办' },
    { content: '跟上沈衡', status: '进行中' },
  ]);
  // 第 1 轮第 2 圈请求里已能看到刚列的打算（同轮下一圈请求也带 tier）。
  expect(systemText(requestBodies[1]!)).toContain('待办：摸清灯城的规矩');
  // 快照里带 modelPlan。
  expect(run.snapshots.some(s => (s.modelPlan ?? []).length === 2)).toBe(true);
  // 第 2 轮：请求里看到上一轮的打算，模型更新其中一项状态。
  await run.eng.send(st, '继续', { slotId: 'kernel-plan-2', logicalId: Symbol() });
  expect(run.errors).toEqual([]);
  expect(fetchCalls).toBe(4);
  expect(systemText(requestBodies[2]!)).toContain('待办：摸清灯城的规矩');
  expect(systemText(requestBodies[2]!)).toContain('进行中：跟上沈衡');
  expect(st.modelPlan).toEqual([
    { content: '摸清灯城的规矩', status: '已完成' },
    { content: '跟上沈衡', status: '进行中' },
  ]);
  // 两轮正文都照常保存。
  expect(st.messages.filter(m => m.role === 'assistant' && m.content.includes('山风吹过')).length).toBe(2);
  expect(st.messages.at(-1)?.content).toContain('山风吹过');
}, 10000);
