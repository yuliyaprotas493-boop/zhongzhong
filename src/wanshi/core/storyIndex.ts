import type { GameState } from '../types'
import { narrativeLines } from './loopRecall'
import { isReturnTurn } from './timelineWire'

/** All the clocks are references, not an inferred "now". Keep the exact line and speaker. */
const digit = (s: string) => '零一二三四五六七八九'.indexOf(s)
function smallNumber(s: string) {
  if (/^\d{1,2}$/.test(s)) return Number(s)
  const n = s.replace('两', '二').replace('〇','零')
  if (/^[一二三四五六七八九]?十[一二三四五六七八九]?$/.test(n)) {
    const [hi,lo] = n.split('十')
    return (hi ? digit(hi) : 1)*10 + (lo ? digit(lo) : 0)
  }
  if (n.length === 1) return digit(n)
  return /^零[零一二三四五六七八九]$/.test(n) ? digit(n[1]) : -1
}
// Match references to the same row across Arabic and Chinese numbering.
export function recordNumbers(text:string): number[] {
  const rows:number[]=[]
  for (const hit of text.matchAll(/第([零〇一二三四五六七八九十两\d]{1,3})(?=条|[、与和及]第)/gu)) {
    const n=smallNumber(hit[1])
    if (n>0) rows.push(n)
  }
  return rows
}
const clock = /(?<![\d零〇一二三四五六七八九十两])(?:(\d{1,2})[：:](\d{2})(?!\d)|([\d零〇一二三四五六七八九十两]{1,3})[点时]([\d零〇一二三四五六七八九十两]{1,3})分(?!钟))/gu
const minuteOffset=/([0-9零〇一二三四五六七八九十两]{1,3})分钟(?:以|之)?后/u
/** "昨晚九点零六分" followed by "九点零九分。三分钟以后。"
 * An exact offset can resolve the missing half-day. Do not propagate a
 * guessed evening through an entire chapter or override an explicit clock. */
function linkedEvening(before:string,after:string,h:number,min:number,prior:string | undefined) {
  if (!prior || h>=12 || !minuteOffset.test(before+after) ||
    /(?:上午|早上|清晨|今早|凌晨|早晨|半夜|午夜|明早|次日)\s*$/u.test(before)) return false
  const afterDelta=after.match(/^[。！？，“”\s、]*([0-9零〇一二三四五六七八九十两]{1,3})分钟(?:以|之)?后(?=[。！？”」]|$)/u)
  const beforeDelta=before.match(/([0-9零〇一二三四五六七八九十两]{1,3})分钟(?:以|之)?后[，、：\s“]*$/u)
  const delta=smallNumber(afterDelta?.[1] ?? beforeDelta?.[1] ?? '')
  const [ph,pm]=prior.split(':').map(Number)
  return delta>0 && delta<=59 && ph*60+pm+delta===(h+12)*60+min
}
export function* clockMentions(line:string, prior?:string) {
  for (const m of line.matchAll(clock)) {
    let h = smallNumber(m[1] ?? m[3])
    const min = smallNumber(m[2] ?? m[4])
    if (h < 0 || h > 23 || min < 0 || min > 59) continue
    const before = line.slice(Math.max(0,m.index!-18),m.index)
    if (h < 12 && /(?:下午|晚上|晚间|傍晚|夜里|午夜前|昨晚|今晚|明晚)\s*$/.test(before)) h += 12
    if (h === 12 && /(?:凌晨|半夜|午夜)\s*$/.test(before)) h = 0
    if (m[3] && h>0 && h<12 && linkedEvening(before,line.slice(m.index+m[0].length,m.index+m[0].length+22),h,min,prior)) h+=12
    const time = String(h).padStart(2,'0') + ':' + String(min).padStart(2,'0')
    prior=time
    yield {start:m.index, raw:m[0], time}
  }
}
export function clocksIn(line: string) {
  return [...new Set(Array.from(clockMentions(line), m=>m.time))]
}
/** No change to the words, copy/paste, selection offsets or reader view. */
export function splitClocks<T extends {t:string}>(seg:T, prior?:string):Array<T & {moment?:string}> {
  let offset=0
  const pieces:Array<T & {moment?:string}>=[]
  for (const {start,raw,time} of clockMentions(seg.t, prior)) {
    if(start>offset) pieces.push({...seg,t:seg.t.slice(offset,start)})
    pieces.push({...seg,t:raw,moment:time})
    offset=start+raw.length
  }
  if (!offset) return [seg]
  if(offset<seg.t.length) pieces.push({...seg,t:seg.t.slice(offset)})
  return pieces
}
const normalizePassage = (s:string) => s.toLowerCase().replace(/\s+/gu,'').replace(/：/g,':')
    .replace(/(?<![百千万亿\d零〇一二三四五六七八九十两])([零〇一二三四五六七八九十两]{1,3})(?:点([零一二三四五六七八九]+))?(?=(?:毫|厘|分|千|公)?(?:米|克|升)|公斤|英寸|岁|分钟|小时|秒钟)/gu,
      (raw,integral,decimal)=>{
        const n=smallNumber(integral)
        return n<0 ? raw : String(n)+(decimal ? '.'+[...decimal].map(digit).join('') : '')
      })
    .replace(/(\d+)((?:毫|厘|分|千|公)?米|公斤|英寸|小时)半/gu,'$1.5$2')

/** Prepare the query once when searching the whole book. */
export function passageMatcher(query:string) {
  const term = normalizePassage(query)
  const times = clocksIn(query)
  const rest = times.length ? normalizePassage(query.replace(clock,'')) : ''
  return (line:string, knownTimes?:string[]) => {
    if (!term) return true
    const clean = normalizePassage(line)
    if (clean.includes(term)) return true
    if (!times.length || !clean.includes(rest)) return false
    const values = knownTimes ?? clocksIn(line)
    return times.every(t=>values.includes(t))
  }
}
export function matchesPassage(line:string, query: string) {
  return passageMatcher(query)(line)
}

/** A scene is a visible assistant turn, not a pair of messages. */
export function sceneNumbers(st:GameState) {
  const numbers = new Map<number,number>()
  for (const [index,turn] of st.messages.entries()) {
    if (turn.role==='assistant' && !turn.silent && !turn.planning && turn.turnKind!=='meta') {
      numbers.set(index,numbers.size + 1)
    }
  }
  return numbers
}

/** Index the real committed boundaries backwards. Missing older markers never fabricate a round. */
export function returnsIn(st: GameState) {
  const result = new Map<number,number>()
  const t = st.timeline
  if (!t || t.boundary <= 0 || t.boundary >= st.messages.length) return result
  let next = t.iteration
  result.set(t.boundary, next)
  for (let i = t.boundary-1; i>=0 && next>2; i--) {
    if (isReturnTurn(st, i)) result.set(i, --next)
  }
  return result
}

export function roundLabel(returns:Map<number,number>, index:number, unit = '轮') {
  if (!returns.size) return ''
  let next = 0
  for (const [at,number] of returns) {
    if (index > at) return '第 ' + number + ' ' + unit
    next = number
  }
  return next === 2 ? '第 1 ' + unit : '此前'
}

type Turn = GameState['messages'][number]
export interface SourceLine { text:string; times:string[]; prior?:string }
const lineCache = new WeakMap<Turn, { raw:string; lines:SourceLine[] }>()
export function indexedLines(turn: Turn):SourceLine[] {
  if (turn.role !== 'assistant' || turn.turnKind === 'meta' || turn.silent || turn.planning) return []
  const existing = lineCache.get(turn)
  if (existing?.raw === turn.content) return existing.lines
  let previous:string|undefined
  const lines:SourceLine[] = narrativeLines(turn).map(text=>{
    const prior=minuteOffset.test(text) ? previous : undefined
    const hits=Array.from(clockMentions(text,prior), m=>m.time)
    if(hits.length) previous=hits.at(-1)
    return {text,times:[...new Set(hits)],...(prior ? {prior} : {})}
  })
  lineCache.set(turn,{raw:turn.content,lines})
  return lines
}

export function clockContext(turn:Turn | undefined, paragraph:string) {
  if(!turn || !minuteOffset.test(paragraph)) return
  const candidates=indexedLines(turn).filter(row=>row.text===paragraph || row.text.includes(paragraph))
  if(candidates.length===1) return candidates[0].prior
}

/** Narrow anchors for the current pass through the day. A page, memory,
 * forecast, witness statement or bare timestamp is not the protagonist's clock. */
export function daySequence(st: GameState) {
  if (st.mechanism!=='time-loop' || !st.timeline) return []
  const t=st.timeline
  const src: {time:string; text:string}[] = []
  const opening=st.messages[t.checkpointTurn]
  if (!opening) return []
  const waking=indexedLines(opening)
    .find(l=>l.times.length===1 && /醒来|醒时|睁开眼|睁眼|闹钟/.test(l.text))
  if (waking) src.push({time:waking.times[0], text:waking.text.split(/[。！？]/)[0].slice(0,100)})
  const name=String(st.character?.姓名 ?? '')
  const start=Math.max(t.boundary ? t.boundary+1 : t.checkpointTurn,0)
  for (let i=start;i<st.messages.length;i++) {
    for (const {text,times} of indexedLines(st.messages[i])) {
      if (!times.length) continue
      for (const sentence of text.split(/[。！？]/u)) {
        if (!/(赶到|到了|赶往|抵达|走进|推门|下楼|出门|离开|来到|进了|坐进|站在|回到|走到|正站|起身|抬头看|低头看|醒来|睁开眼)/.test(sentence)) continue
        if (/[“「”」]|打算|以为|预计|昨天|昨日|昨晚|曾在|还记得|记忆|上[个一]?轮|明天|档案|证词|当时|如果|假如|原本|将会|笔记|记录|预定|提醒|闹钟设/.test(sentence)) continue
        const a=name ? sentence.replaceAll(name,'我') : sentence
        if ((st.character?.性别==='女' && /(?:^|[，,])\s*他/.test(a)) ||
            (st.character?.性别==='男' && /(?:^|[，,])\s*她/.test(a))) continue
        if (!/(?:^|[，,])\s*[他她我你](?:已经|才|刚|终于|又|独自|匆匆|再次|径直)?(?:赶|到|抵|走|推|下|出|离|来|进|坐|站|回|正|起|抬|低|醒|睁|在)/.test(a)) continue
        const values=clocksIn(sentence)
        if (values.length!==1 || (src.length && values[0]<=src.at(-1)!.time)) continue
        src.push({time:values[0],text:sentence.trim().slice(0,100)})
      }
    }
  }
  return src.length<4 ? src : [src[0],...src.slice(-3)]
}

export interface TimeSpan { from:number; until:number; source:string }
const intervals = new WeakMap<Turn,{raw:string;spans:TimeSpan[]}>()
/** Only visualize explicit intervals; two unrelated times do not make a shift. */
export function intervalsIn(turn?: Turn) {
  if (!turn || turn.role!=='assistant'||turn.silent||turn.planning||turn.turnKind==='meta') return []
  if (!/\d{1,2}[:：]\d\d\s*(?:[—–\-~～至到])/.test(turn.content)) return []
  const previous=intervals.get(turn)
  if(previous?.raw===turn.content) return previous.spans
  const spans:TimeSpan[]=[]
  for(const line of narrativeLines(turn)) {
    const pair=line.match(/(?:^|[^\d])([01]?\d|2[0-3])[:：]([0-5]\d)\s*[—–\-~～至到]+\s*([01]?\d|2[0-3])[:：]([0-5]\d)(?!\d)/u)
    if(!pair || line.length>120) continue
    let from=Number(pair[1])*60+Number(pair[2])
    let until=Number(pair[3])*60+Number(pair[4])
    if(from===until) continue
    if(until<from) until+=1440
    // Shift across midnight only for consecutive entries, not arbitrary order.
    if(spans.length && from+1440===spans.at(-1)!.until){from+=1440;until+=1440}
    spans.push({from,until,source:line})
  }
  const result=spans.length>=2 && spans.length<=6 && Math.max(...spans.map(s=>s.until))-Math.min(...spans.map(s=>s.from))<=1440 ? spans : []
  intervals.set(turn,{raw:turn.content,spans:result})
  return result
}
