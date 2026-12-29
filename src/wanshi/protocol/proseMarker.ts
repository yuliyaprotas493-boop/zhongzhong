import { scanFences } from '../genui/fenceAlias'

/** Read only the aliases the transcript already displays as narrative. */
export function visibleMarkedProse(line: string): string | undefined {
  const head = line.trimStart();
  const marker = /^\[(?:正文|叙事|故事)\]/u.exec(head);
  return marker ? head.slice(marker[0].length).trim() : undefined;
}

// A few providers append unmarked editor chatter to a finished sentence.
// Require independent instruction and authoring cues; language alone is not
// a reason to delete prose. This projection never mutates the saved message.
const editorial=/\b(?:need(?:s)? (?:to (?:write|respond|answer) in )?Chinese|stop at (?:the )?decision|(?:we|I) (?:should|need to|must) (?:write|include|avoid|respond|output)|output only)\b/i
const production=/\b(?:include (?:relation|stats?|a widget)|recent state|user (?:got|asked|wants)|stop at (?:the )?decision|system prompt|token budget)\b/i
const boundary=/[。！？][”」』]?[ \t]*(?=[A-Za-z])/gu
export function storyLine(line:string, pending=false) {
  if (pending && line.length>4096 || !/[a-zA-Z]/.test(line)) return line
  // A new Chinese sentence or closing quote after the candidate means
  // this is not an isolated authoring tail. Only consider the last boundary.
  const m=Array.from(line.matchAll(boundary)).at(-1)
  if (!m) return line
  const start=m.index+m[0].length
  const tail=line.slice(start)
  if (/[。！？”」』]/u.test(tail)) return line
  const before=line.slice(0,start).trimEnd()
  for(const [open,close] of ['“”','「」','『』']) if(before.lastIndexOf(open)>before.lastIndexOf(close)) return line
  const head=editorial.exec(tail.slice(0,100))
  if (head && head.index<60 && production.test(tail.slice(head.index+head[0].length,240))) return before
  // Withhold only the initial switch until ordinary prose becomes clear.
  if (pending && tail.length<240 && (head || (tail.length<60 && /^[a-zA-Z ?!.,:;'-]+$/.test(tail)))) return before
  return line
}

/** Called on widget-free request copies. Leave protocol rows and fences intact. */
export function storyHistory(text:string) {
  if (!editorial.test(text)) return text
  const lines=text.split('\n')
  const protectedLines=new Set<number>()
  for (const span of scanFences(lines)) for(let i=span.start;i<span.end;i++) protectedLines.add(i)
  return lines.map((line,i)=>protectedLines.has(i) || /^\s*(?:\[(?!(?:正文|故事|叙事)\])|[>#{<])/.test(line)?line:storyLine(line)).join('\n')
}
