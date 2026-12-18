import { repairFenceJson, completeFenceJson } from '../fenceRepair';
import { tolerantParseFenceBody } from '../prefixStream';
import { parseGenuiFenceBody, type KernelParseResult } from '../messageKernel';
import type { CompositionSpec } from '../schema';
import { normalizeWireEnvelopeWithReason, MAX_WIRE_FENCE_CHARS, MAX_WIRE_REPAIR_CHARS, boundedWireTree } from '../wireBudget';
import { isCompositionFenceTag, knownEnvelopeTag, scanFences, bareEnvelope, leadingWireEnvelope } from '../fenceAlias';

export type MessagePart =
  | { kind: 'text'; text: string; errors?: string[] }
  | { kind: 'composition'; raw: string; body: string; spec: CompositionSpec; continueFrom?: string }
  | { kind: 'legacy'; raw: string; body: string; result: KernelParseResult };

export interface ParseMessageResult { parts: MessagePart[]; failed: boolean; errors: string[] }

/** Parse a complete assistant message without modifying or connecting its message stream. */
export function parseCompositionMessage(input: unknown, repair = false, historicalReplay = false, closedLifeDraft = false): ParseMessageResult {
  if (typeof input !== 'string') return { parts: [], failed: true, errors: ['message must be a string'] };
  const parts: MessagePart[] = [];
  const errors: string[] = [];
  // 裸 JSON 信封（模型漏写围栏、整条消息就是信封 JSON，量跑实测）：repair 模式才接，
  // 且须整条可解析为 wanshi-composition 信封；正文混排 JSON 不接，不误吞叙事。
  const bare = bareEnvelope(input);
  if (bare) {
    if (!repair) return { parts: [{ kind: 'text', text: input, errors: ['bare envelope requires life repair'] }], failed: true, errors: ['bare envelope requires life repair'] };
    const normalized = input.length <= MAX_WIRE_FENCE_CHARS ? normalizeWireEnvelopeWithReason(bare, historicalReplay) : { spec: null, error: 'wire size budget' };
    if (!normalized.spec) return { parts: [{ kind: 'text', text: input, errors: [normalized.error ?? 'wire normalization budget'] }], failed: true, errors: [normalized.error ?? 'wire normalization budget'] };
    return { parts: [{ kind: 'composition', raw: input, body: input.trim(), spec: normalized.spec }], failed: false, errors: [] };
  }
  // Mixed or damaged bare JSON is inert. Preserve anything beyond its
  // deterministic boundary, including subsequent independent envelopes.
  const leading = leadingWireEnvelope(input);
  if (leading) {
    const reasons = ['invalid or mixed bare envelope'];
    parts.push({ kind: 'text', text: leading.prefix, errors: reasons }); errors.push(...reasons);
  }
  const lines = (leading?.rest ?? input).match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const lineText = (line: string) => line.replace(/\r?\n$/, '');
  let text = '';
  const flushText = () => { if (text) { parts.push({ kind: 'text', text }); text = ''; } };
  const fail = (raw: string, reasons: string[]) => {
    flushText();
    parts.push({ kind: 'text', text: raw, errors: reasons });
    errors.push(...reasons);
  };
  let cursor = 0;
  for (const span of scanFences(lines.map(lineText))) {
    text += lines.slice(cursor, span.start).join('');
    cursor = span.end;
    const raw = lines.slice(span.start, span.end).join('');
    const { tag, body } = span;
    const knownTag = knownEnvelopeTag(tag);
    if (!span.envelope) { text += raw; continue; }
    if (!span.closed) { fail(span.trailing === undefined ? raw : span.body, [span.bare ? 'invalid mixed bare envelope' : 'unclosed fence']); if (span.trailing !== undefined) text += span.trailing + (raw.endsWith('\n') ? '\n' : ''); continue; }
    if (span.bare && !repair) { fail(raw, ['bare envelope requires life repair']); continue; }
    flushText();
    if (!body.trim()) { fail(raw, ['empty fence body']); continue; }
    if (body.length > MAX_WIRE_FENCE_CHARS) { fail(raw, ['wire size budget']); continue; }
    let value: unknown;
    let exact = !span.bare && isCompositionFenceTag(tag);
    try { value = JSON.parse(body); } catch {
      exact = false;
      if (span.bare) { fail(raw, ['invalid mixed bare JSON']); continue; }
      if (body.length > MAX_WIRE_REPAIR_CHARS) { fail(raw, ['wire repair budget']); continue; }
      let repaired: ReturnType<typeof repairFenceJson> = null;
      try { repaired = repair && (isCompositionFenceTag(tag) || !knownTag) ? repairFenceJson(body) ?? completeFenceJson(body) : null; }
      catch { fail(raw, ['wire repair failed']); continue; }
      if (repaired) {
        try { value = JSON.parse(repaired.text); } catch { value = undefined; }
      }
      // 第三层（SOURCE K3 A20–A184 宽容解析，2026-12-12 定格）：前两层都
      // 救不回才启用；只回值，信封标记与渲染校验在下方照常把关。
      if (value === undefined && repair && (isCompositionFenceTag(tag) || !knownTag)) {
        value = tolerantParseFenceBody(body) ?? undefined;
      }
      if (value === undefined) { fail(raw, ['invalid JSON']); continue; }
    }
    if (!boundedWireTree(value)) { fail(raw, ['wire tree budget']); continue; }
    const record = value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
    if (!knownTag && !(record && record.schema === 'wanshi-composition')) { fail(raw, ['suspected envelope fence']); continue; }
    // Legacy shapes have their own parser and guard. Any envelope-shaped value
    // must have the composition markers, including missing or wrong markers.
    const legacyShape = record !== null && !Object.hasOwn(record, 'schema') && !Object.hasOwn(record, 'root') && (Array.isArray(record.items) || typeof record.type === 'string');
    if (legacyShape) {
      const result = parseGenuiFenceBody(body);
      if (result.spec !== null) parts.push({ kind: 'legacy', raw, body, result });
      else fail(raw, result.errors.length ? result.errors : ['invalid legacy fence']);
      continue;
    }
    // 疑似信封围栏（json/无标签/未知标签装信封）：repair 模式接住；
    // strict（创角）拦截不进正文，恢复表单从原文提取世界选项（D1）。
    if (!knownTag && !repair) { fail(raw, ['suspected envelope fence']); continue; }
    // 信封多余键（模型把 bind 写到顶层等）由 normalize 丢弃，不整封拒绝；标记本身仍严格。
    if (!record || record.schema !== 'wanshi-composition' || record.version !== 1) { fail(raw, ['invalid envelope']); continue; }
    const continueFrom = exact && typeof record.continueFrom === 'string' ? record.continueFrom : undefined;
    const normalized = normalizeWireEnvelopeWithReason(value, historicalReplay, exact && closedLifeDraft);
    if (!normalized.spec) { fail(raw, [normalized.error ?? 'wire normalization failed']); continue; }
    parts.push({ kind: 'composition', raw, body, spec: normalized.spec, ...(continueFrom ? {continueFrom} : {}) });
  }
  text += lines.slice(cursor).join('');
  flushText();
  return { parts, failed: errors.length > 0, errors };
}
