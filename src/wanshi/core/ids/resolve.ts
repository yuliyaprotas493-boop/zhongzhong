import type { IdentityKind, IdentityScope, StableId } from '../../types';
import { isStableId } from './id';

export interface IdentityCandidate extends IdentityScope { readonly id: StableId; readonly kind: IdentityKind; readonly name: string; readonly aliases: readonly string[]; readonly archived: boolean }
export interface ResolveInput extends IdentityScope { readonly expectedKind: IdentityKind; readonly raw: string; readonly source: unknown; readonly strategyVersion: 'exact-v1'; readonly lifecycle: 'active' | 'historical'; readonly candidates: readonly IdentityCandidate[] }
export type Resolution =
  | { status: 'resolved'; id: StableId; matchedBy: 'id' | 'name' | 'alias'; archived: boolean; raw: string; source: unknown }
  | { status: 'ambiguous'; candidateIds: StableId[]; raw: string; source: unknown }
  | { status: 'unknown' | 'archived'; raw: string; source: unknown; candidateIds?: StableId[] };

/** Candidates must already be drawn from an accessible snapshot. This is not authorization. */
export function resolveEntity(input: ResolveInput): Resolution {
  if (input.strategyVersion !== 'exact-v1') throw new Error('Unsupported resolution strategy');
  const { raw, source } = input;
  const term = raw.trim();
  if (!term) return { status: 'unknown', raw, source };
  const explicitId = term.startsWith('w1:');
  const matches = new Map<StableId, { matchedBy: 'id' | 'name' | 'alias'; archived: boolean }>();
  for (const c of input.candidates) {
    if (c.storeId !== input.storeId || c.slotId !== input.slotId || c.branchId !== input.branchId || c.kind !== input.expectedKind || !isStableId(c.id, c.kind)) continue;
    const by = explicitId ? (c.id === term ? 'id' : null) : c.name.trim() === term ? 'name' : c.aliases.some(a => a.trim() === term) ? 'alias' : null;
    if (!by) continue;
    const old = matches.get(c.id);
    if (old && old.archived !== c.archived) throw new Error('Conflicting lifecycle for identity');
    if (!old || (by === 'name' && old.matchedBy === 'alias')) matches.set(c.id, { matchedBy: by, archived: c.archived });
  }
  const ids = [...matches.keys()].sort();
  if (ids.length > 1) return { status: 'ambiguous', candidateIds: ids, raw, source };
  if (!ids.length) return { status: 'unknown', raw, source };
  const match = matches.get(ids[0])!;
  if (match.archived && input.lifecycle === 'active') return { status: 'archived', candidateIds: ids, raw, source };
  return { status: 'resolved', id: ids[0], ...match, raw, source };
}
