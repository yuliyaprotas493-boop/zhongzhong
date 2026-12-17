// MIND-01 形状校验与隔离迁移（隔离副本首批）。
// 语义移植自实验室 migrateMindSceneV45 的迁移/校验部分（白名单查值、
// 不可见字符按 Unicode 类别判定、NFKC 判重、条数/长度帽、turn 上界、
// 坏条目逐条隔离、容器多余字段隔离、raw 截断留预览），不搬 grep 守卫
// 常量折叠等实验室仪器（那是 lint 工具，不是生产运行时）。
// 与实验室的两处有意差异（生产口径，见 REPORT-063）：
// 1. 未知 bundle/scene version：实验室标记只读仍解析；生产隔离不读
//    （防新档被旧程序读坏），整字段进 quarantine，游戏可继续。
// 2. raw 截断不带 sha256（浏览器无 node:crypto），只留字节数+预览；
//    完整原值在隔离报告的 raw 里（未超长时逐字保留）。
// 输入口径：只校验 mind/scene 两字段，其余字段一字不碰——旧档无此
// 两字段时零迁移、零新增键、行为逐字不变（硬门）。
import {
  MIND_ADJUDICATION_CAP,
  MIND_ADJUDICATION_TTL,
  MIND_AUDIT_CAP,
  MIND_HELD_CAP,
  MIND_ASSET_CAP,
  MIND_DESIRE_CAP,
  MIND_DESIRE_PREMISE_CAP,
  MIND_PROMISE_CAP,
  MIND_PROMISE_EVIDENCE_CAP,
  MIND_PROMISE_NOTICE_CAP,
  MIND_RETIRE_HISTORY_CAP,
  SUPPORTED_MIND_VERSION,
  SUPPORTED_SCENE_VERSION,
  type MindAdjudicationData,
  type MindAssetEntry,
  type MindBelief,
  type MindBundleData,
  type MindColdDegradeRecord,
  type MindColdManifest,
  type MindDesireEntry,
  type MindDesireIntentEcho,
  type MindFact,
  type MindHeldEntry,
  type MindOpenItemsRetireData,
  type MindPromiseEntry,
  type MindPromiseNotice,
  type MindRetireRound,
  type SceneSnapshot,
} from './types';
import { validateColdManifest } from './coldHotWire';
import {
  isValidWorldTimeState, type WorldTimeState,
} from './timeWire';

export const TURN_MAX = 1_000_000;
export const TEXT_CAP = 4000;
export const ITEMS_CAP = 5000;
export const ID_CAP = 128;
export const NAME_CAP = 128;
export const SCENE_NAME_CAP = 64;
export const SCENE_LIST_CAP = 200;

/** 与生产 QuarantinedRecord 同形（kind/position/reason/raw），本模块不
 * 反向依赖 types.ts，避免循环；storage 侧直接并入既有 quarantine。 */
export interface MindQuarantineEntry {
  kind: string;
  position: string[];
  reason: string;
  raw: unknown;
}

export interface MindSceneMigration {
  /** 校验后保留的 mind；undefined = 原档无此字段或已整字段隔离。 */
  mind?: MindBundleData;
  scene?: SceneSnapshot;
  quarantined: MindQuarantineEntry[];
  /** 非隔离的改义标记（NFKC 归一/去重/重叠过滤），不静默改义。 */
  flags: string[];
  /** 原档是否带 mind/scene 键（区分无字段零迁移与隔离后删除）。 */
  hadMind: boolean;
  hadScene: boolean;
}

// 不可见：Unicode Default_Ignorable + 控制/格式类 + 各式空格，
// 与实验室同口径；text 允许多行与 emoji 变体选择符，名字允许 ZWNJ/ZWJ。
const INVISIBLE =
  /[\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\p{Co}\ufffc\ufffd\u2800\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\u115f\u1160\u3164\uffa0]/u;
const invisibleInText = (s: string) =>
  INVISIBLE.test(s.replace(/[\n\t\ufe0e\ufe0f]/g, ''));
const invisibleInName = (s: string) => INVISIBLE.test(s.replace(/[\u200c\u200d]/g, ''));

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);
const nfkc = (s: string) => s.trim().normalize('NFKC');

/** 非 JSON 值（函数/undefined/循环/类实例等）显式检出，不靠 JSON.stringify
 * 静默丢弃。生产输入多为 JSON 解析结果，此门防内存态夹带。 */
function nonJsonMark(v: unknown, seen = new Set<object>(), depth = 0): string | null {
  if (depth > 100) return 'depth';
  if (v === undefined) return 'undefined';
  const t = typeof v;
  if (t === 'function' || t === 'symbol' || t === 'bigint') return t;
  if (t === 'number' && !Number.isFinite(v as number)) return 'nonfinite';
  if (!v || t !== 'object') return null;
  if (seen.has(v as object)) return 'cycle';
  const proto = Object.getPrototypeOf(v);
  if (!Array.isArray(v) && proto !== Object.prototype && proto !== null)
    return 'class-instance';
  seen.add(v as object);
  const vals = Array.isArray(v) ? v : Object.values(v as Record<string, unknown>);
  for (const x of vals) {
    const m = nonJsonMark(x, seen, depth + 1);
    if (m) { seen.delete(v as object); return m; }
  }
  seen.delete(v as object);
  return null;
}

function truncateRaw(raw: unknown): unknown {
  try {
    const s = JSON.stringify(raw) ?? '';
    if (s.length > 2000)
      return {
        truncated: true,
        bytes: new TextEncoder().encode(s).length,
        preview: s.slice(0, 500),
      };
    return raw;
  } catch {
    return '[unserializable]';
  }
}

const FACT_KEYS = new Set(['id', 'text', 'turn', 'source']);
const BELIEF_KEYS = new Set(['id', 'text', 'conf', 'turn', 'holder']);

function cleanItems(
  items: unknown[],
  kind: 'facts' | 'beliefs',
  quarantine: (kind: string, position: string[], reason: string, raw: unknown) => void,
  flags: string[],
  sharedIds: Set<string>,
  mindTurn: number,
): (MindFact | MindBelief)[] {
  const kept: (MindFact | MindBelief)[] = [];
  const seenExact = new Set<string>();
  if (items.length > ITEMS_CAP)
    quarantine(`mind.ledger.${kind}`, ['mind', 'ledger', kind],
      `条数超帽${items.length}>${ITEMS_CAP}，超帽部分隔离`, items.length);
  const allowed = kind === 'facts' ? FACT_KEYS : BELIEF_KEYS;
  const labelKey = kind === 'facts' ? 'source' : 'holder';
  for (let i = 0; i < Math.min(items.length, ITEMS_CAP); i++) {
    const it = items[i];
    let bad: string | null = null;
    const text = isObj(it) ? it.text : typeof it === 'string' ? it : undefined;
    if (typeof text !== 'string' || !text.trim()) bad = `${kind}无非空text`;
    else if (text.length > TEXT_CAP) bad = `text超长${text.length}>${TEXT_CAP}`;
    else if (invisibleInText(text)) bad = 'text含控制/不可见字符';
    if (!bad && kind === 'beliefs') {
      const conf = isObj(it) ? it.conf : undefined;
      if (!(typeof conf === 'number' && Number.isFinite(conf) && conf >= 0 && conf <= 1))
        bad = 'conf必填且界内';
    }
    if (!bad && isObj(it)) {
      const extra = Object.keys(it).filter((k) => !allowed.has(k));
      if (extra.length) bad = `非白名单字段:${extra.join(',')}`;
    }
    if (!bad && isObj(it) && it.turn !== undefined) {
      if (!Number.isInteger(it.turn) || (it.turn as number) < 0 || (it.turn as number) > TURN_MAX)
        bad = 'turn须界内整数';
      else if ((it.turn as number) > mindTurn) bad = `turn在未来${it.turn}>mind.turn${mindTurn}`;
    }
    if (!bad && isObj(it) && it[labelKey] !== undefined) {
      const v = it[labelKey];
      if (typeof v !== 'string' || !v.trim() || v !== v.trim()) bad = `${labelKey}须非空字符串`;
      else if (v.length > NAME_CAP) bad = `${labelKey}超长${v.length}>${NAME_CAP}`;
      else if (invisibleInName(v)) bad = `${labelKey}含不可见字符`;
    }
    const id = isObj(it) ? it.id : undefined;
    if (!bad && id !== undefined) {
      if (typeof id !== 'string' || !id.trim()) bad = 'id须非空字符串';
      else if (id.length > ID_CAP) bad = `id超长${id.length}>${ID_CAP}`;
      else if (INVISIBLE.test(id)) bad = 'id含不可见字符';
      else {
        const nid = nfkc(id);
        if (sharedIds.has(nid)) bad = 'id跨kind/NFKC重复';
        else sharedIds.add(nid);
      }
    }
    if (!bad) {
      const exact = JSON.stringify(it);
      if (seenExact.has(exact)) bad = `duplicate-${kind}-item`;
      else seenExact.add(exact);
    }
    if (bad) quarantine(`mind.ledger.${kind}`, ['mind', 'ledger', kind, String(i)], bad, it);
    else if (isObj(it) && typeof it.id === 'string' && nfkc(it.id) !== it.id) {
      flags.push('id-nfkc-normalized');
      kept.push({ ...(it as object), id: nfkc(it.id) } as MindFact | MindBelief);
    } else if (typeof it === 'string') kept.push({ text: it } as MindFact);
    else kept.push(it as MindFact | MindBelief);
  }
  return kept;
}

function stripExtra(
  obj: Record<string, unknown>,
  allowed: Set<string>,
  kind: string,
  position: string[],
  quarantine: (kind: string, position: string[], reason: string, raw: unknown) => void,
  flags: string[],
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(obj)) {
    if (allowed.has(k)) out[k] = obj[k];
    else {
      quarantine(kind, [...position, k], '容器多余字段隔离', obj[k]);
      flags.push(`${kind}-extra-stripped:${k}`);
    }
  }
  return out;
}

// ---- held/adjudication 校验（REPORT-065）：白名单+逐条隔离，
// 坏条目只隔离该条，坏容器只隔离该字段，账本不受牵连。----
const HELD_KEYS = new Set(['id', 'kind', 'line', 'score', 'reasons', 'grade',
  'why', 'count', 'turn', 'status', 'subject', 'predicate',
  'existingFactId', 'incomingFactId']);
const ADJ_ITEM_KEYS = new Set(['id', 'grade', 'line', 'why', 'enqueuedTurn',
  'expiresTurn', 'status', 'decidedTurn']);
const AUDIT_KEYS = new Set(['id', 'action', 'turn', 'why']);
const AUDIT_ACTIONS = new Set(['grade', 'promote', 'reject', 'approved',
  'rejected', 'expire-reject']);
const WHY_CAP = 256;
const REASONS_CAP = 16;

type QuarantineFn = (kind: string, position: string[], reason: string,
  raw: unknown) => void;

const okId = (v: unknown): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= ID_CAP && !INVISIBLE.test(v);
const okLine = (v: unknown): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= TEXT_CAP &&
  !invisibleInText(v);
const okWhy = (v: unknown): v is string =>
  typeof v === 'string' && !!v.trim() && v.length <= WHY_CAP &&
  !invisibleInText(v);
const okTurn = (v: unknown, mindTurn: number): v is number =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) <= TURN_MAX &&
  (v as number) <= mindTurn;
const extraKeys = (o: Record<string, unknown>, allowed: Set<string>) =>
  Object.keys(o).filter((k) => !allowed.has(k));

// REPORT-275：导入超帽同运行时淘汰口径——先淘汰最旧终态，
// 仍超帽（全活跃）留最旧活跃、丢最新；被丢合法条数计 evicted
// 守恒 shown+evicted=合法全量，坏条目逐条隔离不计入。
function trimEvicted<T>(kept: T[], cap: number,
  isTerminal: (x: T) => boolean): { kept: T[]; evicted: number } {
  let evicted = 0;
  const out = [...kept];
  while (out.length > cap) {
    const idx = out.findIndex(isTerminal);
    if (idx < 0) break;
    out.splice(idx, 1);
    evicted++;
  }
  if (out.length > cap) {
    evicted += out.length - cap;
    out.length = cap;
  }
  return { kept: out, evicted };
}

function cleanHeld(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  { kept: MindHeldEntry[]; evicted: number } | undefined {
  if (!Array.isArray(raw)) {
    quarantine('mind.held', ['mind', 'held'], 'held形状非法，隔离该字段', raw);
    flags.push('mind-held-quarantined');
    return undefined;
  }
  if (raw.length > MIND_HELD_CAP)
    quarantine('mind.held', ['mind', 'held'],
      `条数超帽${raw.length}>${MIND_HELD_CAP}，超帽部分隔离`, raw.length);
  const kept: MindHeldEntry[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = 'held条目非对象';
    else if (extraKeys(it, HELD_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, HELD_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seenIds.has(nfkc(it.id))) bad = 'id重复';
    else if (it.kind !== 'quarantine' && it.kind !== 'conflict') bad = 'kind非法';
    else if (!okLine(it.line)) bad = 'line须界内非空字符串';
    else if (!Array.isArray(it.reasons) || !it.reasons.length ||
      it.reasons.length > REASONS_CAP ||
      !it.reasons.every((r) => okWhy(r) && (r as string).length <= ID_CAP))
      bad = 'reasons须界内非空字符串数组';
    else if (it.score !== undefined &&
      !(typeof it.score === 'number' && Number.isFinite(it.score) &&
        it.score >= 0 && it.score <= 1)) bad = 'score须在[0,1]';
    else if (it.grade !== undefined &&
      !['A', 'B', 'C', 'D'].includes(it.grade as string)) bad = 'grade非法';
    else if (it.why !== undefined && !okWhy(it.why)) bad = 'why非法';
    else if (!Number.isInteger(it.count) || (it.count as number) < 1 ||
      (it.count as number) > TURN_MAX) bad = 'count须正整数';
    else if (it.lastXfer !== undefined && (typeof it.lastXfer !== 'string'
      || !it.lastXfer || it.lastXfer.length > 512))
      bad = 'lastXfer须界内非空字符串';
    else if (!okTurn(it.turn, mindTurn)) bad = 'turn须界内且不晚于mind.turn';
    else if (!['held', 'promoted', 'rejected'].includes(it.status as string))
      bad = 'status非法';
    else if (['subject', 'predicate'].some((k) => it[k] !== undefined &&
      !(typeof it[k] === 'string' && !!(it[k] as string).trim() &&
        (it[k] as string).length <= NAME_CAP &&
        !invisibleInName(it[k] as string)))) bad = 'subject/predicate非法';
    else if (['existingFactId', 'incomingFactId'].some(
      (k) => it[k] !== undefined && !okId(it[k]))) bad = '冲突factId非法';
    if (bad) quarantine('mind.held', ['mind', 'held', String(i)], bad, it);
    else {
      seenIds.add(nfkc((it as MindHeldEntry).id));
      kept.push(it as unknown as MindHeldEntry);
    }
  }
  return trimEvicted(kept, MIND_HELD_CAP, (x) => x.status !== 'held');
}

function cleanAdjudication(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]): MindAdjudicationData | undefined {
  if (!isObj(raw) ||
      extraKeys(raw, new Set(['items', 'audit', 'auditTrimmed', 'itemsEvicted'])).length ||
      !Array.isArray(raw.items) || !Array.isArray(raw.audit)) {
    quarantine('mind.adjudication', ['mind', 'adjudication'],
      'adjudication形状非法，隔离该字段', raw);
    flags.push('mind-adjudication-quarantined');
    return undefined;
  }
  const itemsRaw = raw.items as unknown[];
  const auditRaw = raw.audit as unknown[];
  if (itemsRaw.length > MIND_ADJUDICATION_CAP)
    quarantine('mind.adjudication.items', ['mind', 'adjudication', 'items'],
      `条数超帽${itemsRaw.length}>${MIND_ADJUDICATION_CAP}，超帽部分隔离`,
      itemsRaw.length);
  if (auditRaw.length > MIND_AUDIT_CAP)
    quarantine('mind.adjudication.audit', ['mind', 'adjudication', 'audit'],
      `条数超帽${auditRaw.length}>${MIND_AUDIT_CAP}，超帽部分隔离`,
      auditRaw.length);
  const items: MindAdjudicationData['items'] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < itemsRaw.length; i++) {
    const it = itemsRaw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '裁决条目非对象';
    else if (extraKeys(it, ADJ_ITEM_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, ADJ_ITEM_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seenIds.has(nfkc(it.id))) bad = 'id重复';
    else if (it.grade !== 'B' && it.grade !== 'C')
      bad = 'grade只认B/C（A自动/D永不入队）';
    else if (!okLine(it.line)) bad = 'line须界内非空字符串';
    else if (!okWhy(it.why)) bad = 'why非法';
    else if (!okTurn(it.enqueuedTurn, mindTurn)) bad = 'enqueuedTurn非法';
    else if (it.expiresTurn !==
      (it.enqueuedTurn as number) + MIND_ADJUDICATION_TTL[it.grade as 'B' | 'C'])
      bad = 'expiresTurn须=enqueuedTurn+TTL(B50/C30)';
    else if (!['pending', 'approved', 'rejected', 'expired']
      .includes(it.status as string)) bad = 'status非法';
    else if ((it.status === 'approved' || it.status === 'rejected') &&
      !(okTurn(it.decidedTurn, mindTurn) &&
        (it.decidedTurn as number) >= (it.enqueuedTurn as number) &&
        (it.decidedTurn as number) <= (it.expiresTurn as number)))
      bad = 'decidedTurn须在入队与过期之间';
    else if ((it.status === 'pending' || it.status === 'expired') &&
      it.decidedTurn !== undefined) bad = 'pending/expired不得带decidedTurn';
    if (bad)
      quarantine('mind.adjudication.items',
        ['mind', 'adjudication', 'items', String(i)], bad, it);
    else {
      seenIds.add(nfkc((it as MindAdjudicationData['items'][number]).id));
      items.push(it as unknown as MindAdjudicationData['items'][number]);
    }
  }
  const trimmedItems = trimEvicted(items, MIND_ADJUDICATION_CAP,
    (x) => x.status !== 'pending');
  // REPORT-275：itemsEvicted 坏计数只剥计数不丢条目，本轮淘汰累加。
  const rawItemsEvicted = (raw as Record<string, unknown>).itemsEvicted;
  let itemsEvicted = Number.isSafeInteger(rawItemsEvicted)
    && (rawItemsEvicted as number) > 0 ? rawItemsEvicted as number : 0;
  if (rawItemsEvicted !== undefined && itemsEvicted === 0
      && rawItemsEvicted !== 0)
    quarantine('mind.adjudication.itemsEvicted',
      ['mind', 'adjudication', 'itemsEvicted'],
      'itemsEvicted须正整数，隔离该计数', rawItemsEvicted);
  itemsEvicted += trimmedItems.evicted;
  // REPORT-274：auditTrimmed 坏计数只剥计数不丢条目；导入超帽
  // 同环形口径留最新，合法条目被裁数累加，shown+trimmed 守恒。
  const rawTrimmed = (raw as Record<string, unknown>).auditTrimmed;
  let auditTrimmed = Number.isSafeInteger(rawTrimmed)
    && (rawTrimmed as number) > 0 ? rawTrimmed as number : 0;
  if (rawTrimmed !== undefined && auditTrimmed === 0
      && rawTrimmed !== 0)
    quarantine('mind.adjudication.auditTrimmed',
      ['mind', 'adjudication', 'auditTrimmed'],
      'auditTrimmed须正整数，隔离该计数', rawTrimmed);
  const audit: MindAdjudicationData['audit'] = [];
  for (let i = 0; i < auditRaw.length; i++) {
    const it = auditRaw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '审计条目非对象';
    else if (extraKeys(it, AUDIT_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, AUDIT_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (!AUDIT_ACTIONS.has(it.action as string)) bad = 'action非法';
    else if (it.lastXfer !== undefined && (typeof it.lastXfer !== 'string'
      || !it.lastXfer || it.lastXfer.length > 512))
      bad = 'lastXfer须界内非空字符串';
    else if (!okTurn(it.turn, mindTurn)) bad = 'turn须界内且不晚于mind.turn';
    else if (it.why !== undefined && !okWhy(it.why)) bad = 'why非法';
    if (bad)
      quarantine('mind.adjudication.audit',
        ['mind', 'adjudication', 'audit', String(i)], bad, it);
    else {
      audit.push(it as unknown as MindAdjudicationData['audit'][number]);
      if (audit.length > MIND_AUDIT_CAP) { audit.shift(); auditTrimmed++; }
    }
  }
  return { items: trimmedItems.kept, audit,
    ...(auditTrimmed > 0 ? { auditTrimmed } : {}),
    ...(itemsEvicted > 0 ? { itemsEvicted } : {}) };
}

// ---- promises 校验（REPORT-066）：白名单+逐条隔离+一致性，
// 坏条目只隔离该条，坏容器只隔离该字段，账本不受牵连。----
const PROMISE_KEYS = new Set(['id', 'kind', 'text', 'debtor', 'creditor',
  'stakes', 'interest', 'buriedTurn', 'dueTurn', 'dueTick', 'status', 'paid',
  'amount', 'tier', 'evidence', 'paidTurn', 'breachedTurn', 'breachCause',
  'dissolvedTurn', 'forgivenBy', 'dissolveEvidence']);
const PROMISE_KINDS = new Set(['hook', 'debt', 'oath', 'threat', 'prophecy']);
const PROMISE_STATUSES = new Set(['open', 'paid', 'breached', 'dissolved']);
const PROMISE_TIERS = new Set(['normal', 'remind', 'pressure', 'breach']);
const okAgentOrNull = (v: unknown): boolean =>
  v === null || (typeof v === 'string' && !!v.trim() && v === v.trim()
    && v.length <= NAME_CAP && !invisibleInName(v));
const okAmount = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0;

function cleanPromises(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  { kept: MindPromiseEntry[]; evicted: number } | undefined {
  if (!Array.isArray(raw)) {
    quarantine('mind.promises', ['mind', 'promises'],
      'promises形状非法，隔离该字段', raw);
    flags.push('mind-promises-quarantined');
    return undefined;
  }
  if (raw.length > MIND_PROMISE_CAP)
    quarantine('mind.promises', ['mind', 'promises'],
      `条数超帽${raw.length}>${MIND_PROMISE_CAP}，超帽部分隔离`, raw.length);
  const kept: MindPromiseEntry[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '承诺条目非对象';
    else if (extraKeys(it, PROMISE_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, PROMISE_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seenIds.has(nfkc(it.id))) bad = 'id重复';
    else if (!PROMISE_KINDS.has(it.kind as string)) bad = 'kind非法';
    else if (!okLine(it.text) || (it.text as string).length > 400)
      bad = 'text须界内非空字符串';
    else if (!okAgentOrNull(it.debtor) || !okAgentOrNull(it.creditor))
      bad = 'debtor/creditor须null或界内名字';
    else if (!(okAmount(it.stakes) && (it.stakes as number) <= 10))
      bad = 'stakes须在[0,10]';
    else if (!(okAmount(it.interest) && (it.interest as number) <= 1))
      bad = 'interest须在[0,1]';
    else if (!okTurn(it.buriedTurn, mindTurn))
      bad = 'buriedTurn须界内且不晚于mind.turn';
    else if (!(it.dueTurn === null
      || (Number.isInteger(it.dueTurn) && (it.dueTurn as number)
        > (it.buriedTurn as number) && (it.dueTurn as number) <= TURN_MAX)))
      bad = 'dueTurn须null或晚于buriedTurn';
    else if (!(it.dueTick === undefined || it.dueTick === null
      || (Number.isInteger(it.dueTick) && (it.dueTick as number) >= 0
        && (it.dueTick as number) <= TURN_MAX * 2)))
      bad = 'dueTick须null或界内非负整数';
    else if (!PROMISE_STATUSES.has(it.status as string)) bad = 'status非法';
    else if (!PROMISE_TIERS.has(it.tier as string)) bad = 'tier非法';
    else if (!okAmount(it.paid) || !okAmount(it.amount)) bad = 'paid/amount须非负数';
    else if ((it.paid as number) > (it.amount as number) + 1e-9
      && it.status === 'open') bad = 'open条目paid不得超amount';
    else if (it.status === 'paid'
      && !((it.paid as number) >= (it.amount as number) - 1e-9
        && okTurn(it.paidTurn, mindTurn)
        && (it.paidTurn as number) >= (it.buriedTurn as number)))
      bad = 'paid条目须足额且paidTurn一致';
    else if (it.status !== 'paid' && it.paidTurn !== undefined)
      bad = '非paid条目不得带paidTurn';
    else if (it.breachedTurn !== undefined
      && !(okTurn(it.breachedTurn, mindTurn)
        && (it.breachedTurn as number) >= (it.buriedTurn as number)
        && (it.status === 'breached' || it.status === 'paid'
          || it.status === 'dissolved')))
      bad = 'breachedTurn须界内且只随breached/迟到补兑paid/原谅dissolved';
    else if (it.breachCause !== undefined
      && !((it.breachCause === 'overdue' || it.breachCause === 'death')
        && it.breachedTurn !== undefined))
      bad = 'breachCause须overdue/death且只随breachedTurn';
    else if (it.dissolvedTurn !== undefined
      && !(okTurn(it.dissolvedTurn, mindTurn)
        && (it.dissolvedTurn as number) >= (it.buriedTurn as number)
        && it.status === 'dissolved'))
      bad = 'dissolvedTurn须界内且只随dissolved';
    else if ((it.dissolvedTurn !== undefined
        || it.forgivenBy !== undefined
        || it.dissolveEvidence !== undefined)
      && !(it.dissolvedTurn !== undefined && it.forgivenBy !== undefined
        && it.dissolveEvidence !== undefined))
      bad = '消解三字段须全有或全无';
    else if (it.forgivenBy !== undefined
      && !(it.status === 'dissolved' && okAgentOrNull(it.forgivenBy)
        && it.forgivenBy !== null
        && it.forgivenBy === (it.kind === 'threat' ? it.debtor : it.creditor)
        && (it.kind === 'debt' || it.kind === 'oath'
          || it.kind === 'threat')))
      bad = 'forgivenBy须等于消解人且只随dissolved';
    else if (it.dissolveEvidence !== undefined
      && !okWhy(it.dissolveEvidence))
      bad = 'dissolveEvidence须界内非空字符串';
    else if (!Array.isArray(it.evidence)
      || it.evidence.length > MIND_PROMISE_EVIDENCE_CAP
      || !it.evidence.every((e) => okWhy(e)))
      bad = 'evidence须界内字符串数组';
    else if (new Set(it.evidence as string[]).size
      !== (it.evidence as string[]).length) bad = 'evidence重复';
    if (bad) quarantine('mind.promises', ['mind', 'promises', String(i)], bad, it);
    else {
      seenIds.add(nfkc((it as MindPromiseEntry).id));
      kept.push(it as unknown as MindPromiseEntry);
    }
  }
  return trimEvicted(kept, MIND_PROMISE_CAP, (x) => x.status !== 'open');
}


// ---- promiseNotices 校验：违约通知 outbox，坏条目逐条隔离，
// 账本不受牵连；旧档无字段不补键。----
const PROMISE_NOTICE_KEYS = new Set(['id', 'kind', 'text', 'debtor',
  'creditor', 'cause', 'turn', 'overdueTurns', 'overdueTicks']);
function cleanPromiseNotices(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  MindPromiseNotice[] | undefined {
  if (!Array.isArray(raw)) {
    quarantine('mind.promiseNotices', ['mind', 'promiseNotices'],
      'promiseNotices形状非法，隔离该字段', raw);
    flags.push('mind-promiseNotices-quarantined');
    return undefined;
  }
  if (raw.length > MIND_PROMISE_NOTICE_CAP)
    quarantine('mind.promiseNotices', ['mind', 'promiseNotices'],
      `条数超帽${raw.length}>${MIND_PROMISE_NOTICE_CAP}，超帽部分隔离`,
      raw.length);
  const kept: MindPromiseNotice[] = [];
  const seenIds = new Set<string>();
  const okOverdue = (v: unknown): boolean => v === null
    || (Number.isInteger(v) && Math.abs(v as number) <= TURN_MAX * 2);
  for (let i = 0; i < raw.length && kept.length < MIND_PROMISE_NOTICE_CAP; i++) {
    const it = raw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '违约通知条目非对象';
    else if (extraKeys(it, PROMISE_NOTICE_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, PROMISE_NOTICE_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seenIds.has(nfkc(it.id))) bad = 'id重复';
    else if (!PROMISE_KINDS.has(it.kind as string)) bad = 'kind非法';
    else if (!okLine(it.text) || (it.text as string).length > 400)
      bad = 'text须界内非空字符串';
    else if (!okAgentOrNull(it.debtor) || !okAgentOrNull(it.creditor))
      bad = 'debtor/creditor须null或界内名字';
    else if (it.cause !== 'overdue' && it.cause !== 'death')
      bad = 'cause须overdue/death';
    else if (!okTurn(it.turn, mindTurn))
      bad = 'turn须界内且不晚于mind.turn';
    else if (!okOverdue(it.overdueTurns) || !okOverdue(it.overdueTicks))
      bad = 'overdueTurns/overdueTicks须null或界内整数';
    if (bad) quarantine('mind.promiseNotices',
      ['mind', 'promiseNotices', String(i)], bad, it);
    else {
      seenIds.add(nfkc((it as MindPromiseNotice).id));
      kept.push(it as unknown as MindPromiseNotice);
    }
  }
  return kept;
}

// ---- desires 校验（REPORT-069）：白名单+逐条隔离+一致性，
// 坏条目只隔离该条，坏容器只隔离该字段，账本不受牵连。----
const DESIRE_KEYS = new Set(['id', 'holder', 'kind', 'target',
  'targetFact', 'premiseFacts', 'drive', 'means', 'obstacle',
  'urgency', 'progress', 'satiated', 'bornTurn', 'lastAdvanceTurn']);
const okDesireScore = (v: unknown): boolean =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10;

function cleanDesires(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  { kept: MindDesireEntry[]; evicted: number } | undefined {
  if (!Array.isArray(raw)) {
    quarantine('mind.desires', ['mind', 'desires'],
      'desires形状非法，隔离该字段', raw);
    flags.push('mind-desires-quarantined');
    return undefined;
  }
  if (raw.length > MIND_DESIRE_CAP)
    quarantine('mind.desires', ['mind', 'desires'],
      `条数超帽${raw.length}>${MIND_DESIRE_CAP}，超帽部分隔离`, raw.length);
  const kept: MindDesireEntry[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '欲望条目非对象';
    else if (extraKeys(it, DESIRE_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, DESIRE_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seenIds.has(nfkc(it.id))) bad = 'id重复';
    else if (!okAgentOrNull(it.holder) || it.holder === null
      || !okAgentOrNull(it.kind) || it.kind === null)
      bad = 'holder/kind须界内名字';
    else if (!okAgentOrNull(it.target)) bad = 'target须null或界内名字';
    else if (it.targetFact !== undefined && !okId(it.targetFact))
      bad = 'targetFact须界内非空字符串';
    else if (it.premiseFacts !== undefined
      && (!Array.isArray(it.premiseFacts)
        || it.premiseFacts.length > MIND_DESIRE_PREMISE_CAP
        || !it.premiseFacts.every((e) => okId(e))
        || new Set(it.premiseFacts as string[]).size
          !== (it.premiseFacts as string[]).length))
      bad = 'premiseFacts须界内字符串数组';
    else if (!okDesireScore(it.drive) || !okDesireScore(it.means)
      || !okDesireScore(it.obstacle) || !okDesireScore(it.urgency))
      bad = 'drive/means/obstacle/urgency须在[0,10]';
    else if (!(Number.isInteger(it.progress) && (it.progress as number) >= 0
      && (it.progress as number) <= TURN_MAX)) bad = 'progress须界内非负整数';
    else if (typeof it.satiated !== 'boolean') bad = 'satiated须布尔';
    else if (!okTurn(it.bornTurn, mindTurn))
      bad = 'bornTurn须界内且不晚于mind.turn';
    else if (it.lastAdvanceTurn !== undefined
      && !(okTurn(it.lastAdvanceTurn, mindTurn)
        && (it.lastAdvanceTurn as number) >= (it.bornTurn as number)))
      bad = 'lastAdvanceTurn须界内且不早于bornTurn';
    if (bad) quarantine('mind.desires', ['mind', 'desires', String(i)], bad, it);
    else {
      seenIds.add(nfkc((it as MindDesireEntry).id));
      kept.push(it as unknown as MindDesireEntry);
    }
  }
  return trimEvicted(kept, MIND_DESIRE_CAP, (x) => x.satiated);
}

// ---- desireIntents 校验（REPORT-169）：白名单+逐条隔离，
// 坏条目只隔离该条，坏容器只隔离该字段，账本不受牵连。----
const INTENT_KEYS = new Set(['id', 'holder', 'action', 'kind',
  'target', 'score', 'turn']);
function cleanDesireIntents(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  { kept: MindDesireIntentEcho[]; omitted: number } | undefined {
  if (!Array.isArray(raw)) {
    quarantine('mind.desireIntents', ['mind', 'desireIntents'],
      'desireIntents形状非法，隔离该字段', raw);
    flags.push('mind-desireIntents-quarantined');
    return undefined;
  }
  const kept: MindDesireIntentEcho[] = [];
  const seen = new Set<string>();
  // REPORT-262：此前只验前 64 条、超帽静默丢且留最旧；
  // 全量校验后留最近 64，超帽有效条数报未列守恒。
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '意图条目非对象';
    else if (extraKeys(it, INTENT_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, INTENT_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seen.has(nfkc(it.id))) bad = 'id重复';
    else if (!okAgentOrNull(it.holder) || it.holder === null
      || !okAgentOrNull(it.kind) || it.kind === null)
      bad = 'holder/kind须界内名字';
    else if (!['prepare', 'approach', 'scheme'].includes(it.action as string))
      bad = 'action须prepare/approach/scheme';
    else if (!okAgentOrNull(it.target)) bad = 'target须null或界内名字';
    else if (!(typeof it.score === 'number' && Number.isFinite(it.score)
      && it.score >= 0 && it.score <= 10)) bad = 'score须在[0,10]';
    else if (it.lastXfer !== undefined && (typeof it.lastXfer !== 'string'
      || !it.lastXfer || it.lastXfer.length > 512))
      bad = 'lastXfer须界内非空字符串';
    else if (!okTurn(it.turn, mindTurn)) bad = 'turn须界内且不晚于mind.turn';
    if (bad) quarantine('mind.desireIntents',
      ['mind', 'desireIntents', String(i)], bad, it);
    else {
      seen.add(nfkc((it as MindDesireIntentEcho).id));
      kept.push(it as unknown as MindDesireIntentEcho);
    }
  }
  return { kept: kept.slice(-64),
    omitted: Math.max(0, kept.length - 64) };
}

// ---- openItemsRetire 校验（REPORT-070）：白名单+逐条隔离+阶段/
// retiredTurn 一致性，坏条目只隔离该条，坏容器/不一致只隔离字段。----
const RETIRE_KEYS = new Set(['phase', 'history', 'retiredTurn', 'historyTrimmed']);
const RETIRE_ROUND_KEYS = new Set(['turn', 'clean', 'onlyOpen',
  'onlyLedger', 'statusDiff', 'fieldDiff', 'ambiguous',
  'evidenceRate', 'paidCount', 'paidWithEvidence',
  'hookMirrorOmitted']);
const okIdList = (v: unknown): boolean =>
  Array.isArray(v) && v.length <= ITEMS_CAP
  && v.every((x) => Number.isInteger(x) && (x as number) > 0);

function cleanRetire(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  MindOpenItemsRetireData | undefined {
  const badBox = (why: string) => {
    quarantine('mind.openItemsRetire', ['mind', 'openItemsRetire'], why, raw);
    flags.push('mind-openItemsRetire-quarantined');
    return undefined;
  };
  if (!isObj(raw)) return badBox('openItemsRetire形状非法，隔离该字段');
  if (extraKeys(raw, RETIRE_KEYS).length)
    return badBox(`非白名单字段:${extraKeys(raw, RETIRE_KEYS).join(',')}`);
  const phase = raw.phase;
  if (phase !== 'dual-write' && phase !== 'readonly-archive'
    && phase !== 'drop-eligible')
    return badBox('phase非法，隔离该字段');
  // 阶段与 retiredTurn 必须一致，不一致整字段隔离不猜
  if (phase === 'dual-write' ? raw.retiredTurn !== undefined
    : !okTurn(raw.retiredTurn, mindTurn))
    return badBox('phase与retiredTurn不一致，隔离该字段');
  if (!Array.isArray(raw.history)) return badBox('history形状非法，隔离该字段');
  if (raw.history.length > MIND_RETIRE_HISTORY_CAP)
    quarantine('mind.openItemsRetire', ['mind', 'openItemsRetire'],
      `history超帽${raw.history.length}>${MIND_RETIRE_HISTORY_CAP}，超帽部分隔离`,
      raw.history.length);
  const kept: MindRetireRound[] = [];
  let lastTurn = -1;
  for (let i = 0; i < raw.history.length; i++) {
    const it = raw.history[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '对账记录非对象';
    else if (extraKeys(it, RETIRE_ROUND_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, RETIRE_ROUND_KEYS).join(',')}`;
    else if (it.lastXfer !== undefined && (typeof it.lastXfer !== 'string'
      || !it.lastXfer || it.lastXfer.length > 512))
      bad = 'lastXfer须界内非空字符串';
    else if (!okTurn(it.turn, mindTurn)) bad = 'turn须界内且不晚于mind.turn';
    else if ((it.turn as number) <= lastTurn) bad = 'turn须严格递增';
    else if (typeof it.clean !== 'boolean') bad = 'clean须布尔';
    else if (!okIdList(it.onlyOpen) || !okIdList(it.statusDiff)
      || !okIdList(it.fieldDiff) || !okIdList(it.ambiguous))
      bad = '差异id列表须界内正整数数组';
    else if (!Array.isArray(it.onlyLedger)
      || it.onlyLedger.length > ITEMS_CAP
      || !it.onlyLedger.every((e) => okId(e)))
      bad = 'onlyLedger须界内字符串数组';
    else if (!(it.evidenceRate === null
      || (typeof it.evidenceRate === 'number'
        && it.evidenceRate >= 0 && it.evidenceRate <= 1)))
      bad = 'evidenceRate须null或[0,1]';
    else if (!Number.isInteger(it.paidCount) || (it.paidCount as number) < 0
      || !Number.isInteger(it.paidWithEvidence)
      || (it.paidWithEvidence as number) < 0
      || (it.paidWithEvidence as number) > (it.paidCount as number))
      bad = 'paid计数非法';
    else if (it.clean !== (!(it.onlyOpen as unknown[]).length
      && !(it.statusDiff as unknown[]).length
      && !(it.fieldDiff as unknown[]).length
      && !(it.ambiguous as unknown[]).length))
      bad = 'clean与差异列表不一致';
    if (bad) quarantine('mind.openItemsRetire',
      ['mind', 'openItemsRetire', 'history', String(i)], bad, it);
    else {
      lastTurn = it.turn as number;
      // REPORT-277：坏镜像计数只剥计数不丢 round（计数须
      // 正整数且不超过 onlyOpen——未镜像钩子必在其中）。
      const round = it as unknown as MindRetireRound;
      const om = round.hookMirrorOmitted;
      if (om !== undefined && !(Number.isSafeInteger(om)
        && om > 0 && om <= round.onlyOpen.length)) {
        const { hookMirrorOmitted: _bad, ...rest } = round;
        kept.push(rest);
      } else kept.push(round);
    }
  }
  // REPORT-271：导入超帽留最近轮（门只看最近），被裁合法轮
  // 计入 historyTrimmed 与既有累计相加；坏计数只剥计数不丢
  // 整份，恰帽无新字段。坏条目已逐条隔离不计入裁剪数。
  const prevTrimmed = Number.isSafeInteger(raw.historyTrimmed)
    && (raw.historyTrimmed as number) > 0 ? raw.historyTrimmed as number : 0;
  const dropped = Math.max(0, kept.length - MIND_RETIRE_HISTORY_CAP);
  const trimmed = prevTrimmed + dropped;
  return {
    phase,
    history: dropped ? kept.slice(-MIND_RETIRE_HISTORY_CAP) : kept,
    ...(phase !== 'dual-write'
      ? { retiredTurn: raw.retiredTurn as number } : {}),
    ...(trimmed > 0 ? { historyTrimmed: trimmed } : {}),
  };
}

// ---- coldDegrade 校验（REPORT-071）：坏形状只隔离该字段，
// manifest 仍在时缺失可由 assessCold 重新评估，不静默丢登记口径
// 靠 manifest 本身。coldManifest 坏则整字段隔离（见下方分支）。----
function cleanColdDegrade(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  MindColdDegradeRecord | undefined {
  const idList = (v: unknown): v is string[] =>
    Array.isArray(v) && v.length <= 1000
    && v.every((x) => typeof x === 'string' && !!x.trim()
      && x === x.trim() && x.length <= ID_CAP && !INVISIBLE.test(x))
    && new Set(v).size === v.length;
  const ok = isObj(raw)
    && !extraKeys(raw, new Set(['missing', 'corrupt', 'atTurn',
      'acknowledged', 'missingOmitted', 'corruptOmitted'])).length
    && idList(raw.missing) && idList(raw.corrupt)
    && !(raw.missing as string[]).some(
      (x) => (raw.corrupt as string[]).includes(x))
    && Number.isInteger(raw.atTurn) && (raw.atTurn as number) >= 0
    && (raw.atTurn as number) <= mindTurn
    && typeof raw.acknowledged === 'boolean';
  if (!ok) {
    quarantine('mind.coldDegrade', ['mind', 'coldDegrade'],
      'coldDegrade形状非法，隔离该字段', raw);
    flags.push('mind-coldDegrade-quarantined');
    return undefined;
  }
  const r = raw as unknown as MindColdDegradeRecord;
  // REPORT-260：坏未列计数只剥计数不丢整份登记（255 口径），
  // 合法正安全整数才保留，shown+omitted 守恒靠写入方。
  const omitted = (v: unknown): number | undefined =>
    Number.isSafeInteger(v) && (v as number) > 0
      ? v as number : undefined;
  const missingOmitted = omitted(r.missingOmitted);
  const corruptOmitted = omitted(r.corruptOmitted);
  return { missing: [...r.missing], corrupt: [...r.corrupt],
    ...(missingOmitted ? { missingOmitted } : {}),
    ...(corruptOmitted ? { corruptOmitted } : {}),
    atTurn: r.atTurn, acknowledged: r.acknowledged };
}

// ---- worldTime 校验（REPORT-164）：150 机制/157 投影/
// 162 时钟供给都通了，但白名单无此字段时预演账本读档即
// 被剥离，时间账永不持久。正式落档：深校验与 timeWire
// 入口共用同一判据，另查容器/期限非白名单字段；坏形状
// 只隔离该字段（held/promises 同口径），合法白名单重建
// 深拷贝保留，不与入参共享引用。----
const WORLD_TIME_KEYS = new Set(['tick', 'label', 'deadlines',
  'appliedAdvanceIds', 'retiredDeadlineIds', 'clockAnchorTicks',
  'appliedAdvanceIdsTrimmed', 'retiredDeadlineIdsTrimmed']);
const DEADLINE_KEYS = new Set(['id', 'text', 'atTick', 'public',
  'knownBy', 'status']);
function cleanWorldTime(raw: unknown,
  quarantine: QuarantineFn, flags: string[]):
  WorldTimeState | undefined {
  // REPORT-279：坏裁剪计数只剥计数不丢整账（260 口径），
  // 剥后再深校验；合法正安全整数保留往返。
  const cleaned = isObj(raw) ? { ...raw } : raw;
  if (isObj(cleaned)) {
    for (const k of ['appliedAdvanceIdsTrimmed',
      'retiredDeadlineIdsTrimmed'] as const) {
      const v = cleaned[k];
      if (v !== undefined
        && !(Number.isSafeInteger(v) && (v as number) > 0))
        delete cleaned[k];
    }
  }
  const bad = !isObj(cleaned)
    || extraKeys(cleaned, WORLD_TIME_KEYS).length > 0
    || !isValidWorldTimeState(cleaned)
    || (cleaned as WorldTimeState).deadlines.some(
      (d) => extraKeys(d as unknown as Record<string, unknown>,
        DEADLINE_KEYS).length > 0);
  if (bad) {
    quarantine('mind.worldTime', ['mind', 'worldTime'],
      'worldTime形状非法，隔离该字段', raw);
    flags.push('mind-worldTime-quarantined');
    return undefined;
  }
  const wt = cleaned as WorldTimeState;
  return {
    tick: wt.tick,
    ...(wt.label !== undefined ? { label: wt.label } : {}),
    deadlines: wt.deadlines.map((d) => ({
      id: d.id, text: d.text, atTick: d.atTick,
      ...(d.public !== undefined ? { public: d.public } : {}),
      ...(d.knownBy ? { knownBy: [...d.knownBy] } : {}),
      status: d.status,
    })),
    appliedAdvanceIds: [...wt.appliedAdvanceIds],
    ...(wt.retiredDeadlineIds
      ? { retiredDeadlineIds: [...wt.retiredDeadlineIds] } : {}),
    ...(wt.appliedAdvanceIdsTrimmed !== undefined
      ? { appliedAdvanceIdsTrimmed: wt.appliedAdvanceIdsTrimmed } : {}),
    ...(wt.retiredDeadlineIdsTrimmed !== undefined
      ? { retiredDeadlineIdsTrimmed: wt.retiredDeadlineIdsTrimmed } : {}),
    ...(wt.clockAnchorTicks !== undefined
      ? { clockAnchorTicks: wt.clockAnchorTicks } : {}),
  };
}

// ---- assets 校验（REPORT-178）：白名单+逐条隔离，坏条目
// 只隔离该条，坏容器只隔离该字段，账本不受牵连。----
const ASSET_KEYS = new Set(['id', 'text', 'label', 'grade', 'owner', 'quantity',
  'status', 'turn', 'lastXfer']);
function cleanAssets(raw: unknown, mindTurn: number,
  quarantine: QuarantineFn, flags: string[]):
  { kept: MindAssetEntry[]; omitted: number } | undefined {
  if (!Array.isArray(raw)) {
    quarantine('mind.assets', ['mind', 'assets'],
      'assets形状非法，隔离该字段', raw);
    flags.push('mind-assets-quarantined');
    return undefined;
  }
  if (raw.length > MIND_ASSET_CAP)
    quarantine('mind.assets', ['mind', 'assets'],
      `条数超帽${raw.length}>${MIND_ASSET_CAP}，超帽部分隔离`, raw.length);
  const kept: MindAssetEntry[] = [];
  const seenIds = new Set<string>();
  // REPORT-276：全量校验——坏条不占帽，后面合法件填满；
  // 合法超帽计 omitted（权威资产不淘汰，留最旧），坏条不计。
  let omitted = 0;
  for (let i = 0; i < raw.length; i++) {
    const it = raw[i];
    let bad: string | null = null;
    if (!isObj(it)) bad = '资产条目非对象';
    else if (extraKeys(it, ASSET_KEYS).length)
      bad = `非白名单字段:${extraKeys(it, ASSET_KEYS).join(',')}`;
    else if (!okId(it.id)) bad = 'id须界内非空字符串';
    else if (seenIds.has(nfkc(it.id))) bad = 'id重复';
    else if (typeof it.text !== 'string' || !it.text.trim()
      || it.text.length > 200) bad = 'text须界内非空字符串';
    else if (it.label !== undefined && (typeof it.label !== 'string'
      || !it.label.trim() || it.label.length > 64))
      bad = 'label须界内非空字符串';
    else if (it.grade !== undefined && (typeof it.grade !== 'string'
      || !it.grade.trim() || it.grade.length > 64))
      bad = 'grade须界内非空字符串';
    else if (!okAgentOrNull(it.owner) || it.owner === null)
      bad = 'owner须界内名字';
    else if (!(Number.isInteger(it.quantity)
      && (it.quantity as number) > 0
      && (it.quantity as number) <= 1000000))
      bad = 'quantity须界内正整数';
    else if (it.status !== 'held' && it.status !== 'estate')
      bad = 'status须held/estate';
    else if (it.lastXfer !== undefined && (typeof it.lastXfer !== 'string'
      || !it.lastXfer || it.lastXfer.length > 512))
      bad = 'lastXfer须界内非空字符串';
    else if (!okTurn(it.turn, mindTurn))
      bad = 'turn须界内且不晚于mind.turn';
    if (bad) quarantine('mind.assets', ['mind', 'assets', String(i)], bad, it);
    else {
      seenIds.add(nfkc((it as MindAssetEntry).id));
      if (kept.length < MIND_ASSET_CAP)
        kept.push({ ...(it as unknown as MindAssetEntry) });
      else omitted++;
    }
  }
  return { kept, omitted };
}

/** 只校验 mind/scene 两字段。无字段 = 零迁移（quarantined/flags 皆空、
 * had* 为 false，调用方不得新增键）。坏字段只隔离该字段/该条目，
 * 不整档拒、不静默丢。 */
export function migrateMindScene(input: {
  mind?: unknown;
  scene?: unknown;
}): MindSceneMigration {
  const quarantined: MindQuarantineEntry[] = [];
  const flags: string[] = [];
  const quarantine = (kind: string, position: string[], reason: string, raw: unknown) =>
    quarantined.push({ kind, position, reason, raw: truncateRaw(raw) });
  const hadMind = input.mind !== undefined;
  const hadScene = input.scene !== undefined;
  let mind: MindBundleData | undefined;
  let scene: SceneSnapshot | undefined;

  if (hadMind) {
    const raw = input.mind;
    const mark = nonJsonMark(raw);
    const ledger = isObj(raw) ? raw.ledger : undefined;
    if (mark) {
      quarantine('mind', ['mind'], `mind含非JSON值:${mark}，整字段隔离`, raw);
    } else if (
      !isObj(raw) ||
      !Number.isInteger(raw.version) ||
      (raw.version as number) < 1 ||
      !Number.isInteger(raw.turn) ||
      (raw.turn as number) < 0 ||
      (raw.turn as number) > TURN_MAX ||
      !isObj(ledger) ||
      !Array.isArray(ledger.facts) ||
      !Array.isArray(ledger.beliefs)
    ) {
      quarantine('mind', ['mind'], 'mind形状/版本/轮次非法，整字段隔离', raw);
    } else if (raw.version !== SUPPORTED_MIND_VERSION) {
      quarantine('mind', ['mind'],
        `mind未知版本${raw.version}（支持${SUPPORTED_MIND_VERSION}），隔离不读`, raw);
      flags.push('mind-unknown-version-quarantined');
    } else if (raw.coldManifest !== undefined
      && validateColdManifest(raw.coldManifest) !== null) {
      // manifest 坏 = 不知道缺什么冷记忆，拒绝读该 bundle 整字段
      // 隔离（raw 留隔离报告可恢复），不静默当无冷层继续。
      quarantine('mind', ['mind'],
        `${validateColdManifest(raw.coldManifest)}，整字段隔离`, raw);
      flags.push('mind-coldManifest-quarantined');
    } else {
      const m = stripExtra(raw,
        new Set(['version', 'turn', 'ledger', 'appliedIds', 'held',
          'heldEvicted', 'adjudication', 'promises', 'promisesEvicted',
          'promisesNextSeq', 'promiseNotices', 'promiseNoticesOmitted',
          'sceneMissStreak', 'desires', 'desiresEvicted',
          'desireIntents', 'desireIntentsOmitted',
          'openItemsRetire', 'coldManifest', 'coldDegrade',
          'worldTime', 'assets', 'assetsOmitted', 'settlementOverflow']),
        'mind', ['mind'], quarantine, flags);
      const l = stripExtra(ledger as Record<string, unknown>,
        new Set(['facts', 'beliefs']), 'mind.ledger', ['mind', 'ledger'],
        quarantine, flags);
      const sharedIds = new Set<string>();
      const turn = m.turn as number;
      mind = {
        version: m.version as number,
        turn,
        ledger: {
          facts: cleanItems(l.facts as unknown[], 'facts', quarantine, flags,
            sharedIds, turn) as MindFact[],
          beliefs: cleanItems(l.beliefs as unknown[], 'beliefs', quarantine,
            flags, sharedIds, turn) as MindBelief[],
        },
      };
      // appliedIds（MIND-02 回放幂等）：旧档无字段不补键；坏形状只隔离
      // 该字段（账本保留，事实/信念去重是回放第二道防线），不整档拒。
      if (m.appliedIds !== undefined) {
        const ids = m.appliedIds;
        const valid = Array.isArray(ids) && ids.length <= ITEMS_CAP &&
          ids.every((x) => typeof x === 'string' && !!x.trim() && x === x.trim() &&
            x.length <= ID_CAP && !INVISIBLE.test(x));
        if (!valid) {
          quarantine('mind.appliedIds', ['mind', 'appliedIds'],
            'appliedIds形状非法，隔离该字段', ids);
          flags.push('mind-appliedIds-quarantined');
        } else {
          const deduped = [...new Set(ids as string[])];
          if (deduped.length !== (ids as string[]).length)
            flags.push('mind-appliedIds-deduped');
          mind.appliedIds = deduped;
        }
      }
      // held/adjudication（REPORT-065）：旧档无字段不补键；坏容器只
      // 隔离该字段、坏条目逐条隔离，账本与 appliedIds 不受牵连。
      // REPORT-275：evicted 坏计数只剥计数不丢条目；合法既有
      // 计数与本轮导入淘汰累加，恰帽/旧档无键不猜数。
      const readEvicted = (key: 'heldEvicted' | 'promisesEvicted'
        | 'desiresEvicted' | 'assetsOmitted'): number => {
        const v = m[key];
        if (v === undefined) return 0;
        if (Number.isSafeInteger(v) && (v as number) > 0)
          return v as number;
        if (v !== 0) {
          quarantine(`mind.${key}`, ['mind', key],
            `${key}须正整数，隔离该计数`, v);
          flags.push(`mind-${key}-quarantined`);
        }
        return 0;
      };
      if (m.held !== undefined || m.heldEvicted !== undefined) {
        const held = m.held !== undefined
          ? cleanHeld(m.held, turn, quarantine, flags) : undefined;
        const evicted = readEvicted('heldEvicted')
          + (held?.evicted ?? 0);
        if (held !== undefined) mind.held = held.kept;
        if (evicted > 0) mind.heldEvicted = evicted;
      }
      if (m.adjudication !== undefined) {
        const adjudication = cleanAdjudication(
          m.adjudication, turn, quarantine, flags);
        if (adjudication !== undefined) mind.adjudication = adjudication;
      }
      // promises（REPORT-066）：旧档无字段不补键；坏容器只隔离
      // 该字段、坏条目逐条隔离，账本不受牵连。
      if (m.promises !== undefined || m.promisesEvicted !== undefined
        || m.promisesNextSeq !== undefined) {
        const promises = m.promises !== undefined
          ? cleanPromises(m.promises, turn, quarantine, flags) : undefined;
        const evicted = readEvicted('promisesEvicted')
          + (promises?.evicted ?? 0);
        if (promises !== undefined) mind.promises = promises.kept;
        if (evicted > 0) mind.promisesEvicted = evicted;
        // promisesNextSeq 回填/修复：下限取现存后缀与违约/补兑
        // 事实 id 后缀最大值+1（终态淘汰后事实是历史下限）；
        // 坏计数器隔离留痕后修复，不删字段退回后缀派生复用。
        let seqFloor = 0;
        for (const entry of mind.promises ?? []) {
          const mm = entry.id.match(/#(\d+)$/);
          if (mm) seqFloor = Math.max(seqFloor, Number(mm[1]));
        }
        if (Array.isArray(m.promiseNotices))
          for (const n of m.promiseNotices as { id?: unknown }[]) {
            const mm = typeof n?.id === 'string'
              ? /#(\d+)$/.exec(n.id) : null;
            if (mm) seqFloor = Math.max(seqFloor, Number(mm[1]));
          }
        for (const fact of mind.ledger.facts) {
          const mm = typeof fact.id === 'string'
            ? /^(?:breach|latepaid)_[a-z]+_(\d+)$/.exec(fact.id) : null;
          if (mm) seqFloor = Math.max(seqFloor, Number(mm[1]));
        }
        const rawSeq = m.promisesNextSeq;
        const seqOk = Number.isSafeInteger(rawSeq)
          && (rawSeq as number) > 0 && (rawSeq as number) <= TURN_MAX;
        if (rawSeq !== undefined && !seqOk) {
          quarantine('mind.promisesNextSeq', ['mind', 'promisesNextSeq'],
            'promisesNextSeq形状非法，已修复到回填下限', rawSeq ?? null);
          flags.push('mind-promisesNextSeq-quarantined');
        }
        const nextSeq = Math.max(seqOk ? rawSeq as number : 1, seqFloor + 1);
        if (nextSeq > 1 || rawSeq !== undefined)
          mind.promisesNextSeq = nextSeq;
      }
      if (m.promiseNotices !== undefined) {
        const notices = cleanPromiseNotices(
          m.promiseNotices, turn, quarantine, flags);
        if (notices !== undefined && notices.length)
          mind.promiseNotices = notices;
      }
      if (m.promiseNoticesOmitted !== undefined) {
        const n = m.promiseNoticesOmitted;
        if (Number.isSafeInteger(n) && (n as number) > 0
          && (n as number) <= TURN_MAX)
          mind.promiseNoticesOmitted = n as number;
        else {
          quarantine('mind.promiseNoticesOmitted',
            ['mind', 'promiseNoticesOmitted'],
            'promiseNoticesOmitted形状非法，隔离该字段', n);
          flags.push('mind-promiseNoticesOmitted-quarantined');
        }
      }
      // sceneMissStreak（REPORT-067）：旧档无字段不补键（=0）；坏值
      // 只隔离该字段，账本不受牵连。上界同 TURN_MAX 防坏档灌大数。
      if (m.sceneMissStreak !== undefined) {
        const s = m.sceneMissStreak;
        if (!Number.isInteger(s) || (s as number) < 0 ||
            (s as number) > TURN_MAX) {
          quarantine('mind.sceneMissStreak', ['mind', 'sceneMissStreak'],
            'sceneMissStreak形状非法，隔离该字段', s);
          flags.push('mind-sceneMissStreak-quarantined');
        } else {
          mind.sceneMissStreak = s as number;
        }
      }
      // desires（REPORT-069）：旧档无字段不补键；坏容器只隔离
      // 该字段、坏条目逐条隔离，账本不受牵连。
      if (m.desires !== undefined || m.desiresEvicted !== undefined) {
        const desires = m.desires !== undefined
          ? cleanDesires(m.desires, turn, quarantine, flags) : undefined;
        const evicted = readEvicted('desiresEvicted')
          + (desires?.evicted ?? 0);
        if (desires !== undefined) mind.desires = desires.kept;
        if (evicted > 0) mind.desiresEvicted = evicted;
      }
      // desireIntents（REPORT-169）：旧档无字段不补键；坏容器只
      // 隔离该字段、坏条目逐条隔离，账本不受牵连。
      // desireIntentsOmitted（REPORT-262）：坏形状只隔离
      // 该字段，意图与账本保留；导入超帽未列与既有计数
      // 相加（两批被丢条目不重叠），发生轮取本轮。
      let storedOmitted: { turn: number; count: number } | undefined;
      if (m.desireIntentsOmitted !== undefined) {
        const so = m.desireIntentsOmitted;
        const valid = isObj(so)
          && Number.isInteger(so.turn) && (so.turn as number) >= 0
          && (so.turn as number) <= TURN_MAX
          && Number.isInteger(so.count) && (so.count as number) >= 1
          && (so.count as number) <= 100000;
        if (!valid) {
          quarantine('mind.desireIntentsOmitted',
            ['mind', 'desireIntentsOmitted'],
            'desireIntentsOmitted形状非法，隔离该字段', so);
          flags.push('mind-desireIntentsOmitted-quarantined');
        } else {
          storedOmitted = { turn: so.turn as number,
            count: so.count as number };
        }
      }
      if (m.desireIntents !== undefined) {
        const intents = cleanDesireIntents(
          m.desireIntents, turn, quarantine, flags);
        if (intents !== undefined) {
          mind.desireIntents = intents.kept;
          if (intents.omitted > 0) {
            storedOmitted = { turn,
              count: (storedOmitted?.count ?? 0) + intents.omitted };
          }
        }
      }
      if (storedOmitted) mind.desireIntentsOmitted = storedOmitted;
      // openItemsRetire（REPORT-070）：旧档无字段不补键；坏容器只
      // 隔离该字段、坏记录逐条隔离，账本不受牵连。
      if (m.openItemsRetire !== undefined) {
        const retire = cleanRetire(m.openItemsRetire, turn, quarantine, flags);
        if (retire !== undefined) mind.openItemsRetire = retire;
      }
      // coldManifest/coldDegrade（REPORT-071）：旧档无字段不补键；
      // manifest 已在上方分支校验，合法则白名单重建保留；degrade
      // 坏形状只隔离该字段。
      if (m.coldManifest !== undefined) {
        const man = m.coldManifest as MindColdManifest;
        mind.coldManifest = {
          version: man.version,
          segments: man.segments.map((s) => ({ ...s })),
        };
      }
      if (m.coldDegrade !== undefined) {
        const degrade = cleanColdDegrade(
          m.coldDegrade, turn, quarantine, flags);
        if (degrade !== undefined) mind.coldDegrade = degrade;
      }
      // worldTime（REPORT-164）：旧档无字段不补键；坏形状只
      // 隔离该字段，账本不受牵连。
      if (m.worldTime !== undefined) {
        const wt = cleanWorldTime(m.worldTime, quarantine, flags);
        if (wt !== undefined) mind.worldTime = wt;
      }
      // assets（REPORT-178）：旧档无字段不补键；坏容器只隔离
      // 该字段、坏条目逐条隔离，账本不受牵连。REPORT-276：
      // assetsOmitted 坏计数只剥计数，合法超帽与既有累加。
      if (m.assets !== undefined || m.assetsOmitted !== undefined) {
        const assets = m.assets !== undefined
          ? cleanAssets(m.assets, turn, quarantine, flags) : undefined;
        const omitted = readEvicted('assetsOmitted')
          + (assets?.omitted ?? 0);
        if (assets !== undefined) mind.assets = assets.kept;
        if (omitted > 0) mind.assetsOmitted = omitted;
      }
      // settlementOverflow（REPORT-227）：旧档无字段不补键；
      // 坏形状只隔离该字段，多余键剥离不保留。
      if (m.settlementOverflow !== undefined) {
        const so = m.settlementOverflow;
        const valid = isObj(so)
          && Number.isInteger(so.turn) && (so.turn as number) >= 0
          && (so.turn as number) <= TURN_MAX
          && Number.isInteger(so.lines) && (so.lines as number) >= 1
          && (so.lines as number) <= 100000;
        if (!valid) {
          quarantine('mind.settlementOverflow',
            ['mind', 'settlementOverflow'],
            'settlementOverflow形状非法，隔离该字段', so);
          flags.push('mind-settlementOverflow-quarantined');
        } else {
          mind.settlementOverflow = {
            turn: so.turn as number, lines: so.lines as number,
            // REPORT-278：evidenceLines 须正整数且 ≤lines，
            // 坏子集只剥子集不丢整条回响。
            ...(Number.isInteger(so.evidenceLines)
              && (so.evidenceLines as number) >= 1
              && (so.evidenceLines as number) <= (so.lines as number)
              ? { evidenceLines: so.evidenceLines as number } : {}),
            // REPORT-280：invalidLines 同口径，坏子集只剥子集。
            ...(Number.isInteger(so.invalidLines)
              && (so.invalidLines as number) >= 1
              && (so.invalidLines as number) <= (so.lines as number)
              ? { invalidLines: so.invalidLines as number } : {}),
            // REPORT-283：heldLines 同口径，坏子集只剥子集。
            ...(Number.isInteger(so.heldLines)
              && (so.heldLines as number) >= 1
              && (so.heldLines as number) <= (so.lines as number)
              ? { heldLines: so.heldLines as number } : {}),
            // REPORT-288：subTickLines 同口径，坏子集只剥子集。
            ...(Number.isInteger(so.subTickLines)
              && (so.subTickLines as number) >= 1
              && (so.subTickLines as number) <= (so.lines as number)
              ? { subTickLines: so.subTickLines as number } : {}),
            ...(so.pendingEcho === true
              ? { pendingEcho: true as const } : {}) };
        }
      }
    }
  }

  if (hadScene) {
    const raw = input.scene;
    const mark = nonJsonMark(raw);
    const namesOk = (a: unknown): a is string[] =>
      Array.isArray(a) &&
      a.length <= SCENE_LIST_CAP &&
      a.every((n) => typeof n === 'string' && !!n.trim() && n === n.trim() &&
        n.length <= SCENE_NAME_CAP && !invisibleInName(n));
    if (mark) {
      quarantine('scene', ['scene'], `scene含非JSON值:${mark}，整字段隔离`, raw);
    } else if (
      !isObj(raw) ||
      !namesOk(raw.present) ||
      !namesOk(raw.departed) ||
      !Number.isInteger(raw.turn) ||
      (raw.turn as number) < 0 ||
      (raw.turn as number) > TURN_MAX ||
      (raw.version !== undefined &&
        (!Number.isInteger(raw.version) || (raw.version as number) < 1))
    ) {
      quarantine('scene', ['scene'], 'scene形状/轮次/名字非法，整字段隔离', raw);
    } else if (raw.version !== undefined && raw.version !== SUPPORTED_SCENE_VERSION) {
      quarantine('scene', ['scene'],
        `scene未知版本${raw.version}（支持${SUPPORTED_SCENE_VERSION}），隔离不读`, raw);
      flags.push('scene-unknown-version-quarantined');
    } else {
      const s = stripExtra(raw, new Set(['version', 'turn', 'present', 'departed']),
        'scene', ['scene'], quarantine, flags);
      const norm = (a: string[]) => [...new Map(a.map((n) => [nfkc(n), nfkc(n)])).values()];
      const presentRaw = s.present as string[];
      const departedRaw = s.departed as string[];
      const present = norm(presentRaw);
      const departedAll = norm(departedRaw);
      const departed = departedAll.filter((n) => !present.includes(n));
      if (present.length !== presentRaw.length) flags.push('scene-present-deduped');
      if (departedAll.length !== departedRaw.length) flags.push('scene-departed-deduped');
      if (departed.length !== departedAll.length)
        flags.push('scene-present-departed-overlap-filtered');
      if (presentRaw.some((n) => n !== nfkc(n)) || departedRaw.some((n) => n !== nfkc(n)))
        flags.push('scene-names-nfkc-normalized');
      scene = {
        ...(s.version !== undefined ? { version: s.version as number } : {}),
        turn: s.turn as number,
        present,
        departed,
      };
    }
  }

  if (mind && scene && mind.turn !== scene.turn)
    flags.push(`turn-mismatch mind=${mind.turn} scene=${scene.turn}`);
  return { mind, scene, quarantined, flags, hadMind, hadScene };
}

/** 原位应用到存档对象：无字段不新增键（零迁移）；校验后保留则写回
 * 清洗结果；整字段隔离则删键。隔离条目经回调并入既有 quarantine。 */
export function applyMindSceneMigration(
  state: { mind?: unknown; scene?: unknown },
  quarantine: (kind: string, position: string[], reason: string, raw: unknown) => void,
): string[] {
  if (state.mind === undefined && state.scene === undefined) return [];
  const r = migrateMindScene(state);
  for (const q of r.quarantined) quarantine(q.kind, q.position, q.reason, q.raw);
  if (r.hadMind) {
    if (r.mind) state.mind = r.mind;
    else delete state.mind;
  }
  if (r.hadScene) {
    if (r.scene) state.scene = r.scene;
    else delete state.scene;
  }
  return r.flags;
}
