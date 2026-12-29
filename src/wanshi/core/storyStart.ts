import type { GameState } from '../types'
import { GENRE_META } from '../text/genreMeta'
import { identityIn, premise } from './premise'

export function storyStart(line:string,fixed='') {
  return premise(line,GENRE_META,fixed)
}

export function drawProfile(line:string, label:string) {
  const pick = (s:string) => s[Math.floor(Math.random()*s.length)]
  const {name,gender}=identityIn(line)
  const named=name && !GENRE_META.some(g=>name===g.label) && !['我叫','我想','随便','随机','随便起','你决定','给我起'].includes(name)
  const school=label==='校园成长'||label==='青春恋爱'
  return { 姓名: named ? name : pick('沈林周陆许陈江顾徐温')+pick('知微明雨长星怀景')+pick('川宁安禾远言秋舟'),
    性别:gender || pick('男女'), 年龄:String((school?15:20)+Math.floor(Math.random()*(school?5:20))) }
}

// New games start with a world, not a line attributed to the player.
// A legacy opening keeps its original text and identity across reloads.
export function prepareOpening(label:string, modeLabel?:string, premiseLine='',simple=false): NonNullable<GameState['storyStart']> {
  const line = premiseLine.trim()
  const drawn = drawProfile(line,label)
  const profile = simple ? {姓名:drawn.姓名,性别:drawn.性别} : drawn
  return {line:line || [label,modeLabel].filter(Boolean).join(' · '),profile,
    ...(!line ? {direct:true} : {}), ...(simple ? {simple:true} : {})}
}

export function preparedOpening(state?: Pick<GameState, 'phase'|'messages'|'storyStart'> | null) {
  const opening = state?.storyStart
  if (state?.phase !== 'character' || !Array.isArray(state.messages) || state.messages.length ||
      !opening || typeof opening.line !== 'string' || !opening.line.trim() ||
      !opening.profile || !(opening.simple===true ? ['姓名','性别'] : ['姓名','性别','年龄']).every(k => typeof opening.profile[k] === 'string')) return null
  return opening
}
