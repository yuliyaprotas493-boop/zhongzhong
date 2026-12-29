import type { GameState } from '../types'
import { narrativeLines } from './loopRecall'

// This is a per-request editing note, not a blacklist or a new memory. Count
// separate scenes rather than occurrences (a deliberate refrain can be local).
let words:Intl.Segmenter | undefined
const weakEdge=/^(?:[一这那几他她我你谁的在了与和是有又就也才都很还被对着从向给]|他们|她们|这里|那个|这个|自己)$/
const brokenEnd=/(?:[的了着也在把被又跟于后就没不才都他她我你]|没有|一个|一张|时候|接着|开始|还是|已经|看见|听见|然后)$/
// Positive signals: an incidental gesture, pause, tone, texture or lighting.
// Frequency alone would incorrectly flag names, access codes and testimony.
const gesture=/一眼|一会儿|看了看|看了他|看了她|看向|望向|盯着|抬[头眼手]|低[头声]|攥着|伸手|指[尖节腹]|手[腕指背掌心]|嘴角|眉[头梢]|喉结|睫毛|沉默|停顿|顿了|吸了|叹了|没有立刻|(?:把|握着|端着|捏着|拎着).{3,6}$/
const sensory=/光[线影斑晕]|逆光|灯光|影子|[微发][亮暗]|反光|[深浅灰淡][蓝绿红紫白黄黑灰]|[白黑蓝灰红金银]色|透明|[细裂掌]纹|声音|语气|气味|鼻尖|耳边|风声|雨声/
const reference=/登记|记录|时间|签名|编号|权限|日期|原件|证词|证件|约定|暗号|口令|[码号]$|第[一二三四五六七八九十]/

// narrativeLines returns a new array whenever the source changes. Cache the
// tokenizer's work by that identity, never the player's query or any decision.
const byScene = new WeakMap<readonly string[],ReadonlySet<string>>()
function touches(prose:readonly string[]) {
  const hit=byScene.get(prose)
  if (hit) return hit
  const used=new Set<string>()
  const text=prose.join('\n').slice(0,640)
    .replace(/[“「『"‘《][^”」』"’》\n]*(?:[”」』"’》]|$)/gmu,' ')
  // Do not take candidates across speech, punctuation, numbers or metadata.
  for (const [run] of text.matchAll(/[\p{Script=Han}]{4,}/gu)) {
    words ??= new Intl.Segmenter('zh',{granularity:'word'})
    const units=Array.from(words.segment(run),part=>part.segment)
    for(let a=0;a<units.length;a++){
      if (weakEdge.test(units[a])) continue
      let phrase=''
      for(let b=a; b<Math.min(a+5,units.length); b++){
        phrase+=units[b]
        if (phrase.length>9) break
        if (phrase.length<4 || brokenEnd.test(phrase) || reference.test(phrase) ||
            (!gesture.test(phrase) && !sensory.test(phrase))) continue
        used.add(phrase)
      }
    }
  }
  byScene.set(prose,used)
  return used
}

export function recentEchoes(st:GameState,action:string):string[] {
  if (typeof Intl.Segmenter !== 'function') return []
  const counts = new Map<string,number>()
  const hero=st.character?.姓名
  let scenes=0
  for (let i=st.messages.length-1; i>=0 && i>=st.messages.length-32 && scenes<8; i--) {
    const prose=narrativeLines(st.messages[i])
    if (!prose.length) continue
    scenes++
    for (const phrase of touches(prose)) counts.set(phrase,(counts.get(phrase) || 0)+1)
  }
  const memory=st.timeline?.memory?.join('｜') ?? ''
  const result:string[]=[]
  for (const [phrase] of [...counts].filter(([,n])=>n>=3).sort((a,b)=>b[1]-a[1] || b[0].length-a[0].length)) {
    if (typeof hero==='string' && hero && phrase.includes(hero)) continue
    const subject=phrase.replace(/^(?:握着|端着|捏着|拎着|把|透明|[深浅灰淡][蓝绿红紫白黄黑灰]|[白黑蓝灰红金银]色)/u,'')
    if (action.includes(phrase) || (subject.length>=2 && action.includes(subject)) ||
        (sensory.test(phrase) && memory.includes(phrase))) continue
    if (result.some(hit=>hit.includes(phrase) || phrase.includes(hit) ||
      hit.endsWith(phrase.slice(0,3)) || hit.startsWith(phrase.slice(-3)))) continue
    result.push(phrase)
    if (result.length===3) break
  }
  return result
}
