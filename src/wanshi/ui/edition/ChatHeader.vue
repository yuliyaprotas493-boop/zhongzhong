<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { ChevronDown, PanelLeft, Settings } from '../icons'

const props = defineProps<{
  title:string
  showMenu:boolean
  mobile:boolean
  welcome?:boolean
  chat?:boolean
  model?:string
}>()
const emit = defineEmits<{ list:[]; settings:[]; model:[] }>()
const menuButton = useTemplateRef<HTMLButtonElement>('menuButton')
const heading = computed(() => props.chat && /^对话存档(?:\s*[·.\d（）() ]+)?$/.test(props.title) ? '种种' : props.title)
defineExpose({menuButton})
</script>

<template>
  <header class="chat-top" :class="{'story-mast':mobile && !welcome && !chat}">
    <button v-if="showMenu" ref="menuButton" type="button" class="top-icon"
      :aria-label="mobile ? '打开导航' : '展开侧栏'" @click="emit('list')">
      <svg v-if="mobile" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M3.5 8h17M3.5 15.5h11.5"/></svg>
      <PanelLeft v-else/>
    </button>
    <h1 v-if="mobile && !welcome" class="top-title">
      <strong :title="heading" tabindex="0">{{heading}}</strong>
    </h1>
    <button v-else type="button" class="top-title" :aria-label="model ? '选择模型：'+model : '选择模型'" @click="emit('model')">
      <strong>{{model || '选择模型'}}</strong><ChevronDown aria-hidden="true"/>
    </button>
    <div class="top-actions">
      <slot/>
      <button v-if="welcome && showMenu" type="button" class="top-icon" aria-label="设置" @click="emit('settings')"><Settings/></button>
    </div>
  </header>
</template>

<style scoped>
.chat-top {
  position:relative;display:flex;flex:none;align-items:center;min-width:0;
  min-height:64px;padding:10px clamp(14px,1.7vw,24px);gap:6px;
  color:var(--chat-ink);box-sizing:border-box;z-index:3;
}
.chat-top button {
  display:inline-flex;align-items:center;justify-content:center;flex:none;
  height:44px;border:0;border-radius:50px;padding:0;margin:0;min-width:0;
  background:none;color:inherit;font:500 14px/1.4 var(--sans);cursor:pointer;
  transition:background .16s,transform .16s var(--chat-ease),color .16s
}
.top-icon {width:44px}
.top-icon svg {width:21px;height:21px;stroke-width:1.65;stroke-linecap:round;stroke-linejoin:round}
.chat-top .top-title {
  display:flex;align-items:center;margin:0;flex:0 1 auto;gap:6px;min-width:0;padding-inline:12px 10px;border-radius:16px;
  max-width:min(62%,520px);letter-spacing:0
}
.top-title strong {font:560 16px/1.45 var(--sans);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.top-title svg {width:16px;height:16px;color:var(--chat-quiet);flex:none;stroke-width:1.8}
.top-actions {margin-inline-start:auto;display:flex;align-items:center;flex:none;gap:2px}
.top-actions:empty {display:none}
.top-actions :slotted(.ed-jump) {
  width:44px;height:44px;display:grid;place-items:center;border:0;border-radius:50%;
  background:none;color:var(--chat-leaf);cursor:pointer
}
.top-actions :deep(.ed-jump svg) {width:18px;height:18px}
.top-actions .top-icon:last-child {margin-left:2px}
@media(hover:hover) {.chat-top button:hover {background:var(--chat-hover);color:var(--chat-ink)}}
.chat-top button:active,.chat-top button[aria-expanded=true] {background:var(--chat-pressed);transform:scale(.97)}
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
  .chat-top > .top-icon,.chat-top .top-actions {
    background:var(--chat-glass);backdrop-filter:saturate(1.14) blur(14px);
    box-shadow:0 0 0 1px var(--chat-rim),var(--chat-subtle);border-radius:30px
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
@media(prefers-reduced-motion:reduce) {.chat-top button {transition:none}}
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
  .chat-top > .top-icon,.chat-top .top-actions {
    background:color-mix(in srgb,var(--chat-you) 70%,transparent); box-shadow:none;
    backdrop-filter:saturate(150%) blur(10px); -webkit-backdrop-filter:saturate(150%) blur(10px)
  }
  .chat-top :is(button,.top-actions){touch-action:manipulation}
  .top-actions :slotted(.ed-jump) {color:var(--chat-leaf)}
  .chat-top button:active {background:var(--chat-pressed); transform:scale(.93)}
}
@media(max-height:500px) and (max-width:959px) {
  .chat-top {padding-block:1px; min-height:46px}
  .story-mast h1.top-title strong {font-size:16px}
}
@media(prefers-reduced-motion:reduce){.chat-top button:active{transform:none}}
</style>
