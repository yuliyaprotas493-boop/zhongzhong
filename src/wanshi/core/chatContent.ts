import type { GameState } from '../types'
import { chatBlocks } from '../protocol/chatReply'

// The original reply owns its sandbox. Reading, text search and model history
// see only what was said, including explicit messages sent from a component.
type Turn = GameState['messages'][number]
type Part = { text: string }
const cache = new WeakMap<Turn, { raw:string; parts:Part[] }>()

export function chatContent(m:Turn):Part[] {
  if (!m || m.silent || m.planning || typeof m.content !== 'string') return []
  if (m.role === 'user') return [{text:m.content}]
  if (m.role !== 'assistant') return []
  const found = cache.get(m)
  if (found?.raw===m.content) return found.parts
  const parts:Part[] = []
  let id = 0
  for (const b of chatBlocks(m.content,()=>++id)) {
    if (b.type==='prose') parts.push({text:b.text})
  }
  cache.set(m,{raw:m.content,parts})
  return parts
}

export function chatHistoryText(m:Turn) {
  return chatContent(m).map(p => p.text).join('\n\n')
}

// Preserve literal examples in fenced code. Only remove presentation marks
// from ordinary paragraphs; a date, price, formula or unit may be the answer.
export function chatReadingParts(m:Turn):Part[] {
  const lines:Part[] = []
  for (const p of chatContent(m)) {
    if (m.role==='user') {
      if (p.text.trim()) lines.push(p)
      continue
    }
    let fence = ''
    for (let line of p.text.split('\n')) {
      if (fence) {
        if (line.trim()===fence) { fence=''; continue }
      } else {
        fence = line.trim().match(/^(?:\x60{3,}|~{3,})/)?.[0] ?? ''
        if (fence) continue
        line = line.replace(/^#{1,6}\s+/,'').replace(/\*\*(.+?)\*\*/g,'$1')
          .replace(/\[([^\]]+)\]\(https?:\/\/[^\s)]+\)/g,'$1')
      }
      if (line.trim()) lines.push({text:line})
    }
  }
  return lines
}
