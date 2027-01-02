import { hasModelProfile, prepareModel } from './wanshi/core/modelPort'
import { bookTicket } from './wanshi/core/bookTicket'
import {KEY} from './wanshi/text/storageKeys'
import './wanshi/ui/theme/tokens.css'
import './entry.css'
import './wanshi/ui/theme/system.css'
import './wanshi/ui/theme/motion.css'
import './wanshi/ui/theme/lovable-v2.css'
import './wanshi/ui/theme/skeleton.css'
import { ensureAppearance, readAppearance } from './wanshi/ui/theme/appearance'
import { installPeekLabels } from './wanshi/ui/peekLabels'
import {
  AUTO_RELOAD_KEY, BOOT_HEARTBEAT_MS, PENDING_LAUNCH_KEY,
  autoReloadDecision, cacheBustUrl, describeBootFailure, importWithRetry,
  parseAutoReloadState, type BootStage,
} from './bootResilience'
declare const __EGI_RUST_ENABLED__: boolean
export type Launch = {action:'draft'|'chat'|'browse'|'model'|'saves'|'settings';draft?:string;query?:string;id?:string;pickOnly?:boolean;mode?:import('./wanshi/text/mechanisms').MechanismId}

// 与 index.html 内联看门狗的共享状态：阶段/心跳/备注/失败文件。
type BootWindow = Window & {
  __zzBooted?: boolean
  __zzBoot?: { stage?: BootStage; heartbeat?: number; note?: string; failedFile?: string; failedUrl?: string }
}
const bootWindow = window as BootWindow
const boot = (bootWindow.__zzBoot ??= {})

function setStage(stage: BootStage, note?: string) {
  boot.stage = stage
  boot.heartbeat = Date.now()
  boot.note = note
}
let heartbeatTimer: ReturnType<typeof setInterval> | undefined
function startHeartbeat() {
  setStage('entry')
  // 心跳新鲜时看门狗只报进度不判失败；挂载/真失败后停心跳。
  heartbeatTimer = setInterval(() => { boot.heartbeat = Date.now() }, BOOT_HEARTBEAT_MS)
}
function stopHeartbeat() {
  if (heartbeatTimer) clearInterval(heartbeatTimer)
  heartbeatTimer = undefined
}

// engine/genres 链（gz 约 371KB）延后到挂载后 idle 再下，不抢首屏带宽；
// 用户先点发送时 App 里的 prepareModel() await 会当场启动下载，不丢功能。
let modelPrefetchScheduled = false
function scheduleModelPrefetch() {
  if (modelPrefetchScheduled || !hasModelProfile()) return
  modelPrefetchScheduled = true
  const run = () => { void prepareModel().catch(() => undefined) }
  if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 8000 })
  else setTimeout(run, 4000)
}

// Existing saves always take the standard boot path, including migration and recovery.
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))])
}
function hasSyncSaveKeys() {
  try {
    return [KEY.save, KEY.saves, KEY.settings, KEY.apis].some(key => !!localStorage.getItem(key))
  } catch { return true }
}
async function needsRestore(){
  try {
    if (hasSyncSaveKeys()) return true
    // databases() 挂起不能让 #app 一直空白：超时按老用户走 restore 路径。
    return !indexedDB.databases || (await withTimeout(indexedDB.databases(), 3000)).some(db=>db.name==='wanshi')
  } catch {return true}
}

// 雾面样式与 chunk 下载并行，只在挂载前等它（上限 5 秒），不再串行拖启动。
let appearanceReady: Promise<unknown> | undefined
function startAppearance() {
  appearanceReady ??= withTimeout(ensureAppearance(readAppearance()), 5000).catch(() => undefined)
  return appearanceReady
}

function takePendingLaunch(): Launch | undefined {
  try {
    const raw = sessionStorage.getItem(PENDING_LAUNCH_KEY)
    sessionStorage.removeItem(PENDING_LAUNCH_KEY)
    const parsed = raw ? JSON.parse(raw) : undefined
    if (parsed && ['draft', 'chat', 'browse', 'model', 'saves', 'settings'].includes(parsed.action)
        && (parsed.draft === undefined || typeof parsed.draft === 'string')) return parsed as Launch
  } catch { /* 坏记录忽略 */ }
  return undefined
}

// 真失败前的最后自动手段：刷坏 chunk 缓存 + 穿透缓存整页刷新，限次数防循环。
// 返回 true 表示已安排刷新（调用方应保持等待态，不要再甩失败钮）。
function tryAutoReload(stage: BootStage, launch?: Launch): boolean {
  try {
    const decision = autoReloadDecision(parseAutoReloadState(sessionStorage.getItem(AUTO_RELOAD_KEY)), Date.now())
    if (!decision.allow) return false
    sessionStorage.setItem(AUTO_RELOAD_KEY, JSON.stringify(decision.next))
    if (launch) sessionStorage.setItem(PENDING_LAUNCH_KEY, JSON.stringify(launch))
  } catch { return false }
  setStage(stage, '正在自动重试，页面会刷新一次')
  const go = () => location.replace(cacheBustUrl(location.href, Date.now()))
  // _v 只穿透 HTML；坏 chunk 的缓存副本要靠 cache:reload 单独刷。
  if (boot.failedUrl) {
    void Promise.race([
      fetch(boot.failedUrl, { cache: 'reload' }).catch(() => undefined),
      new Promise(resolve => setTimeout(resolve, 5000)),
    ]).then(go)
  } else setTimeout(go, 600)
  return true
}

// Resolve entry before importing Vue, the full catalogue or the reading UI.
// A returning reader never mounts a second app in front of save recovery.
let entering: Promise<void> | undefined
function enter(launch?:Launch, release?:()=>void) {
  // 单飞：慢网下重复点击不能双挂载 runtime（双份监听/VersionNotice）。
  entering ??= (async () => {
    setStage('runtime')
    const [{mountRuntime}] = await Promise.all([
      importWithRetry(() => import('./runtime'), {
        onRetry: attempt => setStage('runtime', `网络较慢，正在自动重试（第 ${attempt - 1} 次）`),
      }),
      __EGI_RUST_ENABLED__ ? import('./wanshi/core/rust/boot').then(m => m.prepareEgiRust()).catch(() => undefined) : undefined,
    ])
    await startAppearance()
    release?.()
    mountRuntime(launch)
    installPeekLabels()
    setStage('mounted')
    stopHeartbeat()
    scheduleModelPrefetch()
  })().catch(error => {
    entering = undefined
    // 自动刷新已安排就保持等待态（永不 settle），刷新后凭 pending launch 继续。
    if (tryAutoReload('runtime', launch)) return new Promise<void>(() => undefined)
    throw error
  })
  return entering
}

function retry(stage: BootStage, error?: unknown) {
  stopHeartbeat()
  const box = document.createElement('div')
  box.style.cssText = 'display:flex;flex-direction:column;align-items:center;gap:16px;margin:36dvh auto 0;padding:0 24px;text-align:center;font:16px system-ui,sans-serif;color:#292620'
  const text = document.createElement('div')
  text.style.cssText = 'color:#7a7264;font-size:14px;line-height:1.6;max-width:340px'
  text.textContent = describeBootFailure(stage, boot.failedFile, error)
  const button = document.createElement('button')
  button.textContent = '载入失败，轻点重试'
  button.style.cssText = 'min-height:48px;padding:0 28px;border-radius:999px;border:1px solid #e7e0d2;background:#fff;color:#292620;font:16px system-ui,sans-serif;cursor:pointer'
  button.onclick = () => {
    try { sessionStorage.removeItem(AUTO_RELOAD_KEY) } catch { /* 忽略 */ }
    const go = () => location.replace(cacheBustUrl(location.href, Date.now()))
    if (boot.failedUrl) void fetch(boot.failedUrl, { cache: 'reload' }).then(go, go)
    else go()
  }
  box.append(text, button)
  document.getElementById('app')?.replaceChildren(box)
}

function bootApp() {
  startHeartbeat()
  // 申请持久存储：浏览器批准后存档不被配额回收优先清掉；拒绝/不支持都不拦启动。
  try { void navigator.storage?.persist?.().catch(() => false) } catch { /* 旧浏览器无此 API */ }
  void startAppearance()
  const pendingLaunch = takePendingLaunch()
  // 有同步存档键必走 restore：立刻并行下载 runtime，不等存档探测/雾面样式串行门。
  if (hasSyncSaveKeys() || bookTicket(location)) {
    void enter(pendingLaunch).catch(error => retry('runtime', error))
    return
  }
  setStage('checking')
  void needsRestore().then(async restore => {
    if (restore) return enter(pendingLaunch)
    setStage('home')
    const {mountHome} = await importWithRetry(() => import('./home'), {
      onRetry: attempt => setStage('home', `网络较慢，正在自动重试（第 ${attempt - 1} 次）`),
    })
    await startAppearance()
    mountHome(enter, error => retry('home', error), pendingLaunch)
    setStage('mounted')
    stopHeartbeat()
    scheduleModelPrefetch()
  }).catch(error => {
    if (!tryAutoReload(boot.stage === 'runtime' ? 'runtime' : 'home', pendingLaunch)) {
      retry(boot.stage === 'runtime' ? 'runtime' : 'home', error)
    }
  })
}

// 入口被看门狗穿透缓存重试时会二次执行：单飞守卫防双挂载，
// 但模块导出照常生成，runtime 回引本 chunk 时拿到的是可用的一份。
if (!bootWindow.__zzBooted) {
  bootWindow.__zzBooted = true
  bootApp()
}
