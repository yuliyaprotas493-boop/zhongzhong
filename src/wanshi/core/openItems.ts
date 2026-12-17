import { isLifeRoundPair, lifeRoundIndex, parseSummaryBlock, roundNumberOfAssistant } from './historySummary';
import type { GameState, OpenItem } from '../types';
import { initialWorldClock, judgeDeterministicDue, type CommittedFacts, type DeterministicDueItem } from './history';
import { cappedExcerpt, excerptNote, omittedNote, omittedReserve } from './mind/omittedNote';
import { parseChineseNumber } from './chineseNumber';

/**
 * 未了结的钩子与承诺（v1.3.25）：程序记的账，模型不用背。
 * 每轮末模型在 [摘要] 块里写新立的（「新钩子：…，N轮内」「新承诺：…，N轮内」），
 * 程序给号（钩子#3 / 承诺#2），下一轮起把未了结的清单（带到期情况）注入提示词；
 * 兑现了模型在 [摘要] 里写「#N已兑现」，程序把那条标已了结。
 * 只认显式写法：没写「新」的那句当成模型自己复述的旧账，不另立新号（防每轮重复建号）；
 * 旧轮、旧档的钩子/承诺只在摘要散文里，没有程序账，不回填。
 * 提醒不是拦截：到期的只在清单里标出来，由模型本轮兑现或交代原因，程序不拦、不改数。
 */

export const OPEN_ITEMS_HEADING = '# 未了结的事（程序记的账，照单办事，不用自己背）';
export const OPEN_ITEMS_MAX_BLOCK = 1200;
export const OPEN_ITEMS_MAX_SHOWN = 8;
export const OPEN_ITEM_MAX_TEXT = 200;
/** 终态（done/void）保留帽：超帽淘汰最旧终态，open 永不裁；
 * 号由 openItemsNextId 单调分配，裁掉最大号也不复用。 */
export const OPEN_ITEMS_TERMINAL_CAP = 200;
/** 号上界（防坏档把计数器灌到安全整数边缘；对齐 mind TURN_MAX 量级）。 */
export const OPEN_ITEM_ID_MAX = 1_000_000;

type OpenItemState = Pick<GameState, 'openItems' | 'openItemsNextId' | 'openItemsEvicted'>;

/** 统一分配口（[摘要]/[报] 两路共用）：持久计数器与现存最大号
 * 取大再分配并写回，自愈——回填没跑过、计数器陈旧都不复用。 */
export function allocOpenItemId(st: OpenItemState): number {
  const existingMax = (st.openItems ?? []).reduce(
    (max, item) => Number.isSafeInteger(item?.id) ? Math.max(max, item.id) : max, 0);
  const persisted = Number.isSafeInteger(st.openItemsNextId)
    && (st.openItemsNextId as number) > 0
    && (st.openItemsNextId as number) <= OPEN_ITEM_ID_MAX
    ? st.openItemsNextId as number : 1;
  const next = Math.max(persisted, existingMax + 1);
  st.openItemsNextId = next + 1;
  return next;
}

/** 终态容量帽：按 closedRound（缺省 createdRound）、id 升序淘汰
 * 最旧终态至帽内；open 与 keepIds（对账 dirty 豁免，软帽）不动；
 * 淘汰数累加 openItemsEvicted（>0 才带键）。返回本轮淘汰数。 */
export function trimTerminalOpenItems(
  st: OpenItemState, keepIds?: ReadonlySet<number>,
): number {
  const items = st.openItems ?? [];
  const terminal = items.filter(item => item.status !== 'open'
    && !(keepIds?.has(item.id)));
  const excess = terminal.length - OPEN_ITEMS_TERMINAL_CAP;
  if (excess <= 0) return 0;
  const doomed = new Set([...terminal].sort((a, b) =>
    ((a.closedRound ?? a.createdRound) - (b.closedRound ?? b.createdRound))
    || (a.id - b.id)).slice(0, excess).map(item => item.id));
  st.openItems = items.filter(item => !doomed.has(item.id));
  const prev = Number.isSafeInteger(st.openItemsEvicted)
    && (st.openItemsEvicted as number) > 0 ? st.openItemsEvicted as number : 0;
  st.openItemsEvicted = prev + doomed.size;
  return doomed.size;
}

/** 兑现/作废 missed 回响：逐条进 ledger.pending 待核对（与 [报]
 * 路径同口径同措辞，下一轮优先 tier 注入，玩家可关）。
 * 假 missed 过滤：同轮已被 [报] 等先结（终态且 closedRound=本轮）、
 * 退役钩子已直达账本 dissolved——真已销账不报「未销账」。
 * 已结重复报/种类反/号不存在分别明说原因。确定性 id 去重，
 * 重建 candidate 重跑只进一条。返回真进 pending 的条数。 */
export function recordMissedOpenItemEcho(
  st: GameState,
  missed: readonly OpenItemUpdateResult['missed'][number][],
  assistantIndex: number,
): number {
  if (!missed.length) return 0;
  const round = currentLifeRound(st);
  const items = st.openItems ?? [];
  const promises = Array.isArray(st.mind?.promises) ? st.mind.promises : [];
  let added = 0;
  for (const m of missed) {
    const label = m.kind === 'hook' ? '钩子' : '承诺';
    const act = m.outcome === 'done' ? '兑现' : '作废';
    const target = m.outcome === 'done' ? 'done' : 'void';
    const same = items.find(item => item.id === m.id && item.kind === m.kind);
    if (same && same.status === target && same.closedRound === round) continue;
    if (m.kind === 'hook' && m.outcome === 'done'
      && promises.some(p => p.id === `hook#${m.id}` && p.kind === 'hook'
        && p.status === 'dissolved')) continue;
    const otherKind = items.find(item => item.id === m.id && item.kind !== m.kind);
    const reason = same && same.status !== 'open'
      ? `${act}未生效：${label}#${m.id} 已了结（${same.status === 'done' ? '已兑现' : '已作废'}），重复报不重复销账`
      : otherKind
        ? `${act}未生效：${label}#${m.id} 种类反（清单里是${otherKind.kind === 'hook' ? '钩子' : '承诺'}#${m.id}），未销账`
        : `${act}未生效：${label}#${m.id} 不在未了结清单（号错/种类反/已结），未销账`;
    const ledger = st.ledger ??= { entries: [], pending: [] };
    ledger.pending ??= [];
    const id = `summary:${assistantIndex}:${m.kind}#${m.id}:${m.outcome}`;
    if (ledger.pending.some(entry => entry.id === id)) continue;
    ledger.pending.push({ id, raw: `[摘要] ${act}|${label}#${m.id}`, reason });
    added++;
  }
  return added;
}

export { lifeRoundIndex };

/** 当前人生轮计数（全部已完轮次）。 */
export function currentLifeRound(st: GameState): number {
  return lifeRoundIndex(st, st.messages.length - 1);
}

function foldText(input: string): string {
  const s = input.replace(/\s+/gu, ' ').trim();
  // REPORT-269：超帽存储截断帽内明说未列字数（257 同口径），
  // shown+未列=原文全量、总长不超帽；恰帽逐字不变。此前只加
  // 省略号，模型读清单易当钩子/承诺全文。
  return cappedExcerpt(s, OPEN_ITEM_MAX_TEXT);
}

function normKey(kind: OpenItem['kind'], text: string): string {
  // REPORT-269：去重键不带明说尾行——已落档超帽文本带尾行，
  // 新解析同文也带尾行，两边同剥尾行再截，键口径不漂移、
  // 旧档（省略号截法）同文仍认得出是同一条。
  const raw = text.replace(/\s+/gu, ' ').trim();
  const s = raw.replace(/（另有\d+字未列，勿当不存在）$/, '');
  // 截断过的文本（新明说尾行/旧省略号）展示长不同，键统一
  // 截到帽内安全长再比，旧档同文仍去重；未截断文本全长比。
  const truncated = s !== raw || (s.endsWith('…') && s.length > OPEN_ITEM_MAX_TEXT - 20);
  let cut = truncated ? s.slice(0, OPEN_ITEM_MAX_TEXT - 20)
    : s.length <= OPEN_ITEM_MAX_TEXT ? s : s.slice(0, OPEN_ITEM_MAX_TEXT - 1);
  if (/[\uD800-\uDBFF]$/.test(cut)) cut = cut.slice(0, -1);
  return kind + '::' + cut.replace(/[，。；、\s]+/gu, '');
}

export interface OpenItemCreate {
  text: string;
  /** 相对轮数（N 轮内）或绝对轮次（第 M 轮前），都没有为 null。 */
  deadlineIn: number | null;
  deadlineAbsolute: number | null;
}

export interface OpenItemParsed {
  creates: OpenItemCreate[];
  /** #N已兑现/已还 的号（兼容旧调用方）。 */
  resolves: number[];
  /** #N已放弃/已失效/已作废 的号：作废退场，不再催。 */
  voids: number[];
}

/**
 * 解析 [摘要] 里承诺/钩子字段的一行：按 ； 分段，各段三认一：
 * 「新钩子：…，N轮内」/「新承诺：…」→ 立新账；「#N已兑现」/「N号已兑现」/「#N已还」→ 了结；
 * 其余当成模型复述旧账，不动程序账。
 */
export function parseOpenItemField(value: string, kind: OpenItem['kind'], fieldOmitted = 0): OpenItemParsed {
  const out: OpenItemParsed = { creates: [], resolves: [], voids: [] };
  const label = kind === 'hook' ? '钩子' : '承诺';
  for (const raw of value.split(/[；;]/)) {
    let seg = raw.replace(/\s+/gu, ' ').trim();
    if (!seg) continue;
    // 段内双认：兑现/作废标记与新立可同段（如「#2已兑现，新承诺：…」），
    // 先摘标记再认新立；但「新钩子：他说#3已兑现是假的」这类标记在新立
    // 正文里——新立段首时只认段首标记，正文里的不摘。
    const markerRe = /[#＃](\d+)\s*已(兑现|还|放弃|失效|作废)|(\d+)\s*号\s*已(兑现|还|放弃|失效|作废)/g;
    const isCreateSeg = new RegExp(`^新${label}\\s*[：:]`).test(seg);
    seg = seg.replace(markerRe, (whole, a, actA, b, actB, offset: number) => {
      if (isCreateSeg && offset > 0) return whole;
      const id = Number(a ?? b);
      const act = actA ?? actB;
      const list = act === '兑现' || act === '还' ? out.resolves : out.voids;
      if (id > 0 && !list.includes(id)) list.push(id);
      return '';
    }).replace(/^[，,、\s]+|[，,、\s]+$/gu, '').trim();
    if (!seg) continue;
    const created = seg.match(new RegExp(`^新${label}\\s*[：:]\\s*(.+)$`));
    if (!created) continue;
    let text = created[1].trim();
    let deadlineIn: number | null = null;
    let deadlineAbsolute: number | null = null;
    const rel = text.match(/(\d+|[一二两三四五六七八九十百]+)\s*轮内/);
    const abs = text.match(/第(\d+|[一二两三四五六七八九十百]+)\s*轮/);
    const numOf = (s: string) => /^\d+$/.test(s) ? Number(s) : parseChineseNumber(s);
    if (rel) { const n = numOf(rel[1]); if (n !== undefined) deadlineIn = Math.max(1, n); }
    else if (abs) { const n = numOf(abs[1]); if (n !== undefined) deadlineAbsolute = n; }
    text = text.replace(/[，,]\s*(?:(?:\d+|[一二两三四五六七八九十百]+)\s*轮内|第(?:\d+|[一二两三四五六七八九十百]+)\s*轮[^，；]*)\s*$/, '').replace(/[，。；、\s]+$/u, '').trim();
    if (!text) continue;
    out.creates.push({ text: foldText(text), deadlineIn, deadlineAbsolute });
  }
  // REPORT-269：上游 parseSummaryBlock 先把字段截到 200 字
  // 并记 trunc 未列数，此前 updateOpenItems 把计数丢掉，落档
  // 只剩省略号。截断只伤字段末段：末条 create 以省略号结尾
  // 时换帽内明说，shown+未列=原文全量、总长不超帽（为装
  // 尾行再让出的字数并入未列，不猜内容）。
  const last = out.creates[out.creates.length - 1];
  if (fieldOmitted > 0 && last && last.text.endsWith('…')) {
    const shownAll = last.text.slice(0, -1);
    const total = shownAll.length + fieldOmitted;
    let shown = shownAll.length;
    for (;;) {
      const note = excerptNote(total - shown);
      if (shown + note.length <= OPEN_ITEM_MAX_TEXT) {
        last.text = shownAll.slice(0, shown) + note;
        break;
      }
      shown = OPEN_ITEM_MAX_TEXT - note.length;
    }
  }
  return out;
}

/** 每轮末跑一次：按本轮 [摘要] 块立新账、标了结；同一件事重复写只留一条；没 [摘要] 块什么都不做。 */
export interface OpenItemUpdateResult {
  /** 真了结/作废的号（按 kind 分开报，调用方回响用）。 */
  applied: { kind: OpenItem['kind']; id: number; outcome: 'done' | 'void' }[];
  /** 写了号却没对上 open 条目的（号错/kind 反/已结），不静默吞。 */
  missed: { kind: OpenItem['kind']; id: number; outcome: 'done' | 'void' }[];
}

export function updateOpenItems(st: GameState, assistantIndex: number,
  opts?: { skipPromiseCreates?: boolean }): OpenItemUpdateResult {
  const result: OpenItemUpdateResult = { applied: [], missed: [] };
  if (!isLifeRoundPair(st, assistantIndex)) return result;
  const content = st.messages[assistantIndex]?.content ?? '';
  const extras = parseSummaryBlock(content);
  if (!extras.promise && !extras.hook) return result;
  if (!Array.isArray(st.openItems)) st.openItems = [];
  const round = lifeRoundIndex(st, assistantIndex);
  const seen = new Set(st.openItems.filter(item => item.status === 'open').map(item => normKey(item.kind, item.text)));
  const parsed: { kind: OpenItem['kind']; parsed: OpenItemParsed }[] = [];
  // REPORT-183 退役后停双写：新承诺只进承诺账（[诺]），此处不立；
  // 兑现了结照常（存量归档清理），钩子照常。
  if (extras.promise) {
    const pp = parseOpenItemField(extras.promise, 'promise', extras.trunc?.promise ?? 0);
    parsed.push({ kind: 'promise', parsed: opts?.skipPromiseCreates ? { creates: [], resolves: pp.resolves, voids: pp.voids } : pp });
  }
  if (extras.hook) parsed.push({ kind: 'hook', parsed: parseOpenItemField(extras.hook, 'hook', extras.trunc?.hook ?? 0) });
  for (const { kind, parsed: p } of parsed) {
    // REPORT-187：兑现/作废号按字段 kind 限定——钩子字段写 #N
    // 只了结钩子#N，承诺字段只了结承诺#N；同号异类不误结。
    for (const [ids, outcome] of [[p.resolves, 'done'], [p.voids, 'void']] as const) {
      for (const id of ids) {
        const item = st.openItems.find(entry => entry.id === id
          && entry.kind === kind && entry.status === 'open');
        if (item) {
          item.status = outcome;
          item.closedRound = round;
          result.applied.push({ kind, id, outcome });
        } else {
          result.missed.push({ kind, id, outcome });
        }
      }
    }
  }
  for (const { kind, parsed: p } of parsed) {
    for (const create of p.creates) {
      const key = normKey(kind, create.text);
      if (seen.has(key)) continue;
      seen.add(key);
      // 绝对式「第M轮」是模型可见轮号（含创角），换算成人生轮再落账；相对式照旧。
      const roundOffset = (roundNumberOfAssistant(st, assistantIndex) ?? round) - round;
      const deadlineRound = create.deadlineIn != null
        ? round + create.deadlineIn
        : create.deadlineAbsolute != null ? Math.max(round, create.deadlineAbsolute - roundOffset) : null;
      st.openItems.push({
        id: allocOpenItemId(st),
        kind,
        text: create.text,
        deadlineRound: deadlineRound ?? null,
        createdRound: round,
        status: 'open',
      });
    }
  }
  return result;
}

function remainingText(item: OpenItem, round: number): string {
  if (item.deadlineRound == null) return '没写期限';
  const remaining = item.deadlineRound - round;
  if (remaining > 1) return `${remaining}轮后到期`;
  if (remaining === 1) return '下轮到期';
  if (remaining === 0) return '本轮到期';
  return `已过期${-remaining}轮，本轮必须兑现或交代原因`;
}

/** 清单真展示的那几条（排序+上限单源，REPORT-194）：
 * 逾期的在前，再按到期先后、号排，截 OPEN_ITEMS_MAX_SHOWN。
 * 承诺块排除钩子只认这份展示集——超上限未展示的钩子
 * 不排除，走承诺块公开可见，两边不见才叫藏账。
 * 坏形状条目不算展示（宁双注入不藏账）。 */
export function shownOpenItems(
  items: readonly unknown[] | null | undefined,
  round: number,
  opts?: { promisesRetired?: boolean },
): OpenItem[] {
  const open = (items ?? []).filter((item): item is OpenItem => {
    if (!item || typeof item !== 'object') return false;
    const it = item as Partial<OpenItem>;
    return it.status === 'open'
      && (it.kind === 'hook' || it.kind === 'promise')
      && typeof it.text === 'string'
      && typeof it.id === 'number' && Number.isFinite(it.id)
      && !(opts?.promisesRetired && it.kind === 'promise');
  });
  const remainingOf = (item: OpenItem): number =>
    (typeof item.deadlineRound === 'number' && Number.isFinite(item.deadlineRound)
      ? item.deadlineRound : Number.POSITIVE_INFINITY) - round;
  return [...open].sort((a, b) => {
    const ra = remainingOf(a);
    const rb = remainingOf(b);
    if ((ra < 0) !== (rb < 0)) return ra < 0 ? -1 : 1;
    if (ra !== rb) return ra - rb;
    return a.id - b.id;
  }).slice(0, OPEN_ITEMS_MAX_SHOWN);
}

/** 提示词里注入的未了结清单：逾期的在前，再按到期先后、号排；没有未了结的返回空数组。 */
export function openItemLines(st: GameState, opts?: { promisesRetired?: boolean }): string[] {
  const open = (st.openItems ?? []).filter(item => item.status === 'open'
    && !(opts?.promisesRetired && item.kind === 'promise'));
  if (!open.length) return [];
  const round = currentLifeRound(st);
  const sorted = shownOpenItems(st.openItems, round, opts);
  // REPORT-202：展示上限截断明说（201 五块同口径）——
  // 第 9 条起的钩子/承诺静默消失，模型会当不存在。
  // 只数展示资格条目（坏形状不计）；promisesRetired 时
  // 承诺走承诺账，清单只数钩子，不重复计。
  const eligible = (st.openItems ?? []).filter(item =>
    item.status === 'open'
    && (item.kind === 'hook' || item.kind === 'promise')
    && typeof item.text === 'string'
    && typeof item.id === 'number' && Number.isFinite(item.id)
    && !(opts?.promisesRetired && item.kind === 'promise')).length;
  const instruction = opts?.promisesRetired
    ? '兑现了在 [摘要] 里写「#N已兑现」，已放弃/失效的写「#N已放弃」销账，新立钩子写「新钩子：…，N轮内」；承诺走承诺账结算行。'
    : '兑现了在 [摘要] 里写「#N已兑现」，已放弃/失效的写「#N已放弃」销账，新立的写「新钩子：…，N轮内」「新承诺：…，N轮内」。';
  // REPORT-203：块预算内装配——202 尾行排在 8 条展示行
  // 之后，每条文本可长 200 字，展示行先吃满 1200 块帽，
  // tier 把尾行与指令行裁掉，截断明说自己被截断仍静默。
  // 修：标题+指令行+尾行预留必进，展示行在剩余预算内
  // 按序选取（装不下的跳过续选短行，191 同口径），未列
  // 数按真展示数计；到期提示只随展示条目、预算内选取
  // （条目行本身已标过期，提示装不下不藏账）。整块不超
  // OPEN_ITEMS_MAX_BLOCK；装得下时逐字不变。
  // 装得下整块（含超上限尾行与全部提示）时旧口径逐字返回。
  const allLines = sorted.map(item =>
    `${item.kind === 'hook' ? '钩子' : '承诺'}#${item.id}：${item.text}（${remainingText(item, round)}）`);
  allLines.push(...dueHintsForOpenItems(st, opts));
  // REPORT-204：未列尾行紧贴指令行在块尾，tier 尾行预留
  // 按末两行认（提示行在尾行之前，不占预留位）。
  if (eligible > sorted.length) allLines.push(omittedNote(eligible - sorted.length));
  allLines.push(instruction);
  if (OPEN_ITEMS_HEADING.length + 1 + allLines.join('\n').length <= OPEN_ITEMS_MAX_BLOCK) {
    return allLines;
  }
  let budget = OPEN_ITEMS_MAX_BLOCK
    - OPEN_ITEMS_HEADING.length - 1
    - instruction.length - 1
    - omittedReserve(eligible);
  const picked: OpenItem[] = [];
  const lines: string[] = [];
  for (const item of sorted) {
    const line = `${item.kind === 'hook' ? '钩子' : '承诺'}#${item.id}：${item.text}（${remainingText(item, round)}）`;
    if (line.length + 1 > budget) continue;
    budget -= line.length + 1;
    picked.push(item);
    lines.push(line);
  }
  // C10 接线：到期事项的世界时间判定只提示重评估（见 dueHintsForOpenItems），绝不自动履行。
  const pickedIds = new Set(picked.map(item => item.kind + '#' + item.id));
  for (const hint of dueHintsForOpenItems(st, opts)) {
    const m = hint.match(/(钩子|承诺)#(\d+)：/);
    if (!m || !pickedIds.has((m[1] === '钩子' ? 'hook' : 'promise') + '#' + m[2])) continue;
    if (hint.length + 1 > budget) continue;
    budget -= hint.length + 1;
    lines.push(hint);
  }
  if (eligible > picked.length) lines.push(omittedNote(eligible - picked.length));
  lines.push(instruction);
  return lines;
}

/** REPORT-204：清单 tier 装配面——总预算极紧时 tier 按序
 * 裁行，尾行（未列明说+指令）排最后会被裁、未列数按
 * 块帽口径少报。openItemTier 给 budgetRequest 尾行预留
 * 与拒行重算：尾行先占预算，展示行被总预算拒掉几条，
 * 未列数就补几条；原本无尾行被裁出未列时补上尾行。
 * 装得下时 lines 与 openItemLines 逐字一致。 */
export function openItemTier(st: GameState, opts?: { promisesRetired?: boolean }): {
  lines: string[];
  reserveTail: number;
  reserveExtra: number;
  tailRecount: (rejected: string[]) => string[];
} {
  const lines = openItemLines(st, opts);
  const eligible = (st.openItems ?? []).filter(item =>
    item.status === 'open'
    && (item.kind === 'hook' || item.kind === 'promise')
    && typeof item.text === 'string'
    && typeof item.id === 'number' && Number.isFinite(item.id)
    && !(opts?.promisesRetired && item.kind === 'promise')).length;
  const shown = lines.filter(l => /^(钩子|承诺)#\d+：/.test(l)).length;
  const instruction = lines[lines.length - 1] ?? '';
  const hasNote = lines.length >= 2
    && /^（另有\d+条未列，勿当不存在）$/.test(lines[lines.length - 2]);
  return {
    lines,
    reserveTail: lines.length ? (hasNote ? 2 : 1) : 0,
    // 无尾行时预留尾行可能补出的空间，补行不撑爆总预算。
    reserveExtra: lines.length && !hasNote ? omittedReserve(eligible) : 0,
    tailRecount: (rejected: string[]) => {
      const rejectedShown = rejected.filter(l => /^(钩子|承诺)#\d+：/.test(l)).length;
      const omitted = eligible - (shown - rejectedShown);
      return omitted > 0 ? [omittedNote(omitted), instruction] : [instruction];
    },
  };
}

/**
 * C10 接线：到期事项接第 24 模块三类判定（这里只走确定性一类）。
 * OpenItem 的期限按人生轮计，未换算世界日——deadlineTicks 只能标未知，
 * 判定结果恒为 unknown（世界时间到期情况未知），只提示重评估。
 * 判定自带 automatic: false：到期不产生事件、不改变事实、不履行承诺；
 * 履行与否只由模型在本轮交代、玩家在 [摘要] 里写「#N已兑现」才了结。
 */
export function dueHintsForOpenItems(st: GameState, opts?: { promisesRetired?: boolean }): string[] {
  const open = (st.openItems ?? []).filter(item => item.status === 'open'
    && !(opts?.promisesRetired && item.kind === 'promise'));
  if (!open.length) return [];
  const round = currentLifeRound(st);
  const facts: CommittedFacts = {
    branchId: 'legacy-open-items',
    clock: initialWorldClock('legacy-open-items'),
    revision: 0,
    facts: {},
  };
  const hints: string[] = [];
  for (const item of open) {
    if (item.deadlineRound == null) continue;
    if (item.deadlineRound - round > 0) continue;
    const dueItem: DeterministicDueItem = {
      id: 'open-' + item.id,
      branchId: 'legacy-open-items',
      deadlineTicks: { known: false, reason: 'deadline is counted in life rounds, not world days' },
      status: 'open',
      sourceRefs: [],
      dueClass: 'deterministic',
      arrangement: item.text,
      scheduledBy: 'model-summary',
    };
    const judgement = judgeDeterministicDue(dueItem, facts);
    // automatic 恒 false 是类型保证：这里只产提示行，不产任何执行动作。
    hints.push(`到期重评估（世界时间未知）：${item.kind === 'hook' ? '钩子' : '承诺'}#${item.id}：${item.text}——${judgement.reason}；只提示，不自动履行。`);
  }
  return hints;
}
