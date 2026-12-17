/**
 * Seeded draw helper wired into the game call sites.
 *
 * It only replaces the random source: candidate pools, filtering, de-duplication
 * and fallback rules stay in the callers, and every draw here is uniform over
 * the given candidates (the existing equal-probability semantics).
 * Outcomes are returned in memory with committed:false; persistence is the
 * job of commitRandomOutcome (core/random/commit.ts), which only flips the
 * flag after a submit function reports committed/duplicate.
 */
import { Pcg32, deriveSeedSync, uniformInt, validateDistribution, type StreamId } from './index';
import { getWorldSeed } from './worldSeed';

export const ALGORITHM_VERSION = 1;

export interface DrawDistribution<T> {
  candidates: T[];
  weights: number[];
}

export interface RandomOutcome<T> {
  eventId: string;
  streamId: StreamId;
  attemptId: string;
  algorithmVersion: number;
  ruleVersion: string;
  distribution: DrawDistribution<T>;
  /** Accepted raw uint32 from PCG (the value the index was taken from). */
  sampledValue: number;
  outcome: T;
  /** Revision token of the state this outcome belongs to; 'unverified' until C1 supplies a real one. */
  stateRevision: string;
  /**
   * False when the draw only happened in memory. Only commitRandomOutcome
   * (core/random/commit.ts) may flip it to true, and only after the submit
   * function it was given reports committed/duplicate. drawUniform itself
   * never claims a commit.
   */
  committed: boolean;
}

export interface SeedOptions {
  streamId: StreamId;
  eventId: string;
  attemptId?: string;
  branchId?: string;
  conditionKey?: string;
  worldSeed?: string;
}

export interface DrawOptions<T> extends SeedOptions {
  candidates: readonly T[];
  /** Reserved for a later weighted wave; this wave accepts only uniform weights. */
  weights?: readonly number[];
  ruleVersion?: string;
  stateRevision?: string;
}

/** Independent PCG stream for one event attempt; no other stream can affect it. */
export function eventRng(options: SeedOptions): Pcg32 {
  const seed = deriveSeedSync(
    options.worldSeed ?? getWorldSeed(),
    options.streamId,
    options.eventId,
    options.attemptId ?? '0',
    options.branchId ?? 'main',
    options.conditionKey ?? '',
  );
  return new Pcg32(seed.initstate, seed.initseq);
}

export function drawUniform<T>(options: DrawOptions<T>): RandomOutcome<T> {
  const candidates = [...options.candidates];
  const weights = options.weights ? [...options.weights] : candidates.map(() => 1);
  validateDistribution(candidates, weights);
  if (!weights.every(weight => weight === 1)) throw new RangeError('weighted draws are not wired in this wave');

  const rng = eventRng(options);
  let sampledValue = 0;
  const index = uniformInt(() => (sampledValue = rng.nextUint32()), candidates.length);

  return {
    eventId: options.eventId,
    streamId: options.streamId,
    attemptId: options.attemptId ?? '0',
    algorithmVersion: ALGORITHM_VERSION,
    ruleVersion: options.ruleVersion ?? 'unversioned',
    distribution: { candidates, weights },
    sampledValue,
    outcome: candidates[index],
    stateRevision: options.stateRevision ?? 'unverified',
    committed: false,
  };
}
