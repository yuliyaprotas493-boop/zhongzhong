// v1.3.91 思考强度 pin（Codex session/reasoning_effort.rs + state/session.rs
// ReasoningEffortPin 的移植）：档位钉进历史、随窗口走，压缩不改 pin，换模型失效重钉。
import { expect, test } from 'bun:test';
import { ReasoningEffortPin, normalizeReasoningEffort } from '../src/wanshi/core/kernel/reasoningEffortPin';

test('采样首圈按选档钉上：之后同模型同窗沿用 pin，中途改选档不改已钉的档', () => {
  const pin = new ReasoningEffortPin();
  expect(pin.effortForRequest('glm-5.3-flash', 'low', 'sampling')).toEqual({ effort: 'low', change: 'pinned' });
  // 用户在设置里改成 high，本窗已钉的 low 不动（23:35 那轮“以为点了低、实际还是中/高”的反面：
  // 钉住的档位以 pin 为准，不以事后改动为准）。
  expect(pin.effortForRequest('glm-5.3-flash', 'high', 'sampling')).toEqual({ effort: 'low', change: 'none' });
  expect(pin.get('glm-5.3-flash')).toBe('low');
  expect(pin.snapshot()).toEqual({ state: 'active', model: 'glm-5.3-flash', effort: 'low' });
});

test('压缩不改 pin：压缩轮共用钉住的档，压缩前后 pin 原样', () => {
  const pin = new ReasoningEffortPin();
  pin.effortForRequest('glm-5.3-flash', 'medium', 'sampling');
  expect(pin.effortForRequest('glm-5.3-flash', 'high', 'compaction')).toEqual({ effort: 'medium', change: 'none' });
  expect(pin.snapshot()).toEqual({ state: 'active', model: 'glm-5.3-flash', effort: 'medium' });
  // 压缩轮没钉住时也只用选档、不钉：下一圈采样仍按选档新钉。
  const fresh = new ReasoningEffortPin();
  expect(fresh.effortForRequest('glm-5.3-flash', 'high', 'compaction')).toEqual({ effort: 'high', change: 'none' });
  expect(fresh.snapshot().state).toBe('unset');
  expect(fresh.effortForRequest('glm-5.3-flash', 'high', 'sampling')).toEqual({ effort: 'high', change: 'pinned' });
});

test('换模型失效重钉：旧 pin 只认旧模型，新模型按当前选档重钉', () => {
  const pin = new ReasoningEffortPin();
  pin.effortForRequest('glm-5.3-flash', 'low', 'sampling');
  expect(pin.get('gemini-3.8-flash')).toBeUndefined();
  expect(pin.effortForRequest('gemini-3.8-flash', 'high', 'sampling')).toEqual({ effort: 'high', change: 're-pinned' });
  expect(pin.get('glm-5.3-flash')).toBeUndefined();
  expect(pin.get('gemini-3.8-flash')).toBe('high');
  // 压缩轮查别的模型也不动 live 的 pin。
  expect(pin.effortForRequest('glm-5.3-flash', 'low', 'compaction')).toEqual({ effort: 'low', change: 'none' });
  expect(pin.snapshot()).toEqual({ state: 'active', model: 'gemini-3.8-flash', effort: 'high' });
});

test('压缩成功退役 pin：下次采样按当前选档重钉；失败的压缩不退役', () => {
  const pin = new ReasoningEffortPin();
  pin.effortForRequest('glm-5.3-flash', 'low', 'sampling');
  // 失败的压缩不调 markCompacted：pin 原样（这里只验“没调就不动”的口径）。
  expect(pin.snapshot().state).toBe('active');
  expect(pin.markCompacted()).toBe(true);
  expect(pin.snapshot()).toEqual({ state: 'compacted', model: null, effort: null });
  // 已退役时重复调不重复记账。
  expect(pin.markCompacted()).toBe(false);
  // 下次采样按当前选档重钉。
  expect(pin.effortForRequest('glm-5.3-flash', 'high', 'sampling')).toEqual({ effort: 'high', change: 'pinned' });
});

test('档位随窗口走：pin 只认三档已知值，未知值不钉、采样清掉 pin', () => {
  expect(normalizeReasoningEffort('low')).toBe('low');
  expect(normalizeReasoningEffort('medium')).toBe('medium');
  expect(normalizeReasoningEffort('ultra')).toBeUndefined();
  expect(normalizeReasoningEffort(undefined)).toBeUndefined();
  const pin = new ReasoningEffortPin();
  pin.effortForRequest('glm-5.3-flash', 'low', 'sampling');
  expect(pin.effortForRequest('glm-5.3-flash', 'ultra', 'sampling')).toEqual({ effort: undefined, change: 'reset' });
  expect(pin.snapshot().state).toBe('unset');
  // 压缩轮有 pin 就直接共用它，不看选档、不碰 pin。
  pin.effortForRequest('glm-5.3-flash', 'low', 'sampling');
  expect(pin.effortForRequest('glm-5.3-flash', undefined, 'compaction')).toEqual({ effort: 'low', change: 'none' });
  expect(pin.snapshot().state).toBe('active');
});
