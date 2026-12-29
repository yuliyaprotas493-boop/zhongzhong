// 消息引用系统：结构化引用（消息ID/索引+摘录），草稿按槽保存
import { store } from './storage';

const QUOTE_KEY_PREFIX = 'wanshi.composer.quote.';
export const QUOTE_LIMIT = 200;
export function quoteExcerpt(text: string): string {
  return text.trim().slice(0, QUOTE_LIMIT).replace(/[\uD800-\uDBFF]$/u, '');
}

/** 消息引用：关联消息定位+摘录内容 */
export interface MessageQuote {
  /** 消息组 ID */
  groupId: number;
  /** New drafts pin the source revision, not a transient rendered group id. */
  messageId?: string;
  /** 消息下标（messages 数组索引） */
  messageIndex: number;
  /** 段落下标（blocks 数组索引，可选） */
  blockIndex?: number;
  /** 摘录内容（玩家选中的文字） */
  excerpt: string;
  /** 创建时间戳 */
  at: number;
}

/** 草稿引用键：每槽一个 */
function quoteKeyForSlot(slotId: string): string {
  return `${QUOTE_KEY_PREFIX}${slotId}`;
}

/** 读取草稿引用 */
export function quoteForMessages(quote:MessageQuote|null, messages:readonly {id?:string}[]):MessageQuote|null {
  if (!quote || !Number.isSafeInteger(quote.messageIndex) || quote.messageIndex<0) return null;
  const at=quote.messageIndex;
  if (quote.messageId && messages[at]?.id!==quote.messageId) {
    const moved=messages.findIndex(m=>m.id===quote.messageId);
    return moved<0 ? null : {...quote,messageIndex:moved};
  }
  return messages[at] ? quote : null;
}

export function readDraftQuote(slotId: string): MessageQuote | null {
  if (!slotId) return null;
  try {
    const json = store.get(quoteKeyForSlot(slotId));
    if (!json) return null;
    const parsed = JSON.parse(json);
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.groupId !== 'number' || typeof parsed.messageIndex !== 'number') return null;
    if (typeof parsed.excerpt !== 'string' || !parsed.excerpt.trim()) return null;
    return parsed as MessageQuote;
  } catch {
    return null;
  }
}

/** 保存草稿引用 */
export function saveDraftQuote(slotId: string, quote: MessageQuote): boolean {
  if (!slotId) return false;
  try {
    return store.set(quoteKeyForSlot(slotId), JSON.stringify(quote));
  } catch {
    return false;
  }
}

/** 清除草稿引用 */
export function clearDraftQuote(slotId: string): void {
  if (!slotId) return;
  try {
    store.del(quoteKeyForSlot(slotId));
  } catch {
    // 静默失败
  }
}

/** 消息收藏/线索标记 */
export interface MessageBookmark {
  /** 唯一 ID：groupId-messageIndex-blockIndex */
  id: string;
  /** 消息组 ID */
  groupId: number;
  /** 消息下标 */
  messageIndex: number;
  /** 段落下标（可选） */
  blockIndex?: number;
  /** 摘录内容 */
  excerpt: string;
  /** 类型：收藏 or 线索 */
  kind: 'favorite' | 'clue';
  /** 创建时间戳 */
  at: number;
}

const BOOKMARK_KEY_PREFIX = 'wanshi.bookmarks.';

/** 获取存档槽的书签键 */
export function bookmarkKeyForSlot(slotId: string): string {
  return `${BOOKMARK_KEY_PREFIX}${slotId}`;
}

/** 生成书签 ID */
export function makeBookmarkId(groupId: number, messageIndex: number, blockIndex?: number): string {
  return blockIndex !== undefined ? `${groupId}-${messageIndex}-${blockIndex}` : `${groupId}-${messageIndex}`;
}

/** 读取所有书签 */
export function readBookmarks(slotId: string): MessageBookmark[] {
  return slotId ? parseBookmarks(store.get(bookmarkKeyForSlot(slotId))) : [];
}
function parseBookmarks(json: string | null): MessageBookmark[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((item): item is MessageBookmark => {
      return item && typeof item === 'object'
        && typeof item.id === 'string'
        && typeof item.groupId === 'number'
        && typeof item.messageIndex === 'number'
        && typeof item.excerpt === 'string'
        && (item.kind === 'favorite' || item.kind === 'clue')
        && typeof item.at === 'number';
    }) : [];
  } catch {
    return [];
  }
}

/** 只供呈现层使用，更新时按实际内容失效；写路径仍以存储为准。 */
export function createBookmarkIndex() {
  let previous: string | null = null;
  const kinds = new Map<string,MessageBookmark['kind']>();
  return (slotId: string): ReadonlyMap<string,MessageBookmark['kind']> => {
    const source = slotId ? store.get(bookmarkKeyForSlot(slotId)) : null;
    if (source !== previous) {
      previous = source;
      kinds.clear();
      // 历史重复数据和原 find 一致：首个有效条目优先。
      for (const {id,kind} of parseBookmarks(source)) if (!kinds.has(id)) kinds.set(id,kind);
    }
    return kinds;
  };
}

/** 保存书签 */
export function saveBookmark(slotId: string, bookmark: MessageBookmark): void {
  if (!slotId) return;
  try {
    const bookmarks = readBookmarks(slotId);
    // 去重：相同 ID 的只保留最新
    const filtered = bookmarks.filter(item => item.id !== bookmark.id);
    const updated = [...filtered, bookmark];
    store.set(bookmarkKeyForSlot(slotId), JSON.stringify(updated));
  } catch {
    // 静默失败
  }
}

/** 删除书签 */
export function deleteBookmark(slotId: string, bookmarkId: string): void {
  if (!slotId) return;
  try {
    const bookmarks = readBookmarks(slotId);
    const filtered = bookmarks.filter(item => item.id !== bookmarkId);
    if (filtered.length === bookmarks.length) return; // 未找到，无需更新
    store.set(bookmarkKeyForSlot(slotId), JSON.stringify(filtered));
  } catch {
    // 静默失败
  }
}

/** 检查书签是否存在 */
export function hasBookmark(slotId: string, bookmarkId: string, kind?: 'favorite' | 'clue'): boolean {
  const bookmarks = readBookmarks(slotId);
  const found = bookmarks.find(item => item.id === bookmarkId);
  if (!found) return false;
  if (kind && found.kind !== kind) return false;
  return true;
}
