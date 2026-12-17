import assert from 'node:assert/strict';
import { detectTransactionSignal as test } from '../src/wanshi/core/transactionGate.ts';
import { withTransactionRules, TRANSACTION_COMPACT, TRANSACTION_RULES } from '../src/wanshi/text/transactionRules.ts';

// Signals choose the amount of guidance, never assert that a transaction happened.
for (const text of ['还有几位没上车？', '剩下的人还剩多少？', '一盒炭还剩三块。', '门前花开了。', '听说那人还在等。']) {
  for (const key of ['playerInput', 'contextText']) {
    const r = test({playerInput:'', [key]:text});
    assert.equal(r.hit,false,key+': '+text);
  }
}
for (const text of ['还钱。', '先偿还剩下的款。', '归还剩余铜板。', '还剩三两银子。', '还有一笔欠款。', '还剩的一把尺，卖给他。', '还有三人，另付船钱。', '只报个价格：三块灵石。', '按约还给掌柜。', '借一笔。', '买下两张车票。']) {
  assert(test({playerInput:text}).hit,text);
}
for (const extra of [{contextText:'已赊下一壶酒。'}, {ledgerText:'之前的欠款。'}, {itemNames:['桃木签']}]) {
  assert(test({playerInput:'桃木签还剩多少？',...extra}).hit);
}
for (const hit of [false,true]) {
  const rules=withTransactionRules('base',hit);
  assert.equal(rules.includes(TRANSACTION_RULES),hit);
  assert.equal(rules.includes(TRANSACTION_COMPACT),!hit);
  assert(!rules.includes('本轮有交易'));
  if(hit)assert(rules.includes('若实际发生交易'));
}
console.log('PASS Transaction hints do not assert settlement; inventory and genuine repayment context retained.');

