import { expect, test } from 'bun:test';
import {
  DEFAULT_WINDOW_FALLBACK_PROMPT,
  DEFAULT_WINDOW_REMINDER_TEMPLATE,
  DEFAULT_WINDOW_THRESHOLD_CHARS,
  WindowRemainingGate,
  shouldAllowWindowFallback,
  type WindowRemainingConfig,
} from '../src/wanshi/core/kernel/budget';

const LIMIT = 50_000;

test('剩余低于等于阈值时出提醒，等于阈值也触发，文本带剩余数字', () => {
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  const used = LIMIT - DEFAULT_WINDOW_THRESHOLD_CHARS;
  const atLine = gate.pendingReminder(used);
  expect(atLine).not.toBeNull();
  expect(atLine!.remainingChars).toBe(DEFAULT_WINDOW_THRESHOLD_CHARS);
  expect(atLine!.text).toContain(String(DEFAULT_WINDOW_THRESHOLD_CHARS));
  expect(atLine!.text).toBe(DEFAULT_WINDOW_REMINDER_TEMPLATE.replaceAll('{n_remaining}', String(DEFAULT_WINDOW_THRESHOLD_CHARS)));
  expect(gate.snapshot(used).reminderDelivered).toBe(false);

  const below = new WindowRemainingGate({ limitChars: LIMIT });
  const low = below.pendingReminder(LIMIT - 100);
  expect(low).not.toBeNull();
  expect(low!.remainingChars).toBe(100);
  expect(low!.text).toContain('100');
});

test('每窗只提醒一次：交付后第二次 pending 返回 null', () => {
  const gate = new WindowRemainingGate({ limitChars: LIMIT, thresholdChars: 6000 });
  const first = gate.pendingReminder(LIMIT - 1000);
  expect(first).not.toBeNull();
  // 没进请求之前不算交付，再问还是同一条。
  expect(gate.pendingReminder(LIMIT - 1000)?.text).toBe(first!.text);
  gate.markReminderDelivered();
  expect(gate.pendingReminder(LIMIT - 1000)).toBeNull();
  expect(gate.snapshot().reminderDelivered).toBe(true);
});

test('剩余充足时不出提醒', () => {
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  expect(gate.pendingReminder(0)).toBeNull();
  expect(gate.pendingReminder(LIMIT - DEFAULT_WINDOW_THRESHOLD_CHARS - 1)).toBeNull();
  expect(gate.snapshot(0)).toEqual({
    usedChars: 0, remainingChars: LIMIT, limitChars: LIMIT,
    reminderDelivered: false, fallbackDelivered: false,
  });
});

test('剩余正好为 0 且允许时出收束提示；提醒同时在', () => {
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  const fallback = gate.pendingFallback(LIMIT, true);
  expect(fallback).not.toBeNull();
  expect(fallback!.remainingChars).toBe(0);
  expect(fallback!.text).toBe(DEFAULT_WINDOW_FALLBACK_PROMPT);
  const reminder = gate.pendingReminder(LIMIT);
  expect(reminder).not.toBeNull();
  expect(reminder!.text).toContain('0');
  // 超过上限也按 0 算。
  expect(gate.pendingFallback(LIMIT + 500, true)?.text).toBe(DEFAULT_WINDOW_FALLBACK_PROMPT);
  gate.markFallbackDelivered();
  expect(gate.pendingFallback(LIMIT, true)).toBeNull();
  expect(gate.snapshot(LIMIT).fallbackDelivered).toBe(true);
});

test('剩余为 0 但不允许换窗时不出收束提示', () => {
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  expect(gate.pendingFallback(LIMIT, false)).toBeNull();
  expect(gate.snapshot(LIMIT).fallbackDelivered).toBe(false);
  // 还没到 0 也不出，即使允许。
  expect(gate.pendingFallback(LIMIT - 1, true)).toBeNull();
});

test('压缩换窗复位后可以再提醒、再给收束提示', () => {
  const gate = new WindowRemainingGate({ limitChars: LIMIT, thresholdChars: 2000 });
  expect(gate.pendingReminder(LIMIT - 100)).not.toBeNull();
  gate.markReminderDelivered();
  expect(gate.pendingFallback(LIMIT, true)).not.toBeNull();
  gate.markFallbackDelivered();
  expect(gate.pendingReminder(LIMIT - 100)).toBeNull();
  expect(gate.pendingFallback(LIMIT, true)).toBeNull();
  gate.resetWindow();
  expect(gate.snapshot().reminderDelivered).toBe(false);
  expect(gate.snapshot().fallbackDelivered).toBe(false);
  const again = gate.pendingReminder(LIMIT - 50);
  expect(again).not.toBeNull();
  expect(again!.text).toContain('50');
  expect(gate.pendingFallback(LIMIT, true)?.text).toBe(DEFAULT_WINDOW_FALLBACK_PROMPT);
});

test('非法配置抛错：阈值 ≤0、模板空、模板超长、上限非正', () => {
  const ok: WindowRemainingConfig = { limitChars: LIMIT };
  expect(() => new WindowRemainingGate(ok)).not.toThrow();
  expect(() => new WindowRemainingGate({ limitChars: 0 })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: -1 })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, thresholdChars: 0 })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, thresholdChars: -5 })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, reminderTemplate: '   ' })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, reminderTemplate: '' })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, reminderTemplate: '字'.repeat(2001) })).toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, fallbackPrompt: '收'.repeat(2001) })).toThrow();
  // 2000 字中文超过 2000 字节（UTF-8 一字三字节），正好卡在字节上限上。
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, reminderTemplate: 'a'.repeat(2000) })).not.toThrow();
  expect(() => new WindowRemainingGate({ limitChars: LIMIT, reminderTemplate: 'a'.repeat(2001) })).toThrow();
});

test('v1.3.90 剩 0 且本圈实际不换窗时收束提示能发出：已压过一次、无待接后台结果', () => {
  // 旧口径 !windowWillRoll 在剩 0 时恒为 false（剩 0 即已用 ≥ 上限、恒满足换窗条件），
  // 收束提示永远发不出去；新口径看本圈实际会不会换窗。
  expect(shouldAllowWindowFallback(true, false)).toBe(true);
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  const fallback = gate.pendingFallback(LIMIT, shouldAllowWindowFallback(true, false));
  expect(fallback).not.toBeNull();
  expect(fallback!.remainingChars).toBe(0);
  expect(fallback!.text).toBe(DEFAULT_WINDOW_FALLBACK_PROMPT);
  // 超过上限也按 0 算，同样能发。
  const over = new WindowRemainingGate({ limitChars: LIMIT });
  expect(over.pendingFallback(LIMIT + 500, shouldAllowWindowFallback(true, false))?.text)
    .toBe(DEFAULT_WINDOW_FALLBACK_PROMPT);
});

test('v1.3.90 首次剩 0、还没压过时不出收束提示：本圈可能同步压换窗或刚起后台压缩', () => {
  expect(shouldAllowWindowFallback(false, false)).toBe(false);
  expect(shouldAllowWindowFallback(false, true)).toBe(false);
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  expect(gate.pendingFallback(LIMIT, shouldAllowWindowFallback(false, false))).toBeNull();
  expect(gate.snapshot(LIMIT).fallbackDelivered).toBe(false);
});

test('v1.3.90 后台压缩交互：有待接的后台结果时不出，接上后恢复可发', () => {
  // 已压过一次，但后台压好的结果等着本圈接上——本圈要换窗，不给收束提示。
  expect(shouldAllowWindowFallback(true, true)).toBe(false);
  const gate = new WindowRemainingGate({ limitChars: LIMIT });
  expect(gate.pendingFallback(LIMIT, shouldAllowWindowFallback(true, true))).toBeNull();
  // 结果接上后（无待接），本圈不再换窗，收束提示能发；交付后本窗不再重复给。
  expect(gate.pendingFallback(LIMIT, shouldAllowWindowFallback(true, false))).not.toBeNull();
  gate.markFallbackDelivered();
  expect(gate.pendingFallback(LIMIT, shouldAllowWindowFallback(true, false))).toBeNull();
  // 换窗复位后可再给（与“每尝试最多压一次”不冲突：复位只清交付标记，不清已压次数）。
  gate.resetWindow();
  expect(gate.pendingFallback(LIMIT, shouldAllowWindowFallback(true, false))).not.toBeNull();
});
