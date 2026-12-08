// 082 · P0 交易路径验证 + 登场中文数词 + 待核对
// 语料：regression/results/1.3.132-plus-e13-longrun-20261207/runs/s01-inner-longrun（50 轮）
//   - 真成交漏报：仅第 37 轮（妇人称过药、付清了药钱、他将钱收好），[报] 无交易行、结算“本轮无收支”
//   - 登场作废：5 条全是中文数词（老赵“二十年”×4、二叔“二叔”×1）
//   - 其余 43 句候选全是追述旧事/设想/问价/选项说明，不得误报（逐句钉在下面）
// 口径：未知不入账、未知有痕迹（一条待核对）、已知不错记；一轮内多句同指一笔成交只记一条（未知有几笔就不拆笔数）。
import { describe, expect, test } from 'bun:test';
import { newGameState } from '../src/wanshi/types';
import { checkUnreportedSettledTrades, parseReportLines, settleTurn, UNSETTLED_TRADE_REASON_PREFIX } from '../src/wanshi/core/settlement';
import { ledgerCurrencyNames, readLedgerAccount } from '../src/wanshi/core/ledger';
import { isSettlementMessage } from '../src/wanshi/protocol/parser';

const setup = () => {
  const state = newGameState();
  const currency = ledgerCurrencyNames(state)[0];
  state.ledger = { entries: [{ id: 'initial', kind: 'income', amount: 100, currency, desc: '初始收入', turn: 0, at: 0, raw: '初始收入' }] };
  return { state, currency };
};
const trade = (action: string, amount: number, currency: string, item = '丹药') => `交易|${action}|张三|${item}|1|${amount}|${currency}`;
const unsettled = (r: ReturnType<typeof settleTurn>) => r.pending.filter(p => p.reason.startsWith(UNSETTLED_TRADE_REASON_PREFIX));

describe('082 登场中文数词：二十年/二叔不再作废', () => {
  test('50 轮 5 条原样全过（老赵二十年×4、二叔×1）', () => {
    for (const line of [
      '登场|老赵|守山老杂役，已扫山门二十年',
      '登场|老赵|守山老杂役，扫了二十年山门',
      '登场|二叔|张飞的二叔，旧伤未愈',
    ]) {
      const parsed = parseReportLines(`[报]\n${line}`);
      expect(parsed.pending).toEqual([]);
      expect(parsed.lines).toHaveLength(1);
    }
    const r = settleTurn(newGameState(), '[报]\n登场|老赵|守山老杂役，已扫山门二十年\n登场|二叔|张飞的二叔，旧伤未愈', { turn: 1 });
    expect(r.pending).toEqual([]);
    expect(r.candidate.tujian!.entries['老赵']).toMatchObject({ kind: '人物', desc: '守山老杂役，已扫山门二十年' });
    expect(r.candidate.tujian!.entries['二叔']).toMatchObject({ kind: '人物', desc: '张飞的二叔，旧伤未愈' });
  });
  test('三代弟子是自然描述，不过阿拉伯数字仍作废，超 40 字仍作废', () => {
    expect(parseReportLines('[报]\n登场|张三|三代弟子').lines).toHaveLength(1);
    expect(parseReportLines('[报]\n登场|张三|3代弟子').pending).toHaveLength(1);
    expect(parseReportLines('[报]\n登场|张三|扫了20年山门的老杂役').pending).toHaveLength(1);
    expect(parseReportLines('[报]\n登场|张三|一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一二三四五六七八九十一').pending).toHaveLength(1);
  });
});

describe('082 无数字已成交：有痕迹、不入账、不写本轮无收支', () => {
  test('第 37 轮原样：两句同指一笔，只记一条待核对，零入账，结算改口', () => {
    const raw = '妇人称过药，收进柜下的竹篓，付清了药钱。他将钱收好，又把留下的药草包拢，避开那几片破叶，搁在臂弯里。\n[选]\n核对账目 :: 趁贺四关门前查问相关账目\n[报]\n决定|卖出部分灵药\n钩子|贺四关门前核账';
    const r = settleTurn(newGameState('xianxia'), raw, { turn: 39 });
    expect(unsettled(r)).toHaveLength(1);
    expect(unsettled(r)[0].raw).toContain('付清了药钱');
    expect(unsettled(r)[0].raw).toContain('他将钱收好');
    expect(r.pending).toHaveLength(1);
    expect(r.candidate.ledger?.entries ?? []).toHaveLength(0);
    expect(r.candidate.stats.wealth).toBe(30);
    expect(r.settlementText).toContain('结算：本轮有成交未入账（金额未知，待核对）');
    expect(r.settlementText).not.toContain('本轮无收支');
    expect(isSettlementMessage(`正文。\n${r.settlementText}`)).toBe(true);
  });
  test('想了想再付清仍算成交', () => {
    const r = settleTurn(newGameState('xianxia'), '他想了想，付清了药钱。\n[报]\n决定|卖出部分灵药', { turn: 1 });
    expect(unsettled(r)).toHaveLength(1);
  });
  test('已报交易覆盖正文完成句，不重复待核对', () => {
    const { state, currency } = setup();
    const r = settleTurn(state, `张飞付清了药钱。\n[报]\n${trade('买', 8, currency)}`, { turn: 1 });
    expect(unsettled(r)).toEqual([]);
    expect(r.candidate.ledger!.entries).toHaveLength(2);
  });
  test('带金额的完成句由 checkProseAmounts 管，不重复记未入账成交', () => {
    const { state, currency } = setup();
    const r = settleTurn(state, `妇人付清了七块${currency}。\n[报]\n决定|卖出部分灵药`, { turn: 1 });
    expect(unsettled(r)).toEqual([]);
    expect(r.pending.some(p => p.reason.includes('正文金额'))).toBe(true);
  });
  test('沉默轮报行作废，覆盖数归零，正文完成句仍有痕迹', () => {
    const r = settleTurn(newGameState('xianxia'), '妇人付清了药钱。\n[报]\n决定|卖出部分灵药', { turn: 1, isSilentInput: true });
    expect(unsettled(r)).toHaveLength(1);
  });
  test('无成交无流水时仍写本轮无收支（旧行为不动）', () => {
    const r = settleTurn(newGameState('xianxia'), '张飞站在山门前，想着下一步到底该怎么走。\n[报]\n钩子|午前寻找送信途径', { turn: 50 });
    expect(r.settlementText).toContain('结算：本轮无收支');
    expect(r.pending).toEqual([]);
  });
});

describe('082 误报防护：50 轮里其余候选句一律不算本轮成交', () => {
  const noFire = (prose: string) => {
    const r = settleTurn(newGameState('xianxia'), `${prose}\n[报]\n钩子|查明二叔灵石去向`, { turn: 1 });
    expect(unsettled(r)).toEqual([]);
  };
  test('追述旧事：二叔灵石给了别人', () => {
    noFire('二叔把灵石给了别人，给谁，为什么给，至今没有说清。');
    noFire('张飞记得他当时的语气，平平的，只说灵石给了别人，像说一件已经办完、也不必再提的事。');
    noFire('家里原有的灵石，二叔给了别人。');
  });
  test('引号内追述：第 13 轮“他收了灵石”', () => {
    noFire('二叔沉默了一会儿，说：“他收了灵石，答应给我几天。”');
  });
  test('先前/定语：第 38 轮与第 42 轮回指第 37 轮那笔卖药', () => {
    noFire('先前卖出去的那部分已经收了，这剩下的药草虽有损伤，药性还在。');
    noFire('卖出去的那部分灵药，价钱与折损都该弄明白。');
  });
  test('设想与问价：第 4 轮、第 32 轮', () => {
    noFire('请人带信若要付钱，付多少，也不能事先作准。');
    noFire('两个价钱他都记得，药草究竟能按哪个价成交，还要有人验过才知道。');
  });
  test('选项说明不是正文：第 25 轮', () => {
    noFire('买整叠薄纸 :: 付钱前需确认价钱和可用张数');
  });
  test('泛述他人：第 24 轮', () => {
    noFire('守山二十年，他见过不少人在山门前摸遍衣袋，掏出灵石时先看旁人的脸；也见过人把钱留下，回头却连病都瞧不起。');
  });
  test('意图不是成交：想付清、要把钱收好', () => {
    noFire('他想把钱收好，等明天再交给二叔。');
    noFire('他要把钱收好，再去找贺四核账。');
  });
  test('checkUnreportedSettledTrades 直调：覆盖数够就不报', () => {
    const st = newGameState('xianxia');
    expect(checkUnreportedSettledTrades('妇人付清了药钱。', st, 1)).toEqual([]);
    expect(checkUnreportedSettledTrades('妇人付清了药钱。', st, 0)).toHaveLength(1);
  });
});

describe('082 已知金额强制交易：报出、入账、余额、重放', () => {
  test('借21→买7→还7→买7卖7：流水 6 行，余额与欠账算对', () => {
    const { state, currency } = setup();
    state.dash.items = [{ name: '灵药', qty: 5, desc: '采来的灵药' }];
    const borrow = settleTurn(state, `[报]\n登场|贺四|坊市收灵药的掌柜\n${trade('借', 21, currency, '下品灵石')}`.replace('张三', '贺四'), { turn: 1 });
    expect(borrow.pending).toEqual([]);
    let acc = readLedgerAccount(borrow.candidate.ledger!.entries, currency, currency);
    expect([acc.cash, acc.debt]).toEqual([121, 21]);
    const buy = settleTurn(borrow.candidate, `[报]\n${trade('买', 7, currency, '灵药')}`.replace('张三', '贺四'), { turn: 2 });
    expect(buy.pending).toEqual([]);
    acc = readLedgerAccount(buy.candidate.ledger!.entries, currency, currency);
    expect([acc.cash, acc.debt]).toEqual([114, 21]);
    const repay = settleTurn(buy.candidate, `[报]\n${trade('还', 7, currency, '下品灵石')}`.replace('张三', '贺四'), { turn: 3 });
    expect(repay.pending).toEqual([]);
    acc = readLedgerAccount(repay.candidate.ledger!.entries, currency, currency);
    expect([acc.cash, acc.debt]).toEqual([107, 14]);
    const sellBack = settleTurn(repay.candidate, `[报]\n${trade('买', 7, currency, '灵药')}`.replace('张三', '贺四') + `\n${trade('卖', 7, currency, '灵药')}`.replace('张三', '贺四'), { turn: 4 });
    expect(sellBack.pending).toEqual([]);
    acc = readLedgerAccount(sellBack.candidate.ledger!.entries, currency, currency);
    expect([acc.cash, acc.debt]).toEqual([107, 14]);
    expect(sellBack.candidate.ledger!.entries).toHaveLength(1 + 5);
    expect(sellBack.settlementText.split('\n').filter(s => s.startsWith('[账]'))).toHaveLength(2);
  });
  test('同句买卖同额：第二笔金额不受上半句方向词干扰（082 模拟 R4）', () => {
    const { state, currency } = setup();
    state.dash.items = [{ name: '灵药', qty: 5, desc: '采来的灵药' }];
    const r = settleTurn(state, `张飞又花七块${currency}买下一份灵药，转手以七块${currency}卖回给贺四。\n[报]\n${trade('买', 7, currency, '灵药')}\n${trade('卖', 7, currency, '灵药')}`, { turn: 1 });
    expect(r.pending).toEqual([]);
    expect(r.candidate.ledger!.entries).toHaveLength(3);
  });
  test('卖未在册不入账（旧 R2 不动）；同轮重放不重复入账', () => {
    const { state, currency } = setup();
    const sell = settleTurn(state, `[报]\n${trade('卖', 7, currency, '灵药')}`.replace('张三', '贺四'), { turn: 1 });
    expect(sell.pending[0].reason).toContain('不在册');
    expect(sell.candidate.ledger!.entries).toHaveLength(1);
    const first = settleTurn(state, `[报]\n${trade('买', 8, currency)}`, { turn: 2 });
    expect(settleTurn(first.candidate, `[报]\n${trade('买', 8, currency)}`, { turn: 2 }).candidate).toEqual(first.candidate);
  });
});
