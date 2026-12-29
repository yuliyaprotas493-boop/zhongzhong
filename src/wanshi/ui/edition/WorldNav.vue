<script setup lang="ts">
import { Settings } from '../icons'
type View = 'now'|'notes'|'catalog'
defineProps<{ view: View }>()
defineEmits<{ select: [view: View]; settings: [] }>()
const labels = { now: '此刻', notes: '回忆', catalog: '图鉴' } as const
</script>
<template>
  <header class="ed-world-nav">
    <h1>世界</h1>
    <nav aria-label="世界视图">
      <button v-for="(label,id) in labels" :key="id" type="button"
        :aria-pressed="view === id" @click="$emit('select',id)">{{ label }}</button>
    </nav>
    <button type="button" class="ed-icon" aria-label="设置" @click="$emit('settings')"><Settings /></button>
  </header>
</template>
<style scoped>
.ed-world-nav {width:100%;max-width: 900px;margin:0 auto;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;min-height:62px;padding:8px 16px 8px 22px;flex:none;background:var(--canvas);z-index:3}
.ed-world-nav h1 {color:var(--ink);font:600 19px/1.2 var(--sans);letter-spacing:.05em;margin:0}
nav {display:flex;align-items:center;gap:3px}
nav button {border:0;border-radius:18px;background:none;color:var(--muted);font:500 14px/1 var(--sans);padding:0 14px;height:38px;cursor:pointer;transition:background .2s,color .2s}
nav button[aria-pressed=true] {color:var(--ink);background:var(--ed-wash);font-weight:600}
.ed-icon {justify-self:end}
@media (max-width:360px){.ed-world-nav{padding-inline:16px 8px}nav button{padding:0 10px}}
@media (min-width:760px){.ed-world-nav{min-height:78px;padding-inline:32px}}
</style>
