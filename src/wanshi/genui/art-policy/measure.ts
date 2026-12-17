import type { DataRow, TableColumn } from '../schema/composition';
import type { AssetRecord } from '../resources';

// A bounded line estimate, not glyph geometry. The browser still wraps and
// shapes the original string. No element reads, font loads or layout effects.
function advance(value: unknown, cap: number) {
  let em = 0;
  for (const c of String(value ?? '')) {
    em += c <= '~' ? 0.6 : 1;
    if (em >= cap) return cap;
  }
  return em;
}
export function measureCopy(text: string) {
  if (/[\r\n]/.test(text)) return 'prose';
  const em = advance(text, 41);
  return em <= 5 ? 'term' : em <= 14 ? 'phrase' : em <= 40 ? 'line' : 'prose';
}

// Treat a short number with a sign, decimal and unit as one typographical
// atom; never parse it as a comparable value, convert a unit, or normalize it.
export function isQuantity(v: unknown) {
  return typeof v === 'number' || (typeof v === 'string' && v.length <= 48 &&
    /^[+−–-]?[￥¥$€]?\d[\d,]*(?:\.\d+)?(?:[eE][+-]?\d+)?(?: *[a-zA-Z%‰°℃／/\u3400-\u9fff]{1,6})?$/u.test(v));
}

// A distant note shouldn't resize an earlier label; number widths, however,
// must cover every visible value (including the last). Escape hatch is local
// scrolling of the native table, never a clipped amount or page-wide pan.
export function tableMeasure(columns: TableColumn[], rows: DataRow[]) {
  const axes = columns.map(c => {
    let quantity = 0, words = false;
    for (const row of rows) {
      const value = row[c.key];
      if (isQuantity(value)) quantity = Math.max(quantity, advance(value, 48) * 1.18);
      else if (value !== '') words = true;
    }
    const numeric = quantity > 0 && !words;
    const extent = advance(rows[0]?.[c.key], 6.4);
    const width = c.width === 'wide' ? 7 : c.width === 'narrow' ? 2 : extent;
    const base = Math.max(numeric || c.width === 'narrow' ? 3.65 : 4.65,
      1 + advance(c.label, 5), 1 + width, quantity ? 1.25 + quantity : 0);
    return { base, align: c.align ?? (numeric ? 'end' : 'start') };
  });
  const min = axes.reduce((w, a) => w + a.base, 0);
  const tracks = axes.map(a => ({ width: a.base * 100 / min + '%', align: a.align }));
  const pin = !!axes[0] && axes[0].base <= 6 && axes[0].base * 3 <= min;
  return { min: min + 'em', tracks, pin };
}

// Host dimensions only. Never substitute a square for an unknown original.
export function mediaMeasure(asset?: AssetRecord) {
  const w = asset?.width, h = asset?.height;
  const valid = (v: unknown): v is number => typeof v === 'number' && v > 0 && Number.isFinite(v);
  const ratio = valid(w) && valid(h) ? w / h : asset?.aspectRatio;
  if (!valid(ratio)) return;
  return { ratio, width: valid(w) ? w : undefined, height: valid(h) ? h : undefined };
}
