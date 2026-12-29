<script setup lang="ts">
import { BookOpenText, ChevronDown, PanelLeft, Settings, X } from '../icons'
import Binding from './Binding.vue'
import SeedPlate from './SeedPlate.vue'
import type { BookPage } from '../../shell/useBookNavigation'

defineProps<{
  saveName?: string
  saveCaption?: string
  model?: string
  page: BookPage
  mobile: boolean
  welcome: boolean
  readable?: boolean
  picking?: boolean
}>()
const emit = defineEmits<{
  close: []; settings: []; saves: []; model: []
  select: [page: BookPage]; preload: [page: BookPage]
}>()
</script>

<template>
  <nav class="save-nav" aria-label="存档导航">
    <div class="nav-heading">
      <span><SeedPlate sprout/>种种</span>
      <button type="button" :aria-label="mobile?'关闭导航':'收起侧栏'" @click="emit('close')">
        <X v-if="mobile"/><PanelLeft v-else/>
      </button>
    </div>
    <div class="nav-scroll">
      <section class="save-card" aria-label="当前存档">
        <button type="button" class="save-switch" :title="saveName || '存档管理'"
          :aria-expanded="saveName ? picking : undefined" :aria-label="saveName ? '切换存档：'+saveName : '存档管理'" @click="emit('saves')">
          <Binding v-if="saveName" :title="saveName" :unwritten="welcome"/>
          <span class="save-name">
            <strong>{{saveName || '我的存档'}}</strong>
            <small v-if="!welcome && saveCaption">{{saveCaption}}</small>
          </span>
          <span class="save-change">{{!saveName ? '打开' : picking ? '收起' : '切换'}}<ChevronDown/></span>
        </button>
        <slot v-if="picking"/>
        <div v-else-if="!welcome && readable" class="save-views" role="group" aria-label="同一存档的浏览方式">
          <button type="button" aria-label="主对话" :aria-pressed="page==='story'" @click="emit('select','story')">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M8.3 19.4 3 21l1.6-5.3A9 9 0 1 1 8.3 19.4Z"/><path d="M8.5 10h7m-7 4h4"/>
            </svg>对话
          </button>
          <button type="button" :aria-pressed="page==='reader'"
            @pointerdown="emit('preload','reader')" @click="emit('select','reader')"><BookOpenText/>阅读</button>
        </div>
      </section>
      <slot v-if="!welcome && !picking"/>
    </div>
    <div class="nav-foot">
      <button type="button" @click="emit('settings')"><Settings/>设置</button>
      <button v-if="mobile && !welcome" type="button" class="nav-model" :aria-label="'选择模型：'+(model||'未连接')" @click="emit('model')">
        <span>{{model || '选择模型'}}</span><ChevronDown/>
      </button>
    </div>
  </nav>
</template>

<style scoped>
.save-nav {
  height:100%;box-sizing:border-box;display:flex;flex-direction:column;min-width:0;min-height:0;
  font:14px/1.5 var(--sans);color:var(--chat-ink);background:var(--chat-panel);
  padding:calc(var(--safe-top,env(safe-area-inset-top,0px)) + 14px) 16px max(14px,var(--chat-safe))
}
.save-nav button,.nav-heading span {
  display:flex;align-items:center;gap:9px;min-width:0;min-height:44px;box-sizing:border-box;
  padding:0 11px;margin:0;color:inherit;border:0;background:none;font:inherit;text-align:left;
  border-radius:13px;cursor:pointer;transition:background .17s,color .17s,box-shadow .17s
}
.nav-heading,.nav-foot {display:flex;align-items:center;justify-content:space-between;flex:none}
.nav-heading {margin-bottom:15px}
.nav-heading span {
  cursor:default;gap:8px;padding-left:9px;letter-spacing:.1em;font:500 22px/1.3 var(--chat-serif);
  -webkit-text-stroke:.45px
}
.save-nav svg {width:19px;height:19px;flex:none;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
.nav-heading .seed-mark {width:27px;height:27px;color:var(--chat-leaf)}
.nav-heading button {color:var(--chat-quiet);padding:0;justify-content:center;width:44px}
.nav-scroll {
  flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;
  padding:5px 5px 18px;margin-inline:-5px
}
.save-nav .save-card {
  display:grid;gap:8px;padding:9px;margin:0 0 18px;border-radius:20px;
  background:var(--chat-glass);box-shadow:0 0 0 1px var(--chat-rim),var(--chat-subtle);
}
.save-nav .save-switch {width:100%;padding:6px 5px;gap:10px}
.save-switch .binding {width:32px;border-radius:2px 4px 4px 2px}
.save-name {display:grid;gap:3px;flex:1;min-width:0}
.save-name small,.save-name strong,.nav-model span {white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.save-name strong {font:570 15px/1.45 var(--sans)}
.save-name small,.save-change {color:var(--chat-quiet);font:12px/1.45 var(--sans)}
.save-change {display:flex;gap:2px;align-items:center}
.save-change svg,.nav-model svg {width:14px;height:14px}
.save-switch[aria-expanded=true] .save-change svg {transform:rotate(180deg)}
.save-views {display:flex;gap:2px;padding:3px;background:var(--chat-hover);border-radius:13px}
.save-views button {flex:1;justify-content:center;gap:6px;border-radius:10px;color:var(--chat-quiet);font-size:13px;min-height:36px;padding:0}
.save-views svg {width:16px;height:16px}
.save-views button[aria-pressed=true] {color:var(--chat-leaf);background:var(--chat-lift);box-shadow:var(--chat-subtle);font-weight:560}
.nav-foot {border-top:1px solid var(--chat-frame);padding-top:10px}
.nav-foot button:first-child {flex:none}
.nav-foot .nav-model {font-size:13px;color:var(--chat-quiet);gap:5px;max-width:65%}
.save-nav button:active {background:var(--chat-pressed)}
@media(hover:hover){
  .save-nav button:not([aria-pressed=true]):hover {background:var(--chat-hover);color:var(--chat-leaf)}
}
@media(max-width:959px) {
  .save-nav {font-size:15px;padding-inline:18px}
  .save-nav .save-card {padding:11px;gap:10px}
  .save-switch .binding {width:36px}
  .save-name strong {font-size:17px}
  .save-change,.save-name small {font-size:13px}
  .save-views button {min-height:42px;font-size:15px}
  .save-views svg {width:18px;height:18px}
}
@media(max-height:500px) {
  .nav-heading {margin-bottom:4px}
  .save-nav {padding-block:5px}
  .nav-foot {padding-top:4px}
}
.save-nav :deep(.shelf-item) {
  width:100%;min-width:0;display:flex;align-items:center;text-align:left;box-sizing:border-box;
  color:inherit;background:none;font:inherit;border:0;padding:9px 11px;gap:11px;min-height:44px;
  cursor:pointer;border-radius:13px;transition:background .16s
}
.save-nav :deep(.shelf-item > span) {flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.save-nav :deep(.shelf-item > small) {font:13px/1.4 var(--sans);color:var(--chat-quiet);max-width:48%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.save-nav :deep(.shelf-item svg) {width:18px;height:18px;flex:none;color:var(--chat-leaf);stroke-width:1.7}
.save-nav :deep(.shelf-item[aria-current]) {background:var(--chat-select);color:var(--chat-leaf)}
.save-nav :deep(.shelf-item .shelf-next) {width:15px;height:15px;color:var(--chat-quiet);opacity:.7}
.save-nav :deep(.shelf-item:active) {background:var(--chat-pressed)}
@media(hover:hover) {
  .save-nav :deep(.shelf-item:hover) {background:var(--chat-hover);color:var(--chat-leaf)}
}
@media(max-width:959px) {
  .save-nav :deep(.shelf-item) {min-height:48px}
}
@media(max-height:700px) and (max-width:959px) {
  .save-nav {padding-block:calc(var(--safe-top,0px) + 6px) max(8px,var(--chat-safe))}
  .nav-heading {margin-bottom:6px}
  .save-nav .save-card {margin-bottom:10px;gap:5px;padding-block:7px}
  .nav-scroll {padding-bottom:8px}
  .nav-foot {padding-top:6px}
  .save-nav :deep(.shelf-item) {min-height:44px}
}
</style>
