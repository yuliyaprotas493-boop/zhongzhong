// v1.3.92 第 7 项：轮前压缩 + 初始输入保全（按 Codex session/turn.rs:1775 的 run_pre_sampling_compact
// 与 preserve_initial_input_during 搬）。
// 验收：未超限不触发；超档 tier；到 80% ratio；新输入取 history 末尾的用户消息；
// 压缩失败时未落盘的新输入先记进会话日志（记在失败事件之前）；没输入或没日志时不记。
import { expect, test } from 'bun:test';
import {
  computePreTurnWindow,
  freshInputFromHistory,
  preserveFreshInput,
  PRE_TURN_INPUT_PRESERVED_EVENT,
} from '../src/wanshi/core/kernel/preTurnCompaction';
import { SessionLog } from '../src/wanshi/core/kernel/sessionLog';

const sections = [{ name: 'contract', order: 0, text: '合同甲' }];
const base = { model: 'm', stream: true };
const history = [
  { role: 'user', content: '第一轮：去山门' },
  { role: 'assistant', content: '第一轮正文。' },
  { role: 'user', content: '玩家刚发的选择' },
];

test('未超限不触发：窗口远小于档位时 trigger 为 null', () => {
  const { trigger } = computePreTurnWindow({ sections, base, history, rounds: [], limit: 100_000 });
  expect(trigger).toBeNull();
});

test('超档 tier：用量超过字数档时先压', () => {
  const { total } = computePreTurnWindow({ sections, base, history, rounds: [], limit: 100_000 });
  const over = computePreTurnWindow({ sections, base, history, rounds: [], limit: total.chars - 1 });
  expect(over.trigger).toBe('tier');
});

test('到 80% ratio：用量达到字数档的 80% 时先压', () => {
  const { total } = computePreTurnWindow({ sections, base, history, rounds: [], limit: 100_000 });
  // 恰好等于档位不算超档（tier 要求 >），但达到 80% 算 ratio。
  const atLimit = computePreTurnWindow({ sections, base, history, rounds: [], limit: total.chars });
  expect(atLimit.trigger).toBe('ratio');
  const below = computePreTurnWindow({ sections, base, history, rounds: [], limit: Math.floor(total.chars / 0.79) });
  expect(below.trigger).toBeNull();
});

test('新输入取 history 末尾的用户消息；末尾不是用户消息或没消息时为 null', () => {
  expect(freshInputFromHistory(history)).toEqual({ role: 'user', content: '玩家刚发的选择' });
  expect(freshInputFromHistory(history.slice(0, 2))).toBeNull();
  expect(freshInputFromHistory([])).toBeNull();
});

test('压缩失败时未落盘的新输入先记下来：保全事件进日志，且在失败事件之前', () => {
  const log = new SessionLog();
  const preserved = preserveFreshInput(log, history);
  expect(preserved).toEqual({ role: 'user', content: '玩家刚发的选择' });
  // 调用方随后才把失败往下走（这里模拟记一笔失败事件），保全事件的 seq 必须在它前面。
  log.append('compaction/end', { compactionId: 'x', error: { code: 'summary', message: 'fail' } });
  const events = log.events;
  expect(events[0]?.type).toBe(PRE_TURN_INPUT_PRESERVED_EVENT);
  expect(events[0]?.data.content).toBe('玩家刚发的选择');
  expect(events[1]?.type).toBe('compaction/end');
});

test('没输入或没日志时不记：返回 null，日志不动', () => {
  const log = new SessionLog();
  expect(preserveFreshInput(log, history.slice(0, 2))).toBeNull();
  expect(preserveFreshInput(null, history)).toBeNull();
  expect(log.events).toEqual([]);
});
