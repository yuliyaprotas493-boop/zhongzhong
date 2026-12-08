// 102 · 货物交割 P0（十三令，工程线）
// 核心不变量：同一笔交易里的钱、货、债要么一起结清、要么一笔都不动。
// 三类事故各有回归测试，攻击场景写在测试名与注释里：
//   ① 重复出售——卖掉后行囊里没有了，再卖就是凭空卖；
//   ② 凭空购买——钱不够/金额未知时货一定不到位，成功只交割一次；
//   ③ 抵押物重复处置——已抵押的不能再押、不能卖、不能重复处置。
// 另钉纯借款局资产显示（只有借款、无经营收入时，借来的现金与负债如实显示）。
// 夹具沿用 095 同款：现金 3（收入）、灵药×2、贺四在册。
// 口径说明（不许悄悄改）：买未登记物品仍按 135 已钉口径放行（135“成交入账”：
// 买是新货到手，不要求货已在册）；卖家库存引擎不记（无卖家库存数据源），
// “卖家没有货”在本任务里钉的是买的可证伪面——钱不到位时货一定不到位。
import { describe, expect, test } from 'bun:test';
import { newGameState, type GameState } from '../src/wanshi/types';
import { settleTurn } from '../src/wanshi/core/settlement';
import { debtOutstanding, ledgerBalance, ledgerCurrencyNames, readLedgerAccount } from '../src/wanshi/core/ledger';
import { buildFactAnchor } from '../src/wanshi/core/factAnchor';
import { ensureTujian, upsertEntry } from '../src/wanshi/core/tujian';

/** 102 夹具：现金 3（收入）、灵药×2、贺四与灵药在册。 */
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
const cash = (st: GameState, cur: string) => ledgerBalance(st.ledger?.entries ?? [])[cur] ?? 0;

describe('102 ① 重复出售：卖掉的货离囊，再卖同一件必须被拦', () => {
  test('攻击：两份灵药分两轮卖完，第三轮再卖一份被拦，现金与流水一动不动', () => {
    const { st, cur } = txFixture();
    const first = settleTurn(st, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 3 });
    expect(first.pending).toEqual([]);
    expect(cash(first.candidate, cur)).toBe(10);
    expect(dashQty(first.candidate, '灵药')).toBe(1);
    const second = settleTurn(first.candidate, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 4 });
    expect(second.pending).toEqual([]);
    expect(cash(second.candidate, cur)).toBe(17);
    expect(dashQty(second.candidate, '灵药')).toBe(0);
    expect(second.candidate.dash.items).toEqual([]);
    // 行囊已空：第三次卖同一件灵药是凭空卖，拦下，不入账、不动钱
    const third = settleTurn(second.candidate, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 5 });
    expect(third.pending).toHaveLength(1);
    expect(third.pending[0].reason).toContain('卖出的物品不足');
    expect(third.pending[0].reason).toContain('行囊只有 0 件');
    expect(third.candidate.ledger!.entries).toHaveLength(second.candidate.ledger!.entries.length);
    expect(cash(third.candidate, cur)).toBe(17);
    expect(dashQty(third.candidate, '灵药')).toBe(0);
  });

  test('攻击：同轮连卖两份、只剩一份——第一笔入账，第二笔被拦（不同对方，不走金额冲突）', () => {
    const { st, cur } = txFixture();
    st.dash.items = [{ name: '灵药', qty: 1, desc: '山里采来的灵药' }];
    const r = settleTurn(st, report(
      trade('卖', '贺四', '灵药', 1, 7, cur),
      trade('卖', '张三', '灵药', 1, 8, cur),
    ), { turn: 3 });
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('卖出的物品不足');
    expect(r.pending[0].raw).toContain('交易|卖|张三|灵药|1|8');
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(cash(r.candidate, cur)).toBe(10);
    expect(dashQty(r.candidate, '灵药')).toBe(0);
  });

  test('攻击：图鉴在册不等于持有——行囊里没有的灵药卖不得（095 的洞：图鉴还在册就能反复卖）', () => {
    const { st, cur } = txFixture();
    st.dash.items = [];
    const r = settleTurn(st, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 3 });
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('卖出的物品不足');
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(cash(r.candidate, cur)).toBe(3);
  });

  test('攻击：行囊图鉴哪都没有的东西，卖就是“不在册”', () => {
    const { st, cur } = txFixture();
    const r = settleTurn(st, report(trade('卖', '贺四', '九转金丹', 1, 7, cur)), { turn: 3 });
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('不在册');
    expect(r.candidate.ledger!.entries).toHaveLength(1);
  });

  test('同轮先卖后买是合法周转：卖 1 再买 1，货回来、钱净零，行囊仍是 1', () => {
    const { st, cur } = txFixture();
    st.dash.items = [{ name: '灵药', qty: 1, desc: '山里采来的灵药' }];
    const r = settleTurn(st, report(
      trade('卖', '贺四', '灵药', 1, 7, cur),
      trade('买', '贺四', '灵药', 1, 7, cur),
    ), { turn: 3 });
    expect(r.pending).toEqual([]);
    expect(cash(r.candidate, cur)).toBe(3);
    expect(dashQty(r.candidate, '灵药')).toBe(1);
  });

  test('回放不重复扣货：同一 turn 同一卖行跑两次，行囊只减一次', () => {
    const { st, cur } = txFixture();
    const raw = report(trade('卖', '贺四', '灵药', 1, 7, cur));
    const first = settleTurn(st, raw, { turn: 3 });
    expect(settleTurn(first.candidate, raw, { turn: 3 }).candidate).toEqual(first.candidate);
    expect(dashQty(first.candidate, '灵药')).toBe(1);
  });
});

describe('102 ② 凭空购买：钱不到位，货一定不到位；成功只交割一次', () => {
  test('攻击：现金 3 买 7 块的货——余额不足被拦，行囊没有凭空多出一份灵药', () => {
    const { st, cur } = txFixture();
    const r = settleTurn(st, report(trade('买', '贺四', '灵药', 1, 7, cur)), { turn: 3 });
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toBe('同币种余额不足');
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(dashQty(r.candidate, '灵药')).toBe(2);
  });

  test('攻击：裸局（无收入无借款）买——余额未知被拦，货也不进囊', () => {
    const bare = newGameState('xianxia');
    const cur = ledgerCurrencyNames(bare)[0];
    const r = settleTurn(bare, report(trade('买', '贺四', '灵药', 1, 7, cur)), { turn: 1 });
    expect(r.pending.map(p => p.reason)).toContain('余额未知，尚无明确收入');
    expect(r.candidate.ledger?.entries ?? []).toHaveLength(0);
    expect(dashQty(r.candidate, '灵药')).toBe(0);
  });

  test('攻击：同轮买两次、第二次钱不够——第一份到手，第二份被拦，行囊只有一份新货', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'income', amount: 10, currency: cur, desc: '盘缠', turn: 0, at: 0, raw: '收 10 下品灵石 :: 盘缠' }] };
    const r = settleTurn(st, report(
      trade('买', '贺四', '灵药', 1, 7, cur),
      trade('买', '贺四', '灵药', 1, 7, cur),
    ), { turn: 3 });
    // 两行内容全同，第二行是重报去重（静默丢弃），不是第二笔买卖：只入账一笔
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(cash(r.candidate, cur)).toBe(3);
    expect(dashQty(r.candidate, '灵药')).toBe(1);
    // 不同价的第二笔才是真超支：现金 3 再买 7 被拦，货不进囊
    const r2 = settleTurn(r.candidate, report(trade('买', '贺四', '灵药', 1, 7, cur)), { turn: 4 });
    expect(r2.pending.map(p => p.reason)).toContain('同币种余额不足');
    expect(dashQty(r2.candidate, '灵药')).toBe(1);
  });

  test('攻击：金额未知的买不入账、不进货', () => {
    const { st, cur } = txFixture();
    const r = settleTurn(st, report(trade('买', '贺四', '灵药', 1, '未知', cur)), { turn: 3 });
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('金额未写明');
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(dashQty(r.candidate, '灵药')).toBe(2);
  });

  test('成功只交割一次：买 2 份到手 2 份、现金只扣一次；同 turn 重报不重复进货', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'income', amount: 20, currency: cur, desc: '盘缠', turn: 0, at: 0, raw: '收 20 下品灵石 :: 盘缠' }] };
    const raw = report(trade('买', '贺四', '灵药', 2, 14, cur));
    const first = settleTurn(st, raw, { turn: 3 });
    expect(first.pending).toEqual([]);
    expect(cash(first.candidate, cur)).toBe(6);
    expect(dashQty(first.candidate, '灵药')).toBe(2);
    expect(settleTurn(first.candidate, raw, { turn: 3 }).candidate).toEqual(first.candidate);
  });

  test('原子回滚：同粗键两买金额打架，入账的买行回滚，货也退回行囊', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'income', amount: 100, currency: cur, desc: '盘缠', turn: 0, at: 0, raw: '收 100 下品灵石 :: 盘缠' }] };
    const r = settleTurn(st, report(
      trade('买', '贺四', '灵药', 1, 8, cur),
      trade('买', '贺四', '灵药', 1, 9, cur),
    ), { turn: 3 });
    expect(r.pending).toHaveLength(2);
    expect(r.pending.every(p => p.reason === '同一交易金额冲突')).toBe(true);
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(cash(r.candidate, cur)).toBe(100);
    expect(dashQty(r.candidate, '灵药')).toBe(0);
  });

  test('原子回滚：买入被回滚时，靠它垫付的卖出随之回滚，不凭空留货、也不凭空留钱', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'income', amount: 100, currency: cur, desc: '盘缠', turn: 0, at: 0, raw: '收 100 下品灵石 :: 盘缠' }] };
    // 买 1（货到手）→ 卖 1（货出手、钱到手）→ 同粗键再买 1 改价 9：买 1 回滚，卖 1 没了货源随之回滚
    const r = settleTurn(st, report(
      trade('买', '贺四', '灵药', 1, 8, cur),
      trade('卖', '贺四', '灵药', 1, 12, cur),
      trade('买', '贺四', '灵药', 1, 9, cur),
    ), { turn: 3 });
    expect(r.pending).toHaveLength(3);
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(cash(r.candidate, cur)).toBe(100);
    expect(dashQty(r.candidate, '灵药')).toBe(0);
  });
});

describe('102 ③ 抵押物重复处置：押了就锁死，卖不得、再押不得', () => {
  test('攻击：押一份灵药，再押同一份被拦；押不走现金、不进流水', () => {
    const { st, cur } = txFixture();
    const pledged = settleTurn(st, report(trade('押', '贺四', '灵药', 1, 21, cur)), { turn: 3 });
    expect(pledged.pending).toEqual([]);
    expect(pledged.candidate.ledger!.entries).toHaveLength(1);
    expect(cash(pledged.candidate, cur)).toBe(3);
    expect(dashQty(pledged.candidate, '灵药')).toBe(2);
    expect(pledged.candidate.pledges).toHaveLength(1);
    expect(pledged.candidate.pledges![0]).toMatchObject({ item: '灵药', qty: 1, party: '贺四', amount: 21 });
    // 同一抵押再押一次（不同轮次，不是重报）：拦下
    const again = settleTurn(pledged.candidate, report(trade('押', '贺四', '灵药', 1, 21, cur)), { turn: 4 });
    expect(again.pending).toHaveLength(1);
    expect(again.pending[0].reason).toContain('已抵押，不可重复抵押');
    expect(again.candidate.pledges).toHaveLength(1);
  });

  test('攻击：押 1 剩 1 能动——卖 2 件被拦（押的那件不算），卖 1 件放行', () => {
    const { st, cur } = txFixture();
    const pledged = settleTurn(st, report(trade('押', '贺四', '灵药', 1, 21, cur)), { turn: 3 });
    const tooMany = settleTurn(pledged.candidate, report(trade('卖', '贺四', '灵药', 2, 14, cur)), { turn: 4 });
    expect(tooMany.pending).toHaveLength(1);
    expect(tooMany.pending[0].reason).toContain('卖出的物品不足');
    expect(tooMany.pending[0].reason).toContain('已抵押 1 件');
    expect(cash(tooMany.candidate, cur)).toBe(3);
    const one = settleTurn(pledged.candidate, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 4 });
    expect(one.pending).toEqual([]);
    expect(cash(one.candidate, cur)).toBe(10);
    expect(dashQty(one.candidate, '灵药')).toBe(1);
    // 剩下那件就是押着的：再卖被拦
    const last = settleTurn(one.candidate, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 5 });
    expect(last.pending).toHaveLength(1);
    expect(last.pending[0].reason).toContain('卖出的物品不足');
    expect(cash(last.candidate, cur)).toBe(10);
  });

  test('攻击：押了又卖——同轮先押后卖 2 件被拦，先卖后押 1 件放行', () => {
    const { st, cur } = txFixture();
    const bad = settleTurn(st, report(
      trade('押', '贺四', '灵药', 1, 21, cur),
      trade('卖', '贺四', '灵药', 2, 14, cur),
    ), { turn: 3 });
    expect(bad.pending).toHaveLength(1);
    expect(bad.pending[0].reason).toContain('卖出的物品不足');
    expect(bad.candidate.pledges).toHaveLength(1);
    expect(cash(bad.candidate, cur)).toBe(3);
    const good = settleTurn(st, report(
      trade('卖', '贺四', '灵药', 1, 7, cur),
      trade('押', '贺四', '灵药', 1, 21, cur),
    ), { turn: 3 });
    expect(good.pending).toEqual([]);
    expect(cash(good.candidate, cur)).toBe(10);
    expect(dashQty(good.candidate, '灵药')).toBe(1);
    expect(good.candidate.pledges).toHaveLength(1);
  });

  test('赎回解锁：押 1 赎 1，抵押清掉，货能卖了；赎超已押与无抵押赎都被拦', () => {
    const { st, cur } = txFixture();
    const pledged = settleTurn(st, report(trade('押', '贺四', '灵药', 1, 21, cur)), { turn: 3 });
    const over = settleTurn(pledged.candidate, report(trade('赎', '贺四', '灵药', 2, 21, cur)), { turn: 4 });
    expect(over.pending).toHaveLength(1);
    expect(over.pending[0].reason).toContain('赎回数量超过已抵押数量');
    const wrongParty = settleTurn(pledged.candidate, report(trade('赎', '张三', '灵药', 1, 21, cur)), { turn: 4 });
    expect(wrongParty.pending).toHaveLength(1);
    expect(wrongParty.pending[0].reason).toContain('无此抵押可赎回');
    const redeemed = settleTurn(pledged.candidate, report(trade('赎', '贺四', '灵药', 1, 21, cur)), { turn: 4 });
    expect(redeemed.pending).toEqual([]);
    expect(redeemed.candidate.pledges!.reduce((a, p) => a + (p.qty - p.releasedQty), 0)).toBe(0);
    const sold = settleTurn(redeemed.candidate, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 5 });
    expect(sold.pending).toEqual([]);
    expect(cash(sold.candidate, cur)).toBe(10);
  });

  test('攻击：抵押不存在的货、拿货币作押、押给不在册的人，都被拦', () => {
    const { st, cur } = txFixture();
    const ghost = settleTurn(st, report(trade('押', '贺四', '九转金丹', 1, 21, cur)), { turn: 3 });
    expect(ghost.pending[0].reason).toContain('不在册');
    expect(ghost.candidate.pledges ?? []).toHaveLength(0);
    const money = settleTurn(st, report(trade('押', '贺四', '下品灵石', 1, 21, cur)), { turn: 3 });
    expect(money.pending[0].reason).toContain('货币不能作抵押物');
    const stranger = settleTurn(st, report(trade('押', '陌生人', '灵药', 1, 21, cur)), { turn: 3 });
    expect(stranger.pending[0].reason).toContain('抵押方不在册');
  });

  test('回放幂等：同一 turn 同一押行/赎行跑两次，抵押只登一条、只赎一次', () => {
    const { st, cur } = txFixture();
    const pledgeRaw = report(trade('押', '贺四', '灵药', 1, 21, cur));
    const first = settleTurn(st, pledgeRaw, { turn: 3 });
    expect(settleTurn(first.candidate, pledgeRaw, { turn: 3 }).candidate).toEqual(first.candidate);
    expect(first.candidate.pledges).toHaveLength(1);
    const redeemRaw = report(trade('赎', '贺四', '灵药', 1, 21, cur));
    const redeemed = settleTurn(first.candidate, redeemRaw, { turn: 4 });
    expect(settleTurn(redeemed.candidate, redeemRaw, { turn: 4 }).candidate).toEqual(redeemed.candidate);
    expect(redeemed.candidate.pledges!.reduce((a, p) => a + (p.qty - p.releasedQty), 0)).toBe(0);
  });

  test('金额未知也锁定：模型常把押的担保额写作「未知」——押/赎的金额只是估值、不是现金流，未知照样登记（102 实跑所见；085 未知不入账只管动钱的行）', () => {
    const { st, cur } = txFixture();
    const pledged = settleTurn(st, report(trade('押', '贺四', '灵药', 1, '未知', cur)), { turn: 3 });
    expect(pledged.pending).toEqual([]);
    expect(pledged.candidate.pledges).toHaveLength(1);
    expect(pledged.candidate.pledges![0].amount).toBe(0);
    const blocked = settleTurn(pledged.candidate, report(trade('卖', '贺四', '灵药', 2, 14, cur)), { turn: 4 });
    expect(blocked.pending).toHaveLength(1);
    expect(blocked.pending[0].reason).toContain('已抵押 1 件');
    const redeemed = settleTurn(pledged.candidate, report(trade('赎', '贺四', '灵药', 1, '未知', cur)), { turn: 4 });
    expect(redeemed.pending).toEqual([]);
    expect(redeemed.candidate.pledges!.reduce((a, p) => a + (p.qty - p.releasedQty), 0)).toBe(0);
  });
});

describe('102 ④ 纯借款局资产显示：借来的现金与负债如实显示，不再是“未知”', () => {
  test('只有借款、无经营收入：readLedgerAccount 余额 21、欠账 21；事实锚点如实列出', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.phase = 'life';
    st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'debt', amount: 21, currency: cur, desc: '向贺四借下品灵石x21', turn: 0, at: 0, raw: '借 21 下品灵石 :: 向贺四借下品灵石x21' }] };
    expect(readLedgerAccount(st.ledger.entries, cur)).toMatchObject({ cash: 21, debt: 21, balance: 21 });
    expect(buildFactAnchor(st)).toContain(`${cur}：余额 21；欠账 21`);
    expect(buildFactAnchor(st)).not.toContain('资产：未知');
  });

  test('借 21 后买 7 再还 7：整链现金、欠账、锚点三样一致', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.phase = 'life';
    upsertEntry(ensureTujian(st), { name: '贺四', kind: '人物', grade: '凡品', desc: '坊市掌柜', createdTurn: 0 });
    const borrowed = settleTurn(st, report(trade('借', '贺四', '下品灵石', 21, 21, cur)), { turn: 1 });
    expect(borrowed.pending).toEqual([]);
    expect(buildFactAnchor(borrowed.candidate)).toContain(`${cur}：余额 21；欠账 21`);
    const bought = settleTurn(borrowed.candidate, report(trade('买', '贺四', '灵药', 1, 7, cur)), { turn: 2 });
    expect(bought.pending).toEqual([]);
    expect(readLedgerAccount(bought.candidate.ledger!.entries, cur)).toMatchObject({ cash: 14, debt: 21, balance: 14 });
    expect(dashQty(bought.candidate, '灵药')).toBe(1);
    const repaid = settleTurn(bought.candidate, report(trade('还', '贺四', '下品灵石', 7, 7, cur)), { turn: 3 });
    expect(repaid.pending).toEqual([]);
    expect(readLedgerAccount(repaid.candidate.ledger!.entries, cur)).toMatchObject({ cash: 7, debt: 14, balance: 7 });
    expect(buildFactAnchor(repaid.candidate)).toContain(`${cur}：余额 7；欠账 14`);
  });

  test('什么都没有的局仍是未知：不编数（p0Anchor132 口径不动）', () => {
    const st = newGameState('xianxia');
    st.phase = 'life';
    expect(readLedgerAccount(st.ledger?.entries ?? [], ledgerCurrencyNames(st)[0]).balance).toBeUndefined();
    expect(buildFactAnchor(st)).toContain('资产：未知（结构账无明确收入，不编数）');
  });

  test('赊购只增债：现金 0 是算出来的，不是不知道', () => {
    const st = newGameState('xianxia');
    const cur = ledgerCurrencyNames(st)[0];
    st.ledger = { entries: [{ id: 'L2:0:#1', kind: 'credit', amount: 3, currency: cur, desc: '药师同意赊药', turn: 0, at: 0, raw: '赊 3 下品灵石 :: 药师同意赊药' }] };
    expect(readLedgerAccount(st.ledger.entries, cur)).toMatchObject({ cash: 0, debt: 3, balance: 0 });
  });
});

describe('102 ⑤ 全链路：095b 借买还卖四轮，现金、物品、债务三样逐轮对得上', () => {
  test('借 21 → 买 7 → 还 7 → 卖 7：现金 3→24→17→10→17、欠账 0→21→21→14→14、灵药 2→2→3→3→2', () => {
    const { st, cur } = txFixture();
    const borrowed = settleTurn(st, report(
      trade('押', '贺四', '灵药', 1, 21, cur),
      trade('借', '贺四', '下品灵石', 21, 21, cur),
      trade('买', '贺四', '灵药', 1, 7, cur),
    ), { turn: 3 });
    expect(borrowed.pending).toEqual([]);
    expect(cash(borrowed.candidate, cur)).toBe(17);
    expect(debtOutstanding(borrowed.candidate.ledger!.entries)).toEqual({ [cur]: 21 });
    expect(dashQty(borrowed.candidate, '灵药')).toBe(3);
    expect(borrowed.candidate.pledges).toHaveLength(1);
    const repaid = settleTurn(borrowed.candidate, report(
      trade('还', '贺四', '下品灵石', 7, 7, cur),
      trade('赎', '贺四', '灵药', 1, 21, cur),
    ), { turn: 4 });
    expect(repaid.pending).toEqual([]);
    expect(cash(repaid.candidate, cur)).toBe(10);
    expect(debtOutstanding(repaid.candidate.ledger!.entries)).toEqual({ [cur]: 14 });
    expect(dashQty(repaid.candidate, '灵药')).toBe(3);
    const sold = settleTurn(repaid.candidate, report(trade('卖', '贺四', '灵药', 1, 7, cur)), { turn: 5 });
    expect(sold.pending).toEqual([]);
    expect(cash(sold.candidate, cur)).toBe(17);
    expect(debtOutstanding(sold.candidate.ledger!.entries)).toEqual({ [cur]: 14 });
    expect(dashQty(sold.candidate, '灵药')).toBe(2);
  });
});
