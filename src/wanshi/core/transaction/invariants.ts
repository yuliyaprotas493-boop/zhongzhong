/** 第 25 模块 P1：12 条不变量在提交门内的可执行检查（C4）。
 *
 * 本文件只做门内检查，不接管生产者、不写权威状态、不碰旧写口。
 * 每条不变量一个纯函数：输入隔离快照 + 批，输出通过 / 拒绝码 / 原因。
 * `execute` 只做编排：按设计 §3.2 的顺序调用 `checkBatchInvariants`，任一失败
 * 拒绝整批（事务 abort，不发布新状态/正文/回执）。
 *
 * 门内顺序（设计 §3.2）：幂等（事务内查批 ID 与哈希，已在 execute 里）→
 * schema/版本/命令白名单（execute 里）→ 依赖拓扑 → 可信主体/回执 →
 * 来源 → 引用 → 分支 → 时间 → 生命周期 → 资源/所有权 → 历史 →
 * 发布一致性 → 失败与原子性（E13）。
 *
 * 保守拒绝原则：设计 §7 未定的东西（来源权威全表、逐命令规则、自由文本
 * 证明、完整状态机、跨分支全字段规则）本波不编假标准——
 * 凡是需要未定规则才能放行的，一律拒绝，并写进报告未解决清单。
 * 回执登记表已建（meta store，宿主签发/同事务单次消费，见 transaction/index.ts）。
 * 归档批（archive.migrate / archive.import）是本波门内唯一已接管的
 * 生产者形状：其来源就是 sourceFingerprint，其隔离记录（quarantined）
 * 不是 E13 的待核对结算，不触发 pending 拒绝。
 */
import type { GameState, IdentityErrorCode, V2SlotRecord } from '../../types';
import { sha256 } from '../random/sha256';

/* —— 批的结构形状（与 transaction/index.ts 的 Batch/Command 结构一致，
 * 这里只声明检查需要读的字段，避免循环导入） —— */
export interface InvariantCommand {
  kind: string;
  commandId: string;
  payload: unknown;
  dependsOn?: string[];
}
export interface InvariantBatch {
  schemaVersion: number;
  rulesVersion: string;
  storeId: string;
  slotId: string;
  branchId: string;
  baseRevision: number;
  batchId: string;
  actor: string;
  cause: string;
  commands: InvariantCommand[];
}

export type InvariantCheck =
  | { ok: true }
  | { ok: false; code: IdentityErrorCode; commandId?: string; details: string };

function fail(code: IdentityErrorCode, details: string, commandId?: string): InvariantCheck {
  return commandId ? { ok: false, code, commandId, details } : { ok: false, code, details };
}
const pass: InvariantCheck = { ok: true };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}
function contentHash(text: string): string {
  return toHex(sha256(new TextEncoder().encode(text)));
}

/* —— 门内冻结的最小允许集（C4 显式定案，未定部分不在此表里，见文件头） —— */
/** 可信宿主主体：只有宿主适配器能提批；模型/AI 永远不能是 actor。
 * random-core（W-GATE-KINDS 接 C2 缝）：确定性抽核是宿主侧程序，不是模型；
 * 门里另有主体绑定（index.ts）：它只许提 random.commit，别的 kind 一律 UNAUTHORIZED。 */
export const TRUSTED_ACTORS = ['host', 'player', 'system', 'migration', 'import', 'random-core'] as const;
/** 来源类型允许集：结构事实只认这些生产者；模型文本只能是 trust:'claim' 的主张。 */
export const SOURCE_TYPES = ['host', 'tool', 'player', 'migration', 'import', 'rule', 'system'] as const;
/** 生命周期允许边（最小冻结集；完整状态机未核实，未在表里的迁移一律拒绝）。 */
export const LIFECYCLE_EDGES: Record<string, Record<string, string[]>> = {
  phase: { character: ['life', 'ended'], life: ['ended'], ended: [] },
};
/** 跨分支携带允许字段表：设计 §7 未定，本波为空——任何携带声明都被拒绝，待领域定案。 */
export const ALLOWED_CARRY_FIELDS: readonly string[] = [];

/** 隔离快照：事务内重读的真实基线（读自 V2SlotRecord 的 state + 迁移记录）。
 * 测试可直接用 makeTestSnapshot 构造，不必经过 IDB。 */
export interface InvariantSnapshot {
  storeId: string;
  slotId: string;
  branchId: string;
  revision: number;
  /** 单调时钟：gameTime.day（若有）否则 step；时间检查的基线。 */
  gameTime: number;
  turn: number;
  updatedAtMs: number | null;
  ended: boolean;
  phase: string;
  /** 账面余额：owner -> currency -> 净额（ledger income − expense）。 */
  balances: Record<string, Record<string, number>>;
  /** 持有物：owner -> item -> qty（dash.items）。 */
  holdings: Record<string, Record<string, number>>;
  /** 锁定物：`item:<name>` -> 抵押登记（pledges，未释放完即锁定）。 */
  locked: Record<string, { owner: string; qty: number; releasedQty: number; pledgeId: string }>;
  /** 稳定实体：id -> {type, branchId}（迁移映射 + 事件 + 图鉴；名字不是稳定 ID，不进此表）。 */
  entities: Record<string, { type: string; branchId: string }>;
  /** 生命周期当前态：entityId -> state（'phase' 是主角人生阶段）。 */
  lifecycle: Record<string, string>;
  /** 已提交历史：recordId -> {hash, revision}（消息按下标、事件按 ID）。 */
  history: Record<string, { hash: string; revision: number }>;
  /** 回执登记：receiptId -> 宿主回执记录（登记表在 meta store，事务内重读注入）。 */
  receipts: Record<string, ReceiptRecord>;
  /** 迁移指纹：已迁移槽的 sourceFingerprint，用于历史保护比对。 */
  migrationFingerprint: string | null;
  /** 检查时刻（毫秒），用于回执过期判断。 */
  nowMs: number;
}

/** 宿主授权回执：宿主程序签发、单次消费；模型文本里出现 receiptId 不等于已签发，
 * 登记表里没有的一律拒绝。consumedBy 记消费它的 batchId，供崩溃后对账。 */
export interface ReceiptRecord {
  consumed: boolean;
  actor: string;
  expiresAtMs: number | null;
  consumedBy?: string;
  consumedAt?: string;
}

/** 批内引用的全部回执 id（receiptId + receiptIds，保序不去重——重复由不变量判冲突）。 */
export function receiptIdsOf(batch: InvariantBatch): string[] {
  const ids: string[] = [];
  for (const cmd of batch.commands) {
    const p = isRecord(cmd.payload) ? cmd.payload : {};
    if (typeof p.receiptId === 'string' && p.receiptId) ids.push(p.receiptId);
    if (Array.isArray(p.receiptIds)) ids.push(...p.receiptIds.filter((x): x is string => typeof x === 'string' && !!x));
  }
  return ids;
}

export function makeTestSnapshot(overrides?: Partial<InvariantSnapshot>): InvariantSnapshot {
  const base: InvariantSnapshot = {
    storeId: 'wanshi', slotId: 'slot-1', branchId: 'main', revision: 1,
    gameTime: 10, turn: 10, updatedAtMs: Date.parse('2026-12-11T00:00:00.000Z'),
    ended: false, phase: 'life',
    balances: { player: { '灵石': 100 } },
    holdings: { player: { '青岚剑': 1, '丹药': 3 } },
    locked: { 'item:玉佩': { owner: 'player', qty: 1, releasedQty: 0, pledgeId: 'PL1' } },
    entities: {
      'w1:event:aaa': { type: 'event', branchId: 'main' },
      'w1:person:bbb': { type: 'person', branchId: 'main' },
      'w1:item:ccc': { type: 'item', branchId: 'main' },
    },
    lifecycle: { phase: 'life' },
    history: {
      'message:0': { hash: contentHash('山门到了'), revision: 1 },
      'w1:event:aaa': { hash: contentHash('山门前相遇'), revision: 1 },
    },
    receipts: {
      'rc-fresh': { consumed: false, actor: 'host', expiresAtMs: Date.parse('2027-01-01T00:00:00.000Z') },
      'rc-used': { consumed: true, actor: 'host', expiresAtMs: Date.parse('2027-01-01T00:00:00.000Z') },
      'rc-expired': { consumed: false, actor: 'host', expiresAtMs: Date.parse('2026-01-01T00:00:00.000Z') },
    },
    migrationFingerprint: 'fp-1',
    nowMs: Date.parse('2026-12-11T06:00:00.000Z'),
  };
  return { ...base, ...(overrides ?? {}) };
}

/** 从槽记录建隔离快照（同步：只读内存 state，不碰 IDB；事务内调用安全）。
 * 未迁移槽（slotRec 为空）基线为空：余额/持有/实体/历史全空，revision 0。 */
export function buildInvariantSnapshot(slotRec: V2SlotRecord | undefined, batch: InvariantBatch, receipts: Record<string, ReceiptRecord> = {}): InvariantSnapshot {
  return projectSlot(slotRec, batch, false, receipts);
}

// Gate-only rows capture immutable string + revision from the already cloned slot.
// The projection never escapes this synchronous check. No shared cache, no later IO.
class HistoryProof {
  private digest?: string;
  private readonly text: string;
  readonly revision: number;
  constructor(text: string, revision: number) {
    this.text = text;
    this.revision = revision;
  }
  get hash() { return this.digest ??= contentHash(this.text); }
}

export function checkSlotInvariants(slotRec: V2SlotRecord | undefined, batch: InvariantBatch, receipts: Record<string, ReceiptRecord> = {}): InvariantCheck {
  return checkBatchInvariants(projectSlot(slotRec, batch, true, receipts), batch);
}

function projectSlot(slotRec: V2SlotRecord | undefined, batch: InvariantBatch, lazy: boolean, receipts: Record<string, ReceiptRecord> = {}): InvariantSnapshot {
  const proof = (text: string, defer = lazy) => defer && typeof text === 'string'
    ? new HistoryProof(text, slotRec?.revision ?? 0)
    : { hash: contentHash(text), revision: slotRec?.revision ?? 0 };
  const state: GameState | null = slotRec?.state ?? null;
  const balances: Record<string, Record<string, number>> = {};
  const holdings: Record<string, Record<string, number>> = {};
  const locked: InvariantSnapshot['locked'] = {};
  const entities: InvariantSnapshot['entities'] = {};
  const history: InvariantSnapshot['history'] = {};
  if (state) {
    for (const e of state.ledger?.entries ?? []) {
      if (!isRecord(e) || typeof e.amount !== 'number' || !Number.isFinite(e.amount)) continue;
      const currency = typeof e.currency === 'string' && e.currency ? e.currency : '灵石';
      const cur = (balances.player ??= {});
      cur[currency] = (cur[currency] ?? 0) + (e.kind === 'expense' ? -e.amount : e.amount);
    }
    for (const item of state.dash?.items ?? []) {
      if (!isRecord(item) || typeof item.name !== 'string' || typeof item.qty !== 'number') continue;
      const hold = (holdings.player ??= {});
      hold[item.name] = (hold[item.name] ?? 0) + item.qty;
    }
    for (const p of state.pledges ?? []) {
      if (!isRecord(p) || typeof p.item !== 'string' || typeof p.qty !== 'number') continue;
      const released = typeof p.releasedQty === 'number' ? p.releasedQty : 0;
      locked[`item:${p.item}`] = {
        owner: 'player', qty: p.qty, releasedQty: released,
        pledgeId: typeof p.id === 'string' ? p.id : '',
      };
    }
    for (const m of slotRec?.migration?.mappings ?? []) {
      if (m.id) entities[m.id] = { type: m.kind, branchId: slotRec?.branchId ?? batch.branchId };
    }
    for (const ev of state.eventLog?.events ?? []) {
      if (!isRecord(ev) || typeof ev.id !== 'string') continue;
      entities[ev.id] = { type: 'event', branchId: slotRec?.branchId ?? batch.branchId };
      // Preserve the plain dictionary's legacy prototype semantics for this unusual ID.
      const id = ev.id;
      history[id] = proof(String(ev.summary ?? ''), lazy && id !== '__proto__');
    }
    state.messages.forEach((m, i) => {
      history[`message:${i}`] = proof(m.content);
    });
  }
  const updatedAtMs = state?.updatedAt ? Date.parse(state.updatedAt) : null;
  return {
    storeId: batch.storeId, slotId: batch.slotId,
    branchId: slotRec?.branchId ?? batch.branchId,
    revision: slotRec?.revision ?? 0,
    gameTime: state?.gameTime?.day ?? state?.step ?? 0,
    turn: state?.step ?? 0,
    updatedAtMs: Number.isFinite(updatedAtMs) ? updatedAtMs : null,
    ended: state?.ended ?? false,
    phase: state?.phase ?? 'character',
    balances, holdings, locked, entities,
    lifecycle: { phase: state?.phase ?? 'character' },
    history, receipts,
    migrationFingerprint: slotRec?.migration?.sourceFingerprint ?? null,
    nowMs: Date.now(),
  };
}

/* —— 命令意图字段（C4 显式口径；生产者以后按此形状提批，W2/W3 接管时对齐）。
 * 全部可选：没有该字段 = 没有该主张；有主张没来源/没证据 = 保守拒绝。
 * 归档批不走这些字段（其来源是指纹、其状态是整份 state，另见各函数内的 archive 分支）。 */
interface Transfer { currency?: string; item?: string; from: string; to: string; amount?: number; qty?: number }
interface CmdSource { type?: string; ref?: string; producer?: string; rulesVersion?: string; trust?: string }

function payloadOf(cmd: InvariantCommand): Record<string, unknown> {
  return isRecord(cmd.payload) ? cmd.payload : {};
}
function isArchiveKind(kind: string): boolean {
  return kind === 'archive.migrate' || kind === 'archive.import';
}
/** 历史命令 kind（W-GATE-KINDS）：载荷是已封存的 NarrativeEvent，其来源是
 * sourceRefs、生命周期元数据是 EventLifecycleMeta——都不是 C4 命令意图字段
 * （payload.source / payload.lifecycle）的形状；来源与生命周期两条检查
 * 按 NarrativeEvent 自身的封存规则走（sealEvent 已校验），这里跳过，
 * 不是放宽：其余 10 条仍对 history.* 生效。 */
function isHistoryKind(kind: string): boolean {
  return kind === 'history.append' || kind === 'history.correct' || kind === 'history.void' || kind === 'history.close';
}
/** 解析事件版本键 `eventId@revision`（与 history/event.ts 的 versionKey 同口径的本地版，
 * 避免本纯函数文件多一层导入）。 */
function parseHistoryVersionKey(key: unknown): { eventId: string; revision: number } | null {
  if (typeof key !== 'string') return null;
  const index = key.lastIndexOf('@');
  if (index <= 0) return null;
  const revision = Number(key.slice(index + 1));
  if (!Number.isSafeInteger(revision) || revision < 1) return null;
  return { eventId: key.slice(0, index), revision };
}
function transfersOf(cmd: InvariantCommand): Transfer[] {
  const p = payloadOf(cmd);
  return Array.isArray(p.transfers) ? (p.transfers as Transfer[]) : [];
}
function hasAssetEffect(cmd: InvariantCommand): boolean {
  const p = payloadOf(cmd);
  return transfersOf(cmd).length > 0 || isRecord(p.mint) || isRecord(p.burn);
}
/** 命令的来源：结构化 source 优先；归档批用 sourceFingerprint 合成；都没有则为空。 */
function sourceOf(cmd: InvariantCommand): CmdSource | null {
  const p = payloadOf(cmd);
  if (isRecord(p.source)) return p.source as CmdSource;
  if (isArchiveKind(cmd.kind) && typeof p.sourceFingerprint === 'string' && p.sourceFingerprint) {
    return { type: cmd.kind === 'archive.migrate' ? 'migration' : 'import', ref: p.sourceFingerprint, producer: 'host', rulesVersion: 'mig-v1', trust: 'fact' };
  }
  return null;
}

/** 1 授权：actor 须是可信宿主主体；回执须存在、未消费、未过期、属于该 actor。
 * 模型不能自行授权：actor 不在 TRUSTED_ACTORS 里一律 UNAUTHORIZED。 */
export function checkAuthorization(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  if (!(TRUSTED_ACTORS as readonly string[]).includes(batch.actor)) {
    return fail('UNAUTHORIZED', `actor '${batch.actor}' is not a trusted host adapter; the model cannot authorize itself`);
  }
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    if (typeof p.actor === 'string' && p.actor !== batch.actor
      && !(TRUSTED_ACTORS as readonly string[]).includes(p.actor)) {
      return fail('UNAUTHORIZED', `command actor '${p.actor}' is not trusted`, cmd.commandId);
    }
    const receiptIds: string[] = [];
    if (typeof p.receiptId === 'string') receiptIds.push(p.receiptId);
    if (Array.isArray(p.receiptIds)) receiptIds.push(...(p.receiptIds as unknown[]).filter((x): x is string => typeof x === 'string'));
    for (const id of receiptIds) {
      const r = snapshot.receipts[id];
      if (!r) return fail('UNAUTHORIZED', `receipt '${id}' is not registered; it cannot be consumed`, cmd.commandId);
      if (r.consumed) return fail('UNAUTHORIZED', `receipt '${id}' was already consumed; receipts are single-use`, cmd.commandId);
      if (r.actor !== batch.actor) return fail('UNAUTHORIZED', `receipt '${id}' belongs to '${r.actor}', not '${batch.actor}'`, cmd.commandId);
      if (r.expiresAtMs !== null && r.expiresAtMs <= snapshot.nowMs) {
        return fail('UNAUTHORIZED', `receipt '${id}' is expired`, cmd.commandId);
      }
    }
  }
  return pass;
}

/** 2 来源与信任：凡主张结构事实/资产/历史变化，须带有效来源；模型文本
 * （trust:'claim'）不能当事实；无来源、无证据类型一律 AMBIGUOUS_FACT。
 * 归档批的来源就是 sourceFingerprint；自由文本本身不由本条证明（见 I11）。 */
export function checkSourceAndTrust(_snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  for (const cmd of batch.commands) {
    if (isHistoryKind(cmd.kind)) continue; // 见 isHistoryKind：来源是 sourceRefs，封存时已校验
    const p = payloadOf(cmd);
    const assertsFact = p.assertsFact === true || hasAssetEffect(cmd)
      || isRecord(p.lifecycle) || isRecord(p.history) || isRecord(p.time);
    if (isArchiveKind(cmd.kind)) {
      if (typeof p.sourceFingerprint !== 'string' || !p.sourceFingerprint.trim()) {
        return fail('AMBIGUOUS_FACT', 'archive batch has no sourceFingerprint; its provenance cannot be verified', cmd.commandId);
      }
      continue;
    }
    if (cmd.kind === 'pending.open') {
      const src = sourceOf(cmd);
      const cited = (src && typeof src.ref === 'string' && src.ref.trim())
        || (typeof p.failedBatchId === 'string' && p.failedBatchId.trim());
      if (!cited) {
        return fail('AMBIGUOUS_FACT', 'pending.open must cite the failed batch it diagnoses (source.ref or failedBatchId)', cmd.commandId);
      }
      continue;
    }
    if (!assertsFact) continue;
    const src = sourceOf(cmd);
    if (!src || typeof src.type !== 'string' || !(SOURCE_TYPES as readonly string[]).includes(src.type)) {
      return fail('AMBIGUOUS_FACT', `command '${cmd.kind}' asserts a fact without a verifiable source type`, cmd.commandId);
    }
    if (typeof src.producer !== 'string' || !src.producer.trim()
      || typeof src.rulesVersion !== 'string' || !src.rulesVersion.trim()) {
      return fail('AMBIGUOUS_FACT', `command '${cmd.kind}' source lacks producer or rulesVersion`, cmd.commandId);
    }
    if (src.trust === 'claim' && p.assertsFact === true) {
      return fail('AMBIGUOUS_FACT', `command '${cmd.kind}' is model text (trust:claim); a claim cannot be submitted as fact`, cmd.commandId);
    }
  }
  return pass;
}

/** 3 资源守恒：每币种/物品收支平衡、余额非负有限；铸造/销毁须有规则、
 * 来源与授权。旧档基线只对基线后变化守恒（迁移时整份 state 另按条目校验）。 */
export function checkResourceConservation(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  // 归档批：整份 state 的账目条目与持有量必须有限、非负（坏条目迁移时已隔离）。
  for (const cmd of batch.commands) {
    if (!isArchiveKind(cmd.kind)) continue;
    const state = payloadOf(cmd).state;
    if (!isRecord(state)) continue;
    const ledger = isRecord(state.ledger) && Array.isArray(state.ledger.entries) ? state.ledger.entries : [];
    for (const e of ledger as unknown[]) {
      if (!isRecord(e) || typeof e.amount !== 'number' || !Number.isFinite(e.amount) || e.amount < 0) {
        return fail('INVARIANT_VIOLATION', 'archive state carries a ledger entry with a non-finite or negative amount', cmd.commandId);
      }
    }
    const items = isRecord(state.dash) && Array.isArray(state.dash.items) ? state.dash.items : [];
    for (const it of items as unknown[]) {
      if (!isRecord(it) || typeof it.qty !== 'number' || !Number.isFinite(it.qty) || it.qty < 0) {
        return fail('INVARIANT_VIOLATION', 'archive state carries an item holding with a non-finite or negative qty', cmd.commandId);
      }
    }
  }
  // 通用批：按币种汇总全批收支。
  const perCurrency = new Map<string, { out: number; in: number; mint: number; burn: number }>();
  const endBalance = new Map<string, number>(); // `${owner}|${currency}` -> 批后余额
  const endHolding = new Map<string, number>(); // `${owner}|item:${item}` -> 批后持有
  const balanceOf = (owner: string, currency: string): number => snapshot.balances[owner]?.[currency] ?? 0;
  const holdingOf = (owner: string, item: string): number => snapshot.holdings[owner]?.[item] ?? 0;
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    for (const t of transfersOf(cmd)) {
      const currency = typeof t.currency === 'string' ? t.currency : undefined;
      const item = typeof t.item === 'string' ? t.item : undefined;
      if ((currency && item) || (!currency && !item)) {
        return fail('INVARIANT_VIOLATION', 'a transfer must name exactly one of currency or item', cmd.commandId);
      }
      if (typeof t.from !== 'string' || !t.from || typeof t.to !== 'string' || !t.to) {
        return fail('INVARIANT_VIOLATION', 'a transfer must name from and to', cmd.commandId);
      }
      const n = currency ? t.amount : t.qty;
      if (typeof n !== 'number' || !Number.isFinite(n) || n <= 0) {
        return fail('INVARIANT_VIOLATION', 'a transfer amount/qty must be a finite positive number', cmd.commandId);
      }
      if (currency) {
        const slot = perCurrency.get(currency) ?? { out: 0, in: 0, mint: 0, burn: 0 };
        slot.out += n; slot.in += n; perCurrency.set(currency, slot);
        const kOut = `${t.from}|${currency}`;
        const kIn = `${t.to}|${currency}`;
        endBalance.set(kOut, (endBalance.get(kOut) ?? balanceOf(t.from, currency)) - n);
        endBalance.set(kIn, (endBalance.get(kIn) ?? balanceOf(t.to, currency)) + n);
      } else if (item) {
        const kOut = `${t.from}|item:${item}`;
        const kIn = `${t.to}|item:${item}`;
        endHolding.set(kOut, (endHolding.get(kOut) ?? holdingOf(t.from, item)) - n);
        endHolding.set(kIn, (endHolding.get(kIn) ?? holdingOf(t.to, item)) + n);
      }
    }
    for (const key of ['mint', 'burn'] as const) {
      const m = p[key];
      if (!isRecord(m)) continue;
      const currency = typeof m.currency === 'string' ? m.currency : undefined;
      const item = typeof m.item === 'string' ? m.item : undefined;
      const n = typeof m.amount === 'number' ? m.amount : m.qty;
      const to = typeof m.to === 'string' ? m.to : undefined;
      const from = typeof m.from === 'string' ? m.from : undefined;
      if (!currency || typeof n !== 'number' || !Number.isFinite(n) || n <= 0) {
        return fail('INVARIANT_VIOLATION', `${key} needs a currency and a finite positive amount`, cmd.commandId);
      }
      if (typeof m.rule !== 'string' || !m.rule.trim() || typeof m.authorizedBy !== 'string' || !m.authorizedBy.trim()) {
        return fail('AMBIGUOUS_FACT', `${key} of ${n} ${currency} has no rule or authorizer; unbacked mint/burn is refused`, cmd.commandId);
      }
      const slot = perCurrency.get(currency) ?? { out: 0, in: 0, mint: 0, burn: 0 };
      if (key === 'mint') { slot.mint += n; if (to) endBalance.set(`${to}|${currency}`, (endBalance.get(`${to}|${currency}`) ?? balanceOf(to, currency)) + n); }
      else { slot.burn += n; if (from) endBalance.set(`${from}|${currency}`, (endBalance.get(`${from}|${currency}`) ?? balanceOf(from, currency)) - n); }
      perCurrency.set(currency, slot);
      void item;
    }
  }
  for (const [currency, s] of perCurrency) {
    // 转移本身收支相等（每笔转出必有等额转入）；铸造/销毁是供给变化，
    // 只核规则与授权（上文），不混进转移等式——铸造 50 不需要凭空多出 50 转出。
    if (Math.abs(s.in - s.out) > 1e-9) {
      return fail('INVARIANT_VIOLATION', `currency '${currency}' transfers do not conserve: in ${s.in} != out ${s.out}`);
    }
  }
  for (const [k, v] of endBalance) {
    if (!Number.isFinite(v) || v < -1e-9) return fail('INVARIANT_VIOLATION', `balance ${k} would go negative (${v})`);
  }
  for (const [k, v] of endHolding) {
    if (!Number.isFinite(v) || v < -1e-9) return fail('INVARIANT_VIOLATION', `holding ${k} would go negative (${v})`);
  }
  return pass;
}

/** 4 所有权与锁定：转出方须持有、数量须够；锁定物（未释放完的抵押）
 * 未经同批解除不得转移/出售；同批重复转同一物累计不得超持有。 */
export function checkOwnershipAndLock(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  for (const cmd of batch.commands) {
    if (!isArchiveKind(cmd.kind)) continue;
    const state = payloadOf(cmd).state;
    if (!isRecord(state) || !Array.isArray(state.pledges)) continue;
    for (const pl of state.pledges as unknown[]) {
      if (!isRecord(pl)) continue;
      const qty = pl.qty, released = pl.releasedQty;
      if (typeof qty !== 'number' || typeof released !== 'number' || released < 0 || released > qty) {
        return fail('INVARIANT_VIOLATION', 'archive state carries a pledge with releasedQty outside [0, qty]', cmd.commandId);
      }
    }
  }
  const releasedInBatch = new Set<string>();
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    if (cmd.kind === 'pledge.release' && isRecord(p.pledge) && typeof p.pledge.pledgeId === 'string') {
      releasedInBatch.add(p.pledge.pledgeId);
    }
  }
  const spent = new Map<string, number>(); // `${from}|item:${item}` -> 累计转出
  for (const cmd of batch.commands) {
    for (const t of transfersOf(cmd)) {
      if (!t.item || typeof t.qty !== 'number') continue;
      const lock = snapshot.locked[`item:${t.item}`];
      if (lock && lock.owner === t.from && lock.releasedQty < lock.qty && !releasedInBatch.has(lock.pledgeId)) {
        return fail('INVARIANT_VIOLATION', `item '${t.item}' is locked by pledge ${lock.pledgeId} (${lock.releasedQty}/${lock.qty} released); it cannot be transferred without a same-batch release`, cmd.commandId);
      }
      const k = `${t.from}|item:${t.item}`;
      const total = (spent.get(k) ?? 0) + t.qty;
      spent.set(k, total);
      if (total > (snapshot.holdings[t.from]?.[t.item] ?? 0) + 1e-9) {
        return fail('INVARIANT_VIOLATION', `'${t.from}' would transfer ${total} x '${t.item}' but holds ${snapshot.holdings[t.from]?.[t.item] ?? 0} (double-spend inside one batch)`, cmd.commandId);
      }
    }
  }
  return pass;
}

/** 5a 依赖拓扑：dependsOn 须指向本批已有的命令、无环（execute 里也做，
 * 这里是纯函数复核，供定向测试与 W2 复用）。 */
export function checkDependencyTopology(_snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  const ids = new Set(batch.commands.map(c => c.commandId));
  for (const cmd of batch.commands) {
    for (const dep of cmd.dependsOn ?? []) {
      if (!ids.has(dep)) return fail('UNRESOLVED_DEPENDENCY', `command '${cmd.commandId}' depends on missing command '${dep}'`, cmd.commandId);
    }
  }
  const done = new Set<string>();
  const remaining = [...batch.commands];
  while (remaining.length) {
    const i = remaining.findIndex(c => (c.dependsOn ?? []).every(d => done.has(d)));
    if (i < 0) return fail('UNRESOLVED_DEPENDENCY', 'command dependencies contain a cycle');
    done.add(remaining.splice(i, 1)[0].commandId);
  }
  return pass;
}

/** 5b 引用与依赖：refs 须指向快照里存在、类型正确的稳定 ID；靠重名
 * 猜测（refName 而无稳定 ID）一律 AMBIGUOUS_FACT。 */
export function checkReferencesAndDependencies(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  const topo = checkDependencyTopology(snapshot, batch);
  if (!topo.ok) return topo;
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    if (typeof p.refName === 'string' && p.refName.trim() && !Array.isArray(p.refs)) {
      return fail('AMBIGUOUS_FACT', `command '${cmd.kind}' references '${p.refName}' by name only; stable IDs are required`, cmd.commandId);
    }
    if (!Array.isArray(p.refs)) continue;
    const refTypes = isRecord(p.refTypes) ? (p.refTypes as Record<string, unknown>) : {};
    for (const ref of p.refs as unknown[]) {
      if (typeof ref !== 'string' || !ref.trim()) {
        return fail('UNRESOLVED_DEPENDENCY', 'a reference must be a non-empty stable ID', cmd.commandId);
      }
      const ent = snapshot.entities[ref];
      if (!ent) return fail('UNRESOLVED_DEPENDENCY', `reference '${ref}' does not exist in the isolated snapshot`, cmd.commandId);
      const want = refTypes[ref];
      if (typeof want === 'string' && want !== ent.type) {
        return fail('UNRESOLVED_DEPENDENCY', `reference '${ref}' is a ${ent.type}, not a ${want}`, cmd.commandId);
      }
      if (ent.branchId !== batch.branchId) {
        return fail('UNRESOLVED_DEPENDENCY', `reference '${ref}' belongs to branch '${ent.branchId}', not '${batch.branchId}'`, cmd.commandId);
      }
    }
  }
  return pass;
}

/** 6 时间：同分支时间有限、非负、不倒退、不早于依赖事件；回溯须走
 * branch.rewind 命令（本波未接管，回溯一律拒绝）。 */
export function checkTime(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  for (const cmd of batch.commands) {
    if (isArchiveKind(cmd.kind)) {
      const state = payloadOf(cmd).state;
      if (isRecord(state)) {
        if (typeof state.step === 'number' && (!Number.isSafeInteger(state.step) || state.step < 0)) {
          return fail('INVARIANT_VIOLATION', 'archive state step must be a non-negative integer', cmd.commandId);
        }
        if (typeof state.updatedAt === 'string' && state.updatedAt && !Number.isFinite(Date.parse(state.updatedAt))) {
          return fail('INVARIANT_VIOLATION', 'archive state updatedAt is not a parseable time', cmd.commandId);
        }
      }
      continue;
    }
    const t = payloadOf(cmd).time;
    if (!isRecord(t)) continue;
    if (t.rollback === true && cmd.kind !== 'branch.rewind') {
      return fail('INVARIANT_VIOLATION', 'time rollback requires a branch.rewind command; plain time writes cannot go back', cmd.commandId);
    }
    for (const key of ['at', 'gameTime', 'advance', 'afterEventAt'] as const) {
      const v = t[key];
      if (v !== undefined && (typeof v !== 'number' || !Number.isFinite(v) || v < 0)) {
        return fail('INVARIANT_VIOLATION', `time.${key} must be a finite non-negative number`, cmd.commandId);
      }
    }
    if (typeof t.at === 'number' && t.at < snapshot.gameTime) {
      return fail('INVARIANT_VIOLATION', `time.at ${t.at} goes backwards from snapshot gameTime ${snapshot.gameTime}`, cmd.commandId);
    }
    if (typeof t.gameTime === 'number' && t.gameTime < snapshot.gameTime) {
      return fail('INVARIANT_VIOLATION', `time.gameTime ${t.gameTime} goes backwards from snapshot gameTime ${snapshot.gameTime}`, cmd.commandId);
    }
    const next = typeof t.at === 'number' ? t.at
      : typeof t.gameTime === 'number' ? t.gameTime
      : typeof t.advance === 'number' ? snapshot.gameTime + t.advance : snapshot.gameTime;
    if (typeof t.afterEventAt === 'number' && next < t.afterEventAt) {
      return fail('INVARIANT_VIOLATION', `new time ${next} is earlier than dependency event at ${t.afterEventAt}`, cmd.commandId);
    }
  }
  return pass;
}

/** 7 生命周期：人物/事件/契约/终局仅经版本化状态机允许的迁移；终局后
 * 不再接受生命线命令。完整状态机未核实：未在 LIFECYCLE_EDGES 里的
 * 实体类型一律拒绝。 */
export function checkLifecycle(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  for (const cmd of batch.commands) {
    if (isHistoryKind(cmd.kind)) continue; // 见 isHistoryKind：lifecycle 字段是 EventLifecycleMeta，不是 C4 生命周期命令
    if (isArchiveKind(cmd.kind)) {
      const state = payloadOf(cmd).state;
      if (isRecord(state)) {
        const phase = state.phase;
        if (phase !== undefined && !['character', 'life', 'ended'].includes(String(phase))) {
          return fail('INVARIANT_VIOLATION', `archive state phase '${String(phase)}' is not a known lifecycle state`, cmd.commandId);
        }
        if (phase === 'ended' && state.ended !== true) {
          return fail('INVARIANT_VIOLATION', 'archive state says phase ended but ended is not true', cmd.commandId);
        }
      }
      continue;
    }
    if (snapshot.ended) {
      return fail('INVARIANT_VIOLATION', 'the story has ended; no further life commands are accepted', cmd.commandId);
    }
    const lc = payloadOf(cmd).lifecycle;
    if (!isRecord(lc)) continue;
    const entityType = typeof lc.entityType === 'string' ? lc.entityType : '';
    const edges = LIFECYCLE_EDGES[entityType];
    if (!edges) {
      return fail('INVARIANT_VIOLATION', `lifecycle entity type '${entityType}' has no verified state machine; the transition is refused`, cmd.commandId);
    }
    const entityId = typeof lc.entityId === 'string' && lc.entityId ? lc.entityId : 'phase';
    const current = snapshot.lifecycle[entityId] ?? (entityType === 'phase' ? snapshot.phase : undefined);
    if (current === undefined) {
      return fail('INVARIANT_VIOLATION', `lifecycle entity '${entityId}' has no current state in the snapshot`, cmd.commandId);
    }
    if (typeof lc.from === 'string' && lc.from !== current) {
      return fail('INVARIANT_VIOLATION', `lifecycle '${entityId}' is '${current}', not the claimed from-state '${lc.from}'`, cmd.commandId);
    }
    const to = typeof lc.to === 'string' ? lc.to : '';
    if (!to || !(edges[current] ?? []).includes(to)) {
      return fail('INVARIANT_VIOLATION', `lifecycle '${entityId}' cannot move '${current}' -> '${to || '(missing)'}'`, cmd.commandId);
    }
  }
  return pass;
}

/** 8 分支隔离：每条命令归属本批分支；跨分支携带须逐字段声明且字段须在
 * 允许表里（本波允许表为空，任何携带都被拒绝）；整份 replaceState 禁止。
 * 历史批例外：历史分支由槽分支 + timeline.iteration 派生（main#2 之类），
 * 批分支与槽分支不同是合法的派生关系，不是跨分支携带——只核命令自身的
 * branchId 与批分支一致（下文逐命令核对），不拿槽分支卡它。 */
export function checkBranchIsolation(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  // .every 在零命令时为 true：零命令批只有 historyCheckpoint（信封层已校验），
  // 它同样是历史批，走同一豁免。
  const historyOnly = batch.commands.every(cmd => isHistoryKind(cmd.kind));
  if (snapshot.revision > 0 && batch.branchId !== snapshot.branchId && !historyOnly) {
    return fail('INVARIANT_VIOLATION', `batch branch '${batch.branchId}' does not match slot branch '${snapshot.branchId}'`);
  }
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    if (typeof p.branchId === 'string' && p.branchId !== batch.branchId) {
      return fail('INVARIANT_VIOLATION', `command '${cmd.commandId}' belongs to branch '${p.branchId}', not batch branch '${batch.branchId}'`, cmd.commandId);
    }
    if (p.replaceState === true || p.wholeReplace === true) {
      return fail('INVARIANT_VIOLATION', 'whole-state replace is refused; changes must be per-command', cmd.commandId);
    }
    const carry = p.carry;
    if (isRecord(carry)) {
      const fields = carry.fields;
      if (!Array.isArray(fields) || fields.length === 0) {
        return fail('INVARIANT_VIOLATION', 'cross-branch carry must declare the carried fields', cmd.commandId);
      }
      for (const f of fields as unknown[]) {
        if (typeof f !== 'string' || !(ALLOWED_CARRY_FIELDS as readonly string[]).includes(f)) {
          return fail('INVARIANT_VIOLATION', `cross-branch carry of field '${String(f)}' has no verified per-field rule; the carry is refused`, cmd.commandId);
        }
      }
    }
  }
  return pass;
}

/** 9 历史保护：已提交记录不可静默改删；更正/作废须引用旧记录、核对哈希
 * 与版本、带理由；直接覆盖/删除/裁剪一律拒绝。归档批只建新槽：
 * 已有槽指纹变了视为 CONFLICT（由提交路径处理，这里只做纯函数比对）。
 *
 * history.*（NarrativeEvent 载荷）分两段核验，缺一不可：
 * - 形状段（本函数）：kind 与事件状态/修订链严格对应（append 首版 active、
 *   correct 升版 active 且 revises 指向上一个版本、void/close 带 lifecycle
 *   操作者与理由）。与门内载荷校验同口径，是门内第二道。
 * - 存在段（处理器）：快照里没有 NarrativeEvent 历史——buildInvariantSnapshot
 *   只读得到槽 state（旧 eventLog/消息），NarrativeEvent 版本只活在
 *   history_events/history_hot 里，快照没有它的哈希表，所以“前版本是否存在、
 *   指纹是否一致、作废是否终态”没法在这里核验；这段由门内 history 处理器在
 *   同一事务里对照已提交历史核验（事务内重读热区/归档），不是静默跳过。 */
export function checkHistoryProtection(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  for (const cmd of batch.commands) {
    if (isHistoryKind(cmd.kind)) {
      const e = payloadOf(cmd);
      const eventId = typeof e.eventId === 'string' ? e.eventId : '';
      if (!eventId) return fail('UNRESOLVED_DEPENDENCY', `history ${cmd.kind} names no event`, cmd.commandId);
      const revision = e.revision;
      if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1) {
        return fail('INVARIANT_VIOLATION', `history ${cmd.kind} of '${eventId}' needs a positive integer revision`, cmd.commandId);
      }
      const status = typeof e.status === 'string' ? e.status : '';
      if (cmd.kind === 'history.append' && (revision !== 1 || status !== 'active' || e.revises !== null)) {
        return fail('INVARIANT_VIOLATION', `history.append of '${eventId}' needs revision 1, active status and no revises`, cmd.commandId);
      }
      if (cmd.kind === 'history.correct' && (revision < 2 || status !== 'active' || typeof e.revises !== 'string')) {
        return fail('INVARIANT_VIOLATION', `history.correct of '${eventId}' needs revision > 1, active status and a revises key`, cmd.commandId);
      }
      if (cmd.kind === 'history.void' && status !== 'void') {
        return fail('INVARIANT_VIOLATION', `history.void of '${eventId}' needs a void event`, cmd.commandId);
      }
      if (cmd.kind === 'history.close' && status !== 'closed') {
        return fail('INVARIANT_VIOLATION', `history.close of '${eventId}' needs a closed event`, cmd.commandId);
      }
      if (revision > 1) {
        const prev = parseHistoryVersionKey(e.revises);
        if (!prev || prev.eventId !== eventId || prev.revision !== revision - 1) {
          return fail('INVARIANT_VIOLATION', `history ${cmd.kind} of '${eventId}' must revise the immediately preceding version of the same event`, cmd.commandId);
        }
      } else if (e.revises !== null) {
        return fail('INVARIANT_VIOLATION', `history ${cmd.kind} first version of '${eventId}' cannot revise another version`, cmd.commandId);
      }
      if (status !== 'active') {
        const lc = e.lifecycle;
        if (!isRecord(lc) || typeof lc.operator !== 'string' || !lc.operator.trim()) {
          return fail('INVARIANT_VIOLATION', `history ${cmd.kind} of '${eventId}' needs lifecycle metadata with an operator`, cmd.commandId);
        }
        if (status === 'void' && (typeof lc.reason !== 'string' || !lc.reason.trim())) {
          return fail('INVARIANT_VIOLATION', `history.void of '${eventId}' needs a lifecycle reason`, cmd.commandId);
        }
      }
      // 存在段不在这里：见函数头注释，由门内 history 处理器对照已提交历史核验。
      continue;
    }
    if (isArchiveKind(cmd.kind)) {
      if (cmd.kind === 'archive.migrate' && snapshot.revision > 0 && snapshot.migrationFingerprint !== null) {
        const fp = payloadOf(cmd).sourceFingerprint;
        if (typeof fp === 'string' && fp !== snapshot.migrationFingerprint) {
          return fail('CONFLICT', 'source changed since migration; re-migration with a new fingerprint is refused');
        }
      }
      const p = payloadOf(cmd);
      if (p.deleteMessages === true || p.prune === true) {
        return fail('INVARIANT_VIOLATION', 'archive batch must not delete or prune committed history', cmd.commandId);
      }
      continue;
    }
    const h = payloadOf(cmd).history;
    if (!isRecord(h)) continue;
    const action = typeof h.action === 'string' ? h.action : '';
    if (action === 'overwrite' || action === 'delete') {
      return fail('INVARIANT_VIOLATION', `history action '${action}' would silently rewrite committed history; use correct/void appends`, cmd.commandId);
    }
    if (!['append', 'correct', 'void'].includes(action)) {
      return fail('INVARIANT_VIOLATION', `history action '${action || '(missing)'}' is not append/correct/void`, cmd.commandId);
    }
    const recordId = typeof h.recordId === 'string' ? h.recordId : '';
    if (!recordId) return fail('UNRESOLVED_DEPENDENCY', 'history change must name the record it touches', cmd.commandId);
    const prev = snapshot.history[recordId];
    if (action === 'append') {
      if (prev) return fail('INVARIANT_VIOLATION', `history append reuses existing record '${recordId}'; appends must use new IDs`, cmd.commandId);
      continue;
    }
    if (!prev) return fail('UNRESOLVED_DEPENDENCY', `history ${action} names missing record '${recordId}'`, cmd.commandId);
    if (typeof h.recordHash !== 'string' || h.recordHash !== prev.hash) {
      return fail('INVARIANT_VIOLATION', `history ${action} of '${recordId}' does not match the committed hash; the record changed underneath`, cmd.commandId);
    }
    if (typeof h.recordRevision === 'number' && h.recordRevision !== prev.revision) {
      return fail('INVARIANT_VIOLATION', `history ${action} of '${recordId}' is based on revision ${h.recordRevision}, committed is ${prev.revision}`, cmd.commandId);
    }
    if (action === 'correct' && typeof h.supersedes !== 'string') {
      return fail('INVARIANT_VIOLATION', `history correct of '${recordId}' must name what it supersedes`, cmd.commandId);
    }
    if (typeof h.reason !== 'string' || !h.reason.trim()) {
      return fail('INVARIANT_VIOLATION', `history ${action} of '${recordId}' needs a reason`, cmd.commandId);
    }
  }
  return pass;
}

/** 10 幂等（批内部分）：同批重复业务键、同一回执消费两次一律
 * IDEMPOTENCY_CONFLICT。跨批部分（批 ID + 规范化哈希）已在 execute 的
 * 事务内查 tx 记录，这里不重复。 */
export function checkIdempotency(_snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  const seenCommand = new Set<string>();
  for (const cmd of batch.commands) {
    if (seenCommand.has(cmd.commandId)) return fail('INVALID_SCHEMA', `duplicate commandId '${cmd.commandId}' in one batch`, cmd.commandId);
    seenCommand.add(cmd.commandId);
  }
  const seenKey = new Map<string, string>();
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    // 业务键生产者在命令顶层（settlement/timeline），旧口径在 payload 里；两处都认，
    // 否则批内去重对结算批是死代码。
    const topKey = (cmd as { businessKey?: unknown }).businessKey;
    const businessKey = typeof topKey === 'string' && topKey ? topKey
      : typeof p.businessKey === 'string' && p.businessKey ? p.businessKey : null;
    if (!businessKey) continue;
    const content = canonicalOf(cmd.payload);
    const prev = seenKey.get(businessKey);
    if (prev !== undefined) {
      return fail('IDEMPOTENCY_CONFLICT', `businessKey '${businessKey}' is used twice in one batch; semantic repeats are intercepted`, cmd.commandId);
    }
    seenKey.set(businessKey, content);
  }
  const seenReceipt = new Set<string>();
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    const ids: string[] = [];
    if (typeof p.receiptId === 'string') ids.push(p.receiptId);
    if (Array.isArray(p.receiptIds)) ids.push(...(p.receiptIds as unknown[]).filter((x): x is string => typeof x === 'string'));
    for (const id of ids) {
      if (seenReceipt.has(id)) return fail('IDEMPOTENCY_CONFLICT', `receipt '${id}' is consumed twice in one batch`, cmd.commandId);
      seenReceipt.add(id);
    }
  }
  return pass;
}
function canonicalOf(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalOf).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map(k => `${JSON.stringify(k)}:${canonicalOf(obj[k])}`).join(',')}}`;
}

/** 11 发布一致性：正文、结构化事实、回执与命令一致；声称已成交但未结算、
 * 事实引用对不上、自由文本断言事实又未标未验证，一律拒绝发布。
 * 自由文本的全部隐含事实无法机械证明（设计 §7）：未验证部分必须标
 * unverified，否则不许发布。 */
export function checkPublicationConsistency(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  const commandIds = new Set(batch.commands.map(c => c.commandId));
  const hasPending = batch.commands.some(cmd => {
    const p = payloadOf(cmd);
    return (Array.isArray(p.pending) && p.pending.length > 0)
      || (isRecord(p.settlement) && Array.isArray(p.settlement.pending) && p.settlement.pending.length > 0);
  });
  for (const cmd of batch.commands) {
    const pub = payloadOf(cmd).publication;
    if (!isRecord(pub)) continue;
    if (pub.claimsSettled === true && hasPending) {
      return fail('INVARIANT_VIOLATION', 'publication claims a settlement while the batch still has pending items; it cannot be published as settled', cmd.commandId);
    }
    if (pub.claimsSettled === true && cmd.kind === 'pending.open') {
      return fail('INVARIANT_VIOLATION', 'a pending.open diagnostic batch must not publish settlement text', cmd.commandId);
    }
    if (Array.isArray(pub.facts)) {
      for (const f of pub.facts as unknown[]) {
        if (typeof f !== 'string') continue;
        if (!commandIds.has(f) && !snapshot.entities[f] && !snapshot.history[f]) {
          return fail('AMBIGUOUS_FACT', `publication cites fact '${f}' that matches no command, entity or history record in this batch`, cmd.commandId);
        }
      }
    }
    if (pub.assertsFact === true && !Array.isArray(pub.facts) && pub.unverified !== true) {
      return fail('AMBIGUOUS_FACT', 'free text asserts facts without structured backing and without an unverified mark; it cannot be published as verified', cmd.commandId);
    }
  }
  return pass;
}

/** 12 失败与原子性（E13）：批载荷自带 pending 数组/ok:true 带 pending 不算通过；
 * 待核对的正路是逐条 pending.open 命令进同一结算批（能结的照常结、待核对落账、
 * 发布不声称全部结算），与未迁移槽进 ledger.pending 同一口径，不整轮失败。
 * 声明 partialOk 的批直接拒绝；全有或全无由 execute 单事务 abort 保证。 */
export function checkFailureAtomicity(_snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  for (const cmd of batch.commands) {
    const p = payloadOf(cmd);
    // 诊断批本身就是 pending 的载体：不改变资产即可；一旦带资产/
    // 生命周期/历史效果，就不是诊断批，拒绝（与有无 pending 数组无关）。
    if (cmd.kind === 'pending.open' && (hasAssetEffect(cmd) || isRecord(p.lifecycle) || isRecord(p.history))) {
      return fail('INVARIANT_VIOLATION', 'pending.open is a pending carrier; it must not itself change assets, lifecycle or history', cmd.commandId);
    }
    if (p.partialOk === true) {
      return fail('INVARIANT_VIOLATION', 'batches are whole-batch only; partialOk (commit the good commands, drop the bad) is refused', cmd.commandId);
    }
    const pending = Array.isArray(p.pending) ? p.pending : [];
    const settlement = isRecord(p.settlement) ? p.settlement : null;
    const settlementPending = settlement && Array.isArray(settlement.pending) ? settlement.pending : [];
    if (pending.length > 0 || settlementPending.length > 0) {
      const okClaim = settlement?.ok === true || p.ok === true;
      if (cmd.kind === 'pending.open') continue; // pending.open 本身就是待核对载体，不改变资产
      return fail(
        'INVARIANT_VIOLATION',
        okClaim
          ? 'E13: settlement claims ok:true while items are still pending; the original batch is refused as a whole'
          : 'E13: the batch carries unresolved pending items; the original batch is refused as a whole (open a separate pending.open diagnostic batch instead)',
        cmd.commandId,
      );
    }
  }
  return pass;
}

/** 诊断批形状：pending.open 经同一门单独提交时只许带诊断信息，
 * 不许带资产、生命周期、历史、发布成交正文。形状不对的 pending.open
 * 仍按未接管旧写处理（UNSUPPORTED_LEGACY），不进事务。 */
export function isValidPendingOpenPayload(payload: unknown): payload is Record<string, unknown> {
  if (!isRecord(payload)) return false;
  if (typeof payload.pendingId !== 'string' || !payload.pendingId.trim()) return false;
  if (typeof payload.reason !== 'string' || !payload.reason.trim()) return false;
  if (typeof payload.failedBatchId === 'string' && !payload.failedBatchId.trim()) return false;
  for (const key of ['transfers', 'mint', 'burn', 'lifecycle', 'history', 'publication', 'replaceState', 'wholeReplace', 'settlement']) {
    if (payload[key] !== undefined) return false;
  }
  return true;
}

/** 门内编排：按设计 §3.2 顺序跑 12 条，第一个失败即拒绝整批。
 * 顺序：批内幂等 → 依赖拓扑 → 授权 → 来源 → 引用 → 分支 → 时间 →
 * 生命周期 → 资源 → 所有权 → 历史 → 发布一致性 → 失败与原子性。
 * （跨批幂等与 schema/版本/白名单在 execute 里先做，不在这里重复。） */
export function checkBatchInvariants(snapshot: InvariantSnapshot, batch: InvariantBatch): InvariantCheck {
  const steps: Array<(s: InvariantSnapshot, b: InvariantBatch) => InvariantCheck> = [
    checkIdempotency,
    checkDependencyTopology,
    checkAuthorization,
    checkSourceAndTrust,
    checkReferencesAndDependencies,
    checkBranchIsolation,
    checkTime,
    checkLifecycle,
    checkResourceConservation,
    checkOwnershipAndLock,
    checkHistoryProtection,
    checkPublicationConsistency,
    checkFailureAtomicity,
  ];
  for (const step of steps) {
    const r = step(snapshot, batch);
    if (!r.ok) return r;
  }
  return pass;
}
