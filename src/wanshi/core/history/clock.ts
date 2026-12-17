// 世界时钟口径：同分支已提交时钟 + 经授权且有可信依据的跨度。
// 幂等：一条跨度命令只推进一次；重放/重复命令由调用方按 commandId 去重，
// 本模块以 baseRevision 检查拒绝过期重放。跨分支不比较绝对先后。
import type { SourceRef } from './types';
import { isTrustedSource, known, unknown, type MaybeKnown } from './types';

/** 暂定实现精度：1e-6 世界日。这是实现边界，不是已冻结的领域上限；超出即拒绝，绝不静默取整。 */
export const WORLD_TIME_SCALE = 1_000_000;
export const TICKS_PER_DAY = WORLD_TIME_SCALE;

export interface WorldClockState {
  readonly branchId: string;
  readonly revision: number;
  /** 相对分支锚点已提交的世界日（1e-6 日刻度）；null = 没有可信基线，不得声称绝对世界时间。 */
  readonly elapsedTicks: number | null;
  readonly anchor: MaybeKnown<string>;
}

export interface ClockReading {
  readonly branchId: string;
  readonly clockRevision: number;
  readonly ticks: MaybeKnown<number>;
  readonly anchor: MaybeKnown<string>;
}

/** 授权跨度：可信来自授权主体、范围、上限与证据审查，而不是模型报了一个数字。 */
export interface SpanAuthority {
  readonly actor: string;
  readonly grantId: string;
  /** 可授权的分支范围；'*' 表示全部（仍受其它检查约束）。 */
  readonly scopes: readonly string[];
  /** 单条命令可授权的最大跨度（世界日，十进制字符串或精确数字）。 */
  readonly maxDays: string | number;
  readonly expiresAtRevision?: number;
}

export interface AuthorizedSpan {
  readonly branchId: string;
  readonly baseRevision: number;
  readonly commandId: string;
  readonly days: string | number;
  readonly unit: 'day';
  readonly authority: SpanAuthority;
  readonly evidence: readonly SourceRef[];
}

export function parseWorldDays(input: string | number): { ok: true; ticks: number } | { ok: false; reason: string } {
  // 数字先转成最短十进制表示再按同一规则解析：0.1 → "0.1" 精确；0.30000000000000004 因小数位超限被拒绝。
  const text = typeof input === 'number'
    ? (Number.isFinite(input) && input >= 0 ? String(input) : '')
    : input.trim();
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,6}))?$/.exec(text);
  if (!match) return { ok: false, reason: 'span must be a finite non-negative decimal with at most 6 fractional digits; no silent rounding' };
  const whole = Number(match[1]);
  if (!Number.isSafeInteger(whole * TICKS_PER_DAY)) return { ok: false, reason: 'span exceeds exact integer range' };
  const fraction = match[2] ? Number(match[2].padEnd(6, '0')) : 0;
  const ticks = whole * TICKS_PER_DAY + fraction;
  if (!Number.isSafeInteger(ticks)) return { ok: false, reason: 'span exceeds exact integer range' };
  return { ok: true, ticks };
}

export function formatWorldDays(ticks: number): string {
  if (!Number.isSafeInteger(ticks) || ticks < 0) throw new Error('invalid world-day ticks');
  const whole = Math.floor(ticks / TICKS_PER_DAY);
  const fraction = ticks % TICKS_PER_DAY;
  if (!fraction) return String(whole);
  return whole + '.' + String(fraction).padStart(6, '0').replace(/0+$/, '');
}

/** 新分支时钟：没有可信锚点与基线时显式未知，不从幕数、墙钟或旧档补造。 */
export function initialWorldClock(branchId: string, anchor: MaybeKnown<string> = unknown('no trusted calendar anchor')): WorldClockState {
  if (!branchId.trim()) throw new Error('branchId required');
  return { branchId, revision: 0, elapsedTicks: null, anchor };
}

export function readWorldClock(clock: WorldClockState): ClockReading {
  return {
    branchId: clock.branchId,
    clockRevision: clock.revision,
    ticks: clock.elapsedTicks === null ? unknown('no trusted baseline for this branch') : known(clock.elapsedTicks),
    anchor: clock.anchor,
  };
}

export type ClockAdvanceCode =
  | 'BRANCH_MISMATCH'
  | 'STALE_BASE'
  | 'UNAUTHORIZED'
  | 'INVALID_SPAN'
  | 'SPAN_EXCEEDS_AUTHORIZATION'
  | 'OUT_OF_RANGE';

export type ClockAdvanceResult =
  | { readonly status: 'advanced'; readonly clock: WorldClockState; readonly reading: ClockReading; readonly appliedTicks: number; readonly commandId: string }
  | { readonly status: 'pending-verification'; readonly code: ClockAdvanceCode; readonly clock: WorldClockState; readonly details: string; readonly requestedTicks?: number }
  | { readonly status: 'relative-only'; readonly clock: WorldClockState; readonly relativeSpanTicks: number; readonly commandId: string; readonly details: string };

/**
 * 推进时钟的唯一入口：只接受（已提交时钟状态，授权跨度）二元组。
 * 任一检查失败都返回明确结果且时钟不变；不截断、不取整、不把未知当零。
 */
export function advanceWorldClock(clock: WorldClockState, span: AuthorizedSpan): ClockAdvanceResult {
  if (!span || span.branchId !== clock.branchId) {
    return { status: 'pending-verification', code: 'BRANCH_MISMATCH', clock, details: 'span belongs to a different branch; clocks of different branches are never mixed' };
  }
  if (!span.commandId.trim() || span.unit !== 'day') {
    return { status: 'pending-verification', code: 'INVALID_SPAN', clock, details: 'span needs a commandId and unit day' };
  }
  if (span.baseRevision !== clock.revision) {
    return { status: 'pending-verification', code: 'STALE_BASE', clock, details: `base revision ${span.baseRevision} is not the committed revision ${clock.revision}` };
  }
  const authority = span.authority;
  if (!authority || !authority.actor.trim() || !authority.grantId.trim()
    || !(authority.scopes.includes(clock.branchId) || authority.scopes.includes('*'))
    || !span.evidence.some(isTrustedSource)) {
    return { status: 'pending-verification', code: 'UNAUTHORIZED', clock, details: 'span lacks an authorized grant scope or trusted evidence; a model-reported number is not a trusted source' };
  }
  if (authority.expiresAtRevision !== undefined && clock.revision > authority.expiresAtRevision) {
    return { status: 'pending-verification', code: 'UNAUTHORIZED', clock, details: 'authorization expired at an earlier revision' };
  }
  const parsed = parseWorldDays(span.days);
  if (!parsed.ok) return { status: 'pending-verification', code: 'INVALID_SPAN', clock, details: parsed.reason };
  const max = parseWorldDays(authority.maxDays);
  if (!max.ok) return { status: 'pending-verification', code: 'UNAUTHORIZED', clock, details: 'grant has an invalid maximum span: ' + max.reason };
  if (parsed.ticks > max.ticks) {
    // 超出授权就标未知待核对：不截断到上限，也不取整。
    return { status: 'pending-verification', code: 'SPAN_EXCEEDS_AUTHORIZATION', clock, details: `requested span ${formatWorldDays(parsed.ticks)} exceeds authorized maximum ${formatWorldDays(max.ticks)}`, requestedTicks: parsed.ticks };
  }
  if (clock.elapsedTicks === null) {
    // 有可信跨度但没有可信基线：只记录有来源的相对跨度，不声称绝对时间。
    return { status: 'relative-only', clock, relativeSpanTicks: parsed.ticks, commandId: span.commandId, details: 'trusted span recorded as relative only; baseline is unknown' };
  }
  const next = clock.elapsedTicks + parsed.ticks;
  if (!Number.isSafeInteger(next)) {
    return { status: 'pending-verification', code: 'OUT_OF_RANGE', clock, details: 'accumulated time exceeds exact integer range', requestedTicks: parsed.ticks };
  }
  const advanced: WorldClockState = { ...clock, revision: clock.revision + 1, elapsedTicks: next };
  return { status: 'advanced', clock: advanced, reading: readWorldClock(advanced), appliedTicks: parsed.ticks, commandId: span.commandId };
}

/** 每分支恰好一块表：以分支 ID 为键，结构上不存在同分支第二块表。 */
export interface WorldClockLedger {
  readonly clocks: Readonly<Record<string, WorldClockState>>;
}

export function emptyWorldClockLedger(): WorldClockLedger {
  return { clocks: {} };
}

export function clockInBranch(ledger: WorldClockLedger, branchId: string): WorldClockState | undefined {
  return ledger.clocks[branchId];
}

export type LedgerAdvanceResult = ClockAdvanceResult & { readonly ledger: WorldClockLedger };

/** 只替换目标分支的表；失败时整本账原样返回。 */
export function advanceInLedger(ledger: WorldClockLedger, span: AuthorizedSpan): LedgerAdvanceResult {
  const clock = ledger.clocks[span.branchId] ?? initialWorldClock(span.branchId);
  const result = advanceWorldClock(clock, span);
  if (result.status !== 'advanced') return { ...result, ledger };
  return { ...result, ledger: { clocks: { ...ledger.clocks, [span.branchId]: result.clock } } };
}

export type ForkClockResult =
  | { readonly ok: true; readonly ledger: WorldClockLedger; readonly inherited: boolean }
  | { readonly ok: false; readonly reason: string; readonly ledger: WorldClockLedger };

/**
 * 分支派生：默认不继承时间关系（新分支基线未知）；只有携带显式、可信、已解析的转换依据才复制读数。
 * 原分支时钟不变。
 */
export function forkBranchClock(ledger: WorldClockLedger, parentBranchId: string, newBranchId: string, carryEvidence: readonly SourceRef[] = []): ForkClockResult {
  if (!newBranchId.trim() || newBranchId === parentBranchId) return { ok: false, reason: 'new branch id must differ from parent', ledger };
  if (ledger.clocks[newBranchId]) return { ok: false, reason: 'branch already has a clock', ledger };
  const parent = ledger.clocks[parentBranchId];
  if (!parent) return { ok: false, reason: 'parent branch has no committed clock', ledger };
  const proven = carryEvidence.length > 0 && carryEvidence.every(isTrustedSource);
  const child: WorldClockState = proven
    ? { branchId: newBranchId, revision: 0, elapsedTicks: parent.elapsedTicks, anchor: parent.anchor }
    : { branchId: newBranchId, revision: 0, elapsedTicks: null, anchor: unknown('forked branch has no proven time relationship') };
  return { ok: true, ledger: { clocks: { ...ledger.clocks, [newBranchId]: child } }, inherited: proven };
}
