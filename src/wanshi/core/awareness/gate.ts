import type { Claim, SourceRef, Trust } from './situation';
export type GatePoint = 'before-tool-write' | 'before-extraction-settlement' | 'before-candidate-save' | 'before-memory-reinjection';
export const GATE_POINTS: readonly GatePoint[] = ['before-tool-write', 'before-extraction-settlement', 'before-candidate-save', 'before-memory-reinjection'];
export interface UpgradeEvidence { source: SourceRef; independent: boolean; occurred: boolean; matchesProposition: boolean; sameSubjectTimeBranch: boolean; visible: boolean; contradicted: boolean; authorityValidated: boolean; saved: boolean; playerDecision: boolean; playerAuthorized: boolean; kind: 'original' | 'summary' | 'repetition' | 'self-assessment' | 'tool-call'; }
export function upgradeTrust(current: Trust, evidence: UpgradeEvidence): Trust {
  if (evidence.kind !== 'original' || !evidence.source.sourceRef || !evidence.source.revision || evidence.source.verification !== 'verified' || evidence.source.visibility !== 'visible' || !evidence.independent || !evidence.occurred || !evidence.matchesProposition || !evidence.sameSubjectTimeBranch || !evidence.visible || evidence.contradicted || !evidence.authorityValidated || !evidence.saved || (evidence.playerDecision && !evidence.playerAuthorized)) return current;
  return 'Confirmed';
}
/** This checks supplied metadata, not the truth or semantic entailment of a claim. */
export function checkWrite(point: GatePoint, claim: Claim, target: 'fact' | 'labelled-claim'): { point: GatePoint; allowed: boolean; reason: string; integration: 'unverified' } {
  const evidence = claim.evidence.some(e => e.sourceRef && e.revision && e.visibility === 'visible' && e.verification === 'verified');
  const allowed = !claim.invalidated && (target === 'labelled-claim' || (claim.trust === 'Confirmed' && evidence && (!claim.cognition || claim.cognition === 'truth')));
  return { point, allowed, reason: allowed ? 'metadata accepted; semantic verification remains required' : 'unverified, invalidated, or non-factual claim', integration: 'unverified' };
}
export function serializeClaims(claims: readonly Claim[]): Record<Trust, string[]> {
  const result: Record<Trust, string[]> = { Confirmed: [], 'Supported Inference': [], Hypothesis: [], Unknown: [] };
  for (const claim of claims) result[claim.trust].push(JSON.stringify(claim));
  return result;
}
