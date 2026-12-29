/** S01 physical snapshot codec. Only kv/saves is the authoritative root.
 * No new Store or second live snapshot. JSON stays the external logical format.
 * All reads/writes below must be within the caller's single IDB transaction.
 * This first cut reduces physical write amplification, NOT full-snapshot CPU.
 */
import type { V2StoreTx } from './saveIdb';
import { secureUuidOrToken } from './random/secure';

export const SNAPSHOT_STORE = 'kv';
export const SNAPSHOT_ROOT = 'saves';
export const SNAPSHOT_RECORD_PREFIX = 'saves-record:v1:';
export const SNAPSHOT_PAGE_MESSAGES = 32;
const FORMAT = 'slot-message-pages-v1';
type Obj = Record<string, unknown>;
interface SlotRef { id: string; messageCount: number | null }
export interface Manifest { format: typeof FORMAT; root: string; slots: SlotRef[]; generation?: string }
export interface Snapshot { json: string | null; root: string | Manifest | null; records: Map<string, string> }
const object = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value);
const prefix = (id: string) => SNAPSHOT_RECORD_PREFIX + JSON.stringify(id) + ':';
const headerKey = (id: string) => prefix(id) + 'header';
const pageKey = (id: string, page: number) => prefix(id) + 'messages:' + page;
const pageCount = (count: number | null) => count === null ? 0 : Math.ceil(count / SNAPSHOT_PAGE_MESSAGES);
const validCount = (count: unknown): count is number | null => count === null || (Number.isSafeInteger(count) && (count as number) >= 0);
const bad = (detail: string): never => { throw new Error('save snapshot incomplete: ' + detail); };

/** Noncanonical raw strings are supported for exact legacy migration/export and
 * old low-level API callers. A canonical host document is always partitioned.
 * Never normalize or silently discard an unknown field or a duplicate slot. */
function partition(json: string): Snapshot {
  let doc: unknown;
  try { doc = JSON.parse(json); } catch { return { json, root: json, records: new Map() }; }
  if (!object(doc) || !Array.isArray(doc.slots) || JSON.stringify(doc) !== json) {
    return { json, root: json, records: new Map() };
  }
  const records = new Map<string, string>();
  const slots: SlotRef[] = [];
  const seen = new Set<string>();
  for (const slot of doc.slots) {
    if (!object(slot) || typeof slot.id !== 'string' || !slot.id || seen.has(slot.id)) bad('invalid or duplicate slot id');
    const id = slot.id as string;
    seen.add(id);
    const messages = object(slot.state) && Array.isArray(slot.state.messages) ? slot.state.messages : null;
    const header = messages === null ? slot : { ...slot, state: { ...(slot.state as Obj), messages: [] } };
    slots.push({ id, messageCount: messages === null ? null : messages.length });
    records.set(headerKey(id), JSON.stringify(header));
    if (messages !== null) for (let i = 0; i < messages.length; i += SNAPSHOT_PAGE_MESSAGES) {
      records.set(pageKey(id, i / SNAPSHOT_PAGE_MESSAGES), JSON.stringify(messages.slice(i, i + SNAPSHOT_PAGE_MESSAGES)));
    }
  }
  return { json, root: { format: FORMAT, root: JSON.stringify({ ...doc, slots: [] }), slots }, records };
}

function parseManifest(raw: unknown): Manifest {
  if (!object(raw) || raw.format !== FORMAT || typeof raw.root !== 'string' || !Array.isArray(raw.slots)) return bad('unknown root format');
  if (raw.generation !== undefined && (typeof raw.generation !== 'string' || !raw.generation)) return bad('invalid generation');
  const seen = new Set<string>();
  for (const entry of raw.slots) {
    if (!object(entry) || typeof entry.id !== 'string' || !entry.id || seen.has(entry.id) || !validCount(entry.messageCount)) return bad('invalid slot directory');
    seen.add(entry.id);
  }
  return raw as unknown as Manifest;
}

// A branch reset touches only the slot's saved fields, never the dialogue pages.
// Verify its identity in the root before using the authoritative header.
export async function readActiveHeaderInTx(tx: V2StoreTx, id: string): Promise<Obj | null> {
  const raw = await tx.get(SNAPSHOT_STORE, SNAPSHOT_ROOT);
  if (raw == null) return null;
  const manifest = typeof raw === 'string' ? null : parseManifest(raw);
  const doc: unknown = JSON.parse(manifest ? manifest.root : raw as string);
  if (!object(doc) || doc.activeId !== id || !Array.isArray(doc.slots)) return null;
  if (!manifest) {
    const matches = doc.slots.filter(s => object(s) && s.id === id);
    return matches.length === 1 ? matches[0] : null;
  }
  if (!manifest.slots.some(slot => slot.id === id && slot.messageCount !== null)) return null;
  const value = await tx.get(SNAPSHOT_STORE, headerKey(id));
  if (typeof value !== 'string') return bad('missing slot header');
  const header: unknown = JSON.parse(value);
  return object(header) && header.id === id ? header : bad('invalid slot header');
}

export async function readSnapshotInTx(tx: V2StoreTx): Promise<Snapshot> {
  const raw = await tx.get(SNAPSHOT_STORE, SNAPSHOT_ROOT);
  if (raw === undefined) return { json: null, root: null, records: new Map() };
  if (typeof raw === 'string') return { json: raw, root: raw, records: new Map() };
  const manifest = parseManifest(raw);
  const root: unknown = JSON.parse(manifest.root);
  if (!object(root) || !Array.isArray(root.slots) || root.slots.length !== 0) return bad('invalid document header');
  const records = new Map<string, string>();
  const get = async (key: string): Promise<string> => {
    const value = await tx.get(SNAPSHOT_STORE, key);
    if (typeof value !== 'string') return bad('missing record ' + key);
    records.set(key, value);
    return value;
  };
  const slots = await Promise.all(manifest.slots.map(async ref => {
    const header = await get(headerKey(ref.id));
    // Bound queued IDB requests even if a corrupted directory claims an
    // enormous page count. The first missing page aborts without allocating
    // an array sized by an untrusted on-disk counter.
    const pages: string[] = [];
    const count = pageCount(ref.messageCount);
    for (let i = 0; i < count; i += 32) {
      pages.push(...await Promise.all(Array.from({ length: Math.min(32, count - i) }, (_, j) => get(pageKey(ref.id, i + j)))));
    }
    const slot: unknown = JSON.parse(header);
    if (!object(slot) || slot.id !== ref.id) return bad('slot identity mismatch');
    if (ref.messageCount === null) {
      if (object(slot.state) && Array.isArray(slot.state.messages)) return bad('unexpected inline messages');
    } else {
      if (!object(slot.state) || !Array.isArray(slot.state.messages) || slot.state.messages.length !== 0) return bad('invalid message header');
      const messages: unknown[] = [];
      for (let i = 0; i < pages.length; i++) {
        const page: unknown = JSON.parse(pages[i]);
        const expected = Math.min(SNAPSHOT_PAGE_MESSAGES, ref.messageCount - i * SNAPSHOT_PAGE_MESSAGES);
        if (!Array.isArray(page) || page.length !== expected) return bad('message page size mismatch');
        messages.push(...page);
      }
      if (messages.length !== ref.messageCount) return bad('message count mismatch');
      slot.state.messages = messages;
    }
    return slot;
  }));
  root.slots = slots;
  return { json: JSON.stringify(root), root: manifest, records };
}

/** Replaces the logical snapshot atomically; byte-exact per-record dirty check.
 * Read/verify all pages before any write. Missing pages must not be healed by
 * overwriting them from a stale client. Deletion and truncation remove obsolete
 * keys in this same transaction; unrelated kv records are never touched. */
export async function replaceSnapshotInTx(tx: V2StoreTx, previous: Snapshot, json: string | null): Promise<Snapshot> {
  if (previous.json === json) return previous;
  const next = json === null ? { json: null, root: null, records: new Map<string, string>() } : partition(json);
  if (next.root !== null && typeof next.root !== 'string') next.root.generation = secureUuidOrToken('snapshot-');
  for (const [key, value] of next.records) {
    if (previous.records.get(key) !== value) await tx.put(SNAPSHOT_STORE, value, key);
  }
  for (const key of previous.records.keys()) {
    if (!next.records.has(key)) await tx.delete(SNAPSHOT_STORE, key);
  }
  if (next.root === null) await tx.delete(SNAPSHOT_STORE, SNAPSHOT_ROOT);
  else if (JSON.stringify(previous.root) !== JSON.stringify(next.root)) await tx.put(SNAPSHOT_STORE, next.root, SNAPSHOT_ROOT);
  return next;
}

export function isSnapshotKey(key: string): boolean {
  return key === SNAPSHOT_ROOT || key.startsWith(SNAPSHOT_RECORD_PREFIX);
}

/** Prepare a narrowly scoped change using already verified logical bytes. All
 * changes outside the selected message page fall back to the full CAS. The
 * generation is only a physical fence, not a domain/branch revision. */
export function preparePageChange(previousJson: string, json: string, manifest: Manifest, slotId: string, index: number) {
  if (!manifest.generation || !Number.isSafeInteger(index) || index < 0) return null;
  const old = partition(previousJson), next = partition(json);
  if (!object(old.root) || !object(next.root)) return null;
  const {generation: _, ...directory} = manifest;
  if (JSON.stringify(old.root) !== JSON.stringify(directory) || JSON.stringify(old.root) !== JSON.stringify(next.root)) return null;
  const ref = manifest.slots.find(s => s.id === slotId);
  if (!ref || ref.messageCount === null || index >= ref.messageCount) return null;
  const key = pageKey(slotId, Math.floor(index / SNAPSHOT_PAGE_MESSAGES));
  const before = old.records.get(key), after = next.records.get(key);
  if (before === undefined || after === undefined || before === after || old.records.size !== next.records.size) return null;
  for (const [k,v] of old.records) if (k !== key && next.records.get(k) !== v) return null;
  return { key, before, after, records: old.records, expected: manifest, next: {...manifest, generation: secureUuidOrToken('snapshot-')} };
}
export type PageChange = NonNullable<ReturnType<typeof preparePageChange>>;
/** Strict production path: compare all previously verified record bytes
 * without reconstructing or parsing history inside the transaction. A keys-
 * only audit was rejected: a present but corrupted cold page could be missed.
 * Keep bounded groups of reads, and never heal a damaged page from memory. */
export async function applyPageChangeInTx(tx: V2StoreTx, change: PageChange): Promise<boolean> {
  const raw = await tx.get(SNAPSHOT_STORE, SNAPSHOT_ROOT);
  if (JSON.stringify(raw) !== JSON.stringify(change.expected)) return false;
  const records = [...change.records];
  for (let i = 0; i < records.length; i += 32) {
    await Promise.all(records.slice(i, i + 32).map(async ([key, expected]) => {
      if (await tx.get(SNAPSHOT_STORE, key) !== expected) bad('changed or missing record ' + key);
    }));
  }
  await tx.put(SNAPSHOT_STORE, change.after, change.key);
  await tx.put(SNAPSHOT_STORE, change.next, SNAPSHOT_ROOT);
  return true;
}

/* —— 快照抢救：严格读失败时逐槽重构，坏一槽不陪葬全档 ——
 * 只读枚举 root + 全部 saves-record 记录；能重构的槽原样交回，
 * 缺页/坏页只截到完整前缀并明示 incomplete，残存原文进导出包。
 * 恢复写必须走物理 CAS（root+全部记录逐字未变才替换），不静默愈合。 */
export interface SalvagedSlot {
  id: string;
  /** 重构出的槽对象（header 坏/缺时为 null，只剩残存原文） */
  slot: Obj | null;
  complete: boolean;
  /** 已抢救消息数 / 目录声称消息数（未知为 null） */
  salvagedMessages: number;
  expectedMessages: number | null;
  problems: string[];
}
export interface SnapshotSalvage {
  rootKind: 'none' | 'legacy-string' | 'manifest' | 'corrupt';
  /** 盘上 root 原值（物理 CAS 对照用） */
  rootRaw: unknown;
  /** 文档头（envelope/activeId 等，slots 已清空）；读不出为 null */
  documentHeader: Obj | null;
  slots: SalvagedSlot[];
  /** 无法归属/无法解析的残存记录 */
  damagedRecords: Array<{ key: string; reason: string }>;
  /** 全部快照记录原文（key → 值），导出与物理 CAS 用 */
  records: Map<string, unknown>;
  /** 严格读是否本可成功（无损坏） */
  complete: boolean;
}

function parseRecordKey(key: string): { id: string; kind: 'header' } | { id: string; kind: 'page'; page: number } | null {
  if (!key.startsWith(SNAPSHOT_RECORD_PREFIX)) return null;
  const rest = key.slice(SNAPSHOT_RECORD_PREFIX.length);
  const m = /^("(?:\\.|[^"\\])*"):(header|messages:(\d+))$/.exec(rest);
  if (!m) return null;
  try {
    const id = JSON.parse(m[1]) as unknown;
    if (typeof id !== 'string' || !id) return null;
    return m[2] === 'header' ? { id, kind: 'header' } : { id, kind: 'page', page: Number(m[3]) };
  } catch { return null; }
}

export async function salvageSnapshotInTx(tx: V2StoreTx): Promise<SnapshotSalvage> {
  const rootRaw = await tx.get(SNAPSHOT_STORE, SNAPSHOT_ROOT);
  const records = new Map<string, unknown>();
  const damagedRecords: SnapshotSalvage['damagedRecords'] = [];

  // 目录（manifest）尽力解析：坏条目跳过并记损，好条目仍给顺序与消息数。
  let manifestRefs: SlotRef[] = [];
  let documentHeader: Obj | null = null;
  let rootKind: SnapshotSalvage['rootKind'] = 'none';
  if (rootRaw === undefined) {
    rootKind = 'none';
  } else if (typeof rootRaw === 'string') {
    rootKind = 'legacy-string';
    try {
      const doc: unknown = JSON.parse(rootRaw);
      if (object(doc) && Array.isArray(doc.slots)) {
        documentHeader = { ...doc, slots: [] };
        const slots: SalvagedSlot[] = [];
        for (const entry of doc.slots) {
          if (object(entry) && typeof entry.id === 'string' && entry.id) {
            const messages = object(entry.state) && Array.isArray(entry.state.messages) ? entry.state.messages.length : 0;
            slots.push({ id: entry.id, slot: entry, complete: true, salvagedMessages: messages, expectedMessages: messages, problems: [] });
          } else {
            damagedRecords.push({ key: SNAPSHOT_ROOT, reason: 'legacy 文档里有形状非法的槽条目' });
          }
        }
        return { rootKind, rootRaw, documentHeader, slots, damagedRecords, records, complete: damagedRecords.length === 0 };
      }
      damagedRecords.push({ key: SNAPSHOT_ROOT, reason: 'legacy 文档不是含 slots 的对象' });
    } catch {
      damagedRecords.push({ key: SNAPSHOT_ROOT, reason: 'legacy 文档 JSON 无法解析' });
    }
    return { rootKind, rootRaw, documentHeader, slots: [], damagedRecords, records, complete: false };
  } else if (object(rootRaw) && rootRaw.format === FORMAT && Array.isArray(rootRaw.slots)) {
    rootKind = 'manifest';
    const seen = new Set<string>();
    for (const entry of rootRaw.slots) {
      if (object(entry) && typeof entry.id === 'string' && entry.id && !seen.has(entry.id) && validCount(entry.messageCount)) {
        seen.add(entry.id);
        manifestRefs.push({ id: entry.id, messageCount: entry.messageCount as number | null });
      } else {
        damagedRecords.push({ key: SNAPSHOT_ROOT, reason: '槽目录有非法或重复条目' });
      }
    }
    if (typeof rootRaw.root === 'string') {
      try {
        const header: unknown = JSON.parse(rootRaw.root);
        if (object(header)) documentHeader = { ...header, slots: [] };
        else damagedRecords.push({ key: SNAPSHOT_ROOT, reason: '文档头不是对象' });
      } catch {
        damagedRecords.push({ key: SNAPSHOT_ROOT, reason: '文档头 JSON 无法解析' });
      }
    } else {
      damagedRecords.push({ key: SNAPSHOT_ROOT, reason: '文档头缺失' });
    }
  } else {
    rootKind = 'corrupt';
    damagedRecords.push({ key: SNAPSHOT_ROOT, reason: 'root 格式无法识别' });
  }

  // 枚举全部快照记录：有 getAllKeys 就全扫（root 坏了也能抢），
  // 没有就退回按目录逐键读（注入后端旧桩）。
  let keys: string[];
  if (typeof tx.getAllKeys === 'function') {
    keys = (await tx.getAllKeys(SNAPSHOT_STORE)).filter(k => k.startsWith(SNAPSHOT_RECORD_PREFIX));
  } else {
    keys = [];
    for (const ref of manifestRefs) {
      keys.push(headerKey(ref.id));
      for (let i = 0; i < pageCount(ref.messageCount); i++) keys.push(pageKey(ref.id, i));
    }
  }
  for (let i = 0; i < keys.length; i += 32) {
    const group = keys.slice(i, i + 32);
    const values = await Promise.all(group.map(k => tx.get(SNAPSHOT_STORE, k)));
    group.forEach((k, j) => { if (values[j] !== undefined) records.set(k, values[j]); });
  }

  const byId = new Map<string, { header?: unknown; pages: Map<number, unknown> }>();
  for (const [key, value] of records) {
    const parsed = parseRecordKey(key);
    if (!parsed) { damagedRecords.push({ key, reason: '记录键无法解析' }); continue; }
    let entry = byId.get(parsed.id);
    if (!entry) { entry = { pages: new Map() }; byId.set(parsed.id, entry); }
    if (parsed.kind === 'header') entry.header = value;
    else entry.pages.set(parsed.page, value);
  }

  const orderedIds = [
    ...manifestRefs.map(r => r.id),
    ...[...byId.keys()].filter(id => !manifestRefs.some(r => r.id === id)).sort(),
  ];
  const slots: SalvagedSlot[] = orderedIds.map(id => {
    const ref = manifestRefs.find(r => r.id === id);
    const entry = byId.get(id) ?? { pages: new Map<number, unknown>() };
    const problems: string[] = [];
    let slot: Obj | null = null;
    if (typeof entry.header === 'string') {
      try {
        const parsed: unknown = JSON.parse(entry.header);
        if (object(parsed) && parsed.id === id) slot = parsed;
        else problems.push('槽头身份不符或形状非法');
      } catch { problems.push('槽头 JSON 无法解析'); }
    } else if (entry.header === undefined) {
      problems.push('槽头记录缺失');
    } else {
      problems.push('槽头记录不是文本');
    }
    const expectedMessages = ref ? ref.messageCount : null;
    let salvagedMessages = 0;
    if (slot) {
      const inline = object(slot.state) && Array.isArray(slot.state.messages) ? slot.state.messages : null;
      if (expectedMessages === null && ref) {
        // 目录说消息内联：header 原样即完整。
        salvagedMessages = inline?.length ?? 0;
        if (object(slot.state) && Array.isArray(slot.state.messages) === false && slot.state !== null && 'messages' in slot.state) {
          problems.push('内联消息形状非法');
        }
      } else {
        const expectedPages = expectedMessages !== null
          ? pageCount(expectedMessages)
          : (entry.pages.size ? Math.max(...entry.pages.keys()) + 1 : 0);
        const messages: unknown[] = [];
        let stopped = false;
        for (let page = 0; page < expectedPages && !stopped; page++) {
          const rawPage = entry.pages.get(page);
          if (rawPage === undefined) { problems.push(`消息第 ${page + 1} 页缺失`); stopped = true; break; }
          if (typeof rawPage !== 'string') { problems.push(`消息第 ${page + 1} 页不是文本`); stopped = true; break; }
          let parsedPage: unknown;
          try { parsedPage = JSON.parse(rawPage); } catch { problems.push(`消息第 ${page + 1} 页 JSON 无法解析`); stopped = true; break; }
          if (!Array.isArray(parsedPage)) { problems.push(`消息第 ${page + 1} 页形状非法`); stopped = true; break; }
          const expectedSize = expectedMessages !== null
            ? Math.min(SNAPSHOT_PAGE_MESSAGES, expectedMessages - page * SNAPSHOT_PAGE_MESSAGES)
            : SNAPSHOT_PAGE_MESSAGES;
          if (parsedPage.length > expectedSize) {
            problems.push(`消息第 ${page + 1} 页条数超出目录，已截到目录数`);
            messages.push(...parsedPage.slice(0, expectedSize));
          } else {
            messages.push(...parsedPage);
            if (parsedPage.length < expectedSize && page < expectedPages - 1) {
              problems.push(`消息第 ${page + 1} 页条数不足，后续页序号不可信，已截断`);
              stopped = true;
            }
          }
        }
        if (!messages.length && inline?.length) {
          // 页全丢但槽头还带着内联消息：抢内联，明示来源异常。
          problems.push('消息页缺失，已改用槽头内联消息抢救');
          salvagedMessages = inline.length;
        } else {
          if (object(slot.state)) slot.state.messages = messages;
          else if (slot.state === null && messages.length) problems.push('槽状态为空但有消息页，消息未挂回');
          salvagedMessages = messages.length;
        }
        if (expectedMessages !== null && salvagedMessages < expectedMessages && !problems.length) {
          problems.push('消息不完整');
        }
      }
    } else {
      // 槽头没了：页还在也只报残存条数，原文进导出包，不拼假槽。
      for (const rawPage of entry.pages.values()) {
        if (typeof rawPage === 'string') {
          try { const p: unknown = JSON.parse(rawPage); if (Array.isArray(p)) salvagedMessages += p.length; } catch { /* 残存原文已在 records */ }
        }
      }
    }
    if (slot && !ref) problems.push('槽目录缺失，完整性未知（尾页可能已丢）');
    return {
      id,
      slot,
      complete: !!slot && !!ref && problems.length === 0
        && (expectedMessages === null || salvagedMessages >= expectedMessages),
      salvagedMessages,
      expectedMessages,
      problems,
    };
  });

  return {
    rootKind,
    rootRaw,
    documentHeader,
    slots,
    damagedRecords,
    records,
    complete: rootKind !== 'corrupt' && damagedRecords.length === 0 && slots.every(s => s.complete),
  };
}

/** 残存导出包：root + 逐槽抢救结果 + 全部记录原文，离线可再抢。 */
export function snapshotSalvageBundle(salvage: SnapshotSalvage): string {
  return JSON.stringify({
    format: 'wanshi-snapshot-salvage-v1',
    exportedAt: new Date().toISOString(),
    rootKind: salvage.rootKind,
    root: salvage.rootRaw ?? null,
    documentHeader: salvage.documentHeader,
    slots: salvage.slots.map(s => ({
      id: s.id, complete: s.complete,
      salvagedMessages: s.salvagedMessages, expectedMessages: s.expectedMessages,
      problems: s.problems, slot: s.slot,
    })),
    damagedRecords: salvage.damagedRecords,
    records: Object.fromEntries(salvage.records),
  }, null, 2);
}

/** 物理对照：root 与全部记录逐字一致才算同一份损坏现场。 */
export function sameSalvageScene(a: SnapshotSalvage, b: SnapshotSalvage): boolean {
  if (JSON.stringify(a.rootRaw ?? null) !== JSON.stringify(b.rootRaw ?? null)) return false;
  if (a.records.size !== b.records.size) return false;
  for (const [key, value] of a.records) {
    if (!b.records.has(key) || JSON.stringify(b.records.get(key)) !== JSON.stringify(value)) return false;
  }
  return true;
}
