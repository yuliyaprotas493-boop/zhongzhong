<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { ArrowDownToLine, Expand, Keyboard, Plus, Type, X } from '../icons'
import SeedPlate from './SeedPlate.vue'
import { createChoiceGuard } from '../choiceWriter'
import { canSubmit, type WritingPhase } from '../../shell/writingPhase'

const props = defineProps<{
  phase: WritingPhase
  opening: boolean
  creating: boolean
  chat?: boolean
  welcome?: boolean
  choice?: { label: string; editing: boolean; picked: boolean }
  continueAction: boolean
  hasHistory: boolean
  latest?: boolean
  limit: number
}>()
const text = defineModel<string>({required:true})
const emit = defineEmits<{
  submit: []; stop: []; pause: []; expand: []; history: []; clear: []; typography: []
  explore: []; jump: []
  key: [event: KeyboardEvent]; compositionStart: []; compositionEnd: []
}>()
const editor = useTemplateRef<HTMLTextAreaElement>('editor')
const tools = useTemplateRef<HTMLElement>('tools')
const menuOpen = ref(false)
const tallDraft = ref(false)
// 只有输入区已经占满三行，左侧才有空间再放一个独立的触点。
watch(editor, (el,_,clean) => {
  tallDraft.value = false
  if (!el || props.welcome || typeof ResizeObserver === 'undefined') return
  const observer = new ResizeObserver(() => { tallDraft.value = el.offsetHeight >= 90 })
  observer.observe(el, {box:'border-box'})
  clean(() => observer.disconnect())
}, {flush:'post', immediate:true})
const guard = createChoiceGuard()
const streaming = computed(() => props.phase === 'running' || props.phase === 'paused')
const allowed = computed(() => canSubmit(props.phase,text.value,props.choice?.picked ?? props.continueAction))
// Reuse the idle send position. A detached arrow in the middle of a
// transcript can cover the primary control of an inline component.
const returnToEnd = computed(() => props.chat && props.latest && !props.welcome && !text.value.trim() && props.phase==='idle')
const sendLabel = computed(() => props.choice
  ? (props.choice.editing ? '确认改定' : '确认发送') : props.continueAction ? '继续' : '发送')
const stopLabel = computed(() => props.phase === 'saving'
  ? '正在保存本轮，完成前请勿刷新' : props.phase === 'preparing' ? '取消准备发送' : '停止生成')
const prompt = computed(() => props.choice ? '补充消息' : props.welcome ? '想聊点什么？' :
  props.chat || props.creating ? '给种种发消息' : '说话，或写下行动')

function closeTools() { menuOpen.value = false }
watch(menuOpen,(open,_,clean) => {
  if (!open) return
  const scope = new AbortController()
  const options = {capture:true,signal:scope.signal}
  function dismiss(e: Event) {
    if (e.target instanceof Node && !tools.value?.contains(e.target)) closeTools()
  }
  document.addEventListener('pointerdown',dismiss,options)
  document.addEventListener('focusin',dismiss,options)
  clean(() => scope.abort())
})
watch(() => props.phase,closeTools)

// Modern engines size from the real text. The fallback only reads layout when
// an edit or a width change requires it, never on scroll or during a key repeat.
if (typeof CSS === 'undefined' || !CSS.supports('field-sizing','content')) {
  function fit() {
    const el = editor.value
    if (!el?.clientWidth) return
    el.style.height = 'auto'
    el.style.height = el.scrollHeight+'px'
  }
  watch(text,fit,{flush:'post'})
  watch(editor,(el,_,clean) => {
    if (!el) return
    fit()
    let width = el.clientWidth
    const observer = new ResizeObserver(() => {
      if (width === el.clientWidth) return
      width = el.clientWidth
      fit()
    })
    observer.observe(el)
    clean(() => observer.disconnect())
  },{flush:'post'})
}
onBeforeUnmount(() => { if (editor.value) emit('compositionEnd') })
defineExpose({ editor,closeTools })
</script>

<template>
  <form v-if="!opening || phase!=='idle'" :class="{'composer opening-controls':opening,'chat-compose':!opening,'chat-welcome':welcome,'chat-line':!welcome && !opening}"
    @submit.prevent="allowed && emit('submit')">
    <span v-if="opening" class="opening-caption" role="status">
      {{ phase==='saving' ? '正在保存' : phase==='paused' ? '已暂停' : '故事正在展开…' }}
    </span>
    <template v-else>
      <button v-if="welcome && !text.trim()" type="button" class="start-story" :disabled="phase!=='idle'" @click="emit('explore')"><SeedPlate sprout/>开始互动故事</button>
      <button v-if="tallDraft && phase==='idle' && !welcome && !menuOpen" type="button" class="draft-expand"
        aria-label="展开长草稿" @mousedown.prevent @click="emit('expand')"><Expand aria-hidden="true"/></button>
      <span v-if="!welcome" ref="tools" class="chat-more" @keydown.esc.stop="closeTools">
        <button type="button" class="chat-plus" :aria-label="menuOpen?'收起工具':'更多工具'" :aria-expanded="menuOpen"
          :disabled="phase!=='idle'" @mousedown.prevent @click="menuOpen=!menuOpen"><Plus/></button>
        <Transition name="dock-tools">
          <span v-if="menuOpen" class="chat-menu" @click="closeTools">
            <button v-if="chat && latest && text.trim()" type="button" @click="emit('jump')"><ArrowDownToLine/>回到底部</button>
            <button type="button" @click="emit('expand')"><Expand/>展开编辑</button>
            <button v-if="!choice && hasHistory" type="button" @click="emit('history')"><Keyboard/>历史输入</button>
            <button v-if="!choice && text.trim()" type="button" @click="emit('clear')"><X/>清空输入</button>
            <button v-if="!chat" type="button" @click="emit('typography')"><Type/>正文排版</button>
          </span>
        </Transition>
      </span>
      <span class="chat-field">
        <textarea id="story-action" ref="editor" v-model="text" rows="1" :maxlength="choice ? undefined : limit"
          :placeholder="prompt" :readonly="welcome && phase!=='idle'" autocapitalize="sentences" :aria-label="choice ? '补充：'+choice.label : '给种种发消息'"
          @compositionstart="emit('compositionStart')" @compositionend="emit('compositionEnd')" @keydown="emit('key',$event)"/>
      </span>
    </template>
    <button v-if="streaming" type="button" :class="opening ? 'pause-btn' : 'chat-pause'" :aria-label="phase==='paused'?'继续生成':'暂停生成'" @click="emit('pause')">
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path v-if="phase==='paused'" d="M7 5l12 7-12 7z"/><path v-else d="M8 5h3v14H8zM13 5h3v14h-3z"/>
      </svg>
    </button>
    <button v-if="streaming || phase==='preparing' || phase==='saving'" type="button" :class="[opening ? 'stop-btn' : 'chat-stop',{'is-saving':phase==='saving'}]" :disabled="phase==='saving'" :aria-busy="phase==='saving' || undefined"
      :aria-label="stopLabel" @click="emit('stop')">
      <span v-if="phase==='saving'" role="status">保存中</span>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true"><rect x="6.5" y="6.5" width="11" height="11" rx="2"/></svg>
    </button>
    <button v-else-if="returnToEnd" type="button" class="chat-send chat-jump"
      aria-label="回到底部" title="回到底部" @mousedown.prevent @click="emit('jump')">
      <ArrowDownToLine aria-hidden="true"/>
    </button>
    <button v-else-if="!opening" type="submit" class="chat-send" :class="{'chat-continue':!choice && continueAction}" :aria-label="sendLabel"
      :disabled="!allowed" :aria-busy="phase==='settling' || undefined" @mousedown.prevent v-bind="choice ? guard : {}">
      <span v-if="!choice && continueAction">继续</span>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20V4M5 11l7-7 7 7"/></svg>
    </button>
  </form>
</template>

<style>
/* Keep the opening/retry controls independent. Every editable conversation
   shares the dock and tool menu, including stories from earlier archives. */
.book-frame .chat-compose {
  display:flex;position:relative;align-items:flex-end;flex-wrap:wrap;gap:8px 4px;
  box-sizing:border-box;min-width:0;width:100%;margin:0;padding:9px 11px 10px 12px;
  border-radius:28px;background:var(--chat-lift);border:1px solid var(--chat-frame);
  box-shadow:var(--chat-shadow);color:var(--chat-ink);
  transition:border-color .2s var(--chat-ease),box-shadow .22s var(--chat-ease)
}
.book-frame .chat-compose.chat-welcome {padding:13px 13px 12px;gap:15px 4px;border-radius:30px}
.book-frame .chat-compose:focus-within {border-color:var(--chat-focus);box-shadow:var(--chat-float)}
.chat-compose button {
  box-sizing:border-box;background:none;border:0;display:inline-flex;align-items:center;justify-content:center;gap:8px;
  flex:none;cursor:pointer;color:var(--chat-ink);min-width:0;width:auto;min-height:0;height:42px;border-radius:22px;
  padding:0 13px;margin:0;font:500 14px/1.4 var(--sans);touch-action:manipulation;
  transition:color .18s,background-color .18s,transform .17s var(--chat-ease),box-shadow .17s var(--chat-ease);
}
.chat-compose button svg {width:20px;height:20px;flex:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.chat-compose .chat-more {position:static;display:block;flex:none;height:42px;padding:0;margin:0}
.chat-compose .chat-plus {width:42px;padding:0}
.chat-compose .chat-plus svg {width:23px;height:23px}
.chat-compose .chat-field {display:block;order:-1;flex:0 0 100%;min-width:0;margin:0;padding:0;min-height:42px}
.book-frame .chat-compose .chat-field #story-action {
  display:block;field-sizing:content;resize:none;min-width:0;min-height:42px;max-height:min(26dvh,192px);
  width:100%;height:auto;box-sizing:border-box;background:none;border:0;border-radius:0;box-shadow:none;outline:0;
  margin:0;padding:9px 9px;overflow:auto;overscroll-behavior:contain;transition:none;
  color:var(--chat-ink);caret-color:var(--chat-leaf);font:400 16px/24px var(--sans);letter-spacing:.006em
}
.book-frame .chat-compose .chat-field #story-action::placeholder {color:var(--chat-faint);opacity:1}
.chat-compose .chat-menu {
  position:absolute;box-sizing:border-box;display:grid;inset:auto auto calc(100% + 10px) 0;z-index:6;
  width:206px;max-width:min(260px,80vw);padding:7px;gap:2px;
  max-height:min(370px,50dvh);overflow:auto;overscroll-behavior:contain;
  background:var(--chat-glass);backdrop-filter:blur(22px) saturate(1.2);box-shadow:var(--chat-float);border-radius:21px;
  transform-origin:16px bottom;animation:chat-tools-in .18s var(--chat-ease)
}
@keyframes chat-tools-in {from {transform:translateY(4px) scale(.97);opacity:0}}
.chat-compose .chat-menu button {justify-content:flex-start;width:100%;min-height:44px;border-radius:14px;gap:12px;font-weight:450}
.chat-compose .chat-menu button svg {width:19px;height:19px;color:var(--chat-quiet)}
.chat-compose button[aria-expanded=true] {background:var(--chat-hover)}
.chat-compose.chat-welcome :is(.chat-send,.chat-pause,.chat-stop):not(.chat-pause + .chat-stop) {margin-inline-start:auto}
.chat-compose .chat-send,.chat-compose .chat-pause,.chat-compose .chat-stop {
  flex:none;width:42px;min-width:42px;height:42px;border-radius:50%;
  color:var(--chat-on-send);background:var(--chat-send);padding:0;
}
.chat-compose .chat-stop.is-saving {width:auto;padding:0 12px;border-radius:24px}
.chat-compose .chat-send svg {width:21px;height:21px;fill:none;stroke:currentColor;stroke-width:2.2}
.chat-compose :is(.chat-stop,.chat-pause) svg {fill:currentColor}
.book-frame .chat-compose.chat-line {
  padding:6px 7px;flex-wrap:nowrap;gap:4px;align-items:flex-end
}
.chat-compose.chat-line .chat-field {flex:1;order:0}
.book-frame .chat-compose.chat-line .chat-field #story-action {padding-inline:3px}
.book-frame .chat-compose.chat-line .chat-send.chat-continue {
  width:auto;min-width:62px;padding-inline:14px;border-radius:24px;white-space:nowrap
}
.chat-compose .chat-send.chat-jump {background:var(--chat-you);color:var(--chat-leaf)}
.chat-compose .chat-send.chat-jump svg {width:19px;height:19px;stroke-width:1.75}
.chat-compose .chat-send:disabled {background:var(--chat-you);color:var(--chat-faint);opacity:1}
.chat-compose .chat-pause {background:var(--chat-hover);color:var(--chat-quiet)}
.chat-compose button:disabled {cursor:default}
.chat-compose .chat-plus:disabled {color:var(--chat-quiet);opacity:.48}
@media(hover:hover) {
  .chat-compose .chat-plus:hover,.chat-compose .chat-menu button:hover {background:var(--chat-hover);color:var(--chat-ink)}
  .chat-compose .chat-send:enabled:hover {color:var(--chat-on-send);background:var(--chat-send);transform:translateY(-1px);box-shadow:var(--chat-subtle)}
}
.chat-compose button:enabled:active {transform:scale(.94);background:var(--chat-pressed);color:var(--chat-ink)}
.chat-compose .start-story {margin-inline-end:auto;background:var(--chat-select);color:var(--chat-leaf);font-weight:520}
.chat-compose .start-story .seed-mark {width:22px;height:22px}
@media(hover:hover){.chat-compose .start-story:hover {box-shadow:inset 0 0 0 1px var(--chat-focus)}}
@media(max-width:370px) {
  .chat-compose.chat-welcome .start-story {font-size:13px;gap:5px;padding-inline:8px}
}
@media(max-width:700px) {
  .book-frame .chat-compose.chat-welcome {padding:10px 10px 10px 11px;gap:11px 1px;border-radius:27px}
  .chat-compose.chat-welcome .start-story {margin-inline-end:auto}
}
@media(max-width:700px), (max-height:550px) {
  .book-frame .chat-compose:not(.chat-welcome) {
    --tools-space:55px;
    flex-wrap:nowrap;gap:4px;min-height:54px;padding:5px 4px 5px 13px;
    width:calc(100% - var(--tools-space));margin-left:var(--tools-space);border-radius:27px;box-shadow:var(--chat-shadow)
  }
  /* Keep the trigger still. The whole composer, not the plus, anchors the
     tool row so it never covers a multiline draft or the last story line. */
  .chat-compose.chat-line .chat-more {display:contents}
  .chat-compose.chat-line .chat-plus {
    position:absolute;bottom:3px;left:calc(-1px - var(--tools-space));
    width:46px;height:46px;border-radius:50%;box-shadow:var(--chat-subtle);
    background:var(--chat-lift);border:1px solid var(--chat-frame);
  }
  .book-frame .chat-compose.chat-line:has(.chat-menu) {
    --tools-height:66px;
    margin-top:calc(var(--tools-height) + 8px)
  }
  .chat-compose.chat-line .chat-menu {
    inset:auto -1px calc(100% + 9px) calc(-1px - var(--tools-space));
    width:auto;max-width:none;max-height:var(--tools-height);padding:5px;
    grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);background:var(--chat-lift);
    border:1px solid var(--chat-frame);box-shadow:var(--chat-subtle);
    animation:chat-rail-in .15s var(--chat-ease)
  }
  .chat-compose.chat-line .chat-menu button {
    height:54px;flex-direction:column;justify-content:center;gap:4px;padding:0;
    font:500 13px/18px var(--sans)
  }
  @keyframes chat-rail-in {from{transform:translateY(4px);opacity:0}}
  .chat-compose:not(.chat-welcome) .chat-plus[aria-expanded=true] {background:var(--chat-you)}
  .chat-compose:not(.chat-welcome) .chat-field {order:0;flex:1;min-width:0}
  .book-frame .chat-compose:not(.chat-welcome) .chat-field #story-action {
    padding-inline:3px;max-height:186px;scroll-padding-block:4px
  }
  .chat-compose.chat-line :is(.chat-send,.chat-pause,.chat-stop) {
    height:44px;min-width:44px;width:44px;margin-block:-1px
  }
  .chat-compose.chat-line .chat-pause + .chat-stop {margin-left:4px}
  .chat-compose.chat-line button:enabled:active {transform:none}
  .chat-compose.chat-line button:enabled:active svg {transform:scale(.92)}
  .chat-compose.chat-line button svg {transition:transform .15s var(--chat-ease)}
  .chat-compose .chat-stop.is-saving span {font-size:11px;white-space:nowrap}
}
@media(max-height:550px) {
  .book-frame .chat-compose.chat-welcome {padding-block:5px;gap:0}
  .chat-compose .chat-menu {max-height:min(55dvh,calc(100dvh - 140px))}
  .book-frame .chat-compose.chat-line .chat-field #story-action {max-height:114px}
}
@media(max-width:700px), (max-height:550px) {
  /* Only native sizing can use a border here: the JS fallback reads scrollHeight,
     which includes padding but not borders. Reserve an integral number of lines. */
  @supports (field-sizing:content) and (height:round(down,50px,24px)) {
    .book-frame .chat-compose.chat-line .chat-field #story-action {
      padding-block:0;border-block:9px solid transparent;
      max-height:calc(18px + round(down,min(168px,(100dvh - var(--vp-keyboard-height,0px)) * .26),24px))
    }
  }
}
@media(prefers-reduced-motion:reduce) {
  .chat-compose button,.book-frame .chat-compose {transition:none}
  .chat-compose .chat-menu,.chat-compose.chat-line .chat-menu {animation:none}
  .chat-compose.chat-line button:enabled:active svg {transform:none}
  .chat-compose.chat-line button svg {transition:none}
}
.chat-compose .draft-expand {display:none}
@media(max-width:700px) {
  .book-frame .chat-compose.chat-welcome,.book-frame .chat-compose.chat-line {
    background:var(--chat-lift); border-color:var(--chat-frame); box-shadow:none;
    transition:border-color .2s var(--chat-ease)
  }
  .book-frame .chat-compose.chat-welcome {padding:12px; gap:12px 6px; border-radius:26px}
  .book-frame .chat-compose.chat-welcome .chat-field #story-action {font-size:17px; min-height:44px}
  .chat-compose.chat-welcome button {height:46px; min-width:46px}
  .chat-compose.chat-welcome .start-story {padding-inline:16px; font-size:15px}
  .book-frame .chat-compose.chat-line:focus-within,.book-frame .chat-compose.chat-welcome:focus-within {
    border-color:var(--chat-focus); box-shadow:none
  }
  .book-frame .chat-compose.chat-line .chat-field #story-action {
    scrollbar-width:none; padding-inline:2px; font:400 16px/24px var(--sans);
    scroll-padding-block:3px; min-height:44px
  }
  .chat-compose #story-action::-webkit-scrollbar {display:none}
  .book-frame .chat-compose.chat-line {padding:4px 5px 4px 13px}
  .book-frame .chat-compose.chat-line :is(.chat-send,.chat-pause,.chat-stop) {margin-block:0}
  .chat-compose.chat-line .chat-plus,.chat-compose.chat-line .draft-expand {
    border:none; background:var(--chat-you); color:var(--chat-leaf); box-shadow:none
  }
  .chat-compose.chat-line .draft-expand {
    position:absolute; bottom:54px; left:calc(0px - var(--tools-space)); display:grid;
    place-items:center; padding:0; height:44px; width:44px; border-radius:50%
  }
  .chat-compose.chat-line .draft-expand svg {width:18px; height:18px}
  .chat-compose.chat-line:has(.draft-expand) {border-radius:20px}
  .chat-compose.chat-line .chat-plus[aria-expanded=true] {background:var(--chat-send);color:var(--chat-on-send)}
  .chat-compose.chat-line .chat-plus[aria-expanded=true] svg {transform:rotate(45deg)}
  .chat-compose.chat-line .chat-menu {box-shadow:none; background:var(--chat-panel); border-color:transparent}
  .chat-compose.chat-line .chat-menu button svg {color:var(--chat-leaf)}
  .chat-compose.chat-line .chat-menu button:active {background:var(--chat-pressed)}
  .chat-compose.chat-line .chat-field #story-action::placeholder {font-size:15px}
}
@media(max-width:365px) {
  .chat-compose.chat-line .chat-field #story-action::placeholder {font-size:14px}
}
@media(prefers-reduced-motion:reduce) {
  .book-frame .chat-compose.chat-welcome,.book-frame .chat-compose.chat-line {transition:none}
}
</style>
