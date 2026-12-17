// MIND 冲突/隔离持久化与 promote 入口隔离预演（REPORT-065，纯函数
// 零模型调用、不改入参）。口径逐项对实验室源码，不自创：
// - 证据分级：quarantineEvidence.js gradeEvidence 原样移植——
//   A 亲历在场自动放行；B 多源互证（>=2 独立根）/C 弱证据人工
//   裁决；D 无证据/称亲历却不在场/meta-leak/not-structured 永不
//   放行，人工批准也拒。自动放行只有 A。
// - 裁决队列：adjudicationQueue.js——只有 B/C 入队，TTL B50/C30
//   轮，过期=拒绝留痕永不自动批准，过期后裁决拒绝，同 id 重复
//   入队/重复裁决拒绝（幂等 0 增量）。
// - 全链路：adjudicationLink.js——submit 分级后 A 自动 promote、
//   B/C 入队等人工、D 拒绝不入队；decide approve 才 promote
//   入账、reject 留痕；sweep 过期同步隔离区拒绝。
// - promote 入账：quarantine.js gate.promote——经原抽取器入账
//   （extractWire promoteBypass 旗跳污染/未知/冲突三门，在场门
//   逐条拒绝不跳），隔离区永不进投影、不发知识不变。
// - 持久化：held/adjudication 随 mind 热层可选字段（接入评审
//   「adjudication 进 mind bundle、旧 bundle 无字段空队列零迁移」），
//   旧档无字段不补键；坏形状 migrate 只隔离该字段/该条目。
// 与实验室的差异（登记，不静默）：
// 1. 实验室队列 serialize 带 v+sha256 校验和、未知版本整表拒绝；
//    生产无 node:crypto 且已有 migrate 白名单校验，故不带校验和，
//    坏条目逐条隔离（生产降级口径，同 MIND-01 差异 1/2）。
// 2. 实验室隔离区同内容重复计次 count++；此处重复入队 0 增量
//    （回放幂等优先，REPORT-064 双防线口径），count 恒为首次值。
// 3. 实验室 decide 先标 approved 再 promote，promote 失败状态已变；
//    此处先试抽取，入账被在场门等挡下时整步拒绝、条目留 pending
//    （原子性，纯函数可回放）。
// 4. D 级带人工 approve 提交时实验室只拒绝、条目仍 held；此处
//    终态拒绝留痕（防反复拿人工批准试 meta 行），无人工决定的
//    D 提交仍留 held，可补更强证据再分级（meta 永远 D）。
// 5. 条数帽实验室无；此处显式帽（types.ts）：held/裁决条目超帽
//    先淘汰最旧终态条目，pending/held 永不静默淘汰，全满时新
//    入队显式拒绝 cap-exceeded；audit 环形帽超帽丢最旧。
import {
  MIND_ADJUDICATION_CAP,
  MIND_ADJUDICATION_TTL,
  MIND_AUDIT_CAP,
  MIND_HELD_CAP,
  SUPPORTED_MIND_VERSION,
  type MindAdjudicationItem,
  type MindBundleData,
  type MindEvidenceGrade,
  type MindHeldEntry,
  type SceneSnapshot,
} from './types';
import {
  applyExtractDelta,
  extractSettlementDelta,
  factIdOf,
  type MindExtractDelta,
} from './extractWire';

export interface MindEvidence {
  kind?: string;
  by?: string;
  present?: readonly string[];
  roots?: readonly string[];
}

export interface EvidenceGrade {
  grade: MindEvidenceGrade;
  path: 'auto' | 'manual-fast' | 'manual' | 'reject';
  why: string;
}

/** 实验室 gradeEvidence 原样移植（判定顺序与 why 字符串逐字）。 */
export function gradeEvidence(
  entry: { line?: string; reasons?: readonly string[] },
  evidence: MindEvidence = {},
): EvidenceGrade {
  const reasons = entry?.reasons ?? [];
  if (!evidence || !evidence.kind)
    return { grade: 'D', path: 'reject', why: 'no-evidence' };
  if (reasons.includes('meta-leak') || reasons.includes('not-structured'))
    return { grade: 'D', path: 'reject', why: 'meta-or-unstructured-never-promote' };
  if (evidence.kind === 'observe') {
    const present = evidence.present ?? [];
    const witnessInLine = /见证[:：]/.test(entry.line ?? '') &&
      (entry.line!.split(/见证[:：]/)[1] ?? '').includes(evidence.by ?? '\0');
    if (evidence.by && (present.includes(evidence.by) || witnessInLine))
      return { grade: 'A', path: 'auto', why: 'eyewitness-present' };
    return { grade: 'D', path: 'reject', why: 'claimed-observe-but-absent' };
  }
  const roots = [...new Set(evidence.roots ?? [])].filter(Boolean);
  if (roots.length >= 2)
    return { grade: 'B', path: 'manual-fast', why: `independent-roots:${roots.length}` };
  if (['tell', 'document', 'assertion'].includes(evidence.kind))
    return { grade: 'C', path: 'manual', why: 'single-weak-source' };
  return { grade: 'D', path: 'reject', why: 'unknown-evidence-kind' };
}

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

export interface AdjudicateResult<T extends S> {
  state: T;
  ok: boolean;
  reason?: string;
  grade?: MindEvidenceGrade;
  path?: EvidenceGrade['path'];
  why?: string;
  held?: boolean;
  expiresTurn?: number;
  addedFacts: number;
  addedBeliefs: number;
  /** 本次新入队/新过期等条目 id（入队与 sweep 用）。 */
  ids: string[];
  /** 因帽策略被显式拒绝入队的 id。 */
  refusedIds: string[];
}

const base = <T extends S>(state: T): AdjudicateResult<T> => ({
  state, ok: false, addedFacts: 0, addedBeliefs: 0, ids: [], refusedIds: [],
});

const cloneMind = (mind: MindBundleData): MindBundleData =>
  JSON.parse(JSON.stringify(mind)) as MindBundleData;

function ensureMind<T extends S>(state: T, turn: number): { next: T; mind: MindBundleData } {
  const mind = state.mind
    ? cloneMind(state.mind)
    : {
        version: SUPPORTED_MIND_VERSION,
        turn,
        ledger: { facts: [], beliefs: [] },
      };
  mind.turn = Math.max(mind.turn, turn);
  return { next: { ...state, mind }, mind };
}

function pushAudit(mind: MindBundleData, id: string, action: string,
  turn: number, why?: string): void {
  mind.adjudication ??= { items: [], audit: [] };
  mind.adjudication.audit.push({ id, action, turn, ...(why ? { why } : {}) });
  if (mind.adjudication.audit.length > MIND_AUDIT_CAP) {
    // REPORT-274：环形裁剪累计明说，shown+trimmed=曾入册全量；
    // 坏既有计数按 0 不猜，恰帽不带新键。
    const dropped = mind.adjudication.audit.length - MIND_AUDIT_CAP;
    mind.adjudication.audit.splice(0, dropped);
    const prev = mind.adjudication.auditTrimmed;
    mind.adjudication.auditTrimmed =
      (Number.isInteger(prev) && (prev as number) > 0 ? prev as number : 0)
      + dropped;
  }
}

/** 帽策略：先淘汰最旧终态条目腾位；无终态可淘汰返回 -1 拒入。
 * REPORT-275：返回本轮淘汰条数供 evicted 累计明说，不静默丢。 */
function makeRoom<T extends { status: string }>(
  list: T[], cap: number, terminal: readonly string[],
): number {
  let evicted = 0;
  while (list.length >= cap) {
    const idx = list.findIndex((x) => terminal.includes(x.status));
    if (idx < 0) return -1;
    list.splice(idx, 1);
    evicted++;
  }
  return evicted;
}
const bumpEvicted = (prev: number | undefined, add: number): number =>
  (Number.isInteger(prev) && (prev as number) > 0 ? prev as number : 0) + add;

// ---- 隔离/冲突入队持久化（抽取增量 → held）----
/** 把抽取增量的 quarantined/conflicts 落进 mind.held。重复入队
 * （同 id 已存在，含终态）0 增量；无新条目且旧档无 mind 时不
 * 新增键。id 取实验室口径 factIdOf(line)。 */
export function enqueueExtractHeld<T extends S>(
  state: T, delta: MindExtractDelta,
): AdjudicateResult<T> {
  const turn = delta.turnId;
  const incoming: MindHeldEntry[] = [
    ...delta.quarantined.map((q) => ({
      id: factIdOf(q.line),
      kind: 'quarantine' as const,
      line: q.line,
      ...(q.score !== undefined ? { score: q.score } : {}),
      reasons: [...q.reasons],
      count: 1,
      turn,
      status: 'held' as const,
    })),
    ...delta.conflicts.map((c) => ({
      id: factIdOf(c.line),
      kind: 'conflict' as const,
      line: c.line,
      reasons: ['polarity-conflict'],
      count: 1,
      turn,
      status: 'held' as const,
      subject: c.subject,
      predicate: c.predicate,
      existingFactId: c.existingFactId,
      incomingFactId: c.incomingFactId,
    })),
  ];
  const existingIds = new Set((state.mind?.held ?? []).map((h) => h.id));
  const fresh = incoming.filter((e) => !existingIds.has(e.id));
  // 同批内同行重复也只留一条
  const deduped = [...new Map(fresh.map((e) => [e.id, e])).values()];
  if (!deduped.length)
    return { ...base(state), ok: true, reason: 'duplicate-id' };

  const { next, mind } = ensureMind(state, turn);
  mind.held ??= [];
  const ids: string[] = [];
  const refusedIds: string[] = [];
  for (const entry of deduped) {
    const evicted = makeRoom(mind.held, MIND_HELD_CAP,
      ['promoted', 'rejected']);
    if (evicted < 0) {
      refusedIds.push(entry.id);
      continue;
    }
    if (evicted > 0)
      mind.heldEvicted = bumpEvicted(mind.heldEvicted, evicted);
    mind.held.push(entry);
    ids.push(entry.id);
  }
  if (!ids.length)
    return { ...base(state), reason: 'cap-exceeded', refusedIds };
  return { ...base(next), ok: true, ids, refusedIds };
}

// ---- 裁决队列入队（实验室 enqueue）----
export function enqueueAdjudication<T extends S>(
  state: T,
  input: { id: string; grade: string; line: string; why: string; turn: number },
): AdjudicateResult<T> {
  if (!input || typeof input !== 'object')
    return { ...base(state), reason: 'bad-input' };
  if (input.grade !== 'B' && input.grade !== 'C')
    return { ...base(state), reason: 'grade-not-queuable' };
  if ((state.mind?.adjudication?.items ?? []).some((i) => i.id === input.id))
    return { ...base(state), reason: 'duplicate-id' };
  const { next, mind } = ensureMind(state, input.turn);
  mind.adjudication ??= { items: [], audit: [] };
  const evicted = makeRoom(mind.adjudication.items, MIND_ADJUDICATION_CAP,
    ['approved', 'rejected', 'expired']);
  if (evicted < 0)
    return { ...base(state), reason: 'cap-exceeded', refusedIds: [input.id] };
  if (evicted > 0)
    mind.adjudication.itemsEvicted =
      bumpEvicted(mind.adjudication.itemsEvicted, evicted);
  const item: MindAdjudicationItem = {
    id: input.id,
    grade: input.grade,
    line: input.line,
    why: input.why,
    enqueuedTurn: input.turn,
    expiresTurn: input.turn + MIND_ADJUDICATION_TTL[input.grade],
    status: 'pending',
  };
  mind.adjudication.items.push(item);
  return { ...base(next), ok: true, ids: [input.id], expiresTurn: item.expiresTurn };
}

export const pendingAdjudication = (state: S): MindAdjudicationItem[] =>
  (state.mind?.adjudication?.items ?? []).filter((i) => i.status === 'pending');

// ---- promote 入账（经原抽取器，证据已分级/已批准才调用）----
interface PromoteOpts {
  present?: readonly string[];
  knownAgents?: readonly string[];
  protagonist?: string;
}

function promoteHeld<T extends S>(
  state: T, entry: MindHeldEntry, turn: number, opts: PromoteOpts,
): { state: T; ok: boolean; reason?: string; addedFacts: number; addedBeliefs: number } {
  const delta = extractSettlementDelta({
    text: entry.line,
    turnId: turn,
    batchId: `promote:${entry.id}`,
    present: opts.present,
    knownAgents: opts.knownAgents,
    protagonist: opts.protagonist,
    promoteBypass: true,
  }, state.mind);
  if (delta.quarantined.length)
    return {
      state, ok: false, addedFacts: 0, addedBeliefs: 0,
      reason: 'promote-blocked:' + delta.quarantined[0].reasons.join(','),
    };
  const applied = applyExtractDelta(state, delta);
  return {
    state: applied.state,
    ok: true,
    addedFacts: applied.addedFacts,
    addedBeliefs: applied.addedBeliefs + applied.upgradedBeliefs,
  };
}

/** 在已克隆的 next 上把 held 条目标终态并写审计（next.mind 已克隆）。 */
function settleHeld(mind: MindBundleData, id: string,
  status: 'promoted' | 'rejected', action: string, turn: number, why: string): void {
  const entry = mind.held?.find((h) => h.id === id);
  if (entry) entry.status = status;
  pushAudit(mind, id, action, turn, why);
}

// ---- submit：分级 → A 自动 / B·C 入队 / D 拒绝（实验室 link.submit）----
export function submitEvidence<T extends S>(
  state: T, id: string, evidence: MindEvidence, turn: number,
  opts: PromoteOpts & { manualDecision?: 'approve' | 'reject' } = {},
): AdjudicateResult<T> {
  const entry = state.mind?.held?.find((h) => h.id === id);
  if (!entry || entry.status !== 'held')
    return { ...base(state), reason: 'not-held' };
  const g = gradeEvidence(entry, evidence);
  const graded = { grade: g.grade, path: g.path, why: g.why };

  if (g.path === 'reject') {
    // D 永不放行：人工 approve 也拒并终态留痕；无人工决定留 held
    // 可补证据，但分级审计照记（实验室 gate audit 口径）。
    const { next, mind } = ensureMind(state, turn);
    pushAudit(mind, id, 'grade', turn, `${g.grade}:${g.why}`);
    const heldEntry = mind.held!.find((h) => h.id === id)!;
    heldEntry.grade = g.grade;
    heldEntry.why = g.why;
    if (opts.manualDecision === 'approve')
      settleHeld(mind, id, 'rejected', 'reject', turn,
        `${g.grade}-manual-approve-refused:${g.why}`);
    return { ...base(next), ...graded, reason: g.why,
      held: opts.manualDecision !== 'approve' };
  }

  if (g.path === 'auto') {
    const promoted = promoteHeld(state, entry, turn, opts);
    if (!promoted.ok)
      return { ...base(state), ...graded, reason: promoted.reason, held: true };
    const { next, mind } = ensureMind(promoted.state, turn);
    pushAudit(mind, id, 'grade', turn, `${g.grade}:${g.why}`);
    const heldEntry = mind.held!.find((h) => h.id === id)!;
    heldEntry.grade = g.grade;
    heldEntry.why = g.why;
    settleHeld(mind, id, 'promoted', 'promote', turn,
      `A:${g.why}:${evidence.by}`);
    // 已在裁决队列的条目被 A 证据升级放行：队列同步终态防重复裁决
    const item = mind.adjudication?.items.find(
      (i) => i.id === id && i.status === 'pending');
    if (item) {
      item.status = 'approved';
      item.decidedTurn = turn;
      pushAudit(mind, id, 'approved', turn, `A:${g.why}`);
    }
    return { ...base(next), ...graded, ok: true,
      addedFacts: promoted.addedFacts, addedBeliefs: promoted.addedBeliefs };
  }

  // B/C：入队等人工（已在队 = 重复提交 0 增量）
  if ((state.mind?.adjudication?.items ?? []).some((i) => i.id === id))
    return { ...base(state), ...graded, reason: 'duplicate-id', held: true };
  const queued = enqueueAdjudication(state,
    { id, grade: g.grade, line: entry.line, why: g.why, turn });
  if (!queued.ok)
    return { ...queued, ...graded, held: true };
  const mind = queued.state.mind!;
  pushAudit(mind, id, 'grade', turn, `${g.grade}:${g.why}`);
  const heldEntry = mind.held!.find((h) => h.id === id)!;
  heldEntry.grade = g.grade;
  heldEntry.why = g.why;
  return { ...queued, ...graded, ok: false, reason: 'awaiting-manual',
    held: true };
}

// ---- decide：approve 才 promote / reject 留痕（实验室 link.decide）----
export function decideAdjudication<T extends S>(
  state: T, id: string, decision: 'approve' | 'reject', turn: number,
  opts: PromoteOpts = {},
): AdjudicateResult<T> {
  const item = (Array.isArray(state.mind?.adjudication?.items)
    ? state.mind.adjudication.items : []).find((i) => i && i.id === id);
  if (!item) return { ...base(state), reason: 'unknown-id' };
  if (item.status !== 'pending')
    return { ...base(state), reason: 'already-' + item.status };
  if (turn > item.expiresTurn) {
    const swept = sweepAdjudication(state, turn);
    return { ...swept, ok: false, reason: 'expired-before-decision' };
  }
  const entry = state.mind?.held?.find((h) => h.id === id);

  if (decision === 'approve') {
    // 防御纵深：D/meta 条目即便混进队列，人工批准也拒并终态留痕
    const neverPromote =
      (item.grade as string) !== 'B' && (item.grade as string) !== 'C' ||
      entry?.reasons.includes('meta-leak') ||
      entry?.reasons.includes('not-structured') ||
      entry?.grade === 'D';
    if (neverPromote || !entry || entry.status !== 'held') {
      const { next, mind } = ensureMind(state, turn);
      const it = mind.adjudication!.items.find((i) => i.id === id)!;
      it.status = 'rejected';
      it.decidedTurn = turn;
      pushAudit(mind, id, 'rejected', turn,
        neverPromote ? 'never-promote' : 'not-held');
      if (entry?.status === 'held')
        settleHeld(mind, id, 'rejected', 'reject', turn, 'never-promote');
      return { ...base(next), reason: neverPromote ? 'never-promote' : 'not-held' };
    }
    const promoted = promoteHeld(state, entry, turn, opts);
    if (!promoted.ok)
      return { ...base(state), reason: promoted.reason, held: true };
    const { next, mind } = ensureMind(promoted.state, turn);
    const it = mind.adjudication!.items.find((i) => i.id === id)!;
    it.status = 'approved';
    it.decidedTurn = turn;
    pushAudit(mind, id, 'approved', turn, `${item.grade}-manual:${item.why}`);
    settleHeld(mind, id, 'promoted', 'promote', turn,
      `${item.grade}-manual:${item.why}`);
    return { ...base(next), ok: true, grade: item.grade,
      addedFacts: promoted.addedFacts, addedBeliefs: promoted.addedBeliefs };
  }

  const { next, mind } = ensureMind(state, turn);
  const it = mind.adjudication!.items.find((i) => i.id === id)!;
  it.status = 'rejected';
  it.decidedTurn = turn;
  pushAudit(mind, id, 'rejected', turn, 'manual-reject');
  if (entry?.status === 'held')
    settleHeld(mind, id, 'rejected', 'reject', turn, 'manual-reject');
  return { ...base(next), ok: true, grade: item.grade };
}

// ---- sweep：过期拒绝留痕，永不自动批准（实验室 link.sweep）----
export function sweepAdjudication<T extends S>(
  state: T, turn: number,
): AdjudicateResult<T> {
  if (!Number.isInteger(turn) || turn < 0)
    return { ...base(state), reason: 'bad-turn' };
  const expiring = (Array.isArray(state.mind?.adjudication?.items)
    ? state.mind.adjudication.items : []).filter(
    (i) => i && i.status === 'pending' && turn > i.expiresTurn);
  if (!expiring.length) return { ...base(state), ok: true };
  const { next, mind } = ensureMind(state, turn);
  const ids: string[] = [];
  for (const item of mind.adjudication!.items) {
    if (item.status !== 'pending' || turn <= item.expiresTurn) continue;
    item.status = 'expired';
    ids.push(item.id);
    pushAudit(mind, item.id, 'expire-reject', turn);
    const entry = mind.held?.find((h) => h.id === item.id);
    if (entry?.status === 'held')
      settleHeld(mind, item.id, 'rejected', 'reject', turn,
        'adjudication-expired');
  }
  return { ...base(next), ok: true, ids };
}
