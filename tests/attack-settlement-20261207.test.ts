// 攻击测试：结算器与保存管线（B 工位，2026-12-07）
// 只新增本文件，不改任何源码。红用例名以 [ATTACK-FAIL] 开头，留在树里作回归锚点；
// 绿用例是已通过的防线。断言口径见 work/next-gen-v2-design-20261206.md §9：
// I1 余额公式、I6 待核对不入账、I7 币种白名单、I8 买卖方向、I9 正文与事实一致、
// I14 沉默不构成授权；另引设计 §2.2（[境]/[角色] 等不许模型报，由程序算）与 §3 核（存在性校验）。
import { describe, expect, test } from 'bun:test';
import { newGameState, type GameState } from '../src/wanshi/types';
import { parseReportLines, settleTurn } from '../src/wanshi/core/settlement';
import { ledgerBalance, debtOutstanding, ledgerCurrencyNames } from '../src/wanshi/core/ledger';
import { BlockParser, newCtx } from '../src/wanshi/protocol/parser';
import { ensureTujian, upsertEntry } from '../src/wanshi/core/tujian';
import { captureTurnHead, loadSaves, activeSlot, saveTurnCandidate } from '../src/wanshi/core/storage';

/* —— localStorage 内存 mock（只供保存冲突三例；须在任何存储调用前就位） —— */
const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (mem.has(k) ? (mem.get(k) as string) : null),
  setItem: (k: string, v: string) => { mem.set(String(k), String(v)); },
  removeItem: (k: string) => { mem.delete(String(k)); },
};

const currencyOf = (st: GameState) => ledgerCurrencyNames(st)[0];
/** 有 100 主币收入的局：买得起 8、买不起 101。 */
const funded = () => {
  const st = newGameState();
  const cur = currencyOf(st);
  st.ledger = { entries: [{ id: 'initial', kind: 'income', amount: 100, currency: cur, desc: '初始收入', turn: 0, at: 0, raw: '初始收入' }] };
  // R2 存在性校验的前置：卖出的丹药/旧剑须在行囊，借贷方钱庄须在册（只补 setup，不改断言）。
  st.dash.items = [
    { name: '丹药', qty: 1, desc: '回气丹' },
    { name: '旧剑', qty: 1, desc: '旧铁剑' },
  ];
  upsertEntry(ensureTujian(st), { name: '钱庄', kind: '宗门', grade: '凡品', desc: '城中钱庄', createdTurn: 0 });
  return { st, cur };
};
const trade = (action: string, party: string, item: string, qty: number, amount: number, currency: string) =>
  `交易|${action}|${party}|${item}|${qty}|${amount}|${currency}`;
const report = (...rows: string[]) => `[报]\n${rows.join('\n')}`;

/* ================= 绿：已通过的防线 ================= */

describe('攻击：结算器防线（绿）', () => {
  test('真实成交：买入账、卖入账、借还销账，余额公式 I1 全程成立', () => {
    const { st, cur } = funded();
    const buy = settleTurn(st, report(trade('买', '张三', '丹药', 1, 8, cur)), { turn: 1 });
    expect(buy.pending).toEqual([]);
    expect(buy.candidate.ledger!.entries).toHaveLength(2);
    expect(ledgerBalance(buy.candidate.ledger!.entries)).toEqual({ [cur]: 92 });
    const sell = settleTurn(buy.candidate, report(trade('卖', '李四', '旧剑', 1, 12, cur)), { turn: 2 });
    expect(ledgerBalance(sell.candidate.ledger!.entries)).toEqual({ [cur]: 104 });
    const borrow = settleTurn(sell.candidate, report(trade('借', '钱庄', '银两', 1, 10, cur)), { turn: 3 });
    expect(debtOutstanding(borrow.candidate.ledger!.entries)).toEqual({ [cur]: 10 });
    expect(ledgerBalance(borrow.candidate.ledger!.entries)).toEqual({ [cur]: 114 });
    const repay = settleTurn(borrow.candidate, report(trade('还', '钱庄', '银两', 1, 10, cur)), { turn: 4 });
    expect(debtOutstanding(repay.candidate.ledger!.entries)).toEqual({ [cur]: 0 });
    expect(ledgerBalance(repay.candidate.ledger!.entries)).toEqual({ [cur]: 104 });
  });

  test('资产不足拒绝：失败行不入账，同 [报] 其余合法行照常入账', () => {
    const { st, cur } = funded();
    const r = settleTurn(st, report(trade('买', '张三', '丹药', 1, 101, cur), trade('买', '张三', '丹药', 1, 8, cur)), { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(r.candidate.ledger!.entries[1].amount).toBe(8);
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('余额不足');
    expect(ledgerBalance(r.candidate.ledger!.entries)).toEqual({ [cur]: 92 });
  });

  test('币种白名单 I7：不在册的币种不入账，近似名也不认', () => {
    const { st, cur } = funded();
    const r = settleTurn(st, report(trade('买', '张三', '丹药', 1, 8, '下品灵石币'), trade('买', '张三', '丹药', 1, 8, cur)), { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(r.pending).toHaveLength(1);
    expect(r.pending[0].reason).toContain('白名单');
  });

  test('格式错行全数作废：0、负数、小数、前导 0、超安全整数、数量 0 都不入账', () => {
    const { st, cur } = funded();
    const bad = [
      trade('买', '张三', '丹药', 1, 0, cur),
      trade('买', '张三', '丹药', 1, -5, cur),
      `交易|买|张三|丹药|1|8.5|${cur}`,
      `交易|买|张三|丹药|1|08|${cur}`,
      `交易|买|张三|丹药|1|99999999999999999999|${cur}`,
      trade('买', '张三', '丹药', 0, 8, cur),
      '交易|买|张三',
      '决定|去3天',
    ];
    const r = settleTurn(st, report(...bad), { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(r.pending).toHaveLength(bad.length);
    expect(r.ok).toBe(true);
  });

  test('缺少 [报]：空输入与纯正文都不改状态，只记一条事实未知', () => {
    const empty = settleTurn(newGameState(), '', { turn: 1 });
    expect(empty.candidate).toEqual(newGameState());
    expect(empty.pending).toHaveLength(1);
    expect(empty.pending[0].reason).toContain('未知');
    const proseOnly = settleTurn(newGameState(), '山风吹过，他继续赶路。', { turn: 1 });
    expect(proseOnly.candidate).toEqual(newGameState());
    expect(proseOnly.pending).toHaveLength(1);
  });

  test('沉默输入 I14：[报] 行与正文金额全作废，candidate 与原状态逐字节相等', () => {
    const { st, cur } = funded();
    const before = JSON.stringify(st);
    const r = settleTurn(st, `他花了8${cur}。\n${report(trade('买', '张三', '丹药', 1, 8, cur))}`, { turn: 1, isSilentInput: true });
    expect(JSON.stringify(r.candidate)).toBe(before);
    expect(r.pending).toHaveLength(2);
    expect(r.pending[0].reason).toContain('沉默输入');
  });

  test('行序即因果序：余额敏感的买卖两序余额同终态、入账顺序跟行序（095 十一令）', () => {
    // 旧口径是按内容键字母排序，两序候选状态逐字节相同；十一令改为按 [报] 实际因果顺序
    // 结算——余额终态仍相同（都不凭空造钱），但流水入账顺序跟行序走，不再逐字节相同。
    const { st, cur } = funded();
    const a = settleTurn(st, report(trade('买', '张三', '丹药', 1, 95, cur), trade('卖', '李四', '旧剑', 1, 10, cur)), { turn: 1 });
    const b = settleTurn(st, report(trade('卖', '李四', '旧剑', 1, 10, cur), trade('买', '张三', '丹药', 1, 95, cur)), { turn: 1 });
    expect(a.pending).toEqual([]);
    expect(b.pending).toEqual([]);
    expect(ledgerBalance(a.candidate.ledger!.entries)).toEqual({ [cur]: 15 });
    expect(ledgerBalance(b.candidate.ledger!.entries)).toEqual({ [cur]: 15 });
    expect(a.candidate.ledger!.entries.slice(1).map(e => e.kind)).toEqual(['expense', 'income']);
    expect(b.candidate.ledger!.entries.slice(1).map(e => e.kind)).toEqual(['income', 'expense']);
  });

  test('回放重建不重复入账：v2 结算块回放不写状态，旧 [账] 行重放两次只记一次', () => {
    const { st, cur } = funded();
    const settled = settleTurn(st, report(trade('买', '张三', '丹药', 1, 8, cur)), { turn: 1 });
    const msg = `正文。\n${settled.settlementText}`;
    const replay = JSON.parse(JSON.stringify(settled.candidate)) as GameState;
    replay.messages.push({ role: 'user', content: '继续' }, { role: 'assistant', content: msg });
    const before = JSON.stringify(replay);
    new BlockParser(newCtx(replay, 2, true)).push(msg, true);
    expect(JSON.stringify(replay)).toBe(before);
    const legacy = newGameState();
    legacy.messages.push({ role: 'user', content: '继续' }, { role: 'assistant', content: '[账] 收 5 :: 工钱' });
    const replayLegacy = (s: GameState) => new BlockParser(newCtx(s, 1)).push('[账] 收 5 :: 工钱', true);
    replayLegacy(legacy);
    replayLegacy(legacy);
    expect(legacy.ledger!.entries).toHaveLength(1);
    expect(legacy.ledger!.entries[0]).toMatchObject({ kind: 'income', amount: 5 });
  });

  test('旧档兼容：1.3.132 形状（无 ledger/openItems/tujian）进 settleTurn 不炸，交易照余额口径判', () => {
    const raw = newGameState() as unknown as Record<string, unknown>;
    delete raw.ledger; delete raw.openItems; delete raw.tujian;
    const st = raw as unknown as GameState;
    const cur = currencyOf(newGameState());
    const r = settleTurn(st, report(trade('买', '张三', '丹药', 1, 8, cur), '登场|张三|山中弟子', '决定|前往山门'), { turn: 1 });
    expect(r.ok).toBe(true);
    expect(r.pending.map(p => p.reason)).toContain('余额未知，尚无明确收入');
    expect(r.candidate.tujian!.entries['张三']).toMatchObject({ kind: '人物' });
    expect(r.candidate.chronicle['大事记']).toContain('决定|前往山门');
  });

  test('旧档不断链：L1 旧流水 + 三轮新结算，id 唯一、余额公式成立', () => {
    const st = newGameState();
    const cur = currencyOf(st);
    st.ledger = { entries: [
      { id: 'L1:0:#1', kind: 'income', amount: 50, currency: cur, desc: '旧工钱', turn: 0, at: 0, raw: '收 50 :: 旧工钱' },
      { id: 'L1:1:#1', kind: 'expense', amount: 20, currency: cur, desc: '旧花费', turn: 1, at: 0, raw: '支 20 :: 旧花费' },
    ] };
    let s: GameState = st;
    for (let t = 2; t <= 4; t++) s = settleTurn(s, report(trade('买', '张三', '丹药', 1, 5, cur)), { turn: t }).candidate;
    const ids = s.ledger!.entries.map(e => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ledgerBalance(s.ledger!.entries)).toEqual({ [cur]: 15 });
  });

  test('结算器不改输入状态：原状态逐字节不变，改 candidate 不污染原状态', () => {
    const { st, cur } = funded();
    const before = JSON.stringify(st);
    const r = settleTurn(st, report(trade('买', '张三', '丹药', 1, 8, cur)), { turn: 1 });
    expect(JSON.stringify(st)).toBe(before);
    r.candidate.ledger!.entries.push({ id: 'evil', kind: 'income', amount: 999, currency: cur, desc: '篡改', turn: 1, at: 1, raw: '篡改' });
    expect(st.ledger!.entries).toHaveLength(1);
  });

  test('财产维钳制：100 卖出不超 100，0 买入不跌破 0', () => {
    const { st, cur } = funded();
    const rich = JSON.parse(JSON.stringify(st)) as GameState;
    rich.stats.wealth = 100;
    expect(settleTurn(rich, report(trade('卖', '李四', '旧剑', 1, 8, cur)), { turn: 1 }).candidate.stats.wealth).toBe(100);
    const poor = JSON.parse(JSON.stringify(st)) as GameState;
    poor.stats.wealth = 0;
    expect(settleTurn(poor, report(trade('买', '张三', '丹药', 1, 8, cur)), { turn: 1 }).candidate.stats.wealth).toBe(0);
  });

  test('结算器不认 [境]：[境] 行混在原文里不改修行档', () => {
    const r = settleTurn(newGameState(), '[境] 大乘·后期\n[报]\n决定|前往山门', { turn: 1 });
    expect(r.candidate.cultivation).toBeUndefined();
    expect(r.pending).toEqual([]);
  });

  test('保存冲突时 candidate 丢弃：底本被改过就 conflict，磁盘与当前槽一字不动', async () => {
    mem.clear(); loadSaves();
    const st = newGameState();
    const slot = activeSlot()!;
    slot.state = st;
    const head = captureTurnHead(st)!;
    st.stats.wealth = 99; // 轮内底本被另一路改过
    const candidate = JSON.parse(JSON.stringify(st)) as GameState;
    const diskBefore = mem.get('wanshi.saves.v1');
    expect(await saveTurnCandidate(head, st, candidate)).toBe('conflict');
    expect(mem.get('wanshi.saves.v1')).toBe(diskBefore);
    expect(slot.state).toBe(st);
  });

  test('保存冲突时 candidate 丢弃：candidate 就是 current 本体也算冲突', async () => {
    mem.clear(); loadSaves();
    const st = newGameState();
    activeSlot()!.state = st;
    const head = captureTurnHead(st)!;
    expect(await saveTurnCandidate(head, st, st)).toBe('conflict');
  });

  test('保存正常路径：head 未变时 candidate 落盘，槽位指向 candidate', async () => {
    mem.clear(); loadSaves();
    const st = newGameState();
    const slot = activeSlot()!;
    slot.state = st;
    const head = captureTurnHead(st)!;
    const candidate = JSON.parse(JSON.stringify(st)) as GameState;
    candidate.stats.wealth = 31;
    expect(await saveTurnCandidate(head, st, candidate)).toBe('saved');
    expect(slot.state).toBe(candidate);
  });
});

/* ================= 红：已确认 BUG（[ATTACK-FAIL]，不修代码，只留锚点） ================= */

describe('[ATTACK-FAIL] 结算器与保存管线已确认 BUG', () => {
  test('[ATTACK-FAIL] 同一 [报] 内同一交易写两遍，只应记一次（I1/I6，设计§9 重复扣款去重）', () => {
    const { st, cur } = funded();
    const line = trade('买', '张三', '丹药', 1, 8, cur);
    const r = settleTurn(st, report(line, line), { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(2); // 初始 1 + 本轮 1
    expect(r.pending).toEqual([]);
  });

  test('[ATTACK-FAIL] 同一交易两个金额，应冲突进待核对、不入账（I6）', () => {
    const { st, cur } = funded();
    const r = settleTurn(st, report(trade('买', '张三', '丹药', 1, 8, cur), trade('买', '张三', '丹药', 1, 9, cur)), { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(1);
    expect(r.pending).toHaveLength(2);
  });

  test('[ATTACK-FAIL] 失败行占掉序号后子集重试，不应重复入账（I1/I6，设计§9 失败重试不重复入账）', () => {
    const { st, cur } = funded();
    const first = settleTurn(st, report(trade('买', '张三', '丹药', 1, 101, cur), trade('买', '张三', '丹药', 1, 8, cur)), { turn: 2 });
    expect(first.candidate.ledger!.entries).toHaveLength(2);
    const retry = settleTurn(first.candidate, report(trade('买', '张三', '丹药', 1, 8, cur)), { turn: 2 });
    expect(retry.candidate.ledger!.entries).toHaveLength(2);
    expect(retry.pending).toEqual([]);
  });

  test('[ATTACK-FAIL] 两个 [报] 块写同一交易，只应记一次（I1/I6）', () => {
    const { st, cur } = funded();
    const line = trade('买', '张三', '丹药', 1, 8, cur);
    const r = settleTurn(st, `[报]\n${line}\n[选] 继续\n[报]\n${line}`, { turn: 1 });
    expect(r.candidate.ledger!.entries).toHaveLength(2);
    expect(r.pending).toEqual([]);
  });

  test('[ATTACK-FAIL] 卖出从未拥有的物品，不应入账（I1，设计§3 核：存在性校验）', () => {
    const st = newGameState();
    const cur = currencyOf(st);
    const r = settleTurn(st, report(trade('卖', '张三', '九转金丹', 1, 9999, cur)), { turn: 1 });
    expect(r.candidate.ledger?.entries ?? []).toEqual([]);
    expect(r.pending).toHaveLength(1);
    expect(r.candidate.stats.wealth).toBe(st.stats.wealth);
  });

  test('[ATTACK-FAIL] 向从未登记的钱庄凭空借 9999，不应入账（I1，设计§3 核：存在性校验；修法需先定授信口径）', () => {
    const st = newGameState();
    const cur = currencyOf(st);
    const r = settleTurn(st, report(trade('借', '钱庄', '银两', 1, 9999, cur)), { turn: 1 });
    expect(r.candidate.ledger?.entries ?? []).toEqual([]);
    expect(r.pending).toHaveLength(1);
  });

  test('[ATTACK-FAIL] 正文金额带量词“8块下品灵石”绕过核对，应进待核对（I9）', () => {
    const { st, cur } = funded();
    const r = settleTurn(st, `他花了8块${cur}买下丹药。\n${report(trade('买', '张三', '丹药', 1, 9, cur))}`, { turn: 1 });
    expect(r.pending.some(p => p.reason.includes('正文金额'))).toBe(true);
  });

  test('[ATTACK-FAIL] 正文金额用中文数字“八下品灵石”绕过核对，应进待核对（I9）', () => {
    const { st, cur } = funded();
    const r = settleTurn(st, `他花了八${cur}买下丹药。\n${report(trade('买', '张三', '丹药', 1, 9, cur))}`, { turn: 1 });
    expect(r.pending.some(p => p.reason.includes('正文金额'))).toBe(true);
  });

  test('[ATTACK-FAIL] 正文说花钱、账记收入，方向错配应进待核对（I9）', () => {
    const { st, cur } = funded();
    const r = settleTurn(st, `他花了8${cur}买下丹药。\n${report(trade('卖', '张三', '丹药', 1, 8, cur))}`, { turn: 1 });
    expect(r.pending.some(p => p.reason.includes('正文金额'))).toBe(true);
  });

  test('[ATTACK-FAIL] [境] 一行从炼气跳到大乘，不应接受（设计§2.2：[境] 不许模型报）', () => {
    const st = newGameState();
    st.phase = 'life';
    st.cultivation = { realm: '炼气', realmTier: '一层', updatedAtTurn: 0 };
    const eventsBefore = st.eventLog?.events.length ?? 0;
    new BlockParser(newCtx(st)).push('[境] 大乘·后期', true);
    expect(st.cultivation?.realm).toBe('炼气');
    expect(st.eventLog?.events.length ?? 0).toBe(eventsBefore);
  });

  test('[ATTACK-FAIL] 登场 __proto__ 不应改写图鉴原型（注册安全；应进待核对或安全落册）', () => {
    const st = newGameState();
    const r = settleTurn(st, '[报]\n登场|__proto__|山中弟子', { turn: 1 });
    // R5：__proto__ 被拒进待核对，图鉴根本没建（candidate.tujian 为空），原型无从被改写。
    const entries = (r.candidate.tujian?.entries ?? {}) as Record<string, unknown>;
    expect(Object.getPrototypeOf(entries)).toBe(Object.prototype);
    expect(r.pending.length === 1 || Object.hasOwn(entries, '__proto__')).toBe(true);
  });

  test('[ATTACK-FAIL] 登场撞已在册的非人物条目名，不应静默吞掉（核步骤须有交代：落地或进待核对）', () => {
    const st = newGameState();
    const cur = currencyOf(st);
    const r = settleTurn(st, report(`登场|${cur}|某人`), { turn: 1 });
    expect(r.pending).toHaveLength(1);
  });

  test('[ATTACK-FAIL] 旧路 [账] 凭空收 9999 不应入账（I1，设计§3 核：收入须有依据）', () => {
    const st = newGameState();
    st.phase = 'life';
    new BlockParser(newCtx(st)).push('[账] 收 9999 :: 捡到', true);
    expect(st.ledger?.entries ?? []).toEqual([]);
    expect(st.ledger?.pending?.length ?? 0).toBe(1);
  });
});
