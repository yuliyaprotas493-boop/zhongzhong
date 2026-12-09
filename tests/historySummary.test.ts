// v1.3.19 历史摘要：旧轮提一行玩家行动，不调模型；4 个更新轮后用摘要代替原文。
// v1.3.23 摘要改成四项（决定原句 + 承诺 + 钩子 + 变化）；旧 v1 记录只记选择，仍有效。
import { expect, test } from 'bun:test';
import {
  HISTORY_SUMMARY_MAX_BLOCK, HISTORY_SUMMARY_MAX_LINE,
  coveredAssistantIndices, historySummaryLines, isLifeRoundPair,
  newerLifeRounds, parseSummaryBlock, playerInputOf, summarizeRound, summaryFingerprint,
  validSummary, writeHistorySummary,
} from '../src/wanshi/core/historySummary';
import { requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest } from '../src/wanshi/core/requestBudget';
import type { GameState } from '../src/wanshi/types';

const LIFE = '人生 · 自由修仙';
const userMsg = (input: string, stage = LIFE) => ({
  role: 'user' as const,
  content: JSON.stringify({ 当前阶段: stage, 玩家输入: input }),
});
const assistantMsg = (content: string) => ({ role: 'assistant' as const, content });

/** state.messages：先 1 轮创角，再 n 轮人生戏。 */
function lifeState(rounds: string[], characterFirst = true): GameState {
  const messages: GameState['messages'] = [];
  if (characterFirst) {
    messages.push(userMsg('创角：取名张飞', '创角 · 完成'), assistantMsg('创角完成。'));
  }
  rounds.forEach(input => { messages.push(userMsg(input), assistantMsg(`正文：${input}之后发生的事。`)); });
  return {
    genre: 'xianxia', phase: 'life', step: 0, character: {}, stats: {},
    messages, decisions: [], dash: { items: [], people: [] },
    chronicle: {}, chronicleTurns: 0, ended: false, updatedAt: null,
  } as GameState;
}

test('摘要行就是选择原话：不加轮次、不加标签、不改写（创角轮不算人生轮）', () => {
  const st = lifeState(['去山门问价', '跟张飞结拜']);
  const firstLifeAssistant = 3; // [创角 user, 创角 assistant, 人生 user, 人生 assistant]
  expect(isLifeRoundPair(st, firstLifeAssistant)).toBe(true);
  expect(isLifeRoundPair(st, 1)).toBe(false); // 创角轮不是人生轮
  const record = summarizeRound(st, firstLifeAssistant)!;
  expect(record.v).toBe(2);
  expect(record.line).toBe('去山门问价');
  expect(record.assistantIndex).toBe(firstLifeAssistant);
  expect('round' in record).toBe(false);
});

test('超 200 字截断加 …，不拆散 Unicode（emoji 完整）', () => {
  const input = '测'.repeat(150) + '😀'.repeat(60);
  const st = lifeState([input]);
  const record = summarizeRound(st, 3)!;
  expect(record.line.length).toBeLessThanOrEqual(HISTORY_SUMMARY_MAX_LINE);
  expect(record.line.endsWith('…')).toBe(true);
  expect(record.line).toContain('😀');
  expect(() => Array.from(record.line)).not.toThrow();
});

test('没玩家输入、主持正文为空、非 JSON 用户消息都不提摘要', () => {
  const emptyInput = lifeState(['   ']);
  expect(summarizeRound(emptyInput, 3)).toBeNull();
  const emptyAssistant = lifeState(['去山门']);
  emptyAssistant.messages[3] = assistantMsg('   ');
  expect(summarizeRound(emptyAssistant, 3)).toBeNull();
  const badJson = lifeState(['去山门']);
  badJson.messages[2] = { role: 'user', content: '不是 JSON' };
  expect(playerInputOf(badJson.messages[2])).toBeNull();
  expect(summarizeRound(badJson, 3)).toBeNull();
});

test('幂等写入：同一轮写两次只有一条；原文改了指纹就失效', () => {
  const st = lifeState(['去山门问价']);
  expect(writeHistorySummary(st, 3)).toBe(true);
  expect(writeHistorySummary(st, 3)).toBe(true);
  expect(Object.keys(st.historySummaries ?? {}).length).toBe(1);
  expect(validSummary(st, 3, st.historySummaries![3])).toBe(true);
  st.messages[3] = assistantMsg('正文被改写了。');
  expect(validSummary(st, 3, st.historySummaries![3])).toBe(false);
  expect(summaryFingerprint('a', 'b')).toBe(summaryFingerprint('a', 'b'));
  expect(summaryFingerprint('a', 'b')).not.toBe(summaryFingerprint('a', 'c'));
});

test('覆盖规则：满 4 个更新轮才覆盖，最近 4 轮永远不覆盖', () => {
  const st = lifeState(['一', '二', '三', '四', '五', '六']);
  // 每轮都写摘要（模拟每轮保存时积累）
  for (let i = 3; i < st.messages.length; i += 2) writeHistorySummary(st, i);
  expect(newerLifeRounds(st, 3)).toBe(5);
  expect(newerLifeRounds(st, 13)).toBe(0);
  // 第 1、2 轮（下标 3、5）有 4+ 更新轮 → 覆盖；第 3 轮起不足 4 个 → 不覆盖
  expect(coveredAssistantIndices(st)).toEqual([5, 3]);
  const lines = historySummaryLines(st);
  // 156 号：每轮首行带「第N轮·」前缀（创角轮是第 1 轮，人生轮从第 2 轮起数）
  expect(lines).toEqual(['第3轮·二', '第2轮·一']);
});

test('旧档没有 historySummaries 字段：不报错，按空处理', () => {
  const st = lifeState(['一', '二', '三', '四', '五']);
  expect(st.historySummaries).toBeUndefined();
  expect(coveredAssistantIndices(st)).toEqual([]);
  expect(historySummaryLines(st)).toEqual([]);
});

test('[摘要] 块解析：四项分取，决定不取，全角分隔与「无」都认', () => {
  expect(parseSummaryBlock('正文。\n[摘要] 决定 :: 去山门 | 承诺 :: 三日后还药 | 钩子 :: 无 | 变化 :: 张飞好感上升'))
    .toEqual({ promise: '三日后还药', change: '张飞好感上升' });
  expect(parseSummaryBlock('[摘要] 决定 :: A ｜ 承诺 :: B ｜ 钩子 :: C ｜ 变化 :: D'))
    .toEqual({ promise: 'B', hook: 'C', change: 'D' });
  expect(parseSummaryBlock('没有摘要块的正文。')).toEqual({});
});

test('有 [摘要] 块的轮：摘要记四项，决定仍取本地玩家输入', () => {
  const st = lifeState(['去山门问价']);
  st.messages[3] = assistantMsg('正文。\n[摘要] 决定 :: 模型复述错了 | 承诺 :: 三日后还药 | 钩子 :: 无 | 变化 :: 无');
  const record = summarizeRound(st, 3)!;
  expect(record.v).toBe(2);
  expect(record.line).toBe('去山门问价'); // 本地输入为准，不取模型写的决定
  expect(record.promise).toBe('三日后还药');
  expect(record.hook).toBeUndefined();
  expect(record.change).toBeUndefined();
});

test('四项记录注入时按决定/承诺/钩子/变化分行，旧 v1 记录仍有效', () => {
  const st = lifeState(['去山门问价', '跟张飞结拜', '三', '四', '五', '六']);
  st.messages[3] = assistantMsg('正文：去山门问价之后发生的事。\n[摘要] 决定 :: 去山门问价 | 承诺 :: 三日后还药 | 钩子 :: E12 铜片未兑现 | 变化 :: 张飞好感上升');
  for (let i = 3; i < st.messages.length; i += 2) writeHistorySummary(st, i);
  // 156 号：每轮首行带「第N轮·」前缀（创角轮是第 1 轮，人生轮从第 2 轮起数）
  expect(historySummaryLines(st)).toEqual([
    '第3轮·跟张飞结拜', '第2轮·决定：去山门问价', '承诺：三日后还药', '钩子：E12 铜片未兑现', '变化：张飞好感上升',
  ]);
  // 旧 v1 记录（只记选择）照常有效，不强制重写
  const old = lifeState(['去山门问价']);
  const v1 = { v: 1 as const, assistantIndex: 3, line: '去山门问价',
    fingerprint: summaryFingerprint('去山门问价', old.messages[3].content) };
  expect(validSummary(old, 3, v1)).toBe(true);
});

test('requestContext：historySummary 档在 chronicle 后、pulse 前，上限 1600，行新到旧', () => {
  const st = lifeState(['一', '二', '三', '四', '五', '六', '七']);
  for (let i = 3; i < st.messages.length; i += 2) writeHistorySummary(st, i);
  const ctx = requestContext(st, false, 'A', '', '', []);
  const keys = ctx.tiers.map(t => t.key);
  const summaryIdx = keys.indexOf('historySummary');
  expect(summaryIdx).toBeGreaterThan(keys.indexOf('chronicle'));
  expect(summaryIdx).toBeLessThan(keys.indexOf('pulse'));
  const tier = ctx.tiers[summaryIdx];
  expect(tier.max).toBe(HISTORY_SUMMARY_MAX_BLOCK);
  // 156 号：每轮首行带「第N轮·」前缀（创角轮是第 1 轮，人生轮从第 2 轮起数；七轮人生戏里被覆盖的是第 2–4 轮）
  expect(tier.lines).toEqual(['第4轮·三', '第3轮·二', '第2轮·一']);
  // 预算层：摘要整段注入不超过 1600 字
  const history = st.messages.map(m => ({ role: m.role, content: m.content }));
  const { injected } = budgetRequest(
    { model: 'test', stream: true }, ctx, history, [], 48_000);
  expect(injected.historySummary).toBeDefined();
  expect(injected.historySummary!.length).toBeLessThanOrEqual(HISTORY_SUMMARY_MAX_BLOCK + 100);
});
