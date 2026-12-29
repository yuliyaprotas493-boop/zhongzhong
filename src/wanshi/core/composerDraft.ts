// 输入框草稿管理：按存档槽隔离，输入即存，刷新恢复。
// 零静默丢失（U05-FAST 审判 R6–R7）：纯空白也是玩家已输入的内容，原样保存；
// 只有真正空字符串才清除。写盘失败（配额/隐私模式）返回 false 明示信号，
// 同时把草稿留在本会话内存里可读回——调用方必须把失败告诉玩家（刷新会丢）。
import { store } from './storage';

const DRAFT_KEY_PREFIX = 'wanshi.composer.draft.';
const HISTORY_KEY_PREFIX = 'wanshi.composer.history.';
const MAX_HISTORY_ITEMS = 50;

/** 写盘失败时暂存的草稿。diskSnapshot = 失败时盘上原值：盘面后来变了
 * （外部写入/损坏），内存草稿即作废，不遮住盘上新状态。text='' 为删除失败墓碑。 */
const unsavedDrafts = new Map<string, { text: string; diskSnapshot: string | null }>();

export function draftKeyForSlot(slotId: string): string {
  return `${DRAFT_KEY_PREFIX}${slotId}`;
}

export function historyKeyForSlot(slotId: string): string {
  return `${HISTORY_KEY_PREFIX}${slotId}`;
}

/** 该槽草稿是否未能落盘（只在本会话内存里，刷新即丢）。 */
export function draftUnsaved(slotId: string): boolean {
  return unsavedDrafts.has(slotId);
}

/** 读取草稿：未落盘的内存草稿是最新一份，优先于盘上旧值；
 * 但盘面与失败时快照不一致说明盘上已变化，内存草稿作废，以盘为准。 */
export function readDraft(slotId: string): string {
  if (!slotId) return '';
  let disk: string | null = null;
  try {
    disk = store.get(draftKeyForSlot(slotId));
  } catch {
    disk = null;
  }
  const unsaved = unsavedDrafts.get(slotId);
  if (unsaved) {
    if (disk === unsaved.diskSnapshot) return unsaved.text;
    unsavedDrafts.delete(slotId);
  }
  return disk ?? '';
}

/**
 * 保存草稿。返回 true = 已落盘；false = 未落盘（无槽位或写盘失败），
 * 草稿保留在本会话内存中，调用方须明示玩家。空字符串 = 玩家主动清空；
 * 纯空白不是清空，原样保存。
 */
export function saveDraft(slotId: string, text: string): boolean {
  if (!slotId) return false;
  if (text === '') return clearDraft(slotId);
  let persisted = false;
  try {
    persisted = store.set(draftKeyForSlot(slotId), text);
  } catch {
    persisted = false;
  }
  if (persisted) {
    unsavedDrafts.delete(slotId);
    return true;
  }
  let diskSnapshot: string | null = null;
  try { diskSnapshot = store.get(draftKeyForSlot(slotId)); } catch { diskSnapshot = null; }
  unsavedDrafts.set(slotId, { text, diskSnapshot });
  return false;
}

/** 清除草稿。返回是否确认盘上已无此草稿；删除失败留墓碑，旧草稿不复活。 */
export function clearDraft(slotId: string): boolean {
  if (!slotId) return false;
  unsavedDrafts.delete(slotId);
  try {
    store.del(draftKeyForSlot(slotId));
  } catch {
    // 下面用读回核实，不靠异常判断。
  }
  let remaining: string | null = null;
  try {
    remaining = store.get(draftKeyForSlot(slotId));
  } catch {
    remaining = null;
  }
  if (remaining !== null && remaining !== '') {
    unsavedDrafts.set(slotId, { text: '', diskSnapshot: remaining });
    return false;
  }
  return true;
}

/** 仅在空档开局成功换 ID 后调用。新稿未落盘、另一页已改稿时不删原稿。 */
export function transferOpeningDraft(from: string, to: string, text: string): boolean {
  if (!from || !to || from === to || !text) return true;
  if (readDraft(to) || !saveDraft(to, text)) return false;
  return readDraft(from) !== text || clearDraft(from);
}

/** 历史落盘解析：旧档裸数组照读、未列不猜数；新档仅在发生过
 * 裁剪时写信封 {items, trimmed}。坏计数只剥计数、不丢条目。 */
function parseHistory(slotId: string): { items: string[]; trimmed: number } {
  if (!slotId) return { items: [], trimmed: 0 };
  try {
    const json = store.get(historyKeyForSlot(slotId));
    if (!json) return { items: [], trimmed: 0 };
    const parsed: unknown = JSON.parse(json);
    const strings = (value: unknown): string[] => Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string') : [];
    if (Array.isArray(parsed)) return { items: strings(parsed), trimmed: 0 };
    if (parsed && typeof parsed === 'object') {
      const record = parsed as { items?: unknown; trimmed?: unknown };
      const trimmed = Number.isSafeInteger(record.trimmed) && (record.trimmed as number) > 0
        ? (record.trimmed as number) : 0;
      return { items: strings(record.items), trimmed };
    }
    return { items: [], trimmed: 0 };
  } catch {
    return { items: [], trimmed: 0 };
  }
}

/** 读取历史输入 */
export function readHistory(slotId: string): string[] {
  return parseHistory(slotId).items;
}

/** REPORT-273：历史分页面——shown+omitted=曾入册全量，只报数
 * 不报被裁内容；展示待外壳解冻，旧档已裁规模不可知不猜。 */
export function readHistoryPage(slotId: string): { items: string[]; total: number; omitted: number } {
  const { items, trimmed } = parseHistory(slotId);
  return { items, total: items.length + trimmed, omitted: trimmed };
}

/** 添加到历史（去重，最新的在前）。返回是否落盘，失败不静默。
 * 超帽裁掉的最旧条目累计计入 trimmed 落档，不再静默消失；
 * 恰帽及以下仍写裸数组，落盘形状逐字不变。 */
export function addToHistory(slotId: string, text: string): boolean {
  if (!slotId || !text.trim()) return false;
  try {
    const { items, trimmed } = parseHistory(slotId);
    const full = [text, ...items.filter(item => item !== text)];
    const updated = full.slice(0, MAX_HISTORY_ITEMS);
    const nextTrimmed = trimmed + (full.length - updated.length);
    return store.set(historyKeyForSlot(slotId), JSON.stringify(
      nextTrimmed > 0 ? { items: updated, trimmed: nextTrimmed } : updated));
  } catch {
    return false;
  }
}

/** 清除历史。返回是否确认已清除。 */
export function clearHistory(slotId: string): boolean {
  if (!slotId) return false;
  try {
    store.del(historyKeyForSlot(slotId));
    return store.get(historyKeyForSlot(slotId)) === null;
  } catch {
    return false;
  }
}
