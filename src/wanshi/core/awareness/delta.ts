import type { GameEvent, LedgerEntry } from '../../types';
import { ledgerBalance } from '../ledger';
export type Category = 'resource' | 'event' | 'capability';
export type Stage = 'candidate' | 'committed';
export interface Projection { saveId: string; branchId: string; version: string; ledger?: readonly LedgerEntry[]; events?: readonly GameEvent[]; capabilities?: readonly { id: string; scope: string }[]; }
export interface Delta { category: Category; objectRef: string; before: unknown; after: unknown; evidence: string[]; stage: Stage; coverage: 'covered'; change: 'added' | 'removed' | 'updated' | 'status' | 'revision'; }
export interface DeltaEnvelope { stage: Stage; deltas: Delta[]; coverage: Record<string, 'covered' | 'incomplete' | 'uncovered'>; diagnostics: string[]; balances?: { before: Record<string, number>; after: Record<string, number> }; }
const uncovered = ['relationship', 'identity', 'location', 'goal', 'risk', 'knowledge', 'time'];
export function compareProjections(before: Projection, after: Projection, stage: Stage, comparableVersions: boolean, saveResult?: 'saved' | 'failed' | 'conflict'): DeltaEnvelope {
  const result: DeltaEnvelope = { stage, deltas: [], coverage: Object.fromEntries([...uncovered.map(x => [x, 'uncovered']), ...(['resource', 'event', 'capability'].map(x => [x, 'incomplete']))]), diagnostics: [] };
  if (!before.saveId || before.saveId !== after.saveId || !before.branchId || before.branchId !== after.branchId || !before.version || !after.version || !comparableVersions || (stage === 'committed' && saveResult !== 'saved')) { result.diagnostics.push('incomparable projection or commit not saved'); return result; }
  const compare = <T extends { id: string }>(category: Category, a: readonly T[] | undefined, b: readonly T[] | undefined, project: (x: T) => unknown) => {
    if (!a || !b) { result.diagnostics.push(`${category}: missing source`); return; }
    const invalid = (xs: readonly T[]) => xs.some(x => !x.id) || new Set(xs.map(x => x.id)).size !== xs.length;
    if (invalid(a) || invalid(b)) { result.diagnostics.push(`${category}: missing or duplicate stable ID`); return; }
    result.coverage[category] = 'covered';
    const left = new Map(a.map(x => [x.id, x])); const right = new Map(b.map(x => [x.id, x]));
    for (const id of new Set([...left.keys(), ...right.keys()])) {
      const old = left.get(id); const next = right.get(id); const x = old ? project(old) : null; const y = next ? project(next) : null;
      if (JSON.stringify(x) === JSON.stringify(y)) continue;
      const evOld = old as GameEvent | undefined; const evNext = next as GameEvent | undefined;
      const change = !old ? 'added' : !next ? 'removed' : category === 'event' && (evOld?.status ?? 'active') !== (evNext?.status ?? 'active') ? 'status' : category === 'event' && (evOld?.revises !== evNext?.revises || evOld?.revisedBy !== evNext?.revisedBy) ? 'revision' : 'updated';
      result.deltas.push({ category, objectRef: id, before: x, after: y, evidence: [`${category}:${id}@${before.version}`, `${category}:${id}@${after.version}`], stage, coverage: 'covered', change });
    }
  };
  compare('resource', before.ledger, after.ledger, x => ({ kind: x.kind, amount: x.amount, currency: x.currency, desc: x.desc, raw: x.raw }));
  if (result.coverage.resource === 'covered' && before.ledger && after.ledger) result.balances = { before: ledgerBalance([...before.ledger]), after: ledgerBalance([...after.ledger]) };
  compare('event', before.events, after.events, x => ({ status: x.status ?? 'active', summary: x.summary, revises: x.revises ?? null, revisedBy: x.revisedBy ?? null, voidReason: x.voidReason ?? null, closeNote: x.closeNote ?? null }));
  compare('capability', before.capabilities, after.capabilities, x => ({ scope: x.scope }));
  return result;
}
export function retractDelta(envelope: DeltaEnvelope, objectRef: string, reason: string): DeltaEnvelope {
  return { ...envelope, deltas: envelope.deltas.filter(x => x.objectRef !== objectRef), diagnostics: [...envelope.diagnostics, `retracted ${objectRef}: ${reason}`] };
}
