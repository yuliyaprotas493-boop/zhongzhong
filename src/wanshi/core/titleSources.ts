import type { GameState } from '../types'
import { narrativeLines } from './loopRecall'

type Turn = GameState['messages'][number]
type Entry = { name:string; excerpt:string }
export type TitleSource = Entry & { index:number }
export type Reading = { before:TitleSource; after:TitleSource; same:number; tail:number }
const cache = new WeakMap<Turn, { raw:string; entries:Entry[] }>()

// Preserve *what was printed*. A shortened title could be a character's
// wording, a new work, or a mistake. Don't merge them or infer an alias.
function entriesIn(turn:Turn) {
  if (turn.role!=='assistant' || turn.silent || turn.planning || turn.turnKind==='meta' || !turn.content.includes('《')) return []
  const saved=cache.get(turn)
  if (saved?.raw===turn.content) return saved.entries
  const entries:Entry[]=[]
  for (const line of narrativeLines(turn)) {
    for (const match of line.matchAll(/《([^《》\r\n]{1,36})》/gu)) {
      const name = match[1].trim()
      if (!name || entries.some(entry=>entry.name===name)) continue
      const at=match.index!
      const start=Math.max(0,Math.min(at-25,line.length-82))
      // Keep the title in the visible excerpt, even in a long paragraph.
      const excerpt=(start?'…':'')+line.slice(start,start+82)+(line.length>start+82?'…':'')
      entries.push({name,excerpt})
    }
  }
  cache.set(turn,{raw:turn.content,entries})
  return entries
}

export function titleSources(st:GameState) {
  const start=st.mechanism==='time-loop' ? st.timeline?.checkpointTurn ?? 0
    : st.timeline?.boundary ? st.timeline.boundary+1 : 0
  const sources=new Map<string,TitleSource>()
  for (let i=start;i<st.messages.length;i++) {
    for (const entry of entriesIn(st.messages[i])) {
      if (!sources.has(entry.name)) sources.set(entry.name,{...entry,index:i})
    }
  }
  return [...sources.values()]
}

// A single written difference is a reason to offer a comparison, never a
// verdict. Require a shared stem; avoid treating sequences like 01/02 as typos.
export function adjacentReadings(sources:TitleSource[]) {
  const pairs:Reading[]=[]
  const selected=sources.length>80 ? sources.slice(0,16).concat(sources.slice(-64)) : sources
  for (let j=selected.length-1;j>0 && pairs.length<4;j--) {
    const after=selected[j], b=Array.from(after.name)
    for (let i=0;i<j;i++) {
      const before=selected[i], a=Array.from(before.name)
      if (a.length<3 || b.length<3 || Math.abs(a.length-b.length)>1) continue
      let same=0, tail=0
      while (same<Math.min(a.length,b.length) && a[same]===b[same]) same++
      while (tail+same<Math.min(a.length,b.length) && a[a.length-1-tail]===b[b.length-1-tail]) tail++
      if (same<2 || Math.max(a.length,b.length)-same-tail!==1) continue
      const diff=a.slice(same,a.length-tail).join('')+b.slice(same,b.length-tail).join('')
      if (/^[一二三四五六七八九十上下中前后续零〇\d]+$/u.test(diff)) continue
      pairs.push({before,after,same,tail})
      break
    }
  }
  return pairs
}

export function titleGuidance(st:GameState,input:string) {
  const sources=titleSources(st)
  if (!sources.length) return
  // Do not seed every unrelated conversation with the opening image.
  // Check named works and questions about a work, including partial titles.
  const terms=[...new Set([...input.matchAll(/(?=([\p{L}\d]{2}))/gu)].map(hit=>hit[1]))]
  const relevant=sources.filter(s=>input.includes(s.name) || (s.name.length>=2 && terms.some(term=>s.name.includes(term))))
  const aboutWork=/题名|画名|书名|片名|曲名|叫什么|作品|字画|画框|展品|那幅|这幅|幅画|幅作品|少了一个字|美术品|题签/.test(input)
  if (!aboutWork && !relevant.length) return
  const selected=aboutWork ? [...relevant,...sources.slice(0,3),...sources.slice(-4)] : relevant
  const chosen=[...new Set(selected.map(s=>'《'+s.name+'》'))].slice(0,10)
  const variants=adjacentReadings(sources).filter(p=>[p.before,p.after].some(s=>chosen.includes('《'+s.name+'》')))
  return {
    曾出现的原写法:chosen,
    原则:'仅校对用，不主动提起。题名逐字沿用初次全称，不无故增删一字。人说的话保留原措辞，主角回忆不等于旁人知道。',
    ...(variants.length?{
      前后异文:variants.map(({before,after})=>input.includes(before.name)||input.includes(after.name)
        ? [before.excerpt,after.excerpt] : [before.name,after.name]),
      边界:'若玩家问到，两处实际说法都保留。说法不同不等于存在另一件物品、别名或有意隐瞒，不能为解释差异虚构事实。'
    }:{})
  }
}
