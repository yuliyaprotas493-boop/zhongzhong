import type { CompositionSpec } from './schema';
import { normalizeCompositionSpec } from './normalizeComposition';
import { noteAuthoredArtifacts,noteLocalDraftArtifacts } from './artifactSource';
import { canUndoLocalDraft } from './renderer/localUndo';
import { isPlainRecord } from './objects';
import { activeStateLimits } from '../core/openOutputConfig';

// Admission before recursive normalization/repair, not a replacement for K3.
export const MAX_WIRE_FENCE_CHARS = activeStateLimits().maxWireFenceChars;
export const MAX_WIRE_REPAIR_CHARS = activeStateLimits().maxWireRepairChars;
const MAX_DEPTH = 96;
const MAX_VALUES = 150_000;
export function boundedWireTree(value: unknown): boolean {
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let total = 0;
  while (pending.length) {
    const item = pending.pop()!;
    if (++total > MAX_VALUES || item.depth > MAX_DEPTH) return false;
    if (!item.value || typeof item.value !== 'object') continue;
    for (const key of Object.keys(item.value)) {
      if (key === '__proto__' || pending.length + total >= MAX_VALUES) return false;
      pending.push({ value: (item.value as Record<string, unknown>)[key], depth: item.depth + 1 });
    }
  }
  return true;
}

export function normalizeWireEnvelopeWithReason(value: unknown, historicalReplay = false, closedLifeDraft = false): { spec: CompositionSpec | null; error?: string } {
  if (!boundedWireTree(value)) return { spec: null, error: 'wire tree budget' };
  try {
    noteAuthoredArtifacts(value);
    if(closedLifeDraft&&!historicalReplay&&isPlainRecord(value)&&canUndoLocalDraft(value.root))noteLocalDraftArtifacts(value);
    return { spec: normalizeCompositionSpec(value as CompositionSpec, historicalReplay, closedLifeDraft) };
  }
  catch (err) { return { spec: null, error: err instanceof Error && err.message ? `wire normalization failed: ${err.message}` : 'wire normalization failed' }; }
}

export function normalizeWireEnvelope(value: unknown, historicalReplay = false): CompositionSpec | null {
  return normalizeWireEnvelopeWithReason(value, historicalReplay).spec;
}
