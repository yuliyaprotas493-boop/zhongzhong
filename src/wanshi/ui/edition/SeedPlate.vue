<script setup lang="ts">
import { computed } from 'vue'

/* A seed head drawn from a single curved filament, in the same wind as the cover.
   Combine the hairs into paths instead of creating hundreds of animated SVG nodes. */
const props = withDefaults(defineProps<{ turn?: number; sprout?: boolean; gust?: number }>(), { turn: 1, gust: 0 })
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
const gustSeeds = props.sprout ? [] : [silk(110,72,-.48,22,11,7), silk(128,54,-.26,20,10,7), silk(120,88,.18,18,9,6)]
</script>

<template>
  <svg v-if="!sprout" class="seed-plate" viewBox="0 0 210 168" fill="none" aria-hidden="true">
    <g stroke="currentColor" stroke-linecap="round" fill="none">
      <g :key="'crown-' + gust" :class="{ 'seed-crown--sway': gust > 0 }">
        <path d="M45 169Q78 133 79 82Q78 132 48 169Z" fill="currentColor" stroke-width=".8"/>
        <path d="M79 82Q75 93 68 95M79 82Q84 91 81 99M79 82Q71 90 65 87" stroke-width="1.1"/>
        <path v-for="(path,i) in head" :key="i" :d="path" :opacity=".38+i*.28" :stroke-width=".66+i*.15"/>
        <circle cx="79" cy="82" r="4" fill="currentColor"/>
      </g>
      <g v-for="(path,i) in loose" :key="path" class="seed-plate__fly" :style="{animationDelay: -i*2+'s'}">
        <path :d="path" stroke-width=".96"/>
        <path :d="['M118 56l-5 3','M162 46l-4 6','M176 84l-6 -1'][i]" stroke-width="1.8"/>
      </g>
      <g v-if="gust > 0" :key="'gust-' + gust" class="seed-gust">
        <g v-for="(path,i) in gustSeeds" :key="i" :class="'seed-gust__item seed-gust__item--' + i">
          <path :d="path" stroke-width=".92"/>
          <path :d="['M110 72l-5 2','M128 54l-4 4','M120 88l-5 -1'][i]" stroke-width="1.7"/>
        </g>
      </g>
    </g>
  </svg>
  <svg v-else class="seed-mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M16 27V14" stroke-width="1.4"/>
    <circle cx="16" cy="12" r="1.8" fill="currentColor" stroke="none"/>
    <path d="M16 12V4.5M16 12l5.3-5.3M16 12h7.5M16 12l5.3 5.3M16 12l-5.3-5.3M16 12H8.5M16 12l-5.3 5.3" stroke-width="1.25"/>
    <circle cx="16" cy="3.8" r=".9" fill="currentColor" stroke="none"/>
    <circle cx="22.1" cy="5.9" r=".9" fill="currentColor" stroke="none"/>
    <circle cx="24.2" cy="12" r=".9" fill="currentColor" stroke="none"/>
    <circle cx="22.1" cy="18.1" r=".9" fill="currentColor" stroke="none"/>
    <circle cx="9.9" cy="5.9" r=".9" fill="currentColor" stroke="none"/>
    <circle cx="7.8" cy="12" r=".9" fill="currentColor" stroke="none"/>
    <circle cx="9.9" cy="18.1" r=".9" fill="currentColor" stroke="none"/>
  </svg>
</template>

<style scoped>
.seed-plate,.seed-mark {color:inherit;display:block;pointer-events:none;overflow:visible}
.seed-plate__fly {animation:drift 6.8s ease-in-out infinite alternate;transform-box:fill-box;transform-origin:50% 50%}
.seed-crown--sway {transform-origin:48px 168px;animation:zz-crown-sway 480ms cubic-bezier(.22,1,.36,1)}
.seed-gust__item {transform-box:fill-box;transform-origin:50% 50%}
.seed-gust__item--0 {animation:zz-seed-drift-1 1350ms cubic-bezier(.22,.6,.32,1) forwards}
.seed-gust__item--1 {animation:zz-seed-drift-2 1450ms cubic-bezier(.22,.6,.32,1) 60ms forwards}
.seed-gust__item--2 {animation:zz-seed-drift-3 1250ms cubic-bezier(.22,.6,.32,1) 110ms forwards}
@keyframes drift { to { transform:translate(8px,-7px) rotate(10deg) } }
@keyframes zz-crown-sway {
  0% { transform:rotate(0deg) }
  35% { transform:rotate(3.6deg) }
  72% { transform:rotate(-1.2deg) }
  100% { transform:rotate(0deg) }
}
@keyframes zz-seed-drift-1 {
  0% { opacity:0; transform:translate(0,0) rotate(0deg) scale(.92) }
  14% { opacity:.92 }
  100% { opacity:0; transform:translate(72px,-44px) rotate(26deg) scale(.86) }
}
@keyframes zz-seed-drift-2 {
  0% { opacity:0; transform:translate(0,0) rotate(0deg) scale(.9) }
  14% { opacity:.86 }
  100% { opacity:0; transform:translate(86px,-22px) rotate(18deg) scale(.8) }
}
@keyframes zz-seed-drift-3 {
  0% { opacity:0; transform:translate(0,0) rotate(0deg) scale(.9) }
  16% { opacity:.8 }
  100% { opacity:0; transform:translate(64px,-10px) rotate(32deg) scale(.78) }
}
@media (prefers-reduced-motion:reduce) {
  .seed-plate__fly,.seed-crown--sway,.seed-gust__item {animation:none}
  .seed-gust {display:none}
}
</style>
