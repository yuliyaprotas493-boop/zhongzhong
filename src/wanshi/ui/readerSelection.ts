/** 只取选区内可见的正文，不带朗读按钮，也不把两条消息拼成同一个人的话。 */
export function readingSelection(root: HTMLElement, range: Range) {
  if (range.collapsed || !root.contains(range.commonAncestorContainer)) return null
  const lines: string[] = []
  let index: number | undefined
  for (const span of root.querySelectorAll<HTMLElement>('[data-reading-text]')) {
    if (!range.intersectsNode(span)) continue
    const part = range.cloneRange()
    if (!span.contains(range.startContainer)) part.setStart(span, 0)
    if (!span.contains(range.endContainer)) part.setEnd(span, span.childNodes.length)
    const line = part.toString()
    if (!line.trim()) continue
    const source = span.dataset.readingText
    if (!source || !Number.isSafeInteger(+source) || +source < 0) return null
    if (index !== undefined && index !== +source) return null
    index = +source
    lines.push(line)
  }
  return index === undefined ? null : { index, text: lines.join('\n').trim() }
}
