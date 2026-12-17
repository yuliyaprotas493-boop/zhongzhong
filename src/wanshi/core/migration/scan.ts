// M0–M1：槽快照指纹 + 旧记录扫描与确定性回填（第 33 模块迁移策略 §1.4–§1.5）。
// 绑定表口径：能绑的绑（消息/事件/图鉴条目/dash 人物物品 mint w1:；
//   账目/抵押/未了结/卷宗/梯子祖父化保留原 ID）；不能绑的留候选（character 不 mint）；
//   同名多条、形状非法一律隔离，不合并、不丢弃。
// 被隔离的记录从落盘 state 里移出，但原样进报告 quarantine（持久化在槽记录里），
// 不是删除——禁裁剪底线要求的是“数据还在、可查”，不是“坏数据继续留在活 state 里”。
import type { GameState, MigrationMapping, QuarantinedRecord } from '../../types';
import { createStableId } from '../ids/id';
import { backfillMigrationBatch, type LegacySource } from '../ids/legacy';
import { migrateStateDetailed } from '../storage';
import { occurrenceKeyOf } from '../eventLog';
import {
  buildMigrationReport, rollbackForSlot,
  type MigrationReport, type RecordMigrationDetail,
} from '../versioning/migrationReport';
import { sha256Hex } from './fingerprint';
import { sha256Hex as digestText } from '../history/canonical';
import { MIGRATION_VERSION, newReportId, type SlotMigrationPlan } from './types';
import { remapAfterMessageRemoval } from '../messageIdentity';

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function dupNames(names: readonly (string | undefined)[]): Set<string> {
  const seen = new Set<string>();
  const dups = new Set<string>();
  for (const n of names) {
    if (typeof n !== 'string' || !n) continue;
    if (seen.has(n)) dups.add(n);
    else seen.add(n);
  }
  return dups;
}

/**
 * 扫描一个旧槽（slotJson = 整份槽 JSON 字符串），产出迁移计划。
 * 抛错只发生在“根本没法扫”的情况（JSON 不可解析、state 缺失、空槽）；
 * 扫出来的问题一律进 quarantine，不抛错。
 */
export async function scanSlotForMigration(slotId: string, slotJson: string, slotName = '存档'): Promise<SlotMigrationPlan> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(slotJson);
  } catch {
    throw new Error(`slot ${slotId} JSON 不可解析，无法迁移`);
  }
  if (!isRecord(parsed)) throw new Error(`slot ${slotId} 不是一个存档槽对象，无法迁移`);
  const rawState = parsed.state as unknown;
  if (!isRecord(rawState)) throw new Error(`slot ${slotId} 没有可迁移的状态（空槽无需迁移）`);
  const canonicalSaveId = createStableId('save');
  const sourceFingerprint = await digestText(slotJson).catch(() => sha256Hex(slotJson));

  // 形状兜底（migrateStateDetailed）：缺字段补空；坏条目隔离进 quarantined，不静默丢弃（A-9）。
  // JSON.parse above allocated this entire tree locally. No caller owns it.
  const cleaned = rawState as unknown as GameState;
  const { state, quarantined: dropped } = migrateStateDetailed(cleaned);
  const quarantined: QuarantinedRecord[] = [...dropped];
  const decisions: string[] = [
    `祖父化：旧槽 ID ${slotId} 原样保留（legacy-format）；canonicalSaveId=${canonicalSaveId} 仅作跨系统引用，不替换 slot.id。`,
    '基线化：storeId=wanshi，branchId=main，revision=0。',
    '全局 recent / 摘要 / checkpoint 未迁移：非权威草稿，不进权威状态（策略 §1.5）。',
    'character 自由字段无稳定位置，未 mint、未拆分；人物身份绑定留待 C11（策略 §1.5）。',
  ];

  const sources: LegacySource[] = [];
  const sourceMeta: Array<{ kind: string; position: string[] }> = [];
  const mappings: MigrationMapping[] = [];
  const removeMessageAt = new Set<number>();
  const removeEventAt = new Set<number>();
  const removeDashPersonAt = new Set<number>();
  const removeDashItemAt = new Set<number>();
  const removeTujianKeys = new Set<string>();

  // —— 消息：位置 [slotId, 'messages', index]，silent 同样 mint ——
  const messages = Array.isArray(state.messages) ? state.messages : [];
  messages.forEach((m, i) => {
    const pos = [slotId, 'messages', String(i)];
    if (!isRecord(m) || typeof m.role !== 'string' || typeof m.content !== 'string') {
      quarantined.push({ kind: 'message', position: pos, reason: '消息记录形状非法（缺 role/content）', raw: m ?? null });
      removeMessageAt.add(i);
      return;
    }
    sources.push({ kind: 'message', sourceFingerprint, position: pos, migrationVersion: MIGRATION_VERSION, identityKnown: true });
    sourceMeta.push({ kind: 'message', position: pos });
  });

  // —— 事件：位置用 v2 发生键 occurrenceKey（128 位，区分同三元组第二次发生），
  // 不再用 32 位旧 id——异发生同 id 后缀、哈希碰撞都会让两条真事件双映射同一 w1 身份。
  // migrateStateDetailed 已跑 ensureEventLog 回填/消歧发生键；同键仍重复的条目
  // （同发生重复落档）按同名多条口径隔离：首条映射、其余原样进报告，不合并、不双映射。
  const events = Array.isArray(state.eventLog?.events) ? state.eventLog!.events : [];
  const seenOccurrenceKeys = new Set<string>();
  // legacy 别名只在旧 id 唯一时声明：32 位 id 碰撞的两条真事件靠发生键分开映射，
  // 别名非双射不声明（旧引用本就歧义），不让别名冲突把两条都打进隔离。
  const legacyIdCounts = new Map<string, number>();
  {
    const countedKeys = new Set<string>();
    for (const e of events) {
      if (!isRecord(e) || typeof e.id !== 'string' || !e.id || typeof e.kind !== 'string'
        || typeof e.summary !== 'string' || typeof e.turn !== 'number' || typeof e.source !== 'string') continue;
      const k = occurrenceKeyOf(e as { turn: number; kind: string; summary: string; occurrenceKey?: string });
      if (countedKeys.has(k)) continue;
      countedKeys.add(k);
      legacyIdCounts.set(e.id, (legacyIdCounts.get(e.id) ?? 0) + 1);
    }
  }
  events.forEach((e, i) => {
    const pos = [slotId, 'eventLog', String(i)];
    if (!isRecord(e) || typeof e.id !== 'string' || !e.id || typeof e.kind !== 'string' || typeof e.summary !== 'string'
      || typeof e.turn !== 'number' || typeof e.source !== 'string') {
      quarantined.push({ kind: 'event', position: pos, reason: '事件记录形状非法（缺 id/kind/summary/turn/source）', raw: e ?? null });
      removeEventAt.add(i);
      return;
    }
    const occurrenceKey = occurrenceKeyOf(e as { turn: number; kind: string; summary: string; occurrenceKey?: string });
    if (seenOccurrenceKeys.has(occurrenceKey)) {
      quarantined.push({ kind: 'event', position: pos, reason: `事件发生键重复（${occurrenceKey}），同发生多条不合并、不双映射`, raw: e });
      removeEventAt.add(i);
      return;
    }
    seenOccurrenceKeys.add(occurrenceKey);
    const keyPos = [slotId, 'eventLog', occurrenceKey];
    sources.push({ kind: 'event', sourceFingerprint, position: keyPos, migrationVersion: MIGRATION_VERSION, identityKnown: true, ...(legacyIdCounts.get(e.id) === 1 ? { legacyId: e.id } : {}), originalSlotId: slotId });
    sourceMeta.push({ kind: 'event', position: keyPos });
  });

  // —— 图鉴条目：同名多条一律隔离，不合并（策略 §1.5）——
  const entries = isRecord(state.tujian?.entries) ? state.tujian!.entries as Record<string, unknown> : {};
  const entryNames = Object.keys(entries);
  const dupEntryNames = dupNames(entryNames);
  for (const name of entryNames) {
    const pos = [slotId, 'tujian', name];
    const entry = entries[name];
    if (dupEntryNames.has(name)) {
      quarantined.push({ kind: 'entry', position: pos, reason: `图鉴同名多条「${name}」，不合并`, raw: entry ?? null });
      removeTujianKeys.add(name);
      continue;
    }
    if (!isRecord(entry) || entry.name !== name) {
      quarantined.push({ kind: 'entry', position: pos, reason: '图鉴条目形状非法（非对象或 name 与键不符）', raw: entry ?? null });
      removeTujianKeys.add(name);
      continue;
    }
    sources.push({ kind: 'entry', sourceFingerprint, position: pos, migrationVersion: MIGRATION_VERSION, identityKnown: true, originalSlotId: slotId });
    sourceMeta.push({ kind: 'entry', position: pos });
  }

  // —— dash 人物 / 物品：同名两行一律隔离，不合并 ——
  const people = Array.isArray(state.dash?.people) ? state.dash!.people : [];
  const dupPeople = dupNames(people.map(p => (isRecord(p) ? p.name : undefined) as string | undefined));
  people.forEach((p, i) => {
    const name = isRecord(p) ? p.name : undefined;
    const pos = [slotId, 'dash', 'people', String(i), typeof name === 'string' ? name : ''];
    if (!isRecord(p) || typeof name !== 'string' || !name) {
      quarantined.push({ kind: 'person', position: pos, reason: '人物行形状非法（缺 name）', raw: p ?? null });
      removeDashPersonAt.add(i);
      return;
    }
    if (dupPeople.has(name)) {
      quarantined.push({ kind: 'person', position: pos, reason: `人物同名多行「${name}」，不合并`, raw: p });
      removeDashPersonAt.add(i);
      return;
    }
    sources.push({ kind: 'person', sourceFingerprint, position: pos, migrationVersion: MIGRATION_VERSION, identityKnown: true, originalSlotId: slotId });
    sourceMeta.push({ kind: 'person', position: pos });
  });
  const items = Array.isArray(state.dash?.items) ? state.dash!.items : [];
  const dupItems = dupNames(items.map(it => (isRecord(it) ? it.name : undefined) as string | undefined));
  items.forEach((it, i) => {
    const name = isRecord(it) ? it.name : undefined;
    const pos = [slotId, 'dash', 'items', String(i), typeof name === 'string' ? name : ''];
    if (!isRecord(it) || typeof name !== 'string' || !name) {
      quarantined.push({ kind: 'item', position: pos, reason: '物品行形状非法（缺 name）', raw: it ?? null });
      removeDashItemAt.add(i);
      return;
    }
    if (dupItems.has(name)) {
      quarantined.push({ kind: 'item', position: pos, reason: `物品同名多行「${name}」，不合并`, raw: it });
      removeDashItemAt.add(i);
      return;
    }
    sources.push({ kind: 'item', sourceFingerprint, position: pos, migrationVersion: MIGRATION_VERSION, identityKnown: true, originalSlotId: slotId });
    sourceMeta.push({ kind: 'item', position: pos });
  });

  // —— 确定性回填（复用 C3，不重写）——
  const results = await backfillMigrationBatch(sources);
  results.forEach((r, i) => {
    const meta = sourceMeta[i];
    if (r.status === 'mapped') {
      mappings.push({ kind: meta.kind, position: meta.position, id: r.id, fullHash: r.fullHash, ...(r.sourceAlias ? { sourceAlias: r.sourceAlias } : {}) });
    } else {
      quarantined.push({ kind: meta.kind, position: meta.position, reason: r.reason, raw: r.source });
    }
  });

  // —— 祖父化：原 ID 即稳定 ID，不 mint ——
  const ledgerEntries = Array.isArray(state.ledger?.entries) ? state.ledger!.entries : [];
  ledgerEntries.forEach((e, i) => {
    if (isRecord(e) && typeof e.id === 'string' && e.id) {
      mappings.push({ kind: 'ledger', position: [slotId, 'ledger', String(i)], id: e.id, grandfathered: true });
    }
  });
  const ledgerPending = Array.isArray(state.ledger?.pending) ? state.ledger!.pending : [];
  ledgerPending.forEach((e, i) => {
    if (isRecord(e) && typeof e.id === 'string' && e.id) {
      mappings.push({ kind: 'ledger-pending', position: [slotId, 'ledger', 'pending', String(i)], id: e.id, grandfathered: true });
    }
  });
  const pledges = Array.isArray(state.pledges) ? state.pledges : [];
  pledges.forEach((p, i) => {
    if (isRecord(p) && typeof p.id === 'string' && p.id) {
      mappings.push({ kind: 'pledge', position: [slotId, 'pledges', String(i)], id: p.id, grandfathered: true });
    }
  });
  const openItems = Array.isArray(state.openItems) ? state.openItems : [];
  openItems.forEach((it, i) => {
    if (isRecord(it) && typeof it.id === 'number') {
      mappings.push({ kind: 'openItem', position: [slotId, 'openItems', String(i)], id: `openItem:${it.id}`, grandfathered: true });
    }
  });
  const chronicle = isRecord(state.chronicle) ? state.chronicle as Record<string, unknown> : {};
  for (const book of Object.keys(chronicle)) {
    mappings.push({ kind: 'chronicle', position: [slotId, 'chronicle', book], id: book, grandfathered: true });
  }
  const ladders = isRecord(state.tujian?.ladders) ? state.tujian!.ladders as Record<string, unknown> : {};
  for (const name of Object.keys(ladders)) {
    mappings.push({ kind: 'ladder', position: [slotId, 'tujian', 'ladder', name], id: name, grandfathered: true });
  }

  // —— 被隔离的记录移出落盘 state（原样在报告 quarantine 里，可查）——
  if (removeMessageAt.size) { remapAfterMessageRemoval(state, removeMessageAt); state.messages = messages.filter((_, i) => !removeMessageAt.has(i)); }
  if (removeEventAt.size && state.eventLog) state.eventLog.events = events.filter((_, i) => !removeEventAt.has(i));
  if (removeTujianKeys.size && state.tujian) {
    for (const k of removeTujianKeys) delete (state.tujian.entries as Record<string, unknown>)[k];
  }
  if (removeDashPersonAt.size && state.dash) state.dash.people = people.filter((_, i) => !removeDashPersonAt.has(i));
  if (removeDashItemAt.size && state.dash) state.dash.items = items.filter((_, i) => !removeDashItemAt.has(i));

  if (quarantined.length) {
    decisions.push(`隔离 ${quarantined.length} 条记录：原样保留在迁移报告里，可查，不合并、不丢弃。`);
  }
  decisions.push('扫描范围：messages / eventLog / tujian entries / dash people+items mint；ledger / pledges / openItems / chronicle / ladders 祖父化；decisions 与未列字段随 state 原样携带。');

  // —— C16 记录级报告：每条原始记录都有明细，条数对得上（防裁剪）——
  const details: RecordMigrationDetail[] = [
    ...mappings.map(m => ({
      recordKind: m.kind, recordId: m.id,
      bucket: (m.grandfathered ? 'unchanged' : 'migrated') as 'unchanged' | 'migrated',
      fromVersion: null, toVersion: MIGRATION_VERSION, unresolved: [],
    })),
    ...quarantined.map(q => ({
      recordKind: q.kind, recordId: q.position.join('/'),
      bucket: 'needsReview' as const,
      fromVersion: null, toVersion: null, reason: q.reason, unresolved: [],
    })),
  ];
  if (isRecord(state.character) && Object.keys(state.character).length) {
    details.push({
      recordKind: 'character', recordId: slotId, bucket: 'needsReview' as const,
      fromVersion: null, toVersion: null, reason: 'character 自由字段无稳定位置，未绑定，留待 C11', unresolved: [],
    });
  }
  const report: MigrationReport = buildMigrationReport({    sourceName: slotId, sourceFormat: 'wanshi.saves.v1',
    slots: [{
      slotId,
      records: details,
      rollback: rollbackForSlot(slotId, `idb-backup:${slotId}`),
      originalRecordCount: details.length,
    }],
  });

  return {
    slotId, slotName, slotJson, sourceFingerprint, canonicalSaveId,
    state, mappings, quarantined, decisions, report,
    reportId: newReportId(),
  };
}
