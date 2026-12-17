import { createStableId } from '../ids/id';
import { isCharacterId, type CharacterId } from './ids';
import { requireProvenance, requireText, type Provenance } from './common';
import type { FactMaterial } from './materials';

/**
 * Per-person cognition. Default deny: a person knows nothing unless they hold a
 * record. Unknown, rumor and misbelief remain that person's cognition and are
 * never promoted to world facts by these views.
 */
export type CognitionKind = 'knowledge' | 'belief' | 'suspicion' | 'rumor' | 'misbelief';

export type CognitionVisibility =
  | { readonly kind: 'private' }
  | { readonly kind: 'shared'; readonly with: readonly CharacterId[] }
  | { readonly kind: 'public' };

export interface CognitionRecord {
  readonly id: string;
  readonly personId: CharacterId;
  readonly eventId: string;
  readonly knownContent: string;
  readonly learnedFrom: Provenance;
  /** null means unknown; never fabricate a time. */
  readonly learnedAt: string | null;
  readonly ownUnderstanding: string;
  readonly visibility: CognitionVisibility;
  readonly kind: CognitionKind;
}

export interface LearnInput {
  readonly personId: CharacterId;
  readonly eventId: string;
  readonly knownContent: string;
  readonly learnedFrom: Provenance;
  readonly learnedAt?: string | null;
  readonly ownUnderstanding?: string;
  readonly visibility?: CognitionVisibility;
  readonly kind?: CognitionKind;
}

function requireVisibility(value: CognitionVisibility): CognitionVisibility {
  if (value.kind === 'private' || value.kind === 'public') return value;
  if (value.kind !== 'shared' || !Array.isArray(value.with)) throw new Error('Invalid cognition visibility');
  for (const id of value.with) if (!isCharacterId(id)) throw new Error('Invalid visibility character ID');
  return { kind: 'shared', with: [...new Set(value.with)].sort() };
}

export function learn(records: readonly CognitionRecord[], input: LearnInput): { records: readonly CognitionRecord[]; record: CognitionRecord } {
  if (!isCharacterId(input.personId)) throw new Error('Invalid person ID');
  const record: CognitionRecord = {
    id: createStableId('entry'),
    personId: input.personId,
    eventId: requireText(input.eventId, 'event ID'),
    knownContent: requireText(input.knownContent, 'known content'),
    learnedFrom: requireProvenance(input.learnedFrom),
    learnedAt: input.learnedAt ?? null,
    ownUnderstanding: input.ownUnderstanding ?? '',
    visibility: requireVisibility(input.visibility ?? { kind: 'private' }),
    kind: input.kind ?? 'knowledge',
  };
  return { records: [...records, record], record };
}

export function holdsCognition(records: readonly CognitionRecord[], personId: CharacterId, eventId: string): boolean {
  return records.some(record => record.personId === personId && record.eventId === eventId);
}

export function canViewCognition(viewer: CharacterId, record: CognitionRecord): boolean {
  if (viewer === record.personId) return true;
  if (record.visibility.kind === 'public') return true;
  if (record.visibility.kind === 'shared') return record.visibility.with.includes(viewer);
  return false;
}

export interface PersonCognitionView {
  readonly personId: CharacterId;
  readonly held: readonly CognitionRecord[];
  readonly omniscient: false;
}

/** Only what this person holds. Someone else's "public" record does not grant held knowledge. */
export function buildPersonView(records: readonly CognitionRecord[], personId: CharacterId): PersonCognitionView {
  return { personId, held: records.filter(record => record.personId === personId), omniscient: false };
}

export interface PlayerViewInput {
  readonly playerPersonId: CharacterId | null;
  readonly records: readonly CognitionRecord[];
  readonly facts: readonly FactMaterial[];
}

export interface PlayerView {
  readonly viewer: 'player';
  readonly personId: CharacterId | null;
  readonly held: readonly CognitionRecord[];
  readonly publicRecords: readonly CognitionRecord[];
  readonly facts: readonly FactMaterial[];
  readonly omniscient: false;
}

export function buildPlayerView(input: PlayerViewInput): PlayerView {
  const held = input.playerPersonId ? input.records.filter(record => record.personId === input.playerPersonId) : [];
  const publicRecords = input.records.filter(record => record.visibility.kind === 'public' && record.personId !== input.playerPersonId);
  const knownEvents = new Set([...held, ...publicRecords].map(record => record.eventId));
  return {
    viewer: 'player', personId: input.playerPersonId, held, publicRecords,
    facts: input.facts.filter(fact => knownEvents.has(fact.event.eventId)),
    omniscient: false,
  };
}

export interface AuthorView {
  readonly viewer: 'author';
  readonly authoring: true;
  /** Authoring material must never be injected into a character's or player's in-world knowledge. */
  readonly inWorldKnowledge: false;
  readonly records: readonly CognitionRecord[];
  readonly facts: readonly FactMaterial[];
}

export function buildAuthorView(input: { records: readonly CognitionRecord[]; facts: readonly FactMaterial[] }): AuthorView {
  return { viewer: 'author', authoring: true, inWorldKnowledge: false, records: [...input.records], facts: [...input.facts] };
}
