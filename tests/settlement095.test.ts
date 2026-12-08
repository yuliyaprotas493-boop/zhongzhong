// 095 · 真实模型交易 P0 验收（十一令，工程线）
// 三条验收的回归钉：①借款记现金+负债，不算经营收入；②同轮多笔交易按实际因果
// 顺序结算；③待核对关闭允许撤销。夹具：行囊有两份灵药、账上有二叔给的三块灵石
// （已开账）、贺四在册——有货、有余额、能成交，不再用裸夹具证明交易系统。
import { describe, expect, test } from 'bun:test';
import { newGameState, type GameState } from '../src/wanshi/types';
import { settleTurn } from '../src/wanshi/core/settlement';
import {
  closePendingEntry, debtOutstanding, ledgerBalance, ledgerCurrencyNames,
  ledgerOperationWarning, readLedgerAccount, readLedgerOperation, reopenPendingEntry,
} from '../src/wanshi/core/ledger';
import { ensureTujian, upsertEntry } from '../src/wanshi/core/tujian';

/** 095 真实交易夹具：现金 3（收入）、灵药×2、贺四在册。 */
const txFixture = () => {
  const st = newGameState('xianxia');
  const cur = ledgerCurrencyNames(st)[0];
  st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'income', amount: 3, currency: cur, desc: '二叔给的盘缠', turn: 0, at: 0, raw: '收 3 下品灵石 :: 二叔给的盘缠' }] };
  st.dash.items = [{ name: '灵药', qty: 2, desc: '山里采来的灵药' }];
  upsertEntry(ensureTujian(st), { name: '贺四', kind: '人物', grade: '凡品', desc: '坊市掌柜，收灵药', createdTurn: 0 });
  return { st, cur };
};
const trade = (action: string, party: string, item: string, qty: number, amount: number, currency: string) =>
  `交易|${action}|${party}|${item}|${qty}|${amount}|${currency}`;
const report = (...rows: string[]) => `[报]\n${rows.join('\n')}`;
const incomeSum = (st: GameState, cur: string) =>
  (st.ledger?.entries ?? []).filter(e => e.kind === 'income' && e.currency === cur).reduce((a, e) => a + e.amount, 0);

describe('095 ① 借款记现金+负债，不算经营收入', () => {
  test('借 21：现金 3→24、欠账 0→21，经营收入仍是 3', () => {
    const { st, cur } = txFixture();
    const r = settleTurn(st, report(trade('借', '贺四', '下品灵石', 21, 21, cur)), { turn: 3 });
    expect(r.pending).toEqual([]);
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(ledgerBalance(r.candidate.ledger!.entries)).toEqual({ [cur]: 24 });
    expect(debtOutstanding(r.candidate.ledger!.entries)).toEqual({ [cur]: 21 });
    expect(incomeSum(r.candidate, cur)).toBe(3);
    expect(readLedgerAccount(r.candidate.ledger!.entries, cur)).toMatchObject({ cash: 24, debt: 21 });
  });

  test('边界：裸局（无收入无借款）买仍是“余额未知”；只有借款时买能成', () => {
    const bare = newGameState('xianxia');
    const cur = ledgerCurrencyNames(bare)[0];
    const r = settleTurn(bare, report(trade('买', '贺四', '灵药', 1, 7, cur)), { turn: 1 });
    expect(r.pending.map(p => p.reason)).toContain('余额未知，尚无明确收入');
    expect(r.candidate.ledger?.entries ?? []).toHaveLength(0);
    // 只有一笔借款、没有收入：现金就是借来的 21，买 7 不再被“余额未知”拦
    const borrowed = newGameState('xianxia');
    borrowed.ledger = { entries: [{ id: 'L2:0:#1', kind: 'debt', amount: 21, currency: cur, desc: '向贺四借下品灵石x21', turn: 0, at: 0, raw: '借 21 下品灵石 :: 向贺四借下品灵石x21' }] };
    const op = readLedgerOperation('支 7 下品灵石 :: 向贺四买灵药x1', 0, 1, cur);
    expect(op).toBeDefined();
    expect(ledgerOperationWarning(borrowed, op!)).toBeUndefined();
  });
});

describe('095 ② 同轮多笔交易按实际因果顺序结算', () => {
  test('先借后买：借 21 再买 7，两笔都入账，现金 3→24→17、欠账 21', () => {
    const { st, cur } = txFixture();
    const r = settleTurn(st, report(
      trade('借', '贺四', '下品灵石', 21, 21, cur),
      trade('买', '贺四', '灵药', 1, 7, cur),
    ), { turn: 3 });
    expect(r.pending).toEqual([]);
    const entries = r.candidate.ledger!.entries;
    expect(entries).toHaveLength(3);
    expect(entries.slice(1).map(e => e.kind)).toEqual(['debt', 'expense']);
    expect(ledgerBalance(entries)).toEqual({ [cur]: 17 });
    expect(debtOutstanding(entries)).toEqual({ [cur]: 21 });
    expect(incomeSum(r.candidate, cur)).toBe(3);
  });

  test('反向对照：先买后借——现金 3 时买 7 先算，余额不足被拦；借照常入账', () => {
    const { st, cur } = txFixture();
    const r = settleTurn(st, report(
      trade('买', '贺四', '灵药', 1, 7, cur),
      trade('借', '贺四', '下品灵石', 21, 21, cur),
    ), { turn: 3 });
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toBe('同币种余额不足');
    expect(r.pending[0].raw).toContain('交易|买|贺四|灵药|1|7');
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(ledgerBalance(r.candidate.ledger!.entries)).toEqual({ [cur]: 24 });
    expect(debtOutstanding(r.candidate.ledger!.entries)).toEqual({ [cur]: 21 });
  });

  test('完整链路四轮：卖 7 → 借 21 → 买 7 → 还 7，流水与余额逐轮一致', () => {
    const { st, cur } = txFixture();
    const sell = settleTurn(st, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 3 });
    expect(sell.pending).toEqual([]);
    expect(ledgerBalance(sell.candidate.ledger!.entries)).toEqual({ [cur]: 10 });
    const borrow = settleTurn(sell.candidate, report(trade('借', '贺四', '下品灵石', 21, 21, cur)), { turn: 4 });
    expect(borrow.pending).toEqual([]);
    expect(ledgerBalance(borrow.candidate.ledger!.entries)).toEqual({ [cur]: 31 });
    expect(debtOutstanding(borrow.candidate.ledger!.entries)).toEqual({ [cur]: 21 });
    const buy = settleTurn(borrow.candidate, report(trade('买', '贺四', '灵药', 1, 7, cur)), { turn: 5 });
    expect(buy.pending).toEqual([]);
    expect(ledgerBalance(buy.candidate.ledger!.entries)).toEqual({ [cur]: 24 });
    const repay = settleTurn(buy.candidate, report(trade('还', '贺四', '下品灵石', 7, 7, cur)), { turn: 6 });
    expect(repay.pending).toEqual([]);
    expect(ledgerBalance(repay.candidate.ledger!.entries)).toEqual({ [cur]: 17 });
    expect(debtOutstanding(repay.candidate.ledger!.entries)).toEqual({ [cur]: 14 });
    expect(incomeSum(repay.candidate, cur)).toBe(10);
  });

  test('还超欠账仍拦：欠 21 时还 22 进待核对，不入账', () => {
    const { st, cur } = txFixture();
    const borrowed = settleTurn(st, report(trade('借', '贺四', '下品灵石', 21, 21, cur)), { turn: 3 });
    const r = settleTurn(borrowed.candidate, report(trade('还', '贺四', '下品灵石', 22, 22, cur)), { turn: 4 });
    expect(r.pending.map(p => p.reason)).toContain('超出未清欠账');
    expect(ledgerBalance(r.candidate.ledger!.entries)).toEqual({ [cur]: 24 });
    expect(debtOutstanding(r.candidate.ledger!.entries)).toEqual({ [cur]: 21 });
  });
});

describe('095 ③ 待核对关闭允许撤销', () => {
  const pendingState = () => {
    const st = newGameState();
    st.ledger = { entries: [], pending: [
      { id: 'settle:T1:0', raw: '七块下品灵石', reason: '正文金额与本轮账目不一致或账目未知' },
      { id: 'settle:T1:1', raw: '登场|老赵|守山老杂役', reason: '格式错误或事实含糊，作废并标记未知' },
    ] };
    return st;
  };
  test('关闭再撤销：closedBy 清掉，条目回到待核对区，raw/reason 不动', () => {
    const st = pendingState();
    expect(closePendingEntry(st, 'settle:T1:0')).toBe(true);
    expect(st.ledger!.pending!.filter(e => !e.closedBy)).toHaveLength(1);
    expect(reopenPendingEntry(st, 'settle:T1:0')).toBe(true);
    expect(st.ledger!.pending![0].closedBy).toBeUndefined();
    expect(st.ledger!.pending![0].raw).toBe('七块下品灵石');
    expect(st.ledger!.pending).toHaveLength(2);
    expect(st.ledger!.pending!.filter(e => !e.closedBy)).toHaveLength(2);
    expect(st.ledger!.entries).toHaveLength(0);
  });
  test('未关闭的撤销返回 false；未知 id 返回 false；关→撤→再关走得通', () => {
    const st = pendingState();
    expect(reopenPendingEntry(st, 'settle:T1:0')).toBe(false);
    expect(reopenPendingEntry(st, 'settle:T9:9')).toBe(false);
    expect(closePendingEntry(st, 'settle:T1:1')).toBe(true);
    expect(reopenPendingEntry(st, 'settle:T1:1')).toBe(true);
    expect(closePendingEntry(st, 'settle:T1:1')).toBe(true);
    expect(st.ledger!.pending![1].closedBy).toBe('player');
  });
});
