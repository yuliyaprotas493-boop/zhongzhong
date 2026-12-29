import type { GameState, WidgetBlock } from '../types'
import { completedWidgets } from '../protocol/widgetFence'
import { focusRecord, registerNote, varyingFields } from './storyDetails'
import { clocksIn } from './storyIndex'

type Turn = GameState['messages'][number]
interface RecordLine { ordinal:number; slot:number; summary:string; title:string; text:string; times:string[] }
const cached = new WeakMap<Turn,{raw:string;lines:RecordLine[]}>()

/**
 * Only literal, static, inspectable document text. The fragment is inert:
 * never append to the page, run a script, copy a button or read zzState.
 * The labels say "can be read" — not that the player took any action.
 * Complex JS puzzles, hidden notes and incomplete markup aren't indexed.
 */
export function documentHeading(title:string) {
  return title.replace(/\s*[·｜|]\s*\d{1,2}[:：]\d\d\s*[-—~～至]\s*\d{1,2}[:：]\d\d\s*$/u,'') || title
}

export function inspectDocument(code:string,titleOfObject='',original=false) {
  const lines:RecordLine[]=[]
  const view = {code,title:titleOfObject,lines,slots:0}
  if (typeof document === 'undefined' || !/<details\b/i.test(code)) return view
  if (code.length>32000 || /<(?:script|style|template|iframe|object|canvas|svg|dialog)\b|\b(?:hidden|inert|on\w+\s*=|style\s*=|class\s*=)/i.test(code)) return view
  const host = document.createElement('template')
  host.innerHTML=code
  const records:{ordinal:number;part:HTMLDetailsElement;heading:Element;summary:string;rows:string[]}[]=[]
  for (const [ordinal,part] of host.content.querySelectorAll('details').entries()) {
    const heading = part.querySelector(':scope>summary')
    if (part.parentElement?.closest('details') || !heading) continue
    if ([...part.querySelectorAll('*')].some(el=>!/^(SUMMARY|P|BR|B|STRONG|SMALL|DIV|SPAN|EM|I|TIME|S|U|LABEL|UL|OL|LI|DL|DT|DD|TABLE|THEAD|TBODY|TR|TH|TD)$/.test(el.tagName))) continue
    const copy=part.cloneNode(true) as HTMLDetailsElement
    for (const br of copy.querySelectorAll('br')) br.replaceWith('\n')
    const summary=heading.textContent?.trim()
    const body=Array.from(copy.childNodes).filter(node=>node.nodeName!=='SUMMARY' && node.nodeType!==8)
      .map(node=>node.textContent?.trim()).filter(Boolean).join('\n')
    if (!summary || !body || /(?:待查|未展开|尚未展开|点击查看|^\s*\[)/.test(body)) continue
    records.push({ordinal,part,heading,summary,rows:body.split(/\n+/u).map(s=>s.trim()).filter(Boolean)})
    if (records.length>=24) break
  }
  // Only re-typeset plain passive text. No inline actions, controls, media,
  // or authored styles are rewritten. The frame still uses its normal sanitizer.
  const passive = !original && records.length>0 &&
    [...host.content.querySelectorAll('*')].every(el=>/^(DETAILS|SUMMARY|P|BR|B|STRONG|SMALL|DIV|SPAN|EM|I|TIME)$/.test(el.tagName) &&
    (!el.attributes.length || (el.tagName==='DETAILS' && el.attributes.length===1 && el.hasAttribute('open'))))
  const varying = varyingFields(records.flatMap(record=>record.rows))
  let changed = false
  for (const {ordinal,part,heading,summary,rows} of records) {
    // A mark stores this position among readable records, not the filtered
    // index. A form-only page must never make an old mark point at its neighbour.
    const slot=view.slots++
    const notes=original ? rows : rows.map(registerNote)
    const focus=original ? undefined : focusRecord(titleOfObject+' '+summary,notes,varying) ??
      (notes.some((line,i)=>line!==rows[i]) ? notes : undefined)
    if (passive && focus && !part.querySelector('details')) {
      changed=true
      part.replaceChildren(heading)
      if (!focus.length) {
        part.hidden=true
        part.open=false
      }
      for (const line of focus) {
        const paragraph=document.createElement('p')
        paragraph.textContent=line
        part.append(paragraph)
      }
    }
    const body=(focus ?? rows).join('　')
    if (!body) continue
    const text=(summary+'：'+body).slice(0,420)
    lines.push({title:titleOfObject,summary,ordinal,slot,text,times:clocksIn(text)})
  }
  if (changed) {
    view.code=host.innerHTML
    // Keep RecordLine.title as the original stable navigation key.
    view.title=documentHeading(titleOfObject)
  }
  return view
}

export function documentRecords(code:string,titleOfObject='') {
  return inspectDocument(code,titleOfObject).lines
}

export function objectRecords(turn: Turn, original=false): RecordLine[] {
  if (!turn || turn.role!=='assistant' || turn.planning || turn.silent || turn.turnKind==='meta' ||
    !/<details\b/i.test(turn.content) || typeof document === 'undefined') return []
  const hit=cached.get(turn)
  if (!original && hit && hit.raw === turn.content) return hit.lines
  const lines:RecordLine[]=[]
  let offset=0
  for (const item of completedWidgets(turn.content)) {
    const doc=inspectDocument(item.code,item.title,original)
    for (const row of doc.lines) {
      row.slot+=offset
      if (row.slot<24) lines.push(row)
    }
    offset+=doc.slots
    if (offset>=24) break
  }
  if (!original) cached.set(turn,{raw:turn.content,lines})
  return lines
}

export interface DocumentCopy {block:WidgetBlock;index:number}
export interface DocumentGroup {title:string;copies:DocumentCopy[]}

// Group the shelf, not the evidence. Selecting a different occurrence still
// opens that exact widget and attributes a quote to the right turn.
export function documentGroups(items:readonly DocumentCopy[]):DocumentGroup[] {
  const groups=new Map<string,DocumentGroup>()
  for (const item of items) {
    const title=documentHeading(item.block.title || '交互物件')
    const key=title==='交互物件' ? title+':'+item.index+':'+item.block.id : title
    const group=groups.get(key)
    if (!group) groups.set(key,{title,copies:[item]})
    else group.copies.push(item)
  }
  for(const group of groups.values()) group.copies.sort((a,b)=>b.index-a.index)
  return [...groups.values()]
}
