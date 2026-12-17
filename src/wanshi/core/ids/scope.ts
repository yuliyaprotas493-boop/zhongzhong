import type { IdentityKind, IdentityScope } from '../../types';
import { IDENTITY_KINDS } from './id';

// The maximum is a provisional implementation bound, not a frozen domain limit.
const MAX_COMPONENT_LENGTH = 4096;
function part(value: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > MAX_COMPONENT_LENGTH) throw new Error('Invalid key component');
  return value;
}
function nullable(value: string | null): string | null { return value === null ? null : part(value); }
function scope(s: IdentityScope): [string, string | null, string | null] { return [part(s.storeId), nullable(s.slotId), nullable(s.branchId)]; }
export function scopeKey(s: IdentityScope, kind: IdentityKind, objectId: string): string {
  if (!IDENTITY_KINDS.includes(kind)) throw new Error('Invalid identity kind');
  return JSON.stringify(['scope-v1', ...scope(s), kind, part(objectId)]);
}
export function fenceKey(s: IdentityScope, messageId: string, messageRevision: number, fenceId: string): string {
  if (!Number.isSafeInteger(messageRevision) || messageRevision < 0) throw new Error('Invalid revision');
  return JSON.stringify(['fence-v1', ...scope(s), part(messageId), messageRevision, part(fenceId)]);
}
export function fenceFieldKey(s: IdentityScope, messageId: string, messageRevision: number, fenceId: string, address: string, field: string): string {
  return JSON.stringify([...JSON.parse(fenceKey(s, messageId, messageRevision, fenceId)), part(address), part(field)]);
}
export function draftKey(s: IdentityScope, draftKind: string, draftId: string): string {
  return JSON.stringify(['draft-v1', ...scope(s), part(draftKind), part(draftId)]);
}
