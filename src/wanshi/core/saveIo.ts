// 存档导入校验与安全导入（B02）：任何不合法、不完整或不兼容的导入文件，
// 都不得破坏用户当前存档。校验基于真实 GameState 定义（types.ts，含 A02 已落地字段）。
// 边界：不重复定义修行系统字段；A02 字段（cultivation/ledger/gameTime）与图鉴（tujian）
// 的完整性交由 migrateState（A02 职责）兜底，此处只透传。导出统一在 B06 扩展。
import { z, type ZodType } from 'zod';
import { addWorld, deleteSlot, flushSaves, getSaves, migrateState, newSlot, persistSaves, renameSlot, saveApiProfile, saveState, switchSlot, type ApiProfileInput, type SaveSlot } from './storage';
import { BASE_STATS } from '../text/statsMeta';
import { findGenre, isXianxia } from '../text/genres';
import type { GameState } from '../types';
import { validLedgerBoundary } from './ledger';

/* —— 常量 —— */
export const SAVE_FORMAT = 'wanshi-xiuzhen-save';
export const SUPPORTED_VERSION = 1;
/** 文本级大小上限（20MB），超限直接拒绝，防止超大文件拖垮解析 */
export const MAX_IMPORT_CHARS = 20 * 1024 * 1024;

/* —— 结果类型 —— */
export interface ImportSummary {
  savedAt: string | null;
  msgCount: number;
  charName: string | null;
  daoName: string | null;
  realm: string | null;
}
export type ImportSettings = Omit<ApiProfileInput, 'name' | 'model2' | 'size'> & { name?: string };
export interface ImportWorld { name: string; content: string }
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
  summary: ImportSummary | null;
  /** v59 全量档附带的接口配置/世界设定（仅识别，不自动回写） */
  settings?: ImportSettings;
  worlds?: ImportWorld[];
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
}).passthrough();

const dashPersonSchema = z.object({
  name: z.string(),
  role: z.string(),
  val: z.number().finite(),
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
}).refine(settings => settings.models?.length || !!settings.model.trim());

const worldSchema = z.object({ name: z.string(), content: z.string() }).passthrough();

const phaseSchema = z.enum(['character', 'life', 'ended']);

/** 五维：按 BASE_STATS 逐键修复（非法值 → 初始值，zod .catch 兜底），规则与 UI 回退口径一致 */
const STAT_KEYS = Object.keys(BASE_STATS) as string[];
const BASE = BASE_STATS as Record<string, number>;
const statsRepairShape: Record<string, z.ZodTypeAny> = {};
for (const k of STAT_KEYS) statsRepairShape[k] = z.number().finite().catch(BASE[k] ?? 0);
const statsRepairSchema = z.object(statsRepairShape).passthrough();

/** 数组元素过滤：核心结构不合法的元素丢弃并计数；合法元素经 schema 归一化（passthrough 保留扩展键） */
function filterBySchema<T>(raw: unknown, schema: ZodType<T>, label: string, warnings: string[]): T[] {
  if (!Array.isArray(raw)) return [];
  const out: T[] = [];
  let dropped = 0;
  for (const el of raw) {
    const r = schema.safeParse(el);
    if (r.success) out.push(r.data);
    else dropped++;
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

/**
 * 校验并规范化裸 state（硬校验不过返回失败原因；软修复计入 warnings）。
 * 分工：必需字段与元素结构在此把关；缺失容器与 A02 字段完整性由 migrateState 兜底。
 */
function validateAndNormalize(raw: Record<string, unknown>, warnings: string[]): GameState | { hardError: string } {
  // —— 硬校验：不满足即判定“这不是一个可导入的存档” ——
  if (!isPlainObject(raw.stats)) return { hardError: '缺少必要字段：stats（五维数据）' };
  if (!Array.isArray(raw.messages)) return { hardError: '缺少必要字段：messages（对话历史）' };
  if (!phaseSchema.safeParse(raw.phase).success) return { hardError: '缺少必要字段：phase（应为 character / life / ended）' };
  if (typeof raw.ended !== 'boolean') return { hardError: '缺少必要字段：ended（应为布尔值）' };

  // —— 软修复（数据保留或确定性补齐，全部计入 warnings） ——
  raw.stats = repairStats(raw.stats, warnings);
  raw.messages = filterBySchema(raw.messages, messageSchema, '对话历史', warnings);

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
        else dash.items = filterBySchema(dash.items, dashItemSchema, '行囊', warnings);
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
  // A02 字段（cultivation/ledger/gameTime）、lastDeltas、tujian：其余透传，完整性由 migrateState 兜底
  try {
    if (!findGenre(raw.genre)) warnings.push(`当前版本不认识题材「${String(raw.genre)}」，可保留和导出。`);
    return migrateState(raw as unknown as GameState);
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
  };
}

/** 信封附带的接口配置与世界设定（v59 全量档兼容）；识别失败即忽略，不阻塞导入 */
function extractExtras(data: Record<string, unknown>): { settings?: ImportSettings; worlds?: ImportWorld[] } {
  const out: { settings?: ImportSettings; worlds?: ImportWorld[] } = {};
  const s = settingsSchema.safeParse(data.settings);
  if (s.success) out.settings = s.data;
  if (Array.isArray(data.worlds)) {
    const ws = filterBySchema<ImportWorld>(data.worlds, worldSchema, '世界设定', []);
    if (ws.length) out.worlds = ws;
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
    if (text.length > MAX_IMPORT_CHARS) return fail('文件过大（超过 20MB），不是有效的存档');
    let data: unknown;
    try { data = JSON.parse(text); } catch { return fail('JSON 格式错误：文件不是合法的 JSON'); }
    if (!isPlainObject(data)) return fail('存档结构不合法：顶层应为 JSON 对象');

    const warnings: string[] = [];
    let raw: Record<string, unknown>;
    let mode: 'envelope' | 'bare';
    let extras: { settings?: ImportSettings; worlds?: ImportWorld[] } = {};

    if (data.format !== undefined) {
      mode = 'envelope';
      if (data.format !== SAVE_FORMAT) return fail('不是《种种》的存档文件（format 标识不符）');
      const v = z.number().int().safeParse(data.version);
      if (!v.success) return fail('存档版本信息不合法');
      if (v.data > SUPPORTED_VERSION) return fail(`存档来自更新版本（v${v.data}），当前应用支持到 v${SUPPORTED_VERSION}，请先升级应用再导入`);
      if (v.data < 1) return fail('存档版本不合法');
      if (!isPlainObject(data.state)) return fail('文件缺少 state 字段，可能不是完整导出的存档');
      raw = data.state;
      extras = extractExtras(data);
    } else {
      mode = 'bare';
      raw = data;
    }

    const st = validateAndNormalize(raw, warnings);
    if ('hardError' in st) return fail(st.hardError);

    return {
      ok: true,
      mode,
      warnings,
      state: st,
      summary: buildSummary(st),
      settings: extras.settings,
      worlds: extras.worlds,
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

/**
 * 把校验通过的存档写入一个全新槽位（不覆盖任何现有槽位）。
 * persist 失败（配额/存储不可用）时回滚内存并返回失败，当前存档不受影响。
 * 成功后 activeId 已切至新槽（newSlot 语义），调用方随后重建界面即可。
 */
export async function importToNewSlot(res: ImportResult, slotName: string): Promise<{ ok: boolean; slot?: SaveSlot; error?: string }> {
  if (!res.ok || !res.state) return { ok: false, error: '存档未通过校验，未做任何改动' };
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

/** 构建导出文件内容：玩家可导出的 GameState + 格式标识 + 版本 */
export function buildExportPayload(slot: SaveSlot): string {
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
  }
  const payload = { format: SAVE_FORMAT, version: SUPPORTED_VERSION, state };
  return JSON.stringify(payload, null, 2);
}

/** 单槽导出下载：文件名取清洗后的槽名（B01-Q14）；空槽由调用方拦截；失败返回 false（不显示成功提示） */
export function downloadSlotExport(slot: SaveSlot): boolean {
  try {
    const blob = new Blob([buildExportPayload(slot)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '种种-' + sanitizeSlotName(slot.name) + '-' + new Date().toISOString().slice(0, 10) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return true;
  } catch {
    return false;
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
  const slot = newSlot(uniqueSlotName(sanitizeSlotName(name)));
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
  renameSlot(slot, name);
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) {
    slot.name = prev;
    persistSaves();
    return { ok: false, error: '重命名失败：本机存储写入未成功，已恢复原名' };
  }
  return { ok: true };
}

/** 删除槽位（含持久化检查与回滚；保持 storage 层既有语义，含删除最后一个槽位） */
export async function removeSlotSafe(slot: SaveSlot): Promise<{ ok: boolean; error?: string }> {
  const saves = getSaves();
  const prevIndex = saves.slots.indexOf(slot);
  const prevActiveId = saves.activeId;
  deleteSlot(slot);
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) {
    if (prevIndex >= 0) saves.slots.splice(Math.min(prevIndex, saves.slots.length), 0, slot);
    saves.activeId = prevActiveId;
    persistSaves();
    return { ok: false, error: '删除失败：本机存储写入未成功，已恢复存档' };
  }
  return { ok: true };
}

/** 切换槽位：先把当前进度 flush 进当前槽（数据安全：不丢未保存进度），flush 持久化失败则中止切换保留原状 */
export async function switchSlotSafe(state: GameState, slot: SaveSlot): Promise<{ ok: boolean; error?: string }> {
  saveState(state);
  const scheduled = persistSaves();
  if (!scheduled || !(await flushSaves())) return { ok: false, error: '当前进度保存失败，已取消切换，停留在原存档' };
  switchSlot(slot);
  return { ok: true };
}

/* —— 导入编排（B06 统一收口）：读文件 → 格式识别 → Schema 校验 → 兼容迁移 → 建新槽 → 回填 v59 附带设定。
   所有导入入口（设置抽屉 / 存档页）均经本函数；失败不影响现有存档（B02 安全语义）。 —— */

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
  /** v59 全量档附带的接口配置 / 世界设定（已确认回填） */
  settings?: ImportSettings;
  worlds?: ImportWorld[];
}

export async function importSaveFile(file: File): Promise<ImportSaveOutcome> {
  let text = '';
  try { text = await file.text(); } catch { return { ok: false, error: '文件读取失败，请重试', warnings: [] }; }
  const res = parseImportText(text);
  if (!res.ok || !res.state) return { ok: false, error: res.error || '导入失败：存档未通过校验', warnings: res.warnings };
  const applied = await importToNewSlot(res, file.name);
  if (!applied.ok || !applied.slot) return { ok: false, error: applied.error || '导入失败：新槽位创建未成功', warnings: res.warnings };
  // v59 全量档附带回填（既有能力；仅在导入成功后执行，失败不影响已导入的存档）
  if (res.settings) saveApiProfile({ ...res.settings, name: res.settings.name || '导入的接口' }, null);
  if (res.worlds?.length) for (const w of res.worlds) addWorld(w.name, w.content);
  return { ok: true, slotName: applied.slot.name, summary: res.summary, warnings: res.warnings, settings: res.settings, worlds: res.worlds };
}
