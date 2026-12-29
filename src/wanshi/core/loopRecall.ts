import { decisionText, readingSlots } from './storyDetails';
import type { GameState } from '../types';
import { outsideWidgets } from '../protocol/widgetFence';
import { readNarrativeBlocks } from '../protocol/parser';

type Turn = GameState['messages'][number];
const passages = new WeakMap<Turn, { raw: string; lines: string[]; slots:string[]; source:string[] }>();

/** Host evidence is saved prose, never the action a player merely proposed or a widget script. */
export function narrativeLines(turn: Turn | undefined, view:'lines'|'slots'|'source'='lines'): string[] {
  if (!turn || turn.role !== 'assistant' || turn.planning || turn.turnKind === 'meta' || turn.silent) return [];
  const cached = passages.get(turn);
  if (cached?.raw === turn.content) return cached[view];
  const source = readNarrativeBlocks(turn.content)
    .flatMap(block => block.kind === 'prose' ? block.text.split('\n') : [])
    .map(line => line.trim()).filter(Boolean);
  const slots=readingSlots(source)
  const lines=slots===source ? source : slots.filter(Boolean)
  const result={raw:turn.content,lines,slots,source}
  passages.set(turn,result)
  return result[view];
}

/** A compact, source-attributed reminder, not another mutable copy of the world. */
export function loopRecall(st: GameState) {
  const t = st.timeline;
  if (!t?.boundary || st.mechanism !== 'time-loop') return '';
  const original = narrativeLines(st.messages[t.checkpointTurn]).join(' ').slice(0, 520);
  const excerpts: string[] = [];
  // Don't present a reset as a second version of the same scene. Include the cause
  // (when a word, a trace or a promise was *made*) alongside the ending observation.
  for (let i = t.boundary, seen = 0; i > Math.max(t.checkpointTurn, t.boundary - 48) && seen < 10; --i) {
    const turn = st.messages[i];
    if (turn?.role !== 'assistant') continue;
    if (i < t.boundary && turn.content.includes('[界]') &&
      /^\[界\].*"move"\s*:\s*"(?:restart|next)"/m.test(outsideWidgets(turn.content))) break;
    const lines = narrativeLines(turn);
    if (!lines.length) continue;
    seen++;
    const details = lines.filter(line => (trace.test(line) && !retelling.test(line)) || /约好|约定|暗号|口令|密语|口信|密码|记号|写下|笔迹|标记|墨迹|留下|嘱咐|承诺|托付|藏在|改过|销毁|擦掉|递给|未接|来电|修改时间|告诉/.test(line));
    if (details.length && excerpts.length < 4) excerpts.unshift(details.slice(0, 3).join(' ').slice(0, 210));
  }
  return [
    original && '【首轮起始段·原文】只回到首个时刻。后面的到达、所见按原来时间发生，除非本轮干预改变因果。不要直接跳过玩家行动或重放整段：' + original,
    excerpts.length && '【仅主角可回忆·上一次循环摘录，不是当前现场】' + excerpts.join(' / ').slice(0, 820),
    '【人物视角硬约束】回退的是上轮造成的改变，不是上轮发现的东西。回返点之后新结的约定、新做的标记、伤痕与移位不继承；原来就有的物证、旧记录、旧伤和关系仍然存在。未在本轮重新发生的事，旁人不知道，也不能猜中、梦见或编成“早就有的习惯”。回返前已存在的旧记录照旧；看记录、查证是后发生的事，别把记录里的往事也说成尚未发生。主角心声不等于说出口。盲问时只让被问者根据本轮信息回答。不凭空补写上一轮的经历。',
  ].filter(Boolean).join('\n');
}

// The display, summary and evidence search agree about who said what.
export const withoutCitation=decisionText

export function precedingAction(st:GameState, assistantIndex:number) {
  const m = st.messages[assistantIndex-1]
  if (!m || m.role!=='user' || m.silent || m.turnKind==='meta' || m.planning) return ''
  try {
    const line=JSON.parse(m.content)?.玩家输入
    if (typeof line==='string') return withoutCitation(line)
  } catch { /* Imported messages sometimes have no attributed input. */ }
  return ''
}

const trace = /(?:系|拴|缠|折|写|画|藏|贴|粘|刻|装|放|塞|缝|锁|封|捆|绑|拍|剪|夹|留|交|打|压|划|寄|印|挪|埋|系上)(?:了|进|在|下|到|给|好|上|成|住|出|紧|一个)|(?:打|系|绑|挽|扎|绾|解)[^，。！？]{0,8}结|签名|做个|记号|暗号|约定|口令|标记|[折划刻擦]痕|笔[墨迹]/
const retelling = /回忆|记得|回想|想起|是否|上(?:一|个)?轮|上次|曾经|据说|听说|如果|假如|到底|谁动/
const tokens = (raw:string) => {
  const values = new Set<string>()
  for(const hit of raw.slice(0,640).matchAll(/(?=([\p{Script=Han}\d]{2}))/gu)) values.add(hit[1])
  return values
}
function overlap(text:string,terms:Set<string>) {
  let score=0
  for(const term of terms) if(text.includes(term)) score++
  return score
}

/** A user asking to do something is not proof of it. Show the original
 * intent next to the first-person outcome and explicitly defer to the latter.
 * Never choose a later memory retelling as the source of agency. */
export function actionOrigins(st:GameState,query:string,returning=false) {
  const t=st.timeline
  if (st.mechanism!=='time-loop' || !t?.boundary || t.boundary>=st.messages.length) return []
  // Merely looking up a book again isn't a question about who acted.
  if (!returning && !/谁|何人|弄的|动过|亲手|怎么来|约定|口令|暗号|记号|留[下过]|主角|是我|是不是我|做过|动了|系过|贴过/.test(query) && !(retelling.test(query) && trace.test(query))) return []
  const terms=tokens(query.replace(/(?:上一轮|上一回|我想起|我记得|以前|之前|上次|当时|我自己|是谁|谁动了|什么|怎么|有没有|没有|已经|我的|还是|那时|现在|这个|那个|一下)/gu,' '))
  if (!returning && !terms.size) return []
  const pool: {index:number; intent:string; outcome:string; score:number}[]=[]
  for (let i=t.boundary;i>t.checkpointTurn;i--) {
    const m=st.messages[i]
    if (!m || m.role!=='assistant' || m.planning || m.turnKind==='meta' || m.silent) continue
    const direct=precedingAction(st,i)
    if (!direct || !trace.test(direct) || retelling.test(direct)) continue
    const candidates=narrativeLines(m).filter(line=>trace.test(line) && !retelling.test(line))
    if (!candidates.length) continue
    const inputWords=tokens(direct)
    const matched=candidates.filter(line=>overlap(line,inputWords)>0)
    if (!matched.length) continue
    const target=overlap(direct,terms)
    const ranked=matched.map((line,j)=>({line,j,match:overlap(line,terms)})).sort((a,b)=>b.match-a.match)
    const score=target+2*ranked[0].match
    if (!returning && (!score || !ranked[0].match)) continue
    const relevant=returning ? ranked : ranked.filter(row=>row.match>0)
    const outcome=relevant.slice(0,3).sort((a,b)=>a.j-b.j).map(row=>row.line).join(' ').slice(0,300)
    pool.push({index:i,intent:direct.slice(0,210),outcome,score})
  }
  pool.sort((a,b)=>b.score-a.score || b.index-a.index)
  return pool.slice(0,returning?3:2).map(({index,intent,outcome})=>({index,intent,outcome}))
}
