import type { GameState } from '../../types';
import { isStoryMessage } from '../turnKind';
import { isProseLine, proseLines } from '../hookWorklist';
import { ProseFraming, modelHistoryText } from './proseFraming';

// Preserve slice(start, -1) semantics at a timeline boundary without copying
// the entire game history or waking Vue proxies for every earlier message.
export function previousStory(messages: GameState['messages'], boundary: number): string {
  const length = messages.length;
  const start = boundary ? Math.trunc(boundary + 1) || 0 : 0;
  const floor = start < 0 ? Math.max(0, length + start) : start;
  for (let i = length - 2; i >= floor; --i) {
    const m = messages[i];
    if (m.role === 'assistant' && isStoryMessage(m)) return modelHistoryText(m);
  }
  return '';
}

export function lastProseLines(text: string): string[] {
  // Keep the old reverse scan for ordinary prose; framed payloads need a forward scan.
  if (text.includes('```') || text.includes('{')) return proseLines(text).slice(-3);
  const lines: string[] = [];
  for (let end = text.length; end > 0 && lines.length < 3;) {
    const separator = text.lastIndexOf('\n', end - 1);
    const line = text.slice(separator + 1, end);
    if (isProseLine(line)) lines.push(line);
    end = separator;
  }
  return lines.reverse();
}

// SSE packets and prose lines share the same boundary. Never split or search
// the accumulated prefix on each delta. Empty lines and trailing CR are data.
export class LineCursor {
  private chunk = '';
  private start = 0;
  tail = '';

  accept(chunk: string) { this.chunk = chunk; this.start = 0; }

  next(): string | undefined {
    const i = this.chunk.indexOf('\n', this.start);
    if (i < 0) {
      this.tail += this.chunk.slice(this.start);
      this.chunk = '';
      this.start = 0;
      return;
    }
    const line = this.tail + this.chunk.slice(this.start, i);
    this.tail = '';
    this.start = i + 1;
    return line;
  }
}

export class ProseCursor {
  private lines = new LineCursor();
  private tailAt = 0;
  private closedEnding = false;
  private acceptedTailEnding = false;
  private framing = new ProseFraming();
  private acceptedEnding = false;
  constructor(private note: (line: string, at: number) => void) {}

  push(text: string, at: number) {
    this.lines.accept(text);
    let first = true;
    for (let line; (line = this.lines.next()) !== undefined; first = false) {
      const joined = first && this.tailAt && !text.slice(0, text.indexOf('\n')).trim();
      if (this.framing.accept(line)) {
        this.note(line, joined ? this.tailAt : at);
        this.closedEnding ||= line.trimStart().startsWith('[终]');
      }
    }
    if (text) this.tailAt = at;
  }

  // A budget rejection still counts prose for diagnostics, but its delta must
  // not be allowed to change authorization for retrying an ending.
  acceptBudget() {
    this.acceptedTailEnding = this.framing.outside() && this.lines.tail.trimStart().startsWith('[终]');
    this.acceptedEnding = this.closedEnding;
  }
  sawEnding() { return this.acceptedEnding || this.acceptedTailEnding; }
  finish() { if (this.framing.accept(this.lines.tail)) this.note(this.lines.tail, this.tailAt); }
}
