import { h, type VNode } from 'vue';
import { sourceText } from './sourceText';

/** Opt-in, bounded inline typography; ordinary text remains ordinary text.
 * No HTML interpretation, nested markup, arbitrary CSS or link extraction.
 * Unmatched markers remain literal. Newlines survive in the containing block.
 */
export function inlineCopy(value: unknown, format: unknown, allowSource = false): string | (string | VNode)[] {
  const text = typeof value === 'string' ? value : '';
  if (format !== 'inline') return allowSource ? sourceText(value) : text;
  if (allowSource) {
    const source = sourceText(value);
    if (Array.isArray(source)) return source;
  }
  // Only complete, unambiguous single-line spans. Never eat an unpaired marker.
  const pattern = /(?:\*\*([^*\r\n]+)\*\*|\*([^*\r\n]+)\*)(?!\*)/g;
  const parts: (string | VNode)[] = [];
  let at = 0;
  for (const match of text.matchAll(pattern)) {
    const content = match[1] ?? match[2] ?? '';
    if (!content.trim()) continue;
    const start = match.index!;
    if (start > 0 && (text[start-1] === '*' || text[start-1] === '\\')) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(h(match[1] !== undefined ? 'strong' : 'em', content));
    at = start + match[0].length;
  }
  if (!parts.length) return text;
  if (at < text.length) parts.push(text.slice(at));
  return parts;
}
