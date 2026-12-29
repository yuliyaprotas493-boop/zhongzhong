import {createApp,h,ref} from 'vue'
import ChatStart from './wanshi/ui/ChatStart.vue'
import {useSidebarPreference} from './wanshi/shell/useScrollHeader'
import {installShellRecovery} from './wanshi/ui/shellRecovery'
import {AUTO_RELOAD_KEY, PENDING_LAUNCH_KEY, cacheBustUrl, describeBootFailure} from './bootResilience'
import type { Launch } from './main'
export function mountHome(
  enter:(launch:Launch, release:()=>void)=>Promise<void>,
  retry:(error?:unknown)=>void,
  autoLaunch?:Launch,
) {
  const busy=ref(false),failed=ref<string|null>(null),waitedSec=ref(0)
  const draft=ref(autoLaunch?.draft ?? (autoLaunch?.action==='browse' ? '' : autoLaunch?.query ?? ''))
  // 首次载入还没有槽，只跨本标签页交接文字，不把恢复草稿当成一次发送。
  function rememberDraft(text:string){
    try {
      const pending=sessionStorage.getItem(PENDING_LAUNCH_KEY)
      if(pending && JSON.parse(pending)?.action!=='draft') return // 保留载入失败的自动重试
      if(text) sessionStorage.setItem(PENDING_LAUNCH_KEY,JSON.stringify({action:'draft',draft:text}))
      else sessionStorage.removeItem(PENDING_LAUNCH_KEY)
    } catch { /* 禁用会话存储时仍可在本页继续输入 */ }
  }
  function keepDraft(){ rememberDraft(draft.value) }
  function onVisibility(){ if(document.visibilityState==='hidden') keepDraft() }
  let waitTimer:ReturnType<typeof setInterval>|undefined
  async function open(launch:Launch){
    if(busy.value) return
    busy.value=true;failed.value=null;waitedSec.value=0
    const startedAt=Date.now()
    // 慢网只报已等待秒数，不再 15 秒就误判失败甩钮；enter 内部已自动重试，
    // 它真抛错（或自动刷新次数用完）才算失败。busy 保持到 enter settle，
    // 不放行第二次 enter 双挂载。
    waitTimer=setInterval(()=>{waitedSec.value=Math.floor((Date.now()-startedAt)/1000)},500)
    try { await enter({...launch,draft:draft.value},()=>start.unmount()) }
    catch (error) {
      busy.value=false
      const boot=(window as Window&{__zzBoot?:{failedFile?:string}}).__zzBoot
      if(document.querySelector('.chat-entry')) failed.value=describeBootFailure('runtime',boot?.failedFile,error)
      else retry(error)
    } finally { if(waitTimer)clearInterval(waitTimer);waitTimer=undefined }
  }
  const {sidebarCollapsed,toggleSidebar}=useSidebarPreference()
  const start=createApp({render:()=>h('div',{class:'chat-entry','aria-busy':busy.value},[
    h(ChatStart,{compact:sidebarCollapsed.value,busy:busy.value,onToggleRail:toggleSidebar,
      modelValue:draft.value,'onUpdate:modelValue':(value:string)=>{draft.value=value},
      onChat:(query:string)=>open({action:'chat',query}),
      onBrowse:(id:string,pickOnly:boolean,mode?:Launch['mode'],query?:string)=>open({action:'browse',id,pickOnly,mode,query}),
      onModel:()=>open({action:'model'}),
      onSettings:()=>open({action:'settings'}),
      onSaves:()=>open({action:'saves'})}),
    busy.value&&waitedSec.value>=3
      ?h('div',{class:'launch-retry',role:'status'},
        `正在打开对话，已等待 ${waitedSec.value} 秒。`)
      :null,
    failed.value?h('div',{class:'launch-retry',role:'alert'},[
      h('div',failed.value),
      h('button',{style:'min-height:48px;margin-top:12px;padding:0 24px;border-radius:999px;border:1px solid #e7e0d2;background:#fff;color:#292620;font:16px system-ui,sans-serif;cursor:pointer',
        onClick:()=>{
          try{sessionStorage.removeItem(AUTO_RELOAD_KEY)}catch{/* 忽略 */}
          location.replace(cacheBustUrl(location.href,Date.now()))
        }},'载入失败，轻点重试'),
    ]):null
  ])})
  const disposeRecovery=installShellRecovery(start)
  start.onUnmount(disposeRecovery)
  window.addEventListener('pagehide',keepDraft)
  document.addEventListener('visibilitychange',onVisibility)
  start.onUnmount(()=>{
    window.removeEventListener('pagehide',keepDraft)
    document.removeEventListener('visibilitychange',onVisibility)
    rememberDraft('')
  })
  start.mount('#app')
  // 自动刷新恢复：刷新前点的是哪条路，回来接着走，不让用户重找。
  if(autoLaunch && autoLaunch.action!=='draft') void open(autoLaunch)
}
