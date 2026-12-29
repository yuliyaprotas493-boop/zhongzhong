<script setup lang="ts">
import { ChevronDown, FileText } from '../ui/icons'
defineProps<{ title: string }>()
defineEmits<{ open: [] }>()
</script>

<template>
  <button type="button" class="zz-widget-pill" :aria-label="'回看：'+title" @click="$emit('open')">
    <FileText class="zz-pill-check" aria-hidden="true"/>
    <span class="zz-pill-text">{{title}}</span>
    <span class="zz-pill-action">查看<ChevronDown class="zz-pill-toggle" aria-hidden="true"/></span>
  </button>
</template>

<style scoped>
.zz-widget-pill {
  display:flex;width:100%;align-items:center;gap:10px;max-width:100%;min-height:42px;
  margin:6px 0;padding:6px 8px 6px 14px;border:1px solid var(--chat-frame,var(--line));border-radius:12px;cursor:pointer;
  background:var(--chat-you,var(--surface-2));box-shadow:none;color:var(--chat-ink,var(--ink));
  font:500 13.5px/1.4 var(--sans,sans-serif);
  transition:border-color 150ms var(--zz-ease, cubic-bezier(.4,0,.2,1)),background 150ms var(--zz-ease, cubic-bezier(.4,0,.2,1));
}
.zz-pill-check {color:var(--chat-leaf,var(--ink));transition:transform 180ms cubic-bezier(.22,1,.36,1)}
.zz-widget-pill svg {width:16px;height:16px;flex:none;stroke-width:1.7}
.zz-pill-text {flex:1;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zz-pill-action {
  display:inline-flex;align-items:center;gap:4px;height:28px;padding:0 10px;flex:none;
  border-radius:8px;background:var(--chat-lift,var(--surface));border:1px solid var(--chat-frame,var(--line));
  box-shadow:var(--zz-elev-card);font:500 12.5px/1 var(--sans,sans-serif);color:var(--chat-ink,var(--ink));
  transition:transform 150ms var(--zz-ease, cubic-bezier(.4,0,.2,1)),box-shadow 150ms var(--zz-ease, cubic-bezier(.4,0,.2,1));
}
.zz-pill-toggle {width:13px;height:13px;color:var(--chat-quiet,var(--muted));transition:transform 180ms cubic-bezier(.22,1,.36,1)}
.zz-widget-pill:hover {border-color:rgba(0,0,0,.14)}
.zz-widget-pill:hover .zz-pill-action {box-shadow:var(--zz-elev-card-hover);transform:translateY(-0.5px)}
.zz-widget-pill:hover .zz-pill-check {transform:rotate(-6deg)}
.zz-widget-pill:hover .zz-pill-toggle {transform:translateY(1.5px)}
.zz-widget-pill:active .zz-pill-action {box-shadow:var(--zz-elev-recessed);transform:translateY(0.5px)}
@media(prefers-reduced-motion:no-preference) {
  .zz-widget-pill {animation:zz-fold-back 180ms cubic-bezier(.22,1,.36,1)}
  @keyframes zz-fold-back {from {opacity:.65;transform:translateY(-4px)}}
}
</style>
