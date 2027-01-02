<script setup lang="ts">
import { computed } from 'vue'
import { Check } from '../icons'
import { detectDeviceMaterial, resolveMaterial, type MaterialMode, type PaperTone, type Skin } from '../theme/appearance'

const skin = defineModel<Skin>({ required: true })
const paper = defineModel<PaperTone>('paper', { default: 'white' })
const material = defineModel<MaterialMode>('material', { default: 'auto' })
const touchLight = defineModel<boolean>('touchLight', { default: false })

const paperOptions = [
  { id: 'white', name: '纯白' },
  { id: 'warm', name: '暖纸' },
  { id: 'mist', name: '冷灰' },
  { id: 'celadon', name: '青瓷' },
] as const

const paperSub = computed(() =>
  paper.value === 'warm'
    ? '楮纸 · 冰透琉璃'
    : paper.value === 'mist'
      ? '冷灰 · 冰透琉璃'
      : paper.value === 'celadon'
        ? '青瓷 · 冰透琉璃'
        : '纯白 · 冰透琉璃',
)

const options = computed(() => [
  { id: 'original', name: '素纸', sub: paperSub.value },
  { id: 'night', name: '夜读', sub: '端砚 · 烟熏水晶' },
] as const)

const materialOptions = [
  { id: 'auto', name: '自动' },
  { id: 'real', name: '真实' },
  { id: 'natural', name: '自然' },
  { id: 'soft', name: '柔和' },
] as const

const tierNames = { real: '真实', natural: '自然', soft: '柔和' } as const
const resolved = computed(() => resolveMaterial(material.value))
const detectedLabel = computed(() => `当前设备：${tierNames[detectDeviceMaterial()]}`)
</script>

<template>
  <div class="appearance-panel">
    <div class="ed-skins paper-swatches" role="group" aria-label="外观">
      <button v-for="option in options" :key="option.id" type="button" class="ed-skin" :data-tone="option.id" :data-paper="option.id === 'original' ? paper : undefined"
        :aria-pressed="skin === option.id" @click="skin = option.id">
        <span class="swatch-stage" aria-hidden="true">
          <span class="swatch-lines">
            <i class="swatch-line l1" />
            <i class="swatch-line l2" />
            <i class="swatch-line l3" />
          </span>
          <span class="swatch-capsule" />
        </span>
        <span class="swatch-meta">
          <b>{{ option.name }}</b>
          <small>{{ option.sub }}</small>
        </span>
        <i v-if="skin === option.id" class="swatch-check" aria-hidden="true"><Check /></i>
      </button>
    </div>

    <div v-if="skin === 'original'" class="material-row">
      <div class="material-head">
        <span>素纸底色</span>
      </div>
      <div class="material-seg paper-seg" role="group" aria-label="素纸底色">
        <button v-for="opt in paperOptions" :key="opt.id" type="button"
          :aria-pressed="paper === opt.id" @click="paper = opt.id">
          {{ opt.name }}
        </button>
      </div>
    </div>

    <div class="material-row">
      <div class="material-head">
        <span>界面质感</span>
        <small v-if="material === 'auto'">{{ detectedLabel }}</small>
      </div>
      <div class="material-seg" role="group" aria-label="界面质感">
        <button v-for="opt in materialOptions" :key="opt.id" type="button"
          :aria-pressed="material === opt.id" @click="material = opt.id">
          {{ opt.name }}
        </button>
      </div>
    </div>

    <button type="button" class="touchlight-row" role="switch" :aria-checked="touchLight && resolved !== 'soft'"
      :disabled="resolved === 'soft'" @click="touchLight = !touchLight">
      <span class="tl-copy">
        <span>点触光感</span>
        <small>{{ resolved === 'soft' ? '柔和档下已关闭' : '点按玻璃时泛起微光' }}</small>
      </span>
      <span class="tl-switch" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped>
.appearance-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.ed-settings .ed-skins.paper-swatches {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.ed-settings .paper-swatches button.ed-skin {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 9px;
  align-items: stretch;
  text-align: left;
  padding: 8px;
  height: auto;
  min-height: 104px;
  border-radius: 14px;
  border: 1px solid rgba(28, 26, 23, .11);
  background: #FFFFFF;
  color: #1C1B19;
  box-shadow: var(--zz-elev-card);
  cursor: pointer;
  transition: transform 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1)), border-color 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1)), box-shadow 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
.ed-settings .paper-swatches button[data-paper=warm] {
  background: #FAF8F4;
}
.ed-settings .paper-swatches button[data-paper=mist] {
  background: #F4F6F9;
}
.ed-settings .paper-swatches button[data-paper=celadon] {
  background: #F1F5F2;
}
.ed-settings .paper-swatches button[data-tone=night] {
  border-color: rgba(255, 255, 255, .10);
  background: #141517;
  color: #EFECE6;
}
.ed-settings .paper-swatches button.ed-skin[aria-pressed=true] {
  border-color: var(--chat-leaf, #B4532A);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--chat-leaf, #B4532A) 26%, transparent);
}
@media (hover: hover) {
  .ed-settings .paper-swatches button.ed-skin:not(:disabled):hover {
    transform: translateY(-1px);
  }
}
.ed-settings .paper-swatches button.ed-skin:active {
  transform: translateY(1px);
}
.swatch-stage {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  align-items: center;
  height: 58px;
  padding: 9px 10px 7px;
  border-radius: 9px;
  background: #F5F5F5;
  overflow: hidden;
}
[data-paper=warm] .swatch-stage {
  background: #F6F4EE;
}
[data-paper=mist] .swatch-stage {
  background: #ECEFF4;
}
[data-paper=celadon] .swatch-stage {
  background: #E7EEEA;
}
[data-tone=night] .swatch-stage {
  background: #0D0E10;
}
.swatch-lines {
  display: flex;
  flex-direction: column;
  gap: 4px;
  width: 100%;
}
.swatch-line {
  display: block;
  height: 3px;
  border-radius: 2px;
  background: rgba(28, 27, 25, .16);
}
.swatch-line.l1 { width: 76%; }
.swatch-line.l2 { width: 92%; }
.swatch-line.l3 { width: 58%; }
[data-tone=night] .swatch-line {
  background: rgba(239, 236, 230, .20);
}
.swatch-capsule {
  width: 72%;
  height: 18px;
  border-radius: 999px;
  background: linear-gradient(180deg, rgba(255, 255, 255, .80), rgba(255, 255, 255, .44));
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, .96),
    inset 0 -1px 0.5px rgba(255, 255, 255, .58),
    0 0 0 0.5px rgba(28, 27, 25, .12),
    0 4px 10px -2px rgba(232, 198, 152, .36),
    0 3px 8px -2px rgba(28, 27, 25, .10);
}
[data-tone=night] .swatch-capsule {
  background: linear-gradient(180deg, rgba(255, 255, 255, .14), rgba(255, 255, 255, .04));
  box-shadow:
    inset 0 1px 0.5px rgba(255, 255, 255, .32),
    inset 0 -1px 0.5px rgba(255, 255, 255, .10),
    0 0 0 0.5px rgba(255, 255, 255, .14),
    0 5px 12px -2px rgba(196, 218, 248, .22),
    0 4px 10px -2px rgba(0, 0, 0, .55);
}
.swatch-meta {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 0 2px;
}
.swatch-meta b {
  color: inherit;
  font: 580 13.5px/1.3 var(--sans);
  letter-spacing: .01em;
}
.swatch-meta small {
  font: 400 11px/1.3 var(--sans);
  opacity: .62;
}
.swatch-check {
  position: absolute;
  top: 12px;
  right: 12px;
  width: 18px;
  height: 18px;
  display: grid;
  place-items: center;
  border-radius: 50%;
  background: #1C1B19;
  color: #FFFFFF;
}
[data-tone=night] .swatch-check {
  background: #E29B74;
  color: #0D0E10;
}
.swatch-check svg {
  width: 11px;
  height: 11px;
  stroke-width: 2.6;
}

.material-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.material-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font: 500 12.5px/1.3 var(--sans);
  color: var(--chat-ink, var(--ink));
}
.material-head small {
  font: 400 11.5px/1.3 var(--sans);
  color: var(--chat-quiet, var(--muted));
}
.material-seg {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 3px;
  padding: 3px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--zz-ink, #1C1B19) 6%, transparent);
  box-shadow: var(--zz-elev-recessed);
}
.material-seg button {
  height: 30px;
  padding: 0 6px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  color: var(--chat-quiet, var(--muted));
  font: 500 12.5px/1 var(--sans);
  cursor: pointer;
  transition: background 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1)), color 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1)), box-shadow 150ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
.material-seg button[aria-pressed=true] {
  background: var(--chat-lift, var(--zz-canvas, #FFFFFF));
  color: var(--chat-ink, var(--zz-ink, #1C1B19));
  box-shadow: var(--zz-elev-card);
  font-weight: 560;
}
.material-seg button:not([aria-pressed=true]):active {
  background: var(--zz-wash);
}
.ed-settings .paper-swatches button.ed-skin:active {
  transform: translateY(1px);
  box-shadow: var(--zz-elev-recessed);
}

.touchlight-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 4px 2px 0;
  background: none;
  border: 0;
  color: var(--chat-ink, var(--ink));
  text-align: left;
  cursor: pointer;
}
.touchlight-row:disabled {
  opacity: .48;
  cursor: default;
}
.tl-copy {
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.tl-copy span {
  font: 500 13px/1.3 var(--sans);
}
.tl-copy small {
  font: 400 11.5px/1.3 var(--sans);
  color: var(--chat-quiet, var(--muted));
}
.tl-switch {
  position: relative;
  flex: none;
  width: 36px;
  height: 20px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--zz-ink, #1C1B19) 16%, transparent);
  transition: background 160ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
.tl-switch::after {
  content: "";
  position: absolute;
  top: 2px;
  left: 2px;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: #FFFFFF;
  box-shadow: 0 1px 3px rgba(0, 0, 0, .22);
  transition: transform 160ms var(--zz-ease, cubic-bezier(.4, 0, .2, 1));
}
.touchlight-row[aria-checked=true] .tl-switch {
  background: var(--chat-leaf, #B4532A);
}
.touchlight-row[aria-checked=true] .tl-switch::after {
  transform: translateX(16px);
}

@media (prefers-reduced-motion: reduce) {
  .ed-settings .paper-swatches button.ed-skin,
  .material-seg button,
  .tl-switch,
  .tl-switch::after { transition: none; }
}
</style>
