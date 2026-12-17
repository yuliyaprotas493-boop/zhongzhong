import { sceneExpressionToString } from './sceneAuthoring';
// Pure wire conversion shared by parser and scene renderer.
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
/* objects 对象条目形（{kind:'circle',cx:50,cy:40,r:'$半径',fill:'p2'}，量跑两轮实测高频）：
   按 kind 规范键序转回字符串形再走同一解析；键缺失/类型不对返回 null（计非法，不猜坐标）。 */
const OBJECT_KEYS: Record<string, string[][]> = {
  circle: [['cx', 'x'], ['cy', 'y'], ['r', 'radius']],
  ellipse: [['cx', 'x'], ['cy', 'y'], ['rx'], ['ry']],
  rect: [['x'], ['y'], ['w', 'width'], ['h', 'height']],
  trace: [['samples', 'count'], ['x'], ['y']],
  line: [['x1'], ['y1'], ['x2'], ['y2']],
  arrow: [['x1'], ['y1'], ['x2'], ['y2']],
};
export function sceneObjectToString(entry: unknown): string | null {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  const kind = str(rec.kind || rec.type);
  const scalar = (v: unknown): string | null => {
    if (typeof v === 'string') return v.trim() && !v.includes(',') ? v.trim() : null;
    return sceneExpressionToString(v);
  };
  // Flat object-form aliases for composition directives. Keep the same string[]
  // canonical boundary; arbitrary children/markup are not accepted here.
  if (['group','def','use','end'].includes(kind) && Object.hasOwn(rec,'children')) return null;
  if (kind === 'end') return 'end';
  if (kind === 'def' || kind === 'use' || kind === 'group') {
    const name = str(rec.name);
    if (kind !== 'group' && !/^[\p{L}_][\p{L}\p{N}_-]{0,39}$/u.test(name)) return null;
    const head = kind === 'group' ? kind : `${kind},${name}`;
    if (kind === 'def') return head;
    const values = [rec.tx ?? 0, rec.ty ?? 0, rec.sx ?? 1, rec.sy ?? 1, rec.angle ?? 0, rec.opacity ?? 1].map(v => scalar(v));
    const clip=rec.clip === undefined ? undefined : scalar(rec.clip);
    if (clip === null) return null;
    return values.every(v => v !== null) ? `${head},${values.join(',')}${clip ? `,clip=${clip}` : ''}` : null;
  }
  // Preserve legacy stroke-only fallback. Explicit fill:'none' + stroke makes an outline.
  const fill = kind === 'path' && rec.fill == null && rec.color == null && rec.stroke != null ? 'none' : scalar(rec.fill ?? rec.color ?? rec.stroke) ?? 'currentColor';
  const mods: string[] = [];
  const outline = scalar(rec.stroke);
  if (outline && (rec.fill != null || rec.color != null || kind === 'line' || kind === 'curve' || kind === 'path' || kind === 'arrow' || kind === 'trace' || kind === 'polyline')) mods.push(`s=${outline}`);
  const opacity = scalar(rec.opacity);
  if (opacity) mods.push(`o=${opacity}`);
  const width = scalar(rec.strokeWidth ?? rec['stroke-width']);
  if (width) mods.push(`w=${width}`);
  for (const [key, val] of [['fo', rec.fillOpacity], ['round', kind === 'rect' ? rec.rx : undefined], ['dash', rec.dash], ['rot', rec.rot]] as const) {
    const v = scalar(val); if (v) mods.push(`${key}=${v}`);
  }
  const suffix = mods.length ? `,${mods.join(',')}` : '';
  if (kind === 'text' || kind === 'textc' || kind === 'textr') {
    const x = scalar(rec.x); const y = scalar(rec.y);
    const size = scalar(rec.size ?? rec.fontSize) ?? '6';
    const content = str(rec.content || rec.text);
    return x && y && content ? `${kind},${x},${y},${size},${fill},${content}` : null;
  }
  if (kind === 'path') {
    const path = scalar(rec.d ?? rec.path);
    return path ? `path,${path},${fill}${suffix}` : null;
  }
  if (kind === 'poly' || kind === 'curve' || kind === 'polyline') {
    const points = Array.isArray(rec.points) ? rec.points : [];
    const flat = points.every(point => Array.isArray(point) && point.length === 2) ? points.flat() : points;
    const pts = flat.map(point => scalar(point));
    return pts.length >= (kind === 'polyline' ? 4 : 6) && pts.every(Boolean) ? `${kind},${pts.join(',')},${fill}${suffix}` : null;
  }
  const keySets = Object.hasOwn(OBJECT_KEYS, kind) ? OBJECT_KEYS[kind] : undefined;
  if (!keySets) return null;
  const coords: string[] = [];
  for (const aliases of keySets) {
    const value = aliases.map(a => scalar(rec[a])).find(v => v !== null && v !== undefined);
    if (value === undefined || value === null) return null;
    coords.push(value);
  }
  return `${kind},${coords.join(',')},${fill}${suffix}`;
}


// Compatibility input: a nested group/definition object is lowered to the same
// flat wire, never stored or executed as an alternative object tree. Atomic
// failure preserves the original input for the existing validator to reject.
export function flattenSceneObjects(entries: unknown[], limit = 120): unknown[] | null {
  const out: unknown[] = [];
  const append = (entry: unknown): boolean => { if (out.length >= limit) return false; out.push(entry); return true; };
  const visit = (entry: unknown, depth: number): boolean => {
    if (typeof entry === 'string' && depth && /^(?:group|def|end)(?:,|$)/.test(entry.trim())) return false;
    if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
      const rec = entry as Record<string, unknown>;
      const kind = str(rec.kind || rec.type);
      if ((kind === 'group' || kind === 'def') && Object.hasOwn(rec,'children')) {
        if (depth >= 8 || !Array.isArray(rec.children) || (depth && kind === 'def')) return false;
        const {children,...header} = rec;
        const encoded = sceneObjectToString(header);
        if (!encoded || !append(encoded)) return false;
        for (const child of children) if (!visit(child,depth+1)) return false;
        return append('end');
      }
      if (depth && ['group','def','end'].includes(kind)) return false;
    }
    return append(entry);
  };
  for (const entry of entries) if (!visit(entry,0)) return null;
  return out;
}
