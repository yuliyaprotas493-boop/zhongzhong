import { chronicleText } from './storyDetails';
import { safeClone } from './safeClone';
import { parseChineseNumber, parseDayCount, parseDurationDays } from './chineseNumber';
import { applyCultivation } from './cultivation';
import { isXianxia } from '../text/genreMeta';
/**
 * [报] 每行一个事实；交易|买/卖/借/还/押/赎|对方|物品|数量|金额|币种。
 * 102 货物交割 P0：同一笔交易里的钱、货、债同一事务结算——买入账即行囊 +qty，
 * 卖入账即行囊 −qty，任何一样失败整行回滚，不许半笔入账。押/赎只动抵押登记，不动钱。
 * 回放幂等：仅由调用方在流式轮次触发；本模块不读取历史消息、不重算旧轮。
 * 本模块所有问题均降为待核对，ok 恒为 true；不可保存的硬冲突由上游决定。
 * 财产维：按币种分别算现金净变，只有全部非零净变同向时才按方向 ±1；多币种反向时不动（币种间无兑换率，不可比）。
 * 流水 at：默认记 turn（测试确定性）；生产调用方须传 opts.now（真实时间戳），与 parser.ts 的 Date.now() 口径一致。
 */
import type { GameState, LedgerEntry, StableId, TransactionResult, V2SlotRecord } from '../types';
import { defaultCurrencyFor, ledgerCurrencyNames, ledgerOperationWarning, normalizeLedgerCurrency, readLedgerOperation, sameLedgerOperation } from './ledger';
import { ensureTujian, findGrade, peekCharacterRegistry, peekTujian, upsertEntry } from './tujian';
import { ensurePersonForName, readSlotRegistry, registerableName, submitCharacterRegister, type CharacterGate } from './characterRegistration';
import { resolvePersonByName, type CharacterRegistry, type PersonRecord } from './characters/identity';
import type { CharacterId } from './characters/ids';
import { allocOpenItemId, parseOpenItemField } from './openItems';
import { shouldRetireOpenItemPromises } from './mind/retireHost';
import { isMindHostEnabled } from './mind/appSupply';
import { lifeRoundCount, roundPairs } from './historySummary';
import { claimPublication, preparePublication, prepareTurnSettlement, type Batch } from './transaction';
import { runV2Transaction, v2Available } from './saveIdb';
import { sha256 } from './random/sha256';
import { noteTimelineTransition, queueHistoryDraft, recordUnverifiedTimeSpan, takePendingHistory } from './history/pending';

export type ReportLine = { kind: '决定' | '承诺' | '钩子' | '变化'; text: string; line: number; raw: string }
  | { kind: '兑现' | '作废'; targetKind?: 'promise' | 'hook'; id: number; line: number; raw: string }
  | { kind: '交易'; action: '买' | '卖' | '借' | '还' | '押' | '赎'; party: string; item: string; quantity: number; amount: number; amountUnknown?: boolean; currency: string; line: number; raw: string }
  | { kind: '登场'; name: string; identity: string; line: number; raw: string }
  // 时间/阶位/卷宗/名籍/勘误/货币通道：与普通模式 [时][境][卷宗][角色][勘误][货币]
  // 同一落账口径，结算模式不再缺这几样（此前只能靠正文猜，信息无处报）。
  | { kind: '时间'; days: number; anchor?: string; line: number; raw: string }
  | { kind: '阶位'; text: string; line: number; raw: string }
  | { kind: '卷宗'; book: string; text: string; line: number; raw: string }
  | { kind: '卷宗删'; book: string; keyword: string; line: number; raw: string }
  | { kind: '名籍'; key: string; value: string; line: number; raw: string }
  | { kind: '勘误'; text: string; line: number; raw: string }
  | { kind: '货币'; name: string; desc: string; line: number; raw: string };
/** 现金交易行（买/卖/借/还）：押/赎不走现金口，见 applyPledgeLine。
 * 注意不能写 Extract<ReportLine, { action: '买' | '卖' | '借' | '还' }>——原 variant 的
 * action 是 6 元并集，不满足窄化模式，Extract 会抽出 never；交叉类型才收窄得住。 */
export type CashTradeLine = Extract<ReportLine, { kind: '交易' }> & { action: '买' | '卖' | '借' | '还' };
export type SettlementPending = { line?: number; raw: string; reason: string };
export type ParsedReport = { lines: ReportLine[]; pending: SettlementPending[]; found: boolean };

/**
 * W2b 纯规划：settleTurn 输出的命令（第 33 模块 P1 词汇）。门内 kind 尚未接
 * asset、contract、entity、branch、narrative 各族，故本波的命令是规划草案——
 * 引擎照原样拼批调 execute，门拒收时走 rejected 路径（诊断批 + 本轮失败），
 * 不静默改写、不绕门直写。命令只携带预期前态 + 增量，禁止整状态替换
 * （replaceState）；逐 kind 的载荷 schema 由接门波次冻结，本波只保证：
 * 按序应用各命令的效果等于 previewCandidate。
 * `ok` 字段已退役：类型上删除，旧调用方读 .ok 会直接报类型错——“规划完成”
 * 不等于“已提交”，提交与否只看 execute 的返回。ok:true 语义去留待绽确认
 * （策略 §6.1 第 7 项 / §6.2 第 3 条：任一 pending 则原批拒绝，是有意的语义变化）。
 */
export type SettlementCommandKind =
  | 'asset.transfer' | 'asset.pledge' | 'asset.redeem'
  | 'contract.create' | 'entity.create' | 'entity.update'
  | 'time.advance' | 'cultivation.update' | 'chronicle.replace' | 'character.update'
  | 'pending.open'
  | 'branch.anchor' | 'branch.transition' | 'narrative.publish';
export interface SettlementCommand {
  kind: SettlementCommandKind;
  commandId: string;
  /** 跨批业务键（流水操作号 / 抵押 id / 待核对 id…），供门内领域检查去重。 */
  businessKey?: string;
  payload: Record<string, unknown>;
}
/** 结算规划：settleTurn 的返回。previewCandidate 只用于渲染预览与提交后的镜像，
 * 调用方不许把它 Object.assign 回 live state——合并只在 execute 返回 committed /
 * duplicate 后发生（见 submitSettledTurn）。 */
export interface SettlePlan {
  commands: SettlementCommand[];
  previewCandidate: GameState;
  pending: SettlementPending[];
  settlementText: string;
  report: ParsedReport;
  /** 本轮 [报] 时间行报的天数跨度：提交成功后由调用方记进 live state 的待核对跨度
      （模型报数不推进已提交世界时钟，与普通模式 [时] 同口径）。 */
  timeSpans: Array<{ days: string; raw: string; turn: number; at: number }>;
}
/** 结算批的规则版本（规划格式版本；门内 kind 落成时由接门波次冻结）。 */
export const SETTLEMENT_RULES_VERSION = 'settlement-plan-v1';
/** 结算批的提交主体：宿主侧程序，不是模型。 */
export const SETTLEMENT_BATCH_ACTOR = 'host';
const positive = (s: string) => /^[1-9]\d*$/.test(s) && Number.isSafeInteger(Number(s));
const norm = (s: string) => s.normalize('NFKC').replace(/\s+/gu, ' ').trim();
const key = (line: ReportLine) => line.kind === '交易' ? [line.kind, line.action, line.party, line.item, String(line.quantity), line.amountUnknown ? '未知' : String(line.amount), line.currency].map(norm).join('|') : line.kind === '登场' ? [line.kind, line.name, line.identity].map(norm).join('|') : [line.kind, line.raw].map(norm).join('|');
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

/** [报] 时间行天数：与普通模式 [时] 同口径（中文/半天/周旬时辰都接），
    负数与超 36500 天不接（进待核对，不倒退、不猜）。 */
export function parseReportDays(text: string): number | undefined {
  const t = text.trim().replace(/^推进\s*/, '');
  if (!t) return undefined;
  const days = parseDurationDays(t) ?? parseDayCount(t);
  if (days === undefined || !Number.isFinite(days) || days < 0 || days > 36500) return undefined;
  return days;
}

/** 旧结算块 → [报] 行（只接时间/阶位/卷宗/名籍/勘误/货币六类有通道的；
    [状][账][摘要] 不接——数值与钱账只认 [报] 交易与程序结算）。 */
function legacyBlockToReportLine(text: string, line: number): ReportLine | undefined {
  const base = { line, raw: text };
  if (text.startsWith('[时]')) {
    const days = parseReportDays(text.slice(3).trim());
    return days !== undefined && days > 0 ? { ...base, kind: '时间', days } : undefined;
  }
  if (text.startsWith('[境]')) {
    const t = text.slice(3).trim();
    return t ? { ...base, kind: '阶位', text: t } : undefined;
  }
  if (text.startsWith('[卷宗删]')) {
    const [book, ...rest] = text.slice(5).split('::').map(x => x.trim());
    return book && rest.join('::').trim() ? { ...base, kind: '卷宗删', book, keyword: rest.join('::').trim() } : undefined;
  }
  if (text.startsWith('[卷宗]')) {
    const [book, ...rest] = text.slice(4).split('::').map(x => x.trim());
    return book && rest.join('::').trim() ? { ...base, kind: '卷宗', book, text: rest.join('::').trim() } : undefined;
  }
  if (text.startsWith('[角色]')) {
    const m = text.slice(4).trim().match(/^([^：:=，。；\s][^：:=，。；]{0,39}?)\s*(?:::|：|:|=)\s*(.*)$/u);
    return m && m[2].trim() ? { ...base, kind: '名籍', key: m[1].trim(), value: m[2].trim() } : undefined;
  }
  if (text.startsWith('[勘误]')) {
    const t = text.slice(4).trim();
    return t ? { ...base, kind: '勘误', text: t } : undefined;
  }
  if (text.startsWith('[货币]')) {
    const [name, ...rest] = text.slice(4).split(/::|：/).map(x => x.trim());
    return name ? { ...base, kind: '货币', name, desc: rest.join('：').trim() || '本局货币' } : undefined;
  }
  return undefined;
}

export function parseReportLines(raw: string): ParsedReport {
  const lines: ReportLine[] = [], pending: SettlementPending[] = [];
  let inside = false, found = false;
  for (const [i, source] of raw.split(/\r?\n/).entries()) {
    let text = source.trim();
    if (/^\[报\]/.test(text)) { inside = true; found = true; text = text.slice(3).trim(); if (!text) continue; }
    else if (/^\[[^\]]+\]/.test(text)) {
      inside = false;
      // 宽容接住写偏的旧块：结算轮模型仍写 [时][境][卷宗][角色][勘误][货币] 时，
      // 转成对应 [报] 行照常结算，不让时间/阶位/卷宗信息静默丢掉。
      const legacy = legacyBlockToReportLine(text, i + 1);
      if (legacy) { lines.push(legacy); found = true; }
      continue;
    }
    if (!inside || !text) continue;
    const p = text.split('|').map(s => s.trim()), base = { line: i + 1, raw: text };
    if (p.length === 2 && /^(兑现|作废)$/.test(p[0])) {
      const m = p[1].match(/^(承诺|钩子)?\s*[#＃]?(\d+)$/);
      if (m && Number(m[2]) > 0) lines.push({ ...base, kind: p[0] as '兑现' | '作废',
        ...(m[1] ? { targetKind: m[1] === '承诺' ? 'promise' as const : 'hook' as const } : {}),
        id: Number(m[2]) });
      else pending.push({ line: i + 1, raw: text, reason: '兑现/作废行格式错误，须写 兑现|承诺#N 或 作废|钩子#N' });
    }
    else if (p.length === 2 && /^(决定|变化)$/.test(p[0]) && /^[\p{L}][^\d|]{0,19}$/u.test(p[1]))
      lines.push({ ...base, kind: p[0] as '决定' | '变化', text: p[1] });
    // 承诺/钩子正文不含数字、只许期限后缀含数字（N轮内/中文数字轮内），
    // 否则 [报] 立账永远无期限、永不逾期（与 [摘要] 口径对齐）。
    else if (p.length === 2 && /^(承诺|钩子)$/.test(p[0])
      && /^[\p{L}][^\d|]{0,19}(?:[，,](?:\d+|[一二两三四五六七八九十百]+)轮内)?$/u.test(p[1]))
      lines.push({ ...base, kind: p[0] as '承诺' | '钩子', text: p[1] });
    else if (p.length === 7 && p[0] === '交易' && /^(买|卖|借|还|押|赎)$/.test(p[1]) && p[2] && p[3] && positive(p[4]) && (positive(p[5]) || p[5] === '未知') && p[6])
      // 085：金额位接受“未知”标记——082txu 实跑里模型把未知金额现编成 1 交差（格式强制正整数所逼）。
      // 未知金额的行解析成交易行（amount 占位 0，amountUnknown 置位），不作废、不入账；数量仍须正整数。
      lines.push({ ...base, kind: '交易', action: p[1] as '买' | '卖' | '借' | '还' | '押' | '赎', party: p[2], item: p[3], quantity: Number(p[4]), amount: p[5] === '未知' ? 0 : Number(p[5]), ...(p[5] === '未知' ? { amountUnknown: true } : {}), currency: p[6] });
    else if (p.length === 3 && p[0] === '登场' && p[1] && p[2] && !/\d/u.test(p[2]) && [...p[2]].length <= 40)
      // 082：身份句只拦阿拉伯数字，不拦中文数词——二叔是亲属称谓，二十年/三代弟子是自然描述，
      // 都不是数据；与决定/承诺/钩子行的 [^\d|] 口径一致。提示词“不含数字”仍作软性要求，不动提示词。
      lines.push({ ...base, kind: '登场', name: p[1], identity: p[2] });
    else if (p[0] === '时间' && p.length >= 2 && p[1] === '锚点' && p.slice(2).join('|').trim())
      lines.push({ ...base, kind: '时间', days: 0, anchor: p.slice(2).join('|').trim().slice(0, 60) });
    else if (p[0] === '时间' && p.length >= 2 && parseReportDays(p.slice(1).join('|')) !== undefined)
      lines.push({ ...base, kind: '时间', days: parseReportDays(p.slice(1).join('|'))! });
    else if (p[0] === '阶位' && p.slice(1).join('::').trim() && [...p.slice(1).join('::')].length <= 200)
      lines.push({ ...base, kind: '阶位', text: p.slice(1).join('::').trim() });
    else if (p[0] === '卷宗' && p.length >= 3 && p[1] && p.slice(2).join('|').trim())
      lines.push({ ...base, kind: '卷宗', book: p[1], text: p.slice(2).join('|').trim() });
    else if (p[0] === '卷宗删' && p.length >= 3 && p[1] && p.slice(2).join('|').trim())
      lines.push({ ...base, kind: '卷宗删', book: p[1], keyword: p.slice(2).join('|').trim() });
    else if (p[0] === '名籍' && p.length >= 3 && p[1] && p.slice(2).join('|').trim())
      lines.push({ ...base, kind: '名籍', key: p[1], value: p.slice(2).join('|').trim() });
    else if (p[0] === '勘误' && p.slice(1).join('|').trim())
      lines.push({ ...base, kind: '勘误', text: p.slice(1).join('|').trim() });
    else if (p[0] === '货币' && p[1])
      lines.push({ ...base, kind: '货币', name: p[1], desc: p.slice(2).join('|').trim() || '本局货币' });
    else pending.push({ line: i + 1, raw: text, reason: '格式错误或事实含糊，作废并标记未知' });
  }
  if (!found) pending.push({ raw: '', reason: '缺少[报]，本轮事实未知' });
  return { lines, pending, found };
}

function operation(line: CashTradeLine, state: GameState, turn: number, ordinal: number) {
  const direction = { 买: '支', 卖: '收', 借: '借', 还: '还' }[line.action];
  const op = readLedgerOperation(`${direction} ${line.amount} ${line.currency} :: 向${line.party}${line.action}${line.item}x${line.quantity}`, turn, ordinal, defaultCurrencyFor(state));
  if (!op) return op;
  op.currency = normalizeLedgerCurrency(state, op.currency);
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

/**
 * C11 接线：结算按 ID 认人。无身份册的旧档返回 unknown（调用方走旧名口径，
 * 不凭空发号）；有册时唯一命中给 ID、已故给 archived、同名多人给 ambiguous。
 */
export type SettlementPersonResolution =
  | { status: 'resolved' | 'archived'; personId: CharacterId }
  | { status: 'ambiguous' | 'unknown' };

export function resolveSettlementPerson(state: GameState, name: string): SettlementPersonResolution {
  const registry = peekCharacterRegistry(state.tujian);
  if (!registry) return { status: 'unknown' };
  const resolution = resolvePersonByName(registry, (name ?? '').trim());
  if (resolution.status === 'resolved') return { status: 'resolved', personId: resolution.id as CharacterId };
  if (resolution.status === 'archived' && resolution.candidateIds?.length === 1) {
    return { status: 'archived', personId: resolution.candidateIds[0] as CharacterId };
  }
  if (resolution.status === 'ambiguous') return { status: 'ambiguous' };
  return { status: 'unknown' };
}

/** 交易对方在册同名多人时为真：结算不许默认覆盖任一人物，须挂起。 */
export function partyIdentityAmbiguous(state: GameState, party: string): boolean {
  return resolveSettlementPerson(state, party).status === 'ambiguous';
}

/**
 * W-SETTLE-GATE duplicate 修复：内存不认得的新登场，发新号之前先问槽。
 * 槽是已提交的权威——人在槽里就是已落册，重报复用那张身份证，不新发号、
 * 不再提批（槽 revision 一动不动）；槽里多人同名照歧义、已故照拒登场；
 * 槽读不到失败闭合，不冒险发新号造成双写。认人口径与 resolveSettlementPerson
 * 同形，只是查的是槽里的册，不是内存里的册。
 */
type SlotPersonHit =
  | { status: 'resolved'; personId: CharacterId; registry: CharacterRegistry; person: PersonRecord }
  | { status: 'archived' | 'ambiguous' | 'unknown' | 'unreadable' };

async function resolveSlotPersonForName(gate: CharacterGate, name: string): Promise<SlotPersonHit> {
  let slotRegistry: CharacterRegistry | null;
  try {
    slotRegistry = await readSlotRegistry(gate.slotId);
  } catch {
    return { status: 'unreadable' };
  }
  if (!slotRegistry) return { status: 'unknown' };
  const resolution = resolvePersonByName(slotRegistry, (name ?? '').trim());
  if (resolution.status === 'resolved') {
    const person = slotRegistry.people[resolution.id as CharacterId];
    if (!person) return { status: 'unknown' };
    return { status: 'resolved', personId: resolution.id as CharacterId, registry: slotRegistry, person };
  }
  if (resolution.status === 'archived' && resolution.candidateIds?.length === 1) return { status: 'archived' };
  if (resolution.status === 'ambiguous') return { status: 'ambiguous' };
  return { status: 'unknown' };
}
/** 102 抵押校验（纯校验，不写状态）：重复抵押、持有不足、抵押方不在册、拿货币作押都拦。
 * 同一行重报的幂等由调用方按抵押 id 先判，这里不管。 */
export function pledgeProblem(line: Extract<ReportLine, { kind: '交易' }>, state: GameState, introduced?: Set<string>): SettlementPending | undefined {
  if (ledgerCurrencyNames(state).includes(line.item)) return problem(line, '货币不能作抵押物');
  // C11 接线：抵押方同名多人时挂起，不默认覆盖任一人物。
  if (partyIdentityAmbiguous(state, line.party)) return problem(line, `抵押方身份歧义：${line.party}在册有多人，不默认覆盖任一人物`);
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
    // C11 接线：借贷方同名多人时挂起（歧义不是未知，先判歧义，不许按未知拦死或默认覆盖）。
    if (line.action === '借' && partyIdentityAmbiguous(state, line.party)) return problem(line, `借贷方身份歧义：${line.party}在册有多人，不默认覆盖任一人物`);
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
  else if (line.kind === '卷宗' || line.kind === '卷宗删') {
    if (['__proto__', 'constructor', 'prototype'].includes(line.book) || [...line.book].length > 20)
      return problem(line, '卷宗册名不合法，未入册');
    if (line.book === '大事记') return problem(line, '大事记由决定/承诺/钩子行写入，卷宗行不整册覆盖大事记');
  } else if (line.kind === '名籍') {
    if (['__proto__', 'constructor', 'prototype'].includes(line.key) || [...line.key].length > 40)
      return problem(line, '名籍键不合法，未入档');
    if (/^(无|没有|暂无|未知)$/.test(line.value)) return problem(line, `名籍未写入：${line.key} 为空/无，原值保留`);
  } else if (line.kind === '货币') {
    const valid = /^[\p{L}\p{N}·_-]{1,24}$/u.test(line.name) && !Object.hasOwn(Object.prototype, line.name)
      && (isXianxia(state.genre) || !line.name.includes('灵石'));
    if (!valid) return problem(line, '货币未登记：名字不合规');
  }
  return undefined;
}

/**
 * W-SETTLE-GATE：结算登场走提交门。applyReportLines 是同步链，登场新人物须提批落册，
 * 故整条链改 async（settleTurn 同改；engine 唯一调用点跟进 await + 传门）。
 * gate 为 null 或门拒时该登场行进待核对、内存一字不动，结算其余行照常继续。
 */
export async function applyReportLines(state: GameState, lines: ReportLine[], turn: number, now: number = turn, opts: { gate?: CharacterGate | null } = {}): Promise<{ previewCandidate: GameState; pending: SettlementPending[]; timeSpans: SettlePlan['timeSpans'] }> {
  const candidate = safeClone(state), pending: SettlementPending[] = [];
  const timeSpans: SettlePlan['timeSpans'] = [];
  // 货币行先登记（与登场同理：同报新币种的交易行认它，不因行序被白名单拦下）；
  // 不合规的货币行不在这里报，循环里照常进待核对，不重复记。
  for (const l of lines) {
    if (l.kind !== '货币' || validateReportLine(l, candidate)) continue;
    const reg = ensureTujian(candidate);
    if (!reg.entries[l.name]) {
      const grade = findGrade(reg, '货币', '凡品·下品') ? '凡品·下品' : '凡品';
      upsertEntry(reg, { name: l.name, kind: '货币', grade, createdTurn: turn, desc: l.desc.slice(0, 200) });
    }
  }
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
  // 单价字段化：成交单价（amount÷quantity）写进 price/priceCurrency，
  // 最近一次成交为准（买入价/卖出价都是最近已知价），供 GenUI 加权算总价。
  const stampPrice = (item: string, unitPrice?: number, currency?: string) => {
    if (unitPrice === undefined || !Number.isFinite(unitPrice) || unitPrice < 0) return;
    for (const it of candidate.dash.items) {
      if (norm(it.name) !== norm(item)) continue;
      it.price = unitPrice;
      if (currency) it.priceCurrency = currency; else delete it.priceCurrency;
    }
  };
  const addGoods = (item: string, qty: number, party: string, unitPrice?: number, currency?: string) => {
    const items = candidate.dash.items;
    const ex = items.find(i => norm(i.name) === norm(item));
    if (ex) ex.qty = (ex.qty ?? 0) + qty;
    else items.push({ name: item, qty, desc: `向${party}买入` });
    stampPrice(item, unitPrice, currency);
  };
  /** 减货，钳制在零；返回没减掉的余量（货已被后行卖掉时，买入回滚靠它知道要追回几件卖出）。 */
  const removeGoods = (item: string, qty: number, unitPrice?: number, currency?: string): number => {
    // 卖出单价先盖到在册条目上，剩货带最近成交价；全卖完条目清掉无所谓。
    stampPrice(item, unitPrice, currency);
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
    const unitPrice = line.quantity > 0 ? line.amount / line.quantity : undefined;
    if (line.action === '买') addGoods(line.item, line.quantity, line.party, unitPrice, line.currency);
    else if (line.action === '卖') removeGoods(line.item, line.quantity, unitPrice, line.currency);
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
        addGoods(booked.line.item, booked.line.quantity, booked.line.party,
          booked.line.quantity > 0 ? booked.line.amount / booked.line.quantity : undefined, booked.line.currency);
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
      if (line.kind === '货币') {
        // 已在预登记里落册（或已在册）；这里不重复写。
      } else if (line.kind === '时间') {
        if (line.anchor) candidate.gameTime = { ...candidate.gameTime, anchor: line.anchor };
        if (line.days > 0) {
          const day = (candidate.gameTime?.day ?? 0) + line.days;
          if (Number.isFinite(day)) candidate.gameTime = { ...candidate.gameTime, day };
          timeSpans.push({ days: String(line.days), raw: line.raw, turn, at: now });
        }
      } else if (line.kind === '阶位') {
        // 与普通模式 [境] 同一入档函数：阶梯跳变拒绝、合并语义、突破销账都一样。
        const summary = applyCultivation(line.text, candidate, turn, false);
        if (!summary) pending.push(problem(line, '阶位未入档：格式无法解析或阶梯跳变被拒，原阶位保留'));
      } else if (line.kind === '卷宗') {
        if (line.book === '案底' && candidate.genre === 'locked-mystery') {
          if (!candidate.chronicle[line.book]) {
            candidate.chronicle[line.book] = line.text.slice(0, 1400);
            if (line.text.length > 1400) candidate.caseFactsOmittedChars = line.text.length - 1400;
            candidate.chronicleTurns = turn;
          } else pending.push(problem(line, '案底已封存，不覆盖'));
        } else {
          const kept = chronicleText(line.book, line.text);
          if (kept) {
            candidate.chronicle[line.book] = kept;
            candidate.chronicleTurns = turn;
          }
        }
      } else if (line.kind === '卷宗删') {
        if (line.book === '案底' && candidate.genre === 'locked-mystery') {
          pending.push(problem(line, '案底已封存，不删'));
        } else if (candidate.chronicle[line.book]) {
          const kept = candidate.chronicle[line.book].split('\n').filter(l => !l.includes(line.keyword));
          if (kept.length === candidate.chronicle[line.book].split('\n').length)
            pending.push(problem(line, `卷宗·${line.book} 未找到含「${line.keyword}」的条目，未删`));
          else { candidate.chronicle[line.book] = kept.join('\n').trim(); candidate.chronicleTurns = turn; }
        } else pending.push(problem(line, `卷宗·${line.book} 册不存在，未删`));
      } else if (line.kind === '名籍') {
        if (!candidate.character || typeof candidate.character !== 'object') candidate.character = {};
        candidate.character[line.key] = line.value;
      } else if (line.kind === '勘误') {
        const book = candidate.chronicle['勘误'] ?? '';
        if (!book.split('\n').includes(line.text)) {
          candidate.chronicle['勘误'] = book ? `${book}\n${line.text}` : line.text;
          candidate.chronicleTurns = turn;
        }
      } else if (line.kind === '登场') {
        const entries = peekTujian(candidate).entries;
        const existing = Object.hasOwn(entries, line.name) ? entries[line.name] : undefined;
        if (existing && existing.kind !== '人物') {
          // R6：撞名已在册的非人物条目不许静默吞掉，进待核对。
          pending.push(problem(line, `登场名字已被占用：${line.name}已在册为${existing.kind}，不是人物`));
        } else if (!existing && ledgerCurrencyNames(candidate).includes(line.name)) {
          // R6：货币名同样是被占用的名字（题材默认币种不必已进图鉴）。
          pending.push(problem(line, `登场名字已被占用：${line.name}是本局货币名`));
        } else if (existing?.personId) {
          // C11 接线：已绑身份证的重报先复核生命状态——已确认死亡不能重新登场（复生无口子）；
          // 存活/未知则静默跳过（重报幂等）。身份册丢了（手改档）时无法复核，不拦。
          const registry = peekCharacterRegistry(candidate.tujian);
          const person = registry?.people[existing.personId];
          if (person && person.life.status === 'dead') {
            pending.push(problem(line, `已确认死亡的人物不能重新登场：${line.name}`));
          }
        } else if (!existing) {
          // C11 接线：新登场按 ID 认人。有身份册时：歧义挂起、已故拒登场、
          // 唯一命中复用旧号、未知发新号；无身份册的旧档保持旧口径（按名落册，不凭空发号）。
          const reg = ensureTujian(candidate);
          const registry = peekCharacterRegistry(reg);
          if (!registry) {
            const grade = [...reg.ladders.人物].sort((a, b) => a.rank - b.rank)[0].name;
            upsertEntry(reg, { name: line.name, kind: '人物', grade, desc: line.identity, createdTurn: turn });
          } else {
            const resolved = resolveSettlementPerson(candidate, line.name);
            if (resolved.status === 'ambiguous') {
              pending.push(problem(line, `登场名字歧义：${line.name}在册有多人，不默认覆盖任一人物`));
            } else if (resolved.status === 'archived') {
              pending.push(problem(line, `已确认死亡的人物不能重新登场：${line.name}`));
            } else {
              let personId = resolved.status === 'resolved' ? resolved.personId : undefined;
              if (!personId) {
                // W-SETTLE-GATE：未知新登场先发号、再提批——发号（ensurePersonForName 的
                // registerPerson）与提批之间不写内存；门落册后才把身份册镜像进内存、再落条目。
                // 无门或门拒：该行进待核对，内存一字不动（不写身份册、不落条目），其余行照常结算。
                if (!opts.gate) {
                  pending.push(problem(line, `登场未提交：${line.name}未在册且无提交门，人物未登记`));
                } else {
                  // W-SETTLE-GATE duplicate 修复：内存不认得不等于没落册——发新号之前先问槽。
                  // 槽里已落册就复用那张身份证（不新发号、不再提批，槽 revision 一动不动），
                  // 只把槽里那条人记录并进内存册、再绑条目；槽里歧义/已故照挂起/拒登场；
                  // 槽读不到失败闭合；槽里没有才走原来的发号提批。
                  const slotHit = await resolveSlotPersonForName(opts.gate, line.name);
                  if (slotHit.status === 'resolved') {
                    personId = slotHit.personId;
                    reg.characters = {
                      ...registry,
                      revision: Math.max(registry.revision, slotHit.registry.revision),
                      people: { ...registry.people, [slotHit.personId]: slotHit.person },
                    };
                  } else if (slotHit.status === 'archived') {
                    pending.push(problem(line, `已确认死亡的人物不能重新登场：${line.name}`));
                  } else if (slotHit.status === 'ambiguous') {
                    pending.push(problem(line, `登场名字歧义：${line.name}在册有多人，不默认覆盖任一人物`));
                  } else if (slotHit.status === 'unreadable') {
                    pending.push(problem(line, `登场未提交：${line.name}槽身份册读不到，人物未登记`));
                  } else {
                    const ensured = ensurePersonForName(registry, line.name, { kind: 'settlement', ref: `T${turn}登场:${line.name}` });
                    if (ensured.ambiguous || !ensured.personId || !ensured.person) {
                      pending.push(problem(line, `登场名字歧义：${line.name}在册有多人，不默认覆盖任一人物`));
                    } else {
                      const submitted = await submitCharacterRegister(ensured.person, ensured.registry, opts.gate, `settlement:T${turn}:${line.name}`);
                      if (!submitted.ok) {
                        pending.push(problem(line, `登场未提交：${line.name}人物登记被门拒绝（${submitted.reason ?? 'rejected'}），未落册`));
                      } else {
                        personId = ensured.personId;
                        reg.characters = submitted.registry;
                      }
                    }
                  }
                }
              }
              if (personId) {
                const grade = [...reg.ladders.人物].sort((a, b) => a.rank - b.rank)[0].name;
                upsertEntry(reg, { name: line.name, kind: '人物', grade, desc: line.identity, createdTurn: turn, personId });
              }
            }
          }
        }
        // 已在册人物重报（无 personId 的旧条目）：静默跳过（重报幂等）；旧条目绑定走迁移计划，不在这里猜。
      } else if (line.kind === '兑现' || line.kind === '作废') {
        const item = (candidate.openItems ?? []).find(entry => entry.id === line.id
          && entry.status === 'open'
          && (line.targetKind === undefined || entry.kind === line.targetKind));
        if (item) {
          item.status = line.kind === '兑现' ? 'done' : 'void';
          item.closedRound = lifeRoundCount(candidate) + 1;
          const row = `T${turn}·[报] ${line.kind}|${item.kind === 'promise' ? '承诺' : '钩子'}#${item.id}`;
          const book = candidate.chronicle['大事记'] ?? '';
          if (!book.split('\n').includes(row)) candidate.chronicle['大事记'] = book ? `${book}\n${row}` : row;
        } else {
          pending.push(problem(line, `${line.kind}未生效：${line.targetKind === 'hook' ? '钩子' : line.targetKind === 'promise' ? '承诺' : ''}#${line.id} 不在未了结清单（号错/种类反/已结），未销账`));
        }
      } else if (line.kind === '变化') {
        // 变化行只进历史摘要（parseSummaryBlock 读原文），不进大事记、不立未了结账。
      } else if (line.kind === '决定' || line.kind === '承诺' || line.kind === '钩子') {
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
          // 退场堵口：承诺已退役到承诺账后，[报] 承诺不再立 openItems
          // 新账（只进大事记），否则对账 onlyOpen 脏、阶段回退双写；
          // 钩子照常。与 [摘要] 路径 skipPromiseCreates 同源判断。
          if (kind === 'promise'
            && shouldRetireOpenItemPromises(candidate, isMindHostEnabled(), true)) {
            // 只留大事记行（上面已写），不立旧账。
          } else {
          const create = parseOpenItemField(`新${line.kind}：${line.text}`, kind).creates[0];
          if (create) {
            const items = candidate.openItems ??= [];
            const itemKey = (text: string) => text.replace(/\s+/gu, ' ').trim().replace(/[，。；、\s]+/gu, '');
            if (!items.some(item => item.status === 'open' && item.kind === kind && itemKey(item.text) === itemKey(create.text))) {
              // turn 是消息下标命名空间；openItems 到期按人生轮比，落账前换算（本轮尚未入列，+1）。
              const lifeRound = lifeRoundCount(candidate) + 1;
              const roundOffset = (roundPairs(candidate).length + 1) - lifeRound;
              items.push({ id: allocOpenItemId(candidate), kind, text: create.text, deadlineRound: create.deadlineIn != null ? lifeRound + create.deadlineIn : create.deadlineAbsolute != null ? Math.max(lifeRound, create.deadlineAbsolute - roundOffset) : null, createdRound: lifeRound, status: 'open' });
            }
          }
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
  return { previewCandidate: candidate, pending, timeSpans };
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
  const receipts: string[] = [];
  const dayDelta = (candidate.gameTime?.day ?? 0) - (before.gameTime?.day ?? 0);
  if (dayDelta > 0) receipts.push(`时间推进${dayDelta}天（待核对跨度）`);
  if (candidate.gameTime?.anchor && candidate.gameTime.anchor !== before.gameTime?.anchor) receipts.push(`时间锚点${candidate.gameTime.anchor}`);
  if (JSON.stringify(candidate.cultivation ?? null) !== JSON.stringify(before.cultivation ?? null) && candidate.cultivation?.realm)
    receipts.push(`阶位${candidate.cultivation.realm}${candidate.cultivation.realmTier ? '·' + candidate.cultivation.realmTier : ''}`);
  for (const book of Object.keys(candidate.chronicle).sort())
    if (book !== '大事记' && candidate.chronicle[book] !== before.chronicle[book]) receipts.push(`卷宗·${book}已入册`);
  if (pending.length) receipts.push(`待核对${pending.length}条已记账`);
  rows.push(`[状] ${changes.length ? changes.join('；') : '未动'}${receipts.length ? ' · ' + receipts.join(' · ') : ''}`);
  return rows.join('\n');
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
/**
 * W2b：从“结算结果”推导批内命令（纯函数，只读 before/after/report）。
 * 每条命令只携带预期前态 + 增量；身份册（tujian.characters）的变化不在此列——
 * 它是 character.* 批的（W-SETTLE-GATE 登场提交），不重复携带。
 * 命令顺序与 [报] 行序一致：先流水、再抵押、再卷宗、再图鉴、最后五维。
 */
function buildSettlementCommands(before: GameState, after: GameState, report: ParsedReport, turn: number, batchId: string, startIndex: number, pending: readonly SettlementPending[] = []): SettlementCommand[] {
  const commands: SettlementCommand[] = [];
  const id = () => `${batchId}#${startIndex + commands.length}`;
  const tradeLineFor = (entryId: string) => {
    for (const l of report.lines) {
      if (l.kind !== '交易') continue;
      if (contentId(l, turn) === entryId) return l;
    }
    return undefined;
  };
  // 流水：新增流水行 → asset.transfer（业务键 = 流水操作号，内容哈希）。
  const prevEntries = new Set((before.ledger?.entries ?? []).map(e => e.id));
  for (const entry of after.ledger?.entries ?? []) {
    if (prevEntries.has(entry.id)) continue;
    const line = tradeLineFor(entry.id);
    const goods = line && (line.action === '买' || line.action === '卖')
      ? { item: line.item, qty: line.action === '买' ? line.quantity : -line.quantity }
      : undefined;
    commands.push({
      kind: 'asset.transfer', commandId: id(), businessKey: entry.id,
      payload: {
        entry: { id: entry.id, kind: entry.kind, amount: entry.amount, currency: entry.currency, desc: entry.desc, turn: entry.turn, at: entry.at, raw: entry.raw },
        ...(goods ? { goods } : {}),
      },
    });
  }
  // 抵押：新增登记 → asset.pledge；新增赎回 id → asset.redeem。
  const prevPledges = new Map((before.pledges ?? []).map(p => [p.id, p]));
  for (const p of after.pledges ?? []) {
    const prev = prevPledges.get(p.id);
    if (!prev) {
      commands.push({ kind: 'asset.pledge', commandId: id(), businessKey: p.id, payload: { pledge: { ...p } } });
    }
    for (const rid of (p.redeemIds ?? []).filter(x => !(prev?.redeemIds ?? []).includes(x))) {
      const line = report.lines.find((l): l is Extract<ReportLine, { kind: '交易' }> => l.kind === '交易' && l.action === '赎' && contentId(l, turn) === rid);
      commands.push({
        kind: 'asset.redeem', commandId: id(), businessKey: rid,
        payload: { pledgeId: p.id, item: p.item, party: p.party, qty: line?.quantity ?? 0, redeemId: rid },
      });
    }
  }
  // 卷宗：大事记新增行 → contract.create（决定/承诺/钩子各一）；本轮新增的
  // decisions/openItems 按行序附进同一命令，不另开命令。
  const newDecisions = (after.decisions ?? []).filter(d => !(before.decisions ?? []).some(b => b.type === d.type && b.text === d.text && b.at === d.at));
  const newOpenItems = (after.openItems ?? []).filter(item => !(before.openItems ?? []).some(b => b.id === item.id));
  const usedOpenItems = new Set<number>();
  const beforeRows = new Set((before.chronicle?.['大事记'] ?? '').split('\n').filter(Boolean));
  for (const row of (after.chronicle?.['大事记'] ?? '').split('\n').filter(Boolean)) {
    if (beforeRows.has(row)) continue;
    const m = /^T\d+·\[报\] (决定|承诺|钩子)\|(.+)$/.exec(row);
    const kind = (m?.[1] ?? '') as '决定' | '承诺' | '钩子';
    const text = norm(m?.[2] ?? row);
    const decision = kind === '决定'
      ? newDecisions.find(d => d.type === 'decision' && norm(d.text) === text)
      : undefined;
    const openItem = kind !== '决定'
      ? newOpenItems.find(item => !usedOpenItems.has(item.id) && item.status === 'open' && item.kind === (kind === '承诺' ? 'promise' : 'hook'))
      : undefined;
    if (openItem) usedOpenItems.add(openItem.id);
    commands.push({
      kind: 'contract.create', commandId: id(), businessKey: row,
      payload: { row, kind, text, ...(decision ? { decision: { ...decision } } : {}), ...(openItem ? { openItem: { ...openItem } } : {}) },
    });
  }
  // 图鉴：新增条目 → entity.create（登场落条；人物登记本身是 character.* 批的）。
  const prevEntryNames = new Set(Object.keys(peekTujian(before).entries));
  for (const [name, entry] of Object.entries(peekTujian(after).entries)) {
    if (prevEntryNames.has(name)) continue;
    commands.push({ kind: 'entity.create', commandId: id(), businessKey: `entry:${name}`, payload: { entry: { ...entry } } });
  }
  // 五维：结算只动 wealth（净变同向 ±1）→ entity.update（主角实体属性；
  // 主角的实体引用待第 34 模块字段归属表冻结，本波只定形状、不编 ID）。
  // 时间：gameTime 净变化 → time.advance（只记旧记录值 + 待核对跨度，不推进已提交时钟）。
  if (JSON.stringify(after.gameTime ?? null) !== JSON.stringify(before.gameTime ?? null)) {
    commands.push({
      kind: 'time.advance', commandId: id(), businessKey: `time:T${turn}`,
      payload: {
        days: (after.gameTime?.day ?? 0) - (before.gameTime?.day ?? 0),
        expectedDay: before.gameTime?.day ?? null, nextDay: after.gameTime?.day ?? null,
        expectedAnchor: before.gameTime?.anchor ?? null, anchor: after.gameTime?.anchor ?? null,
      },
    });
  }
  // 阶位：cultivation 净变化 → cultivation.update（突破事件随行，门内去重落事件日志）。
  if (JSON.stringify(after.cultivation ?? null) !== JSON.stringify(before.cultivation ?? null)) {
    const prevEventIds = new Set((before.eventLog?.events ?? []).map(e => e.id));
    const events = (after.eventLog?.events ?? []).filter(e => !prevEventIds.has(e.id));
    commands.push({
      kind: 'cultivation.update', commandId: id(), businessKey: `cultivation:T${turn}`,
      payload: { expectedPrior: before.cultivation ?? null, next: after.cultivation ?? null, ...(events.length ? { events } : {}) },
    });
  }
  // 卷宗（大事记除外，它走 contract.create 行）：整册净变化 → chronicle.replace。
  for (const book of [...new Set([...Object.keys(before.chronicle), ...Object.keys(after.chronicle)])].sort()) {
    if (book === '大事记' || before.chronicle[book] === after.chronicle[book]) continue;
    commands.push({
      kind: 'chronicle.replace', commandId: id(), businessKey: `chronicle:${book}:T${turn}`,
      payload: {
        book, expectedPrior: before.chronicle[book] ?? null, next: after.chronicle[book] ?? '',
        chronicleTurns: after.chronicleTurns, caseFactsOmittedChars: after.caseFactsOmittedChars ?? null,
      },
    });
  }
  // 名籍：character 键净变化 → character.update（逐键，expectedPrior 防覆盖）。
  for (const k of [...new Set([...Object.keys(before.character ?? {}), ...Object.keys(after.character ?? {})])].sort()) {
    if (JSON.stringify(before.character?.[k]) === JSON.stringify(after.character?.[k])) continue;
    commands.push({
      kind: 'character.update', commandId: id(), businessKey: `character:${k}:T${turn}`,
      payload: { key: k, expectedPresent: Object.hasOwn(before.character ?? {}, k), expectedPrior: before.character?.[k] ?? null, next: after.character?.[k] ?? null },
    });
  }
  // 待核对：逐条 pending.open 进同一结算批——能结的照常结、不能结的逐条落账，
  // 与未迁移槽进 ledger.pending 同一口径，不再整轮失败。
  const prevPendingIds = new Set((before.ledger?.pending ?? []).map(e => e.id));
  for (const entry of after.ledger?.pending ?? []) {
    if (prevPendingIds.has(entry.id)) continue;
    commands.push({
      kind: 'pending.open', commandId: id(), businessKey: entry.id,
      payload: { pendingId: entry.id, raw: entry.raw, reason: entry.reason, turn, source: { ref: `turn:${turn}:settlement` } },
    });
  }
  void pending;
  const statKeys = Object.keys(after.stats).filter(k => (after.stats as unknown as Record<string, number>)[k] !== (before.stats as unknown as Record<string, number>)[k]);
  if (statKeys.length) {
    const delta: Record<string, number> = {};
    const expectedPrior: Record<string, number> = {};
    for (const k of statKeys) {
      expectedPrior[k] = (before.stats as unknown as Record<string, number>)[k];
      delta[k] = (after.stats as unknown as Record<string, number>)[k] - (before.stats as unknown as Record<string, number>)[k];
    }
    commands.push({ kind: 'entity.update', commandId: id(), businessKey: `stats:T${turn}`, payload: { entityId: 'protagonist', expectedPrior, delta } });
  }
  return commands;
}

/**
 * W2b：settleTurn 改为纯规划函数——输入 (state, raw)，输出规划，不碰输入状态。
 * applyReportLines 在隔离克隆上算候选（登场登记仍走 W-SETTLE-GATE 的门内提交，
 * 那是独立的 character.* 批，不属于本结算批；见报告未解决第 2 条）。
 * 返回里没有 ok：规划完成 ≠ 已提交；提交与否只看 execute 的返回。
 */
export async function settleTurn(state: GameState, raw: string, opts: { turn: number; now?: number; isSilentInput?: boolean; gate?: CharacterGate | null; batchId?: string; startIndex?: number }): Promise<SettlePlan> {
  const report = parseReportLines(raw);
  const silentPending = opts.isSilentInput ? report.lines.map(line => problem(line, '沉默输入不许报新行动')) : [];
  if (opts.isSilentInput) for (const item of report.pending) if (item.raw) item.reason = '沉默输入不许报新行动；格式错误或事实含糊';
  const { previewCandidate, pending, timeSpans } = await applyReportLines(state, opts.isSilentInput ? [] : report.lines, opts.turn, opts.now ?? opts.turn, { gate: opts.gate ?? null });
  let inReport = false;
  const prose = raw.split(/\r?\n/).filter(line => {
    const header = /^\[([^\]]+)\]/.exec(line.trim());
    if (header) { inReport = header[1] === '报'; return false; }
    return !inReport;
  }).join('\n');
  const previous = new Set((state.ledger?.entries ?? []).map(e => e.id));
  const delta = (previewCandidate.ledger?.entries ?? []).filter(e => !previous.has(e.id));
  // 082：[报] 交易行数即覆盖数（报出的行或已入账、或已有自己的待核对）；沉默轮报行全作废，覆盖数归零。
  const reportedTrades = opts.isSilentInput ? 0 : report.lines.filter(l => l.kind === '交易').length;
  const unsettledTrades = checkUnreportedSettledTrades(prose, previewCandidate, reportedTrades);
  // 088：本轮是否在谈交易——[报] 有交易行，或本轮有已入账流水，或正文已有未入账成交信号；
  // 金额检查只在谈交易时才对无方向动词的金额提及也对账（见 checkProseAmounts）。
  const inTradeContext = reportedTrades > 0 || delta.length > 0 || unsettledTrades.length > 0;
  const allPending = [...report.pending, ...silentPending, ...pending, ...checkProseAmounts(prose, delta, previewCandidate, { inTradeContext }), ...unsettledTrades];
  // 待核对逐条进候选账本（id 稳定可去重）：已迁移槽经 pending.open 命令落槽、
  // 未迁移槽随候选合并回 live，两路同一形状、同一 id，不再一面整轮失败一面进账。
  const led = previewCandidate.ledger ??= { entries: [] };
  led.pending ??= [];
  allPending.forEach((item, i) => {
    const id = `settle:T${opts.turn}:${i}`;
    if (!led.pending!.some(entry => entry.id === id)) led.pending!.push({ id, raw: item.raw, reason: item.reason });
  });
  led.checkedFromTurn ??= opts.turn;
  const commands = buildSettlementCommands(state, previewCandidate, report, opts.turn, opts.batchId ?? `settle-turn-${opts.turn}`, opts.startIndex ?? 0, allPending);
  return { commands, previewCandidate, pending: allPending, settlementText: renderSettlementBlock(previewCandidate, state, opts.turn, allPending), report, timeSpans };
}

/* —— W2b：引擎整批提交缝（settleTurn 纯规划 → execute） —— */

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 现读槽 revision（只读事务，不写）。返回 null = IDB 里没有该槽的 v2 记录
 * （未迁移槽）或本环境根本没有 IDB v2（无后端、无 indexedDB）——两种都走旧路。
 * 真实 IDB 故障时抛错，调用方不猜模式、不绕门（本轮失败）。
 */
export async function readSlotRevisionOrNull(slotId: string): Promise<number | null> {
  if (!v2Available()) return null;
  let revision: number | null = null;
  await runV2Transaction(['slots'], 'readonly', async tx => {
    const rec = (await tx.get('slots', slotId)) as V2SlotRecord | undefined;
    revision = rec && typeof rec.revision === 'number' ? rec.revision : null;
  });
  return revision;
}

/**
 * 把工作克隆上攒的历史待办（[果]/[界] 规划时 appendEvent / noteTimelineTransition
 * 落在克隆对象名下的 WeakMap 条目）转到 live state 上，供回合保存时的 flush 提交。
 * 草案按原文重建输入再排队（eventId 会重新 mint——批内没有 history.append 命令
 * 引用它，flush 是唯一提交方，不会双写）；跨度与转界记录原样转记。
 * 只在提交成功后调用；被拒/待核对时工作克隆连同待办一起丢弃。
 */
export function transferPendingHistory(source: GameState, target: GameState): void {
  const taken = takePendingHistory(source);
  if (!taken) return;
  for (const item of taken.drafts) {
    const draft = item.draft;
    const participants = draft.participants;
    const list = participants && participants.known ? participants.value : [];
    const entities = list.filter(p => p.role === 'mentioned' && p.rawName).map(p => p.rawName as string);
    const personIds = list
      .filter(p => p.role === 'person' && p.entityId.known === true)
      .map(p => (p.entityId as { known: true; value: StableId }).value);
    const sourceRef = (draft.sourceRefs ?? [])[0];
    queueHistoryDraft(target, {
      legacyId: item.legacyId,
      kind: draft.kind,
      summary: draft.fact.summary,
      source: sourceRef?.trust === 'host' ? 'auto' : 'ai',
      ...(entities.length ? { entities } : {}),
      ...(personIds.length ? { personIds } : {}),
      ...(draft.participantsOmitted ? { participantsOmitted: draft.participantsOmitted } : {}),
      turn: draft.turn ?? 0,
      at: draft.at ?? Date.now(),
      ...(item.revisesLegacyId ? { revisesLegacyId: item.revisesLegacyId } : {}),
      ...(draft.status === 'closed' || draft.status === 'void'
        ? { status: draft.status, lifecycleOperator: draft.lifecycle?.operator, lifecycleReason: draft.lifecycle?.reason }
        : {}),
    });
  }
  for (const span of taken.spans) recordUnverifiedTimeSpan(target, span);
  for (const note of taken.notes) noteTimelineTransition(target, note.move, note.turn);
}

/** 诊断批号：内容哈希决定——同一条待核对重提即同一批号，门内按 duplicate 返回原结果。 */
function diagnosticBatchId(slotId: string, pendingId: string, reason: string): string {
  // 不掺随机 failedBatchId：重试同一条待核对必须同批号同载荷，门内 duplicate 不重复记。
  const digest = toHex(sha256(new TextEncoder().encode(JSON.stringify({ slotId, pendingId, reason }))));
  return `pending-open:${digest}`;
}

/**
 * 诊断批（pending.open）：逐条待核对各开一单命令批，经同一门提交；只记幂等记录，
 * 不改资产、不 bump revision、不发布声称成交的正文。任一诊断批被拒即抛错
 * （创建 pending 本身落盘失败，须显式报错，不许静默吞掉）。
 */
export async function submitPendingDiagnostics(
  slotId: string, _failedBatchId: string, turn: number, pending: readonly SettlementPending[],
  submit: (batch: Batch) => Promise<TransactionResult>,
): Promise<void> {
  const baseRevision = await readSlotRevisionOrNull(slotId);
  if (baseRevision === null) throw new Error('待核对记录未能落盘：槽未迁移，本轮未保存。');
  for (let i = 0; i < pending.length; i++) {
    const item = pending[i];
    const pendingId = `settle:T${turn}:${i}`;
    const batchId = diagnosticBatchId(slotId, pendingId, item.reason);
    const result = await submit({
      schemaVersion: 1, rulesVersion: SETTLEMENT_RULES_VERSION, storeId: 'wanshi', slotId,
      branchId: 'main', baseRevision, batchId, actor: SETTLEMENT_BATCH_ACTOR, cause: `turn:${turn}:pending`,
      commands: [{ kind: 'pending.open', commandId: `${batchId}#0`, payload: { pendingId, reason: item.reason, failedBatchId: `settle:T${turn}` } }],
    });
    if (result.status === 'rejected') throw new Error(`待核对记录未能落盘（${result.code}），本轮未保存。`);
    // committed / duplicate 都算落盘（duplicate = 同一批已记过，不重复记）。
  }
}

export interface SubmitSettledTurnInput {
  /** Isolated App candidates can preflight, then commit with their snapshot. */
  atomicCandidate?: boolean;
  state: GameState;
  /** 隔离工作克隆：后果/时间线/结算都在它上面规划；历史待办也攒在它名下。 */
  working: GameState;
  /** 结算规划；e13 关或守卫命中时为 null（本轮不结算，只交后果/时间线/正文）。 */
  plan: SettlePlan | null;
  timelineCommands: readonly SettlementCommand[];
  crisisCommands: readonly SettlementCommand[];
  slotId: string;
  batchId: string;
  turn: number;
  /** 本轮正文（不含结算块；结算块只在 committed 后追加）。 */
  raw: string;
  /** 提交函数：生产传 execute；测试可注入桩。 */
  submit: (batch: Batch) => Promise<TransactionResult>;
}

/**
 * W2b：把一轮的规划拼成一批调 execute。
 * - 有待核对 → 能结的部分照常提交，待核对逐条 pending.open 进同一批落账，
 *   发布不声称全部结算（claimsSettled=false + unverified）；与未迁移槽进
 *   ledger.pending 同一口径，本轮照常保存，不整轮失败。
 * - 无状态变化（无时间线/后果/结算命令、事件日志也未变）→ 只有正文要发，不调门，
 *   直接镜像（内容与原状态一致）并返回——纯正文轮不因门里还没有 narrative.publish
 *   kind 而失败；门接 narrative.publish 后可撤掉这条 carve-out。
 * - committed / duplicate → 预览镜像进 live state、历史待办转过去；调用方再追加
 *   settlementText、入列正文。duplicate 时镜像与首次提交同一份预览，不重复入账
 *   （流水操作号内容键去重是第二道防线）。
 * - rejected → 原批零提交，另交诊断批（带被拒原因），然后抛错（本轮失败、不保存）。
 * 抛错即本轮失败：引擎的 catch 走既有“本轮未保存”路径，App 不保存本轮。
 */
export async function submitSettledTurn(input: SubmitSettledTurnInput): Promise<void> {
  const { state, working, plan, slotId, batchId, turn, raw } = input;
  const pending = plan?.pending ?? [];
  const settlementText = plan?.settlementText ?? '';
  const stateCommands: SettlementCommand[] = [...input.timelineCommands, ...input.crisisCommands, ...(plan?.commands ?? [])];
  const eventLogChanged = JSON.stringify(working.eventLog ?? null) !== JSON.stringify(state.eventLog ?? null);
  if (stateCommands.length === 0 && !eventLogChanged) {
    // 纯正文轮：无状态变化不调结算门，但发布守卫照样认领——
    // 同 turn 已发布过（纯正文或带结算）时改内容次发在此拒绝，不绕守卫。
    const publicationText = settlementText ? `${raw}\n${settlementText}` : raw;
    const claimed = input.atomicCandidate
      ? await preparePublication(state, slotId, 'main', turn, batchId, publicationText)
      : await claimPublication(slotId, 'main', turn, batchId);
    if (!claimed) {
      throw new Error(`第 ${turn} 轮已经发布过，改内容二次发布被拒绝，本轮未保存。`);
    }
    const preview = plan?.previewCandidate ?? working;
    for (const k of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[k];
    Object.assign(state, preview);
    transferPendingHistory(working, state);
    for (const span of plan?.timeSpans ?? []) recordUnverifiedTimeSpan(state, span);
    return;
  }
  const publish: SettlementCommand = {
    kind: 'narrative.publish', commandId: `${batchId}#${stateCommands.length}`,
    payload: {
      text: settlementText ? `${raw}\n${settlementText}` : raw,
      turn,
      publication: {
        // 有待核对时不声称全部结算：已结部分是事实，未结部分明标 unverified。
        claimsSettled: plan !== null && pending.length === 0,
        facts: stateCommands.map(c => c.commandId),
        assertsFact: true,
        ...(pending.length ? { unverified: true } : {}),
      },
    },
  };
  const commands = [...stateCommands, publish];
  // baseRevision 必须在 settleTurn 之后现读：登场登记（character.* 独立批）可能已 bump。
  const baseRevision = await readSlotRevisionOrNull(slotId);
  if (baseRevision === null) throw new Error('结算提交失败：槽未迁移，本轮未保存。');
  const batch: Batch = {
    schemaVersion: 1, rulesVersion: SETTLEMENT_RULES_VERSION, storeId: 'wanshi', slotId,
    branchId: 'main', baseRevision, batchId, actor: SETTLEMENT_BATCH_ACTOR,
    cause: plan ? `turn:${turn}:settle` : `turn:${turn}`,
    commands,
  };
  const result = input.atomicCandidate ? await prepareTurnSettlement(state, batch) : await input.submit(batch);
  if (result.status === 'rejected') {
    // 原子候选被拒时不另写诊断批：候选快照不会保存，诊断
    // 单独落 v2 会与 kv 分叉并可能被后续同步覆盖。拒绝原因
    // 随抛错明示，同内容重试仍走同一确定性批号。
    if (!input.atomicCandidate)
      await submitPendingDiagnostics(slotId, batchId, turn, [{ raw: '', reason: `结算批被提交门拒绝（${result.code}）：${result.details}` }], input.submit);
    const reason = result.details.match(/branch\.transition (?:reset\.\w+|checkpoint changed|active snapshot missing)|already published|already committed|timeline already has a checkpoint/)?.[0];
    throw new Error(`本轮结算被提交门拒绝（${result.code}${reason ? ' · '+reason : ''}），本轮未保存。`);
  }
  // Prepared only modifies the App candidate; live state waits for the CAS receipt.
  const preview = plan?.previewCandidate ?? working;
  for (const k of Object.keys(state)) delete (state as unknown as Record<string, unknown>)[k];
  Object.assign(state, preview);
  transferPendingHistory(working, state);
  for (const span of plan?.timeSpans ?? []) recordUnverifiedTimeSpan(state, span);
}
