import { MINIMAL_MODE_KEY } from '../text/storageKeys';
import { BARE_RETRY_CONTRACT, OPENING_CONTRACT } from '../text/fallbackPrompt';
import type { StorageLike } from './kernel/adapters/browserEventStore';

function resolveStorage(provided?: StorageLike | null): StorageLike | null {
  if (provided) return provided;
  try {
    const storage = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') return storage;
  } catch { /* 默认关闭 */ }
  return null;
}

export function isMinimalModeEnabled(storage?: StorageLike | null): boolean {
  try { return resolveStorage(storage)?.getItem(MINIMAL_MODE_KEY) === '1'; }
  catch { return false; }
}

export function setMinimalModeEnabled(enabled: boolean, storage?: StorageLike | null): void {
  try { resolveStorage(storage)?.setItem(MINIMAL_MODE_KEY, enabled ? '1' : '0'); }
  catch { /* 无法写入时保持默认读取行为 */ }
}

export function minimalModeContract(current: string, phase: string, isRetry: boolean, lifeRounds: number, enabled: boolean): string {
  if (!enabled || phase !== 'life') return current;
  return !isRetry && lifeRounds === 0 ? OPENING_CONTRACT : BARE_RETRY_CONTRACT;
}
