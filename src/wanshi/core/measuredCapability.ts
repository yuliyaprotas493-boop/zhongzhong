// 模型适配层 · 实测能力档案落盘（2026-12-15，承 D1 工具标记）。
// 接口严格证据拒绝某个可选字段（工具 / auto 选择 / reasoning_effort / stream_options 用量回传）、
// 摘掉重发成功、且整轮被接受保存后，才按「接口地址 + 模型」记下；之后同接口同模型
// 直接不发该字段，不再每轮白吃一次 400。记录带时间戳、7 天过期：接口后来支持了
// 最多一周后自动重新探一次，不永久锁死，强模型不被最低兼容长期限制。
// 身份只含接口地址与模型名，绝不含 API Key。地址去尾斜杠免得同接口两种写法记两份。
import { MEASURED_CAPABILITY_KEY, TOOL_SUPPORT_KEY } from '../text/storageKeys';
import type { StorageLike } from './kernel/adapters/browserEventStore';

export type MeasuredCapabilityField = 'toolUse' | 'autoToolChoice' | 'reasoningEffort' | 'streamUsage';
export const MEASURED_CAPABILITY_FIELDS: readonly MeasuredCapabilityField[] = ['toolUse', 'autoToolChoice', 'reasoningEffort', 'streamUsage'];
export const MEASURED_CAPABILITY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

type MeasuredRecord = Partial<Record<MeasuredCapabilityField, number>>;
type MeasuredTable = Record<string, MeasuredRecord>;

function resolveStorage(provided?: StorageLike | null): StorageLike | null {
  if (provided) return provided;
  try {
    const storage = (globalThis as unknown as { localStorage?: StorageLike }).localStorage;
    if (storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function') return storage;
  } catch { /* 无存储时不记，行为与改前一致 */ }
  return null;
}

export function measuredCapabilityIdentity(url: string, model: string): string {
  return `${String(url || '').trim().replace(/\/+$/, '')}|${String(model || '').trim()}`;
}

function readTable(storage: StorageLike | null): MeasuredTable {
  try {
    const raw = storage?.getItem(MEASURED_CAPABILITY_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const table: MeasuredTable = {};
    for (const [identity, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
      const record: MeasuredRecord = {};
      for (const field of MEASURED_CAPABILITY_FIELDS) {
        const at = (value as Record<string, unknown>)[field];
        if (typeof at === 'number' && Number.isFinite(at)) record[field] = at;
      }
      if (Object.keys(record).length) table[identity] = record;
    }
    return table;
  } catch { return {}; }
}

/** 旧工具标记表（D1）：{ 身份: 时间戳 }，只读迁移进新档案的 toolUse。 */
function readLegacyToolMarks(storage: StorageLike | null): Record<string, number> {
  try {
    const raw = storage?.getItem(TOOL_SUPPORT_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const marks: Record<string, number> = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === 'number' && Number.isFinite(value)) marks[key] = value;
    }
    return marks;
  } catch { return {}; }
}

function prune(table: MeasuredTable, now: number): void {
  for (const [identity, record] of Object.entries(table)) {
    for (const field of MEASURED_CAPABILITY_FIELDS) {
      const at = record[field];
      if (at !== undefined && (at > now || now - at >= MEASURED_CAPABILITY_TTL_MS)) delete record[field]; // 未来时间戳（时钟回拨）不算有效，免锁死
    }
    if (!Object.keys(record).length) delete table[identity];
  }
}

/** 读某接口+模型未过期的实测记录（字段 → 记下时间）；旧工具标记一并认。 */
export function readMeasuredCapabilities(
  url: string, model: string, storage?: StorageLike | null, now = Date.now(),
): MeasuredRecord {
  const store = resolveStorage(storage);
  const identity = measuredCapabilityIdentity(url, model);
  const record: MeasuredRecord = { ...readTable(store)[identity] };
  const legacyToolAt = readLegacyToolMarks(store)[identity];
  if (legacyToolAt !== undefined && (record.toolUse === undefined || legacyToolAt > record.toolUse)) {
    record.toolUse = legacyToolAt;
  }
  for (const field of MEASURED_CAPABILITY_FIELDS) {
    const at = record[field];
    if (at !== undefined && (at > now || now - at >= MEASURED_CAPABILITY_TTL_MS)) delete record[field]; // 未来时间戳（时钟回拨）不算有效，免锁死
  }
  return record;
}

export function isMeasuredUnsupported(
  url: string, model: string, field: MeasuredCapabilityField, storage?: StorageLike | null, now = Date.now(),
): boolean {
  return readMeasuredCapabilities(url, model, storage, now)[field] !== undefined;
}

/** 记下实测不支持（调用方须已确认严格证据 + 重发成功 + 整轮接受）。 */
export function markMeasuredUnsupported(
  url: string, model: string, fields: readonly MeasuredCapabilityField[], storage?: StorageLike | null, now = Date.now(),
): void {
  const store = resolveStorage(storage);
  if (!store || !fields.length) return;
  try {
    const identity = measuredCapabilityIdentity(url, model);
    const table = readTable(store);
    prune(table, now);
    const record: MeasuredRecord = { ...table[identity] };
    // 旧工具标记迁进新档案后删旧条目，免得清除新档案后旧标记复活。
    const legacy = readLegacyToolMarks(store);
    const legacyToolAt = legacy[identity];
    if (legacyToolAt !== undefined) {
      if (legacyToolAt <= now && now - legacyToolAt < MEASURED_CAPABILITY_TTL_MS
        && (record.toolUse === undefined || legacyToolAt > record.toolUse)) record.toolUse = legacyToolAt;
      delete legacy[identity];
      store.setItem(TOOL_SUPPORT_KEY, JSON.stringify(legacy));
    }
    for (const field of fields) record[field] = now;
    table[identity] = record;
    store.setItem(MEASURED_CAPABILITY_KEY, JSON.stringify(table));
  } catch { /* 写不进就不记，本轮降级照常 */ }
}

/** 清除某接口+模型的一项实测记录（用户亲手声明「有」时用，用户的话压过旧标记）。 */
export function clearMeasuredField(
  url: string, model: string, field: MeasuredCapabilityField, storage?: StorageLike | null,
): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const identity = measuredCapabilityIdentity(url, model);
    const table = readTable(store);
    if (table[identity]?.[field] !== undefined) {
      delete table[identity][field];
      if (!Object.keys(table[identity]).length) delete table[identity];
      store.setItem(MEASURED_CAPABILITY_KEY, JSON.stringify(table));
    }
    if (field === 'toolUse') {
      const legacy = readLegacyToolMarks(store);
      if (identity in legacy) {
        delete legacy[identity];
        store.setItem(TOOL_SUPPORT_KEY, JSON.stringify(legacy));
      }
    }
  } catch { /* 清不掉就不清，7 天过期兜底 */ }
}

/** 清除某接口+模型的全部实测记录（含旧工具标记），下轮重新探针。 */
export function clearMeasuredCapabilities(url: string, model: string, storage?: StorageLike | null): void {
  const store = resolveStorage(storage);
  if (!store) return;
  try {
    const identity = measuredCapabilityIdentity(url, model);
    const table = readTable(store);
    if (identity in table) {
      delete table[identity];
      store.setItem(MEASURED_CAPABILITY_KEY, JSON.stringify(table));
    }
    const legacy = readLegacyToolMarks(store);
    if (identity in legacy) {
      delete legacy[identity];
      store.setItem(TOOL_SUPPORT_KEY, JSON.stringify(legacy));
    }
  } catch { /* 清不掉就不清，7 天过期兜底 */ }
}
