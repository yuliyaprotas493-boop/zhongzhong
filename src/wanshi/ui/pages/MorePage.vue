<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Archive, Settings, Download, Globe, Info, ChevronLeft, ChevronRight, ArrowRight, Gem, Search } from '../icons'
import { activeSlot, getSaves } from '../../core/storage'
import { downloadSlotExport } from '../../core/saveIo'
import { getGenreMeta } from '../../text/genreMeta'
import { MECHANISMS } from '../../text/mechanisms'
import type { GameState } from '../../types'
import Binding from '../edition/Binding.vue'

const props = defineProps<{ active: boolean; title: string; state: GameState; count: number; workName: string; model?: string }>()
const emit = defineEmits<{
  'open-saves': []; 'open-settings': [page?: 'root'|'world'|'about'|'api'|'model']
  'return-parent': []; clear: []; notice: [text: string]; back: []; search: []
}>()
const usedSlots = ref(0)
const parentName = ref('')
const exporting = ref(false)
const genre = computed(() => getGenreMeta(props.state.genre).label)
const caption = computed(() => [genre.value, props.state.mechanism && MECHANISMS[props.state.mechanism]?.label].filter(Boolean).join(' · '))
const workTitle = computed(() => props.title === genre.value && props.workName !== '尚未留名' ? props.workName : props.title)
watch(() => [props.active, props.count, props.state.messageOrigin?.parent], () => {
  if (!props.active) return
  const {slots,activeId} = getSaves()
  usedSlots.value = slots.length
  parentName.value = slots.find(s=>s.id!==activeId && s.id===props.state.messageOrigin?.parent && s.state?.messages.length)?.name || ''
}, { immediate: true })
async function exportCurrent() {
  const slot = activeSlot()
  if (!slot) { emit('notice', '这里还没有故事可以导出。'); return }
  if (exporting.value) return
  exporting.value = true
  try {
    const r = await downloadSlotExport(slot)
    emit('notice', r.ok ? '已导出「' + slot.name + '」' : (r.error || '导出失败，请稍后重试'))
  } finally { exporting.value = false }
}
</script>
<template>
  <section class="page-pane ed-library">
    <header>
      <button type="button" class="ed-icon" aria-label="回到故事" @click="emit('back')"><ChevronLeft/></button>
      <h1>存档详情</h1>
      <button type="button" class="ed-icon" aria-label="搜索" @click="emit('search')"><Search/></button>
    </header>
    <div class="ed-shelf">
      <button type="button" class="ed-current" @click="emit('back')">
        <Binding :title="workTitle"/>
        <small>{{ caption }}</small>
        <strong>{{ workTitle }}</strong>
        <span v-if="state.timeline">第 {{ state.timeline.iteration }} {{ state.mechanism === 'time-loop' ? '轮' : '界' }}</span>
        <b>继续故事 <ArrowRight/></b>
      </button>
      <div class="ed-librarian">
        <button type="button" @click="emit('open-saves')"><Archive/>管理存档 <span>{{ usedSlots }}</span></button>
      </div>
      <div class="ed-lines">
        <button v-if="parentName" type="button" @click="emit('return-parent')"><ChevronLeft/>回到原故事<span>{{parentName}}</span></button>
        <button type="button" @click="emit('open-settings','root')"><Settings/>设置 <ChevronRight/></button>
        <button type="button" @click="emit('open-settings',model?'model':'api')"><Gem/>模型 <span>{{ model || '未连接' }}</span><ChevronRight/></button>
        <button type="button" @click="emit('open-settings','world')"><Globe/>世界设定<ChevronRight/></button>
        <button type="button" :disabled="exporting" @click="exportCurrent"><Download/>{{ exporting ? '正在导出…' : '导出这个故事' }}<ChevronRight/></button>
        <button type="button" @click="emit('open-settings','about')"><Info/>关于种种<ChevronRight/></button>
      </div>
      <details>
        <summary>存档与重置</summary>
        <p>故事保存在本机，换设备前请先导出。</p>
        <button type="button" @click="emit('clear')">清空当前存档</button>
      </details>
    </div>
  </section>
</template>
<style scoped>
.ed-library header {width:100%;max-width:720px;display:flex;align-items:center;justify-content:space-between;margin:auto;padding:8px 12px}
.ed-library h1{margin:0;font:600 20px/1.42 "Songti SC",SimSun,serif;letter-spacing:.08em}
.ed-shelf {max-width:680px;margin:auto;padding:10px var(--ed-gutter) 50px}
.ed-shelf button {border:0;outline-offset:3px;background:none;cursor:pointer;display:flex;align-items:center;gap:12px;min-width:0;color:var(--ink);font:500 15px/1.5 var(--sans)}
.ed-shelf button>svg {width:20px;height:20px;flex:none}
.ed-shelf .ed-current{--binding-width:clamp(80px,26vw,128px);display:flex;flex-direction:column;align-items:flex-start;justify-content:center;
 gap:6px;position:relative;min-height:calc(var(--binding-width) * 1.43 + 40px);padding:20px 0 20px calc(var(--binding-width) + 24px);
 width:100%;text-align:left;isolation:isolate}
.ed-shelf .ed-current .binding{position:absolute;left:4px;top:50%;width:var(--binding-width);transform:translateY(-50%) rotate(-3deg);transition:transform .26s var(--ed-ease)}
.ed-shelf .ed-current:active .binding{transform:translateY(-50%) rotate(0) scale(.96)}
.ed-current small,.ed-current>span:not(.binding),.ed-shelf .ed-lines button>span{color:var(--ed-dim);font:normal 13px/1.6 var(--sans);font-variant-numeric:tabular-nums;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;max-width:100%}
.ed-shelf .ed-lines button>span{max-width:55%}
.ed-current strong{font:600 clamp(24px,6.4vw,36px)/1.46 "Songti SC",SimSun,serif;overflow-wrap:anywhere;letter-spacing:.055em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ed-current b{margin-top:10px;display:flex;align-items:center;gap:10px;font:500 14px var(--sans)}
.ed-librarian {display:grid;margin:12px 0 22px}
.ed-librarian button {gap:9px;border-radius:16px;justify-content:center;height:52px;border:1px solid var(--line)}
.ed-librarian button {color:var(--canvas);background:var(--ink)}
.ed-lines button {padding:4px;width:100%;min-height:56px;border-bottom:1px solid var(--line);text-align:left}
.ed-lines button>span {margin-inline:auto 0}
.ed-lines button>svg:last-child {margin-inline-start:auto;opacity:.5;width:16px}
.ed-lines button>span+svg:last-child {margin:0}
.ed-lines button:hover {color:var(--muted)}
.ed-shelf details {margin-top:22px;font:13px/1.7 var(--sans);color:var(--muted)}
.ed-shelf summary{cursor:pointer;line-height:44px}
.ed-shelf details button {color:var(--red);min-height:44px;font-size:13px}
@media(min-width:760px){.ed-library header{padding:22px 24px}.ed-shelf .ed-current{padding-inline-start:calc(var(--binding-width) + 44px)}}
@media(max-width:350px){.ed-librarian button{font-size:14px;gap:5px}.ed-current b{margin-top:4px}}
@media(prefers-reduced-motion:reduce){.ed-shelf .ed-current .binding{transition:none}}
</style>
