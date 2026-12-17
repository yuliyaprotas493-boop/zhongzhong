/**
 * W-C6-WIRE：情境快照接线胶水（只读投影进引擎请求 + 候选保存前污染门）。
 *
 * 只做两件事，不碰其余写入口（逐条接管留给下一波）：
 * ① 每圈发请求前，从 GameState 组装只读情境快照（assembleSituation +
 *    1200 字原子预算），失败返回 null、请求照常走旧路；
 * ② 候选保存前，对引擎自断的事实主张过 checkWrite('before-candidate-save')，
 *    不过门就失败闭合；模型推断只记事实级否决 verdict，不静默升级为事实。
 *
 * 诚实边界（见接线报告）：
 * - 快照只带定位符 + 摘要行，不写回 GameState、不进存档；空不代表不存在。
 * - 门只否决、不许可：事实主张只认“玩家输入”这一条引擎自证的主张；
 *   模型新增/改写的事件/卷宗/角色条目以 Hypothesis 标注随候选落盘
 *   （trust+原文行号，工具产生带 callId；见 annotations.ts），
 *   成功写工具的参数脱敏限额后同账落盘——标注只记出处，
 *   不把推断升级为事实，逐条接管仍是后续的事。
 * - 摘要/历史指纹没有可核的指纹字段，不进快照；gameTime 无可靠来源，不进快照。
 */
import { assembleSituation, type Claim, type Situation, type SituationInput, type SourceRef } from './situation';
import { checkWrite } from './gate';
import { budgetSituation, SITUATION_LIMIT, type AtomicItem, type BudgetedSituation } from './budget';
import type { GameState, InferenceAnnotation } from '../../types';
import {
  annotationTrustFor, makeModelAnnotation, makeToolAnnotation,
  type ToolAnnotationInput,
} from './annotations';
import { truncExcerpt } from '../mind/omittedNote';
import { purgePendingHistory } from '../history/pending';

export interface SituationWireOptions {
  /** 本轮玩家输入原文。 */
  text: string;
  /** 存档槽 id（引擎 opts.slotId，缺省 'default'）。 */
  slotId: string;
  /** 本次尝试 id（引擎 reqId，attempt-local）。 */
  attemptId: string;
  /** 本圈可用工具名（getTurnTools 快照）。 */
  toolNames?: readonly string[];
  /** 本圈工具权限范围（directToolScopes）。 */
  directScopes?: readonly { name: string; scope: string }[];
  /** 本轮模型原文：字段出处核对（协议块在原文里才算有出处）。 */
  raw?: string;
  /** 本轮成功写工具调用（callId+参数）：标注落盘与事件出处匹配。 */
  toolCalls?: readonly ToolAnnotationInput[];
}

export interface SituationSnapshot {
  situation: Situation;
  budgeted: BudgetedSituation;
}

// REPORT-222：字符截断报未列字数，不只加省略号。
const truncate = (value: string, max: number): string => truncExcerpt(value, max);

/** 从 GameState 组装 SituationInput：只读定位符，不改 state，不造证据。 */
export function buildSituationInput(state: GameState, opts: SituationWireOptions): SituationInput {
  const revision = state.messages.length;
  const lastUserIndex = (() => {
    for (let i = state.messages.length - 1; i >= 0; i--) {
      if (state.messages[i]?.role === 'user') return i;
    }
    return -1;
  })();
  const playerSource: SourceRef | null = lastUserIndex >= 0
    ? { sourceType: 'user-message', sourceRef: `msg:${lastUserIndex}`, revision: String(revision), visibility: 'visible', verification: 'unverified' }
    : null;
  // REPORT-221：预截先算全量，未列数随快照尾行明说，不静默。
  const activeAll = (state.eventLog?.events ?? [])
    .filter(event => (event.status ?? 'active') === 'active');
  const events = activeAll
    .slice(-12)
    .map(event => ({
      id: event.id,
      status: 'active',
      summary: truncate(event.summary ?? '', 120),
      origin: event.source,
      source: { sourceType: 'event-log', sourceRef: `event:${event.id}`, revision: String(event.turn), visibility: 'visible' as const, verification: 'unverified' as const },
    }));
  const openAll = (state.openItems ?? [])
    .filter(item => item.status === 'open');
  const constraints = openAll
    .slice(-10)
    .map(item => ({
      id: `open:${item.id}`,
      kind: item.kind,
      text: truncate(item.text ?? '', 120),
      source: { sourceType: 'open-item', sourceRef: `open:${item.id}`, revision: String(item.createdRound), visibility: 'visible' as const, verification: 'unverified' as const },
    }));
  const scopeByName = new Map((opts.directScopes ?? []).map(scope => [scope.name, scope.scope]));
  const capabilities = (opts.toolNames ?? []).slice(0, 30).map(name => ({
    id: name,
    scope: scopeByName.get(name) ?? 'unknown',
    source: { sourceType: 'tool', sourceRef: `tool:${name}`, revision: '1', visibility: 'visible' as const, verification: 'unverified' as const },
  }));
  return {
    saveId: opts.slotId || null,
    turnId: { id: opts.attemptId, kind: 'attempt-local' },
    revision,
    playerIntent: {
      raw: truncate((opts.text || '').trim(), 200),
      source: playerSource,
      classification: playerSource ? 'explicit' : 'unknown',
      confidence: playerSource ? 'C1' : 'C0',
    },
    constraints,
    activeEvents: events,
    availableCapabilities: capabilities,
    omitted: {
      constraints: Math.max(0, openAll.length - constraints.length),
      activeEvents: Math.max(0, activeAll.length - events.length),
      availableCapabilities: Math.max(0, (opts.toolNames ?? []).length - capabilities.length),
    },
  };
}

/** 快照行：每行自带信任级标签与来源；原子行，预算只整行取舍、不切行。 */
export function situationLines(
  situation: Situation,
  trustForTarget?: (target: string) => InferenceAnnotation['trust'] | undefined,
): AtomicItem[] {
  const items: AtomicItem[] = [
    { id: 'situation-heading', line: '# 当前局势（程序快照，只读；带信任级，未验证内容不得当事实）', priority: 'core' },
    {
      id: 'player-intent',
      // 原文只从本轮 user 消息传入；本地快照保留出处，不在 system 重放未核实的玩家文本。
      line: situation.playerIntent.raw ? '[玩家输入] 以本轮用户消息为准，意图不等于已发生的事实。' : '[玩家输入] 本轮无输入。',
      priority: 'core',
    },
  ];
  for (const item of situation.constraints ?? []) {
    const label = item.kind === 'hook' ? '钩子' : item.kind === 'promise' ? '承诺' : '未了结事项';
    items.push({
      id: item.id,
      line: `[Hypothesis] 未了结${label}（来源:模型摘要，未独立验证）：${item.text ?? item.id}`,
      priority: 'inference',
    });
  }
  // REPORT-221：预截尾行 core 级，预算裁行时明说本身不被静默裁掉；
  // 预算再裁展示行由 budgetSituation 裁剪标记补真数。
  if ((situation.omitted?.constraints ?? 0) > 0) {
    items.push({ id: 'omitted-constraints', line: `[Unknown] 另有${situation.omitted!.constraints}条未了结事项未列，勿当不存在`, priority: 'core' });
  }
  for (const event of situation.activeEvents ?? []) {
    // 已落盘标注优先（出处账），无标注才按 origin 猜（旧档事件）。
    const label = trustForTarget?.(`event:${event.id}`)
      ?? (event.origin === 'auto' ? 'Supported Inference' : 'Hypothesis');
    const note = label === 'Supported Inference'
      ? '系统生成，未独立核对' : '模型记录，未独立验证';
    items.push({
      id: `event:${event.id}`,
      line: `[${label}] 事件（来源:事件日志，${note}）｜${event.summary ?? event.id}｜状态:${event.status}`,
      priority: 'inference',
    });
  }
  if ((situation.omitted?.activeEvents ?? 0) > 0) {
    items.push({ id: 'omitted-events', line: `[Unknown] 另有${situation.omitted!.activeEvents}条活跃事件未列，勿当不存在`, priority: 'core' });
  }
  for (const capability of situation.availableCapabilities ?? []) {
    items.push({
      id: `capability:${capability.id}`,
      line: `[Unknown] 可用能力 ${capability.id}（范围:${capability.scope}）`,
      priority: 'background',
    });
  }
  if ((situation.omitted?.availableCapabilities ?? 0) > 0) {
    items.push({ id: 'omitted-capabilities', line: `[Unknown] 另有${situation.omitted!.availableCapabilities}项可用能力未列，勿当不存在`, priority: 'core' });
  }
  if (!(situation.constraints ?? []).length && !(situation.activeEvents ?? []).length) {
    items.push({
      id: 'situation-empty',
      line: '[Unknown] 当前局势：无在册活跃事件、无未了结事项（空不代表不存在）',
      priority: 'background',
    });
  }
  return items;
}

/**
 * 组装只读快照并做 1200 字原子预算。任何一步抛错都返回 null——
 * 调用方（引擎）按“快照缺席”走旧路，不拦请求。
 */
export function assembleSituationSnapshot(state: GameState, opts: SituationWireOptions): SituationSnapshot | null {
  try {
    const situation = assembleSituation(buildSituationInput(state, opts));
    const budgeted = budgetSituation(
      situationLines(situation, target => annotationTrustFor(state, target)),
      SITUATION_LIMIT);
    return { situation, budgeted };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 候选保存前污染门
// ---------------------------------------------------------------------------

/**
 * 真门（2026-12-15）：出处 + 不变量，字段级回滚保正文。
 *
 * 旧门只问一条自证的玩家输入主张（恒真），模型新增只记 verdict 不拦。
 * 真门口径：
 * - 玩家/程序确定性写入放行；模型块/工具新断言放行但记推断标注；
 * - 违规（不变量破坏、终态复活、append-only 被改删、危险键、越界）
 *   与无出处变更（解析器专属字段变了、原文却没有对应协议块）
 *   只回滚该字段/条目到基线，正文 raw 与 messages 永不触碰；
 * - 存量违规（基线已有）不翻旧账，只修本轮 diff 引入的；
 * - gate 纯函数产出回滚计划，engine 在克隆 working 前单次应用，
 *   结算/登记/发布随后在回滚后的候选上派生，不分叉。
 * 标注与工具参数随候选同批落盘（annotations.ts，门后追加）。
 */

/** 受管字段：门比对与回滚的范围（messages 只查前缀指纹，不克隆）。 */
export const CANDIDATE_MANAGED_FIELDS = [
  'phase', 'ended', 'step', 'genre', 'mechanism',
  'character', 'stats', 'lastDeltas', 'dash', 'chronicle',
  'chronicleTurns', 'caseFactsOmittedChars', 'decisions',
  'openItems', 'openItemsNextId', 'openItemsEvicted',
  'cultivation', 'ledger', 'pledges', 'eventLog', 'gameTime',
  'historySummaries', 'mind', 'scene', 'timeline',
  'modelPlan', 'inspirations', 'tujian', 'lastCrisis',
  'inferenceAnnotations', 'inferenceAnnotationsOmitted',
] as const;
export type CandidateManagedField = typeof CANDIDATE_MANAGED_FIELDS[number];

export interface CandidateBaseline {
  eventIds: ReadonlySet<string>;
  chronicleKeys: ReadonlySet<string>;
  characterKeys: ReadonlySet<string>;
  /** 受管字段的基线值深克隆（回滚目标）。 */
  values: Partial<Record<CandidateManagedField, unknown>>;
  /** 基线消息前缀指纹（历史不可变检查）。 */
  messageFingerprints: readonly string[];
}

const cloneValue = <T,>(value: T): T => {
  if (value === undefined) return value;
  try { return structuredClone(value); } catch { return JSON.parse(JSON.stringify(value)) as T; }
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length
      && a.every((item, i) => deepEqual(item, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return keysA.length === keysB.length
      && keysA.every(key => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

const messageFingerprint = (message: GameState['messages'][number]): string =>
  `${message.role}\u0000${message.id ?? ''}\u0000${message.turnId ?? ''}\u0000${message.round ?? ''}\u0000${message.content}`;

/** 自动重试、部分保存和完整提交都以首次发送的消息为准，不能就地换成另一轮。 */
export function hasOriginalMessagePrefix(state: GameState, baseline: CandidateBaseline): boolean {
  const messages = state.messages ?? [];
  return messages.length >= baseline.messageFingerprints.length
    && baseline.messageFingerprints.every((fingerprint, i) =>
      !!messages[i] && messageFingerprint(messages[i]) === fingerprint);
}

/** 尝试开始时的基线：键集（推断计数）+ 受管字段值（回滚）+ 消息指纹。 */
export function snapshotCandidateBaseline(state: GameState): CandidateBaseline {
  const values: CandidateBaseline['values'] = {};
  for (const field of CANDIDATE_MANAGED_FIELDS) {
    values[field] = cloneValue((state as unknown as Record<string, unknown>)[field]);
  }
  return {
    eventIds: new Set((state.eventLog?.events ?? []).map(event => event.id)),
    chronicleKeys: new Set(Object.keys(state.chronicle ?? {})),
    characterKeys: new Set(Object.keys(state.character ?? {})),
    values,
    messageFingerprints: (state.messages ?? []).map(messageFingerprint),
  };
}

/** 本轮用户消息入列后把它的指纹钉进基线：基线拍在 push 前，
 *  不钉则删/改本轮用户消息落在前缀后缀逃门（首 attempt 与自动重试同病）。
 *  只追加这一条，不重拍全量指纹——首 attempt 的历史改写不许洗白。 */
export function extendCandidateBaselineWithMessage(
  baseline: CandidateBaseline,
  message: GameState['messages'][number],
): CandidateBaseline {
  return { ...baseline, messageFingerprints: [...baseline.messageFingerprints, messageFingerprint(message)] };
}

export interface CandidateViolation {
  /** 字段路径，如 stats.health / chronicle.大事记 / eventLog:<id>。 */
  path: string;
  code: string;
  reason: string;
}

export interface CandidateRollbackOp {
  field: CandidateManagedField;
  /** 记录型字段的子键；缺省为整字段。 */
  key?: string;
  action: 'restore' | 'delete';
  value?: unknown;
}

export interface CandidateGateResult {
  /** 历史前缀等不可字段回滚的破坏才为 false；违规字段走回滚不丢正文。 */
  factAllowed: boolean;
  deniedReasons: string[];
  inferenceDenied: { id: string; reason: string }[];
  inferenceLabelled: number;
  inferenceOmitted: number;
  /** 本轮引入的违规（已进回滚计划）。 */
  violations: CandidateViolation[];
  /** 字段级回滚计划（不截断）；engine 单次应用到候选。 */
  rollbackPlan: CandidateRollbackOp[];
  /** 本轮推断标注（模型块+写工具参数）：engine 门后追加进候选同批落盘。 */
  annotations: InferenceAnnotation[];
}

export interface CandidateGateOptions {
  /** pre-settlement=引擎结算前首门（缺省）；post-done=onDone 后处理二道终检；
   *  partial=中断轮抢救保存（同 pre 口径，raw 截到最后闭合行）；
   *  meta=场外轮（全部受管字段冻结，raw 不看出处，标注恒空）。 */
  stage?: 'pre-settlement' | 'post-done' | 'partial' | 'meta';
  /** post-done 累计量基线（本轮尝试开始）：stats 单轮 Δ 对它量。 */
  originBaseline?: CandidateBaseline;
  /** post-done 时 historySummaries 只许写这一键。 */
  assistantIndex?: number;
}

const MAX_INFERENCE_CLAIMS = 20;
const DANGER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const STAT_KEYS = ['health', 'wealth', 'mood', 'wisdom', 'bond'] as const;
const EVENT_KIND_SET = new Set([
  'relief', 'promise', 'item_transfer', 'betrayal', 'relationship',
  'desire', 'death', 'quest', 'foreshadow', 'world',
]);
const LEDGER_KIND_SET = new Set([
  'income', 'expense', 'debt', 'credit', 'repay', 'adjust',
]);

/**
 * 解析器专属字段的出处块：字段变了、原文没有对应块 = 无出处变更。
 * 工具可写字段（stats/cultivation/eventLog/tujian/modelPlan/
 * inspirations）不在此表——工具出处靠 callId+参数标注账核对。
 */
const PROVENANCE_BLOCKS: Partial<Record<CandidateManagedField, RegExp>> = {
  character: /\[角色\]/,
  chronicle: /\[(?:卷宗|卷宗删|勘误)\]/,
  chronicleTurns: /\[(?:卷宗|卷宗删|勘误)\]/,
  caseFactsOmittedChars: /\[(?:卷宗|卷宗删|勘误)\]/,
  dash: /\[(?:背包|关系)\]/,
  ledger: /\[(?:账|货币)\]/,
  gameTime: /\[时\]/,
  ended: /\[终\]/,
};

/** 门前不该被任何本轮写入者触碰的字段（结算/onDone 在门后写）。 */
const PRE_GATE_FROZEN: readonly CandidateManagedField[] = [
  'openItems', 'openItemsNextId', 'openItemsEvicted', 'pledges',
  'historySummaries', 'mind', 'scene', 'timeline', 'lastCrisis',
  // 标注账只许门后由 engine 追加，模型/工具/结算不得直写伪造出处。
  'inferenceAnnotations', 'inferenceAnnotationsOmitted',
];

/** onDone 后处理合法写 openItems/historySummaries/mind，终检只冻结其余；
 *  放行字段在 repairCandidate 里逐条校验，不盲放。 */
const POST_DONE_FROZEN: readonly CandidateManagedField[] = [
  'pledges', 'scene', 'timeline', 'lastCrisis',
  'inferenceAnnotations', 'inferenceAnnotationsOmitted',
];

function playerInputClaim(state: GameState, opts: SituationWireOptions): Claim | null {
  const revision = state.messages.length;
  let lastUserIndex = -1;
  for (let i = state.messages.length - 1; i >= 0; i--) {
    if (state.messages[i]?.role === 'user') { lastUserIndex = i; break; }
  }
  if (lastUserIndex < 0) return null;
  return {
    id: `player-input:${lastUserIndex}`,
    proposition: `玩家输入：${truncate((opts.text || '').trim(), 200)}`,
    subject: 'player',
    perspective: 'player',
    trust: 'Confirmed',
    evidence: [{
      sourceType: 'user-message',
      sourceRef: `msg:${lastUserIndex}`,
      revision: String(revision),
      visibility: 'visible',
      verification: 'verified',
    }],
    counterEvidence: [],
    generatedAt: new Date().toISOString(),
    scope: `slot:${opts.slotId}`,
    invalidated: false,
    cognition: 'truth',
  };
}

const escapeRegExp = (text: string): string =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 本轮推断主张 + 落盘标注：值级 diff（新键+改值），不截断标注
 * （20 帽只留 claim 检查/日志层）。行号只认精确协议行
 * （块标记+键/册名），事件不拿摘要搜行——工具事件带 callId，
 * [果] 事件认 [果] 行，auto 事件程序派生仍 Hypothesis 不升级。
 */
function inferenceClaims(
  state: GameState,
  baseline: CandidateBaseline,
  opts: SituationWireOptions,
): { claims: Claim[]; omitted: number; annotations: InferenceAnnotation[] } {
  const claims: Claim[] = [];
  const annotations: InferenceAnnotation[] = [];
  const add = (
    id: string,
    proposition: string,
    subject: string,
    linePatterns?: readonly RegExp[],
    tool?: ToolAnnotationInput,
  ) => {
    claims.push({
      id, proposition, subject, perspective: 'model', trust: 'Hypothesis',
      evidence: [], counterEvidence: [],
      generatedAt: new Date().toISOString(), scope: 'candidate', invalidated: false,
    });
    annotations.push(makeModelAnnotation({
      target: id, proposition, attemptId: opts.attemptId, raw: opts.raw,
      linePatterns,
      ...(tool ? { callId: tool.callId, toolName: tool.toolName } : {}),
    }));
  };
  const parseArgs = (call: ToolAnnotationInput): Record<string, unknown> | null => {
    let args: unknown = call.args;
    if (typeof args === 'string') {
      try { args = JSON.parse(args); } catch { return null; }
    }
    return isPlainObject(args) ? args : null;
  };
  const toolBySummary = new Map<string, ToolAnnotationInput>();
  for (const call of opts.toolCalls ?? []) {
    const args = parseArgs(call);
    const summary = typeof args?.summary === 'string' ? args.summary.trim() : '';
    if (summary && !toolBySummary.has(summary)) toolBySummary.set(summary, call);
  }
  for (const event of state.eventLog?.events ?? []) {
    if (baseline.eventIds.has(event.id)) continue;
    const tool = toolBySummary.get((event.summary ?? '').trim());
    add(`event:${event.id}`, `事件：${truncate(event.summary ?? '', 120)}`, 'world',
      tool ? undefined : [/^\s*(?:[-*]\s*)?\[果\]/], tool);
  }
  const baseChronicle = isPlainObject(baseline.values.chronicle)
    ? baseline.values.chronicle as Record<string, unknown> : {};
  for (const key of Object.keys(state.chronicle ?? {})) {
    const value = state.chronicle[key] ?? '';
    if (deepEqual(value, baseChronicle[key])) continue;
    const keyRe = escapeRegExp(key);
    let proposition = `卷宗 ${key}：${truncate(value, 120)}`;
    if (key === '大事记' && typeof baseChronicle[key] === 'string') {
      const baseLines = new Set((baseChronicle[key] as string).split('\n'));
      const added = value.split('\n').filter(line => line && !baseLines.has(line));
      if (added.length) proposition = `大事记新增：${truncate(added.join('；'), 120)}`;
    }
    add(`chronicle:${key}`, proposition, 'world', [
      new RegExp(`\\[卷宗(?:删)?\\]\\s*${keyRe}\\s*(?:::|：|:|=)`),
      new RegExp(`(?:^|\\|)卷宗(?:删)?\\|${keyRe}\\|`),
      ...(key === '大事记'
        ? [/\[报\]/, /(?:^|\|)(?:决定|承诺|钩子|兑现|作废)\|/] : []),
    ]);
  }
  const baseCharacter = isPlainObject(baseline.values.character)
    ? baseline.values.character as Record<string, unknown> : {};
  for (const key of Object.keys(state.character ?? {})) {
    if (deepEqual(state.character[key], baseCharacter[key])) continue;
    const keyRe = escapeRegExp(key);
    add(`character:${key}`,
      `角色 ${key}：${truncate(String(state.character[key] ?? ''), 120)}`,
      'character', [
        new RegExp(`\\[角色\\]\\s*${keyRe}\\s*(?:::|：|:|=)`),
        new RegExp(`(?:^|\\|)名籍\\|${keyRe}\\|`),
      ]);
  }
  const baseTujian = baseline.values.tujian as { entries?: unknown } | undefined;
  const baseEntries = isPlainObject(baseTujian?.entries)
    ? baseTujian.entries as Record<string, unknown> : {};
  for (const [name, entry] of Object.entries(state.tujian?.entries ?? {})) {
    if (name in baseEntries) continue;
    const tool = (opts.toolCalls ?? []).find(call => parseArgs(call)?.name === name);
    add(`person:${name}`,
      `登场 ${name}：${truncate(String((entry as { desc?: unknown })?.desc ?? ''), 120)}`,
      'character',
      tool ? undefined : [new RegExp(`(?:^|\\|)登场\\|${escapeRegExp(name)}\\|`)],
      tool);
  }
  const baseOpenIds = new Set(
    (Array.isArray(baseline.values.openItems) ? baseline.values.openItems : [])
      .filter(isPlainObject).map(item => item.id));
  for (const item of state.openItems ?? []) {
    if (baseOpenIds.has(item.id)) continue;
    add(`open:${item.id}`,
      `未了结${item.kind === 'hook' ? '钩子' : '承诺'}：${truncate(item.text ?? '', 120)}`,
      'world', [/\[摘要\]/, /(?:^|\|)(?:承诺|钩子)\|/]);
  }
  return {
    claims: claims.slice(0, MAX_INFERENCE_CLAIMS),
    omitted: Math.max(0, claims.length - MAX_INFERENCE_CLAIMS),
    annotations,
  };
}

type ManagedRecord = Partial<Record<CandidateManagedField, unknown>>;

function repairCandidate(
  state: GameState,
  baseline: CandidateBaseline,
  opts: SituationWireOptions,
  gateOpts: CandidateGateOptions = {},
): { repaired: ManagedRecord; violations: CandidateViolation[] } {
  const postDone = gateOpts.stage === 'post-done';
  const metaFrozen = gateOpts.stage === 'meta';
  // partial 未闭合尾行没被解析器结算，不许冒充出处：raw 截到最后换行。
  if (gateOpts.stage === 'partial' && opts.raw !== undefined) {
    const cut = opts.raw.lastIndexOf('\n');
    opts = { ...opts, raw: cut >= 0 ? opts.raw.slice(0, cut + 1) : '' };
  }
  const violations: CandidateViolation[] = [];
  const repaired: ManagedRecord = {};
  for (const field of CANDIDATE_MANAGED_FIELDS) {
    repaired[field] = cloneValue((state as unknown as Record<string, unknown>)[field]);
  }
  const base = baseline.values;
  const restoredWhole = new Set<CandidateManagedField>();
  const violate = (path: string, code: string, reason: string) =>
    violations.push({ path, code, reason });
  const restoreField = (field: CandidateManagedField, code: string, reason: string) => {
    if (deepEqual(repaired[field], base[field])) return;
    repaired[field] = cloneValue(base[field]);
    restoredWhole.add(field);
    violate(field, code, reason);
  };

  // 出处层：门前冻结字段被改、解析器专属字段无对应协议块 → 整字段回滚。
  for (const field of metaFrozen ? CANDIDATE_MANAGED_FIELDS
    : postDone ? POST_DONE_FROZEN : PRE_GATE_FROZEN) {
    if (!deepEqual(repaired[field], base[field])) {
      restoreField(field, metaFrozen ? 'meta-frozen' : postDone ? 'post-done-frozen' : 'pre-gate-frozen',
        metaFrozen
          ? `${field} 在场外轮被改动（场外与剧情隔离，受管字段全冻结），已回滚`
          : postDone
            ? `${field} 在 onDone 后处理被改动（该字段后处理不许写），已回滚`
            : `${field} 在结算前被改动（该字段只许结算/后处理写），已回滚`);
    }
  }
  if (!metaFrozen && opts.raw !== undefined) {
    for (const [field, block] of Object.entries(PROVENANCE_BLOCKS) as
      [CandidateManagedField, RegExp][]) {
      if (deepEqual(repaired[field], base[field])) continue;
      // 终检出处修正：ledger 只追加 pending（missed 回响）不算入账，
      // 豁免 [账] 出处；chronicle 大事记可经 [报]/竖线行追加。
      if (postDone && field === 'ledger') {
        const next = repaired.ledger as { entries?: unknown } | undefined;
        const prev = base.ledger as { entries?: unknown } | undefined;
        if (isPlainObject(next) && deepEqual(next.entries, prev?.entries)) continue;
      }
      const pattern = postDone && (field === 'chronicle' || field === 'chronicleTurns')
        ? /\[(?:卷宗|卷宗删|勘误|报)\]|(?:^|\n)\s*(?:决定|承诺|钩子|兑现|作废)\|/
        : block;
      if (!pattern.test(opts.raw)) {
        restoreField(field, 'no-provenance',
          `${field} 已变更但原文没有对应协议块，无出处，已回滚`);
      }
    }
  }

  // 生命周期：genre/mechanism 本轮不可变；ended 不可复活；phase 不可倒退。
  for (const field of ['genre', 'mechanism'] as const) {
    if (!deepEqual(repaired[field], base[field])) {
      restoreField(field, 'immutable', `${field} 本轮不可变更，已回滚`);
    }
  }
  const phaseRank = (phase: unknown) =>
    phase === 'character' ? 0 : phase === 'life' ? 1 : phase === 'ended' ? 2 : -1;
  if (base.ended === true && repaired.ended !== true) {
    repaired.ended = true;
    violate('ended', 'terminal-revive', '已终局不可复活，ended 已恢复');
  }
  if (phaseRank(repaired.phase) < 0
    || phaseRank(repaired.phase) < phaseRank(base.phase)) {
    repaired.phase = base.phase;
    violate('phase', 'phase-regress', 'phase 倒退或非法，已恢复');
  }
  if (repaired.phase === 'ended' && repaired.ended !== true
    && base.ended !== true && base.phase !== 'ended') {
    repaired.phase = base.phase;
    violate('phase', 'half-ending', '终局只写了 phase 未写 ended，整组已回滚');
  }
  if (repaired.ended === true && repaired.phase !== 'ended'
    && base.ended !== true) {
    // [终] 同批写 ended+phase；只写其一是半截终局，整组回滚保正文。
    repaired.ended = base.ended;
    repaired.phase = base.phase;
    violate('ended', 'half-ending', '终局只写了 ended 未写 phase，整组已回滚');
  }
  if (typeof repaired.step !== 'number' || !Number.isSafeInteger(repaired.step)
    || (typeof base.step === 'number' && repaired.step < base.step)) {
    repaired.step = base.step;
    violate('step', 'step-invalid', 'step 非法或倒退，已恢复');
  }

  // stats：五维键、0–100、人生轮单轮变化 ≤15（与 [状]/工具钳制同口径）。
  if (!restoredWhole.has('stats')) {
    if (!isPlainObject(repaired.stats)) {
      restoreField('stats', 'shape', 'stats 不是记录，已回滚');
    } else {
      const baseStats = isPlainObject(base.stats) ? base.stats : {};
      // 终检累计量：Δ 对本轮 origin 基线量（门前 +15、尾行再 +15 查得出），
      // 回滚目标仍是门后基线值，不把合法结算一起退掉。
      const originStats = postDone && isPlainObject(gateOpts.originBaseline?.values.stats)
        ? gateOpts.originBaseline.values.stats as Record<string, unknown> : baseStats;
      for (const key of Object.keys(repaired.stats)) {
        const value = repaired.stats[key];
        const baseValue = baseStats[key];
        const originValue = originStats[key];
        const invalid = !(STAT_KEYS as readonly string[]).includes(key)
          || typeof value !== 'number' || !Number.isFinite(value)
          || value < 0 || value > 100
          || (base.phase !== 'character' && typeof originValue === 'number'
            && Math.abs(value - originValue) > 15);
        if (invalid && !deepEqual(value, baseValue)) {
          if (baseValue === undefined) delete repaired.stats[key];
          else repaired.stats[key] = baseValue;
          violate(`stats.${key}`, 'stat-invalid',
            `stats.${key} 越界/未知键/单轮跳变超 15，已回滚该键`);
        }
      }
      for (const key of Object.keys(baseStats)) {
        if (!(key in repaired.stats)) {
          repaired.stats[key] = baseStats[key];
          violate(`stats.${key}`, 'stat-deleted', `stats.${key} 被删，已恢复`);
        }
      }
    }
  }

  // character：危险键/超长键/坏值逐键回滚；既有键被删恢复。
  if (!restoredWhole.has('character')) {
    if (!isPlainObject(repaired.character)) {
      restoreField('character', 'shape', 'character 不是记录，已回滚');
    } else {
      const baseChar = isPlainObject(base.character) ? base.character : {};
      for (const key of Object.keys(repaired.character)) {
        const value = repaired.character[key];
        const badValue = !(typeof value === 'string'
          || typeof value === 'boolean'
          || (typeof value === 'number' && Number.isFinite(value)));
        if ((DANGER_KEYS.has(key) || key.length > 40 || badValue)
          && !deepEqual(value, baseChar[key])) {
          if (baseChar[key] === undefined) delete repaired.character[key];
          else repaired.character[key] = cloneValue(baseChar[key]);
          violate(`character.${key}`, 'character-invalid',
            `character.${key} 危险键/超长/坏值，已回滚该键`);
        }
      }
      for (const key of Object.keys(baseChar)) {
        if (!(key in repaired.character)) {
          repaired.character[key] = cloneValue(baseChar[key]);
          violate(`character.${key}`, 'character-deleted',
            `character.${key} 被删，已恢复`);
        }
      }
    }
  }

  // chronicle：危险册名/非文本逐册回滚；大事记基线行不可丢；案底封存不可改。
  if (!restoredWhole.has('chronicle')) {
    if (!isPlainObject(repaired.chronicle)) {
      restoreField('chronicle', 'shape', 'chronicle 不是记录，已回滚');
    } else {
      const baseChron = isPlainObject(base.chronicle) ? base.chronicle : {};
      for (const key of Object.keys(repaired.chronicle)) {
        const value = repaired.chronicle[key];
        if ((DANGER_KEYS.has(key) || key.length > 20 || typeof value !== 'string')
          && !deepEqual(value, baseChron[key])) {
          if (baseChron[key] === undefined) delete repaired.chronicle[key];
          else repaired.chronicle[key] = baseChron[key];
          violate(`chronicle.${key}`, 'chronicle-invalid',
            `chronicle.${key} 危险册名/超长/非文本，已回滚该册`);
        }
      }
      for (const key of Object.keys(baseChron)) {
        if (!(key in repaired.chronicle)) {
          repaired.chronicle[key] = baseChron[key];
          violate(`chronicle.${key}`, 'chronicle-deleted',
            `chronicle.${key} 整册被删，已恢复`);
        }
      }
      const baseFacts = baseChron['大事记'];
      const nextFacts = repaired.chronicle['大事记'];
      if (typeof baseFacts === 'string' && baseFacts
        && typeof nextFacts === 'string' && nextFacts !== baseFacts) {
        const nextLines = new Set(nextFacts.split('\n'));
        const lost = baseFacts.split('\n').filter(line => line && !nextLines.has(line));
        if (lost.length) {
          repaired.chronicle['大事记'] = baseFacts;
          violate('chronicle.大事记', 'chronicle-history-lost',
            `大事记基线行被删改 ${lost.length} 行，整册已恢复`);
        }
      }
      if (baseChron['案底'] !== undefined
        && repaired.chronicle['案底'] !== baseChron['案底']) {
        repaired.chronicle['案底'] = baseChron['案底'];
        violate('chronicle.案底', 'case-facts-sealed', '案底已封存不可改，已恢复');
      }
    }
  }
  if (typeof repaired.chronicleTurns !== 'number'
    || !Number.isSafeInteger(repaired.chronicleTurns)
    || repaired.chronicleTurns < 0) {
    if (!deepEqual(repaired.chronicleTurns, base.chronicleTurns)) {
      repaired.chronicleTurns = base.chronicleTurns;
      violate('chronicleTurns', 'shape', 'chronicleTurns 非法，已恢复');
    }
  }

  // dash：条目形状/重名逐条回滚；整表出处已在出处层核过。
  if (!restoredWhole.has('dash') && !deepEqual(repaired.dash, base.dash)) {
    const dash = repaired.dash as { items?: unknown; people?: unknown } | undefined;
    const baseDash = base.dash as { items?: unknown[]; people?: unknown[] } | undefined;
    if (!isPlainObject(dash) || !Array.isArray(dash.items) || !Array.isArray(dash.people)) {
      restoreField('dash', 'shape', 'dash 形状坏，已回滚');
    } else {
      const baseItems = new Map((baseDash?.items ?? [])
        .filter(isPlainObject).map(item => [String(item.name ?? ''), item]));
      const seen = new Set<string>();
      dash.items = dash.items.filter(item => {
        if (!isPlainObject(item)) {
          violate('dash.items', 'dash-invalid', '行囊条目形状坏，已隔离');
          return false;
        }
        const name = String(item.name ?? '').trim();
        const qty = item.qty;
        const bad = !name || seen.has(name)
          || (qty !== undefined && (typeof qty !== 'number'
            || !Number.isFinite(qty) || qty < 0));
        seen.add(name);
        if (bad && !deepEqual(item, baseItems.get(name))) {
          violate(`dash.items.${name || '?'}`, 'dash-invalid',
            `行囊「${name}」重名/数量非法，已隔离该条`);
          return false;
        }
        return true;
      });
      const seenPeople = new Set<string>();
      dash.people = dash.people.filter(person => {
        if (!isPlainObject(person)) {
          violate('dash.people', 'dash-invalid', '人物条目形状坏，已隔离');
          return false;
        }
        const name = String(person.name ?? '').trim();
        const bad = !name || seenPeople.has(name)
          || (person.val !== undefined && (typeof person.val !== 'number'
            || !Number.isFinite(person.val)));
        seenPeople.add(name);
        if (bad) {
          violate(`dash.people.${name || '?'}`, 'dash-invalid',
            `人物「${name}」重名/数值非法，已隔离该条`);
          return false;
        }
        return true;
      });
    }
  }

  // ledger：既有流水 append-only；新流水形状/重复 id 逐条隔离进 pending。
  if (!restoredWhole.has('ledger') && !deepEqual(repaired.ledger, base.ledger)) {
    const ledger = repaired.ledger as
      { entries?: unknown; pending?: unknown } | undefined;
    const baseLedger = base.ledger as
      { entries?: unknown[]; pending?: unknown[] } | undefined;
    if (!isPlainObject(ledger) || !Array.isArray(ledger.entries)) {
      restoreField('ledger', 'shape', 'ledger 形状坏，已回滚');
    } else {
      const baseEntries = new Map((baseLedger?.entries ?? [])
        .filter(isPlainObject).map(entry => [String(entry.id ?? ''), entry]));
      const seen = new Set<string>();
      const kept: unknown[] = [];
      for (const entry of ledger.entries) {
        if (!isPlainObject(entry)) {
          violate('ledger.entries', 'ledger-invalid', '流水条目形状坏，已隔离');
          continue;
        }
        const id = String(entry.id ?? '');
        const baseEntry = baseEntries.get(id);
        if (baseEntry) {
          if (!deepEqual(entry, baseEntry)) {
            violate(`ledger.entries.${id}`, 'ledger-append-only',
              `既有流水 ${id} 被改，已恢复原条`);
            kept.push(cloneValue(baseEntry));
          } else kept.push(entry);
          seen.add(id);
          continue;
        }
        const amount = entry.amount;
        const bad = !id || seen.has(id)
          || !LEDGER_KIND_SET.has(String(entry.kind))
          || typeof amount !== 'number' || !Number.isSafeInteger(amount)
          || (entry.kind === 'adjust' ? amount === 0 : amount <= 0)
          || typeof entry.currency !== 'string' || !entry.currency;
        seen.add(id);
        if (bad) {
          violate(`ledger.entries.${id || '?'}`, 'ledger-invalid',
            `新流水 ${id || '(无id)'} 形状/金额非法，已隔离进待核对`);
          const pending = Array.isArray(ledger.pending) ? ledger.pending : [];
          pending.push({
            id: `gate:${opts.attemptId}:${id || pending.length}`,
            raw: typeof entry.raw === 'string' ? entry.raw : JSON.stringify(entry),
            reason: '事实门隔离：流水形状或金额非法，未入账',
          });
          ledger.pending = pending;
          continue;
        }
        kept.push(entry);
      }
      for (const [id, baseEntry] of baseEntries) {
        if (!seen.has(id)) {
          kept.push(cloneValue(baseEntry));
          violate(`ledger.entries.${id}`, 'ledger-append-only',
            `既有流水 ${id} 被删，已恢复`);
        }
      }
      ledger.entries = kept;
    }
  }

  // eventLog：既有条目只许 active→closed/void；新条目形状逐条隔离。
  if (!deepEqual(repaired.eventLog, base.eventLog)) {
    const log = repaired.eventLog as { events?: unknown } | undefined;
    const baseLog = base.eventLog as { events?: unknown[] } | undefined;
    if (!isPlainObject(log) || !Array.isArray(log.events)) {
      restoreField('eventLog', 'shape', 'eventLog 形状坏，已回滚');
    } else {
      const baseEvents = new Map((baseLog?.events ?? [])
        .filter(isPlainObject).map(event => [String(event.id ?? ''), event]));
      const seen = new Set<string>();
      const kept: unknown[] = [];
      for (const event of log.events) {
        if (!isPlainObject(event)) {
          violate('eventLog', 'event-invalid', '事件条目形状坏，已隔离');
          continue;
        }
        const id = String(event.id ?? '');
        const baseEvent = baseEvents.get(id);
        if (baseEvent) {
          const statusOk = event.status === baseEvent.status
            || ((baseEvent.status ?? 'active') === 'active'
              && (event.status === 'closed' || event.status === 'void'));
          const coreOk = event.summary === baseEvent.summary
            && event.kind === baseEvent.kind
            && event.turn === baseEvent.turn;
          if (!statusOk || !coreOk) {
            violate(`eventLog.${id}`, 'event-terminal',
              `既有事件 ${id} 终态复活或核心字段被改，已恢复原条`);
            kept.push(cloneValue(baseEvent));
          } else kept.push(event);
          seen.add(id);
          continue;
        }
        const bad = !id || seen.has(id)
          || !EVENT_KIND_SET.has(String(event.kind))
          || typeof event.summary !== 'string' || !event.summary.trim()
          || typeof event.turn !== 'number'
          || !Number.isSafeInteger(event.turn) || event.turn < 0
          || (event.importance !== undefined
            && ![1, 2, 3].includes(event.importance as number))
          || (event.status !== undefined
            && !['active', 'closed', 'void'].includes(String(event.status)));
        seen.add(id);
        if (bad) {
          violate(`eventLog.${id || '?'}`, 'event-invalid',
            `新事件 ${id || '(无id)'} 形状非法，已隔离`);
          continue;
        }
        kept.push(event);
      }
      for (const [id, baseEvent] of baseEvents) {
        if (!seen.has(id)) {
          kept.push(cloneValue(baseEvent));
          violate(`eventLog.${id}`, 'event-deleted',
            `既有事件 ${id} 被删，已恢复`);
        }
      }
      log.events = kept;
    }
  }

  // decisions append-only：基线前缀被改删则恢复前缀、保留本轮追加。
  if (!deepEqual(repaired.decisions, base.decisions)) {
    const next = Array.isArray(repaired.decisions) ? repaired.decisions : null;
    const prev = Array.isArray(base.decisions) ? base.decisions : [];
    if (!next) {
      restoreField('decisions', 'shape', 'decisions 形状坏，已回滚');
    } else if (next.length < prev.length
      || prev.some((item, i) => !deepEqual(item, next[i]))) {
      repaired.decisions = [...cloneValue(prev), ...next.slice(prev.length)];
      violate('decisions', 'append-only', '既有决定记录被改删，已恢复前缀');
    }
  }

  // cultivation/gameTime 形状：坏数值逐字段恢复，不发明量程。
  if (!deepEqual(repaired.cultivation, base.cultivation)
    && isPlainObject(repaired.cultivation)) {
    const cul = repaired.cultivation;
    const baseCul = isPlainObject(base.cultivation) ? base.cultivation : {};
    for (const key of ['ageYears', 'updatedAtTurn'] as const) {
      if (cul[key] !== undefined
        && (typeof cul[key] !== 'number' || !Number.isFinite(cul[key] as number))
        && !deepEqual(cul[key], baseCul[key])) {
        if (baseCul[key] === undefined) delete cul[key];
        else cul[key] = baseCul[key];
        violate(`cultivation.${key}`, 'shape',
          `cultivation.${key} 非有限数，已回滚`);
      }
    }
  }
  if (!restoredWhole.has('gameTime')
    && !deepEqual(repaired.gameTime, base.gameTime)) {
    const next = isPlainObject(repaired.gameTime) ? repaired.gameTime : null;
    const prev = isPlainObject(base.gameTime) ? base.gameTime : null;
    const day = next?.day;
    const prevDay = prev?.day;
    if (!next || (day !== undefined
      && (typeof day !== 'number' || !Number.isFinite(day)
        || (typeof prevDay === 'number' && day < prevDay)))) {
      restoreField('gameTime', 'time-regress', '游戏时间非法或倒退，已回滚');
    }
  }


  // onDone 终检放行字段逐条校验：openItems/historySummaries/mind
  // 合法后处理放行，违规逐条恢复/隔离，不整字段陪葬。
  if (postDone) {
    // openItems：既有只许 open→done/void（核心字段不变、终态不复活），
    // 新条目 id 不复用、形状合法；删除只许基线终态（trim/退役清副本）。
    if (!deepEqual(repaired.openItems, base.openItems)) {
      const baseItems = Array.isArray(base.openItems) ? base.openItems : [];
      if (!Array.isArray(repaired.openItems)) {
        restoreField('openItems', 'shape', 'openItems 不是数组，已回滚');
      } else {
        const baseById = new Map(baseItems.filter(isPlainObject)
          .map(item => [item.id as number, item]));
        const baseNextId = typeof base.openItemsNextId === 'number'
          ? base.openItemsNextId : 1;
        const seen = new Set<number>();
        const kept: unknown[] = [];
        for (const item of repaired.openItems) {
          if (!isPlainObject(item) || typeof item.id !== 'number'
            || !Number.isSafeInteger(item.id)) {
            violate('openItems', 'open-item-invalid', '未了结条目形状坏，已隔离');
            continue;
          }
          const prev = baseById.get(item.id);
          if (prev) {
            const coreOk = item.kind === prev.kind && item.text === prev.text
              && item.createdRound === prev.createdRound
              && item.deadlineRound === prev.deadlineRound;
            const statusOk = item.status === prev.status
              || (prev.status === 'open'
                && (item.status === 'done' || item.status === 'void'));
            if (!coreOk || !statusOk || seen.has(item.id)) {
              violate(`openItems.${item.id}`, 'open-item-terminal',
                `未了结 #${item.id} 终态复活或核心字段被改，已恢复原条`);
              if (!seen.has(item.id)) kept.push(cloneValue(prev));
            } else kept.push(item);
          } else {
            const bad = seen.has(item.id) || item.id < baseNextId
              || (item.kind !== 'hook' && item.kind !== 'promise')
              || item.status !== 'open'
              || typeof item.text !== 'string' || !item.text.trim()
              || item.text.length > 200
              || typeof item.createdRound !== 'number'
              || !Number.isSafeInteger(item.createdRound) || item.createdRound < 0
              || (item.deadlineRound !== null
                && (typeof item.deadlineRound !== 'number'
                  || !Number.isSafeInteger(item.deadlineRound)));
            if (bad) {
              violate(`openItems.${item.id}`, 'open-item-invalid',
                `新立未了结 #${item.id} 号复用或形状非法，已隔离`);
            } else kept.push(item);
          }
          seen.add(item.id);
        }
        for (const prev of baseItems.filter(isPlainObject)) {
          if (!seen.has(prev.id as number) && prev.status === 'open') {
            kept.push(cloneValue(prev));
            violate(`openItems.${prev.id}`, 'open-item-deleted',
              `未了结 #${prev.id} 尚 open 被删，已恢复`);
          }
        }
        repaired.openItems = kept;
      }
    }
    // 号与淘汰计数只进不退。
    for (const field of ['openItemsNextId', 'openItemsEvicted'] as const) {
      const next = repaired[field];
      const prev = base[field];
      if (next === undefined && prev === undefined) continue;
      const bad = typeof next !== 'number' || !Number.isSafeInteger(next)
        || next < 0 || (typeof prev === 'number' && next < prev);
      if (bad && !deepEqual(next, prev)) {
        repaired[field] = prev;
        violate(field, 'counter-regress', `${field} 倒退或非法，已恢复`);
      }
    }
    // historySummaries：只许本轮 assistantIndex 一键新增/变更且形状合法。
    if (!deepEqual(repaired.historySummaries, base.historySummaries)) {
      if (!isPlainObject(repaired.historySummaries)) {
        restoreField('historySummaries', 'shape', 'historySummaries 不是记录，已回滚');
      } else {
        const baseSummaries = isPlainObject(base.historySummaries)
          ? base.historySummaries : {};
        const allowedKey = gateOpts.assistantIndex === undefined
          ? null : String(gateOpts.assistantIndex);
        const keys = new Set([...Object.keys(repaired.historySummaries),
          ...Object.keys(baseSummaries)]);
        for (const key of keys) {
          if (key === allowedKey) continue;
          if (!deepEqual(repaired.historySummaries[key], baseSummaries[key])) {
            if (baseSummaries[key] === undefined) delete repaired.historySummaries[key];
            else repaired.historySummaries[key] = cloneValue(baseSummaries[key]);
            violate(`historySummaries.${key}`, 'summary-out-of-turn',
              `历史摘要 ${key} 非本轮被改，已回滚该键`);
          }
        }
        if (allowedKey !== null && repaired.historySummaries[allowedKey] !== undefined
          && !deepEqual(repaired.historySummaries[allowedKey], baseSummaries[allowedKey])) {
          const record = repaired.historySummaries[allowedKey];
          const bad = !isPlainObject(record)
            || (record.v !== undefined && record.v !== 1 && record.v !== 2)
            || typeof record.line !== 'string' || !record.line
            || (record.fingerprint !== undefined
              && (typeof record.fingerprint !== 'string' || !record.fingerprint));
          if (bad) {
            if (baseSummaries[allowedKey] === undefined) {
              delete repaired.historySummaries[allowedKey];
            } else {
              repaired.historySummaries[allowedKey] = cloneValue(baseSummaries[allowedKey]);
            }
            violate(`historySummaries.${allowedKey}`, 'summary-invalid',
              '本轮历史摘要形状坏，已回滚该键');
          }
        }
      }
    }
    // mind：只许 promises（既有 open→dissolved、新增只许 hook 镜像）、
    // promisesNextSeq 单调、openItemsRetire 变更；其余子字段冻结。
    if (!deepEqual(repaired.mind, base.mind)) {
      if (!isPlainObject(repaired.mind) || !isPlainObject(base.mind)) {
        restoreField('mind', 'shape', 'mind 形状坏或后处理新建，已回滚');
      } else {
        const baseMind = base.mind;
        const nextMind = repaired.mind;
        for (const key of new Set([...Object.keys(nextMind), ...Object.keys(baseMind)])) {
          if (key === 'promises' || key === 'promisesNextSeq'
            || key === 'openItemsRetire') continue;
          if (!deepEqual(nextMind[key], baseMind[key])) {
            if (baseMind[key] === undefined) delete nextMind[key];
            else nextMind[key] = cloneValue(baseMind[key]);
            violate(`mind.${key}`, 'mind-frozen',
              `mind.${key} 后处理不许写，已回滚该子字段`);
          }
        }
        if (typeof nextMind.promisesNextSeq === 'number'
          && typeof baseMind.promisesNextSeq === 'number'
          && nextMind.promisesNextSeq < baseMind.promisesNextSeq) {
          nextMind.promisesNextSeq = baseMind.promisesNextSeq;
          violate('mind.promisesNextSeq', 'counter-regress',
            'mind.promisesNextSeq 倒退，已恢复');
        }
        if (!deepEqual(nextMind.promises, baseMind.promises)) {
          const basePromises = Array.isArray(baseMind.promises)
            ? baseMind.promises : [];
          if (!Array.isArray(nextMind.promises)) {
            nextMind.promises = cloneValue(baseMind.promises);
            violate('mind.promises', 'shape', 'mind.promises 不是数组，已恢复');
          } else {
            const baseById = new Map(basePromises.filter(isPlainObject)
              .map(item => [String(item.id ?? ''), item]));
            const seen = new Set<string>();
            const kept: unknown[] = [];
            for (const item of nextMind.promises) {
              if (!isPlainObject(item)) {
                violate('mind.promises', 'promise-invalid', '承诺账条目形状坏，已隔离');
                continue;
              }
              const id = String(item.id ?? '');
              const prev = baseById.get(id);
              if (prev) {
                const { status: _nextStatus, ...nextCore } = item;
                const { status: _prevStatus, ...prevCore } = prev;
                const statusOk = item.status === prev.status
                  || (prev.status === 'open' && item.status === 'dissolved');
                if (!statusOk || !deepEqual(nextCore, prevCore) || seen.has(id)) {
                  violate(`mind.promises.${id}`, 'promise-terminal',
                    `承诺账 ${id} 状态非法迁移或核心字段被改，已恢复原条`);
                  if (!seen.has(id)) kept.push(cloneValue(prev));
                } else kept.push(item);
              } else if (!id || seen.has(id) || item.kind !== 'hook') {
                violate(`mind.promises.${id || '?'}`, 'promise-invalid',
                  '后处理新增承诺账只许钩子镜像，已隔离');
              } else kept.push(item);
              seen.add(id);
            }
            for (const prev of basePromises.filter(isPlainObject)) {
              if (!seen.has(String(prev.id ?? ''))) {
                kept.push(cloneValue(prev));
                violate(`mind.promises.${prev.id}`, 'promise-deleted',
                  `承诺账 ${prev.id} 被删，已恢复`);
              }
            }
            nextMind.promises = kept;
          }
        }
      }
    }
  }

  // 工具可写容器形状兜底：形状坏整字段回滚，正文不受影响。
  for (const field of ['modelPlan', 'inspirations', 'tujian'] as const) {
    if (deepEqual(repaired[field], base[field])) continue;
    const value = repaired[field];
    const shapeOk = field === 'modelPlan'
      ? Array.isArray(value)
      : value === undefined || isPlainObject(value);
    if (!shapeOk) restoreField(field, 'shape', `${field} 形状坏，已回滚`);
  }

  return { repaired, violations };
}

const RECORD_FIELDS: ReadonlySet<CandidateManagedField> = new Set([
  'character', 'chronicle', 'stats', 'lastDeltas', 'historySummaries',
]);

function rollbackPlanOf(
  state: GameState,
  repaired: ManagedRecord,
): CandidateRollbackOp[] {
  const plan: CandidateRollbackOp[] = [];
  const current = state as unknown as Record<string, unknown>;
  for (const field of CANDIDATE_MANAGED_FIELDS) {
    if (deepEqual(current[field], repaired[field])) continue;
    if (RECORD_FIELDS.has(field)
      && isPlainObject(current[field]) && isPlainObject(repaired[field])) {
      const keys = new Set([
        ...Object.keys(current[field] as object),
        ...Object.keys(repaired[field] as object),
      ]);
      for (const key of keys) {
        const next = (repaired[field] as Record<string, unknown>)[key];
        if (deepEqual((current[field] as Record<string, unknown>)[key], next)) continue;
        plan.push(next === undefined
          ? { field, key, action: 'delete' }
          : { field, key, action: 'restore', value: cloneValue(next) });
      }
    } else if (repaired[field] === undefined) {
      plan.push({ field, action: 'delete' });
    } else {
      plan.push({ field, action: 'restore', value: cloneValue(repaired[field]) });
    }
  }
  return plan;
}

/** engine 单次应用回滚计划：原地改候选字段，不触 messages/raw。 */
export function applyCandidateRollback(
  state: GameState,
  plan: readonly CandidateRollbackOp[],
): void {
  const target = state as unknown as Record<string, unknown>;
  for (const op of plan) {
    if (op.key !== undefined) {
      if (!isPlainObject(target[op.field])) target[op.field] = {};
      const record = target[op.field] as Record<string, unknown>;
      if (op.action === 'delete') delete record[op.key];
      else record[op.key] = cloneValue(op.value);
    } else if (op.action === 'delete') {
      delete target[op.field];
    } else {
      target[op.field] = cloneValue(op.value);
    }
  }
  // 事件/转界被回滚后，pendingHistory sidecar 同批对账清理：
  // 已隔离事件的草案不许在保存 flush 时复活进 history。
  purgePendingHistory(state);
}

/**
 * 候选保存前过真门：出处 + 不变量，违规字段进回滚计划保正文。
 * 只有历史消息前缀被改（无法字段回滚）才 factAllowed=false。
 */
export function gateCandidateSave(
  state: GameState,
  baseline: CandidateBaseline,
  opts: SituationWireOptions,
  gateOpts: CandidateGateOptions = {},
): CandidateGateResult {
  const deniedReasons: string[] = [];
  let factAllowed = true;
  const factClaim = playerInputClaim(state, opts);
  if (factClaim) {
    const verdict = checkWrite('before-candidate-save', factClaim, 'fact');
    if (!verdict.allowed) {
      factAllowed = false;
      deniedReasons.push(`${factClaim.id}：${verdict.reason}`);
    }
  }
  if (!hasOriginalMessagePrefix(state, baseline)) {
    factAllowed = false;
    deniedReasons.push('历史消息前缀被改写或删除，候选出处链断裂');
  }
  const { repaired, violations } = repairCandidate(state, baseline, opts, gateOpts);
  const metaFrozen = gateOpts.stage === 'meta';
  const inferenceOpts = gateOpts.stage === 'partial' && opts.raw !== undefined
    ? { ...opts, raw: opts.raw.slice(0, opts.raw.lastIndexOf('\n') + 1) }
    : opts;
  const inferenceDenied: { id: string; reason: string }[] = [];
  let inferenceLabelled = 0;
  // 标注算在修复后状态上：被回滚的目标不留标注。
  const inference = metaFrozen
    ? { claims: [], omitted: 0, annotations: [] }
    : inferenceClaims({ ...state, ...repaired } as GameState, baseline, inferenceOpts);
  for (const claim of inference.claims) {
    const verdict = checkWrite('before-candidate-save', claim, 'fact');
    if (!verdict.allowed) inferenceDenied.push({ id: claim.id, reason: verdict.reason });
    inferenceLabelled++;
  }
  return {
    factAllowed,
    deniedReasons,
    inferenceDenied,
    inferenceLabelled,
    inferenceOmitted: inference.omitted,
    violations,
    rollbackPlan: rollbackPlanOf(state, repaired),
    annotations: metaFrozen ? [] : [...new Map([
      ...inference.annotations,
      ...(opts.toolCalls ?? []).map(call => makeToolAnnotation(call)),
    ].map(a => [a.id, a])).values()],
  };
}
