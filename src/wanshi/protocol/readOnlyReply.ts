import {
  FENCE_OPEN_RE, FENCE_CLOSE_RE, fenceTag, knownEnvelopeTag, looksLikeEnvelopeBody, scanFences,
} from '../genui/fenceAlias';
import { recoverReadable } from '../genui/fallback/recoverReadable';
import { mindSecretHeading, stripMindSettlementText } from './parser';

/**
 * Outside-story replies and renderer-error fallback have no authority to run
 * controls, settlements or host actions. Hold only unresolved protocol text;
 * normal prose streams immediately. The same projection is used on replay.
 */
export class ReadOnlyReply {
  private visible = '';
  private line = '';
  private preview = '';
  private skipSecret = false;
  private frame: string[] = [];
  private bare = false;
  private depth = 0;
  private quoted = false;
  private escaped = false;

  push(chunk: string): string {
    const lines = chunk.split('\n');
    for (let i = 0; i < lines.length - 1; i++) {
      this.accept((this.line + lines[i]).replace(/\r$/, ''));
      this.line = this.preview = '';
    }
    const tail = lines[lines.length - 1]!;
    if (!this.skipSecret && !this.frame.length && this.preview.length === this.line.length) {
      const stop = tail.search(/[\x60{\[［【\r]/u);
      this.preview += stop < 0 ? tail : tail.slice(0, stop);
    }
    this.line += tail;
    return this.preview ? this.visible + this.preview : this.visible.trimEnd();
  }

  finish(): string {
    if (this.line) this.accept(this.line.replace(/\r$/, ''));
    if (this.frame.length) this.flushFrame();
    this.line = this.preview = '';
    return this.visible.trimEnd();
  }

  private accept(line: string): void {
    if (this.bare && knownEnvelopeTag(fenceTag(line))) this.flushFrame();
    if (!this.frame.length) {
      if (FENCE_OPEN_RE.test(line)) { this.frame.push(line); return; }
      if (!line.trimStart().startsWith('{')) { this.append(line); return; }
      this.bare = true;
    }
    this.frame.push(line);
    if (!this.bare) {
      if (FENCE_CLOSE_RE.test(line) || /[}\]]\s*\x60{3}\s*$/.test(line)) this.flushFrame();
      return;
    }
    // A formatted bare object can put its schema on a later line. Scan each
    // character once, not the whole accumulated object for each closing brace.
    for (const c of line) {
      if (this.quoted) {
        if (this.escaped) this.escaped = false;
        else if (c === '\\') this.escaped = true;
        else if (c === '"') this.quoted = false;
      } else if (c === '"') this.quoted = true;
      else if (c === '{') this.depth++;
      else if (c === '}' && --this.depth === 0) { this.flushFrame(); return; }
    }
  }

  private append(line: string): void {
    if (this.skipSecret) { if (line.trim()) this.skipSecret = false; return; }
    if (mindSecretHeading(line)) { this.skipSecret = true; return; }
    const text = stripMindSettlementText(line);
    if (text) this.visible += text + '\n';
  }

  private flushFrame(): void {
    const lines = this.frame;
    this.frame = [];
    this.bare = this.quoted = this.escaped = false;
    this.depth = 0;
    const spans = [...scanFences(lines)];
    if (!spans.length) {
      const body = lines.join('\n');
      if (looksLikeEnvelopeBody(body) || /^\s*\{\s*"schema"\s*:\s*"wanshi-/u.test(body)) this.excerpt(body);
      else for (const line of lines) this.append(line);
      return;
    }
    let at = 0;
    for (const span of spans) {
      for (; at < span.start; at++) this.append(lines[at]!);
      if (span.envelope) {
        if (span.closed || span.trailing) this.excerpt(span.body);
        else this.append('这部分交互暂时无法显示。');
        if (span.trailing) this.append(span.trailing);
      } else for (; at < span.end; at++) this.append(lines[at]!);
      at = span.end;
    }
    for (; at < lines.length; at++) this.append(lines[at]!);
  }

  private excerpt(body: string): void {
    if (this.skipSecret) { this.skipSecret = false; return; }
    const lines = recoverReadable(body);
    if (lines.length) for (const line of lines) this.append(line);
    else this.append('这部分交互暂时无法显示。');
  }
}

export function readOnlyReplyText(text: string): string {
  const reply = new ReadOnlyReply();
  reply.push(text);
  return reply.finish();
}

