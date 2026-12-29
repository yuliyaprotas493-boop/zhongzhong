// 存档导入校验与安全导入（B02）：任何不合法、不完整或不兼容的导入文件，
// 都不得破坏用户当前存档。校验基于真实 GameState 定义（types.ts，含 A02 已落地字段）。
// 边界：不重复定义修行系统字段；A02 字段（cultivation/ledger/gameTime）与图鉴（tujian）
// 的完整性交由 migrateStateDetailed（A02 职责）兜底，此处只透传。导出统一在 B06 扩展。
import { z, type ZodType } from 'zod';
import { activeSlot, addWorld, commitImportedSlot, getApis, getSavesBackend, getSaveWriteBlockReason, getSavesCorruptInfo, getWorlds, deleteSlot, flushSaves, getSaves, isSavesCorrupt, migrateStateDetailed, newSlot, persistSaves, purgeSlotColdSegments, renameSlot, saveApiProfile, saveState, switchSlot, WORLD_CONTENT_CAP, type ApiProfileInput, type SaveSlot } from './storage';
import { BASE_STATS } from '../text/statsMeta';
import { findGenre, isXianxia } from '../text/genres';
import { getGenreMeta } from '../text/genreMeta';
import type { GameState, QuarantinedRecord } from '../types';
import { validLedgerBoundary } from './ledger';
import { recordAudit } from './audit';
import { buildImportBatch } from './migration';
import { v2Available } from './saveIdb';
import { coldHostLoad } from './mind/coldHost';
import { validateColdManifest } from './mind/coldHotWire';
import type { MindColdKv } from './mind/coldIdb';
import { mintMessageId, mintTurnId, remapAfterMessageRemoval } from './messageIdentity';
import { sha256 } from './random/sha256';
import { SAVE_FORMAT_VERSION } from './saveVersion';

/* —— 常量 —— */
export const SAVE_FORMAT = 'wanshi-xiuzhen-save';
export const SUPPORTED_VERSION = SAVE_FORMAT_VERSION;
/** 文本级大小上限（2000 万字），超限直接拒绝，防止超大文件拖垮解析 */
export const MAX_IMPORT_CHARS = 20 * 1024 * 1024;
/**
 * 读前字节闸：2000 万字最坏 UTF-8 约 60MiB，64MiB 覆盖全部合法文件，
 * 同时把几百 MB 的误选/恶意文件挡在 file.text() 全量读入之前。
 */
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;

/* —— 结果类型 —— */
export interface ImportSummary {
  savedAt: string | null;
  msgCount: number;
  charName: string | null;
  daoName: string | null;
  realm: string | null;
  realmTier: string | null;
  genreLabel: string;
  phase: 'character' | 'life' | 'ended' | null;
}
export type ImportSettings = Omit<ApiProfileInput, 'name' | 'model2' | 'size'> & { name?: string };
export interface ImportWorld { name: string; content: string; contentOmittedChars?: number; enabled?: boolean }
/** 附带内容诊断：识别失败/被丢弃也要报数，不许无声。 */
export interface ImportExtrasDiagnostic {
  settingsStatus: 'absent' | 'recognized' | 'unrecognized';
  worldsTotal: number;
  worldsRecognized: number;
  worldsDropped: number;
  unknownTopLevelKeys: string[];
  strippedSettingKeys: string[];
}
export interface ImportResult {
  ok: boolean;
  /** 用户可读的失败原因；不含内部堆栈 */
  error?: string;
  /** envelope＝新版包裹格式；bare＝旧版裸 GameState（v59 兼容） */
  mode: 'envelope' | 'bare' | null;
  /** 软修复明细（数据仍在，但做过规范化/过滤） */
  warnings: string[];
  /** 规范化并迁移后的最终 state（ok 时必有） */
  state: GameState | null;
  /** 校验/迁移时隔离的坏条目（ok 时可能有；原样保留，进迁移报告，不丢弃） */
  quarantined?: QuarantinedRecord[];
  summary: ImportSummary | null;
  /** v59 全量档附带的接口配置/世界设定（仅识别，是否回写由玩家在预览里选） */
  settings?: ImportSettings;
  worlds?: ImportWorld[];
  extrasDiagnostic?: ImportExtrasDiagnostic;
}

const fail = (error: string): ImportResult => ({ ok: false, error, mode: null, warnings: [], state: null, summary: null });

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/* —— zod 元素 Schema（依据 types.ts 真实定义） —— */
const messageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  images: z.array(z.string()).optional(),
  image: z.string().optional(),
  silent: z.boolean().optional(),
}).passthrough();

const dashItemSchema = z.object({
  name: z.string(),
  qty: z.number().finite(),
  desc: z.string(),
  grade: z.string().optional(),   // A02 扩展，可缺省
  source: z.string().optional(),  // A02 扩展，可缺省
  price: z.number().finite().nonnegative().optional(), // 最近已知成交单价，可缺省
  priceCurrency: z.string().optional(),
}).passthrough();

const dashPersonSchema = z.object({
  name: z.string(),
  role: z.string(),
  val: z.number().finite().optional(),
  note: z.string(),
}).passthrough();

const decisionSchema = z.object({
  type: z.string(),
  text: z.string(),
  at: z.number().finite(),
}).passthrough();

const settingsSchema = z.object({
  url: z.string(),
  key: z.string(),
  model: z.string().default(''),
  models: z.array(z.object({ id: z.string().trim().min(1), enabled: z.boolean().default(true) })).optional(),
  enabled: z.boolean().optional(),
  name: z.string().optional(),
}).passthrough().refine(settings => settings.models?.length || !!settings.model.trim());

const worldSchema = z.object({
  name: z.string(),
  content: z.string(),
  enabled: z.boolean().optional(),
  contentOmittedChars: z.number().optional(),
}).passthrough();

const phaseSchema = z.enum(['character', 'life', 'ended']);

/** 五维：按 BASE_STATS 逐键修复（非法值 → 初始值，zod .catch 兜底），规则与 UI 回退口径一致 */
const STAT_KEYS = Object.keys(BASE_STATS) as string[];
const BASE = BASE_STATS as Record<string, number>;
const statsRepairShape: Record<string, z.ZodTypeAny> = {};
for (const k of STAT_KEYS) statsRepairShape[k] = z.number().finite().catch(BASE[k] ?? 0);
const statsRepairSchema = z.object(statsRepairShape).passthrough();

/** 数组元素过滤：核心结构不合法的元素丢弃并计数；合法元素经 schema 归一化（passthrough 保留扩展键） */
function filterBySchema<T>(raw: unknown, schema: ZodType<T>, label: string, warnings: string[], removed?: Set<number>): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  let dropped = 0;
  for (const [index, el] of raw.entries()) {
    const r = schema.safeParse(el);
    if (r.success) out.push(r.data);
    else { dropped++; removed?.add(index); }
  }
  if (dropped) warnings.push(`${label}中 ${dropped} 条记录不合法，已丢弃`);
  return out;
}

/** 五维修复：返回修复后的 stats（原对象被替换）；非法键按初始值补齐并告警 */
function repairStats(rawStats: Record<string, unknown>, warnings: string[]): Record<string, number> {
  const parsed = statsRepairSchema.safeParse(rawStats);
  const repaired = (parsed.success ? parsed.data : { ...BASE }) as Record<string, number>;
  for (const k of STAT_KEYS) {
    const v = rawStats[k];
    if (v !== repaired[k]) warnings.push(`五维字段「${k}」缺失或类型非法，已按初始值 ${repaired[k]} 补齐`);
    else if (typeof v === 'number' && (v < 0 || v > 100)) warnings.push(`五维「${k}」取值 ${v} 超出常规范围（0-100），已保留原值`);
  }
  return repaired;
}

const LEDGER_KINDS = new Set(['income', 'expense', 'debt', 'credit', 'repay', 'adjust']);

/**
 * 账本条目级不变量（U05-FAST 审判 R9–R10）：方向由 kind 表达，amount 为正数绝对值
 * （仅 adjust 带符号可负，见 types.ts LedgerEntry）；id 是幂等键，不得重复。
 * 违规条目隔离保留（进 quarantined 原样留档）并警告，不静默入档、不连累整档；
 * 重复 id 只留第一条，后来者隔离——余额只算一次，幂等键不撞车。
 */
function validateLedgerEntries(raw: Record<string, unknown>, warnings: string[], quarantined: QuarantinedRecord[]): void {
  if (!isPlainObject(raw.ledger) || !Array.isArray(raw.ledger.entries)) return;
  const seenIds = new Set<string>();
  const kept: unknown[] = [];
  let negative = 0;
  let duplicated = 0;
  let missingId = 0;
  raw.ledger.entries.forEach((entry, i) => {
    if (!isPlainObject(entry)) { kept.push(entry); return; } // 形状坏条目交 migrateStateDetailed 隔离
    const { id, kind, amount } = entry;
    if (typeof kind === 'string' && LEDGER_KINDS.has(kind) && kind !== 'adjust'
      && typeof amount === 'number' && Number.isFinite(amount) && amount < 0) {
      negative++;
      quarantined.push({ kind: 'ledger', position: ['ledger', String(i)], reason: `账目「${kind}」金额为负数（${amount}），方向应由类型表达，已隔离不入账`, raw: entry });
      return;
    }
    if (typeof id === 'string' && id !== '') {
      if (seenIds.has(id)) {
        duplicated++;
        quarantined.push({ kind: 'ledger', position: ['ledger', String(i)], reason: `账目 id「${id}」重复（幂等键撞车），只保留第一条，此条已隔离`, raw: entry });
        return;
      }
      seenIds.add(id);
    } else {
      missingId++;
    }
    kept.push(entry);
  });
  raw.ledger.entries = kept;
  if (negative) warnings.push(`账本中 ${negative} 条负数金额账目已隔离，不计入余额（原文保留在迁移报告中）`);
  if (duplicated) warnings.push(`账本中 ${duplicated} 条重复 id 账目已隔离，只保留第一条，避免重复结算`);
  if (missingId) warnings.push(`账本中 ${missingId} 条账目缺少 id，无法做重复结算防护，已保留，请留意余额`);
}

/**
 * phase 与角色一致性（U05-FAST 审判 R11）：已进入人生/终局却没有角色资料，
 * 是业务不变量被破坏的档。不拒绝导入（玩家仍可查看/导出抢救），但必须警告明示，
 * 不得静默入档。姓名是所有世界共用的创角骨架字段。
 */
function validatePhaseCharacter(raw: Record<string, unknown>, warnings: string[]): void {
  if (raw.phase !== 'life' && raw.phase !== 'ended') return;
  const character = isPlainObject(raw.character) ? raw.character : {};
  const name = character['姓名'];
  if (typeof name !== 'string' || !name.trim()) {
    warnings.push(`存档阶段为「${raw.phase === 'life' ? '人生' : '终局'}」但角色资料为空（无姓名），与创角完成状态不一致；已照常导入，请核对这份存档是否完整`);
  }
}

/**
 * 校验并规范化裸 state（硬校验不过返回失败原因；软修复计入 warnings）。
 * 分工：必需字段与元素结构在此把关；缺失容器与 A02 字段完整性由 migrateStateDetailed 兜底，
 * 兜底时隔离的坏条目一并返回（不静默丢弃），供导入的迁移报告收留。
 */
function validateAndNormalize(raw: Record<string, unknown>, warnings: string[]): { state: GameState; quarantined: QuarantinedRecord[] } | { hardError: string } {
  // —— 硬校验：不满足即判定“这不是一个可导入的存档” ——
  if (!isPlainObject(raw.stats)) return { hardError: '缺少必要字段：stats（五维数据）' };
  if (!Array.isArray(raw.messages)) return { hardError: '缺少必要字段：messages（对话历史）' };
  if (!phaseSchema.safeParse(raw.phase).success) return { hardError: '缺少必要字段：phase（应为 character / life / ended）' };
  if (typeof raw.ended !== 'boolean') return { hardError: '缺少必要字段：ended（应为布尔值）' };

  // —— 软修复（数据保留或确定性补齐，全部计入 warnings） ——
  raw.stats = repairStats(raw.stats, warnings);
  {
    // Zod returns fresh objects even for valid messages. Track source indices
    // at validation time; object identity would mark the entire story deleted.
    const removed = new Set<number>();
    raw.messages = filterBySchema(raw.messages, messageSchema, '对话历史', warnings, removed);
    if (removed.size) remapAfterMessageRemoval(raw as unknown as GameState, removed);
  }

  if (!Number.isFinite(raw.step as number)) {
    raw.step = 0;
    warnings.push('字段「step」缺失或类型非法，已按 0 补齐');
  }
  if (raw.updatedAt !== undefined && raw.updatedAt !== null && typeof raw.updatedAt !== 'string') {
    raw.updatedAt = null;
    warnings.push('字段「updatedAt」类型非法，已重置');
  }

  if (raw.decisions !== undefined) {
    if (!Array.isArray(raw.decisions)) { delete raw.decisions; warnings.push('字段「decisions」类型异常，已重置'); }
    else raw.decisions = filterBySchema(raw.decisions, decisionSchema, '决策记录', warnings);
  }

  if (raw.dash !== undefined) {
    if (!isPlainObject(raw.dash)) { delete raw.dash; warnings.push('字段「dash」类型异常，已重置'); }
    else {
      const dash = raw.dash;
      if (dash.items !== undefined) {
        if (!Array.isArray(dash.items)) { delete dash.items; warnings.push('字段「dash.items」类型异常，已重置'); }
        else {
          // 坏单价只删价、不吞整件货（price 是可选派生字段，货本身仍在）。
          for (const it of dash.items as Record<string, unknown>[]) {
            if (!it || typeof it !== 'object') continue;
            if (it.price !== undefined && !(typeof it.price === 'number' && Number.isFinite(it.price) && it.price >= 0)) delete it.price;
            if (it.priceCurrency !== undefined && typeof it.priceCurrency !== 'string') delete it.priceCurrency;
          }
          dash.items = filterBySchema(dash.items, dashItemSchema, '行囊', warnings);
        }
      }
      if (dash.people !== undefined) {
        if (!Array.isArray(dash.people)) { delete dash.people; warnings.push('字段「dash.people」类型异常，已重置'); }
        else dash.people = filterBySchema(dash.people, dashPersonSchema, '人物', warnings);
      }
    }
  }

  if (raw.chronicle !== undefined && raw.chronicle !== null) {
    if (!isPlainObject(raw.chronicle)) { raw.chronicle = {}; warnings.push('字段「chronicle」类型异常，已重置'); }
    else {
      const ch = raw.chronicle;
      let bad = 0;
      for (const k of Object.keys(ch)) if (typeof ch[k] !== 'string') { delete ch[k]; bad++; }
      if (bad) warnings.push(`卷宗 chronicle 中 ${bad} 个非文本条目已清除`);
    }
  }

  if (raw.character !== undefined && !isPlainObject(raw.character)) {
    delete raw.character;
    warnings.push('字段「character」类型异常，已重置');
  }
  if (raw.chronicleTurns !== undefined && !Number.isFinite(raw.chronicleTurns as number)) {
    raw.chronicleTurns = 0;
    warnings.push('字段「chronicleTurns」类型非法，已按 0 重置');
  }

  if (isPlainObject(raw.ledger) && Object.hasOwn(raw.ledger, 'checkedFromTurn') && !validLedgerBoundary(raw.ledger.checkedFromTurn)) {
    return { hardError: '灵石账回放边界无效' };
  }
  const ownQuarantined: QuarantinedRecord[] = [];
  validateLedgerEntries(raw, warnings, ownQuarantined);
  validatePhaseCharacter(raw, warnings);
  // A02 字段（cultivation/ledger/gameTime）、lastDeltas、tujian：其余透传，完整性由 migrateStateDetailed 兜底
  try {
    if (!findGenre(raw.genre)) warnings.push(`当前版本不认识题材「${String(raw.genre)}」，可保留和导出。`);
    const { state, quarantined } = migrateStateDetailed(raw as unknown as GameState);
    const stripped = quarantined.filter(q => q.kind === 'historical-authority').length;
    if (stripped) warnings.push(`历史记录中 ${stripped} 个授权字段已剥除：历史回执不构成当前轮权限，原文与回执记录保留`);
    const badReceipts = quarantined.filter(q => q.kind.endsWith('-receipt')).length;
    if (badReceipts) warnings.push(`历史回执中 ${badReceipts} 条形状非法，已隔离保留在迁移报告中，其余存档内容不受影响`);
    // 其余隔离条目（账本/事件/事项等形状损坏）同样必须有交代，不许只进报告不吭声。
    const otherQuarantined = quarantined.filter(q => q.kind !== 'historical-authority' && !q.kind.endsWith('-receipt')).length;
    if (otherQuarantined) warnings.push(`存档中 ${otherQuarantined} 条损坏记录已隔离保留在迁移报告中，未计入当前存档，其余内容不受影响`);
    return { state, quarantined: [...ownQuarantined, ...quarantined] };
  } catch {
    return { hardError: '存档数据迁移失败，文件可能已损坏' };
  }
}

function buildSummary(st: GameState): ImportSummary {
  const c = (isPlainObject(st.character) ? st.character : {}) as Record<string, unknown>;
  const cul = isXianxia(st.genre) ? st.cultivation : undefined;
  return {
    savedAt: typeof st.updatedAt === 'string' ? st.updatedAt : null,
    msgCount: Array.isArray(st.messages) ? st.messages.length : 0,
    charName: typeof c['姓名'] === 'string' ? c['姓名'] : null,
    daoName: typeof c['道号'] === 'string' ? c['道号'] : null,
    realm: cul && typeof cul.realm === 'string' ? cul.realm : null,
    realmTier: cul && typeof cul.realmTier === 'string' ? cul.realmTier : null,
    genreLabel: getGenreMeta(st.genre).label,
    phase: st.phase === 'character' || st.phase === 'life' || st.phase === 'ended' ? st.phase : null,
  };
}

/**
 * 附带的接口配置与世界设定（v59 全量档兼容，信封与裸档都认）。
 * 识别失败不阻塞导入，但必须进诊断报数，不许无声丢弃；
 * 接口只保留已知字段，未知键名记进 strippedSettingKeys 明示。
 */
function extractExtras(
  data: Record<string, unknown>,
  envelope: boolean,
): { settings?: ImportSettings; worlds?: ImportWorld[]; diagnostic: ImportExtrasDiagnostic } {
  const diagnostic: ImportExtrasDiagnostic = {
    settingsStatus: 'absent',
    worldsTotal: 0,
    worldsRecognized: 0,
    worldsDropped: 0,
    unknownTopLevelKeys: envelope
      ? Object.keys(data).filter(k => !['format', 'version', 'state', 'settings', 'worlds', 'share'].includes(k))
      : [],
    strippedSettingKeys: [],
  };
  const out: { settings?: ImportSettings; worlds?: ImportWorld[]; diagnostic: ImportExtrasDiagnostic } = { diagnostic };
  if (data.settings !== undefined) {
    const s = settingsSchema.safeParse(data.settings);
    if (s.success) {
      diagnostic.settingsStatus = 'recognized';
      const known = ['url', 'key', 'model', 'models', 'enabled', 'name'] as const;
      diagnostic.strippedSettingKeys = Object.keys(s.data).filter(k => !(known as readonly string[]).includes(k));
      out.settings = {
        url: s.data.url,
        key: s.data.key,
        model: s.data.model,
        ...(s.data.models ? { models: s.data.models } : {}),
        ...(s.data.enabled !== undefined ? { enabled: s.data.enabled } : {}),
        ...(s.data.name !== undefined ? { name: s.data.name } : {}),
      };
    } else {
      diagnostic.settingsStatus = 'unrecognized';
    }
  }
  if (data.worlds !== undefined) {
    if (Array.isArray(data.worlds)) {
      diagnostic.worldsTotal = data.worlds.length;
      const ws = filterBySchema<ImportWorld>(data.worlds, worldSchema, '世界设定', []);
      // REPORT-255：坏未列计数整字段删除不猜数，不连带丢整份设定。
      for (const w of ws) {
        if (!(Number.isSafeInteger(w.contentOmittedChars) && (w.contentOmittedChars as number) > 0)) delete w.contentOmittedChars;
        // 只留已知字段，扩展键不进本机设定表。
        const clean: ImportWorld = {
          name: w.name,
          content: w.content,
          ...(w.contentOmittedChars ? { contentOmittedChars: w.contentOmittedChars } : {}),
          ...(typeof w.enabled === 'boolean' ? { enabled: w.enabled } : {}),
        };
        Object.assign(w, clean);
        for (const k of Object.keys(w)) if (!(k in clean)) delete (w as unknown as Record<string, unknown>)[k];
      }
      diagnostic.worldsRecognized = ws.length;
      diagnostic.worldsDropped = diagnostic.worldsTotal - ws.length;
      if (ws.length) out.worlds = ws;
    } else {
      diagnostic.worldsTotal = 1;
      diagnostic.worldsDropped = 1;
    }
  }
  return out;
}

/**
 * 统一校验入口：导入前对存档文本做完整校验。纯函数，无副作用。
 * 支持：新版包裹 { format, version, state } 与旧版裸 GameState（v59 兼容）。
 */
export function parseImportText(text: string): ImportResult {
  try {
    if (typeof text !== 'string' || !text.trim()) return fail('文件内容为空，不是有效的存档');
    if (text.length > MAX_IMPORT_CHARS) return fail('文件过大（超过 2000 万字），不是有效的存档');
    let data: unknown;
    try { data = JSON.parse(text); } catch { return fail('JSON 格式错误：文件不是合法的 JSON'); }
    if (!isPlainObject(data)) return fail('存档结构不合法：顶层应为 JSON 对象');
    // 迁移与后续合并会处理扩展字段；拒绝危险属性和过深结构，避免原型污染及栈耗尽。
    const pending: Array<{ value: unknown; depth: number }> = [{ value: data, depth: 0 }];
    while (pending.length) {
      const { value, depth } = pending.pop()!;
      if (!value || typeof value !== 'object') continue;
      if (depth > 100) return fail('存档嵌套层级过深');
      for (const [key, child] of Object.entries(value)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') return fail('存档包含不安全的属性名');
        if (child && typeof child === 'object') pending.push({ value: child, depth: depth + 1 });
      }
    }


    const warnings: string[] = [];
    let raw: Record<string, unknown>;
    let mode: 'envelope' | 'bare';
    let extras: ReturnType<typeof extractExtras>;

    if (data.format !== undefined) {
      mode = 'envelope';
      if (data.format !== SAVE_FORMAT) return fail('不是《种种》的存档文件（format 标识不符）');
      const v = z.number().int().safeParse(data.version);
      if (!v.success) return fail('存档版本信息不合法');
      if (v.data > SUPPORTED_VERSION) return fail(`存档来自更新版本（v${v.data}），当前应用支持到 v${SUPPORTED_VERSION}，请先升级应用再导入`);
      if (v.data < 1) return fail('存档版本不合法');
      if (!isPlainObject(data.state)) return fail('文件缺少 state 字段，可能不是完整导出的存档');
      raw = data.state;
      extras = extractExtras(data, true);
    } else {
      mode = 'bare';
      raw = data;
      extras = extractExtras(data, false);
    }
    // 分享版一律不带接口/世界设定：文件里夹带也忽略并明说，不给劫持留口。
    if (data.share === true) {
      if (extras.settings || extras.worlds?.length) {
        warnings.push('这是分享版存档，文件里夹带的接口配置/世界设定已忽略，不会导入');
      }
      extras = { diagnostic: extras.diagnostic };
      if (isPlainObject(raw) && ('inferenceAnnotations' in raw
        || 'inferenceAnnotationsOmitted' in raw)) {
        delete (raw as Record<string, unknown>).inferenceAnnotations;
        delete (raw as Record<string, unknown>).inferenceAnnotationsOmitted;
        warnings.push('分享版文件里夹带的推断标注账已忽略，不会导入');
      }
      warnings.push('分享版不含世界种子，导入后将新掷种子，后续抽取与原档分岔');
    }
    // 附带内容处置明示：识别失败/丢弃/未知键都进警告，预览全量展示。
    if (extras.diagnostic.settingsStatus === 'unrecognized') {
      warnings.push('文件附带的接口配置不完整，未能识别，不会导入接口');
    }
    if (extras.diagnostic.strippedSettingKeys.length) {
      warnings.push(`文件附带接口里有 ${extras.diagnostic.strippedSettingKeys.length} 个本版本不认识的字段（${extras.diagnostic.strippedSettingKeys.join('、')}），导入接口时不会带入`);
    }
    if (extras.diagnostic.worldsDropped) {
      warnings.push(`文件附带世界设定 ${extras.diagnostic.worldsTotal} 份中 ${extras.diagnostic.worldsDropped} 份损坏，未能识别`);
    }
    if (extras.diagnostic.unknownTopLevelKeys.length) {
      warnings.push(`文件里有本版本不认识的顶层字段（${extras.diagnostic.unknownTopLevelKeys.join('、')}），不会导入`);
    }

    // REPORT-135：校验前记下冷段登记在不在——坏登记会被隔离删除，
    // 校验后无从分辨「本就没有」与「坏了被隔离」。
    const hadColdManifest = isPlainObject(raw.mind)
      && (raw.mind as Record<string, unknown>).coldManifest !== undefined;
    const hadMind = raw.mind !== undefined;
    const hadScene = raw.scene !== undefined;
    const st = validateAndNormalize(raw, warnings);
    if ('hardError' in st) return fail(st.hardError);

    // REPORT-133：悬空 coldManifest（旧导出只带热层）导入不拒绝、
    // 热层照常可玩，但冷段不在文件里不可恢复，须明说不静默。
    const coldSegs = (st.state as { mind?: { coldManifest?: { segments?: unknown } } })
      ?.mind?.coldManifest?.segments;
    if (Array.isArray(coldSegs) && coldSegs.length) {
      // REPORT-134：居首位——导入 UI 只展示前两条警告，排后面会被埋没。
      const danglingWarning =
        '此存档的人物记忆冷段不在导出文件里，导入后那部分记忆不可恢复，其余内容照常可玩';
      // REPORT-143：悬空登记不能原样进新槽——冷段作用域是槽 id，
      // 新槽下永远没有那些段，留着 manifest 会让再导出永久被拒
      // （缺段）、冷分层计划恒 already-split 永不触发。转成
      // coldDegrade 降级记录留档（缺段 id 不丢、警告已明说），
      // 摘掉 manifest，导出与再分层恢复正常。
      const mind = (st.state as {
        mind?: {
          turn?: unknown; coldManifest?: unknown;
          coldDegrade?: {
            missing?: unknown; corrupt?: unknown;
            missingOmitted?: unknown; corruptOmitted?: unknown;
            atTurn?: unknown; acknowledged?: unknown;
          };
        };
      }).mind;
      if (mind) {
        // REPORT-260：三处 slice(0,1000) 静默截断——manifest
        // 与既有登记各帽 1000，并集可达 2000，超出的缺段
        // id 此前直接丢弃。未列计数落档守恒（既有未列数
        // 累加不丢，255 口径），警告明说；恰帽无新字段。
        const ids = [...new Set(coldSegs
          .map(s => (s as { id?: unknown })?.id)
          .filter((id): id is string =>
            typeof id === 'string' && !!id.trim()))];
        const prevMissing = Array.isArray(mind.coldDegrade?.missing)
          ? mind.coldDegrade.missing.filter(
            (x): x is string => typeof x === 'string') : [];
        const prevCorrupt = Array.isArray(mind.coldDegrade?.corrupt)
          ? mind.coldDegrade.corrupt.filter(
            (x): x is string => typeof x === 'string'
              && !ids.includes(x)) : [];
        const prevOmitted = (v: unknown): number =>
          Number.isSafeInteger(v) && (v as number) > 0
            ? v as number : 0;
        const missingFull = [...new Set([...prevMissing, ...ids])];
        const corruptFull = [...new Set(prevCorrupt)];
        const missing = missingFull.slice(0, 1000);
        const corrupt = corruptFull.slice(0, 1000);
        const missingOmitted = prevOmitted(
          mind.coldDegrade?.missingOmitted)
          + (missingFull.length - missing.length);
        const corruptOmitted = prevOmitted(
          mind.coldDegrade?.corruptOmitted)
          + (corruptFull.length - corrupt.length);
        delete mind.coldManifest;
        mind.coldDegrade = {
          missing, corrupt,
          ...(missingOmitted ? { missingOmitted } : {}),
          ...(corruptOmitted ? { corruptOmitted } : {}),
          atTurn: Number.isInteger(mind.turn)
            && (mind.turn as number) >= 0 ? mind.turn as number : 0,
          acknowledged: false,
        };
        const omittedTotal = missingOmitted + corruptOmitted;
        warnings.unshift(omittedTotal
          ? `${danglingWarning}另有 ${omittedTotal} 段登记超上限未列，勿当不存在。`
          : danglingWarning);
      } else warnings.unshift(danglingWarning);
    }
    else if (hadColdManifest
      && !(st.state as { mind?: { coldManifest?: unknown } })?.mind?.coldManifest)
      // REPORT-135：坏登记被隔离只剩通用损坏警告且排在后面，
      // 记忆损失须明说并居首位。
      warnings.unshift('此存档的人物记忆冷段登记损坏已隔离，那部分记忆不可恢复，其余内容照常可玩');
    else if (hadMind && !(st.state as { mind?: unknown })?.mind)
      // REPORT-136：mind 整字段坏被隔离同理，记忆全失须明说居首位。
      warnings.unshift('此存档的人物记忆损坏已隔离，那部分记忆不可恢复，其余内容照常可玩');
    if (hadScene && !(st.state as { scene?: unknown })?.scene)
      // REPORT-137：scene 整字段坏被隔离同理，在场名单损失须明说；
      // 独立 unshift 与记忆警告同居前两条，UI 必展示。
      warnings.unshift('此存档的在场名单损坏已隔离，那部分记录不可恢复，其余内容照常可玩');

    return {
      ok: true,
      mode,
      warnings,
      state: st.state,
      quarantined: st.quarantined,
      summary: buildSummary(st.state),
      settings: extras.settings,
      worlds: extras.worlds,
      extrasDiagnostic: extras.diagnostic,
    };
  } catch {
    return fail('存档文件解析失败'); // 兜底：不向用户暴露内部堆栈
  }
}

/* —— 导入安全：校验通过后写入新槽位，任何失败不触碰当前存档 —— */

/** 槽名清洗：去扩展名/非法字符/控制符，限 24 字；空则回退默认名 */
export function sanitizeSlotName(rawFileName: string): string {
  const cleaned = String(rawFileName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 24);
  return cleaned || '导入存档';
}

function uniqueSlotName(base: string): string {
  const slots = getSaves().slots;
  if (!slots.some(s => s.name === base)) return base;
  for (let n = 2; n < 100; n++) {
    const name = `${base}·${n}`;
    if (!slots.some(s => s.name === name)) return name;
  }
  return `${base}·${Date.now().toString(36)}`;
}

/** 存档内容身份指纹：稳定序列化（键排序）后 SHA-256。
 * updatedAt 不进指纹（导出一律删它，拿它判重复永远不触发——
 * 旧 possibleDuplicate 正是死在这）。两边都先过迁移修复再比，
 * 导入态与槽内态的默认值补齐口径一致。 */
export function stateIdentityFingerprint(state: GameState): string {
  let normalized: unknown;
  try {
    normalized = migrateStateDetailed(
      JSON.parse(JSON.stringify(state)) as GameState).state;
  } catch { normalized = state; }
  const stable = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(stable);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const k of Object.keys(v as Record<string, unknown>).sort()) {
        if (k === 'updatedAt') continue;
        const val = (v as Record<string, unknown>)[k];
        if (val !== undefined) out[k] = stable(val);
      }
      return out;
    }
    return v;
  };
  const bytes = sha256(new TextEncoder().encode(
    JSON.stringify(stable(normalized))));
  return [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** 与现有槽内容完全相同的那一槽（无则 null）。 */
export function exactDuplicateSlot(state: GameState): SaveSlot | null {
  let fp: string | undefined;
  // Most stories have distinct lengths. Avoid cloning and hashing every
  // unrelated archive on a phone before showing the import preview.
  return getSaves().slots.find(slot => slot.state?.messages.length === state.messages.length
    && stateIdentityFingerprint(slot.state) === (fp ??= stateIdentityFingerprint(state))) ?? null;
}

type StoryMessage = GameState['messages'][number];
/** Compare the prefix in place: no giant JSON strings, no lookup by a mutable slot name. */
function sameTurn(a: StoryMessage, b: StoryMessage) {
  return (a.id ?? '') === (b.id ?? '') && (a.turnId ?? '') === (b.turnId ?? '')
    && (a.round ?? 0) === (b.round ?? 0) && a.role === b.role && !!a.silent === !!b.silent
    && (a.turnKind ?? '') === (b.turnKind ?? '') && a.content === b.content;
}
function containsStory(local: GameState | null, incoming: GameState): local is GameState {
  return !!local && incoming.messages.length > 0 && local.messages.length >= incoming.messages.length
    && incoming.messages.every((m, i) => sameTurn(local.messages[i], m));
}
export function ancestorSlotName(state: GameState): string | null {
  return getSaves().slots.find(slot => slot.state && slot.state.messages.length > state.messages.length
    && containsStory(slot.state, state))?.name ?? null;
}

export type BookTarget = { kind: 'resume' | 'restore'; slot: SaveSlot };
/** A handoff is a continuation, not the manual 'create independent copy'
 * operation. Reopening after marking a passage must keep the local marks.
 * If only the indices were destroyed by an older importer, offer a NEW
 * restored slot. Never replace a diverged or more advanced local story. */
export function bookTarget(incoming: GameState, saves = getSaves()): BookTarget | null {
  let resume: SaveSlot | undefined, restore: SaveSlot | undefined;
  let fingerprint: string | undefined;
  for (const slot of saves.slots) {
    const local = slot.state;
    if (!containsStory(local, incoming)) continue;
    if (incoming.worldSeed && local.worldSeed && incoming.worldSeed !== local.worldSeed) continue;
    if (local.messages.length === incoming.messages.length) {
      // Compare the entire state, ignoring *only* the device's mark pointers.
      const normalized = { ...local, messages: local.messages.map((m, i) =>
        ({ ...m, keeps: incoming.messages[i].keeps })) };
      fingerprint ??= stateIdentityFingerprint(incoming);
      if (stateIdentityFingerprint(normalized) !== fingerprint) {
        const events = local.eventLog?.events ?? [];
        const lostEvents = events.length > 0 && events.every((e, i) => e.turn === -1 && e.interrupted
          && e.id === incoming.eventLog?.events[i]?.id && incoming.eventLog.events[i].turn >= 0);
        const lostSummaries = !Object.keys(local.historySummaries ?? {}).length
          && Object.keys(incoming.historySummaries ?? {}).length > 0;
        if ((lostEvents || lostSummaries) && stateIdentityFingerprint({
          ...normalized,
          ...(lostEvents ? { eventLog: incoming.eventLog } : {}),
          ...(lostSummaries ? { historySummaries: incoming.historySummaries } : {}),
        }) === fingerprint && (!restore || slot.id === saves.activeId)) restore = slot;
        continue;
      }
    }
    if (slot.id === saves.activeId) return { kind: 'resume', slot };
    if (!resume || local.messages.length > resume.state!.messages.length) resume = slot;
  }
  return resume ? { kind: 'resume', slot: resume } : restore ? { kind: 'restore', slot: restore } : null;
}

/** 重复导入脱钩：玩家确认要复制一份时照常建槽，但新槽换一套
 * 消息身份（id/turnId 重 mint、round 保留、删 messageOrigin），
 * 否则与原槽逐条同 turnId，版本切换器把同一份内容计成两个
 * 版本（1/2、2/2 逐字相同）。世界种子保留——复制就是同一
 * 世界接着分岔，分享导入的新掷种子是另一口径。 */
export function detachDuplicateIdentity(state: GameState): GameState {
  const next = JSON.parse(JSON.stringify(state)) as GameState;
  delete next.messageOrigin;
  const turnMap = new Map<string, string>();
  const messageMap = new Map<string, string>();
  for (const m of next.messages) {
    const oldId = m.id;
    m.id = mintMessageId();
    if (typeof oldId === 'string') messageMap.set(oldId, m.id);
    if (typeof m.turnId === 'string') {
      if (!turnMap.has(m.turnId)) turnMap.set(m.turnId, mintTurnId());
      m.turnId = turnMap.get(m.turnId);
    }
  }
  for (const ann of next.inferenceAnnotations ?? []) {
    if (ann.messageId && messageMap.has(ann.messageId))
      ann.messageId = messageMap.get(ann.messageId);
    if (ann.turnId && turnMap.has(ann.turnId))
      ann.turnId = turnMap.get(ann.turnId);
  }
  return next;
}

/**
 * 把校验通过的存档写入一个全新槽位（不覆盖任何现有槽位）。
 * v2 可用时走 archive.import（策略 A-7：先迁移再建槽，单事务提交）；
 * v2 不可用时（Bun 测试、无 IDB 环境）走旧路——翻转前旧路活着，导入不能因此断掉。
 * 两种路的对外契约一致：成功后 activeId 已切至新槽；失败不触碰当前存档。
 */
export async function importToNewSlot(res: ImportResult, slotName: string): Promise<{ ok: boolean; slot?: SaveSlot; error?: string; detachedDuplicate?: boolean }> {
  if (!res.ok || !res.state) return { ok: false, error: '存档未通过校验，未做任何改动' };
  // 提交时复查（预览后槽集可能已变）：与现有槽完全相同则脱钩
  // 身份建独立副本，不拒绝——玩家真想复制一份是合法操作，
  // 只是不能冒充同一条消息的另一个版本。
  const dup = exactDuplicateSlot(res.state);
  const effective = dup
    ? { ...res, state: detachDuplicateIdentity(res.state) } : res;
  const out = v2Available() && getSavesBackend() === 'idb'
    ? await importToNewSlotViaArchive(effective, slotName)
    : await importToNewSlotLegacy(effective, slotName);
  return dup && out.ok ? { ...out, detachedDuplicate: true } : out;
}

/** 档头和槽记录随同一事务提交。仅在事务完成后发布内存槽，不做事后补偿写。 */
async function importToNewSlotViaArchive(res: ImportResult, slotName: string): Promise<{ ok: boolean; slot?: SaveSlot; error?: string }> {
  const state = res.state!;
  const name = uniqueSlotName(sanitizeSlotName(slotName));
  let built: Awaited<ReturnType<typeof buildImportBatch>>;
  try {
    built = await buildImportBatch(state, name, { quarantined: res.quarantined });
  } catch (e) {
    return { ok: false, error: `导入迁移扫描失败，未做任何改动：${e instanceof Error ? e.message : String(e)}` };
  }
  const { batch, slotId } = built;
  const slot: SaveSlot = {
    id: slotId, name, state: built.state, savedAt: built.state.updatedAt ?? new Date().toISOString(),
    storeId: 'wanshi', branchId: 'main', revision: 0, canonicalSaveId: slotId, migrationVersion: 'mig-v1',
  };
  const result = await commitImportedSlot(slot, batch);
  if (result === 'saved') return { ok: true, slot };
  if (result === 'detached') return { ok: false, error: '新槽已写入，但页面状态有变。请先备份未保存内容，再重新载入。' };
  return { ok: false, error: getSaveWriteBlockReason() ?? '导入未提交，存档有变或正在保存，请稍后重试。' };
}

/** 旧路：建槽时先不写盘，状态填好后只写一次。persist 失败时回滚内存并返回失败，当前存档不受影响。 */
async function importToNewSlotLegacy(res: ImportResult, slotName: string): Promise<{ ok: boolean; slot?: SaveSlot; error?: string }> {
  if (!res.state) return { ok: false, error: '存档未通过校验，未做任何改动' };
  const saves = getSaves();
  const prevActiveId = saves.activeId;
  // P2-6：建槽时先不写盘，状态填好后只写一次（原来是空槽写一次、填好再写一次，共 3 次含回滚）。
  const slot = newSlot(uniqueSlotName(sanitizeSlotName(slotName)), { persist: false });
  slot.state = res.state;
  if (res.state.updatedAt) slot.savedAt = res.state.updatedAt;
  // 写盘落袋才算成功：IDB 后端 persistSaves 只排队，flush 等它真正写进去。
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) {
    // 回滚：从内存摘除新槽并恢复原 activeId；写入失败时持久化层本就未变更。
    // 回滚写入本身也要等落袋——落不下去就写进报错里，别让用户以为已经安全了。
    saves.slots = saves.slots.filter(s => s.id !== slot.id);
    saves.activeId = prevActiveId && saves.slots.some(s => s.id === prevActiveId) ? prevActiveId : (saves.slots[0]?.id ?? null);
    const rollbackOk = persistSaves() && (await flushSaves());
    return { ok: false, error: '新槽位创建失败：本机存储写入未成功，本次导入已回滚，当前存档未受影响' + (rollbackOk ? '' : '；但回滚写入也未成功，请刷新页面后检查存档是否完好') };
  }
  return { ok: true, slot };
}

/* —— 导出（B06 统一收口）：所有入口（顶栏/设置/更多/卡片行）均经本模块 —— */

export type ExportMode = 'backup' | 'share';

/** 构建导出文件内容：玩家可导出的 GameState + 格式标识 + 版本。
 * backup（默认）含世界种子，换设备接着玩抽取可复现；
 * share 给别人：剥世界种子（拿到种子能算出后续抽取）与事件 reqId，
 * 接口配置/世界设定本来就不进导出；导入分享版时程序新掷种子。 */
export function buildExportPayload(slot: SaveSlot, mode: ExportMode = 'backup'): string {
  let state = slot.state;
  if (state?.tujian?.entries) {
    const registry = state.tujian;
    const entries = Object.fromEntries(Object.entries(registry.entries).map(([name, entry]) => {
      if (!entry.core) return [name, entry];
      const { core, ...visible } = entry;
      return [name, entry.kind === '人物' && core.known && Object.keys(core.known).length
        ? { ...visible, core: { known: core.known } } : visible];
    }));
    state = { ...state, tujian: { ...registry, entries } };
  }
  if (state && state.genre === undefined) state = { ...state, genre: 'xianxia' };
  // v1.3.15：导出文件里不要时间——exportedAt 与 state.updatedAt 都不写，只改导出文件，本地存档不动。
  // 导入侧本来就容忍缺 updatedAt（校验只在类型非法时重置；slot.savedAt、savedAt 摘要都有 now/null 兜底），老文件照常能导。
  if (state) {
    state = { ...state };
    delete (state as Partial<GameState>).updatedAt;
    if (mode === 'share') {
      delete (state as Partial<GameState>).worldSeed;
      // A reader's bookmarks and the address of their parent save belong
      // to this device. Share the story, never activate their pins elsewhere.
      delete state.messageOrigin;
      state.messages = state.messages.map(message => {
        if (!message?.keeps) return message;
        const { keeps: _keeps, ...published } = message;
        return published;
      });
      // 未来的点子与模型打算不随分享走：接收方续玩不需要，留着是剧透。
      delete (state as Partial<GameState>).inspirations;
      delete (state as Partial<GameState>).modelPlan;
      delete (state as Partial<GameState>).compactionFocus;
      // 推断标注含工具参数（打算/灵感/图鉴内核），整表不随分享走。
      delete (state as Partial<GameState>).inferenceAnnotations;
      delete (state as Partial<GameState>).inferenceAnnotationsOmitted;
      if (state.eventLog?.events?.length) {
        state = {
          ...state,
          eventLog: {
            ...state.eventLog,
            events: state.eventLog.events.map(e => {
              if (e.reqId === undefined) return e;
              const { reqId: _reqId, ...rest } = e;
              return rest;
            }),
          },
        };
      }
    }
  }
  const payload = {
    format: SAVE_FORMAT, version: SUPPORTED_VERSION, state,
    ...(mode === 'share' ? { share: true } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * REPORT-132：导出前合并 MIND 冷段。分层后 state 只剩热层+manifest，
 * 同步导出会静默丢冷段信念、导入后 manifest 悬空。无 manifest 照常；
 * 有 manifest 必须全量合并成功才出文件，缺段/损坏返回 null 拒绝导出。
 * kv 仅测试注入，生产走真 IDB。与 mindHost 开关无关：段已落盘就须带回。
 */
export async function buildExportPayloadWithCold(
  slot: SaveSlot, kv?: MindColdKv, mode: ExportMode = 'backup',
): Promise<string | null> {
  return (await buildExportPayloadWithColdResult(slot, kv, mode)).payload;
}

/** REPORT-140：同上但拒绝时带具体原因，UI 明说给玩家（139 登记：
 * 只显示「导出失败」玩家不知道重试无用）。 */
export async function buildExportPayloadWithColdResult(
  slot: SaveSlot, kv?: MindColdKv, mode: ExportMode = 'backup',
): Promise<{ payload: string | null; error?: string }> {
  const manifest = slot.state?.mind?.coldManifest;
  if (manifest === undefined || !slot.state) return { payload: buildExportPayload(slot, mode) };
  try {
    // 登记损坏（含空数组）不等于没有冷段。校验通过后才按登记读盘。
    if (validateColdManifest(manifest) !== null)
      return { payload: null, error: '导出已取消：人物记忆冷段登记损坏，导出会丢记忆' };
    const r = await coldHostLoad<GameState>(slot.state, slot.id, { enabled: true, kv });
    if (r.missing.length || r.corrupt.length)
      return { payload: null, error: `导出已取消：人物记忆冷段缺失或损坏（缺 ${r.missing.length} 段、坏 ${r.corrupt.length} 段），导出会丢记忆` };
    // full 仅说明段齐全，热层非法时仍可能合并失败；空槽号还会原样返回。
    if (!r.ok || r.mode !== 'full' || !r.state.mind || r.state.mind.coldManifest !== undefined)
      return { payload: null, error: '导出已取消：人物记忆未能完整合并，原存档未改动' };
    return { payload: buildExportPayload({ ...slot, state: r.state }, mode) };
  } catch {
    return { payload: null, error: '导出已取消：读取人物记忆冷段失败，导出会丢记忆' };
  }
}

/** 单槽导出下载：文件名取清洗后的槽名（B01-Q14）；空槽由调用方拦截；
 * 失败返回 ok=false 与具体原因（REPORT-140），调用方明说给玩家。 */
export async function downloadSlotExport(
  slot: SaveSlot, mode: ExportMode = 'backup',
): Promise<{ ok: boolean; error?: string }> {
  try {
    const { payload, error } = await buildExportPayloadWithColdResult(slot, undefined, mode);
    if (payload === null) return { ok: false, error };
    const blob = new Blob([payload], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = mode === 'share'
      ? '种种-分享卷.json'
      : '种种-' + sanitizeSlotName(slot.name) + '-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return { ok: true };
  } catch {
    return { ok: false, error: '导出失败，请稍后重试' };
  }
}

/* —— 多槽安全操作（B05）：统一「先持久化检查、失败即回滚」，失败时内存态恢复原状并返回明确错误 —— */

function rollbackActive(saves: { slots: SaveSlot[]; activeId: string | null }, prevActiveId: string | null) {
  saves.activeId = prevActiveId && saves.slots.some(s => s.id === prevActiveId) ? prevActiveId : (saves.slots[0]?.id ?? null);
}

/** 新建槽位（含持久化检查与回滚）；沿用既有接口语义：建槽即切 activeId；槽名自动清洗去重 */
export async function createSlotSafe(name: string): Promise<{ ok: boolean; slot?: SaveSlot; error?: string }> {
  const saves = getSaves();
  const prevActiveId = saves.activeId;
  const slot = newSlot(uniqueSlotName(sanitizeSlotName(name)), { persist: false });
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) {
    saves.slots = saves.slots.filter(s => s.id !== slot.id);
    rollbackActive(saves, prevActiveId);
    persistSaves();
    return { ok: false, error: '新建存档失败：本机存储写入未成功，已回滚，当前存档未受影响' };
  }
  return { ok: true, slot };
}

/** 重命名（含持久化检查与回滚；失败恢复原名） */
export async function renameSlotSafe(slot: SaveSlot, name: string): Promise<{ ok: boolean; error?: string }> {
  const prev = slot.name;
  renameSlot(slot, name, { persist: false });
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) {
    slot.name = prev;
    persistSaves();
    return { ok: false, error: '重命名失败：本机存储写入未成功，已恢复原名' };
  }
  return { ok: true };
}

/** 删除槽位（含持久化检查与回滚；保持 storage 层既有语义，含删除最后一个槽位） */
export async function removeSlotSafe(
  slot: SaveSlot,
  kv?: import('./mind/coldIdb').MindColdKv,
): Promise<{ ok: boolean; error?: string }> {
  const saves = getSaves();
  // Vue may pass a proxy from the management page. Resolve the actual
  // owned slot by ID before taking the rollback snapshot.
  const prevIndex = saves.slots.findIndex(s => s.id === slot.id);
  if (prevIndex < 0) return { ok: false, error: '存档已变化，请重新确认' };
  const original = saves.slots[prevIndex]!;
  const prevActiveId = saves.activeId;
  // REPORT-142：冷段清理推迟到落盘成功后，回滚时记忆完好。
  deleteSlot(original, { purgeCold: false, persist: false });
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) {
    if (!saves.slots.some(s => s.id === original.id)) saves.slots.splice(Math.min(prevIndex, saves.slots.length), 0, original);
    const previous = saves.slots.find(s => s.id === prevActiveId);
    if (previous) switchSlot(previous, { persist: false });
    else rollbackActive(saves, prevActiveId);
    persistSaves();
    return { ok: false, error: '删除失败：本机存储写入未成功，已恢复存档' };
  }
  await purgeSlotColdSegments(slot.id, kv);
  return { ok: true };
}

/** 切换槽位：先把当前进度 flush 进当前槽（数据安全：不丢未保存进度），flush 持久化失败则中止切换保留原状 */
export async function switchSlotSafe(state: GameState, slot: SaveSlot): Promise<{ ok: boolean; error?: string }> {
  const scheduled = saveState(state);
  if (!scheduled || !(await flushSaves())) return { ok: false, error: '当前进度保存失败，已取消切换，停留在原存档' };
  const previous = activeSlot();
  const switched = switchSlot(slot);
  if (!switched || !(await flushSaves())) {
    if (previous) switchSlot(previous, { persist: false });
    return { ok: false, error: '切换未能提交，请备份并重新载入存档' };
  }
  return { ok: true };
}

/* —— 导入编排：预检（零写入）→ 预览确认 → 建新槽 → 按玩家选择回填附带设定。
   选文件不再直接落地：附带接口/世界设定默认不生效，确认时才按选择处置。 —— */

export interface ImportSaveOutcome {
  ok: boolean;
  /** 用户可读的失败原因 */
  error?: string;
  /** 导入后新槽位名（文件名清洗而来） */
  slotName?: string;
  /** 角色摘要（名号/境界/条数，来自 B02 校验结果） */
  summary?: ImportSummary | null;
  /** 软修复明细 */
  warnings: string[];
  /** 分部结果：槽成功不因附带失败回滚，附带失败明说 */
  parts?: {
    slot: 'saved' | 'failed' | 'detached';
    settings: 'skipped' | 'saved-disabled' | 'saved-active' | 'duplicate' | 'not-persisted' | 'absent';
    worlds: { saved: number; duplicate: number; notPersisted: number; skipped: number };
  };
}

export interface ImportPreview {
  fileName: string;
  fileSize: number;
  mode: 'envelope' | 'bare';
  /** 将建的槽名（已去重，确认时若被占用会再去重并在结果里明示） */
  slotName: string;
  summary: ImportSummary;
  warnings: string[];
  quarantinedCount: number;
  /** 与现有槽同姓名+同消息数+同保存时间，疑似重复导入 */
  possibleDuplicate: boolean;
  /** 与该槽内容完全相同（指纹一致）；确认导入建独立副本 */
  exactDuplicateSlotName: string | null;
  /** 消息历史是该槽的旧节点快照（真前缀），导入后从那里分岔 */
  ancestorSlotName: string | null;
  existingSlotCount: number;
  settings: null | {
    name: string;
    /** 只露 host，永不显示密钥 */
    host: string;
    model: string;
    fileEnabled: boolean;
    hasKey: boolean;
    duplicate: boolean;
  };
  worlds: Array<{
    name: string;
    chars: number;
    /** 导入后超帽未保存字数（含文件内已记的） */
    omittedChars: number;
    fileEnabled: boolean;
    duplicate: boolean;
  }>;
  extrasDiagnostic?: ImportExtrasDiagnostic;
}

export interface PendingImport {
  preview: ImportPreview;
  result: ImportResult;
  fileName: string;
  /** 成功提交后失效，同一 pending 不许重复提交建多个槽 */
  consumed?: boolean;
}

export type ImportSettingsChoice = 'disabled' | 'active' | 'skip';
export type ImportWorldsChoice = 'disabled' | 'enabled' | 'skip';

/** 损坏/写阻断时导入写不进去，预检前就拦下并指路，不让玩家白选文件。 */
export function importBlockReason(): string | null {
  if (isSavesCorrupt()) {
    const info = getSavesCorruptInfo();
    if (info?.reason === 'newer') return '当前存档是更新版本写的，先升级应用；现在导入也写不进去。';
    return '当前存档读不出来、已停止写入。先到设置里下载备份，或放弃损坏档后再导入。';
  }
  return getSaveWriteBlockReason();
}

function settingsHost(url: string): string {
  try { return new URL(url).host || url; } catch { return url; }
}

function isDuplicateSettings(settings: ImportSettings): boolean {
  const model = settings.model || settings.models?.find(m => m.enabled)?.id || settings.models?.[0]?.id || '';
  return getApis().items.some(p => p.url === settings.url && p.key === settings.key
    && (p.model === model || p.models.some(m => m.id === model)));
}

function isDuplicateWorld(world: ImportWorld): boolean {
  const content = world.content.slice(0, WORLD_CONTENT_CAP);
  return getWorlds().items.some(w => w.name === world.name && w.content === content);
}

/**
 * 预检：字节闸 → 读文件 → 完整校验 → 预览摘要。零写入，
 * 取消预览后 saves/apis/worlds 与导入前完全一致。
 */
export async function preflightImportFile(
  file: Pick<File, 'name' | 'size' | 'text'>,
): Promise<{ ok: true; pending: PendingImport } | { ok: false; error: string; warnings: string[] }> {
  const blocked = importBlockReason();
  if (blocked) return { ok: false, error: blocked, warnings: [] };
  if (typeof file.size === 'number' && file.size > MAX_IMPORT_BYTES) {
    recordAudit('import', 'rejected');
    return { ok: false, error: '文件过大（超过 64MB），不是有效的存档，未读取文件', warnings: [] };
  }
  let text = '';
  try { text = await file.text(); } catch {
    recordAudit('import', 'failed');
    return { ok: false, error: '文件读取失败，请重试', warnings: [] };
  }
  const res = parseImportText(text);
  if (!res.ok || !res.state || !res.summary || !res.mode) {
    recordAudit('import', 'rejected');
    return { ok: false, error: res.error || '导入失败：存档未通过校验', warnings: res.warnings };
  }
  if (res.warnings.length) recordAudit('import', 'repaired');
  const summary = res.summary;
  const exactDup = exactDuplicateSlot(res.state);
  const possibleDuplicate = !!exactDup || getSaves().slots.some(slot => {
    if (!slot.state) return false;
    const c = isPlainObject(slot.state.character) ? slot.state.character as Record<string, unknown> : {};
    const name = typeof c['姓名'] === 'string' ? c['姓名'] : null;
    return !!summary.charName && name === summary.charName
      && slot.state.messages?.length === summary.msgCount
      && !!summary.savedAt && slot.savedAt === summary.savedAt;
  });
  const preview: ImportPreview = {
    fileName: file.name,
    fileSize: file.size,
    mode: res.mode,
    slotName: uniqueSlotName(sanitizeSlotName(file.name)),
    summary,
    warnings: res.warnings,
    quarantinedCount: res.quarantined?.length ?? 0,
    possibleDuplicate,
    exactDuplicateSlotName: exactDup?.name ?? null,
    ancestorSlotName: exactDup ? null : ancestorSlotName(res.state),
    existingSlotCount: getSaves().slots.length,
    settings: res.settings ? {
      name: res.settings.name || '导入的接口',
      host: settingsHost(res.settings.url),
      model: res.settings.model || res.settings.models?.find(m => m.enabled)?.id || res.settings.models?.[0]?.id || '',
      fileEnabled: res.settings.enabled !== false,
      hasKey: !!res.settings.key,
      duplicate: isDuplicateSettings(res.settings),
    } : null,
    worlds: (res.worlds ?? []).map(w => ({
      name: w.name,
      chars: w.content.length,
      omittedChars: (w.contentOmittedChars ?? 0) + Math.max(0, w.content.length - WORLD_CONTENT_CAP),
      fileEnabled: w.enabled !== false,
      duplicate: isDuplicateWorld(w),
    })),
    extrasDiagnostic: res.extrasDiagnostic,
  };
  return { ok: true, pending: { preview, result: res, fileName: file.name } };
}

/**
 * 确认导入：建新槽并切换为当前（不覆盖现有槽），附带设定按选择处置。
 * 默认接口停用不切换、世界设定停用；重复附带跳过不堆份；分部报告。
 */
export async function commitPendingImport(
  pending: PendingImport,
  choices?: { settings?: ImportSettingsChoice; worlds?: ImportWorldsChoice },
): Promise<ImportSaveOutcome> {
  const res = pending.result;
  if (pending.consumed)
    return { ok: false, error: '这份导入已经提交过了，未重复建槽', warnings: res.warnings };
  const blocked = importBlockReason();
  if (blocked) return { ok: false, error: blocked, warnings: res.warnings };
  const applied = await importToNewSlot(res, pending.fileName);
  if (applied.ok) pending.consumed = true;
  if (!applied.ok || !applied.slot) {
    recordAudit('persistence', 'failed');
    const detached = !!applied.error && applied.error.includes('已写入');
    return {
      ok: false,
      error: applied.error || '导入失败：新槽位创建未成功',
      warnings: res.warnings,
      parts: {
        slot: detached ? 'detached' : 'failed',
        settings: res.settings ? 'skipped' : 'absent',
        worlds: { saved: 0, duplicate: 0, notPersisted: 0, skipped: res.worlds?.length ?? 0 },
      },
    };
  }
  if (applied.detachedDuplicate)
    res.warnings.push('这份存档与现有存档内容完全相同，已建为独立副本（不算同一条消息的另一个版本）');
  const parts: NonNullable<ImportSaveOutcome['parts']> = {
    slot: 'saved',
    settings: res.settings ? 'skipped' : 'absent',
    worlds: { saved: 0, duplicate: 0, notPersisted: 0, skipped: 0 },
  };
  const settingsChoice = choices?.settings ?? 'disabled';
  if (res.settings && settingsChoice !== 'skip') {
    if (isDuplicateSettings(res.settings)) {
      parts.settings = 'duplicate';
    } else {
      const saved = saveApiProfile(
        { ...res.settings, name: res.settings.name || '导入的接口' },
        null,
        false,
        { activate: settingsChoice === 'active' },
      );
      parts.settings = !saved.persisted ? 'not-persisted'
        : settingsChoice === 'active' ? 'saved-active' : 'saved-disabled';
    }
  }
  const worldsChoice = choices?.worlds ?? 'disabled';
  for (const w of res.worlds ?? []) {
    if (worldsChoice === 'skip') { parts.worlds.skipped++; continue; }
    if (isDuplicateWorld(w)) { parts.worlds.duplicate++; continue; }
    const persisted = addWorld(w.name, w.content, w.contentOmittedChars ?? 0, {
      enabled: worldsChoice === 'enabled',
    });
    if (persisted) parts.worlds.saved++;
    else parts.worlds.notPersisted++;
  }
  return {
    ok: true,
    slotName: applied.slot.name,
    summary: res.summary,
    warnings: res.warnings,
    parts,
  };
}

/** 兼容旧调用：预检+默认选择（附带不生效）。新 UI 走预览确认。 */
export async function importSaveFile(file: File): Promise<ImportSaveOutcome> {
  const pre = await preflightImportFile(file);
  if (!pre.ok) return { ok: false, error: pre.error, warnings: pre.warnings };
  return commitPendingImport(pre.pending);
}

/** 迁移备份恢复：验指纹后恢复为新槽，永不覆盖现槽；坏备份拒绝。
 * sourceJson 是迁移前整份槽 JSON，经导入校验/深层修复再建槽。 */
export async function restoreArchiveBackup(
  slotId: string,
): Promise<{ ok: boolean; slotName?: string; error?: string; warnings: string[] }> {
  const blocked = importBlockReason();
  if (blocked) return { ok: false, error: blocked, warnings: [] };
  const tx = await import('./transaction/index');
  const recovery = await tx.readArchiveRecovery(slotId);
  if (recovery.status === 'none') return { ok: false, error: '这份备份已不存在', warnings: [] };
  if (recovery.status === 'corrupt') return { ok: false, error: '备份校验未通过，已拒绝恢复，不会覆盖现有存档', warnings: [] };
  let source: Record<string, unknown>;
  try { source = JSON.parse(recovery.sourceJson) as Record<string, unknown>; }
  catch { return { ok: false, error: '备份内容无法解析，已拒绝恢复', warnings: [] }; }
  const baseName = typeof source.name === 'string' && source.name ? source.name : '迁移备份';
  if (source.state === null || source.state === undefined) {
    const created = await createSlotSafe(baseName + '·备份恢复');
    return created.ok && created.slot
      ? { ok: true, slotName: created.slot.name, warnings: [] }
      : { ok: false, error: created.error || '恢复失败', warnings: [] };
  }
  const res = parseImportText(JSON.stringify({ format: SAVE_FORMAT, version: SUPPORTED_VERSION, state: source.state }));
  if (!res.ok || !res.state) return { ok: false, error: res.error || '备份状态未通过校验，已拒绝恢复', warnings: res.warnings };
  const applied = await importToNewSlot(res, baseName + '·备份恢复');
  if (!applied.ok || !applied.slot) return { ok: false, error: applied.error || '恢复失败，现有存档未受影响', warnings: res.warnings };
  if (applied.detachedDuplicate)
    res.warnings.push('备份与现有存档内容完全相同，已恢复为独立副本');
  return { ok: true, slotName: applied.slot.name, warnings: res.warnings };
}
