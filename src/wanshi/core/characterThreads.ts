import type { GameState } from '../types'
import { namesInLine, publicRelations, type Contact } from './nameLinks'
import { entityMatcher, threadPassage } from './sceneThread'
import { peekCharacterRegistry } from './tujian'
import { allNames } from './characters/identity'
import { planOffscreen } from './characters/offscreen'
import { addDesire, advanceDesires, desireTargetCoveredByBelief } from './mind/desireWire'
import { SUPPORTED_MIND_VERSION, type MindBundleData } from './mind/types'
import { precedingAction } from './loopRecall'
import { isObservationOnlyInput } from './observationGuard'
import { isContinueInput } from './turnKind'

// Replay from committed prose rather than maintaining a second save ledger.
// An actor's own speech is a position, not proof of a fact or of sincerity.
type Trace = { 幕源:number; 内容:string; 听自?:string; 渠道?:string }
type Reversal = { 事项:string; 原决定:Trace; 转述待核?:boolean; 本人改意及缘由?:Trace; 恢复许可?:Trace; 更正待核?:Trace }
type Person = {
  decisions?:Map<string,Reversal>
  name:string; recent:Trace[]; position?:Trace; goal?:Trace; heard?:Trace; unclear?:Trace
  last:number; closed?:boolean; commission?:Trace; effect?:Trace; effectTurn?:number; cause?:Trace; relevant?:{effect:Trace;cause?:Trace}
}
const intent=/^(?:我(?:自己)?|他|她)?(?:得(?=先|赶|回|去|把|找|查|送|带|做|看|走|拿|守|等|想|救|通知|拦|赶紧)|要在|要赶|要先|要去|要把|要先|打算|决定|准备|急着|正要|还得|必须|想去|想把|想先|想要|只想|先去|来负责|负责|坚持要|去(?=叫|找|看|拿|送|通知|接|叫|查|守|办|追)|来查|来找|去找|赶去|忙着|正忙着|正在(?!等|听|睡|看着)|正忙于|正打算|这就去|会去|去把|要找|要查|得先|要带)/
const stance=/^(?:我|他|她)?(?:不信|不想|不愿|不肯|不敢|不同意|不打算|不放心|怕|怀疑|担心|认为|以为|觉得|宁可|坚持|拒绝|只信|不信任|不许|不管|不干|不去|不让|不同意)/
const stop=/^(?:我|他|她)?(?:改口|反悔|作罢|算了|取消|放弃|不去|不找了|不查了|不干了|不再|决定不|不用去了|已经办完|办妥了|办完了|回来复命|回来了)/
const failed=/没(?:有|能)?(?:听|看|读|接|收)|未(?:能)?(?:听|读|接|收)|听不|听漏|无人接听|说错了|撤回|改口|作废|听错|收回|其实并没|看不清|并未|无人应答|不对|预想|假想|假设|想象|做梦|梦见|要是|如果|听岔|不明白|没弄懂|没搞懂|只听|只读|只看|没能|听漏|半句|并非|认错/
const speech=/^(?:低声|轻声|小声|冷冷地|忽然|又|直截了当地)?(?:改口说|说(?:道)?|答(?:道)?|回答|开口|嘀咕|喊(?:道)?|道|回道|解释|提醒|交代)?[，：:]?[“「]([^”」“「\n]{2,96})[”」]/
const acts=/^(?:正蹲|正把|正拿|正要|正在|正忙|拿起|拿着|抬手|摇头|点头|转身|起身|走进|走出|推开|拉开|抓起|放下|收起|摊开|攥着|捏着|按住|伸手|蹲下|低头|把|将|递出|抽出|掏出|翻开|合上|关上|看了|盯着|指着|皱眉|拎着|站在|从|在|说|答|问|看见|听见|读到|打开|接过)/
const quoted=/“[^”]*(?:”|$)|「[^」]*(?:」|$)|『[^』]*(?:』|$)|"[^"]*(?:"|$)/gu

// Follow each named commitment on its own timeline. A vacancy, an invitation
// or a later cast list cannot stand in for a change of mind.
const withdraw=/^(?:已经|当场|正式|主动|决定|明确|再次|又)*(?:退出|放弃|拒绝|辞去|撤回|不再参加|不再担任|不再接受|不再负责|不再参与|不肯签|不愿接)(?:了)?([^，。；！？”」\n]{1,32})/
const doubtful=/[?？]|如果|据说|传闻|假如|听说|并未|没有|并不|未曾|不能|没能|拒绝恢复|不愿恢复|尚未|并非|否认|打算|可能|是否|想象|假设|原本|差点|未获|传言|没批准|不批准|并没/
function decisionsIn(text:string,index:number,people:Map<string,Person>,match:(s:string)=>Set<string>) {
  if (!/退出|放弃|辞去|撤回|拒绝|不再|不肯|不愿|改口|重新|恢复|澄清|更正|改主意|辟谣|撤销/.test(text)) return
  if (/想象|假想|梦见|预想的画面|假设/.test(text)) return
  // Quotes can report a withdrawal. They never authorize reinstatement.
  const opaque=text.replace(quoted,q=>' '.repeat(q.length))
  for (const m of text.matchAll(/[^。！？；\n]+[。！？；]?/gu)) {
    const line=m[0].trim()
    if (!line || line.length>180) continue
    const visible=opaque.slice(m.index,m.index+ m[0].length).trim()
    const trace={幕源:index+1,内容:line}
    const next=text.slice(m.index+m[0].length).trimStart().split(/[。！？；\n]/,1)[0]
    const correction=/^不对(?:[，,：:]|$)|^(?:这|那|但|其实|然而|原来|事实上|随后).{0,60}(?:澄清|更正|误传|谣言|驳回|撤销|作废|假消息|说错|否认|并未|不属实|同名选手)/.test(next)
    const names=[...match(line)].filter(n=>people.has(n))
    for (const name of names) {
      const p=people.get(name)!
      const direct=line.startsWith(name) && visible.startsWith(name)
      const body=line.slice(line.indexOf(name)+name.length).replace(/^(?:说|说道|答道|宣布)[：:，]?[“「]我/,'')
      const out=withdraw.exec(body)
      if (out && !doubtful.test(line) && !/澄清|更正|辟谣|不属实|误传|谣言|消息有误/.test(line)) {
        const subject=out[1].replace(/(?:了|的决定|的消息)$/u,'').trim()
        if (subject.length<2) continue
        p.decisions??=new Map()
        const reported=!direct
        const old=p.decisions.get(subject)
        if (!old || !reported || (old.转述待核 && !old.本人改意及缘由 && !old.更正待核))
          p.decisions.set(subject,{事项:subject,原决定:trace,...(reported?{转述待核:true}:{})})
        if (correction) p.decisions.get(subject)!.更正待核={幕源:index+1,内容:next.slice(0,120)}
        else if (!reported && p.goal?.内容.includes(subject)) p.goal=undefined
        continue
      }
      if (!p.decisions || !visible.includes(name) || names.length!==1) continue
      for (const d of p.decisions.values()) {
        if (!visible.includes(d.事项)) continue
        if (correction || /澄清|更正|辟谣|不属实|是误传|撤销|驳回|作废/.test(visible)) {
          d.更正待核=correction?{幕源:index+1,内容:next.slice(0,120)}:trace
          delete d.恢复许可
          continue
        }
        if (doubtful.test(line) || /未|没|不|拒绝|否决|撤销|却|但|只是|还在考虑|准备|想要|希望|明天|将要|打听|询问|申请书|承诺|要求|其他人/.test(visible)) continue
        const reason=visible.slice(name.length)
        const renewed=/^(?:因为|由于|得知|收到|看到|听完|看完|为了|确认)[^，。]{2,42}，?(?:他|她)?(?:决定|才|便|于是)?(?:(?:重新|再次)(?:申请|报名|接受|签下|同意|加入|参加)|改口答应)([^，。！？]*)[。！]?$/u.exec(reason)
        if (direct && renewed && renewed[1].includes(d.事项)) {
          d.本人改意及缘由=trace
          delete d.恢复许可
        } else if (d.本人改意及缘由 && !d.更正待核) {
          const grant=/^(?:导演|制片方|公司|主办方|负责人|委员会|组委会|队长|领队|掌门|院方|校方|老板|经理|主管|评委会)(?:当场|正式|随后|亲自|最终)?(?:批准|同意|准许|确认)([^。！]+)[。！]?$/u.exec(visible)
          if (grant && ['恢复','重新加入','重新参加','重新入选','重新接任'].some(verb=>
            ['','资格'].some(end=>[name+verb+d.事项+end,verb+name+'的'+d.事项+end].includes(grant[1])))) d.恢复许可=trace
        }
      }
    }
  }
}

// A bare mention, forwarded narration, player proposal or even "A told B"
// does not prove receipt. Match sender, exact payload and named reception
// together. Never copy the sender's other memories or infer the next hop.
function receive(text:string,names:Map<string,Person>,hero:string,index:number) {
  if (failed.test(text) || /难道|仿佛|好像听|似乎听|听见.+说.+[？?]$/.test(text)) return
  const pattern=/(?:^|[。！？\n])([\p{L}·]{1,16}?)(对|向|告诉|低声告诉|转告|通过电话告诉|发消息给)([\p{L}·]{1,16}?)(?:低声说|说|说道)?[：:，]?[“「]([^”」“「\n]{2,80})[”」][。！？，\s]*([\p{L}·]{1,16}?)(听清了(?:这句话|这番话|这句)?|听完(?:这句话|这番话|这句)?|读完(?:这条消息|短信|消息)?|看完消息)(?=[。，；！？\n]|$)/gu
  const heard=/(?:^|[。！？\n])([\p{L}·]{1,16}?)(听见|听清|亲耳听到|听到)(?:了)?([\p{L}·]{1,16}?)(?:低声)?说[：:，]?[“「]([^”」“「\n]{2,80})[”」](?=[。，；！\n]|$)/gu
  const receipts=[...text.matchAll(pattern),...text.matchAll(heard)].sort((a,b)=>a.index-b.index)
  for (const m of receipts) {
    if (text.slice(0,m.index).replace(quoted,q=>/[”」』"]$/.test(q) && q.length>1?'':'“').includes('“')) continue
    const [,from,how,to,words,who,ack]=m.length===5
      ? ['',m[3],'说',m[1],m[4],m[1],m[2]] : m
    const p=names.get(to)
    if (!p || p.closed || names.get(from)?.closed || p===names.get(from) || to!==who || to===from || !(names.has(from) || from===hero || from==='你')) continue
    if ((how==='发消息给')!==/读完|看完消息/.test(ack)) continue
    p.heard={幕源:index+1,内容:words,听自:from,渠道:how+'→'+ack}
  }
}

// A request can disqualify a claim of initiative. It never grants a character
// knowledge, never proves acceptance and isn't itself an action in the world.
const requestCue=/请你|请他|请她|拜托|麻烦|劳驾|烦请|通知|交代|吩咐|委托|派人|让他|让她|叫他|叫她|命令|要求|嘱咐|托付|你(?:们)?(?:去|先|把|来|负责|帮|替)|帮我|替我|能不能|可不可以|能否|给我(?:去|找|拿|查)/
function requested(input:string,name:string) {
  if (!input || isObservationOnlyInput(input)) return false
  if (/(?:没有|没|不曾|没能|并未|并没|不打算|不想|不再|从未|并不)(?:要|再|去)?(?:让|叫|请|派|托|交代|吩咐|要求|委托|安排|通知)/.test(input)) return false
  if (requestCue.test(input) || /[“「：](?:先|去|把|给|快|替我|帮我|别|不要|赶紧)/.test(input)) return true
  const at=input.indexOf(name)
  return at>=0 && (/(?:让|叫|请|托|派|要|劝|嘱咐|指使|安排)$/.test(input.slice(0,at)) ||
    /^[，：、 “「]*(?:去|来|帮|把|负责|先|快|替我|给我|赶紧)/.test(input.slice(at+name.length)))
}

// Shared wording identifies a possible contention, not an item ID or
// permission to move anything. Keep the original action for adjudication.
function intersects(a:string,b:string) {
  const words=new Set<string>()
  for(const hit of a.matchAll(/(?=([\p{L}\d]{2}))/gu)) {
    if (!/^(?:我去|我得|我来|得去|先去|我要|我先|去找|要去|我把|你把|请你|我的|你的|自己|已经|正在|现在|这个|那个|这张|那张|这份|那份|一下|准备|先把|我要|我想|直接|打算|拿起|打开|看着|他们|我们|还是|只要|今天|不能|可以)$/.test(hit[1])) words.add(hit[1])
  }
  return [...words].some(w=>b.includes(w))
}
const changed=/^(?:已经|当场|径直|抢先|先行|随即|却|直接|转身|一把|又|终于|亲手|擅自|索性|干脆|也|竟|先)*(?:(?:把|将)[^，。！？；]{1,36}?)?(?:锁上|锁住|锁进|收走|收回|收起|封住|封好|封死|撤下|撤走|撕掉|撕下|撕碎|剪断|剪掉|带走|取走|拿走|抢走|卖掉|卖给|送走|交给|交出|交还|推走|关上|合上|放走|关掉|打开|拔掉|拔下|按下|划掉|换掉|撤销|取消了|退回|寄出|递交|签下|签了|签好|发出|发走|丢进|扔进|盖上|盖了|扣下|藏进|塞进|装进|搬走|挪走|推开|拦住|挡住|抢下|抢过|抽走|夺走|拒收|拒签|宣布|下令|叫停|停掉|关停|改成|退了|买下|定下|销毁|交到|送进|递给|还给)/
const unresolved=/没能|没有|没把|没来得及|未能|失败|未遂|打算|准备|正要|不成|不动|不下|不了|未果|如果|仿佛|本想|险些|差点|想要|几乎|似乎|试图|试着|可能|未必|或许|将要|本来|原本|据说|听说|曾经|昨天|昨日|去年|上次|曾把|过去|是否|能否|好像|梦里|想象|只是想|假装|并不|并未|没成功|可惜|不对|[?？]/

function initiative(p:Person,turn:number,beliefs:MindBundleData) {
  const g=p.goal
  if (!g || p.closed || p.unclear) return
  const born=g.幕源, holder=p.name
  // One decision window per committed story turn, not a claim about clock
  // time. Replay at most until the first attempt, never repeat an outcome.
  const knownToPerson=desireTargetCoveredByBelief(beliefs,holder,g.内容)
  if (!knownToPerson) return
  const urgent=/赶|立刻|马上|这就|急着|必须/.test(g.内容)
  // Abstract initiative costs only: no inferred inventory, ETA or location.
  let state=addDesire({mind:beliefs},{holder,kind:'本人表态',target:g.内容,turn:born,
    drive:urgent?9:7,means:urgent?3:2.5,obstacle:5}).state
  let step='', processed:readonly string[]=[]
  for(let n=0;n<=Math.min(2,turn-p.last);n++) {
    const plan=planOffscreen({lifeStatus:'unknown',inScene:false,dueItems:[],processed,
      timeTrust:'unknown',lastConfirmedTime:null,
      relatedEvents:[{key:born+':'+n,eventId:String(born),knownToPerson}]})
    if (!plan.updates.length) break
    processed=plan.processedAfter
    const result=advanceDesires(state,{turn:born+n,opportunities:{[holder]:0.65}})
    state=result.state
    const kind=result.intents[0]?.action
    if (kind==='prepare') step='筹备'
    if (kind==='scheme') return n===turn-p.last?'自行尝试':'已调度，不重复，等可见后果'
  }
  return step
}

export function characterThreads(st:GameState,action:string,roster:Map<string,Contact>) {
  if (st.chat || st.phase!=='life') return
  const hero=typeof st.character?.姓名==='string'?st.character.姓名:''
  const registry=peekCharacterRegistry(st.tujian)
  const ids=new Map<string,string|null>()
  for (const person of Object.values(registry?.people??{})) {
    if (!Array.isArray(person?.names) || person.names.some(n=>!n || typeof n.value!=='string')) return
    const aliases=allNames(person)
    const active=person.life && person.life.status!=='dead' && !aliases.includes(hero)
    for (const n of aliases) ids.set(n,active && person.id && !ids.has(n)?person.id:null)
  }
  const people=new Map<string,Person>(), byId=new Map<string,Person>()
  const scenes:{index:number;lines:string[]}[]=[]
  const known=new Set(roster.keys())
  for(let i=(st.timeline?.boundary??-1)+1;i<st.messages.length;i++) {
    const lines=threadPassage(st,i)
    if (!lines.length) continue
    scenes.push({index:i,lines})
    for(const c of publicRelations(st.messages[i],lines)) known.add(c.name)
  }
  for(const name of known) {
    if (name===hero || !/^[\p{L}·]{1,16}$/u.test(name) || /^(你|我|他|她|自己|主角|玩家)$/.test(name)) continue
    const id=ids.has(name)?ids.get(name):name
    if (!id) continue
    const p=byId.get(id)??{name,recent:[],last:0}
    byId.set(id,p); people.set(name,p)
  }
  if (!people.size) return
  const match=entityMatcher([...known,...ids.keys(),hero])
  const minds=new Map<Person,MindBundleData>()
  let turn=0, lastId:string|undefined
  for(const {index,lines} of scenes) {
    const id=st.messages[index].turnId, prev=st.messages[index-1]
    if (!(id && id===lastId) && !(prev && isContinueInput(prev))) turn++
    lastId=id
    const input=precedingAction(st,index)
    const addressed=match(input)
    const namedRequest=[...addressed].filter(n=>people.has(n) && requested(input,n) &&
      /(?:让|叫|请|托|派|要|劝|嘱咐|指使|安排|对|跟|向|和|找|问)$/.test(input.slice(0,input.indexOf(n))))
    const text=lines.join('\n')
    decisionsIn(text,index,people,match)
    receive(text,people,hero,index)
    if (/预想的画面|假想|假设|想象中|梦见/.test(text)) continue
    // Keep quotes opaque when finding subjects; restore only direct speech.
    const quotes:string[]=[]
    const surface=text.replace(quoted,q=>'\0'+(quotes.push(q)-1)+'\0')
    // A postposed speaker tag may refer to one explicit subject in the
    // immediately preceding action paragraph. Never carry a pronoun across
    // a speaker change, an unanchored line, another named person or a turn.
    let anchor=''
    const attributed=surface.split('\n').map(line=>{
      const prev=anchor
      anchor=''
      const t=line.trim(), names=[...match(t)]
      const post=/^(\0\d+\0)([\p{L}·]{1,16}?)(?:说|答道|说道|回答|道)(?=[，。！：]|$)/u.exec(t)
      if (post) {
        const speaker=/^[他她]$/.test(post[2])?prev:post[2]
        if (people.has(speaker)) {
          const tail=t.slice(post[0].length).replace(/^[，：](\0\d+\0)/,(_,q)=>'。'+speaker+'说：'+q)
          return speaker+'说：'+post[1]+tail
        }
      }
      if (names.length===1 && t.startsWith(names[0]) && people.has(names[0])) {
        const body=t.slice(names[0].length)
        const clauses=body.split(/[，。；！？]/).filter(Boolean)
        const sameSubject=clauses.slice(1).every(c=>/^(?:重新|接着|又|随手|随后|顺手|朝|向|继续|再)(?:捡起|拿起|放下|收起|望|看|摸|抬|转|走|把|[^\s]{1,6}看了)/.test(c) || /^.{1,8}方向(?:远远)?传来[^人喊说叫]*响$/.test(c))
        if (sameSubject && /^(?:合上|把|放下|收起|推开|拿起|抓起|拎着|掏出|摊开|攥着|捏着|低头|抬手|转身|蹲下)/.test(body) && !/[\0他她你我]|有人|别人|对方|另一个|旁人|队员|男人|女人|身边|身后|身前|旁边的|身旁|走来|进来|进门|走进|走过来|走出|过来|来人|一名|一个|说|问|答|喊|走远|离去|离开|转述/.test(body)) anchor=names[0]
      }
      return line
    }).join('\n')
    const separated=attributed.replace(/(\0\d+\0)(?=[\p{L}])/gu,'$1。')
    const sentences=separated.split(/[。！？；\n]/).filter(s=>s.trim())
    for(const [lineIndex,sentence] of sentences.entries()) {
      let s=sentence.trim().replace(/^(?:不对|其实|原来|事实上)[，,]/,'')
      const intro=namesInLine(s).find(c=>s.startsWith(c.role+c.name))
      if (intro) s=s.slice(intro.role.length)
      if (!s || s.length>180) continue
      const name=[...match(s)].find(n=>s.startsWith(n))
      const p=name && people.get(name)
      if (!p || !name) continue
      const body=s.slice(name.length).replace(/\0(\d+)\0/g,(_,i)=>quotes[+i]??'')
      if (p.heard && /^(?:当时|其实|实际上|刚才|原来|压根|根本|并)*(?:没(?:有|能)?|未曾?|不曾)(?:听见|听到|听清|读到|看到|看清|收到)/.test(body) &&
        /那句话|那一?句|那一?条|那番话|刚才的话|上次的|先前的/.test(body) &&
        ![...match(body)].some(n=>n!==p.heard?.听自)) p.heard=undefined
      if (/^(?:死了|已死|去世|断了气|咽了气|身亡)/.test(body)) {p.closed=true;continue}
      const said=speech.exec(body)?.[1]
      const own=(said??body.split(/[，：、“「]/)[0]).trim()
      if (!said && /[“「\0]|^(?:你|我|他|她)|^(?:在|从).*?(?:听说|得知)/.test(own)) continue
      if (said && /^(?:他|她|你|他们|她们|你们)/.test(own)) continue
      if (!own || own.length>64 || /[？?]|如果|假如|要是|本来|原本|差点|差一点|据说|听说|转述/.test(own)) continue
      const done=/^(?:已经|终于|总算|刚刚|刚)?(?:办好|办完|找到了|查到了|完成|带回|回来了|已经回来|折返|返回|没能|去不了|无法|没找到|没有找到)/.test(own.replace(/^我/,'')) || (!!said && /^[\p{L}·]{1,12}没找到[。！]?$/u.test(own))
      const effect=!said && changed.test(own) && !unresolved.test(body) && !failed.test(body)
        && !/没|未|不肯|试|一直想|要把|刚要|想把|正要|却|但是|并非|被迫|奉命|照办|按照/.test(body)
        && !/^(?:不对|实际上|原来|其实|然而|可是|但|却|并没有|根本没|没能|没成功|没有|并未|未能)/.test(sentences[lineIndex+1]?.trim()??'')
        && !text.includes(s+'？') && !text.includes(s+'?')
      if (!effect && !done && !said && !acts.test(own) && !intent.test(own) && !stance.test(own) && !stop.test(own)) continue
      const trace={幕源:index+1,内容:own}
      const beliefs=minds.get(p)??{version:SUPPORTED_MIND_VERSION,turn,ledger:{beliefs:[],facts:[]}} as MindBundleData
      minds.set(p,beliefs)
      beliefs.ledger.beliefs.push({holder:p.name,text:own,conf:1,turn})
      p.recent.push(trace)
      if (p.recent.length>2) p.recent.shift()
      const delegated=(namedRequest.length ? namedRequest.some(n=>people.get(n)===p) : requested(input,name))
        || !!p.commission && intersects(own,p.commission.内容)
      if (effect) {
        const motivated=p.goal && intersects(own,p.goal.内容)
        if (!delegated) {
          p.effect=trace
          p.effectTurn=turn
          p.cause=motivated?p.goal:undefined
          if (intersects(own,action)) p.relevant={effect:trace,cause:p.cause}
        }
        if (motivated && !delegated && [...(p.goal?.内容??'')].some(v=>
          '锁交送撤收递藏扔抢放剪撕拿关开签买卖带取封退换寄'.includes(v) && own.includes(v))) p.goal=undefined
        if (p.commission && intersects(own,p.commission.内容)) p.commission=undefined
      }
      if (said && !/^我/.test(own) && !stop.test(own) && !done) continue
      if (done || stop.test(own)) {
        const both=p.commission && p.goal
        const ownMatch=p.goal && intersects(own,p.goal.内容)
        const assignedMatch=p.commission && intersects(own,p.commission.内容)
        if (both && stop.test(own) && ownMatch===assignedMatch) p.unclear=trace
        else {
          p.unclear=undefined
          if (p.commission && !ownMatch) p.commission=undefined
          else p.goal=undefined
        }
        p.position=trace
      }
      else if (stance.test(own)) {p.position=trace; if (/不去|不打算|拒绝|不愿/.test(own)) p.goal=undefined}
      else if (intent.test(own) && !failed.test(body) && !/不了|不成|不动|不到|没去|却没|但没|没法|无法|过了|已经|别去|过来过/.test(body) && p.goal?.内容!==own) {
        if (delegated) p.commission=trace
        else { p.goal=trace; p.last=turn; p.unclear=undefined }
      }
    }
  }
  const asked=new Set([...match(action)].flatMap(n=>people.get(n)?.name??[]))
  const passive=isObservationOnlyInput(action)
  const rows=[...byId.values()].filter(p=>!p.closed && (p.recent.length || p.heard)).map(p=>{
    const beliefs=minds.get(p)
    const pending=[...(p.decisions?.values()??[])].some(d=>!d.恢复许可 && p.goal?.内容.includes(d.事项))
    const step=!pending && beliefs ? initiative(p,turn,beliefs):undefined
    const moving=step && !step.startsWith('已调度')
    const dispute=!!p.relevant || [p.goal,p.position].some(t=>t && intersects(t.内容,action))
    const fresh=p.effectTurn!==undefined && turn-p.effectTurn<=1
    const rank=(asked.has(p.name)?10:0)+(dispute?9:0)+(moving?6:0)+(fresh?4:0)+(p.heard?2:0)
    return {p,step,rank,dispute,moving,fresh}
  }).filter(({p,moving,fresh,dispute})=>asked.has(p.name) || moving || fresh || dispute ||
    (!asked.size && (p.position || p.heard || p.goal || p.commission)) || p.heard?.幕源===scenes.at(-1)!.index+1)
    .sort((a,b)=>b.rank-a.rank || (b.p.recent.at(-1)?.幕源??0)-(a.p.recent.at(-1)?.幕源??0))
  const changes=[...byId.values()].filter(p=>!p.closed).flatMap(p=>[...(p.decisions?.values()??[])].map(d=>({
    人:p.name,...d,状态:d.更正待核?'核实更正，勿沿用旧说':d.恢复许可?'有重新参与依据，不代表最终获选':d.本人改意及缘由?'已有本人理由，资格尚待确认':d.转述待核?'退出是转述，不能据此断定去留':'维持原决定'
  }))).sort((a,b)=>Number(asked.has(b.人)||action.includes(b.事项))-Number(asked.has(a.人)||action.includes(a.事项)) || b.原决定.幕源-a.原决定.幕源).slice(0,4)
  if (!rows.length && !changes.length) return
  const lead=rows.find(r=>r.moving && r.step==='自行尝试')??rows.find(r=>r.moving)
  const collision=rows.find(r=>r.dispute)
  const priority=lead && {人物:lead.p.name,起因:lead.p.goal,进度:lead.step,
    落点:passive?'主角没有授权任何事。只呈现对方原已着手的进展及现场可见的影响。':'先核对对方在玩家这一步之前来得及做什么。按自己的目的付出代价或遇阻，不等主角指挥；行动一旦发生，让它改变可选的做法。'}
  const constraint=collision && {涉及:collision.p.name,核对:'两边可能在争用同一件东西、机会或权限。先核对是否同一对象和最新归属，不把先前的态度当成执行结果。若已被改变，按改变后的条件裁决；玩家想做不等于能做。不能让对方读心、让步或凭空复原。'}
  return {决定沿革:changes.length?changes:undefined,改意边界:changes.length?'只核对同人同事。另一人放弃、职位空出、收到邀请均不能替本人答应。只在有新利害、当事人确实知晓且付出代价时写出改意过程；涉及资格还要有权者放行。没有这些过程就沿用原决定，结局可留空缺，不许在名单公布后倒补理由。传闻和更正先核实，历史不是所有人的共享消息。':undefined,先行人物:priority,同一对象待裁定:constraint,个人轨迹:rows.slice(0,4).map(({p,step})=>({
    人:p.name,受托待办_非自主:p.commission,先前动因:p.relevant?p.relevant.cause:p.cause,已发生动作_核对后续变化:p.relevant?.effect??p.effect,自身言行:p.recent.filter(t=>t!==p.goal && t!==p.position).at(-1),
    改口对象不明_暂停两事待核:p.unclear,表态非事实:p.position,确实接到的转述非真相:p.heard,本人打算:p.goal,自主进度:step
  })),边界:'私人轨迹互不共享。表态可能是借口。只凭本人经历行动，听到的仅限原话。没有接收依据就不知情，不许事后补渠道。自主进度是行动意向而非成功：即便玩家不找他，也按成本、阻碍、在途时间去做；已有结果、变故或改意就别重做。只有主角能感知的影响才写进正文，不强行让人回场。'}
}
