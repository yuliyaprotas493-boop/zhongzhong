/** Request-local projections only. A source locator does not itself prove a claim. */
export type Trust = 'Confirmed' | 'Supported Inference' | 'Hypothesis' | 'Unknown';
export type Cognition = 'truth' | 'knowledge' | 'belief' | 'suspicion' | 'rumor' | 'misbelief' | 'unknown';
export interface SourceRef { sourceType: string; sourceRef: string; revision: string; visibility: 'visible' | 'hidden' | 'unknown'; verification: 'verified' | 'unverified' | 'unknown'; }
export interface Claim { id: string; proposition: string; subject: string; perspective: string; trust: Trust; evidence: readonly SourceRef[]; counterEvidence: readonly SourceRef[]; generatedAt: string; scope: string; invalidated: boolean; cognition?: Cognition; }
export interface MemoryRef extends SourceRef { kind: string; fingerprint: string; trust: Trust; resolution: 'resolved' | 'unresolved'; delivery: 'unknown' | 'injected' | 'missing'; }
export interface SourcedRef { id: string; source: SourceRef; }
export interface SituationInput {
  saveId: string | null; turnId: { id: string; kind: 'logical' | 'attempt-local' }; revision: number;
  playerIntent: { raw: string; source: SourceRef | null; classification: 'explicit' | 'inferred' | 'unknown'; confidence: 'C0' | 'C1' | 'C2' | 'C3'; interpretation?: string };
  constraints?: readonly (SourcedRef & { text?: string; kind?: 'hook' | 'promise' })[]; activeEvents?: readonly (SourcedRef & { status: string; summary?: string; origin?: 'auto' | 'ai' })[];
  relevantMemoryRefs?: readonly MemoryRef[]; availableCapabilities?: readonly (SourcedRef & { scope: string })[];
  /** REPORT-221：装配面预截未列数（事件/未了结/能力超帽），快照尾行明说，不静默。 */
  omitted?: { constraints?: number; activeEvents?: number; availableCapabilities?: number };
}
export interface Situation extends SituationInput {
  worldId: SourceRef | null; sceneType: { value: string; source: SourceRef } | null; worldTime: SourceRef | null;
  activeEntities: readonly (SourcedRef & { relation: 'mentioned' | 'related' | 'confirmed-present' })[];
  activeGoals: readonly (SourcedRef & { subject: string; trust: Trust })[];
  unresolvedDecisions: readonly SourcedRef[];
  coverage: 'unknown';
}
const usable = (source: SourceRef | null): source is SourceRef => !!source && !!source.sourceType && !!source.sourceRef && !!source.revision && source.visibility === 'visible';
/** Callers supply verified locators and a scoped projection, not a mutable GameState. */
export function assembleSituation(input: SituationInput): Situation {
  const filter = <T extends SourcedRef>(items: readonly T[] | undefined): T[] => (items ?? []).filter(x => !!x.id && usable(x.source)).map(x => structuredClone(x));
  const source = usable(input.playerIntent.source) ? structuredClone(input.playerIntent.source) : null;
  const playerIntent = source ? structuredClone(input.playerIntent) : { raw: '', source: null, classification: 'unknown' as const, confidence: 'C0' as const };
  return { saveId: input.saveId || null, turnId: { ...input.turnId }, revision: input.revision, playerIntent,
    constraints: filter(input.constraints), activeEvents: filter(input.activeEvents),
    relevantMemoryRefs: (input.relevantMemoryRefs ?? []).filter(x => usable(x) && !!x.fingerprint && x.resolution === 'resolved').map(x => ({ ...x, delivery: 'unknown' as const })),
    availableCapabilities: filter(input.availableCapabilities),
    omitted: { constraints: Number.isFinite(input.omitted?.constraints) ? Math.max(0, Math.floor(input.omitted!.constraints!)) : 0, activeEvents: Number.isFinite(input.omitted?.activeEvents) ? Math.max(0, Math.floor(input.omitted!.activeEvents!)) : 0, availableCapabilities: Number.isFinite(input.omitted?.availableCapabilities) ? Math.max(0, Math.floor(input.omitted!.availableCapabilities!)) : 0 },
    worldId: null, sceneType: null, worldTime: null,
    activeEntities: [], activeGoals: [], unresolvedDecisions: [], coverage: 'unknown' };
}
/** Revision is local to one attempt; callers reset previous when starting another attempt. */
export function nextRevision(previous: { projection: string; revision: number } | null, projection: string): number {
  return previous ? previous.revision + (previous.projection === projection ? 0 : 1) : 0;
}
