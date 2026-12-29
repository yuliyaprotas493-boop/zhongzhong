/** This grammar belongs to both the stream and all derived views. Never
 * normalize the stored message or pass raw widget markup to the reader. */
export type WidgetFence = 'tag' | 'html' | 'md'
export const WIDGET_TAG_OPEN_RE = /^<{1,3}\s*widget(?:\s+title\s*=\s*["'“”]?([^"'“”>]+?)["'“”]?|\s+([^>]+?))?\s*>{1,3}\s*$/i
export const WIDGET_TAG_CLOSE_RE = /^<{2,3}\s*(?:\/widget|end)\s*>{1,3}\s*$/i
export const WIDGET_MD_OPEN_RE = /^\x60\x60\x60(?:widget|html-ui|ui)(?:\s+(.+))?\s*$/i
export const WIDGET_MD_CLOSE_RE = /^\x60\x60\x60\s*$/
const htmlClose = /^<\s*\/widget\s*>\s*$/i

/** Some models start a tag with <<< but finish with just > and </widget>.
 * A single HTML closing tag must NOT terminate a well-formed triple fence. */
export function widgetOpening(line:string, tag=WIDGET_TAG_OPEN_RE.exec(line)) {
  const md = !tag && WIDGET_MD_OPEN_RE.exec(line)
  if (!tag && !md) return
  const title=(tag?.[1] || tag?.[2] || (md && md[1]) || '交互物件').trim().slice(0,60)
  const fence:WidgetFence = md?'md':line.startsWith('<<') && line.endsWith('>>')?'tag':'html'
  return {title,fence}
}
export function closesWidget(line:string,fence:WidgetFence='tag') {
  return fence==='md' ? WIDGET_MD_CLOSE_RE.test(line) :
    WIDGET_TAG_CLOSE_RE.test(line) || (fence==='html' && htmlClose.test(line))
}
export function strayWidgetEnd(line:string) {
  return WIDGET_TAG_CLOSE_RE.test(line) || htmlClose.test(line)
}
const possibleWidget=/(?:<\s*\/?widget|<<\s*end|\x60\x60\x60(?:widget|html-ui|ui))/i
type Item = {title:string;code:string}

/** Omit unfinished blocks from archives without ever exposing their body
 * to the prose parser. Double terminators count as a single end. */
function project(text:string, includeTitles:boolean, blocks?:Item[]) {
  if (!possibleWidget.test(text)) return text
  const output:string[]=[]
  let active:ReturnType<typeof widgetOpening>
  let lines:string[]=[]
  for (const raw of text.split('\n')) {
    const line=raw.trim()
    if (active) {
      if (closesWidget(line,active.fence)) {
        if (blocks && lines.length) blocks.push({title:active.title,code:lines.join('\n')})
        active=undefined
        lines=[]
      } else if (blocks) lines.push(raw)
      continue
    }
    if (strayWidgetEnd(line)) continue
    active=widgetOpening(line)
    if (!active) {
      if (!blocks) output.push(raw)
    } else if (!blocks) {
      output.push(includeTitles ? '（可查看的交互物件：'+active.title.slice(0,45)+'。以玩家后续行动为准。）':'')
    }
  }
  return output.join('\n')
}
export function outsideWidgets(text:string,includeTitles=false) {
  return project(text,includeTitles)
}
export function completedWidgets(text:string) {
  const blocks:Item[]=[]
  project(text,false,blocks)
  return blocks
}
