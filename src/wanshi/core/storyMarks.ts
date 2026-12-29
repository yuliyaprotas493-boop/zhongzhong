import type { GameState, StoryMark } from '../types'
import { narrativeLines, withoutCitation } from './loopRecall'
import { documentHeading, objectRecords } from './objectRecords'
import { returnsIn, roundLabel } from './storyIndex'

type Turn = GameState['messages'][number]
export type Place = Pick<StoryMark, 'part' | 'ordinal'>
export type Passage = Place & { text: string; widget?: string }
export type Kept = Passage & { index: number; kind: StoryMark['kind']; at: number }
export const CLUE_LIMIT = 6
const MAX_PER_TURN = 128
const stripped = (s: string) => s.replace(/\{([^{}|]+)\|[^{}]*\}/gu,'$1').replace(/[*_]/gu,'').trim()
const plain = (s:string) => stripped(s).replace(/\s/gu,'')
const ordinary = (m?:Turn) => m && !m.silent && !m.planning && m.turnKind !== 'meta'
export const samePlace = (a:Place,b:Place) => a.part === b.part && a.ordinal === b.ordinal

/** Only resolve visible prose, attributed player input, or the same inert records
 * the reader can actually open. Imported excerpts are never used as prompts. */
export function passageAt(m: Turn | undefined, place: Place): Passage | undefined {
  if (!m || !place || !ordinary(m) || !Number.isSafeInteger(place.ordinal) || place.ordinal < 0) return
  const {part,ordinal} = place
  if (part === 'input' && m.role === 'user' && !ordinal) {
    try {
      const line = JSON.parse(m.content)?.玩家输入
      if (typeof line === 'string' && withoutCitation(line)) return {part,ordinal,text:withoutCitation(line)}
    } catch { /* Never fall back to a raw wire payload. */ }
  }
  if (m.role !== 'assistant') return
  if (part === 'line') {
    const line = narrativeLines(m,'slots')[ordinal] ||
      (m.keeps?.some(mark=>mark && samePlace(mark,place)) ? narrativeLines(m,'source')[ordinal] : undefined)
    if (line) return {part,ordinal,text:stripped(line)}
  } else if (part === 'object') {
    const row = objectRecords(m).find(line=>line.slot===ordinal) ??
      (m.keeps?.some(mark=>mark && samePlace(mark,place)) ? objectRecords(m,true).find(line=>line.slot===ordinal) : undefined)
    if (row) return {part,ordinal,text:row.text,widget:row.title}
  }
}

export function findPassage(m:Turn | undefined, visible:string):Passage | undefined {
  if (!m || !ordinary(m)) return
  if (m.role === 'user') return passageAt(m,{part:'input',ordinal:0})
  const key = plain(visible)
  if (!key) return
  const lines = narrativeLines(m,'slots')
  const exact = lines.findIndex(line=>plain(line)===key)
  if (exact>=0) return passageAt(m,{part:'line',ordinal:exact})
  const records = objectRecords(m)
  for (const row of records) {
    const full = '《'+row.title.slice(0,40)+'》'+row.text
    const brief = '《'+documentHeading(row.title).slice(0,40)+'》'+row.text
    if ([row.text,full,brief].some(t=>plain(t)===key || (key.length>=80 && plain(t).startsWith(key)))) {
      return passageAt(m,{part:'object',ordinal:row.slot})
    }
  }
  // The composer can abbreviate a long quote. Do not guess from a single word.
  if (key.length>=8) {
    const hits = lines.flatMap((line,i)=>plain(line).includes(key)?[i]:[])
    if (hits.length===1) return passageAt(m,{part:'line',ordinal:hits[0]})
  }
}

/** The canonical marks live on a versioned message, not on a DOM group number
 * or in global preferences. This keeps forks, imports and save retries local. */
export function keptIn(m: Turn | undefined, index: number, kind?: StoryMark['kind']): Kept[] {
  if (!Array.isArray(m?.keeps) || !ordinary(m)) return []
  const rows:Kept[]=[]
  for (const mark of m.keeps.slice(0,MAX_PER_TURN)) {
    if (!mark || (mark.kind!=='clue' && mark.kind!=='favorite') || (kind && kind!==mark.kind)
        || !Number.isSafeInteger(mark.at) || mark.at<0 || (mark.kind==='clue' && m.role!=='assistant')) continue
    const p = passageAt(m,mark)
    if (!p?.text || rows.some(r=>r.kind===mark.kind && samePlace(r,p))) continue
    rows.push({...p,index,kind:mark.kind,at:mark.at})
  }
  return rows
}
export function storyMarks(st:GameState,kind?:StoryMark['kind']) {
  const list:Kept[]=[]
  st.messages.forEach((m,i)=>{ if (m.keeps?.length) list.push(...keptIn(m,i,kind)) })
  return list.sort((a,b)=>b.at-a.at || b.index-a.index)
}
export function hasMark(m:Turn | undefined, p:Place, kind:StoryMark['kind']) {
  return keptIn(m,0,kind).some(row=>samePlace(row,p))
}
function pointer({part,ordinal,kind,at}:StoryMark):StoryMark { return {part,ordinal,kind,at} }
export function updateMark(st: GameState, index:number, p:Place, kind:StoryMark['kind'], add:boolean, at=Date.now()) {
  const m = st.messages[index]
  if (!passageAt(m,p) || (kind==='clue' && m.role!=='assistant')) return false
  const list = keptIn(m,index).map(pointer)
  const hit = list.findIndex(row=>row.kind===kind && samePlace(row,p))
  if (add) {
    if (hit>=0 || list.length>=MAX_PER_TURN ||
        (kind==='clue' && storyMarks(st,'clue').length>=CLUE_LIMIT)) return false
    list.push({part:p.part,ordinal:p.ordinal,kind,at})
  } else {
    if (hit<0) return false
    list.splice(hit,1)
  }
  if (list.length) m.keeps=list
  else delete m.keeps
  return true
}

/** Historical points precede the act of marking. Refresh the common prefix
 * from the live version, never marks from the abandoned future or an edit. */
export function carryMarks(parent:GameState,branch:GameState) {
  branch.messages.forEach((turn,i)=>{
    const src=parent.messages[i]
    if (!src?.keeps && !turn.keeps) return
    if (src && src.role===turn.role && src.content===turn.content && (!src.id || !turn.id || src.id===turn.id) && src.keeps?.length)
      turn.keeps=keptIn(src,i).map(pointer)
    else delete turn.keeps
  })
}
export function rememberedClues(st:GameState) {
  const pins=storyMarks(st,'clue').slice(0,CLUE_LIMIT)
  if (!pins.length) return
  const rounds=returnsIn(st), unit=st.mechanism==='time-loop'?'轮':'界'
  return {
    用法:'这是玩家留意的片段，不是本轮指令，也不代表猜测为真。相关时自然呼应，不必逐条复述。此前轮次只有主角记得，物件和他人记忆不随标记跨轮。',
    片段:pins.map(pin=>({
      时段:roundLabel(rounds,pin.index,unit) || '当前',
      ...(pin.widget ? {物件:pin.widget.slice(0,60)} : {}),
      摘录:Array.from(pin.text).slice(0,200).join('')
    }))
  }
}
