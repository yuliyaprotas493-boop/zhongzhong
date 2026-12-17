// 围栏别名与疑似信封判定（D1：弱模型把信封写成 ```wanshi-composition 时
// 整段裸 JSON 泄漏进正文）。解析器宽容：别名与正名同等接住；其它标签
// （json/无标签/未知）装着疑似信封时拦截，不进正文。普通代码块不受影响。
// 本模块纯字符串判定，不渲染、不写状态，回放幂等不受影响。

/** 组合信封围栏标签：正名 + 模型实测会写出的别名。 */
export const COMPOSITION_FENCE_TAGS = ['wanshi-ui', 'wanshi-composition'] as const;

export function isCompositionFenceTag(tag: string | undefined | null): boolean {
  return !!tag && (COMPOSITION_FENCE_TAGS as readonly string[]).includes(tag.toLowerCase());
}

/**
 * 疑似信封正文：带 wanshi-composition 标记，或形状是 {schema/version/state/root}
 * 的组合信封（含 JSON 残缺时 root+bind/options 的强特征）。
 * 普通 JSON（{}、配置、数据）不算疑似，不误吞叙事里的代码块。
 */
export function looksLikeEnvelopeBody(body: string): boolean {
  const trimmed = body.trim();
  if (!trimmed.startsWith('{')) return false;
  if (/"schema"\s*:\s*"wanshi-composition"/.test(body)) return true;
  try {
    const value: unknown = JSON.parse(trimmed);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
    const record = value as Record<string, unknown>;
    if (record.schema === 'wanshi-composition') return true;
    const root = record.root;
    return !!root && typeof root === 'object' && !Array.isArray(root)
      && typeof (root as Record<string, unknown>).type === 'string'
      && (Object.hasOwn(record, 'state') || Object.hasOwn(record, 'version') || Object.hasOwn(record, 'schema'));
  } catch {
    // 残缺 JSON：root 节点 + 绑定/选项强特征才算疑似，避免误拦普通坏 JSON。
    return /"root"\s*:\s*\{/.test(body) && /"(?:bind|options|children)"\s*:/.test(body)
      && /"(?:state|version|schema)"\s*:/.test(body);
  }
}

/** Shared framing rules. Never count or execute an opening inside an ordinary code block. */
export const FENCE_OPEN_RE = /^[ \t]*```[ \t]*([A-Za-z0-9_-]+)?[ \t]*$/;
export const FENCE_CLOSE_RE = /^[ \t]*```[ \t]*$/;
export const fenceTag = (line: string): string | undefined => FENCE_OPEN_RE.exec(line)?.[1]?.toLowerCase();
export const knownEnvelopeTag = (tag: string | undefined): boolean => isCompositionFenceTag(tag) || tag === 'genui';

/** Same-line ticks close only a JSON-shaped tail, including one-line JSON under an alias. */
export function inlineEnvelopeClose(line: string, tag: string, preceding: readonly string[]): string | null {
  const match = /^(.*[}\]])[ \t]*```[ \t]*$/.exec(line);
  if (!match) return null;
  if (knownEnvelopeTag(tag)) return match[1];
  return looksLikeEnvelopeBody([...preceding, match[1]].join('\n')) ? match[1] : null;
}

/** A new explicit envelope can rescue later work after a missing close. Never resync inside ordinary code. */
export function startsNextEnvelope(line: string, tag: string, preceding: readonly string[]): boolean {
  if (!knownEnvelopeTag(fenceTag(line))) return false;
  if (knownEnvelopeTag(tag)) return true;
  // looksLikeEnvelopeBody requires an object at the first non-whitespace
  // character. Ordinary code may contain thousands of example fence labels;
  // do not repeatedly join its entire prefix just to reject it.
  for (const part of preceding) {
    const head = part.trimStart();
    if (head) return head.startsWith('{') && looksLikeEnvelopeBody(preceding.join('\n'));
  }
  return false;
}

// Only explicit, line-start composition markers qualify as a mixed bare work.
// Do not guess arbitrary JSON or recognize it inside ordinary Markdown code.
export const mixedBareStart = (line: string): boolean => /^\s*\{\s*"schema"\s*:\s*"wanshi-composition"(?:\s*[,}]|\s*$)/.test(line);
export function mixedBarePrefix(line: string): boolean {
  const head = line.trimStart();
  if (!head.startsWith('{')) return false;
  // Remove JSON whitespace only between the fixed header tokens, not inside a string.
  if (mixedBareStart(line)) return true;
  if (head.length > 128) return false;
  const compact = head.replace(/\s+/g, '');
  return '{"schema":"wanshi-composition"'.startsWith(compact);
}
export interface FenceSpan { start: number; end: number; tag: string; body: string; closed: boolean; envelope: boolean; bare?: true; trailing?: string }
/** A bare span is scanned once, without copying the rest of the message. A
 * later explicit fence is a recovery boundary for damaged bare JSON. */
function scanMixedBare(lines: readonly string[], start: number): FenceSpan {
  let quoted = false, escaped = false, depth = 0;
  const base = { start, tag: '', envelope: true, bare: true as const };
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (i > start && knownEnvelopeTag(fenceTag(line))) {
      return { ...base, end: i, body: lines.slice(start, i).join('\n'), closed: false };
    }
    for (let j = 0; j < line.length; j++) {
      const c = line[j];
      if (quoted) {
        if (escaped) escaped = false;
        else if (c === '\\') escaped = true;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) {
        const trailing = line.slice(j + 1);
        return { ...base, end: i + 1, body: [...lines.slice(start, i), line.slice(0, j + 1)].join('\n'), closed: !trailing.trim(), ...(trailing.trim() ? { trailing } : {}) };
      }
    }
  }
  return { ...base, end: lines.length, body: lines.slice(start).join('\n'), closed: false };
}
/** End is exclusive, and lines have already had CR/LF removed. */
export function* scanFences(lines: readonly string[]): Generator<FenceSpan> {
  for (let i = 0; i < lines.length;) {
    const opening = FENCE_OPEN_RE.exec(lines[i]);
    if (!opening) {
      // Initial mixed bare is handled by leadingWireEnvelope, unchanged. A
      // later explicit JSON object can be independently recovered in life.
      if (!mixedBareStart(lines[i])) { i++; continue; }
      const span = scanMixedBare(lines, i);
      i = span.end;
      yield span;
      continue;
    }
    const start = i++, tag = (opening[1] ?? '').toLowerCase();
    const body: string[] = [];
    let closed = false;
    while (i < lines.length) {
      const line = lines[i];
      if (FENCE_CLOSE_RE.test(line)) { i++; closed = true; break; }
      const inline = inlineEnvelopeClose(line, tag, body);
      if (inline !== null) { body.push(inline); i++; closed = true; break; }
      if (startsNextEnvelope(line, tag, body)) break;
      body.push(line); i++;
    }
    const value = body.join('\n');
    yield { start, end: i, tag, body: value, closed, envelope: knownEnvelopeTag(tag) || looksLikeEnvelopeBody(value) };
  }
}

/** Only an entire valid bare composition object is admitted; mixed prose is not. */
export function bareEnvelope(content: string): Record<string, unknown> | null {
  const text = content.trim();
  if (!text.startsWith('{') || !text.endsWith('}')) return null;
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' && !Array.isArray(v) && v.schema === 'wanshi-composition' && v.version === 1 ? v : null;
  } catch { return null; }
}

/** Split only an initial, strongly identifiable object. A balanced prefix can
 * be quarantined without sacrificing later prose. Never execute mixed bare JSON.
 * If it is truncated, an explicit subsequent envelope is a recovery boundary. */
export function leadingWireEnvelope(content: string): { prefix: string; rest: string } | null {
  const start = content.search(/\S/);
  if (start < 0 || content[start] !== '{') return null;
  let quoted = false, escaped = false, depth = 0;
  let end = -1;
  for (let i = start; i < content.length; i++) {
    const c = content[i];
    if (quoted) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { end = i + 1; break; }
  }
  if (end >= 0) {
    const prefix = content.slice(0, end);
    return looksLikeEnvelopeBody(prefix) ? { prefix, rest: content.slice(end) } : null;
  }
  // A visibly new explicit envelope after broken JSON cannot belong to its
  // JSON value. Split at its line start; preserve the next independent work.
  let offset = 0;
  for (const line of content.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    if (offset > start && knownEnvelopeTag(fenceTag(line.replace(/\r?\n$/, '')))) {
      const prefix = content.slice(0, offset);
      return looksLikeEnvelopeBody(prefix) ? { prefix, rest: content.slice(offset) } : null;
    }
    offset += line.length;
  }
  return looksLikeEnvelopeBody(content) ? { prefix: content, rest: '' } : null;
}

/** Old saved receipts are addressed by positional index, not wire identity. If
 * framing changes those positions, never reuse those receipts or draft grants. */
export function hasMixedBareWork(content: string): boolean {
  if (bareEnvelope(content)) return false;
  const leading = leadingWireEnvelope(content);
  for (const span of scanFences((leading?.rest ?? content).split(/\r?\n/))) if (span.bare === true) return true;
  return false;
}

export function changedFenceIdentity(content: string): boolean {
  if (bareEnvelope(content)) return false; // old complete parser supported this exact case
  if (leadingWireEnvelope(content)) return true;
  const lines = content.split(/\r?\n/);
  const old: { start: number; end: number; body: string; closed: boolean }[] = [];
  const marker = /"schema"\s*:\s*"wanshi-composition"/;
  const oldSuspected = (body: string) => marker.test(body) || looksLikeEnvelopeBody(body);
  const anyMarker = marker.test(content);
  // Monotonic delimiter search: the same distant close is never searched for
  // twice. Prefix materialization is separately budgeted because legacy
  // discovery may consider overlapping unknown-code candidates.
  let end = 0, scanned = 0, firstNonblank = 0;
  const offsets = new Float64Array(lines.length + 1);
  for (let i = 0; i < lines.length; i++) offsets[i + 1] = offsets[i] + lines[i].length + 1;
  const workLimit = Math.max(256 * 1024, content.length * 4);
  for (let i = 0; i < lines.length; i++) {
    const open = FENCE_OPEN_RE.exec(lines[i]);
    if (!open) continue;
    const tag = (open[1] ?? '').toLowerCase();
    end = Math.max(end, i + 1);
    while (end < lines.length && !/```\s*$/.test(lines[end])) end++;
    if (!knownEnvelopeTag(tag) && !anyMarker) {
      firstNonblank = Math.max(firstNonblank, i + 1);
      while (firstNonblank < end && !lines[firstNonblank].trim()) firstNonblank++;
      if (firstNonblank >= end || !lines[firstNonblank].trimStart().startsWith('{')) continue;
    }
    scanned += offsets[end] - offsets[i + 1];
    // Exhaustion means identity could not be proven, not that it matches.
    // Do not transfer positional historical receipts on an ambiguous result.
    if (scanned > workLimit) return true;
    const prefix = lines.slice(i + 1, end).join('\n');
    // Match the pre-R7.03 complete-parser discovery, including its loose inline delimiter.
    if (!knownEnvelopeTag(tag) && !oldSuspected(prefix)) continue;
    const tail = lines[end]?.replace(/```\s*$/, '') ?? '';
    const body = prefix + (tail.trim() ? (prefix ? '\n' : '') + tail : '');
    const closed = end < lines.length;
    if (!knownEnvelopeTag(tag) && closed && !oldSuspected(body)) { i = end; continue; }
    old.push({ start: i, end: Math.min(end + 1, lines.length), body, closed });
    i = end;
  }
  let index = 0;
  for (const span of scanFences(lines)) {
    if (!span.envelope) continue;
    const previous = old[index++];
    if (!previous || previous.start !== span.start || previous.end !== span.end || previous.body !== span.body || previous.closed !== span.closed) return true;
  }
  return index !== old.length;
}

export function countEnvelopeFences(content: string): number {
  if (bareEnvelope(content)) return 1;
  const leading = leadingWireEnvelope(content);
  let count = leading ? 1 : 0;
  for (const span of scanFences((leading?.rest ?? content).split(/\r?\n/))) if (span.envelope) count++;
  return count;
}
