import { computeStep, type LocalWrites } from './step';
import { WRITABLE_PROPS as writable } from '../fieldPolicy';
import { COMPOSITION_LIMITS, activeMaxSubmitIntentSetItems } from '../schema';
import { validValue, type LocalState } from '../state';
import { writeBinding } from '../binding';
import { isPlainRecord as record } from '../objects';

type Context = { component: string; visible: boolean; disabled: boolean; userInitiated: boolean; allowedIntents?: readonly string[] };
export type DispatchResult = { ok: true; intent?: string; writes?: LocalWrites } | { ok: false };
const bad: DispatchResult = { ok: false };
const exact = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).length === keys.length && keys.every(k => Object.hasOwn(v,k));
/** Only explicit, visible, enabled Button activation can dispatch a declared action. */
export function dispatchAction(action: unknown, state: LocalState, context: Context): DispatchResult {
 try {
  if (!context || context.component !== 'Button' || context.visible !== true || context.disabled !== false || context.userInitiated !== true || !record(action)) return bad;
  if (action.type === 'updateLocalState' && Object.hasOwn(action,'set')) {
   const writes = computeStep(action,state);
   return writes && state.commitStep?.(writes) ? { ok:true, writes } : bad;
  }
  if (action.type === 'updateLocalState' && exact(action, ['type','key','value']) && typeof action.key === 'string' && validValue(action.value)) return state.set(action.key, action.value) ? { ok: true } : bad;
  if (action.type === 'submitIntent' && Object.keys(action).every(k => ['type','value','set'].includes(k)) && Object.hasOwn(action, 'type') && Object.hasOwn(action, 'value') && typeof action.value === 'string' && !!action.value.trim() && action.value.length <= COMPOSITION_LIMITS.maxString && Array.isArray(context.allowedIntents) && context.allowedIntents.includes(action.value)) {
   if (action.set !== undefined) {
    const sets = Array.isArray(action.set) ? action.set : [action.set];
    if (!sets.length || sets.length > activeMaxSubmitIntentSetItems()) return bad;
    // 先全量校验形状再逐项落，坏一项整动作不执行，不半落。
    for (const item of sets) {
     if (!record(item) || !exact(item, ['key','value']) || typeof item.key !== 'string' || !validValue(item.value)) return bad;
    }
    for (const item of sets as { key: string; value: unknown }[]) {
     if (!state.set(item.key, item.value as never)) return bad;
    }
   }
   return { ok: true, intent: action.value };
  }
 } catch { /* malformed input */ }
 return bad;
}
// A validated single-choice option lives in the DOM as a string. Keep the
// declared room type when that string is the exact, canonical spelling of
// a scalar choice. Do not coerce arbitrary input, labels, charts or expressions.
function scalarChoiceValue(binding: unknown, value: string, state: LocalState): unknown {
 if (!record(binding) || !exact(binding,['state']) || typeof binding.state !== 'string' || !state.has(binding.state)) return value;
 const kind = state.scalarChoiceKind?.(binding.state) ?? typeof state.get(binding.state);
 if (kind === 'number') {
  const numeric = Number(value);
  return Number.isFinite(numeric) && String(numeric) === value ? numeric : undefined;
 }
 if (kind === 'boolean') return value === 'true' ? true : value === 'false' ? false : undefined;
 return value;
}

/** The host supplies current validated component constraints for each user event. */
export function dispatchBindingUpdate(binding: unknown, value: unknown, state: LocalState, context: Context & { prop: string; maxLength?: number; inputType?: 'text' | 'number'; options?: readonly { value: string; disabled?: boolean }[]; min?: number; max?: number; step?: number }): DispatchResult {
 try {
  if (!context || context.visible !== true || context.disabled !== false || context.userInitiated !== true || writable[context.component] !== context.prop) return bad;
  if (['Input','Textarea'].includes(context.component)) {
   if (context.maxLength !== undefined && (!Number.isInteger(context.maxLength) || context.maxLength < 1 || context.maxLength > COMPOSITION_LIMITS.maxString)) return bad;
   if (typeof value === 'string' && value.length > (context.maxLength ?? COMPOSITION_LIMITS.maxString)) return bad;
  }
  if (context.component === 'Input' && (context.inputType === 'number' ? value !== '' && !(typeof value === 'number' && Number.isFinite(value)) : typeof value !== 'string')) return bad;
  if (context.component === 'Textarea' && typeof value !== 'string') return bad;
  if (['Radio','Select','Segmented','Checkbox','FChart'].includes(context.component)) {
   if (!Array.isArray(context.options) || context.options.length === 0 || context.options.length > COMPOSITION_LIMITS.maxOptions) return bad;
   const enabled = new Set(context.options.filter(o => o && typeof o.value === 'string' && o.disabled !== true).map(o => o.value));
   if (context.component === 'Checkbox') { if (!Array.isArray(value) || new Set(value).size !== value.length || !value.every(v => typeof v === 'string' && enabled.has(v))) return bad; }
   else if (typeof value !== 'string' || !enabled.has(value)) return bad;
  }
  if (context.component === 'Slider') {
   const { min, max, step } = context;
   if (typeof value !== 'number' || typeof min !== 'number' || typeof max !== 'number' || typeof step !== 'number' || ![value,min,max,step].every(Number.isFinite) || min > max || step <= 0 || value < min || value > max || Math.abs((value-min)/step - Math.round((value-min)/step)) > 1e-9) return bad;
  }
  if (['Collapse','Popup','Disclosure','Overlay'].includes(context.component) && typeof value !== 'boolean') return bad;
  if (['Carousel','Switcher','Levels'].includes(context.component) && (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)) return bad;
  const preferred = typeof value === 'string' && ['Radio','Select','Segmented'].includes(context.component)
   ? scalarChoiceValue(binding, value, state) : value;
  return writeBinding(binding, preferred, state) ? { ok: true } : bad;
 } catch { return bad; }
}
