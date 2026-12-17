import { FENCE_OPEN_RE, FENCE_CLOSE_RE, knownEnvelopeTag, mixedBarePrefix, inlineEnvelopeClose, scanFences } from '../../genui/fenceAlias';

/** Streaming diagnostic framing only. It never grants execution authority or rewrites wire text.
 * All fenced code is excluded from prose progress. Strong bare envelope prefixes are quarantined
 * until balanced or a new explicit fence. Keep only lexical state, not the accumulated payload. */
export class ProseFraming {
 private fence: string | null = null;
 private bare = false;
 private depth = 0;
 private quoted = false;
 private escaped = false;
 private bareLine(line: string) {
  for (const c of line) {
   if (this.quoted) {
    if (this.escaped) this.escaped = false;
    else if (c === '\\') this.escaped = true;
    else if (c === '"') this.quoted = false;
   } else if (c === '"') this.quoted = true;
   else if (c === '{') this.depth++;
   else if (c === '}') this.depth--;
  }
  if (this.depth <= 0 && !this.quoted) this.bare = false;
 }
 accept(raw: string): boolean {
  const line = raw.replace(/\r$/, '');
  const opening = FENCE_OPEN_RE.exec(line);
  if (this.fence !== null) {
   if (FENCE_CLOSE_RE.test(line) || inlineEnvelopeClose(line, this.fence, []) !== null) this.fence = null;
   else if (knownEnvelopeTag(this.fence) && knownEnvelopeTag(opening?.[1])) this.fence = opening![1].toLowerCase();
   return false;
  }
  if (this.bare) {
   if (knownEnvelopeTag(opening?.[1])) { this.bare = false; this.fence = opening![1].toLowerCase(); }
   else this.bareLine(line);
   return false;
  }
  if (opening) { this.fence = (opening[1] ?? '').toLowerCase(); return false; }
  if (mixedBarePrefix(line)) { this.bare = true; this.depth = 0; this.quoted = false; this.escaped = false; this.bareLine(line); return false; }
  return true;
 }
 outside(): boolean { return this.fence === null && !this.bare; }
}

export function* unframedLines(text: string): Generator<string> {
 const framing = new ProseFraming();
 for (const line of text.split('\n')) if (framing.accept(line)) yield line;
}

export function hasLegacyDelivery(raw: string): boolean {
 for (const line of unframedLines(raw)) if (/^\s*\[(?:选|输入|议|终)\][^\S\r\n]*\S/.test(line)) return true;
 return false;
}

// A stopped assistant answer keeps its raw bytes in the save. The parser only
// applied complete fact lines. Never teach a later model that a dangling
// instruction (including one that looks complete) was settled.
const INCOMPLETE_DIRECTIVE = /^\s*(?:[-*+•]\s+|[-*·]\s*(?=[\[【]摘要[\]】]))?[\[【［](?:状|时|角色|账|关系|背包|任务|境|卷宗删?|货币|勘误|终|险|果|界|摘要|报|场|事实|言|谣|密|期取消|期|诺结|诺改|诺免|诺|欲足|欲|承|物转|物)[\]】］]/u;

/** An interrupted current-format turn rolls back panel intent. Only replace
 * its model-facing text, not the stored wire used to reread/copy the visible
 * authored work. Reuse the same envelope/framing classification as the host. */
function withoutWithdrawnPanels(raw: string): string {
 if (!raw.includes('```') && !raw.includes('{')) return raw;
 const lines = raw.match(/[^\n]*\n|[^\n]+$/g) ?? [];
 const wire = lines.map(line => line.replace(/\r?\n$/, ''));
 let kept: string[] | undefined, cursor = 0;
 for (const span of scanFences(wire)) {
  if (!span.envelope) continue;
  kept ??= [];
  while (cursor < span.start) kept.push(lines[cursor++]);
  cursor = span.end;
 }
 if (!kept) return raw;
 while (cursor < lines.length) kept.push(lines[cursor++]);
 return kept.join('');
}

type ModelHistoryMessage = {
 role: string; content: string; silent?: boolean; protocol?: number;
 wireFraming?: number; planning?: boolean; turnKind?: string;
};

const stopsModernStory = (message: ModelHistoryMessage): boolean =>
 message.role === 'assistant' && message.silent === true && message.protocol === 2 &&
 message.wireFraming === 2 && !message.planning && message.turnKind !== 'meta';

export function modelHistoryText(message: ModelHistoryMessage): string {
 const original = message.content ?? '';
 if (message.role !== 'assistant' || !message.silent || !original) return original;
 const raw = stopsModernStory(message) ? withoutWithdrawnPanels(original) : original;
 if (!raw || raw.endsWith('\n')) return raw;
 const end = raw.lastIndexOf('\n') + 1;
 if (!INCOMPLETE_DIRECTIVE.test(raw.slice(end))) return raw;
 // Quoted lines cannot match the anchored marker above. Inside a Markdown
 // example, a fenced panel or a bare envelope, it is only text.
 const framing = new ProseFraming();
 let wide: string | undefined;
 for (let pos = 0; pos < end;) {
  const next = raw.indexOf('\n', pos);
  const line = raw.slice(pos,next).replace(/\r$/, '');
  pos = next+1;
  if (wide) {
   if (line.trimStart().startsWith(wide) && /^ {0,3}(?:\x60+|~+)\s*$/.test(line)) wide = undefined;
   continue;
  }
  if (framing.outside() && !FENCE_OPEN_RE.test(line)) wide = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1];
  if (!wide) framing.accept(line);
 }
 return wide || !framing.outside() ? raw : raw.slice(0,end);
}


// Keep the provider's role-aligned turn nonempty when it held only withdrawn
// work. A factual host note is not a saved story sentence or an authorization.
export function requestHistoryText(message: ModelHistoryMessage): string {
 const text = modelHistoryText(message);
 return stopsModernStory(message) && text !== message.content && !text.trim()
  ? '【程序说明】上一条回复已中断，无可续用正文。'
  : text;
}
