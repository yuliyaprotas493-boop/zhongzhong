// 重试退避（v1.3.77）：接口请求失败自动重发。
// 只对 transient 失败重发（429、5xx、网络超时/断开）；4xx（除 429）与模型停用/变更不重发。
// 最多重发 3 次，间隔递增 1 秒、2 秒、4 秒；仍受整轮 6 分钟兜底约束（deadlineMs 到了就停，不无限重发）。
// 用户手动重试 retry() 不走这里，不动。

export const MAX_RETRIES = 3;
export const RETRY_DELAYS_MS: readonly number[] = [1000, 2000, 4000];

/** 瞬时失败的状态码：429 与 5xx。 */
export function isTransientStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status <= 599);
}

const TRANSIENT_MESSAGE_HINTS = [
  'Failed to fetch',
  'NetworkError',
  'Network request failed',
  'network error',
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'timed out',
  'timeout',
  'socket hang up',
  'connection reset',
  'connection aborted',
];

/** fetch 抛出的错是不是瞬时网络失败。AbortError（用户停 / 看门狗停）永远不算，不重发。 */
export function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  if (name === 'AbortError') return false;
  const msg = String((err as Error).message || err);
  if (TRANSIENT_MESSAGE_HINTS.some(hint => msg.includes(hint))) return true;
  // 浏览器里网络断开时 fetch 抛的就是 TypeError（Failed to fetch）；名字本身也算瞬时信号。
  if (name === 'TypeError') return true;
  return false;
}

export interface RetryOptions {
  /** 停请求 / 看门狗的信号：abort 后不等、不再重发。 */
  signal?: AbortSignal;
  /** 整轮 6 分钟兜底的截止时间（performance.now() 口径）；到了就停，不再重发。 */
  deadlineMs?: number;
  /** 现在几点（performance.now() 口径），默认 performance.now；测试可注入。 */
  now?: () => number;
  /** 最多重发几次，默认 3。 */
  maxRetries?: number;
  /** 每次重发前的等待毫秒，默认 [1000, 2000, 4000]。 */
  delaysMs?: readonly number[];
  /** 等待实现，默认 setTimeout；测试可注入假时钟并记录等待时长。 */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export interface RetryResult {
  response: Response;
  /** 实际重发的次数（0 = 一次就成）。 */
  retries: number;
}

/** 重发前等待：到时 resolve；signal 一 abort 就以 AbortError 拒绝（供引擎流中途重发复用）。 */
export function sleepForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return sleepForRetry(ms, signal);
}

function abortError(): Error {
  return new DOMException('The operation was aborted.', 'AbortError');
}

/**
 * 带退避的 fetch：fetchFn 每调一次算一次尝试。
 * - 拿到 response：ok 或非瞬时状态直接返回；瞬时状态（429/5xx）且还有重发次数、且没到 deadline，就等一等再发。
 * - fetch 抛错：瞬时网络错同上；AbortError 与其他错直接抛。
 * - 每次重发前都看 deadline：等完这一下会超过 deadline 就不重发，直接返回/抛出最后一次的结果。
 * 返回的 response 的 body 没被动过，调用方照旧读它；被丢弃的重发响应的 body 尽力 cancel 掉。
 */
export async function fetchWithRetry(
  fetchFn: () => Promise<Response>,
  opts: RetryOptions = {},
): Promise<RetryResult> {
  const maxRetries = opts.maxRetries ?? MAX_RETRIES;
  const delays = opts.delaysMs ?? RETRY_DELAYS_MS;
  const now = opts.now ?? (() => performance.now());
  const sleep = opts.sleep ?? defaultSleep;
  const deadlineMs = opts.deadlineMs ?? Number.POSITIVE_INFINITY;
  let retries = 0;
  for (;;) {
    if (opts.signal?.aborted) throw abortError();
    let response: Response;
    try {
      response = await fetchFn();
    } catch (err) {
      if (!isTransientError(err)) throw err;
      if (retries >= maxRetries) throw err;
      const delay = delays[Math.min(retries, delays.length - 1)];
      if (now() + delay > deadlineMs) throw err;
      await sleep(delay, opts.signal);
      retries++;
      continue;
    }
    if (response.ok || !isTransientStatus(response.status)) return { response, retries };
    if (retries >= maxRetries) return { response, retries };
    const delay = delays[Math.min(retries, delays.length - 1)];
    if (now() + delay > deadlineMs) return { response, retries };
    try {
      await (response.body?.cancel?.());
    } catch { /* 丢弃的响应体关不掉也不影响重发 */ }
    await sleep(delay, opts.signal);
    retries++;
  }
}
