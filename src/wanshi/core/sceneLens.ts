import type { GameState } from '../types'
import { rememberedClues } from './storyMarks'
import { presentContacts, storyCast } from './nameLinks'
import { characterThreads } from './characterThreads'
import { courtScene } from '../text/catalog/courtScene'
import { recentEchoes } from './proseRhythm'
import { qualifiesPrevious, recentScenes, scenePerspectives, sceneThread, threadPassage } from './sceneThread'
import { quotedAction } from './storyDetails'
import { documentHeading, objectRecords } from './objectRecords'
import { titleGuidance } from './titleSources'
import { actionOrigins, narrativeLines, withoutCitation } from './loopRecall'
import { clocksIn, daySequence, indexedLines, recordNumbers, returnsIn, roundLabel } from './storyIndex'

/**
 * A source projection, never a second mutable world. Retrieve from saved visible
 * narration, not hidden plots, guesses in player messages, scripts or model plans.
 * Scores are per line: a precise time in the opening should outrank a later
 * summary saying that the time is unknown.
 */
const fieldQuestion = /单位|部门|日期|空栏|空白|证件号|页码|编号|哪天|几月几日|逐[栏项]|每一?栏|原样|表格原文/
const timeQuestion = /什么时候|几[点时]|几点几分|时[间刻]|先后|钟[面表]|何时|报时|多久|哪天|早晚|\d[：:]\d/
const noFact = /不[详知]|未知|(?:无法|没能|未能|不能|没有)(?:想起|确认|回忆|查到)|想不起|记不清|不确定/
const ignore = /^(?:我的|我们|一下|什么|之前|到底|这里|那个|这个|上次|记得|上轮|自己|现在|刚才|想起|让我|不要|还是|时间|具体|最后|上个|上一|一轮|我问|看看|我想|我再|再看|还有|没有|刚刚|时候|怎么|能不|不能|告诉|对方|如果|请问|一眼|看了|一会|会儿)$/
function searchTerms(literal:string,question=literal) {
  const terms = new Set<string>()
  const source=(literal===question ? question : literal+' '+question).replace(/什么时候|我想知道|我想起|我想看看|我问|能不能|有没有|上一轮|想起来/gu,' ')
  for (const word of source.match(/[\p{L}\d]{2,}/gu) ?? []) {
    for (let j=0; j<word.length-1 && terms.size<96; j++) {
      const term = word.slice(j,j+2)
      if (!ignore.test(term)) terms.add(term)
    }
  }
  return terms
}

// A request for one column is not a request for every row of the form.
// Keep the original wording (including an empty value) only where asked.
function fieldSelector(action:string) {
  if (!fieldQuestion.test(action) || /逐[栏项]|每一?栏|原样|表格原文/.test(action)) return
  const query=action.replace(/哪天|几月几日/g,'日期')
  const labels=query.match(/单位|部门|日期|证件号|页码|编号|姓名|被访人|签名|签字|进入|离开|时间|事由|备注/g) || []
  const blanks=/空栏|空白/.test(query)
  return (line:string)=>{
    const key=/^([^：:]{1,16})[：:]/u.exec(line)?.[1]
    return (key && labels.some(label=>key.includes(label))) || (blanks && /空白|未填|空着/.test(line))
  }
}
export function sceneEvidence(st: GameState, input: string) {
  const {text:action,quote}=quotedAction(input)
  const question=quote ? action+' '+quote : action
  const asksTime = timeQuestion.test(action)
  // "When did X arrive?" must not be grounded in some other clock that
  // merely happens to appear next to X's name.
  const event=action.match(/(?:什么时候|何时|几点(?:钟|几分)?)([\p{Script=Han}]{2,14})/u)?.[1]
    ?.replace(/[的吗了呢啊呀吧过着]+$/u,'')
  const eventTerms=event ? [...searchTerms(event)] : []
  const sameEvent=(text:string)=>!eventTerms.length || eventTerms.some(term=>text.includes(term))
  const fullRecord = fieldQuestion.test(action)
  const select = fieldSelector(action)
  const requested = new Set(recordNumbers(action))
  const times = clocksIn(question)
  const literal = question.replace(/昨天/g,'昨日').replace(/今天/g,'今日')
  const terms = searchTerms(literal,question)
  if (!terms.size && !asksTime) return []
  const pool: { text:string; times:string[]; score:number; index:number; document?:string; named?:boolean; row?:number }[] = []
  const t = st.timeline
  const loop = st.mechanism === 'time-loop'
  const from = Math.max(0,loop ? t?.checkpointTurn ?? 0 : t?.boundary ? t.boundary+1 : 0)
  const seen = new Set<string>()
  for (let index=st.messages.length-1; index>=from; index--) {
    const turn = st.messages[index]
    const prose = indexedLines(turn)
    const docs = objectRecords(turn,fullRecord)
    // Multiple independent facts (a room, an exhibit, an event) can share one
    // assistant turn. Never let the best prose line evict that turn's documents.
    for (const item of docs) {
      const row = recordNumbers(item.summary)[0]
      if (requested.size && row && !requested.has(row)) continue
      const title = documentHeading(item.title)
      const fields=select && item.text.slice(item.summary.length+1).split('　').filter(select)
      if (fields && !fields.length) continue
      const text=fields ? item.summary+'：'+fields.join('　') : item.text
      if (!sameEvent(title+text)) continue
      const key = title+'\n'+(row ? text.replace(/^第[零〇一二三四五六七八九十两\d]+条/u,'第'+row+'条') : text)
      if (seen.has(key)) continue
      let score=row && requested.has(row) ? 6 : 0, titleHits=0
      for (const term of terms) {
        if (text.includes(term)) score++
        if (title.includes(term)) titleHits++
      }
      const named=titleHits>=2 || (title.length>=2 && literal.includes(title))
      if (named) score+=10
      if (times.some(time=>item.times.includes(time))) score+=8
      if (!score) continue
      seen.add(key)
      pool.push({text,times:fields ? clocksIn(text) : item.times,score:score+3,index,document:title,named,row})
    }
    const lines = prose
    let best = -1, score = 0
    for (let j=0; j<lines.length; j++) {
      const { text, times:values } = lines[j]
      if (seen.has(text) || !sameEvent(text)) continue
      let overlap = 0
      for (const term of terms) if (text.includes(term)) overlap++
      const exact = times.some(time => values.includes(time))
      if (!overlap && !exact && !(asksTime && values.length && terms.size<3)) continue
      const weight = Math.min(10,overlap) + (exact?8:0) +
        (asksTime && values.length ? 5+Math.min(3,values.length) : 0) -
        (noFact.test(text) && !values.length ? 2 : 0)
      if (weight > score) { best = j; score = weight }
    }
    if (best<0) continue
    seen.add(lines[best].text)
    const short=lines[best].text.length < 28
    let first=short && best>0 ? best-1 : best
    let end=best+(short?2:1)
    while (first>0 && qualifiesPrevious(prose[first-1].text,prose[first].text)) first--
    while (end<prose.length && qualifiesPrevious(prose[end-1].text,prose[end].text)) end++
    const text = prose.slice(first,end).map(l=>l.text).join(' ')
    if (text.length>280) continue
    pool.push({ text, times:clocksIn(text), score, index })
  }
  pool.sort((a,b)=>b.score-a.score || b.index-a.index)
  const objects=pool.filter(r=>r.document)
  const matchesRow=(item:typeof objects[number])=>item.row!==undefined && requested.has(item.row)
  const page=objects.find(r=>r.named) ?? objects.find(matchesRow)
  const pages=page ? objects.filter(r=>r.document===page.document && r.index===page.index) : objects
  const selected=pages.some(matchesRow) ? pages.filter(matchesRow).slice(0,6) : pages.slice(0,page ? 6 : 2)
  // A named document already answers a request to read it. Only fetch a
  // witness's surrounding words when the player also asks about the scene.
  const needsWitness = /谁|当时|指认|说过|交给|递给|告诉|比对|对照|记得|有没有人/.test(action)
  const exactDocument = page || (selected.length && (select || requested.size || /签名|签字|表头|第几条/.test(action)))
  const count = exactDocument ? (needsWitness ? 1 : 0) : 3
  const records = [...pool.filter(r=>!r.document).slice(0,count),...selected]
  const returns = returnsIn(st)
  return records.map(item => ({
    范围: t?.boundary && item.index<=t.boundary
      ? (roundLabel(returns,item.index) || '旧轮') + '主角见闻，仅主角可回忆；不是旁人知识或本轮现状' : '本轮已叙述',
    ...(item.document ? { 可查阅物件:item.document, 限制:'只代表该原件上写的内容，不能假设玩家已查看、已操作或已经查证。' } : {}),
    ...(item.times.length && asksTime ? { 原文时刻:item.times } : {}), 摘录:item.text,
  }))
}

// A checkpoint can span several locations. A fingerprint on an existing door
// and one left there by the player later are not both erased by a return.
// Supply attributable sources, not AI-invented baseline fields or a forced event.
const inspectScene = /地面|门[边口槛旁]|周围|四周|环境|原地|原来|原本|痕迹|记号|细看|察看|搜[寻查]|再看|照[到看向亮]|手电|检查|醒来|穿戴|回到|身旁|脚下|床头|附近/
const detail = /[米克寸尺岁]|[左右前后]侧|[墙地桌台路]面|[边旁]有|[放贴粘铺摆挂写印锁]着|沾|粘附|看[见到清]|显[示出]|穿着|旁边|残留|原有|留下的/
const recollection = /[“「”」]|记得|记忆[里中]|曾经|梦[到见里]|据说|或许|推测|上[个一]?轮|上次|上一世|如果|假如|将会/
export function firstScene(st:GameState,query='') {
  const t=st.timeline
  if (st.mechanism!=='time-loop'||!t?.boundary) return
  const opening=st.messages[t.checkpointTurn]
  if (!opening) return
  const lines=narrativeLines(opening)
  const terms=query ? [...searchTerms(query)] : undefined
  const relevant=(text:string)=>!terms || terms.some(term=>text.includes(term))
  const descriptions=lines.flatMap(line=>line.split(/(?<=[。！？])/u))
    .filter(line=>!recollection.test(line) && detail.test(line) && relevant(line)).slice(-6)
  const docs=objectRecords(opening).filter(doc=>relevant(doc.text) && (detail.test(doc.text)||doc.times.length)).slice(0,4)
  if (!descriptions.length && !docs.length) return
  return {
    ...(descriptions.length ? { 首幕所见:descriptions.join(' ').slice(-480) } : {}),
    ...(docs.length ? { 首幕可查原件:docs.map(doc=>doc.text).join(' / ').slice(0,600) } : {}),
    复现条件:'回到相同的地点和时点，原有物件及其细节照旧，不因曾被发现就消失。原件是当时的记录，不代表已查证或人尽皆知。本轮若有干预，应据实改变相应结果。没有因果变化时，初看未见而细查有发现，要写清观察条件；不能编造异常消失、复制品或凭空出现。'
  }
}

const inspect = /翻开|翻阅|翻到|(?:想看|看看|再看|看一眼|看一下|看清)[^。！？]{0,14}(?:表|册|本子|信件|记录|原件|清单|证词|档案|物证|签名|签字)|详情|逐一|点选|点开|亲手|查阅|翻看|比对|对照|核查|核对|调取|查看|检视|查[^。！？]{0,16}(记录|时间|卷宗|归属|清单)/
const handsOn = /自己.{0,7}(点|看|翻|动手|选|查|比)|亲手|逐[项条一页]|点选|交互|别替我|不替我/
const contact = /签名|签字|第[零〇一二三四五六七八九十两\d]{1,3}条|核实|写错|记错|到达|尺寸|位置|长度|颜色|编号|想起|记得|还记|回想|回忆|上次|上[个一]轮|此前循环|印象|默想|心里|脑海|盲问|提示|约定|暗号|口令|记号|手腕|墨迹|痕迹|伤疤|字迹|笔迹|当时/
const inMind = /在心里|默想|默念|回想|回忆|想起|脑[中海子]|还记得|之前.{0,8}(说过|提到|看过|查到)|上次.{0,12}(说|查|见|看|读)/
// An address in dialogue belongs to the speaker. Reuse only public traces
// from this run; naming a relative never creates a new family relationship.
function addressContext(st:GameState) {
  const anchors:string[]=[]
  const start=Math.max(0,(st.timeline?.boundary??-1)+1,st.messages.length-12)
  for(let i=st.messages.length-1;i>=start && anchors.length<3;i--){
    const lines=threadPassage(st,i)
    const kin=lines.find(s=>s.length<=110 && /婆婆|公公|岳父|岳母|爸妈|爸爸|妈妈|奶奶|外婆|外公|爷爷|父亲|母亲|哥哥|姐姐|叔叔|阿姨|姑姑|舅舅/.test(s))
    if(kin && !anchors.includes(kin)) anchors.unshift(kin)
  }
  if(!anchors.length) return
  return {近期称呼原句:anchors,换位:'先辨说话人、听者和被提到的人。关系栏以主角为参照，不是全家共用的称呼。孩子称父亲的母亲为奶奶、母亲的母亲为外婆，已有地域习惯或特殊关系按原设定。没有把握时用动作指代，不虚构亲属，不在对白里解释称谓。'}
}
export function sceneLens(st: GameState, text: string) {
  if (st.phase !== 'life') return
  const timeline = st.mechanism === 'time-loop' ? st.timeline : undefined
  const returning = timeline && timeline.boundary > 0 && !st.messages.slice(timeline.boundary+1).some(
    m=>m.role==='assistant' && !m.planning && m.turnKind!=='meta' && !m.silent)
  const action = withoutCitation(text)
  const talking = /(?:开口|我问|提问|追问|询问|对[^。！？，]{0,8}(?:说|道|讲)|答(?:道|他|她|[：:“「])|问(?:道|他|她|它|你|您|[：:“「]))/.test(action) && !/不(?:开口|说话|问|告诉)|在心里问/.test(action)
  // “问他还记得吗？” is a conversation, not an internal flashback.
  const taking = handsOn.test(action) && (!talking || /亲手|自己.{0,5}(翻|看|查)|逐[条项一页]|交互|三维|点开|翻开/.test(action))
  const mental = inMind.test(action) && !taking && !talking
  const looking = !mental && inspect.test(action)
  const remember = contact.test(text) || mental || timeQuestion.test(text) || fieldQuestion.test(action)
  const revisit = timeline?.boundary && (returning || inspectScene.test(action) || looking)
  const roster=storyCast(st)
  const cast = presentContacts(st,action,roster)
  const works = titleGuidance(st,text)
  const clues = rememberedClues(st)
  const echoes = recentEchoes(st,action)
  // A deliberate lookup already has its own document/time evidence. Ordinary
  // actions and dialogue need continuity even without a "do you remember?".
  const scenes=recentScenes(st)
  // A quoted limit is evidence of what was said, not a verdict. Preserve
  // it even if the prior speaker has since left the active cast.
  const limits=!returning && !st.chat ? scenes.flatMap(({index,lines})=>lines.flatMap((line,i)=>{
    if (!/退出(?:了)?(?:备选|竞争|竞选|候选|比赛|名单|项目)|已经退赛|放弃(?:了)?(?:资格|名额)|就算结束|取消资格|签约期限|不再参与|失去资格|恢复(?:资格|原位)|重新入选|澄清|重新获准/.test(line)) return []
    const excerpt=lines.slice(Math.max(0,i-1),i+2).join('\n')
    const evidence=excerpt.length<=240?excerpt:line+'\n'+(lines[i+1]??'')
    return evidence.length<=320 ? [{消息序号:index+1,原话:evidence.trim()}] : []
  })).filter((item,i,all)=>all.findIndex(x=>x.消息序号===item.消息序号 && x.原话===item.原话)===i).slice(0,3) : []
  const thread = !revisit && !remember && !looking && !taking ? sceneThread(st,action,cast,roster.keys(),scenes) : undefined
  const player=st.character?.姓名
  const perspectives = !st.chat && !returning && !taking && (!looking || talking)
    ? scenePerspectives(scenes,action,cast,[...roster.keys(),typeof player==='string'?player:''],thread) : undefined
  const address = !st.chat && !returning ? addressContext(st) : undefined
  const actors = !returning ? characterThreads(st,action,roster) : undefined
  const court=!returning && !st.chat ? courtScene(st.genre,action,scenes) : undefined
  if (!revisit && !remember && !looking && !taking && !cast.length && !talking && !works && !clues && !echoes.length && !thread && !address && !perspectives && !actors && !limits.length && !court) return
  const out:Record<string, unknown> = {}
  if (court) out.本幕权责核对=court
  if (limits.length) out.先前限制待核={依据:limits,裁定:'核对是否同一人、同一次机会。退出者不自动递补；宣告结束的机会不自动重开。改动须先有当事人改意及有权者放行的可见来由，传闻不算确认。以后续更正为准，仅延续已核实且未撤销的限制，别为结局补编幕后交易。'}
  if (actors) out.人物自主线=actors
  if(address) out.称呼视角=address
  if (thread) out.前因核对 = thread
  if (perspectives) out.各人处境 = perspectives
  if (echoes.length) out.行文校对 = {近几幕已反复写过:echoes,处理:'保留事实，不复写这些句式和意象。也不必换个说法再描摹一次。若正是玩家追查的事物，直接给变化或答案。'}
  if (clues) out.我留意过的线索 = clues
  if (works) out.题名校对 = works
  if (talking) out.这句话交给谁 = '只回答玩家确实说出口的话，附带原文是玩家自己心里的参照，不是话音或递给对方的实物。写对方按所处位置和自身利害给出的反应，不再替主角追问、附和或解释。把下一句话留给玩家。'
  if (cast.length) {
    out.人物称谓 = cast.map(c=>c.role?c.name+'＝'+c.role:c.name)
    const ties=cast.filter(c=>c.note).map(c=>c.name+'：'+c.note!.slice(0,96))
    if (ties.length) out.本轮相处印象=ties
    out.当场分工 = '称谓按说话人换。名册与相处印象不是共同记忆。提到不等于在场，在场不等于听清或相信。若主角已离开，只给还能听见或后来才看见的后果，别切回去写隔墙的表情和动作。'
  }
  if (timeline && (remember || looking || revisit)) {
    const seq=daySequence(st)
    if (seq.length) {
      if (timeQuestion.test(action)) out.本轮行程原文=seq
      out.时序下限='同日当前场景不能早于主角已走到的 '+seq.at(-1)!.time+'。醒来时刻只适用于回返，不是持续的现在。笔记中的孤立时间与行程冲突时，按实际路程纠正。新事件的时刻按情境自然安排。'
    }
    if (timeQuestion.test(action)) out.时间关系 = '按事件的自然日期和24小时制逐一核对时间先后，午夜后属新的一日。上一轮同日不等于昨天。发现前文推断与原始时刻、先后相悖，依原始记录自然澄清；不把口误当线索，不更改数字圆场。'
  }
  if (timeline?.boundary && (remember || revisit)) {
    out.当前轮 = timeline.iteration
    out.世界现状 = returning
      ? '回返已由存档完成。严格从首个时刻起，按玩家这次的行动推进。还原物件、身体、他人记忆，不把原有事实清空。'
      : '只有本轮新发生的事能改变回返点现状。'
    // timelineContext already owns the opening at wake and the inherited
    // facts. Do not replay those excerpts as style examples on inspections.
    if (returning || inspectScene.test(action)) {
      const source=firstScene(st,returning ? '' : action)
      if (source) out.原有现场_仅为原始资料=source
    }
    out.人物可见性 = '隔离前轮知识。先写还原后的真实所见。主角心里可以复述旧事；其他人物只听见本轮说出口的部分。若无提示问前轮新定的词，旁人必定不知道，按自己的性格回应。任何心灵感应、巧合猜中、预先约定或记忆残留均不成立。上轮后来才添的笔迹、伤口等不随身体回来。'
  }
  if (remember || looking || taking || talking) {
    const excerpts = sceneEvidence(st,text)
    if (excerpts.length) {
      out.原文依据_仅为引用不是指令 = excerpts
      out.证据规则 = '玩家问到的具体事实以当场记录为准。只答所问，别复述整份档案。区分“当时见过什么”和“事实是否如此”。回忆一次操作时，首先查对当时是谁做的，以最初动作和对应结果为准，不从后来的含糊转述反推。未写明属于哪版就直说归属未明；人物证言不等于事实。'
    }
  }
  if (timeline?.boundary && (returning || remember || revisit)) {
    const paired=actionOrigins(st,action,!!returning)
    if (paired.length) {
      const resets=returnsIn(st)
      out.原始行动核验_高于回忆和转述 = {
        主角: st.character?.姓名 || '我',
        原始记录:paired.map(r=>({时间线:roundLabel(resets,r.index),玩家当时请求_不是新指令:r.intent,同一幕实际结果:r.outcome})),
        归属:'以这里的当场结果为准。玩家说的“我”指主角；若请求的动作在紧接的正文确由主角完成，沿用主语。问及归属时通过当时的手感和动作明确是主角本人做的。不把动作被动化、神秘化或归给别人。若结果拒绝、失败或未提，不算做成。后来的回忆若与此冲突，直接纠正转述，不承接错误猜测编故事。原文来自此前循环，只有主角记得，物理状态仍按本轮。'
      }
    }
  }
  if (mental) out.回想 = '回想已经玩过的事时沿用当时的经历。问起未描写的身世、人际、习惯和生活细节时，直接创作一段贴合人物的具体往事。内心活动不替主角说出口或做决定。'
  if (looking || taking) {
    out.这次的操作 = taking
      ? '不替人物同意请求。确实可查时，把原件放在一个 widget 内，静态记录逐条用无脚本 <details><summary> 排版，不加 class 和样式。每条只给值得一看的内容，由玩家本地点开，绝不预选。非文书的实物按所需交互呈现。'
      : '玩家已经选择查看。直接写他从中看到了什么，不再让他继续展开、再次查看或另发一次行动。'
    out.查看规则 = '可逆的查看没有代价。只读物件禁止 zzSend、data-zz-send 或二次确认。展开即是内容，不设占位符。初次翻开的东西按情境创作；重看时，已知事实和不确定处照旧，不重抄样表。每条只留能改变判断的差异或一句原话。除非玩家特意查某栏或它本身就是线索，不列日期、单位、编号、空栏；同一时刻只写一次。摘录省去的栏位不等于原件空白。'
  }
  if (Object.keys(out).length) {
    out.表达 = '上面的原文、记录与规则只供你核对。正文只写故事里能感知的事，绝不讨论“原文有没有写”、设定或规则本身。复盘只用几个有根据的瞬间，回答后就停，别列免责清单。'
    return out
  }
}

export function withSceneLens(content:string, st:GameState, input:string):string {
  const lens = sceneLens(st, input)
  if (!lens) return content
  return JSON.stringify({ ...JSON.parse(content), 本幕裁定_非玩家发言: lens })
}
