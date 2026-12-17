// 启动韧性纯逻辑：index.html 内联看门狗与 main/home 共用同一口径。
// 内联脚本无法 import 本模块，数值在 index.html 里镜像一份，
// tests/boot-watchdog.mjs 会核对两边一致，改这里必须同步改那边。

/** 至少等满这么久才允许判启动失败（慢网/VPN 下关键 chunk 可能要一分钟）。 */
export const BOOT_FAIL_MS = 75_000
/** 入口 chunk 没执行时，自动穿透缓存重试的时刻（相对页面打开）。 */
export const ENTRY_RETRY_AT_MS = [18_000, 40_000] as const
/** main.ts 心跳间隔；心跳新鲜说明启动程序活着，看门狗只显示进度不判失败。 */
export const BOOT_HEARTBEAT_MS = 1_000
export const BOOT_HEARTBEAT_STALE_MS = 10_000
/** 单次动态 import 最长等待；超时不等于失败，慢网继续等/重试。 */
export const IMPORT_ATTEMPT_TIMEOUT_MS = 60_000
/** 一组 import 重试的总预算，防真挂起时无限等。 */
export const IMPORT_BUDGET_MS = 120_000
export const IMPORT_ATTEMPTS = 3
/** 自动穿透缓存整页刷新上限（sessionStorage 计数，防循环）。 */
export const AUTO_RELOAD_MAX = 2
export const AUTO_RELOAD_WINDOW_MS = 10 * 60_000
export const AUTO_RELOAD_KEY = 'zz-boot-auto-reloads'
export const PENDING_LAUNCH_KEY = 'zz-boot-pending-launch'

export type BootStage = 'entry' | 'checking' | 'home' | 'runtime' | 'mounted'

export const BOOT_STAGE_LABELS: Record<BootStage, string> = {
  entry: '正在载入界面程序',
  checking: '正在确认你的存档',
  home: '正在载入界面',
  runtime: '正在载入书写模块',
  mounted: '载入完成',
}

export function bootStageLabel(stage: string | undefined): string {
  return (stage && BOOT_STAGE_LABELS[stage as BootStage]) || BOOT_STAGE_LABELS.entry
}

export type WatchdogDecision = 'done' | 'wait' | 'retry-entry' | 'fail'

export interface WatchdogInput {
  elapsedMs: number
  mounted: boolean
  /** 距 main.ts 最近一次心跳的毫秒数；null = 入口 chunk 还没执行。 */
  heartbeatAgeMs: number | null
  retriesDone: number
  /** 入口资源已明确报错（404/断网），可提前重试，但两次重试至少间隔 10 秒。 */
  entryErrored?: boolean
  lastRetryAgeMs?: number | null
  /** 距最后一个资源下载完成的毫秒数；还在陆续下完就不是失败，是慢。null = 还没有任何资源完成。 */
  lastProgressAgeMs?: number | null
}

export function watchdogDecision(input: WatchdogInput): WatchdogDecision {
  if (input.mounted) return 'done'
  // 启动程序活着：它自己负责重试与判失败，看门狗只报进度，绝不抢先误判。
  if (input.heartbeatAgeMs !== null && input.heartbeatAgeMs <= BOOT_HEARTBEAT_STALE_MS) return 'wait'
  // 判失败双条件：等满 BOOT_FAIL_MS，且最近 15 秒没有任何资源下完（或入口已明确报错）。
  // 资源还在陆续完成 = 慢网在爬，继续等，绝不误判。
  if (input.elapsedMs >= BOOT_FAIL_MS
    && (input.entryErrored || input.lastProgressAgeMs == null || input.lastProgressAgeMs > 15_000)) return 'fail'
  if (input.heartbeatAgeMs === null && input.retriesDone < ENTRY_RETRY_AT_MS.length) {
    if (input.elapsedMs >= ENTRY_RETRY_AT_MS[input.retriesDone]) return 'retry-entry'
    const spaced = input.lastRetryAgeMs == null || input.lastRetryAgeMs >= 10_000
    if (input.entryErrored && input.elapsedMs >= 3_000 && spaced) return 'retry-entry'
  }
  return 'wait'
}

export interface ImportRetryOptions {
  attempts?: number
  attemptTimeoutMs?: number
  budgetMs?: number
  backoffsMs?: readonly number[]
  onRetry?: (attempt: number, error: unknown) => void
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export class BootTimeoutError extends Error {
  constructor(ms: number) {
    super(`载入超时（已等待 ${Math.round(ms / 1000)} 秒）`)
    this.name = 'BootTimeoutError'
  }
}

/**
 * 动态 import 自动重试：快速失败（404/断网）退避后重试，
 * 慢网挂起则等满单次超时再重试，整组不超过总预算。
 * 注意：同一 specifier 的重复 import 可能复用浏览器里 pending 的同一请求，
 * 那正是慢网想要的——继续等它下完，而不是从头下载。
 */
export async function importWithRetry<T>(loader: () => Promise<T>, options: ImportRetryOptions = {}): Promise<T> {
  const attempts = options.attempts ?? IMPORT_ATTEMPTS
  const attemptTimeoutMs = options.attemptTimeoutMs ?? IMPORT_ATTEMPT_TIMEOUT_MS
  const budgetMs = options.budgetMs ?? IMPORT_BUDGET_MS
  const backoffs = options.backoffsMs ?? [1_500, 4_000]
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const deadline = now() + budgetMs
  let lastError: unknown
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const remaining = deadline - now()
    if (remaining <= 0) break
    const timeoutMs = Math.min(attemptTimeoutMs, remaining)
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      return await Promise.race([
        loader(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new BootTimeoutError(timeoutMs)), timeoutMs) }),
      ])
    } catch (error) {
      lastError = error
      if (attempt >= attempts || now() >= deadline) break
      options.onRetry?.(attempt + 1, error)
      await sleep(Math.min(backoffs[attempt - 1] ?? 4_000, Math.max(0, deadline - now())))
    } finally {
      if (timer) clearTimeout(timer)
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError ?? '载入失败'))
}

export interface AutoReloadState { count: number; lastAt: number }

/** 自动整页刷新是否还允许：窗口内最多 AUTO_RELOAD_MAX 次，过期重新计数。 */
export function autoReloadDecision(state: AutoReloadState | null, now: number): { allow: boolean; next: AutoReloadState } {
  const fresh = !state || now - state.lastAt > AUTO_RELOAD_WINDOW_MS
  const count = fresh ? 0 : state.count
  return { allow: count < AUTO_RELOAD_MAX, next: { count: count + 1, lastAt: now } }
}

export function parseAutoReloadState(raw: string | null): AutoReloadState | null {
  try {
    const parsed = raw ? JSON.parse(raw) : null
    if (parsed && Number.isFinite(parsed.count) && Number.isFinite(parsed.lastAt)) return parsed
  } catch { /* 坏计数按无计数处理 */ }
  return null
}

/** 穿透缓存的地址：换版本参数，浏览器与中间缓存都得重新取。 */
export function cacheBustUrl(href: string, now: number): string {
  const url = new URL(href)
  url.searchParams.set('_v', String(now))
  return url.href
}

export function resourceBasename(url: string | undefined): string {
  if (!url) return ''
  try { return new URL(url).pathname.split('/').filter(Boolean).pop() ?? '' } catch { return url.split(/[/?#]/).filter(Boolean).pop() ?? '' }
}

/** 真失败时说清卡在哪一步、哪个文件，不甩一句没头没尾的“载入失败”。 */
export function describeBootFailure(stage: string | undefined, resource?: string, error?: unknown): string {
  const where = bootStageLabel(stage).replace(/^正在/, '')
  const file = resourceBasename(resource)
  const reason = error instanceof BootTimeoutError
    ? '网络太慢或连接中断，自动重试后仍没下完'
    : '自动重试后仍没成功，可能是网络或缓存问题'
  return `卡在「${where}」${file ? `（文件 ${file}）` : ''}：${reason}。存档没有被动过。`
}
