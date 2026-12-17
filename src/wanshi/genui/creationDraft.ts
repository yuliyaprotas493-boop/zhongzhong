// 创角草稿：玩家填到一半刷新/切页/迟到响应时，表单值不丢。
// 键 = 存档槽 + 世界 + 玩法；只存字段名→值，不存选项（选项随模型内容走）。
// 零静默丢失（U05-FAST 审判 R8）：写盘失败返回 false 明示信号，草稿留本会话
// 内存可读回；调用方必须把失败告诉玩家（刷新会丢），不得静默降级。
import type { InteractionStorage } from './interactionStore';

const PREFIX = 'wanshi.creation.draft.v1';
const MAX_FIELDS = 40;
const MAX_VALUE = 240;

/** 写盘失败时暂存的草稿。diskSnapshot = 失败时盘上原文：盘面后来变了
 * （外部写入/损坏），内存草稿即作废，不遮住盘上新状态。values={} 为删除失败墓碑。 */
const unsavedDrafts = new Map<string, { values: Record<string, string>; diskSnapshot: string | null }>();

export interface CreationDraft {
  values: Record<string, string>;
  at: number;
}

export function creationDraftKey(slotId: string, genreId: string, mechanism?: string): string {
  return `${PREFIX}:${slotId || 'noslot'}:${genreId || 'xianxia'}:${mechanism || '-'}`;
}

/** 该草稿是否未能落盘（只在本会话内存里，刷新即丢）。 */
export function creationDraftUnsaved(key: string): boolean {
  return unsavedDrafts.has(key);
}

function storageOf(injected?: InteractionStorage): InteractionStorage | null {
  if (injected) return injected;
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function sanitize(values: unknown): Record<string, string> {
  if (typeof values !== 'object' || values === null || Array.isArray(values)) return {};
  const out: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(values as Record<string, unknown>)) {
    if (count >= MAX_FIELDS) break;
    if (typeof key !== 'string' || !key) continue;
    const text = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
    out[key] = text.slice(0, MAX_VALUE);
    count += 1;
  }
  return out;
}

export function loadCreationDraft(key: string, storage?: InteractionStorage): Record<string, string> {
  const target = storageOf(storage);
  const unsaved = unsavedDrafts.get(key);
  if (unsaved) {
    // 未落盘的内存草稿是最新一份，优先于盘上旧值；盘面与失败时快照不一致
    // 说明盘上已变化，内存草稿作废，以盘为准。
    let disk: string | null = null;
    try { disk = target?.getItem(key) ?? null; } catch { disk = null; }
    if (target === null || disk === unsaved.diskSnapshot) return { ...unsaved.values };
    unsavedDrafts.delete(key);
  }
  if (target === null) return {};
  try {
    const raw = target.getItem(key);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as Partial<CreationDraft>;
    return sanitize(parsed.values);
  } catch {
    return {};
  }
}

/**
 * 保存创角草稿。返回 true = 已落盘；false = 未落盘（无存储或写盘失败），
 * 草稿保留在本会话内存中，调用方须明示玩家。
 */
export function saveCreationDraft(key: string, values: Record<string, string | number | undefined>, storage?: InteractionStorage, now = Date.now()): boolean {
  const clean = sanitize(values);
  const target = storageOf(storage);
  if (target === null) {
    unsavedDrafts.set(key, { values: clean, diskSnapshot: null });
    return false;
  }
  try {
    if (!Object.keys(clean).length) {
      target.removeItem(key);
      unsavedDrafts.delete(key);
      return true;
    }
    const payload: CreationDraft = { values: clean, at: now };
    target.setItem(key, JSON.stringify(payload));
    unsavedDrafts.delete(key);
    return true;
  } catch {
    let diskSnapshot: string | null = null;
    try { diskSnapshot = target.getItem(key); } catch { diskSnapshot = null; }
    unsavedDrafts.set(key, { values: clean, diskSnapshot });
    return false;
  }
}

/** 清除创角草稿。返回是否确认已清除；删除失败留墓碑，旧草稿不复活。 */
export function clearCreationDraft(key: string, storage?: InteractionStorage): boolean {
  unsavedDrafts.delete(key);
  const target = storageOf(storage);
  if (target === null) return false;
  try {
    target.removeItem(key);
    const remaining = target.getItem(key);
    if (remaining !== null) {
      unsavedDrafts.set(key, { values: {}, diskSnapshot: remaining });
      return false;
    }
    return true;
  } catch {
    let diskSnapshot: string | null = null;
    try { diskSnapshot = target.getItem(key); } catch { diskSnapshot = null; }
    unsavedDrafts.set(key, { values: {}, diskSnapshot });
    return false;
  }
}
