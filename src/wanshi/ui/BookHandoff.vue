<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { GameState } from '../types'
import { activeSlot } from '../core/storage'
import { commitPendingImport, bookTarget, preflightImportFile, switchSlotSafe, type PendingImport } from '../core/saveIo'
import { BOOK_LIMIT, isBookOnly } from '../core/bookTicket'
import { carryMarks } from '../core/storyMarks'
import { readChapters } from '../core/chapters'
import { activateModal } from './modalLifecycle'
import { X, ArrowRight } from './icons'

const props=defineProps<{ticket:string; state:GameState; blocked:boolean}>()
const emit=defineEmits<{close:[];load:[]}>()
const modal=ref<HTMLDialogElement>()
const pending=shallowRef<PendingImport>()
const target=shallowRef<ReturnType<typeof bookTarget>>(null)
const busy=ref(false)
const error=ref('')
const abort=new AbortController()
let closeModal:(()=>void)|undefined
const saved=computed(()=>pending.value?.result.state)
const title=computed(()=>saved.value ? readChapters(saved.value).chapters.find(c=>c.title?.trim())?.title?.trim() || pending.value!.preview.summary.genreLabel : '')
const summary=computed(()=>pending.value?.preview.summary)
const timeline=computed(()=>saved.value?.timeline)

function dismiss() {
  if(!busy.value) emit('close')
}
onMounted(async()=>{
  closeModal=activateModal(modal.value!)
  const timeout=setTimeout(()=>abort.abort(),15000)
  try {
    const response=await fetch('/__zz/book',{method:'POST',headers:{'X-ZZ-Book':props.ticket},signal:abort.signal,
      cache:'no-store',credentials:'omit',mode:'same-origin',redirect:'error',referrerPolicy:'no-referrer'})
    if(!response.ok) {error.value='这个接续链接已失效，或电脑不在同一网络。';return}
    const length=Number(response.headers.get('content-length'))
    if(!Number.isSafeInteger(length)||length<=0||length>BOOK_LIMIT) {error.value='故事大小不符合接续要求。';return}
    const file=await response.blob()
    if(file.size!==length || !isBookOnly(JSON.parse(await file.text()))) {error.value='请用单个故事的导出文件接续。';return}
    const result=await preflightImportFile({name:'接续的故事.json',size:file.size,text:()=>file.text()})
    if(!result.ok){error.value=result.error;return}
    const data=result.pending.result
    if(data.settings || data.worlds?.length || !data.state?.messages.length || data.quarantined?.length) {
      error.value='此文件需要在存档管理里手动检查后再导入。';return
    }
    target.value=bookTarget(data.state)
    pending.value=result.pending
  }catch{error.value='暂时取不到这份故事。确认电脑还在线，再打开接续链接。'}
  finally{clearTimeout(timeout)}
})
onBeforeUnmount(()=>{abort.abort();closeModal?.()})
async function accept(){
  const data=pending.value
  if(!data?.result.state||busy.value||props.blocked)return
  busy.value=true
  try{
    const next=bookTarget(data.result.state)
    if(next?.kind!==target.value?.kind || next?.slot.id!==target.value?.slot.id){
      target.value=next
      return // another tab changed the destination; show the new action first
    }
    if(next?.kind==='resume'){
      const local=next.slot
      if(local.id!==activeSlot()?.id){
        const result=await switchSlotSafe(props.state,local)
        if(!result.ok){error.value=result.error||'暂时无法切换存档。';return}
      }
    }else{
      if(next?.kind==='restore' && next.slot.state) carryMarks(next.slot.state,data.result.state)
      data.fileName=title.value+(next?.kind==='restore'?' · 修复版':'')+'.json'
      const result=await commitPendingImport(data,{settings:'skip',worlds:'skip'})
      if(!result.ok){error.value=result.error||'故事未能保存。';return}
    }
    emit('load')
  }catch{error.value='未能确认接续结果，请在存档管理中核对进度。'}
  finally{busy.value=false}
}
</script>

<template>
  <dialog ref="modal" class="book-link" aria-labelledby="book-title" @cancel.prevent="dismiss">
    <button class="dismiss" type="button" aria-label="关闭接续" :disabled="busy" @click="dismiss"><X/></button>

    <small>从电脑接续</small>
    <h2 id="book-title">{{title || (error ? '未能接续' : '正在翻开故事…')}}</h2>
    <template v-if="!error && summary">
      <p>{{summary.charName}} · {{summary.genreLabel}}<template v-if="timeline"> · 第 {{timeline.iteration}} {{saved?.mechanism==='time-loop'?'轮':'界'}}</template></p>
      <button class="accept" :disabled="busy || blocked" @click="accept">{{busy?'正在接续…':target?.kind==='restore'?'另存修复版':target?.kind==='resume'?'回到本机进度':'继续阅读'}}<ArrowRight/></button>
      <small>{{blocked?'本机还有未完成的操作，请先处理。':target?.kind==='restore'?'旧档的索引有缺失。恢复原档记录，保留本机标记和旧档。':target?.kind==='resume'?'本机已存有这个故事，不会覆盖或重复导入。':'进度存在这台设备，不覆盖原档。'}}</small>
    </template>
    <p v-if="error" role="alert">{{error}}</p>
  </dialog>
</template>

<style scoped>
.book-link{position:fixed;inset:0;width:min(90vw,390px);max-height:88dvh;overflow:auto;margin:auto;border:none;padding:34px 20px 26px;border-radius:28px;color:var(--ink);background:var(--canvas,var(--paper));text-align:center;box-shadow:0 20px 75px #041f3830}
.book-link::backdrop{background:#071d387d}
.book-link h2{font:500 32px/1.4 var(--serif,serif);letter-spacing:.09em;overflow-wrap:anywhere;margin:10px 0}
.book-link p,.book-link small{display:block;line-height:1.7;font-size:14px;margin:0}.book-link small{font-size:13px;opacity:.76}
.book-link button{display:flex;justify-content:center;align-items:center;gap:12px;min-height:46px;min-width:46px;color:inherit;background:none;border:0;cursor:pointer}
.book-link button:disabled{opacity:.6}
.book-link .accept{background:var(--ink);color:var(--canvas,var(--paper));width:82%;border-radius:28px;margin:26px auto 14px;font-size:16px}
.book-link button svg{width:18px;height:18px}.book-link .dismiss{position:absolute;top:8px;right:8px}
</style>
