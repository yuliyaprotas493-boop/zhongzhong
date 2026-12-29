import { chronicleText, isFormLabel } from '../core/storyDetails';
import { outsideWidgets, WIDGET_TAG_OPEN_RE, widgetOpening, closesWidget, strayWidgetEnd } from './widgetFence';
import { storyLine, visibleMarkedProse } from './proseMarker';
// 块协议解析器：把主持输出的每一行解析成块对象（对齐 v59 parseLine + BlockParser）
import { reactive } from 'vue';
import { isXianxia } from '../text/genreMeta';
import { BASE_STATS, STAT_META } from '../text/statsMeta';
import { appendEvent } from '../core/eventLog';
import { markPendingHistory, recordUnverifiedTimeSpan, rollbackPendingHistory, type PendingHistoryMark } from '../core/history/pending';
import { ensureTujian, findGrade, peekTujian, upsertEntry } from '../core/tujian';
import { applyWorldSchemaPatch, parseInlineSchemaLine } from '../core/worldSchema';
import { extractUnitPrice } from '../core/itemPrice';
import { cappedExcerpt } from '../core/mind/omittedNote';
import { parseDayCount, parseDurationDays } from '../core/chineseNumber';
import { applyCultivation } from '../core/cultivation';
import { scanFences, leadingWireEnvelope } from '../genui/fenceAlias';
import { isOpenOutput, sanitizeVisibleOutputText } from '../core/openOutputConfig';
import { defaultCurrencyFor, ledgerIncomeSourceWarning, ledgerOperationWarning, normalizeLedgerCurrency, parseLedgerRow, readLedgerOperation, sameLedgerOperation, samePendingLedgerOperation } from '../core/ledger';
import type { EventLogData, GameBlock, GameState, ChoiceItem, DashItem, DashPerson, QuestItem, LedgerEntry, RegistrationBlock, PlanBlock, WidgetBlock } from '../types';

let blockSeq = 0;
const nextId = () => ++blockSeq;
/** 冷回放重建前归零：同一存档重建两次块 id 逐个相同，阅读锚点不随载入次数漂移。 */
export function resetBlockSeq(): void { blockSeq = 0; }

export interface ParseCtx {
  blocks: GameBlock[];
  state: GameState;
  /** 流式期间未完结的正文/思考索引，以及当轮唯一的记账组索引 */
  lastProse: number | null;
  lastThink: number | null;
  ledgerIndex: number | null;
  registration?: RegistrationBlock;
  /** 回放重建（rebuildFeed）时该条主持消息在 messages 中的下标；流式时缺省 */
  replayTurn?: number;
  ledgerOrdinal: number;
  ledgerSeen: Set<string>;
  /** 078b-3 E13（v2 结算）轮次：旧结算块只渲染、不写状态，结算器是唯一提交入口。
      流式由 App 按本轮 TurnOptions.ablation 传；回放由消息里的结算块判定（isSettlementMessage）。
      回放幂等：本标志只关状态写入、不关渲染；流式与回放按同一原文渲染同一行，收敛到同一终态。 */
  e13?: boolean;
  /** 创角兜底（v1.3.26）：上一行刚建的单选/下拉/多选表单，等后面的 * 列表行来补选项 */
  pendingForm?: { idx: number; listed: boolean } | null;
  /** 088：上一行是裸 [选] 头（后面没跟标题），等后面的裸“标题 :: 说明”行来补选项；
      50 轮语料里 20 轮是这种写法（每轮 4–6 条），旧解析只认出行首带 [选] 的行，
      这些轮次在界面上只剩一个“继续”按钮，方向全掉进正文里。 */
  bareChoice?: boolean | null;
  numberCue?: boolean;
  numberLastBare?: boolean;
  numberPending?: { n: number; item: ChoiceItem; line: string; proseIndex: number; bare?: boolean };
  numberLast?: number;
  /** 创角兜底（v1.3.26）：上一行 [卷宗] 册名，等后面的 |…| 表格行续进同一册 */
  pendingChronicle?: { book: string; receipted: boolean } | null;
  /** 创角兜底（v1.3.26）：上一行刚建的裸表 dtable 块，等后面的 |…| 行续进来 */
  lastDtable?: number | null;
  /** 自由交互组件流式解析状态：正在接收的 widget 块下标 */
  activeWidget?: number | null;
  legacyLedgerMatched?: Set<LedgerEntry>;
  /** REPORT-120：上一行是独占一行的 [密] 标签，下一非空行是秘密内容，不进展示。 */
  pendingMindSecret?: boolean;
  /** 解析事务（MEMORY-2.1-02）：仅流式路径由 BlockParser 自动开启 */
  tx?: ParseTx;
}

export interface ParseTx {
  snap: Record<string, unknown> | null;
  aborted: boolean;
  turn: number;
  /** 事务开始时 pendingHistory 三表长度；rollback 同批截回。 */
  pendingMark: PendingHistoryMark;
}

// 回放幂等：重试先回滚流式事务快照；回放只解析存档文本，不重跑结算器。
// P1-3：快照必须含 pledges——抵押登记在结算器里写（settlement.ts:265），
// 中止/重试后若不回滚，会留下“押了一件从未到手（或已退款）的货”的错账。
const TX_FIELDS = [
  'stats', 'lastDeltas', 'decisions', 'dash', 'chronicle', 'chronicleTurns',
  'ended', 'phase', 'cultivation', 'character', 'ledger', 'pledges', 'eventLog', 'gameTime', 'tujian',
] as const;

function snapshotState(st: GameState): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const k of TX_FIELDS) raw[k] = (st as unknown as Record<string, unknown>)[k];
  return JSON.parse(JSON.stringify(raw));
}

export function newCtx(state: GameState, replayTurn?: number, e13 = false): ParseCtx {
  // blocks 必须是响应式数组：解析器在流式期间直接 push，非响应式数组不会触发界面更新
  return { blocks: reactive([] as GameBlock[]), state, lastProse: null, lastThink: null, ledgerIndex: null, replayTurn, ledgerOrdinal: 0, ledgerSeen: new Set(), pendingForm: null, pendingChronicle: null, lastDtable: null, bareChoice: null, e13 };
}

/** E13 结算块判定（供回放）：结算器渲染的结算块只由 renderSettlementBlock（settlement.ts）产出——
 * 无收支时一行“结算：本轮无收支”，有成交未入账时一行“结算：本轮有成交未入账（金额未知，待核对）”（082），
 * 有收支时 [账] 行的 kind 是英文（income/expense/debt/credit/repay/adjust），
 * 模型按旧协议写的是中文收/支/欠/借/赊/还。消息里带结算块，即本轮走过 v2 结算，
 * 回放时旧结算块只渲染、不写状态（结算流水已在存档里，不重复入账）。 */
export function isSettlementMessage(content: string): boolean {
  return /(?:^|\n)结算：本轮(?:无收支|有成交未入账（金额未知，待核对）)(?:\n|$)/.test(content)
    || /(?:^|\n)\[账\] (?:income|expense|debt|credit|repay|adjust) \d+ /.test(content);
}

/**
 * 幕序口径（A03）：流式解析发生在用户消息已入列之后，此时 messages.length 恰好是
 * 本条主持消息即将占据的下标；回放重建时由调用方显式传入同一下标——两种路径同口径，
 * 账目幂等键因此跨流式/回放一致。
 */
function ctxTurn(ctx: ParseCtx): number {
  return ctx.replayTurn ?? ctx.tx?.turn ?? ctx.state.messages.length;
}

function isReplayCtx(ctx: ParseCtx): boolean { return ctx.replayTurn !== undefined; }

/** 回放重建时 boundary 之前的状态写入已在快照里，不重复写；之后的重放照常写。 */
const isPreBoundaryReplay = (ctx: ParseCtx, st: GameState) => ctx.replayTurn !== undefined && ctx.replayTurn <= (st.timeline?.boundary || -1);

function appendRegistration(ctx: ParseCtx, field: 'character' | 'cultivation', summary: string) {
  if (!summary || isReplayCtx(ctx)) return;
  const note = ctx.registration ??= { id: nextId(), type: 'registration', character: [], cultivation: [] };
  if (!note[field].includes(summary)) note[field].push(summary);
}

/** 已保存的旧版内容哈希，仅用于兼容匹配。 */
function ledgerHash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 'L' + (h >>> 0).toString(36);
}

function backfillLegacyLedger(ctx: ParseCtx, text: string, turn: number, ordinal: number) {
  const row = parseLedgerRow(text, true, defaultCurrencyFor(ctx.state));
  if (!row || !Number.isFinite(row.amount)) return;
  const { kind, amount, reason } = row;
  const currency = normalizeLedgerCurrency(ctx.state, row.currency);
  const desc = reason || text;
  const id = `L1:${turn}:#${ordinal}`;
  const legacyId = ledgerHash(`${turn}|${kind}|${amount}|${currency}|${desc}`);
  const ledger = ctx.state.ledger ?? (ctx.state.ledger = { entries: [] });
  const entries = ledger.entries;
  // 缺币种的旧行没有币种信息：回填比对时不拿币种卡它（币种以已存条目为准），
  // 避免主币声明之后回放旧行因默认币种变了而重复入账；有显式币种的仍按币种比对。
  const hasExplicitCurrency = /^(?:报销|[收入支出欠借赊还校纠])\s*[+-]?\d+(?:\.\d+)?\s*[\p{L}][\p{L}\p{N}·_-]*\s*(?:::|：)/u.test(text);
  const sameRow = (entry: LedgerEntry) => entry.turn === turn && entry.kind === kind && entry.amount === amount
    && (!hasExplicitCurrency || (entry.currency || defaultCurrencyFor(ctx.state)) === currency) && (entry.raw === text || entry.desc === desc);

  // 回放幂等：每个缺失账块只按主持消息下标和账块序号回填一次，已落旧哈希的流水沿用原归并口径。
  if (entries.some(entry => entry.id === id || (entry.id === legacyId && sameRow(entry)))) return;
  const matched = ctx.legacyLedgerMatched ??= new Set<LedgerEntry>();
  const saved = entries.find(entry => !(typeof entry.id === 'string' && entry.id.startsWith('L1:'))
    && !matched.has(entry) && sameRow(entry));
  if (saved) matched.add(saved);
  else entries.push({ id, kind, amount, currency, desc, turn, at: ctx.replayTurn !== undefined ? 0 : Date.now(), raw: text });
}

/** [货币] 声明行 → 图鉴货币条目（程序侧确定性登记，不靠模型调工具）。
 * 格式：[货币] 名字 :: 汇率与说明（主币先写，一行一个）。
 * 名字合规才认（与账本白名单同口径；非仙侠不认含“灵石”的名字）；已在册的
 * （任何类别）一律不动，不覆盖；永不抛错。汇率只记进条目介绍供主持参考，
 * 账目仍不做跨币种换算。
 * 回放幂等：已在册的跳过登记，只渲染确认行，不重复落册、不重复入账。 */
function registerCurrency(ctx: ParseCtx, text: string): void {
  const st = ctx.state;
  const [namePart, ...rest] = text.split(/::|：/);
  const name = (namePart || '').trim();
  // REPORT-257：说明超 200 字帽内明说未列字数，不静默截断。
  const desc = cappedExcerpt(rest.join('：').trim() || '本局货币', 200);
  const valid = /^[\p{L}\p{N}·_-]{1,24}$/u.test(name) && !Object.hasOwn(Object.prototype, name)
    && (isXianxia(st.genre) || !name.includes('灵石'));
  if (!valid) {
    appendLedgerRow(ctx, '货币未登记：名字不合规', true);
    return;
  }
  try {
    const reg = ensureTujian(st);
    if (reg.entries[name]) {
      appendLedgerRow(ctx, `货币已登记：${name}（已在册）`, true);
      return;
    }
    const grade = findGrade(reg, '货币', '凡品·下品') ? '凡品·下品' : '凡品';
    upsertEntry(reg, { name, kind: '货币', grade, createdTurn: ctxTurn(ctx), desc });
    appendLedgerRow(ctx, `货币已登记：${name}（${desc}）`, true);
  } catch {
    appendLedgerRow(ctx, `货币未登记：${name}`, true);
  }
}

export function applyStats(text: string, st: GameState) {
  const map: Record<string, string> = { 身体: 'health', 财产: 'wealth', 心性: 'mood', 见识: 'wisdom', 关系: 'bond' };
  // 冒号可有可无：合同没定分隔符，模型两种都写（“身体+5”“身体:+5”），都得认。
  const re = /(身体|财产|心性|见识|关系)\s*[:：]?\s*([+-]?\s*\d+)/g;
  let m: RegExpExecArray | null;
  const rawDeltas: Record<string, number> = {};
  while ((m = re.exec(text))) {
    const key = map[m[1]];
    if (!key) continue;
    rawDeltas[key] = (rawDeltas[key] || 0) + parseInt(m[2].replace(/\s/g, ''), 10);
  }
  const deltas: Record<string, number> = {};
  for (const [key, raw] of Object.entries(rawDeltas)) {
    const n = Math.max(-15, Math.min(15, raw));
    if (!n) continue;
    const before = st.stats[key] ?? (BASE_STATS as Record<string, number>)[key];
    st.stats[key] = Math.max(0, Math.min(100, before + n));
    deltas[key] = st.stats[key] - before;
  }
  if (Object.keys(deltas).length) st.lastDeltas = deltas;
  st.decisions.push({ type: 'state', text, at: Date.now() });
}

// A public impression is not a numeric relationship. Keep the old scored
// format readable, but don't turn an omitted score into a display of hostility.
export function parseRelations(fields:string[]): DashPerson[] {
  const input=fields.join(' :: ').replace(/：：/gu,'::')
  if (input.includes('::')) {
    const [name,role,...body]=input.split('::').map(v=>v.trim())
    const note=body.join('：').trim()
    if (!name || isFormLabel(name) || !role || !note || name.length>18 || role.length>32 ||
        /[\s，。、；：:|｜<>\[\]{}]/u.test(name) || Object.hasOwn(Object.prototype,name) ||
        /仅后台|主角未知|仅主持|主持可见|未公开|hidden|秘密[:：]|\[密\]/iu.test(role+note)) return []
    return [{name,role,note:note.slice(0,180)}]
  }
  return input.split(/[,｜]/).map((a):DashPerson=>{
    const [name='',role='',val='',...tail] = a.split(/[:：]/)
    if (val && !tail.length && !/^-?\d+$/.test(val.trim()))
      return {name:name.trim(),role:role.trim(),note:val.trim()}
    return {name:name.trim(),role:role.trim(),val:Math.max(0,Math.min(100,parseInt(val,10)||0)),note:tail.join(':').trim()}
  }).filter(a=>a.name && !isFormLabel(a.name))
}

const bits = (s: string, cut: number) => s.slice(cut).trim().split('::').map(x => x.trim());
// 全角括号兜底（v1.3.29）：模型常把协议标记写成中文括号【单选】，解析器只认半角 []，整行就掉成正文。
// 行首标记统一先转半角再判；正文里的【】极少见，转了也不影响阅读。
const normBrackets = (x: string) => x.replace(/【/g, '[').replace(/】/g, ']');
const protocolMarker = /^\[[^\[\]]+\]/;
const WIRE_LIST_PREFIX = /^[-*+•]\s+(?=\[)/u;
// These engine records are neither prose nor unknown author-defined blocks.
// Keep one marker test for the interactive transcript and chapter projection.
// Some streams leave an unattached combining mark or a repeated stray
// glyph after a closed line of dialogue. Clean only this display projection;
// never change the saved wire, panel HTML, quoted speech or action input.
function dialogueLine(line: string) {
  line=storyLine(line);
  if (!/[”」』]/u.test(line)) return line;
  return line.replace(/([。！？…—][”」』])\p{M}[\p{M}\p{L}]{0,2}$/u, '$1')
    .replace(/([。！？…—][”」』])((?![哈呵嘻嘿呜啊呀哦唉叮嗒滴哒咚咔啪咳喂啦哼砰嗡嘟铃喵汪轰哗沙呼咯嗷噗嘎唰嘭咕嘶嘀嘘嘤咣哐嗖嗯哟])\p{Script=Han})\2{3,}$/u, '$1');
}

const HIDDEN_NARRATIVE_MARKER = /^\[(?:摘要|悬钩|悬钩册|险|果|界)\]/u;
// 已知内部协议标记（只读面剥离）；不在名单内的未知标记放开时保全为可见正文。
const KNOWN_PROTOCOL_MARKER = /^\[(?:章|思|状|选|问|账|背包|关系|卷宗|卷宗删|卡片|终|角色|境|计|报|密|场|事实|言|谣|期|期取消|诺|诺结|诺改|诺免|欲|欲足|承|物|物转|输入|多选|单选|下拉|滑块|按钮|定|表格|任务|抉择|错误|图集|时|勘误|货币|词表|正文|叙事|故事)\]/u;
// [报] 结算行原文（登场|人名|身份、交易|…、决定/承诺/钩子|…）不是正文：
// 阅卷等只读面整行剥离，形状与 settlement.parseReportLines 同口径；
// 正文里带“登场”等词的寻常句子不带竖线形状，不误吞。
const reportLine = /^(?:登场[|｜][^|｜]+[|｜][^|｜]+|交易[|｜](?:买|卖|借|还|押|赎)[|｜][^|｜]+[|｜][^|｜]+[|｜][^|｜]+[|｜][^|｜]+[|｜][^|｜]+|(?:决定|承诺|钩子)[|｜][^|｜]+)$/;

// 仅供阅读界面拆列，复用只读面的识别范围。
export function reportCells(text: string) {
  const line = text.trim().replace(/^(?:[-*]\s+)?(?:[【\[]报[】\]]\s*)?/, '');
  return reportLine.test(line) ? line.split(/[|｜]/).map(cell => cell.trim()) : null;
}

export function parseChapterHeading(line: string) {
  const match = /^\[章\]\s*([1-9]\d*)\s*::\s*(.+)$/.exec(line);
  if (!match) return;
  const number = Number(match[1]);
  const title = Array.from(match[2].trim()).slice(0, 12).join('');
  if (Number.isSafeInteger(number) && title) return { number, title };
}

export function readNarrativeBlocks(content: string) {
  const blocks: ({ kind: 'prose'; text: string } | { kind: 'heading'; number: number; title: string })[] = [];
  let lines: string[] = [];
  const flush = () => {
    if (lines.length) blocks.push({ kind: 'prose', text: lines.join('\n') });
    lines = [];
  };
  // 组件信封围栏（wanshi-ui/别名/genui/疑似信封）不是正文：阅卷等只读面整段剥离，
  // 与叙事页 GenuiMessageStream 同口径（fenceAlias 单源判定）；普通代码块不误吞，
  // 未闭合的信封围栏残段同样不印。纯读派生，不写状态，回放幂等不受影响。
  const rawLines = outsideWidgets(leadingWireEnvelope(content)?.rest ?? content).split('\n');
  const envelopeLines = new Set<number>();
  const trailingProse = new Map<number, string>();
  for (const span of scanFences(rawLines.map(line => line.replace(/\r$/, '')))) {
    if (span.envelope) for (let k = span.start; k < span.end; k++) envelopeLines.add(k);
    if (span.trailing !== undefined) trailingProse.set(span.end - 1, span.trailing);
  }
  let skipSecret=false
  for (const [index, original] of rawLines.entries()) {
    const raw = trailingProse.get(index) ?? original;
    if(skipSecret && raw.trim()){skipSecret=false;continue}
    if (envelopeLines.has(index)) { flush(); if (!trailingProse.has(index)) continue; }
    const normalized=normBrackets(raw.trim())
    if(MIND_SECRET_LABEL_ONLY.test(normalized)){skipSecret=true;continue}
    const stripped = stripMindSettlementText(normalized);
    const marked = visibleMarkedProse(stripped);
    // Explicit prose owns its contents (including a quoted protocol-like
    // label). Unprefixed ">" is still the legacy thought channel.
    if (marked !== undefined) {
      if (marked) lines.push(dialogueLine(marked));
      continue;
    }
    const line = stripped;
    if (!line) continue;
    if (HIDDEN_NARRATIVE_MARKER.test(line.replace(WIRE_LIST_PREFIX, ''))) {
      flush();
      continue;
    }
    if (line.startsWith('# ') || line.startsWith('>') || protocolMarker.test(line) || reportLine.test(line)) {
      flush();
      const heading = parseChapterHeading(line);
      if (heading) blocks.push({ kind: 'heading', ...heading });
      else if (isOpenOutput('preserveProtocolBlocks') && protocolMarker.test(line) && !KNOWN_PROTOCOL_MARKER.test(line)) {
        const text = sanitizeVisibleOutputText(line.replace(protocolMarker, '').trim());
        if (text) blocks.push({ kind: 'prose', text });
      }
    } else {
      lines.push(dialogueLine(line));
    }
  }
  flush();
  return blocks;
}

function appendLedgerRow(ctx: ParseCtx, text: string, mixed = false) {
  if (/^(?:本轮输入|本轮推进|推进\s*0\s*天)/.test(text.trim())) return;
  const group = ctx.ledgerIndex != null ? ctx.blocks[ctx.ledgerIndex] : null;
  if (group?.type === 'ledger') {
    group.rows.push(text);
    if (mixed) group.mixed = true;
  } else {
    ctx.blocks.push({ id: nextId(), type: 'ledger', rows: [text], open: false, mixed });
    ctx.ledgerIndex = ctx.blocks.length - 1;
  }
  ctx.lastProse = ctx.lastThink = null;
}

function appendChoice(ctx: ParseCtx, item: ChoiceItem, legacyInput = false) {
  const last = ctx.blocks[ctx.blocks.length - 1];
  if (last?.type === 'choices' && !last.done) {
    if (!legacyInput || !last.items.some(choice => choice.opens)) last.items.push(item);
  } else {
    ctx.blocks.push({ id: nextId(), type: 'choices', items: [item], done: false, picked: [], freeText: '', sent: null });
  }
  ctx.lastProse = ctx.lastThink = null;
}

// 创角兜底（v1.3.26）：模型把选项写成 * 列表、把适配表写成 markdown 表时，解析器接住。
// 回放幂等：续行只在流式写卷宗（isReplayCtx 时不写），界面块（表单选项、裸表）是回放重建时
// 按原文重新派生的，不写状态，所以回放与流式收敛到同一终态。
const TABLE_ROW_RE = /^\s*\|.*\|\s*$/;
const STAR_OPTION_RE = /^\*\s+(.+?)\s*(?:::|：)\s*(.+?)(?:\s*(?:::|：)\s*(bold|steady|warm|risky))?\s*$/u; // 分隔符 :: 或全角 ： 都认（v1.3.29）
const isTableRowLine = (s: string) => s.includes('|') && TABLE_ROW_RE.test(s);
const isStarOptionLine = (s: string) => STAR_OPTION_RE.test(s);
const isChoiceFormLine = (s: string) => /^\[(多选|单选|下拉)\]/.test(s);
// 088：裸选项行——紧跟裸 [选] 头的“标题 :: 说明”（标题 ≤12 字、无句内标点、无 |/[]）。
// 只认 :: 分隔（50 轮语料里裸选项行全是 ::；正文里 :: 出现 0 次），不认全角 ：（正文“他说：…”太多）。
// 标题禁 ，。！？；、：是正文句混进来的唯一可能口子。
const BARE_CHOICE_RE = /^[^:：|[\]，。！？；、]{1,12}\s*::\s*.+$/u;
const splitTableRow = (s: string): string[] | null => {
  const cells = s.trim().replace(/^\||\|$/g, '').split('|').map(x => x.trim());
  return cells.length >= 2 ? cells : null;
};
const isTableSeparator = (cells: string[]) => cells.every(c => /^:?-{2,}:?$/.test(c));
// [状] 显示的是算出来的实际值，不是模型写的增量原文：模型写“没变化 0”时，
// 原文照搬会让玩家以为五维是 0（v1.3.25 创角截图的教训）。
const STAT_ORDER = ['health', 'wealth', 'mood', 'wisdom', 'bond'] as const;
const formatStatsLine = (stats: Record<string, number> | undefined) =>
  STAT_ORDER.map(k => `${STAT_META[k][0]}:${stats?.[k] ?? (BASE_STATS as Record<string, number>)[k]}`).join(' ');

/** MIND 结算段统一剥离（REPORT-111/112/113）：五形标签是保留协议段，
 * 自标签起至行尾一律不进展示（尤其 [密] 秘密），正文前半保留。
 * 逐行解析、中断收尾、整段原文兜底共用同一口径，禁各写一份。 */
const MIND_SECRET_LABEL_ONLY = /^\s*(?:>\s*)*\|?\s*(?:#{1,6}\s*)?(?:[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?(?:<\/?[a-zA-Z][^>]*>\s*)?`{0,3}\s*(?:\*{0,2}|_{0,2}|~{0,2})\s*[\[［]\s*密\s*[\]］]\s*(?:\*{0,2}|_{0,2}|~{0,2})`{0,3}\s*(?:<\/?[a-zA-Z][^>]*>\s*)?(?:[:：。．.]|（[^）]*）|\([^)]*\))?\s*\|?\s*$/u;
export const mindSecretHeading = (line: string) => MIND_SECRET_LABEL_ONLY.test(normBrackets(line));
export function stripMindSettlementText(text: string): string {
  const out: string[] = [];
  let dropNext = false;
  for (const raw of text.split('\n')) {
    const line = normBrackets(raw);
    if (dropNext && line.trim()) { dropNext = false; continue; }
    if (MIND_SECRET_LABEL_ONLY.test(line)) { dropNext = true; continue; }
    const kept = line.replace(/\s*[\[［]\s*(?:场|事实|言|谣|密|期取消|期|诺结|诺改|诺免|诺|欲足|欲|承|物转|物)\s*[\]］][\s\S]*$/u, '').trimEnd();
    if (kept.trim() && kept.trim() !== '>') out.push(kept);
  }
  return out.join('\n');
}

// Legacy [卷宗] can supply an update, not replace the host's append-only
// history. Preserve every earlier row here, before the independent fact gate.
// In particular a replay is not a second write to a loaded timeline.
function writeBookLine(ctx: ParseCtx, book: string, text: string, replace = false) {
  const st = ctx.state;
  if (!book || !text || ['__proto__','constructor','prototype'].includes(book)) return;
  if (!st.chronicle || typeof st.chronicle !== 'object') st.chronicle = {};
  const prior = st.chronicle[book] || '';
  if (book === '大事记') {
    if (isReplayCtx(ctx) || prior.split('\n').includes(text)) return;
    st.chronicle[book] = prior ? prior + '\n' + text : text;
  } else {
    st.chronicle[book] = replace ? text : (prior + '\n' + text).trim();
  }
}

export function parseLine(line: string, ctx: ParseCtx) {
  const B = ctx.blocks;
  const trimmed = normBrackets(line.trim());

  // 自由交互组件流式采集：开启后逐行原样追加（保留缩进与空行），直到闭合标记
  if (ctx.activeWidget != null) {
    const wb = B[ctx.activeWidget] as WidgetBlock | undefined;
    if (wb && wb.type === 'widget') {
      const isClose = closesWidget(trimmed,wb.fence);
      if (isClose) {
        wb.streaming = false;
        ctx.activeWidget = null;
      } else {
        wb.code += (wb.code ? '\n' : '') + line;
      }
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
    ctx.activeWidget = null;
  }

  if (strayWidgetEnd(trimmed)) return;
  const open = trimmed && widgetOpening(trimmed,WIDGET_TAG_OPEN_RE.exec(trimmed));
  if (open) {
    B.push({ id: nextId(), type: 'widget', ...open, code: '', streaming: true });
    ctx.activeWidget = B.length - 1;
    ctx.lastProse = ctx.lastThink = null;
    ctx.pendingChronicle = null;
    ctx.pendingForm = null;
    ctx.lastDtable = null;
    ctx.bareChoice = null;
    return;
  }

  if (ctx.pendingMindSecret && line.trim()) { ctx.pendingMindSecret = false; return; }
  if (MIND_SECRET_LABEL_ONLY.test(normBrackets(line.trim()))) { ctx.pendingMindSecret = true; return; }
  // D2（2026-12-12 体验复验）：模型把协议行写成列表项（「- [计] 经营：… :: 篇幅：…」），
  // 带列表前缀就认不出标记，整行漏进正文/本轮记录、:: 原样可见。标记前的列表符号剥掉再判；
  // 只剥「符号+空格+[」的形状，正文里的破折号句不动。回放幂等：纯分类，流式与回放同口径。
  const s = stripMindSettlementText(line.trim()).replace(WIRE_LIST_PREFIX, '');
  if (!s || s === '>') return;
  const st = ctx.state;
  if (ctx.replayTurn !== undefined && ctx.replayTurn <= (st.timeline?.boundary || -1) && /^\[(?:角色|卷宗|卷宗删|背包|关系|账|时|境|勘误|货币|词表)\]/u.test(s)) return;

  // 过滤泄漏的残缺 [计] 计划行（如行首裸 `:: ` 或含“主角所知：”的后台计划行）与裸悬钩追踪行（#1 ...（...，3轮内））
  if (/^::\s+\S/.test(s) || (/^(?:经营|篇幅|人物|主角所知)\s*(?:::|：|:)/.test(s) && s.includes('主角所知'))) {
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  if (/^#\d+\s+\S.+[（(][^）)]*(?:待查|轮内|已知|未知|暗示|提及)[^）)]*[）)]\s*$/u.test(s)) {
    if (ctx.pendingChronicle && !isPreBoundaryReplay(ctx, st)) {
      if (!st.chronicle || typeof st.chronicle !== 'object') st.chronicle = {};
      const book = ctx.pendingChronicle.book;
      writeBookLine(ctx, book, s);
    }
    ctx.lastProse = ctx.lastThink = null;
    return;
  }

  // 多行 [卷宗] 续行：支持 `名称：描述` / `#1 钩子` / `- 条目` 续进同一册，防止卷宗正文泄漏到小说正文
  const isChronicleContLine = (lineText: string) =>
    isTableRowLine(lineText)
    || /^#\d+\s+\S/u.test(lineText)
    || /^[^\[［【#<>「『“”"'，。！？；\s]{1,16}[：:]\s*\S/u.test(lineText);

  if (ctx.pendingChronicle && !s.startsWith('[') && !isTableRowLine(s) && isChronicleContLine(s)) {
    if (!isPreBoundaryReplay(ctx, st)) {
      if (!st.chronicle || typeof st.chronicle !== 'object') st.chronicle = {};
      const book = ctx.pendingChronicle.book;
      const kept=chronicleText(book,s);
      if (!kept) { ctx.lastProse = ctx.lastThink = null; return; }
      writeBookLine(ctx, book, kept);
      if (!isReplayCtx(ctx)) st.chronicleTurns = st.messages.length;
    }
    if (!ctx.pendingChronicle.receipted) {
      appendLedgerRow(ctx, '【卷宗·' + ctx.pendingChronicle.book + '】已入册', true);
      ctx.pendingChronicle.receipted = true;
    }
    ctx.lastProse = ctx.lastThink = null;
    return;
  }

  // 创角兜底的续行守卫：只有续行本身能保住待接状态，别的行一到就清掉。
  if (!s.startsWith('[卷宗]') && !isChronicleContLine(s)) ctx.pendingChronicle = null;
  if (!isStarOptionLine(s) && !isChoiceFormLine(s)) ctx.pendingForm = null;
  if (!isTableRowLine(s)) ctx.lastDtable = null;
  // 088：裸 [选] 头的待接状态也一样——只有 [选] 行本身与裸选项行能保住它，
  // 别的行一到就清掉（[报] 行、别的 [xxx] 块、正文句都不续接）。空行在函数开头已直接返回，不清。
  if (!s.startsWith('[选]') && !BARE_CHOICE_RE.test(s)) ctx.bareChoice = null;

  // 编号方向须有语境及至少两个连续序号；首项暂存为正文，第二项出现时再投影。
  const numbered = /^(\d+)[.、]\s*(?:\*\*(.+?)\*\*\s*(?:——|—|–|-|：|:)?\s*(.*)|([^，。！？；、：:]{1,16}?)\s*——\s*(.+)|((?:其他|另作|自填)[^（(]*)[（(]([^）)]*)[）)]。?)$/u.exec(s);
  const number = numbered ? Number(numbered[1]) : 0;
  const title = (numbered?.[2] ?? numbered?.[4] ?? numbered?.[6] ?? '').trim();
  const detail = (numbered?.[3] ?? numbered?.[5] ?? numbered?.[7] ?? '').trim();
  const validNumber = !!numbered && !!title && [...title].length <= 16 && !/[，。！？；、：:]/u.test(title);
  const bareNumber = !!numbered?.[2] && /^\d+[.、]\s*\*\*.+?\*\*\s*(?:——|—|–|-|：|:)\s*\S/u.test(s) && [...detail].length <= 80;
  if (validNumber && ctx.numberPending && (!ctx.numberPending.bare || bareNumber) && number === ctx.numberPending.n + 1) {
    const pending = ctx.numberPending;
    const prose = B[pending.proseIndex];
    if (prose?.type === 'prose') {
      prose.text = prose.text.slice(0, -pending.line.length).replace(/\n$/u, '');
      if (!prose.text) B.splice(pending.proseIndex, 1);
    }
    ctx.lastProse = null;
    appendChoice(ctx, pending.item, !!pending.item.opens);
    const item = { title, detail, tone: 'warm', opens: /其他|另作|自填/u.test(title) };
    appendChoice(ctx, item, item.opens);
    ctx.numberPending = undefined; ctx.numberLast = number; ctx.numberLastBare = pending.bare; ctx.numberCue = false;
    return;
  }
  if (validNumber && (!ctx.numberLastBare || bareNumber) && ctx.numberLast !== undefined && number === ctx.numberLast + 1) {
    const item = { title, detail, tone: 'warm', opens: /其他|另作|自填/u.test(title) };
    appendChoice(ctx, item, item.opens); ctx.numberLast = number; return;
  }
  ctx.numberLast = undefined; ctx.numberLastBare = undefined;
  const hasNumberCue = !!ctx.numberCue;
  const startNumber = validNumber && (hasNumberCue || bareNumber);
  ctx.numberPending = undefined;
  ctx.numberCue = !numbered && /你可以|请选择|选择|怎么办|何去何从|方向/u.test(s);
  if (startNumber) {
    const last = ctx.lastProse != null ? B[ctx.lastProse] : null;
    if (last?.type === 'prose') last.text += '\n' + s;
    else { B.push({ id: nextId(), type: 'prose', text: s }); ctx.lastProse = B.length - 1; }
    ctx.numberPending = { n: number, item: { title, detail, tone: 'warm', opens: /其他|另作|自填/u.test(title) }, line: s, proseIndex: ctx.lastProse!, bare: !hasNumberCue };
    return;
  }

  // 摘要、风险、后果和世界转换由引擎从原文读取，不属于叙事或章字数。
  if (HIDDEN_NARRATIVE_MARKER.test(s)) return;


  if (s.startsWith('[章]')) {
    const heading = parseChapterHeading(s);
    if (heading) B.push({ id: nextId(), type: 'chapter', title: `第 ${heading.number} 章 · ${heading.title}` });
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  if (s.startsWith('# ')) {
    B.push({ id: nextId(), type: 'chapter', title: s.slice(2).trim().slice(0, 32) });
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  // [计] 每轮四行小计划（v1.3.102）：解析保留、不显示、不写任何状态。
  // 回放幂等：纯解析，不落状态、不进结算、不计数；流式与回放按原文重新派生，收敛到同一终态。
  // 连续的 [计] 行并进同一个块；别的行一到就断开（下一组 [计] 行另起一块）；空行不产生块。
  if (s.startsWith('[计]')) {
    const txt = s.slice(3).trim();
    const last = B[B.length - 1];
    if (last && last.type === 'plan') {
      if (txt) (last as PlanBlock).lines.push(txt);
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
    if (txt) B.push({ id: nextId(), type: 'plan', lines: [txt] });
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  // [计] 兜底隔离（v1.3.134）：模型偶尔只在首行写 [计]，后三行写成裸标签
  // （篇幅：/人物：/主角所知：），解析器认不出就漏进可见正文（2026-12-06 筛查实证：
  // 重跑 8 篇全漏，首行带 [计]、后三行裸露）。回合开头、在出现任何正文块之前，
  // 行首是四个计划标签之一的行也并进计划块（隐藏，不写状态）。
  // 回放幂等策略：本分支是纯分类（只看文本与已产块），不落状态、不进结算、不计数；
  // 流式与回放按同一原文重新派生，收敛到同一终态。只认行首标签 + 全角/半角冒号，
  // 且只在正文出现前；正文出现后的同形行不动（可能是正文里的真句子）。
  if (!B.some(b => b.type === 'prose') && /^(经营|篇幅|人物|主角所知)[：:]/.test(s)) {
    const last = B[B.length - 1];
    if (last && last.type === 'plan') {
      (last as PlanBlock).lines.push(s);
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
    B.push({ id: nextId(), type: 'plan', lines: [s] });
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  if (s.startsWith('>')) {
    const txt = s.replace(/^>\s?/, '');
    const last = ctx.lastThink != null ? B[ctx.lastThink] : null;
    if (last && last.type === 'think') { last.text += (last.text ? '\n' : '') + txt; ctx.lastProse = null; return; }
    B.push({ id: nextId(), type: 'think', text: txt });
    ctx.lastThink = B.length - 1; ctx.lastProse = null;
    return;
  }
  if (s.startsWith('[状]')) {
    const t = s.slice(3).trim();
    // 回放幂等：历史状态块只渲染，五维和 decisions 随实时结算写入快照。
    // E13：旧结算块只渲染不写状态（结算器是唯一提交入口；[报] 结算的五维变化已在 candidate 里）。
    if (!isReplayCtx(ctx) && !ctx.e13) applyStats(t, st);
    // 固定无效信息不上屏：状态结算只入账不渲染
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  if (s.startsWith('[选]')) {
    const b = bits(s, 3);
    let title = b[0] || '继续';
    let detail = b[1] || '';
    // 088：裸 [选] 头（行里什么都没写）：不建“继续”占位项，立待接状态等后面的裸选项行；
    // 后面没有裸选项行跟上来时，本轮就是没有选项（[选] 可选，不补占位按钮）。
    if (!b[0] && !b[1]) { ctx.bareChoice = true; return; }
    ctx.bareChoice = null;
    // 旧档两段式「[选] 先去登记:: steady」：第二段是 tone 不是说明，别把 steady 显示成详情。
    if (!b[2] && /^(bold|steady|warm|risky)$/.test(detail)) { b[2] = detail; detail = ''; }
    // 模型偶尔用中文破折号代替 :: 分隔标题与说明：标题过长会整段挤进按钮，顺手拆开
    const dash = title.indexOf('——');
    if (dash >= 0) {
      if (!detail) detail = title.slice(dash + 2).trim();
      title = title.slice(0, dash).trim() || '继续';
    }
    // 全角冒号兜底（v1.3.29）：模型写“标题：说明”时，说明混进标题里，拆出来当详情。
    if (!detail) {
      const ci = title.indexOf('：');
      if (ci >= 0) { detail = title.slice(ci + 1).trim(); title = title.slice(0, ci).trim() || '继续'; }
    }
    const item: ChoiceItem = { title, detail, tone: b[2] || 'warm', opens: b[3] === 'input' };
    appendChoice(ctx, item);
    return;
  }
  if (s.startsWith('[问]') || s.startsWith('[多行]') || s.startsWith('[日期]')) return;
  // MIND 结算行（独立审判条件②）：[场]/[事实]/[言]/[谣]/[密] 是
  // 人物认知账本的结算接口，只供宿主抽取（engine 读原文），绝不
  // 进展示——尤其 [密] 含秘密，展示即泄漏。不写状态，回放幂等。
  if (/^\[(?:场|事实|言|谣|密|期取消|期|诺结|诺改|诺免|诺|欲足|欲|承|物转|物)\]/u.test(s)) return;
  if (s.startsWith('[时]')) {
    const text = s.slice(3).trim();
    if (text) {
      // REPORT-284：中文数字天数同路接住（推进三天/半天/
      // 三天半），与 mind 时间账同口径，不两面不一致。
      // REPORT-287：单位日/周/旬同路；裸数字旧口径保留。
      const elapsed = /^(?:推进\s*)?(.+?)$/.exec(text);
      const elapsedDays = elapsed
        ? parseDurationDays(elapsed[1]) ?? parseDayCount(elapsed[1])
        : undefined;
      // E13：只渲染、不直接推进；结算器把 [时] 转 [报] 时间行结算（旧记录值+待核对跨度）。
      // 冻结23：负天数与 286 同口径计异常不倒退（阿拉伯 -1/负三
      // 皆拒），范围与 timeSettle 一致 0..36500，超界不写入。
      if (elapsed && elapsedDays !== undefined
        && Number.isFinite(elapsedDays)
        && elapsedDays >= 0 && elapsedDays <= 36500
        && !isReplayCtx(ctx) && !ctx.e13) {
        const spanDays = elapsedDays;
        const day = (st.gameTime?.day ?? 0) + spanDays;
        if (Number.isFinite(day)) st.gameTime = { ...st.gameTime, day };
        // C10 接线：模型报的天数只产生待核对跨度候选——已提交世界时钟无授权不推进；
        // gameTime.day 仍按旧路累加，但只是“旧记录值、可信度未确定”，不当已验证基线
        // （E13 可信跨度来源未定之前，任何模型报数都不得推进已提交时钟）。
        recordUnverifiedTimeSpan(st, { days: String(spanDays), raw: text, turn: ctxTurn(ctx), at: Date.now() });
      }
      if (!(elapsedDays === 0)) appendLedgerRow(ctx, text, true);
    }
    return;
  }
  if (s.startsWith('[账]')) {
    const defaultCurrency = defaultCurrencyFor(st);
    const t = s.slice(3).trim();
    const turn = ctxTurn(ctx);
    const ordinal = ++ctx.ledgerOrdinal;
    // E13：旧 [账] 行只渲染、不写状态、不进待核对；结算只走 settleTurn 的 candidate。
    // 回放幂等：本分支不写任何状态，流式与回放按同一原文渲染同一行，收敛到同一终态。
    // （回放不走 legacy 回填：checkedFromTurn 由结算挂接置位，见 engine.ts。）
    if (ctx.e13) {
      appendLedgerRow(ctx, t);
      return;
    }
    if (isReplayCtx(ctx) && turn < (st.ledger?.checkedFromTurn ?? Infinity)) {
      backfillLegacyLedger(ctx, t, turn, ordinal);
      appendLedgerRow(ctx, t);
      return;
    }
    const ledger = st.ledger;
    const rowId = `L2:${turn}:!${ordinal}`;
    const saved = ledger?.pending?.find(entry => entry.id === rowId && entry.raw === t);
    const op = readLedgerOperation(t, turn, ordinal, defaultCurrency);
    if (op) op.currency = normalizeLedgerCurrency(st, op.currency);
    const existing = op && ledger?.entries.find(entry => entry.id === op.id);
    const reported = op ? ledger?.pending?.filter(entry => entry.operationId === op.id) : undefined;
    const close = /^核销\s+(L2:\d+:!\d+)\s*(?:::|：)\s*(\S.*)$/.exec(t);
    const target = close && ledger?.pending?.find(entry => entry.id === close[1]);
    const matchesConfirmed = op && existing && op.integer && op.reason && sameLedgerOperation(existing, op);
    const showPending = (reason: string, closed = false) => appendLedgerRow(ctx, `${t}（待核对：${reason}${closed ? '；已核销' : ''}）`);
    if (saved) {
      if (saved.operationId) ctx.ledgerSeen.add(saved.operationId);
      showPending(saved.reason, !!saved.closedBy);
      return;
    }
    const pending = op && reported?.find(entry => samePendingLedgerOperation(entry.raw, op, defaultCurrency));
    if (pending) {
      showPending(`重复上报；${pending.reason}`, !!pending.closedBy);
      return;
    }
    const replay = isReplayCtx(ctx);
    if (op && matchesConfirmed) {
      appendLedgerRow(ctx, !replay || ctx.ledgerSeen.has(op.id) ? t + '（重复上报，未再入账）' : t);
      ctx.ledgerSeen.add(op.id);
      return;
    }
    if (replay) {
      // 回放幂等：现代账块仅读取操作号及账块序号关联的已入账记录和待核对记录。
      appendLedgerRow(ctx, target?.closedBy === rowId ? t + '（已核销）'
        : target?.closedBy ? t + '（已核销，无需重复处理）' : t + '（历史记录未结算）');
      return;
    }
    const led = ledger ?? (st.ledger = { entries: [] });
    led.checkedFromTurn ??= turn;
    let warning: string | undefined;
    if (close) {
      if (target) {
        if (target.closedBy) {
          appendLedgerRow(ctx, t + '（已核销，无需重复处理）');
          return;
        }
        target.closedBy = rowId;
      } else warning = '找不到要核销的待核对记录';
    } else if (!op) warning = '未识别为结构化交易';
    else if (existing || reported?.length) warning = '操作编号冲突';
    // R13：旧路 [账] 收入须有可核来源；无来源的不入账、进待核对（只查 live 分支，回放回填不动）。
    else warning = ledgerOperationWarning(st, op) ?? ledgerIncomeSourceWarning(st, op);
    if (warning) {
      (led.pending ??= []).push({ id: rowId, raw: t, reason: warning, ...(op ? { operationId: op.id } : {}) });
      showPending(warning);
    } else if (op) {
      const { id, kind, amount, currency, desc, raw } = op;
      led.entries.push({ id, kind, amount, currency, desc, turn, at: Date.now(), raw });
      appendLedgerRow(ctx, t);
    } else appendLedgerRow(ctx, t + '（已核销）');
    st.decisions.push({ type: 'ledger', text: t, at: Date.now() });
    return;
  }
  if (s.startsWith('[词表]')) {
    const patch = parseInlineSchemaLine(s.slice(4).trim());
    if (patch) {
      try { applyWorldSchemaPatch(ensureTujian(ctx.state), patch); } catch { /* ignore invalid inline schema */ }
    }
    return;
  }
  if (s.startsWith('[货币]')) {
    registerCurrency(ctx, s.slice(4).trim());
    return;
  }
  if (s.startsWith('[境]')) {
    // E13：只渲染、不直接写状态；结算器把 [境] 转 [报] 阶位行入档。
    if (ctx.e13) { appendLedgerRow(ctx, s, true); return; }
    // v2.1：[境] 通用于所有题材（填本局 [能力体系] 的当前阶位），不再只限修仙。
    const t = s.slice(3).trim();
    try { appendRegistration(ctx, 'cultivation', applyCultivation(t, st, ctxTurn(ctx), isReplayCtx(ctx))); }
    catch { appendLedgerRow(ctx, `【阶位未入档】${s}（格式无法解析）`, true); }
    return;
  }
  if (s.startsWith('[角色]')) {
    // v2 结算：只渲染、不直接写状态；结算器把 [角色] 转 [报] 名籍行入档，
    // 接不住的进待核对并在结算块明说，不假装已登记。
    if (ctx.e13) { appendLedgerRow(ctx, s, true); return; }
    const t = s.slice(4).trim();
    // 分隔符宽容：:: 为正格，全角冒号/等号也接住，不因写偏整行丢弃。
    const m = t.match(/^([^：:=，。；\s][^：:=，。；]{0,39}?)\s*(?:::|：|:|=)\s*(.*)$/u);
    if (!m || !m[1].trim()) {
      if (t) appendLedgerRow(ctx, `【名籍未入档】${s}（缺键值分隔）`, true);
      return;
    }
    const key = m[1].trim(), val = m[2].trim();
    // 键按本局世界定义，程序不替世界决定哪个键能存在；危险键拒绝并回执。
    if (['__proto__', 'constructor', 'prototype'].includes(key)) {
      appendLedgerRow(ctx, `【名籍未入档】${s}（键不合法）`, true);
      return;
    }
    // 空值/「无」按合同不写入，旧值保留——明示回执，不让玩家以为已清掉。
    if (!val || /^(无|没有|暂无|未知)$/.test(val)) {
      appendLedgerRow(ctx, `【名籍未写入】${key} 为空/无，原值保留`, true);
      return;
    }
    try {
      const summary = applyCharacter(key, val, st);
      if (summary) appendRegistration(ctx, 'character', summary);
      else appendLedgerRow(ctx, `【名籍未入档】${s}（值无效）`, true);
    } catch { appendLedgerRow(ctx, `【名籍未入档】${s}（写入失败）`, true); }
    return;
  }
  if (s.startsWith('[卷宗]')) {
    // E13：只渲染、不直接写状态；结算器把 [卷宗] 转 [报] 卷宗行入册（不置 pendingChronicle）。
    if (ctx.e13) { appendLedgerRow(ctx, s, true); return; }
    const b = bits(s, 4);
    const book = (b[0] || '').trim(); const txt = chronicleText(book,b.slice(1).join('::').trim());
    if (book === '案底' && st.genre === 'locked-mystery') {
      if (txt && !st.chronicle[book] && !isReplayCtx(ctx)) {
        st.chronicle[book] = txt.slice(0, 1400);
        // REPORT-256：封帽未保存字数落档，提示词合并明说，不静默丢尾。
        if (txt.length > 1400) st.caseFactsOmittedChars = txt.length - 1400;
      }
      return;
    }
    if (book && txt) {
      writeBookLine(ctx, book, txt, true);
      if (!isReplayCtx(ctx)) st.chronicleTurns = st.messages.length;
      appendLedgerRow(ctx, '【卷宗·' + book + '】已入册', true);
    }
    // 多行表：[卷宗] 行后跟的 |…| 行续进同一册；空内容行也等续行（只收表行，别的行会先清掉它）。
    ctx.pendingChronicle = book ? { book, receipted: Boolean(book && txt) } : null;
    return;
  }
  if (s.startsWith('[卷宗删]')) {
    // E13：只渲染、不直接删册；结算器把 [卷宗删] 转 [报] 卷宗删行结算。
    if (ctx.e13) { appendLedgerRow(ctx, s, true); return; }
    // 回放重建（rebuildFeed）按序全量重放：[卷宗] 整册覆盖会恢复被删内容，删除照常执行才能与流式收敛到同一终态。
    // P0-FIX-01 修订（B 轮 100 轮长对话实测）：此前「回放跳过删除」会让同一条消息内先 [卷宗] 后 [卷宗删]
    // 的册子在回放后复活（verify chronicleUnchanged=false）；按序重放下删除执行才是正确口径。
    // 雷总 11-23 令：卷宗要跟着剧情清账——[卷宗删] 册名 :: 条目关键词，删除该册中含关键词的整行
    const b = bits(s, 5);
    const book = (b[0] || '').trim(); const kw = b.slice(1).join('::').trim();
    if (book === '大事记' || (book === '案底' && st.genre === 'locked-mystery')) return;
    if (book && kw && st.chronicle[book]) {
      const lines = st.chronicle[book].split('\n');
      const kept = lines.filter(l => !l.includes(kw));
      const removed = lines.length - kept.length;
      if (removed > 0) {
        st.chronicle[book] = kept.join('\n').trim();
        st.chronicleTurns = st.messages.length;
        appendLedgerRow(ctx, '【卷宗·' + book + '】清除 ' + removed + ' 条：' + kw, true);
      } else {
        appendLedgerRow(ctx, '【卷宗·' + book + '】未找到含「' + kw + '」的条目', true);
      }
    }
    return;
  }
  if (s.startsWith('[勘误]')) {
    const t = s.slice(4).trim();
    if (t) {
      if (!isReplayCtx(ctx)) {
        st.chronicle['勘误'] = ((st.chronicle['勘误'] || '') + '\n' + t).trim();
        st.chronicleTurns = st.messages.length;
      }
      appendLedgerRow(ctx, '【勘误】' + t, true);
    }
    return;
  }
  if (s.startsWith('[终]')) {
    const b = bits(s, 3);
    B.push({ id: nextId(), type: 'ending', title: b[0] || '此生已定', verdict: b[1] || '' });
    st.ended = true; st.phase = 'ended';
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  if (s.startsWith('[议]')) {
    const rest = s.slice(3).trim();
    const dash = rest.indexOf('——');
    const text = (dash >= 0 ? rest.slice(0, dash) : rest).trim();
    const note = dash >= 0 ? rest.slice(dash + 2).trim() : '';
    B.push({ id: nextId(), type: 'proposal', text, note, done: false, sent: null });
    ctx.lastProse = ctx.lastThink = null;
    return;
  }
  if (s.startsWith('[错误]')) { B.push({ id: nextId(), type: 'error', text: s.slice(4).trim() }); ctx.lastProse = ctx.lastThink = null; return; }

  // 图鉴详情卡：主持点名亮出已注册条目，一卡一行
  if (s.startsWith('[卡片]')) {
    const name = s.slice(4).trim();
    if (name) { B.push({ id: nextId(), type: 'card', name }); ctx.lastProse = ctx.lastThink = null; }
    return;
  }

  // 图集轮播：主持亮出已注册条目的生图，一行列出多个条目名（顿号/逗号分隔）。
  // 回放幂等：纯展示块，不写任何状态，渲染时按注册表现查条目与生图，重放与流式一致。
  if (s.startsWith('[图集]')) {
    const names = s.slice(4).split(/[、，,]/).map(x => x.trim()).filter(Boolean);
    if (names.length) { B.push({ id: nextId(), type: 'gallery', names }); ctx.lastProse = ctx.lastThink = null; }
    return;
  }

  if (s.startsWith('[输入]')) {
    if (st.phase === 'ended') return;
    if (ctx.replayTurn !== undefined) {
      if (ctx.replayTurn !== st.messages.length - 1) return;
      if (st.phase !== 'character' && /^\s*\[定\]/m.test(st.messages[ctx.replayTurn]?.content ?? '')) return;
    }
    let [title = '', ph = ''] = bits(s, 4);
    // 全角冒号兜底（v1.3.29）：模型写“姓名：张飞”时，值在标题里，拆出来当占位示例。
    const ci = title.indexOf('：');
    if (ci >= 0) { const v = title.slice(ci + 1).trim(); title = title.slice(0, ci).trim(); if (!ph) ph = v; }
    if (!isXianxia(st.genre) && st.phase === 'character' && /灵根/.test(title)) return;
    if (st.phase === 'character') {
      B.push({ id: nextId(), type: 'form', kind: 'inputline', title, payload: { title, ph } });
      ctx.lastProse = ctx.lastThink = null;
    } else {
      appendChoice(ctx, { title, detail: '', tone: 'steady', opens: true }, true);
    }
    return;
  }

  // 交互表单块：本轮先完整解析为数据，渲染层按类型出表单
  // 模型写分隔符常混用全角｜与半角 |：列表项按 [,｜] 切，选项按 [|｜] 切。
  // 选项还常逐项带 tone（标题 :: 选项 :: tone｜选项 :: tone）：先把标题后的
  // 字段用 :: 接回再切，末尾的 :: tone 去掉（tone 只取 bold/steady/warm/risky）。
  const splitOptions = (b: string[]): string[] =>
    b.slice(1).join('::').split(/[|｜]/).map(x => x.replace(/\s*::\s*(bold|steady|warm|risky)\s*$/, '').trim()).filter(Boolean);
  const formKinds: [string, string, (b: string[]) => any][] = [
    ['[多选]', 'mchoice', b => ({ title: b[0] || '', options: splitOptions(b) })],
    ['[单选]', 'schoice', b => ({ title: b[0] || '', options: splitOptions(b) })],
    ['[下拉]', 'dropdown', b => ({ title: b[0] || '', options: splitOptions(b) })],
    ['[滑块]', 'sliderpick', b => { let title = b[0] || ''; const n = (b[1] || '0|100|1|50').split(/[|｜]/).map(x => parseInt(x, 10)); const ci = title.indexOf('：'); if (ci >= 0) { const v = parseInt(title.slice(ci + 1).trim(), 10); if (isFinite(v)) n[3] = v; title = title.slice(0, ci).trim(); } return { title, min: isFinite(n[0]) ? n[0] : 0, max: isFinite(n[1]) ? n[1] : 100, step: isFinite(n[2]) && n[2] > 0 ? n[2] : 1, val: isFinite(n[3]) ? n[3] : 50 }; }],
    ['[按钮]', 'actionbtn', b => ({ label: b[0] || '继续', send: b[1] || b[0] || '' })],
    // [定] finalize 已退役（U05-FAST 迁移，图纸 §8.1 A-3）：App.vue 从无 @finalize
    // 消费者，零生产调用。旧档回放仍产出同 kind 块以保回执 slot 序号与历史可见性，
    // 但只作只读历史呈现：actionable/grantsCapability 恒 false，渲染层无按钮无 emit。
    ['[定]', 'finalize', b => ({ label: b[0] || '落笔定命', legacyReadonly: true, actionable: false, grantsCapability: false })],
    ['[表格]', 'dtable', b => ({ head: (b[0] || '').split(',').map(x => x.trim()).filter(Boolean), rows: (b[1] || '').split(';').map(r => r.split(',').map(c => c.trim())).filter(r => r.some(c => c)) })],
    ['[任务]', 'quests', b => (b[0] || '').split(/[,｜]/).map((a): QuestItem => { const c = a.split(':'); return { name: (c[0] || '').trim(), status: (c[1] || '进行').trim(), desc: c.slice(2).join(':').trim() }; }).filter(a => a.name)],
    ['[背包]', 'inventory', b => ({ title: b[0] || '', items: (b[1] || '').split(/[,｜]/).map((a): DashItem => { const c = a.split(':'); const desc0 = c.slice(2).join(':').trim(); const gm = /^\[([^\]]+)\](?:\(([^)]+)\))?/.exec(desc0); const it: DashItem = { name: (c[0] || '').trim(), qty: parseInt(c[1], 10) || 1, desc: gm ? desc0.slice(gm[0].length).trim() : desc0 }; if (gm && gm[1] && gm[1].trim()) it.grade = gm[1].trim(); if (gm && gm[2] && gm[2].trim()) it.source = gm[2].trim(); const up = extractUnitPrice(it.desc); if (up) { it.price = up.price; if (up.priceCurrency) it.priceCurrency = up.priceCurrency; } return it; }).filter(a => a.name) })],
    ['[关系]', 'relations', parseRelations],
    ['[抉择]', 'staged', b => ({ title: b[0] || '', steps: (b[1] || '').split(';').map(seg => { const i = seg.indexOf(':'); if (i < 0) return null; const opts = seg.slice(i + 1).split(/[|｜]/).map(x => x.trim()).filter(Boolean); return opts.length ? { q: seg.slice(0, i).trim(), opts } : null; }).filter(Boolean) })],
  ];
  for (const [mark, kind, mk] of formKinds) {
    if (s.startsWith(mark)) {
      let fields = bits(s, mark.length);
      // 全角冒号兜底（v1.3.29）：模型把“字段名：选项名::描述”写成一行时，第一个选项名混进标题里，拆出来拼回选项位。
      if (kind === 'mchoice' || kind === 'schoice' || kind === 'dropdown') {
        const head = fields[0] ?? '';
        const ci = head.indexOf('：');
        if (ci >= 0) {
          const firstName = head.slice(ci + 1).trim();
          fields = [head.slice(0, ci).trim(), ...fields.slice(1)];
          if (firstName) {
            if (fields.length > 1 && fields[1]) fields[1] = firstName + ' :: ' + fields[1];
            else fields.push(firstName);
          }
        }
      }
      if (!isXianxia(st.genre) && st.phase === 'character' && /灵根/.test(fields[0] ?? '')) return;
      const payload = mk(fields);
      // E13：表单块照常渲染，行囊/关系不写入 dash（结算器是唯一提交入口）。
      if (!ctx.e13 && kind === 'inventory' && payload.items?.length) {
        // [背包] 整表替换不丢已知单价：新行没写价时按名沿用旧 price（结算盖的最近成交价）。
        const oldPrice = new Map((st.dash?.items ?? []).filter(i => i.price !== undefined).map(i => [i.name, i]));
        for (const it of payload.items as DashItem[]) {
          const old = oldPrice.get(it.name);
          if (it.price === undefined && old) { it.price = old.price; if (old.priceCurrency) it.priceCurrency = old.priceCurrency; }
        }
        st.dash.items = payload.items;
      }
      if (!ctx.e13 && kind === 'relations') {
        if (!st.dash) st.dash = { items: [], people: [] };
        for (const p of payload as DashPerson[]) {
          if (p.name===st.character?.姓名) continue
          const ex = st.dash.people.find(q => q.name === p.name);
          if (ex) Object.assign(ex, p); else st.dash.people.push(p);
        }
      }
      const prev = B[B.length - 1];
      if (kind === 'relations') {
        // [关系] 只入账不上屏，不产固定关系卡，模型自由呈现
      }
      else if (kind === 'quests' && prev?.type === 'form' && prev.kind === kind && Array.isArray(prev.payload)) {
        for (const it of payload as any[]) { const ex = prev.payload.find((q: any) => q.name === it.name); if (ex) Object.assign(ex, it); else prev.payload.push(it); }
      }
      else if (kind === 'dtable') B.push({ id: nextId(), type: 'dtable', head: payload.head, rows: payload.rows });
      else {
        B.push({ id: nextId(), type: 'form', kind, title: payload.title || '', payload });
        // * 列表兜底：刚建的单选/下拉/多选表单，等下一行 * 名字 :: 描述 :: tone 来补选项。
        if (kind === 'mchoice' || kind === 'schoice' || kind === 'dropdown') ctx.pendingForm = { idx: B.length - 1, listed: false };
      }
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
  }

  // [选项X] / 选项X 兜底：模型把选项写成“[选项A] 标题：描述”/“选项A：标题：描述”
  // （创角常见，前面没跟 [单选] 表单时 STAR_OPTION_RE 接不住，整行掉成正文，只能当正文看、点不了）。
  // 放在 protocolMarker 之前：裸 [选项X] 行会被它当成记账行吃掉。
  // 带 * 前缀且有待接表单时让给 STAR_OPTION_RE（v1.3.26 的表单续行）。
  // 宽容原则（绽 2026-12-09 定）：不要求模型必须按一种格式写，解析器多接几种写法。
  const BRACKET_OPTION_RE = /^(?:\*\s+)?\[选项\s*([A-Za-z0-9]+)\]\s*(.+)$/u;
  const PLAIN_OPTION_RE = /^(?:\*\s+)?选项\s*([A-Za-z0-9]+)\s*[：:]\s*(.+)$/u;
  const optMatch = BRACKET_OPTION_RE.exec(s) || PLAIN_OPTION_RE.exec(s);
  if (optMatch && !(s.startsWith('*') && ctx.pendingForm)) {
    const rest = (optMatch[2] ?? '').trim();
    const cut = rest.search(/::|：|:/u);
    let title = rest, detail = '';
    if (cut >= 0) {
      title = rest.slice(0, cut).trim();
      let skip = 1;
      if (rest[cut] === ':' && rest[cut + 1] === ':') skip = 2;
      detail = rest.slice(cut + skip).trim();
    }
    const opens = /自填|自定义|其他|另作/.test(title);
    if (title) {
      appendChoice(ctx, { title, detail, tone: 'warm', opens }, opens);
      return;
    }
  }

  const marker = protocolMarker.exec(s);
  if (marker) {
    // D3（2026-12-12 体验复验）：旧档正文带 [正文] 前缀（如「[正文]山门外雨声正紧…」），
    // 以前被当未知标记整段折进「本轮记录」，玩家第一眼像正文没了。正文类标记后的内容
    // 就是正文，走正文块不折叠；其余未知标记仍进本轮记录（不把内部标记放进正文）。
    // 回放幂等：纯分类不写状态，流式与回放按同一原文派生同一块。
    const marked = visibleMarkedProse(s);
    if (marked !== undefined) {
      const text = dialogueLine(marked);
      if (text) {
        const last = ctx.lastProse != null ? B[ctx.lastProse] : null;
        if (last && last.type === 'prose') last.text += '\n' + text;
        else { B.push({ id: nextId(), type: 'prose', text }); ctx.lastProse = B.length - 1; }
        ctx.lastThink = null;
      }
      return;
    }
    const unknownText = s.slice(marker[0].length).trim();
    if (isOpenOutput('preserveProtocolBlocks') && unknownText) {
      // 协议块保全：未知/写偏标记不折进本轮记录，内容以可见正文呈现（消毒后）。
      const text = sanitizeVisibleOutputText(unknownText);
      const last = ctx.lastProse != null ? B[ctx.lastProse] : null;
      if (last && last.type === 'prose') last.text += '\n' + text;
      else { B.push({ id: nextId(), type: 'prose', text }); ctx.lastProse = B.length - 1; }
      ctx.lastThink = null;
      return;
    }
    appendLedgerRow(ctx, unknownText || marker[0], true);
    return;
  }

  // * 名字 :: 描述 :: tone 的列表行：紧跟 [单选]/[下拉]/[多选] 时是被拆散的选项，接进上一表单。
  // 表单原本只有一个说明项（模型把说明写进了选项位）时，用列表项替换它；否则追加。
  const star = STAR_OPTION_RE.exec(s);
  if (star && ctx.pendingForm) {
    const form = B[ctx.pendingForm.idx];
    const opts = form?.type === 'form' && Array.isArray((form.payload as { options?: unknown }).options)
      ? (form.payload as { options: string[] }).options : null;
    if (opts && (opts.length <= 1 || ctx.pendingForm.listed)) {
      const opt = `${star[1].trim()} :: ${star[2].trim()}`;
      if (!ctx.pendingForm.listed) { opts.splice(0, opts.length, opt); ctx.pendingForm.listed = true; }
      else if (!opts.includes(opt)) opts.push(opt);
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
  }

  // 表格行：[卷宗] 后续行收进同一册；无册名的裸表渲染成表格块，不当正文原文。
  if (isTableRowLine(s)) {
    const cells = splitTableRow(s);
    if (cells && !isTableSeparator(cells)) {
      if (ctx.pendingChronicle) {
        if (!isPreBoundaryReplay(ctx, st)) {
          const book = ctx.pendingChronicle.book;
          const kept=chronicleText(book,cells.join('：'));
          if (!kept) { ctx.lastProse = ctx.lastThink = null; return; }
          writeBookLine(ctx, book, kept);
          if (!isReplayCtx(ctx)) st.chronicleTurns = st.messages.length;
        }
        if (!ctx.pendingChronicle.receipted) {
          appendLedgerRow(ctx, '【卷宗·' + ctx.pendingChronicle.book + '】已入册', true);
          ctx.pendingChronicle.receipted = true;
        }
        ctx.lastProse = ctx.lastThink = null;
        return;
      }
      const lastTable = ctx.lastDtable != null ? B[ctx.lastDtable] : null;
      if (lastTable?.type === 'dtable') {
        lastTable.rows.push(cells);
      } else {
        B.push({ id: nextId(), type: 'dtable', head: cells, rows: [] });
        ctx.lastDtable = B.length - 1;
      }
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
    // 分隔行（| --- | --- |）：有待收的卷宗或裸表时直接吞掉。
    if (cells && isTableSeparator(cells) && (ctx.pendingChronicle || ctx.lastDtable != null)) {
      ctx.lastProse = ctx.lastThink = null;
      return;
    }
  }

  // 088：裸选项行——紧跟裸 [选] 头的“标题 :: 说明”接进选项组。能到这里时守卫已保证
  // 只有裸选项行才留着 bareChoice（别的行一到就清掉了），所以这里不用再验正则；
  // 标题/说明按第一个 :: 切，tone 取默认 warm（与 [选] 行缺 tone 时一致）。不编选项：
  // 只认模型已经写出来的行，[选] 可选、0 个合规，裸头后一行选项都没有时不补按钮。
  if (ctx.bareChoice) {
    const cut = s.indexOf('::');
    const title = s.slice(0, cut).trim();
    const detail = s.slice(cut + 2).trim();
    if (title && detail) {
      appendChoice(ctx, { title, detail, tone: 'warm', opens: false });
      return;
    }
    ctx.bareChoice = null;
  }

  // 选项兜底（v1.3.27）：模型把选项写成带序号的 plain text（“1. 标题 :: 描述 tone bold”）
  // 而不是 [选] 块时，接进选项组，免得选项只能当正文看、tone 原样漏出来、点不了。
  // tone 后缀是关键特征，正文里不会以它结尾，误判风险低。
  const NUM_OPTION_RE = /^(\d+)[.、]\s*(.+?)\s*::\s*(.+?)\s*tone\s+(bold|steady|warm|risky)\s*$/u;
  const numOpt = NUM_OPTION_RE.exec(s);
  if (numOpt) {
    const title = numOpt[2].trim();
    const detail = numOpt[3].trim();
    const tone = numOpt[4];
    if (title && detail) {
      appendChoice(ctx, { title, detail, tone, opens: false });
      return;
    }
  }
  // 自由输入行：紧跟选项的“另可自由输入”当开放项。
  if (/^另可自由输入[。.\s]*$/.test(s)) {
    appendChoice(ctx, { title: s.trim(), detail: '', tone: 'steady', opens: true }, true);
    return;
  }

  // 普通正文：连续行合并
  const last = ctx.lastProse != null ? B[ctx.lastProse] : null;
  const prose = dialogueLine(s);
  if (last && last.type === 'prose') last.text += '\n' + prose;
  else { B.push({ id: nextId(), type: 'prose', text: prose }); ctx.lastProse = B.length - 1; }
  ctx.lastThink = null;
}

/* —— 修行系统入档（A03）：[角色] / [境] —— 状态写入均为幂等设计（回放重建不重复生效、不造默认数据） —— */

/** [角色] 名籍入档：固定键写入 character 容器；空值/「无」不写入，不覆盖为无效数据 */
function applyCharacter(key: string, val: string, st: GameState): string {
  if (!key || !val || /^(无|没有|暂无|未知)$/.test(val)) return '';
  if (!st.character || typeof st.character !== 'object') st.character = {};
  st.character[key] = val;
  return key + ' ' + val;
}

export class BlockParser {
  private buffer = '';
  constructor(private ctx: ParseCtx) {}
  /** 当前仍可由普通正文续写的块；协议行结束正文后为空。 */
  get streamingProse(): GameBlock | null {
    const block = this.ctx.lastProse == null ? null : this.ctx.blocks[this.ctx.lastProse];
    return block?.type === 'prose' ? block : null;
  }
  push(text: string, final = false) {
    if (!this.ctx.tx && this.ctx.replayTurn === undefined) {
      this.ctx.tx = { snap: snapshotState(this.ctx.state), aborted: false, turn: this.ctx.state.messages.length, pendingMark: markPendingHistory(this.ctx.state) };
    }
    if (this.ctx.tx?.aborted) { this.buffer = ''; return; }
    this.buffer += text;
    let idx: number;
    while ((idx = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, idx).replace(/\r$/, '');
      this.buffer = this.buffer.slice(idx + 1);
      parseLine(line, this.ctx);
    }
    if (final && this.buffer.length) {
      parseLine(this.buffer.replace(/\r$/, ''), this.ctx);
      this.buffer = '';
    }
    if (final && this.ctx.activeWidget != null) {
      const wb = this.ctx.blocks[this.ctx.activeWidget] as WidgetBlock | undefined;
      if (wb && wb.type === 'widget') wb.streaming = false;
      this.ctx.activeWidget = null;
    }
    if (final && this.ctx.registration) {
      this.ctx.blocks.push(this.ctx.registration);
      this.ctx.registration = undefined;
    }
  }
  /** 中断时仅收尾普通正文；未结束的协议行保留在原始消息中，不解析、不结算。 */
  finishPartial(): void {
    // REPORT-112：尾巴同行尾随的五形结算段先剥（与 parseLine 同口径），
    // 否则中断收尾会把 [密] 原样拼进正文。
    const tail = this.ctx.pendingMindSecret ? '' : storyLine(stripMindSettlementText(this.buffer.replace(/\r$/, '')));
    this.buffer = '';
    if (this.ctx.activeWidget==null && tail && !/^\s*(?:[\[［【<]|::|#\d|\x60\x60\x60)/u.test(tail)) {
      const blocks = this.ctx.blocks;
      const last = this.ctx.lastProse != null ? blocks[this.ctx.lastProse] : null;
      if (last && last.type === 'prose') last.text += '\n' + tail;
      else blocks.push({ id: nextId(), type: 'prose', text: tail });
    }
    if (this.ctx.activeWidget != null) {
      const wb = this.ctx.blocks[this.ctx.activeWidget] as WidgetBlock | undefined;
      if (wb && wb.type === 'widget') wb.streaming = false;
      this.ctx.activeWidget = null;
    }
    if (this.ctx.registration) {
      this.ctx.blocks.push(this.ctx.registration);
      this.ctx.registration = undefined;
    }
  }
  commitTx(): void { this.ctx.tx = undefined; }
  rollbackTx(): void {
    const tx = this.ctx.tx;
    if (!tx || tx.aborted) return;
    if (tx.snap) {
      const restored = JSON.parse(JSON.stringify(tx.snap)) as Record<string, unknown>;
      const interrupted = new Set(this.ctx.state.eventLog?.events.filter(event => event.interrupted).map(event => event.id));
      for (const event of (restored.eventLog as EventLogData | undefined)?.events ?? []) {
        if (interrupted.has(event.id)) event.interrupted = true;
      }
      const target = this.ctx.state as unknown as Record<string, unknown>;
      for (const k of TX_FIELDS) target[k] = restored[k];
    }
    // sidecar 同事务回滚：本事务攒的草案/待核对跨度/note 不许残留 flush。
    rollbackPendingHistory(this.ctx.state, tx.pendingMark);
    tx.snap = null; tx.aborted = true;
  }
}

/** 自由输入的意图投影；与主持输出块解析互不修改。 */
export { parseIntent as parsePlayerIntent } from '../core/intent';
