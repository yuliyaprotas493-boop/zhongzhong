/** Shared provenance and commit context for the character identity module.

 * Provenance is metadata, not proof: a source locator never upgrades a claim by itself.
 */

export interface CommitContext {
  readonly batchId: string;
  readonly revision: number;
}

export type ProvenanceKind =
  | 'narration'
  | 'player'
  | 'character'
  | 'registry'
  | 'confirmation'
  | 'committed-event'
  | 'settlement'
  | 'testimony'
  | 'inference'
  | 'migration'
  | 'document';

export interface Provenance {
  readonly kind: ProvenanceKind;
  readonly ref: string;
  readonly detail?: string;
}

const PROVENANCE_KINDS: readonly ProvenanceKind[] = [
  'narration', 'player', 'character', 'registry', 'confirmation',
  'committed-event', 'settlement', 'testimony', 'inference', 'migration', 'document',
];

export function requireText(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`Invalid ${field}`);
  return value;
}

export function requireProvenance(value: Provenance, field = 'source'): Provenance {
  if (!value || !PROVENANCE_KINDS.includes(value.kind)) throw new Error(`Invalid ${field} kind`);
  requireText(value.ref, `${field} reference`);
  return { ...value };
}

/** Facts may only be established by committed authority, not by narration or inference. */
export function isAuthoritativeProvenance(value: Provenance): boolean {
  return value.kind === 'committed-event' || value.kind === 'settlement';
}

/** Alias-to-identity links require an explicit confirmation source. */
export function isConfirmationProvenance(value: Provenance): boolean {
  return value.kind === 'confirmation' || value.kind === 'committed-event';
}
