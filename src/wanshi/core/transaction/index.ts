import { safeClone } from '../safeClone';
/** Transaction envelope + 真提交门（C1-W1，第 33 模块迁移策略 §3–§4；C4 接入第 25 模块 12 条不变量；
 * W-GATE-KINDS 接三条线：random.commit、character.*、history.*）。
 * 支持的批族（单批只许一族）：
 * - archive.migrate / archive.import（归档批，单命令）；
 * - pending.open（C4 诊断批，单命令，只记幂等记录，不改资产、不 bump revision）；
 * - random.commit（C2-W2 的提交缝，单命令，只记 tx 提交记录，不改 state、不 bump revision；
 *   actor 只能是 random-core 或其他可信宿主主体，见下文主体绑定）；
 * - character.register / character.addName / character.updateLife（C11-wire 的身份册落册/修订，
 *   单命令，写 state.tujian.characters 并 bump revision；ID 由生产者程序发号，门只校验形状与
 *   注册表现状，不重发号、不改名、不复活死人）；
 * - history.append / history.correct / history.void / history.close（C10-wire 的 appendEvents 产出，
 *   多命令、批内修订链；W-HIST-FLUSH 接通提交处理器：门内用 HistoryTransactionPort
 *   的事务内写口（saveIdb.ts 的 commitHistoryWriteSetInTx）把归档 + 热投影 + revision +
 *   时钟 + 待核对跨度与槽 tx 记录同一事务提交；baseRevision 对的是已提交历史热区 revision，
 *   不是槽 revision——历史不 bump 槽 revision，也不要求槽已在 v2 里（旧槽只活在槽 JSON 里时
 *   历史仍可落盘）；跨批修订链对照事务内重读的已提交历史核验，不只认形状；
 *   作废是跨批终态（前一批已作废的版本，后一批不得再修订/关闭/作废），同一修订操作里的
 *   void + corrected 配对（同批）不在此限；只有待核对跨度、无事件时走 historyCheckpoint
 *   检查点批（零命令，只写时钟与待核对跨度，同样经门、同样记 tx 幂等记录）。
 * - 结算批（W-GATE-KINDS-2，接 W2b 的 submitSettledTurn）：单批只许 settlement 一族，
 *   kind 全集是 branch.anchor / branch.transition、asset.transfer / asset.pledge /
 *   asset.redeem、contract.create、entity.create / entity.update、narrative.publish；
 *   顺序固定为 时间线（branch.*，至多一条、在首位）→ 结算命令 → 发布
 *   （narrative.publish，至多一条、在末位）；actor 只许 'host'（宿主侧程序）。
 *   每种处理器只把命令的净效果写进隔离快照（见 commitSettlement），不读模型、不猜意图；
 *   任一命令被拒 → 整批 rejected、零提交；批内跨命令的业务键去重靠槽状态逐条核对
 *   （流水操作号、抵押 id、卷宗行、条目名、expectedPrior），不另造去重；
 *   narrative.publish 是记录式提交（校验发布一致性后随批落盘，不另写消息行——
 *   消息行由引擎在 committed 后入列，门里再写一次会双写）；
 *   commitConsequences 有 batchId 时仍返回空命令（[果] 事实走 C10 历史 flush，
 *   不进结算批——W2b 报告已钉，本波实测确认）。
 * 其余 kind 一律拒绝（UNSUPPORTED_LEGACY），不挂假接线、不双写。
 * 提交语义：同一 IDB v2 事务内重读头 → 查幂等 → 比 baseRevision → 跑 12 条不变量
 * （core/transaction/invariants.ts，任一失败拒绝整批）→ 按族分发提交。任一步失败则 abort，全有或全无。
 * 门内顺序：信封校验 → 依赖拓扑 → 族白名单 → 主体绑定 → storeId → 各族载荷形状校验
 * （history 指纹重算在开事务前）→ 事务内幂等 → 12 条不变量 → 分发（history.* 经
 * HistoryTransactionPort 的事务内写口提交；无处理器的 kind 才报 NO_HANDLER）。
 * 未迁移槽（v2 里无记录）的写一律拒绝；翻转前 execute 不接引擎/生产者。
 * （例外：history.* 不要求槽已迁移——历史作用域是槽 + 分支，热区/归档自有 store；
 * 未迁移槽的历史批照常提交，baseRevision 对热区 revision。）
 * 事务内回调只许 await IDB 请求（见 saveIdb.ts 的说明）；哈希等异步准备在开事务前做完。 */
import type {
  GameState, IdentityErrorCode, LedgerEntry, MigrationMapping, OpenItem, QuarantinedRecord, StableId,
  TransactionResult, V2SlotRecord, V2TxRecord,
} from '../../types';
import { ensureTujian, type TujianEntry } from '../tujian';
import { isStableId } from '../ids/id';
import { sha256 } from '../random/sha256';
import { runV2Transaction, STORE_ID, v2Available, compareAndSwapSavesJsonInTx, SAVES_SNAPSHOT_STORE, commitHistoryWriteSetInTx, archiveRowsInTx, archiveCountInTx, stageArchiveInTx, historyHotKey, HISTORY_EVENTS_STORE, HISTORY_HOT_STORE, type StoredHistoryState, type V2StoreTx } from '../saveIdb';
import { checkSlotInvariants, isValidPendingOpenPayload, receiptIdsOf, TRUSTED_ACTORS, type ReceiptRecord } from './invariants';
import { readActiveHeaderInTx, readSnapshotInTx, salvageSnapshotInTx } from '../saveSnapshotRecords';
/** history.* 载荷校验只用纯函数（不改 history/*）：指纹重算与来源形状。 */
import { contentFingerprint, sha256Hex } from '../history/canonical';
import { EVENT_FINGERPRINT_DOMAIN, SOURCE_FINGERPRINT_DOMAIN, parseVersionKey, versionKey } from '../history/event';
import type { NarrativeEvent } from '../history/event';
import { isSourceRef, isTrustedSource } from '../history/types';
/** history.* 提交处理器：复用 archive.ts 的热投影规划（appendToHot），落盘走
 * saveIdb 的事务内写口，不另开写口、不新开 IDB store。 */
import { appendToHot, emptyHotProjection, type ArchiveIndex, type ArchivedEvent, type HistoryScope, type HistoryTransactionPort, type HistoryWriteSet, type HistoryCommitReceipt } from '../history/archive';
import type { WorldClockState } from '../history/clock';
import type { PendingSpanVerdict } from '../history/pending';
/** character.* 载荷只用类型（门内只做形状校验，不重跑生产者的发号逻辑）。 */
import type { NameRecord, PersonRecord } from '../characters/identity';
import type { LifeState } from '../characters/lifecycle';
import type { Provenance } from '../characters/common';
import { mergeTimelineMemory, validTrimmedMemory } from '../timelineMemory';

export interface Command {
  kind: string;
  commandId: string;
  payload: unknown;
  dependsOn?: string[];
  /** 业务键（结算/时间线生产者写在命令顶层）：批内去重与语义哈希都认它。 */
  businessKey?: string;
}
export interface Batch {
  schemaVersion: number;
  rulesVersion: string;
  storeId: string;
  slotId: string;
  branchId: string;
  baseRevision: number;
  batchId: string;
  actor: string;
  cause: string;
  commands: Command[];
  /**
   * history.* 专属附加字段（其余族不得带，带了即 INVALID_SCHEMA）：
   * - historyClock：本批要提交的世界时钟（flush 读回的已提交时钟；无授权推进时
   *   原样回写，不推进）。不带则保留已提交时钟。
   * - historyPendingSpans：本批要持久化的待核对跨度 verdict（[时] 只记待核对，
   *   E13 来源未定之前一律 pending-verification）。不带则保留已持久化的清单。
   * - historyLegacyIds：eventId → 旧 eventLog id，只挂到本批新归档的记录上。
   * - historyCheckpoint：true = 检查点批（零命令，只有跨度/时钟要持久化）；
   *   须与 historyPendingSpans 同用，commands 必须为空。
   * baseRevision 对 history.* 是已提交历史热区的 revision，不是槽 revision。
   */
  historyClock?: WorldClockState | null;
  historyPendingSpans?: readonly PendingSpanVerdict[];
  historyLegacyIds?: Readonly<Record<string, string>>;
  historyCheckpoint?: boolean;
}
export type Rejection = { status: 'rejected'; code: 'INVALID_SCHEMA' | 'UNRESOLVED_DEPENDENCY' | 'UNSUPPORTED_LEGACY'; details: string };

/** W1 支持的命令 kind（单批只许一种，且只许一条命令）。 */
const ARCHIVE_KINDS = ['archive.migrate', 'archive.import'] as const;
export type ArchiveKind = (typeof ARCHIVE_KINDS)[number];

/** archive.migrate 的载荷：迁移模块（core/migration/*）在开事务前算好，门内只校验与提交。 */
export interface ArchiveMigratePayload {
  slotId: string;
  slotName?: string;
  sourceFingerprint: string;
  state: GameState;
  canonicalSaveId: StableId;
  mappings: MigrationMapping[];
  quarantined: QuarantinedRecord[];
  decisions: string[];
  reportId: string;
  /** 迁移前整份槽 JSON，进 backups store（M0 快照）。 */
  sourceJson: string;
}

/** archive.import 的载荷：导入先迁移再建槽（策略 A-7），文件本身就是备份，不另写 backups。 */
export interface ArchiveImportPayload {
  slotId: string;
  slotName: string;
  sourceFingerprint: string;
  state: GameState;
  mappings: MigrationMapping[];
  quarantined: QuarantinedRecord[];
  decisions: string[];
  reportId: string;
}

type ArchivePayload = ArchiveMigratePayload | ArchiveImportPayload;

/* —— W-GATE-KINDS：命令 kind 注册表（单批只许一族；族内 kind 混用只许 history.*） —— */
/** random.commit 的载荷：与 core/random/commit.ts 的 RandomCommitBatch 命令载荷同形
 *（sampledValue 是 PCG 原始 uint32，0 ≤ v < 2^32，不是 [0,1) 浮点）。 */
export interface RandomCommitPayload {
  eventId: string;
  streamId: string;
  attemptId: string;
  algorithmVersion: number;
  ruleVersion: string;
  sampledValue: number;
  outcome: unknown;
  conditionKey: string;
}

/** character.* 的来源：走 C4 的 source 口径（不变量 #2 校验 type/producer/rulesVersion），
 * 不是 characters/common.ts 的 Provenance（那是名字/生命记录内部的来源字段）。 */
export interface CharacterCommandSource {
  type: string;
  ref: string;
  producer: string;
  rulesVersion: string;
  trust?: string;
}

/** character.register：生产者已算好的整条 PersonRecord（ID 由生产者程序发号，
 * 门不重发号）；person 不存在才许落册，已存在一律 CONFLICT。 */
export interface CharacterRegisterPayload {
  assertsFact: true;
  source: CharacterCommandSource;
  person: PersonRecord;
}

/** character.addName：给已在册的人追加一条名字记录（改名不换号，旧记录保留）。 */
export interface CharacterAddNamePayload {
  assertsFact: true;
  source: CharacterCommandSource;
  personId: string;
  name: NameRecord;
}

/** character.updateLife：整体替换一人的生命状态（死亡确认/勘误/存活确认走生产者
 * lifecycle.ts 的纯函数算好整份 LifeState，门只校验形状与终态规则）。 */
export interface CharacterUpdateLifePayload {
  assertsFact: true;
  source: CharacterCommandSource;
  personId: string;
  life: LifeState;
}

type CharacterPayload = CharacterRegisterPayload | CharacterAddNamePayload | CharacterUpdateLifePayload;

export const RANDOM_KIND = 'random.commit' as const;
export const CHARACTER_KINDS = ['character.register', 'character.addName', 'character.updateLife'] as const;
export const HISTORY_KINDS = ['history.append', 'history.correct', 'history.void', 'history.close'] as const;
/** 结算批 kind 全集（W-GATE-KINDS-2）：以 buildSettlementCommands 与 submitSettledTurn
 * 实际发出的为准——流水/抵押 → asset.*、卷宗 → contract.create、图鉴 → entity.create、
 * 五维 → entity.update、时间线 → branch.*、末位发布 → narrative.publish；
 * commitTimeline / commitConsequences 有 batchId 时只发出 branch.*（后果命令为空，
 * [果] 事实走 C10 历史 flush）。 */
export const SETTLEMENT_KINDS = [
  'branch.anchor', 'branch.transition',
  'asset.transfer', 'asset.pledge', 'asset.redeem',
  'contract.create', 'entity.create', 'entity.update',
  'time.advance', 'cultivation.update', 'chronicle.replace', 'character.update',
  'pending.open',
  'narrative.publish',
] as const;
export type SettlementKind = (typeof SETTLEMENT_KINDS)[number];
export type CharacterKind = (typeof CHARACTER_KINDS)[number];
export type HistoryKind = (typeof HISTORY_KINDS)[number];

export type KindFamily = 'archive' | 'diagnostic' | 'random' | 'character' | 'history' | 'settlement';

/** kind → 族；null = 未注册（UNSUPPORTED_LEGACY）。 */
export function kindFamily(kind: string): KindFamily | null {
  if ((ARCHIVE_KINDS as readonly string[]).includes(kind)) return 'archive';
  if (kind === 'pending.open') return 'diagnostic'; // 单独成批是诊断批；混在结算批里由 execute 按批判定为结算族
  if (kind === RANDOM_KIND) return 'random';
  if ((CHARACTER_KINDS as readonly string[]).includes(kind)) return 'character';
  if ((HISTORY_KINDS as readonly string[]).includes(kind)) return 'history';
  if ((SETTLEMENT_KINDS as readonly string[]).includes(kind)) return 'settlement';
  return null;
}

function isHex64(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}

const PROVENANCE_KINDS: readonly string[] = [
  'narration', 'player', 'character', 'registry', 'confirmation',
  'committed-event', 'settlement', 'testimony', 'inference', 'migration', 'document',
];

function isProvenance(value: unknown): value is Provenance {
  if (!isRecord(value)) return false;
  if (!PROVENANCE_KINDS.includes(String(value.kind))) return false;
  if (typeof value.ref !== 'string' || !value.ref.trim()) return false;
  if (value.detail !== undefined && typeof value.detail !== 'string') return false;
  return true;
}

function validateRandomCommitPayload(payload: unknown): RandomCommitPayload | string {
  if (!isRecord(payload)) return 'random.commit payload must be an object';
  if (typeof payload.eventId !== 'string' || !payload.eventId.trim()) return 'random.commit needs an eventId';
  if (typeof payload.streamId !== 'string' || !payload.streamId.trim()) return 'random.commit needs a streamId';
  if (typeof payload.attemptId !== 'string' || !payload.attemptId.trim()) return 'random.commit needs an attemptId';
  if (typeof payload.algorithmVersion !== 'number' || !Number.isSafeInteger(payload.algorithmVersion) || payload.algorithmVersion < 0) {
    return 'random.commit algorithmVersion must be a non-negative safe integer';
  }
  if (typeof payload.ruleVersion !== 'string' || !payload.ruleVersion.trim()) return 'random.commit needs a ruleVersion';
  if (typeof payload.sampledValue !== 'number' || !Number.isSafeInteger(payload.sampledValue)
    || payload.sampledValue < 0 || payload.sampledValue >= 4294967296) {
    return 'random.commit sampledValue must be a safe integer in [0, 2^32)';
  }
  if (!('outcome' in payload)) return 'random.commit needs an outcome (may be null)';
  if (typeof payload.conditionKey !== 'string') return 'random.commit conditionKey must be a string';
  return payload as unknown as RandomCommitPayload;
}

function validateCharacterSource(value: unknown): CharacterCommandSource | string {
  if (!isRecord(value)) return 'character payload needs a source object';
  if (typeof value.type !== 'string' || !value.type.trim()) return 'character source needs a type';
  if (typeof value.ref !== 'string' || !value.ref.trim()) return 'character source needs a ref';
  if (typeof value.producer !== 'string' || !value.producer.trim()) return 'character source needs a producer';
  if (typeof value.rulesVersion !== 'string' || !value.rulesVersion.trim()) return 'character source needs a rulesVersion';
  if (value.trust !== undefined && typeof value.trust !== 'string') return 'character source trust must be a string';
  return value as unknown as CharacterCommandSource;
}

const NAME_KINDS: readonly string[] = ['birth', 'courtesy', 'alias', 'title', 'epithet', 'changed'];

function validateNameRecord(value: unknown): NameRecord | string {
  if (!isRecord(value)) return 'name record must be an object';
  if (!isStableId(value.id, 'entry')) return 'name record id must be a w1:entry id';
  if (typeof value.value !== 'string' || !value.value.trim()) return 'name record needs a value';
  if (typeof value.kind !== 'string' || !NAME_KINDS.includes(value.kind)) return `name kind '${String(value.kind)}' is not a known NameKind`;
  if (!isProvenance(value.source)) return 'name record needs a valid Provenance source';
  if (value.kind === 'alias' && value.source.kind !== 'confirmation' && value.source.kind !== 'committed-event') {
    return 'alias names need a confirmation or committed-event source';
  }
  if (!isRecord(value.validity)
    || !(value.validity.fromEventId === null || typeof value.validity.fromEventId === 'string')
    || !(value.validity.toEventId === null || typeof value.validity.toEventId === 'string')) {
    return 'name record validity needs fromEventId/toEventId as string or null';
  }
  if (!Array.isArray(value.knownBy) || value.knownBy.some(id => !isStableId(id, 'person'))) {
    return 'name record knownBy must be an array of w1:person ids';
  }
  return value as unknown as NameRecord;
}

function validateLifeState(value: unknown): LifeState | string {
  if (!isRecord(value)) return 'life state must be an object';
  if (typeof value.status !== 'string' || !['alive', 'dead', 'unknown'].includes(value.status)) {
    return `life status '${String(value.status)}' is not alive/dead/unknown`;
  }
  if (typeof value.confirmed !== 'boolean') return 'life confirmed must be a boolean';
  if (!(value.deathEventId === null || typeof value.deathEventId === 'string')) return 'life deathEventId must be a string or null';
  if (!(value.aliveEventId === null || typeof value.aliveEventId === 'string')) return 'life aliveEventId must be a string or null';
  if (!Array.isArray(value.reports) || !Array.isArray(value.errata)) return 'life reports/errata must be arrays';
  for (const report of value.reports as unknown[]) {
    if (!isRecord(report) || typeof report.id !== 'string' || !report.id.trim()
      || typeof report.eventId !== 'string' || !report.eventId.trim() || !isProvenance(report.source)
      || !['rumor', 'confirmed', 'refuted'].includes(String(report.status))
      || !(report.at === null || typeof report.at === 'number')) {
      return 'life report needs id/eventId/source/status(rumor/confirmed/refuted)/at';
    }
  }
  for (const erratum of value.errata as unknown[]) {
    if (!isRecord(erratum) || typeof erratum.id !== 'string' || !erratum.id.trim()
      || typeof erratum.erratumEventId !== 'string' || !erratum.erratumEventId.trim()
      || !isProvenance(erratum.source) || typeof erratum.reason !== 'string' || !erratum.reason.trim()
      || !(erratum.at === null || typeof erratum.at === 'number')) {
      return 'life erratum needs id/erratumEventId/source/reason/at';
    }
  }
  return value as unknown as LifeState;
}

function validatePersonRecord(value: unknown): PersonRecord | string {
  if (!isRecord(value)) return 'person must be an object';
  if (!isStableId(value.id, 'person')) return 'person id must be a w1:person id';
  if (!Array.isArray(value.names) || value.names.length === 0) return 'person needs at least one name record';
  for (const name of value.names as unknown[]) {
    const checked = validateNameRecord(name);
    if (typeof checked === 'string') return checked;
  }
  const life = validateLifeState(value.life);
  if (typeof life === 'string') return life;
  if (!(value.createdAt === null || typeof value.createdAt === 'string')) return 'person createdAt must be null or a string';
  return value as unknown as PersonRecord;
}

function validateCharacterPayload(kind: CharacterKind, payload: unknown): CharacterPayload | string {
  if (!isRecord(payload)) return `${kind} payload must be an object`;
  if (payload.assertsFact !== true) return `${kind} payload must set assertsFact:true (its source is checked by invariant #2)`;
  const source = validateCharacterSource(payload.source);
  if (typeof source === 'string') return source;
  if (kind === 'character.register') {
    const person = validatePersonRecord(payload.person);
    if (typeof person === 'string') return person;
    return { assertsFact: true, source, person };
  }
  if (!isStableId(payload.personId, 'person')) return `${kind} personId must be a w1:person id`;
  if (kind === 'character.addName') {
    const name = validateNameRecord(payload.name);
    if (typeof name === 'string') return name;
    return { assertsFact: true, source, personId: payload.personId as string, name };
  }
  const life = validateLifeState(payload.life);
  if (typeof life === 'string') return life;
  return { assertsFact: true, source, personId: payload.personId as string, life };
}

/**
 * history.* 载荷校验：NarrativeEvent 形状 + kind/状态/修订链一致（与
 * history/append.ts 的 commandKind 映射同口径）+ 内容/来源指纹重算。
 * 指纹是内容绑定、不是签名：形状仍逐项校验；跨批修订链（revises 指向本批之外）
 * 形状上接受，由未来的 history 处理器对照已提交历史核验，门不编假通过。
 * 异步（crypto.subtle）：调用方在开事务前做完，不进事务回调。
 */
async function validateHistoryPayload(kind: HistoryKind, payload: unknown, batch: Batch): Promise<string | null> {
  if (!isRecord(payload)) return `${kind} payload must be a NarrativeEvent object`;
  const e = payload as Record<string, unknown>;
  if (e.schemaVersion !== 1) return `${kind} event schemaVersion must be 1`;
  if (!isStableId(e.eventId, 'event')) return `${kind} eventId must be a w1:event id`;
  if (typeof e.revision !== 'number' || !Number.isSafeInteger(e.revision) || e.revision < 1) {
    return `${kind} event revision must be a positive safe integer`;
  }
  if (e.branchId !== batch.branchId) return `${kind} event branchId does not match batch branchId`;
  if (typeof e.sequence !== 'number' || !Number.isSafeInteger(e.sequence) || e.sequence < 0) {
    return `${kind} event sequence must be a non-negative safe integer`;
  }
  if (typeof e.turn !== 'number' || !Number.isSafeInteger(e.turn) || e.turn < 0) {
    return `${kind} event turn must be a non-negative safe integer`;
  }
  if (typeof e.at !== 'number' || !Number.isFinite(e.at) || e.at < 0) {
    return `${kind} event at must be a finite non-negative timestamp`;
  }
  if (typeof e.kind !== 'string' || !e.kind.trim()) return `${kind} event kind is required`;
  if (!isRecord(e.fact) || typeof e.fact.summary !== 'string' || !e.fact.summary.trim()) {
    return `${kind} event fact summary is required`;
  }
  if (!['confirmed', 'pending', 'legacy-unverified'].includes(String(e.fact.status))) {
    return `${kind} event fact status is not confirmed/pending/legacy-unverified`;
  }
  if (!Array.isArray(e.sourceRefs) || !(e.sourceRefs as unknown[]).every(isSourceRef)) {
    return `${kind} event sourceRefs must be valid SourceRefs`;
  }
  if (e.fact.status === 'confirmed' && !(e.sourceRefs as unknown[]).some(r => isSourceRef(r) && isTrustedSource(r))) {
    return `${kind} confirmed fact needs at least one resolved host/rule source`;
  }
  if (typeof e.status !== 'string' || !['active', 'closed', 'void'].includes(e.status)) {
    return `${kind} event status is not active/closed/void`;
  }
  if (kind === 'history.append' && (e.revision !== 1 || e.status !== 'active' || e.revises !== null)) {
    return 'history.append needs revision 1, active status and no revises';
  }
  if (kind === 'history.correct' && (e.revision < 2 || e.status !== 'active' || typeof e.revises !== 'string')) {
    return 'history.correct needs revision > 1, active status and a revises key';
  }
  if (kind === 'history.void' && e.status !== 'void') return 'history.void needs a void event';
  if (kind === 'history.close' && e.status !== 'closed') return 'history.close needs a closed event';
  if (e.status !== 'active') {
    if (!isRecord(e.lifecycle) || typeof e.lifecycle.operator !== 'string' || !e.lifecycle.operator.trim()) {
      return `${kind} event needs lifecycle metadata with an operator`;
    }
    if (e.status === 'void' && (typeof e.lifecycle.reason !== 'string' || !e.lifecycle.reason.trim())) {
      return 'history.void event needs a lifecycle reason';
    }
  }
  if (e.revision > 1) {
    const prev = typeof e.revises === 'string' ? parseVersionKey(e.revises) : null;
    if (!prev || prev.eventId !== e.eventId || prev.revision !== e.revision - 1) {
      return `${kind} revision must revise the immediately preceding version of the same event`;
    }
  } else if (e.revises !== null) {
    return `${kind} first version cannot revise another version`;
  }
  if (isRecord(e.worldTime) && e.worldTime.known === true && isRecord(e.worldTime.value)
    && typeof e.worldTime.value.branchId === 'string' && e.worldTime.value.branchId !== batch.branchId) {
    return `${kind} world time reading belongs to a different branch`;
  }
  for (const field of ['participants', 'changes', 'causes', 'consequences'] as const) {
    const v = e[field];
    if (!isRecord(v) || typeof v.known !== 'boolean') return `${kind} event ${field} must be a MaybeKnown object`;
    if (v.known === true && !Array.isArray(v.value)) return `${kind} event ${field} is known but has no array value`;
  }
  if (!isHex64(e.fingerprint) || !isHex64(e.sourceFingerprint)) {
    return `${kind} event fingerprints must be 64-hex SHA-256`;
  }
  const { fingerprint, sourceFingerprint, ...body } = e;
  if (await contentFingerprint(EVENT_FINGERPRINT_DOMAIN, body) !== e.fingerprint) {
    return `${kind} content fingerprint does not match the event body`;
  }
  if (await contentFingerprint(SOURCE_FINGERPRINT_DOMAIN, e.sourceRefs) !== e.sourceFingerprint) {
    return `${kind} source fingerprint does not match sourceRefs`;
  }
  return null;
}

/**
 * history 批内修订链：同 ID 同版本在批内只许出现一次；revises 指向本批内的
 * 更早版本时，须经 dependsOn 显式链接（appendEvents 的产出口径）；指向批外
 * 的版本形状上接受，跨批链由未来的 history 处理器核验。
 */
function validateHistoryBatchChain(batch: Batch): string | null {
  const seen = new Map<string, string>(); // versionKey -> commandId
  const order = new Map<string, number>(); // versionKey -> 在批内的位置
  batch.commands.forEach((cmd, i) => {
    const e = cmd.payload as unknown as NarrativeEvent;
    const key = `${String(e.eventId)}@${e.revision}`;
    if (!seen.has(key)) { seen.set(key, cmd.commandId); order.set(key, i); }
  });
  for (let i = 0; i < batch.commands.length; i++) {
    const cmd = batch.commands[i];
    const e = cmd.payload as unknown as NarrativeEvent;
    const key = `${String(e.eventId)}@${e.revision}`;
    if (order.get(key) !== i) return `duplicate event version in batch: ${key}`;
    if (typeof e.revises === 'string') {
      const at = order.get(e.revises);
      if (at !== undefined) {
        if (at >= i) return `event ${key} revises ${e.revises}, which is not an earlier command in this batch`;
        if (!(cmd.dependsOn ?? []).includes(seen.get(e.revises)!)) {
          return `event ${key} revises an in-batch version but does not dependOn it`;
        }
      }
    }
  }
  return null;
}

/* —— W-GATE-KINDS-2：结算批载荷形状校验（开事务前，只核形状；
 * 状态相关核对（持有/余额/expectedPrior/业务键）在 commitSettlement 里逐条做）。
 * 载荷形状以 buildSettlementCommands / commitTimeline / submitSettledTurn
 * 实际发出的为准，不凭想象加字段。 */
const LEDGER_KINDS: readonly string[] = ['income', 'expense', 'debt', 'credit', 'repay', 'adjust'];
const SETTLEMENT_RESET_FIELDS: readonly string[] = [
  'stats', 'character', 'dash', 'chronicle', 'ledger', 'gameTime', 'tujian', 'decisions', 'lastDeltas',
];

function isNonEmptyString(v: unknown): v is string {
  return typeof v === 'string' && !!v.trim();
}
function isSafeNonNegInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
}
function isNumberRecord(v: unknown): v is Record<string, number> {
  return isRecord(v) && Object.values(v).every(n => typeof n === 'number' && Number.isFinite(n));
}
function isStringArray(v: unknown): v is string[] {
  return Array.isArray(v) && v.every(s => typeof s === 'string');
}

function validateSettlementPayload(kind: SettlementKind, payload: unknown): string | null {
  if (!isRecord(payload)) return `${kind} payload must be an object`;
  switch (kind) {
    case 'asset.transfer': {
      const e = payload.entry;
      if (!isRecord(e)) return 'asset.transfer payload.entry must be a LedgerEntry';
      if (!isNonEmptyString(e.id)) return 'asset.transfer entry needs an id';
      if (typeof e.kind !== 'string' || !LEDGER_KINDS.includes(e.kind)) return `asset.transfer entry kind '${String(e.kind)}' is not a LedgerKind`;
      if (typeof e.amount !== 'number' || !Number.isSafeInteger(e.amount) || e.amount < 0) return 'asset.transfer entry amount must be a non-negative safe integer';
      if (!isNonEmptyString(e.currency)) return 'asset.transfer entry needs a currency';
      if (typeof e.desc !== 'string' || typeof e.raw !== 'string') return 'asset.transfer entry needs desc and raw strings';
      if (!isSafeNonNegInt(e.turn) || typeof e.at !== 'number' || !Number.isFinite(e.at) || e.at < 0) return 'asset.transfer entry needs a non-negative turn and at';
      if (payload.goods !== undefined) {
        const g = payload.goods;
        if (!isRecord(g) || !isNonEmptyString(g.item) || typeof g.qty !== 'number' || !Number.isSafeInteger(g.qty) || g.qty === 0) return 'asset.transfer goods needs an item and a non-zero safe integer qty';
      }
      return null;
    }
    case 'asset.pledge': {
      const pl = payload.pledge;
      if (!isRecord(pl)) return 'asset.pledge payload.pledge must be a Pledge';
      if (!isNonEmptyString(pl.id) || !isNonEmptyString(pl.item) || !isNonEmptyString(pl.party)) return 'asset.pledge needs id/item/party';
      if (typeof pl.qty !== 'number' || !Number.isSafeInteger(pl.qty) || pl.qty <= 0) return 'asset.pledge qty must be a positive safe integer';
      if (typeof pl.amount !== 'number' || !Number.isSafeInteger(pl.amount) || pl.amount < 0) return 'asset.pledge amount must be a non-negative safe integer';
      if (!isNonEmptyString(pl.currency) || !isSafeNonNegInt(pl.turn)) return 'asset.pledge needs a currency and a non-negative turn';
      if (typeof pl.releasedQty !== 'number' || !Number.isSafeInteger(pl.releasedQty) || pl.releasedQty < 0 || pl.releasedQty > pl.qty) return 'asset.pledge releasedQty must be within [0, qty]';
      if (!Array.isArray(pl.redeemIds) || pl.redeemIds.some(x => typeof x !== 'string')) return 'asset.pledge redeemIds must be string[]';
      return null;
    }
    case 'asset.redeem': {
      if (!isNonEmptyString(payload.pledgeId) || !isNonEmptyString(payload.item) || !isNonEmptyString(payload.party)) return 'asset.redeem needs pledgeId/item/party';
      if (typeof payload.qty !== 'number' || !Number.isSafeInteger(payload.qty) || payload.qty <= 0) return 'asset.redeem qty must be a positive safe integer';
      if (!isNonEmptyString(payload.redeemId)) return 'asset.redeem needs a redeemId';
      return null;
    }
    case 'contract.create': {
      if (!isNonEmptyString(payload.row) || !['决定', '承诺', '钩子'].includes(String(payload.kind)) || !isNonEmptyString(payload.text)) return 'contract.create needs a row, a 决定/承诺/钩子 kind and text';
      if (payload.decision !== undefined) {
        const d = payload.decision;
        if (!isRecord(d) || typeof d.type !== 'string' || !isNonEmptyString(d.text) || typeof d.at !== 'number') return 'contract.create decision needs type/text/at';
      }
      if (payload.openItem !== undefined) {
        const o = payload.openItem;
        if (!isRecord(o) || !isSafeNonNegInt(o.id) || typeof o.kind !== 'string' || !isNonEmptyString(o.text)) return 'contract.create openItem needs id/kind/text';
      }
      return null;
    }
    case 'entity.create': {
      const e = payload.entry;
      if (!isRecord(e)) return 'entity.create payload.entry must be a TujianEntry';
      if (!isNonEmptyString(e.name) || !isNonEmptyString(e.kind) || !isNonEmptyString(e.grade) || typeof e.desc !== 'string') return 'entity.create entry needs name/kind/grade/desc';
      if (e.createdTurn !== undefined && !isSafeNonNegInt(e.createdTurn)) return 'entity.create entry createdTurn must be a non-negative safe integer';
      return null;
    }
    case 'entity.update': {
      if (!isNonEmptyString(payload.entityId)) return 'entity.update needs an entityId';
      if (!isNumberRecord(payload.expectedPrior) || !isNumberRecord(payload.delta) || Object.keys(payload.delta as Record<string, unknown>).length === 0) return 'entity.update needs expectedPrior and a non-empty delta of finite numbers';
      for (const k of Object.keys(payload.delta as Record<string, unknown>)) {
        if (!Object.hasOwn(payload.expectedPrior as Record<string, unknown>, k)) return `entity.update delta key '${k}' has no expectedPrior`;
      }
      return null;
    }
    case 'branch.anchor': {
      if (payload.move !== 'anchor') return 'branch.anchor move must be anchor';
      if (!isNonEmptyString(payload.reason) || !isSafeNonNegInt(payload.checkpointTurn) || !isSafeNonNegInt(payload.boundary) || !isSafeNonNegInt(payload.iteration) || (payload.iteration as number) < 1) return 'branch.anchor needs reason/checkpointTurn/boundary/iteration';
      if (!isStringArray(payload.memory)) return 'branch.anchor memory must be string[]';
      const c = payload.checkpoint;
      if (!isRecord(c) || !isRecord(c.stats) || !isRecord(c.character) || !isRecord(c.dash) || !Array.isArray(c.dash.items) || !isRecord(c.chronicle) || !Array.isArray(c.decisions)) return 'branch.anchor checkpoint must be a timeline snapshot (stats/character/dash/chronicle/decisions)';
      // REPORT-254：快照决定帽 12 与 timeline CHECKPOINT_DECISIONS_CAP 同口径；
      // 超帽或未列计数坏形状拒绝，不让载荷绕过封帽/猜数。
      if (c.decisions.length > 12) return 'branch.anchor checkpoint decisions exceeds cap 12';
      if (c.decisionsOmitted !== undefined && !(isSafeNonNegInt(c.decisionsOmitted) && c.decisionsOmitted > 0)) return 'branch.anchor checkpoint decisionsOmitted must be a positive safe integer';
      return null;
    }
    case 'branch.transition': {
      if (payload.move !== 'next' && payload.move !== 'restart') return 'branch.transition move must be next or restart';
      if (!isNonEmptyString(payload.reason) || !isSafeNonNegInt(payload.checkpointTurn) || !isSafeNonNegInt(payload.boundary) || !isSafeNonNegInt(payload.iteration) || (payload.iteration as number) < 1) return 'branch.transition needs reason/checkpointTurn/boundary/iteration';
      if (!isStringArray(payload.memory)) return 'branch.transition memory must be string[]';
      const r = payload.reset;
      if (!isRecord(r)) return 'branch.transition reset must be an object of per-field {expectedPrior, next}';
      for (const [field, v] of Object.entries(r)) {
        if (!SETTLEMENT_RESET_FIELDS.includes(field)) return `branch.transition reset field '${field}' is not a known state field`;
        if (!isRecord(v) || !('expectedPrior' in v) || !('next' in v)) return `branch.transition reset.${field} needs expectedPrior and next`;
      }
      return null;
    }
    case 'time.advance': {
      if (typeof payload.days !== 'number' || !Number.isFinite(payload.days) || payload.days < 0 || payload.days > 36500)
        return 'time.advance days must be within [0, 36500]';
      for (const k of ['expectedDay', 'nextDay'] as const)
        if (!(payload[k] === null || (typeof payload[k] === 'number' && Number.isFinite(payload[k] as number) && (payload[k] as number) >= 0)))
          return `time.advance ${k} must be a non-negative number or null`;
      for (const k of ['expectedAnchor', 'anchor'] as const)
        if (!(payload[k] === null || typeof payload[k] === 'string')) return `time.advance ${k} must be a string or null`;
      return null;
    }
    case 'cultivation.update': {
      if (!(payload.expectedPrior === null || isRecord(payload.expectedPrior))) return 'cultivation.update expectedPrior must be an object or null';
      if (!(payload.next === null || (isRecord(payload.next) && typeof payload.next.realm === 'string'))) return 'cultivation.update next must carry a realm string or be null';
      if (payload.events !== undefined && !Array.isArray(payload.events)) return 'cultivation.update events must be an array';
      return null;
    }
    case 'chronicle.replace': {
      if (!isNonEmptyString(payload.book) || ['__proto__', 'constructor', 'prototype'].includes(payload.book as string))
        return 'chronicle.replace needs a lawful book name';
      if (!(payload.expectedPrior === null || typeof payload.expectedPrior === 'string')) return 'chronicle.replace expectedPrior must be a string or null';
      if (typeof payload.next !== 'string') return 'chronicle.replace next must be a string';
      if (!isSafeNonNegInt(payload.chronicleTurns)) return 'chronicle.replace chronicleTurns must be a non-negative safe integer';
      return null;
    }
    case 'character.update': {
      if (!isNonEmptyString(payload.key) || ['__proto__', 'constructor', 'prototype'].includes(payload.key as string))
        return 'character.update needs a lawful key';
      if (typeof payload.expectedPresent !== 'boolean' || !('expectedPrior' in payload) || !('next' in payload))
        return 'character.update needs expectedPresent/expectedPrior/next';
      return null;
    }
    case 'pending.open': {
      // 结算批内的待核对载体：逐条落 ledger.pending，不动资产。
      if (!isNonEmptyString(payload.pendingId) || typeof payload.raw !== 'string' || !isNonEmptyString(payload.reason))
        return 'pending.open needs pendingId/raw/reason';
      if (!isSafeNonNegInt(payload.turn)) return 'pending.open turn must be a non-negative safe integer';
      return null;
    }
    case 'narrative.publish': {
      if (!isNonEmptyString(payload.text)) return 'narrative.publish needs non-empty text';
      if (!isSafeNonNegInt(payload.turn)) return 'narrative.publish needs a non-negative turn';
      const pub = payload.publication;
      if (!isRecord(pub) || typeof pub.claimsSettled !== 'boolean' || typeof pub.assertsFact !== 'boolean' || !isStringArray(pub.facts)) return 'narrative.publish publication needs claimsSettled/assertsFact booleans and a facts string[]';
      return null;
    }
  }
}

/** 事务内主动 abort 用的错误：带拒绝码，runV2Transaction 会把它原样抛回给 execute。 */
class TxAbort extends Error {
  constructor(public code: IdentityErrorCode, details: string) {
    super(details);
    this.name = 'TxAbort';
  }
}

function reject(code: IdentityErrorCode, details: string): TransactionResult {
  return { status: 'rejected', code, details };
}

/** 规范化 JSON：键排序后递归展开，同一批内容 → 同一字符串（策略 §4.2 的 batchHash 口径）。 */
export function canonicalStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  return `{${Object.keys(obj).sort().map(k => `${JSON.stringify(k)}:${canonicalStringify(obj[k])}`).join(',')}}`;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** 批哈希：规范化批 JSON 的 SHA-256（同步口径，与 core/random/sha256 的异步派生同算法）。 */
export function hashBatch(batch: Batch): string {
  return toHex(sha256(new TextEncoder().encode(canonicalStringify(batch))));
}

/**
 * 语义哈希：同语义批在重试时批号派生 id、baseRevision、现实时间 at 都可能不同，
 * 精确 hashBatch 会把同语义重试判成 IDEMPOTENCY_CONFLICT。语义口径排除易变项：
 * batchId/baseRevision、commandId 与 dependsOn/facts 里的命令引用（换成序号）、
 * 历史事件的 eventId/sequence/fingerprint/sourceFingerprint/at/worldTime/revises
 * （revises 指向随机 mint 的前版本 id，语义身份由 legacyIds 承载）、
 * 流水 entry.at 与 reqId 类请求标识。其余载荷全保留——改了语义必改哈希。
 */
export function semanticBatchHash(batch: Batch): string {
  const commandIndex = new Map(batch.commands.map((cmd, i) => [cmd.commandId, i]));
  const volatileKeys = new Set(['eventId', 'sequence', 'fingerprint', 'sourceFingerprint', 'worldTime', 'revises', 'reqId', 'requestId']);
  const normalize = (value: unknown, key?: string): unknown => {
    if (Array.isArray(value)) return value.map(item => normalize(item, key));
    if (value && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (volatileKeys.has(k)) continue;
        if (k === 'at' && key === 'entry') continue;
        if (k === 'facts' && Array.isArray(v)) {
          out[k] = v.map(f => typeof f === 'string' && commandIndex.has(f) ? commandIndex.get(f) : normalize(f, k));
          continue;
        }
        out[k] = normalize(v, k);
      }
      return out;
    }
    return value;
  };
  const semantic = {
    domain: 'wanshi-semantic-batch-v1',
    schemaVersion: batch.schemaVersion,
    rulesVersion: batch.rulesVersion,
    storeId: batch.storeId,
    slotId: batch.slotId,
    branchId: batch.branchId,
    actor: batch.actor,
    cause: batch.cause,
    commands: batch.commands.map((cmd, i) => ({
      index: i,
      kind: cmd.kind,
      ...(cmd.businessKey ? { businessKey: cmd.businessKey } : {}),
      dependsOn: (cmd.dependsOn ?? []).map(id => commandIndex.get(id) ?? id),
      payload: normalize(cmd.payload),
    })),
    historyClock: batch.historyClock ?? null,
    historyPendingSpans: (batch.historyPendingSpans ?? []).map(span => ({ turn: span.turn, raw: span.raw, days: span.days, status: span.status, code: span.code })),
    historyLegacyIds: batch.historyLegacyIds ? Object.values(batch.historyLegacyIds).sort() : null,
    historyCheckpoint: batch.historyCheckpoint === true,
  };
  return toHex(sha256(new TextEncoder().encode(canonicalStringify(semantic))));
}

/** 确定性批号：域 + 语义内容全长 SHA-256。同内容重试同号（duplicate），改内容异号。 */
export function deterministicBatchId(domain: string, content: unknown): string {
  return domain + ':' + toHex(sha256(new TextEncoder().encode(canonicalStringify({ domain, content }))));
}

function quarantineRef(q: QuarantinedRecord): string {
  return `quarantine:${q.kind}:${q.position.join('/')}`;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isGameState(v: unknown): v is GameState {
  return isRecord(v) && Array.isArray((v as Record<string, unknown>).messages);
}

function validateArchivePayload(kind: ArchiveKind, payload: unknown, batch: Batch): ArchivePayload | string {
  if (!isRecord(payload)) return 'archive payload must be an object';
  const p = payload as Record<string, unknown>;
  if (p.slotId !== batch.slotId) return 'archive payload slotId does not match batch slotId';
  if (typeof p.sourceFingerprint !== 'string' || !p.sourceFingerprint.trim()) return 'archive payload needs a sourceFingerprint';
  if (!isGameState(p.state)) return 'archive payload state is not a GameState';
  if (!Array.isArray(p.mappings) || !Array.isArray(p.quarantined) || !Array.isArray(p.decisions)) {
    return 'archive payload needs mappings/quarantined/decisions arrays';
  }
  if (typeof p.reportId !== 'string' || !p.reportId.trim()) return 'archive payload needs a reportId';
  if (kind === 'archive.migrate') {
    if (!isStableId((p as unknown as ArchiveMigratePayload).canonicalSaveId, 'save')) return 'archive.migrate needs a w1:save canonicalSaveId';
    if (typeof p.sourceJson !== 'string' || !p.sourceJson) return 'archive.migrate needs sourceJson for the backup snapshot';
  } else {
    if (!isStableId(p.slotId, 'save')) return 'archive.import slotId must be a w1:save id';
    if (typeof p.slotName !== 'string' || !(p.slotName as string).trim()) return 'archive.import needs a slotName';
  }
  return payload as unknown as ArchivePayload;
}


/* —— 宿主授权回执登记表（meta store，key='receipt:<id>'）——
 * 签发只许宿主侧程序调用本函数；模型文本里自带 receiptId 不算签发，
 * 登记表里没有的回执在不变量 #1 一律 UNAUTHORIZED。消费与批提交同一
 * IDB 事务：提交成功才标 consumed，abort 全回滚；预览（preview）只验
 * 不消费；同批重放先命中幂等记录返回 duplicate，不二次消费。 */
const receiptKey = (id: string) => `receipt:${id}`;
type StoredReceipt = ReceiptRecord & { key: string; receiptId: string; issuedAt: string };

async function loadReceipts(tx: V2StoreTx, batch: Batch): Promise<Record<string, ReceiptRecord>> {
  const out: Record<string, ReceiptRecord> = {};
  for (const id of new Set(receiptIdsOf(batch))) {
    const rec = await tx.get('meta', receiptKey(id)) as StoredReceipt | undefined;
    if (rec && rec.receiptId === id) out[id] = rec;
  }
  return out;
}

async function consumeReceipts(tx: V2StoreTx, batch: Batch, loaded: Record<string, ReceiptRecord>): Promise<void> {
  const now = new Date().toISOString();
  for (const id of new Set(receiptIdsOf(batch))) {
    const rec = loaded[id] as StoredReceipt | undefined;
    if (!rec) continue; // 未登记的已在不变量 #1 拒绝，走不到这里
    await tx.put('meta', { ...rec, key: receiptKey(id), receiptId: id, consumed: true, consumedBy: batch.batchId, consumedAt: now });
  }
}

/** 宿主签发回执：同 id 同 actor/过期重复签发幂等返回原记录；
 * 同 id 异内容或已消费一律冲突，绝不复活已消费回执。 */
export async function issueHostReceipt(input: { receiptId: string; actor: string; expiresAtMs?: number | null }): Promise<ReceiptRecord> {
  const receiptId = input?.receiptId?.trim();
  if (!receiptId) throw new Error('issueHostReceipt needs a receiptId');
  if (!(TRUSTED_ACTORS as readonly string[]).includes(input.actor)) {
    throw new Error(`actor '${input.actor}' is not a trusted host adapter; receipts cannot be self-issued`);
  }
  const expiresAtMs = input.expiresAtMs ?? null;
  if (expiresAtMs !== null && (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now())) {
    throw new Error('issueHostReceipt expiresAtMs must be in the future');
  }
  if (!v2Available()) throw new Error('IDB v2 is unavailable; receipt not issued');
  let result: ReceiptRecord | undefined;
  await runV2Transaction(['meta'], 'readwrite', async tx => {
    const existing = await tx.get('meta', receiptKey(receiptId)) as StoredReceipt | undefined;
    if (existing) {
      if (existing.consumed) throw new Error(`receipt '${receiptId}' was already consumed; it cannot be re-issued`);
      if (existing.actor !== input.actor || existing.expiresAtMs !== expiresAtMs) {
        throw new Error(`receipt '${receiptId}' already issued with different terms`);
      }
      result = existing;
      return;
    }
    const rec: StoredReceipt = {
      key: receiptKey(receiptId), receiptId, consumed: false,
      actor: input.actor, expiresAtMs, issuedAt: new Date().toISOString(),
    };
    await tx.put('meta', rec);
    result = rec;
  });
  return result!;
}

/* —— 存档恢复对账（backups + outbox + tx 回执）——
 * backups 是迁移前快照，写后从没人读：恢复前先验指纹与 JSON 形状，
 * 验不过明说 corrupt，绝不拿坏备份盖现档。outbox 草稿崩溃后对账：
 * 已有 tx 回执 = 已提交，删草稿返回原结果；没有回执 = 未提交，
 * 原样交回调用方决定重试，不自动重放、不重复结算。 */
export type ArchiveRecovery =
  | { status: 'none'; slotId: string }
  | { status: 'verified'; slotId: string; sourceJson: string; sourceFingerprint: string; createdAt: string; slotRevision: number | null }
  | { status: 'corrupt'; slotId: string; reason: string };

export async function readArchiveRecovery(slotId: string): Promise<ArchiveRecovery> {
  if (!v2Available()) return { status: 'corrupt', slotId, reason: 'IDB v2 is unavailable; backup cannot be read' };
  let backup: { slotId: string; sourceJson: string; sourceFingerprint: string; createdAt: string } | undefined;
  let slot: V2SlotRecord | undefined;
  await runV2Transaction(['backups', 'slots'], 'readonly', async tx => {
    backup = await tx.get('backups', slotId) as typeof backup;
    slot = await tx.get('slots', slotId) as V2SlotRecord | undefined;
  });
  if (!backup) return { status: 'none', slotId };
  if (typeof backup.sourceJson !== 'string' || !backup.sourceJson
    || typeof backup.sourceFingerprint !== 'string' || !backup.sourceFingerprint) {
    return { status: 'corrupt', slotId, reason: 'backup record is missing sourceJson/sourceFingerprint' };
  }
  if (await sha256Hex(backup.sourceJson) !== backup.sourceFingerprint) {
    return { status: 'corrupt', slotId, reason: 'backup fingerprint mismatch; refusing to restore unverified bytes' };
  }
  try {
    const parsed = JSON.parse(backup.sourceJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || !('state' in parsed)) {
      return { status: 'corrupt', slotId, reason: 'backup JSON has no state field' };
    }
  } catch {
    return { status: 'corrupt', slotId, reason: 'backup JSON does not parse' };
  }
  return {
    status: 'verified', slotId, sourceJson: backup.sourceJson,
    sourceFingerprint: backup.sourceFingerprint, createdAt: backup.createdAt,
    slotRevision: slot ? (slot.revision ?? 0) : null,
  };
}

export interface RecoveryInventory {
  backupSlotIds: string[];
  outboxBatchIds: string[];
}
/** 只读枚举恢复材料：有哪些迁移备份、哪些未对账草稿。恢复写路径仍须玩家确认。 */
export async function listRecoveryInventory(): Promise<RecoveryInventory> {
  if (!v2Available()) return { backupSlotIds: [], outboxBatchIds: [] };
  let backups: unknown[] = [];
  let outbox: unknown[] = [];
  await runV2Transaction(['backups', 'outbox'], 'readonly', async tx => {
    backups = await tx.getAll('backups');
    outbox = await tx.getAll('outbox');
  });
  const ids = (rows: unknown[], key: string) => rows
    .map(row => (row as Record<string, unknown> | null)?.[key])
    .filter((v): v is string => typeof v === 'string' && !!v);
  return { backupSlotIds: ids(backups, 'slotId'), outboxBatchIds: ids(outbox, 'batchId') };
}

/* —— 删槽孤儿清理 ——
 * kv 快照是槽的权威目录；删槽落盘后，v2 五 store 与 history 两 store
 * 里该槽的记录必须跟着清，否则备份/历史/草稿成孤儿残留本机。
 * tx 无槽归属绝不按槽扫——删 tx 会丢防重放回执；meta 只清带 slotId 的
 * publish 守卫记录，回执与 store 记录不动。 */
export interface SlotPurgeCounts { slots: number; backups: number; historyHot: number; historyEvents: number; outbox: number; publications: number }
const emptyPurge = (): SlotPurgeCounts => ({ slots: 0, backups: 0, historyHot: 0, historyEvents: 0, outbox: 0, publications: 0 });
const rowObj = (row: unknown): Record<string, unknown> | null =>
  row && typeof row === 'object' && !Array.isArray(row) ? row as Record<string, unknown> : null;

async function purgeSlotRecordsInTx(tx: V2StoreTx, slotId: string, counts: SlotPurgeCounts): Promise<void> {
  if (await tx.get('slots', slotId) !== undefined) { await tx.delete('slots', slotId); counts.slots++; }
  if (await tx.get('backups', slotId) !== undefined) { await tx.delete('backups', slotId); counts.backups++; }
  for (const row of await tx.getAll(HISTORY_HOT_STORE)) {
    const rec = rowObj(row);
    if (rec?.slotId === slotId && typeof rec.id === 'string') { await tx.delete(HISTORY_HOT_STORE, rec.id); counts.historyHot++; }
  }
  for (const row of await tx.getAll(HISTORY_EVENTS_STORE)) {
    const rec = rowObj(row);
    if (rec?.slotId === slotId && typeof rec.key === 'string') { await tx.delete(HISTORY_EVENTS_STORE, rec.key); counts.historyEvents++; }
  }
  for (const row of await tx.getAll('outbox')) {
    const rec = rowObj(row);
    const batch = rowObj(rec?.batch);
    if (batch?.slotId === slotId && typeof rec?.batchId === 'string') { await tx.delete('outbox', rec.batchId); counts.outbox++; }
  }
  for (const row of await tx.getAll('meta')) {
    const rec = rowObj(row);
    if (rec?.slotId === slotId && typeof rec.key === 'string' && rec.key.startsWith('publish:')) {
      await tx.delete('meta', rec.key); counts.publications++;
    }
  }
}

/** 删槽落盘确认后清该槽全部 v2/history 记录（单事务）。失败抛错由调用方明示，
 * 不拖死删档本身——存量清扫下次打开存档页会再扫。 */
export async function purgeSlotV2Records(slotId: string): Promise<SlotPurgeCounts> {
  const counts = emptyPurge();
  if (!slotId || !v2Available()) return counts;
  await runV2Transaction(['slots', 'backups', HISTORY_HOT_STORE, HISTORY_EVENTS_STORE, 'outbox', 'meta'], 'readwrite',
    tx => purgeSlotRecordsInTx(tx, slotId, counts));
  return counts;
}

export interface OrphanSweepResult { swept: boolean; reason?: string; liveSlots: number; counts: SlotPurgeCounts }
/** 存量孤儿清扫：同一事务内现读 kv 快照槽集为准绳，只删非活槽记录。
 * 快照损坏/读不完整/根缺失但残存记录还在时拒绝清扫——目录不可信，
 * 宁可留孤儿也不误删活槽。tx 永不扫，meta 只清孤儿槽的 publish 守卫。 */
export async function sweepOrphanSlotRecords(): Promise<OrphanSweepResult> {
  const counts = emptyPurge();
  if (!v2Available()) return { swept: false, reason: 'IDB v2 不可用', liveSlots: 0, counts };
  let liveSlots = 0;
  try {
    await runV2Transaction(
      [SAVES_SNAPSHOT_STORE, 'slots', 'backups', HISTORY_HOT_STORE, HISTORY_EVENTS_STORE, 'outbox', 'meta'],
      'readwrite',
      async tx => {
        const snapshot = await readSnapshotInTx(tx);
        if (snapshot.json === null) {
          const salvage = await salvageSnapshotInTx(tx);
          if (salvage.rootRaw !== undefined || salvage.records.size > 0) {
            throw new Error('快照根缺失但残存记录还在，目录不可信，拒绝清扫');
          }
          // 真空盘：v2 里任何槽记录都是孤儿，活槽集为空集照扫。
        }
        const live = new Set<string>();
        if (snapshot.json !== null) {
          const doc = JSON.parse(snapshot.json) as { slots?: unknown };
          if (!Array.isArray(doc.slots)) throw new Error('快照槽目录形状非法，拒绝清扫');
          for (const slot of doc.slots) {
            const id = rowObj(slot)?.id;
            if (typeof id !== 'string' || !id) throw new Error('快照槽目录有非法条目，拒绝清扫');
            live.add(id);
          }
        }
        liveSlots = live.size;
        const orphanIds = new Set<string>();
        const collect = (rows: unknown[], pick: (rec: Record<string, unknown>) => unknown) => {
          for (const row of rows) {
            const rec = rowObj(row);
            const id = rec ? pick(rec) : null;
            if (typeof id === 'string' && id && !live.has(id)) orphanIds.add(id);
          }
        };
        collect(await tx.getAll('slots'), rec => rec.id);
        collect(await tx.getAll('backups'), rec => rec.slotId);
        collect(await tx.getAll(HISTORY_HOT_STORE), rec => rec.slotId);
        collect(await tx.getAll(HISTORY_EVENTS_STORE), rec => rec.slotId);
        collect(await tx.getAll('outbox'), rec => rowObj(rec.batch)?.slotId);
        collect(await tx.getAll('meta'), rec => typeof rec.key === 'string' && rec.key.startsWith('publish:') ? rec.slotId : null);
        for (const id of orphanIds) await purgeSlotRecordsInTx(tx, id, counts);
      },
    );
  } catch (e) {
    return { swept: false, reason: e instanceof Error ? e.message : String(e), liveSlots, counts: emptyPurge() };
  }
  return { swept: true, liveSlots, counts };
}

export type OutboxReconciliation =
  | { status: 'none'; batchId: string }
  | { status: 'already-committed'; batchId: string; result: TransactionResult }
  | { status: 'pending-retry'; batchId: string; batch: Batch };

export async function reconcileOutboxDraft(batchId: string): Promise<OutboxReconciliation> {
  if (!v2Available()) throw new Error('IDB v2 is unavailable; outbox cannot be reconciled');
  let out: OutboxReconciliation = { status: 'none', batchId };
  await runV2Transaction(['outbox', 'tx'], 'readwrite', async tx => {
    const draft = await tx.get('outbox', batchId) as { batch?: Batch } | undefined;
    if (!draft) return;
    const receipt = await tx.get('tx', batchId) as V2TxRecord | undefined;
    if (receipt) {
      await tx.delete('outbox', batchId);
      out = { status: 'already-committed', batchId, result: receipt.result };
      return;
    }
    if (!draft.batch) throw new Error(`outbox draft '${batchId}' has no batch payload; left in place for diagnosis`);
    out = { status: 'pending-retry', batchId, batch: draft.batch };
  });
  return out;
}

function putMeta(tx: V2StoreTx): Promise<void> {
  return tx.put('meta', { key: 'store', storeId: STORE_ID, schemaVersion: 2, migrationVersion: 'mig-v1', updatedAt: new Date().toISOString() });
}

const batchSemanticHashes = new WeakMap<Batch, { semanticHash: string; snapshotHash?: string }>();
function putTxRecord(tx: V2StoreTx, storeId: string, batchId: string, batchHash: string, revision: number, result: TransactionResult, batch?: Batch): Promise<void> {
  const extra = batch ? batchSemanticHashes.get(batch) : undefined;
  const record: V2TxRecord = {
    storeId, batchId, batchHash, revision, result, createdAt: new Date().toISOString(),
    ...(extra ? { semanticHash: extra.semanticHash } : {}),
    ...(extra?.snapshotHash ? { snapshotHash: extra.snapshotHash } : {}),
  };
  return tx.put('tx', record);
}

/** archive.migrate 的事务内提交（M2+M3）：单槽单事务，失败则 abort、源档不动。 */
async function commitMigrate(
  tx: V2StoreTx, batch: Batch, batchHash: string, payload: ArchiveMigratePayload, slotRec: V2SlotRecord | undefined,
): Promise<TransactionResult> {
  if (batch.baseRevision !== 0) throw new TxAbort('CONFLICT', `archive.migrate requires baseRevision 0, got ${batch.baseRevision}`);
  const pendingIds = payload.quarantined.map(quarantineRef);
  if (slotRec) {
    if (batch.baseRevision !== (slotRec.revision ?? 0)) {
      throw new TxAbort('CONFLICT', `slot ${batch.slotId} is at revision ${slotRec.revision}, batch baseRevision is ${batch.baseRevision}`);
    }
    if (!slotRec.migration) throw new TxAbort('CONFLICT', `slot ${batch.slotId} is already migrated without a migration record`);
    if (slotRec.migration.sourceFingerprint === payload.sourceFingerprint) {
      // M3 重复迁移：同指纹返回原报告，不重新 mint、不 bump revision（但要给这次 batchId 记一条幂等记录）。
      const result: TransactionResult = {
        status: 'duplicate', batchId: batch.batchId, revision: slotRec.revision ?? 0,
        outcomes: [slotRec.migration.reportId], pendingIds,
      };
      await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, slotRec.revision ?? 0, result, batch);
      await tx.delete('outbox', batch.batchId);
      return result;
    }
    // 指纹变了（用户在旧版里又玩过）：拒绝覆盖式重迁，旧版增量分支未定（策略 §1.4 M3、§6.2 第 4 条）。
    throw new TxAbort('CONFLICT', `slot ${batch.slotId} source changed since migration; re-migration with a new fingerprint is refused`);
  }
  const record: V2SlotRecord = {
    id: batch.slotId,
    name: payload.slotName ?? '存档',
    state: payload.state,
    savedAt: (payload.state.updatedAt as string | null) ?? new Date().toISOString(),
    storeId: STORE_ID,
    branchId: 'main',
    revision: 0,
    canonicalSaveId: payload.canonicalSaveId,
    migrationVersion: 'mig-v1',
    migration: {
      reportId: payload.reportId,
      migrationVersion: 'mig-v1',
      sourceFingerprint: payload.sourceFingerprint,
      mappings: payload.mappings,
      quarantined: payload.quarantined,
      decisions: payload.decisions,
    },
    // W-C2-CLEANUP：顶层种子镜像——只填 state.worldSeed 已有的权威值，
    // 没有权威值时留空，不派生、不现编（与 commitCharacter 同口径）。
    ...(payload.state.worldSeed ? { worldSeed: payload.state.worldSeed } : {}),
  };
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: 0,
    outcomes: [payload.reportId], pendingIds,
  };
  await tx.put('backups', { slotId: batch.slotId, sourceJson: payload.sourceJson, sourceFingerprint: payload.sourceFingerprint, createdAt: new Date().toISOString() });
  await tx.put('slots', record);
  await putMeta(tx);
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, 0, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/** archive.import 的事务内提交：新建已迁移槽（revision 0），槽已存在则冲突。 */
async function commitImport(
  tx: V2StoreTx, batch: Batch, batchHash: string, payload: ArchiveImportPayload, slotRec: V2SlotRecord | undefined, savedAt?: string,
): Promise<TransactionResult> {
  if (batch.baseRevision !== 0) throw new TxAbort('CONFLICT', `archive.import requires baseRevision 0, got ${batch.baseRevision}`);
  if (slotRec) throw new TxAbort('CONFLICT', `slot ${batch.slotId} already exists`);
  const pendingIds = payload.quarantined.map(quarantineRef);
  const record: V2SlotRecord = {
    id: batch.slotId,
    name: payload.slotName,
    state: payload.state,
    savedAt: (payload.state.updatedAt as string | null) ?? savedAt ?? new Date().toISOString(),
    storeId: STORE_ID,
    branchId: 'main',
    revision: 0,
    canonicalSaveId: batch.slotId as StableId,
    migrationVersion: 'mig-v1',
    migration: {
      reportId: payload.reportId,
      migrationVersion: 'mig-v1',
      sourceFingerprint: payload.sourceFingerprint,
      mappings: payload.mappings,
      quarantined: payload.quarantined,
      decisions: payload.decisions,
    },
    // W-C2-CLEANUP：顶层种子镜像——只填 state.worldSeed 已有的权威值，
    // 没有权威值时留空，不派生、不现编（与 commitCharacter 同口径）。
    ...(payload.state.worldSeed ? { worldSeed: payload.state.worldSeed } : {}),
  };
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: 0,
    outcomes: [payload.reportId], pendingIds,
  };
  await tx.put('slots', record);
  await putMeta(tx);
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, 0, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/** pending.open 诊断批的事务内提交（C4，E13）：只记幂等记录，不写槽、
 * 不 bump revision、不改资产、不发布正文。槽须已迁移，baseRevision 须等于当前 revision。 */
async function commitPendingOpen(
  tx: V2StoreTx, batch: Batch, batchHash: string, slotRec: V2SlotRecord | undefined,
): Promise<TransactionResult> {
  if (!slotRec) throw new TxAbort('CONFLICT', `pending.open needs a migrated slot; slot ${batch.slotId} does not exist in v2`);
  if (batch.baseRevision !== (slotRec.revision ?? 0)) {
    throw new TxAbort('CONFLICT', `slot ${batch.slotId} is at revision ${slotRec.revision}, batch baseRevision is ${batch.baseRevision}`);
  }
  const pendingId = (batch.commands[0].payload as Record<string, unknown>).pendingId as string;
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: slotRec.revision ?? 0,
    outcomes: [pendingId], pendingIds: [pendingId],
  };
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, slotRec.revision ?? 0, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/** random.commit 的事务内提交（W-GATE-KINDS，接 C2-W2 的提交缝）：记录式提交，
 * 与 pending.open 同模式——只写一条 tx 幂等记录，不改 state、不 bump revision、
 * 不发布正文。tx 记录就是已提交证明：batchId 是结果的纯函数（同槽同结果必同批 ID，
 * 重提即 duplicate），batchHash 覆盖完整载荷，outcomes 记事件身份；抽取值本身按 C2
 * 的确定性重算复现（同槽同事件同条件必同一 sampledValue）。 */
async function commitRandom(
  tx: V2StoreTx, batch: Batch, batchHash: string, slotRec: V2SlotRecord | undefined,
): Promise<TransactionResult> {
  if (!slotRec) throw new TxAbort('CONFLICT', `random.commit needs a migrated slot; slot ${batch.slotId} does not exist in v2`);
  if (batch.baseRevision !== (slotRec.revision ?? 0)) {
    throw new TxAbort('CONFLICT', `slot ${batch.slotId} is at revision ${slotRec.revision}, batch baseRevision is ${batch.baseRevision}`);
  }
  const p = batch.commands[0].payload as unknown as RandomCommitPayload;
  const outcomeId = `random-commit:${p.eventId}:${p.attemptId}`;
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: slotRec.revision ?? 0,
    outcomes: [outcomeId], pendingIds: [],
  };
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, slotRec.revision ?? 0, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/** character.* 的事务内提交（W-GATE-KINDS，接 C11-wire）：写
 * state.tujian.characters（身份册）并 bump 槽 revision。门只做形状校验与
 * 注册表现状核对：落册须未在册、修订须已在册、死人不得复活、死亡须有死亡事件、
 * 存活须有存活事件；发号、别名确认等领域规则由生产者（characters/* 的纯函数）
 * 在提批前算好，门不重跑、不重发号。写槽记录时顺手把 state.worldSeed 顶层镜像
 * 补上（C2-W2 的遗留字段，本波只填已有值，不派生新种子）。 */
function planCharacter(batch: Batch, slotRec: V2SlotRecord | undefined) {
  if (!slotRec) throw new TxAbort('CONFLICT', `character write needs a migrated slot; slot ${batch.slotId} does not exist in v2`);
  if (batch.baseRevision !== (slotRec.revision ?? 0)) {
    throw new TxAbort('CONFLICT', `slot ${batch.slotId} is at revision ${slotRec.revision}, batch baseRevision is ${batch.baseRevision}`);
  }
  const state = slotRec.state;
  if (!state) throw new TxAbort('CONFLICT', `slot ${batch.slotId} has no state; character write refused`);
  const cmd = batch.commands[0];
  const p = cmd.payload as unknown as CharacterPayload;
  const tujian = state.tujian ?? { ladders: {}, entries: {} };
  const registry = tujian.characters ?? { revision: 0, people: {}, unresolved: [] };
  const people: Record<string, PersonRecord> = { ...registry.people };
  let personId: string;
  if (cmd.kind === 'character.register') {
    const person = (p as CharacterRegisterPayload).person;
    if (people[person.id]) {
      throw new TxAbort('CONFLICT', `person ${person.id} is already registered; register is refused`);
    }
    people[person.id] = person;
    personId = person.id;
  } else if (cmd.kind === 'character.addName') {
    const add = p as CharacterAddNamePayload;
    const person = people[add.personId];
    if (!person) throw new TxAbort('UNRESOLVED_DEPENDENCY', `addName names unknown person ${add.personId}`);
    if (person.names.some(n => n.id === add.name.id)) {
      throw new TxAbort('CONFLICT', `name record ${add.name.id} already exists for ${add.personId}`);
    }
    people[add.personId] = { ...person, names: [...person.names, add.name] };
    personId = add.personId;
  } else {
    const upd = p as CharacterUpdateLifePayload;
    const person = people[upd.personId];
    if (!person) throw new TxAbort('UNRESOLVED_DEPENDENCY', `updateLife names unknown person ${upd.personId}`);
    if (person.life.status === 'dead' && upd.life.status !== 'dead') {
      throw new TxAbort('INVARIANT_VIOLATION', `person ${upd.personId} is confirmed dead; revival is refused (no product rule authorizes it)`);
    }
    if (upd.life.status === 'dead' && !upd.life.deathEventId) {
      throw new TxAbort('INVARIANT_VIOLATION', `updateLife to dead for ${upd.personId} needs a deathEventId`);
    }
    if (upd.life.status === 'alive' && !upd.life.aliveEventId) {
      throw new TxAbort('INVARIANT_VIOLATION', `updateLife to alive for ${upd.personId} needs an aliveEventId`);
    }
    people[upd.personId] = { ...person, life: upd.life };
    personId = upd.personId;
  }
  const newRevision = (slotRec.revision ?? 0) + 1;
  const nextState: GameState = {
    ...state,
    tujian: { ...tujian, characters: { ...registry, revision: registry.revision + 1, people } },
  };
  const record: V2SlotRecord = {
    ...slotRec,
    state: nextState,
    savedAt: new Date().toISOString(),
    revision: newRevision,
    ...(state.worldSeed ? { worldSeed: state.worldSeed } : {}),
  };
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: newRevision,
    outcomes: [`character:${personId}`], pendingIds: [],
  };
  return { record, result };
}

async function commitCharacter(
  tx: V2StoreTx, batch: Batch, batchHash: string, slotRec: V2SlotRecord | undefined,
): Promise<TransactionResult> {
  const {record, result} = planCharacter(batch, slotRec);
  await tx.put('slots', record);
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, result.revision, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/** 结算批现金方向（与 core/ledger.ts 的 cashDelta 同口径的本地版，避免
 * transaction/index.ts 多一层领域导入）：income/debt 入账、expense/repay
 * 出账、credit 不动现金、adjust 按带符号额入账。 */
function settlementCashDelta(kind: string, amount: number): number {
  if (kind === 'expense' || kind === 'repay') return -amount;
  if (kind === 'credit') return 0;
  return amount;
}

/** 结算批的事务内提交（W-GATE-KINDS-2，接 W2b 的 submitSettledTurn）：
 * 在隔离快照（槽 state 的 structuredClone）上按命令顺序逐条应用净效果，
 * 任一命令被拒抛 TxAbort → 整批 abort、零提交、revision 不动；全过则写回
 * 槽记录、revision +1（每批只 +1，不按命令数）、记 tx 幂等记录。
 * 逐 kind 语义（只做净效果，不读模型、不猜意图）：
 * - asset.transfer：流水操作号（entry.id，业务键）已在账上 → CONFLICT；
 *   卖货（goods.qty<0）须行囊能动数够（实有 − 已抵押）→ 否则 INVARIANT_VIOLATION；
 *   入账后任一币种余额为负 → INVARIANT_VIOLATION；否则追加流水行、同步移货
 *   （买进/卖出，数量到零清条目，与 applyReportLines 的 bookTrade 同口径）。
 * - asset.pledge：同抵押 id 或同物品+对方仍有未赎抵押 → CONFLICT；能动数
 *   不够 → INVARIANT_VIOLATION；否则追加抵押登记（只动登记，不动钱）。
 * - asset.redeem：无此抵押 → UNRESOLVED_DEPENDENCY；物品/对方对不上或赎超
 *   已押 → INVARIANT_VIOLATION；赎回 id 已用过 → CONFLICT；否则 releasedQty
 *   累加、记 redeemId。
 * - contract.create：卷宗行已在大事记 → CONFLICT；否则追加行、附带的决定
 *   （同 type+文本去重）与未了结事项（同 id 同文本跳过、异文本 CONFLICT）一并落盘。
 * - entity.create：图鉴里同名条目已在 → CONFLICT；否则落条（登记本身是
 *   character.* 批的，不在这里发号）。
 * - entity.update：只接主角（entityId 'protagonist'，即 state.stats），别的
 *   实体 → UNRESOLVED_DEPENDENCY；任一 expectedPrior 与现态不符 → CONFLICT；
 *   否则按 delta 应用，钳制在 0–100（与结算预览同口径），禁整状态替换。
 * - branch.anchor：已有检查点 → CONFLICT；否则落检查点快照（checkpointTurn/
 *   boundary/iteration/memory 照命令写）。
 * - branch.transition：无可用检查点 → UNRESOLVED_DEPENDENCY；任一 reset
 *   字段的 expectedPrior 与现态不符 → CONFLICT；否则按字段逐项应用 next
 *   （next 为 undefined 即删字段），时间线按检查点 + memory 续接（与
 *   commitTimeline 同口径；世界事件本身不进批，走 C10 历史 flush）。
 * - narrative.publish：记录式提交——发布一致性已由 C4 #11 在门内检查
 *   （claimsSettled/facts），这里只记 outcomes；正文行由引擎在 committed
 *   后入列，门里不另写 messages，避免双写。
 * C4 的 12 条不变量在分发前已跑过（execute 内，隔离快照上）；本函数只做
 * 各 kind 的状态相关核对，不重跑不变量。 */
function planSettlement(batch: Batch, slotRec: V2SlotRecord | undefined) {
  if (!slotRec) throw new TxAbort('CONFLICT', `settlement batch needs a migrated slot; slot ${batch.slotId} does not exist in v2`);
  if (batch.baseRevision !== (slotRec.revision ?? 0)) {
    throw new TxAbort('CONFLICT', `slot ${batch.slotId} is at revision ${slotRec.revision}, batch baseRevision is ${batch.baseRevision}`);
  }
  const state = slotRec.state;
  if (!state) throw new TxAbort('CONFLICT', `slot ${batch.slotId} has no state; settlement batch refused`);
  const next: GameState = safeClone(state);
  const outcomes: string[] = [];
  const pledgedQty = (item: string): number =>
    (next.pledges ?? []).reduce((a, p) => a + (p.item === item ? Math.max(0, p.qty - (p.releasedQty ?? 0)) : 0), 0);
  const dashQty = (item: string): number =>
    (next.dash?.items ?? []).reduce((a, i) => a + (i.name === item ? (i.qty ?? 0) : 0), 0);
  const dashFreeQty = (item: string): number => Math.max(0, dashQty(item) - pledgedQty(item));
  const cashBalance = (currency: string): number =>
    (next.ledger?.entries ?? []).reduce((a, e) => a + (e.currency === currency ? settlementCashDelta(e.kind, e.amount) : 0), 0);
  for (const cmd of batch.commands) {
    const p = cmd.payload as Record<string, unknown>;
    switch (cmd.kind) {
      case 'asset.transfer': {
        const entry = p.entry as Record<string, unknown>;
        const entries = (next.ledger ??= { entries: [] }).entries;
        if (entries.some(e => e.id === entry.id)) {
          throw new TxAbort('CONFLICT', `ledger entry ${String(entry.id)} is already committed; same business key in a new batch is refused`);
        }
        const goods = p.goods as { item: string; qty: number } | undefined;
        if (goods && goods.qty < 0 && dashFreeQty(goods.item) < -goods.qty) {
          throw new TxAbort('INVARIANT_VIOLATION', `cannot sell ${-goods.qty} x '${goods.item}': only ${dashFreeQty(goods.item)} free (pledged ${pledgedQty(goods.item)})`);
        }
        const after = cashBalance(entry.currency as string) + settlementCashDelta(entry.kind as string, entry.amount as number);
        if (after < 0) {
          throw new TxAbort('INVARIANT_VIOLATION', `ledger entry ${String(entry.id)} would take ${String(entry.currency)} balance to ${after}`);
        }
        const led0 = next.ledger ??= { entries: [] };
        led0.checkedFromTurn = Math.min(led0.checkedFromTurn ?? (entry.turn as number), entry.turn as number);
        entries.push({
          id: entry.id as string, kind: entry.kind as LedgerEntry['kind'], amount: entry.amount as number,
          currency: entry.currency as string, desc: entry.desc as string, turn: entry.turn as number,
          at: entry.at as number, raw: entry.raw as string,
        });
        if (goods) {
          const items = next.dash.items;
          const ex = items.find(i => i.name === goods.item);
          if (ex) ex.qty = (ex.qty ?? 0) + goods.qty;
          else items.push({ name: goods.item, qty: goods.qty, desc: entry.desc as string });
          // 单价字段化与结算预览同口径：最近成交单价 = amount÷|qty|（宿主派生，
          // 不信任 payload 新字段）；卖出剩货同样带最近成交价。
          const unitPrice = (entry.amount as number) / Math.abs(goods.qty);
          if (Number.isFinite(unitPrice) && unitPrice >= 0) {
            for (const it of items) {
              if (it.name !== goods.item) continue;
              it.price = unitPrice;
              it.priceCurrency = entry.currency as string;
            }
          }
          next.dash.items = items.filter(i => (i.qty ?? 0) > 0);
        }
        outcomes.push(`asset.transfer:${String(entry.id)}`);
        break;
      }
      case 'asset.pledge': {
        const pl = p.pledge as Record<string, unknown>;
        const pledges = (next.pledges ??= []);
        if (pledges.some(x => x.id === pl.id)) {
          throw new TxAbort('CONFLICT', `pledge ${String(pl.id)} is already committed`);
        }
        if (pledges.some(x => x.item === pl.item && x.party === pl.party && x.qty - (x.releasedQty ?? 0) > 0)) {
          throw new TxAbort('CONFLICT', `'${String(pl.item)}' is already pledged to '${String(pl.party)}'`);
        }
        if (dashFreeQty(pl.item as string) < (pl.qty as number)) {
          throw new TxAbort('INVARIANT_VIOLATION', `cannot pledge ${String(pl.qty)} x '${String(pl.item)}': only ${dashFreeQty(pl.item as string)} free`);
        }
        pledges.push({
          id: pl.id as string, item: pl.item as string, qty: pl.qty as number, party: pl.party as string,
          amount: pl.amount as number, currency: pl.currency as string, turn: pl.turn as number,
          releasedQty: (pl.releasedQty as number) ?? 0, redeemIds: [...(pl.redeemIds as string[] ?? [])],
        });
        outcomes.push(`asset.pledge:${String(pl.id)}`);
        break;
      }
      case 'asset.redeem': {
        const pledges = next.pledges ?? [];
        const pl = pledges.find(x => x.id === p.pledgeId);
        if (!pl) throw new TxAbort('UNRESOLVED_DEPENDENCY', `redeem names unknown pledge ${String(p.pledgeId)}`);
        if (pl.item !== p.item || pl.party !== p.party) {
          throw new TxAbort('INVARIANT_VIOLATION', `redeem ${String(p.redeemId)} does not match pledge ${String(p.pledgeId)} (${pl.item}/${pl.party})`);
        }
        if ((pl.redeemIds ?? []).includes(p.redeemId as string)) {
          throw new TxAbort('CONFLICT', `redeem ${String(p.redeemId)} is already committed`);
        }
        const active = pl.qty - (pl.releasedQty ?? 0);
        if ((p.qty as number) > active) {
          throw new TxAbort('INVARIANT_VIOLATION', `redeem ${String(p.qty)} x '${String(p.item)}' but only ${active} still pledged`);
        }
        pl.releasedQty = (pl.releasedQty ?? 0) + (p.qty as number);
        pl.redeemIds = [...(pl.redeemIds ?? []), p.redeemId as string];
        outcomes.push(`asset.redeem:${String(p.redeemId)}`);
        break;
      }
      case 'contract.create': {
        const row = p.row as string;
        const rows = (next.chronicle['大事记'] ?? '').split('\n').filter(Boolean);
        if (rows.includes(row)) throw new TxAbort('CONFLICT', `chronicle row is already committed: ${row}`);
        rows.push(row);
        next.chronicle['大事记'] = rows.join('\n');
        if (p.decision !== undefined) {
          const d = p.decision as { type: string; text: string; at: number };
          if (!next.decisions.some(x => x.type === d.type && x.text === d.text)) {
            next.decisions.push({ type: d.type, text: d.text, at: d.at });
          }
        }
        if (p.openItem !== undefined) {
          const o = p.openItem as unknown as OpenItem;
          const items = (next.openItems ??= []);
          const ex = items.find(x => x.id === o.id);
          if (ex) {
            if (ex.text !== o.text) throw new TxAbort('CONFLICT', `open item ${o.id} already exists with different text`);
          } else items.push(o);
          // 候选侧计数器增量不随命令走：落槽后推进单调计数器，
          // 终态裁剪删掉最大号也不复用。
          next.openItemsNextId = Math.max(
            Number.isSafeInteger(next.openItemsNextId) ? next.openItemsNextId as number : 1,
            o.id + 1);
        }
        outcomes.push(`contract.create:${row}`);
        break;
      }
      case 'entity.create': {
        const entry = p.entry as unknown as TujianEntry;
        // 槽里还没有图鉴册时先建册（与候选侧 ensureTujian 同口径），不因缺册整批失败。
        const reg = ensureTujian(next);
        if (Object.hasOwn(reg.entries, entry.name)) {
          throw new TxAbort('CONFLICT', `tujian entry '${entry.name}' is already registered`);
        }
        reg.entries[entry.name] = { ...entry };
        outcomes.push(`entity.create:${entry.name}`);
        break;
      }
      case 'entity.update': {
        if (p.entityId !== 'protagonist') {
          throw new TxAbort('UNRESOLVED_DEPENDENCY', `entity.update names unknown entity '${String(p.entityId)}'; only the protagonist stats entity is wired`);
        }
        const expectedPrior = p.expectedPrior as Record<string, number>;
        const delta = p.delta as Record<string, number>;
        for (const [k, v] of Object.entries(expectedPrior)) {
          if (next.stats[k] !== v) {
            throw new TxAbort('CONFLICT', `stat '${k}' expected ${v} but is ${next.stats[k]}`);
          }
        }
        for (const [k, d] of Object.entries(delta)) {
          next.stats[k] = Math.max(0, Math.min(100, (next.stats[k] ?? 0) + d));
        }
        outcomes.push(`entity.update:${String(p.entityId)}`);
        break;
      }
      case 'branch.anchor': {
        if (next.timeline && next.timeline.checkpointTurn >= 0) {
          throw new TxAbort('CONFLICT', 'timeline already has a checkpoint');
        }
        next.timeline = {
          checkpoint: safeClone(p.checkpoint) as NonNullable<GameState['timeline']>['checkpoint'],
          checkpointTurn: p.checkpointTurn as number, boundary: p.boundary as number,
          iteration: p.iteration as number, memory: [...(p.memory as string[])],
          ...(validTrimmedMemory(p.trimmedMemory) ? { trimmedMemory: validTrimmedMemory(p.trimmedMemory) } : {}),
        };
        outcomes.push(`branch.anchor:T${String(p.checkpointTurn)}`);
        break;
      }
      case 'branch.transition': {
        const prev = next.timeline;
        if (!prev || prev.checkpointTurn < 0) {
          throw new TxAbort('UNRESOLVED_DEPENDENCY', 'branch.transition needs a usable checkpoint');
        }
        const reset = p.reset as Record<string, { expectedPrior: unknown; next: unknown }>;
        for (const [field, v] of Object.entries(reset)) {
          if (JSON.stringify((next as unknown as Record<string, unknown>)[field]) !== JSON.stringify(v.expectedPrior)) {
            throw new TxAbort('CONFLICT', `branch.transition reset.${field} expectedPrior does not match the committed state`);
          }
        }
        for (const [field, v] of Object.entries(reset)) {
          if (v.next === undefined) delete (next as unknown as Record<string, unknown>)[field];
          else (next as unknown as Record<string, unknown>)[field] = safeClone(v.next);
        }
        next.timeline = {
          checkpoint: prev.checkpoint, checkpointTurn: p.checkpointTurn as number,
          boundary: p.boundary as number, iteration: p.iteration as number,
          ...mergeTimelineMemory(prev.memory, (p.memory as string[]) ?? [], prev.trimmedMemory),
        };
        outcomes.push(`branch.transition:${String(p.move)}:T${String(p.boundary)}`);
        break;
      }
      case 'time.advance': {
        const curDay = next.gameTime?.day ?? null;
        const curAnchor = next.gameTime?.anchor ?? null;
        if (curDay !== (p.expectedDay as number | null) || curAnchor !== (p.expectedAnchor as string | null))
          throw new TxAbort('CONFLICT', `time.advance expected day ${String(p.expectedDay)}/anchor ${String(p.expectedAnchor)} but slot is ${String(curDay)}/${String(curAnchor)}`);
        next.gameTime = {
          ...(p.nextDay !== null ? { day: p.nextDay as number } : {}),
          ...(p.anchor !== null ? { anchor: p.anchor as string } : {}),
        };
        if (!Object.keys(next.gameTime).length) delete next.gameTime;
        outcomes.push(`time.advance:${String(p.days)}`);
        break;
      }
      case 'cultivation.update': {
        if (JSON.stringify(next.cultivation ?? null) !== JSON.stringify(p.expectedPrior ?? null))
          throw new TxAbort('CONFLICT', 'cultivation.update expectedPrior does not match the committed cultivation');
        if (p.next === null) delete next.cultivation;
        else next.cultivation = safeClone(p.next) as GameState['cultivation'];
        if (Array.isArray(p.events) && p.events.length) {
          const log = next.eventLog ??= { events: [] };
          for (const e of p.events as Array<Record<string, unknown>>)
            if (e && typeof e.id === 'string' && !log.events.some(x => x.id === e.id)) log.events.push(safeClone(e) as never);
        }
        outcomes.push('cultivation.update');
        break;
      }
      case 'chronicle.replace': {
        const book = p.book as string;
        const cur = Object.hasOwn(next.chronicle, book) ? next.chronicle[book] : null;
        if (cur !== (p.expectedPrior as string | null))
          throw new TxAbort('CONFLICT', `chronicle.replace ${book} expectedPrior does not match the committed book`);
        next.chronicle[book] = p.next as string;
        next.chronicleTurns = p.chronicleTurns as number;
        if (typeof p.caseFactsOmittedChars === 'number') next.caseFactsOmittedChars = p.caseFactsOmittedChars;
        outcomes.push(`chronicle.replace:${book}`);
        break;
      }
      case 'character.update': {
        const k = p.key as string;
        const present = Object.hasOwn(next.character ?? {}, k);
        if (present !== p.expectedPresent || JSON.stringify(next.character?.[k] ?? null) !== JSON.stringify(p.expectedPrior ?? null))
          throw new TxAbort('CONFLICT', `character.update ${k} expectedPrior does not match the committed character`);
        if (!next.character || typeof next.character !== 'object') next.character = {};
        if (p.next === null) delete next.character[k];
        else next.character[k] = safeClone(p.next);
        outcomes.push(`character.update:${k}`);
        break;
      }
      case 'pending.open': {
        const led = next.ledger ??= { entries: [] };
        led.pending ??= [];
        const id = p.pendingId as string;
        const ex = led.pending.find(e => e.id === id);
        if (ex) {
          if (ex.raw !== p.raw || ex.reason !== p.reason)
            throw new TxAbort('CONFLICT', `pending ${id} already open with different content`);
        } else led.pending.push({ id, raw: p.raw as string, reason: p.reason as string });
        led.checkedFromTurn = Math.min(led.checkedFromTurn ?? (p.turn as number), p.turn as number);
        outcomes.push(`pending.open:${id}`);
        break;
      }
      case 'narrative.publish': {
        // 记录式提交：发布一致性已由 C4 #11 在门内检查（claimsSettled/facts）；
        // 正文行由引擎在 committed 后入列，门里不另写 messages，避免双写。
        outcomes.push(`narrative.publish:T${String(p.turn)}`);
        break;
      }
      default:
        throw new TxAbort('UNSUPPORTED_LEGACY', `settlement batch carries unsupported kind '${cmd.kind}'`);
    }
  }
  const newRevision = (slotRec.revision ?? 0) + 1;
  const record: V2SlotRecord = {
    ...slotRec,
    state: next,
    savedAt: new Date().toISOString(),
    revision: newRevision,
    ...(state.worldSeed ? { worldSeed: state.worldSeed } : {}),
  };
  return { record, newRevision, outcomes };
}

/**
 * publish 唯一守卫：同一槽+分支+turn 只许发布一次。守卫记录与结算批
 * 同一 IDB 事务写入 meta（key=publish:<slot>:<branch>:<turn>），提交成功
 * 才存在、abort 一并回滚；同批重放先命中 tx 幂等记录返回 duplicate，
 * 走不到这里。改内容换批号二次 publish（同 turn）在此拒绝，整批零提交，
 * 不重复结算。重新生成走 fork 新槽（新 slotId），不受原槽守卫影响；
 * 守卫上线前的旧 turn 无记录，下一次发布起记。
 */
export function publicationGuardId(slotId: string, branchId: string, turn: number): string {
  return `publish:${slotId}:${branchId}:${turn}`;
}

/** 纯正文轮认领发布守卫（无状态命令不走结算批时用）：同槽同 turn 已被
 * 别的批发布过返回 false；同批重试幂等 true。未迁移/无 IDB 时不拦
 * （守卫随迁移后第一批结算起记，与旧 turn 口径一致）。 */
export async function claimPublication(slotId: string, branchId: string, turn: number, batchId: string): Promise<boolean> {
  if (!v2Available()) return true;
  const guardId = publicationGuardId(slotId, branchId, turn);
  let claimed = false;
  await runV2Transaction(['meta', 'slots'], 'readwrite', async tx => {
    if (await tx.get('slots', slotId) === undefined) { claimed = true; return; }
    const existing = await tx.get('meta', guardId) as { batchId?: unknown } | undefined;
    if (existing) { claimed = existing.batchId === batchId; return; }
    await tx.put('meta', {
      key: guardId, publicationId: guardId, slotId, branchId, turn, batchId,
      publishedAt: new Date().toISOString(),
    });
    claimed = true;
  });
  return claimed;
}

async function commitSettlement(
  tx: V2StoreTx, batch: Batch, batchHash: string, slotRec: V2SlotRecord | undefined,
): Promise<TransactionResult> {
  const publishCmd = batch.commands.find(c => c.kind === 'narrative.publish');
  const publishTurn = publishCmd ? (publishCmd.payload as { turn?: unknown }).turn : undefined;
  const guardId = typeof publishTurn === 'number' && Number.isSafeInteger(publishTurn) && publishTurn >= 0
    ? publicationGuardId(batch.slotId, batch.branchId, publishTurn) : null;
  if (guardId) {
    const existing = await tx.get('meta', guardId) as { batchId?: unknown; revision?: unknown } | undefined;
    if (existing && !(existing.batchId === batch.batchId && existing.revision === undefined)) {
      // 同批带 revision 走到这里说明 tx 回执缺失而守卫存在（不一致状态），不重跑状态命令；
      // 同批无 revision 是纯正文认领，结算批接续提交并补 revision。
      throw new TxAbort(existing.batchId === batch.batchId ? 'IDEMPOTENCY_CONFLICT' : 'CONFLICT',
        `turn ${String(publishTurn)} was already published by batch ${String(existing.batchId)}; a second publication for the same turn is refused`);
    }
  }
  const { record, newRevision, outcomes } = planSettlement(batch, slotRec);
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: newRevision,
    outcomes, pendingIds: [],
    ...(guardId ? { publicationId: guardId } : {}),
  };
  await tx.put('slots', record);
  if (guardId) {
    await tx.put('meta', {
      key: guardId, publicationId: guardId, slotId: batch.slotId, branchId: batch.branchId,
      turn: publishTurn, batchId: batch.batchId, revision: newRevision,
      publishedAt: new Date().toISOString(),
    });
  }
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, newRevision, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/** history.* 的事务内提交（W-HIST-FLUSH，接 C10-wire + W-GATE-KINDS）：
 * 复用 archive.ts 的热投影规划（appendToHot：上限溢出先归档再裁剪、同版本
 * 同内容幂等、同版本异内容拒绝、修订须有前版本），落盘走 saveIdb 的事务内
 * 写口（commitHistoryWriteSetInTx），与槽 tx 记录同一事务提交、同一事务回滚。
 * - 不要求槽已在 v2 里：历史作用域是槽 + 分支，未迁移槽（只活在槽 JSON 里）
 *   的历史照常落盘；baseRevision 对的是已提交历史热区 revision，不是槽 revision。
 * - 跨批修订链对照事务内重读的已提交历史核验：前版本不在热区/归档里即
 *   UNRESOLVED_DEPENDENCY；同版本异内容即 CONFLICT；已提交内容原样重提即幂等。
 * - 作废是跨批终态：revises 指向前一批已提交的 void 版本时拒绝；同一修订操作
 *   里的 void + corrected 配对（void 版与 corrected 版同批）不在此限——判定只看
 *   本批开始前已提交的状态，不看本批内刚规划的版本。
 * - 时钟与待核对跨度随同一事务回写：不带 historyClock/historyPendingSpans 时
 *   保留已提交值；[时] 跨度只记待核对，处理器不推进时钟（E13 来源未定）。
 * - 检查点批（historyCheckpoint，零命令）：只持久化时钟与待核对跨度，revision 不动。 */
async function commitHistory(
  tx: V2StoreTx, batch: Batch, batchHash: string, preserveHistory = false,
): Promise<TransactionResult> {
  const scope: HistoryScope = { storeId: batch.storeId, slotId: batch.slotId, branchId: batch.branchId };
  const hotRec = (await tx.get(HISTORY_HOT_STORE, historyHotKey(scope))) as StoredHistoryState | undefined;
  const hotRevision = hotRec?.revision ?? 0;
  if (preserveHistory && hotRec && (hotRec.storeId !== scope.storeId || hotRec.slotId !== scope.slotId || hotRec.branchId !== scope.branchId
    || hotRec.hot.storeId !== scope.storeId || hotRec.hot.slotId !== scope.slotId || hotRec.hot.branchId !== scope.branchId
    || hotRec.hot.revision !== hotRevision || (hotRec.clock && hotRec.clock.branchId !== scope.branchId))) {
    throw new TxAbort('INVARIANT_VIOLATION', 'committed history scope or revision mismatch');
  }
  if (batch.baseRevision !== hotRevision) {
    throw new TxAbort('CONFLICT', `history branch ${batch.branchId} is at hot revision ${hotRevision}, batch baseRevision is ${batch.baseRevision}`);
  }
  // A turn never advances a verified clock. Preserve any newer checkpoint and
  // previously unresolved spans, even when the hot event revision did not change.
  const clock = preserveHistory && hotRec?.clock ? hotRec.clock : batch.historyClock !== undefined ? batch.historyClock : (hotRec?.clock ?? null);
  const spanKey = (span: PendingSpanVerdict) => JSON.stringify([span.turn, span.at, span.raw, span.days]);
  const spans = preserveHistory
    ? [...new Map([...(hotRec?.pendingSpans ?? []), ...(batch.historyPendingSpans ?? [])].map(span => [spanKey(span), span] as const)).values()]
    : batch.historyPendingSpans ?? hotRec?.pendingSpans ?? [];
  // Never repair a missing archive by silently lowering its durable count.
  // Checkpoints can also rewrite the count, so apply the same guard to them.
  if (preserveHistory && await archiveCountInTx(tx, scope) !== (hotRec ? hotRec.archivedCount : 0)) {
    throw new TxAbort('INVARIANT_VIOLATION', 'committed history archive count mismatch; recovery required');
  }
  if (batch.historyCheckpoint === true) {
    const hot = hotRec?.hot ?? emptyHotProjection(scope);
    await commitHistoryWriteSetInTx(tx, scope, { archived: [], hot, revision: hotRevision }, clock, spans);
    const result: TransactionResult = {
      status: 'committed', batchId: batch.batchId, revision: hotRevision,
      outcomes: [`history:checkpoint:${batch.slotId}:${batch.branchId}`], pendingIds: [],
    };
    await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, hotRevision, result, batch);
    await tx.delete('outbox', batch.batchId);
    return result;
  }
  // Gate lookup set is exact: appendToHot probes only eventKey and revises;
  // plan/restore still load the full scope, including legacy revision chains.
  const keys = new Set<string>();
  for (const cmd of batch.commands) {
    const event = cmd.payload as NarrativeEvent;
    keys.add(versionKey(event.eventId, event.revision));
    if (typeof event.revises === 'string') keys.add(event.revises);
  }
  const records: Record<string, ArchivedEvent> = {};
  if (!preserveHistory || hotRec?.archivedCount) {
    for (const rec of await archiveRowsInTx(tx, scope, keys)) records[rec.key] = rec;
  }
  let currentHot = hotRec?.hot ?? emptyHotProjection(scope);
  const currentArchive: ArchiveIndex = { ...scope, revision: hotRevision, records };
  // 本批开始前已提交的版本（跨批终态判定只看它，不看本批内刚规划的版本）。
  const preBatch = new Map<string, NarrativeEvent>();
  for (const event of currentHot.events) preBatch.set(versionKey(event.eventId, event.revision), event);
  for (const record of Object.values(records)) preBatch.set(record.key, record.event);
  // Keep the uncommitted projection private to this transaction. No reader
  // can observe an intermediate hot window. Idempotent no-ops stage nothing.
  let dirty = false;
  const port: HistoryTransactionPort = {
    async commit(writeSet: HistoryWriteSet) {
      if (writeSet.archived.length) await stageArchiveInTx(tx, scope, writeSet.archived, batch.historyLegacyIds);
      dirty = true;
      return { ok: true, receipt: { revision: writeSet.revision, hotCount: writeSet.hot.events.length, archivedCount: writeSet.archived.length } };
    },
  };
  const outcomes: string[] = [];
  for (const cmd of batch.commands) {
    const event = cmd.payload as unknown as NarrativeEvent;
    if (typeof event.revises === 'string') {
      const prev = preBatch.get(event.revises);
      if (prev && prev.status === 'void') {
        throw new TxAbort('INVARIANT_VIOLATION', `event ${versionKey(event.eventId, event.revision)} revises committed void version ${event.revises}; void is terminal across batches`);
      }
    }
    const step = await appendToHot(currentHot, event, port, { archive: currentArchive });
    if (!step.ok) {
      if (step.reason.includes('different content')) {
        throw new TxAbort('CONFLICT', step.reason);
      }
      if (step.reason.includes('no preceding version')) {
        throw new TxAbort('UNRESOLVED_DEPENDENCY', step.reason);
      }
      if (step.reason.includes('sequence')) {
        throw new TxAbort('CONFLICT', step.reason);
      }
      throw new TxAbort('INVARIANT_VIOLATION', step.reason);
    }
    currentHot = step.hot;
    for (const record of step.archived) records[record.key] = record;
    outcomes.push(versionKey(event.eventId, event.revision));
  }
  if (dirty) {
    try {
      await commitHistoryWriteSetInTx(tx, scope, { archived: [], hot: currentHot, revision: currentHot.revision }, clock, spans);
    } catch (e) {
      throw new TxAbort('INVARIANT_VIOLATION', 'transaction port failed: ' + (e instanceof Error ? e.message : String(e)));
    }
  }
  const result: TransactionResult = {
    status: 'committed', batchId: batch.batchId, revision: currentHot.revision,
    outcomes, pendingIds: [],
  };
  await putTxRecord(tx, batch.storeId, batch.batchId, batchHash, currentHot.revision, result, batch);
  await tx.delete('outbox', batch.batchId);
  return result;
}

/**
 * 唯一事务入口（C1-W1 的归档批 + C4 的 pending.open 诊断批 +
 * W-GATE-KINDS 的 random.commit、character.*、history.* +
 * W-GATE-KINDS-2 的结算批（branch.*、asset.*、contract.*、entity.*、narrative.publish）；
 * 别的 kind 一律拒绝）。
 * 门内顺序：信封校验 → 依赖拓扑 → 族白名单 → 主体绑定（random-core 只许 random.commit；
 * 结算批只许 host）→ storeId → 各族载荷形状校验（history 指纹重算在开事务前）→ 事务内幂等 →
 * 12 条不变量（隔离快照，任一失败拒绝整批）→ 按族分发提交（history.* 经
 * HistoryTransactionPort 的事务内写口提交；结算批经 commitSettlement 同一事务提交）。返回 TransactionResult：
 * committed = 同事务提交成功；duplicate = 重复批/重复迁移返回原结果；
 * rejected = 校验、幂等冲突、版本冲突、存储不可用等。
 * NO_HANDLER（types.ts 的独立拒绝码）保留给“已注册 kind 但无处理器”的
 * 未来缺口；history.* 已接通处理器，不再经此码拒绝。
 */
/** Host-only attachment; never part of the model/tool command envelope.
 * Transitional: kv/saves is still the read authority, but history and the
 * snapshot now share the existing transaction gate and commit boundary.
 */
export interface TurnSnapshotAttachment { readonly expected: string | null; readonly json: string }
export type GateResult = TransactionResult & { historyReceipt?: HistoryCommitReceipt };
export async function execute(batch: Batch): Promise<TransactionResult> {
  return executeInternal(batch);
}
// The host only mutates an isolated candidate until its snapshot commits.
// Hold commands, never a second save or a durable replay instruction.
const stagedTurns = new WeakMap<GameState, Batch>();
const registrations = new WeakMap<GameState, Batch[]>();
type StagedPublication = { slotId: string; branchId: string;
  turn: number; batchId: string; baseRevision: number; text: string };
const stagedPublications = new WeakMap<GameState, StagedPublication>();
export const hasStagedTurn = (state: GameState) => stagedTurns.has(state)
  || registrations.has(state) || stagedPublications.has(state);
export function discardStagedTurn(state: GameState) {
  registrations.delete(state);
  stagedTurns.delete(state);
  stagedPublications.delete(state);
}

/** 纯正文轮发布守卫暂存：只预检不写 meta，守卫随候选快照
 * 同一 IDB 事务落盘。保存失败/候选被拒时守卫不存在，改内容
 * 重试不被旧认领卡死。 */
export async function preparePublication(
  state: GameState, slotId: string, branchId: string,
  turn: number, batchId: string, text: string,
): Promise<boolean> {
  if (stagedPublications.has(state)) throw new Error('本轮已有候选发布。');
  if (!v2Available()) return true;
  const guardId = publicationGuardId(slotId, branchId, turn);
  let staged: StagedPublication | null = null;
  let allowed = false;
  await runV2Transaction(['meta', 'slots'], 'readonly', async tx => {
    const slot = await tx.get('slots', slotId) as V2SlotRecord | undefined;
    if (!slot) { allowed = true; return; }
    const existing = await tx.get('meta', guardId) as { batchId?: unknown } | undefined;
    if (existing && existing.batchId !== batchId) return;
    staged = { slotId, branchId, turn, batchId,
      baseRevision: slot.revision ?? 0, text };
    allowed = true;
  });
  if (allowed && staged) stagedPublications.set(state, staged);
  return allowed;
}
type Prepared = { status: 'prepared' };
export async function prepareTurnSettlement(state: GameState, input: Batch) {
  if (stagedTurns.has(state)) throw new Error('本轮已有候选结算。');
  const batch = safeClone(input);
  const result = await executeInternal(batch, undefined, { preview: true });
  if (result.status === 'prepared') stagedTurns.set(state, batch);
  else if (result.status !== 'rejected') throw new Error('候选结算未完成预审。');
  return result;
}

// Registration is a distinct, host-only command even on turns with no
// settlement. Preflight neither writes to the registry nor issues a receipt.
export async function submitTurnRegistration(state: GameState, command: Batch) {
  const batch = safeClone(command);
  const result = await executeInternal(batch, undefined, { preview: 'register' });
  if (result.status !== 'prepared') return result;
  const list = registrations.get(state) ?? [];
  const owner = stagedTurns.get(state) ?? list[0];
  if (owner && (owner.slotId !== batch.slotId || owner.branchId !== batch.branchId ||
      owner.baseRevision !== batch.baseRevision)) return reject('CONFLICT', 'registration turn changed');
  const person = (batch.commands[0].payload as CharacterRegisterPayload).person;
  if (list.some(b => b.batchId === batch.batchId ||
      (b.commands[0].payload as CharacterRegisterPayload).person.id === person.id))
    return reject('CONFLICT', 'registration already staged');
  list.push(batch);
  registrations.set(state, list);
  return result;
}

// All preflights observed the same original head. Only account for revision
// bumps from our own registrations after checking that head inside the CAS.
// Legacy streaming writes (including notes and stat changes) are published in
// kv/saves, not always as standalone V2 commands. Use the same committed world
// for BOTH preview and final reset. Keep the branch, revision, receipt and CAS
// guards; never replace the expected prior with a value from the new story.
async function branchBase(tx: V2StoreTx, batch: Batch, slot: V2SlotRecord | undefined) {
  if (!slot?.state || (slot.state.mechanism && slot.state.mechanism !== 'time-loop') ||
      !batch.commands.some(c => c.kind === 'branch.transition' && isRecord(c.payload) && c.payload.move === 'restart')) return slot;
  const header = await readActiveHeaderInTx(tx, batch.slotId);
  if (!header || !isRecord(header.state)) throw new TxAbort('CONFLICT', 'branch.transition active snapshot missing');
  const world = header.state;
  if (world.mechanism !== 'time-loop' && !slot.state.mechanism) return slot;
  const prior = slot.state.timeline;
  if (world.mechanism !== 'time-loop' || (header.branchId ?? 'main') !== batch.branchId || !prior || !isRecord(world.timeline)
      || world.timeline.iteration !== prior.iteration || world.timeline.boundary !== prior.boundary
      || world.timeline.checkpointTurn !== prior.checkpointTurn
      || JSON.stringify(world.timeline.checkpoint) !== JSON.stringify(prior.checkpoint)
      || (slot.state.worldSeed && slot.state.worldSeed !== world.worldSeed)) {
    throw new TxAbort('CONFLICT', 'branch.transition checkpoint changed');
  }
  const state = { ...slot.state };
  for (const key of SETTLEMENT_RESET_FIELDS) {
    const data = state as unknown as Record<string, unknown>;
    if (Object.hasOwn(world,key)) data[key] = world[key];
    else delete data[key];
  }
  return { ...slot, state };
}

async function attachSettlement(tx: V2StoreTx, slotId: string, state?: GameState) {
  if (!state || !hasStagedTurn(state)) return;
  const settlement = stagedTurns.get(state);
  let slot = await tx.get('slots', slotId) as V2SlotRecord | undefined;
  if (!slot) throw new TxAbort('CONFLICT', 'turn slot is no longer present');
  const base = slot.revision;
  async function checked(draft: Batch, head: V2SlotRecord) {
    if (draft.slotId !== slotId || draft.baseRevision !== base || draft.branchId !== (head.branchId ?? 'main'))
      throw new TxAbort('CONFLICT', 'staged turn head changed');
    if (await tx.get('tx', draft.batchId)) throw new TxAbort('IDEMPOTENCY_CONFLICT', 'turn command already committed');
    const batch: Batch = { ...draft, baseRevision: head.revision ?? 0 };
    batchSemanticHashes.set(batch, { semanticHash: semanticBatchHash(batch) });
    const invariant = checkSlotInvariants(head, batch, await loadReceipts(tx, batch));
    if (!invariant.ok) throw new TxAbort(invariant.code, invariant.details);
    return batch;
  }
  for (const draft of registrations.get(state) ?? []) {
    const person = (draft.commands[0].payload as CharacterRegisterPayload).person;
    if (canonicalStringify(state.tujian?.characters?.people[person.id]) !== canonicalStringify(person))
      throw new TxAbort('CONFLICT', 'registration and turn snapshot disagree');
    const batch = await checked(draft, slot);
    const { record, result }: ReturnType<typeof planCharacter> = planCharacter(batch, slot);
    await putTxRecord(tx, batch.storeId, batch.batchId, hashBatch(batch), result.revision, result, batch);
    await consumeReceipts(tx, batch, await loadReceipts(tx, batch));
    await tx.delete('outbox', batch.batchId);
    slot = record;
  }
  // Keep each original receipt and revision but persist the full slot once.
  if (!settlement) {
    const pub = stagedPublications.get(state);
    if (pub) {
      if (pub.slotId !== slotId)
        throw new TxAbort('CONFLICT', 'staged publication slot changed');
      const regCount = registrations.get(state)?.length ?? 0;
      if ((slot.revision ?? 0) !== pub.baseRevision + regCount)
        throw new TxAbort('CONFLICT', 'staged publication head changed');
      const msg = state.messages[pub.turn];
      if (state.messages.length !== pub.turn + 1
        || msg?.role !== 'assistant' || msg.content !== pub.text)
        throw new TxAbort('CONFLICT', 'publication and snapshot disagree');
      const guardId = publicationGuardId(pub.slotId, pub.branchId, pub.turn);
      const existing = await tx.get('meta', guardId) as { batchId?: unknown } | undefined;
      if (existing && existing.batchId !== pub.batchId)
        throw new TxAbort('CONFLICT',
          `turn ${pub.turn} was already published by batch ${String(existing.batchId)}`);
      if (!existing) await tx.put('meta', {
        key: guardId, publicationId: guardId, slotId: pub.slotId,
        branchId: pub.branchId, turn: pub.turn, batchId: pub.batchId,
        publishedAt: new Date().toISOString(),
      });
    }
    await tx.put('slots', slot); return;
  }
  const publication = settlement.commands.at(-1)!.payload as { turn: number; text: string };
  const msg = state.messages[publication.turn];
  if (state.messages.length !== publication.turn + 1 ||
      msg?.role !== 'assistant' || msg.content !== publication.text) {
    throw new TxAbort('CONFLICT', 'settlement publication and snapshot disagree');
  }
  const batch = await checked(settlement, slot);
  await commitSettlement(tx, batch, hashBatch(batch), await branchBase(tx,batch,slot));
  await consumeReceipts(tx, batch, await loadReceipts(tx, batch));
}

export async function executeTurnSnapshot(state: GameState, slotId: string, snapshot: TurnSnapshotAttachment) {
  try {
    await runV2Transaction(['slots','tx','outbox','meta',SAVES_SNAPSHOT_STORE], 'readwrite', async tx => {
      if (!hasStagedTurn(state)) throw new TxAbort('CONFLICT', 'missing staged turn');
      await attachSettlement(tx, slotId, state);
      if (!await compareAndSwapSavesJsonInTx(tx, snapshot.expected, snapshot.json))
        throw new TxAbort('CONFLICT', 'stale snapshot');
    });
    return true;
  } catch (e) {
    if (e instanceof TxAbort && e.code === 'CONFLICT') return false;
    throw e;
  }
}

export async function executeTurnHistory(batch: Batch, snapshot: TurnSnapshotAttachment, state?: GameState): Promise<GateResult> {
  return executeInternal(batch, snapshot, { state });
}
type AttachedWrite = { state?: GameState; archive?: { snapshot: TurnSnapshotAttachment; savedAt: string; kind: 'archive.import' | 'archive.migrate' } };
/** Host-only import attachment. Neither plain execute nor turn history can opt in via a payload. */
export function executeImportSnapshot(batch: Batch, snapshot: TurnSnapshotAttachment, savedAt: string): Promise<GateResult> {
  return executeInternal(batch, undefined, { archive: { snapshot, savedAt, kind: 'archive.import' } });
}
/** Host-only migrate attachment: archive.migrate 必须与 kv 快照同事务提交，
 * 不许只写 v2 五 store 造双权威。裸 execute 的 archive.migrate 一律拒绝。 */
export function executeMigrateSnapshot(batch: Batch, snapshot: TurnSnapshotAttachment, savedAt: string): Promise<GateResult> {
  return executeInternal(batch, undefined, { archive: { snapshot, savedAt, kind: 'archive.migrate' } });
}
function executeInternal(batch: Batch, snapshot?: TurnSnapshotAttachment, mode?: AttachedWrite): Promise<GateResult>;
function executeInternal(batch: Batch, snapshot: undefined, mode: {preview: true | 'register'}): Promise<GateResult | Prepared>;
async function executeInternal(batch: Batch, turnSnapshot?: TurnSnapshotAttachment, mode?: AttachedWrite & {preview?: true | 'register'}): Promise<GateResult | Prepared> {
  if (!batch || batch.schemaVersion !== 1 || typeof batch.rulesVersion !== 'string' || !batch.rulesVersion.trim()
    || ![batch.storeId, batch.slotId, batch.branchId, batch.batchId, batch.actor, batch.cause].every(x => typeof x === 'string' && x.trim())
    || !Number.isSafeInteger(batch.baseRevision) || batch.baseRevision < 0 || !Array.isArray(batch.commands)
    || (batch.commands.length === 0 && batch.historyCheckpoint !== true)) {
    return reject('INVALID_SCHEMA', 'Invalid transaction envelope');
  }
  // history.* 专属附加字段只许 history 批带；检查点批（零命令）只许带跨度/时钟。
  const hasHistoryExtras = batch.historyClock !== undefined || batch.historyPendingSpans !== undefined
    || batch.historyLegacyIds !== undefined || batch.historyCheckpoint !== undefined;
  if (batch.historyCheckpoint === true) {
    if (batch.commands.length !== 0) return reject('INVALID_SCHEMA', 'historyCheckpoint batches carry no commands');
    if (!Array.isArray(batch.historyPendingSpans) || !batch.historyPendingSpans.length) {
      return reject('INVALID_SCHEMA', 'historyCheckpoint batches need at least one pending span verdict to persist');
    }
  }
  if (batch.historyClock !== undefined && batch.historyClock !== null) {
    const clock = batch.historyClock as unknown as Record<string, unknown>;
    if (typeof clock !== 'object' || clock === null || clock.branchId !== batch.branchId
      || typeof clock.revision !== 'number' || !Number.isSafeInteger(clock.revision) || (clock.revision as number) < 0
      || !(clock.elapsedTicks === null || (typeof clock.elapsedTicks === 'number' && Number.isSafeInteger(clock.elapsedTicks) && (clock.elapsedTicks as number) >= 0))) {
      return reject('INVALID_SCHEMA', 'historyClock must be a WorldClockState for this batch branch');
    }
  }
  if (batch.historyPendingSpans !== undefined
    && (!Array.isArray(batch.historyPendingSpans)
      || batch.historyPendingSpans.some(s => typeof s !== 'object' || s === null || typeof (s as Record<string, unknown>).days !== 'string'))) {
    return reject('INVALID_SCHEMA', 'historyPendingSpans must be an array of span verdicts');
  }
  if (batch.historyLegacyIds !== undefined
    && (typeof batch.historyLegacyIds !== 'object' || batch.historyLegacyIds === null
      || Object.values(batch.historyLegacyIds).some(v => typeof v !== 'string' || !v.trim()))) {
    return reject('INVALID_SCHEMA', 'historyLegacyIds must map eventIds to legacy ids');
  }
  const ids = new Set<string>();
  for (const command of batch.commands) {
    if (!command || typeof command.kind !== 'string' || !command.kind.trim() || typeof command.commandId !== 'string'
      || !command.commandId.trim() || ids.has(command.commandId) || (command.dependsOn !== undefined
      && (!Array.isArray(command.dependsOn) || Array.from(command.dependsOn).some(id => typeof id !== 'string' || !id.trim())
        || new Set(command.dependsOn).size !== command.dependsOn.length))) {
      return reject('INVALID_SCHEMA', 'Invalid or duplicate command ID');
    }
    ids.add(command.commandId);
  }
  const done = new Set<string>();
  const remaining = [...batch.commands];
  while (remaining.length) {
    const index = remaining.findIndex(command => (command.dependsOn ?? []).every(id => done.has(id)));
    if (index < 0) return reject('UNRESOLVED_DEPENDENCY', 'Missing or cyclic command dependency');
    done.add(remaining.splice(index, 1)[0].commandId);
  }
  // 族白名单：单批只许一族；history.* 一族可多命令（批内修订链），结算批一族可多命令
  // （branch → asset/contract/entity → narrative.publish 的固定顺序），其余族单命令。
  // pending.open 形状不对仍按未接管旧写拒绝（不进事务）。
  // 零命令只许 historyCheckpoint 批（族即 history）。
  // pending.open 单独成批是诊断批；与结算命令同批时是结算批的待核对载体
  // （能结的照常结、待核对逐条落账），整批按结算族判定。
  const inSettlementBatch = batch.commands.length > 1
    && batch.commands.some(c => c.kind !== 'pending.open' && (SETTLEMENT_KINDS as readonly string[]).includes(c.kind))
    && batch.commands.every(c => (SETTLEMENT_KINDS as readonly string[]).includes(c.kind));
  const family: KindFamily | null = batch.commands.length === 0
    ? (batch.historyCheckpoint === true ? 'history' : null)
    : inSettlementBatch ? 'settlement' : kindFamily(batch.commands[0].kind);
  const isDiagnostic = family === 'diagnostic'
    && batch.commands.length === 1 && isValidPendingOpenPayload(batch.commands[0].payload);
  if (!family || (!inSettlementBatch && batch.commands.some(c => kindFamily(c.kind) !== family))
    || (family === 'diagnostic' && !isDiagnostic)) {
    return reject('UNSUPPORTED_LEGACY', 'Only archive.migrate / archive.import, well-formed pending.open, random.commit, character.*, history.* and settlement batches are supported; unknown or mixed kinds are refused');
  }
  if (mode?.preview === 'register' && (batch.actor !== 'host' || family !== 'character' || batch.commands[0].kind !== 'character.register'))
    return reject('UNAUTHORIZED', 'registration preview requires host character.register');
  if (mode?.preview === true && (family !== 'settlement' || batch.commands.at(-1)?.kind !== 'narrative.publish')) {
    return reject('UNAUTHORIZED', 'preview requires a host settlement with publication');
  }
  if (mode?.archive && (family !== 'archive' || batch.commands[0].kind !== mode.archive.kind
    || (mode.archive.kind === 'archive.import' && (batch.actor !== 'import' || batch.cause !== 'archive.import'))
    || (mode.archive.kind === 'archive.migrate' && ((batch.actor !== 'migration' && batch.actor !== 'host') || batch.cause !== 'archive.migrate'))))
    return reject('UNAUTHORIZED', 'archive snapshot attachment does not match batch kind/actor/cause');
  if (family === 'archive' && batch.commands[0].kind === 'archive.migrate' && !mode?.archive)
    return reject('UNAUTHORIZED', 'archive.migrate requires a host snapshot attachment; bare v2-only migration would create a second authority');
  if (turnSnapshot && (family !== 'history' || batch.actor !== 'host' || batch.cause !== 'turn-save')) {
    return reject('UNAUTHORIZED', 'snapshot attachment is reserved for host turn history');
  }
  if (family !== 'history' && hasHistoryExtras) {
    return reject('INVALID_SCHEMA', 'history.* batch fields (historyClock/historyPendingSpans/historyLegacyIds/historyCheckpoint) are only allowed on history batches');
  }
  if (family !== 'history' && family !== 'settlement' && batch.commands.length !== 1) {
    return reject('UNSUPPORTED_LEGACY', 'Archive, diagnostic, random.commit and character.* batches carry exactly one command');
  }
  // 主体绑定：random-core 只许提 random.commit（C2 缝的默认 actor 是宿主侧程序，
  // 不是模型；由它提别的 kind 一律 UNAUTHORIZED，不进事务）。
  // 结算批只许宿主侧程序（submitSettledTurn 的 SETTLEMENT_BATCH_ACTOR 'host'）提，
  // 模型/玩家主体不得直接提交结算命令。
  if (batch.actor === 'random-core' && family !== 'random') {
    return reject('UNAUTHORIZED', `actor 'random-core' may only submit random.commit batches`);
  }
  if (family === 'settlement' && batch.actor !== 'host') {
    return reject('UNAUTHORIZED', `actor '${batch.actor}' may not submit settlement batches; only the host adapter may`);
  }
  if (batch.storeId !== STORE_ID) {
    return reject('INVALID_SCHEMA', `storeId must be '${STORE_ID}'`);
  }
  let archiveKind: ArchiveKind | undefined;
  let payload: ArchivePayload | undefined;
  if (family === 'archive') {
    archiveKind = batch.commands[0].kind as ArchiveKind;
    const payloadOrError = validateArchivePayload(archiveKind, batch.commands[0].payload, batch);
    if (typeof payloadOrError === 'string') return reject('INVALID_SCHEMA', payloadOrError);
    payload = payloadOrError;
  } else if (family === 'random') {
    const checked = validateRandomCommitPayload(batch.commands[0].payload);
    if (typeof checked === 'string') return reject('INVALID_SCHEMA', checked);
  } else if (family === 'character') {
    const checked = validateCharacterPayload(batch.commands[0].kind as CharacterKind, batch.commands[0].payload);
    if (typeof checked === 'string') return reject('INVALID_SCHEMA', checked);
  } else if (family === 'history') {
    for (const cmd of batch.commands) {
      const error = await validateHistoryPayload(cmd.kind as HistoryKind, cmd.payload, batch);
      if (error) return reject('INVALID_SCHEMA', error);
    }
    const chainError = validateHistoryBatchChain(batch);
    if (chainError) return reject('INVALID_SCHEMA', chainError);
  } else if (family === 'settlement') {
    // 结算批顺序：branch.*（至多一条）在首位、narrative.publish（至多一条）在末位，
    // 与 submitSettledTurn 的拼批顺序（时间线 → 后果 → 结算 → 发布）一致。
    const kinds = batch.commands.map(c => c.kind);
    if (kinds.filter(k => k.startsWith('branch.')).length > 1) {
      return reject('INVALID_SCHEMA', 'a settlement batch carries at most one branch.* command');
    }
    if (kinds.some(k => k.startsWith('branch.')) && !kinds[0].startsWith('branch.')) {
      return reject('INVALID_SCHEMA', 'branch.* must lead a settlement batch');
    }
    if (kinds.filter(k => k === 'narrative.publish').length !== 1) {
      return reject('INVALID_SCHEMA', 'a settlement batch carries exactly one narrative.publish command');
    }
    const publishAt = kinds.indexOf('narrative.publish');
    if (publishAt !== kinds.length - 1) {
      return reject('INVALID_SCHEMA', 'narrative.publish must close a settlement batch');
    }
    // publish.turn 不许自报：必须与 cause 的 turn 一致，守卫键才可信。
    const causeTurn = /^turn:(\d+)(?::|$)/.exec(batch.cause);
    const publishTurn = (batch.commands[publishAt].payload as { turn?: unknown } | null)?.turn;
    if (!causeTurn || Number(causeTurn[1]) !== publishTurn) {
      return reject('INVALID_SCHEMA', 'settlement cause turn must match narrative.publish turn');
    }
    for (const cmd of batch.commands) {
      const error = validateSettlementPayload(cmd.kind as SettlementKind, cmd.payload);
      if (error) return reject('INVALID_SCHEMA', error);
    }
  }
  if (!v2Available()) {
    return reject('STORAGE_UNAVAILABLE', 'IDB v2 is unavailable in this environment; migration refused, slot stays unmigrated');
  }
  // Bind the attachment to the idempotency record, without storing another copy
  // of the player snapshot. A repeated attached batch is rejected below rather
  // than interpreted as a fresh successful write.
  const snapshotHash = turnSnapshot ? await sha256Hex(turnSnapshot.json) : undefined;
  const batchHash = turnSnapshot
    ? hashBatch({ ...batch, turnSnapshotHash: snapshotHash } as Batch)
    : hashBatch(batch);
  const semanticHash = semanticBatchHash(batch);
  batchSemanticHashes.set(batch, { semanticHash, ...(snapshotHash ? { snapshotHash } : {}) });
  let outcome: GateResult | Prepared | undefined;
  try {
    // history 批的事务还要覆盖历史两个 store（其余族的事务范围不动）。
    const stores: readonly string[] = family === 'history'
      ? ['slots', 'tx', 'outbox', 'meta', 'backups', HISTORY_EVENTS_STORE, HISTORY_HOT_STORE, SAVES_SNAPSHOT_STORE]
      : ['slots', 'tx', 'outbox', 'meta', 'backups', ...(mode?.archive || (mode?.preview && batch.commands.some(c => c.kind === 'branch.transition')) ? [SAVES_SNAPSHOT_STORE] : [])];
    await runV2Transaction(stores, mode?.preview ? 'readonly' : 'readwrite', async tx => {
      // 事务内重读幂等记录：同键同内容 → 返回原结果；同键异内容 → 幂等冲突（策略 §4.2）。
      const existing = (await tx.get('tx', batch.batchId)) as V2TxRecord | undefined;
      if (existing) {
        // 同语义重试判 duplicate：精确哈希相同，或语义哈希相同（baseRevision/at/
        // 批号派生 id 不同不算异内容）。附带快照须快照指纹也相同才许 duplicate
        // 返回原结果（不重放快照）；预览/归档模式仍拒绝重放。
        const sameSemantic = existing.storeId === batch.storeId && existing.result.status !== 'rejected'
          && (existing.batchHash === batchHash || (existing.semanticHash !== undefined && existing.semanticHash === semanticHash));
        const snapshotOk = !turnSnapshot || (existing.snapshotHash !== undefined && existing.snapshotHash === snapshotHash);
        if (sameSemantic && snapshotOk && !mode?.archive && !mode?.preview) {
          const prev = existing.result;
          outcome = prev.status === 'committed'
            ? { status: 'duplicate', batchId: batch.batchId, revision: prev.revision, outcomes: prev.outcomes, pendingIds: prev.pendingIds,
                ...(prev.publicationId ? { publicationId: prev.publicationId } : {}) }
            : prev;
          if (turnSnapshot && family === 'history' && outcome.status !== 'rejected') {
            const committed = await tx.get(HISTORY_HOT_STORE, historyHotKey(batch)) as StoredHistoryState | undefined;
            // 旧回执只证明曾经提交过，不证明该快照仍是当前盘头。
            // 仅重复提交在同事务核实；过期回执不得冒充本轮成功。
            if (!committed || committed.revision !== outcome.revision
              || (await readSnapshotInTx(tx)).json !== turnSnapshot.json) {
              throw new TxAbort('CONFLICT', 'attached history receipt is no longer current');
            }
            outcome = { ...outcome, historyReceipt: {
              revision: outcome.revision, hotCount: committed.hot.events.length,
              archivedCount: committed.archivedCount,
            } };
          }
          return;
        }
        if (turnSnapshot || mode?.archive || mode?.preview) throw new TxAbort('IDEMPOTENCY_CONFLICT', 'attached write already has a receipt; reload instead of replaying a snapshot');
        throw new TxAbort('IDEMPOTENCY_CONFLICT', `batchId ${batch.batchId} was already used with different content`);
      }
      const slotRec = (await tx.get('slots', batch.slotId)) as V2SlotRecord | undefined;
      // 宿主回执登记表事务内重读：签发/消费状态以盘上为准，不认载荷自述。
      const receipts = await loadReceipts(tx, batch);
      // C4 门内检查：在隔离快照上读真实基线、任何权威写入之前跑 12 条不变量；
      // 任一失败拒绝整批（TxAbort → 事务 abort，已写的一起回滚）。
      const invariant = checkSlotInvariants(slotRec, batch, receipts);
      if (!invariant.ok) throw new TxAbort(invariant.code, invariant.details);
      if (mode?.preview) {
        if (mode.preview === 'register') planCharacter(batch, slotRec);
        else {
          // 预审同查 publish 守卫：已发布的 turn 不拖到快照提交才拒。
          const pub = batch.commands.at(-1)?.payload as { turn?: unknown } | undefined;
          if (typeof pub?.turn === 'number') {
            const guard = await tx.get('meta', publicationGuardId(batch.slotId, batch.branchId, pub.turn)) as { batchId?: unknown } | undefined;
            if (guard && guard.batchId !== batch.batchId) {
              throw new TxAbort('CONFLICT', `turn ${pub.turn} was already published by batch ${String(guard.batchId)}`);
            }
          }
          planSettlement(batch, await branchBase(tx,batch,slotRec));
        }
        outcome = { status: 'prepared' };
        return;
      }
      if (family === 'history') {
        // 删槽后在途 history flush 不许把历史写回来复活：槽须仍在 kv 目录里。
        // 快照为空（尚未建档）时不拦；快照损坏读不出则整批拒绝不写。
        const liveSnapshot = await readSnapshotInTx(tx);
        if (liveSnapshot.json !== null) {
          const doc = JSON.parse(liveSnapshot.json) as { slots?: Array<{ id?: unknown }> };
          if (!Array.isArray(doc.slots) || !doc.slots.some(x => x?.id === batch.slotId)) {
            throw new TxAbort('CONFLICT', 'history slot is no longer in the save directory; refusing to resurrect deleted history');
          }
        }
        if (turnSnapshot && mode?.state) await attachSettlement(tx, batch.slotId, mode.state);
        if (turnSnapshot && !(await compareAndSwapSavesJsonInTx(tx, turnSnapshot.expected, turnSnapshot.json))) {
          throw new TxAbort('CONFLICT', 'save snapshot head changed before history commit');
        }
        outcome = await commitHistory(tx, batch, batchHash, !!turnSnapshot);
        // Capture counts inside the same transaction. A later read failure
        // cannot turn a durable commit into a false failure receipt.
        if (turnSnapshot && outcome.status !== 'rejected') {
          const committed = await tx.get(HISTORY_HOT_STORE, historyHotKey(batch)) as StoredHistoryState | undefined;
          if (!committed) throw new TxAbort('INVARIANT_VIOLATION', 'attached history commit has no hot record');
          outcome = { ...outcome, historyReceipt: {
            revision: outcome.revision, hotCount: committed.hot.events.length,
            archivedCount: committed.archivedCount,
          } };
        }
      } else if (family === 'settlement') {
        outcome = await commitSettlement(tx, batch, batchHash, slotRec);
      } else if (isDiagnostic) {
        outcome = await commitPendingOpen(tx, batch, batchHash, slotRec);
      } else if (family === 'random') {
        outcome = await commitRandom(tx, batch, batchHash, slotRec);
      } else if (family === 'character') {
        outcome = await commitCharacter(tx, batch, batchHash, slotRec);
      } else if (archiveKind === 'archive.migrate') {
        // 草稿先行是迁移正路：同批号同哈希的自家草稿放行并随提交删除；
        // 异内容草稿占号才拒绝，不许借草稿换内容。
        const draft = await tx.get('outbox', batch.batchId) as { batchHash?: unknown } | undefined;
        if (draft !== undefined && draft.batchHash !== hashBatch(batch))
          throw new TxAbort('IDEMPOTENCY_CONFLICT', 'a migration draft already owns this batch');
        const { expected, json } = mode!.archive!.snapshot;
        if (!await compareAndSwapSavesJsonInTx(tx, expected, json)) throw new TxAbort('CONFLICT', 'save head changed before migration');
        outcome = await commitMigrate(tx, batch, batchHash, payload as ArchiveMigratePayload, slotRec);
      } else {
        if (mode?.archive) {
          // The import file is the recovery source. A same-transaction draft would
          // be deleted before it became observable but still count against quota.
          if (await tx.get('outbox', batch.batchId) !== undefined)
            throw new TxAbort('IDEMPOTENCY_CONFLICT', 'an import draft already owns this batch');
          const { expected, json } = mode.archive.snapshot;
          if (!await compareAndSwapSavesJsonInTx(tx, expected, json)) throw new TxAbort('CONFLICT', 'save head changed before import');
        }
        outcome = await commitImport(tx, batch, batchHash, payload as ArchiveImportPayload, slotRec, mode?.archive?.savedAt);
      }
      // 回执单次消费与提交同事务：只有真 committed 才消费，duplicate/预览不消费；
      // 后续任一步抛错 abort，消费一并回滚，不会出现已消费未提交。
      if (!mode?.preview && outcome && outcome.status === 'committed') {
        await consumeReceipts(tx, batch, receipts);
      }
    });
  } catch (e) {
    if (e instanceof TxAbort) return reject(e.code, e.message);
    if (e instanceof Error && (e.name === 'QuotaExceededError' || /quota/i.test(e.message))) {
      return reject('QUOTA_EXCEEDED', `IDB write failed (quota): ${e.message}`);
    }
    if (e instanceof Error && (e.name === 'ConstraintError' || /constraint/i.test(e.message))) {
      return reject('IDEMPOTENCY_CONFLICT', `IDB uniqueness constraint failed (concurrent duplicate batch?): ${e.message}`);
    }
    return reject('STORAGE_UNAVAILABLE', `IDB v2 transaction failed: ${e instanceof Error ? e.message : String(e)}`);
  }
  return outcome ?? reject('STORAGE_UNAVAILABLE', 'IDB v2 transaction produced no outcome');
}
