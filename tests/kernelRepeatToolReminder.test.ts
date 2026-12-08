// v1.3.93 第 6 项：重复调用提醒 [3,5,8] 逐级升级（DSH guard/repeat-tool-reminder 的移植）。
// 验收：3 次温和提醒、5/8 次详细提醒（带工具名、次数、参数）、非阈值次数不提醒、
// 不同参数/不同工具不累计、键顺序不同算同一次调用、只提醒不否决（否决过的调用也计，
// 提醒不改回执、不拦调用）、用户插话/新尝试重置、阈值校验 fail-loud。
import { expect, test } from 'bun:test';
import { RepeatToolReminder, REPEAT_TOOL_REMINDER_THRESHOLDS, canonicalizeToolArgs, validateRepeatThresholds, REPEAT_TOOL_GENTLE_REMINDER } from '../src/wanshi/core/kernel/repeatToolReminder';
import { createGameToolPipeline } from '../src/wanshi/core/tools';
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
saveApiProfile({ name: '测试接口', url: 'https://api.test', key: 'k', model: 'm' });

const ARGS = { section: '导演合同参考手册' };

test('阈值默认 [3,5,8]：1/2 次不提醒，第 3 次温和提醒，4 次不提醒', () => {
  const reminder = new RepeatToolReminder();
  expect(REPEAT_TOOL_REMINDER_THRESHOLDS).toEqual([3, 5, 8]);
  expect(reminder.observe('read_components', ARGS)).toBeNull();
  expect(reminder.observe('read_components', ARGS)).toBeNull();
  expect(reminder.observe('read_components', ARGS)).toBe(REPEAT_TOOL_GENTLE_REMINDER);
  expect(reminder.observe('read_components', ARGS)).toBeNull();
  expect(reminder.count).toBe(4);
});

test('第 5 次与第 8 次是详细提醒：带工具名、连续次数与参数；6/7 次不提醒', () => {
  const reminder = new RepeatToolReminder();
  let text: string | null = null;
  for (let i = 1; i <= 8; i++) text = reminder.observe('ev_query', { keyword: '盐' });
  expect(text).not.toBeNull();
  expect(text!).toContain('ev_query');
  expect(text!).toContain('8');
  expect(text!).toContain('盐');
  expect(text!).toContain('不要再用完全相同的参数调用此工具');
  const fifth = new RepeatToolReminder();
  let fifthText: string | null = null;
  for (let i = 1; i <= 5; i++) fifthText = fifth.observe('ev_query', { keyword: '盐' });
  expect(fifthText).not.toBeNull();
  expect(fifthText!).toContain('连续次数：5');
  expect(fifthText).not.toBe(REPEAT_TOOL_GENTLE_REMINDER);
});

test('不同参数不累计：换参数链重置为 1；不同工具也不累计', () => {
  const reminder = new RepeatToolReminder();
  reminder.observe('ev_query', { keyword: '盐' });
  reminder.observe('ev_query', { keyword: '盐' });
  expect(reminder.observe('ev_query', { keyword: '铁' })).toBeNull();
  expect(reminder.count).toBe(1);
  reminder.observe('ev_query', { keyword: '铁' });
  expect(reminder.observe('read_components', ARGS)).toBeNull();
  expect(reminder.count).toBe(1);
});

test('键顺序不同算同一次调用：规范串深层键排序', () => {
  expect(canonicalizeToolArgs({ b: 2, a: 1 })).toBe(canonicalizeToolArgs({ a: 1, b: 2 }));
  expect(canonicalizeToolArgs({ nested: { z: 1, y: 2 } })).toBe(canonicalizeToolArgs({ nested: { y: 2, z: 1 } }));
  const reminder = new RepeatToolReminder();
  reminder.observe('ev_query', { a: 1, b: 2 });
  reminder.observe('ev_query', { b: 2, a: 1 });
  expect(reminder.count).toBe(2);
  expect(reminder.observe('ev_query', { a: 1, b: 2 })).toBe(REPEAT_TOOL_GENTLE_REMINDER);
});

test('reset：用户插话/新尝试后链清掉，重新从 1 计', () => {
  const reminder = new RepeatToolReminder();
  reminder.observe('ev_query', { keyword: '盐' });
  reminder.observe('ev_query', { keyword: '盐' });
  reminder.reset();
  expect(reminder.count).toBe(0);
  expect(reminder.observe('ev_query', { keyword: '盐' })).toBeNull();
  expect(reminder.count).toBe(1);
});

test('阈值校验 fail-loud：空表、非整数、< 2、重复值都抛错', () => {
  expect(() => validateRepeatThresholds([])).toThrow();
  expect(() => validateRepeatThresholds([2.5])).toThrow();
  expect(() => validateRepeatThresholds([1])).toThrow();
  expect(() => validateRepeatThresholds([3, 3])).toThrow();
  expect(() => new RepeatToolReminder({ thresholds: [] })).toThrow();
  expect(() => new RepeatToolReminder({ argumentsPreviewChars: 0 })).toThrow();
  // 自定义阈值照样升序用：首阈值温和，后阈值详细
  const custom = new RepeatToolReminder({ thresholds: [2, 4] });
  expect(custom.observe('ev_query', {})).toBeNull();
  expect(custom.observe('ev_query', {})).toBe(REPEAT_TOOL_GENTLE_REMINDER);
});

test('exclude 对链透明：被排除的调用既不计也不重置；include 只跟踪列出的工具', () => {
  const excluded = new RepeatToolReminder({ exclude: ['ev_query'] });
  excluded.observe('ev_query', {});
  excluded.observe('ev_query', {});
  expect(excluded.count).toBe(0);
  const included = new RepeatToolReminder({ include: ['read_*'] });
  included.observe('ev_query', {});
  expect(included.count).toBe(0);
  included.observe('read_components', ARGS);
  expect(included.count).toBe(1);
});

test('管线集成：同一调用连调 3 次，第 3 次结果带提醒；只提醒不否决，回执不变', () => {
  const pipeline = createGameToolPipeline();
  const st = newGameState();
  const first = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(first.denied).toBeUndefined();
  expect(first.reminder).toBeUndefined();
  const second = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(second.reminder).toBeUndefined();
  const third = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(third.denied).toBeUndefined();
  expect(third.reminder).toBe(REPEAT_TOOL_GENTLE_REMINDER);
  expect(third.receipt).toBe(first.receipt);
  // 同一管线 reset 后重新从 1 计
  pipeline.resetRepeatReminder();
  expect(pipeline.run({ state: st, name: 'ev_query', args: {} }).reminder).toBeUndefined();
});

test('管线集成：否决过的调用也计入链（hammer 被否决的调用同样提醒），提醒不翻否决', () => {
  const pipeline = createGameToolPipeline();
  pipeline.bus.onPreToolUse(call => (call.name === 'ev_query' ? { kind: 'deny', reason: '测试否决' } : undefined));
  const st = newGameState();
  pipeline.run({ state: st, name: 'ev_query', args: {} });
  pipeline.run({ state: st, name: 'ev_query', args: {} });
  const third = pipeline.run({ state: st, name: 'ev_query', args: {} });
  expect(third.denied).toBeDefined();
  expect(third.reminder).toBe(REPEAT_TOOL_GENTLE_REMINDER);
});
