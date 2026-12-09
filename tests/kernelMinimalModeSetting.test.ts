import { expect, test } from 'bun:test';
import { isMinimalModeEnabled, setMinimalModeEnabled, minimalModeContract } from '../src/wanshi/core/minimalMode';
import { BARE_RETRY_CONTRACT, OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';

function storage() {
  const values = new Map<string, string>();
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
  };
}

test('默认关；切换立即写盘，重新读取保持状态', () => {
  const store = storage();
  expect(isMinimalModeEnabled(store)).toBe(false);
  setMinimalModeEnabled(true, store);
  expect(store.values.get('wanshi.minimal-mode.v1')).toBe('1');
  expect(isMinimalModeEnabled(store)).toBe(true);
  setMinimalModeEnabled(false, store);
  expect(store.values.get('wanshi.minimal-mode.v1')).toBe('0');
  expect(isMinimalModeEnabled(store)).toBe(false);
});

test('存储不可用或值异常时默认关', () => {
  const store = storage();
  store.setItem('wanshi.minimal-mode.v1', 'unexpected');
  expect(isMinimalModeEnabled(store)).toBe(false);
  expect(isMinimalModeEnabled({ ...store, getItem: () => { throw new Error('unavailable'); } })).toBe(false);
});

test('开启时人生首轮、重试和后续轮次选择对应合同', () => {
  expect(minimalModeContract('原合同', 'life', false, 0, true)).toBe(OPENING_CONTRACT);
  expect(minimalModeContract('原合同', 'life', true, 0, true)).toBe(BARE_RETRY_CONTRACT);
  expect(minimalModeContract('原合同', 'life', false, 1, true)).toBe(BARE_RETRY_CONTRACT);
  expect(minimalModeContract('原合同', 'life', true, 3, true)).toBe(BARE_RETRY_CONTRACT);
});

test('关闭或非人生阶段保留传入合同', () => {
  for (const phase of ['life', 'character']) for (const retry of [false, true]) {
    expect(minimalModeContract('原合同', phase, retry, 0, false)).toBe('原合同');
  }
  expect(minimalModeContract('原合同', 'character', false, 0, true)).toBe('原合同');
  expect(minimalModeContract('原合同', 'character', true, 1, true)).toBe('原合同');
});

test('引擎在现有自动切换之后、E13 恢复之前应用开关', async () => {
  const source = await Bun.file('src/wanshi/core/engine.ts').text();
  // 158：三处换合同都按信号拼回交易记账规则，顺序断言跟新写法。
  const retry = source.indexOf('if (isRetry) context.required.contract = withTransactionRules(BARE_RETRY_CONTRACT, context.txSignalHit);');
  const opening = source.indexOf("if (!isRetry && useTools && st.phase === 'life' && completedLifeRounds(st) === 0) context.required.contract = withTransactionRules(OPENING_CONTRACT, context.txSignalHit);");
  const setting = source.indexOf("if (isMinimalModeEnabled() && useTools && st.phase === 'life')");
  const e13 = source.indexOf('if (e13) context.required.contract = e13Contract;');
  expect(retry).toBeGreaterThan(-1);
  expect(opening).toBeGreaterThan(retry);
  expect(setting).toBeGreaterThan(opening);
  expect(e13).toBeGreaterThan(setting);
});
