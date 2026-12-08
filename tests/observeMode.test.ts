import { expect, test } from 'bun:test';
import { auditDirectorTurn, readDirectorAuditOverview } from '../src/wanshi/core/directorLog';
import { captureTurnHead, loadSaves, saveState, saveTurnCandidate } from '../src/wanshi/core/storage';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { DIRECTOR_AUDIT_MODE_KEY, DIRECTOR_LOG_KEY, KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

const prose = '他走入山门。';
const options = Array.from({ length: 5 }, (_, index) => `[选] 方向${index + 1} :: 代价 :: steady`).join('\n');
// v1.3.130 决定01：0 个方向不再违规；options 违规夹具给 8 个方向（超过 7 个上限）。
const tooManyOptions = `${prose}\n${Array.from({ length: 8 }, (_, index) => `[选] 方向${index + 1} :: 代价 :: steady`).join('\n')}`;
const compliant = `${prose}\n${options}`;
const forbidden = `主角走入山门。\n${options}`;

function createStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

function parse(raw: string) {
  const context = newCtx({ ...newGameState(), phase: 'life' });
  new BlockParser(context).push(raw, true);
  return context.blocks;
}

test('默认 observe，三项硬检查各自未通过时都会记录 wouldBlock', () => {
  const storage = createStorage();
  auditDirectorTurn({ turnId: 'pass', raw: compliant, blocks: parse(compliant),
    audit: { systemPrompt: 'x', contractVersion: '1.0.0', model: 'gpt-6.1-terra', temperature: 0.9 } }, storage);
  auditDirectorTurn({ turnId: 'options', raw: tooManyOptions, blocks: parse(tooManyOptions) }, storage);
  auditDirectorTurn({ turnId: 'forbidden', raw: forbidden, blocks: parse(forbidden) }, storage);
  auditDirectorTurn({ turnId: 'parse', raw: compliant, blocks: null }, storage);

  const [pass, fewerOptions, bannedProse, pending] = JSON.parse(storage.getItem(DIRECTOR_LOG_KEY)!);
  expect([pass.wouldBlock, fewerOptions.wouldBlock, bannedProse.wouldBlock, pending.wouldBlock]).toEqual([false, true, true, true]);
  expect(fewerOptions.checks.filter((check: { status: string }) => check.status !== 'passed'))
    .toMatchObject([{ id: 'options', status: 'failed' }]);
  expect(bannedProse.checks.filter((check: { status: string }) => check.status !== 'passed'))
    .toMatchObject([{ id: 'prose-forbidden', status: 'failed' }]);
  expect(pending.checks[0]).toMatchObject({ id: 'parse', status: 'incomplete' });
  expect(readDirectorAuditOverview(storage)).toMatchObject({ total: 4, passed: 1, wouldBlockCount: 3, issues: [
    { turnId: 'parse', status: '待处理' }, { turnId: 'forbidden', status: '违规' }, { turnId: 'options', status: '违规' },
  ] });
});

test('日志列出全部条目，通过的条目带正文证据与合同版本、模型、温度', () => {
  const storage = createStorage();
  auditDirectorTurn({ turnId: 'pass', raw: compliant, blocks: parse(compliant),
    audit: { systemPrompt: 'x', contractVersion: '1.0.0', model: 'gpt-6.1-terra', temperature: 0.9 } }, storage);
  auditDirectorTurn({ turnId: 'options', raw: tooManyOptions, blocks: parse(tooManyOptions) }, storage);

  const overview = readDirectorAuditOverview(storage);
  expect(overview.entries.map(entry => entry.turnId)).toEqual(['options', 'pass']);
  const passed = overview.entries.find(entry => entry.turnId === 'pass')!;
  expect(passed.status).toBe('通过');
  expect(passed.contractVersion).toBe('1.0.0');
  expect(passed.model).toBe('gpt-6.1-terra');
  expect(passed.temperature).toBe(0.9);
  expect(passed.checks.find(check => check.id === 'options')).toMatchObject({ status: 'passed', evidence: '他走入山门。' });
  expect(overview.entries.find(entry => entry.turnId === 'options')!.status).toBe('违规');
});

test('off 跳过检查和日志写入，既有记录仍可查看', () => {
  const storage = createStorage();
  auditDirectorTurn({ turnId: 'before-off', raw: tooManyOptions, blocks: parse(tooManyOptions) }, storage);
  const originalLog = storage.getItem(DIRECTOR_LOG_KEY);
  storage.setItem(DIRECTOR_AUDIT_MODE_KEY, 'off');
  let checked = false;
  auditDirectorTurn({ turnId: 'off', raw: prose, blocks: parse(prose), properNames: () => { checked = true; return []; } }, storage);
  expect(checked).toBe(false);
  expect(storage.getItem(DIRECTOR_LOG_KEY)).toBe(originalLog);
  expect(readDirectorAuditOverview(storage).issues).toMatchObject([{ turnId: 'before-off' }]);
});

test('observe 记录违规后，实际存档已落盘且内容保持一致', async () => {
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = createStorage();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    storage.setItem(DIRECTOR_AUDIT_MODE_KEY, 'observe');
    loadSaves();
    const current = { ...newGameState(), phase: 'life' as const };
    expect(saveState(current)).toBe(true);
    const head = captureTurnHead(current)!;
    const candidate = structuredClone(current);
    candidate.messages.push({ role: 'assistant', content: forbidden });

    expect(await saveTurnCandidate(head, current, candidate)).toBe('saved');
    const saved = storage.getItem(KEY.saves)!;
    auditDirectorTurn({ turnId: 'saved-turn', raw: forbidden, blocks: parse(forbidden) });

    expect(JSON.parse(saved).slots[0].state.messages.at(-1)).toEqual({ role: 'assistant', content: forbidden });
    expect(storage.getItem(KEY.saves)).toBe(saved);
    expect(readDirectorAuditOverview().issues).toMatchObject([{ turnId: 'saved-turn', wouldBlock: true }]);
  } finally {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('旧日志按既有检查结果计入最近 50 条，查看只读取日志键', () => {
  const storage = createStorage();
  const oldPass = { time: '2026-11-25T00:00:00.000Z', turnId: 'old-pass', checks: [
    { id: 'parse', name: '解析成功', status: 'passed', reason: '已解析' },
    { id: 'options', name: '选项数', status: 'passed', reason: '共有五项' },
    { id: 'prose-forbidden', name: '正文禁词', status: 'passed', reason: '无禁词' },
  ] };
  const oldViolation = { ...oldPass, turnId: 'old-fail', checks: oldPass.checks.map(check =>
    check.id === 'options' ? { ...check, status: 'failed' } : check) };
  const saved = JSON.stringify([{ ...oldViolation, turnId: 'out-of-window' },
    ...Array.from({ length: 49 }, () => oldPass), oldViolation]);
  storage.setItem(DIRECTOR_LOG_KEY, saved);
  const readKeys: string[] = [];
  const overview = readDirectorAuditOverview({ getItem(key) { readKeys.push(key); return storage.getItem(key); } });

  expect(overview).toMatchObject({ total: 50, passed: 49, wouldBlockCount: 1,
    issues: [{ turnId: 'old-fail', wouldBlock: true, status: '违规' }] });
  expect(readKeys).toEqual([DIRECTOR_LOG_KEY]);
  expect(storage.getItem(DIRECTOR_LOG_KEY)).toBe(saved);
});
