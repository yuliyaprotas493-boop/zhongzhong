<script setup lang="ts">
// No iframe, WASM download, message listener, or model call just for listing
// a document. The isolated object is only instantiated by an explicit tap.
import { computed, defineAsyncComponent, nextTick, ref } from 'vue'
import { ChevronDown, FileText } from '../icons'
import type { DocumentGroup } from '../../core/objectRecords'
const Widget = defineAsyncComponent(()=>import('../../protocol/WidgetBlock.vue'))
const props=defineProps<{ group:DocumentGroup; scenes:Map<number,number>; leaf?:boolean }>()
defineEmits<{ quote:[index:number,text:string] }>()
const selected=ref<string>()
const current=computed(()=>props.group.copies.find(copy=>copy.index+':'+copy.block.id===selected.value) ?? props.group.copies[0])
const labels=computed(()=>{
  const counts=new Map<number,number>()
  for (const c of props.group.copies) counts.set(c.index,(counts.get(c.index) || 0)+1)
  return props.group.copies.map((copy,n)=>{
    const scene=props.scenes.get(copy.index)
    return scene && counts.get(copy.index)===1 ? '第 '+scene+' 幕' : '第 '+(n+1)+' 份'
  })
})
const opened=ref(false)
const button=ref<HTMLButtonElement>()
function close(){
  opened.value=false
  nextTick(()=>button.value?.focus({preventScroll:true}))
}
</script>

<template>
  <template v-if="opened">
    <div v-if="group.copies.length>1" class="document-versions" role="group" :aria-label="group.title+'的不同出处'">
      <button v-for="(copy,n) in group.copies" :key="copy.index+':'+copy.block.id" type="button"
        :aria-pressed="current===copy" @click="selected=copy.index+':'+copy.block.id">{{labels[n]}}</button>
    </div>
    <Widget :key="current.index+':'+current.block.id" :block="current.block" historical reveal
      @collapse="close" @quote="line=>$emit('quote',current.index,line)"/>
  </template>
  <button v-else ref="button" type="button" class="bound-object" @click="opened=true">
    <FileText class="bound-glyph" aria-hidden="true"/>
    <span class="bound-title">{{group.title}}</span>
    <span class="bound-action">{{group.copies.length>1 ? group.copies.length+' 处' : leaf ? '展开' : '回看'}}<ChevronDown aria-hidden="true"/></span>
  </button>
</template>
<style scoped>
.document-versions{display:flex;align-items:center;gap:6px;margin:6px 0;overflow:auto;scrollbar-width:thin}
.document-versions button{min-height:36px;flex:none;padding:0 12px;background:none;color:var(--chat-quiet,var(--muted));font:13px/1.4 var(--sans);border:1px solid transparent;border-radius:8px;cursor:pointer;transition:background 150ms,color 150ms}
.document-versions button[aria-pressed=true]{color:var(--chat-ink,var(--ink));background:var(--chat-lift,var(--surface));border-color:var(--chat-frame,var(--line));box-shadow:var(--zz-elev-card);font-weight:560}
.bound-object {
  display:flex;align-items:center;gap:10px;width:100%;min-height:42px;box-sizing:border-box;cursor:pointer;
  margin:4px 0;text-align:left;padding:6px 8px 6px 14px;color:var(--chat-ink,var(--ink));
  background:var(--chat-you,var(--surface-2));border:1px solid var(--chat-frame,var(--line));border-radius:12px;
  font:500 13.5px/1.4 var(--sans);transition:border-color 150ms var(--zz-ease),background 150ms var(--zz-ease)
}
.bound-title {flex:1;overflow-wrap:anywhere;min-width:0}
.bound-glyph {flex:none;width:16px;height:16px;color:var(--chat-leaf,var(--ink));stroke-width:1.7}
.bound-action {
  display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;flex:none;
  border-radius:8px;background:var(--chat-lift,var(--surface));border:1px solid var(--chat-frame,var(--line));
  box-shadow:var(--zz-elev-card);font:500 12.5px/1 var(--sans);color:var(--chat-ink,var(--ink));
  transition:transform 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)
}
.bound-action svg {width:13px;height:13px;color:var(--chat-quiet,var(--muted));transition:transform 180ms cubic-bezier(.22,1,.36,1)}
.bound-object:hover {border-color:rgba(0,0,0,.14)}
.bound-object:hover .bound-action {box-shadow:var(--zz-elev-card-hover);transform:translateY(-0.5px)}
.bound-object:hover .bound-action svg {transform:translateY(1.5px)}
.bound-object:active .bound-action {box-shadow:var(--zz-elev-recessed);transform:translateY(0.5px)}
@media(prefers-reduced-motion:no-preference) {
  .bound-object {animation:obj-settle 180ms cubic-bezier(.22,1,.36,1)}
  @keyframes obj-settle {from {opacity:.65;transform:translateY(-3px)}}
}
</style>
