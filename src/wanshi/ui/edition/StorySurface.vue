<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import ChatHeader from './ChatHeader.vue'

defineOptions({ inheritAttrs:false })
defineProps<{ title: string; menuOpen: boolean; earlier: number; showMenu:boolean; mobile:boolean; chat?:boolean; model?:string }>()
const emit = defineEmits<{ model: []; list: []; earlier: [] }>()
const header = useTemplateRef<InstanceType<typeof ChatHeader>>('header')
const menuButton = computed(() => header.value?.menuButton ?? null)
const feed = useTemplateRef<HTMLElement>('feed')
const paper = useTemplateRef<HTMLElement>('paper')
defineExpose({ menuButton, feed, paper })
</script>

<template>
  <div class="story-desk" :class="{ 'drawer-open':menuOpen, 'plain-chat':chat }">
    <ChatHeader ref="header" :title="title" :chat="chat" :model="model" :mobile="mobile" :show-menu="showMenu"
      @list="emit('list')" @model="emit('model')"><slot v-if="!chat" name="latest"/></ChatHeader>
    <main ref="feed" class="feed" :aria-label="chat ? '对话消息' : '故事正文'" tabindex="0" v-bind="$attrs">
      <div ref="paper" class="feed-inner">
        <button v-if="earlier" type="button" class="earlier-leaf" @click="emit('earlier')">
          查看更早的消息
        </button>
        <slot/>
      </div>
    </main>
    <div class="action-strip">
      <slot name="composer"/>
    </div>
    <slot name="drawer"/>
  </div>
</template>

<style>
.book-stage .story-desk {
  display:grid;grid-template-areas:"heading" "story" "entry";grid-template-rows:auto minmax(0,1fr) auto;
  grid-template-columns:minmax(0,1fr);isolation:isolate;overflow:clip;
}
.story-desk .chat-top {grid-area:heading}
.book-frame .story-desk > .feed {
  grid-area:story;display:block;position:relative;inset:auto;margin:0;padding:0;
  min-width:0;min-height:0;width:100%;height:auto;max-width:none;max-height:none;
  overflow:auto;overflow-x:hidden;overscroll-behavior-y:contain;scroll-padding-block:24px;
  scrollbar-width:thin;scrollbar-gutter:stable both-edges;scroll-behavior:auto;overflow-anchor:auto;
  background:transparent;touch-action:pan-y pinch-zoom;
}
.book-frame .story-desk > .feed:focus-visible {outline:1px solid var(--ed-border);outline-offset:-1px}
.story-desk .earlier-leaf {
  align-self:center;background:none;padding:12px 18px;border:1px solid var(--ed-border);
  border-radius:30px;color:var(--ed-dim);font:14px/1.4 var(--sans);cursor:pointer
}
.book-frame .story-desk .action-strip {
  grid-area:entry;position:relative;min-width:0;box-sizing:border-box;z-index:5
}
/* Keep a fixed shared column through all three planes. The gradients only
   feather the reading edge. Neither the header nor the input is in the scroll. */
.book-frame .plain-chat .chat-top::after,.book-frame .plain-chat .action-strip::before {
  content:'';position:absolute;left:0;right:0;pointer-events:none;height:15px;
  background:linear-gradient(to bottom,var(--chat-paper),transparent)
}
.book-frame .plain-chat .chat-top::after {top:100%}
.book-frame .plain-chat .action-strip::before {bottom:100%;transform:rotate(180deg)}
.app .edition .plain-chat .feed {
  scrollbar-color:color-mix(in srgb,var(--chat-ink) 19%,transparent) transparent;
  color:var(--chat-ink);overflow-anchor:none;
}
.app .edition .story-desk:not(.plain-chat) .feed .feed-inner {
  width:min(100%,var(--chat-width));padding-inline:var(--chat-gutter)
}
.app .edition .plain-chat .feed .feed-inner {
  width:min(100%,var(--chat-width));gap:20px;padding:21px var(--chat-gutter) 26px;
  box-sizing:border-box
}
.book-frame .story-desk .action-strip {
  width:min(100%,var(--chat-width));padding:5px calc(var(--chat-gutter) - 6px) max(20px,var(--chat-safe));
  background:transparent;box-shadow:none;margin-inline:auto
}
.book-frame .story-desk .action-body {padding:0;margin:0;border:0;min-width:0;width:100%;box-shadow:none;background:none}
.app .edition .story-desk .feed .user-message {
  line-height:var(--reading-leading,1.8);font-size:var(--reading-size,16px);letter-spacing:.004em;padding:10px 17px;margin:4px 0 0;
  border-radius:21px;background:var(--chat-you);color:var(--chat-ink);max-width:min(83%,550px);text-wrap:pretty
}
.app .edition .plain-chat .feed .assistant-group {
  gap:0;line-height:1.7;color:var(--chat-ink);position:relative;min-width:0
}
.app .edition .plain-chat .feed .assistant-group .chat-text {
  letter-spacing:.006em;color:var(--chat-ink)
}
.app .edition .plain-chat .feed .assistant-group .chat-text .prose-para {margin-bottom:.72em}
.app .edition .plain-chat .feed .assistant-group .chat-text .prose-para:last-child {margin-bottom:0}
.app .edition .story-desk .feed .zz-widget-space {margin:14px auto 5px}
.app .edition .story-desk .feed .zz-widget:not(.is-expanded) {
  padding:3px 9px 6px;background:var(--chat-lift);border:1px solid var(--chat-frame);
  border-radius:22px;box-shadow:var(--chat-subtle);color:var(--chat-ink)
}
.app .edition .story-desk .feed .zz-widget:not(.is-expanded) .zz-widget-float {
  padding:0 0 0 8px;background:var(--chat-lift);min-height:44px
}
.app .edition .story-desk .zz-widget-float strong {font-size:14px;font-weight:550}
/* One sheet, not an authored card inside another card. The host still
   owns the real expand button; never cover a title, counter or action. */
.app .edition .plain-chat .feed .zz-widget[data-surface]:not(.is-expanded) {
  position:relative;padding:0;border:0;border-radius:0;background:transparent;box-shadow:none
}
.app .edition .plain-chat .feed .zz-widget[data-surface]:not([data-surface="framed"]) .zz-widget-float {
  position:absolute;top:9px;right:9px;width:44px;height:44px;padding:0;background:transparent
}
.plain-chat .zz-widget[data-surface]:not([data-surface="framed"]) .zz-widget-float :is(strong,.zz-widget-glyph) {display:none}
.plain-chat .zz-widget[data-surface] .zz-widget-control {
  min-height:44px;width:44px;height:44px;backdrop-filter:none;
  color:var(--widget-tool,#292722);background:transparent
}
.plain-chat .zz-widget[data-surface=dark] {--widget-tool:#f8faf9}
.plain-chat .zz-widget[data-surface] .zz-widget-control svg {width:16px;height:16px;opacity:.76}
.plain-chat .zz-widget[data-surface] .zz-widget-control:is(:hover,:focus-visible,:active) {
  background:color-mix(in srgb,currentColor 9%,transparent)
}
.app .edition .plain-chat .message.is-bookmarked::before {background:var(--chat-leaf);width:6px;height:10px;left:-11px}
.chat-controls {display:flex;align-items:center;gap:2px;margin:5px 0 0 -9px}
.chat-controls button {
  height:35px;width:36px;border:none;display:grid;place-items:center;color:var(--chat-faint);
  padding:0;background:none;border-radius:12px;cursor:pointer;transition:background .14s,color .14s
}
.chat-controls svg {width:17px;height:17px;stroke-width:1.7}
.chat-controls button:is(:active,:focus-visible),.chat-controls [aria-pressed=true] {color:var(--chat-leaf);background:var(--chat-hover)}
@media(hover:hover) and (pointer:fine){
  .chat-controls button:hover {background:var(--chat-hover);color:var(--chat-ink)}
  .plain-chat .assistant-group:has(~ .message) .chat-controls {
    opacity:0;transition:opacity .18s;position:absolute;top:calc(100% - 1px);left:0;z-index:1;margin-top:0
  }
  .plain-chat .assistant-group:is(:focus-within,:hover):has(~ .message) .chat-controls {opacity:1}
  .app .edition .plain-chat .feed .assistant-group:has(~ .message) {margin-bottom:17px}
}
@media(hover:none),(pointer:coarse) {
  .chat-controls {gap:4px;margin-left:-12px}
  .chat-controls button {width:44px;height:44px}
  .plain-chat .assistant-group:has(~ .message) .chat-controls {display:none}
}
@media(max-width:700px) {
  .book-frame .story-desk .action-strip {
    padding:5px 13px max(14px,var(--chat-safe))
  }
  .app .edition .plain-chat .feed .feed-inner {gap:18px;padding-block:14px 17px}
  .app .edition .story-desk .feed .user-message {padding:10px 15px;max-width:86%}
  .book-frame .story-desk > .feed {scrollbar-width:none;scrollbar-gutter:auto}
  .book-frame .story-desk > .feed::-webkit-scrollbar {display:none}
}
.story-desk .action-strip:has(> :only-child.empty-hint) {text-align:center}
.story-desk .action-body > .pending-ledger {
  max-height:calc((100dvh - var(--vp-keyboard-height,0px)) * .24);
  overflow:auto;overscroll-behavior:contain
}
@media(max-height:480px) {
  .book-frame .story-desk .action-strip {padding-block:2px max(2px,var(--chat-safe))}
}
.book-frame .story-drawer > .story-drawer-page {width:100%}
/* 长篇的叙述与玩家动作分开排。边缘只占留白，绝不在正文上铺操作条。 */
@media(max-width:700px) {
  .book-frame .story-desk:not(.plain-chat) {
    --sheet-page:color-mix(in srgb,var(--chat-paper) 97%,var(--chat-sun));
    background:var(--sheet-page)
  }
  .app .edition .story-desk:not(.plain-chat) .feed .feed-inner {
    padding:20px clamp(18px,5.8vw,32px) calc(26px + var(--turn-space,0px)); gap:21px;
    box-sizing:border-box
  }
  .app .edition .story-desk:not(.plain-chat) .feed .prose {
    color:var(--chat-ink); font-family:var(--reading-font,var(--chat-serif)); letter-spacing:.028em
  }
  .app .edition .story-desk:not(.plain-chat) .feed .prose .prose-para {
    line-break:strict; text-wrap:pretty
  }
  .app .edition .story-desk:not(.plain-chat) .feed .prose .prose-para:not(:last-child) {margin-bottom:.92em}
  .app .edition .story-desk:not(.plain-chat) .feed .chapter {
    flex-direction:column; align-items:flex-start; gap:5px; margin:12px 0 22px;
    font:600 25px/1.4 var(--chat-serif); color:var(--chat-ink); letter-spacing:.045em
  }
  .app .edition .story-desk:not(.plain-chat) .feed .chapter>span:first-child:not(:only-child) {
    color:var(--chat-leaf); font:500 13px/1.5 var(--sans); letter-spacing:.12em
  }
  .app .edition .story-desk:not(.plain-chat) .feed .user-message:not(.meta-message) {
    margin:0; border-radius:15px 15px 4px 15px; padding:10px 15px; max-width:90%;
    background:var(--chat-you); color:var(--chat-ink); letter-spacing:.015em;
    line-break:strict; text-align:left
  }
  .book-frame .story-desk:not(.plain-chat) .chat-top::after,
  .book-frame .story-desk:not(.plain-chat) .action-strip::before {
    content:""; position:absolute; inset:100% 0 auto; pointer-events:none; height:18px;
    background:linear-gradient(var(--sheet-page),transparent);
    -webkit-backdrop-filter:blur(3px); backdrop-filter:blur(3px);
    mask-image:linear-gradient(#000,transparent)
  }
  .book-frame .story-desk:not(.plain-chat) .action-strip::before {inset:auto 0 100%;transform:rotate(180deg)}
  .app .edition .story-desk .earlier-leaf {min-height:44px; font:14px/1.5 var(--sans); color:var(--chat-leaf)}
  .book-frame .story-desk .action-strip {padding:6px 14px max(13px,var(--chat-safe))}
}
@media(max-height:480px) and (max-width:700px) {
  .book-frame .story-desk .action-strip {padding-block:2px max(3px,var(--chat-safe))}
}
</style>
