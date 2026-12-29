<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GameState } from '../../types'
import { indexedLines, returnsIn, roundLabel } from '../../core/storyIndex'
import { objectRecords } from '../../core/objectRecords'
import { ChevronLeft, ChevronRight, ArrowRight } from '../icons'

/* This dial is a concordance. A minute is not "now" and two sources
 * that mention it aren't necessarily talking about the same event. */
const props = defineProps<{state:GameState; focus?:{time:string; index?:number}}>()
defineEmits<{quote:[index:number, line:string]}>()
type Source={text:string; index:number; round:string; object?:string}
const point=(minutes:number,radius:number)=>{
  const angle=minutes*Math.PI/720
  return {x:110+Math.sin(angle)*radius, y:110-Math.cos(angle)*radius}
}
const entries = computed(() => {
  const marks=new Map<string,Source[]>()
  const st=props.state, rounds=returnsIn(st)
  for (let i=st.messages.length-1;i>=0;i--) {
    const m=st.messages[i]
    if(m.role!=='assistant') continue
    const round=roundLabel(rounds,i,st.mechanism==='time-loop'?'轮':'界')
    function add(text:string,times:string[],object?:string) {
      for(const time of times) {
        const group=marks.get(time) || []
        if (!group.some(l=>l.text===text && l.round===round)) group.push({text,index:i,round,object})
        marks.set(time,group)
      }
    }
    for(const line of indexedLines(m)) add(line.text,line.times)
    for(const doc of objectRecords(m)) add(doc.text,doc.times,doc.title)
  }
  return Array.from(marks,([time,sources])=>{
    const [h,m]=time.split(':').map(Number)
    const minute=h*60+m
    const rings=[...new Set(sources.map(s=>s.round))].length
    return {time,minute,sources,rings,...point(minute,90),tip:point(minute,70)}
  }).sort((a,b)=>a.minute-b.minute)
})

const cursor=ref(Math.max(0,entries.value.findIndex(m=>m.time===props.focus?.time)))
const event=computed(()=>entries.value[cursor.value]||entries.value[0])
const mention=ref(Math.max(0,event.value?.sources.findIndex(s=>s.index===props.focus?.index)??0))
const excerpt=computed(()=>event.value?.sources[mention.value]||event.value?.sources[0])
const paired=ref(false)
const others=computed(()=>{
  const here=excerpt.value
  const picked=new Map<string,Source>()
  if(here) for(const source of event.value.sources) {
    if(!source.round || source.round===here.round) continue
    const prev=picked.get(source.round)
    if(!prev || (source.object && !prev.object) ||
      (!!source.object===!!prev.object && source.index<prev.index)) picked.set(source.round,source)
  }
  return [...picked.values()]
})
function select(index:number) {
  if (index!==cursor.value) { cursor.value=index; mention.value=0 }
}
function step(amount:number) {
  const n=entries.value.length
  if(n) select((cursor.value+amount+n)%n)
}

function scrub(e:PointerEvent) {
  const dial=e.currentTarget as HTMLElement
  if (!e.isPrimary || e.type==='pointerdown' && e.button!==0) return
  if (e.type==='pointerdown') dial.setPointerCapture(e.pointerId)
  if (!dial.hasPointerCapture(e.pointerId)) return
  const rect=dial.getBoundingClientRect()
  const x=e.clientX-rect.left-rect.width/2,y=e.clientY-rect.top-rect.height/2
  if(Math.hypot(x,y)<rect.width*.17) return
  const m=(Math.atan2(x,-y)*720/Math.PI+1440)%1440
  let nearest=0, distance=Infinity
  entries.value.forEach((mark,index)=>{
    const d=Math.abs(mark.minute-m)
    if(Math.min(d,1440-d)<distance){distance=Math.min(d,1440-d);nearest=index}
  })
  select(nearest)
}
const ticks=(() => {
  const paths=['','','']
  for(let i=0;i<288;i++) {
    const kind=i%12===0?2:i%2===0?1:0
    const pos=(r:number)=>{const p=point(i*5,r);return p.x.toFixed(1)+' '+p.y.toFixed(1)}
    paths[kind]+='M'+pos([85,82,75][kind])+'L'+pos(89)
  }
  return paths
})()
const quarters=['00','06','12','18'].map((label,i)=>({label,...point(i*360,56)}))
</script>
<template>
  <section v-if="event && excerpt" class="imprint" aria-label="时刻索引">
    <div class="legend"><h3>出现过的时刻</h3><span>{{cursor+1}} / {{entries.length}}</span></div>
    <div class="dial-row">
      <button type="button" v-if="entries.length>1" aria-label="上一个时刻" @click="step(-1)"><ChevronLeft/></button>
      <div role="slider" aria-label="拨动表盘查看时刻" :aria-valuemin="1" :aria-valuemax="entries.length" :aria-valuenow="cursor+1"
        :aria-valuetext="event.time" tabindex="0" class="dial" @pointerdown.stop="scrub" @pointermove.stop="scrub"
        @keydown.left.prevent="step(-1)" @keydown.right.prevent="step(1)" @keydown.up.prevent="step(1)" @keydown.down.prevent="step(-1)"
        @keydown.home.prevent="select(0)" @keydown.end.prevent="select(entries.length-1)">
        <svg viewBox="0 0 220 220" aria-hidden="true" fill="none">
          <circle cx="110" cy="110" r="90" stroke="currentColor" opacity=".13"/>
          <circle cx="110" cy="110" r="69" stroke="currentColor" stroke-width=".7" opacity=".15"/>
          <path v-for="(d,i) in ticks" :key="i" :d="d" stroke="currentColor" :stroke-width="[.55,.8,1.15][i]" :opacity="[.28,.43,.68][i]"/>
          <text v-for="q in quarters" :key="q.label" :x="q.x" :y="q.y" dy=".32em" text-anchor="middle" fill="currentColor" opacity=".6">{{q.label}}</text>
          <g v-for="mark in entries" :key="mark.time">
            <line :x1="mark.tip.x" :x2="mark.x" :y1="mark.tip.y" :y2="mark.y" stroke="currentColor" stroke-width=".9" opacity=".4"/>
            <circle :cx="mark.x" :cy="mark.y" r="2.3" fill="currentColor"/>
            <circle v-if="mark.rings>1" :cx="mark.tip.x" :cy="mark.tip.y" r="2.2" stroke="currentColor" fill="var(--canvas)"/>
          </g>
          <g stroke="var(--accent)" :transform="'rotate('+event.minute/4+' 110 110)'">
            <path d="M110 48L110 20 M108 45L110 52L112 45" stroke-width="1.5"/>
            <circle cx="110" cy="20" r="7.5" fill="var(--canvas)"/>
            <circle cx="110" cy="20" r="3.5" fill="var(--accent)"/>
          </g>
        </svg>
        <time :datetime="event.time">{{event.time}}</time>
        <span>{{excerpt.round || '故事原文'}}</span>
      </div>
      <button type="button" v-if="entries.length>1" aria-label="下一个时刻" @click="step(1)"><ChevronRight/></button>
    </div>
    <div class="source" aria-live="polite">
      <small v-if="excerpt.object">{{excerpt.object}}</small>
      <p :key="event.time+'-'+mention">{{excerpt.text}}</p>
    </div>
    <div class="actions">
      <button v-if="event.sources.length>1" type="button" @click="mention=(mention+1)%event.sources.length">换一处 · {{mention+1}}/{{event.sources.length}}</button>
      <button class="quote" type="button" @click="$emit('quote',excerpt.index,excerpt.text)">带回对话 <ArrowRight/></button>
    </div>
    <template v-if="others.length">
      <button class="pairs" type="button" :aria-expanded="paired" @click="paired=!paired">{{paired?'收起对读':'对读其他轮次'}} <span>{{paired?'−':'＋'}}</span></button>
      <template v-if="paired">
        <button v-for="item in others" :key="item.round" class="other" type="button" @click="$emit('quote',item.index,item.text)">
          <small>{{item.round}} {{item.object}} <span>引用 ↗</span></small>{{item.text}}
        </button>
      </template>
    </template>
  </section>
</template>
<style scoped>
.imprint{margin:0 22px;padding:16px 0 6px;border-block:1px solid var(--line);font-family:var(--sans);color:var(--ink)}
.legend,.actions,.dial-row{display:flex;align-items:center;justify-content:space-between}
.legend span,.dial span,.source small,.other small{font:13px/1.45 var(--sans);color:var(--ed-dim);font-variant-numeric:tabular-nums}
.legend h3{font:560 15px/1.5 var(--sans);letter-spacing:.02em;margin:0}
.dial-row{justify-content:center;min-height:145px;margin:8px -11px 12px}
.dial{position:relative;display:flex;align-items:center;justify-content:center;flex-direction:column;aspect-ratio:1;width:min(228px,100% - 88px,32dvh);padding-top:4px;border-radius:50%;touch-action:none;user-select:none;cursor:grab}
.dial:active{cursor:grabbing}
.dial:focus-visible{outline:1px solid var(--muted);outline-offset:4px}
.dial svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;font:500 9px var(--sans)}
.dial time{font:500 clamp(27px,8vw,36px)/1.25 var(--serif);font-variant-numeric:lining-nums tabular-nums;letter-spacing:.02em}
.imprint button{min-width:44px;min-height:44px;padding:0;font:14px var(--sans);color:var(--ed-dim);background:none;border:0;display:flex;align-items:center;justify-content:center;gap:6px;cursor:pointer}
.imprint button:active{color:var(--accent)}
.imprint button svg{width:20px;height:20px;stroke-width:1.6}
.imprint p,.imprint .other{font:15px/1.78 var(--ed-prose);white-space:pre-line;text-wrap:pretty;letter-spacing:.01em;margin:1px 0 4px;overflow-wrap:anywhere}
.imprint .other{display:block;text-align:left;color:var(--ink);padding:8px 0 12px;width:100%}
.other small,.imprint .pairs{display:flex;align-items:center;justify-content:space-between;width:100%;gap:8px}
.imprint .pairs{border-top:1px solid var(--line);color:var(--ink);font-size:13px}
.actions .quote{margin-left:auto;color:var(--ink)}
.actions .quote svg{width:16px}
@media(prefers-reduced-motion:no-preference){
  .imprint p{animation:appear .18s ease-out}
  @keyframes appear{from{opacity:.55;transform:translateY(2px)}}
}
</style>
