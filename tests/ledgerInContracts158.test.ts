// 158 三份合同里硬编码的 [账] 行按需加载：合同原文不再含 [账] 格式行；
// 无信号的轮次组装出的请求里不含 [账] 行；有信号时 154 两行原文一字不少拼回。
// 检测与拼回口径与 154 同一套（transactionGate + withTransactionRules），不另发明。
import { expect, test } from 'bun:test';
import { ABLATION_DEFAULT, ABLATION_PRESETS } from '../src/wanshi/core/ablation';
import { requestContext } from '../src/wanshi/core/prompt';
import { BARE_RETRY_CONTRACT, FALLBACK_PROMPT, fallbackPromptFor, minimalContractFor, OPENING_CONTRACT } from '../src/wanshi/text/fallbackPrompt';
import { TRANSACTION_RULES } from '../src/wanshi/text/transactionRules';
import { newGameState } from '../src/wanshi/types';

// [账] 格式行：以 [账] 开头的块格式行（允许前导空格或“- ”+反引号）；
// 散文里顺带提到 [账] 的句子（如“[账]只记录真实交易”）不是格式行，不归这一条管。
const LEDGER_FORMAT_LINE = /^\s*(?:-\s*`?)?\[账\]/m;

test('158：三份合同原文里不再硬编码 [账] 格式行', () => {
  for (const [name, contract] of [['FALLBACK_PROMPT', FALLBACK_PROMPT], ['BARE_RETRY_CONTRACT', BARE_RETRY_CONTRACT], ['OPENING_CONTRACT', OPENING_CONTRACT]] as const) {
    expect(contract).not.toMatch(LEDGER_FORMAT_LINE);
    expect(contract).not.toContain('[账] @操作号');
  }
  // 154 两行原文都不在合同里（FALLBACK 的钱物行也已拆出，不留副本）。
  expect(FALLBACK_PROMPT).not.toContain('**钱物**只记实际收入');
  // 散文提及保留：[账]只记录真实交易是规则句，不是格式行。
  expect(FALLBACK_PROMPT).toContain('[账]只记录真实交易');
  // [货币] 是独立的货币声明行，不是账行，留着（openingContract13124 锁着它）。
  expect(BARE_RETRY_CONTRACT).toContain('[货币] 名字 :: 汇率与说明');
  expect(OPENING_CONTRACT).toContain('[货币] 名字 :: 汇率与说明');
});

test('158：无工具降级轮（full=true）无信号不含 [账] 行，有信号拼回两行原文', () => {
  const plain = newGameState('xianxia');
  plain.phase = 'life';
  const miss = requestContext(plain, true, 'A', '继续往山上走', '', []);
  expect(miss.txSignalHit).toBe(false);
  expect(miss.required.contract).not.toMatch(LEDGER_FORMAT_LINE);
  expect(miss.required.contract).not.toContain('**钱物**只记实际收入');
  expect(miss.required.contract).not.toContain('[账] @操作号');
  // 无信号时合同原样返回（fallbackPromptFor 的仙侠变体本来就会换中间一段“长篇动笔前……”，
  // 与 158 无关；这里断言的是“没拼规则”，不是“等于 FALLBACK_PROMPT 常量”）。
  expect(miss.required.contract).toBe(fallbackPromptFor(true, ABLATION_DEFAULT));

  const buy = newGameState('xianxia');
  buy.phase = 'life';
  const hit = requestContext(buy, true, 'A', '买一把剑', '', []);
  expect(hit.txSignalHit).toBe(true);
  expect(hit.required.contract).toContain('## 交易记账规则（本轮有交易）');
  expect(hit.required.contract).toContain(TRANSACTION_RULES);
  expect(hit.required.contract).toContain('**钱物**只记实际收入');
  expect(hit.required.contract).toContain('[账] @操作号 类型 金额 币种 :: 依据');
  // 拼回是追加在合同末尾，合同开头还是 fallbackPromptFor 的输出。
  expect(hit.required.contract.startsWith(fallbackPromptFor(true, ABLATION_DEFAULT))).toBe(true);
});

test('158：requestContext 暴露的信号与合同内容一致（full=false 复核 154 口径）', () => {
  const buy = newGameState('xianxia');
  buy.phase = 'life';
  const hit = requestContext(buy, false, 'A', '买一把剑', '', []);
  expect(hit.txSignalHit).toBe(true);
  expect(hit.required.contract).toContain(TRANSACTION_RULES);
  const plain = newGameState('xianxia');
  plain.phase = 'life';
  const miss = requestContext(plain, false, 'A', '继续往山上走', '', []);
  expect(miss.txSignalHit).toBe(false);
  expect(miss.required.contract).not.toContain('[账] @操作号');
});

test('158：极简合同变体（minimalContractFor 默认）也不含 [账] 格式行', () => {
  expect(minimalContractFor('opening', ABLATION_DEFAULT)).toBe(OPENING_CONTRACT);
  expect(minimalContractFor('retry', ABLATION_DEFAULT)).toBe(BARE_RETRY_CONTRACT);
  for (const kind of ['opening', 'retry'] as const) {
    expect(minimalContractFor(kind, ABLATION_DEFAULT)).not.toMatch(LEDGER_FORMAT_LINE);
    expect(minimalContractFor(kind, ABLATION_DEFAULT)).not.toContain('（仅有真实交易时）');
    expect(minimalContractFor(kind, ABLATION_DEFAULT)).not.toContain('（动了钱才写）');
  }
});

test('158：E13 早返也带信号字段（引擎换合同分支共用同一口径）', () => {
  const st = newGameState('xianxia');
  st.phase = 'life';
  const ctx = requestContext(st, false, 'A', '买一把剑', '', [], undefined, undefined, undefined, undefined, 'off', ABLATION_PRESETS.E13);
  expect(typeof ctx.txSignalHit).toBe('boolean');
  expect(ctx.txSignalHit).toBe(true);
});
