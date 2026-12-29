// 图鉴注册系统 · 数据层：品阶梯子 + 注册条目
// 两层结构：① 各类别先立品阶梯子（大档 + 细分层）；② 条目品级只能引用已立档位，否则打回。
import type { GameState } from '../types';
import type { CharacterRegistry } from './characters/identity';
import { createRegistry } from './characters/identity';
import { isCharacterId, type CharacterId } from './characters/ids';
import type { WorldSchema } from './worldSchema';

/* ---------- 类型 ---------- */

/** 品阶大档：如「凡品」，rank 从低到高；tiers 为细分层名（下品/中品/上品/极品…，层数不限） */
export interface TujianGrade {
  name: string;
  rank: number;
  color: string;
  desc?: string;
  tiers?: string[];
  fx?: string;
}

export const CHARACTER_CORE_LABELS = {
  drive: '驱动', experiences: '经历', fear: '恐惧', maturity: '心智', speech: '说话方式', relationships: '关键关系',
} as const;

type CharacterCoreField = keyof typeof CHARACTER_CORE_LABELS;
const coreFields = Object.keys(CHARACTER_CORE_LABELS) as CharacterCoreField[];
type CharacterCoreLayer = Partial<Record<CharacterCoreField, string | string[]>>;
export interface CharacterCore {
  known?: CharacterCoreLayer;
  hidden?: CharacterCoreLayer;
}

export function characterCoreFacts(layer: CharacterCoreLayer | undefined, field: CharacterCoreField): string[] {
  const value = layer?.[field];
  if (typeof value === 'string') return value ? [value] : [];
  return Array.isArray(value) ? value.filter(fact => typeof fact === 'string' && fact.trim()) : [];
}

export function characterCoreRows(layer?: CharacterCoreLayer): [string, string][] {
  return coreFields.flatMap(field => characterCoreFacts(layer, field)
    .map((text): [string, string] => [CHARACTER_CORE_LABELS[field], text]));
}

export function knownCharacterCoreRows(entry: TujianEntry): [string, string][] {
  return entry.kind === '人物' ? characterCoreRows(entry.core?.known) : [];
}

export function matchesTujianEntry(entry: TujianEntry, query: string): boolean {
  return !query || [entry.name, entry.desc, entry.grade, ...(entry.aliases ?? [])].some(text => text.includes(query))
    || knownCharacterCoreRows(entry).some(([, text]) => text.includes(query));
}

export function characterCores(reg: TujianRegistry): Record<string, CharacterCore> {
  return Object.fromEntries(Object.values(reg.entries).flatMap(entry =>
    entry.kind === '人物' && entry.core ? [[entry.name, entry.core]] : []));
}

function objectRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('人物内核及分层须为对象，未保存');
  return value as Record<string, unknown>;
}

function readCoreLayer(value: unknown): CharacterCoreLayer {
  if (value === undefined) return {};
  const layer = objectRecord(value);
  const parsed: CharacterCoreLayer = {};
  for (const field of coreFields) {
    const supplied = layer[field];
    if (supplied === undefined) continue;
    const facts = Array.isArray(supplied) ? supplied : [supplied];
    if (facts.some(fact => typeof fact !== 'string' || !fact.trim())) {
      throw new Error(`人物内核的${CHARACTER_CORE_LABELS[field]}须为非空文字，未保存`);
    }
    setCoreFacts(parsed, field, facts.map(fact => fact.trim()));
  }
  return parsed;
}

function setCoreFacts(layer: CharacterCoreLayer, field: CharacterCoreField, facts: string[]) {
  const unique = [...new Set(facts)];
  if (unique.length) layer[field] = unique.length === 1 && field !== 'experiences' && field !== 'relationships'
    ? unique[0] : unique;
}

export function mergeCharacterCore(previous: CharacterCore | undefined, value: unknown): CharacterCore | undefined {
  if (value === undefined) return previous;
  const input = objectRecord(value);
  if (!Object.hasOwn(input, 'known') && !Object.hasOwn(input, 'hidden')) {
    throw new Error('人物内核须包含 known 或 hidden，未保存');
  }
  const suppliedKnown = readCoreLayer(input.known);
  const suppliedHidden = readCoreLayer(input.hidden);
  const known: CharacterCoreLayer = {};
  const hidden: CharacterCoreLayer = {};
  for (const field of coreFields) {
    const oldKnown = characterCoreFacts(previous?.known, field);
    const oldHidden = characterCoreFacts(previous?.hidden, field);
    const nextKnown = characterCoreFacts(suppliedKnown, field);
    const nextHidden = characterCoreFacts(suppliedHidden, field);
    if (previous && field !== 'experiences' && [...nextKnown, ...nextHidden]
      .some(fact => !oldKnown.includes(fact) && !oldHidden.includes(fact))) {
      throw new Error(`人物内核的${CHARACTER_CORE_LABELS[field]}只允许原样揭示，人物变化请追加到经历，未保存`);
    }
    const publicFacts = [...oldKnown, ...nextKnown];
    const privateFacts = [...oldHidden, ...nextHidden].filter(fact => !publicFacts.includes(fact));
    setCoreFacts(known, field, publicFacts);
    setCoreFacts(hidden, field, privateFacts);
  }
  if (!Object.keys(known).length && !Object.keys(hidden).length) return previous;
  return { known, hidden };
}

/** 注册条目：grade 形如「凡品」或「凡品·上品」；archived=退场下架（归档不删数据，重新注册同名即回架）
 * personId（C11 接线）：人物条目绑定的程序发号 w1:person:<UUID>，同名不合并、改名不换号；
 * 只有人物条目能带 personId；旧条目没有它（缺省即未绑定，迁移计划见 characters/migration.ts）。 */
export interface TujianEntry {
  name: string;
  kind: string;
  grade: string;
  desc: string;
  personId?: CharacterId;
  core?: CharacterCore;
  aliases?: string[];
  tags?: string[];
  stats?: [string, unknown][];
  quote?: string;
  note?: string;
  archived?: boolean;
  archivedAt?: number;
  /** 注册时的消息序（P1-FIX-03：新卡保护——刚入册未出场的条目不进死卡候选；旧档无此字段） */
  createdTurn?: number;
  /** 卡面图（雷总 11-23 令）：生图工具产出后写入；方图约 800×800，卡上按底纹图路数淡铺、文字压上 */
  image?: string;
  /** 生成该图用的提示词，重生成时可对照微调 */
  imagePrompt?: string;
  /** 生图档位（C14-outbox-2）：模型点的 model_choice，随 imagePrompt 同一批进批，只记“主要/次要”；旧档无此字段按主要处理 */
  imageModelChoice?: '主要' | '次要';
}

export interface TujianRegistry {
  ladders: Record<string, TujianGrade[]>;
  entries: Record<string, TujianEntry>;
  /** 可每轮演化的世界词表（槽位称谓、字章、阶位轴与自定义类别；缺省按题材种子派生） */
  schema?: WorldSchema;
  /** 状态条目：五维、灵石、境界等修行页状态条内容，含与人物/物品的关系 */
  status?: Record<string, TujianStatus>;
  /** 任务条目：进行/完成/失败，含关联 */
  tasks?: Record<string, TujianTask>;
  /** 人物身份册（C11 接线）：程序发号的权威登记，随整份 GameState 走既有存档路保存，
   * 不经 execute 门——门里目前没有人物写命令 kind，门控持久化仍是未解决项，见接线报告。
   * 缺省即本档尚未建立身份册，调用方按旧名口径走，不许凭空发号。 */
  characters?: CharacterRegistry;
}

/** 状态与人物/物品/任务的关系：target 为已注册条目名或人物名 */
export interface TujianRelation {
  target: string;
  note?: string;
}

/** 状态条目：value 可为数字（62）或文字（筑基·中期） */
export interface TujianStatus {
  name: string;
  value: string;
  max?: string;
  desc?: string;
  relations?: TujianRelation[];
  note?: string;
}

/** 任务条目 */
export interface TujianTask {
  name: string;
  state: '进行' | '完成' | '失败';
  desc?: string;
  relations?: TujianRelation[];
  note?: string;
}

/** 图鉴分架顺序 */
export const TUJIAN_CATEGORIES = ['人物', '物品', '货币', '宗门', '地点', '其他'] as const;

/** 类别 → 分架；未识别的类别归「其他」 */
const KIND_CATEGORY: Record<string, typeof TUJIAN_CATEGORIES[number]> = {
  人物: '人物',
  货币: '货币',
  宗门: '宗门',
  地点: '地点',
  丹药: '物品', 法宝: '物品', 剑: '物品', 阵法: '物品',
  功法: '物品', 符箓: '物品', 灵兽: '物品', 材料: '物品',
};
export function kindToCategory(kind: string): typeof TUJIAN_CATEGORIES[number] {
  return KIND_CATEGORY[kind] || '其他';
}

/* ---------- 迁移 ---------- */

/** 新档预置梯子（2026-11-30 治本修图鉴不注册）：六类各一个「凡品」档，
// 细分层照手册示例（下品/中品/上品/极品）。注册一步就能成功，不用先立梯子；
// 旧档缺档的也补。颜色沿用本地版主角梯子与 TujianBoard 兜底同款 #a9a59b。 */
const DEFAULT_LADDERS: { category: (typeof TUJIAN_CATEGORIES)[number]; color: string }[] = [
  { category: '人物', color: '#a9a59b' },
  { category: '物品', color: '#a9a59b' },
  { category: '货币', color: '#a9a59b' },
  { category: '宗门', color: '#a9a59b' },
  { category: '地点', color: '#a9a59b' },
  { category: '其他', color: '#a9a59b' },
];

function seedDefaultLadders(reg: TujianRegistry): void {
  for (const { category, color } of DEFAULT_LADDERS) {
    if (!reg.ladders[category]?.some(g => g.name === '凡品')) {
      upsertLadder(reg, category, { name: '凡品', rank: 1, color, tiers: ['下品', '中品', '上品', '极品'] });
    }
  }
}

/** 旧档补图鉴字段；已损坏的注册表重置为空表 */
export function ensureTujian(state: GameState): TujianRegistry {
  const t = (state as GameState & { tujian?: TujianRegistry }).tujian;
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (t && plain(t) && plain(t.ladders) && plain(t.entries)) {
    // 深层形状修复：梯子值必须是数组、条目必须是对象且核心字段是文本，
    // 否则 seedDefaultLadders/prompt 投影会在启动或生成时抛错拖死整档。
    for (const cat of Object.keys(t.ladders)) {
      const ladder = (t.ladders as Record<string, unknown>)[cat];
      if (!Array.isArray(ladder)) { delete (t.ladders as Record<string, unknown>)[cat]; continue; }
      (t.ladders as Record<string, unknown>)[cat] = ladder.filter(g => plain(g) && typeof g.name === 'string');
    }
    for (const name of Object.keys(t.entries)) {
      const e = (t.entries as Record<string, unknown>)[name];
      if (!plain(e) || typeof e.name !== 'string' || typeof e.kind !== 'string'
        || typeof e.grade !== 'string' || typeof e.desc !== 'string') {
        delete (t.entries as Record<string, unknown>)[name];
        continue;
      }
      for (const key of ['aliases', 'tags'] as const) {
        if (e[key] !== undefined && !(Array.isArray(e[key]) && (e[key] as unknown[]).every(x => typeof x === 'string'))) delete e[key];
      }
      for (const key of ['quote', 'note', 'image', 'imagePrompt'] as const) {
        if (e[key] !== undefined && typeof e[key] !== 'string') delete e[key];
      }
    }
    if (!plain(t.status)) t.status = {};
    if (!plain(t.tasks)) t.tasks = {};
    if (t.schema !== undefined && !plain(t.schema)) delete t.schema;
    seedDefaultLadders(t);
    return t;
  }
  const fresh: TujianRegistry = { ladders: {}, entries: {}, status: {}, tasks: {} };
  (state as GameState & { tujian?: TujianRegistry }).tujian = fresh;
  seedDefaultLadders(fresh);
  return fresh;
}

/** 只读注册表访问（MEMORY-2.1-04）：上下文构建链使用，缺失时返回局部空表不写回存档 */
export function peekTujian(state: GameState): TujianRegistry {
  const t = (state as GameState & { tujian?: TujianRegistry }).tujian;
  const plain = (v: unknown): boolean => !!v && typeof v === 'object' && !Array.isArray(v);
  if (t && plain(t) && plain(t.ladders) && plain(t.entries)) return t;
  return { ladders: {}, entries: {}, status: {}, tasks: {} };
}

/* ---------- 人物身份册（C11 接线） ---------- */

/** 取身份册，没有就地建一个空册（与 ensureTujian 同口径：就地建册，不写盘；
 * 身份册随整份 GameState 走既有存档路，不另建写盘旁路）。 */
export function ensureCharacterRegistry(reg: TujianRegistry): CharacterRegistry {
  if (!reg.characters || typeof reg.characters !== 'object'
    || !reg.characters.people || typeof reg.characters.people !== 'object'
    || !Array.isArray(reg.characters.unresolved)) {
    reg.characters = createRegistry();
  }
  return reg.characters;
}

/** 只读身份册：没有返回 undefined，不建册、不写回。 */
export function peekCharacterRegistry(reg: TujianRegistry | undefined): CharacterRegistry | undefined {
  const c = reg?.characters;
  if (!c || typeof c !== 'object' || !c.people || typeof c.people !== 'object' || !Array.isArray(c.unresolved)) return undefined;
  return c;
}

/** 查某个人物 ID 名下绑了哪些图鉴条目（只记 ID 与引用，不塞快照）。 */
export function findEntriesByPersonId(reg: TujianRegistry, personId: CharacterId): TujianEntry[] {
  if (!isCharacterId(personId)) throw new Error('Invalid character ID');
  return Object.values(reg.entries).filter(entry => entry.personId === personId);
}

/** 查某条目名绑的人物 ID；旧条目未绑定返回 undefined，不猜。 */
export function personIdForEntryName(reg: TujianRegistry, name: string): CharacterId | undefined {
  const entry = reg.entries[name];
  return entry?.personId;
}

/**
 * 把已有条目绑到已在册的人物上。调用方须先经 resolvePersonByName 精确解析
 * （唯一命中才调这里）；歧义、未知人物、条目已绑另一人一律拒绝，不合并、不覆盖。
 */
export function linkEntryToPerson(reg: TujianRegistry, registry: CharacterRegistry, name: string, personId: CharacterId): TujianEntry {
  if (!isCharacterId(personId)) throw new Error('Invalid character ID');
  if (!registry.people[personId]) throw new Error('人物未在册，不能绑定条目');
  const entry = reg.entries[name];
  if (!entry) throw new Error('图鉴条目不存在：' + name);
  if (entry.kind !== '人物') throw new Error('只有人物条目能绑定人物 ID');
  if (entry.personId && entry.personId !== personId) throw new Error('同名不同人：条目已属于另一人物，不覆盖');
  entry.personId = personId;
  return entry;
}

/* ---------- 状态与任务 ---------- */

/** 新增或更新状态条目（同名替换）；name/value 必填 */
export function upsertStatus(reg: TujianRegistry, s: TujianStatus): void {
  if (!s.name || !s.value) throw new Error('状态缺少名字或当前值');
  if (!reg.status) reg.status = {};
  reg.status[s.name] = s;
}

/** 新增或更新任务条目（同名替换）；state 缺省为「进行」 */
export function upsertTask(reg: TujianRegistry, k: TujianTask): void {
  if (!k.name) throw new Error('任务缺少名字');
  if (!reg.tasks) reg.tasks = {};
  reg.tasks[k.name] = k;
}

/* ---------- 品级解析与校验 ---------- */

/** 「凡品·上品」→ { big: '凡品', tier: '上品' }；无细分则 tier 为空 */
export function parseGrade(grade: string): { big: string; tier: string } {
  const i = grade.indexOf('·');
  return i < 0 ? { big: grade, tier: '' } : { big: grade.slice(0, i), tier: grade.slice(i + 1) };
}

/** 在指定类别的梯子里找档位；细分层必须在该大档声明的 tiers 里 */
export function findGrade(reg: TujianRegistry, category: string, grade: string): TujianGrade | null {
  const ladder = reg.ladders[category];
  if (!ladder) return null;
  const { big, tier } = parseGrade(grade);
  const g = ladder.find(x => x.name === big);
  if (!g) return null;
  if (tier && !(g.tiers || []).includes(tier)) return null;
  return g;
}

/** 新增或更新档位（同名替换），按 rank 从高到低排序 */
export function upsertLadder(reg: TujianRegistry, category: string, g: TujianGrade): void {
  if (!g.name || typeof g.rank !== 'number' || !g.color) throw new Error('档位缺少名字、rank 或颜色');
  if (g.tiers && !Array.isArray(g.tiers)) throw new Error('细分层格式不正确');
  if (!reg.ladders[category]) reg.ladders[category] = [];
  const ladder = reg.ladders[category];
  const i = ladder.findIndex(x => x.name === g.name);
  if (i >= 0) {
    const prev = ladder[i];
    ladder[i] = { ...prev, ...g, tiers: g.tiers?.length ? g.tiers : prev.tiers, fx: g.fx ?? prev.fx };
  } else ladder.push(g);
  ladder.sort((a, b) => b.rank - a.rank);
}

/** 注册条目：品级必须引用该类已立档位，否则打回；同名重注册即回架（清除归档标记）
 * C11 接线：人物条目的 personId 是身份，不许借重注册换人——新 personId 与已绑的不同
 * 直接打回（同名不同人）；新条目没带 personId 时保留旧绑定，不剥离身份；非人物条目带 personId 打回。 */
export function upsertEntry(reg: TujianRegistry, e: TujianEntry): void {
  if (!e.name || !e.kind || !e.desc) throw new Error('条目缺少名字、类别或介绍');
  const mappedSlot = reg.schema?.kinds?.[e.kind]?.slot;
  const category = mappedSlot
    ? ({ person: '人物', object: '物品', place: '地点', group: '宗门', currency: '货币', concept: '其他' } as const)[mappedSlot]
    : kindToCategory(e.kind);
  if (e.grade && !findGrade(reg, category, e.grade)) {
    throw new Error(`品级「${e.grade}」未在「${category}」架上立档，请先立梯子`);
  }
  const previous = Object.hasOwn(reg.entries, e.name) ? reg.entries[e.name] : undefined;
  if (e.kind !== '人物' && (e.core !== undefined || previous?.core)) throw new Error('只有人物条目可以带内核，未保存');
  if (e.kind !== '人物' && e.personId !== undefined) throw new Error('只有人物条目可以绑定人物 ID，未保存');
  if (e.kind === '人物') {
    if (e.personId !== undefined && !isCharacterId(e.personId)) throw new Error('人物 ID 格式非法，未保存');
    if (previous?.personId && e.personId !== undefined && previous.personId !== e.personId) {
      throw new Error(`同名不同人：${e.name}已绑定另一人物，不覆盖`);
    }
    if (previous?.personId && e.personId === undefined) e.personId = previous.personId;
    const core = mergeCharacterCore(previous?.core, e.core);
    if (core) e.core = core;
    else delete e.core;
  }
  e.archived = false;
  delete e.archivedAt;
  reg.entries[e.name] = e;
}

/* ---------- 图鉴清账（雷总 11-23 令：退场即下架，归档不删数据） ---------- */

/** 条目容量软上限：达到后在回执里提醒优先下架死卡，不做静默删除 */
export const TUJIAN_MAX_ENTRIES = 300;

/** 下架条目：移入归档区（数据保留，图鉴主货架与事件查询不再出现）；同名重新注册即回架 */
export function archiveEntry(reg: TujianRegistry, name: string): boolean {
  const e = reg.entries[name];
  if (!e) return false;
  // 重复下架是幂等 no-op：已归档的条目不再重打 archivedAt 时间戳，
  // 否则同一张卡重提一次快照就变一次（毫秒边界抖动，toolGateW2cb ③ 全量偶发失败）。
  if (!e.archived) {
    e.archived = true;
    e.archivedAt = Date.now();
  }
  return true;
}

/** 删除状态条目（硬删：状态是当前态，无归档价值） */
export function deleteStatus(reg: TujianRegistry, name: string): boolean {
  if (!reg.status || !reg.status[name]) return false;
  delete reg.status[name];
  return true;
}

/** 删除任务条目（硬删：完结任务的事实已归卷宗与事件流水） */
export function deleteTask(reg: TujianRegistry, name: string): boolean {
  if (!reg.tasks || !reg.tasks[name]) return false;
  delete reg.tasks[name];
  return true;
}

/** 相似名检测：双向子串匹配（对齐事件实体命中口径），返回疑似重复的已有条目名（不含同名） */
export function findSimilarEntries(reg: TujianRegistry, name: string, aliases: string[] = []): string[] {
  const terms = [name, ...aliases].map(t => t.trim()).filter(Boolean);
  const out: string[] = [];
  for (const e of Object.values(reg.entries)) {
    if (e.name === name) continue;
    const bag = [e.name, ...(e.aliases || [])];
    if (terms.some(t => bag.some(x => x === t || x.indexOf(t) >= 0 || t.indexOf(x) >= 0)) && out.indexOf(e.name) < 0) {
      out.push(e.name);
    }
  }
  return out;
}

/* ---------- 梯子 → Tooltip 品级表 ---------- */

/**
 * 把各类梯子收拢成 Tooltip 新版品级表（两层：大阶 × 阶内小等）：
 * 每个档位名直接作 tier key（如「凡品」），tierSuffix 置空避免拼成「凡品阶」；
 * 档位的细分层（tiers）作该阶的小等；按 rank 升序排列，颜色只表示大阶。
 * 空注册表返回 undefined，让 Tooltip 落回默认表。
 */
export function registryGrades(reg: TujianRegistry): Record<string, unknown> | undefined {
  const all: TujianGrade[] = [];
  for (const category of Object.keys(reg.ladders)) all.push(...reg.ladders[category]);
  if (!all.length) return undefined;
  all.sort((a, b) => a.rank - b.rank);
  return {
    tiers: all.map(g => ({ key: g.name, color: g.color, fx: g.fx || '', subs: g.tiers || [] })),
    tierSuffix: '',
    subSuffix: '',
  };
}

/* ---------- 条目 → Tooltip 内容 ---------- */

/** 条目映射为 Tooltip 的 content 对象；可选字段缺省不带上 */
export function entryToTip(e: TujianEntry): Record<string, unknown> {
  const tip: Record<string, unknown> = { name: e.name, grade: e.grade, kind: e.kind, desc: e.desc };
  if (e.tags && e.tags.length) tip.tags = e.tags;
  // 人物气泡不带具体指标（性别/年龄/驱动/经历等）：图鉴页自己会显示，气泡只留名字、品级与一句话介绍
  if (e.kind !== '人物') {
    const known = knownCharacterCoreRows(e);
    if (known.length) tip.stats = [...(e.stats ?? []), ...known];
    else if (e.stats?.length) tip.stats = e.stats;
  }
  if (e.quote) tip.quote = e.quote;
  if (e.note) tip.note = e.note;
  if (e.image) tip.image = e.image;
  return tip;
}
