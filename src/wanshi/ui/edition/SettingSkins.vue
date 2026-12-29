<script setup lang="ts">
import { Check } from '../icons'
import type { readAppearance } from '../theme/appearance'

type Skin = ReturnType<typeof readAppearance>['skin']
const skin = defineModel<Skin>({required:true})
const options = [
  { id:'original', name:'素纸' },
  { id:'night', name:'夜读' },
  { id:'mist', name:'雾面' },
] as const
</script>

<template>
  <div class="ed-skins paper-swatches" role="group" aria-label="外观">
    <button v-for="option in options" :key="option.id" type="button" class="ed-skin" :data-tone="option.id"
      :aria-pressed="skin === option.id" @click="skin = option.id">
      <b>{{ option.name }}</b>
      <i v-if="skin === option.id" aria-hidden="true"><Check/></i>
      <span aria-hidden="true" class="paper-view">
        <svg viewBox="0 0 120 52" preserveAspectRatio="none">
          <path opacity=".19" d="M0 39L14 33 19 34 29 29 33 30 48 23 54 24 70 17 78 21 82 20 94 27 103 26 120 30V52H0Z"/>
          <path opacity=".32" d="M0 43L22 39 34 35 42 36 47 34 56 35 68 31 78 32 89 26 94 27 108 20 112 21 120 16V52H0Z"/>
          <path opacity=".53" d="M0 35L9 33 22 37 27 36 37 40 55 42 66 45 81 43 98 39 105 35 113 34 120 29V52H0Z"/>
          <path v-if="option.id==='mist'" fill="var(--c)" opacity=".55" d="M-5 33Q25 37 51 33T127 31Q72 32 62 36T-5 38Z"/>
          <path fill="none" stroke="currentColor" stroke-width=".9" stroke-linecap="round"
            d="M40 21q3 0 4 2q1-3 4-4M48 25q2 0 3 1.4q.6-2.3 3-3"/>
        </svg>
      </span>
    </button>
  </div>
</template>

<style scoped>
/* 纸样沿用同一片山脊。雾面直接取正在使用的调色板，连自定义色也能预见。 */
.ed-settings .ed-skins.paper-swatches {gap:clamp(9px,3vw,16px)}
.ed-settings .paper-swatches button.ed-skin {
  --sky:#f6f1e3; --mountain:#86978a; --sun:#d59364;
  position:relative; isolation:isolate; display:block; overflow:hidden; text-align:left;
  padding:0; height:clamp(68px,10dvh,94px); border-radius:12px;
  background:linear-gradient(165deg,var(--sky) 36%,color-mix(in srgb,var(--mountain) 25%,var(--sky)));
  color:#253b32; transition:transform .18s var(--pref-ease)
}
.ed-settings .paper-swatches button[data-tone=night] {--sky:#263940; --mountain:#86acae; --sun:#fff0c5; color:#fff8e6}
.ed-settings .paper-swatches button[data-tone=mist] {--sky:var(--c); --mountain:var(--a); --sun:#fffdf6}
.ed-settings .paper-swatches button.ed-skin[aria-pressed=true] {outline:1.6px solid var(--leaf-dye); outline-offset:2px}
.ed-settings .paper-swatches button.ed-skin:active {transform:scale(.965)}
.ed-settings .paper-swatches .ed-skin b {
  position:absolute; left:10px; top:8px; color:inherit; font:600 15px/1.35 var(--pref-heading); letter-spacing:.055em
}
.paper-view {position:absolute; inset:0; z-index:-1; color:var(--mountain)}
.paper-view svg {position:absolute; inset:auto 0 0; width:100%; height:73%; fill:currentColor}
.paper-view::before {content:""; position:absolute; left:57%; bottom:33%; width:13px; height:13px; border-radius:50%; background:var(--sun)}
[data-tone=night] .paper-view::before {mask-image:radial-gradient(circle at 73% 28%,transparent 5px,#000 5.5px)}
.paper-swatches .ed-skin i {
  position:absolute; top:8px; right:8px; width:17px; height:17px; display:grid; place-items:center;
  border-radius:50%; background:#2c5949; color:#fff
}
.paper-swatches .ed-skin[data-tone=night] i {background:#d2ebdd; color:#19362c}
.paper-swatches i svg {width:12px; height:12px; stroke-width:2.5}
@media(max-width:354px) {
  .ed-settings .paper-swatches .ed-skin b {left:7px; font-size:14px}
  .paper-swatches .ed-skin i {right:5px}
}
</style>
