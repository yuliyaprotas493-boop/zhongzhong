// 每个存档槽只保留一段已采用的摘要，以原消息前缀的指纹识别读档或分叉。
interface SummaryCheckpoint {
  end: number;
  digest: string;
  model: string;
  genre: string | undefined;
  summary: string;
}

async function prefixDigest(history: object[], end: number): Promise<string> {
  const input = new TextEncoder().encode(JSON.stringify(history.slice(0, end)));
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

const storageKey = (slot: string) => 'wanshi.compaction.v2.' + slot;

export async function loadCheckpoint(slot: string, model: string, genre: string | undefined, history: object[], maxEnd: number): Promise<SummaryCheckpoint | null> {
  try {
    const item = JSON.parse(localStorage.getItem(storageKey(slot)) || 'null');
    if (!item || item.model !== model || item.genre !== genre || typeof item.summary !== 'string' ||
        !Number.isSafeInteger(item.end) || item.end <= 0 || item.end > maxEnd) return null;
    return item.digest === await prefixDigest(history, item.end) ? item : null;
  } catch { return null; }
}

/** 存检查点：返回是否真的存上了（批 E：存不上时调用方记 persistence 码；已组装的请求仍可使用摘要）。 */
export async function saveCheckpoint(slot: string, model: string, genre: string | undefined, history: object[], end: number, summary: string): Promise<boolean> {
  try {
    const checkpoint: SummaryCheckpoint = { model, genre, end, summary, digest: await prefixDigest(history, end) };
    localStorage.setItem(storageKey(slot), JSON.stringify(checkpoint));
    return true;
  } catch { return false; }
}
