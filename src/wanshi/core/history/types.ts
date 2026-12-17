// 历史域公共原语：显式未知、信任级别与来源引用。
// 原则：缺失 ≠ 空集合 ≠ 零。未知必须显式携带原因，读取方不得把未知当默认值。
import type { StableId } from '../../types';

/** 显式已知/未知包装。known:true 才代表经记录的值；known:false 只代表没记录，不代表值为空或零。 */
export type MaybeKnown<T> =
  | { readonly known: true; readonly value: T }
  | { readonly known: false; readonly reason: string };

export function known<T>(value: T): MaybeKnown<T> {
  return { known: true, value };
}

export function unknown<T>(reason: string): MaybeKnown<T> {
  return { known: false, reason };
}

export function isKnown<T>(value: MaybeKnown<T>): value is { readonly known: true; readonly value: T } {
  return value.known === true;
}

/** 只有已知时取值，否则回退；不会把未知伪造成空集合或零。 */
export function knownOr<T, U>(value: MaybeKnown<T>, fallback: U): T | U {
  return value.known ? value.value : fallback;
}

/** 来源信任级。host/rule 才可能支撑已确认事实；ai 只是主张，legacy 只说明来自旧记录。 */
export type TrustLevel = 'host' | 'rule' | 'ai' | 'legacy' | 'unknown';

export const TRUSTED_SOURCE_LEVELS: readonly TrustLevel[] = ['host', 'rule'];

export function isTrustedSource(ref: SourceRef): boolean {
  return ref.resolution === 'resolved' && (ref.trust === 'host' || ref.trust === 'rule');
}

/** 可定位来源引用：结论到依据的可追查关系。无法解析的引用显式标 unresolved/invalidated，不当作证据。 */
export interface SourceRef {
  readonly kind: 'message' | 'player-input' | 'command' | 'receipt' | 'rule' | 'event' | 'other';
  readonly ref: string;
  readonly version?: string;
  readonly trust: TrustLevel;
  readonly digest?: string;
  readonly resolution: 'resolved' | 'unresolved' | 'invalidated';
}

export function isSourceRef(value: unknown): value is SourceRef {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const o = value as Record<string, unknown>;
  return ['message', 'player-input', 'command', 'receipt', 'rule', 'event', 'other'].includes(String(o.kind))
    && typeof o.ref === 'string' && !!o.ref.trim()
    && ['host', 'rule', 'ai', 'legacy', 'unknown'].includes(String(o.trust))
    && ['resolved', 'unresolved', 'invalidated'].includes(String(o.resolution))
    && (o.version === undefined || typeof o.version === 'string')
    && (o.digest === undefined || typeof o.digest === 'string');
}

/** 事实陈述及其状态。只有 confirmed 进入已确认事实投影；pending 是非权威主张；legacy-unverified 是旧记录。 */
export type FactStatus = 'confirmed' | 'pending' | 'legacy-unverified';

export interface FactStatement {
  readonly summary: string;
  readonly status: FactStatus;
}

/** 事件参与者：稳定实体 ID 未知时保留角色与原始名称，不按名字伪造 ID。 */
export interface ParticipantRef {
  readonly entityId: MaybeKnown<StableId>;
  readonly role: string;
  readonly rawName?: string;
}

/** 受控状态变化引用：目标与前后值都可未知；未知不表示“无变化”。 */
export interface ChangeRef {
  readonly target: MaybeKnown<StableId>;
  readonly operation: string;
  readonly before: MaybeKnown<string>;
  readonly after: MaybeKnown<string>;
  readonly receipt?: string;
}

/** 因果引用：recorded 才是有记录的关系；inferred 只是推测，不能当已证因果。 */
export interface CausalRef {
  readonly relation: 'cause' | 'consequence';
  readonly targetKind: 'event' | 'command' | 'decision';
  readonly target: MaybeKnown<string>;
  readonly basis: 'recorded' | 'inferred';
}

/** 可见性：未知不默认为公开。 */
export interface Visibility {
  readonly knownTo: MaybeKnown<readonly string[]>;
  readonly basis: string;
  readonly version: string;
}

export const UNKNOWN_VISIBILITY: Visibility = {
  knownTo: unknown('visibility policy not recorded'),
  basis: 'unknown',
  version: '0',
};

/** 未知可见性一律不放行；只有明确列入知晓主体才可见。 */
export function isVisibleTo(visibility: Visibility, subject: string): boolean {
  if (!visibility.knownTo.known) return false;
  return visibility.knownTo.value.includes(subject);
}

/** 只保留有记录依据的因果边，推测边不进入已证投影。 */
export function recordedCausality(refs: readonly CausalRef[]): readonly CausalRef[] {
  return refs.filter(ref => ref.basis === 'recorded' && ref.target.known);
}
