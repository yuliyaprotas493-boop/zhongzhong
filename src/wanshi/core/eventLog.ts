// 剧情事件日志 · 数据层（EVENT-02）：append-only 结构化事实流
// 职责边界：本模块只管事件的数据结构与存档兼容；写入口（AI 工具/自动生成）、检索与上下文注入属 EVENT-03+。
// 幂等键算法与账目（protocol/parser.ts ledgerHash）同源：同幕+同类型+同简述 → 同 id，重复上报/回放只落一条。
import type { EventImportance, EventKind, EventLogData, EventStatus, GameEvent, GameState } from '../types';
import type { TujianRegistry } from './tujian';
import { readHookSummary } from './hookWorklist';
import { mentionBoundaries, mentionRanges, mentionSentences, normalizeMention } from './entityMention';

/** 写入口 kind 白名单（normalizeEvent 用）；迁移降级不做枚举收紧，见 isEventShape */
export const EVENT_KINDS = [
  'relief', 'promise', 'item_transfer', 'betrayal', 'relationship', 'desire',
  'death', 'quest', 'foreshadow', 'world',
] as const;

/** 事件类型 → 可读标签（工具回执、查询结果与上下文注入共用） */
export const EV_KIND_LABELS: Record<string, string> = {
  relief: '救助', promise: '承诺', item_transfer: '物品', betrayal: '背叛', relationship: '关系', desire: '心愿',
  death: '生死', quest: '任务', foreshadow: '伏笔', world: '大事',
};

/** 存档容量上限：超出按（重要性低→高、幕序旧→新）裁剪；importance=3 最后丢弃 */
export const MAX_EVENTS = 500;

/** 实体边界（EVENT-FIX-02）：单条事件实体个数与单个实体名长度上限；写入边界统一执行 */
export const EVENT_ENTITY_MAX_COUNT = 12;
export const EVENT_ENTITY_MAX_CHARS = 30;

/* —— 请求标识（EVENT-FIX-04）：engine.send 每轮登记 reqId，期间写入的事件自动打标；
   abort 时引擎调用 markInterruptedEvents 给本轮事件打中断标记——不删除、不改消息顺序，
   正文未持久化而工具状态变更真实发生的差异由此可追踪。 */

let activeRequest: string | null = null;

/** 登记当前 AI 请求标识（engine.send 开始时调用；parser/工具路径经 appendEvent 自动获得打标） */
export function beginEventRequest(reqId: string): void {
  activeRequest = reqId;
}

/** 结束请求登记（engine.send finally 中调用，成功与中断均调用） */
export function endEventRequest(): void {
  activeRequest = null;
}

/** 标记某轮请求的事件为「生成中断」（正文未持久化但工具状态变更真实发生）。
    只做标记：不删除事件、不改消息顺序、不影响注入/查询。幂等，返回本次新标记条数。 */
export function markInterruptedEvents(st: GameState, reqId: string): number {
  if (!reqId || !st.eventLog || !Array.isArray(st.eventLog.events)) return 0;
  let n = 0;
  for (const e of st.eventLog.events) {
    if (e.reqId === reqId && !e.interrupted) { e.interrupted = true; n++; }
  }
  return n;
}

/** 确定性幂等键：turn|kind|summary 稳定 hash；前缀 E 与账目键（L 前缀）命名空间隔离 */
export function eventId(turn: number, kind: string, summary: string): string {
  let h = 5381;
  const s = turn + '|' + kind + '|' + summary;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return 'E' + (h >>> 0).toString(36);
}

/**
 * 存档级结构校验（迁移条目降级口径，对齐 ledger 条目过滤）：字段类型合法即原样保留。
 * kind 不做枚举收紧——前向兼容：旧版应用加载含未来新增事件类型的存档时，不得丢弃数据。
 * source 是内部专用字段（只可能出自本应用的写入口），缺合法值视为不可信条目，剔除。
 */
export function isEventShape(e: unknown): e is GameEvent {
  if (!e || typeof e !== 'object' || Array.isArray(e)) return false;
  const o = e as Record<string, unknown>;
  return typeof o.id === 'string' && !!o.id.trim()
    && typeof o.kind === 'string' && !!o.kind.trim()
    && typeof o.summary === 'string' && !!o.summary.trim()
    && typeof o.turn === 'number' && isFinite(o.turn)
    && typeof o.at === 'number' && isFinite(o.at)
    && (o.source === 'auto' || o.source === 'ai');
}

/** 旧档补事件日志容器（对齐 ensureTujian）；容器损坏重置为空表，坏条目剔除、好条目原样保留 */
export function ensureEventLog(state: GameState): EventLogData {
  const log = state.eventLog;
  if (log && typeof log === 'object' && !Array.isArray(log) && Array.isArray(log.events)) {
    log.events = log.events.filter(isEventShape).map(sanitizeLifecycle);
    return log;
  }
  const fresh: EventLogData = { events: [] };
  state.eventLog = fresh;
  return fresh;
}

/** 写入口规范化：字段校验 + 缺省补齐（importance→2、status→active、at→当下、entities 去空白去重）。
    不合法返回 null（不造半条数据）；source 必填——调用方必须声明事件来自 AI 还是系统。 */
export function normalizeEvent(raw: unknown): GameEvent | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const kindRaw = typeof o.kind === 'string' ? o.kind.trim() : '';
  const summary = typeof o.summary === 'string' ? o.summary.trim() : '';
  const kind = (EVENT_KINDS as readonly string[]).indexOf(kindRaw) >= 0 ? (kindRaw as EventKind) : null;
  if (!kind) return null;
  if (!summary) return null;
  const source = o.source === 'auto' || o.source === 'ai' ? o.source : null;
  if (!source) return null;
  const turn = typeof o.turn === 'number' && isFinite(o.turn) ? o.turn : null;
  if (turn === null) return null;
  const imp = o.importance;
  const importance: EventImportance = imp === 1 || imp === 3 ? imp : 2;
  const status: EventStatus = o.status === 'closed' || o.status === 'void' ? o.status : 'active';
  const at = typeof o.at === 'number' && isFinite(o.at) ? o.at : Date.now();
  let entities: string[] | undefined;
  if (Array.isArray(o.entities)) {
    // EVENT-FIX-02：实体边界在写入边界统一执行（先于持久化）——去空白/去空/去重、单名 ≤30 字、
    // 最多 12 个；超长名整名丢弃而非截断（截断会捏造可能错误匹配的前缀名），异常输入不拒绝整条事件。
    // 查询与注入读到的即此规范化数据；旧档存量不做迁移改写（读取兼容优先），再次写入时自然规范化。
    const list: string[] = [];
    for (const raw of o.entities) {
      const s = String(raw ?? '').trim();
      if (!s || s.length > EVENT_ENTITY_MAX_CHARS || list.indexOf(s) >= 0) continue;
      list.push(s);
      if (list.length >= EVENT_ENTITY_MAX_COUNT) break;
    }
    if (list.length) entities = list;
  }
  return {
    id: eventId(turn, kind, summary),
    turn, at, kind, summary,
    ...(entities ? { entities } : {}),
    importance, status,
    source,
    ...(activeRequest ? { reqId: activeRequest } : {}),
    ...(typeof o.revises === 'string' && o.revises.trim() ? { revises: o.revises.trim() } : {}),
    ...(o.at !== undefined && typeof o.at === 'number' ? { at: o.at } : {}),
  };
}

/** 容量裁剪：保留原顺序，丢弃序 =（importance 升序、turn 升序、原始位置升序）——低重要性的旧事件先出局 */
function trimEvents(events: GameEvent[], cap: number): GameEvent[] {
  if (events.length <= cap) return events;
  const order = events.map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.importance - b.e.importance) || (a.e.turn - b.e.turn) || (a.i - b.i));
  const drop = new Set(order.slice(0, events.length - cap).map(x => x.i));
  return events.filter((_, i) => !drop.has(i));
}


/** 生命周期可选字段清洗（旧档/导入兼容）：类型不合法的字段整字段删除，void 无原因补占位 */
function sanitizeLifecycle(e: GameEvent): GameEvent {
  if (e.closedAt !== undefined && (typeof e.closedAt !== 'number' || !isFinite(e.closedAt))) delete e.closedAt;
  if (e.closeNote !== undefined && (typeof e.closeNote !== 'string' || !e.closeNote.trim())) delete e.closeNote;
  if (e.voidAt !== undefined && (typeof e.voidAt !== 'number' || !isFinite(e.voidAt))) delete e.voidAt;
  if (e.voidReason !== undefined && (typeof e.voidReason !== 'string' || !e.voidReason.trim())) delete e.voidReason;
  if (e.revises !== undefined && (typeof e.revises !== 'string' || !e.revises.trim())) delete e.revises;
  if (e.revisedBy !== undefined && (typeof e.revisedBy !== 'string' || !e.revisedBy.trim())) delete e.revisedBy;
  if (e.status === 'void' && !e.voidReason) e.voidReason = '（旧档作废，原因未记录）';
  return e;
}

/** 追加事件（幂等）：同 id 已存在时为无副作用成功（deduped），回放/重复上报安全；
    同幂等键再次写入只合并补充实体（不重复落条，也不丢后来补报的关联实体）；
    超出 MAX_EVENTS 时原地裁剪。不合法返回 ok:false 及原因，不产生半条数据。 */
export function appendEvent(st: GameState, raw: unknown): { ok: boolean; event?: GameEvent; deduped?: boolean; reason?: string } {
  const log = ensureEventLog(st);
  const e = normalizeEvent(raw);
  if (!e) return { ok: false, reason: '事件缺少 kind/summary/turn/source 或字段非法，未记录' };
  const ex = log.events.find(x => x.id === e.id);
  if (ex) {
    if (e.entities && e.entities.some(x => !(ex.entities || []).includes(x))) {
      // EVENT-FIX-02：合并同样受实体个数上限约束（既有实体优先，新增实体按序补足至 12 个）
      ex.entities = Array.from(new Set([...(ex.entities || []), ...e.entities])).slice(0, EVENT_ENTITY_MAX_COUNT);
    }
    return { ok: true, event: ex, deduped: true };
  }
  log.events.push(e);
  log.events = trimEvents(log.events, MAX_EVENTS);
  return { ok: true, event: e };
}

/* —— 上下文注入（EVENT-05）：把历史事件按三档策略注入每轮 system prompt ——
   注入与淘汰只是「上下文可见性」控制：淘汰的事件仍留在存档（经 ev_query 可查），
   void 作废事件不注入但保留追溯线索。不注入 ≠ 删除，也不做任何自动摘要压缩。 */

/** 注入上限：重要事件条数（长期事件不因久远被丢，但需防极端档位体积） */
export const EVENT_INJECT_MAX_IMPORTANT = 60;
/** 注入上限：近期事件条数（非重要，取最近） */
export const EVENT_INJECT_RECENT = 12;
/** 注入上限：相关事件条数（与当前在册人物/物品/进行中任务关联，取最近） */
export const EVENT_INJECT_RELATED = 12;
/** 注入预算：事件区总字符上限（含标题行）；超限时从尾部丢弃非重要条目，重要条目保底 */
export const EVENT_INJECT_MAX_CHARS = 4000;

/** 查询名展开：术语 → 术语 + 其注册别名 + 把它作别名的条目名（图鉴反查），提升实体对齐率（工具查询与注入共用）；
    无注册表（reg 为空）时原样返回术语 */
export function expandEntityTerm(reg: TujianRegistry | undefined, term: string): string[] {
  const out: string[] = [term];
  const entries = reg?.entries;
  if (!entries) return out;
  const direct = entries[term];
  // 已下架归档的条目不参与实体展开（图鉴清账：退场卡不再进查询匹配）
  if (direct && !direct.archived) for (const a of direct.aliases || []) if (a && out.indexOf(a) < 0) out.push(a);
  for (const e of Object.values(entries)) {
    if (e.archived) continue;
    if ((e.aliases || []).indexOf(term) >= 0 && out.indexOf(e.name) < 0) out.push(e.name);
  }
  return out;
}

/** 实体命中：双向子串容错（「赵继」可命中「赵继安」） */
function entityHit(bag: string[], focus: string[]): boolean {
  return bag.some(x => focus.some(f => x === f || x.indexOf(f) >= 0 || f.indexOf(x) >= 0));
}

/** 当前关注实体：在册关系人物 + 随身物品 + 进行中任务及其关联目标（只读，不改注册表） */
export function buildFocusEntities(st: GameState, reg: TujianRegistry | undefined): string[] {
  const out: string[] = [];
  const add = (v: unknown) => { const s = String(v ?? '').trim(); if (s && out.indexOf(s) < 0) out.push(s); };
  for (const p of st.dash?.people || []) add(p.name);
  for (const it of st.dash?.items || []) add(it.name);
  for (const t of Object.values(reg?.tasks || {})) {
    if (t.state !== '进行') continue;
    add(t.name);
    for (const r of t.relations || []) add(r.target);
  }
  return out;
}

export function renderEventLine(e: GameEvent, limit = 80): string {
  const { fact, update } = readHookSummary(e.summary);
  const summary = fact.length > limit ? fact.slice(0, limit) + '…' : fact;
  return '消息下标 ' + e.turn + ' [' + (EV_KIND_LABELS[e.kind] || e.kind) + '] ' + summary
    + (e.entities?.length ? '（关联 ' + e.entities.join('、') + '）' : '')
    + (e.importance === 3 ? '〔长期〕' : '')
    + (update ? `〔${update.action}${update.ref ? ' ' + update.ref : ''}〕` : '')
    + (e.status === 'closed' ? '〔已了结〕' : '')
    + (e.revises ? '（修订自 ' + e.revises + '）' : '')
    + (e.interrupted ? '〔生成中断，须核对〕' : '');
}

export function renderEventCard(event: GameEvent): string {
  const { fact } = readHookSummary(event.summary);
  const sentence = fact.split(/(?<=[。！？!?])|[\r\n]/u, 1)[0].replace(/\s+/g, ' ').replace(/｜/gu, ' ').trim();
  const preview = sentence.slice(0, 100) + (sentence.length > 100 ? '…' : '');
  const label = EV_KIND_LABELS[event.kind] || event.kind;
  const status = (event.importance === 3 ? '〔长期〕' : '')
    + (event.status === 'closed' ? '〔已了结〕' : '')
    + (event.interrupted ? '〔生成中断，须核对〕' : '');
  return `${event.id}｜消息下标 ${event.turn} [${label}] ${preview}${status}｜ev_query(${JSON.stringify({ event_id: event.id })})`;
}

export function sceneEventEvidence(st: GameState, focus: string, render = renderEventCard) {
  const registry = st.tujian;
  const candidates = (st.eventLog?.events ?? []).filter(event => event.status !== 'void').slice().reverse();
  const terms = new Map<string, Set<string>>();
  const index = (term: string, identity: string) => {
    const key = normalizeMention(term);
    if (!key) return;
    if (!terms.has(key)) terms.set(key, new Set());
    terms.get(key)!.add(normalizeMention(identity));
  };
  for (const entry of Object.values(registry?.entries ?? {})) {
    if (entry.archived) continue;
    index(entry.name, entry.name);
    for (const alias of entry.aliases ?? []) index(alias, entry.name);
  }
  for (const event of candidates) for (const name of event.entities ?? []) {
    if (!terms.has(normalizeMention(name))) index(name, name);
  }
  const identities = new Set<string>();
  for (const sentence of mentionSentences(focus)) {
    const boundaries = mentionBoundaries(sentence);
    const mentions = Array.from(terms, ([term, owners]) => mentionRanges(sentence, term, boundaries).map(range => ({ ...range, owners }))).flat();
    const specific = mentions.filter(mention => !mentions.some(other => other.start <= mention.start && other.end >= mention.end
      && (other.start < mention.start || other.end > mention.end)));
    const unambiguous = new Set(specific.filter(mention => mention.owners.size === 1).flatMap(mention => [...mention.owners]));
    for (const identity of unambiguous) identities.add(identity);
  }
  const matches = (name: string) => {
    const owners = terms.get(normalizeMention(name));
    return owners?.size === 1 && [...owners].some(identity => identities.has(identity));
  };
  const related = candidates.filter(event => !event.interrupted && event.turn < st.messages.length
    && (focus.includes(event.id) || event.entities?.some(matches))).slice(0, EVENT_INJECT_RELATED);
  const seen = new Set(related.map(event => event.id));
  const recent = candidates.filter(event => !seen.has(event.id) && event.status !== 'closed').slice(0, EVENT_INJECT_RECENT);
  recent.forEach(event => seen.add(event.id));
  const archive = candidates.filter(event => !seen.has(event.id) && (isPromoted(event) || event.status === 'closed')).slice(0, EVENT_INJECT_MAX_IMPORTANT);
  return { related: related.map(render), recent: recent.map(render), archive: archive.map(render) };
}

/** 提取强化（对齐记忆巩固）：被 ev_query 命中过的重要性 2 事件，命中满 EXTRACT_PROMOTE_HITS 次后按重要档注入——
    重要性是「用出来」的，不是「生下来」的。重要性 3 恒为重要档。 */
export const EXTRACT_PROMOTE_HITS = 3;

function isPromoted(e: GameEvent): boolean {
  return e.importance === 3 || (e.importance === 2 && (e.extracts || 0) >= EXTRACT_PROMOTE_HITS);
}

export function isUnsettledHardHook(event: GameEvent): boolean {
  return event.kind === 'foreshadow' && event.importance === 3 && event.status !== 'closed' && event.status !== 'void';
}

/** 构建事件上下文区（注入 buildSystemPrompt）；无可注入内容返回 ''（事件为空/旧档/全被预算裁掉的兼容态）。
    三档策略：①重要（importance=3 或提取强化达标，最新 60 条，长期保留）；②近期（其余非重要，最近 12 条）；
    ③相关（与当前关注实体关联，最近 12 条）。合并去重后按消息顺序正序呈现；
    条数超限先丢非重要尾部；字符超预算从尾部丢弃非重要条目，重要条目不因久远/预算被丢。 */
export function buildEventContext(st: GameState): string {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  const usable = events.filter(e => e.status !== 'void');
  if (!usable.length) return '';
  const seen = new Set<string>();
  const pickTier = (pred: (e: GameEvent) => boolean, cap: number): GameEvent[] => {
    const out: GameEvent[] = [];
    for (let i = usable.length - 1; i >= 0 && out.length < cap; i--) {
      const e = usable[i];
      if (!seen.has(e.id) && pred(e)) { out.unshift(e); seen.add(e.id); }
    }
    return out;
  };
  const reg = st.tujian && typeof st.tujian === 'object' ? st.tujian : undefined;
  const focus = buildFocusEntities(st, reg);
  const expanded: string[] = [];
  for (const t of focus) for (const x of expandEntityTerm(reg, t)) if (expanded.indexOf(x) < 0) expanded.push(x);
  const important = pickTier(isPromoted, EVENT_INJECT_MAX_IMPORTANT);
  const recent = pickTier(e => !isPromoted(e), EVENT_INJECT_RECENT);
  const related = expanded.length ? pickTier(e => !!e.entities?.length && entityHit(e.entities, expanded), EVENT_INJECT_RELATED) : [];
  const list = [...important, ...recent, ...related].sort((a, b) => (a.turn - b.turn) || (a.at - b.at));
  if (!list.length) return '';
  const header = '# 剧情事件（已发生的事实，按消息顺序；〔长期〕＝长期有效事件）';
  const lines = list.map(event => renderEventLine(event));
  const impIdx = new Set<number>();
  const otherIdx: number[] = [];
  list.forEach((e, i) => (isPromoted(e) ? impIdx.add(i) : otherIdx.push(i)));
  const sizeOf = (idxs: Iterable<number>) => header.length + [...idxs].reduce((n, i) => n + lines[i].length + 1, 0);
  const include = new Set<number>(impIdx);
  for (let k = otherIdx.length - 1; k >= 0; k--) { // 从最新往旧补非重要条目，超出预算即止
    const i = otherIdx[k];
    if (sizeOf([...include, i]) > EVENT_INJECT_MAX_CHARS) break;
    include.add(i);
  }
  if (!include.size) return '';
  return header + '\n' + [...include].sort((a, b) => a - b).map(i => lines[i]).join('\n');
}

/* —— 事件生命周期（MEMORY-02）：从记忆系统线移植；关闭/作废/修订，append-only 不物理删除 —— */

export const EVENT_CLOSE_NOTE_MAX = 120;
export const EVENT_VOID_REASON_MAX = 200;
export interface LifecycleResult {
  ok: boolean;
  event?: GameEvent;
  revised?: GameEvent;
  deduped?: boolean;
  reason?: string;
}

export function closeEvent(st: GameState, id: string, note?: string): LifecycleResult {
  const log = ensureEventLog(st);
  const e = log.events.find(x => x.id === id);
  if (!e) return { ok: false, reason: '事件不存在：' + id };
  if (e.status === 'void') return { ok: false, reason: '事件已作废，不能关闭（作废为终态）' };
  if (e.status === 'closed') return { ok: true, event: e, deduped: true };
  e.status = 'closed'; e.closedAt = Date.now();
  const n = typeof note === 'string' ? note.trim() : '';
  if (n) e.closeNote = n.slice(0, EVENT_CLOSE_NOTE_MAX);
  return { ok: true, event: e };
}

export function voidEvent(st: GameState, id: string, reason: string, opts?: { revisedBy?: string }): LifecycleResult {
  const log = ensureEventLog(st);
  const e = log.events.find(x => x.id === id);
  if (!e) return { ok: false, reason: '事件不存在：' + id };
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (!r) return { ok: false, reason: '作废必须给出原因（保留追溯），未操作' };
  if (e.status === 'void') return { ok: true, event: e, deduped: true };
  e.status = 'void'; e.voidAt = Date.now(); e.voidReason = r.slice(0, EVENT_VOID_REASON_MAX);
  if (opts?.revisedBy) e.revisedBy = opts.revisedBy;
  return { ok: true, event: e };
}

export function correctEvent(st: GameState, id: string, patch: { kind?: unknown; summary?: unknown; entities?: unknown; importance?: unknown; reason?: string }): LifecycleResult {
  const log = ensureEventLog(st);
  const orig = log.events.find(x => x.id === id);
  if (!orig) return { ok: false, reason: '事件不存在：' + id };
  if (orig.status === 'void') return { ok: false, reason: '原事件已作废，不能作为修订基准' };
  const reason = typeof patch.reason === 'string' ? patch.reason.trim() : '';
  const turn = st.messages.length;
  const patchKind = patch.kind === undefined ? orig.kind : patch.kind;
  const patchSummary = typeof patch.summary === 'string' ? patch.summary : '';
  if (eventId(turn, String(patchKind), patchSummary) === orig.id) {
    return { ok: false, reason: '修订内容与原事件幂等键相同（同幕同类型同简述），请改写简述后再修订' };
  }
  const created = appendEvent(st, {
    kind: patchKind, summary: patchSummary, entities: patch.entities ?? orig.entities,
    importance: patch.importance ?? orig.importance, source: 'ai', turn, revises: orig.id,
  });
  if (!created.ok || !created.event) return { ok: false, reason: created.reason || '修订事件写入失败' };
  const v = voidEvent(st, orig.id, '已修订：由事件 ' + created.event.id + ' 替代' + (reason ? '：' + reason.slice(0, EVENT_VOID_REASON_MAX) : ''), { revisedBy: created.event.id });
  if (!v.ok) return { ok: false, reason: v.reason || '原事件作废失败' };
  return { ok: true, event: orig, revised: created.event, deduped: created.deduped === true };
}
