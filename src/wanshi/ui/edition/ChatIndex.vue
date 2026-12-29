<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowRight, Bookmark, ChevronRight, Search } from '../icons'
import type { GameState } from '../../types'
import { storyMarks } from '../../core/storyMarks'
import type { SceneSource } from '../../core/sceneSearch'

const props = defineProps<{state:GameState; compact?:boolean; current?:boolean}>()
const emit = defineEmits<{locate:[source:SceneSource]; catalog:[]}>()
// The rail is a destination, not a second feed. Only intentional bookmarks
// belong here; a model choosing a different reply format never creates one.
const hasBookmarks = computed(() => props.state.messages.some(m=>m?.keeps?.some(k=>k?.kind==='favorite')))
const filter = ref('')
const entries = computed(() => storyMarks(props.state,'favorite'))
const matches = computed(() => {
  const q = filter.value.trim().toLowerCase()
  return q ? entries.value.filter(item => item.text.toLowerCase().includes(q)) : entries.value
})
</script>

<template>
  <template v-if="compact">
    <button v-if="hasBookmarks || current" type="button" class="shelf-item"
      :aria-current="current ? 'page' : undefined" @click="emit('catalog')">
      <Bookmark/><span>收藏</span><ChevronRight class="shelf-next"/>
    </button>
  </template>
  <section v-else class="chat-index" aria-label="收藏">
    <div class="ci-inner">
      <label v-if="entries.length>8"><Search/>
        <input v-model="filter" type="search" placeholder="搜索收藏" aria-label="搜索收藏"/>
      </label>
      <button v-for="item in matches" :key="[item.index,item.part,item.ordinal].join(':')" type="button"
        class="ci-item" @click="emit('locate',{index:item.index,text:item.text,label:'收藏',widget:item.widget})">
        <Bookmark/><span>{{item.text}}</span><ArrowRight/>
      </button>
      <p v-if="!matches.length" role="status">{{entries.length ? '没有匹配的内容' : '还没有收藏的消息'}}</p>
    </div>
  </section>
</template>

<style scoped>
.chat-index {height:100%;overflow:auto;overscroll-behavior:contain;background:var(--chat-paper);color:var(--chat-ink)}
.chat-index .ci-inner {margin:auto;width:min(100%,var(--chat-width));box-sizing:border-box;padding:14px var(--chat-gutter) 48px}
.chat-index button,label {
  color:inherit;background:none;border:0;padding:11px 2px;min-height:64px;width:100%;border-bottom:1px solid var(--chat-frame);
  cursor:pointer;display:flex;gap:13px;align-items:center;box-sizing:border-box;font:15px/1.6 var(--sans);text-align:left
}
.chat-index button:active {background:var(--chat-hover)}
@media(hover:hover){.chat-index button:hover {color:var(--chat-leaf)}}
label {border:0;min-height:46px;padding:0 14px;margin:0 0 18px;background:var(--chat-hover);border-radius:16px}
input {min-width:0;width:100%;padding:0;color:inherit;background:none;font:16px var(--sans);border:0;outline:0}
label:focus-within {box-shadow:0 0 0 1px var(--chat-focus)}
svg {width:20px;height:20px;stroke-width:1.65;flex:none}
.ci-item span {overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ci-item svg:last-child {width:16px;height:16px;margin-left:auto;color:var(--chat-quiet)}
.chat-index .ci-item svg:first-child {color:var(--chat-leaf);padding:10px;box-sizing:content-box;background:var(--chat-select);border-radius:13px}
p {margin:10vh auto 0;text-align:center;color:var(--chat-quiet);max-width:21em;line-height:1.9;text-wrap:balance}
</style>
