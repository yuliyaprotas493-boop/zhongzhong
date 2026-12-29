import type { GameState } from '../types'
import { isXianxia } from '../text/genreMeta'
import { narrativeLines } from './loopRecall'
import { readCharacter } from './character'
import { entryToTip, kindToCategory, knownCharacterCoreRows, type TujianEntry } from './tujian'

export function heroEntry(item:TujianEntry,state:GameState) {
  const ch=readCharacter(state)
  return kindToCategory(item.kind)==='人物' && (item.name===ch.姓名 || item.name===ch.道号)
}
export function onlyHeroName(item:TujianEntry,state:GameState) {
  return heroEntry(item,state) && ['','主角：'+item.name,'主角:'+item.name,item.name].includes((item.desc||'').replace(/。$/,'').trim())
}
export function identityLine(state:GameState) {
  const ch=readCharacter(state)
  return [ch.性别, ch.年龄 && String(ch.年龄).replace(/岁$/,'')+' 岁',
    ch.身份 || ch.职业 || ch.办案分工 || state.identityDraw].filter(value=>typeof value==='string' && value.trim()).join(' · ')
}

const backgroundKeys=['出身','来历','过往','背景','故乡','籍贯','家境','经历','特长','随身物','循环记忆']
/** Only public character fields, never the model's private plans or core. */
export function profileFacts(state:GameState, additional:readonly string[] = []) {
  const fields = new Set([...backgroundKeys, ...additional])
  const shown = new Set<string>(['姓名','性别','年龄','身份','职业','办案分工'])
  const facts:{label:string;text:string}[]=[]
  for (const label of fields) {
    if (shown.has(label)) continue
    const raw=state.character?.[label]
    if (typeof raw!=='string' || !raw.trim() || /^(无|未知|未记录|暂无|未填写|待定)$/u.test(raw.trim())) continue
    if (!facts.some(f=>f.text===raw.trim())) facts.push({label,text:raw.trim()})
  }
  return facts
}

/** A recollection is a link to a paragraph, not a verified fact, and isn't
 * replayed to an NPC. A past in the prose should not require a separate form. */
export function personalPassages(state:GameState) {
  const ch=readCharacter(state)
  const names=[ch.姓名,ch.道号].filter((v):v is string=>!!v && typeof v==='string')
  const rows:{index:number;text:string}[]=[]
  if (!names.length) return rows
  for (let i=state.messages.length-1;i>=0 && rows.length<3;i--) {
    const m=state.messages[i]
    if (!m || m.role!=='assistant') continue
    const text=narrativeLines(m).find(line=>
      names.some(n=>line.includes(n)) && /小时候|读书时|读大学|毕业那年|刚(?:调来|入行|入职|入门|进队|入警|到队里)|多年前|初次见面|初识|第一次.{0,10}(?:见面|见到|相遇|认识|搭档|搭班|共事|出现场)|那(?:一)?年.{0,8}(?:岁|还在|刚)|从那以后|打小|儿时/u.test(line))
    if (text && !rows.some(p=>p.text===text)) rows.push({text,index:i})
  }
  return rows
}

function visibleGrade(item:TujianEntry,state:GameState) {
  return item.grade!=='凡品' || isXianxia(state.genre)
}

/** The catalog and the story search can find exactly the public identity on a card. */
export function matchesPublicEntry(item:TujianEntry,state:GameState,match:(line:string)=>boolean) {
  if ([item.name,item.kind,item.desc,...(item.aliases??[])].some(s=>s && match(s))) return true
  if (item.grade && visibleGrade(item,state) && match(item.grade)) return true
  if (heroEntry(item,state) && (match('主角 · '+identityLine(state)) || profileFacts(state).some(f=>match(f.label+' '+f.text)))) return true
  return knownCharacterCoreRows(item).some(([,text])=>match(text))
}

/** Change presentation only. Keep registry data and the public/hidden boundary intact. */
export function publicEntryTip(item:TujianEntry,state:GameState) {
  const tip=entryToTip(item)
  if (!visibleGrade(item,state)) delete tip.grade
  if (onlyHeroName(item,state)) tip.desc=['主角',identityLine(state)].filter(Boolean).join(' · ')
  return tip
}
