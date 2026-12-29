<script setup lang="ts">
import type { GameState } from '../../types'
import { Bookmark, BookMarked, User } from '../icons'

defineProps<{state:GameState; name:string; page:string; notes:boolean}>()
const emit = defineEmits<{role:[]; memory:[]; catalog:[]}>()
</script>

<template>
  <section class="story-shelf" aria-label="故事资料">
    <button v-if="name && name!=='尚未留名'" type="button" class="shelf-item"
      :aria-current="page==='xiuxian' && !notes ? 'page' : undefined" @click="emit('role')">
      <User/><span>我的角色</span><small>{{name}}</small>
    </button>
    <template v-if="state.messages.length">
      <button type="button" class="shelf-item" :aria-current="page==='tujian' ? 'page' : undefined" @click="emit('catalog')">
        <BookMarked/><span>故事图鉴</span>
      </button>
      <button type="button" class="shelf-item"
        :aria-current="page==='xiuxian' && notes ? 'page' : undefined" @click="emit('memory')">
        <Bookmark/><span>记忆与收藏</span>
      </button>
    </template>
  </section>
</template>
