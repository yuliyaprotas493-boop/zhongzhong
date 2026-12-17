import {createApp,h,ref} from 'vue'
import StartPage from './wanshi/ui/StartPage.vue'
import {installShellRecovery} from './wanshi/ui/shellRecovery'
import {AUTO_RELOAD_KEY, cacheBustUrl, describeBootFailure} from './bootResilience'
import type { Launch } from './main'
export function mountHome(
  enter:(launch:Launch, release:()=>void)=>Promise<void>,
  retry:(error?:unknown)=>void,
  autoLaunch?:Launch,
) {
  const busy=ref(false),failed=ref<string|null>(null),waitedSec=ref(0)
  let waitTimer:ReturnType<typeof setInterval>|undefined
  async function open(launch:Launch){
    if(busy.value) return
    busy.value=true;failed.value=null;waitedSec.value=0
    const startedAt=Date.now()
    // 慢网只报已等待秒数，不再 15 秒就误判失败甩钮；enter 内部已自动重试，
    // 它真抛错（或自动刷新次数用完）才算失败。busy 保持到 enter settle，
    // 不放行第二次 enter 双挂载。
    waitTimer=setInterval(()=>{waitedSec.value=Math.floor((Date.now()-startedAt)/1000)},500)
    try { await enter(launch,()=>start.unmount()) }
    catch (error) {
      busy.value=false
      const boot=(window as Window&{__zzBoot?:{failedFile?:string}}).__zzBoot
      if(document.querySelector('.start-view')) failed.value=describeBootFailure('runtime',boot?.failedFile,error)
      else retry(error)
    } finally { if(waitTimer)clearInterval(waitTimer);waitTimer=undefined }
  }
  const start=createApp({render:()=>h('main',{class:'start-view','aria-busy':busy.value},[
    h(StartPage,{canResume:false,resumeName:'',model:'配置模型接口',
      onBrowse:(query:string,id:string)=>open({action:'browse',query,id}),
      onModel:()=>open({action:'model'}),onSettings:()=>open({action:'settings'}),onSaves:()=>open({action:'saves'})}),
    busy.value&&waitedSec.value>=3
      ?h('div',{class:'launch-retry',role:'status'},
        `正在载入书写模块，已等待 ${waitedSec.value} 秒。网络较慢时可能需要一分钟，正在自动重试，请不要关闭页面。`)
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
  start.mount('#app')
  // 自动刷新恢复：刷新前点的是哪条路，回来接着走，不让用户重找。
  if(autoLaunch) void open(autoLaunch)
}
