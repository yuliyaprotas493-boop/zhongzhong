// P1-3 回归：解析事务快照漏 pledges——中止/重试后抵押登记不回滚。
// 模拟“押 + 卖 → rollbackTx → 断言 pledges 与 dash、ledger 一起回到快照”。
// 夹具沿用 102 同款：现金 3（收入）、灵药×2、贺四与灵药在册。
import { describe, expect, test } from 'bun:test';
import { newGameState, type GameState } from '../src/wanshi/types';
import { settleTurn } from '../src/wanshi/core/settlement';
import { ledgerCurrencyNames } from '../src/wanshi/core/ledger';
import { ensureTujian, upsertEntry } from '../src/wanshi/core/tujian';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';

const txFixture = () => {
  const st = newGameState('xianxia');
  const cur = ledgerCurrencyNames(st)[0];
  st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'income', amount: 3, currency: cur, desc: '二叔给的盘缠', turn: 0, at: 0, raw: '收 3 下品灵石 :: 二叔给的盘缠' }] };
  st.dash.items = [{ name: '灵药', qty: 2, desc: '山里采来的灵药' }];
  const reg = ensureTujian(st);
  upsertEntry(reg, { name: '贺四', kind: '人物', grade: '凡品', desc: '坊市掌柜，收灵药', createdTurn: 0 });
  upsertEntry(reg, { name: '灵药', kind: '物品', grade: '凡品', desc: '山里采来的灵药', createdTurn: 0 });
  return { st, cur };
};
const trade = (action: string, party: string, item: string, qty: number, amount: number | '未知', currency: string) =>
  `交易|${action}|${party}|${item}|${qty}|${amount}|${currency}`;
const report = (...rows: string[]) => `[报]\n${rows.join('\n')}`;
const dashQty = (st: GameState, item: string) =>
  (st.dash?.items ?? []).filter(i => i.name === item).reduce((a, i) => a + (i.qty ?? 0), 0);

describe('P1-3：押/赎登记进解析事务快照，中止后与钱货一起回滚', () => {
  test('押 1 份 + 卖 1 份后 rollbackTx：pledges、dash、ledger 一起回到快照', () => {
    const { st, cur } = txFixture();
    const parser = new BlockParser(newCtx(st));
    parser.push('山风吹过，沈衡握紧了盐册。\n'); // 首 push 开启事务快照
    // 模拟引擎结算（settleTurn + 合并回 st，与 engine.ts:1685-1695 同口径）
    const result = settleTurn(st, report(
      trade('押', '贺四', '灵药', 1, 21, cur),
      trade('卖', '贺四', '灵药', 1, 7, cur),
    ), { turn: 3 });
    expect(result.pending).toEqual([]);
    for (const k of Object.keys(st)) delete (st as unknown as Record<string, unknown>)[k];
    Object.assign(st, result.candidate);
    // 结算已写入：抵押 1 条、行囊剩 1 份、流水多 1 条卖的 7
    expect(st.pledges?.length).toBe(1);
    expect(dashQty(st, '灵药')).toBe(1);
    expect(st.ledger!.entries).toHaveLength(2);
    // 中止回滚：三者一起回到快照
    parser.rollbackTx();
    expect(st.pledges ?? []).toEqual([]);
    expect(dashQty(st, '灵药')).toBe(2);
    expect(st.ledger!.entries).toHaveLength(1);
    expect(st.ledger!.entries[0].desc).toBe('二叔给的盘缠');
  });
});
