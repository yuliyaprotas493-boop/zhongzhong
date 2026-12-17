/**
 * Root world seed for the game PRNG.
 *
 * C2-W2: the seed now follows the save slot. Every slot has exactly one seed,
 * derived deterministically from the slot identity (storeId + slotId) and
 * persisted in GameState.worldSeed (see types.ts). The derivation is NOT a
 * claim about what the slot's seed "used to be": for legacy slots it is a new
 * deterministic assignment that only governs draws after the backfill; draws
 * made in the global-seed era are not retroactively reproducible per slot.
 *
 * Resolution order for a draw that does not pass an explicit worldSeed:
 *   1. test/integration override (setWorldSeed)
 *   2. the active slot's bound seed (storage.ts binds it on slot activation)
 *   3. the legacy global localStorage key (slot-less contexts only: bare
 *      states in tests, draws before any slot is active)
 * The legacy global key is KEPT by decision (W-C2-CLEANUP, 2026-12-11), not
 * deleted: the flip preconditions (migration strategy F-4) are NOT met yet.
 * Still load-bearing today: slot-less draws (bare states in tests, draws
 * before any slot is active) fall back to this key — deleting it now would
 * break those draws or force a fabricated seed, which the seed rules forbid.
 *
 * Flip preconditions still open (checked 2026-12-11, none met):
 *   1. Production slots are NOT migrated: execute is not yet the sole entry;
 *      the old write ports (storage.saveState / persistSaves / saveTurnCandidate)
 *      are still public and live, so the v1 JSON path is still the live path.
 *   2. The W3 flip checklist is not green: no slot has been through
 *      archive.migrate in production, and the seal-off registry
 *      (strategy §2, W3 deliverable) does not exist yet.
 *   3. Slot-less draw contexts still exist (bare-state tests, draws before
 *      any slot activation); there is no gate yet that refuses a draw with
 *      no active slot.
 * Deletion checklist for the flip wave (do all of these, in order):
 *   a. Confirm every production slot is migrated (v2 record exists, revision
 *      is a number) and the old write ports are deleted (grep: saveState /
 *      persistSaves / saveTurnCandidate exports are gone outside the gate).
 *   b. Confirm no slot-less draw remains: every draw site runs with an
 *      active slot bound, or the gate refuses slot-less draws explicitly
 *      instead of silently falling back.
 *   c. Delete the key + the fallback branch in getWorldSeed() + the
 *      setItem() write in the fresh-seed branch, and update the tests that
 *      pin the fallback (tests/randomSeedCleanup.test.ts C-07).
 *   d. Re-run the full suite + vue-tsc; a slot-less draw must then fail
 *      loudly, never silently mint a seed.
 * Until then the key stays, and resetWorldSeed() deliberately does NOT
 * delete the persisted key.
 */
import { sha256 } from './sha256';

const WORLD_SEED_KEY = 'wanshi.worldSeed.v1';
/** Store constant for slot-seed derivation (single store, see saveIdb STORE_ID). */
const SLOT_SEED_STORE_ID = 'wanshi';

let override: string | null = null;
let cached: string | null = null;

/** In-memory slot → seed cache. The seed itself lives in GameState.worldSeed. */
const slotSeeds = new Map<string, string>();
let activeSlotId: string | null = null;

/** Test/integration injection point. Pass null to clear the override. */
export function setWorldSeed(seed: string | null): void {
  override = seed;
  cached = seed;
}

/**
 * Deterministic per-slot seed (v1): SHA-256 over length-prefixed fields
 * ['wanshi-slot-seed-v1', storeId, slotId], rendered as 64 hex chars.
 * Same slot id → same seed, always; different slot id → different seed.
 * New slots get a fresh seed for free because their id is a fresh random
 * UUID (createStableId('save')); legacy slots get a stable seed from their
 * existing id, no random fabrication involved. The seed is never re-drawn
 * for an existing slot: callers only fill it when GameState.worldSeed is
 * missing, never overwrite a stored one.
 */
export function deriveSlotSeed(slotId: string, storeId: string = SLOT_SEED_STORE_ID): string {
  if (typeof slotId !== 'string' || !slotId) throw new RangeError('deriveSlotSeed needs a slot id');
  const encoder = new TextEncoder();
  const fields = ['wanshi-slot-seed-v1', storeId, slotId].map(s => encoder.encode(s));
  const size = fields.reduce((sum, field) => sum + 4 + field.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length, false); offset += 4;
    bytes.set(field, offset); offset += field.length;
  }
  return Array.from(sha256(bytes), b => b.toString(16).padStart(2, '0')).join('');
}

/** Seed for a slot: cached value, else the deterministic derivation. */
export function getSlotSeed(slotId: string): string {
  const known = slotSeeds.get(slotId);
  if (known) return known;
  const derived = deriveSlotSeed(slotId);
  slotSeeds.set(slotId, derived);
  return derived;
}

/** Bind a slot's seed (from its stored GameState.worldSeed, or derived) and make it active. */
export function bindSlotSeed(slotId: string, seed: string): void {
  if (typeof slotId !== 'string' || !slotId) throw new RangeError('bindSlotSeed needs a slot id');
  if (typeof seed !== 'string' || !seed) throw new RangeError('bindSlotSeed needs a seed');
  slotSeeds.set(slotId, seed);
  activeSlotId = slotId;
}

/** Make a slot active, deriving its seed when nothing was bound yet. */
export function setActiveSlotSeed(slotId: string): string {
  const seed = getSlotSeed(slotId);
  activeSlotId = slotId;
  return seed;
}

/** Currently active slot id, if any. */
export function getActiveSlotId(): string | null {
  return activeSlotId;
}

/** Clear the slot binding only (tests / storage reset). Does not touch the override. */
export function clearSlotSeedBinding(): void {
  slotSeeds.clear();
  activeSlotId = null;
}

/**
 * 新世界独立熵种子：32 字节安全随机 + v2 前缀，与槽号无关——知道槽号
 * 算不出种子。旧档已有种子（含派生值）一律保留不轮换；缺失的旧档仍走
 * deriveSlotSeed 确定性回填。抽取侧把种子当不透明串，前缀不影响派生。
 */
export function mintFreshWorldSeed(): string {
  const bytes = new Uint8Array(32);
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('secure random unavailable: refusing to fabricate a world seed');
  }
  cryptoApi.getRandomValues(bytes);
  return 'v2:' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function getWorldSeed(): string {
  if (override !== null) return override;
  if (activeSlotId !== null) return getSlotSeed(activeSlotId);
  if (cached !== null) return cached;
  try {
    const stored = typeof localStorage !== 'undefined' ? localStorage.getItem(WORLD_SEED_KEY) : null;
    if (stored) { cached = stored; return stored; }
  } catch { /* storage unavailable: fall through to a fresh in-memory seed */ }
  const bytes = new Uint8Array(32);
  // Fail closed: no Math.random/time fallback is ever used as a seed.
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('secure random unavailable: refusing to fabricate a world seed');
  }
  cryptoApi.getRandomValues(bytes);
  const created = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  cached = created;
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(WORLD_SEED_KEY, created); } catch { /* in-memory only */ }
  return created;
}

/** Clears the override, the cache and the slot binding (tests). Does not delete the persisted key. */
export function resetWorldSeed(): void {
  override = null;
  cached = null;
  clearSlotSeedBinding();
}
