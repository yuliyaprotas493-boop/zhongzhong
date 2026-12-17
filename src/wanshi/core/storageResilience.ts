// 跨标签 / 配额 / 诊断日志的纯逻辑层（2026-12-15 壳稳定性续刀）。
// 这里只放可单测的判定与合并，宿主接线在 storage.ts / saveIdb.ts / App.vue。
// 红线：自救只清可弃数据（诊断、日志、阅读位置），绝不碰存档、接口、
// 世界设定、损坏备份、挂起轮——那些是玩家的东西，配额再紧也不许动。

export interface Identified { id: string }

/**
 * 设置整表三方合并：base=本页上次确认的盘上版本，local=本页要写的，
 * disk=此刻盘上的（可能被另一标签改过）。
 * - 本页没改的条目：认盘上的（包括对方删掉）。
 * - 盘上没改的条目：认本页的（包括本页删掉）。
 * - 两边都改了同一条：认本页（用户刚在本页操作），其余条目不受牵连。
 * - 本页删、对方改：保留对方改过的（不丢数据，删除可再做）。
 * 顺序：盘上顺序打底，本页新增的按本页顺序接在后面。
 */
export function mergeById<T extends Identified>(base: readonly T[], local: readonly T[], disk: readonly T[]): T[] {
  const eq = (a: T | undefined, b: T | undefined) =>
    a === b || (a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b));
  const baseById = new Map(base.map(item => [item.id, item]));
  const localById = new Map(local.map(item => [item.id, item]));
  const diskById = new Map(disk.map(item => [item.id, item]));
  const out: T[] = [];
  const seen = new Set<string>();
  const decide = (id: string): T | undefined => {
    const b = baseById.get(id), l = localById.get(id), d = diskById.get(id);
    if (eq(l, b)) return d;               // 本页没动 → 盘上说了算（含对方删除）
    if (eq(d, b)) return l;               // 盘上没动 → 本页说了算（含本页删除）
    if (l === undefined) return d;        // 本页删、对方改 → 留改过的
    return l;                             // 两边都改 → 本页刚操作的那份
  };
  for (const item of disk) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const kept = decide(item.id);
    if (kept) out.push(kept);
  }
  for (const item of local) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    const kept = decide(item.id);
    if (kept) out.push(kept);
  }
  return out;
}

/** 可弃键：诊断/日志/录制/阅读位置。清掉只损失排查材料，不损失玩家数据。 */
const DISPOSABLE_KEYS = [
  'wanshi.reasoning-diag.v1',
  'wanshi.director-log.v1',
  'wanshi.kernel-log.v1',
  'wanshi.replay-recording.v1',
] as const;
const DISPOSABLE_PREFIXES = ['wanshi.reading-position.'] as const;

export interface DisposableStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  removeItem(key: string): void;
}

/** 配额自救：清可弃键（exceptKey 本身不清），返回腾出的字符数。 */
export function evictDisposable(storage: DisposableStorage, exceptKey?: string): number {
  let freed = 0;
  const victims: string[] = [];
  for (const key of DISPOSABLE_KEYS) if (key !== exceptKey) victims.push(key);
  try {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key !== exceptKey && DISPOSABLE_PREFIXES.some(p => key.startsWith(p))) victims.push(key);
    }
  } catch { /* 枚举失败就只清已知键 */ }
  for (const key of victims) {
    try {
      const value = storage.getItem(key);
      if (value !== null) { freed += key.length + value.length; storage.removeItem(key); }
    } catch { /* 单键清不掉不拦其余 */ }
  }
  return freed;
}

export function isQuotaError(error: unknown): boolean {
  return error instanceof Error
    && (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED' || /quota/i.test(error.message));
}

/** UTF-8 字节数（不依赖 TextEncoder，测试环境也能跑）。 */
export function utf8Bytes(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

/**
 * 诊断条目按字节帽裁剪：从最旧的开始丢，直到 JSON 总字节 ≤ cap。
 * 最新一条单独超帽时不丢它（调用方负责截断其大字段），返回 kept 与 dropped。
 */
export function trimEntriesToByteCap<T>(entries: readonly T[], capBytes: number): { kept: T[]; dropped: number } {
  const kept = [...entries];
  let dropped = 0;
  while (kept.length > 1 && utf8Bytes(JSON.stringify(kept)) > capBytes) {
    kept.shift();
    dropped++;
  }
  return { kept, dropped };
}

/** 大文本截断保留头尾，中间明说省略字数，不静默。 */
export function truncateMiddle(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const head = Math.floor(maxChars * 0.6);
  const tail = Math.max(0, maxChars - head - 40);
  const omitted = text.length - head - tail;
  return `${text.slice(0, head)}\n…（诊断截断，省略 ${omitted} 字）…\n${tail ? text.slice(-tail) : ''}`;
}
