<script setup lang="ts">
import { computed, ref } from 'vue'
import type { GameState } from '../../types'
import { earlierImpressions, type Encounter } from '../../core/nameLinks'
import type { SceneSource } from '../../core/sceneSearch'
import { sceneNumbers, returnsIn, roundLabel } from '../../core/storyIndex'
import { ArrowUp, ChevronDown } from '../icons'

const props=defineProps<{state:GameState; passages:Encounter[]; names?:string[]; compact?:boolean}>()
defineEmits<{quote:[index:number,line:string];locate:[source:SceneSource]}>()
const earliest=ref(false)
const shown=ref(4)
const rounds=computed(()=>returnsIn(props.state))
const scenes=computed(()=>sceneNumbers(props.state))
const previous=computed(()=>props.state.timeline?.boundary ?? -1)
const crosses=computed(()=>props.passages.some(p=>p.index<=previous.value))
const thisPass=computed(()=>props.passages.filter(p=>p.index>previous.value).length)
const unit=computed(()=>props.state.mechanism==='time-loop'?'轮':'界')
function stamp(index:number) {
  return [roundLabel(rounds.value,index,unit.value), '第 '+scenes.value.get(index)+' 幕'].filter(Boolean).join(' · ')
}
const currentOnly=ref(false)
const impressions=computed(()=>props.names?.length ? earlierImpressions(props.state,props.names,props.passages) : [])
const expanded=ref(false)
const selected=computed(()=>currentOnly.value ? props.passages.filter(p=>p.index>previous.value) : props.passages)
const displayed=computed(()=>earliest.value ? selected.value.slice(-shown.value).reverse() : selected.value.slice(0,shown.value))
</script>
<template>
  <div class="encounters">
    <aside v-if="impressions.length && !currentOnly" class="echo">
      <small>{{ unit==='轮' ? '只有我记得' : '此前的相遇' }}</small>
      <button type="button" v-for="note in expanded?impressions:impressions.slice(0,1)" :key="note.index+note.note"
        @click="$emit('locate',{index:note.index,text:note.source,label:stamp(note.index)})">
        <span>{{note.note}}</span>
        <em>{{stamp(note.index)}}<ArrowUp/></em>
      </button>
      <button v-if="impressions.length>1" class="more-echo" type="button" @click="expanded=!expanded" :aria-expanded="expanded">
        {{expanded?'收起':'还有 '+(impressions.length-1)+' 条'}}
      </button>
    </aside>
    <p v-if="crosses && !compact" class="encounter-scope">
      {{ thisPass ? '本'+unit+' '+thisPass+' 幕' : '本'+unit+'还未提到' }} · 之前 {{ passages.length-thisPass }} 幕
    </p>
    <div class="encounter-order" v-if="passages.length>1 && !compact">
      <button type="button" :aria-pressed="!earliest&&!currentOnly" @click="earliest=false;currentOnly=false;shown=4">最近提到</button>
      <button type="button" :aria-pressed="earliest" @click="earliest=true;currentOnly=false;shown=4">最早提到</button>
      <button v-if="crosses&&thisPass" type="button" :aria-pressed="currentOnly" @click="earliest=false;currentOnly=true;shown=4">只看本{{unit}}</button>
    </div>
    <div v-for="source in displayed" :key="source.index" class="encounter">
      <div class="encounter-top">
        <button class="source" type="button" :aria-label="'回到原文 · '+stamp(source.index)"
          @click="$emit('locate',{...source,label:stamp(source.index)})">
          {{ stamp(source.index) }}<ArrowUp/>
        </button>
        <button type="button" class="cite" :aria-label="'引用 · '+stamp(source.index)"
          @click="$emit('quote',source.index,source.text)">引用</button>
      </div>
      <button class="line" type="button" @click="$emit('locate',{...source,label:stamp(source.index)})">{{source.text}}</button>
    </div>
    <button v-if="selected.length>shown" type="button" class="older" @click="shown+=6">
      再看 {{ Math.min(6,selected.length-shown) }} 处<ChevronDown/>
    </button>
  </div>
</template>
<style scoped>
.encounters {margin:2px 0 12px;min-width:0}
.encounters button {display:flex;min-height:44px;align-items:center;gap:5px;background:none;border:none;
  text-align:start;color:var(--ed-dim);font:14px/1.55 var(--sans);padding:0;cursor:pointer}
.encounters .echo {margin:10px 0 14px;padding:12px 16px 4px;background:color-mix(in srgb,var(--accent) 6%,transparent);border-radius:15px}
.echo small,.echo em {font:12px/1.6 var(--sans);color:var(--accent)}
.echo button:not(.more-echo) {display:block;width:100%;color:var(--ink);font:15px/1.7 var(--ed-prose);padding:5px 0 8px;overflow-wrap:anywhere}
.echo em {margin-top:4px;display:flex;align-items:center;gap:2px}
.echo svg {width:14px;height:14px;transform:rotate(45deg)}
.encounter-order {flex-wrap:wrap;row-gap:0}
.encounter-order,.encounter-top {display:flex;align-items:center;gap:20px}
.encounter-order button[aria-pressed=true] {color:var(--ink);font-weight:600}
.encounter-top {justify-content:space-between}
.encounters .encounter-scope {font:13px/1.65 var(--sans);color:var(--ed-dim);margin:0 0 4px}
.encounters .source {font-size:13px}
.encounters .source svg {width:14px;height:14px;transform:rotate(45deg)}
.encounters .cite {color:var(--accent);min-width:44px;justify-content:flex-end}
.encounters .line {font:15px/1.8 var(--ed-prose);color:var(--ink);min-height:0;
  display:block;overflow-wrap:anywhere;width:100%;padding:0 0 13px;white-space:pre-line}
.encounters .line:active {color:var(--accent)}
.encounter+.encounter {border-top:1px solid var(--line)}
.encounters .older {margin:4px auto}
.older svg {width:15px;height:15px}
</style>