import { reactive, toRaw } from 'vue';
import type { GameState } from '../types';

// Only a synchronous Stop proof may take this path. Never cache, sample or
// hash an old prefix. Vue and the raw backing tree serialize identically for
// ordinary JSON data. Unusual values retain the original proxy traversal.
function transparent(v: unknown, level = 0): boolean {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === undefined) return true;
  if (typeof v !== 'object' || level > 64 || 'toJSON' in v || Symbol.toStringTag in v
      || '__v_raw' in v || '__v_skip' in v || '__v_isRef' in v || '__v_isReactive' in v
      || '__v_isReadonly' in v || '__v_isShallow' in v || Object.hasOwn(v,'hasOwnProperty')) return false;
  if (Array.isArray(v)) {
    if (Object.getPrototypeOf(v) !== Array.prototype || Object.hasOwn(v,'slice') || Object.hasOwn(v,'constructor')) return false;
    for (let i = 0; i < v.length; i++) {
      const d = Object.getOwnPropertyDescriptor(v,i);
      if (!d || !('value' in d) || !transparent(d.value,level+1)) return false;
    }
    return true;
  }
  if (Object.getPrototypeOf(v) !== Object.prototype || Object.prototype.toString.call(v) !== '[object Object]') return false;
  for (const k of Object.keys(v)) {
    const d = Object.getOwnPropertyDescriptor(v,k);
    if (!d || !('value' in d) || !transparent(d.value,level+1)) return false;
  }
  return true;
}
export function stopSnapshot(s: GameState): GameState {
  try {
    if ('__v_raw' in s) return s;
    const raw = toRaw(s);
    if (raw !== s && Object.prototype.propertyIsEnumerable.call(raw,'messages')
        && !Object.getOwnPropertySymbols(raw).length && transparent(raw) && reactive(raw) === s) return raw;
  } catch { /* use the original comparison */ }
  return s;
}
