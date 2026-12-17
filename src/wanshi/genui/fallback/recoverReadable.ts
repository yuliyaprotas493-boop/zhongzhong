// Loss-tolerant, read-only projection of *original* wire literals. No normalized
// defaults, host facts, hidden branches, state reads, events or receipts.
import { isPlainRecord as record } from '../objects';
import { COMPONENT_REGISTRY } from '../schema/registry';
import { boundedWireTree, MAX_WIRE_REPAIR_CHARS } from '../wireBudget';
import { scanFences } from '../fenceAlias';
import { repairFenceJson } from '../fenceRepair';

const layouts = new Set(['Container', 'Column', 'Row', 'Grid', 'Stack', 'Flow', 'Card', 'ScrollArea', 'AspectRatio', 'List', 'Sequence']);
const texts = new Set(['Text', 'Title', 'Caption', 'Label', 'Quote', 'Emphasis']);
const choices = new Set(['Radio', 'Checkbox', 'Select', 'Segmented']);
const metrics = new Set(['Metric', 'Value']);
const known = new Map<string, Readonly<Record<string, unknown>>>(COMPONENT_REGISTRY.map(e => [e.type, e.props]));
const MAX_LINES = 32, MAX_CHARS = 4096, MAX_NODES = 120;
const safeText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= 2000 && !/[{}\[\]<>|`\r\n\u0000-\u001f\u007f]|wanshi-(?:ui|composition)/i.test(v);
const scalar = (v: unknown): v is string | number | boolean => safeText(v) || typeof v === 'number' && Number.isFinite(v) || typeof v === 'boolean';
export const READABLE_RECOVERY_HEADING = '界面部分无法显示。以下为模型原始内容摘录，未经完整校验，仅供阅读，不可操作。';

export function readRecoveryEnvelope(raw: string): Record<string, unknown> | undefined {
  if (raw.length > MAX_WIRE_REPAIR_CHARS) return undefined;
  let value: unknown;
  try {
    const text = raw.trim();
    if (text.startsWith('{')) {
      try { value = JSON.parse(text); }
      catch { const rep = repairFenceJson(text); value = rep ? JSON.parse(rep.text) : undefined; }
    } else {
      const lines = text.split(/\r?\n/), spans = [...scanFences(lines)];
      if (spans.length !== 1 || !spans[0].closed || !spans[0].envelope || spans[0].start !== 0 || spans[0].end !== lines.length) return undefined;
      try { value = JSON.parse(spans[0].body); }
      catch { const rep = repairFenceJson(spans[0].body); value = rep ? JSON.parse(rep.text) : undefined; }
    }
  } catch { return undefined; }
  if (!record(value) || !boundedWireTree(value) || value.schema !== 'wanshi-composition' || value.version !== 1 ||
      Object.keys(value).some(k => !['schema','version','root','state','derived'].includes(k))) return undefined;
  return value;
}

export function recoverReadable(raw: string): string[] {
  const value = readRecoveryEnvelope(raw);
  return value ? recoverReadableEnvelope(value) : [];
}

/** Internal projection of an already admitted original envelope. */
export function recoverReadableEnvelope(value: Record<string, unknown>): string[] {
  const lines: string[] = [];
  let chars = 0, nodes = 0, limited = false;
  const append = (line: string) => {
    if (lines.length >= MAX_LINES || chars + line.length > MAX_CHARS) { limited = true; return; }
    lines.push(line); chars += line.length;
  };
  const visit = (node: unknown, depth: number): void => {
    if (++nodes > MAX_NODES || depth > 10) { limited = true; return; }
    if (!record(node) || typeof node.type !== 'string') return;
    const t = node.type;
    // Conditions, repeat, hidden panels and unknown wrappers are opaque, even
    // if their children have readable labels. Never follow an unknown subtree.
    if (Object.keys(node).some(k => !['type','id','props','children','bind','state','derived'].includes(k))) return;
    const defs = known.get(t);
    if (!defs || (node.props !== undefined && !record(node.props))) return;
    const p = record(node.props) ? node.props : {};
    if (Object.keys(p).some(k => !Object.hasOwn(defs,k))) return;
    if (node.bind !== undefined && (!choices.has(t) || !record(node.bind) || Object.keys(node.bind).some(k => k !== 'value'))) return;
    if (layouts.has(t)) {
      if (Array.isArray(node.children)) for (const child of node.children) { if (nodes >= MAX_NODES) { limited = true; break; } visit(child, depth+1); }
      return;
    }
    if (texts.has(t)) { if (safeText(p.text)) append(p.text); return; }
    if (metrics.has(t)) {
      if (safeText(p.label) && (safeText(p.value) || typeof p.value === 'number' && Number.isFinite(p.value))) append(`${p.label}：${p.value}`);
      else if (t === 'Value' && scalar(p.value)) append(`${p.value}${safeText(p.unit) ? ` ${p.unit}` : ''}`);
      return;
    }
    if (['StatusBadge','Mark'].includes(t)) { if (safeText(p.label)) append(p.label); return; }
    if (['Swatch','Material','Inspect'].includes(t)) {
      if (safeText(p.label)) append(`${p.label}${safeText(p.note) ? `：${p.note}` : ''}`);
      return;
    }
    if (t === 'FChart' && Array.isArray(p.data) && p.data.length <= 12) {
      const rows = p.data.flatMap(s => record(s) && safeText(s.label) && Array.isArray(s.values) && s.values.length <= 50 && s.values.every(v => typeof v === 'number' && Number.isFinite(v)) ? [`${s.label}：${s.values.join('、')}`] : []);
      if (rows.length) {
        if (safeText(p.label)) append(p.label);
        for (const r of rows) append(r);
      }
      return;
    }
    if (['Gauge','Progress'].includes(t)) {
      if (safeText(p.label) && typeof p.value === 'number' && Number.isFinite(p.value) && typeof p.max === 'number' && Number.isFinite(p.max)) append(`${p.label}：${p.value} / ${p.max}${safeText(p.unit) ? ` ${p.unit}` : ''}`);
      return;
    }
    // Independently recover complete literal cells. Never dereference state,
    // host data or arbitrary nested objects; never invent missing columns.
    if (['Table','DataGrid'].includes(t)) {
      if (Object.hasOwn(p,'filterBy')) return; // Partial rows cannot establish a live predicate.
      if (!Array.isArray(p.columns) || !p.columns.length || p.columns.length > 5 || !Array.isArray(p.rows) || p.rows.length > 50) return;
      const columns = p.columns.map(c => record(c) && Object.keys(c).every(k => ['key','label','align','width'].includes(k)) && safeText(c.key) && safeText(c.label) ? {key:c.key,label:c.label} : null);
      if (columns.some(c => c === null)) return;
      const cols = columns.filter(c => c !== null);
      if (new Set(cols.map(c => c.key)).size !== cols.length) return;
      const rows = p.rows.flatMap(row => {
        if (!record(row) || Object.keys(row).some(k => !cols.some(c => c.key === k))) return [];
        const cells = cols.filter(c => Object.hasOwn(row,c.key) && scalar(row[c.key])).map(c => `${c.label}：${row[c.key]}`);
        if (cells.length !== cols.length) limited = true;
        return cells.length ? [cells.join('；')] : [];
      });
      if (rows.length) {
        if (safeText(p.caption)) append(p.caption);
        if (safeText(p.source)) append(`原标记来源：${p.source}`);
        for (const row of rows) append(row);
        if (rows.length !== p.rows.length) limited = true;
      }
      return;
    }
    if (choices.has(t) && Array.isArray(p.options) && p.options.length <= 50 && (p.disabled === undefined || typeof p.disabled === 'boolean')) {
      const label = safeText(p.label) ? p.label : safeText(p.name) ? p.name : undefined;
      const options = p.options.flatMap(o => {
        if (safeText(o)) return [o];
        if (!record(o) || Object.keys(o).some(k => !['label','value','disabled'].includes(k)) || !safeText(o.label) || (o.disabled !== undefined && typeof o.disabled !== 'boolean')) return [];
        return [o.label + (o.disabled === true ? '（原标记：禁用）' : '')];
      });
      if (!options.length) return;
      append(`${label ?? '原始选项'}（仅供阅读${p.disabled === true ? '，原控件禁用' : ''}）`);
      for (const option of options) append(`· ${option}`);
    }
  };
  visit(value.root, 0);
  if (limited && lines.length) lines.push('其余内容因恢复预算未展开。');
  return lines.length ? [READABLE_RECOVERY_HEADING, ...lines] : [];
}
