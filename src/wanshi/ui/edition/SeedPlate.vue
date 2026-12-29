<script setup lang="ts">
import { computed } from 'vue'

/* A seed head drawn from a single curved filament, in the same wind as the cover.
   Combine the hairs into paths instead of creating hundreds of animated SVG nodes. */
const props = withDefaults(defineProps<{ turn?: number; sprout?: boolean }>(), { turn: 1 })
const fix = (v: number) => Math.round(v * 10) / 10
const pair = (x:number, y:number) => fix(x) + ' ' + fix(y)
function silk(x: number, y: number, angle: number, length: number, size: number, count: number) {
  const cos = Math.cos(angle), sin = Math.sin(angle)
  const pt = (a: number, b: number) => pair(x + a * cos - b * sin, y + a * sin + b * cos)
  let paths = 'M' + pt(0,0) + 'Q' + pt(length * .6, size * .15) + ' ' + pt(length,0)
  for (let n = -count; n <= count; n++) {
    const f = n/count
    const a = f * 1.4
    const radius = size * (1 - .18 * Math.abs(f))
    paths += 'M' + pt(length,0) + 'q' + pair(Math.cos(angle+a*.75)*radius*.68,Math.sin(angle+a*.75)*radius*.68) + ' ' +
      pair(Math.cos(angle+a)*radius,Math.sin(angle+a)*radius)
  }
  return paths
}
const head = computed(() => {
  const layers = ['', '', '']
  const phase = props.turn * .38
  for (let i = 0; i < 66; i++) {
    const theta = i * 2.39996 + phase
    const r = Math.sqrt((i + .8) / 66)
    const len = r * (56 + Math.sin(i*7.6)*3)
    // A gap in the crown on the windward side.
    if (r > .7 && Math.cos(theta + .37) > .82) continue
    layers[i % 3] += silk(79, 82, theta, len, 6+r*8, 3)
  }
  return layers
})
const loose = props.sprout ? [] : [silk(118,56,-.38,24,12,8), silk(162,46,-.95,29,15,10), silk(176,84,.33,19,11,8)]
</script>

<template>
  <svg v-if="!sprout" class="seed-plate" viewBox="0 0 210 168" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-linecap="round" fill="none">
      <path d="M45 169Q78 133 79 82Q78 132 48 169Z" fill="currentColor" stroke-width=".8"/>
      <path d="M79 82Q75 93 68 95M79 82Q84 91 81 99M79 82Q71 90 65 87" stroke-width="1.1"/>
      <path v-for="(path,i) in head" :key="i" :d="path" :opacity=".38+i*.28" :stroke-width=".66+i*.15"/>
      <circle cx="79" cy="82" r="4" fill="currentColor"/>
      <g v-for="(path,i) in loose" :key="path" class="seed-plate__fly" :style="{animationDelay: -i*2+'s'}">
        <path :d="path" stroke-width=".96"/>
        <path :d="['M118 56l-5 3','M162 46l-4 6','M176 84l-6 -1'][i]" stroke-width="1.8"/>
      </g>
    </g>
  </svg>
  <svg v-else class="seed-mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round" aria-hidden="true">
    <path d="M8 27Q13 18 17 12" stroke-width="1.5"/>
    <path d="M17 12Q11 10 7 12M17 12Q11 8 9 7M17 12Q14 7 13 4M17 12V2.5M17 12L21.5 3M17 12L25 5.5M17 12L28 9M17 12L27 13M17 12L24 17M17 12L20 19" stroke-width="1.15"/>
    <path d="M6 30l2-3" stroke-width="2.8"/>
  </svg>
</template>

<style scoped>
.seed-plate,.seed-mark {color:inherit;display:block;pointer-events:none;overflow:visible}
.seed-plate__fly {animation:drift 6.8s ease-in-out infinite alternate;transform-box:fill-box;transform-origin:50% 50%}
@keyframes drift { to { transform:translate(8px,-7px) rotate(10deg) } }
@media (prefers-reduced-motion:reduce) {.seed-plate__fly{animation:none}}
</style>
