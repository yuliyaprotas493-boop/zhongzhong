import { expect, test } from 'bun:test';
import { appendEvent } from '../src/wanshi/core/eventLog';
import { projectFacts } from '../src/wanshi/core/factCheck';
import { buildGcContext, GC_INTERVAL } from '../src/wanshi/core/gc';
import { defaultCurrencyFor, ledgerBalance, ledgerBalanceConflicts, readLedgerAccount } from '../src/wanshi/core/ledger';
import { buildUserContext, requestContext } from '../src/wanshi/core/prompt';
import { budgetRequest } from '../src/wanshi/core/requestBudget';
import { parseImportText } from '../src/wanshi/core/saveIo';
import { migrateState } from '../src/wanshi/core/storage';
import { ensureTujian, upsertEntry, upsertLadder, upsertStatus } from '../src/wanshi/core/tujian';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { newGameState, type GameState } from '../src/wanshi/types';

function parse(st: GameState, text: string, turn?: number) {
  const ctx = newCtx(st, turn);
  const parser = new BlockParser(ctx);
  parser.push(text.slice(0, 9));
  parser.push(text.slice(9), true);
  parser.commitTx();
  return ctx.blocks.flatMap(block => block.type === 'ledger' ? block.rows : []);
}

const account = (st: GameState, currency?: string) => readLedgerAccount(st.ledger?.entries ?? [], currency ?? defaultCurrencyFor(st), defaultCurrencyFor(st));

test('未开账不是零；支付和校正待核对，负号按规则解释，付清后才显示零', () => {
  const st = newGameState();
  expect(account(st).balance).toBeUndefined();
  const rows = parse(st, '[账] @1 支 1 :: 买药\n[账] @2 校 50 :: 期初补账\n[账] @3 收 -5 :: 工钱\n[账] @4 支 -5 :: 买药');
  expect(rows.slice(0, 2).every(row => row.includes('待核对：余额未知'))).toBe(true);
  expect(st.ledger?.pending?.map(entry => entry.raw)).toEqual(['@1 支 1 :: 买药', '@2 校 50 :: 期初补账']);
  expect(st.ledger?.entries.map(entry => entry.amount)).toEqual([5, 5]);
  expect(account(st).balance).toBe(0);
});

test('稳定幕序与操作号去重，同文不同号分别记账，相同号改金额留待核对', () => {
  const st = newGameState();
  st.messages.push({ role: 'user', content: '卖两份药' });
  const text = '[账] @1 收 5 :: 卖药\n[账] @1 收 5 :: 改写说明\n[账] @2 收 5 :: 卖药\n[账] @2 收 8 :: 冲突';
  const rows = parse(st, text);
  expect(rows[1]).toContain('重复上报');
  expect(rows[3]).toContain('待核对：操作编号冲突');
  expect(st.ledger?.entries.map(entry => entry.id)).toEqual(['L2:1:@1', 'L2:1:@2']);
  expect(account(st).balance).toBe(10);
  expect(parse(st, text)[3]).toContain('操作编号冲突');
  expect(st.ledger?.pending).toHaveLength(1);
  st.messages.push({ role: 'assistant', content: text }, { role: 'user', content: '再卖药' });
  parse(st, '[账] @1 收 5 :: 卖药');
  expect(st.ledger?.entries.at(-1)?.id).toBe('L2:3:@1');
  expect(account(st).balance).toBe(15);
});

test('白名单读取图鉴正名与有效品阶，不接受物品、别名或已下架货币', () => {
  const st = newGameState();
  const reg = ensureTujian(st);
  upsertLadder(reg, '货币', { name: '凡品', rank: 1, color: '#000', tiers: ['下品'] });
  upsertEntry(reg, { name: '宗门钱', kind: '货币', grade: '凡品·下品', desc: '宗门通货', aliases: ['幻币'] });
  const rows = parse(st, '[账] 收 3 幻币 :: 工钱\n[账] 收 4 宗门钱 :: 工钱\n[账] 支 1 上品灵石 :: 买药');
  expect(rows[0]).toContain('币种不在白名单');
  expect(rows[2]).toContain('余额未知');
  expect(st.ledger?.pending?.[0]).toMatchObject({ raw: '收 3 幻币 :: 工钱', reason: '币种不在白名单' });
  expect(account(st, '宗门钱').balance).toBe(4);
  reg.entries['宗门钱'].archived = true;
  expect(parse(st, '[账] @4 收 1 宗门钱 :: 工钱')[0]).toContain('币种不在白名单');
});

test('错误 JSON、零、小数、越界金额按原文留待核对，包含累计越界', () => {
  const st = newGameState();
  const invalid = ['{"amount":+10}', '收 2.0 :: 小数', '收 0 :: 零', '收 1e2 :: 指数', '收 9007199254740992 :: 越界'];
  const rows = parse(st, invalid.map(row => '[账] ' + row).join('\n'));
  expect(rows.every((row, index) => row.startsWith(invalid[index]) && row.includes('待核对：'))).toBe(true);
  expect(st.ledger?.pending?.map(entry => entry.raw)).toEqual(invalid);
  expect(st.ledger?.entries).toEqual([]);
  st.messages.push({ role: 'assistant', content: invalid.map(row => '[账] ' + row).join('\n') }, { role: 'user', content: '继续' });
  const maxRows = parse(st, '[账] @1 收 9007199254740991 :: 收款\n[账] @2 收 1 :: 多一块');
  expect(maxRows[1]).toContain('超出安全整数范围');
  expect(st.ledger?.pending?.at(-1)?.raw).toBe('@2 收 1 :: 多一块');
  expect(account(st).balance).toBe(Number.MAX_SAFE_INTEGER);
});

test('现金不足、超还提示待核对，赊购和借款仍须显式记账，借来的现金能花（095 十一令）', () => {
  const st = newGameState();
  // 095：借款增加现金与负债，不算经营收入——@3 借入 2 块后现金是 2，@4 支 1 不再被
  // “余额未知”拦（旧口径是开账前一律不执行普通支付）；现金为零且无明确收入时仍未知（@1）。
  const rows = parse(st, '[账] @1 支 1 :: 未开账\n[账] @2 赊 3 :: 药师同意赊药\n[账] @3 欠 2 :: 向掌柜借入\n[账] @4 支 1 :: 借来的钱花掉\n[账] @5 收 3 :: 工钱\n[账] @6 支 6 :: 超余额\n[账] @7 还 6 :: 超欠账\n[账] @8 还 4 :: 还一部分');
  expect(rows[0]).toContain('余额未知');
  expect(rows[3]).not.toContain('待核对');
  expect(rows[5]).toContain('余额不足');
  expect(rows[6]).toContain('超出未清欠账');
  expect(st.ledger?.pending).toHaveLength(3);
  expect(account(st)).toMatchObject({ balance: 0, debt: 1 });
});

test('只有待核对的现代幕重载仍带原原因，不回填，旧账金额不变', () => {
  const st = newGameState();
  parse(st, '[账] 收 2.5 :: 旧收入', 0);
  const oldEntry = st.ledger?.entries[0];
  st.messages.push({ role: 'assistant', content: '[账] 收 2.5 :: 旧收入' }, { role: 'user', content: '支付' });
  const text = '[账] 支 1 :: 旧账精度冲突';
  expect(parse(st, text)[0]).toContain('旧账存在冲突');
  st.messages.push({ role: 'assistant', content: text });
  const loaded = migrateState(JSON.parse(JSON.stringify(st)));
  expect(parse(loaded, text, 2)[0]).toContain('待核对：旧账存在冲突');
  expect(loaded.ledger?.entries).toEqual([oldEntry]);
  expect(loaded.ledger?.pending).toEqual(st.ledger?.pending);
  expect(ledgerBalance(loaded.ledger!.entries)['下品灵石']).toBe(2.5);
});

test('图鉴和行囊冲突只供核对，请求摘要只带相关币种', () => {
  const st = newGameState();
  parse(st, '[账] 收 5 :: 工钱\n[账] 收 3 上品灵石 :: 奖金\n[背包] 行囊::下品灵石:88:账实不符');
  upsertStatus(ensureTujian(st), { name: '灵石', value: '120' });
  expect(appendEvent(st, { kind: 'item_transfer', entities: ['下品灵石'], summary: '主角获得灵石', turn: 1, importance: 2, source: 'ai' }).ok).toBe(true);
  while (st.messages.length < GC_INTERVAL) st.messages.push({ role: 'assistant', content: '正文' });
  expect(projectFacts(st).find(fact => fact.subject === '下品灵石')?.currentNote).toContain('图鉴状态报 120');
  expect(buildGcContext(st)).toContain('行囊报 88，结构账余额5');
  const ledgerLines = (focus: string) => requestContext(st, false, 'A', focus, '', []).tiers.find(tier => tier.key === 'ledger')?.lines;
  expect(ledgerLines('打坐')).toEqual([]);
  expect(ledgerLines('拿上品灵石付款')).toEqual(['上品灵石：余额 3；未清欠账 0']);
  expect(account(st).balance).toBe(5);
});

test('存档保留待核对记录和边界，并拒绝非法边界', () => {
  const st = newGameState();
  st.messages.push({ role: 'user', content: '买药' });
  const text = '[账] 支 1 :: 买药';
  parse(st, text);
  st.messages.push({ role: 'assistant', content: text });
  const restored = parseImportText(JSON.stringify(st));
  expect(restored.ok).toBe(true);
  expect(restored.state?.ledger).toEqual(st.ledger);
  expect(restored.state?.ledger?.checkedFromTurn).toBe(1);
  expect(parse(restored.state!, text, 1)[0]).toBe('支 1 :: 买药（待核对：余额未知，尚无明确收入）');
  expect(restored.state!.ledger!.entries).toEqual([]);
  expect(parseImportText(JSON.stringify({ ...st, ledger: { entries: [], checkedFromTurn: -1 } })).ok).toBe(false);
});

test('下一轮无关输入也带待核对提示，AI 可改付、赊购或取消，核销后不再提示', () => {
  const st = newGameState();
  st.messages.push({ role: 'user', content: '买药' });
  const original = '[账] @1 收 5 :: 卖药\n[账] @2 支 8 :: 药钱\n[账] @3 支 6 :: 丹钱\n[账] @4 支 9 :: 买符';
  parse(st, original);
  st.messages.push({ role: 'assistant', content: original }, { role: 'user', content: '继续' });
  const pendingPrompt = (full: boolean, state = st) => {
    const context = requestContext(state, full, 'A', '继续', original, []);
    return budgetRequest({}, context, [], []).systemText;
  };
  for (const full of [false, true]) {
    expect(pendingPrompt(full)).toContain('L2:1:!2｜待核对：同币种余额不足｜[账] @2 支 8 :: 药钱');
  }
  const correction = '[账] @1 支 2 :: 药师同意减价\n[账] 核销 L2:1:!2 :: 改付两枚\n[账] @2 赊 6 :: 丹师同意赊账\n[账] 核销 L2:1:!3 :: 改为赊购\n[账] 核销 L2:1:!4 :: 取消买符';
  expect(parse(st, correction).filter(row => row.includes('已核销'))).toHaveLength(3);
  expect(account(st)).toMatchObject({ balance: 3, debt: 6 });
  expect(st.ledger?.pending?.map(entry => entry.raw)).toEqual(['@2 支 8 :: 药钱', '@3 支 6 :: 丹钱', '@4 支 9 :: 买符']);
  expect(pendingPrompt(false)).not.toContain('灵石待核对');
  st.messages.push({ role: 'assistant', content: correction });
  const loaded = migrateState(JSON.parse(JSON.stringify(st)));
  expect(parse(loaded, original, 1)[1]).toContain('待核对：同币种余额不足；已核销');
  expect(parse(loaded, correction, 3)).toEqual(correction.split('\n').map(line => line.slice(4) + (line.includes('核销') ? '（已核销）' : '')));
  expect(loaded.ledger).toEqual(st.ledger);
  expect(pendingPrompt(true, loaded)).not.toContain('灵石待核对');
});

test.each(['付钱请桑岚验药花费两块下品灵石', '交 3 枚上品灵石作押金', '花十二灵石买药', '2枚中品灵石付给药师'])(
  '没写账时提示主持核对玩家原文：%s', selected => {
    const st = newGameState();
    const assistant = '桑岚说可以验药。';
    const user = buildUserContext(selected, st);
    st.messages.push({ role: 'assistant', content: assistant }, { role: 'user', content: user });
    for (const full of [false, true]) {
      const context = requestContext(st, full, 'A', selected, assistant, []);
      const lines = [`${selected}｜本轮正文未见相应 [账]，由主持决定改付、赊欠或取消`];
      expect(context.tiers.find(tier => tier.key === 'unsettledCost')?.lines).toEqual(lines);
      expect(budgetRequest({}, context, st.messages, []).injected.unsettledCost).toContain(lines[0]);
    }
    expect(st.ledger).toEqual(newGameState().ledger);
  },
);

test('已有账块或玩家换了选择时，花费核对提示自清', () => {
  const st = newGameState();
  const selected = '付两块灵石验药';
  const context = () => requestContext(st, false, 'A', '', '', []).tiers.find(tier => tier.key === 'unsettledCost')?.lines;
  st.messages.push({ role: 'assistant', content: '桑岚收下灵石。\n  [账] 支 2 :: 验药' }, { role: 'user', content: buildUserContext(selected, st) });
  expect(context()).toEqual([]);
  st.messages.push({ role: 'assistant', content: '她推回药盒。' },
    { role: 'user', content: JSON.stringify({ 玩家输入: '去花园捡两块灵石', 最近决定: [selected] }) });
  expect(context()).toEqual([]);
});

test('同幕待核对按操作号去重，越界金额不因浮点舍入误并', () => {
  const st = newGameState();
  const original = '[账] @1 收 9007199254740992 :: 工钱\n[账] @1 收 9007199254740992 :: 重报\n[账] @2 收 9007199254740992 :: 工钱\n[账] @1 收 9007199254740993 :: 冲突';
  const rows = parse(st, original);
  expect(rows[1]).toContain('重复上报');
  expect(rows[3]).toContain('待核对：操作编号冲突');
  expect(st.ledger?.pending?.map(entry => entry.id)).toEqual(['L2:0:!1', 'L2:0:!3', 'L2:0:!4']);
  expect(parse(st, original, 0)).toEqual(rows);
});

test('上一版硬拒的历史行不回填，也不伪造待核对原因', () => {
  const st = newGameState();
  st.ledger = { entries: [], checkedFromTurn: 1 };
  expect(parse(st, '[账] 支 1 :: 买药', 1)).toEqual(['支 1 :: 买药（历史记录未结算）']);
  expect(st.ledger).toEqual({ entries: [], checkedFromTurn: 1 });
});

test('[货币] 声明即登记：新币种进白名单，主币跟着声明走', () => {
  const st = newGameState('wuxia');
  expect(defaultCurrencyFor(st)).toBe('文钱');
  const rows = parse(st, '[货币] 金铢 :: 1 金铢 = 100 铜钱\n[账] @1 收 80 :: 卖药\n[账] @2 收 5 金铢 :: 卖玉');
  expect(rows[0]).toContain('货币已登记：金铢');
  expect(st.ledger?.entries.map(entry => entry.currency)).toEqual(['金铢', '金铢']);
  expect(defaultCurrencyFor(st)).toBe('金铢');
  expect(account(st, '金铢').balance).toBe(85);
  expect(account(st, '文钱').balance).toBeUndefined();
  expect(account(st, '下品灵石').balance).toBeUndefined();
});

test('[货币] 已在册的不覆盖，名字不合规的不登记', () => {
  const st = newGameState('wuxia');
  parse(st, '[货币] 金铢 :: 1 金铢 = 100 铜钱');
  expect(ensureTujian(st).entries['金铢']?.desc).toBe('1 金铢 = 100 铜钱');
  const rows = parse(st, '[货币] 金铢 :: 1 金铢 = 999 铜钱\n[货币] 下品灵石 :: 仙侠货币\n[货币] 金铢、银锭 :: 两个名字');
  expect(rows[0]).toContain('货币已登记：金铢（已在册）');
  expect(ensureTujian(st).entries['金铢']?.desc).toBe('1 金铢 = 100 铜钱');
  expect(ensureTujian(st).entries['下品灵石']).toBeUndefined();
  expect(rows.some(row => row.includes('货币未登记'))).toBe(true);
  expect(defaultCurrencyFor(st)).toBe('金铢');
});

test('[货币] 未声明的新币种先待核对，声明后换号可再报', () => {
  const st = newGameState('wuxia');
  expect(parse(st, '[账] @1 收 5 金铢 :: 卖玉')[0]).toContain('币种不在白名单');
  expect(st.ledger?.entries).toEqual([]);
  parse(st, '[货币] 金铢 :: 1 金铢 = 100 铜钱');
  expect(parse(st, '[账] @2 收 5 金铢 :: 卖玉')[0]).not.toContain('待核对');
  expect(st.ledger?.entries.map(entry => entry.currency)).toEqual(['金铢']);
});

test('武侠缺币种的 [账] 行默认文钱，仙侠旧档灵石继续有效', () => {
  const st = newGameState('wuxia');
  parse(st, '[账] @1 收 80 :: 卖药\n[账] @2 收 50 银两 :: 卖玉\n[账] @3 支 30 银两 :: 买药');
  expect(st.ledger?.entries.map(entry => entry.currency)).toEqual(['文钱', '银两', '银两']);
  expect(account(st, '文钱').balance).toBe(80);
  expect(account(st, '银两').balance).toBe(20);
  expect(account(st, '下品灵石').balance).toBeUndefined();
  const old = newGameState();
  parse(old, '[账] @1 收 5 :: 工钱');
  expect(old.ledger?.entries[0]?.currency).toBe('下品灵石');
  expect(account(old).balance).toBe(5);
});

test('非仙侠不把裸字“灵石”映到下品灵石', () => {
  const st = newGameState('wuxia');
  parse(st, '[账] @1 收 80 :: 卖药');
  upsertStatus(ensureTujian(st), { name: '灵石', value: '120' });
  expect(ledgerBalanceConflicts(st).size).toBe(0);
  expect(ledgerBalanceConflicts(st).has('下品灵石')).toBe(false);
});

test('武侠旧账回放：声明新币种后，缺币种旧行不重复入账', () => {
  const st = newGameState('wuxia');
  parse(st, '[账] 收 80 :: 卖药');
  expect(st.ledger?.entries).toHaveLength(1);
  expect(st.ledger?.entries[0]?.currency).toBe('文钱');
  parse(st, '[货币] 金铢 :: 1 金铢 = 100 铜钱');
  st.ledger!.checkedFromTurn = 1;
  parse(st, '[账] 收 80 :: 卖药', 0);
  expect(st.ledger?.entries).toHaveLength(1);
  expect(st.ledger?.entries[0]?.currency).toBe('文钱');
});
