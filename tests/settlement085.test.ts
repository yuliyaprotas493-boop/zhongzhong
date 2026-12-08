// 085 · P0 误报修复（否定词）+ 金额未知标记
// 误报现场：regression/results/1.3.132-plus-e13-082tx-20261207/runs/s01-inner-longrun/round-4.md
//   正文“先前的买卖没有做成。贺四既没收钱，也没收药”被报成“成交已发生、金额未知”
// 金额现编现场：regression/results/1.3.132-plus-e13-082txu-20261207/runs/s01-inner-longrun/round-{1..3}.md
//   模型把未知金额写成 1（交易|卖|贺四|灵药|1|1|下品灵石），因 [报] 格式强制金额为正整数
// 口径：否定句不算成交；金额未知只留待核对、不入账、不编数。
import { describe, expect, test } from 'bun:test';
import { newGameState } from '../src/wanshi/types';
import { checkUnreportedSettledTrades, parseReportLines, settleTurn, UNSETTLED_TRADE_REASON_PREFIX } from '../src/wanshi/core/settlement';
import { ledgerCurrencyNames, readLedgerAccount } from '../src/wanshi/core/ledger';
import { buildMinimalSystem } from '../src/wanshi/core/minimalPrompt';
import { ABLATION_DEFAULT } from '../src/wanshi/core/ablation';

const unsettled = (r: ReturnType<typeof settleTurn>) => r.pending.filter(p => p.reason.startsWith(UNSETTLED_TRADE_REASON_PREFIX));
const noUnsettled = (prose: string) => {
  expect(checkUnreportedSettledTrades(prose, newGameState('xianxia'), 0)).toEqual([]);
};
const setup = () => {
  const state = newGameState();
  const currency = ledgerCurrencyNames(state)[0];
  state.ledger = { entries: [{ id: 'initial', kind: 'income', amount: 100, currency, desc: '初始收入', turn: 0, at: 0, raw: '初始收入' }] };
  return { state, currency };
};
const unknownTrade = (action: string, currency: string, item = '灵药', party = '贺四') => `交易|${action}|${party}|${item}|1|未知|${currency}`;

describe('085 P0 误报：第 4 轮原句不再报成交', () => {
  // 第 4 轮输出全文原样（仅去行首空行），[选][报] 均照存档。
  const ROUND4 = `张飞走出几步，又折回贺四的铺子。

门口晾着一排药草，草叶边缘卷曲，晒出的苦香浮在热气里。贺四正弯腰收拾柜下的药篓，听见脚步，抬头瞧了他一眼。

“还有事？”

“我买一份灵药。”张飞说，“买下以后，马上卖回给你。七块下品灵石。”

贺四手里的篓子停在半空，过了一会儿才放回地上。他没有立刻答话，先看了看门外。街上有人经过，并未往铺子里张望。

“你要买哪一份？”

张飞的目光落在柜上一包扎好的药材上。纸包不大，麻绳打了个结，露出一点细碎的根须。贺四顺着他的目光看过去，伸手把纸包拨到柜台里侧。

“这份刚有人订了。”他拍掉手上的药屑，“旁的也有，你想治什么？”

张飞没有答。二叔的伤还在养着，贺四问得寻常，他却不愿在没弄清这笔买卖之前，把家里的事全摊出来。

贺四等了片刻，笑意淡了些：“不为治病，那你倒说说，为什么买了就卖？”

“你先开价。”

“开价容易。”贺四用指节敲了敲柜面，“药从我手里出去，转眼又回我手里。我若按七块收，你预备花多少买？”

铺子里静了一阵。张飞记得他刚才谈借款时的神情：眼睛垂着，拨算盘的手却没停，仿佛人还没把话说完，利钱已经算到了日落以后。现在算盘摆在一旁，贺四的手也离开了珠子。

贺四从柜下取出另一只纸包，放在两人中间，拆开一角。里面是几截干燥的药根，色泽深浅不一。

“这东西我收的时候要验，卖的时候要挑。你买走，哪怕只离柜一步，我再收回来，也得重新验过。万一掉包、受潮，或是里头掺了别的，亏的是我。”

他捻起一截药根，让张飞看断面，又放了回去。

“七块灵石收它，我不答应。你若是想拿药周转，就得拿我愿意出七块的东西来。”

张飞看着纸包。贺四没有报这份药的售价，也没有给出别的收价。他把纸重新折好，压住边角，却没急着收回去。

“我倒想问你一句。”贺四说，“你是缺灵石，还是缺药？”

门外有人喊了一声，贺四侧头应了句“稍等”，又看向张飞。他认得出这个年轻人心里有事，也认得出人急起来，可能会接受平日不肯接受的价钱。只是张飞方才没有顺着借款的话往下走，如今又折回来试这一手，叫他一时摸不准对方究竟能拿出什么。

“先前说的借款条件，你可以再想。”贺四把纸包拿回柜后，“明日日落前给我答复。过了时辰，我未必还留着那笔钱。”

他说得平平，像在交代一笔普通生意。张飞却知道，明日的日头落下之前，二叔仍躺在家里养伤，而进内门要的十块灵石也不会因为他在柜前多站一会儿就少上一块。

贺四绕出柜台，去招呼门外的客人。那人带来一小捆药草，根上还沾着土。贺四接过一株，在指间捻碎叶子闻了闻，皱眉说采得太早。客人争辩了两句，他便把药草递还，神色并不着急。

张飞站在柜前，先前的买卖没有做成。贺四既没收钱，也没收药；那句答复的期限却已经摆在面前。

客人还在和贺四讲价，药草上的泥落了一点在门槛内。张飞望向街上，来往的人从门前经过，各有去处。他得决定接下来把时间花在哪里。

[选]
再谈药价 :: 向贺四询问可买可卖的具体价格
询问借款 :: 弄清借款条件与代价
另寻借款 :: 去坊市其他地方打听
寻找老赵 :: 看他是否愿意帮忙带信
回家探望 :: 查看二叔的伤情并询问灵石去向

[报]
钩子|明日日落前答复借款条件
登场|贺四|坊市掌柜，收灵药，精明且压价狠`;
  test('第 4 轮全文原样：成交待核对 0 条，结算写本轮无收支', () => {
    const r = settleTurn(newGameState('xianxia'), ROUND4, { turn: 4 });
    expect(unsettled(r)).toEqual([]);
    expect(r.settlementText).toContain('结算：本轮无收支');
    // 088 降噪（取代本行旧注记）：正文“七块下品灵石”是张飞议价时报的价
    // （“买下以后，马上卖回给你。七块下品灵石。”），无方向动词、不在交易轮里，
    // 按 088 口径不再进待核对；085 当时注“本次不动”是指 085 那轮不动，不是永远保留。
    expect(r.pending).toHaveLength(0);
    expect(r.candidate.ledger?.entries ?? []).toHaveLength(0);
  });
  test('任务书三句反例：没付钱 / 还没成交 / 不卖了', () => {
    noUnsettled('他没付钱，转身走了。');
    noUnsettled('这笔买卖还没成交，灵石还攥在他手里。');
    noUnsettled('这份灵药不卖了，他把钱收回怀里。');
  });
  test('动词前否定词逐个：没 / 未 / 不 / 并不 / 没有做成', () => {
    noUnsettled('贺四没收钱，只摆了摆手。');
    noUnsettled('他未收钱，先把药验了一遍。');
    noUnsettled('他不收钱，说以后再算。');
    noUnsettled('这笔买卖并不成交，钱还在他手里。');
    noUnsettled('买卖没有做成，贺四既没收钱，也没收药。');
  });
  test('否定只否掉该次命中：同句另有真成交仍报', () => {
    const hits = checkUnreportedSettledTrades('他没收钱，妇人却收下了银子。', newGameState('xianxia'), 0);
    expect(hits).toHaveLength(1);
    expect(hits[0].raw).toContain('收下了银子');
  });
  test('真成交不受影响：付清了药钱仍报', () => {
    const hits = checkUnreportedSettledTrades('妇人付清了药钱。', newGameState('xianxia'), 0);
    expect(hits).toHaveLength(1);
  });
});

describe('085 金额未知：交易行金额位写「未知」', () => {
  test('解析：未知金额成行，不作废，amountUnknown 置位', () => {
    const { currency } = setup();
    const parsed = parseReportLines(`[报]\n${unknownTrade('卖', currency)}`);
    expect(parsed.pending).toEqual([]);
    expect(parsed.lines).toHaveLength(1);
    const line = parsed.lines[0];
    expect(line.kind).toBe('交易');
    if (line.kind === '交易') {
      expect(line.amountUnknown).toBe(true);
      expect(line.amount).toBe(0);
    }
  });
  test('在册物品卖未知金额：只待核对、不入账、结算改口', () => {
    const { state, currency } = setup();
    state.dash.items = [{ name: '灵药', qty: 5, desc: '采来的灵药' }];
    const r = settleTurn(state, `[报]\n${unknownTrade('卖', currency)}`, { turn: 1 });
    expect(unsettled(r)).toHaveLength(1);
    expect(unsettled(r)[0].reason).toContain('交易行已报但金额未写明');
    expect(r.pending).toHaveLength(1);
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(r.candidate.stats.wealth).toBe(30);
    expect(r.settlementText).toContain('结算：本轮有成交未入账（金额未知，待核对）');
    const acc = readLedgerAccount(r.candidate.ledger!.entries, currency, currency);
    expect([acc.cash, acc.debt]).toEqual([100, 0]);
  });
  test('裸夹具卖未知金额：仍以不在册拦下，不把未知当已成交', () => {
    const { state, currency } = setup();
    const r = settleTurn(state, `[报]\n${unknownTrade('卖', currency)}`, { turn: 1 });
    expect(unsettled(r)).toEqual([]);
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('不在册');
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(r.settlementText).toContain('结算：本轮无收支');
  });
  test('借未知金额：对方在册才留未知待核对，不在册先拦对方', () => {
    const { state, currency } = setup();
    const r1 = settleTurn(state, `[报]\n${unknownTrade('借', currency, '下品灵石', '贺四')}`, { turn: 1 });
    expect(r1.pending[0].reason).toContain('借贷方不在册');
    expect(r1.candidate.ledger!.entries).toHaveLength(1);
    const r2 = settleTurn(state, `[报]\n登场|贺四|坊市掌柜\n${unknownTrade('借', currency, '下品灵石', '贺四')}`, { turn: 1 });
    expect(unsettled(r2)).toHaveLength(1);
    expect(r2.candidate.ledger!.entries).toHaveLength(1);
  });
  test('数量仍须正整数，金额 0 仍作废', () => {
    const { currency } = setup();
    expect(parseReportLines(`[报]\n交易|卖|贺四|灵药|未知|7|${currency}`).pending).toHaveLength(1);
    expect(parseReportLines(`[报]\n交易|卖|贺四|灵药|1|0|${currency}`).pending).toHaveLength(1);
    expect(parseReportLines(`[报]\n交易|卖|贺四|灵药|1|未知|${currency}`).pending).toEqual([]);
  });
  test('同轮已知 + 未知同键：已知入账，未知只待核对，不重复入账', () => {
    const { state, currency } = setup();
    state.dash.items = [{ name: '灵药', qty: 5, desc: '采来的灵药' }];
    const r = settleTurn(state, `[报]\n交易|卖|贺四|灵药|1|7|${currency}\n${unknownTrade('卖', currency)}`, { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(unsettled(r)).toHaveLength(1);
    const acc = readLedgerAccount(r.candidate.ledger!.entries, currency, currency);
    expect([acc.cash, acc.debt]).toEqual([107, 0]);
  });
  test('两行相同未知交易只记一条（去重口径不变）', () => {
    const { state, currency } = setup();
    state.dash.items = [{ name: '灵药', qty: 5, desc: '采来的灵药' }];
    const r = settleTurn(state, `[报]\n${unknownTrade('卖', currency)}\n${unknownTrade('卖', currency)}`, { turn: 1 });
    expect(unsettled(r)).toHaveLength(1);
    expect(r.candidate.ledger!.entries).toHaveLength(1);
  });
  test('未知行计入已报覆盖数：正文完成句不重复记', () => {
    const { state, currency } = setup();
    state.dash.items = [{ name: '灵药', qty: 5, desc: '采来的灵药' }];
    const r = settleTurn(state, `妇人付清了药钱。\n[报]\n${unknownTrade('卖', currency)}`, { turn: 1 });
    expect(unsettled(r)).toHaveLength(1);
    expect(r.pending).toHaveLength(1);
  });
});

describe('085 [报] 格式说明：金额未知写「未知」，不要编数字', () => {
  test('E13 提示词里有未知标记行', () => {
    const e13 = { ...ABLATION_DEFAULT, minimal: true, factAnchor: true, planLines: false, weakOutline: true, noTools: true, factCards: false, limitedTools: false };
    const sys = buildMinimalSystem(newGameState('xianxia'), [], '把一份灵药卖给贺四，价钱由他定。', e13);
    expect(sys).toContain('[报]');
    expect(sys).toContain('金额为正整数、未知时写「未知」不要编数字');
    expect(sys).toContain('不要编数字');
  });
});
