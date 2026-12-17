/**
 * Identifier path of the random core: system secure randomness only.
 * Separate from the game PRNG (identifiers are not gameplay draws).
 * Fails closed when secure randomness is unavailable; never falls back to
 * Math.random or a timestamp disguise.
 */
export function secureToken(prefix = ''): string {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('secure random unavailable: refusing to fabricate an identifier');
  }
  const bytes = new Uint8Array(8);
  cryptoApi.getRandomValues(bytes);
  return prefix + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Secure UUID v4. randomUUID only exists in secure contexts, while
 * getRandomValues is available much more widely (including plain-http LAN
 * pages) — format the UUID from secure bytes instead of failing there.
 * Still fails closed when no secure randomness exists at all.
 */
export function secureUuid(): string {
  const cryptoApi = globalThis.crypto as (Crypto & { randomUUID?: () => string }) | undefined;
  try {
    if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return cryptoApi.randomUUID();
  } catch { /* fall through to formatting from secure bytes */ }
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('secure random unavailable: refusing to fabricate an identifier');
  }
  const bytes = new Uint8Array(16);
  cryptoApi.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** Prefixed secure UUID; the prefix is always kept (callers parse it back). */
export function secureUuidOrToken(prefix = ''): string {
  return prefix + secureUuid();
}
