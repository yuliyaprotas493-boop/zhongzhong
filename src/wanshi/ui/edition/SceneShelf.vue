<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { DocumentGroup } from '../../core/objectRecords'
import type { GameState } from '../../types'
import { sceneNumbers } from '../../core/storyIndex'
import EncounterTrail from './EncounterTrail.vue'
import type { SceneSource } from '../../core/sceneSearch'
import ArchiveObject from './ArchiveObject.vue'
import { ChevronDown } from '../icons'

defineEmits<{locate:[source:SceneSource];quote:[index:number,line:string]}>()
export type Mention = {name:string; role?:string; note?:string; person:boolean; passages: {text:string;index:number}[]}
const props=defineProps<{ groupLabels:boolean; widgets:DocumentGroup[]; mentions:Mention[]; state:GameState }>()
const scenes=computed(()=>sceneNumbers(props.state))
const groups=computed(()=>[
  {title:'遇见的人',list:props.mentions.filter(m=>m.person)},
  {title:'故事里的见闻',list:props.mentions.filter(m=>!m.person)},
].filter(group=>group.list.length))
const page=ref(8)
const active=ref('')
function reveal(name:string) {
  active.value=active.value===name ? '' : name
}
watch(()=>props.mentions,mentions=>{
  if(!mentions.some(m=>m.name===active.value))active.value=''
  page.value=8
})
</script>
<template>
  <div class="ed-scene-shelf">
    <section v-for="group in groups" :key="group.title">
      <h3 v-if="groupLabels">{{group.title}}</h3>
      <div v-for="who in group.list.slice(0,page)" :key="who.name" class="shelf-row">
        <button class="entry" :aria-expanded="active===who.name" type="button" @click="reveal(who.name)">
          <b>{{ who.name }}</b><em v-if="who.role">{{who.role}}</em><span>{{ who.passages.length }} 处原文</span><ChevronDown/>
        </button>
        <div v-if="active===who.name" class="excerpts">
          <p v-if="who.note" class="person-note">{{who.note}}</p>
          <EncounterTrail :names="[who.name]" :state="state" :passages="who.passages" @locate="$emit('locate',$event)" @quote="(i,line)=>$emit('quote',i,line)"/>
        </div>
      </div>
    </section>
    <section v-if="widgets.length">
      <h3 v-if="groupLabels">故事夹页</h3>
      <div v-for="group in widgets.slice(0,page)" :key="group.copies[0].index + ':' + group.copies[0].block.id" class="ed-object">
        <ArchiveObject :group="group" :scenes="scenes" @quote="(i,line)=>$emit('quote',i,line)"/>
      </div>
    </section>
    <button v-if="groups.some(g=>g.list.length>page) || widgets.length>page" type="button" class="more" @click="page+=8">查看更多</button>
  </div>
</template>
<style scoped>
.ed-scene-shelf {margin-bottom:24px}
section{margin:24px 0}
section:first-child{margin-top:18px}
h3 {font:600 16px/1.5 var(--sans);color:var(--ink);margin:0 0 6px}
.shelf-row,.ed-object{border-bottom:1px solid var(--line)}
button{background:none;border:0;cursor:pointer;color:var(--ink);padding:0;text-align:left}
.entry {display:flex;width:100%;align-items:center;gap:10px;min-height:48px;padding:0 4px;border-radius:8px;font:14.5px/1.6 var(--sans);transition:background 150ms var(--zz-ease)}
.entry:hover {background:var(--chat-hover)}
.entry b {font-weight:500;overflow-wrap:anywhere}
.entry span {margin-left:auto;color:var(--muted);font-size:13px;white-space:nowrap}
.entry svg {width:16px;height:16px;color:var(--muted);flex:none;transition:transform 200ms cubic-bezier(.22,1,.36,1)}
.entry[aria-expanded=true] svg {transform:rotate(180deg)}
.entry em {font:13px var(--sans);color:var(--muted)}
.excerpts{padding-bottom:10px}
@media(prefers-reduced-motion:no-preference) {
  .excerpts {animation:shelf-reveal 180ms cubic-bezier(.22,1,.36,1)}
  @keyframes shelf-reveal {from {opacity:0;transform:translateY(-4px)}}
}
.more {min-height:44px;font:14px/1.5 var(--sans);color:var(--muted)}
.person-note {font:15px/1.8 var(--ed-prose);overflow-wrap:anywhere;margin:0 0 12px}
.ed-object {padding:2px 0}
section .ed-object :deep(.bound-object){padding:4px 0}
</style>
