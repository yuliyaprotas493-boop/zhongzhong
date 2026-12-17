import type { IdentityScope } from '../../types';
import { createStableId } from '../ids/id';
import { resolveEntity, type IdentityCandidate, type Resolution } from '../ids/resolve';
import { isCharacterId, issueCharacterId, type CharacterId } from './ids';
import { initialLife, type LifeState } from './lifecycle';
import { isConfirmationProvenance, requireProvenance, requireText, type Provenance } from './common';

/**
 * The identity book: program-issued IDs, names as sourced attributes, and
 * unresolved name references that are only linked after confirmation.
 */
export type NameKind = 'birth' | 'courtesy' | 'alias' | 'title' | 'epithet' | 'changed';

export interface NameValidity {
  readonly fromEventId: string | null;
  readonly toEventId: string | null;
}

export interface NameRecord {
  readonly id: string;
  readonly value: string;
  readonly kind: NameKind;
  readonly source: Provenance;
  readonly validity: NameValidity;
  readonly knownBy: readonly CharacterId[];
}

export interface PersonRecord {
  readonly id: CharacterId;
  readonly names: readonly NameRecord[];
  readonly life: LifeState;
  /** null means unknown; there is no reliable game-time source to fabricate one. */
  readonly createdAt: string | null;
}

export interface UnresolvedNameReference {
  readonly id: string;
  readonly rawName: string;
  readonly source: Provenance;
  readonly status: 'open' | 'linked';
  readonly linkedTo?: CharacterId;
  readonly linkEvidence?: Provenance;
}

export interface CharacterRegistry {
  readonly revision: number;
  readonly people: Readonly<Record<string, PersonRecord>>;
  readonly unresolved: readonly UnresolvedNameReference[];
}

export function createRegistry(): CharacterRegistry {
  return { revision: 0, people: {}, unresolved: [] };
}

function requireKnownBy(ids: readonly CharacterId[] | undefined): CharacterId[] {
  const list = ids ?? [];
  for (const id of list) if (!isCharacterId(id)) throw new Error('Invalid knowledge scope character ID');
  return [...new Set(list)].sort();
}

function makeName(input: { value: string; kind: NameKind; source: Provenance; fromEventId?: string | null; knownBy?: readonly CharacterId[] }): NameRecord {
  const source = requireProvenance(input.source);
  if (input.kind === 'alias' && !isConfirmationProvenance(source)) throw new Error('化名与真实身份的关联只有确认后建立');
  return {
    id: createStableId('entry'),
    value: requireText(input.value, 'name'),
    kind: input.kind,
    source,
    validity: { fromEventId: input.fromEventId ?? null, toEventId: null },
    knownBy: requireKnownBy(input.knownBy),
  };
}

export interface RegisterPersonInput {
  readonly name: string;
  readonly kind?: NameKind;
  readonly source: Provenance;
  readonly knownBy?: readonly CharacterId[];
  readonly fromEventId?: string | null;
}

export interface RegisteredPerson {
  readonly registry: CharacterRegistry;
  readonly person: PersonRecord;
}

/** There is no ID parameter: the caller (including a model) cannot choose or rewrite an ID. */
export function registerPerson(registry: CharacterRegistry, input: RegisterPersonInput): RegisteredPerson {
  let id = issueCharacterId();
  while (registry.people[id]) id = issueCharacterId();
  const person: PersonRecord = {
    id,
    names: [makeName({ value: input.name, kind: input.kind ?? 'birth', source: input.source, fromEventId: input.fromEventId, knownBy: input.knownBy })],
    life: initialLife(),
    createdAt: null,
  };
  return {
    registry: { ...registry, revision: registry.revision + 1, people: { ...registry.people, [id]: person } },
    person,
  };
}

export interface AddNameInput {
  readonly name: string;
  readonly kind: NameKind;
  readonly source: Provenance;
  readonly knownBy?: readonly CharacterId[];
  readonly fromEventId?: string | null;
}

/** Renaming appends a sourced record under the same ID; old records are kept. */
export function addName(registry: CharacterRegistry, personId: CharacterId, input: AddNameInput): CharacterRegistry {
  const person = registry.people[personId];
  if (!person) throw new Error('Unknown character ID');
  const name = makeName({ value: input.name, kind: input.kind, source: input.source, fromEventId: input.fromEventId, knownBy: input.knownBy });
  return {
    ...registry,
    revision: registry.revision + 1,
    people: { ...registry.people, [personId]: { ...person, names: [...person.names, name] } },
  };
}

export function registerUnresolvedName(registry: CharacterRegistry, input: { rawName: string; source: Provenance }): { registry: CharacterRegistry; reference: UnresolvedNameReference } {
  const reference: UnresolvedNameReference = {
    id: createStableId('entry'),
    rawName: requireText(input.rawName, 'unresolved name'),
    source: requireProvenance(input.source),
    status: 'open',
  };
  return { registry: { ...registry, revision: registry.revision + 1, unresolved: [...registry.unresolved, reference] }, reference };
}

/**
 * Linking an alias to a real identity requires explicit confirmation evidence.
 * This never merges two person records; it only attaches a name to one ID.
 */
export function confirmAlias(registry: CharacterRegistry, personId: CharacterId, referenceId: string, evidence: Provenance): CharacterRegistry {
  const person = registry.people[personId];
  if (!person) throw new Error('Unknown character ID');
  const index = registry.unresolved.findIndex(reference => reference.id === referenceId);
  if (index < 0) throw new Error('Unknown unresolved name reference');
  const reference = registry.unresolved[index];
  if (reference.status !== 'open') throw new Error('Name reference is already linked');
  const source = requireProvenance(evidence);
  if (!isConfirmationProvenance(source)) throw new Error('化名与真实身份的关联只有确认后建立');
  const name = makeName({ value: reference.rawName, kind: 'alias', source, knownBy: [personId] });
  return {
    ...registry,
    revision: registry.revision + 1,
    people: { ...registry.people, [personId]: { ...person, names: [...person.names, name] } },
    unresolved: registry.unresolved.map((item, i) => i === index ? { ...item, status: 'linked' as const, linkedTo: personId, linkEvidence: source } : item),
  };
}

export function primaryName(person: PersonRecord): string {
  for (let i = person.names.length - 1; i >= 0; i--) {
    const name = person.names[i];
    if (name.kind === 'birth' || name.kind === 'changed') return name.value;
  }
  return person.names[0]?.value ?? '';
}

export function allNames(person: PersonRecord): string[] {
  return [...new Set(person.names.map(name => name.value))];
}

/** Exact matching through C3 resolution. Same names stay ambiguous; nothing is merged. */
export function resolveCharacterReference(registry: CharacterRegistry, scope: IdentityScope, raw: string): Resolution {
  const candidates: IdentityCandidate[] = Object.values(registry.people).map(person => ({
    ...scope,
    kind: 'person',
    id: person.id,
    name: primaryName(person),
    aliases: allNames(person).filter(name => name !== primaryName(person)),
    archived: person.life.status === 'dead',
  }));
  return resolveEntity({
    ...scope, expectedKind: 'person', raw,
    source: { kind: 'character-registry' },
    strategyVersion: 'exact-v1', lifecycle: 'active', candidates,
  });
}

/**
 * Wiring-scope resolution (C11 接线): the registry lives inside one save's
 * tujian object, and GameState carries no save-envelope scope, so callers
 * resolve against a fixed local scope. All candidates share it, so resolution
 * within one save is exact; cross-slot scoping is NOT distinguished here —
 * that needs the real slot envelope threaded through (next wave, types.ts).
 */
export const LOCAL_IDENTITY_SCOPE: IdentityScope = { storeId: 'w1', slotId: null, branchId: null };

export function resolvePersonByName(registry: CharacterRegistry, raw: string): Resolution {
  return resolveCharacterReference(registry, LOCAL_IDENTITY_SCOPE, raw);
}

export function updateLife(registry: CharacterRegistry, personId: CharacterId, life: LifeState): CharacterRegistry {
  const person = registry.people[personId];
  if (!person) throw new Error('Unknown character ID');
  return { ...registry, revision: registry.revision + 1, people: { ...registry.people, [personId]: { ...person, life } } };
}
