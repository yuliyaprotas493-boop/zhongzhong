import { expect, test } from 'bun:test';
import { auditDirectorTurn, readDirectorAuditOverview } from '../src/wanshi/core/directorLog';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { DIRECTOR_LOG_KEY } from '../src/wanshi/text/storageKeys';
import { newGameState } from '../src/wanshi/types';

const options = Array.from({ length: 5 }, (_, index) => `[选] 方向${index + 1} :: 代价 :: steady`).join('\n');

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

test('通过的每项检查把正文原句写入审计日志，长句最多 82 字', () => {
  const storage = createStorage();
  const sentence = '沈青拿起{药匣|未开封！}走入山门。';
  const longSentence = `${'山'.repeat(81)}🐉入云。`;
  for (const [index, prose] of [sentence, longSentence].entries()) {
    const raw = `[章] 1 :: 山门\n> 思考一段。\n  ${prose}随后灯火亮了。\n${options}`;
    auditDirectorTurn({ turnId: `pass-${index}`, raw, blocks: parse(raw) }, storage);
  }
  const [short, long] = JSON.parse(storage.getItem(DIRECTOR_LOG_KEY)!);
  for (const [entry, evidence] of [[short, sentence], [long, '山'.repeat(81)]]) {
    expect(entry).toMatchObject({ wouldBlock: false, excerpts: [], checks: [
      { id: 'parse', status: 'passed', evidence },
      { id: 'options', status: 'passed', evidence },
      { id: 'prose-forbidden', status: 'passed', evidence },
      { id: 'option-repeat', status: 'passed', evidence },
      { id: 'character-consistency', status: 'passed', evidence },
      { id: 'settlement-counting', status: 'passed', evidence },
    ] });
  }
});

test('仅有章标题时保留既有检查结论，章标题不充当正文证据', () => {
  const storage = createStorage();
  const raw = `[章] 1 :: 山门\n${options}`;
  auditDirectorTurn({ turnId: 'heading', raw, blocks: parse(raw) }, storage);
  const [entry] = JSON.parse(storage.getItem(DIRECTOR_LOG_KEY)!);
  expect(entry.wouldBlock).toBe(false);
  expect(entry.checks.map(({ status, evidence }: { status: string; evidence?: string }) => [status, evidence]))
    .toEqual(Array.from({ length: 6 }, () => ['passed', undefined]));
});

test('旧日志没有证据字段也能计为通过', () => {
  const storage = createStorage();
  storage.setItem(DIRECTOR_LOG_KEY, JSON.stringify([{ time: '2026-11-25T00:00:00.000Z', turnId: 'legacy', checks: [
    { id: 'parse', name: '解析成功', status: 'passed', reason: '已解析' },
    { id: 'options', name: '选项数', status: 'passed', reason: '共有五项' },
    { id: 'prose-forbidden', name: '正文禁词', status: 'passed', reason: '无禁词' },
  ] }]));
  expect(readDirectorAuditOverview(storage)).toEqual({ total: 1, passed: 1, wouldBlockCount: 0, issues: [],
    entries: [{ time: '2026-11-25T00:00:00.000Z', turnId: 'legacy', wouldBlock: false, status: '通过', checks: [
      { id: 'parse', name: '解析成功', status: 'passed', reason: '已解析' },
      { id: 'options', name: '选项数', status: 'passed', reason: '共有五项' },
      { id: 'prose-forbidden', name: '正文禁词', status: 'passed', reason: '无禁词' },
    ] }] });
});

test('一轮完全缺少结论时记录未完成与 wouldBlock', () => {
  const storage = createStorage();
  const raw = `沈青踏进山门。\n${options}`;
  auditDirectorTurn({ turnId: 'missing', raw, blocks: parse(raw), properNames: () => { throw new Error('unavailable'); } }, storage);
  expect(readDirectorAuditOverview(storage)).toMatchObject({ total: 1, passed: 0, wouldBlockCount: 1, issues: [
    { turnId: 'missing', wouldBlock: true, status: '待处理', checks: [
      { id: 'parse', status: 'incomplete', reason: '缺少检查结论' },
      { id: 'options', status: 'incomplete', reason: '缺少检查结论' },
      { id: 'prose-forbidden', status: 'incomplete', reason: '缺少检查结论' },
      { id: 'option-repeat', status: 'incomplete', reason: '缺少检查结论' },
      { id: 'character-consistency', status: 'incomplete', reason: '缺少检查结论' },
      { id: 'settlement-counting', status: 'incomplete', reason: '缺少检查结论' },
      { id: 'audit', status: 'failed' },
    ] },
  ] });
});

test('正文违规仍只记录审计结果与失败片段', () => {
  const storage = createStorage();
  const prose = '主角踏进山门。';
  const raw = `${prose}\n${options}`;
  const blocks = parse(raw);
  const originalBlocks = JSON.stringify(blocks);
  expect(auditDirectorTurn({ turnId: 'failure', raw, blocks }, storage)).toBeUndefined();
  expect(JSON.stringify(blocks)).toBe(originalBlocks);
  const [entry] = JSON.parse(storage.getItem(DIRECTOR_LOG_KEY)!);
  expect(entry).toMatchObject({ wouldBlock: true, excerpts: [prose], checks: [
    { id: 'parse', status: 'passed', evidence: prose },
    { id: 'options', status: 'passed', evidence: prose },
    { id: 'prose-forbidden', status: 'failed' },
    { id: 'option-repeat', status: 'passed', evidence: prose },
    { id: 'character-consistency', status: 'passed', evidence: prose },
    { id: 'settlement-counting', status: 'passed', evidence: prose },
  ] });
  expect(entry.checks[2]).not.toHaveProperty('evidence');
});
