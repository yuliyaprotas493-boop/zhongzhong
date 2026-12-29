/**
 * 阅读位置持久化
 * 按存档槽持久化锚点，切页/重开存档时恢复
 */

import type { ScrollAnchor } from './anchoring';
import { READING_POSITION_PREFIX } from '../text/storageKeys';

export interface PersistedPosition {
  /** 锚点信息 */
  anchor: ScrollAnchor | null;
  /** 记录时间戳 */
  timestamp: number;
}

/**
 * 保存阅读位置
 */
export function saveReadingPosition(slotId: string, anchor: ScrollAnchor | null): void {
  const key = READING_POSITION_PREFIX + slotId;
  if (!anchor) {
    try { localStorage.removeItem(key); } catch { /* 隐私模式下访问本身可抛 */ }
    return;
  }

  const position: PersistedPosition = {
    anchor,
    timestamp: Date.now(),
  };

  try {
    localStorage.setItem(key, JSON.stringify(position));
  } catch {
    // 存储失败静默忽略（可能配额已满）
  }
}

/**
 * 读取阅读位置
 */
export function loadReadingPosition(slotId: string): ScrollAnchor | null {
  const key = READING_POSITION_PREFIX + slotId;
  let raw: string | null;
  try { raw = localStorage.getItem(key); } catch { return null; }
  if (!raw) return null;
  try {
    const position: PersistedPosition = JSON.parse(raw);
    if (!position || typeof position !== 'object' || typeof position.timestamp !== 'number'
      || !position.anchor || typeof position.anchor !== 'object') return null;
    if (Date.now() - position.timestamp > 7 * 24 * 60 * 60 * 1000) {
      try { localStorage.removeItem(key); } catch { /* ignore */ }
      return null;
    }
    const { anchor } = position;
    // A partial or damaged bookmark must never issue an invalid seek. Keep
    // legacy offsets readable but do not treat null as coordinate zero.
    if (!Number.isFinite(position.timestamp) || !Number.isFinite(anchor.viewportOffset) ||
        (anchor.groupOffset !== undefined && !Number.isFinite(anchor.groupOffset)) ||
        (typeof anchor.id !== 'string' && typeof anchor.id !== 'number')) return null;
    return anchor;
  } catch {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
    return null;
  }
}

/**
 * 清除阅读位置
 */
export function clearReadingPosition(slotId: string): void {
  const key = READING_POSITION_PREFIX + slotId;
  try { localStorage.removeItem(key); } catch { /* ignore */ }
}
