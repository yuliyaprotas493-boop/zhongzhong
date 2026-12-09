// 154 交易记账规则按需加载：判定表复用 105、有信号全量加载、无信号干净。
import { expect, test } from 'bun:test';
import { TRANSACTION_RULES, withTransactionRules } from '../src/wanshi/text/transactionRules';
import { CORE_RULES } from '../src/wanshi/text/coreRules';
import { detectTransactionSignal, transactionSignalInputFromState } from '../src/wanshi/core/transactionGate';
import { buildSystemPrompt, requestContext } from '../src/wanshi/core/prompt';
import { newGameState } from '../src/wanshi/types';

test('154：抽出来的两条原文一字未改，共 313 字；底子只剩 9009 字', () => {
  expect(TRANSACTION_RULES).toContain('**钱物**只记实际收入、支出、借款与还款；动钱必记，支出先报价。');
  expect(TRANSACTION_RULES).toContain('账目异常只标待核，不擅改金额；结构账是现金唯一来源，不用行囊、五维或图鉴补账。');
  expect(TRANSACTION_RULES).toContain('[账] @操作号 类型 金额 币种 :: 依据');
  expect(TRANSACTION_RULES).toContain('类型限 `收／支／欠／赊／还／校`');
  expect(TRANSACTION_RULES).toContain('矛盾的不入账（进待核对）');
  expect(TRANSACTION_RULES.length).toBe(313);
  // 底子（CORE_RULES）里不再有这两条，也不留副本。
  expect(CORE_RULES).not.toContain('**钱物**只记实际收入');
  expect(CORE_RULES).not.toContain('[账] @操作号');
  expect(CORE_RULES.length).toBe(9009);
  // 无交易轮次每轮省 314 字（两条 313 字 + 两个换行），占一轮系统提示词 23,769 字的 1.32%。
  // 162：底子因“先复述再推理”两句（51 + 18 字）由 8940 变为 9009，抽出来的 314 字不变，9323 = 9009 + 314。
  expect(9323 - CORE_RULES.length).toBe(314);
});

test('154：有信号拼上、无信号原样', () => {
  expect(withTransactionRules('BASE', false)).toBe('BASE');
  const loaded = withTransactionRules('BASE', true);
  expect(loaded.startsWith('BASE')).toBe(true);
  expect(loaded).toContain('## 交易记账规则（本轮有交易）');
  expect(loaded).toContain(TRANSACTION_RULES);
});

test('154 判定表①：金额+货币单位命中', () => {
  for (const input of ['五十块灵石', '三百灵石', '十两银子', '给他五两', '100灵石', '花了3块灵石', '欠他二两碎银']) {
    expect(detectTransactionSignal({ playerInput: input }).hit).toBe(true);
  }
});

test('154 判定表①：非货币的数字不命中', () => {
  for (const input of ['一块石头', '捡起一块玉佩', '三两个人影', '三金丹', '走了两里路']) {
    expect(detectTransactionSignal({ playerInput: input }).hit).toBe(false);
  }
});

test('154 判定表②：交易动词命中', () => {
  for (const input of ['买下那把剑', '把剑卖了', '付五十灵石', '抵押了玉佩', '结账走人', '借他十块灵石', '这把剑典当了']) {
    expect(detectTransactionSignal({ playerInput: input }).hit).toBe(true);
  }
});

test('154 判定表②：同形非交易词不命中', () => {
  for (const input of ['花开满山', '还是算了', '这只是个借口', '还好没出事', '花前月下']) {
    expect(detectTransactionSignal({ playerInput: input }).hit).toBe(false);
  }
});

test('154 判定表③：在册物品名命中，未在册不命中，单字名不参与', () => {
  expect(detectTransactionSignal({ playerInput: '看看青霜剑', itemNames: ['青霜剑'] }).hit).toBe(true);
  expect(detectTransactionSignal({ playerInput: '看看青云峰', itemNames: ['青霜剑'] }).hit).toBe(false);
  expect(detectTransactionSignal({ playerInput: '看看剑', itemNames: ['剑'] }).hit).toBe(false);
});

test('154：从 GameState 拼检测输入（JSON 玩家输入、待核对账目）', () => {
  const buy = newGameState('xianxia');
  buy.phase = 'life';
  buy.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由行动', 玩家输入: '买一把剑' }) },
    { role: 'assistant', content: '坊市人声鼎沸。' },
  ];
  const hit = detectTransactionSignal(transactionSignalInputFromState(buy));
  expect(hit.hit).toBe(true);
  expect(hit.reasons[0]).toMatch(/交易动词/);
  // 待核对账目本身也是信号：玩家只说“继续走”，但账上还有五十灵石没核对。
  const pending = newGameState('xianxia');
  pending.phase = 'life';
  pending.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由行动', 玩家输入: '继续走' }) },
    { role: 'assistant', content: '山道寂静。' },
  ];
  pending.ledger = { entries: [], pending: [{ id: 'p1', reason: '五十灵石去向未核对', raw: '[账] @1 支 50 灵石 :: 买剑' }] };
  expect(detectTransactionSignal(transactionSignalInputFromState(pending)).hit).toBe(true);
  // 什么都没有就是没信号。
  const plain = newGameState('xianxia');
  plain.phase = 'life';
  plain.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由行动', 玩家输入: '继续往山上走' }) },
    { role: 'assistant', content: '山道寂静。' },
  ];
  expect(detectTransactionSignal(transactionSignalInputFromState(plain)).hit).toBe(false);
});

test('154：requestContext 有信号全量加载、无信号干净，通用规则不动', () => {
  const withTx = newGameState('xianxia');
  withTx.phase = 'life';
  const hit = requestContext(withTx, false, 'A', '买一把剑', '', []);
  expect(hit.required.contract).toContain('**钱物**只记实际收入');
  expect(hit.required.contract).toContain('[账] @操作号 类型 金额 币种 :: 依据');
  const plain = newGameState('xianxia');
  plain.phase = 'life';
  const miss = requestContext(plain, false, 'A', '继续往山上走', '', []);
  expect(miss.required.contract).not.toContain('**钱物**只记实际收入');
  expect(miss.required.contract).not.toContain('[账] @操作号');
  // 通用状态规则、授权规则、手艺规则还在原地。
  expect(miss.required.contract).toContain('状态与账目按变化维护');
  expect(miss.required.contract).toContain('目标授权不自动包含新交易');
  expect(miss.required.contract).toContain('[状] 身体:');
});

test('154：buildSystemPrompt 同一口径', () => {
  const buy = newGameState('xianxia');
  buy.phase = 'life';
  buy.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由行动', 玩家输入: '付五十灵石买下它' }) },
    { role: 'assistant', content: '掌柜点头。' },
  ];
  const sysHit = buildSystemPrompt(buy, []);
  expect(sysHit).toContain('**钱物**只记实际收入');
  expect(sysHit).toContain('[账] @操作号');
  const walk = newGameState('xianxia');
  walk.phase = 'life';
  walk.messages = [
    { role: 'user', content: JSON.stringify({ 当前阶段: '人生 · 自由行动', 玩家输入: '继续往山上走' }) },
    { role: 'assistant', content: '山道寂静。' },
  ];
  const sysMiss = buildSystemPrompt(walk, []);
  expect(sysMiss).not.toContain('**钱物**只记实际收入');
  expect(sysMiss).not.toContain('[账] @操作号');
});
