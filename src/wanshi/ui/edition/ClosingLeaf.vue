<script setup lang="ts">
import { computed } from 'vue'
import { readCharacter } from '../../core/character'
import type { GameState } from '../../types'
import { STAT_META } from '../../text/statsMeta'
import StatRadar from '../StatRadar.vue'
import { ChevronDown } from '../icons'

const props = defineProps<{state:GameState; title:string; verdict:string}>()
defineEmits<{restart:[]}>()
const name=computed(()=>{
  const person=readCharacter(props.state)
  return [person.道号,person.姓名].find(v=>typeof v==='string' && v.trim())
})
function revealStats(event:Event) {
  const panel=event.currentTarget as HTMLDetailsElement
  if (panel.open) panel.scrollIntoView({block:'nearest',behavior:'instant'})
}
const keys=Object.keys(STAT_META) as (keyof typeof STAT_META)[]
</script>
<template>
  <section class="ending block closing-leaf" aria-label="故事结局">
    <div class="closing-label">{{ name ? name + '的结局' : '终章' }}</div>
    <h2>{{title}}</h2>
    <p v-if="verdict" class="closing-words">{{verdict}}</p>
    <details class="closing-stats" @toggle="revealStats">
      <summary>人物终态<ChevronDown aria-hidden="true"/></summary>
      <div class="closing-figures">
        <div class="radar-wrap"><StatRadar :stats="state.stats"/></div>
        <dl>
          <template v-for="key in keys" :key="key">
            <dt>{{STAT_META[key][0]}}</dt><dd>{{state.stats?.[key] ?? '—'}}</dd>
          </template>
        </dl>
      </div>
    </details>
    <button type="button" class="restart-btn" :disabled="!state.ended" @click="$emit('restart')">重新开始</button>
  </section>
</template>
<style scoped>
.app .edition .feed .ending.closing-leaf {
  text-align:start; margin:clamp(40px,8vh,76px) auto 0; padding:0;
  color:var(--chat-ink); background:none; border:0; border-radius:0; box-shadow:none;
  width:100%; max-width:540px; overflow-wrap:anywhere; box-sizing:border-box
}
.closing-label {font:450 14px/1.6 var(--sans); color:var(--chat-quiet); letter-spacing:.025em}
.app .edition .closing-leaf h2 {
  margin:6px 0 20px; font:600 clamp(23px,6.3vw,28px)/1.45 var(--chat-serif);
  text-align:start; letter-spacing:.025em; text-wrap:balance; color:inherit
}
.app .edition .closing-leaf p.closing-words {
  margin:0 0 32px; font:400 var(--reading-size,16px)/var(--reading-leading,1.8) var(--reading-font,var(--chat-serif));
  text-align:start; letter-spacing:.028em; color:inherit; white-space:pre-line; line-break:strict
}
.closing-stats {scroll-margin-block:18px; padding:0; margin:0; background:none; border:0}
.closing-stats summary {min-height:48px; display:flex; align-items:center; justify-content:flex-start; color:var(--chat-quiet); gap:8px; cursor:pointer; font:450 14px/1.4 var(--sans); list-style:none}
.closing-stats summary::-webkit-details-marker {display:none}
.closing-stats summary svg {width:16px;height:16px}
.closing-stats[open] summary svg {transform:rotate(180deg)}
.closing-figures {display:grid; grid-template-columns:minmax(0,2fr) minmax(88px,1fr); align-items:center; padding:0 16px 16px;gap:12px}
.closing-figures .radar-wrap {width:100%; margin:0;justify-self:center}
.closing-figures dl {display:grid;grid-template-columns:auto 1fr;text-align:left;gap:8px;margin:0;font:14px/1.5 var(--sans);color:var(--chat-quiet)}
.closing-figures dd {text-align:right; margin:0; color:var(--chat-ink); font-variant-numeric:tabular-nums}
.app .edition .closing-leaf .restart-btn {min-height:48px;margin:0; background:none; border:none; color:var(--chat-quiet); padding:0 14px 0 0; font:14px/1.5 var(--sans); cursor:pointer; border-radius:24px}
.closing-leaf .restart-btn:active {background:var(--chat-pressed)}
</style>
