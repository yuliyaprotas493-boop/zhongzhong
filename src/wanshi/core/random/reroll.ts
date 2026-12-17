/**
 * Pure reroll policy for the four save-reload modes. This is a decision table
 * only: no save UI, no persistence and no Ironman restriction are wired here.
 *
 * Default is Conditional. `conditionChanged` and `branchChanged` must be set by
 * the caller only for substantive rule inputs (preparation, resources, time,
 * explicit branch), never for UI state, timestamps or model retries.
 * Free Reroll assumes the caller only calls it for an explicit player reroll
 * action; ordinary refreshes and network retries reuse the same attempt.
 */
export type RerollMode = 'strict' | 'conditional' | 'branch' | 'free-reroll';
export type RerollDecision = 'keep' | 'redraw';

export const DEFAULT_REROLL_MODE: RerollMode = 'conditional';

export interface RerollInput {
  mode: RerollMode;
  eventId: string;
  priorOutcome?: { eventId: string } | null;
  conditionChanged: boolean;
  branchChanged: boolean;
}

export function resolveReroll(input: RerollInput): RerollDecision {
  const prior = input.priorOutcome;
  // Nothing committed for this event: the first draw is always a redraw.
  if (!prior || prior.eventId !== input.eventId) return 'redraw';
  switch (input.mode) {
    case 'strict':
      // Same event always reuses the confirmed result; condition/branch edits cannot bypass it.
      return 'keep';
    case 'conditional':
      // Default: reuse while event, substantive conditions and branch are unchanged.
      return input.conditionChanged || input.branchChanged ? 'redraw' : 'keep';
    case 'branch':
      // Before the fork reuse committed facts; a new timeline may produce a new result.
      return input.branchChanged ? 'redraw' : 'keep';
    case 'free-reroll':
      // Player explicitly asked to reroll: a new attempt is allowed, old result stays in history.
      return 'redraw';
    default:
      return 'keep';
  }
}
