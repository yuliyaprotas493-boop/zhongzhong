<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { ArrowRight, ChevronLeft, ChevronRight } from '../icons'
import { returnsIn, roundLabel } from '../../core/storyIndex'
import { narrativeLines } from '../../core/loopRecall'
import type { GameState } from '../../types'

const props = defineProps<{ state: GameState; turns: Map<number,{first:number;last:number}> }>()
defineEmits<{ quote: [index: number, text: string]; journal: [] }>()
const turnIds = computed(() => Array.from(props.turns.keys()))
const last = computed(() => turnIds.value.length - 1)
const cursor = ref(last.value)
watch(last, (i, old) => { if (cursor.value === old || cursor.value > i) cursor.value = i })
const index = computed(() => turnIds.value[cursor.value])
const lines = computed(() => narrativeLines(props.state.messages[index.value]))
const sample = computed(() => lines.value.slice().reverse().find(t => t.length >= 16) || lines.value.at(-1) || '')
const chapter = computed(() => props.turns.get(index.value)?.last)
const limit = computed(() => Math.min(60, turnIds.value.length))
const passed = computed(() => last.value <= 0 ? 1 : cursor.value / last.value)
const rounds = computed(() => returnsIn(props.state))
const label = computed(() => {
  const t = props.state.timeline
  if (t?.boundary && index.value <= t.boundary) return roundLabel(rounds.value,index.value,props.state.mechanism === 'time-loop' ? '轮' : '界')
  return cursor.value === last.value ? '此刻' : '第 ' + (cursor.value + 1) + ' 幕'
})
</script>

<template>
  <div v-if="last >= 0" class="world-trail">
    <div class="trail-title">
      <h2>足迹</h2>
      <button type="button" @click="$emit('journal')">{{ last + 1 }} 幕<ArrowRight/></button>
    </div>
    <div v-if="last > 0" class="trail-reel">
      <button aria-label="上一幕" type="button" :disabled="cursor <= 0" @click="cursor--"><ChevronLeft/></button>
      <div class="trail-line">
        <div aria-hidden="true" class="trail-ticks">
          <i v-for="n in limit" :key="n" :class="{ past: (n-1)/(limit-1) <= passed }"/>
        </div>
        <i class="trail-cursor" :style="{ left: (passed * 100) + '%' }" aria-hidden="true"/>
        <input v-model.number="cursor" type="range" min="0" :max="last" step="1" aria-label="浏览足迹" :aria-valuetext="label"/>
      </div>
      <button aria-label="下一幕" type="button" :disabled="cursor >= last" @click="cursor++"><ChevronRight/></button>
    </div>
    <div class="trail-caption" aria-live="polite">
      <span>{{ label }}<template v-if="chapter">　·　第 {{ chapter }} 章</template></span>
      <button v-if="sample" type="button" @click="$emit('quote',index,sample)">带回对话 <ArrowRight/></button>
    </div>
    <p :key="index">{{ sample }}</p>
  </div>
</template>
<style scoped>
.world-trail{margin:8px auto 22px;border-bottom:1px solid var(--line);padding:8px 0 22px}
.trail-title,.trail-caption,.trail-reel {display:flex;justify-content:space-between;align-items:center;gap:8px}
h2 {margin:0;font:600 18px/1.4 var(--sans)}
.world-trail button {border:0;background:none;display:flex;align-items:center;gap:6px;color:var(--muted);font:500 13px var(--sans);cursor:pointer;padding:0;min-height:40px}
.world-trail button:disabled{opacity:.26;cursor:auto}
.world-trail svg {width:16px;height:16px}
.trail-reel{margin:4px -10px 0}
.trail-reel button{width:40px;justify-content:center;color:var(--ink)}
.trail-reel svg {width:20px;height:20px}
.trail-line {position:relative;height:48px;flex:1}
.trail-ticks {position:absolute;inset:0;display:flex;justify-content:space-between;align-items:center}
.trail-ticks:before {content:'';position:absolute;inset:50% 0 auto;height:1px;background:var(--line)}
.trail-ticks i {display:block;width:1px;height:12px;background:var(--line)}
.trail-ticks i:nth-child(4n+1){height:20px}
.trail-ticks .past{background:var(--muted)}
.trail-cursor{position:absolute;top:7px;width:2px;height:34px;background:var(--ink);border-radius:4px;transform:translateX(-1px)}
.trail-cursor:before {content:'';position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:10px;height:10px;background:var(--ink);border-radius:50%;outline:3px solid var(--canvas)}
.trail-line input{position:absolute;width:calc(100% + 14px);inset:0 -7px;cursor:ew-resize;opacity:0;height:100%;margin:0}
.trail-line:has(:focus-visible){outline:1px solid var(--ink);outline-offset:6px}
.trail-caption {font:500 13px/1.6 var(--sans);color:var(--muted)}
.trail-caption button {color:var(--ink)}
.world-trail p {white-space:normal;margin:2px 0 0;font:16px/1.92 var(--ed-prose);letter-spacing:.025em;overflow-wrap:anywhere}
</style>
