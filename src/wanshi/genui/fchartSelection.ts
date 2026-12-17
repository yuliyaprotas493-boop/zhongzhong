import { isPlainRecord } from './objects';
import { COMPOSITION_LIMITS } from './schema/composition';

export const FCHART_VISIBLE_ROWS = 48;

/** Row identity is the exact author-supplied label. If even one row is
 * ambiguous or invalid the graph remains a readout, not a write surface. */
export function fchartOptions(kind: unknown, data: unknown): { value: string }[] | undefined {
 if (kind !== 'network' || !Array.isArray(data) || data.length === 0 ||
     data.length > Math.min(FCHART_VISIBLE_ROWS, COMPOSITION_LIMITS.maxSeries, COMPOSITION_LIMITS.maxOptions)) return;
 const labels = new Set<string>();
 for (const row of data) {
  if (!isPlainRecord(row) || typeof row.label !== 'string' || !row.label ||
      row.label !== row.label.trim() || row.label.length > COMPOSITION_LIMITS.maxString || labels.has(row.label) ||
      !Array.isArray(row.values) || row.values.length > COMPOSITION_LIMITS.maxOptions ||
      !row.values.every(n => typeof n === 'number' && Number.isFinite(n))) return;
  labels.add(row.label);
 }
 return [...labels].map(value => ({value}));
}
