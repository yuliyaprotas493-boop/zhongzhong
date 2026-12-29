<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Search, Bookmark, ChevronDown, ArrowUp, X } from '../icons'
import { passageMatcher, returnsIn, roundLabel } from '../../core/storyIndex'
import { adjacentReadings, titleSources, type Reading } from '../../core/titleSources'
import { storyMemories } from '../../core/storyDetails'
import { objectRecords } from '../../core/objectRecords'
import { narrativeLines, precedingAction } from '../../core/loopRecall'
import { readBookmarks } from '../../core/messageRef'
import type { GameState, StoryMark } from '../../types'
import type { SceneSource } from '../../core/sceneSearch'
import { passageAt, storyMarks, type Passage, type Kept } from '../../core/storyMarks'

const props = defineProps<{ state: GameState; slotId: string; markVersion: number; turns:Map<number, {first:number;last:number}> }>()
defineEmits<{ mark:[index:number,passage:Passage,kind:StoryMark['kind']]; locate:[source:SceneSource]; quote: [index: number, text: string] }>()
const query = ref('')
const marked = ref(false)
const limit = ref(14)
const saved = computed(()=>storyMarks(props.state))
const old = computed(() => {
  void props.markVersion
  return readBookmarks(props.slotId).sort((a,b) => b.at - a.at)
})
const boundary = computed(() => props.state.timeline?.boundary || 0)
const rounds = computed(() => returnsIn(props.state))
const match = computed(()=>passageMatcher(query.value.trim()))
const matches = (text: string) => match.value(text)
const sceneNo = computed(()=>new Map(Array.from(props.turns.keys(),(index,n)=>[index,n+1])))
const unit = computed(()=>props.state.mechanism==='time-loop' ? '轮' : '界')
const readings = computed(()=>adjacentReadings(titleSources(props.state)))
const revealed = computed(()=>marked.value ? [] : readings.value.filter(p=>matches(p.before.excerpt)||matches(p.after.excerpt)))
function difference(reading:Reading,name:string) {
  const str=Array.from(name)
  return [str.slice(0,reading.same),str.slice(reading.same,str.length-reading.tail),str.slice(str.length-reading.tail)].map(a=>a.join(''))
}
const memories = computed(() => storyMemories(props.state.timeline?.memory,props.state.character?.姓名).reverse().filter(matches))
type Row = { id: string; index: number; lines: string[]; label: string; action?:string; pin?:Kept; widget?:string; legacy?:boolean }
function labelOf(index:number) {
  const n=sceneNo.value.get(index) ?? (props.state.messages[index]?.role==='user' ? sceneNo.value.get(index+1) : undefined)
  return [roundLabel(rounds.value,index,unit.value), n ? '第 '+n+' 幕' : ''].filter(Boolean).join(' · ')
}
const results = computed(() => {
  const list: Row[] = []
  if (marked.value) {
    for (const pin of saved.value) {
      const label=[pin.kind==='clue'?'线索':'收藏',labelOf(pin.index),pin.part==='input'?'我说过':pin.widget].filter(Boolean).join(' · ')
      if (matches(pin.text) || matches(label))
        list.push({id:[pin.index,pin.part,pin.ordinal,pin.kind].join(':'),index:pin.index,lines:[pin.text],label,pin,widget:pin.widget})
    }
    // Legacy marks are local excerpts, not trusted active story context.
    for (const row of old.value) {
      if (matches(row.excerpt)) list.push({id:'old:'+row.id,index:row.messageIndex,lines:[row.excerpt],legacy:true,
        label:row.kind==='clue'?'旧线索 · 仅供回看':'旧收藏 · 仅供回看'})
    }
    return list
  }
  const messages = props.state.messages
  for (let i = messages.length-1; i >= 0 && list.length <= limit.value; --i) {
    const m=messages[i]
    if (m.role==='user' && query.value.trim()) {
      const input=passageAt(m,{part:'input',ordinal:0})
      if (input && matches(input.text)) list.push({id:'me:'+i,index:i,lines:[input.text],label:[labelOf(i),'我说过'].filter(Boolean).join(' · ')})
      continue
    }
    const lines = narrativeLines(m).filter(matches)
    const label = labelOf(i) || '故事'
    if (lines.length) list.push({ id: String(i), index: i, lines, label,
      action: query.value.trim() ? precedingAction(props.state,i) : undefined })
    if (query.value.trim()) {
      for (const [n,item] of objectRecords(messages[i]).entries()) {
        if (matches(item.text)) list.push({id:i+':doc:'+n,index:i,lines:[item.text],label:label+' · '+item.title,widget:item.title})
      }
    }
  }
  return list
})
watch([query,marked], () => { limit.value = 14 })
</script>

<template>
  <section class="journal" aria-label="回忆">
    <div class="journal-tools">
      <label><Search aria-hidden="true"/><input v-model="query" type="search" placeholder="搜记忆或原文" aria-label="搜索回忆" />
        <button v-if="query" type="button" aria-label="清空搜索" @click="query = ''"><X/></button>
      </label>
      <button class="marks" :aria-pressed="marked" type="button" @click="marked = !marked">
        <Bookmark/>线索与收藏<span v-if="saved.length+old.length">{{ saved.length+old.length }}</span>
      </button>
    </div>
    <div v-if="!marked && memories.length" class="memory-index">
      <h2>{{ state.mechanism === 'time-loop' ? '只有我记得' : '带来的记忆' }}</h2>
      <button v-for="text in memories" :key="text" type="button" :aria-label="'引用回忆：'+text" @click="$emit('quote', boundary, text)">
        <span>{{ text }}</span><ArrowUp aria-hidden="true"/>
      </button>
    </div>
    <details v-if="revealed.length" class="parallel">
      <summary>对照原文中的不同说法<ChevronDown/></summary>
      <details v-for="pair in revealed" :key="pair.after.name" class="variants">
        <summary>
          <span v-for="entry in [pair.before,pair.after]" :key="entry.name">
            《<template v-for="(piece,n) in difference(pair,entry.name)" :key="n"><mark v-if="n===1 && piece">{{piece}}</mark><template v-else>{{piece}}</template></template>》
          </span>
          <ChevronDown aria-hidden="true"/>
        </summary>
        <div v-for="entry in [pair.before,pair.after]" :key="entry.name" class="original">
          <small>{{[roundLabel(rounds,entry.index,unit),sceneNo.has(entry.index)?'第 '+sceneNo.get(entry.index)+' 幕':'原文'].filter(Boolean).join(' · ')}}</small>
          <span>{{entry.excerpt}}</span>
        </div>
        <button class="compare-quote" type="button" @click="$emit('quote',pair.before.index,pair.before.excerpt+'　／　'+pair.after.excerpt)">引用这两处 <ArrowUp/></button>
      </details>
    </details>
    <h2 v-if="results.length">{{ marked ? '线索与收藏' : query ? '相关原文' : '走过的片段' }}</h2>
    <details v-for="row in results.slice(0,limit)" :key="row.id" class="journal-entry">
      <summary>
        <span><small>{{ row.label }}</small><span>{{ row.lines[0] }}</span></span>
        <ChevronDown aria-hidden="true"/>
      </summary>
      <div class="journal-text">
        <div v-if="row.action" class="journal-action"><small>我当时说</small>{{row.action}}</div>
        <p v-if="row.legacy">{{row.lines[0]}}</p>
        <template v-else>
        <button v-for="(line,i) in row.lines" :key="i" type="button" :aria-label="'引用：'+line" @click="$emit('quote',row.index,line)">
          <span>{{ line }}</span><ArrowUp class="quote-arrow" aria-hidden="true"/>
        </button>
        <div class="journal-return">
          <button type="button" @click="$emit('locate',{index:row.index,text:row.lines[0],label:row.label,widget:row.widget})">回到原文</button>
          <button v-if="row.pin" type="button" @click="$emit('mark',row.index,row.pin,row.pin.kind)">{{row.pin.kind==='clue'?'移除线索':'取消收藏'}}</button>
        </div>
        </template>
      </div>
    </details>
    <button v-if="results.length > limit" type="button" class="journal-next" @click="limit += 14">更早的片段</button>
    <p v-if="!results.length && !revealed.length && (marked || !memories.length)" class="journal-none">
      {{ query ? '没有找到这段文字。' : marked ? '长按正文，选择「记为线索」或「收藏」。线索会随下一幕给模型参考，收藏只留给你。' : '第一幕结束后，写下的故事会留在这里。' }}
    </p>
  </section>
</template>
<style scoped>
.parallel>summary{display:flex;gap:6px;align-items:center;justify-content:space-between;min-height:48px;cursor:pointer;font:14px/1.5 var(--sans);color:var(--muted);list-style:none}
.parallel>summary svg{width:16px;height:16px}
.parallel[open]>summary svg{transform:rotate(180deg)}
.journal {max-width:680px;margin:auto;padding:6px var(--ed-gutter) 44px;line-height:1.7}
.journal button {display:flex;align-items:center;gap:8px;color:inherit;background:none;border:0;cursor:pointer;text-align:start;padding:0;font:inherit}
.journal-tools {display:flex;align-items:center;gap:12px;margin:12px 0 28px}
.journal-tools label {display:flex;align-items:center;gap:10px;padding:0 16px;min-width:0;height:46px;background:var(--chat-lift,#FFFFFF);border:1px solid var(--chat-frame,rgba(22,21,19,.14));box-shadow:var(--zz-elev-recessed);border-radius:12px;color:var(--chat-quiet,var(--muted));flex:1;transition:border-color 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)}
.journal-tools input {flex:1;min-width:0;border:0;outline:none;background:transparent;color:var(--ink);font:16px var(--sans);padding:0}
.journal-tools label:focus-within{border-color:color-mix(in srgb,var(--chat-leaf,#B4532A) 55%,var(--chat-ink,#161513));box-shadow:var(--zz-elev-tray-focus)}
.journal-tools input::-webkit-search-cancel-button {display:none}
.journal svg{width:17px;height:17px;flex:none}
.journal .marks{color:var(--chat-ink,var(--muted));font-size:14px;min-height:44px;padding:0 14px;border-radius:10px;border:1px solid var(--chat-frame,rgba(22,21,19,.14));background:var(--chat-lift,#FFFFFF);box-shadow:var(--zz-elev-card);transition:transform 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease),background 150ms}
@media(hover:hover){.journal .marks:hover{transform:translateY(-1px);box-shadow:var(--zz-elev-card-hover)}}
.journal .marks:active{transform:translateY(1px);box-shadow:var(--zz-elev-recessed)}
.marks[aria-pressed=true] {background:var(--chat-send,#181715);color:var(--chat-on-send,#FFFFFF);border-color:transparent;box-shadow:var(--zz-elev-keycap);font-weight:560}
.marks[aria-pressed=true]:active{box-shadow:var(--zz-elev-keycap-pressed)}
.marks[aria-pressed=true] svg {fill:currentColor}
.journal h2 {font:580 17px/1.5 var(--sans);margin:26px 0 6px;color:var(--ink)}
.parallel {margin:0 0 22px}
.variants {border-bottom:1px solid var(--line);padding:3px 0}
.variants summary {display:flex;flex-wrap:wrap;align-items:center;list-style:none;gap:4px;min-height:52px;padding:6px 0;cursor:pointer}
.variants summary span {font:500 16px/1.7 var(--ed-prose);letter-spacing:.03em;overflow-wrap:anywhere}
.variants mark {color:var(--accent);background:none;border-bottom:1.5px solid currentColor}
.variants summary svg {margin-left:auto;color:var(--muted)}
.original {font:15px/1.8 var(--ed-prose);border-left:2px solid var(--line-strong,var(--line));margin:5px 0 16px;padding-left:14px;overflow-wrap:anywhere}
.original small {margin-bottom:4px}
.journal .compare-quote {font-size:14px;min-height:44px;color:var(--accent);margin:-5px 0 4px auto}
.compare-quote svg {width:15px;transform:rotate(45deg)}
.journal-action{color:var(--ink);background:var(--ed-wash);padding:10px 15px 13px;border-radius:16px 16px 4px 16px;margin:0 0 8px 6%;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.7 var(--sans)}
.journal-entry {border-bottom:1px solid var(--line)}
.journal-entry summary {display:flex;justify-content:space-between;align-items:center;gap:18px;list-style:none;cursor:pointer;padding:15px 6px;border-radius:10px;transition:background 150ms var(--zz-ease)}
.journal-entry summary:hover {background:var(--chat-hover)}
summary::-webkit-details-marker {display:none}
summary>span>span {display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
summary>svg {transition:transform .2s;color:var(--muted)}
details[open] summary>svg {transform:rotate(180deg)}
details[open] summary>span>span {display:none}
.journal small {display:block;color:var(--muted);font:normal 12px/1.8 var(--sans);letter-spacing:.05em;flex:none}
.journal .memory-index button,.journal-text button {justify-content:space-between;width:100%;gap:12px;padding:12px 0;font-size:15px;overflow-wrap:anywhere}
.memory-index button {border-bottom:1px solid var(--line)}
.memory-index svg,.journal .quote-arrow {margin-left:auto;color:var(--muted);flex:none;width:16px;height:16px;transform:rotate(40deg);transition:transform 180ms cubic-bezier(.22,1,.36,1),color 150ms}
.memory-index button:hover svg,.journal-text button:hover .quote-arrow {transform:rotate(40deg) translateY(-2px);color:var(--chat-leaf,var(--accent))}
.memory-index button span {line-height:1.85;font-family:var(--ed-prose);text-wrap:pretty;letter-spacing:.005em}
.journal-text {padding:4px 6px 12px}
@media(prefers-reduced-motion:no-preference) {
  .journal-entry[open] .journal-text {animation:journal-reveal 180ms cubic-bezier(.22,1,.36,1)}
  @keyframes journal-reveal {from {opacity:0;transform:translateY(-4px)}}
}
.journal-text button {padding:8px 0;line-height:1.85}
.journal-text button:hover span,.memory-index button:hover span {text-decoration:underline;text-underline-offset:4px}
.journal .journal-next{margin:20px auto;min-height:40px;padding:0 18px;border-radius:10px;border:1px solid var(--chat-frame);background:var(--chat-lift);box-shadow:var(--zz-elev-card);color:var(--chat-ink);font-size:13.5px;transition:transform 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)}
@media(hover:hover){.journal .journal-next:hover{transform:translateY(-1px);box-shadow:var(--zz-elev-card-hover)}}
.journal-none {margin-top:40px;color:var(--muted);font-size:14px}
.mark-help {margin:14px 0 0;color:var(--ed-dim);font:13px/1.7 var(--sans)}
.journal-return {display:flex;gap:18px;justify-content:space-between}
.journal-return button {width:auto;min-height:44px;padding:0;color:var(--ed-dim);font:14px/1.6 var(--sans)}
.journal-return button:first-child {color:var(--accent)}
</style>
