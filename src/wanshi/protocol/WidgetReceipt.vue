<script setup lang="ts">
import { ChevronDown, Shapes } from '../ui/icons'
defineProps<{ title: string }>()
defineEmits<{ open: [] }>()
</script>

<template>
  <button type="button" class="zz-widget-pill" :aria-label="'回看：'+title" @click="$emit('open')">
    <Shapes class="zz-pill-check" aria-hidden="true"/>
    <span class="zz-pill-text">{{title}}</span>
    <ChevronDown class="zz-pill-toggle" aria-hidden="true"/>
  </button>
</template>

<style scoped>
.zz-widget-pill {
  display:inline-flex;align-items:center;gap:10px;max-width:100%;min-height:46px;
  margin:5px 0;padding:6px 13px 6px 15px;border:1px solid var(--chat-frame,var(--line));border-radius:16px;cursor:pointer;
  background:var(--chat-lift,var(--surface));box-shadow:var(--chat-subtle);color:var(--chat-ink,var(--ink));
  font:500 14px/1.45 var(--sans,sans-serif);
}
.zz-pill-check {color:var(--chat-leaf,var(--ink))}
.zz-widget-pill svg {width:17px;height:17px;flex:none;stroke-width:1.7}
.zz-pill-text {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zz-pill-toggle {margin-left:6px;color:var(--chat-quiet,var(--muted))}
.zz-widget-pill:is(:hover,:active) {background:var(--chat-panel,var(--surface-2))}
</style>
