// 提示词缩减生产切换前置（2026-12-12）：实验开关供给层，默认关。
// 形态同 mind/appSupply：独立 localStorage 键存 '1' 才开，缺失/坏值/
// 存储抛错一律关（fail-closed）；开关不进存档（设备级实验开关，
// 不是本局世界事实，换档不串、旧档零迁移）。关时供给 undefined、
// withPromptShrinkSupply 同引用返回零新增键，与未接线逐字一致——
// 回滚即关开关，下一轮起回原提示词，无数据迁移、无存档影响。
// 承重创作口径（7174 字）不在缩减面内，文学裁决归绽，本层不碰。

export const PROMPT_SHRINK_ENABLED_KEY = 'wanshi.prompt-shrink.v1';

export interface PromptShrinkStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function resolveStorage(provided?: PromptShrinkStorage | null): PromptShrinkStorage | null {
  if (provided) return provided;
  try {
    const storage = (globalThis as { localStorage?: PromptShrinkStorage }).localStorage;
    if (storage && typeof storage.getItem === 'function'
      && typeof storage.setItem === 'function') return storage;
  } catch { /* 默认关 */ }
  return null;
}

export function isPromptShrinkEnabled(storage?: PromptShrinkStorage | null): boolean {
  try { return resolveStorage(storage)?.getItem(PROMPT_SHRINK_ENABLED_KEY) === '1'; }
  catch { return false; }
}

export function setPromptShrinkEnabled(enabled: boolean, storage?: PromptShrinkStorage | null): boolean {
  try {
    const target = resolveStorage(storage);
    if (!target) return false;
    target.setItem(PROMPT_SHRINK_ENABLED_KEY, enabled ? '1' : '0');
    return true;
  } catch { return false; }
}

export interface PromptShrinkSupply { enabled: true }

/** 关时 undefined；开时 {enabled:true}。信号派生在 prompt 组装处
 * （适配表/风险/公开行动等运行时事实只有那里齐全）。 */
export function buildPromptShrinkSupply(
  storage?: PromptShrinkStorage | null,
): PromptShrinkSupply | undefined {
  return isPromptShrinkEnabled(storage) ? { enabled: true } : undefined;
}

export function withPromptShrinkSupply<T extends object>(
  options: T,
  storage?: PromptShrinkStorage | null,
): T | (T & { promptShrink: PromptShrinkSupply }) {
  if ('promptShrink' in options) return options;
  const supply = buildPromptShrinkSupply(storage);
  return supply ? { ...options, promptShrink: supply } : options;
}
