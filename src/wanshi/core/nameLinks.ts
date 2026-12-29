import type {GameState} from '../types'
import { narrativeLines } from './loopRecall'
import { entityMatcher } from './sceneThread'
import { outsideWidgets } from '../protocol/widgetFence'
import { parseRelations } from '../protocol/parser'

/* An attributed name is a link back to what the reader saw, not a guessed
 * relationship, a canonical identity or a new world fact. Require a role,
 * a plausible Chinese name and an explicit clause break or action. */
const namedRole = /(警员|警察|辅警|探员|技术员|技侦|调查员|侦探|巡警|警长|法官|检察官|值班长|刑侦队长|助理|医生助理|辅导员|教授|校长|学生|朋友|室友|房客|店主|乘务员|船员|管家|学徒|领队|上司|下属|新同事|同桌|联络员|经纪人|搭档|经办人|委托人|骑士|护卫|馆长|保安|门卫|队长|组长|同事|实习生|服务员|值班员|保管员|管理员|刑警|民警|法医|警官|律师|司机|前台|秘书|记者|护士|医生|邻居|房东|老板娘?|店员|店长|经理|老师|班长|同学|师父|师兄|师姐|师弟|师妹|掌柜|掌门|长老|将军|公主|太医|县令|船长|向导|队友|教练)(?:名叫|叫|是|名为|姓)?[ ·]*([老小阿][赵钱孙李周吴郑王冯陈林杨刘何张徐马许方姜沈江秦高蒋曹丁宋杜黄胡罗梁谢郭潘韩田叶余钟魏唐陆苏朱齐]|[赵钱孙李周吴郑王冯陈林杨刘何张徐马许方姜沈江秦高蒋曹丁宋杜黄胡罗梁谢郭潘韩田叶余钟魏唐陆苏朱齐贺萧顾温严袁程邵闻季夏白莫段傅纪孟靳池裴楚阮黎柳安凌][\p{Script=Han}]{1,2}?)(?=[，。、：！；？“”\s]|$|的(?:声音|手|脸|话|目光|视线|电话|消息|来电|名片)|敲|答|回头|弯腰|笑|进门|来了|没说|从|在|正|又|忽然|提着|抱着|端着|站在|盯着|走|看|问|说|接过|指着|伸手|抬|推|递|把|朝|带着|冲|一边|低头|转身|没有|已经|独自|刚刚|听到)/gu
export function namesInLine(line:string) {
  return [...line.matchAll(namedRole)].map(m=>({role:m[1], name:m[2]}))
}

type Turn = GameState['messages'][number]
export type Contact = {name:string;role:string;note?:string}
export type Encounter = {index:number;text:string}

// A name can arrive through a line of dialogue before anyone introduces the
// speaker. Require repeated attributions, not bare substrings or a player guess.
const attribution=/(?:^|[。！？，：；”」\s])([赵钱孙李周吴郑王冯陈林杨刘何张徐马许方姜沈江秦高蒋曹丁宋杜黄胡罗梁谢郭潘韩田叶余钟魏唐陆苏朱齐贺萧顾温严袁程邵闻季夏白莫段傅纪孟靳池裴楚阮黎柳安凌][\p{Script=Han}]{1,2}?)(?=(?:低声|轻声|小声|忽然|又|接着|笑着|冷冷地|才|却)?(?:问道|说道|反问|答道|开口|低头|抬眼|皱眉|摇头|点头|转身|停下|回答|进门|说|问|答)(?:[，。：“”！？]|得|道|了|起|的|着|看))/gu
const selfName=/(?:我叫|我是|我的名字叫|他名叫|她名叫|自我介绍[：:][“「]?)([赵钱孙李周吴郑王冯陈林杨刘何张徐马许方姜沈江秦高蒋曹丁宋杜黄胡罗梁谢郭潘韩田叶余钟魏唐陆苏朱齐贺萧顾温严袁程邵闻季夏白莫段傅纪孟靳池裴楚阮黎柳安凌][\p{Script=Han}]{1,2})(?=[，。、”」；！\s]|$)/gu
const ambiguous = /^(?:周围|周末|周一|周二|周三|周四|周五|周六|周日|周边|夏天|白天|白色|房间|方才|方才他|方才她|高声|苏醒|安静|小声|大声|低声|随后|今天|昨天|明天|正好|门口|没有|一般|晚上|警察|记者|司机)$/
// Historical public impressions only. Never read private plans, hidden actors,
// old unstructured notes, fenced examples, or one of the embedded apps as a person.
const publicCache=new WeakMap<Turn,{raw:string;list:Contact[]}>()
export function publicRelations(turn:Turn, lines:readonly string[]) {
  if (!lines.length || !turn.content.includes('[关系]')) return []
  const hit=publicCache.get(turn)
  if (hit?.raw===turn.content) return hit.list
  const list:Contact[]=[]
  let fence='', secret=false
  for (const raw of outsideWidgets(turn.content).split('\n')) {
    const s=raw.trim()
    if (!s) continue
    if (secret) {secret=false; continue}
    if (fence) { if (s.startsWith(fence)) fence=''; continue }
    if (/^(?:\x60{3,}|~{3,})/u.test(s)) {fence=s.slice(0,3);continue}
    if (/^\[(?:密|秘密|私密)\]$/u.test(s)) {secret=true;continue}
    if (!s.startsWith('[关系]') || !/::|：：/u.test(s)) continue
    const row=parseRelations([s.slice(4).trim()])[0]
    if (!row?.note || !lines.some(line=>line.includes(row.name))) continue
    list.push({name:row.name,role:row.role,note:row.note})
  }
  publicCache.set(turn,{raw:turn.content,list})
  return list
}

/** A reader may look up who a returning character used to be. This projection
 * has no write path into the current cast, relationship ledger or model. */
export function earlierImpressions(st:GameState,names:readonly string[],passages:Encounter[]) {
  const rows:{index:number;note:string;source:string}[]=[]
  const boundary=st.timeline?.boundary ?? 0
  if (boundary<=0) return rows
  const seen=new Set<string>()
  for (const source of passages) {
    if (source.index>boundary) continue
    const m=st.messages[source.index]
    if (!m || m.role!=='assistant') continue
    for (const person of publicRelations(m,narrativeLines(m))) {
      if (!person.note || !names.includes(person.name) || seen.has(person.note)) continue
      rows.push({index:source.index,note:person.note,source:source.text})
      seen.add(person.note)
    }
  }
  return rows
}

const castCache = new WeakMap<Turn,{raw:string;names:Contact[];speakers:string[]}>()
function castIn(turn:Turn,lines:string[]) {
  const prev=castCache.get(turn)
  if (prev?.raw===turn.content) return prev
  const names:Contact[]=[], speakers:string[]=[]
  for (const line of lines) {
    names.push(...namesInLine(line))
    for (const m of line.matchAll(selfName)) if (!ambiguous.test(m[1])) names.push({name:m[1],role:''})
    for (const m of line.matchAll(attribution)) if (!ambiguous.test(m[1])) speakers.push(m[1])
  }
  const cached={raw:turn.content,names,speakers}
  castCache.set(turn,cached)
  return cached
}

/** One shared, read-only index for the catalog and the next model request.
 * The relationship record is authoritative. A prose-only mention remains an
 * index entry: it never manufactures a relationship, score or permanent ID. */
export function storyCast(st:GameState,archive=false) {
  const cast=new Map<string,Contact>()
  const hero=st.character?.姓名
  const put=(c:Contact)=>{
    if (!c.name || c.name===hero || ambiguous.test(c.name)) return
    const old=cast.get(c.name)
    if (!old || (!old.role && c.role)) cast.set(c.name,old?{...old,role:c.role}:c)
  }
  for (const p of st.dash?.people ?? []) put({name:p.name,role:p.role,note:p.note})
  const first=archive || st.mechanism==='time-loop' ? 0 : (st.timeline?.boundary ?? -1)+1
  const speakers=new Map<string,number>()
  for (let i=st.messages.length-1; i>=first && cast.size<100; --i) {
    const m=st.messages[i]
    if (m.role!=='assistant'||m.silent||m.planning||m.turnKind==='meta') continue
    const lines=narrativeLines(m)
    // The archive remembers the name/occupation even if the chapter never
    // used a formal introduction. A past agreement isn't a present relation.
    if (archive) for (const p of publicRelations(m,lines)) put({name:p.name,role:p.role})
    const record=castIn(m,lines)
    record.names.forEach(put)
    for (const name of record.speakers) {
      const count=(speakers.get(name)??0)+1
      speakers.set(name,count)
      if (count===2) put({name,role:''})
    }
  }
  return cast
}

/** Prefer a revealing action or a spoken line to a bare mention. */
export function encounterText(lines:readonly string[],names:readonly string[]) {
  let best='', score=-1
  for (const text of lines) {
    if (!names.some(n=>n && text.includes(n))) continue
    const weight=Math.min(40,text.length) + (/[“「]/.test(text)?30:0) +
      (/答应|交给|递给|约定|承认|拒绝|不许|保证|告诉|认出/.test(text)?16:0)
    if (weight>score) {score=weight;best=text}
  }
  return best
}
export function encounters(st:GameState,names:readonly string[]) {
  const list:Encounter[]=[]
  for (let i=st.messages.length-1;i>=0;--i) {
    const text=encounterText(narrativeLines(st.messages[i]),names)
    if (text) list.push({index:i,text})
  }
  return list
}

/** Names and roles can carry across a reset. Personal exchanges never do. */
export function presentContacts(st:GameState,input:string,cast=storyCast(st)) {
  const newest:string[]=[]
  const first=(st.timeline?.boundary??-1)+1
  for (let i=st.messages.length-1; i>=first && newest.length<3; --i) {
    const lines=narrativeLines(st.messages[i])
    if (lines.length) newest.push(lines.join(' '))
  }
  const player=st.character?.姓名
  const mentions=entityMatcher([...cast.keys(),typeof player==='string'?player:''])
  const nearby=mentions(newest.join('\n')), direct=mentions(input)
  return [...cast.values()].filter(c=>
    nearby.has(c.name)||direct.has(c.name)||(c.role && input.includes(c.role)))
    .sort((a,b)=>Number(direct.has(b.name))-Number(direct.has(a.name))).slice(0,6)
}
export function sceneCast(st:GameState,input:string) {
  return presentContacts(st,input).map(c=>c.role?c.name+'＝'+c.role:c.name)
}
