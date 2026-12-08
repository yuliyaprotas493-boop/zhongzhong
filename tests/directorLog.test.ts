import { expect, test } from 'bun:test';
import { auditDirectorTurn } from '../src/wanshi/core/directorLog';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { CORE_RULES_VERSION } from '../src/wanshi/text/coreRules';
import { DIRECTOR_LOG_KEY, KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

const compliant = `陆主角把药匣递了出去。\n${Array.from({ length: 5 }, (_, index) =>
  `[选] 方向${index + 1} :: 代价 :: steady`).join('\n')}`;
const violation = '主{角|凡品}走入了雨中。';
const unrelated = '巷尾的纸灯忽明忽暗。';
const noncompliant = `> 主角只是思考里的例子\n${unrelated}\n${violation}\n${Array.from({ length: 8 }, (_, index) => `[选] 方向${index + 1} :: 代价 :: steady`).join('\n')}`; // v1.3.130：0 个方向不再违规，违规夹具给 8 个方向（超过 7 个上限）
const systemPrompt = '不应写入日志的完整系统提示词';

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

function parsed(raw: string) {
  const context = newCtx({ ...newGameState(), phase: 'life' });
  new BlockParser(context).push(raw, true);
  return context.blocks;
}

test('同一个在线审计函数记录合规与违规轮，不写入存档或全文', () => {
  const storage = createStorage();
  storage.setItem(KEY.saves, 'saved-game');
  const audit = { systemPrompt, contractVersion: CORE_RULES_VERSION, model: 'test-model', temperature: 0 };
  auditDirectorTurn({ turnId: 'pass', raw: compliant, blocks: parsed(compliant),
    audit, properNames: () => ['陆主角'] }, storage);
  auditDirectorTurn({ turnId: 'fail', raw: noncompliant, blocks: parsed(noncompliant),
    audit: { ...audit, usage: { total_tokens: 123 } } }, storage);

  const snapshot = storage.getItem(DIRECTOR_LOG_KEY)!;
  const [pass, fail] = JSON.parse(snapshot);
  expect(DIRECTOR_LOG_KEY).not.toBe(KEY.saves);
  expect(storage.getItem(KEY.saves)).toBe('saved-game');
  expect(pass).toMatchObject({ turnId: 'pass', time: expect.any(String), promptHash: expect.stringMatching(/^[\da-f]{8}$/), excerpts: [] });
  expect(pass).toMatchObject({ contractVersion: CORE_RULES_VERSION, model: 'test-model', temperature: 0 });
  expect(pass).not.toHaveProperty('usage');
  expect(fail).toMatchObject({ turnId: 'fail', promptHash: pass.promptHash, usage: { total_tokens: 123 }, excerpts: ['主角走入了雨中。'] });
  expect(pass.checks).toMatchObject([
    { id: 'parse', status: 'passed', reason: expect.any(String) },
    { id: 'options', status: 'passed', reason: expect.any(String) },
    { id: 'prose-forbidden', status: 'passed', reason: expect.any(String) },
    { id: 'option-repeat', status: 'passed' },
    { id: 'character-consistency', status: 'passed' },
    { id: 'settlement-counting', status: 'passed' },
  ]);
  expect(fail.checks).toMatchObject([
    { id: 'parse', status: 'passed', reason: expect.any(String), evidence: unrelated },
    { id: 'options', status: 'failed', reason: expect.any(String) },
    { id: 'prose-forbidden', status: 'failed', reason: expect.any(String) },
    { id: 'option-repeat', status: 'passed' },
    { id: 'character-consistency', status: 'passed' },
    { id: 'settlement-counting', status: 'passed' },
  ]);
  for (const text of [systemPrompt, compliant, noncompliant, '主角只是思考里的例子']) {
    expect(snapshot).not.toInclude(text);
  }
});

test('只保留最近 50 条，失败片段仍过滤单行完整正文', () => {
  const storage = createStorage();
  const raw = '主角走了。';
  const blocks = parsed(raw);
  for (let index = 0; index < 52; index++) auditDirectorTurn({ turnId: String(index), raw, blocks }, storage);
  const snapshot = storage.getItem(DIRECTOR_LOG_KEY)!;
  const entries = JSON.parse(snapshot);
  expect(entries.map((entry: { turnId: string }) => entry.turnId)).toEqual(
    Array.from({ length: 50 }, (_, index) => String(index + 2)),
  );
  for (const entry of entries) {
    expect(entry.excerpts).toEqual([]);
    expect(entry.checks).toMatchObject([
      { id: 'parse', status: 'passed', evidence: raw },
      { id: 'options', status: 'passed' },
      { id: 'prose-forbidden', status: 'failed' },
      { id: 'option-repeat', status: 'passed' },
      { id: 'character-consistency', status: 'passed' },
      { id: 'settlement-counting', status: 'passed' },
    ]);
  }
});

test('审计异常只记录固定失败原因；存储写入失败静默跳过', () => {
  const storage = createStorage();
  const input = { turnId: 'failed-audit', raw: compliant, blocks: parsed(compliant),
    properNames: () => { throw new Error('内部错误详情'); } };
  auditDirectorTurn(input, storage);
  const snapshot = storage.getItem(DIRECTOR_LOG_KEY)!;
  expect(JSON.parse(snapshot)[0].checks).toMatchObject([
    { id: 'parse', status: 'incomplete' },
    { id: 'options', status: 'incomplete' },
    { id: 'prose-forbidden', status: 'incomplete' },
    { id: 'option-repeat', status: 'incomplete' },
    { id: 'character-consistency', status: 'incomplete' },
    { id: 'settlement-counting', status: 'incomplete' },
    { id: 'audit', status: 'failed', reason: '审计执行失败' },
  ]);
  expect(snapshot).not.toInclude('内部错误详情');
  expect(() => auditDirectorTurn(input, {
    ...storage, setItem() { throw new DOMException('Quota exceeded', 'QuotaExceededError'); },
  })).not.toThrow();
  expect(storage.getItem(DIRECTOR_LOG_KEY)).toBe(snapshot);
});
