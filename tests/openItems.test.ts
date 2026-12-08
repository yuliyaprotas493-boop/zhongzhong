// v1.3.25 未了结的钩子与承诺：程序按 [摘要] 块记账，给号、盯到期、到期提醒；模型只写不背。
import { expect, test } from 'bun:test';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { currentLifeRound, lifeRoundIndex, openItemLines, parseOpenItemField, updateOpenItems } from '../src/wanshi/core/openItems';
import { requestContext } from '../src/wanshi/core/prompt';
import { migrateState } from '../src/wanshi/core/storage';
import type { GameState } from '../src/wanshi/types';

const LIFE = '人生 · 自由修仙';
const userMsg = (input: string, stage = LIFE) => ({ role: 'user' as const, content: JSON.stringify({ 当前阶段: stage, 玩家输入: input }) });
const assistantMsg = (content: string) => ({ role: 'assistant' as const, content });

/** state.messages：先 1 轮创角，再 n 轮人生戏；assistant 正文可逐轮指定。 */
function lifeState(rounds: { input: string; content?: string }[]): GameState {
  const messages: GameState['messages'] = [userMsg('创角：取名张飞', '创角 · 完成'), assistantMsg('创角完成。')];
  rounds.forEach(r => { messages.push(userMsg(r.input), assistantMsg(r.content ?? `正文：${r.input}之后发生的事。`)); });
  return {
    genre: 'xianxia', phase: 'life', step: 0, character: {}, stats: {},
    messages, decisions: [], dash: { items: [], people: [] },
    chronicle: {}, chronicleTurns: 0, ended: false, updatedAt: null,
  } as GameState;
}

const SUMMARY = (promise: string, hook: string) =>
  `[摘要] 决定:: 去山门 | 承诺:: ${promise} | 钩子:: ${hook} | 变化:: 无`;

test('新钩子立账：给号、记期限（相对轮数换算成到期轮次）', () => {
  const st = lifeState([{ input: '去山门', content: `正文。\n${SUMMARY('无', '新钩子：铜片是谁给的，3轮内')}` }]);
  expect(lifeRoundIndex(st, 3)).toBe(1);
  updateOpenItems(st, 3);
  expect(st.openItems?.length).toBe(1);
  const item = st.openItems![0];
  expect(item.id).toBe(1);
  expect(item.kind).toBe('hook');
  expect(item.text).toBe('铜片是谁给的');
  expect(item.deadlineRound).toBe(4);
  expect(item.createdRound).toBe(1);
  expect(item.status).toBe('open');
});

test('新承诺立账 + 绝对期限（第 N 轮前）', () => {
  const st = lifeState([{ input: '去山门', content: `正文。\n${SUMMARY('新承诺：帮张飞找药，第5轮前', '无')}` }]);
  updateOpenItems(st, 3);
  const item = st.openItems![0];
  expect(item.kind).toBe('promise');
  expect(item.text).toBe('帮张飞找药');
  expect(item.deadlineRound).toBe(5);
  expect(openItemLines(st)[0]).toContain('承诺#1：帮张飞找药（4轮后到期）');
});

test('兑现：#N已兑现把那条标了结，清单里不再出现', () => {
  const st = lifeState([
    { input: '去山门', content: `正文。\n${SUMMARY('无', '新钩子：铜片是谁给的，3轮内')}` },
    { input: '查铜片', content: `正文。\n${SUMMARY('无', '#1已兑现')}` },
  ]);
  updateOpenItems(st, 3);
  expect(st.openItems![0].status).toBe('open');
  updateOpenItems(st, 5);
  expect(st.openItems![0].status).toBe('done');
  expect(openItemLines(st)).toEqual([]);
});

test('没写「新」的复述不建号；同一件事重复写只留一条', () => {
  const st = lifeState([
    { input: '去山门', content: `正文。\n${SUMMARY('无', '铜片是谁给的，3轮内')}` },
    { input: '再问', content: `正文。\n${SUMMARY('无', '新钩子：铜片是谁给的，3轮内；新钩子：铜片是谁给的，3轮内')}` },
  ]);
  updateOpenItems(st, 3);
  expect(st.openItems?.length).toBe(0);
  updateOpenItems(st, 5);
  expect(st.openItems?.length).toBe(1);
  expect(st.openItems![0].id).toBe(1);
});

test('到期提醒：过期了标出来并写明本轮必须兑现或交代原因', () => {
  const st = lifeState([
    { input: '去山门', content: `正文。\n${SUMMARY('无', '新钩子：铜片是谁给的，1轮内')}` },
    { input: '第二轮' },
    { input: '第三轮' },
  ]);
  updateOpenItems(st, 3);
  expect(currentLifeRound(st)).toBe(3);
  const lines = openItemLines(st);
  expect(lines[0]).toContain('钩子#1：铜片是谁给的（已过期1轮，本轮必须兑现或交代原因）');
  expect(lines[lines.length - 1]).toContain('#N已兑现');
});

test('没写期限的只记未了结、不催；没 [摘要] 块什么都不做', () => {
  const st = lifeState([{ input: '去山门', content: `正文。\n${SUMMARY('新承诺：以后请你喝酒', '无')}` }]);
  updateOpenItems(st, 3);
  expect(openItemLines(st)[0]).toContain('（没写期限）');
  const plain = lifeState([{ input: '去山门' }]);
  updateOpenItems(plain, 3);
  expect(plain.openItems ?? []).toEqual([]);
});

test('字段解析：#N已还也算兑现；N号已兑现也认', () => {
  expect(parseOpenItemField('#2已还', 'promise').resolves).toEqual([2]);
  expect(parseOpenItemField('3号已兑现', 'hook').resolves).toEqual([3]);
  expect(parseOpenItemField('铜片是谁给的，3轮内', 'hook').creates).toEqual([]);
});

test('提示词里有未了结清单 tier：带号、带到期情况', () => {
  const st = lifeState([{ input: '去山门', content: `正文。\n${SUMMARY('无', '新钩子：铜片是谁给的，3轮内')}` }]);
  updateOpenItems(st, 3);
  const context = requestContext(st, false, 'A', '', '', []);
  const tier = context.tiers.find(item => item.key === 'openItems');
  expect(tier).toBeDefined();
  expect(tier!.lines[0]).toContain('钩子#1：铜片是谁给的（3轮后到期）');
});

test('旧档迁移：openItems 不是数组就丢掉，坏条目逐条丢弃，好条目留着', () => {
  const bad = lifeState([{ input: '去山门' }]) as unknown as Record<string, unknown>;
  bad.openItems = 'not-an-array';
  expect(migrateState(bad as unknown as GameState).openItems).toBeUndefined();
  const mixed = lifeState([{ input: '去山门' }]) as unknown as Record<string, unknown>;
  mixed.openItems = [
    { id: 1, kind: 'hook', text: '铜片是谁给的', deadlineRound: 4, createdRound: 1, status: 'open' },
    { id: 'x', kind: 'hook', text: '坏的' },
    { id: 2, kind: 'nope', text: '坏的' },
  ];
  const kept = migrateState(mixed as unknown as GameState).openItems!;
  expect(kept.length).toBe(1);
  expect(kept[0].id).toBe(1);
});

test('合同里教了程序记账写法：新立写新钩子/新承诺，兑现写 #N已兑现', () => {
  expect(CORE_RULES).toContain('新承诺／钩子注明');
  expect(CORE_RULES).toContain('N轮内');
  expect(CORE_RULES).toContain('#N已兑现');
});
