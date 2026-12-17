// Tokenizer 在线校准：估算口径不变，用接口真实 usage 按「接口+模型」学比值。
// 只进 token 域守卫，不改字数档、不按模型名分支；身份不含 Key。
import { TOKEN_CALIBRATION_KEY } from '../../text/storageKeys';
import { measuredCapabilityIdentity } from '../measuredCapability';
import type { StorageLike } from './adapters/browserEventStore';

export const TOKEN_CALIBRATION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export interface TokenCalibration { ratioEwma: number; samples: number; updatedAt: number }
type Table = Record<string, TokenCalibration>;

function resolveStorage(provided?: StorageLike | null): StorageLike | null {
  if (provided) return provided;
  try {
    const storage = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') return storage;
  } catch { /* 无存储不校准 */ }
  return null;
}
function readTable(storage: StorageLike | null, now: number): Table {
  try {
    const parsed = storage?.getItem(TOKEN_CALIBRATION_KEY);
    const raw = parsed ? JSON.parse(parsed) : null;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const table: Table = {};
    for (const [identity, value] of Object.entries(raw as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const v = value as Record<string, unknown>;
      if (typeof v.ratioEwma !== 'number' || !Number.isFinite(v.ratioEwma) || v.ratioEwma < 0.3 || v.ratioEwma > 3) continue;
      if (!Number.isSafeInteger(v.samples) || (v.samples as number) < 1) continue;
      if (typeof v.updatedAt !== 'number' || !Number.isFinite(v.updatedAt) || v.updatedAt > now || now - v.updatedAt >= TOKEN_CALIBRATION_TTL_MS) continue;
      table[identity] = { ratioEwma: v.ratioEwma, samples: v.samples as number, updatedAt: v.updatedAt };
    }
    return table;
  } catch { return {}; }
}
export function readTokenCalibration(url: string, model: string, storage?: StorageLike | null, now = Date.now()): TokenCalibration | null {
  return readTable(resolveStorage(storage), now)[measuredCapabilityIdentity(url, model)] ?? null;
}
/** 守卫系数：样本不足不校准；足够后保守侧（×1.08），钳 [0.7,2]，只许更严不突破字数档。 */
export function tokenGuardFactor(url: string, model: string, storage?: StorageLike | null, now = Date.now()): number {
  const item = readTokenCalibration(url, model, storage, now);
  if (!item || item.samples < 3) return 1;
  return Math.min(2, Math.max(0.7, item.ratioEwma * 1.08));
}
export function calibratedTokens(estimatedTokens: number, url: string, model: string, storage?: StorageLike | null, now = Date.now()): number {
  return Math.ceil(Math.max(0, estimatedTokens) * tokenGuardFactor(url, model, storage, now));
}
/** 记录一对估算/实际。带图、估算太小、比值离谱一律拒绝，防假 usage 污染。 */
export function recordTokenCalibration(input: {
  url: string; model: string; estimatedTokens: number; promptTokens?: number; hasImages?: boolean;
}, storage?: StorageLike | null, now = Date.now()): boolean {
  const { estimatedTokens, promptTokens } = input;
  if (input.hasImages || !promptTokens || !Number.isFinite(promptTokens) || promptTokens <= 0) return false;
  if (!Number.isFinite(estimatedTokens) || estimatedTokens < 1000) return false;
  const ratio = promptTokens / estimatedTokens;
  if (!Number.isFinite(ratio) || ratio < 0.3 || ratio > 3) return false;
  const store = resolveStorage(storage);
  if (!store) return false;
  try {
    const table = readTable(store, now);
    const identity = measuredCapabilityIdentity(input.url, input.model);
    const prior = table[identity];
    const alpha = prior ? 0.25 : 1;
    table[identity] = {
      ratioEwma: prior ? prior.ratioEwma * (1 - alpha) + ratio * alpha : ratio,
      samples: (prior?.samples ?? 0) + 1,
      updatedAt: now,
    };
    store.setItem(TOKEN_CALIBRATION_KEY, JSON.stringify(table));
    return true;
  } catch { return false; }
}
