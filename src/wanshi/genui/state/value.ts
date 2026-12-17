// Pure state-value contract; shared by state and expression evaluation.
import { COMPOSITION_LIMITS, type StateValue } from '../schema/composition';
export function validValue(value: unknown): value is StateValue {
 return value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)) || (typeof value === 'string' && value.length <= COMPOSITION_LIMITS.maxString) || (Array.isArray(value) && value.length <= COMPOSITION_LIMITS.maxOptions && value.every(v => typeof v === 'string' && v.length <= COMPOSITION_LIMITS.maxString));
}
