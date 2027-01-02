<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { ChevronDown, PanelLeft } from '../icons'

const props = defineProps<{
  title:string
  showMenu:boolean
  mobile:boolean
  welcome?:boolean
  chat?:boolean
  model?:string
  scrollTitle?:boolean
}>()
const emit = defineEmits<{ list:[]; model:[] }>()
const menuButton = useTemplateRef<HTMLButtonElement>('menuButton')
const heading = computed(() => props.chat && /^对话存档(?:\s*[·.\d（）() ]+)?$/.test(props.title) ? '种种' : props.title)
defineExpose({menuButton})
</script>

<template>
  <header class="chat-top" :class="{'story-mast':mobile && !welcome && !chat, 'is-floating-controls':Boolean(scrollTitle && mobile && !welcome)}">
    <button v-if="showMenu" ref="menuButton" type="button" class="top-icon"
      :aria-label="mobile ? '打开导航' : '展开侧栏'" @click="emit('list')">
      <PanelLeft/>
    </button>
    <h1 v-if="mobile && !welcome && !scrollTitle" class="top-title">
      <strong :title="heading" tabindex="0">{{heading}}</strong>
    </h1>
    <button v-else-if="!mobile || welcome" type="button" class="top-title" :aria-label="model ? '选择模型：'+model : '选择模型'" @click="emit('model')">
      <strong>{{model || '选择模型'}}</strong><ChevronDown aria-hidden="true"/>
    </button>
    <div class="top-actions">
      <slot/>
    </div>
  </header>
</template>

<style scoped>
.chat-top {
  position:relative;display:flex;flex:none;align-items:center;min-width:0;
  min-height:46px;padding:4px 16px;gap:6px;
  border-bottom:1px solid var(--chat-rim);
  color:var(--chat-ink);box-sizing:border-box;z-index:3;
}
.chat-top.is-floating-controls {
  background:transparent;border-bottom-color:transparent;pointer-events:none;
}
.chat-top.is-floating-controls :is(button,.top-actions) {pointer-events:auto}
.chat-top button {
  display:inline-flex;align-items:center;justify-content:center;flex:none;
  height:34px;border:0;border-radius:8px;padding:0;margin:0;min-width:0;
  background:none;color:inherit;font:500 13.5px/1.4 var(--sans);cursor:pointer;
  transition:background .16s,transform .16s var(--chat-ease),color .16s
}
.top-icon {width:34px;height:34px;border-radius:999px}
.top-icon svg {width:18px;height:18px;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}
.chat-top .top-title {
  display:flex;align-items:center;margin:0;flex:0 1 auto;gap:6px;min-width:0;
  height:32px;padding-inline:11px 9px;border-radius:999px;
  max-width:min(62%,520px);letter-spacing:0
}
.chat-top button.top-title {
  background:var(--chat-lift);border:1px solid var(--chat-frame);box-shadow:var(--zz-elev-card)
}
.top-title strong {font:500 14px/1.45 var(--sans);color:var(--chat-quiet);overflow:hidden;white-space:nowrap;text-overflow:ellipsis;transition:color 150ms var(--zz-ease)}
@media(hover:hover) {.chat-top .top-title:hover strong {color:var(--chat-ink)}}
.top-title svg {width:16px;height:16px;color:var(--chat-quiet);flex:none;stroke-width:1.8;transition:transform 200ms cubic-bezier(.4,0,.2,1)}
.top-actions {margin-inline-start:auto;display:flex;align-items:center;flex:none;gap:2px}
.top-actions:empty {display:none}
.top-actions .top-icon:last-child {margin-left:0}
@media(hover:hover) {.chat-top button:hover {background:var(--chat-hover);color:var(--chat-ink)}}
.chat-top button:active,.chat-top button[aria-expanded=true] {background:var(--chat-pressed)}
@media(max-width:959px) {
  .chat-top {
    min-height:64px;padding:10px 14px;
    display:grid;grid-template-columns:minmax(0,1fr) minmax(0,max-content) minmax(0,1fr);gap:4px
  }
  .chat-top .top-title {
    grid-column:2;max-width:calc(100vw - 144px);gap:4px;padding:0 6px;justify-self:center;
    border-radius:22px;
  }
  .top-title strong {font-size:15px;letter-spacing:.002em}
  .chat-top .top-actions {
    background:transparent;box-shadow:none;border-radius:12px
  }
  .top-actions {grid-column:3;justify-self:end;margin:0;gap:0}
  .top-actions .top-icon:last-child {margin:0}
}
@media(max-width:369px) {
  .chat-top {padding-inline:10px}
  .top-actions {margin-inline-start:auto}
  .top-title strong {font-size:14px}
}
@media(max-height:500px) {
  .chat-top {min-height:46px;padding-block:1px}
}
@media(prefers-reduced-motion:reduce) {.chat-top.is-floating-controls {
  background:transparent;border-bottom-color:transparent;pointer-events:none;
}
.chat-top.is-floating-controls :is(button,.top-actions) {pointer-events:auto}
.chat-top button {transition:none}}
@media(max-width:959px) {
  .chat-top {
    grid-template-columns:48px minmax(0,1fr) 48px;
    padding:6px 12px; min-height:56px; gap:4px
  }
  .chat-top .top-title {width:max-content; max-width:100%; box-sizing:border-box; padding-inline:0}
  .chat-top h1.top-title strong {
    padding-inline:12px; overflow-x:auto; text-overflow:clip; scrollbar-width:none; touch-action:pan-x pinch-zoom;
    mask-image:linear-gradient(90deg,transparent,#000 12px,#000 calc(100% - 12px),transparent)
  }
  .chat-top h1.top-title strong::-webkit-scrollbar {display:none}
  .story-mast h1.top-title strong {
    color:var(--chat-ink); font:600 18px/1.5 var(--chat-serif); letter-spacing:.045em
  }
  .chat-top .top-actions {
    background:transparent;box-shadow:none;
    backdrop-filter:none;-webkit-backdrop-filter:none
  }
  .chat-top :is(button,.top-actions){touch-action:manipulation}
  .chat-top button:active {background:var(--chat-pressed)}
}
@media(max-height:500px) and (max-width:959px) {
  .chat-top {padding-block:1px; min-height:46px}
  .story-mast h1.top-title strong {font-size:16px}
}
@media(prefers-reduced-motion:reduce){.chat-top button:active{transform:none}}
</style>
