// v1.3.91 响应侧用量记账（Codex rollout_budget.rs:record_usage 的移植）：
// 按服务端 usage 记账，无字段时回退 output×权重，hook 费另计。
import { expect, test } from 'bun:test';
import { CumulativeBudgetGate, UsageAccountingError } from '../src/wanshi/core/kernel/budget';

test('有服务端预算单位时直接按它记', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  const result = gate.recordResponseUsage({ budgetUnits: 120 });
  expect(result).toEqual({ providerUnits: 120, hookUnits: 0, source: 'budget-units', usedChars: 120, hookUsedChars: 0, stopped: false });
  expect(gate.snapshot.responseUnits).toBe(120);
});

test('无预算单位时回退 token 加权：output×sampling + 非缓存输入×prefill + 缓存输入×prefill×缓存权重', () => {
  // Codex runtime_settings_tests 的权重值：sampling 1.0、prefill 0.1；缓存权重默认 0.1（一折，P2-10）。
  const gate = new CumulativeBudgetGate({ limitChars: 100000 });
  const result = gate.recordResponseUsage(
    { outputTokens: 10, inputTokens: 100, cachedInputTokens: 30 },
    { samplingTokenWeight: 1.0, prefillTokenWeight: 0.1 },
  );
  // 10×1.0 + (100−30)×0.1 + 30×0.1×0.1 = 17.3（原来缓存按 0 算是 17）
  expect(result.source).toBe('token-fallback');
  expect(result.providerUnits).toBeCloseTo(17.3);
  expect(gate.used).toBeCloseTo(17.3);
  // 缓存超过输入时非缓存输入钳到 0，缓存部分也只按 input 的 10 个算：5×1.0 + 0 + 10×1.0×0.1 = 6。
  const cached = gate.recordResponseUsage({ outputTokens: 5, inputTokens: 10, cachedInputTokens: 50 });
  expect(cached.providerUnits).toBeCloseTo(6);
});

test('P2-10：缓存权重可按供应商折扣改，非法权重抛错', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100000, responseWeights: { cachedInputTokenWeight: 0.5 } });
  // 10×1.0 + (100−30)×0.1 + 30×0.1×0.5 = 18.5
  const half = gate.recordResponseUsage(
    { outputTokens: 10, inputTokens: 100, cachedInputTokens: 30 },
    { samplingTokenWeight: 1.0, prefillTokenWeight: 0.1 },
  );
  expect(half.providerUnits).toBeCloseTo(18.5);
  // 单次调用也能改权重（覆盖门上的默认值）。
  const free = gate.recordResponseUsage(
    { outputTokens: 10, inputTokens: 100, cachedInputTokens: 30 },
    { samplingTokenWeight: 1.0, prefillTokenWeight: 0.1, cachedInputTokenWeight: 0 },
  );
  expect(free.providerUnits).toBeCloseTo(17);
  expect(() => gate.recordResponseUsage({ outputTokens: 1 }, { cachedInputTokenWeight: -1 })).toThrow(UsageAccountingError);
  expect(() => new CumulativeBudgetGate({ limitChars: 100, responseWeights: { cachedInputTokenWeight: Number.NaN } })).toThrow(UsageAccountingError);
});

test('无 usage 字段时回退 output 字数×权重', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100000 });
  const result = gate.recordResponseUsage({ outputChars: 500 });
  expect(result).toEqual({ providerUnits: 500, hookUnits: 0, source: 'chars-fallback', usedChars: 500, hookUsedChars: 0, stopped: false });
  // 权重默认各 1.0；显式 sampling 权重 2 时输出字数翻倍。
  const weighted = gate.recordResponseUsage({ outputChars: 100 }, { samplingTokenWeight: 2 });
  expect(weighted.providerUnits).toBe(200);
  expect(gate.used).toBe(700);
});

test('hook 费另计：只进 hook 另账，不进主账、不触发关门', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100 });
  const result = gate.recordResponseUsage({ budgetUnits: 90, hookUnits: 50 });
  expect(result.providerUnits).toBe(90);
  expect(result.hookUnits).toBe(50);
  expect(gate.used).toBe(90);
  expect(gate.snapshot.hookUsedChars).toBe(50);
  expect(gate.isStopped).toBe(false);
  // 只有 hook 费、主账为 0 时也不触发。
  const hookOnly = new CumulativeBudgetGate({ limitChars: 10 });
  hookOnly.recordResponseUsage({ hookUnits: 999 });
  expect(hookOnly.used).toBe(0);
  expect(hookOnly.snapshot.hookUsedChars).toBe(999);
  expect(hookOnly.isStopped).toBe(false);
});

test('非法用量值抛错且本笔没入账：负预算单位、非法 hook 费、非法权重', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100000 });
  gate.recordUsage(100);
  expect(() => gate.recordResponseUsage({ budgetUnits: -1 })).toThrow(UsageAccountingError);
  expect(() => gate.recordResponseUsage({ budgetUnits: Number.NaN })).toThrow(UsageAccountingError);
  expect(() => gate.recordResponseUsage({ budgetUnits: 10, hookUnits: -5 })).toThrow(UsageAccountingError);
  expect(() => gate.recordResponseUsage({ budgetUnits: 10, hookUnits: Number.POSITIVE_INFINITY })).toThrow(UsageAccountingError);
  expect(() => gate.recordResponseUsage({ outputTokens: -2 })).toThrow(UsageAccountingError);
  expect(() => gate.recordResponseUsage({ outputChars: 10 }, { samplingTokenWeight: -1 })).toThrow(UsageAccountingError);
  expect(() => new CumulativeBudgetGate({ limitChars: 100, responseWeights: { prefillTokenWeight: Number.NaN } })).toThrow(UsageAccountingError);
  expect(gate.used).toBe(100);
  expect(gate.snapshot.hookUsedChars).toBe(0);
});

test('加总溢出抛错且余额不动；响应侧记满时关门', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 100000 });
  expect(() => gate.recordResponseUsage({ budgetUnits: Number.MAX_VALUE })).not.toThrow();
  expect(gate.isStopped).toBe(true);
  const overflow = new CumulativeBudgetGate({ limitChars: 100000 });
  overflow.recordResponseUsage({ budgetUnits: Number.MAX_VALUE / 2 });
  expect(() => overflow.recordResponseUsage({ budgetUnits: Number.MAX_VALUE })).toThrow(UsageAccountingError);
  expect(overflow.used).toBe(Number.MAX_VALUE / 2);
  // 响应侧与提示词侧进同一本账：提示词 60 + 响应 50 超 100 上限即关门。
  const mixed = new CumulativeBudgetGate({ limitChars: 100 });
  mixed.recordUsage(60);
  const result = mixed.recordResponseUsage({ outputChars: 50 });
  expect(result.stopped).toBe(true);
  expect(mixed.isStopped).toBe(true);
  expect(mixed.used).toBe(110);
});

test('没有任何用量时记 0、不动账', () => {
  const gate = new CumulativeBudgetGate({ limitChars: 1000 });
  const result = gate.recordResponseUsage({});
  expect(result).toEqual({ providerUnits: 0, hookUnits: 0, source: 'none', usedChars: 0, hookUsedChars: 0, stopped: false });
});
