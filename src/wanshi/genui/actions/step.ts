import { prepareExpression, type PreparedExpression } from '../binding';
import { isPlainRecord as record } from '../objects';
import { MAX_LOCAL_UPDATES, RESERVED_STATE_KEYS, STATE_KEY_PATTERN } from '../schema/composition';
import type { LocalState } from '../state';

const keyName = new RegExp(STATE_KEY_PATTERN);
export type LocalWrites = ReadonlyMap<string, number | boolean>;
type Step = { key: string; formula: PreparedExpression };

/** One explicit click, never a timer, script or submit. No evaluation until
 * we have checked every target and the expression grammar as a single set. */
export function prepareStep(action: unknown): Step[] | undefined {
  if (!record(action) || action.type !== 'updateLocalState' || Object.keys(action).length !== 2
      || !Array.isArray(action.set) || !action.set.length || action.set.length > MAX_LOCAL_UPDATES) return;
  const plan: Step[] = [];
  for (const item of action.set) {
    if (!record(item) || Object.keys(item).length !== 2 || typeof item.key !== 'string' ||
        item.key === '行动' || !keyName.test(item.key) || RESERVED_STATE_KEYS.some(k => k === item.key)
        || plan.some(p => p.key === item.key)) return;
    const formula = prepareExpression(item.expression);
    if (!formula) return;
    plan.push({ key: item.key, formula });
  }
  return plan;
}

export const stepValue = (v: unknown): v is number | boolean =>
  typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

/** All right-hand sides see the very same pre-click inputs. Returning
 * undefined disables just this button, including a transient zero divisor. */
export function computeStep(action: unknown, state: LocalState): LocalWrites | undefined {
  if (!state.commitStep) return;
  const plan = prepareStep(action);
  if (!plan) return;
  const writes = new Map<string, number | boolean>();
  for (const {key,formula} of plan) {
    const previous = state.get(key);
    const result = formula.evaluate(state);
    if (!result.ok || !stepValue(result.value) || typeof result.value !== typeof previous) return;
    writes.set(key, result.value);
  }
  return writes;
}
