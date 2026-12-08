/**
 * [报] 每行一个事实；交易|买/卖/借/还/押/赎|对方|物品|数量|金额|币种。
 * 102 货物交割 P0：同一笔交易里的钱、货、债同一事务结算——买入账即行囊 +qty，
 * 卖入账即行囊 −qty，任何一样失败整行回滚，不许半笔入账。押/赎只动抵押登记，不动钱。
 * 回放幂等：仅由调用方在流式轮次触发；本模块不读取历史消息、不重算旧轮。
 * 本模块所有问题均降为待核对，ok 恒为 true；不可保存的硬冲突由上游决定。
 * 财产维：按币种分别算现金净变，只有全部非零净变同向时才按方向 ±1；多币种反向时不动（币种间无兑换率，不可比）。
 * 流水 at：默认记 turn（测试确定性）；生产调用方须传 opts.now（真实时间戳），与 parser.ts 的 Date.now() 口径一致。
 */
import type { GameState, LedgerEntry } from '../types';
import { defaultCurrencyFor, ledgerCurrencyNames, ledgerOperationWarning, readLedgerOperation, sameLedgerOperation } from './ledger';
import { ensureTujian, peekTujian, upsertEntry } from './tujian';
import { registerableName } from './characterRegistration';
import { parseOpenItemField } from './openItems';

export type ReportLine = { kind: '决定' | '承诺' | '钩子'; text: string; line: number; raw: string }
  | { kind: '交易'; action: '买' | '卖' | '借' | '还' | '押' | '赎'; party: string; item: string; quantity: number; amount: number; amountUnknown?: boolean; currency: string; line: number; raw: string }
  | { kind: '登场'; name: string; identity: string; line: number; raw: string };
/** 现金交易行（买/卖/借/还）：押/赎不走现金口，见 applyPledgeLine。
 * 注意不能写 Extract<ReportLine, { action: '买' | '卖' | '借' | '还' }>——原 variant 的
 * action 是 6 元并集，不满足窄化模式，Extract 会抽出 never；交叉类型才收窄得住。 */
export type CashTradeLine = Extract<ReportLine, { kind: '交易' }> & { action: '买' | '卖' | '借' | '还' };
export type SettlementPending = { line?: number; raw: string; reason: string };
export type ParsedReport = { lines: ReportLine[]; pending: SettlementPending[]; found: boolean };
const positive = (s: string) => /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s));
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const key = (line: ReportLine) => line.kind === '交易' ? [line.kind, line.action, line.party, line.item, String(line.quantity), line.amountUnknown ? '未知' : String(line.amount), line.currency].map(norm).join('|') : line.kind === '登场' ? [line.kind, line.name, line.identity].map(norm).join('|') : [line.kind, line.text].map(norm).join('|');
/** 内容哈希（djb2，base36）：与 parser.ts ledgerHash 同口径的确定性哈希，无随机、无时间。
 * 回放幂等：同一 turn 同一内容算出同一操作号，重放即命中已存在 id 而跳过，不重复入账。 */
const contentHash = (s: string): string => {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
};
const contentId = (line: Extract<ReportLine, { kind: '交易' }>, turn: number) => `L2:${turn}:${contentHash(key(line))}`;
/** 粗键：动作|对方|物品|数量|币种（不含金额）——同一交易报出两个金额时判冲突用。 */
const coarseKey = (line: Extract<ReportLine, { kind: '交易' }>) => [line.action, line.party, line.item, String(line.quantity), line.currency].map(norm).join('|');
const KIND_ACTION = { income: '卖', expense: '买', debt: '借', repay: '还' } as const;
/** 从已存流水反推粗键：desc 形如“向{对方}{动作}{物品}x{数量}”；旧格式解析不出时返回 null，不参与冲突判定。 */
function coarseKeyFromEntry(e: LedgerEntry): string | null {
  const action = KIND_ACTION[e.kind as keyof typeof KIND_ACTION];
  if (!action) return null;
  const m = /^向(.+?)(买|卖|借|还)(.+?)x(\d+)$/.exec(e.desc ?? '');
  if (!m || m[2] !== action) return null;
  return [action, m[1], m[3], m[4], e.currency].map(norm).join('|');
}
const problem = (line: ReportLine, reason: string): SettlementPending => ({ line: line.line, raw: line.raw, reason });

export function parseReportLines(raw: string): ParsedReport {
  const lines: ReportLine[] = [], pending: SettlementPending[] = [];
  let inside = false, found = false;
  for (const [i, source] of raw.split(/\r?\n/).entries()) {
    let text = source.trim();
    if (/^\[报\]/.test(text)) { inside = true; found = true; text = text.slice(3).trim(); if (!text) continue; }
    else if (/^\[[^\]]+\]/.test(text)) { inside = false; continue; }
    if (!inside || !text) continue;
    const p = text.split('|').map(s => s.trim()), base = { line: i + 1, raw: text };
    if (p.length === 2 && /^(决定|承诺|钩子)$/.test(p[0]) && /^[\p{L}][^\d|]{0,19}$/u.test(p[1]))
      lines.push({ ...base, kind: p[0] as '决定' | '承诺' | '钩子', text: p[1] });
    else if (p.length === 7 && p[0] === '交易' && /^(买|卖|借|还|押|赎)$/.test(p[1]) && p[2] && p[3] && positive(p[4]) && (positive(p[5]) || p[5] === '未知') && p[6])
      // 085：金额位接受“未知”标记——082txu 实跑里模型把未知金额现编成 1 交差（格式强制正整数所逼）。
      // 未知金额的行解析成交易行（amount 占位 0，amountUnknown 置位），不作废、不入账；数量仍须正整数。
      lines.push({ ...base, kind: '交易', action: p[1] as '买' | '卖' | '借' | '还' | '押' | '赎', party: p[2], item: p[3], quantity: Number(p[4]), amount: p[5] === '未知' ? 0 : Number(p[5]), ...(p[5] === '未知' ? { amountUnknown: true } : {}), currency: p[6] });
    else if (p.length === 3 && p[0] === '登场' && p[1] && p[2] && !/\d/u.test(p[2]) && [...p[2]].length <= 40)
      // 082：身份句只拦阿拉伯数字，不拦中文数词——二叔是亲属称谓，二十年/三代弟子是自然描述，
      // 都不是数据；与决定/承诺/钩子行的 [^\d|] 口径一致。提示词“不含数字”仍作软性要求，不动提示词。
      lines.push({ ...base, kind: '登场', name: p[1], identity: p[2] });
    else pending.push({ line: i + 1, raw: text, reason: '格式错误或事实含糊，作废并标记未知' });
  }
  if (!found) pending.push({ raw: '', reason: '缺少[报]，本轮事实未知' });
  return { lines, pending, found };
}

function operation(line: CashTradeLine, state: GameState, turn: number, ordinal: number) {
  const direction = { 买: '支', 卖: '收', 借: '借', 还: '还' }[line.action];
  const op = readLedgerOperation(`${direction} ${line.amount} ${line.currency} :: 向${line.party}${line.action}${line.item}x${line.quantity}`, turn, ordinal, defaultCurrencyFor(state));
  if (!op) return op;
  // R1：操作号改内容键（交易内容哈希）；序号只作后备——parser 旧路 [账] 仍用 L2:{turn}:#{ordinal}。
  return { ...op, id: contentId(line, turn) };
}
const liveEntryNames = (state: GameState) => Object.values(peekTujian(state).entries).filter(e => !e.archived);
/** 图鉴在册（只证“这东西存在”，不证“玩家持有”）：卖的持有校验不再认它，见 dashFreeQty。 */
const tujianHas = (state: GameState, item: string): boolean =>
  liveEntryNames(state).some(e => norm(e.name) === norm(item));
/** 行囊实有数量（同名多条合计）。 */
export function dashQty(state: GameState, item: string): number {
  return (state.dash?.items ?? []).reduce((a, i) => a + (norm(i.name) === norm(item) ? (i.qty ?? 0) : 0), 0);
}
/** 102：某物品已被抵押、尚未赎回的数量（全部抵押登记合计，tombstone 的已赎部分不计）。 */
export function pledgedQty(state: GameState, item: string): number {
  return (state.pledges ?? []).reduce((a, p) => a + (norm(p.item) === norm(item) ? Math.max(0, p.qty - (p.releasedQty ?? 0)) : 0), 0);
}
/** 102：行囊里能动的数量 = 实有 − 已抵押。卖与押都只认这个数；图鉴在册不算持有。 */
export function dashFreeQty(state: GameState, item: string): number {
  return Math.max(0, dashQty(state, item) - pledgedQty(state, item));
}
/** 102：卖的缺货理由（两处共用）：行囊/图鉴/同报里见过这东西 → “不足”；完全没见过 → “不在册”。 */
const sellShortageProblem = (line: Extract<ReportLine, { kind: '交易' }>, state: GameState, introduced?: Set<string>): SettlementPending => {
  const held = dashFreeQty(state, line.item);
  if (held > 0 || tujianHas(state, line.item) || introduced?.has(norm(line.item)))
    return problem(line, `卖出的物品不足：行囊只有 ${held} 件（已抵押 ${pledgedQty(state, line.item)} 件），要卖 ${line.quantity} 件`);
  return problem(line, '卖出的物品不在册（行囊/图鉴/同报登场均无此物）');
};
function partyKnown(party: string, state: GameState, introduced?: Set<string>): boolean {
  if (introduced?.has(norm(party))) return true;
  if ((state.dash?.people ?? []).some(p => norm(p.name) === norm(party))) return true;
  return liveEntryNames(state).some(e => norm(e.name) === norm(party));
}
/** 102 抵押校验（纯校验，不写状态）：重复抵押、持有不足、抵押方不在册、拿货币作押都拦。
 * 同一行重报的幂等由调用方按抵押 id 先判，这里不管。 */
export function pledgeProblem(line: Extract<ReportLine, { kind: '交易' }>, state: GameState, introduced?: Set<string>): SettlementPending | undefined {
  if (ledgerCurrencyNames(state).includes(line.item)) return problem(line, '货币不能作抵押物');
  if (!partyKnown(line.party, state, introduced)) return problem(line, '抵押方不在册（图鉴/行囊/同报登场均无此方）');
  if ((state.pledges ?? []).some(p => norm(p.item) === norm(line.item) && norm(p.party) === norm(line.party) && p.qty - (p.releasedQty ?? 0) > 0))
    return problem(line, `已抵押，不可重复抵押：${line.item}已押给${line.party}`);
  const free = dashFreeQty(state, line.item);
  if (free < line.quantity) {
    if (dashQty(state, line.item) > 0 || tujianHas(state, line.item))
      return problem(line, `抵押的物品不足：行囊只有 ${free} 件能动（已抵押 ${pledgedQty(state, line.item)} 件），要押 ${line.quantity} 件`);
    return problem(line, '抵押的物品不在册（行囊/图鉴/同报登场均无此物）');
  }
  return undefined;
}
/** 102 赎回校验（纯校验，不写状态）：无此抵押、赎超已押都拦。重报幂等由调用方按赎回 id 先判。 */
export function redeemProblem(line: Extract<ReportLine, { kind: '交易' }>, state: GameState): SettlementPending | undefined {
  const active = (state.pledges ?? []).filter(p => norm(p.item) === norm(line.item) && norm(p.party) === norm(line.party))
    .reduce((a, p) => a + Math.max(0, p.qty - (p.releasedQty ?? 0)), 0);
  if (active <= 0) return problem(line, `无此抵押可赎回：${line.item}未押给${line.party}`);
  if (active < line.quantity) return problem(line, `赎回数量超过已抵押数量：已押 ${active} 件，要赎 ${line.quantity} 件`);
  return undefined;
}
export function validateReportLine(line: ReportLine, state: GameState, introduced?: Set<string>): SettlementPending | undefined {
  if (line.kind === '交易') {
    if (!ledgerCurrencyNames(state).includes(line.currency)) return problem(line, '币种不在白名单');
    if (line.action === '押') return pledgeProblem(line, state, introduced);
    if (line.action === '赎') return redeemProblem(line, state);
    if (line.action === '卖') {
      // 102：卖只认行囊实持（能动的数量），图鉴在册不再算持有——095 的事故就是卖掉后
      // 行囊没变、图鉴还在册，同一件能反复卖。未知金额只核存在性；同报买入是获得凭证，
      // 货物关由 applyReportLines 的暂缓队列裁决（买入未成交时卖随之不入账），这里放行。
      const held = dashFreeQty(state, line.item);
      if (held >= line.quantity) { /* 持有足额，走下面现金校验 */ }
      else if (introduced?.has(norm(line.item))) { /* 同报买入即获得凭证，放行 */ }
      else if (line.amountUnknown && (held > 0 || tujianHas(state, line.item))) { /* 未知金额只核存在性 */ }
      else return sellShortageProblem(line, state, introduced);
    }
    if (line.action === '借' && !partyKnown(line.party, state, introduced)) return problem(line, '借贷方不在册（图鉴/行囊/同报登场均无此方）');
    // 085：金额未知只核存在性，不做余额校验、不入账——amount 是 0 的占位值，不许进账目解析
    // （ledgerOperationWarning 会把 0 判成“金额须为非零安全整数”，那是已知金额的口径）。
    // 控制流至此 action 只剩买/卖/借/还（押/赎已在上面 return），显式收窄一次，理由同 applyReportLines。
    if (line.amountUnknown) return undefined;
    const op = operation(line as CashTradeLine, state, 0, 1);
    if (!op) return problem(line, '账目格式无法解析');
    const warning = ledgerOperationWarning(state, op);
    if (warning) return problem(line, warning);
  } else if (line.kind === '登场' && !Object.hasOwn(peekTujian(state).entries, line.name) && !registerableName(line.name)) return problem(line, '人物名字不符合登记规则');
  return undefined;
}

export function applyReportLines(state: GameState, lines: ReportLine[], turn: number, now: number = turn): { candidate: GameState; pending: SettlementPending[] } {
  const candidate = structuredClone(state), pending: SettlementPending[] = [];
  // R2 本轮新报：登场名 + 买入物品名，卖/借的存在性校验认作已在册（设计 §3 核“在册或本轮新报”）。
  const introduced = new Set<string>();
  for (const l of lines) {
    if (l.kind === '登场') introduced.add(norm(l.name));
    else if (l.kind === '交易' && l.action === '买') introduced.add(norm(l.item));
  }
  // R1 预处理：同一轮内全内容相同的交易行只留第一行，其余静默丢弃（BUG 1；两个 [报] 块同理，BUG 4）。
  const seenContent = new Set<string>();
  const deduped = lines.filter(l => {
    if (l.kind !== '交易') return true;
    const k = key(l);
    if (seenContent.has(k)) return false;
    seenContent.add(k);
    return true;
  });
  // 095（十一令）：同轮多笔交易按 [报] 里的实际因果顺序结算，不再按内容键字母排序。
  // 旧排序会把“买”排到“借”前面，先借后买的轮次里买先算、因余额不足被拦，借后才到账——
  // 顺序算错。去重（只留首次）与粗键冲突簿都不依赖排序；流水 id 是内容哈希，与行序无关，
  // 回放幂等不受影响。
  let ordinal = 0; const nets = new Map<string, number>();
  // R1 粗键冲突簿：粗键 → 本轮已暂入账的行（行 + 流水 id + 净变），冲突时回滚已入账行；
  // 毒化粗键的后续同键行也进待核对。顺序循环保证余额按“已入账 + 本轮已定行”算。
  const bookedByCoarse = new Map<string, { line: Extract<ReportLine, { kind: '交易' }>; entryId: string; currency: string; delta: number }>();
  const poisoned = new Set<string>();
  // 102：本轮买入总量（已知金额的买行）与已决买行——卖的货物关要看“同报买入能不能补上”。
  // futureBuyQty = 还没定论的买入量：已入账的进了行囊（dash 里已有），失败的不再算数。
  const roundBuyQty = new Map<string, number>();
  for (const l of deduped) if (l.kind === '交易' && l.action === '买' && !l.amountUnknown)
    roundBuyQty.set(norm(l.item), (roundBuyQty.get(norm(l.item)) ?? 0) + l.quantity);
  const boughtQty = new Map<string, number>();
  const failedBuyQty = new Map<string, number>();
  const deferredQty = new Map<string, number>();
  const futureBuyQty = (item: string) =>
    (roundBuyQty.get(norm(item)) ?? 0) - (boughtQty.get(norm(item)) ?? 0) - (failedBuyQty.get(norm(item)) ?? 0);
  // 102：已入账的交易行（按 [报] 序），供买入回滚时追回被它垫付的卖出行。
  const bookedTrades: Array<{ line: Extract<ReportLine, { kind: '交易' }>; entryId: string; currency: string; delta: number }> = [];
  // 102：行囊移货——买到货进行囊，卖出货离行囊；数量到零的条目清掉，不留“×0”给锚点。
  const addGoods = (item: string, qty: number, party: string) => {
    const items = candidate.dash.items;
    const ex = items.find(i => norm(i.name) === norm(item));
    if (ex) ex.qty = (ex.qty ?? 0) + qty;
    else items.push({ name: item, qty, desc: `向${party}买入` });
  };
  /** 减货，钳制在零；返回没减掉的余量（货已被后行卖掉时，买入回滚靠它知道要追回几件卖出）。 */
  const removeGoods = (item: string, qty: number): number => {
    let left = qty;
    for (const it of candidate.dash.items) {
      if (left <= 0) break;
      if (norm(it.name) !== norm(item)) continue;
      const take = Math.min(it.qty ?? 0, left);
      it.qty = (it.qty ?? 0) - take; left -= take;
    }
    candidate.dash.items = candidate.dash.items.filter(i => (i.qty ?? 0) > 0);
    return left;
  };
  const bookTrade = (line: Extract<ReportLine, { kind: '交易' }>, op: NonNullable<ReturnType<typeof readLedgerOperation>>, insertAfter?: string | null) => {
    const entry = { id: op.id, kind: op.kind, amount: op.amount, currency: op.currency, desc: op.desc, turn, at: now, raw: line.raw };
    const entries = (candidate.ledger ??= { entries: [] }).entries;
    if (insertAfter === undefined) entries.push(entry);
    else {
      // 102：暂缓的卖行事后入账，流水须插回它在 [报] 里的原位（锚点是暂缓时最后一笔流水；
      // 同锚点的多行按暂缓顺序先后插，链式跟进；锚点已被回滚时退回追加）。
      const anchorId = lastInsertedAfter.get(insertAfter) ?? insertAfter;
      const at = anchorId === null ? 0 : (() => { const i = entries.findIndex(e => e.id === anchorId); return i >= 0 ? i + 1 : entries.length; })();
      entries.splice(at, 0, entry);
      lastInsertedAfter.set(insertAfter, op.id);
    }
    const delta = (op.kind === 'expense' || op.kind === 'repay' ? -1 : 1) * op.amount;
    nets.set(op.currency, (nets.get(op.currency) ?? 0) + delta);
    bookedByCoarse.set(coarseKey(line), { line, entryId: op.id, currency: op.currency, delta });
    bookedTrades.push({ line, entryId: op.id, currency: op.currency, delta });
    // 102：钱货同结——买到货进行囊，卖出货离行囊；入账与移货在同一 bookTrade 里，失败不进这里。
    if (line.action === '买') addGoods(line.item, line.quantity, line.party);
    else if (line.action === '卖') removeGoods(line.item, line.quantity);
  };
  /** 回滚一行已入账交易：流水、净变、粗键簿、已入账表都清掉，行进待核对（不写“静默”）。 */
  const unbookTrade = (bt: { line: Extract<ReportLine, { kind: '交易' }>; entryId: string; currency: string; delta: number }, reason: string) => {
    const entries = candidate.ledger?.entries ?? [];
    const idx = entries.findIndex(e => e.id === bt.entryId);
    if (idx >= 0) entries.splice(idx, 1);
    nets.set(bt.currency, (nets.get(bt.currency) ?? 0) - bt.delta);
    bookedByCoarse.delete(coarseKey(bt.line));
    const bi = bookedTrades.findIndex(t => t.entryId === bt.entryId);
    if (bi >= 0) bookedTrades.splice(bi, 1);
    pending.push(problem(bt.line, reason));
  };
  /** 102：买入行回滚后货不够了——从后往前追回被它垫付的卖出行（只退钱，不还货：
   * 卖掉的那件货正是被回滚的买入带来的，买入既已作废，那件货从来就没到过手，还货等于凭空造货）。 */
  const rollbackDependentSells = (item: string, uncovered: number) => {
    for (let i = bookedTrades.length - 1; i >= 0 && uncovered > 0; i--) {
      const bt = bookedTrades[i];
      if (bt.line.action !== '卖' || norm(bt.line.item) !== norm(item)) continue;
      unbookTrade(bt, '同一交易货物不足：买入行被金额冲突回滚，卖出行随之回滚');
      uncovered -= bt.line.quantity;
    }
  };
  // 102：暂缓卖行插回原位的锚点链（锚点 → 最近一次插在它后面的流水 id）。
  const lastInsertedAfter = new Map<string | null, string>();
  /** 102：押/赎只动抵押登记，不动钱。押的 id 与流水操作号同口径，同行重报命中即跳过；
   * 赎按登记顺序扣，赎过的行记进 redeemIds，重报跳过。 */
  const applyPledgeLine = (line: Extract<ReportLine, { kind: '交易' }>) => {
    const id = contentId(line, turn);
    if (line.action === '押') {
      const pledges = candidate.pledges ??= [];
      if (pledges.some(p => p.id === id)) return;
      const err = pledgeProblem(line, candidate, introduced);
      if (err) { pending.push(err); return; }
      pledges.push({ id, item: line.item, qty: line.quantity, party: line.party, amount: line.amountUnknown ? 0 : line.amount, currency: line.currency, turn, releasedQty: 0, redeemIds: [] });
    } else {
      const pledges = candidate.pledges ?? [];
      if (pledges.some(p => norm(p.item) === norm(line.item) && norm(p.party) === norm(line.party) && (p.redeemIds ?? []).includes(id))) return;
      const err = redeemProblem(line, candidate);
      if (err) { pending.push(err); return; }
      let left = line.quantity;
      for (const p of pledges) {
        if (left <= 0) break;
        if (norm(p.item) !== norm(line.item) || norm(p.party) !== norm(line.party)) continue;
        const active = p.qty - (p.releasedQty ?? 0);
        if (active <= 0) continue;
        const take = Math.min(active, left);
        p.releasedQty = (p.releasedQty ?? 0) + take;
        p.redeemIds = [...(p.redeemIds ?? []), id];
        left -= take;
      }
    }
  };
  /** 102：一行现金交易的入账全过程（幂等去重 → 货物关 → 现金校验 → 粗键冲突回滚 → 入账）。
   * 卖行行囊不够、但同报买入能补上时返回 'deferred'（不入账、不待核对，等本轮收尾再裁决）；
   * 买行返回 'pending' 或 'skipped' 时调用方记进 failedBuyQty，卖行的“未来买入”不再算它。 */
  const tryBookTrade = (line: CashTradeLine, op: NonNullable<ReturnType<typeof readLedgerOperation>>, insertAfter?: string | null): 'booked' | 'pending' | 'deferred' | 'skipped' => {
    const existing = candidate.ledger?.entries.find(e => e.id === op.id);
    if (existing) {
      // 同内容键已在流水里：内容一致静默跳过（BUG 3 子集重试同 turn 再报）；内容对不上是哈希碰撞，进待核对。
      if (!sameLedgerOperation(existing, op) || existing.desc !== op.desc) pending.push(problem(line, '同一操作号内容冲突'));
      return 'skipped';
    }
    const ck = coarseKey(line);
    if (poisoned.has(ck)) { pending.push(problem(line, '同一交易金额冲突')); return 'pending'; }
    // 币种校验先于货物关（旧口径：validateReportLine 里币种是第一项；卖无效币种的行报“白名单”，不是“不在册”）。
    if (!ledgerCurrencyNames(candidate).includes(line.currency)) { pending.push(problem(line, '币种不在白名单')); return 'pending'; }
    if (line.action === '卖') {
      // 102 货物关：行囊能动的不够卖时，看同报买入能不能补上——能补就暂缓（不入账），
      // 等买入定论后再裁决；补不上直接拦，不许卖凭空得来的货。
      const free = dashFreeQty(candidate, line.item);
      if (free < line.quantity) {
        const future = futureBuyQty(line.item) - (deferredQty.get(norm(line.item)) ?? 0);
        if (free + future < line.quantity) { pending.push(sellShortageProblem(line, candidate, introduced)); return 'pending'; }
        return 'deferred';
      }
    }
    const warning = validateReportLine(line, candidate, introduced);
    if (warning) { pending.push(warning); return 'pending'; }
    const booked = bookedByCoarse.get(ck);
    if (booked) {
      // 同一粗键已暂入账不同金额（本轮内两行金额打架，BUG 2）：回滚已入账行，两行都待核对。
      if (booked.line.action === '买') {
        boughtQty.set(norm(booked.line.item), (boughtQty.get(norm(booked.line.item)) ?? 0) - booked.line.quantity);
        failedBuyQty.set(norm(booked.line.item), (failedBuyQty.get(norm(booked.line.item)) ?? 0) + booked.line.quantity);
      }
      unbookTrade(booked, '同一交易金额冲突');
      if (booked.line.action === '买') {
        const uncovered = removeGoods(booked.line.item, booked.line.quantity);
        if (uncovered > 0) rollbackDependentSells(booked.line.item, uncovered);
      } else if (booked.line.action === '卖') {
        addGoods(booked.line.item, booked.line.quantity, booked.line.party);
      }
      poisoned.add(ck);
      pending.push(problem(line, '同一交易金额冲突'));
      return 'pending';
    }
    // 跨轮次冲突：candidate 里已有同 turn 同粗键的流水（上一轮结算已落袋，不改写历史，只拦当前行）。
    const priorConflict = (candidate.ledger?.entries ?? []).some(e => e.turn === turn && e.id !== op.id && coarseKeyFromEntry(e) === ck);
    if (priorConflict) { pending.push(problem(line, '同一交易金额冲突')); poisoned.add(ck); return 'pending'; }
    bookTrade(line, op, insertAfter);
    return 'booked';
  };
  const deferred: Array<{ line: CashTradeLine; op: NonNullable<ReturnType<typeof readLedgerOperation>>; afterId: string | null }> = [];
  for (const line of deduped) {
    if (line.kind === '交易') {
      // 102：押/赎只动抵押登记，不动钱，不走现金入账口。金额未知也不拦锁定——押/赎的金额
      // 只是担保估值、不是现金流，未知就记 0（未标明）；085“未知不入账”只管动钱的行。
      if (line.action === '押' || line.action === '赎') { applyPledgeLine(line); continue; }
      // 085：金额未知——不入账、不进流水、不参与粗键冲突簿；只留一条待核对（存在性仍按已知金额的口径核，
      // 不在册/对方不在册时仍以那条理由拦下，不把未知当成已成交）。计入 reportedTradeCount（解析时已是交易行），
      // 正文同指的完成句不再由 checkUnreportedSettledTrades 重复记。
      if (line.amountUnknown) {
        const warning = validateReportLine(line, candidate, introduced);
        if (warning) { pending.push(warning); continue; }
        pending.push(problem(line, `${UNSETTLED_TRADE_REASON_PREFIX}：交易行已报但金额未写明，未入账，待核对`));
        continue;
      }
      // 控制流至此 action 只剩买/卖/借/还；ReportLine 的交易 variant 是单对象类型，
      // TS 不对它的 union 属性做成员收窄，这里显式收窄一次（不是绕过校验：押/赎已在上面分流）。
      const cashLine = line as CashTradeLine;
      const op = operation(cashLine, candidate, turn, ++ordinal);
      if (!op) { pending.push(problem(line, '账目格式无法解析')); continue; }
      const status = tryBookTrade(cashLine, op);
      if (status === 'deferred') {
        // 锚点：暂缓时最后一笔流水 id（没有则 null），事后入账插回它后面，流水顺序跟 [报] 行序。
        const entries = candidate.ledger?.entries ?? [];
        deferred.push({ line: cashLine, op, afterId: entries.length ? entries[entries.length - 1].id : null });
        deferredQty.set(norm(line.item), (deferredQty.get(norm(line.item)) ?? 0) + line.quantity);
      } else if (line.action === '买') {
        // 已入账的买行货已进行囊；失败/重放跳过的买行不再算“未来买入”（重放那份货早就在行囊里了）。
        if (status === 'booked') boughtQty.set(norm(line.item), (boughtQty.get(norm(line.item)) ?? 0) + line.quantity);
        else failedBuyQty.set(norm(line.item), (failedBuyQty.get(norm(line.item)) ?? 0) + line.quantity);
      }
    } else {
      const warning = validateReportLine(line, candidate, introduced);
      if (warning) { pending.push(warning); continue; }
      if (line.kind === '登场') {
        const entries = peekTujian(candidate).entries;
        const existing = Object.hasOwn(entries, line.name) ? entries[line.name] : undefined;
        if (existing && existing.kind !== '人物') {
          // R6：撞名已在册的非人物条目不许静默吞掉，进待核对。
          pending.push(problem(line, `登场名字已被占用：${line.name}已在册为${existing.kind}，不是人物`));
        } else if (!existing && ledgerCurrencyNames(candidate).includes(line.name)) {
          // R6：货币名同样是被占用的名字（题材默认币种不必已进图鉴）。
          pending.push(problem(line, `登场名字已被占用：${line.name}是本局货币名`));
        } else if (!existing) {
          const reg = ensureTujian(candidate);
          const grade = [...reg.ladders.人物].sort((a, b) => a.rank - b.rank)[0].name;
          upsertEntry(reg, { name: line.name, kind: '人物', grade, desc: line.identity, createdTurn: turn });
        }
        // 已在册人物重报：静默跳过（重报幂等）。
      } else {
        const row = `T${turn}·[报] ${line.kind}|${norm(line.text)}`;
        const book = candidate.chronicle['大事记'] ?? '';
        if (!book.split('\n').includes(row)) candidate.chronicle['大事记'] = book ? `${book}\n${row}` : row;
        // 088：已核实的 [报] 决定行同时 append 进 decisions 数组（快照“决定”项读的就是它；
        // 以前只进大事记，st.decisions 50 轮停在初始 2 条）。去重：同一决定（同 type + 同规范化文本）
        // 不重复进——模型跨轮重报同一决定、同一轮内重报同一行，都只留一条。承诺/钩子不进，
        // 它们已有 openItems 的账。沉默轮不调本分支（applyReportLines 收到的 lines 为空）。
        if (line.kind === '决定') {
          const text = norm(line.text);
          if (!candidate.decisions.some(d => d.type === 'decision' && norm(d.text) === text))
            candidate.decisions.push({ type: 'decision', text, at: now });
        }
        if (line.kind !== '决定') {
          const kind = line.kind === '承诺' ? 'promise' : 'hook';
          const create = parseOpenItemField(`新${line.kind}：${line.text}`, kind).creates[0];
          if (create) {
            const items = candidate.openItems ??= [];
            const itemKey = (text: string) => text.replace(/\s+/gu, ' ').trim().replace(/[，。；、\s]+/gu, '');
            if (!items.some(item => item.status === 'open' && item.kind === kind && itemKey(item.text) === itemKey(create.text)))
              items.push({ id: items.reduce((max, item) => Math.max(max, item.id), 0) + 1, kind, text: create.text, deadlineRound: create.deadlineIn != null ? turn + create.deadlineIn : create.deadlineAbsolute, createdRound: turn, status: 'open' });
          }
        }
      }
    }
  }
  // 102：暂缓的卖行在本轮其余行结算完后再裁决——同报买入成交了，货已进行囊，卖行入账；
  // 买入没成交（余额不足等），卖行不入账（钱货同结，不许卖凭空得来的货）。
  for (const d of deferred) {
    deferredQty.set(norm(d.line.item), (deferredQty.get(norm(d.line.item)) ?? 0) - d.line.quantity);
    const status = tryBookTrade(d.line, d.op, d.afterId);
    if (status === 'deferred') pending.push(problem(d.line, '卖出的物品不足：同报买入未成交，货未到手'));
    // 'booked' | 'pending' | 'skipped' 都已由 tryBookTrade 处理（入账 / 待核对 / 静默跳过）。
  }
  const signs = [...nets.values()].filter(v => v !== 0).map(v => Math.sign(v));
  if (signs.length && signs.every(v => v === signs[0]) && typeof candidate.stats.wealth === 'number') candidate.stats.wealth = Math.max(0, Math.min(100, candidate.stats.wealth + signs[0]));
  return { candidate, pending };
}

/** 未入账成交（金额未知）待核对理由前缀；renderSettlementBlock 靠它认出“本轮有成交未入账”。 */
export const UNSETTLED_TRADE_REASON_PREFIX = '成交已发生、金额未知';
/** 成交动词：付款/收款/交割完成的强动词。给了/递过/交出等移交动词不算——它们分不清赠予、转交与买卖，
 * 50 轮语料里“灵石给了别人”全是开局前旧事的追述，算进去会把同一件旧事在几十轮里反复待核对。
 * 裸“收了”也不算：收了收（收拢）、收了灵石（追述）、收了药（取货）都不是成交。 */
const SETTLE_VERBS = ['付清', '付讫', '结清', '付账', '结账', '付钱', '收钱', '收好', '收到', '收下', '收讫', '成交', '钱货两清', '银货两讫', '一手交钱', '卖出', '卖掉', '售出', '买下', '买到', '购入', '购得', '付了', '付过', '给钱'];
/** 钱款名词：通用词；币种名只用于“带金额句”的去重（见 amountRe），不列在这里。 */
const MONEY_NOUNS = ['灵石', '银子', '银两', '铜钱', '碎银', '银钱', '药钱', '货款', '钱款', '诊费', '价钱', '银元', '金子', '铜板', '钱'];
/** 排除标记：同一句里出现即不算本轮成交——追述（记得/想起/先前…）、设想（如果/打算/还要…）、
 * 否定或未发生（还没/尚未/不卖…）、问价议价（问价/压价…）、道听途说与不确定（听说/好像…）、
 * 问数（多少）、意图（想；“想了想”先 strip 掉，不拦事后回想）。不含“已经”：已经只表完成，不表过去；
 * 不含“过去”：走过去是动作，会误拦。不含“决定”：决定后接完成动作很常见，宁可漏判。 */
const NOT_SETTLED_MARKERS = ['记得', '想起', '回忆', '当时', '那时', '曾经', '先前', '此前', '之前', '原先', '以前', '早年', '至今', '还没', '尚未', '未曾', '还要', '打算', '准备', '计划', '试图', '尝试', '或许', '可能', '如果', '若是', '要是', '能否', '是否', '不知', '不清楚', '没问', '先问', '没付', '未付', '不付', '不卖', '没卖', '不买', '没买', '问价', '还价', '压价', '讲价', '讨价', '询价', '听说', '据说', '好像', '仿佛', '似乎', '多少', '想'];
/** 085：整句未成交标记——句里出现即整句不算本轮成交。
 * 第 4 轮实跑误报现场：“先前的买卖没有做成。贺四既没收钱，也没收药”——前句靠“先前”已拦，
 * 后句“没收钱”不在上表里，收钱/钱命中后报出假的“成交已发生、金额未知”。 */
const NOT_SETTLED_SENTENCES = ['没有做成', '没做成', '没成交', '谈崩', '没谈成'];
/** 085：动词前否定词——动词命中时查前 1–2 字，命中则该次命中作废（“既没收钱”“并不成交”）。
 * 只否掉这一次动词命中，不否整句：同一句里另有未被否定的动词命中仍算信号。 */
const NEGATION_BEFORE_VERB_1 = new Set(['没', '未', '不', '别', '莫', '无']);
const NEGATION_BEFORE_VERB_2 = ['没有', '尚未', '并未', '并不'];
/**
 * 082：无数字的已成交信号（成交动词 + 钱款名词，无金额数字）必须有痕迹。
 * 50 轮铁证是第 37 轮“妇人称过药，收进柜下的竹篓，付清了药钱。他将钱收好”——交易已成交，
 * [报] 无交易行、checkProseAmounts 只认带数字的金额，于是结算零痕迹还写“本轮无收支”。
 * 本函数只产待核对、不入账：同一轮里未被 [报] 交易行覆盖的成交信号合并成一条（未知有几笔就不拆笔数，
 * 未知不许当已知）；带金额的句由 checkProseAmounts 管，这里跳过，不重复。
 * 保守取舍（宁漏勿噪，待核对现已玩家可见）：引号内对话不算（追述旧事多在引号里）、
 * [选] 选项说明不算（含 :: 的行）、定语动词不算（卖出去的那部分）、动词前紧贴想/要是意图不算。
 */
export function checkUnreportedSettledTrades(prose: string, state: GameState, reportedTradeCount: number): SettlementPending[] {
  const names = ledgerCurrencyNames(state).sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const amountRe = names.length ? new RegExp(`(?:\\d+|[一二三四五六七八九十百千万零〇两]+)\\s*(?:(?:${MEASURE_WORDS})\\s*)?(?:${names.join('|')})`, 'u') : null;
  const clean = prose.replace(/想了想|想想/gu, '').replace(/“[^”]*”/gu, '').replace(/"[^"]*"/gu, '');
  const signals: string[] = [];
  for (const rawSentence of clean.split(/[。！？；\n]+/u)) {
    const s = rawSentence.trim();
    if (!s || s.includes('::')) continue;
    if (amountRe?.test(s)) continue; // 带金额的句由 checkProseAmounts 管，不重复
    if (NOT_SETTLED_MARKERS.some(m => s.includes(m))) continue;
    if (NOT_SETTLED_SENTENCES.some(m => s.includes(m))) continue; // 085：整句未成交（没有做成/没成交/谈崩…）
    let hit = false;
    for (const verb of SETTLE_VERBS) {
      let from = 0;
      for (;;) {
        const at = s.indexOf(verb, from);
        if (at < 0) break;
        from = at + verb.length;
        // 085 否定排除：动词前 1–2 字是否定词，该次命中作废（“既没收钱”）；只否这一次命中。
        if (at >= 2 && NEGATION_BEFORE_VERB_2.includes(s.slice(at - 2, at))) continue;
        if (at >= 1 && NEGATION_BEFORE_VERB_1.has(s[at - 1])) continue;
        // 定语排除：动词后 3 字内出现“的”是修饰成分（卖出去的那部分），不是本句主谓。
        if (s.slice(at + verb.length, at + verb.length + 3).includes('的')) continue;
        // 意图排除：动词前 4 字内紧贴想/要是要做的事，不是已做的事（“想付清”“要把钱收好”）。
        if (/[想要]/.test(s.slice(Math.max(0, at - 4), at))) continue;
        if (MONEY_NOUNS.some(n => s.includes(n))) { hit = true; break; }
      }
      if (hit) break;
    }
    if (hit) signals.push(s);
  }
  const uncovered = signals.slice(Math.max(0, reportedTradeCount));
  if (!uncovered.length) return [];
  return [{ raw: uncovered.join('；'), reason: `${UNSETTLED_TRADE_REASON_PREFIX}：正文写明已成交但未写金额，未入账，待核对` }];
}

export function renderSettlementBlock(candidate: GameState, before: GameState, _turn: number, pending: readonly SettlementPending[] = []): string {
  const previous = new Set((before.ledger?.entries ?? []).map(e => e.id));
  const rows = (candidate.ledger?.entries ?? []).filter(e => !previous.has(e.id)).map(e => `[账] ${e.kind} ${e.amount} ${e.currency} :: ${e.desc}`);
  if (!rows.length) rows.push(pending.some(p => p.reason.startsWith(UNSETTLED_TRADE_REASON_PREFIX)) ? '结算：本轮有成交未入账（金额未知，待核对）' : '结算：本轮无收支');
  const changes = Object.keys(candidate.stats).sort().filter(k => candidate.stats[k] !== before.stats[k]).map(k => `${k} ${candidate.stats[k] - (before.stats[k] ?? 0) >= 0 ? '+' : ''}${candidate.stats[k] - (before.stats[k] ?? 0)}`);
  rows.push(`[状] ${changes.length ? changes.join('；') : '未动'}`);
  return rows.join('\n');
}
/** 中文数字解析（位权算法；至少覆盖一至九十九，百/千/万顺带覆盖）。 */
const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 两: 2 };
function parseChineseNumber(s: string): number | undefined {
  let total = 0, section = 0, num = 0, hasNum = false, seen = false;
  for (const ch of s) {
    if (ch === '零' || ch === '〇') continue;
    const d = CN_DIGIT[ch];
    if (d !== undefined) { num = d; hasNum = true; seen = true; continue; }
    const unit = { 十: 10, 百: 100, 千: 1000 }[ch];
    if (unit !== undefined) { section += (hasNum ? num : 1) * unit; num = 0; hasNum = false; seen = true; continue; }
    if (ch === '万') { total += (section + (hasNum ? num : 0)) * 10000; section = 0; num = 0; hasNum = false; seen = true; continue; }
    return undefined;
  }
  if (!seen) return undefined;
  return total + section + (hasNum ? num : 0);
}
/** 量词：数字与币种之间隔一个量词是中文最常见的写法（8块/8枚/8颗下品灵石）。 */
const MEASURE_WORDS = '块|枚|颗|两|个|文|贯|锭|张|件|只|把|串|袋|瓶|盒|箱|柄|支|根|粒|滴|缕';
/** 方向动词 → 流水 kind（同一窗口里离金额最近的为准；长词在前不影响结果，各词同向）。 */
const DIRECTION_WORDS: [string, LedgerEntry['kind']][] = [
  ['花费', 'expense'], ['支付', 'expense'], ['购入', 'expense'], ['购得', 'expense'], ['买入', 'expense'],
  ['卖出', 'income'], ['售出', 'income'], ['得到', 'income'], ['收到', 'income'], ['收入', 'income'],
  ['借入', 'debt'], ['归还', 'repay'], ['还款', 'repay'],
  ['花', 'expense'], ['付', 'expense'], ['买', 'expense'], ['购', 'expense'],
  ['卖', 'income'], ['售', 'income'], ['得', 'income'], ['收', 'income'], ['赚', 'income'],
  ['借', 'debt'], ['还', 'repay'],
];
/** 金额前同一句内（至句末标点或最多 12 字）最近的方向动词；抽不到时返回 undefined（保持旧行为）。
 * 082：逗号、顿号也是边界——“花七块买下灵药，转手以七块卖回”里第二个七块的方向词
 * 不能是上半句的“买”（否则卖的那笔对不上，凭空多一条“正文金额不一致”待核对）。 */
function proseDirection(prose: string, at: number): LedgerEntry['kind'] | undefined {
  const start = Math.max(0, at - 12);
  let boundary = start;
  for (let i = at - 1; i >= start; i--) {
    if ('。！？；，、\n'.includes(prose[i])) { boundary = i + 1; break; }
  }
  const window = prose.slice(boundary, at);
  let best: { index: number; kind: LedgerEntry['kind'] } | undefined;
  for (const [word, kind] of DIRECTION_WORDS) {
    const idx = window.lastIndexOf(word);
    if (idx >= 0 && (!best || idx > best.index)) best = { index: idx, kind };
  }
  return best?.kind;
}
/** 088 降噪：金额检查加“本轮是否在谈交易”的上下文判断。无方向动词、又不在交易轮里的
 * 金额提及（进内门要十块、值一个月口粮、心里算差七块、回想旧事、议价报价）不再进待核对——
 * 50 轮语料里 9 条全是这一类。保留两路：①金额附近（前 12 字内）有方向动词（付/花/买/卖/收…），
 * 按旧口径对账；②本轮在谈交易（[报] 有交易行，或本轮有已入账流水，或正文已有未入账成交信号），
 * 仍按旧口径对账（交易轮里的金额错配仍要捉）。已知漏口：金额写在动词前面、又不在交易轮里
 * （如“七块下品灵石，他付给了贺四”且 [报] 没报交易），会漏——宁漏勿噪，动词在后的成交
 * 仍由 checkUnreportedSettledTrades 的动词表兜底（无金额句）；有金额又有 [报] 交易行的轮次不受影响。 */
export function checkProseAmounts(prose: string, ledgerDelta: readonly LedgerEntry[], state: GameState, opts: { inTradeContext?: boolean } = {}): SettlementPending[] {
  const names = ledgerCurrencyNames(state).sort((a, b) => b.length - a.length).map(s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!names.length) return [];
  // R3：阿拉伯数字或中文数字，数字与币种之间可隔一个量词（“8块下品灵石”“八下品灵石”都认）。
  const matches = prose.matchAll(new RegExp(`(\\d+|[一二三四五六七八九十百千万零〇两]+)\\s*(?:(?:${MEASURE_WORDS})\\s*)?(${names.join('|')})`, 'gu'));
  const available = ledgerDelta.map(e => ({ ...e, used: false })), pending: SettlementPending[] = [];
  for (const m of matches) {
    const at = m.index ?? 0;
    if (at > 0 && prose[at - 1] === '第') continue; // “第十块”是序数，不是金额
    // R3：有方向动词时只配对同方向流水——正文“花 8”配不上账上“卖 8”，不消耗那条流水。
    const direction = proseDirection(prose, at);
    // 088：无方向动词且本轮不在谈交易 → 盘算/回想/议价里的金额提及，不对账、不进待核对
    // （数字解析不出的也一样，先过上下文这一关）。
    if (direction === undefined && !opts.inTradeContext) continue;
    const amount = /^\d+$/.test(m[1]) ? Number(m[1]) : parseChineseNumber(m[1]);
    if (amount === undefined || !Number.isSafeInteger(amount)) { pending.push({ raw: m[0], reason: '正文金额与本轮账目不一致或账目未知' }); continue; }
    const found = available.find(e => !e.used && e.amount === amount && e.currency === m[2] && (direction === undefined || e.kind === direction));
    if (found) found.used = true; else pending.push({ raw: m[0], reason: '正文金额与本轮账目不一致或账目未知' });
  }
  return pending;
}
export function settleTurn(state: GameState, raw: string, opts: { turn: number; now?: number; isSilentInput?: boolean }): { ok: boolean; reason?: string; candidate: GameState; pending: SettlementPending[]; settlementText: string; report: ParsedReport } {
  const report = parseReportLines(raw);
  const silentPending = opts.isSilentInput ? report.lines.map(line => problem(line, '沉默输入不许报新行动')) : [];
  if (opts.isSilentInput) for (const item of report.pending) if (item.raw) item.reason = '沉默输入不许报新行动；格式错误或事实含糊';
  const { candidate, pending } = applyReportLines(state, opts.isSilentInput ? [] : report.lines, opts.turn, opts.now ?? opts.turn);
  let inReport = false;
  const prose = raw.split(/\r?\n/).filter(line => {
    const header = /^\[([^\]]+)\]/.exec(line.trim());
    if (header) { inReport = header[1] === '报'; return false; }
    return !inReport;
  }).join('\n');
  const previous = new Set((state.ledger?.entries ?? []).map(e => e.id));
  const delta = (candidate.ledger?.entries ?? []).filter(e => !previous.has(e.id));
  // 082：[报] 交易行数即覆盖数（报出的行或已入账、或已有自己的待核对）；沉默轮报行全作废，覆盖数归零。
  const reportedTrades = opts.isSilentInput ? 0 : report.lines.filter(l => l.kind === '交易').length;
  const unsettledTrades = checkUnreportedSettledTrades(prose, candidate, reportedTrades);
  // 088：本轮是否在谈交易——[报] 有交易行，或本轮有已入账流水，或正文已有未入账成交信号；
  // 金额检查只在谈交易时才对无方向动词的金额提及也对账（见 checkProseAmounts）。
  const inTradeContext = reportedTrades > 0 || delta.length > 0 || unsettledTrades.length > 0;
  const allPending = [...report.pending, ...silentPending, ...pending, ...checkProseAmounts(prose, delta, candidate, { inTradeContext }), ...unsettledTrades];
  return { ok: true, candidate, pending: allPending, settlementText: renderSettlementBlock(candidate, state, opts.turn, allPending), report };
}
