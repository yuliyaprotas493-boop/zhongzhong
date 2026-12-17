// MIND 欲望账本纯函数接线隔离预演（REPORT-069，合流前不接生产
// 写入路径；纯函数零模型调用、不改入参）。
//
// 为什么现在做：欲望账本依赖场景供数与认知投影（MIND-03/04
// 隔离层已完成，REPORT-067/068），下一队列首项。人物主动行动的
// 意图层：行动只是意图，世界结果仍归宿主结算，不改世界事实。
//
// 口径逐项对实验室 desire.js + desireCognition.js，不自创：
// - urgency 久拖 +0.15/轮（帽 10）；score=urgency×opportunity
//   过阈 4 才行动；手段+资源 < 障碍+3 只筹备（prepare，means
//   +0.5，不瞬移），否则同地 approach / 异地 scheme，行动泄压
//   urgency=max(drive×0.5, urgency-2)、progress+1。
// - 死人不行动；已满足（satiated）不行动；shock 命中同 kind
//   （及同 target）涨 urgency，satisfies 置满足。
// - 欲望冲突：两人同 kind 同 target 且 kind 在排他集内 → 场景
//   种子（只报不改）。
// - 认知门（desireCognition）：targetFact/前提事实须存在于账本
//   且持有者有对应信念（信念 id 命中事实 id，或信念文本与事实
//   文本逐字相等）；无据欲望的意图拦截、投影抑制——不知道的
//   人不惦记。纯人物/抽象目标（无 targetFact）不要求事实信念，
//   但投影另须 target 信念覆盖门（差异 8，REPORT-079/080）
//   与 kind 注册表门（差异 9，REPORT-080）。
// 与实验室的差异（登记，不静默）：
// 1. kind 不枚举实验室八类：世界定义注入的自由字符串，引擎零
//    题材词；排他 kind 集由调用方注入（实验室写死三类）。
// 2. 实验室 advance() 内部 turn++ 且无回放防护；此处显式传
//    turn，条目记 lastAdvanceTurn，同轮重放 0 增量、0 新意图
//    （回放幂等优先，同 promiseWire 口径）。shock 须带 shockId，
//    经 appliedIds 去重，同 id 重放 0 增量。
// 3. 存活/资源/机会由宿主显式注入（deadAgents/resources/
//    opportunities），引擎不自存人物表；未知人物机会缺省 0.3
//    （实验室口径），资源缺省 5（实验室 addNpc 缺省）。
// 4. 信念判定只有有/无（生产信念无 truth 极性字段）：实验室
//    contradicted/false-premise 两档（须比对真值侧）在生产形状
//    下不可判，不伪造；误信驱动照常行动（心理上成立），投影
//    只给欲望本身不泄漏真值。极性字段待合流裁决。
// 5. 条数帽实验室无；此处显式帽（types.ts）：超帽先淘汰最旧
//    已满足，活跃永不静默淘汰，全满显式 cap-exceeded 拒绝。
// 6. 立账校验实验室无（越界数值照收）；此处显式拒绝不落账。
//    knownAgents 给定时 holder 须已登记。
// 7. 投影须 grade=confirmed + 在场名单（同 MIND-04 fail-closed
//    口径）；实验室 project 无等级门。投影只给每人在场者最强
//    有据欲望一行，预算内截断、空结果零占位。
// 8. target 自由文本投影门（REPORT-079 口径变更，探针 S6，待
//    审判推翻；REPORT-080 扩展残余弱面）：target 非空须
//    holder 有信念文本覆盖（逐字相等或信念文本包含 target）
//    才投影该行，无论有无 targetFact——有 targetFact 时
//    target 仍可与已接地事实无关地载秘密。否则抑制并计
//    suppressed。target 为空的纯 kind 欲望照常（kind 另过
//    差异 9 注册表门）。advance 意图面不设同门（宿主内部面，
//    非注入面；宿主若把意图 target 写进提示词/叙事，须先过
//    desireTargetCoveredByBelief）。误抑风险：目标物人尽皆知
//    但无信念条目、或信念用别名/代称指 target 时合法欲望被
//    抑（见 REPORT-079 登记）。简称指称例外（080）：
//    targetFact 已被相信且 target 是事实文本逐字子序列时
//    放行（chain072「井底旧书」实证整串门误抑）；弱面是
//    target 字符散布于已知事实文本可拼出，登记待审判。
// 9. kind 注册表投影门（REPORT-080，079 残余弱面）：kind 是
//    世界定义注入的自由字符串，本身可载秘密直进投影行。
//    projectDesires 须宿主供给 knownKinds 注册表：未供给或
//    坏形状 fail-closed 空投影 + reason
//    'kind-registry-required'；空注册表是显式无已注册 kind
//    （全抑制、无 reason）；未注册 kind 的行不打印、计
//    suppressed，次强已注册行照常。advance/conflicts 意图
//    与冲突面不设此门（宿主内部面）。
import {
  MIND_DESIRE_CAP,
  MIND_DESIRE_PREMISE_CAP,
  SUPPORTED_MIND_VERSION,
  type MindBundleData,
  type MindDesireEntry,
  type MindSceneGrade,
  type SceneSnapshot,
} from './types';
import { omittedNote, omittedReserve } from './omittedNote';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

export interface DesireIntent {
  id: string;
  holder: string;
  action: 'prepare' | 'approach' | 'scheme';
  kind: string;
  target: string | null;
  score: number;
}
export interface DesireBlocked {
  id: string;
  holder: string;
  reason: string;
}
export interface DesireResult<T extends S> {
  state: T;
  ok: boolean;
  reason?: string;
  id?: string;
  hit: number;
  intents: DesireIntent[];
  blocked: DesireBlocked[];
  replayed: number;
}

const base = <T extends S>(state: T): DesireResult<T> => ({
  state, ok: false, hit: 0, intents: [], blocked: [], replayed: 0,
});
const cloneMind = (mind: MindBundleData): MindBundleData =>
  JSON.parse(JSON.stringify(mind)) as MindBundleData;
const okName = (v: unknown): v is string =>
  typeof v === 'string' && !!v.trim() && v === v.trim() && v.length <= 64;
const okScore = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10;
const okTurn = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) >= 0;

function ensureMind<T extends S>(
  state: T, turn: number,
): { next: T; mind: MindBundleData } {
  const mind = state.mind
    ? cloneMind(state.mind)
    : { version: SUPPORTED_MIND_VERSION, turn, ledger: { facts: [], beliefs: [] } };
  mind.turn = Math.max(mind.turn, turn);
  mind.desires ??= [];
  return { next: { ...state, mind }, mind };
}

/** 认知门：返回 null=有据，否则拦截理由。只查有/无信念，
 * 不读事实真值做极性判断（生产形状无极性，见头注差异 4）。 */
function groundReason(mind: MindBundleData, d: MindDesireEntry): string | null {
  const factById = new Map(
    mind.ledger.facts.filter((f) => f.id).map((f) => [f.id as string, f]));
  const believes = (factId: string): boolean => {
    const fact = factById.get(factId);
    if (!fact) return false;
    return mind.ledger.beliefs.some((b) => b.holder === d.holder
      && (b.id === factId || b.text === fact.text));
  };
  for (const p of d.premiseFacts ?? []) {
    if (!factById.has(p)) return 'unknown-premise-fact';
    if (!believes(p)) return 'ungrounded-premise';
  }
  if (d.targetFact !== undefined) {
    if (!factById.has(d.targetFact)) return 'unknown-target-fact';
    if (!believes(d.targetFact)) return 'ungrounded-desire';
  }
  return null;
}

/** target 自由文本覆盖判定（REPORT-079，探针 S6）：holder 有
 * 信念文本逐字相等或包含 target 才算覆盖。只查 holder 本人
 * 信念、不看 conf（同 groundReason 有/无口径）。宿主把欲望
 * target 写进任何注入面（投影/叙事/提示词）前须过此门。 */
export function desireTargetCoveredByBelief(
  mind: MindBundleData, holder: string, target: string,
): boolean {
  return mind.ledger.beliefs.some((b) => b.holder === holder
    && (b.text === target || b.text.includes(target)));
}

/** 投影专用认知门：groundReason 之上再查 target 自由文本
 * （target 非空须信念覆盖，无论有无 targetFact，REPORT-080）
 * 与 kind 注册表（未注册不打印，差异 9）。advance 意图面只用
 * groundReason，不设此门（见头注差异 8/9）。 */
const isSubsequence = (needle: string, hay: string): boolean => {
  let i = 0;
  for (const ch of hay) if (ch === needle[i]) i++;
  return i >= needle.length;
};

function projectionGroundReason(
  mind: MindBundleData, d: MindDesireEntry,
  knownKinds: ReadonlySet<string>,
): string | null {
  const ground = groundReason(mind, d);
  if (ground) return ground;
  if (!knownKinds.has(d.kind)) return 'unregistered-kind';
  if (d.target
    && !desireTargetCoveredByBelief(mind, d.holder, d.target)) {
    // 简称指称放行（REPORT-080，chain072 实证误抑）：targetFact
    // 已被 holder 相信（groundReason 已过）且 target 是该事实
    // 文本的逐字子序列（如信念「后院井底藏着一箱旧书」→
    // target「井底旧书」）。无关秘密长串过不了子序列；弱面：
    // target 字符全散布在事实文本中时可拼出，泄漏面限于已
    // 知事实的字符集，登记待审判。
    const fact = d.targetFact === undefined ? undefined
      : mind.ledger.facts.find((f) => f.id === d.targetFact);
    if (!fact || !isSubsequence(d.target, fact.text))
      return 'uncovered-target';
  }
  return null;
}

// ---- 立账（实验室 addDesire）----
export interface AddDesireInput {
  holder: string;
  kind: string;
  target?: string | null;
  targetFact?: string;
  premiseFacts?: string[];
  drive?: number;
  means?: number;
  obstacle?: number;
  turn: number;
  knownAgents?: readonly string[];
}

export function addDesire<T extends S>(
  state: T, input: AddDesireInput,
): DesireResult<T> {
  const r = base(state);
  if (!input || typeof input !== 'object')
    return { ...r, reason: 'invalid-input' };
  const drive = input.drive ?? 5;
  const means = input.means ?? 5;
  const obstacle = input.obstacle ?? 0;
  const target = input.target ?? null;
  if (!okName(input.holder) || !okName(input.kind) || !okTurn(input.turn)
    || (target !== null && !okName(target))
    || (input.targetFact !== undefined && !okName(input.targetFact))
    || !okScore(drive) || !okScore(means) || !okScore(obstacle)
    || (input.premiseFacts !== undefined
      && (!Array.isArray(input.premiseFacts)
        || input.premiseFacts.length > MIND_DESIRE_PREMISE_CAP
        || !input.premiseFacts.every(okName)
        || new Set(input.premiseFacts).size !== input.premiseFacts.length)))
    return { ...r, reason: 'invalid-input' };
  if (input.knownAgents && !input.knownAgents.includes(input.holder))
    return { ...r, reason: 'unknown-holder' };
  const existing = state.mind?.desires ?? [];
  // dup：活跃条目同键拒绝；同 bornTurn 的已满足条目同键也拒绝——
  // 精确重放同一立账输入不得复活已满足的欲望（回放幂等优先，
  // REPORT-072）；异轮同键是真新欲望，照常立。
  const dup = existing.find((d) => d.holder === input.holder
    && d.kind === input.kind && d.target === target
    && (!d.satiated || d.bornTurn === input.turn));
  if (dup) return { ...r, reason: 'dup', id: dup.id };
  const { next, mind } = ensureMind(state, input.turn);
  const desires = mind.desires as MindDesireEntry[];
  if (desires.length >= MIND_DESIRE_CAP) {
    const idx = desires.findIndex((d) => d.satiated);
    if (idx < 0) return { ...r, reason: 'cap-exceeded' };
    desires.splice(idx, 1);
    // REPORT-275：淘汰已满足累计明说，shown+evicted=曾入册全量。
    const prevEvicted = mind.desiresEvicted;
    mind.desiresEvicted = (Number.isInteger(prevEvicted)
      && (prevEvicted as number) > 0 ? prevEvicted as number : 0) + 1;
  }
  const seq = desires.reduce((m, d) => {
    const n = Number(d.id.split('#')[1]);
    return Number.isInteger(n) && n > m ? n : m;
  }, 0) + 1;
  const entry: MindDesireEntry = {
    id: `desire#${seq}`, holder: input.holder, kind: input.kind, target,
    ...(input.targetFact !== undefined ? { targetFact: input.targetFact } : {}),
    ...(input.premiseFacts?.length ? { premiseFacts: [...input.premiseFacts] } : {}),
    drive, means, obstacle, urgency: drive, progress: 0,
    satiated: false, bornTurn: input.turn,
  };
  desires.push(entry);
  return { ...base(next), ok: true, id: entry.id, hit: 1 };
}

// ---- 世界事件冲击（实验室 shock，shockId 幂等）----
export interface ShockDesireInput {
  kind: string;
  target?: string | null;
  delta?: number;
  satisfies?: boolean;
  /** REPORT-171 单人限定：只冲击该持有人的欲望。 */
  holder?: string | null;
  turn: number;
  shockId: string;
}

export function shockDesires<T extends S>(
  state: T, input: ShockDesireInput,
): DesireResult<T> {
  const r = base(state);
  if (!input || typeof input !== 'object')
    return { ...r, reason: 'invalid-input' };
  const delta = input.delta ?? 2;
  if (!okName(input.kind) || !okName(input.shockId) || !okTurn(input.turn)
    || !Number.isFinite(delta) || Math.abs(delta) > 10
    || (input.target !== undefined && input.target !== null
      && !okName(input.target))
    || (input.holder !== undefined && input.holder !== null
      && !okName(input.holder)))
    return { ...r, reason: 'invalid-input' };
  const appliedKey = `desire-shock:${input.shockId}`;
  if (state.mind?.appliedIds?.includes(appliedKey))
    return { ...r, ok: true, reason: 'replay', replayed: 1 };
  // 零命中也记账（JUDGE-PACK-063-077 探针 R4）：shock 是带 id 的
  // 世界事件，先 shock 后立账再重放同 shockId 不得补命中。无 mind
  // 时只建最小 bundle 记 appliedIds，不预建 desires 键。
  if (!state.mind?.desires?.length) {
    const mind: MindBundleData = state.mind
      ? cloneMind(state.mind)
      : { version: SUPPORTED_MIND_VERSION, turn: input.turn,
          ledger: { facts: [], beliefs: [] } };
    mind.turn = Math.max(mind.turn, input.turn);
    mind.appliedIds = [...(mind.appliedIds ?? []), appliedKey];
    return { ...base({ ...state, mind }), ok: true, hit: 0 };
  }
  const { next, mind } = ensureMind(state, input.turn);
  let hit = 0;
  for (const d of mind.desires as MindDesireEntry[]) {
    if (d.satiated || d.kind !== input.kind
      || (input.holder != null && d.holder !== input.holder)
      || (input.target != null && d.target !== input.target)) continue;
    if (input.satisfies) { d.satiated = true; d.urgency = 0; }
    else d.urgency = Math.min(10, Math.max(0, d.urgency + delta));
    hit++;
  }
  mind.appliedIds ??= [];
  mind.appliedIds.push(appliedKey);
  return { ...base(next), ok: true, hit };
}

// ---- 每轮推进（实验室 advance + 认知门拦截）----
export interface AdvanceDesireInput {
  turn: number;
  opportunities?: Record<string, number>;
  resources?: Record<string, number>;
  deadAgents?: readonly string[];
}

export function advanceDesires<T extends S>(
  state: T, input: AdvanceDesireInput,
): DesireResult<T> {
  const r = base(state);
  if (!input || !okTurn(input.turn)) return { ...r, reason: 'invalid-input' };
  if (state.mind?.desires !== undefined
    && (!Array.isArray(state.mind.desires)
      || state.mind.desires.some((d) => !d || typeof d !== 'object')))
    return { ...r, reason: 'bad-state-shape' };
  if (!state.mind?.desires?.length) return { ...r, ok: true };
  const { next, mind } = ensureMind(state, input.turn);
  const dead = new Set(input.deadAgents ?? []);
  const intents: DesireIntent[] = [];
  const blocked: DesireBlocked[] = [];
  let replayed = 0;
  for (const d of mind.desires as MindDesireEntry[]) {
    if (d.satiated) continue;
    if (d.lastAdvanceTurn !== undefined && d.lastAdvanceTurn >= input.turn) {
      replayed++;
      continue;
    }
    d.lastAdvanceTurn = input.turn;
    if (dead.has(d.holder)) {
      blocked.push({ id: d.id, holder: d.holder, reason: 'dead-holder' });
      continue;
    }
    const ground = groundReason(mind, d);
    if (ground) {
      blocked.push({ id: d.id, holder: d.holder, reason: ground });
      continue;
    }
    d.urgency = Math.min(10, d.urgency + 0.15);
    const oppRaw = input.opportunities?.[d.holder];
    const opp = typeof oppRaw === 'number' && Number.isFinite(oppRaw)
      ? Math.min(1, Math.max(0, oppRaw)) : 0.3;
    const score = d.urgency * opp;
    if (score < 4) continue;
    const resRaw = input.resources?.[d.holder];
    const resources = typeof resRaw === 'number' && Number.isFinite(resRaw)
      ? resRaw : 5;
    if (d.means + resources < d.obstacle + 3) {
      intents.push({
        id: d.id, holder: d.holder, action: 'prepare',
        kind: d.kind, target: d.target, score: +score.toFixed(2),
      });
      d.means = Math.min(10, d.means + 0.5);
    } else {
      intents.push({
        id: d.id, holder: d.holder,
        action: opp >= 0.7 ? 'approach' : 'scheme',
        kind: d.kind, target: d.target, score: +score.toFixed(2),
      });
      d.progress += 1;
      d.urgency = Math.max(d.drive * 0.5, d.urgency - 2);
    }
  }
  intents.sort((a, b) => b.score - a.score
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return { ...base(next), ok: true, hit: intents.length, intents, blocked, replayed };
}

// ---- 冲突种子（实验室 conflicts，排他集注入，只报不改）----
export function desireConflicts(
  state: S,
  input: { exclusiveKinds: readonly string[]; deadAgents?: readonly string[] },
): { kind: string; target: string; parties: [string, string] }[] {
  const dead = new Set(input.deadAgents ?? []);
  const exclusive = new Set(input.exclusiveKinds);
  const out: { kind: string; target: string; parties: [string, string] }[] = [];
  const seen = new Map<string, string>();
  for (const d of state.mind?.desires ?? []) {
    if (d.satiated || !d.target || dead.has(d.holder)
      || !exclusive.has(d.kind)) continue;
    const k = d.kind + '\0' + d.target;
    const first = seen.get(k);
    if (first !== undefined && first !== d.holder)
      out.push({ kind: d.kind, target: d.target, parties: [first, d.holder] });
    else if (first === undefined) seen.set(k, d.holder);
  }
  return out;
}

// ---- 投影（实验室 projectGrounded + MIND-04 等级门）----
export function projectDesires(
  state: S,
  input: {
    grade: MindSceneGrade;
    present: readonly string[];
    /** 世界 kind 注册表（REPORT-080 差异 9）：未供给 fail-closed。 */
    knownKinds?: readonly string[];
    budgetChars?: number;
    maxLines?: number;
    deadAgents?: readonly string[];
    /** REPORT-197：轮转选取的轮次；未供给按 0（旧在场序）。 */
    turn?: number;
  },
): { text: string; chars: number; lines: number; suppressed: number; reason?: string } {
  const empty = { text: '', chars: 0, lines: 0, suppressed: 0 };
  const budget = input.budgetChars ?? 400;
  const maxLines = input.maxLines ?? 8;
  if (!Number.isInteger(budget) || budget < 0 || budget > 10000
    || !Number.isInteger(maxLines) || maxLines < 0 || maxLines > 64)
    return { ...empty, reason: 'invalid-budget' };
  if (input.grade !== 'confirmed' || !input.present.length || !state.mind)
    return { ...empty, reason: 'not-confirmed' };
  if (!Array.isArray(input.knownKinds))
    return { ...empty, reason: 'kind-registry-required' };
  const knownKinds = new Set(
    input.knownKinds.filter((k): k is string => typeof k === 'string'));
  const mind = state.mind;
  const dead = new Set(input.deadAgents ?? []);
  let suppressed = 0;
  // REPORT-197：先收集每人候选行，再按轮轮转选取——在场序
  // 装配时靠后者在场者多于行帽便每轮零投影。装得下时
  // 全选、输出仍按在场序，文本逐字不变；装不下时偏移
  // 随轮推进，多轮内每人浮现。suppressed 口径不变：
  // 无接地/非首选/未选中各计一次。
  const candidates: string[] = [];
  for (const holder of input.present) {
    if (dead.has(holder)) continue;
    const active = (mind.desires ?? [])
      .filter((d) => d.holder === holder && !d.satiated)
      .sort((a, b) => b.urgency - a.urgency
        || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!active.length) continue;
    const d = active.find(
      (x) => projectionGroundReason(mind, x, knownKinds) === null);
    if (!d) { suppressed++; continue; }
    if (d !== active[0]) suppressed++;
    candidates.push(`${holder}最想要：${d.kind}`
      + `${d.target ? '（' + d.target + '）' : ''}，急迫${d.urgency.toFixed(1)}\n`);
  }
  const turn = Number.isInteger(input.turn) && (input.turn as number) > 0
    ? (input.turn as number) : 0;
  const n = candidates.length;
  const offset = n > 0 ? turn % n : 0;
  // REPORT-201 截断明说：只计接地候选被帽截数，无接地/
  // 非首选 suppressed 不进尾行计数（计数即泄漏面）。
  const totalLen = candidates.reduce((s, c) => s + c.length, 0);
  const pickBudget = (n > maxLines || totalLen > budget)
    && budget > omittedReserve(n)
    ? budget - omittedReserve(n) : budget;
  const picked = new Set<number>();
  let used = 0;
  for (let k = 0; k < n && picked.size < maxLines; k++) {
    const i = (offset + k) % n;
    if (used + candidates[i].length > pickBudget) continue;
    picked.add(i);
    used += candidates[i].length;
  }
  suppressed += n - picked.size;
  let text = candidates.filter((_, i) => picked.has(i)).join('');
  if (n - picked.size > 0
    && text.length + omittedNote(n - picked.size).length + 1 <= budget)
    text += omittedNote(n - picked.size) + '\n';
  return { text, chars: text.length, lines: picked.size, suppressed };
}

// ---- 意图回响投影（REPORT-169）：落档意图进下一轮投影，
// 同 projectDesires 可见性门——holder 须在场、欲望仍活跃、
// kind 已注册、target 信念覆盖；意图过期（>2 轮）不回响。----
const INTENT_ACTION_TEXT: Record<string, string> = {
  prepare: '筹备', approach: '找上门', scheme: '暗中谋划',
};
export function desireIntentEchoText(
  state: S,
  input: {
    turn: number;
    present: readonly string[];
    knownKinds?: readonly string[];
    deadAgents?: readonly string[];
    budgetChars: number;
  },
): string {
  const mind = state.mind;
  // REPORT-262：落档超帽未列计数在回响窗口（发生轮起 3 轮）
  // 内明说，只报数不报内容；窗口外不拿旧计数冒充。
  const storedOmitted = mind?.desireIntentsOmitted
    && Number.isInteger(mind.desireIntentsOmitted.count)
    && mind.desireIntentsOmitted.count > 0
    && input.turn - mind.desireIntentsOmitted.turn >= 0
    && input.turn - mind.desireIntentsOmitted.turn <= 2
    ? mind.desireIntentsOmitted.count : 0;
  if ((!mind?.desireIntents?.length && !storedOmitted)
    || !Array.isArray(input.knownKinds))
    return '';
  const knownKinds = new Set(
    input.knownKinds.filter((k): k is string => typeof k === 'string'));
  const present = new Set(input.present);
  const dead = new Set(input.deadAgents ?? []);
  // REPORT-197：回响只活 3 轮、预算是欲望块剩余——按落档序
  // 装配时靠后者三轮全被挤掉，意图落档却永不进投影。
  // 按轮轮转选取，输出仍按落档序；装得下时逐字不变。
  const candidates: string[] = [];
  for (const it of mind?.desireIntents ?? []) {
    if (!present.has(it.holder) || dead.has(it.holder)) continue;
    if (input.turn - it.turn < 0 || input.turn - it.turn > 2) continue;
    const d = (mind?.desires ?? []).find((x) => x.id === it.id);
    if (!d || d.satiated || d.holder !== it.holder || !mind) continue;
    if (projectionGroundReason(mind, d, knownKinds) !== null) continue;
    candidates.push(`${it.holder}正打算${INTENT_ACTION_TEXT[it.action] ?? '行动'}：`
      + `${it.kind}${it.target ? '（' + it.target + '）' : ''}\n`);
  }
  const n = candidates.length;
  // 步长按回响寿命 3 轮均分：步长 1 时三轮窗口只挪 2 位，
  // 尾行预留再吃一行覆盖更差（202）；均分步长三轮近不重叠。
  const step = Math.max(1, Math.ceil(n / 3));
  const offset = n > 0 && Number.isInteger(input.turn) && input.turn > 0
    ? (input.turn * step) % n : 0;
  const pick = (budget: number): Set<number> => {
    const picked = new Set<number>();
    let used = 0;
    for (let k = 0; k < n; k++) {
      const i = (offset + k) % n;
      if (used + candidates[i].length > budget) continue;
      picked.add(i);
      used += candidates[i].length;
    }
    return picked;
  };
  let picked = pick(input.budgetChars);
  if (picked.size === n && !storedOmitted)
    return candidates.filter((_, i) => picked.has(i)).join('');
  // REPORT-202：回响截断明说（201 五块同口径）——被剩余
  // 预算挤掉的意图静默消失，模型会当人物没打算行动。
  // 尾行长度预留在预算内重选；小预算装不下尾行则旧口径。
  // REPORT-262：未列数=预算挤掉+落档超帽，shown+未列守恒。
  const reserve = omittedReserve(n + storedOmitted);
  if (input.budgetChars > reserve) {
    picked = pick(input.budgetChars - reserve);
    const text = candidates.filter((_, i) => picked.has(i)).join('');
    const note = omittedNote(n - picked.size + storedOmitted) + '\n';
    if (text.length + note.length <= input.budgetChars)
      return text + note;
  }
  return candidates.filter((_, i) => picked.has(i)).join('');
}
