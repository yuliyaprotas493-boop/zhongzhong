// 修行系统 · 账目合计：余额/欠账一律计算派生，不持久化，避免双重数据源（A01 设计）
// 币种按条目分组，不做跨币种换算（对齐提示词：兑换率未设定前不擅自兑换）。
// 货币不写死：主币是 AI 经 [货币] 声明的首个货币条目，未声明时为题材首币种，题材也无币种时为空。
import type { GameState, LedgerEntry, LedgerKind, PendingLedgerEntry } from '../types';
import { findGrade, peekTujian } from './tujian';
import { getGenreMeta, isXianxia } from '../text/genreMeta';

/** 货币名合规口径（与账本白名单一致）：1–24 字中文/字母/数字/·/-/_ */
const CURRENCY_NAME_RE = /^[\p{L}\p{N}·_-]{1,24}$/u;
const curOf = (entry: LedgerEntry, fallback = '') => entry.currency || fallback;
const kinds: Record<string, LedgerKind> = { 报销: 'income', 收: 'income', 入: 'income', 支: 'expense', 出: 'expense', 欠: 'debt', 借: 'debt', 赊: 'credit', 还: 'repay', 校: 'adjust', 纠: 'adjust' };
const ledgerKinds = new Set(Object.values(kinds));
const cashDelta = (kind: LedgerKind, amount: number) => kind === 'credit' ? 0 : kind === 'expense' || kind === 'repay' ? -amount : amount;
const debtDelta = (kind: LedgerKind, amount: number) => kind === 'debt' || kind === 'credit' ? amount : kind === 'repay' ? -amount : 0;

/** 现金余额（按币种）：Σincome + Σdebt + Σadjust(带符号) − Σexpense − Σrepay */
export function ledgerBalance(entries: LedgerEntry[], defaultCurrency = ''): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) {
    const c = curOf(e, defaultCurrency);
    out[c] = (Object.hasOwn(out, c) ? out[c] : 0) + cashDelta(e.kind, e.amount);
  }
  return out;
}

/** 未清欠账（按币种）：Σdebt − Σrepay */
export function debtOutstanding(entries: LedgerEntry[], defaultCurrency = ''): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of entries) {
    if (e.kind !== 'debt' && e.kind !== 'credit' && e.kind !== 'repay') continue;
    const c = curOf(e, defaultCurrency);
    out[c] = (Object.hasOwn(out, c) ? out[c] : 0) + debtDelta(e.kind, e.amount);
  }
  return out;
}

/** 已注册且有效的货币条目名（按登记顺序；非仙侠滤掉含“灵石”的名字） */
function registeredCurrencyNames(st: GameState): string[] {
  const reg = peekTujian(st);
  const xianxia = isXianxia(st.genre);
  return Object.values(reg.entries).filter(entry => entry?.kind === '货币' && !entry.archived
    && CURRENCY_NAME_RE.test(entry.name) && !Object.hasOwn(Object.prototype, entry.name)
    && typeof entry.grade === 'string' && Array.isArray(reg.ladders.货币) && findGrade(reg, '货币', entry.grade))
    .map(entry => entry.name).filter(name => xianxia || !name.includes('灵石'));
}

export function ledgerCurrencyNames(st: GameState): string[] {
  return [...new Set<string>([...getGenreMeta(st.genre).currencies, ...registeredCurrencyNames(st)])];
}

/** 本局主币：AI 经 [货币] 声明的首个货币条目；未声明时为题材首币种；题材也无币种时为空 */
export function defaultCurrencyFor(st: GameState): string {
  return registeredCurrencyNames(st)[0] ?? getGenreMeta(st.genre).currencies[0] ?? '';
}

/** 白名单里含“灵石”的币种（精确名优先）：裸字“灵石”的映射目标；没有返回 undefined */
export function stoneCurrencyFor(st: GameState): string | undefined {
  const names = ledgerCurrencyNames(st);
  return names.includes('灵石') ? '灵石' : names.find(name => name.includes('灵石'));
}

export function validLedgerBoundary(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function isPendingLedgerEntry(value: unknown): value is PendingLedgerEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { id, raw, reason, operationId, closedBy } = value as Partial<PendingLedgerEntry>;
  return typeof id === 'string' && typeof raw === 'string' && typeof reason === 'string'
    && (operationId === undefined || typeof operationId === 'string')
    && (closedBy === undefined || typeof closedBy === 'string');
}

/** 088：待核对关闭口子（玩家 UI 与程序共用）。只写 closedBy，不改已结算状态、不删条目、
 * 不碰流水与卷宗。已关闭的再次关闭返回 false，原 closedBy 不动；找不到 id 返回 false。
 * 关闭后 pendingList / 提示词注入（只列 !closedBy）与重放去重（engine 按 id 跳过已存在条目）
 * 都不再列出它，重放不复活。旧档 pending 无 closedBy 时照常列出。 */
export function closePendingEntry(state: GameState, id: string, closedBy = 'player'): boolean {
  const entry = (state.ledger?.pending ?? []).find(e => e.id === id);
  if (!entry || entry.closedBy) return false;
  entry.closedBy = closedBy;
  return true;
}

/** 095：待核对关闭的撤销口子（十一令：关闭不是单向删除，要有反悔）。
 * 只清 closedBy，不改已结算状态、不删条目、不碰流水与卷宗；清完该条重新列入
 * pendingList / 提示词注入。未关闭的、找不到的返回 false。closePendingEntry 的逆操作。 */
export function reopenPendingEntry(state: GameState, id: string): boolean {
  const entry = (state.ledger?.pending ?? []).find(e => e.id === id);
  if (!entry || !entry.closedBy) return false;
  delete entry.closedBy;
  return true;
}

export function parseLedgerRow(raw: string, legacy = false, defaultCurrency = '') {
  const match = /^(报销|[收入支出欠借赊还校纠])\s*([+-]?\d+(?:\.\d+)?)(?:\s*([\p{L}][\p{L}\p{N}·_-]*))?\s*(?:::|：)\s*(.*)$/u.exec(raw);
  if (!match || legacy && match[1] === '赊') return;
  const kind = kinds[match[1]];
  const value = Number(match[2]);
  const amount = kind === 'adjust' ? value : Math.abs(value);
  const currency = match[3] || defaultCurrency;
  const reason = match[4].trim();
  return { kind, amount, currency, reason, amountText: match[2], integer: !match[2].includes('.') };
}

/** 单位归一（2026-12-12 [账] 掉档根治）：模型把币种截短（文钱→文）时，
 * 截短形是白名单币种的唯一前缀才归一到全名；多候选/无候选原样返回，
 * 照旧进待核对，绝不猜。已是白名单全名原样返回。 */
export function normalizeLedgerCurrency(st: GameState, currency: string): string {
  const names = ledgerCurrencyNames(st);
  if (!currency || names.includes(currency)) return currency;
  const hits = names.filter(name => name.startsWith(currency));
  return hits.length === 1 ? hits[0] : currency;
}

export function readLedgerOperation(raw: string, turn: number, ordinal: number, defaultCurrency = '') {
  // 操作号 @N 与 #N 同认（#N 本是摘要承诺/钩子编号，模型混写进 [账] 时
  // 语境无歧义；解析器宽容接住，不逼模型不出错）。
  const tagged = /^[@#]([A-Za-z0-9][A-Za-z0-9_-]{0,31})\s+(.+)$/.exec(raw);
  const row = parseLedgerRow(tagged?.[2] ?? raw, false, defaultCurrency);
  if (!row) return;
  const id = tagged ? `L2:${turn}:@${tagged[1]}` : `L2:${turn}:#${ordinal}`;
  return { ...row, id, turn, raw, desc: row.reason || raw };
}

export function sameLedgerOperation(entry: LedgerEntry, op: Pick<LedgerEntry, 'kind' | 'amount' | 'currency'>): boolean {
  return entry.kind === op.kind && entry.amount === op.amount && entry.currency === op.currency;
}

export function samePendingLedgerOperation(raw: string, op: NonNullable<ReturnType<typeof readLedgerOperation>>, defaultCurrency = ''): boolean {
  const previous = readLedgerOperation(raw, 0, 0, defaultCurrency);
  if (!previous || previous.kind !== op.kind || !(previous.currency === op.currency || op.currency.startsWith(previous.currency)) || !!previous.reason !== !!op.reason) return false;
  if (previous.integer && op.integer && Number.isSafeInteger(previous.amount) && Number.isSafeInteger(op.amount)) {
    return previous.amount === op.amount;
  }
  return previous.amountText === op.amountText;
}

export function readLedgerAccount(entries: readonly LedgerEntry[], currency: string, defaultCurrency = '') {
  let cash = 0;
  let debt = 0;
  let opened = false;
  let exact = true;
  for (const entry of entries) {
    if (curOf(entry, defaultCurrency) !== currency) continue;
    if (!ledgerKinds.has(entry.kind) || !Number.isSafeInteger(entry.amount)
      || (entry.kind !== 'adjust' && entry.amount < 0)) exact = false;
    if (entry.kind === 'income' && entry.amount > 0) opened = true;
    cash += cashDelta(entry.kind, entry.amount);
    debt += debtDelta(entry.kind, entry.amount);
    if (!Number.isSafeInteger(cash) || !Number.isSafeInteger(debt) || debt < 0) exact = false;
  }
  const entriesSafe = exact && debt >= 0;
  // 102（十三令）：只有借款、无经营收入的局，余额不再是“未知”——借来的现金与对应
  // 负债都是已入账的确数，如实显示。仍是未知只剩一种情形：账上没有任何能算出现金或
  // 负债的记录（现金 0、欠账 0、从未有明确收入）。赊购只增债也一样：现金 0 是算出来的，
  // 不是不知道。opened 原样保留，支出口径（ledgerOperationWarning 的“余额未知”）不动。
  const known = entriesSafe && (opened || cash !== 0 || debt !== 0);
  return { cash, debt, opened, exact, balance: known ? cash : undefined };
}

export function ledgerOperationWarning(st: GameState, op: NonNullable<ReturnType<typeof readLedgerOperation>>): string | undefined {
  if (!ledgerCurrencyNames(st).includes(op.currency)) return '币种不在白名单';
  if (!op.integer || !Number.isSafeInteger(op.amount) || op.amount === 0) return '金额须为非零安全整数';
  if (!op.reason) return '缺少交易依据';
  const account = readLedgerAccount(st.ledger?.entries ?? [], op.currency, defaultCurrencyFor(st));
  if (!account.exact || account.debt < 0) return '旧账存在冲突，不能作为结算依据';
  // v1.3.132 P0 交易方向：依据开头的买卖动词与记账方向矛盾时不入账（进待核对）。
  // 只看依据开头的动词，避开“贺四付八块”这类对方作主语的表述；不以买卖动词开头的不判（宁可漏判，不误判）。
  if ((op.kind === 'expense') && /^(卖|售出|卖出)/.test(op.reason)) return '账目方向与交易依据矛盾：依据写的是卖出，记的却是支出';
  if ((op.kind === 'income') && /^(买|购入|购得|买入)/.test(op.reason)) return '账目方向与交易依据矛盾：依据写的是买入，记的却是收入';
  // 095（十一令）：借款增加现金与负债，不算经营收入——借来的现金也能花。
  // 支出只看现金够不够，不再要求“曾有明确收入才开账”：借后买不再被“余额未知”拦；
  // 现金为零且从未有明确收入时，余额仍算未知（旧口径保留，ledger.test.ts 钉住）。
  if ((op.kind === 'expense' || op.kind === 'adjust') && !account.opened && account.cash <= 0) return '余额未知，尚无明确收入';
  if (op.kind === 'repay' && op.amount > account.debt) return '超出未清欠账';
  const cash = account.cash + cashDelta(op.kind, op.amount);
  const debt = account.debt + debtDelta(op.kind, op.amount);
  if (!Number.isSafeInteger(cash) || !Number.isSafeInteger(debt)) return '结余或欠账超出安全整数范围';
  if (cash < 0 && (op.kind === 'expense' || op.kind === 'repay' || op.kind === 'adjust')) return '同币种余额不足';
}

/** 旧路 [账] 收入的可核来源校验（BUG 13；只供 parser.ts [账] live 分支用——
 * 不放进 ledgerOperationWarning，否则 [报] 卖行的对方名也会被卡，误伤合法成交。
 * 口径（2026-12-07 实测后定）：只否决“理由本身就写明是无来源横财”的情形——
 * 白名单式“须点名来源”走不通：既有测试里合法收入的理由（收款、奖金、多一块）
 * 本来就不带可注册的来源名，硬拦会把累计越界、奖金入账等既有行为一并打掉；
 * 词汇白名单也分不清“多一块”（接续记账）与“捡到”（横财），再扩词表只是换个地方漏。
 * 所以本函数只拦风得之财；“收入须点名交易对手才算有来源”是协议层的事（E13 方向），
 * 不是解析器词汇启发式能证明的。不设单笔上限（授信/收入上限是产品决定，未定，不编）。 */
const WINDFALL_RE = /捡|拾|白得|白捡|天上掉|横财|意外|天降|平白|无故|来路不明|来历不明|不知哪来|飞来/u;
export function ledgerIncomeSourceWarning(st: GameState, op: NonNullable<ReturnType<typeof readLedgerOperation>>): string | undefined {
  if (op.kind !== 'income') return undefined;
  const reason = op.reason ?? '';
  if (WINDFALL_RE.test(reason)) return '收入缺少可核来源：风得之财不入账';
  return undefined;
}

export function ledgerMentionCurrencies(st: GameState, text: string): string[] {
  const names = ledgerCurrencyNames(st).sort((left, right) => right.length - left.length);
  let remaining = text;
  const matched = names.filter(name => {
    if (!remaining.includes(name)) return false;
    remaining = remaining.replaceAll(name, ' ');
    return true;
  });
  // 没点名币种、只谈钱：按本局主币算；裸字“灵石”映到白名单里的灵石币种（仙侠默认下品灵石）。
  const fallback = defaultCurrencyFor(st);
  if (isXianxia(st.genre) && !matched.length && /余额|结余|欠账|还债|借贷|买|卖|付款|支付|赊|结账|还款|花费|报酬|工钱|盘缠/.test(remaining)
    && fallback && !matched.includes(fallback)) matched.push(fallback);
  if (isXianxia(st.genre) && /灵石/.test(remaining)) {
    const stone = stoneCurrencyFor(st);
    if (stone && !matched.includes(stone)) matched.push(stone);
  }
  return matched;
}

export function ledgerBalanceConflicts(st: GameState): Map<string, string[]> {
  const currencies = new Set(ledgerCurrencyNames(st));
  const conflicts = new Map<string, string[]>();
  const check = (name: string, value: unknown, source: string) => {
    const currency = name === '灵石' ? (stoneCurrencyFor(st) ?? name) : name;
    if (!currencies.has(currency) || !/^[+-]?\d+(?:\.\d+)?$/.test(String(value).trim())) return;
    const account = readLedgerAccount(st.ledger?.entries ?? [], currency, defaultCurrencyFor(st));
    if (account.balance === Number(value)) return;
    const notes = conflicts.get(currency) ?? [];
    notes.push(`${source}报 ${value}，结构账余额${account.balance ?? '未知'}；只核对，不计入流水`);
    conflicts.set(currency, notes);
  };
  for (const status of Object.values(peekTujian(st).status ?? {})) check(status.name, status.value, '图鉴状态');
  for (const item of st.dash?.items ?? []) check(item.name, item.qty, '行囊');
  return conflicts;
}
