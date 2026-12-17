export type Dict = Record<string, unknown>;
export { asRecord as record } from '../objects';
export type Verdict = { ok: boolean; errors: string[] };
export const verdict = (errors: string[]): Verdict => ({ ok: errors.length === 0, errors });
/** Traversal is bounded and never alters the input. Structural validation runs first. */
export function nodes(spec: unknown, visit: (node: Dict) => void): void {
 const seen = new Set<object>(); let count = 0;
 function walk(v: unknown, depth: number): void {
  if (!v || typeof v !== 'object' || seen.has(v as object) || depth > 16 || ++count > 2000) return;
  seen.add(v as object);
  if (Array.isArray(v)) { v.forEach(x => walk(x, depth + 1)); return; }
  const n = v as Dict; visit(n);
  for (const k of ['root', 'items', 'children']) if (n[k] !== undefined) walk(n[k], depth + 1);
 }
 walk(spec, 0);
}
