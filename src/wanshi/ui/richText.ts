// All offsets refer to the original UTF-16 string, as do slice and RegExp.index.
export type Range = [number, number]
export function clipped(ranges: Range[], start: number, length: number): Range[] {
  return ranges.filter(([a,b]) => b > start && a < start + length)
    .map(([a,b]) => [Math.max(a-start,0), Math.min(b-start,length)])
}
export function richLine(raw: string) {
  const prefix = /^\s*(?:(#{2,6})\s+|([-+*•])\s+|(\d{1,3}[.)、])\s+)/u.exec(raw)
  const kind = prefix?.[1] ? 'heading' : prefix ? 'item' : 'body'
  const marker = prefix?.[2] ? '•' : prefix?.[3]
  const offset = prefix?.[0].length ?? 0
  const text = raw.slice(offset)
  const label = kind === 'item' ? /^[^*{}，。！？：:\n]{1,12}[：:](?!\/)/u.exec(text)?.[0] : undefined
  return {kind, marker, text, offset, label}
}
export function readerLine(raw: string, ranges: Range[] = []) {
  const line = richLine(raw)
  const emphasis = clipped(ranges, line.offset, line.text.length)
  if (line.label && !emphasis.some(([a])=>a<line.label!.length)) emphasis.unshift([0,line.label.length])
  const parts: {text:string; bold:boolean}[] = []
  let prev = 0
  for (const [a,b] of emphasis) {
    if (a>prev) parts.push({text:line.text.slice(prev,a),bold:false})
    parts.push({text:line.text.slice(a,b),bold:true})
    prev = b
  }
  if (prev<line.text.length) parts.push({text:line.text.slice(prev),bold:false})
  return {...line,parts}
}
