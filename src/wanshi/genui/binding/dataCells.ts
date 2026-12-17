import { pendingAlternative, prepareExpressionSet, recoverConditionalReadout, type ExpressionResult, type PreparedExpressionSet } from './index';
import type { LocalState } from '../state';
import { isPlainRecord as record } from '../objects';
import { COMPOSITION_LIMITS } from '../schema/composition';

type Row = Record<string, unknown>;
type Location = { row: number; key: number | string };

/** A column or point is a readout, never a writer. Each plan is owned by a
 * single CompositionIndex and resolves only through its node's room view. */
export interface DataCells {
 readonly field: 'rows' | 'data';
 readonly dependencies: readonly string[];
 read(view: LocalState): readonly Row[] | undefined;
}

// DataGrid can calculate numbers and predicates. Text in a readout must
// be display copy in that very cell, not an arbitrary value from room state.
// Prepared expressions already have bounded depth and arity; only the two
// output branches of if can contribute text, never a comparison or guard.
function isDisplayCopy(source:unknown, text:string):boolean {
 if (!record(source)) return false;
 if (source.literal === text) return true;
 return source.op === 'if' && Array.isArray(source.args) &&
  (isDisplayCopy(source.args[1],text) || isDisplayCopy(source.args[2],text));
}

/** Undefined = literal data; null = invalid formula. Text stays text: never
 * parse code, property paths, user input or a displayed cell as an expression. */
export function prepareCells(type: unknown, props: unknown): DataCells | null | undefined {
 if ((type !== 'FChart' && type !== 'DataGrid') || !record(props)) return;
 const chart = type === 'FChart', field = chart ? 'data' : 'rows', rows = props[field];
 // Network charts may be write surfaces. Their point validity must not
 // change through a readout fallback, even when the kind is bound later.
 const recoverReadout = !chart || (typeof props.kind === 'string' && props.kind.trim().toLowerCase() !== 'network');
 if (!Array.isArray(rows)) return;
 if (rows.length > (chart ? COMPOSITION_LIMITS.maxSeries : COMPOSITION_LIMITS.maxRows)) return null;
 const cells: Location[] = [], inputs: unknown[] = [];
 for (let i = 0; i < rows.length; i++) {
  const item = rows[i];
  if (!record(item)) continue; // normal schema validation handles structural errors
  if (chart) {
   if (!Array.isArray(item.values)) continue;
   if (item.values.length > COMPOSITION_LIMITS.maxOptions) return null;
   for (let j = 0; j < item.values.length; j++) {
    const x = item.values[j];
    if (record(x)) { inputs.push(x); cells.push({ row:i, key:j }); }
   }
  } else {
   for (const key of Object.keys(item)) {
    const x = item[key];
    if (record(x)) { inputs.push(x); cells.push({ row:i, key }); }
   }
  }
 }
 if (!inputs.length) return;
 const groups: PreparedExpressionSet[] = [], refs = new Set<string>();
 let instructions = 0;
 for (let i = 0; i < inputs.length; i += 512) {
  const group = prepareExpressionSet(inputs.slice(i, i+512));
  if (!group || (instructions += group.instructions) > 65536) return null;
  groups.push(group);
  for (const key of group.dependencies) refs.add(key);
 }
 const dependencies = [...refs];
 let previous: (readonly ExpressionResult[])[] | undefined, published: Row[] | undefined;
 let previousPending: string[] | undefined;
 return { field, dependencies, read(view) {
  // Snapshot only referenced keys. No whole-form access, no cross-room cache.
  const snapshot: Row = Object.create(null);
  let pending: string[] | undefined;
  for (const key of dependencies) {
   if (!view.has(key)) return undefined;
   snapshot[key] = view.get(key);
   if (view.pendingChoice?.(key)) (pending ??= []).push(key);
  }
  const frames = groups.map(g => g.update(snapshot).results);
  const samePending = pending === undefined ? previousPending === undefined :
   pending.length === previousPending?.length && pending.every((key,i) => key === previousPending![i]);
  if (previous && samePending && frames.every((frame, i) => frame === previous![i])) return published;
  previousPending = pending;
  const output: Row[] = rows.slice();
  let last = -1, cursor = 0;
  for (const frame of frames) for (const computed of frame) {
   const source = inputs[cursor];
   const {row, key} = cells[cursor++];
   // Use the same selected-alternative rule as numeric readouts and
   // guards. Strict arithmetic can return an ordinary number for the
   // otherwise branch even when the player hasn't made that choice.
   const waiting = pending && pendingAlternative(source, view) !== undefined;
   const result = waiting ? undefined : computed.ok || !recoverReadout ? computed : recoverConditionalReadout(source, view, computed);
   const value = result?.ok ? result.value : null;
   if (chart && typeof value !== 'number') {
    // A missing point is not zero. Do not shift labels or invent a curve.
    previous = frames;
    return published = undefined;
   }
   if (last !== row) {
    output[row] = chart ? { ...rows[row], values: rows[row].values.slice() } : { ...rows[row] };
    last = row;
   }
   if (typeof key === 'number') (output[row].values as unknown[])[key] = value;
   else output[row][key] = value === null || value === '' ||
     (typeof value === 'string' && !isDisplayCopy(source,value)) ? '—' : value;
  }
  previous = frames;
  return published = output;
 } };
}
