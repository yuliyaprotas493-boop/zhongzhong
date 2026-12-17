// U05-FAST 迁移军团：旧协议只读导入转换器。
// 红线：零历史权限复活 / 零静默存档损坏。
// - 历史消息原文逐字保留，转换器绝不改写 content；
// - 历史回执（interactive / compositions）只是“当时提交过什么”的记录，
//   永远不构成当前轮的能力授权：注入的 allowedIntents / capabilities /
//   capabilityGrants / intent / action / token 等字段一律剥除并留痕；
// - 旧块（[定] finalize 等）转成只读历史呈现，actionable 恒为 false；
// - 坏条目不静默丢弃：调用方拿到 quarantined 明细（原样 raw）再决定去向。
import { readLifeRequest, pendingLifeRequest } from '../core/lifeRequest';
import { validComponentId } from '../genui/state';
import { readStoredReceipt } from '../genui/isolation/replay';
import type { CompositionReceipt, GameState, InteractiveReceipt, QuarantinedRecord } from '../types';

/** 任何历史记录里出现即剥除的授权类字段（大小写不敏感匹配键名）。 */
export const AUTHORITY_FIELDS: ReadonlySet<string> = new Set([
  'allowedintents', 'capabilities', 'capability', 'capabilitygrants', 'capabilitygrant',
  'grants', 'grant', 'granted', 'grantee', 'grantor', 'intent', 'intents', 'action', 'actions',
  'token', 'accesstoken', 'secret', 'apikey', 'signature', 'nonce',
  'permission', 'permissions', 'scope', 'scopes', 'maxuses', 'expiresat', 'expires', 'expiry',
  'ttl', 'remaininguses', 'requiresuseractivation', 'policy',
  'authorizing', 'authorized', 'authorization', 'authority',
  'approved', 'approval', 'consent', 'roles', 'privileges', 'access', 'accesslevel',
  'trusted', 'verified', 'actionable', 'pendingaction',
]);

/** 复合键名按词元命中：submitIntent / capabilityToken / allowedActions 等同样剥除。 */
const AUTHORITY_TOKENS: ReadonlySet<string> = new Set([
  'capability', 'capabilities', 'intent', 'intents', 'token', 'permission', 'permissions',
  'grant', 'grants', 'granted', 'authorization', 'authority', 'secret', 'signature',
]);

export function isAuthorityField(key: string): boolean {
  if (key === '__proto__' || key === 'constructor' || key === 'prototype') return true;
  if (AUTHORITY_FIELDS.has(key.toLowerCase())) return true;
  const tokens = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
  return tokens.some(t => AUTHORITY_TOKENS.has(t));
}

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export interface ReadonlyLegacyBlock {
  /** 原始块标记，如 [定] */
  marker: string;
  /** 只读呈现种类；finalize 统一落 legacy-finalize */
  kind: 'legacy-finalize' | 'legacy-form' | 'legacy-choice';
  label: string;
  readonly: true;
  actionable: false;
  grantsCapability: false;
}

export interface ReadonlyReceipt {
  slot: number;
  sent: string;
  at: number;
  revised?: number;
  readonly: true;
  grantsCapability: false;
}

export interface LegacyConversionReport {
  /** 被剥除的授权字段路径，如 messages[2].interactive[0].allowedIntents */
  strippedAuthority: string[];
  /** 形状非法、已隔离的条目（raw 原样保留，不静默丢弃） */
  quarantined: QuarantinedRecord[];
  legacyBlocks: ReadonlyLegacyBlock[];
}

const FORM_MARKERS: Record<string, ReadonlyLegacyBlock['kind']> = {
  '[定]': 'legacy-finalize',
  '[单选]': 'legacy-form', '[多选]': 'legacy-form', '[下拉]': 'legacy-form',
  '[滑块]': 'legacy-form', '[输入]': 'legacy-form', '[按钮]': 'legacy-form',
  '[背包]': 'legacy-form', '[抉择]': 'legacy-form', '[选]': 'legacy-choice',
};

/** 扫一条历史消息原文里的旧交互块，转成只读呈现描述；不改原文、不产生可点动作。 */
export function convertLegacyContentToReadonly(content: string): ReadonlyLegacyBlock[] {
  if (typeof content !== 'string') return [];
  const out: ReadonlyLegacyBlock[] = [];
  for (const line of content.split('\n')) {
    const s = line.trim();
    for (const [marker, kind] of Object.entries(FORM_MARKERS)) {
      if (s.startsWith(marker)) {
        const label = s.slice(marker.length).split('::')[0]?.trim() || (marker === '[定]' ? '落笔定命' : marker);
        out.push({ marker, kind, label, readonly: true, actionable: false, grantsCapability: false });
        break;
      }
    }
  }
  return out;
}

/** 历史回执永远不授权当前轮任何意图；此函数是执行层的显式否定，不靠提示词。 */
export function historicalReceiptAuthorizes(_receipt: unknown, _intent?: string): false {
  return false;
}

function stripAuthorityFields(
  obj: Record<string, unknown>,
  path: string[],
  report: LegacyConversionReport,
  keep: ReadonlySet<string>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (!keep.has(key) && isAuthorityField(key)) {
      report.strippedAuthority.push([...path, key].join('.'));
      report.quarantined.push({
        kind: 'historical-authority',
        position: [...path, key],
        reason: '历史记录中的授权字段已剥除：历史回执不复活当前轮权限',
        raw: value ?? null,
      });
      continue;
    }
    out[key] = value;
  }
  return out;
}

const RECEIPT_KEEP = new Set(['slot', 'sent', 'at', 'revised']);
const COMPOSITION_KEEP = new Set(['validated', 'revisionOf', 'submitted', 'at', 'settlement', 'uncertainAt', 'uncertainResolution', 'uncertainResolvedAt', 'lifeRequest', 'state', 'stateHash']);
const MESSAGE_KEEP = new Set([
  'role', 'content', 'turnKind', 'images', 'image', 'silent', 'planning',
  'interactive', 'compositions', 'protocol',
]);

function sanitizeInteractive(
  raw: unknown, path: string[], report: LegacyConversionReport,
): InteractiveReceipt[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    report.quarantined.push({ kind: 'interactive-receipt', position: path, reason: 'interactive 回执容器不是数组，已隔离', raw: raw ?? null });
    return undefined;
  }
  const kept: InteractiveReceipt[] = [];
  raw.forEach((entry, i) => {
    const entryPath = [...path, String(i)];
    if (!isPlainObject(entry)
      || !Number.isSafeInteger(entry.slot) || (entry.slot as number) < 0
      || typeof entry.sent !== 'string'
      || typeof entry.at !== 'number' || !Number.isFinite(entry.at)
      || (entry.revised !== undefined && (!Number.isSafeInteger(entry.revised) || (entry.revised as number) < 0))) {
      report.quarantined.push({ kind: 'interactive-receipt', position: entryPath, reason: 'interactive 回执形状非法，已隔离（其余回执保留）', raw: entry ?? null });
      return;
    }
    const clean = stripAuthorityFields(entry, entryPath, report, RECEIPT_KEEP);
    // 只保留回执本义字段；未知扩展字段不透传，避免借扩展字段夹带授权语义。
    const receipt: InteractiveReceipt = { slot: clean.slot as number, sent: clean.sent as string, at: clean.at as number };
    if (clean.revised !== undefined) receipt.revised = clean.revised as number;
    for (const key of Object.keys(clean)) {
      if (!RECEIPT_KEEP.has(key)) {
        report.quarantined.push({ kind: 'interactive-receipt-field', position: [...entryPath, key], reason: 'interactive 回执未知扩展字段已隔离，不透传', raw: clean[key] ?? null });
      }
    }
    kept.push(receipt);
  });
  return kept;
}

function sanitizeCompositions(
  raw: unknown, path: string[], report: LegacyConversionReport,
): CompositionReceipt[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) {
    report.quarantined.push({ kind: 'composition-receipt', position: path, reason: 'compositions 回执容器不是数组，已隔离', raw: raw ?? null });
    return undefined;
  }
  const kept: CompositionReceipt[] = [];
  raw.forEach((entry, i) => {
    const entryPath = [...path, String(i)];
    if (!isPlainObject(entry)
      || typeof entry.validated !== 'boolean'
      || typeof entry.at !== 'number' || !Number.isFinite(entry.at)
      || (entry.submitted !== undefined && typeof entry.submitted !== 'string')
      || (entry.settlement !== undefined && entry.settlement !== 'uncertain')
      || (entry.uncertainAt !== undefined && (typeof entry.uncertainAt !== 'number' || !Number.isFinite(entry.uncertainAt)))
      || (entry.uncertainResolution !== undefined && entry.uncertainResolution !== 'confirmed-committed' && entry.uncertainResolution !== 'confirmed-not-committed')
      || (entry.uncertainResolvedAt !== undefined && (typeof entry.uncertainResolvedAt !== 'number' || !Number.isFinite(entry.uncertainResolvedAt)))) {
      report.quarantined.push({ kind: 'composition-receipt', position: entryPath, reason: 'compositions 回执形状非法，已隔离（原围栏位置保留）', raw: entry ?? null });
      kept.push({validated:false,at:0,settlement:'uncertain',uncertainAt:0});
      return;
    }
    const clean = stripAuthorityFields(entry, entryPath, report, COMPOSITION_KEEP);
    const receipt: CompositionReceipt = { validated: clean.validated as boolean, at: clean.at as number };
    // Visual anchoring only. This value is not a submit capability.
    if (receipt.validated && validComponentId(clean.revisionOf)) receipt.revisionOf = clean.revisionOf;
    if (clean.submitted !== undefined) receipt.submitted = clean.submitted as string;
    // uncertain 落盘恢复：只认 settlement:'uncertain'（形状已在上面把关），
    // 它是阻断标记不是授权——恢复后只 seed 不确定账本、绝不产生能力。
    // submitted 已落账与 uncertain 并存时 committed 优先，剥除不确定标记并留痕。
    if (clean.settlement === 'uncertain' && clean.submitted === undefined) {
      receipt.settlement = 'uncertain';
      if (clean.uncertainAt !== undefined) receipt.uncertainAt = clean.uncertainAt as number;
    } else if (clean.settlement === 'uncertain') {
      report.quarantined.push({ kind: 'composition-receipt-field', position: [...entryPath, 'settlement'], reason: 'submitted 已落账，uncertain 标记归一化剥除（committed 优先）', raw: clean.settlement });
    }
    // uncertain 核对裁决留痕：只认与回执状态自洽的组合，不自洽一律剥除留痕、
    // 且阻断优先——uncertain 还在时裁决不算数（防夹带裁决绕过阻断释放重试）；
    // confirmed-committed 必须已有 submitted、confirmed-not-committed 必须无
    // submitted。裁决是留痕不是授权，恢复后永不产生能力。
    if (clean.uncertainResolution !== undefined) {
      const consistent = receipt.settlement === undefined && (
        (clean.uncertainResolution === 'confirmed-committed' && receipt.submitted !== undefined)
        || (clean.uncertainResolution === 'confirmed-not-committed' && receipt.submitted === undefined));
      if (consistent) {
        receipt.uncertainResolution = clean.uncertainResolution as CompositionReceipt['uncertainResolution'];
        if (clean.uncertainResolvedAt !== undefined) receipt.uncertainResolvedAt = clean.uncertainResolvedAt as number;
      } else {
        report.quarantined.push({ kind: 'composition-receipt-field', position: [...entryPath, 'uncertainResolution'], reason: 'uncertain 裁决与回执状态不自洽，已剥除（阻断/已落账优先）', raw: clean.uncertainResolution });
      }
    }
    // Preserve valid data-only lifecycle and component state across actual loadState.
    if (clean.lifeRequest !== undefined) {
      const journal = readLifeRequest(clean.lifeRequest);
      if (journal) {
        receipt.lifeRequest = journal;
        if (pendingLifeRequest(receipt)) {
          // Inconsistent old/imported data cannot turn a pending request into an authorization.
          if (receipt.submitted !== undefined) receipt.lifeRequest = {...journal,phase:'claimed'};
          delete receipt.submitted; delete receipt.uncertainResolution; delete receipt.uncertainResolvedAt;
          receipt.settlement = 'uncertain'; receipt.uncertainAt = journal.at;
        } else if (journal.phase === 'response-saved' || journal.phase === 'partial-saved' || journal.phase === 'reviewed-effective') {
          // A terminal fact only blocks. Missing legacy submitted cannot revive this card.
          receipt.submitted ??= journal.selection;
          delete receipt.settlement; delete receipt.uncertainAt;
        }
      } else {
        report.quarantined.push({kind:'composition-receipt-field',position:[...entryPath,'lifeRequest'],reason:'行动请求记录非法，保守阻断',raw:clean.lifeRequest});
        if (!receipt.submitted) { receipt.settlement='uncertain'; receipt.uncertainAt=receipt.at; }
      }
    }
    const stored = readStoredReceipt(clean);
    if (stored.kind === 'ok') Object.assign(receipt, { stateHash: stored.receipt.stateHash, ...(stored.receipt.state === undefined ? {} : {state:stored.receipt.state}) });
    else if (stored.kind === 'corrupt') {
      receipt.validated = false;
      report.quarantined.push({kind:'composition-receipt-field',position:[...entryPath,'state'],reason:stored.reason,raw:{state:clean.state,stateHash:clean.stateHash}});
    }
    for (const key of Object.keys(clean)) {
      if (!COMPOSITION_KEEP.has(key)) {
        report.quarantined.push({ kind: 'composition-receipt-field', position: [...entryPath, key], reason: 'compositions 回执未知扩展字段已隔离，不透传', raw: clean[key] ?? null });
      }
    }
    kept.push(receipt);
  });
  return kept;
}

/**
 * 原地清洗一份已迁移 GameState 的历史消息：剥授权、验回执、隔离坏条目。
 * content 逐字不动；消息条数与顺序不动（回执 slot 对齐依赖它）。
 * 供 migrateStateDetailed 调用，导入与读档共用同一条路。
 */
/** 消息内部深层剥授权：protocol/planning/未知扩展里嵌套的授权键同样不留（content 是字符串，不受影响）。 */
function deepStripAuthority(value: unknown, path: string[], report: LegacyConversionReport, depth = 0): void {
  if (depth > 20 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => deepStripAuthority(item, [...path, String(i)], report, depth + 1));
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (isAuthorityField(key)) {
      report.strippedAuthority.push([...path, key].join('.'));
      report.quarantined.push({
        kind: 'historical-authority', position: [...path, key],
        reason: '历史记录嵌套授权字段已剥除：历史回执不复活当前轮权限', raw: obj[key] ?? null,
      });
      delete obj[key];
    } else {
      deepStripAuthority(obj[key], [...path, key], report, depth + 1);
    }
  }
}

export function sanitizeHistoricalMessages(
  state: GameState,
): LegacyConversionReport {
  const report: LegacyConversionReport = { strippedAuthority: [], quarantined: [], legacyBlocks: [] };
  // 顶层先剥：messages 形状再坏，顶层授权也不许静默留下。
  const top = stripAuthorityFields(
    state as unknown as Record<string, unknown>, [], report,
    new Set(Object.keys(state).filter(k => !isAuthorityField(k))),
  );
  for (const key of Object.keys(state)) {
    if (!Object.hasOwn(top, key)) delete (state as unknown as Record<string, unknown>)[key];
  }
  if (!Array.isArray(state.messages)) {
    if (state.messages !== undefined) {
      report.quarantined.push({ kind: 'messages', position: ['messages'], reason: 'messages 不是数组，已记录（形状修复归上游迁移）', raw: state.messages ?? null });
    }
    return report;
  }
  state.messages.forEach((message, index) => {
    const path = ['messages', String(index)];
    if (!isPlainObject(message)) {
      report.quarantined.push({ kind: 'message', position: path, reason: '历史消息不是对象，已记录不删除（条数与顺序保留）', raw: message ?? null });
      return;
    }
    const clean = stripAuthorityFields(message as Record<string, unknown>, path, report, MESSAGE_KEEP);
    // 授权字段剥除结果写回原对象；其余字段（含未知扩展）原样保留，不静默丢数据。
    for (const key of Object.keys(message)) {
      if (!Object.hasOwn(clean, key)) delete (message as Record<string, unknown>)[key];
    }
    // 保留字段内部的嵌套授权（protocol.allowedIntents 等）深层剥除；回执单独校验，不在此重复。
    for (const key of Object.keys(message)) {
      if (key !== 'interactive' && key !== 'compositions' && key !== 'content') {
        deepStripAuthority((message as Record<string, unknown>)[key], [...path, key], report);
      }
    }
    if (typeof message.content === 'string') {
      report.legacyBlocks.push(...convertLegacyContentToReadonly(message.content));
    }
    const interactive = sanitizeInteractive(message.interactive, [...path, 'interactive'], report);
    if (interactive === undefined) delete message.interactive; else message.interactive = interactive;
    const compositions = sanitizeCompositions(message.compositions, [...path, 'compositions'], report);
    if (compositions === undefined) delete message.compositions; else message.compositions = compositions;
  });
  return report;
}

/**
 * 纯函数版只读转换：深拷贝后清洗，入参不被修改。
 * 旧协议导入预览 / 审计用；正式导入仍走 migrateStateDetailed（同一清洗逻辑）。
 */
export function convertLegacyStateToReadonly<T extends GameState>(
  state: T,
): { state: T; report: LegacyConversionReport } {
  // structuredClone 保真（undefined/Date/Map 不被 JSON 静默改写）；不可用时才回退 JSON。
  const clone = (typeof structuredClone === 'function'
    ? structuredClone(state)
    : JSON.parse(JSON.stringify(state))) as T;
  const report = sanitizeHistoricalMessages(clone);
  return { state: clone, report };
}

/** 回执的只读呈现形：明确 grantsCapability:false，供 UI/审计展示，不进存档。 */
export function toReadonlyReceipt(receipt: InteractiveReceipt): ReadonlyReceipt {
  const out: ReadonlyReceipt = {
    slot: receipt.slot, sent: receipt.sent, at: receipt.at,
    readonly: true, grantsCapability: false,
  };
  if (receipt.revised !== undefined) out.revised = receipt.revised;
  return out;
}
