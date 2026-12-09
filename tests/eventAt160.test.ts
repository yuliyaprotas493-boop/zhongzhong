// P2-2 回归：normalizeEvent 里 at 被二次覆盖，绕过 isFinite 守卫。
// 旧行为：第 108 行算好 at（非法时用 Date.now()），第 131 行的 spread 又用原始 o.at 覆盖，
// NaN/Infinity 能写进内存事件；落盘/迁移侧 isEventShape 要求 isFinite(o.at)，
// 这条事件下次读档时被静默剔除。修法：删掉 131 行的 spread（108 行已处理合法值）。
import { expect, test } from 'bun:test';
import { isEventShape, normalizeEvent } from '../src/wanshi/core/eventLog';

function raw(at: unknown) {
  return { kind: 'relief', summary: '测试事件', turn: 1, at, source: 'ai' as const };
}

test('P2-2 at 为 NaN/Infinity 时回落到当前时间，不进事件', () => {
  for (const bad of [NaN, Infinity, -Infinity]) {
    const e = normalizeEvent(raw(bad));
    expect(e).not.toBeNull();
    expect(Number.isFinite(e!.at)).toBe(true);
    expect(isEventShape(e)).toBe(true);
  }
});

test('P2-2 at 合法时原样保留，缺 at 时补当前时间', () => {
  const e = normalizeEvent(raw(1700000000000));
  expect(e!.at).toBe(1700000000000);
  const noAt = normalizeEvent({ kind: 'relief', summary: '测试事件', turn: 1, source: 'ai' as const });
  expect(noAt).not.toBeNull();
  expect(Number.isFinite(noAt!.at)).toBe(true);
});
