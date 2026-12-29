<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Component } from 'vue'
import type { GameState } from '../types'
import { findScenes, matchedExcerpt, type SceneSource } from '../core/sceneSearch'
import { matchesPublicEntry } from '../core/entryPresentation'
import { passageMatcher } from '../core/storyIndex'
import { activateModal } from '../ui/modalLifecycle'
import {
  Archive, ArrowRight, Bookmark, BookMarked, BookOpenText, Globe,
  Layers, PanelLeft, Search, Settings, Sparkles, X,
} from '../ui/icons'

const props = defineProps<{ state:GameState; enabled:boolean }>()
const emit = defineEmits<{
  navigate:[tab:'story'|'reader'|'more']
  world:[view:'now'|'notes'|'catalog']
  catalog:[name:string]
  locate:[source:SceneSource]
  quote:[index:number, text:string]
  'open-settings':[]
  'open-saves':[]
  'toggle-sidebar':[]
}>()
const visible = ref(false)
const query = ref('')
const term = computed(()=>query.value.trim())
const active = ref(0)
const pageSize = 12
const limit = ref(pageSize)
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
let release:ReturnType<typeof activateModal>|undefined

function close() {
  visible.value=false
  release?.()
  release=undefined
  query.value=''
  active.value=0
}
async function openPalette() {
  if (!props.enabled || visible.value || document.querySelector('dialog[open],.zz-widget.is-expanded')) return
  visible.value=true
  await nextTick()
  if (!dialog.value || !visible.value) return
  release=activateModal(dialog.value)
  input.value?.focus({preventScroll:true})
}
watch(()=>props.enabled,enabled=>{ if (!enabled && visible.value) close() })
watch(term,()=>{
  active.value=0
  limit.value=pageSize
  if (list.value) list.value.scrollTop=0
},{flush:'sync'})

type Entry = {
  title:string
  icon?:Component
  hint?:string
  run:()=>void
  source?:SceneSource
  fragment?:ReturnType<typeof matchedExcerpt>
}
const destinations:Entry[]=[
  {title:'主对话',icon:Sparkles,run:()=>emit('navigate','story')},
  {title:'我的角色',hint:'身份与近况',icon:Globe,run:()=>emit('world','now')},
  {title:'记忆与收藏',hint:'原文、线索和收藏',icon:Bookmark,run:()=>emit('world','notes')},
  {title:'故事图鉴',hint:'人物和见闻',icon:BookMarked,run:()=>emit('world','catalog')},
  {title:'阅读',hint:'按章节读正文',icon:BookOpenText,run:()=>emit('navigate','reader')},
  {title:'存档详情',hint:'导出、管理当前故事',icon:Layers,run:()=>emit('navigate','more')},
  {title:'存档',hint:'切换、导入或导出',icon:Archive,run:()=>emit('open-saves')},
  {title:'设置',hint:'模型接口、外观与排版',icon:Settings,run:()=>emit('open-settings')},
]
const chatDestinations:Entry[]=[
  {title:'主对话',icon:Sparkles,run:()=>emit('navigate','story')},
  {title:'收藏',hint:'回到原消息',icon:Bookmark,run:()=>emit('world','catalog')},
  {title:'阅读',hint:'连起来读对话',icon:BookOpenText,run:()=>emit('navigate','reader')},
  {title:'设置',icon:Settings,run:()=>emit('open-settings')},
  {title:'存档',icon:Archive,run:()=>emit('open-saves')},
]
const utilities:Entry[]=[
  {title:'切换侧栏',hint:'收起或展开',icon:PanelLeft,run:()=>emit('toggle-sidebar')},
]
const results=computed(()=>{
  const q=term.value
  const pages = props.state.chat ? chatDestinations : destinations
  if (!visible.value || !q) return {items:pages,more:false}
  const match=passageMatcher(q)
  // A precise name or command should not be buried behind dozens of
  // mentions. Keep the excerpt stream newest-first below direct matches.
  const items:Entry[]=[]
  const others:Entry[]=[]
  const key=q.toLowerCase()
  const order=(entry:Entry) => {
    if (entry.title.toLowerCase()===key) items.push(entry)
    else if (others.length<=limit.value) others.push(entry)
  }
  for (const d of [...pages,...utilities]) {
    if (match(d.title) || match(d.hint||'')) order(d)
  }
  const entries=props.state.chat ? {} : props.state.tujian?.entries || {}
  for (const entry of Object.values(entries)) {
    if (matchesPublicEntry(entry,props.state,match)) {
      order({title:entry.name,hint:'图鉴 · '+entry.kind,icon:BookMarked,run:()=>emit('catalog',entry.name)})
    }
  }
  for (const p of props.state.chat ? [] : props.state.dash?.people || []) {
    if (entries[p.name] || ![p.name,p.role,p.note].some(s=>s && match(s))) continue
    order({title:p.name,hint:p.role||'人物',icon:Globe,run:()=>emit('world','now')})
  }
  for (const source of findScenes(props.state,q,limit.value+1)) {
    if (items.length>=limit.value) return {items,more:true}
    items.push({
      title:props.state.chat ? source.label : source.titleOnly ? source.label+' · 夹页' : [source.label,source.widget].filter(Boolean).join(' · '),
      source,fragment:matchedExcerpt(source.text,q),run:()=>emit('locate',source),
    })
  }
  for (const item of others) {
    if (items.length>=limit.value) return {items,more:true}
    items.push(item)
  }
  return {items,more:false}
})
function invoke(item:Entry) {
  close()
  item.run()
}
function quote(item:Entry) {
  if (!item.source || item.source.titleOnly || !item.fragment) return
  close()
  emit('quote',item.source.index,item.fragment.quote)
}
function clear() {
  query.value=''
  input.value?.focus({preventScroll:true})
}
function handleKey(e:KeyboardEvent) {
  if (e.defaultPrevented || e.isComposing || e.keyCode===229) return
  if (props.enabled && (e.ctrlKey||e.metaKey)) {
    if (e.key.toLowerCase()==='k') {
      e.preventDefault()
      if (visible.value) close()
      else void openPalette()
      return
    }
    if (!visible.value && e.key==='\\') {
      e.preventDefault()
      emit('toggle-sidebar')
      return
    }
  }
  if (!visible.value) return
  if (e.key==='Escape') { e.preventDefault(); close(); return }
  if (e.target!==input.value) return
  const items=results.value.items
  if (!items.length) return
  if (e.key==='Enter') {
    e.preventDefault()
    invoke(items[active.value] || items[0])
  } else if (e.key==='ArrowDown'||e.key==='ArrowUp') {
    e.preventDefault()
    active.value=(active.value+(e.key==='ArrowDown'?1:-1)+items.length)%items.length
    list.value?.children[active.value]?.scrollIntoView({block:'nearest'})
  }
}
onMounted(()=>window.addEventListener('keydown',handleKey))
onBeforeUnmount(()=>{
  window.removeEventListener('keydown',handleKey)
  release?.()
})
defineExpose({openPalette,close})
</script>

<template>
  <Teleport to="body">
    <dialog v-if="visible" class="zz-find" ref="dialog" :aria-label="state.chat ? '查找消息' : '检索这本故事'" @cancel.prevent="close" @click.self="close">
      <section>
        <header>
          <Search aria-hidden="true"/>
          <input v-model="query" ref="input" type="text" inputmode="search" enterkeyhint="search" autocomplete="off"
            :aria-label="state.chat ? '搜索消息' : '搜索故事'" aria-controls="zz-find-results" :placeholder="state.chat ? '搜索这段对话' : '搜人名、时刻、夹页或功能'" />
          <button v-if="query" type="button" class="clear" aria-label="清空搜索" @click="clear"><X/></button>
          <button type="button" aria-label="关闭搜索" @click="close">取消</button>
        </header>
        <div class="caption">
          <span role="status">{{ !term ? '前往' : results.items.length ? (results.more ? '前 '+results.items.length+' 处' : results.items.length+' 处结果') : '没有匹配结果' }}</span>
          <small v-if="term && results.items.some(item=>item.source)">{{state.chat ? '点一下查看原消息' : '点原文，回到那一幕'}}</small>
        </div>
        <div ref="list" id="zz-find-results" class="results">
          <div v-for="(item,i) in results.items" :key="i" :class="{chosen:active===i,passage:item.source}"
            @pointermove="$event.pointerType==='mouse' && (active=i)" @focusin="active=i">
            <button type="button" class="jump" @click="invoke(item)">
              <template v-if="item.fragment">
                <small>{{item.title}}</small>
                <span>{{item.fragment.before}}<mark>{{item.fragment.hit}}</mark>{{item.fragment.after}}</span>
              </template>
              <template v-else>
                <component :is="item.icon" aria-hidden="true" />
                <strong>{{item.title}}</strong>
                <small>{{item.hint}}</small>
                <ArrowRight aria-hidden="true" />
              </template>
            </button>
            <button v-if="item.source && !item.source.titleOnly" type="button" class="cite" :aria-label="'引用'+item.title" @click="quote(item)">引用 ↗</button>
          </div>
          <button v-if="results.more" type="button" class="more" @click="limit+=pageSize">再往前找</button>
          <p v-if="term && !results.items.length">换个名字，或试试原文里的一句话。</p>
        </div>
      </section>
    </dialog>
  </Teleport>
</template>

<style scoped>
.zz-find {
  --paper:var(--canvas,#fffefb);--dim:color-mix(in srgb,var(--ink) 63%,var(--paper));
  --rule:color-mix(in srgb,var(--ink) 12%,transparent);
  position:fixed;inset:0;margin:0;width:100%;height:100%;max-width:none;max-height:none;
  padding:0;border:0;color:var(--ink);font-family:var(--sans);background:none;box-sizing:border-box;
  overscroll-behavior:contain;z-index:9999;
}
.zz-find::backdrop,.zz-find[data-modal-fallback] {background:rgba(27,24,19,.27);backdrop-filter:blur(4px)}
.zz-find section {
  box-sizing:border-box;display:flex;flex-direction:column;overflow:hidden;
  width:min(636px,94%);max-height:min(78dvh,645px);margin:min(12dvh,96px) auto 0;
  background:var(--paper);border-radius:20px;
  box-shadow:0 16px 70px rgba(28,26,23,.16),0 0 0 1px rgba(28,26,23,.07);
}
.zz-find button,.zz-find input {
  font:inherit;color:inherit;appearance:none;background:none;margin:0;padding:0;
  border:0;min-width:0;box-shadow:none;border-radius:0;letter-spacing:normal;
}
.zz-find button {cursor:pointer;min-height:44px;touch-action:manipulation}
.zz-find button:focus-visible{outline:1px solid var(--ink);outline-offset:-3px}
.zz-find header {display:flex;align-items:center;gap:6px;flex:none;border-bottom:1px solid var(--rule);padding:8px 18px 8px 23px}
.zz-find header>svg {width:20px;height:20px;flex:none;color:var(--dim)}
.zz-find input {flex:1;outline:0;line-height:1.4;font-size:16px;padding-left:6px;height:44px}
.zz-find input::placeholder {font-size:15px;color:var(--dim)}
.zz-find header button {font-size:14px;min-width:42px}
.zz-find .clear {display:grid;place-items:center;color:var(--dim)}
.zz-find .clear svg {width:18px;height:18px}
.zz-find .caption {display:flex;justify-content:space-between;color:var(--dim);font-size:12px;padding:16px 23px 7px}
.zz-find small {font-size:12px;color:var(--dim);font-weight:400;line-height:1.6;overflow-wrap:anywhere}
.zz-find .results {min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 9px 10px}
.zz-find .results>div {position:relative;border-radius:12px;overflow:hidden}
.zz-find .results>div:is(.chosen,:active){background:color-mix(in srgb,var(--ink) 5%,var(--paper))}
.zz-find .jump {font-size:15px;display:flex;align-items:center;padding:8px 14px;width:100%;gap:12px;text-align:left;line-height:1.55;min-height:53px}
.zz-find .jump svg {height:20px;width:20px;flex:none}
.zz-find .jump strong {font-weight:500;overflow-wrap:anywhere}
.zz-find .jump svg:last-child {margin-left:auto;width:17px;color:var(--dim)}
.zz-find .passage .jump {display:block;padding-block:12px 16px}
.zz-find .passage small {display:block;margin:0 46px 7px 0;font-variant-numeric:tabular-nums}
.zz-find mark {color:inherit;font-weight:620;background:color-mix(in srgb,var(--ink) 10%,transparent);border-radius:3px}
.zz-find .passage span {display:block;font-size:15px;line-height:1.8;overflow-wrap:anywhere}
.zz-find .cite {position:absolute;right:2px;top:0;font-size:12px;min-width:59px;color:var(--dim)}
.zz-find .cite:is(:active,:hover) {color:var(--ink);text-decoration:underline}
.zz-find .more {width:100%;color:var(--dim);font-size:14px}
.zz-find p {font-size:15px;color:var(--dim);padding:0 14px 32px}
@media(max-width:670px) {
  .zz-find section {width:100%;margin:0;max-height:100%;height:100%;border-radius:0;padding:var(--safe-top,env(safe-area-inset-top,0px)) 0 var(--safe-bottom,env(safe-area-inset-bottom,0px))}
  .zz-find header {padding:6px 12px 6px 18px;gap:3px}
  .zz-find .caption {padding-inline:18px}
  .zz-find .results {padding-inline:5px}
  .zz-find .jump {gap:9px}
  .zz-find .clear {min-width:36px}
  .zz-find input::placeholder {font-size:14px}
}
:global(html[data-zz-keyboard] dialog.zz-find) {height:calc(100% - var(--vp-keyboard-height,0px));bottom:auto}
@media(prefers-reduced-motion:no-preference){
 .zz-find section{animation:find-page .15s cubic-bezier(.4,0,.2,1)}
 @keyframes find-page {from{opacity:0;transform:translateY(5px)}}
}
</style>
