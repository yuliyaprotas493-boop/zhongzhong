import { countedSha as series, sha256 } from '../random/sha256';
import type { IdentityKind, StableId } from '../../types';
import { IDENTITY_KINDS, isStableId } from './id';

export interface LegacySource { readonly kind: IdentityKind; readonly sourceFingerprint: string; readonly position: readonly string[] | null; readonly migrationVersion: string; readonly identityKnown: boolean; readonly legacyId?: string; readonly originalSlotId?: string; readonly parserVersion?: string }
export type BackfillResult = { status: 'mapped'; id: StableId; fullHash: string; source: LegacySource; sourceAlias?: string } | { status: 'quarantined'; reason: string; source: LegacySource };
const encoder = new TextEncoder();
/** UTF-8 bytes, each field prefixed by an unsigned big-endian 32-bit byte length. */
function encode(fields: readonly string[]): Uint8Array<ArrayBuffer> {
  const chunks = fields.map(s => encoder.encode(s));
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + 4 + c.length, 0));
  const view = new DataView(bytes.buffer); let offset = 0;
  for (const chunk of chunks) { view.setUint32(offset, chunk.length); offset += 4; bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}
export async function backfillLegacyId(source: LegacySource): Promise<BackfillResult> {
  const snapshot: LegacySource = { ...source, position: source.position === null ? null : [...source.position] };
  const quarantine = (reason: string): BackfillResult => ({ status: 'quarantined', reason, source: snapshot });
  if (!IDENTITY_KINDS.includes(source.kind) || !source.sourceFingerprint?.trim() || !source.migrationVersion?.trim() || !source.identityKnown || !source.position?.length || source.position.some(x => typeof x !== 'string' || !x.trim())) return quarantine('Missing reliable source position or identity');
  if (isStableId(source.legacyId) && !isStableId(source.legacyId, source.kind)) return quarantine('Existing stable ID has a different kind');
  const digest = sha256(encode(['wanshi-legacy-id-v1', source.kind, source.sourceFingerprint, String(source.position.length), ...source.position, source.migrationVersion]));
  const fullHash = Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
  return mapped(source, snapshot, fullHash);
}

function mapped(source: LegacySource, snapshot: LegacySource, fullHash: string): BackfillResult {
  const h = fullHash.slice(0, 32);
  const id: StableId = isStableId(source.legacyId, source.kind) ? source.legacyId : `w1:${source.kind}:${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20,32)}`;
  return { status: 'mapped', id, fullHash, source: snapshot, ...(source.legacyId && source.legacyId !== id ? { sourceAlias: source.legacyId } : {}) };
}

/** Detect collisions and non-bijective legacy aliases across a migration set. */
export async function backfillLegacyBatch(sources: readonly LegacySource[]): Promise<BackfillResult[]> {
  const results = await Promise.all(sources.map(backfillLegacyId));
  return checkConflicts(results);
}

// If a key has more than one target, every member conflicts with at least one
// other member, including repeats of the first. Keep the verdict group-wide.
function checkConflicts(results: BackfillResult[]): BackfillResult[] {
  type Index = Map<string, string | null>;
  const ids: Index = new Map();
  const aliases = new Map<string, Index>();
  const observe = (map: Index, key: string, value: string) => {
    const prior = map.get(key);
    map.set(key, prior === undefined || prior === value ? value : null);
  };
  // Identity kinds are a closed enum without '/'. Preserve alias identity as a map key.
  const scope = (s: LegacySource) => s.kind + '/' + s.sourceFingerprint;
  for (const r of results) {
    if (r.status !== 'mapped') continue;
    observe(ids, r.id, r.source.kind + '/' + r.fullHash);
    if (r.sourceAlias !== undefined) {
      const key = scope(r.source);
      let refs = aliases.get(key);
      if (!refs) aliases.set(key, refs = new Map());
      observe(refs, r.sourceAlias, r.id);
    }
  }
  return results.map(r => r.status === 'mapped' && (ids.get(r.id) === null ||
    (r.sourceAlias !== undefined && aliases.get(scope(r.source))!.get(r.sourceAlias) === null))
    ? { status: 'quarantined', reason: 'Identity collision or non-bijective source alias', source: r.source }
    : r);
}
 
// The migration scanner owns these local, detached records until it awaits this
// call. Only a dense message prefix has a shared identity encoding. Gaps and
// every other record still use the original validation/derivation path.
export async function backfillMigrationBatch(sources: readonly LegacySource[]): Promise<BackfillResult[]> {
  const first = sources[0], slotId = first?.position?.[0];
  if (!slotId?.trim() || !first.sourceFingerprint.trim() || !first.migrationVersion.trim())
    return backfillLegacyBatch(sources);
  let n = 0;
  for (const r of sources) {
    const p = r.position;
    if (r.kind !== 'message' || !r.identityKnown || r.legacyId !== undefined || !p || p.length !== 3 ||
        p[0] !== slotId || p[1] !== 'messages' || p[2] !== String(n) ||
        r.sourceFingerprint !== first.sourceFingerprint || r.migrationVersion !== first.migrationVersion) break;
    n++;
  }
  if (!n) return backfillLegacyBatch(sources);
  const prefix = encode(['wanshi-legacy-id-v1', 'message', first.sourceFingerprint, '3', slotId, 'messages']);
  const suffix = encode([first.migrationVersion]);
  const hashes = series(prefix, suffix, n);
  const results = hashes.map((hash, i) => mapped(sources[i], sources[i], hash));
  for (const row of await Promise.all(sources.slice(n).map(backfillLegacyId))) results.push(row);
  return checkConflicts(results);
}
