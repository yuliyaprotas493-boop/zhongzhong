<script setup lang="ts">
// 与正文、目录共用章号和题名，不另造场景或题材标识。
defineProps<{ title:string; folio?:string }>()
</script>

<template>
  <span class="chapter-mark">
    <span v-if="folio && title" class="chapter-number">{{folio}}</span>
    <span class="chapter-name">{{title || folio}}</span>
  </span>
</template>
<style scoped>
.chapter-mark {display:block; min-width:0; width:100%; text-align:start; overflow-wrap:anywhere}
.chapter-number {
  display:block; font:450 13px/1.6 var(--sans); color:var(--reader-muted,var(--chat-quiet));
  letter-spacing:.08em; margin-bottom:5px
}
.chapter-name {
  display:block; font:600 clamp(23px,6.3vw,28px)/1.45 var(--chat-serif);
  text-wrap:balance; letter-spacing:.025em
}
</style>
