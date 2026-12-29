<script setup lang="ts">
// No iframe, WASM download, message listener, or model call just for listing
// a document. The isolated object is only instantiated by an explicit tap.
import { computed, defineAsyncComponent, nextTick, ref } from 'vue'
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
    <svg viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round" aria-hidden="true">
      <path d="m4 5 11-2 3 14-11 2z"/><path d="m8 9 6-1m-5.5 4 4.5-.75" stroke-linecap="round"/>
    </svg>
    <span>{{group.title}}</span><small>{{group.copies.length>1 ? group.copies.length+' 处' : leaf ? '展开' : '回看'}}</small>
  </button>
</template>
<style scoped>
.document-versions{display:flex;align-items:center;gap:6px;margin:6px 0;overflow:auto;scrollbar-width:thin}
.document-versions button{min-height:44px;flex:none;padding:0 13px;background:none;color:var(--muted);font:14px/1.4 var(--sans);border:0;border-radius:22px;cursor:pointer}
.document-versions button[aria-pressed=true]{color:var(--ink);background:var(--chrome);font-weight:550}
.bound-object {display:flex;align-items:center;gap:10px;width:100%;min-height:48px;box-sizing:border-box;cursor:pointer;
  margin:0;text-align:left;padding:4px 0;color:var(--ink);background:none;border:none;border-radius:0;font:15px/1.55 var(--sans)}
.bound-object small {color:var(--muted);margin-left:auto;font-size:13px;white-space:nowrap}
.bound-object span {overflow-wrap:anywhere;min-width:0}
.bound-object svg {flex:none;width:18px;height:18px;color:var(--muted)}
.bound-object:hover small,.bound-object:active span {color:var(--accent)}
</style>
