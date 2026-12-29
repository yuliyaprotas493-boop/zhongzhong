import { chatContent } from './chatContent'
import type { GameState } from '../types'
import { completedWidgets } from '../protocol/widgetFence'
import { objectRecords } from './objectRecords'
import { clockMentions, clocksIn, indexedLines, passageMatcher, returnsIn, roundLabel, sceneNumbers } from './storyIndex'

export type SceneSource = {
  index: number
  label: string
  text: string
  widget?: string
  titleOnly?: boolean
}

type Turn = GameState['messages'][number]
const titles = new WeakMap<Turn,{raw:string; names:string[]}>()
function widgetTitles(turn:Turn) {
  const cached = titles.get(turn)
  if (cached?.raw===turn.content) return cached.names
  const names = [...new Set(completedWidgets(turn.content).map(w => w.title))]
  titles.set(turn,{raw:turn.content,names})
  return names
}

/** Never search a tool call, a submitted plan, raw markup or an uncommitted widget.
 * Limit matches, not the number of scenes inspected. */
export function findScenes(state:GameState, query:string, limit:number) {
  const result:SceneSource[] = []
  if (!query.trim() || limit<=0) return result
  if (state.chat) {
    const term = query.trim().toLowerCase()
    for (let i=state.messages.length-1;i>=0 && result.length<limit;i--) {
      const turn=state.messages[i]
      for (const part of chatContent(turn)) {
        if (!part.text.toLowerCase().includes(term)) continue
        const label = turn.role==='user' ? '我' : '种种'
        result.push({index:i,label,text:part.text})
        if (result.length>=limit) return result
      }
    }
    return result
  }
  const matches = passageMatcher(query.trim())
  const rounds = returnsIn(state)
  const scenes = sceneNumbers(state)
  const unit = state.mechanism==='time-loop' ? '轮' : '界'
  for (let i=state.messages.length-1; i>=0; i--) {
    const scene = scenes.get(i)
    if (!scene) continue
    const turn=state.messages[i]
    const label=() => [roundLabel(rounds,i,unit),'第 '+scene+' 幕'].filter(Boolean).join(' · ')
    for (const {text,times} of indexedLines(turn)) {
      if (matches(text,times)) result.push({index:i,label:label(),text})
      if (result.length>=limit) return result
    }
    const included = new Set<string>()
    for (const row of objectRecords(turn)) {
      if (!matches(row.text,row.times)) continue
      included.add(row.title)
      result.push({index:i,label:label(),text:row.text,widget:row.title})
      if (result.length>=limit) return result
    }
    for (const title of widgetTitles(turn)) {
      if (!included.has(title) && matches(title)) {
        result.push({index:i,label:label(),text:title,widget:title,titleOnly:true})
        if (result.length>=limit) return result
      }
    }
  }
  return result
}

/** Keep a hit in view, even at the end of a long paragraph. Return text nodes, not HTML. */
export function matchedExcerpt(text:string, query:string) {
  let start=text.toLowerCase().indexOf(query.toLowerCase())
  let length=query.length
  if (start<0) {
    const times=clocksIn(query)
    if (times.length) {
      for (const mention of clockMentions(text)) {
        if (!times.includes(mention.time)) continue
        start=mention.start
        length=mention.raw.length
        break
      }
    }
  }
  if (start<0) {
    // The original spelling of a matched measurement may differ from the query.
    const matches=passageMatcher(query)
    let left=0, right=text.length
    while (right-left>1) {
      const mid=(left+right)>>1
      if (matches(text.slice(mid))) left=mid
      else right=mid
    }
    start=left
    length=0
    while (length<48 && start+length<text.length && !matches(text.slice(start,start+length))) length++
    if (!matches(text.slice(start,start+length))) length=0
  }
  const from = start>34 ? start-20 : 0
  const end = Math.min(text.length,Math.max(from+115,start+length))
  return {
    before:(from?'…':'')+text.slice(from,start),
    hit:text.slice(start,start+length),
    after:text.slice(start+length,end)+(end<text.length?'…':''),
    // Quotes are contiguous, verbatim, and fit the same budget as other entry points.
    quote:text.length<=200 ? text : text.slice(from,from+200),
  }
}
