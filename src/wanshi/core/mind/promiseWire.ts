// MIND 承诺账本纯函数接线隔离预演（REPORT-066，合流前不接生产
// 写入路径；纯函数零模型调用、不改入参）。
//
// 为什么是它（DAG）：integrationBatches MIND-07-openitems-retire
// 依赖 MIND-02（隔离已完成），承诺账本是 openItems 的继任账本且
// 兑现证据直接引用认知账本事实 id（与 MIND-02 账本同源）；欲望
// 账本依赖场景/投影（MIND-03/04 未做），enqueue 调用点+裁决子页
// 要碰生产写入路径与 App.vue，合流前风险更高。
//
// 口径逐项对实验室 promise.js，不自创：
// - 五类 hook/debt/oath/threat/prophecy 同账；同 kind 同归一文本
//   的 open 条目重复立账拒绝（dup）；id=kind#seq。
// - 兑现须证据：无证据拒绝；f_ 开头证据须存在于认知账本事实；
//   部分兑现累计 paid，足额 status=paid。
// - 改期只有债权人可改，改后 tier 复位 normal。
// - 升级阶梯：逾期 <0 normal、<3 remind、<8 pressure、否则
//   breach；breach 自动生成世界事实 breach_<id> 并给债权人亲历
//   信念（conf=1），可被认知账本传播。
// - 死亡处置：债权人亡 debt 转遗产（heir）/oath·threat 消解/
//   hook 保留；债务人亡 oath 违约。
// - 投影只给到期/高压项、预算内截断（实验室 project 口径）。
// 与实验室的差异（登记，不静默）：
// 1. 实验室 advance() 内部 turn++ 且计息复利叠加，重放会重复
//    计息；此处显式传 turn，amount 按 stakes×(1+interest)^
//    (turn-buriedTurn) 派生，同轮重放 0 增量（回放幂等优先）。
//    已付清条目 amount 冻结在 paidTurn 派生值，不再增长。
// 2. 实验室同证据重复 payoff 会重复计 paid；此处同证据+同额
//    重放 0 增量回原引用，证据去重。
// 3. seq 单调计数器 promisesNextSeq 持久化（旧档读档回填、
//    分配口取计数器与现存后缀最大值之大自愈）；终态淘汰后
//    seq 不复用，违约事实 id 不与历史事实撞名。
// 4. 条数帽/证据帽实验室无；此处显式帽（types.ts）：超帽先淘汰
//    最旧终态，open 永不静默淘汰，全满显式 cap-exceeded 拒绝。
// 5. 立账校验实验室无（坏 kind/越界 stakes/未知人物照收）；此处
//    显式拒绝不落账（生产降级口径，同 MIND-01/065 差异方向）。
//    knownAgents 给定时 debtor/creditor 须已登记。
// 6. 投影在场门（REPORT-079 口径变更，探针 S7，待审判推翻）：
//    省略 presentAgents 不再全量投影——空投影 + 机器可读
//    reason 'present-required'（fail-closed 默认，调用方纪律
//    改 API 保证）；显式名单（含空名单=显式无人）按在场门
//    投影（债务人/债权人皆不在场或皆为空不投影）；宿主内部
//    全量面须显式传 PROMISE_PROJECTION_ALL（Symbol，不可能
//    误写、不可序列化、模型/存档文本冒充不了）。坏形状
//    （null/字符串/对象等）同省略处理。
import {
  MIND_PROMISE_CAP,
  MIND_PROMISE_EVIDENCE_CAP,
  MIND_PROMISE_NOTICE_CAP,
  SUPPORTED_MIND_VERSION,
  type MindBundleData,
  type MindPromiseBreachCause,
  type MindPromiseEntry,
  type MindPromiseEvent,
  type MindPromiseKind,
  type MindPromiseTier,
  type SceneSnapshot,
} from './types';
import { beliefIdOf, factIdOf } from './extractWire';
import { omittedNote, omittedReserve } from './omittedNote';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

export interface PromiseResult<T extends S> {
  state: T;
  ok: boolean;
  reason?: string;
  id?: string;
  status?: MindPromiseEntry['status'];
  dueTurn?: number | null;
  events: MindPromiseEvent[];
  changed: [string, string][];
}

const base = <T extends S>(state: T): PromiseResult<T> => ({
  state, ok: false, events: [], changed: [],
});

const KINDS = new Set(['hook', 'debt', 'oath', 'threat', 'prophecy']);
const normKey = (kind: string, text: string) =>
  kind + '::' + text.replace(/[\s，。；、]/gu, '');
const cloneMind = (mind: MindBundleData): MindBundleData =>
  JSON.parse(JSON.stringify(mind)) as MindBundleData;

function ensureMind<T extends S>(
  state: T, turn: number,
): { next: T; mind: MindBundleData } {
  const mind = state.mind
    ? cloneMind(state.mind)
    : { version: SUPPORTED_MIND_VERSION, turn, ledger: { facts: [], beliefs: [] } };
  mind.turn = Math.max(mind.turn, turn);
  mind.promises ??= [];
  return { next: { ...state, mind }, mind };
}

/** 违约事实+债权人信念+通知 outbox 单源（advance 逾期与
 * 死亡违约同口径）：迟到补兑后仍保留——「曾经违了」是世界
 * 事实，不删改历史。通知与状态转换同批落档，事件边沿触发
 * 被丢弃/崩溃也不丢通知；同 id 只入队一次（重放零增量）。
 * 事实/信念去重认 id 不认文本：同文异账第二次违约照记。 */
function recordBreach(
  mind: MindBundleData, p: MindPromiseEntry, turn: number,
  cause: MindPromiseBreachCause,
  overdueTurns: number | null, overdueTicks: number | null,
): void {
  p.breachedTurn ??= turn;
  p.breachCause ??= cause;
  const fid = 'breach_' + p.id.replace('#', '_');
  const text = `${p.debtor ?? '某人'}违了「${p.text}」`;
  if (!mind.ledger.facts.some((f) => f.id === fid))
    mind.ledger.facts.push({ id: fid, text, turn });
  if (p.creditor) {
    const bid = beliefIdOf(fid, p.creditor);
    const legacyId = beliefIdOf(factIdOf(text), p.creditor);
    if (!mind.ledger.beliefs.some((b) => b.id === bid
      || (b.id === legacyId && b.holder === p.creditor
        && b.text === text && b.turn === turn))) {
      mind.ledger.beliefs.push({
        id: bid, text, conf: 1, turn, holder: p.creditor,
      });
    }
  }
  mind.promiseNotices ??= [];
  if (!mind.promiseNotices.some((n) => n.id === p.id)) {
    mind.promiseNotices.push({
      id: p.id, kind: p.kind, text: p.text,
      debtor: p.debtor, creditor: p.creditor,
      cause, turn, overdueTurns, overdueTicks,
    });
    if (mind.promiseNotices.length > MIND_PROMISE_NOTICE_CAP) {
      const squeezed = mind.promiseNotices.length
        - MIND_PROMISE_NOTICE_CAP;
      mind.promiseNotices.splice(0, squeezed);
      mind.promiseNoticesOmitted =
        (mind.promiseNoticesOmitted ?? 0) + squeezed;
    }
  }
}

const promiseEventOf = (
  p: MindPromiseEntry, fromTier: MindPromiseTier,
  tier: MindPromiseTier, turn: number,
  cause: MindPromiseEvent['cause'],
  overdueTurns: number | null, overdueTicks: number | null,
): MindPromiseEvent => ({
  id: p.id, kind: p.kind, text: p.text,
  debtor: p.debtor, creditor: p.creditor,
  cause, fromTier, tier, turn, overdueTurns, overdueTicks,
  dueTurn: p.dueTurn, dueTick: p.dueTick ?? null,
});

/** seq 分配口：持久计数器与现存后缀最大值取大，写回计数器。 */
function allocPromiseSeq(mind: MindBundleData): number {
  const existingMax = (mind.promises ?? []).reduce((max, entry) => {
    const m = entry.id.match(/#(\d+)$/);
    return m ? Math.max(max, Number(m[1])) : max;
  }, 0);
  const persisted = Number.isSafeInteger(mind.promisesNextSeq)
    && (mind.promisesNextSeq as number) > 0
    ? mind.promisesNextSeq as number : 1;
  const seq = Math.max(persisted, existingMax + 1);
  mind.promisesNextSeq = seq + 1;
  return seq;
}

const amountAt = (p: MindPromiseEntry, turn: number): number => {
  if (p.interest <= 0) return p.amount;
  const end = p.status === 'paid' && p.paidTurn !== undefined
    ? p.paidTurn : turn;
  const elapsed = Math.max(0, end - p.buriedTurn);
  return +(p.stakes * (1 + p.interest) ** elapsed).toFixed(4);
};

// ---- 立账（实验室 bury）----
export interface BuryPromiseInput {
  kind: MindPromiseKind;
  text: string;
  debtor?: string | null;
  creditor?: string | null;
  dueIn?: number | null;
  /** 按天期限绝对 tick（REPORT-170，宿主按 worldTime 现值换算）。 */
  dueTick?: number | null;
  stakes?: number;
  interest?: number;
  turn: number;
  knownAgents?: readonly string[];
}

export function buryPromise<T extends S>(
  state: T, input: BuryPromiseInput,
): PromiseResult<T> {
  if (!input || typeof input !== 'object')
    return { ...base(state), reason: 'bad-input' };
  if (state.mind?.promises !== undefined
    && (!Array.isArray(state.mind.promises)
      || state.mind.promises.some((p) => !p || typeof p !== 'object')))
    return { ...base(state), reason: 'bad-state-shape' };
  const stakes = input.stakes ?? 5;
  const interest = input.interest ?? 0;
  if (!KINDS.has(input.kind)) return { ...base(state), reason: 'bad-kind' };
  if (typeof input.text !== 'string' || !input.text.trim()
    || input.text.length > 400)
    return { ...base(state), reason: 'bad-text' };
  if (!Number.isInteger(input.turn) || input.turn < 0)
    return { ...base(state), reason: 'bad-turn' };
  if (input.dueIn != null
    && (!Number.isInteger(input.dueIn) || input.dueIn <= 0))
    return { ...base(state), reason: 'bad-due-in' };
  if (input.dueTick != null
    && (!Number.isInteger(input.dueTick) || input.dueTick < 0))
    return { ...base(state), reason: 'bad-due-tick' };
  if (!(typeof stakes === 'number' && Number.isFinite(stakes)
    && stakes >= 0 && stakes <= 10))
    return { ...base(state), reason: 'bad-stakes' };
  if (!(typeof interest === 'number' && Number.isFinite(interest)
    && interest >= 0 && interest <= 1))
    return { ...base(state), reason: 'bad-interest' };
  for (const who of [input.debtor, input.creditor]) {
    if (who != null && (typeof who !== 'string' || !who.trim()))
      return { ...base(state), reason: 'bad-agent' };
    if (who != null && input.knownAgents
      && !input.knownAgents.includes(who))
      return { ...base(state), reason: 'unknown-agent:' + who };
  }
  const existing = state.mind?.promises ?? [];
  const key = normKey(input.kind, input.text);
  // dup：open 条目同键拒绝（实验室口径）；同 buriedTurn 的终态条目
  // 同键也拒绝——精确重放同一立账输入不得复活已兑现的账（回放幂等
  // 优先，REPORT-072 全链路串联发现）；异轮同文是真新账，照常立。
  const dup = existing.find(
    (p) => normKey(p.kind, p.text) === key
      && (p.status === 'open' || p.status === 'breached'
        || p.buriedTurn === input.turn));
  if (dup) return { ...base(state), reason: 'dup', id: dup.id };

  const { next, mind } = ensureMind(state, input.turn);
  const list = mind.promises!;
  while (list.length >= MIND_PROMISE_CAP) {
    // 淘汰序：paid/dissolved 先淘汰，breached 最后（仍可迟到
    // 补兑，淘汰即架空补兑）；全 open/breached 显式拒绝。
    let idx = list.findIndex((p) => p.status === 'paid' || p.status === 'dissolved');
    if (idx < 0) idx = list.findIndex((p) => p.status === 'breached');
    if (idx < 0) return { ...base(state), reason: 'cap-exceeded' };
    list.splice(idx, 1);
    // REPORT-275：淘汰终态累计明说，shown+evicted=曾入册全量。
    const prevEvicted = mind.promisesEvicted;
    mind.promisesEvicted = (Number.isInteger(prevEvicted)
      && (prevEvicted as number) > 0 ? prevEvicted as number : 0) + 1;
  }
  const seq = allocPromiseSeq(mind);
  const entry: MindPromiseEntry = {
    id: `${input.kind}#${seq}`,
    kind: input.kind,
    text: input.text,
    debtor: input.debtor ?? null,
    creditor: input.creditor ?? null,
    stakes,
    interest,
    buriedTurn: input.turn,
    dueTurn: input.dueIn == null ? null : input.turn + input.dueIn,
    ...(input.dueTick != null ? { dueTick: input.dueTick } : {}),
    status: 'open',
    paid: 0,
    amount: stakes,
    tier: 'normal',
    evidence: [],
  };
  list.push(entry);
  return { ...base(next), ok: true, id: entry.id, status: 'open',
    dueTurn: entry.dueTurn };
}

// ---- 兑现（实验室 payoff，证据门）----
export function payoffPromise<T extends S>(
  state: T, id: string,
  opts: { evidence?: string | null; amount?: number | null; turn: number },
): PromiseResult<T> {
  const entry = (Array.isArray(state.mind?.promises)
    ? state.mind.promises : []).find((p) => p && p.id === id);
  // 迟到补兑：breached 照样可兑（部分付保持 breached 不回 open，
  // 足额转 paid、tier 保留 breach 作迟到标记、违约事实保留）。
  if (!entry || (entry.status !== 'open' && entry.status !== 'breached') || !opts)
    return { ...base(state), reason: 'not-open', id };
  if (!opts.evidence || typeof opts.evidence !== 'string'
    || !opts.evidence.trim())
    return { ...base(state), reason: 'evidence-required', id };
  if (opts.amount != null
    && !(typeof opts.amount === 'number' && Number.isFinite(opts.amount)
      && opts.amount > 0))
    return { ...base(state), reason: 'bad-amount', id };
  if (opts.evidence.startsWith('f_')
    && !(state.mind?.ledger.facts ?? []).some((f) => f.id === opts.evidence))
    return { ...base(state), reason: 'evidence-not-found', id };
  // breached 额冻结在违约轮存量值：模型从未看见违约后现额，
  // 按息率续算到补兑轮会跳涨误结；open 照常派生。
  const amount = entry.status === 'breached' ? entry.amount
    : amountAt(entry, opts.turn);
  // 同证据重放一律 0 增量回原引用（JUDGE-PACK-063-077 探针 R6b：
  // 此前省略 amount 的同证据重放会补付剩余并结清，与显式 amount
  // 重放口径不一致；同证据第二笔分期本就被显式形挡下，统一挡）。
  if (entry.evidence.includes(opts.evidence))
    return { ...base(state), ok: true, id, status: entry.status };
  // 超额兑现钳到剩余（探针 R6c：paid 不得超过 amount）。
  const payAmount = Math.min(opts.amount ?? amount - entry.paid,
    Math.max(0, amount - entry.paid));
  if (entry.evidence.length >= MIND_PROMISE_EVIDENCE_CAP
    && !entry.evidence.includes(opts.evidence))
    return { ...base(state), reason: 'evidence-cap-exceeded', id };

  const { next, mind } = ensureMind(state, opts.turn);
  const p = mind.promises!.find((x) => x.id === id)!;
  p.amount = amount;
  if (!p.evidence.includes(opts.evidence)) p.evidence.push(opts.evidence);
  p.paid = +(p.paid + payAmount).toFixed(4);
  const wasBreached = p.status === 'breached';
  if (p.paid >= p.amount) {
    p.status = 'paid';
    p.paidTurn = opts.turn;
    if (wasBreached) {
      // 补兑本身留痕：迟到补兑事实+债权人信念与违约事实并存，
      // 债权人记忆更新为「违了又补上了」，不抹违约。
      const fid = 'latepaid_' + p.id.replace('#', '_');
      const text = `${p.debtor ?? '某人'}迟到补兑了「${p.text}」`;
      if (!mind.ledger.facts.some((f) => f.id === fid || f.text === text))
        mind.ledger.facts.push({ id: fid, text, turn: opts.turn });
      if (p.creditor && !mind.ledger.beliefs.some(
        (b) => b.holder === p.creditor && b.text === text)) {
        mind.ledger.beliefs.push({
          id: beliefIdOf(factIdOf(text), p.creditor),
          text, conf: 1, turn: opts.turn, holder: p.creditor,
        });
      }
    }
  }
  return { ...base(next), ok: true, id, status: p.status };
}

// ---- 改期（实验室 renegotiate，债权人门）----
export function renegotiatePromise<T extends S>(
  state: T, id: string,
  opts: { byCreditor: string; extendBy: number; turn: number;
    /** 按天期限顺延 tick（REPORT-174：dueTick 账改期，
     * 与 extendBy 轮数二选一供给，另一项传 0）。 */
    extendTicks?: number;
    /** 可选幂等键（JUDGE-PACK-063-077 探针 R5）：宿主重试须带
     * 同一 renegotiateId，经 appliedIds 去重 0 增量；不带则沿
     * 实验室口径每次都延期，宿主不得无键重试。 */
    renegotiateId?: string },
): PromiseResult<T> {
  const entry = state.mind?.promises?.find((p) => p.id === id);
  if (!entry || entry.status !== 'open')
    return { ...base(state), reason: 'not-open', id };
  if (opts.byCreditor !== entry.creditor)
    return { ...base(state), reason: 'only-creditor', id };
  if (!Number.isInteger(opts.extendBy) || opts.extendBy < 0
    || (opts.extendTicks !== undefined
      && (!Number.isInteger(opts.extendTicks) || opts.extendTicks < 0))
    || (opts.extendBy <= 0 && !(opts.extendTicks ?? 0)))
    return { ...base(state), reason: 'bad-extend-by', id };
  const appliedKey = opts.renegotiateId
    ? `promise-renegotiate:${id}:${opts.renegotiateId}` : null;
  if (appliedKey && state.mind?.appliedIds?.includes(appliedKey))
    return { ...base(state), ok: true, id, dueTurn: entry.dueTurn };
  const { next, mind } = ensureMind(state, opts.turn);
  const p = mind.promises!.find((x) => x.id === id)!;
  // 双轨同延：债权人同意延期是延整笔期限，只延一轨会让
  // 另一轨同轮 advance 立刻升回 pressure/breach（刚同意
  // 就违约）。轮→天按 1轮=2刻、天→轮向上取整不缩水；
  // 原本无该轨不新造期限轨。
  if (opts.extendBy > 0) {
    p.dueTurn = (p.dueTurn ?? opts.turn) + opts.extendBy;
    if (p.dueTick != null) p.dueTick += opts.extendBy * 2;
  }
  if (opts.extendTicks) {
    p.dueTick = (p.dueTick ?? opts.turn * 2) + opts.extendTicks;
    if (p.dueTurn != null)
      p.dueTurn += Math.ceil(opts.extendTicks / 2);
  }
  p.tier = 'normal';
  if (appliedKey) {
    mind.appliedIds ??= [];
    mind.appliedIds.push(appliedKey);
  }
  return { ...base(next), ok: true, id, dueTurn: p.dueTurn };
}

// ---- 原谅消解（债权人亲口免除，open/breached 均可）----
/** 债权人原谅/放弃：此前 breached 除迟到补兑无出口，债权人
 * 明说算了账还永远催。门同改期（只有债权人）+证据门同兑现
 * （正文真发生才消解，模型不能替债权人原谅）。终态 dissolved
 * 不冒充 paid；breached 的违约事实保留，原谅另记事实+债权人
 * 信念。hook/prophecy 无债权人不在此列（走 #N已放弃）。 */
export function forgivePromise<T extends S>(
  state: T, id: string,
  opts: { byCreditor: string; evidence?: string | null; turn: number },
): PromiseResult<T> {
  const entry = (Array.isArray(state.mind?.promises)
    ? state.mind.promises : []).find((p) => p && p.id === id);
  if (!entry || (entry.status !== 'open' && entry.status !== 'breached'))
    return { ...base(state), reason: 'not-open', id };
  // 消解人按 kind：debt/oath 债权人免除，threat 发威胁的欠方
  // 撤回（债权人「原谅」消不掉威胁）；hook/prophecy 无当事人
  // 不开免门（放弃走摘要 void/镜像）。
  const dissolver = entry.kind === 'threat' ? entry.debtor
    : (entry.kind === 'debt' || entry.kind === 'oath')
      ? entry.creditor : null;
  if (!dissolver || opts.byCreditor !== dissolver)
    return { ...base(state), reason: 'only-creditor', id };
  if (!opts.evidence || typeof opts.evidence !== 'string'
    || !opts.evidence.trim() || opts.evidence.length > 256)
    return { ...base(state), reason: 'evidence-required', id };
  if (opts.evidence.startsWith('f_')
    && !(state.mind?.ledger.facts ?? []).some((f) => f.id === opts.evidence))
    return { ...base(state), reason: 'evidence-not-found', id };
  if (!Number.isInteger(opts.turn) || opts.turn < 0)
    return { ...base(state), reason: 'bad-turn', id };
  const { next, mind } = ensureMind(state, opts.turn);
  const p = mind.promises!.find((x) => x.id === id)!;
  const wasBreached = p.status === 'breached';
  p.status = 'dissolved';
  p.dissolvedTurn = opts.turn;
  p.forgivenBy = opts.byCreditor;
  p.dissolveEvidence = opts.evidence;
  const fid = 'forgiven_' + p.id.replace('#', '_');
  const text = p.kind === 'threat'
    ? `${opts.byCreditor}撤回了「${p.text}」，不再追究`
    : wasBreached
      ? `${opts.byCreditor}原谅了「${p.text}」的违约，不再追究`
      : `${opts.byCreditor}免除了「${p.text}」，不再追究`;
  if (!mind.ledger.facts.some((f) => f.id === fid || f.text === text))
    mind.ledger.facts.push({ id: fid, text, turn: opts.turn });
  for (const holder of [p.debtor, p.creditor]) {
    if (!holder || mind.ledger.beliefs.some(
      (b) => b.holder === holder && b.text === text)) continue;
    mind.ledger.beliefs.push({
      id: beliefIdOf(factIdOf(text), holder),
      text, conf: 1, turn: opts.turn, holder,
    });
  }
  return { ...base(next), ok: true, id, status: 'dissolved',
    changed: [[id, 'forgiven']] };
}

// ---- 死亡处置（实验室 onDeath）----
export function promiseOnDeath<T extends S>(
  state: T, agent: string,
  opts: { heir?: string | null; turn: number;
    /** 多继承人分家产（REPORT-176）：share 为百分比，和须
     * 100；单人 heir 为其特例。拆债 amount/paid/stakes
     * 同比、末份取余守恒总额。 */
    heirs?: { name: string; share: number }[] | null;
    /** 本轮权威亡者全名单：欠誓者与债权人同亡时违约优先
     * 于消解（与供给顺序无关）；自誓恒消解。未供给沿旧口径。 */
    deadAgents?: readonly string[]; nowTick?: number | null },
): PromiseResult<T> {
  const heirs = opts.heirs?.length ? opts.heirs
    : opts.heir ? [{ name: opts.heir, share: 100 }] : null;
  const heirsOk = !!heirs && heirs.every((h) => h.name
    && Number.isFinite(h.share) && h.share > 0 && h.share <= 100)
    && Math.abs(heirs.reduce((a, h) => a + h.share, 0) - 100) < 1e-9
    && new Set(heirs.map((h) => h.name)).size === heirs.length;
  const existing = state.mind?.promises ?? [];
  const debtCount = existing.filter((p) => (p.status === 'open'
    || p.status === 'breached')
    && p.creditor === agent && p.kind === 'debt').length;
  // 拆债会超条数帽则债不转（留亡者名下待遗产），誓/威胁
  // 消解与欠誓违约照常，不静默淘汰 open 条目腾位。
  const canInherit = heirsOk && existing.length
    + debtCount * ((heirs?.length ?? 1) - 1) <= MIND_PROMISE_CAP;
  // REPORT-277：拆债超帽不转须显式信号供结算层回响，
  // 此前 ok:true 无信号，模型当已转移。无继承人/坏份额
  // 不是超帽，不带此信号。
  const capReason = heirsOk && debtCount > 0 && !canInherit
    ? { reason: 'cap-exceeded' } : {};
  const deadSet = new Set(opts.deadAgents ?? []);
  // 同亡确定性：欠誓者也亡（且非自誓）时债权人亡不先消解，
  // 留给欠方处置转违约，两种供给顺序结果一致。
  const dissolvesOnCreditorDeath = (p: MindPromiseEntry): boolean =>
    p.status === 'open' && p.creditor === agent
    && (p.kind === 'oath' || p.kind === 'threat')
    && !(p.kind === 'oath' && p.debtor && p.debtor !== agent
      && deadSet.has(p.debtor));
  const affected = existing.filter((p) => (
    // breached debt 欠账仍在，债权人亡一并转继承人（补兑有对象）；
    // breached oath/threat 是否随债权人亡消解未定，不顺手改。
    ((p.status === 'open' || p.status === 'breached')
      && p.creditor === agent && p.kind === 'debt' && canInherit)
    || dissolvesOnCreditorDeath(p)
    || (p.status === 'open' && p.debtor === agent && p.kind === 'oath'
      && p.creditor !== agent)));
  if (!affected.length)
    return { ...base(state), ok: true, ...capReason };
  const { next, mind } = ensureMind(state, opts.turn);
  const changed: [string, string][] = [];
  const events: MindPromiseEvent[] = [];
  const splits: MindPromiseEntry[] = [];
  for (const p of mind.promises!) {
    if (p.status !== 'open'
      && !(p.status === 'breached' && p.kind === 'debt'
        && p.creditor === agent && canInherit)) continue;
    if (p.creditor === agent) {
      if (p.kind === 'debt' && canInherit && heirs) {
        const round4 = (n: number) => +n.toFixed(4);
        const orig = { amount: p.amount, paid: p.paid, stakes: p.stakes };
        let usedAmount = 0; let usedPaid = 0; let usedStakes = 0;
        heirs.forEach((h, i) => {
          const last = i === heirs.length - 1;
          const amount = last ? round4(orig.amount - usedAmount)
            : round4(orig.amount * h.share / 100);
          const paid = last ? round4(orig.paid - usedPaid)
            : round4(orig.paid * h.share / 100);
          const stakes = last ? round4(orig.stakes - usedStakes)
            : round4(orig.stakes * h.share / 100);
          usedAmount += amount; usedPaid += paid; usedStakes += stakes;
          if (i === 0) {
            p.creditor = h.name; p.amount = amount;
            p.paid = paid; p.stakes = stakes;
          } else {
            let id = `${p.id}~h${i}`;
            while (mind.promises!.some((x) => x.id === id)
              || splits.some((x) => x.id === id)) id += '~';
            splits.push({ ...p, id, creditor: h.name,
              amount, paid, stakes, evidence: [...p.evidence] });
          }
        });
        changed.push([p.id, 'inherited']);
        if (p.status === 'breached' && heirs) {
          // 继承人接手违约债须知道已违约：逐人补信念；
          // 未送达通知的债权人同步为首位继承人（其余继承人
          // 靠投影当前账目当事人判定送达资格）。
          const text = `${p.debtor ?? '某人'}违了「${p.text}」`;
          const fid = 'breach_' + p.id.replace('#', '_');
          for (const h of heirs) {
            const bid = beliefIdOf(fid, h.name);
            if (!mind.ledger.beliefs.some((b) => b.id === bid))
              mind.ledger.beliefs.push({
                id: bid, text, conf: 1, turn: opts.turn,
                holder: h.name,
              });
          }
          const notice = mind.promiseNotices?.find((n) => n.id === p.id);
          if (notice) notice.creditor = heirs[0].name;
        }
      } else if (dissolvesOnCreditorDeath(p)) {
        p.status = 'dissolved';
        changed.push([p.id, 'dissolved']);
      }
    }
    if (p.debtor === agent && p.kind === 'oath' && p.status === 'open'
      && p.creditor !== agent) {
      const fromTier = p.tier;
      const overdueTurns = p.dueTurn == null
        ? null : opts.turn - p.dueTurn;
      const overdueTicks = p.dueTick == null || opts.nowTick == null
        ? null : opts.nowTick - p.dueTick;
      p.status = 'breached';
      p.tier = 'breach';
      recordBreach(mind, p, opts.turn, 'death',
        overdueTurns, overdueTicks);
      events.push(promiseEventOf(p, fromTier, 'breach',
        opts.turn, 'death', overdueTurns, overdueTicks));
      changed.push([p.id, 'breached-by-death']);
    }
  }
  if (splits.length) mind.promises!.push(...splits);
  return { ...base(next), ok: true, changed, events, ...capReason };
}

// ---- 每轮推进（实验室 advance：计息派生 + 升级阶梯 + 违约事实）----
export function advancePromises<T extends S>(
  state: T, turn: number, nowTick?: number | null,
): PromiseResult<T> {
  if (!Number.isInteger(turn) || turn < 0)
    return { ...base(state), reason: 'bad-turn' };
  if (state.mind && turn < state.mind.turn)
    return { ...base(state), reason: 'stale-turn' };
  const existing = state.mind?.promises ?? [];
  if (!existing.length) return { ...base(state), ok: true };

  // 先算变化，无变化回原引用（同轮重放 0 增量）。
  type Change = { p: MindPromiseEntry; amount: number;
    tier: MindPromiseTier; cause: MindPromiseEvent['cause'];
    overdueTurns: number | null; overdueTicks: number | null };
  const changes: Change[] = [];
  for (const p of existing) {
    if (p.status !== 'open') continue;
    const amount = amountAt(p, turn);
    let tier = p.tier;
    // 双轨取先到者（REPORT-170）：按轮与按天（tick/2）同阈值，
    // 故事时间一跳多日不再等轮数慢慢逾期。
    const rank = { normal: 0, remind: 1, pressure: 2, breach: 3 } as const;
    const tierOf = (overdue: number): MindPromiseTier =>
      overdue < 0 ? 'normal' : overdue < 3 ? 'remind'
        : overdue < 8 ? 'pressure' : 'breach';
    const overdueTurns = p.dueTurn == null ? null : turn - p.dueTurn;
    const overdueTicks = p.dueTick != null && nowTick != null
      && Number.isInteger(nowTick) && nowTick >= 0
      ? nowTick - p.dueTick : null;
    const turnTier = overdueTurns == null
      ? 'normal' as MindPromiseTier : tierOf(overdueTurns);
    const tickTier = overdueTicks == null
      ? 'normal' as MindPromiseTier : tierOf(overdueTicks / 2);
    tier = rank[tickTier] > rank[turnTier] ? tickTier : turnTier;
    const cause: MindPromiseEvent['cause'] =
      rank[turnTier] === rank[tier] && rank[tickTier] === rank[tier]
        && overdueTurns != null && overdueTicks != null
        ? 'overdue-both'
        : rank[tickTier] === rank[tier] && overdueTicks != null
          && rank[tickTier] > rank[turnTier]
          ? 'overdue-tick'
          : overdueTurns != null ? 'overdue-turn' : 'tier-change';
    // 伏笔/预言过期不是违约：hook/prophecy 封顶 pressure，
    // 不转 breached、不生成违约事实（忘了写兑现≠某人违约）。
    if ((p.kind === 'hook' || p.kind === 'prophecy') && tier === 'breach')
      tier = 'pressure';
    if (amount !== p.amount || tier !== p.tier)
      changes.push({ p, amount, tier, cause, overdueTurns, overdueTicks });
  }
  if (!changes.length) return { ...base(state), ok: true };

  const { next, mind } = ensureMind(state, turn);
  const events: PromiseResult<T>['events'] = [];
  for (const { p: before, amount, tier, cause,
    overdueTurns, overdueTicks } of changes) {
    const p = mind.promises!.find((x) => x.id === before.id)!;
    p.amount = amount;
    if (tier === p.tier) continue;
    const fromTier = p.tier;
    p.tier = tier;
    events.push(promiseEventOf(p, fromTier, tier, turn,
      tier === 'breach' ? cause : 'tier-change',
      overdueTurns, overdueTicks));
    if (tier === 'breach') {
      p.status = 'breached';
      recordBreach(mind, p, turn, 'overdue',
        overdueTurns, overdueTicks);
    }
  }
  return { ...base(next), ok: true, events };
}

// ---- 投影（实验室 project + 在场门 fail-closed，REPORT-079）----
/** 宿主内部全量投影显式标记：Symbol 不可能误写、不可序列化，
 * 省略/字符串/存档文本都冒充不了。只许宿主内部面使用，
 * 注入面必须给在场名单。 */
export const PROMISE_PROJECTION_ALL: unique symbol = Symbol(
  'mind.promiseProjection.hostInternalAll');

export function projectPromises(
  state: S,
  opts: { turn: number; budgetChars?: number; nowTick?: number | null;
    presentAgents?: readonly string[] | typeof PROMISE_PROJECTION_ALL;
    /** REPORT-185：false 时不投 kind=hook（openItems 钩子行
     * 仍在展示面，避免双注入）；缺省投，钩子公开可见不设
     * 在场门（无债务人/债权人，drop 清副本后不藏账）。 */
    includeHooks?: boolean;
    /** REPORT-188：逐条排除仍在 openItems 展示的钩子文本
     * （归一计数，同文多件只排除展示件数）。185 全有全无
     * 致脏钩子残留时已清副本钩子两边不见、藏账。 */
    excludeHookTexts?: readonly string[];
    /** 违约通知已覆盖的承诺 id：抑制 breached 行防同轮讲
     * 两遍（通知行被预算截掉时两者都不出、下轮重试）。 */
    excludePromiseIds?: readonly string[] },
): { text: string; chars: number; ids: string[]; reason?: string } {
  const budget = opts.budgetChars ?? 600;
  if (opts.presentAgents !== PROMISE_PROJECTION_ALL
    && !Array.isArray(opts.presentAgents))
    return { text: '', chars: 0, ids: [], reason: 'present-required' };
  const present = opts.presentAgents === PROMISE_PROJECTION_ALL
    ? null : new Set(opts.presentAgents);
  const normHook = (t: string): string =>
    t.replace(/\s+/gu, ' ').trim().replace(/[，。；、\s]+/gu, '');
  const excludeCounts = new Map<string, number>();
  for (const t of opts.excludeHookTexts ?? []) {
    if (typeof t !== 'string') continue;
    const k = normHook(t);
    if (k) excludeCounts.set(k, (excludeCounts.get(k) ?? 0) + 1);
  }
  const open = (state.mind?.promises ?? [])
    .filter((p) => {
      // breached 照常投影：违约账不可见=模型无从补兑（迟到补兑
      // 须先看见）。hook/prophecy 永不 breached，不受影响。
      if (p.status !== 'open' && p.status !== 'breached') return false;
      if (opts.includeHooks === false && p.kind === 'hook') return false;
      if (p.kind === 'hook' && excludeCounts.size) {
        const k = normHook(p.text);
        const n = excludeCounts.get(k) ?? 0;
        if (n > 0) { excludeCounts.set(k, n - 1); return false; }
      }
      return true;
    })
    .sort((a, b) => (a.dueTurn ?? 1e9) - (b.dueTurn ?? 1e9)
      || b.stakes - a.stakes);
  // REPORT-190：先建候选行再选取——钩子保底预算 1/3，
  // 否则近到期承诺塞满 600 字、远期钩子排尾全截，
  // 189 豁免被预算吃掉；超预算行跳过续选短行，
  // 不再 break 一条长行挡住后面全部。
  const candidates: { id: string; hook: boolean; farHook: boolean;
    party: string; tierRank: number; line: string }[] = [];
  const excludeIds = new Set(opts.excludePromiseIds ?? []);
  for (const p of open) {
    if (excludeIds.has(p.id)) continue;
    // REPORT-189：钩子豁免远期过滤——伏笔不是催讨，
    // 清单期一直展示，清副本后藏到临近才出模型忘伏笔。
    if (p.kind !== 'hook' && p.status === 'open' && p.tier === 'normal'
      && (p.dueTurn != null || p.dueTick != null)
      && (p.dueTurn == null || p.dueTurn - opts.turn > 5)
      && (p.dueTick == null
        || (opts.nowTick != null && p.dueTick - opts.nowTick > 10))) continue;
    if (present && p.kind !== 'hook'
      && !((p.debtor && present.has(p.debtor))
      || (p.creditor && present.has(p.creditor)))) continue;
    const due = p.dueTick != null && opts.nowTick != null
      ? `（${Math.ceil((p.dueTick - opts.nowTick) / 2)}天）`
      : p.dueTurn != null ? `（${p.dueTurn - opts.turn}轮）` : '';
    // REPORT-173 分期回响：已付一部分的报已付/额，
    // 模型才知道还差多少，不重复全额催讨。
    const paidNote = p.paid > 0 ? `（已付${p.paid}/${p.amount}）` : '';
    // REPORT-174 计息回响：报息率与现额，模型才知道拖下去
    // 涨多少，不按本金催讨/结清。
    const intNote = p.interest > 0
      ? `（息${+(p.interest * 100).toFixed(2)}%/轮，现额${p.amount}）` : '';
    const kindLabel = { hook: '伏笔', debt: '债', oath: '誓',
      threat: '威胁', prophecy: '预言' }[p.kind];
    const breachWhy = p.breachCause === 'death' ? '欠誓者身故'
      : p.breachCause === 'overdue' ? '逾期未兑' : '成因未明（旧账）';
    const overdueNote = [
      p.dueTurn != null && opts.turn > p.dueTurn
        ? `逾期${opts.turn - p.dueTurn}轮` : '',
      p.dueTick != null && opts.nowTick != null
        && opts.nowTick > p.dueTick
        ? `逾期${Math.ceil((opts.nowTick - p.dueTick) / 2)}天` : '',
    ].filter(Boolean).join('、');
    const line = p.status === 'breached'
      ? `[${p.id}·已违约] ${p.text}（${kindLabel}，${p.debtor ?? '某人'}欠${p.creditor ?? '某人'}，${breachWhy}${overdueNote ? '，' + overdueNote : ''}，仍可补兑：[诺结] 内容|据:证据；债权人原谅了写[诺免] 内容|许:债权人|据:证据）${paidNote}\n`
      : `[${p.id}·${p.tier}] ${p.text}${due}${paidNote}${intNote}\n`;
    candidates.push({ id: p.id, hook: p.kind === 'hook',
      farHook: p.kind === 'hook'
        && (p.dueTurn == null || p.dueTurn - opts.turn > 5)
        && (p.dueTick == null || opts.nowTick == null
          || p.dueTick - opts.nowTick > 10),
      // REPORT-200 当事人键：在场债务人优先（义务承担者），
      // 否则在场债权人；全量面取债务人。钩子自成一组。
      party: p.kind === 'hook' ? '\0hook'
        : (p.debtor && (!present || present.has(p.debtor)) ? p.debtor
          : p.creditor ?? p.debtor ?? p.id),
      tierRank: { normal: 0, remind: 1, pressure: 2, breach: 3 }[p.tier],
      line });
  }
  const picked = new Set<number>();
  let used = 0;
  // REPORT-201 截断明说：候选总长超帽预留尾行，只计可见
  // 候选被帽截数（不在场当事人/远期 normal 不计数）。
  const totalLen = candidates.reduce((s, c) => s + c.line.length, 0);
  const pickBudget = totalLen > budget
    && budget > omittedReserve(candidates.length)
    ? budget - omittedReserve(candidates.length) : budget;
  const reserve = Math.floor(pickBudget / 3);
  let hookUsed = 0;
  // REPORT-195：远期钩子按轮轮转窗口——极端量下尾部
  // 钩子不再每轮被截藏账，多轮内每条浮现；近到期
  // 钩子恒优先不轮转。轮转只改选取序，输出仍到期序。
  const farIdx = candidates
    .map((c, i) => (c.farHook ? i : -1)).filter((i) => i >= 0);
  const rot = farIdx.length
    ? ((opts.turn % farIdx.length) + farIdx.length) % farIdx.length : 0;
  const farOrder = [...farIdx.slice(rot), ...farIdx.slice(0, rot)];
  const pickReserve = (i: number) => {
    const c = candidates[i];
    if (picked.has(i) || hookUsed + c.line.length > reserve) return;
    picked.add(i); hookUsed += c.line.length; used += c.line.length;
  };
  candidates.forEach((c, i) => { if (c.hook && !c.farHook) pickReserve(i); });
  farOrder.forEach(pickReserve);
  const pickFill = (i: number) => {
    const c = candidates[i];
    if (picked.has(i) || used + c.line.length > pickBudget) return;
    picked.add(i); used += c.line.length;
  };
  // REPORT-200：填充选取不再纯到期序——一名在场者多笔
  // 近到期承诺装满预算，其余在场者每轮零投影。改 tier
  // 分桶（紧急先行，breach/pressure 不轮转、按到期序
  // 公平），桶内按当事人轮转：每人首笔先于他人次笔；
  // remind/normal 桶当事人序随轮旋转，当事人多于行数
  // 时多轮内浮现。输出仍到期序，装得下逐字不变。
  const fillOrder: number[] = [];
  for (let rank = 3; rank >= 0; rank--) {
    const byParty = new Map<string, number[]>();
    candidates.forEach((c, i) => {
      if (c.farHook || c.tierRank !== rank) return;
      const q = byParty.get(c.party) ?? [];
      q.push(i); byParty.set(c.party, q);
    });
    let parties = [...byParty.keys()];
    if (rank <= 1 && parties.length > 1) {
      const r = ((opts.turn % parties.length) + parties.length)
        % parties.length;
      parties = [...parties.slice(r), ...parties.slice(0, r)];
    }
    const depth = Math.max(0,
      ...parties.map((k) => byParty.get(k)!.length));
    for (let d = 0; d < depth; d++)
      for (const k of parties) {
        const i = byParty.get(k)![d];
        if (i !== undefined) fillOrder.push(i);
      }
  }
  fillOrder.forEach(pickFill);
  farOrder.forEach(pickFill);
  let text = '';
  const ids: string[] = [];
  candidates.forEach((c, i) => {
    if (!picked.has(i)) return;
    text += c.line; ids.push(c.id);
  });
  const omitted = candidates.length - picked.size;
  if (omitted > 0
    && text.length + omittedNote(omitted).length + 1 <= budget)
    text += omittedNote(omitted) + '\n';
  return { text, chars: text.length, ids };
}
