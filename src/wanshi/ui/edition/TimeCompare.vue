<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, ChevronLeft, ChevronRight } from '../icons'
import type {TimeSpan} from '../../core/storyIndex'
const props=defineProps<{spans:TimeSpan[]}>()
defineEmits<{quote:[text:string]}>()
const left=computed(()=>Math.min(...props.spans.map(s=>s.from)))
const right=computed(()=>Math.max(...props.spans.map(s=>s.until)))
const cursor=ref(0)
watch(()=>props.spans,()=>cursor.value=Math.floor((left.value+right.value)/2),{immediate:true})
const active=computed(()=>props.spans.filter(s=>cursor.value>=s.from && cursor.value<s.until))
const label=(n:number)=>String(Math.floor(n/60)%24).padStart(2,'0')+':'+String(n%60).padStart(2,'0')
const position=(min:number)=>((min-left.value)/(right.value-left.value)*100)+'%'
</script>
<template>
  <section class="compare" aria-label="原文时段对照">
    <header>
      <h3>时段对照</h3>
      <button type="button" aria-label="前一分钟" :disabled="cursor<=left" @click="cursor--"><ChevronLeft/></button>
      <time :datetime="label(cursor)">{{ label(cursor) }}</time>
      <button type="button" aria-label="后一分钟" :disabled="cursor>=right-1" @click="cursor++"><ChevronRight/></button>
    </header>
    <div class="scale">
      <div class="bands">
        <div v-for="(s,i) in spans" :key="i">
          <i :class="{highlight:active.includes(s)}" :style="{left:position(s.from),right:'calc(100% - '+position(s.until)+')'}"></i>
        </div>
        <b :style="{left:position(cursor)}"></b>
      </div>
      <input type="range" v-model.number="cursor" step="1" :min="left" :max="right-1" :aria-valuetext="label(cursor)" aria-label="沿时间轴核对原文"/>
    </div>
    <div class="labels"><span>{{label(left)}}</span><span v-if="right>1440 && left<1440">跨午夜</span><span>{{label(right)}}</span></div>
    <div aria-live="polite">
      <button v-for="s in active" :key="s.source" class="quote" type="button" @click="$emit('quote',s.source)">
        <span>{{s.source}}</span><small>引用 <ArrowRight/></small>
      </button>
      <p v-if="!active.length">这段时间不在上述记录内。</p>
    </div>
  </section>
</template>
<style scoped>
.compare{margin:24px 0 8px;padding:8px 18px 10px;border:1px solid var(--ed-border);border-radius:16px;font:14px/1.65 var(--sans);font-variant-numeric:tabular-nums}
header,.labels,button,small{display:flex;align-items:center}
h3{margin:0 auto 0 0;font:560 14px/1.5 var(--sans)}
time{font:560 19px/1.4 var(--serif);font-variant-numeric:tabular-nums}
button{min-width:44px;min-height:44px;background:none;font:inherit;color:var(--ink);border:0;padding:0;cursor:pointer;justify-content:center}
header button:last-child{margin-right:-10px}
button:disabled{opacity:.35}
svg{width:17px;height:17px;stroke-width:1.6}
.scale{position:relative;padding:10px 0}
.bands{position:relative;display:grid;gap:4px}
.bands div{height:12px;position:relative;background:var(--ed-wash);border-radius:3px}
.bands i{position:absolute;inset-block:0;background:var(--ed-border);border-radius:3px}
.bands i.highlight{background:color-mix(in srgb,var(--ink) 72%,var(--canvas))}
.bands b{position:absolute;top:-6px;bottom:-6px;width:2px;background:var(--accent)}
.bands b:before{content:'';position:absolute;width:8px;height:8px;border-radius:50%;inset:-3px auto auto -3px;background:inherit}
input[type=range]{position:absolute;margin:0;inset:0;width:100%;height:100%;opacity:0;cursor:ew-resize;touch-action:pan-y}
.scale:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:3px}
.labels{justify-content:space-between;font-size:12px;color:var(--ed-dim)}
.quote,p{text-align:left;justify-content:space-between;gap:12px;min-height:48px;width:100%;margin:5px 0 0}
small{gap:4px;color:var(--ed-dim);white-space:nowrap;font-size:13px}
</style>
