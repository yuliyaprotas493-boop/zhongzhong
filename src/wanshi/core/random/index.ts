/**
 * PCG-XSH-RR 64/32, ported from pcg-c-basic/pcg_basic.c.
 * Copyright 2014 Melissa O'Neill, Apache License 2.0; see PCG-LICENSE.txt.
 * https://github.com/imneme/pcg-c-basic
 * Changed: TypeScript BigInt arithmetic explicitly wraps to 64/32 bits.
 * Not a cryptographic random generator.
 */
import { sha256 } from './sha256';

export const STREAMS = ['character', 'talent', 'combat', 'economy', 'world-event', 'exploration', 'relationship-event', 'narrative', 'cosmetic'] as const;
export type StreamId = typeof STREAMS[number];
const MASK64 = (1n << 64n) - 1n;
const MASK32 = (1n << 32n) - 1n;
const U32 = 0x100000000;

export class Pcg32 {
  private state = 0n;
  private readonly increment: bigint;
  constructor(initstate: bigint, initseq: bigint) {
    if (initstate < 0n || initstate > MASK64 || initseq < 0n || initseq > MASK64) throw new RangeError('seed must be uint64');
    this.increment = ((initseq << 1n) | 1n) & MASK64;
    this.nextUint32();
    this.state = (this.state + initstate) & MASK64;
    this.nextUint32();
  }
  nextUint32(): number {
    const oldstate = this.state;
    this.state = (oldstate * 6364136223846793005n + this.increment) & MASK64;
    const xorshifted = Number((((oldstate >> 18n) ^ oldstate) >> 27n) & MASK32);
    const rot = Number(oldstate >> 59n);
    return ((xorshifted >>> rot) | (xorshifted << ((-rot) & 31))) >>> 0;
  }
}

/** Version 1 canonical encoding: domain and six fields as UTF-8, each prefixed with uint32 BE byte length. */
function seedBytes(worldSeed: string, streamId: StreamId, eventId: string, attemptId: string, branchId: string, conditionKey: string): Uint8Array<ArrayBuffer> {
  if (!STREAMS.includes(streamId)) throw new RangeError('unknown stream');
  const encoder = new TextEncoder();
  const fields = ['wanshi-random-seed-v1', worldSeed, streamId, eventId, attemptId, branchId, conditionKey].map(s => encoder.encode(s));
  const size = fields.reduce((sum, field) => sum + 4 + field.length, 0);
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  let offset = 0;
  for (const field of fields) {
    view.setUint32(offset, field.length, false); offset += 4;
    bytes.set(field, offset); offset += field.length;
  }
  return bytes;
}

/** Version 1: SHA-256 first 16 bytes as two uint64 BE values for PCG initstate and initseq. */
export async function deriveSeed(worldSeed: string, streamId: StreamId, eventId: string, attemptId: string, branchId: string, conditionKey: string): Promise<{ initstate: bigint; initseq: bigint }> {
  const digest = new DataView(sha256(seedBytes(worldSeed, streamId, eventId, attemptId, branchId, conditionKey)).buffer);
  return { initstate: digest.getBigUint64(0, false), initseq: digest.getBigUint64(8, false) };
}

/** Same derivation as deriveSeed, synchronously, for the synchronous game call sites. */
export function deriveSeedSync(worldSeed: string, streamId: StreamId, eventId: string, attemptId: string, branchId: string, conditionKey: string): { initstate: bigint; initseq: bigint } {
  const digest = new DataView(sha256(seedBytes(worldSeed, streamId, eventId, attemptId, branchId, conditionKey)).buffer);
  return { initstate: digest.getBigUint64(0, false), initseq: digest.getBigUint64(8, false) };
}

/** New root material only; fail closed when secure randomness is unavailable. */
export function createWorldSeed(): string {
  const bytes = new Uint8Array(32);
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('secure random unavailable: refusing to fabricate a world seed');
  }
  cryptoApi.getRandomValues(bytes);
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

/** Returns [0, bound), consuming as many uint32 words as rejection requires. */
export function uniformInt(next: () => number, bound: number): number {
  if (!Number.isInteger(bound) || bound < 1 || bound > U32) throw new RangeError('bound must be 1..2^32');
  const threshold = U32 % bound;
  for (;;) {
    const value = next();
    if (!Number.isInteger(value) || value < 0 || value >= U32) throw new RangeError('source must return uint32');
    if (value >= threshold) return value % bound;
  }
}

/** Validate only; does not define or change any gameplay sampling policy. */
export function validateDistribution<T>(candidates: readonly T[], weights: readonly number[]): number {
  if (!candidates.length || candidates.length !== weights.length) throw new RangeError('empty or mismatched distribution');
  let total = 0;
  for (const weight of weights) {
    if (!Number.isFinite(weight) || weight < 0) throw new RangeError('invalid weight');
    total += weight;
  }
  if (!Number.isFinite(total) || total <= 0) throw new RangeError('invalid total weight');
  return total;
}
