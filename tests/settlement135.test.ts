import { describe, expect, test } from 'bun:test';
import { newGameState } from '../src/wanshi/types';
import { parseReportLines, settleTurn, checkProseAmounts } from '../src/wanshi/core/settlement';
import { ledgerBalance, ledgerCurrencyNames } from '../src/wanshi/core/ledger';

const setup = () => {
  const state = newGameState();
  const currency = ledgerCurrencyNames(state)[0];
  state.ledger = { entries: [{ id: 'initial', kind: 'income', amount: 100, currency, desc: '初始收入', turn: 0, at: 0, raw: '初始收入' }] };
  return { state, currency };
};
const trade = (action: string, amount: number, currency: string) => `交易|${action}|张三|丹药|1|${amount}|${currency}`;

describe('结算事实', () => {
  test('沉默输入的合法决定、合法交易及坏行均待核对，候选状态不变', () => {
    const { state, currency } = setup();
    const before = structuredClone(state);
    const rows = ['决定|前往山门', trade('买', 8, currency), '交易|坏行'];
    const result = settleTurn(state, `[报]\n${rows.join('\n')}`, { turn: 1, isSilentInput: true });
    expect(result.ok).toBe(true);
    expect(result.candidate).toEqual(before);
    expect(result.pending).toHaveLength(3);
    expect(result.pending.map(item => item.raw).sort()).toEqual([...rows].sort());
    expect(result.pending.every(item => item.reason.includes('沉默输入'))).toBe(true);
  });
  test('成交入账，财产减一，其余四维和原状态不变', () => {
    const { state, currency } = setup();
    const result = settleTurn(state, `花费8${currency}\n[报]\n${trade('买', 8, currency)}`, { turn: 1 });
    expect(result.pending).toEqual([]);
    // R1：操作号改内容键（L2:{turn}:{内容哈希}），不再是序号 L2:1:#1；形状与确定性照旧断言。
    expect(result.candidate.ledger!.entries[1]).toMatchObject({ id: expect.stringMatching(/^L2:1:[0-9a-z]+$/), kind: 'expense', amount: 8, currency });
    expect(result.candidate.ledger!.entries[1].id).not.toBe('L2:1:#1');
    expect(result.candidate.stats).toEqual({ ...state.stats, wealth: state.stats.wealth - 1 });
    expect(state.ledger!.entries).toHaveLength(1);
  });
  test('余额不足不入账', () => {
    const { state, currency } = setup();
    const result = settleTurn(state, `[报]\n${trade('买', 101, currency)}`, { turn: 1 });
    expect(result.candidate).toEqual(state);
    expect(result.pending[0].reason).toContain('余额不足');
  });
  test('同号重试去重，改金额待核对', () => {
    const { state, currency } = setup();
    const first = settleTurn(state, `[报]\n${trade('买', 8, currency)}`, { turn: 2 });
    const retry = settleTurn(first.candidate, `[报]\n${trade('买', 8, currency)}`, { turn: 2 });
    expect(retry.candidate).toEqual(first.candidate);
    const conflict = settleTurn(first.candidate, `[报]\n${trade('买', 9, currency)}`, { turn: 2 });
    expect(conflict.candidate).toEqual(first.candidate);
    expect(conflict.pending[0].reason).toContain('冲突');
  });
  test('失败重试后成功，再试不重复', () => {
    const { state, currency } = setup();
    const raw = `[报]\n${trade('买', 8, currency)}`;
    const discarded = settleTurn(state, raw, { turn: 3 });
    const saved = settleTurn(state, raw, { turn: 3 });
    expect(saved.candidate).toEqual(discarded.candidate);
    expect(settleTurn(saved.candidate, raw, { turn: 3 }).candidate).toEqual(saved.candidate);
  });
  test('漏报不改变状态', () => {
    const state = newGameState(), result = settleTurn(state, '正文', { turn: 1 });
    expect(result.candidate).toEqual(state);
    expect(result.pending[0].reason).toContain('未知');
  });
  test('正文矛盾仍以报入账并标记', () => {
    const { state, currency } = setup();
    const result = settleTurn(state, `花费9${currency}\n[报]\n${trade('买', 8, currency)}`, { turn: 1 });
    expect(result.candidate.ledger!.entries[1].amount).toBe(8);
    expect(result.pending[0].reason).toContain('正文金额');
  });
  test('块标题之后的正文也核对', () => {
    const { state, currency } = setup();
    const result = settleTurn(state, `[选]\n继续前行，花费9${currency}\n[报]\n${trade('买', 8, currency)}`, { turn: 1 });
    expect(result.pending.some(p => p.raw === `9${currency}`)).toBe(true);
  });
  test('行序即因果序：同组行换序，余额终态相同、入账顺序跟行序（095 十一令）', () => {
    // 旧口径是按内容键字母排序，行序换了候选状态逐字节相同；十一令改为按 [报] 实际因果
    // 顺序结算——余额终态仍相同（都不凭空造钱），但流水入账顺序跟行序走，不再逐字节相同。
    // 存在性校验是本轮预扫（买入的货同轮卖也认），与行序无关，所以两序都全入账。
    const { state, currency } = setup();
    const rows = [trade('买', 8, currency), trade('卖', 12, currency), '决定|前往山门', '承诺|守护同伴'];
    const forward = settleTurn(state, `[报]\n${rows.join('\n')}`, { turn: 4 });
    expect(forward.pending).toEqual([]);
    expect(ledgerBalance(forward.candidate.ledger!.entries)).toEqual({ [currency]: 104 });
    expect(forward.candidate.ledger!.entries.slice(1).map(e => e.kind)).toEqual(['expense', 'income']);
    const reversed = settleTurn(state, `[报]\n${[...rows].reverse().join('\n')}`, { turn: 4 });
    expect(reversed.pending).toEqual([]);
    expect(ledgerBalance(reversed.candidate.ledger!.entries)).toEqual({ [currency]: 104 });
    expect(reversed.candidate.ledger!.entries.slice(1).map(e => e.kind)).toEqual(['income', 'expense']);
  });
  test('I3 流水数量和账行一致，零流水无账行', () => {
    const { state, currency } = setup();
    const result = settleTurn(state, `[报]\n${trade('卖', 8, currency)}\n${trade('买', 4, currency)}`, { turn: 1 });
    expect(result.settlementText.split('\n').filter(s => s.startsWith('[账]'))).toHaveLength(result.candidate.ledger!.entries.length - state.ledger!.entries.length);
    const empty = settleTurn(state, '[报]\n决定|前往山门', { turn: 2 });
    expect(empty.settlementText).toContain('结算：本轮无收支');
    expect(empty.settlementText).not.toContain('[账]');
  });
  test('格式错作废，其他事实照常', () => {
    const result = settleTurn(newGameState(), '[报]\n交易|买|张三\n决定|前往山门', { turn: 1 });
    expect(result.ok).toBe(true);
    expect(result.pending[0].line).toBe(2);
    expect(result.candidate.chronicle['大事记']).toContain('决定|前往山门');
    expect(parseReportLines('[报]\n登场|张三|山中弟子').lines).toHaveLength(1);
    // 082：中文数词是自然描述（三代弟子），不再作废；阿拉伯数字仍作废。
    expect(parseReportLines('[报]\n登场|张三|三代弟子').lines).toHaveLength(1);
    expect(parseReportLines('[报]\n登场|张三|3代弟子').pending).toHaveLength(1);
  });
  test('决定承诺钩子进卷宗，承诺钩子立账并去重', () => {
    const raw = '[报]\n决定|前往山门\n承诺|守护同伴\n钩子|寻找故人';
    const first = settleTurn(newGameState(), raw, { turn: 5 });
    expect(first.candidate.chronicle['大事记'].split('\n')).toHaveLength(3);
    expect(first.candidate.openItems?.map(i => i.kind).sort()).toEqual(['hook', 'promise']);
    expect(settleTurn(first.candidate, raw, { turn: 5 }).candidate).toEqual(first.candidate);
  });
  test('登场注册最低档，在册不动，泛称待核对', () => {
    const first = settleTurn(newGameState(), '[报]\n登场|张三|山中弟子\n登场|路人|过客', { turn: 1 });
    expect(first.candidate.tujian!.entries['张三']).toMatchObject({ kind: '人物', grade: '凡品', desc: '山中弟子' });
    expect(first.pending).toHaveLength(1);
    expect(settleTurn(first.candidate, '[报]\n登场|张三|宗门弟子', { turn: 2 }).candidate).toEqual(first.candidate);
  });
  test('卖未在册物品不入账、同报买入可作获得凭证，币种白名单核对（R2：卖须物品在册）', () => {
    const { state, currency } = setup();
    // BUG 5 修法：单卖未在册的丹药不入账、财产不动，进待核对（理由含“不在册”）；旧预期“卖 8 财产加一”作废。
    const sell = settleTurn(state, `[报]\n${trade('卖', 8, currency)}`, { turn: 1 });
    expect(sell.candidate.stats.wealth).toBe(state.stats.wealth);
    expect(sell.pending).toHaveLength(1);
    expect(sell.pending[0].reason).toContain('不在册');
    expect(sell.candidate.ledger!.entries).toHaveLength(1);
    // 同报买入即获得：买 8 + 卖 8 都入账，净零（买入花 8、卖出得 8）
    const both = settleTurn(state, `[报]\n${trade('卖', 8, currency)}\n${trade('买', 8, currency)}`, { turn: 1 });
    expect(both.pending).toEqual([]);
    expect(both.candidate.ledger!.entries).toHaveLength(3);
    expect(both.candidate.stats.wealth).toBe(state.stats.wealth);
    expect(settleTurn(state, `[报]\n${trade('卖', 8, '无效币')}`, { turn: 1 }).pending[0].reason).toContain('白名单');
    expect(checkProseAmounts(`付了8${currency}`, [], state)).toHaveLength(1);
  });
  test('多币种反向不动财产维，同向才动；at 取 opts.now', () => {
    const { state, currency } = setup();
    // R2：卖须物品在册——本例本意是财产维方向逻辑，局部给行囊加丹药 1 件，断言不动。
    state.dash.items = [{ name: '丹药', qty: 1, desc: '回气丹' }];
    const second = ledgerCurrencyNames(state)[1];
    const mixed = settleTurn(state, `[报]\n${trade('卖', 8, second)}\n${trade('买', 8, currency)}`, { turn: 1 });
    expect(mixed.candidate.stats.wealth).toBe(state.stats.wealth);
    const same = settleTurn(state, `[报]\n${trade('卖', 8, second)}\n${trade('卖', 8, currency)}`, { turn: 1 });
    expect(same.candidate.stats.wealth).toBe(state.stats.wealth + 1);
    expect(settleTurn(state, `[报]\n${trade('卖', 8, currency)}`, { turn: 1, now: 123456789 }).candidate.ledger!.entries[1].at).toBe(123456789);
  });
});
