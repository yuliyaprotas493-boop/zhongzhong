<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import ChatHeader from './ChatHeader.vue'

defineOptions({ inheritAttrs:false })
const props = defineProps<{ title: string; menuOpen: boolean; earlier: number; showMenu:boolean; mobile:boolean; chat?:boolean; model?:string }>()
const heading = computed(() => props.chat && /^对话存档(?:\s*[·.\d（）() ]+)?$/.test(props.title) ? '种种' : props.title)
const scrollTitle = computed(() => props.mobile && Boolean(heading.value))
const emit = defineEmits<{ model: []; list: []; earlier: [] }>()
const header = useTemplateRef<InstanceType<typeof ChatHeader>>('header')
const menuButton = computed(() => header.value?.menuButton ?? null)
const feed = useTemplateRef<HTMLElement>('feed')
const paper = useTemplateRef<HTMLElement>('paper')
defineExpose({ menuButton, feed, paper })
</script>

<template>
  <div class="story-desk" :class="{ 'drawer-open':menuOpen, 'plain-chat':chat, 'has-scroll-title':scrollTitle }">
    <ChatHeader ref="header" :title="title" :chat="chat" :model="model" :mobile="mobile" :show-menu="showMenu"
      :scroll-title="scrollTitle" @list="emit('list')" @model="emit('model')">
      <slot name="actions"/>
    </ChatHeader>
    <main ref="feed" class="feed" :aria-label="chat ? '对话消息' : '故事正文'" tabindex="0" v-bind="$attrs">
      <div ref="paper" class="feed-inner">
        <header v-if="scrollTitle && chat" class="story-scroll-title">
          <h1 :title="heading">{{ heading }}</h1>
        </header>
        <button v-if="earlier" type="button" class="earlier-leaf" @click="emit('earlier')">
          查看更早的消息
        </button>
        <slot/>
      </div>
    </main>
    <div class="action-strip">
      <div v-if="!chat" class="story-jump-dock"><slot name="latest"/></div>
      <slot name="composer"/>
    </div>
    <slot name="drawer"/>
    <slot name="side"/>
    <slot name="overlay"/>
  </div>
</template>

<style>
.book-stage .story-desk {
  display:grid;grid-template-areas:"heading" "story" "entry";grid-template-rows:auto minmax(0,1fr) auto;
  grid-template-columns:minmax(0,1fr);isolation:isolate;overflow:clip;
}
.story-desk .chat-top {grid-area:heading;z-index:20;position:relative}
.book-stage .story-desk.has-scroll-title > .chat-top {
  grid-row:1;grid-column:1;z-index:20;
}
.book-frame .story-desk.has-scroll-title > .feed {
  grid-row:1 / 3;grid-column:1;
}
.story-scroll-title {
  display:flex;align-items:center;justify-content:center;
  min-height:34px;padding:2px 48px 10px;margin:0;
  text-align:center;box-sizing:border-box;
}
.story-scroll-title h1 {
  margin:0;color:var(--chat-ink);
  font:560 15px/1.45 var(--sans);letter-spacing:.002em;text-wrap:balance;
}
.story-scroll-title.is-story h1 {
  font:600 18px/1.45 var(--chat-serif);letter-spacing:.045em;
}
@media(max-height:500px) and (max-width:959px) {
  .story-scroll-title.is-story h1 {font-size:16px}
}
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
.story-jump-dock {
  position:absolute;right:var(--chat-gutter);bottom:calc(100% + 10px);z-index:6;pointer-events:none
}
.story-jump-dock:empty {display:none}
.story-jump-dock .ed-jump {
  pointer-events:auto;width:40px;height:40px;border-radius:999px;
  background:var(--chat-paper);border:1px solid var(--ed-border);color:var(--chat-ink);
  box-shadow:0 2px 8px rgba(0,0,0,.06);display:grid;place-items:center;cursor:pointer;
  transition:transform .15s cubic-bezier(.4,0,.2,1),border-color .15s,background .15s
}
.story-jump-dock .ed-jump svg {width:18px;height:18px}
@media(hover:hover) {.story-jump-dock .ed-jump:hover {border-color:var(--chat-ink);background:var(--chat-hover);transform:translateY(2px)}}
.story-jump-dock .ed-jump:active {transform:translateY(3px)}
/* Keep a fixed shared column through all three planes. Vertical scroll
   feathering is handled uniformly via mask-image in skeleton.css. */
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
    background:var(--chat-paper)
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
  .app .edition .story-desk .earlier-leaf {min-height:44px; font:14px/1.5 var(--sans); color:var(--chat-leaf)}
  .book-frame .story-desk .action-strip {padding:6px 14px max(13px,var(--chat-safe))}
}
@media(max-height:480px) and (max-width:700px) {
  .book-frame .story-desk .action-strip {padding-block:2px max(3px,var(--chat-safe))}
}
/* 玩家动作属于原文，缩进而不放进另一张卡片。 */
.app .edition .story-desk:not(.plain-chat) .feed .message.user-message:not(.meta-message):not(.has-stack) {
  align-self:stretch; width:auto; max-width:none; margin:0 0 0 1.35em;
  padding:0; border:0; border-radius:0; background:none; box-shadow:none;
  color:color-mix(in srgb,var(--chat-quiet) 65%,var(--chat-ink)); text-align:start;
  line-break:strict; font:450 var(--reading-size,16px)/var(--reading-leading,1.8) var(--sans);
  letter-spacing:.006em
}
</style>
