import { checkComposition, type CheckResult } from '../validation';
/** Recovery is a request to the trusted host, never a generated form or an action. */
export type GateResult = { kind: 'composition'; spec: unknown } | { kind: 'text'; text: string; errors: string[]; restoreRequiredInteraction: boolean };
export function fallbackText(raw: string, errors: string[], requiredInteractionFailed: boolean): Extract<GateResult, { kind: 'text' }> {
 return { kind: 'text', text: raw, errors: [...errors], restoreRequiredInteraction: requiredInteractionFailed === true };
}
/** requiredInteractionFailed is a trusted host observation, not model output or phase. */
export function gateComposition(spec: unknown, raw: string, context: unknown, requiredInteractionFailed = false): GateResult {
 const result: CheckResult = checkComposition(spec, context);
 if (!result.ok) return fallbackText(raw, result.errors, requiredInteractionFailed);
 if (requiredInteractionFailed) return fallbackText(raw, ['required interaction failed'], true);
 return { kind: 'composition', spec };
}
