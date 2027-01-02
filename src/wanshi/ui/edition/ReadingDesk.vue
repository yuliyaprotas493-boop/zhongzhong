<script setup lang="ts">
import { readingSize, readingLeading, readingIndent, readingJustify, readingFont, READING_FONTS } from '../readingPreferences'
import { Plus, RotateCcw } from '../icons'

// A typography sample is not an excerpt: never parse a save or reprint a private message here.
defineProps<{ story: boolean }>()
const dials = [
  {label:'字号', value:readingSize, format:(n:number)=>String(n)},
  {label:'行距', value:readingLeading, format:(n:number)=>(n/10).toFixed(1)},
]
const indentOptions: { value: 0 | 1 | 2; label: string }[] = [
  { value: 0, label: '无' },
  { value: 1, label: '1 字' },
  { value: 2, label: '2 字' },
]
function adjust(dial:typeof dials[number], n:number) {
  dial.value.value = Math.min(24, Math.max(14,n))
}
function reset() { readingSize.value=16; readingLeading.value=18; readingIndent.value=2; readingJustify.value=false; readingFont.value='sys-serif' }
</script>

<template>
  <section class="pref-card type-panel">
    <div class="type-heading">
      <h3>{{story?'故事正文':'对话文字'}}</h3>
      <button type="button" class="type-reset" :disabled="readingSize===16 && readingLeading===18 && readingIndent===2 && !readingJustify && readingFont==='sys-serif'" @click="reset">
        <RotateCcw aria-hidden="true"/>恢复默认
      </button>
    </div>
    <article class="reading-sample" :aria-label="story?'故事正文预览':'对话文字预览'" :class="{story}">
      <p v-if="story">船已经开远了，桥下还留着两道水纹。他没有回头，只把掌心那枚旧铜钱攥得更紧了些。</p>
      <p v-else>「等很久了？」<br>她往旁边让了让，给我腾出半张长椅。</p>
    </article>
    <div v-for="dial in dials" :key="dial.label" class="type-dial">
      <label :for="'pref-'+dial.label">{{dial.label}}</label>
      <div class="type-range">
        <button type="button" :aria-label="'减小'+dial.label" :disabled="dial.value.value===14" @click="adjust(dial,dial.value.value-1)">
          <svg aria-hidden="true" viewBox="0 0 24 24" stroke="currentColor" stroke-linecap="round"><path d="M4 12h16"/></svg>
        </button>
        <input :id="'pref-'+dial.label" type="range" min="14" max="24" step="1" :aria-valuetext="dial.format(dial.value.value)"
          :style="{'--filled':(dial.value.value-14)*10+'%'}" :value="dial.value.value"
          @input="adjust(dial,($event.target as HTMLInputElement).valueAsNumber)">
        <button type="button" :aria-label="'增大'+dial.label" :disabled="dial.value.value===24" @click="adjust(dial,dial.value.value+1)">
          <Plus aria-hidden="true"/>
        </button>
      </div>
      <output :for="'pref-'+dial.label">{{dial.format(dial.value.value)}}</output>
    </div>
    <template v-if="story">
      <div class="type-row type-row-wrap">
        <span>字体</span>
        <div class="type-chips type-chips-wrap" role="radiogroup" aria-label="正文字体">
          <button
            v-for="f in READING_FONTS"
            :key="f.id"
            type="button"
            role="radio"
            :aria-checked="readingFont===f.id"
            :class="{ on: readingFont===f.id }"
            @click="readingFont=f.id"
          >{{f.label}}</button>
        </div>
      </div>
      <div class="type-row">
        <span>首行缩进</span>
        <div class="type-chips" role="radiogroup" aria-label="首行缩进">
          <button
            v-for="opt in indentOptions"
            :key="opt.value"
            type="button"
            role="radio"
            :aria-checked="readingIndent===opt.value"
            :class="{ on: readingIndent===opt.value }"
            @click="readingIndent=opt.value"
          >{{opt.label}}</button>
        </div>
      </div>
      <div class="type-row">
        <span>两端对齐</span>
        <button
          type="button"
          role="switch"
          class="type-toggle"
          :aria-checked="readingJustify"
          :class="{ on: readingJustify }"
          @click="readingJustify=!readingJustify"
        >{{readingJustify?'已开启':'已关闭'}}</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.type-panel {padding:9px var(--row-pad) 14px}
.type-heading,.type-dial,.type-range,.type-heading button,.type-range button {display:flex;align-items:center;min-width:0}
.type-heading {justify-content:space-between;gap:8px}
.type-heading h3 {margin:0;font:560 15px/1.5 var(--sans)}
.type-reset,.type-range button {
  justify-content:center;gap:6px;padding:0;min-width:44px;min-height:44px;
  background:none;color:var(--chat-ink);border:0;cursor:pointer;transition:color .16s,background .16s
}
.type-reset {font:13px/1.5 var(--sans);color:var(--chat-leaf)}
.type-range button:disabled,.type-reset:disabled {opacity:.5;cursor:default}
.type-range svg,.type-reset svg {width:17px;height:17px;stroke-width:1.8}
.type-reset svg {width:14px;height:14px}
.reading-sample {
  display:grid;align-items:center;min-height:124px;box-sizing:border-box;
  background:var(--pref-tint);padding:4px 15px;border-radius:14px;margin:5px 0 11px
}
.reading-sample p {
  font:400 var(--reading-size,16px)/var(--reading-leading,1.8) var(--sans);letter-spacing:.006em;
  color:var(--chat-ink);margin:0;line-break:strict;overflow-wrap:anywhere
}
.reading-sample.story p {
  font-family:var(--reading-font,var(--sans));letter-spacing:.024em;
  text-indent:var(--reading-indent,2em);text-align:var(--reading-align,start)
}
.type-row {display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:48px;font:450 15px/1.5 var(--sans)}
.type-row-wrap {flex-wrap:wrap;padding-block:6px}
.type-chips {display:flex;gap:6px}
.type-chips-wrap {flex-wrap:wrap;justify-content:flex-end}
.type-chips button,.type-toggle {
  min-height:34px;padding:0 12px;border-radius:999px;border:1px solid var(--pref-rule,rgba(0,0,0,.12));
  background:transparent;color:var(--chat-ink);font:13px/1.4 var(--sans);cursor:pointer;
  transition:background .15s,color .15s,border-color .15s
}
.type-chips button.on,.type-toggle.on {
  background:var(--chat-ink);color:var(--paper,#fffefb);border-color:var(--chat-ink)
}
.type-dial {gap:4px;min-height:52px;font:450 15px/1.5 var(--sans)}
.type-dial label {white-space:nowrap}
.type-dial output {width:2.1em;text-align:right;color:var(--chat-quiet);font-variant-numeric:tabular-nums}
.type-range {flex:1}
.type-range button {border-radius:50%;flex:none}
.type-range input {
  --rail:linear-gradient(to right,var(--chat-leaf) var(--filled),var(--pref-rule) var(--filled));
  min-width:0;flex:1;appearance:none;background:var(--rail) no-repeat center/100% 4px;
  height:44px;padding:0;margin:0;cursor:pointer;touch-action:pan-y
}
.type-range input::-webkit-slider-thumb {
  appearance:none;width:23px;height:23px;border-radius:50%;background:#fff;border:1px solid #173a2820;
  box-shadow:0 1px 5px #1726332e,inset 0 0 1px #fff;transition:transform .13s ease
}
.type-range input:active::-webkit-slider-thumb {transform:scale(1.15)}
.type-range input::-moz-range-thumb {width:22px;height:22px;border-radius:50%;background:#fff;border:1px solid #173a2820;box-shadow:0 1px 5px #1726332e}
.type-range button:active:not(:disabled) {background:var(--chat-pressed)}
@media (hover:hover) {
  .type-reset:enabled:hover {text-decoration:underline;text-underline-offset:3px}
  .type-range button:enabled:hover {background:var(--chat-hover)}
}
@media(max-height:610px) {
  .pref-card.type-panel {padding-block:3px 8px}
  .type-panel .type-dial {min-height:45px}
  .reading-sample {margin:4px 0 6px}
}
@media(max-width:350px) {.type-dial {gap:0}.reading-sample {padding-inline:10px}}
@media (max-width:1023px) {
  .type-panel .reading-sample {
    min-height:190px; margin:6px 0 14px; padding:8px 12px;
    background:var(--leaf-paper); border-radius:13px
  }
  .type-panel .type-heading h3 {font-size:16px; font-weight:500}
  .type-panel .type-dial {min-height:54px; gap:5px}
  .type-panel .type-range input {background-size:100% 3px}
  .type-panel .type-range button:enabled {color:var(--leaf-dye)}
  .type-panel .type-dial output {color:var(--leaf-dye); font-size:14px; font-weight:550}
  .type-panel .type-reset:disabled {color:var(--pref-dim); opacity:.8}
}
</style>
