import type { IdentityKind, StableId } from '../../types';
import { secureUuid } from '../random/secure';

export const IDENTITY_KINDS: readonly IdentityKind[] = ['person', 'item', 'event', 'message', 'save', 'branch', 'entry', 'fence'];
const pattern = /^w1:(person|item|event|message|save|branch|entry|fence):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function isStableId(value: unknown, kind?: IdentityKind): value is StableId {
  return typeof value === 'string' && pattern.test(value) && (kind === undefined || value.startsWith(`w1:${kind}:`));
}
export function createStableId(kind: IdentityKind): StableId {
  if (!IDENTITY_KINDS.includes(kind)) throw new Error('Invalid identity kind');
  const id = `w1:${kind}:${secureUuid()}`;
  if (!isStableId(id, kind)) throw new Error('Invalid UUID from secure generator');
  return id;
}
