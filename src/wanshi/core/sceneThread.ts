import type { GameState } from '../types'
import { narrativeLines, precedingAction } from './loopRecall'
import { isLifeStage } from './chapters'
import { isStoryMessage } from './turnKind'

// Consume each occurrence, not each spelling: in “林舟生叫住林舟” both
// people occur, while “林舟生” alone must never activate the shorter name.
export function entityMatcher(names:Iterable<string>) {
  const ordered=[...new Set(names)].filter(n=>n && !n.includes('\0')).sort((a,b)=>b.length-a.length)
  return (text:string)=>{
    const matches=new Set<string>()
    for (const name of ordered) {
      if (!text.includes(name)) continue
      matches.add(name)
      text=text.replaceAll(name,'\0')
    }
    return matches
  }
}

// A delivery and its failure are often split across paragraphs. Never quote
// the attempt without its immediate correction, even at an excerpt limit.
const correction=/^(?:不对|但|可惜|可是|然而|不过|却|其实|偏偏|只是|直到|话音未落)|(?:没(?:有|能)?|未(?:曾|能)?|不曾|不(?:肯|愿)|并非|并不|无法|不能|别)(?:把.{0,12})?(?:听|看|见|接|读|收|发|送|传|交|递|给|答应|说|告诉|开口|点头|同意|签|成|去|到|认出|来得及)|听不|看不|听漏|落空|退回|撤回|收回|反悔|改口|作废|未遂|取消|作罢|草稿|原封不动|说错了|认错了/
// Keep the response to a possible handoff even when it uses no explicit
// negation ("手指停在发送键上。你删掉了整段。").
const handoff=/转告|捎话|口信|耳语|低声|私信|来信|传信|电话|通话|消息|短信|纸条|递给|交给|告诉|发给|发送|写给/
export function qualifiesPrevious(previous:string,line:string) {
  return correction.test(line) || handoff.test(previous)
}

export function threadPassage(st:GameState, index:number) {
  const m=st.messages[index], request=st.messages[index-1]
  if (!m || m.role!=='assistant' || m.planning || m.silent || !isStoryMessage(m)) return []
  if (request?.role==='user') {
    if (!isStoryMessage(request)) return []
    try {
      const stage=JSON.parse(request.content)?.当前阶段
      if (stage && !isLifeStage(stage)) return []
    } catch { /* Legacy plain text. Never reuse its content. */ }
  }
  const chunks:string[]=[]
  const lines=narrativeLines(m)
  let close=''
  for(const [i,line] of lines.entries()) {
    if (i && (close || qualifiesPrevious(lines[i-1],line))) chunks[chunks.length-1]+='\n'+line
    else chunks.push(line)
    for (const q of line.match(/[“”「」『』"]/g)??[]) {
      if(close===q) close=''
      else if(!close) close=({'“':'”','「':'」','『':'』','"':'"'} as Record<string,string>)[q]??''
    }
  }
  return chunks
}

const sceneStart=(st:GameState)=>Math.max(0, (st.timeline?.boundary ?? -1)+1, st.messages.length-64)
export function recentScenes(st:GameState) {
  const start=sceneStart(st)
  const scenes:{index:number; lines:string[]; limitedInput:boolean}[]=[]
  if (st.phase!=='life' || st.chat) return scenes
  for (let index=st.messages.length-1; index>=start; --index) {
    const lines=threadPassage(st,index)
    if (lines.length) scenes.push({index,lines,limitedInput:index>start && privateCue.test(precedingAction(st,index))})
  }
  return scenes
}

// Rejoin one live thread at the point of action. The event log and cast
// provide lookup keys only. Neither a player's proposal nor a private summary
// can become a witness statement, and no projection is saved or replayed.
export function sceneThread(st:GameState, action:string, cast:readonly { name:string }[], knownNames:Iterable<string>=[], scenes=recentScenes(st)) {
  if (st.phase!=='life' || st.chat || !action || (!cast.length && !st.dash?.items?.length && !st.eventLog?.events?.length)) return
  if (scenes.length<2) return
  const start=sceneStart(st)
  const subjects=new Map<string,number>()
  function consider(name:string,weight:number) {
    if (!name || name.length<2 || name.length>32 || name===st.character?.姓名) return
    if (weight>(subjects.get(name)??0)) subjects.set(name,weight)
  }
  for (const p of cast) consider(p.name,3)
  for (const item of st.dash?.items??[]) consider(item.name,2)
  for (const e of st.eventLog?.events?.slice(-64)??[]) {
    if (e.turn<start || e.interrupted || (e.status && e.status!=='active')) continue
    for (const name of e.entities??[]) consider(name,1)
  }
  // Adjacent excerpts are not proof of causation or presence. Find the last
  // two scenes involving the same subject, in their narrated order.
  // Never excerpt half a sentence: the missing part might negate a transfer.
  // Also mask the protagonist and names outside the six-contact shortlist.
  const player=st.character?.姓名
  const names=[...subjects.keys(),...knownNames,typeof player==='string'?player:'']
  const mentions=entityMatcher(names)
  const asked=mentions(action), now=mentions(scenes[0].lines.join('\n'))
  for (const [name,score] of subjects) {
    if (asked.has(name)) subjects.set(name,10+score)
    else if (!now.has(name)) subjects.delete(name)
  }
  const ranked=[...subjects].sort((a,b)=>b[1]-a[1]).slice(0,8)
  for (const [subject,score] of ranked) {
    if (score<10 && ranked[0][1]>=10) break
    const match=entityMatcher(names.filter(name=>name.includes(subject)))
    const trace:{消息序号:number;原句:string}[]=[]
    for (const {index,lines} of scenes) {
      const text=lines.findLast(line=>line.includes(subject) && match(line).has(subject))
      if (!text) continue
      if (text.length>200) break
      if (trace.some(t=>t.原句===text)) continue
      trace.unshift({消息序号:index+1,原句:text})
      if (trace.length===2) break
    }
    if (trace.length===2 || (trace.length && asked.has(subject))) {
      return {线索:subject,本轮先后原文_仅作旁证:trace}
    }
  }
}

// Retrieval hints, NOT a parser of who knows what. Even an explicit name may
// be inside a denial, a quotation or a rumour. Keep whole lines with sources.
const privateCue=/心里|心想|暗想|默念|默想|腹诽|没说|没[有能]?告诉|没[有能]?说出口|瞒着|背着|避开|单独|私下|悄悄|低声|耳语|压低声音|只(?:给|告诉|对|跟|同|向)|别外传|没[有能]?发出|草稿|未发送/
const channel=/耳语|压低|低声|凑近|隔着|隔壁|关上门|离开|走远|不在场|听[见清到]|没听|看[见清到]|没看|转告|捎话|口信|听说|据说|信封|来信|纸条|电话|通话|听筒|挂断|免提|消息|短信|未读|已读|回信|回了|收[到下]|送到|递给|交给|告诉/
const purpose=/得去|得走|还得|赶着|急着|等着|还在|继续|答应|改口|反悔|拒绝|不肯|不收|推回|不愿|不能|不想|只想|不许|打算|本来|原定|准备|约好|要去|担心|宁可|怕|坚持|催促|说好|作罢|取消|放弃|算了/

// An input may restrict the audience, but never proves the attempted delivery.
// Source numbers refer to the same messages as 前因核对. Don't duplicate a
// secret as a new "fact" beside the new listener's name.
const relay=/转告|复述|传话|捎话|转述|转发|听说|收到了?|读完|听到|听见|得知|告知|告诉|当众|传来|传给|通知|回信|没听|未读|没发|撤回|听不清|没看见|并不知道/
const offstage=/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)/gu
const blockedAccess=/原封未动|(?:没(?:有|能)?|未曾?|不曾)(?:拆|打开|展开|翻开|点开|看|听|读|接到|收到|发出)|听不清|看不清|锁屏|无人接听/
const laterAccess=/拆开|展开|打开了?(?:那张|那封)?(?:纸条|信件?|便签|短信)|读[完到了过]|点开|看[清完过]|念出|听清|听完|复述|转告|当众|摊开|亲口|接通/
function audience(scenes:ReturnType<typeof recentScenes>,action:string,cast:readonly {name:string;role?:string}[],known:string[]) {
  const outside=action.replace(offstage,' ')
  const named=entityMatcher(known)(outside)
  const targets=cast.filter(c=>named.has(c.name) || (c.role && outside.includes(c.role) &&
    cast.filter(p=>p.role===c.role).length===1)).slice(0,3)
  const limited=scenes.filter(s=>s.limitedInput || s.lines.some(l=>privateCue.test(l))).slice(0,3)
  const blocked=scenes.find(s=>s.lines.some(l=>blockedAccess.test(l)))
  if (!limited.length && !blocked) return
  const oldest=Math.min(limited.at(-1)?.index??Infinity,blocked?.index??Infinity)
  // Keep line positions across multi-paragraph quotations. A neighbour's
  // delivery in a joined correction block is not this person's evidence.
  const rows=scenes.flatMap(({index,lines})=>{
    const visible=lines.join('\n').replace(offstage,s=>s.replace(/[^\n]+/g,' ')).split('\n')
    let offset=0
    return lines.map(line=>{
      const count=line.split('\n').length
      const clauses=visible.slice(offset,offset+count).flatMap(l=>l.split(/[。！？；]/))
      offset+=count
      return {index,line,clauses}
    }).reverse()
  })
  const route=[...new Set(rows.filter(r=>r.index>=oldest && r.clauses.some(c=>relay.test(c))).map(r=>r.index+1))]
  const denials=rows.filter(r=>r.clauses.some(c=>blockedAccess.test(c)))
  const denial=denials.find(r=>/纸条|信封|便签|短信|未读|未拆|没有打开|未打开|未展开/.test(r.line))??denials[0]
  const update=denial && rows.slice(0,rows.indexOf(denial)).find(r=>r.clauses.some(c=>laterAccess.test(c)&&!blockedAccess.test(c)))
  const cite=(r:typeof rows[number])=>({消息序号:r.index+1,...(r.line.length<=150?{原句:r.line}:{})})
  const relevant=entityMatcher(known.filter(n=>targets.some(c=>n.includes(c.name))))
  const people=targets.map(({name})=>{
    const matches=(clause:string,pattern:RegExp)=>pattern.test(clause) && relevant(clause).has(name)
    const signal=rows.find(m=>m.index>=oldest && m.clauses.some(c=>matches(c,relay)))
    const concern=rows.find(m=>m.clauses.some(c=>matches(c,purpose)))
    const source=(m:typeof rows[number])=>({消息序号:m.index+1,
      ...(m.line.length<=120 && !limited.some(s=>s.index===m.index)?{原句:m.line}:{})})
    return {涉及:name,传达待核对:signal?source(signal):'未检出具名传达，不能推定知情',
      ...(concern && concern!==signal?{此前意愿待核对:source(concern)}:{})}
  })
  return {
    ...(denial?{接触中断:{当时:cite(denial),...(update?{后来可能变化_核对是否同人同物:cite(update)}:{}),
      限制:'沿用最后实际接触的状态。持有不等于看过；打开外层不等于展开里面的东西。未读者连里面的地点、人名都不能用疑问、试探、笔谈或行动猜中。若他此刻决定看，先写他实际读到的瞬间再回应；没看就按自己的安排做，勿为接话强迫他看。'}}:{}),
    有限受众候选:limited.map(s=>s.index+1).reverse(),
    后续渠道候选:route.slice(0,4).reverse(),
    ...(people.length?{本次涉及_不等于在场:people}:{}),
    判据:'编号只供查回原话，不是传达凭证。私谈、心声和没发出的内容默认不对外。逐人核对谁把哪一句传给谁、对方是否实际接到；转达一句不开放整场，否认、未遂和被谈论都不算收到。缺证据就让他按自己的旧判断做事。禁止用新编的回忆、巧合猜中、幕后汇报给刚才的泄露找补。'
  }
}

export function scenePerspectives(scenes:ReturnType<typeof recentScenes>, action:string,
  cast:readonly {name:string;role?:string}[], knownNames:Iterable<string>, thread:ReturnType<typeof sceneThread>) {
  const mixed=privateCue.test(action)
  if (!scenes.length && !mixed) return
  const names=cast.slice(0,3).map(c=>c.name)
  const known=[...knownNames]
  const scope=audience(scenes,action,cast,known)
  const match=entityMatcher(known.filter(n=>names.some(name=>n.includes(name))))
  const lines=scenes.flatMap(({index,lines},age)=>lines.map((text,pos)=>({
    index,pos,text,age,mentions:match(text)
  })).reverse())
  type Row=typeof lines[number]
  const selected=new Set<Row>()
  let budget=420
  function include(row:Row|undefined) {
    if (!row || row.text.length>180 || row.text.length>budget || selected.size>=5 || selected.has(row)) return
    if (thread?.本轮先后原文_仅作旁证.some(t=>t.消息序号===row.index+1 && t.原句===row.text)) return
    selected.add(row)
    budget-=row.text.length
  }
  // Retain both sides of a communication boundary, including unnamed people
  // and the latest change (e.g. an unread message followed by an actual call).
  const near=lines.filter(r=>r.age<3)
  const restricted=near.find(r=>privateCue.test(r.text))
  include(restricted)
  include(near.find(r=>r!==restricted && (channel.test(r.text)||privateCue.test(r.text))))
  for (const name of names) {
    const rows=lines.filter(r=>r.mentions.has(name))
    const latest=rows[0]
    if (!latest || latest.text.length>180) continue
    include(latest)
    include(rows.find(r=>purpose.test(r.text)) ?? rows.find(r=>channel.test(r.text)))
  }
  if (!selected.size && !mixed && !restricted && !scope) return
  return {
    ...(scope?{消息来路:scope}:{}),
    ...(mixed ? {本次输入:'分清心里所想、私下传递和当众说做。只让实际接触到相应部分的人据此反应，别替主角泄露。'} : {}),
    ...(scope ? {私下消息:'换人时，只接新听者实际听到的话。独立来源须在此前已经成立，不能为了让他接上话临时发明。确需传递，就先在眼下演出传递，让玩家来得及阻止，收到以后才改变行动。知道同一件事不等于知道主角打听过它。'} : {}),
    ...(selected.size ? {相关片段_不代表在场或知情:[...selected].sort((a,b)=>a.index-b.index||a.pos-b.pos)
      .map(r=>({消息序号:r.index+1,原句:r.text}))} : {}),
    视角:'按时间读。每个人手头原有的事不会因为主角转身就停住。新消息只改变接到它的人；没收到的人也可以按原打算往前走。若他有理由隐瞒，让他为自己的目的取舍，别让所有人都变成解释剧情的证人。别重启办完的事。'
  }
}
