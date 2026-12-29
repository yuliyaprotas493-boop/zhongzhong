<script setup lang="ts">
import { Check } from '../icons'
import type { readAppearance } from '../theme/appearance'

type Skin = ReturnType<typeof readAppearance>['skin']
const skin = defineModel<Skin>({ required: true })
const options = [
  { id: 'original', name: '素纸' },
  { id: 'night', name: '夜读' },
  { id: 'mist', name: '雾面' },
] as const
</script>

<template>
  <div class="ed-skins paper-swatches" role="group" aria-label="外观">
    <button v-for="option in options" :key="option.id" type="button" class="ed-skin" :data-tone="option.id"
      :aria-pressed="skin === option.id" @click="skin = option.id">
      <b>{{ option.name }}</b>
      <i v-if="skin === option.id" aria-hidden="true"><Check /></i>
      <span aria-hidden="true" class="paper-lines"><span /><span /><span /></span>
    </button>
  </div>
</template>

<style scoped>
.ed-settings .ed-skins.paper-swatches { gap: clamp(9px, 3vw, 14px) }
.ed-settings .paper-swatches button.ed-skin {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: flex-start;
  overflow: hidden;
  text-align: left;
  padding: 10px 11px;
  height: clamp(68px, 9.5dvh, 86px);
  border-radius: 12px;
  border: 1px solid rgba(23, 23, 23, .12);
  background: #FFFFFF;
  color: #171717;
  box-shadow: var(--zz-elev-card);
  transition: transform 160ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1)), box-shadow 160ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
.ed-settings .paper-swatches button[data-tone=night] {
  border-color: rgba(255, 255, 255, .12);
  background: #18181B;
  color: #F4F3F0;
}
.ed-settings .paper-swatches button[data-tone=mist] {
  border-color: rgba(23, 23, 23, .12);
  background: color-mix(in srgb, var(--c, #ECEAE4) 72%, #F4F3F0);
  color: #171717;
}
.ed-settings .paper-swatches button.ed-skin[aria-pressed=true] {
  outline: 2px solid var(--chat-leaf, #B4532A);
  outline-offset: 2px;
}
@media (hover: hover) {
  .ed-settings .paper-swatches button.ed-skin:not(:disabled):hover {
    transform: translateY(-1px);
    box-shadow: var(--zz-elev-card-hover);
  }
}
.ed-settings .paper-swatches button.ed-skin:active {
  transform: translateY(1px);
}
.ed-settings .paper-swatches .ed-skin b {
  color: inherit;
  font: 560 13.5px/1.3 var(--sans);
  letter-spacing: .02em;
}
.paper-lines {
  display: grid;
  gap: 4px;
  width: 100%;
  pointer-events: none;
}
.paper-lines span {
  display: block;
  height: 3px;
  border-radius: 2px;
  background: rgba(23, 23, 23, .14);
}
.paper-lines span:nth-child(1) { width: 82% }
.paper-lines span:nth-child(2) { width: 64% }
.paper-lines span:nth-child(3) { width: 44% }
[data-tone=night] .paper-lines span {
  background: rgba(255, 255, 255, .20);
}
[data-tone=mist] .paper-lines span {
  background: color-mix(in srgb, var(--a, #7b8e87) 28%, rgba(23, 23, 23, .14));
}
.paper-swatches .ed-skin i {
  position: absolute;
  top: 8px;
  right: 8px;
  width: 17px;
  height: 17px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: var(--chat-send, #181715);
  color: var(--chat-on-send, #fff);
}
.paper-swatches .ed-skin[data-tone=night] i {
  background: #F4F3F0;
  color: #18181B;
}
.paper-swatches i svg {
  width: 11px;
  height: 11px;
  stroke-width: 2.5;
}
@media (max-width: 354px) {
  .ed-settings .paper-swatches button.ed-skin { padding: 8px 9px }
  .ed-settings .paper-swatches .ed-skin b { font-size: 13px }
  .paper-swatches .ed-skin i { right: 6px; top: 6px }
}
@media (prefers-reduced-motion: reduce) {
  .ed-settings .paper-swatches button.ed-skin { transition: none }
}
</style>
