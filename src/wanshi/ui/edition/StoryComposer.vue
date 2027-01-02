<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { ArrowDownToLine, Expand, Keyboard, Plus, X } from '../icons'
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
const focused = ref(false)
const tallDraft = ref(false)
function onFocusOut(e: FocusEvent) {
  const form = e.currentTarget as HTMLElement | null
  if (e.relatedTarget instanceof Node && form?.contains(e.relatedTarget)) return
  focused.value = false
}
const isCompact = computed(() =>
  !props.welcome &&
  !props.opening &&
  !focused.value &&
  !menuOpen.value &&
  !text.value.trim() &&
  !props.choice &&
  props.phase === 'idle'
)
function expandFromPill(e: MouseEvent) {
  if (!isCompact.value) return
  if (e.target instanceof Element && e.target.closest('button')) return
  editor.value?.focus({ preventScroll: true })
}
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
const hasTools = computed(() => (!props.choice && (props.hasHistory || !!text.value.trim())) || !!(props.chat && props.latest && text.value.trim()))
watch(hasTools, v => { if (!v) menuOpen.value = false })
// Reuse the idle send position. A detached arrow in the middle of a
// transcript can cover the primary control of an inline component.
const returnToEnd = computed(() => props.chat && props.latest && !props.welcome && !text.value.trim() && props.phase==='idle')
const sendLabel = computed(() => props.choice
  ? (props.choice.editing ? '确认改定' : '确认发送') : props.continueAction ? '继续' : '发送')
const stopLabel = computed(() => props.phase === 'saving'
  ? '正在保存本轮，完成前请勿刷新' : props.phase === 'preparing' ? '取消准备发送' : '停止生成')
const prompt = computed(() => props.choice ? '补充消息' : props.welcome ? '想聊点什么？' :
  props.chat || props.creating ? (isCompact.value ? '输入消息…' : '') : '说话，或写下行动')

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
  <form v-if="!opening || phase!=='idle'" :class="{'composer opening-controls':opening,'chat-compose':!opening,'chat-welcome':welcome,'chat-line':!welcome && !opening,'is-compact':isCompact}"
    @focusin="focused=true" @focusout="onFocusOut" @click="expandFromPill"
    @submit.prevent="allowed && emit('submit')">
    <span v-if="opening" class="opening-caption" role="status">
      {{ phase==='saving' ? '正在保存' : phase==='paused' ? '已暂停' : '故事正在展开…' }}
    </span>
    <template v-else>
      <button v-if="welcome && !text.trim()" type="button" class="start-story" :disabled="phase!=='idle'" @click="emit('explore')"><SeedPlate sprout/>开始互动故事</button>
      <button v-if="tallDraft && phase==='idle' && !welcome && !menuOpen" type="button" class="draft-expand"
        aria-label="展开长草稿" @mousedown.prevent @click="emit('expand')"><Expand aria-hidden="true"/></button>
      <span v-if="!welcome && hasTools" ref="tools" class="chat-more" @keydown.esc.stop="closeTools">
        <button type="button" class="chat-plus" :aria-label="menuOpen?'收起工具':'更多工具'" :aria-expanded="menuOpen"
          :disabled="phase!=='idle'" @mousedown.prevent @click="menuOpen=!menuOpen"><Plus/></button>
        <Transition name="dock-tools">
          <span v-if="menuOpen" class="chat-menu" @click="closeTools">
            <button v-if="chat && latest && text.trim()" type="button" @click="emit('jump')"><ArrowDownToLine/>回到底部</button>
            <button v-if="!choice && hasHistory" type="button" @click="emit('history')"><Keyboard/>历史输入</button>
            <button v-if="!choice && text.trim()" type="button" @click="emit('clear')"><X/>清空输入</button>
          </span>
        </Transition>
      </span>
      <span class="chat-field">
        <textarea id="story-action" ref="editor" v-model="text" rows="1" :maxlength="choice ? undefined : limit"
          :placeholder="prompt" :readonly="welcome && phase!=='idle'" autocapitalize="sentences" :aria-label="choice ? '补充：'+choice.label : '输入内容'"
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
  display:flex;position:relative;align-items:center;flex-wrap:wrap;gap:4px 6px;
  box-sizing:border-box;min-width:0;width:100%;margin:0;padding:8px 10px;
  border-radius:16px;background:var(--chat-lift, var(--zz-canvas));border:1px solid var(--chat-frame);
  box-shadow:0 0 0 5px rgba(0,0,0,.034),0 0 0 6px rgba(0,0,0,.048),var(--zz-elev-tray);
  color:var(--zz-ink, var(--chat-ink));
  transition:border-color 150ms var(--zz-ease),box-shadow 180ms var(--zz-ease),transform 180ms cubic-bezier(.22,1,.36,1)
}
:root[data-theme=night] .book-frame .chat-compose {
  box-shadow: var(--zz-elev-tray);
}
.book-frame .chat-compose.chat-welcome {padding:10px 12px;gap:8px 6px;border-radius:16px}
.book-frame .chat-compose:focus-within {
  transform:translateY(-1px);
  border-color:rgba(0,0,0,.22);
  box-shadow:0 0 0 5px rgba(0,0,0,.04),0 6px 20px rgba(28,27,25,.08),var(--zz-elev-tray-focus);
}
:root[data-theme=night] .book-frame .chat-compose:focus-within {
  border-color:rgba(255,255,255,.16);
  box-shadow:0 0 0 3px rgba(232,155,114,.18),var(--zz-elev-tray-focus);
}
.chat-compose button {
  box-sizing:border-box;background:none;border:0;display:inline-flex;align-items:center;justify-content:center;gap:8px;
  flex:none;cursor:pointer;color:var(--chat-ink);min-width:0;width:auto;min-height:0;height:42px;border-radius:22px;
  padding:0 13px;margin:0;font:500 14px/1.4 var(--sans);touch-action:manipulation;
  transition:color .18s,background-color .18s,transform .17s var(--chat-ease),box-shadow .17s var(--chat-ease);
}
.chat-compose button svg {width:20px;height:20px;flex:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.chat-compose .chat-more {position:static;display:block;flex:none;height:32px;padding:0;margin:0}
.chat-compose .chat-plus {
  width:32px;height:32px;border-radius:999px;padding:0;
  background:var(--chat-lift, var(--zz-canvas));border:1px solid var(--chat-frame, var(--zz-line));
  box-shadow:var(--zz-elev-card);color:var(--chat-quiet)
}
.chat-compose .chat-plus svg {width:18px;height:18px;transition:transform var(--zz-dur-fast, .15s) var(--zz-ease, var(--chat-ease))}
.chat-compose .chat-plus[aria-expanded=true] svg {transform:rotate(45deg)}
.chat-compose .chat-field {display:block;order:-1;flex:0 0 100%;min-width:0;margin:0;padding:0;min-height:36px}
.book-frame .chat-compose .chat-field #story-action {
  display:block;field-sizing:content;resize:none;min-width:0;min-height:36px;max-height:min(26dvh,192px);
  width:100%;height:auto;box-sizing:border-box;background:none;border:0;border-radius:0;box-shadow:none;outline:0;
  margin:0;padding:6px 6px 4px;overflow:auto;overscroll-behavior:contain;transition:none;
  color:var(--chat-ink);caret-color:var(--chat-leaf);font:400 15px/23px var(--sans);letter-spacing:.004em
}
.book-frame .chat-compose .chat-field #story-action::placeholder {color:var(--chat-faint);opacity:1}
.chat-compose .chat-menu {
  position:absolute;box-sizing:border-box;display:grid;inset:auto auto calc(100% + 10px) 0;z-index:6;
  width:206px;max-width:min(260px,80vw);padding:7px;gap:2px;
  max-height:min(370px,50dvh);overflow:auto;overscroll-behavior:contain;
  background:var(--zz-canvas, var(--chat-lift));border:1px solid var(--zz-line, var(--chat-frame));
  backdrop-filter:none;-webkit-backdrop-filter:none;box-shadow:var(--zz-shadow-float, var(--chat-subtle));border-radius:var(--zz-r-md, 16px);
  transform-origin:16px bottom;animation:chat-tools-in .18s var(--zz-ease, var(--chat-ease))
}
@keyframes chat-tools-in {from {transform:translateY(4px) scale(.97);opacity:0}}
.chat-compose .chat-menu button {
  justify-content:flex-start;width:100%;min-height:44px;border-radius:10px;gap:12px;font-weight:450;
  animation:chat-tool-item 180ms cubic-bezier(.22,1,.36,1) backwards
}
.chat-compose .chat-menu button:nth-child(2) {animation-delay:25ms}
.chat-compose .chat-menu button:nth-child(3) {animation-delay:50ms}
.chat-compose .chat-menu button:nth-child(4) {animation-delay:75ms}
.chat-compose .chat-menu button:nth-child(5) {animation-delay:100ms}
@keyframes chat-tool-item {from {opacity:0;transform:translateY(5px)}}
.chat-compose .chat-menu button svg {width:19px;height:19px;color:var(--chat-quiet)}
.chat-compose button[aria-expanded=true] {background:var(--chat-hover)}
.chat-compose.chat-welcome :is(.chat-send,.chat-pause,.chat-stop):not(.chat-pause + .chat-stop) {margin-inline-start:auto}
.chat-compose .chat-send,.chat-compose .chat-pause,.chat-compose .chat-stop {
  flex:none;width:32px;min-width:32px;height:32px;border-radius:999px;
  color:var(--chat-on-send);background:var(--chat-send);padding:0;
  box-shadow:var(--zz-elev-keycap);margin-inline-start:auto;
}
.chat-compose .chat-stop.is-saving {width:auto;padding:0 12px;border-radius:24px}
.chat-compose .chat-send svg {width:17px;height:17px;fill:none;stroke:currentColor;stroke-width:2.2;transition:transform 180ms cubic-bezier(.22,1,.36,1)}
.chat-compose :is(.chat-stop,.chat-pause) svg {fill:currentColor}
.book-frame .chat-compose.chat-line {
  padding:8px 10px;flex-wrap:wrap;gap:4px 6px;align-items:center
}
.chat-compose.chat-line .chat-field {flex:0 0 100%;order:-1}
.book-frame .chat-compose.chat-line .chat-field #story-action {padding:6px 6px 4px}
.book-frame .chat-compose.chat-line .chat-send.chat-continue {
  width:auto;min-width:62px;padding-inline:14px;border-radius:24px;white-space:nowrap
}
.chat-compose .chat-send.chat-jump {background:var(--chat-you);color:var(--chat-leaf)}
.chat-compose .chat-send.chat-jump svg {width:19px;height:19px;stroke-width:1.75}
.chat-compose .chat-send:disabled {background:transparent;border:1px solid var(--chat-frame);box-shadow:var(--zz-elev-recessed);color:var(--chat-faint);opacity:1}
.chat-compose .chat-pause {background:var(--chat-hover);color:var(--chat-quiet);box-shadow:none}
.chat-compose button:disabled {cursor:default}
.chat-compose .chat-plus:disabled {color:var(--chat-quiet);opacity:.48}
@media(hover:hover) {
  .chat-compose .chat-plus:hover,.chat-compose .chat-menu button:hover {background:var(--chat-hover);color:var(--chat-ink)}
  .chat-compose .chat-send:enabled:hover {color:var(--chat-on-send);background:var(--chat-send);transform:translateY(-1px);box-shadow:var(--zz-elev-keycap)}
  .chat-compose .chat-send:enabled:hover svg {transform:translateY(-2px)}
}
.chat-compose button:enabled:active {background:var(--chat-pressed);color:var(--chat-ink)}
.chat-compose .chat-send:enabled:active {transform:translateY(1px);box-shadow:var(--zz-elev-keycap-pressed);background:var(--chat-send);color:var(--chat-on-send)}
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
    flex-wrap:wrap;gap:4px 6px;min-height:auto;padding:8px 10px;
    width:100%;margin-left:0;border-radius:16px;
  }
  .chat-compose.chat-line .chat-more {position:static;display:block;flex:none;height:32px}
  .chat-compose.chat-line .chat-plus {
    position:static;width:32px;height:32px;border-radius:999px;
    background:var(--chat-lift, var(--zz-canvas));border:1px solid var(--chat-frame, var(--zz-line));
    box-shadow:var(--zz-elev-card);
  }
  .book-frame .chat-compose.chat-line:has(.chat-menu) {
    --tools-height:66px;
    margin-top:calc(var(--tools-height) + 8px)
  }
  .chat-compose.chat-line .chat-menu {
    inset:auto 0 calc(100% + 8px) 0;
    width:auto;max-width:none;max-height:var(--tools-height);padding:5px;
    grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);background:var(--zz-canvas, var(--chat-lift));
    border:1px solid var(--zz-line, var(--chat-frame));box-shadow:var(--zz-shadow-float, var(--chat-subtle));
    border-radius:12px;
    animation:chat-rail-in .15s var(--chat-ease)
  }
  .chat-compose.chat-line .chat-menu button {
    height:54px;flex-direction:column;justify-content:center;gap:4px;padding:0;
    font:500 13px/18px var(--sans)
  }
  @keyframes chat-rail-in {from{transform:translateY(4px);opacity:0}}
  .chat-compose:not(.chat-welcome) .chat-plus[aria-expanded=true] {background:var(--chat-you)}
  .chat-compose:not(.chat-welcome) .chat-field {order:-1;flex:0 0 100%;min-width:0}
  .book-frame .chat-compose:not(.chat-welcome) .chat-field #story-action {
    padding:6px 6px 4px;max-height:186px;scroll-padding-block:4px
  }
  .chat-compose.chat-line :is(.chat-send,.chat-pause,.chat-stop) {
    height:34px;min-width:34px;width:34px;margin-block:0;border-radius:999px;margin-inline-start:auto
  }
  .chat-compose.chat-line .chat-pause + .chat-stop {margin-left:6px}
  .chat-compose.chat-line button:enabled:active {transform:none}
  .chat-compose.chat-line button:enabled:active svg {transform:none}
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
    background:var(--chat-lift, var(--zz-canvas)); border-color:var(--chat-frame);
    box-shadow:0 0 0 5px rgba(0,0,0,.034),0 0 0 6px rgba(0,0,0,.048),var(--zz-elev-tray);
    transition:border-color .2s var(--chat-ease),box-shadow .18s var(--zz-ease)
  }
  .book-frame .chat-compose.chat-welcome {padding:10px 12px; gap:8px 6px; border-radius:16px}
  .book-frame .chat-compose.chat-welcome .chat-field #story-action {font-size:16px; min-height:40px}
  .chat-compose.chat-welcome button {height:42px; min-width:42px}
  .chat-compose.chat-welcome .start-story {padding-inline:14px; font-size:14.5px}
  .book-frame .chat-compose.chat-line:focus-within,.book-frame .chat-compose.chat-welcome:focus-within {
    border-color:rgba(0,0,0,.18);
    box-shadow:0 0 0 5px rgba(0,0,0,.048),0 0 0 6px rgba(0,0,0,.075),var(--zz-elev-tray-focus)
  }
  .book-frame .chat-compose.chat-line .chat-field #story-action {
    scrollbar-width:none; padding-inline:4px; font:400 16px/24px var(--sans);
    scroll-padding-block:3px; min-height:40px
  }
  .chat-compose #story-action::-webkit-scrollbar {display:none}
  .book-frame .chat-compose.chat-line {padding:8px 10px;border-radius:16px}
  .book-frame .chat-compose.chat-line :is(.chat-send,.chat-pause,.chat-stop) {margin-block:0}
  .chat-compose.chat-line .chat-plus {
    width:32px;height:32px;border-radius:999px;
    background:var(--chat-lift, var(--zz-canvas));border:1px solid var(--chat-frame, var(--zz-line));
    box-shadow:var(--zz-elev-card);color:var(--chat-quiet)
  }
  .chat-compose.chat-line .draft-expand {
    position:absolute; bottom:calc(100% + 8px); right:0; display:grid;
    place-items:center; padding:0; height:34px; width:34px; border-radius:999px;
    background:var(--zz-canvas, var(--chat-lift)); border:1px solid var(--zz-line, var(--chat-frame));
    box-shadow:var(--zz-elev-card); color:var(--chat-quiet)
  }
  .chat-compose.chat-line .draft-expand svg {width:17px; height:17px}
  .chat-compose.chat-line:has(.draft-expand) {border-radius:16px}
  .chat-compose.chat-line .chat-plus[aria-expanded=true] {background:var(--chat-send);color:var(--chat-on-send);border-color:transparent}
  .chat-compose.chat-line .chat-plus[aria-expanded=true] svg {transform:rotate(45deg)}
  .chat-compose.chat-line .chat-menu {
    background:var(--zz-canvas, var(--chat-lift)); border:1px solid var(--zz-line, var(--chat-frame));
    box-shadow:var(--zz-shadow-float, var(--chat-subtle)); border-radius:12px
  }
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

/* 前沿自适应折叠输入栏：阅读时收拢为轻盈单行胶囊，聚焦/输入时展开为完整双排托盘 */
.book-frame .chat-compose.chat-line {
  max-width:100%; margin-inline:auto;
  transition:max-width 240ms cubic-bezier(.22,1,.36,1), border-radius 220ms var(--zz-ease), padding 200ms var(--zz-ease), border-color 150ms var(--zz-ease), box-shadow 220ms var(--zz-ease), opacity 180ms var(--zz-ease);
}
.book-frame .chat-compose.chat-line.is-compact {
  max-width:min(100%, 340px); padding:5px 6px 5px 18px;
  flex-wrap:nowrap; gap:6px; border-radius:999px;
  box-shadow:0 1px 4px rgba(0,0,0,.06), 0 4px 14px -4px rgba(0,0,0,.07);
}
:root[data-theme=night] .book-frame .chat-compose.chat-line.is-compact {
  border-color:rgba(255,255,255,.10);
  box-shadow:0 2px 12px rgba(0,0,0,.46);
}
@media(hover:hover) {
  .book-frame .chat-compose.chat-line.is-compact:hover {
    border-color:var(--zz-line-strong); box-shadow:var(--zz-elev-card-hover); cursor:text;
  }
}
.book-frame .chat-compose.chat-line.is-compact .chat-more { display:none }
.book-frame .chat-compose.chat-line.is-compact .chat-field { order:0; flex:1 1 auto; min-height:32px }
.book-frame .chat-compose.chat-line.is-compact .chat-field #story-action {
  min-height:32px; max-height:32px; padding:5px 0; border-block:0;
  font-size:14px; line-height:22px; overflow:hidden; white-space:nowrap; cursor:text;
}
.book-frame .chat-compose.chat-line.is-compact .chat-send {
  width:30px; min-width:30px; height:30px; margin-inline-start:0;
}
.book-frame .chat-compose.chat-line.is-compact .chat-send.chat-continue {
  height:30px; min-width:54px; padding-inline:12px; font-size:13px;
}
.book-frame .story-desk .action-strip:has(.chat-compose.is-compact) {
  padding-top:2px; padding-bottom:max(12px, var(--chat-safe));
}
@media(max-width:700px) {
  .book-frame .chat-compose.chat-line.is-compact {
    max-width:min(100%, 272px); padding:5px 6px 5px 16px;
  }
}
@media(prefers-reduced-motion:reduce) {
  .book-frame .chat-compose.chat-line { transition:none }
}
</style>
