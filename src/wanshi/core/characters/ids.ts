import type { StableId } from '../../types';
import { createStableId, isStableId } from '../ids/id';

/**
 * Canonical person identity, reusing C3's person namespace: `w1:person:<UUID>`.
 * The design document's `char_<UUID>` notation is exposed as a display handle only;
 * it is never a second identity. `resolve.ts` only treats `w1:` terms as explicit IDs,
 * so keeping C3's canonical form is what makes exact-ID resolution reuse possible.
 */
export type CharacterId = StableId;

/** Program-issued only. Callers (including models) cannot pass an ID in. */
export function issueCharacterId(): CharacterId {
  return createStableId('person');
}

export function isCharacterId(value: unknown): value is CharacterId {
  return isStableId(value, 'person');
}

/** Display handle in the design document's notation; never persisted as an identity. */
export function characterHandle(id: CharacterId): string {
  if (!isCharacterId(id)) throw new Error('Invalid character ID');
  return `char_${id.slice('w1:person:'.length)}`;
}
