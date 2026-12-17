// 剧情事件日志 · 数据层（EVENT-02）：append-only 结构化事实流
// 职责边界：本模块只管事件的数据结构与存档兼容；写入口（AI 工具/自动生成）、检索与上下文注入属 EVENT-03+。
// 幂等键算法与账目（protocol/parser.ts ledgerHash）同源：同幕+同类型+同简述 → 同 id，重复上报/回放只落一条。
import type { EventImportance, EventKind, EventLogData, EventStatus, GameEvent, GameState } from '../types';
import type { TujianRegistry } from './tujian';
import { peekCharacterRegistry } from './tujian';
import { readHookSummary } from './hookWorklist';
import { mentionBoundaries, mentionRanges, mentionSentences, normalizeMention } from './entityMention';
import { isCharacterId, type CharacterId } from './characters/ids';
import { resolvePersonByName } from './characters/identity';
import { submitCharacterUpdateLife, type CharacterGate } from './characterRegistration';
import { confirmDeath } from './characters/lifecycle';
import { queueHistoryDraft, queueHistoryLifecycleDraft } from './history/pending';
import { excerptNote, omittedNote, omittedReserve, truncExcerpt } from './mind/omittedNote';
import { sha256 } from './random/sha256';

/**
 * C11 接线：事件上的人物引用。GameEvent 本身在 types.ts（本波禁碰），
 * personIds 暂以扩展类型挂在事件对象上，只记 ID 与引用、不塞人物快照；
 * 下一波须把 personIds 正式写进 types.ts 的 GameEvent。
 * 运行时事件对象经 JSON 存档往返，personIds 随事件一起保存（与 entities 同路）。
 */
export type GameEventWithPersons = GameEvent & {
  personIds?: CharacterId[];
  /** REPORT-249：未列实体/人物的去重键（哈希，不存原名）；合并重报同一未列者不翻倍 */
  entitiesOmittedKeys?: string[];
  personIdsOmittedKeys?: string[];
};

/** 未列去重键：稳定哈希，只判同异不还原原名。 */
function omittedKey(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36) + ':' + s.length;
}

/** 关联实体展示文本（注入/检索/回执共用）：未列数明说，无未列逐字不变。 */
export function eventEntitiesText(e: GameEvent): string {
  const omitted = typeof e.entitiesOmitted === 'number' && e.entitiesOmitted > 0 ? e.entitiesOmitted : 0;
  if (!e.entities?.length && !omitted) return '';
  const shown = e.entities?.length ? e.entities.join('、') : '';
  return '（关联 ' + shown + (omitted ? (shown ? '；' : '') + `另有${omitted}个关联未列，勿当不存在` : '') + '）';
}

/** 读事件上的人物 ID（只认合法 w1:person:<UUID>，其余丢弃不猜）。 */
export function eventPersonIds(event: GameEvent): CharacterId[] {
  const ids = (event as GameEventWithPersons).personIds;
  if (!Array.isArray(ids)) return [];
  return ids.filter((id): id is CharacterId => isCharacterId(id));
}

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

/** REPORT-251：读容量裁剪累计数（坏形状/缺省=0，不猜）。 */
export function trimmedEventCount(st: GameState): number {
  const n = st.eventLog?.trimmedEvents;
  return Number.isSafeInteger(n) && (n as number) > 0 ? (n as number) : 0;
}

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
 * v2 发生键：128 位内容键，区分「同三元组重报」（同键幂等合并）与
 * 「同三元组第二次真实发生」（调用方给 occurrence 区分符 → 异键落新条）。
 * 无区分符时为默认发生键；旧档事件读档回填默认键，与新写入同口径。
 */
export function eventOccurrenceKey(turn: number, kind: string, summary: string, occurrence?: string): string {
  const fields = ['wanshi-event-occurrence-v2', String(turn), kind, summary, occurrence ?? ''];
  const bytes = new TextEncoder().encode(fields.map(f => f.length + ':' + f).join('|'));
  return 'occ:v2:' + Array.from(sha256(bytes).slice(0, 16), b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * 自动事件（危机/境界/转界）的确定性 repeat 区分符：同三元组已有 active 条目时，
 * 本次是第二次真实发生，给 `${scope}:repeat:${已有条数}` 异键落新条，不被合并吞掉；
 * 没有已有条目时返回 undefined 走默认发生键，与工具 ev_record 等其他通道同事实仍合并。
 * 只数 active：已有条目全 void/closed 时走 appendEvent 的 revive 派生，不在此绕过。
 * 确定性：同一基线状态重算同区分符（克隆重试/回放收敛同一键），不掺随机与请求号。
 */
export function repeatOccurrenceDiscriminator(
  st: GameState, turn: number, kind: string, summary: string, scope: string,
): string | undefined {
  const events = st.eventLog?.events;
  if (!Array.isArray(events)) return undefined;
  const n = events.filter(x => x.turn === turn && x.kind === kind && x.summary === summary
    && x.status !== 'void' && x.status !== 'closed').length;
  return n > 0 ? `${scope}:repeat:${n}` : undefined;
}

const OCCURRENCE_KEY_RE = /^occ:v2:[0-9a-f]{32}$/;
/** 事件的发生键：合法存量键原样用，缺失/坏形状按三元组派生默认键（不猜区分符）。 */
export function occurrenceKeyOf(e: { turn: number; kind: string; summary: string; occurrenceKey?: string }): string {
  return e.occurrenceKey && OCCURRENCE_KEY_RE.test(e.occurrenceKey)
    ? e.occurrenceKey
    : eventOccurrenceKey(e.turn, e.kind, e.summary);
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
    // v2 发生键回填：旧档无键按三元组派生默认键，坏键重派生；已有合法键不动。
    // 同三元组多条（v2 前靠 ~ 后缀区分的第二条/复活条）只给第一条默认键，
    // 其余以 legacy:<id> 为区分符派生，身份不合并、各自够得着。
    const seenKeys = new Set<string>();
    for (const e of log.events) {
      let key = occurrenceKeyOf(e);
      if (seenKeys.has(key)) key = eventOccurrenceKey(e.turn, e.kind, e.summary, 'legacy:' + e.id);
      e.occurrenceKey = key;
      seenKeys.add(key);
    }
    // REPORT-251：裁剪计数坏形状整字段删除，不猜数。
    if (log.trimmedEvents !== undefined
      && (!Number.isSafeInteger(log.trimmedEvents) || log.trimmedEvents <= 0)) delete log.trimmedEvents;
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
  let entitiesOmitted = 0;
  let entitiesOmittedKeys: string[] | undefined;
  if (Array.isArray(o.entities)) {
    // EVENT-FIX-02：实体边界在写入边界统一执行（先于持久化）——去空白/去空/去重、单名 ≤30 字、
    // 最多 12 个；超长名整名丢弃而非截断（截断会捏造可能错误匹配的前缀名），异常输入不拒绝整条事件。
    // REPORT-249：超帽/超长不再静默——distinct 未列计数落档，shown+未列=全量。
    // 查询与注入读到的即此规范化数据；旧档存量不做迁移改写（读取兼容优先），再次写入时自然规范化。
    const list: string[] = [];
    const seen = new Set<string>();
    const keys: string[] = [];
    for (const raw of o.entities) {
      const s = String(raw ?? '').trim();
      if (!s || seen.has(s)) continue;
      seen.add(s);
      if (s.length <= EVENT_ENTITY_MAX_CHARS && list.length < EVENT_ENTITY_MAX_COUNT) list.push(s);
      else { entitiesOmitted++; keys.push(omittedKey(s)); }
    }
    if (list.length) entities = list;
    if (keys.length) entitiesOmittedKeys = keys;
  }
  // C11 接线：人物引用只认程序发号的 ID（w1:person:<UUID>），名字不进这里——
  // 名字先经 resolveEventPersons 精确解析，歧义/未知不许蒙一个 ID 写进来。
  // 非法 ID 整条事件不合法（不造半条数据），与 entities 的容错口径不同：身份错不得将就。
  let personIds: CharacterId[] | undefined;
  let personIdsOmitted = 0;
  let personIdsOmittedKeys: string[] | undefined;
  if (o.personIds !== undefined) {
    if (!Array.isArray(o.personIds)) return null;
    const list: CharacterId[] = [];
    const seen = new Set<string>();
    const keys: string[] = [];
    for (const rawId of o.personIds) {
      if (typeof rawId !== 'string' || !isCharacterId(rawId)) return null;
      if (seen.has(rawId)) continue;
      seen.add(rawId);
      if (list.length < EVENT_ENTITY_MAX_COUNT) list.push(rawId);
      else { personIdsOmitted++; keys.push(omittedKey(rawId)); }
    }
    if (list.length) personIds = list;
    if (keys.length) personIdsOmittedKeys = keys;
  }
  // occurrence 区分符：同三元组第二次真实发生由调用方声明（如第二次赴约），
  // 派生异发生键落新条；不给区分符即默认发生，重报幂等合并。
  // 发生键只许程序派生：raw.occurrenceKey 一律忽略，模型伪造不了身份；
  // 区分符全长入哈希，不静默截断撞键。
  const occurrence = typeof o.occurrence === 'string' && o.occurrence.trim()
    ? o.occurrence.trim() : undefined;
  const occurrenceKey = eventOccurrenceKey(turn, kind, summary, occurrence);
  const isDefaultOccurrence = occurrenceKey === eventOccurrenceKey(turn, kind, summary);
  return {
    id: isDefaultOccurrence
      ? eventId(turn, kind, summary)
      : eventId(turn, kind, summary) + '~' + occurrenceKey.slice('occ:v2:'.length, 'occ:v2:'.length + 10),
    occurrenceKey,
    turn, at, kind, summary,
    ...(entities ? { entities } : {}),
    ...(entitiesOmitted ? { entitiesOmitted, entitiesOmittedKeys } : {}),
    ...(personIds ? { personIds } : {}),
    ...(personIdsOmitted ? { personIdsOmitted, personIdsOmittedKeys } : {}),
    importance, status,
    source,
    ...(activeRequest ? { reqId: activeRequest } : {}),
    ...(typeof o.revises === 'string' && o.revises.trim() ? { revises: o.revises.trim() } : {}),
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
  // C11 接线：旧档/导入里 personIds 不是合法 ID 数组时整字段删除，不猜、不留脏引用。
  const withPersons = e as GameEventWithPersons;
  if (withPersons.personIds !== undefined
    && (!Array.isArray(withPersons.personIds) || withPersons.personIds.some(id => !isCharacterId(id)))) {
    delete withPersons.personIds;
  }
  // REPORT-249：未列计数/去重键坏形状整字段删除，不猜数。
  for (const k of ['entitiesOmitted', 'personIdsOmitted'] as const) {
    if (e[k] !== undefined && (!Number.isInteger(e[k]) || (e[k] as number) <= 0)) delete e[k];
  }
  for (const k of ['entitiesOmittedKeys', 'personIdsOmittedKeys'] as const) {
    if (withPersons[k] !== undefined
      && (!Array.isArray(withPersons[k]) || withPersons[k]!.some(x => typeof x !== 'string'))) {
      delete withPersons[k];
    }
  }
  if (e.status === 'void' && !e.voidReason) e.voidReason = '（旧档作废，原因未记录）';
  return e;
}

/**
 * C11 接线：把一组名字精确解析成人物 ID。唯一命中才给 ID；歧义与未知
 * 分别列出，不猜、不合并。调用方须先处理歧义/未知，再把 personIds 写进事件。
 */
export function resolveEventPersons(st: GameState, names: string[]): { personIds: CharacterId[]; ambiguous: string[]; unknown: string[] } {
  const registry = peekCharacterRegistry(st.tujian);
  const personIds: CharacterId[] = [];
  const ambiguous: string[] = [];
  const unknown: string[] = [];
  for (const name of names) {
    const raw = (name ?? '').trim();
    if (!raw) continue;
    if (!registry) { unknown.push(raw); continue; }
    const resolution = resolvePersonByName(registry, raw);
    if (resolution.status === 'resolved') {
      const id = resolution.id as CharacterId;
      if (!personIds.includes(id)) personIds.push(id);
    } else if (resolution.status === 'archived' && resolution.candidateIds?.length === 1) {
      // 已确认死亡的人物仍是合法的事件指涉对象（死讯本身就是事件）。
      const id = resolution.candidateIds[0] as CharacterId;
      if (!personIds.includes(id)) personIds.push(id);
    } else if (resolution.status === 'ambiguous') {
      ambiguous.push(raw);
    } else {
      unknown.push(raw);
    }
  }
  return { personIds, ambiguous, unknown };
}

/**
 * C11 接线：以已提交的死亡事件确认人物死亡。事件须已在日志里（权威来源），
 * 否则拒绝——传闻、未提交的事件不能改写生命状态。
 * W-CHAR-GATE：生死经门——先由 lifecycle.ts 的 confirmDeath 纯函数算好整份 LifeState，
 * 再提 character.updateLife 批；门落册后才把新生命状态镜像进身份册，门拒则内存一字不动；
 * 复生没有口子（见 characters/lifecycle.ts revive，永远拒绝；门内再核一道）。
 */
export async function confirmPersonDeath(st: GameState, personId: CharacterId, eventId: string, gate: CharacterGate): Promise<{ ok: boolean; reason?: string }> {
  if (!isCharacterId(personId)) return { ok: false, reason: '人物 ID 格式非法' };
  const reg = st.tujian;
  if (!reg) return { ok: false, reason: '图鉴未建立，人物身份册不存在' };
  const registry = peekCharacterRegistry(reg);
  const person = registry?.people[personId];
  if (!person) return { ok: false, reason: '人物未在册：' + personId };
  if (!(st.eventLog?.events ?? []).some(e => e.id === eventId)) {
    return { ok: false, reason: '死亡事件未在日志中提交，不能确认死亡：' + eventId };
  }
  const transition = confirmDeath(person.life,
    { eventId, source: { kind: 'committed-event', ref: eventId } },
    { batchId: `event:${eventId}`, revision: registry.revision });
  if (transition.result.status === 'rejected') {
    return { ok: false, reason: transition.result.details };
  }
  const submitted = await submitCharacterUpdateLife(registry, personId, transition.state, gate, 'confirmPersonDeath');
  if (!submitted.ok) return { ok: false, reason: submitted.reason ?? '人物生死提交被门拒绝' };
  reg.characters = submitted.registry;
  return { ok: true };
}

/** 追加事件（幂等）：同 id 已存在时为无副作用成功（deduped），回放/重复上报安全；
    同幂等键再次写入只合并补充实体（不重复落条，也不丢后来补报的关联实体）；
    超出 MAX_EVENTS 时原地裁剪。不合法返回 ok:false 及原因，不产生半条数据。 */
export function appendEvent(st: GameState, raw: unknown): { ok: boolean; event?: GameEvent; deduped?: boolean; reason?: string } {
  const log = ensureEventLog(st);
  const e = normalizeEvent(raw);
  if (!e) return { ok: false, reason: '事件缺少 kind/summary/turn/source 或字段非法，未记录' };
  // C11 接线：在册检查——事件上的人物 ID 必须已在身份册里，未在册的 ID 不许落条（不造半条数据）。
  const personIds = eventPersonIds(e);
  if (personIds.length) {
    const registry = peekCharacterRegistry(st.tujian);
    const unknownIds = personIds.filter(id => !registry?.people[id]);
    if (unknownIds.length) return { ok: false, reason: '事件引用了未在册的人物 ID：' + unknownIds.join('、') + '，未记录' };
  }
  // v2 发生键是幂等身份：同键同三元组才合并；异键（第二次发生/哈希碰撞）
  // 落新条。命中已 void/closed 的同键条目也不吞——作废后重报是新发生，
  // 派生 revive 发生键确定性落新条，再重报与复活条同键幂等，不翻倍。
  const sameKey = log.events.filter(x => occurrenceKeyOf(x) === e.occurrenceKey
    && x.turn === e.turn && x.kind === e.kind && x.summary === e.summary);
  // 优先 active 同键条合并；全是 void/closed 才走复活派生。
  let ex: GameEvent | undefined = sameKey.find(x => x.status !== 'void' && x.status !== 'closed') ?? sameKey[0];
  if (ex && (ex.status === 'void' || ex.status === 'closed')) {
    // 复活键带代次：同三元组已有 void/closed 条数定代，每代异键、回放确定。
    const generation = log.events.filter(x => x.turn === e.turn && x.kind === e.kind
      && x.summary === e.summary && (x.status === 'void' || x.status === 'closed')).length;
    const revivedKey = eventOccurrenceKey(e.turn, e.kind, e.summary, `revive:${ex.id}:${generation}`);
    const revived = log.events.find(x => occurrenceKeyOf(x) === revivedKey
      && x.status !== 'void' && x.status !== 'closed');
    if (revived) {
      ex = revived;
    } else {
      e.occurrenceKey = revivedKey;
      e.id = eventId(e.turn, e.kind, e.summary) + '~' + revivedKey.slice('occ:v2:'.length, 'occ:v2:'.length + 10);
      ex = undefined;
    }
  }
  if (!ex && log.events.some(x => x.id === e.id)) {
    // 32 位 id 碰撞（异三元组或异发生同 id）：id 加完整发生键后缀区分，键本身不变。
    e.id = e.id + '~' + e.occurrenceKey!.slice('occ:v2:'.length);
  }
  if (ex) {
    // importance 取 max：危机自动记的 3 不被先到的 1 压住。
    if (e.importance > ex.importance) ex.importance = e.importance;
    // EVENT-FIX-02 + REPORT-249：合并受 12 上限（既有优先），超帽 distinct
    // 计入未列并记去重键，重报同一未列者不翻倍；shown+未列=全量。
    const mergeCapped = (
      shown: string[], omitted: number, keys: string[],
      candShown: string[], candKeys: string[],
    ): { shown: string[]; omitted: number; keys: string[] } => {
      const out = [...shown];
      const keySet = new Set(keys);
      let n = omitted;
      const addOmitted = (key: string) => {
        if (keySet.has(key)) return;
        keySet.add(key); n++;
      };
      for (const name of candShown) {
        if (out.includes(name) || keySet.has(omittedKey(name))) continue;
        if (out.length < EVENT_ENTITY_MAX_COUNT) out.push(name);
        else addOmitted(omittedKey(name));
      }
      const shownKeys = new Set(out.map(omittedKey));
      for (const key of candKeys) if (!shownKeys.has(key)) addOmitted(key);
      return { shown: out, omitted: n, keys: [...keySet] };
    };
    const exP = ex as GameEventWithPersons;
    const eP = e as GameEventWithPersons;
    if (e.entities?.length || e.entitiesOmitted) {
      const m = mergeCapped(ex.entities || [], ex.entitiesOmitted || 0,
        exP.entitiesOmittedKeys || [], e.entities || [], eP.entitiesOmittedKeys || []);
      if (m.shown.length) ex.entities = m.shown;
      if (m.omitted) { ex.entitiesOmitted = m.omitted; exP.entitiesOmittedKeys = m.keys; }
    }
    // C11 接线：幂等重报时合并补充人物 ID（只记引用，不改事件正文）。
    if (personIds.length || e.personIdsOmitted) {
      const m = mergeCapped(eventPersonIds(ex), ex.personIdsOmitted || 0,
        exP.personIdsOmittedKeys || [], personIds, eP.personIdsOmittedKeys || []);
      if (m.shown.length) exP.personIds = m.shown as CharacterId[];
      if (m.omitted) { ex.personIdsOmitted = m.omitted; exP.personIdsOmittedKeys = m.keys; }
    }
    return { ok: true, event: ex, deduped: true };
  }
  log.events.push(e);
  const beforeTrim = log.events.length;
  log.events = trimEvents(log.events, MAX_EVENTS);
  // REPORT-251：容量裁剪计数落档，shown+裁剪=曾入册全量，不静默丢。
  const trimmedNow = beforeTrim - log.events.length;
  if (trimmedNow > 0) log.trimmedEvents = (log.trimmedEvents || 0) + trimmedNow;
  // C10 接线：双写——旧 eventLog 落笔后，同步攒一条 NarrativeEvent 草案进本轮待办
  // （parser [境] / timeline / crisis / toolRegistry 五处写入点都走这里，单点拦截即全覆盖）。
  // 草案只在回合保存时经 flush 落盘；攒草案失败绝不拦旧写入（旧路仍是权威落笔），
  // 幂等重报（deduped）不攒第二条。
  try {
    const rawRecord = raw as Record<string, unknown>;
    queueHistoryDraft(st, {
      legacyId: e.id,
      kind: e.kind,
      summary: e.summary,
      source: e.source,
      entities: e.entities,
      personIds: eventPersonIds(e),
      ...((e.entitiesOmitted || e.personIdsOmitted)
        ? { participantsOmitted: (e.entitiesOmitted || 0) + (e.personIdsOmitted || 0) } : {}),
      turn: e.turn,
      at: e.at,
      ...(typeof rawRecord.revises === 'string' && rawRecord.revises.trim()
        ? { revisesLegacyId: rawRecord.revises.trim() } : {}),
    });
  } catch { /* 双写待办失败不拦旧写入；草案缺失由 flush 结果可见 */ }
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
  const summary = truncExcerpt(fact, limit); // REPORT-222：报未列字数
  return '消息下标 ' + e.turn + ' [' + (EV_KIND_LABELS[e.kind] || e.kind) + '] ' + summary
    + eventEntitiesText(e)
    + (e.importance === 3 ? '〔长期〕' : '')
    + (update ? `〔${update.action}${update.ref ? ' ' + update.ref : ''}〕` : '')
    + (e.status === 'closed' ? '〔已了结〕' : '')
    + (e.revises ? '（修订自 ' + e.revises + '）' : '')
    + (e.interrupted ? '〔生成中断，须核对〕' : '');
}

export function renderEventCard(event: GameEvent): string {
  const { fact } = readHookSummary(event.summary);
  const sentence = fact.split(/(?<=[。！？!?])|[\r\n]/u, 1)[0].replace(/\s+/g, ' ').replace(/｜/gu, ' ').trim();
  const preview = truncExcerpt(sentence, 100); // REPORT-222：报未列字数
  const label = EV_KIND_LABELS[event.kind] || event.kind;
  const status = (event.importance === 3 ? '〔长期〕' : '')
    + (event.status === 'closed' ? '〔已了结〕' : '')
    + (event.interrupted ? '〔生成中断，须核对〕' : '');
  return `${event.id}｜消息下标 ${event.turn} [${label}] ${preview}${status}｜ev_query(${JSON.stringify({ event_id: event.id })})`;
}

/* —— 第 37 模块 Q1：增量事件索引 ——
 * 契约（生产路径实测）：
 * - 事件 append-only：写入只走 appendEvent（push），不物理删除；trimEvents 超 500 条裁剪
 *   时换整个数组（新数组 → 索引自动失效重建）。close/void/correct/markInterrupted 原地改
 *   状态/中断标记；crisis.ts 裁决时原地改 entities 并可能过滤掉重复事件（换数组）；
 *   appendEvent 幂等重报时原地合并 entities。以上中途改写全部由指纹核对抓住。
 * - 索引以 events 数组为键（WeakMap）；每次使用前逐条核对指纹（对象引用 + status +
 *   entities 引用与长度 + summary 引用 + turn + importance + interrupted + kind +
 *   source + extracts）：中途改写 → 全量重建（全量扫描即后备）；尾部新增 → 只索引新事件。
 * - currentWorld 在有时间线边界时每次返回新过滤数组：那一路每次重建索引（与今天同成本，
 *   不回归）；无边界时（常见）复用同一数组，索引命中。
 * - storyFact（readHookSummary 解析）按事件对象另存 WeakMap：数组重建时复用，只算
 *   新事件的解析；fact 只依赖 summary（字符串不可变，引用即版本）。
 */

/** 单条事件的派生解析（只依赖 summary）：fact 与 summary 引用一起存，引用不变即有效。 */
interface EventDerived { fact: string; summary: string; }
const eventDerivedCache = new WeakMap<GameEvent, EventDerived>();

/** 事件简述的事实句（readHookSummary 解析结果，按事件对象缓存；与 factCheck 的 storyFact 同义）。 */
export function cachedEventFact(e: GameEvent): string {
  const cached = eventDerivedCache.get(e);
  if (cached && cached.summary === e.summary) return cached.fact;
  const fact = readHookSummary(e.summary).fact;
  eventDerivedCache.set(e, { fact, summary: e.summary });
  return fact;
}

type EventFingerprint = [
  event: GameEvent,
  status: string | undefined,
  entities: readonly string[] | undefined,
  entitiesLen: number,
  summary: string,
  turn: number,
  importance: number,
  interrupted: boolean | undefined,
  kind: string,
  source: string,
  extracts: number | undefined,
];

export interface EventIndex {
  /** 索引基于的 events 数组（WeakMap 键即它）。 */
  events: GameEvent[];
  /** 每条事件的指纹（与 events 等长，按下标对齐）。 */
  fingerprints: EventFingerprint[];
  /** 已确认索引到的条数。 */
  indexed: number;
  /** 版本：每次扩展或重建 +1；factCheck 的事实分组缓存以此失效。 */
  version: number;
  /** 非 void 事件（数组顺序，即追加顺序）。 */
  nonVoid: GameEvent[];
  /** 非 void 事件倒序（sceneEventEvidence 的候选顺序）。 */
  nonVoidReversed: GameEvent[];
  /** 非 void 事件按实体分组（数组顺序；含 closed，调用方再按状态过滤）。 */
  byEntity: Map<string, GameEvent[]>;
}

const eventIndices = new WeakMap<GameEvent[], EventIndex>();

function eventFingerprint(e: GameEvent): EventFingerprint {
  return [e, e.status, e.entities, e.entities ? e.entities.length : 0, e.summary, e.turn,
    e.importance, e.interrupted, e.kind, e.source, e.extracts];
}

function fingerprintMatches(a: EventFingerprint, e: GameEvent): boolean {
  return a[0] === e && a[1] === e.status && a[2] === e.entities
    && a[3] === (e.entities ? e.entities.length : 0) && a[4] === e.summary && a[5] === e.turn
    && a[6] === e.importance && a[7] === e.interrupted && a[8] === e.kind && a[9] === e.source
    && a[10] === e.extracts;
}

function extendEventIndex(index: EventIndex, events: GameEvent[]): void {
  for (let i = index.indexed; i < events.length; i++) {
    const e = events[i]!;
    index.fingerprints.push(eventFingerprint(e));
    if ((e.status || 'active') === 'void') continue;
    index.nonVoid.push(e);
    for (const name of e.entities || []) {
      const list = index.byEntity.get(name);
      if (list) list.push(e);
      else index.byEntity.set(name, [e]);
    }
  }
  index.indexed = events.length;
  index.nonVoidReversed = index.nonVoid.slice().reverse();
}

function buildEventIndex(events: GameEvent[]): EventIndex {
  const index: EventIndex = {
    events, fingerprints: [], indexed: 0, version: 1,
    nonVoid: [], nonVoidReversed: [], byEntity: new Map(),
  };
  extendEventIndex(index, events);
  return index;
}

/** 取事件索引（增量）：核对指纹（中途改写即全量重建），尾部新增只索引新事件。 */
export function getEventIndex(events: GameEvent[]): EventIndex {
  let index = eventIndices.get(events);
  if (!index) {
    index = buildEventIndex(events);
    eventIndices.set(events, index);
    return index;
  }
  if (events.length < index.indexed) {
    const fresh = buildEventIndex(events);
    eventIndices.set(events, fresh);
    return fresh;
  }
  for (let i = 0; i < index.indexed; i++) {
    if (!fingerprintMatches(index.fingerprints[i]!, events[i]!)) {
      const fresh = buildEventIndex(events);
      eventIndices.set(events, fresh);
      return fresh;
    }
  }
  if (events.length > index.indexed) {
    extendEventIndex(index, events);
    index.version++;
  }
  return index;
}

/** 事件索引全量版（验证基准）：不用缓存，从头重建一份等价索引。 */
export function getEventIndexFullScan(events: GameEvent[]): EventIndex {
  return buildEventIndex(events);
}

function sceneEventEvidenceFromCandidates(st: GameState, focus: string, candidates: GameEvent[], render: (event: GameEvent) => string) {
  const registry = st.tujian;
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
  // REPORT-210：三路帽截断明说——合格全量先算，omitted 只数
  // 未在任一路展示的合格事件（已在别路出现的不重复报未列）。
  const relatedAll = candidates.filter(event => !event.interrupted && event.turn < st.messages.length
    && (focus.includes(event.id) || event.entities?.some(matches)));
  const related = relatedAll.slice(0, EVENT_INJECT_RELATED);
  const seen = new Set(related.map(event => event.id));
  const recentAll = candidates.filter(event => event.status !== 'closed');
  const recent = recentAll.filter(event => !seen.has(event.id)).slice(0, EVENT_INJECT_RECENT);
  recent.forEach(event => seen.add(event.id));
  const archiveAll = candidates.filter(event => isPromoted(event) || event.status === 'closed');
  const archive = archiveAll.filter(event => !seen.has(event.id)).slice(0, EVENT_INJECT_MAX_IMPORTANT);
  archive.forEach(event => seen.add(event.id));
  const omittedOf = (all: GameEvent[]) => all.filter(event => !seen.has(event.id)).length;
  // 171 去重：返回已选事件的 ID 并集，供剧情事件区（memoryEvents）排除已在当场/近期/远期出现的同一事件；
  // 三路内部已用 seen 去重，ids 无重复。只给 ID 不给事件对象，调用方不改渲染口径。
  // REPORT-266：三路合格并集全量（去重），供只取首条的
  // 保底面算精确未列数；各路 omitted 有重叠不可相加。
  const qualified = new Set([...relatedAll, ...recentAll, ...archiveAll].map(event => event.id)).size;
  return { related: related.map(render), recent: recent.map(render), archive: archive.map(render), qualified,
    omitted: { related: omittedOf(relatedAll), recent: omittedOf(recentAll), archive: omittedOf(archiveAll) },
    ids: [...related.map(event => event.id), ...recent.map(event => event.id), ...archive.map(event => event.id)] };
}

/** 当场事件证据（增量版：第 37 模块 Q1——候选集取自事件索引，不再每轮重滤重排）。 */
export function sceneEventEvidence(st: GameState, focus: string, render = renderEventCard) {
  return sceneEventEvidenceFromCandidates(st, focus, getEventIndex(st.eventLog?.events ?? []).nonVoidReversed, render);
}

/** 当场事件证据（全量版，验证基准）：候选集每次重滤重排，不读索引。 */
export function sceneEventEvidenceFullScan(st: GameState, focus: string, render = renderEventCard) {
  const candidates = (st.eventLog?.events ?? []).filter(event => event.status !== 'void').slice().reverse();
  return sceneEventEvidenceFromCandidates(st, focus, candidates, render);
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
function buildEventContextFromUsable(st: GameState, usable: GameEvent[]): string {
  const header = '# 剧情事件（已发生的事实，按消息顺序；〔长期〕＝长期有效事件）';
  // REPORT-272：与 factCheck 版同口径（210/251）——三档帽、
  // 预算丢弃、容量裁剪都进未列尾行，只报数不报内容。
  const trimmed = trimmedEventCount(st);
  if (!usable.length) return trimmed > 0 ? header + '\n' + omittedNote(trimmed) : '';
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
  if (!list.length) {
    const omitted = usable.length + trimmed;
    return omitted > 0 ? header + '\n' + omittedNote(omitted) : '';
  }
  const lines = list.map(event => renderEventLine(event));
  const impIdx = new Set<number>();
  const otherIdx: number[] = [];
  list.forEach((e, i) => (isPromoted(e) ? impIdx.add(i) : otherIdx.push(i)));
  const sizeOf = (idxs: Iterable<number>) => header.length + [...idxs].reduce((n, i) => n + lines[i].length + 1, 0);
  // 必有未列时先预留尾行空间再装配非重要条目（重要保底口径不变）；
  // 全装得下不预留、逐字不变。
  const willOmit = trimmed > 0 || usable.length > list.length
    || sizeOf(list.map((_, i) => i)) > EVENT_INJECT_MAX_CHARS;
  const reserve = willOmit ? omittedReserve(usable.length + trimmed) : 0;
  const include = new Set<number>(impIdx);
  for (let k = otherIdx.length - 1; k >= 0; k--) { // 从最新往旧补非重要条目，超出预算即止
    const i = otherIdx[k];
    if (sizeOf([...include, i]) + reserve > EVENT_INJECT_MAX_CHARS) break;
    include.add(i);
  }
  const omitted = usable.length - include.size + trimmed;
  if (!include.size) return omitted > 0 ? header + '\n' + omittedNote(omitted) : '';
  return header + '\n' + [...include].sort((a, b) => a - b).map(i => lines[i]).join('\n')
    + (omitted > 0 ? '\n' + omittedNote(omitted) : '');
}

/** 事件上下文区（增量版：第 37 模块 Q1——可用事件取自事件索引，不再每轮重滤）。 */
export function buildEventContext(st: GameState): string {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  return buildEventContextFromUsable(st, getEventIndex(events).nonVoid);
}

/** 事件上下文区（全量版，验证基准）：可用事件每次重滤，不读索引。 */
export function buildEventContextFullScan(st: GameState): string {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  return buildEventContextFromUsable(st, events.filter(e => e.status !== 'void'));
}

/* —— 事件生命周期（MEMORY-02）：从记忆系统线移植；关闭/作废/修订，append-only 不物理删除 —— */

export const EVENT_CLOSE_NOTE_MAX = 120;
export const EVENT_VOID_REASON_MAX = 200;
/** REPORT-248：备注/原因超帽帽内预留尾行明说未列字数，
 * shown+未列=全量，总长不超帽；装得下逐字不变。 */
export function cappedEventNote(text: string, cap: number): string {
  if (text.length <= cap) return text;
  let shown = cap;
  for (;;) {
    const note = excerptNote(text.length - shown);
    if (shown + note.length <= cap) return text.slice(0, shown) + note;
    shown = cap - note.length;
  }
}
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
  if (n) e.closeNote = cappedEventNote(n, EVENT_CLOSE_NOTE_MAX);
  // W-HIST-FLUSH：close 镜像——旧日志了结的同时攒一条 history.close 草案，
  // 与修订同批经提交门落盘；作废终态第一次在叙事层留下记录。
  // 已了结的重复调用（deduped）不攒第二条；攒草案失败绝不拦旧写入。
  try {
    queueHistoryLifecycleDraft(st, {
      legacyId: e.id, revisesLegacyId: e.id, kind: e.kind, summary: e.summary, source: e.source,
      entities: e.entities, personIds: eventPersonIds(e),
      ...((e.entitiesOmitted || e.personIdsOmitted)
        ? { participantsOmitted: (e.entitiesOmitted || 0) + (e.personIdsOmitted || 0) } : {}),
      turn: st.messages.length, at: Date.now(),
      status: 'closed', lifecycleOperator: 'host', lifecycleReason: e.closeNote ?? n,
    });
  } catch { /* 双写待办失败不拦旧写入；草案缺失由 flush 结果可见 */ }
  return { ok: true, event: e };
}

export function voidEvent(st: GameState, id: string, reason: string, opts?: { revisedBy?: string }): LifecycleResult {
  const log = ensureEventLog(st);
  const e = log.events.find(x => x.id === id);
  if (!e) return { ok: false, reason: '事件不存在：' + id };
  const r = typeof reason === 'string' ? reason.trim() : '';
  if (!r) return { ok: false, reason: '作废必须给出原因（保留追溯），未操作' };
  if (e.status === 'void') return { ok: true, event: e, deduped: true };
  e.status = 'void'; e.voidAt = Date.now(); e.voidReason = cappedEventNote(r, EVENT_VOID_REASON_MAX);
  if (opts?.revisedBy) e.revisedBy = opts.revisedBy;
  // W-HIST-FLUSH：void 镜像——与 close 同口径，攒一条 history.void 草案。
  try {
    queueHistoryLifecycleDraft(st, {
      legacyId: e.id, revisesLegacyId: e.id, kind: e.kind, summary: e.summary, source: e.source,
      entities: e.entities, personIds: eventPersonIds(e),
      ...((e.entitiesOmitted || e.personIdsOmitted)
        ? { participantsOmitted: (e.entitiesOmitted || 0) + (e.personIdsOmitted || 0) } : {}),
      turn: st.messages.length, at: Date.now(),
      status: 'void', lifecycleOperator: 'host', lifecycleReason: e.voidReason ?? r,
    });
  } catch { /* 双写待办失败不拦旧写入；草案缺失由 flush 结果可见 */ }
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
  // 修订撞上同幕另一条已有事件（deduped 且不是新落条）：拒绝作废原事件，
  // 不把修订链指向无关事件。
  if (created.deduped) return { ok: false, reason: '修订内容与同幕已有事件相同，请改写简述后再修订' };
  const v = voidEvent(st, orig.id, '已修订：由事件 ' + created.event.id + ' 替代' + (reason ? '：' + reason : ''), { revisedBy: created.event.id });
  if (!v.ok) return { ok: false, reason: v.reason || '原事件作废失败' };
  return { ok: true, event: orig, revised: created.event, deduped: false };
}
