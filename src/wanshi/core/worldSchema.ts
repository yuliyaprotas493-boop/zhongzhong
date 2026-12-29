// Living Worldview Schema (WorldSchema):
// Six abstract slots serve as stable internal keys; every genre seeds its own
// natural terminology, and the model may evolve slots, rank axes, tiers, and
// custom kinds on EVERY turn via `world_define_schema` or silent `[词表]`.
import type { GameState } from '../types';
import type { GenreId } from '../text/genreMeta';
import { kindToCategory, TUJIAN_CATEGORIES, upsertLadder, type TujianRegistry } from './tujian';

export type WorldSlotKey = 'person' | 'object' | 'place' | 'group' | 'currency' | 'concept';
export type SlotTone = 'person' | 'artifact' | 'art' | 'place' | 'misc';

export interface WorldTierDef {
  name: string;
  color?: string;
  subs?: string[];
}

export interface WorldSlotSchema {
  label: string;
  glyph: string;
  rankLabel: string | null;
  tiers?: WorldTierDef[];
}

export interface WorldKindSchema {
  slot: WorldSlotKey;
  label?: string;
  glyph?: string;
  quoteLabel?: string;
}

export interface WorldSchema {
  version: number;
  note?: string;
  slots: Partial<Record<WorldSlotKey, Partial<WorldSlotSchema>>>;
  kinds?: Record<string, WorldKindSchema>;
}

export interface ResolvedWorldSchema {
  version: number;
  note?: string;
  slots: Record<WorldSlotKey, WorldSlotSchema>;
  kinds: Record<string, WorldKindSchema>;
}

export const WORLD_SLOT_KEYS: readonly WorldSlotKey[] = [
  'person', 'object', 'place', 'group', 'currency', 'concept',
];

export const SLOT_TO_CATEGORY: Record<WorldSlotKey, typeof TUJIAN_CATEGORIES[number]> = {
  person: '人物',
  object: '物品',
  place: '地点',
  group: '宗门',
  currency: '货币',
  concept: '其他',
};

export const CATEGORY_TO_SLOT: Record<string, WorldSlotKey> = {
  人物: 'person',
  物品: 'object',
  地点: 'place',
  宗门: 'group',
  组织: 'group',
  势力: 'group',
  货币: 'currency',
  其他: 'concept',
  概念: 'concept',
};

export const SLOT_TO_TONE: Record<WorldSlotKey, SlotTone> = {
  person: 'person',
  object: 'artifact',
  place: 'place',
  group: 'place',
  currency: 'misc',
  concept: 'art',
};

const SLOT_ALIASES: Record<string, WorldSlotKey> = {
  person: 'person',
  object: 'object',
  place: 'place',
  group: 'group',
  currency: 'currency',
  concept: 'concept',
  人物: 'person',
  物品: 'object',
  器物: 'object',
  物件: 'object',
  证物: 'object',
  异常物: 'object',
  地点: 'place',
  区域: 'place',
  据点: 'place',
  宗门: 'group',
  组织: 'group',
  门派: 'group',
  势力: 'group',
  机构: 'group',
  部门: 'group',
  货币: 'currency',
  资金: 'currency',
  银钱: 'currency',
  其他: 'concept',
  概念: 'concept',
  线索: 'concept',
  规则: 'concept',
  功法: 'concept',
  异闻: 'concept',
};

const TIER_PALETTE = [
  '#6E7A85', // calm slate
  '#2E7D6F', // jade
  '#3A6496', // indigo
  '#8B5C9B', // plum
  '#B07128', // bronze
  '#A94432', // cinnabar
];

export function slotToCategory(slot: WorldSlotKey): typeof TUJIAN_CATEGORIES[number] {
  return SLOT_TO_CATEGORY[slot];
}

export function categoryToSlot(category: string): WorldSlotKey {
  return CATEGORY_TO_SLOT[category] ?? 'concept';
}

export function slotToTone(slot: WorldSlotKey): SlotTone {
  return SLOT_TO_TONE[slot];
}

function makeSlots(
  person: [string, string, string | null],
  object: [string, string, string | null],
  place: [string, string, string | null],
  group: [string, string, string | null],
  currency: [string, string, string | null],
  concept: [string, string, string | null],
): Record<WorldSlotKey, WorldSlotSchema> {
  return {
    person: { label: person[0], glyph: person[1], rankLabel: person[2] },
    object: { label: object[0], glyph: object[1], rankLabel: object[2] },
    place: { label: place[0], glyph: place[1], rankLabel: place[2] },
    group: { label: group[0], glyph: group[1], rankLabel: group[2] },
    currency: { label: currency[0], glyph: currency[1], rankLabel: currency[2] },
    concept: { label: concept[0], glyph: concept[1], rankLabel: concept[2] },
  };
}

const DEFAULT_SLOTS = makeSlots(
  ['人物', '人', null],
  ['物品', '物', null],
  ['地点', '地', null],
  ['组织', '组', null],
  ['货币', '币', null],
  ['见闻', '记', null],
);

const GENRE_SEEDS: Readonly<Record<string, Record<WorldSlotKey, WorldSlotSchema>>> = {
  xianxia: makeSlots(
    ['人物', '人', '境界'],
    ['法宝与器物', '宝', '品阶'],
    ['地点', '地', null],
    ['宗门', '宗', null],
    ['货币', '币', null],
    ['功法与见闻', '法', null],
  ),
  wuxia: makeSlots(
    ['人物', '人', '武境'],
    ['器物', '器', '品阶'],
    ['地点', '地', null],
    ['门派', '派', null],
    ['银钱', '币', null],
    ['武学与见闻', '法', null],
  ),
  'east-rule-horror': makeSlots(
    ['人物', '人', null],
    ['物件', '物', '异常度'],
    ['区域', '域', null],
    ['部门', '部', null],
    ['凭证', '凭', null],
    ['守则与线索', '则', null],
  ),
  'east-city-abilities': makeSlots(
    ['人物', '人', '觉醒级'],
    ['异常物', '异', '危险度'],
    ['地点', '地', null],
    ['组织', '组', null],
    ['积分', '币', null],
    ['异能与线索', '术', null],
  ),
  'east-haunted-tales': makeSlots(
    ['人物', '人', null],
    ['器物', '器', null],
    ['地界', '地', null],
    ['组织', '组', null],
    ['资费', '币', null],
    ['异闻与线索', '闻', null],
  ),
  'criminal-investigation': makeSlots(
    ['人物', '人', null],
    ['证物', '证', null],
    ['地点', '地', null],
    ['机构', '构', null],
    ['款项', '币', null],
    ['线索', '线', null],
  ),
  forensics: makeSlots(
    ['人物', '人', null],
    ['证物', '证', null],
    ['地点', '地', null],
    ['机构', '构', null],
    ['款项', '币', null],
    ['线索', '线', null],
  ),
  'social-mystery': makeSlots(
    ['人物', '人', null],
    ['证物', '证', null],
    ['地点', '地', null],
    ['机构', '构', null],
    ['款项', '币', null],
    ['线索', '线', null],
  ),
  'psychological-mystery': makeSlots(
    ['人物', '人', null],
    ['证物', '证', null],
    ['地点', '地', null],
    ['机构', '构', null],
    ['款项', '币', null],
    ['线索', '线', null],
  ),
  'history-court-politics': makeSlots(
    ['人物', '人', '品秩'],
    ['器物与文书', '器', null],
    ['府邸与州县', '地', null],
    ['衙署与派系', '署', null],
    ['银钞', '币', null],
    ['律令与奏议', '典', null],
  ),
  'history-court-drama': makeSlots(
    ['人物', '人', '品秩'],
    ['器物与文书', '器', null],
    ['府邸与州县', '地', null],
    ['衙署与派系', '署', null],
    ['银钞', '币', null],
    ['律令与奏议', '典', null],
  ),
  business: makeSlots(
    ['人物', '人', null],
    ['资产与标的', '物', null],
    ['地点', '地', null],
    ['公司与机构', '企', null],
    ['资金', '币', null],
    ['条款与情报', '约', null],
  ),
  entertainment: makeSlots(
    ['人物', '人', '咖位'],
    ['作品与物料', '作', null],
    ['地点', '地', null],
    ['公司与剧组', '组', null],
    ['资金', '币', null],
    ['舆情与传闻', '闻', null],
  ),
  'apocalypse-survival': makeSlots(
    ['人物', '人', null],
    ['物资与装备', '物', null],
    ['据点与废墟', '地', null],
    ['营地与势力', '营', null],
    ['通货', '币', null],
    ['情报与规则', '报', null],
  ),
  'post-apocalyptic-rebuilding': makeSlots(
    ['人物', '人', null],
    ['物资与装备', '物', null],
    ['据点与废墟', '地', null],
    ['营地与势力', '营', null],
    ['通货', '币', null],
    ['情报与规则', '报', null],
  ),
  'online-game': makeSlots(
    ['人物', '人', '等级'],
    ['装备与道具', '装', '品质'],
    ['地图', '图', null],
    ['公会', '会', null],
    ['货币', '币', null],
    ['技能与任务', '技', null],
  ),
  esports: makeSlots(
    ['选手与人物', '人', '段位'],
    ['外设与数据', '器', null],
    ['赛场', '场', null],
    ['战队', '队', null],
    ['资金', '币', null],
    ['战术与版本', '策', null],
  ),
  espionage: makeSlots(
    ['人物', '人', null],
    ['密件与物件', '密', null],
    ['据点', '地', null],
    ['机构与阵营', '局', null],
    ['经费', '币', null],
    ['情报与暗号', '报', null],
  ),
  'historical-romance': makeSlots(
    ['人物', '人', null],
    ['器物', '器', null],
    ['地点', '地', null],
    ['府邸与家族', '府', null],
    ['银钱', '币', null],
    ['礼法与旧事', '典', null],
  ),
  campus: makeSlots(
    ['人物', '人', null],
    ['物件', '物', null],
    ['地点', '地', null],
    ['社团与院校', '校', null],
    ['零用', '币', null],
    ['日程与线索', '记', null],
  ),
  'youth-romance': makeSlots(
    ['人物', '人', null],
    ['物件', '物', null],
    ['地点', '地', null],
    ['社团与院校', '校', null],
    ['零用', '币', null],
    ['日程与线索', '记', null],
  ),
  'treasure-expedition': makeSlots(
    ['人物', '人', null],
    ['文物与装备', '器', null],
    ['遗迹与地点', '迹', null],
    ['组织与队部', '队', null],
    ['经费', '币', null],
    ['线索与机关', '机', null],
  ),
  'modern-romance': makeSlots(
    ['人物', '人', null],
    ['物件', '物', null],
    ['地点', '地', null],
    ['组织与圈层', '组', null],
    ['款项', '币', null],
    ['约定与旧事', '记', null],
  ),
  marriage: makeSlots(
    ['人物', '人', null],
    ['物件', '物', null],
    ['地点', '地', null],
    ['组织与圈层', '组', null],
    ['款项', '币', null],
    ['约定与旧事', '记', null],
  ),
};

const STATIC_KIND_SLOT: Record<string, WorldSlotKey> = {
  人物: 'person',
  地点: 'place',
  建筑: 'place',
  区域: 'place',
  宗门: 'group',
  组织: 'group',
  势力: 'group',
  部门: 'group',
  机构: 'group',
  公司: 'group',
  公会: 'group',
  战队: 'group',
  门派: 'group',
  衙署: 'group',
  货币: 'currency',
  物品: 'object',
  法宝: 'object',
  剑: 'object',
  丹药: 'object',
  符箓: 'object',
  灵兽: 'object',
  材料: 'object',
  器物: 'object',
  装备: 'object',
  道具: 'object',
  证物: 'object',
  异常物: 'object',
  载具: 'object',
  文献: 'object',
  功法: 'concept',
  阵法: 'concept',
  秘术: 'concept',
  技能: 'concept',
  线索: 'concept',
  守则: 'concept',
  情报: 'concept',
  律令: 'concept',
  术法: 'concept',
  心法: 'concept',
};

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function normalizeSlotKey(raw: string): WorldSlotKey | null {
  return SLOT_ALIASES[raw.trim()] ?? null;
}

export function seedWorldSchema(genre?: unknown): ResolvedWorldSchema {
  const id = typeof genre === 'string' ? genre : 'xianxia';
  const base = GENRE_SEEDS[id] ?? DEFAULT_SLOTS;
  const slots = {} as Record<WorldSlotKey, WorldSlotSchema>;
  for (const key of WORLD_SLOT_KEYS) {
    slots[key] = { ...base[key] };
  }
  return { version: 0, slots, kinds: {} };
}

export function resolveWorldSchema(
  stateOrGenre?: Pick<GameState, 'genre' | 'tujian'> | GenreId | unknown,
): ResolvedWorldSchema {
  const isState = isPlainObject(stateOrGenre) && ('genre' in stateOrGenre || 'tujian' in stateOrGenre);
  const genre = isState ? (stateOrGenre as Pick<GameState, 'genre'>).genre : stateOrGenre;
  const custom = isState ? (stateOrGenre as Pick<GameState, 'tujian'>).tujian?.schema : undefined;
  const resolved = seedWorldSchema(genre);
  if (!custom || !isPlainObject(custom)) return resolved;
  if (typeof custom.version === 'number' && Number.isFinite(custom.version)) resolved.version = custom.version;
  if (typeof custom.note === 'string' && custom.note.trim()) resolved.note = custom.note.trim();
  if (isPlainObject(custom.slots)) {
    for (const key of WORLD_SLOT_KEYS) {
      const ov = custom.slots[key];
      if (!ov || !isPlainObject(ov)) continue;
      if (typeof ov.label === 'string' && ov.label.trim()) resolved.slots[key].label = ov.label.trim();
      if (typeof ov.glyph === 'string' && ov.glyph.trim()) resolved.slots[key].glyph = ov.glyph.trim().slice(0, 1);
      if (ov.rankLabel === null) resolved.slots[key].rankLabel = null;
      else if (typeof ov.rankLabel === 'string') resolved.slots[key].rankLabel = ov.rankLabel.trim() || null;
      if (Array.isArray(ov.tiers)) resolved.slots[key].tiers = ov.tiers.map(t => ({ ...t, ...(t.subs ? { subs: [...t.subs] } : {}) }));
    }
  }
  if (isPlainObject(custom.kinds)) {
    for (const [name, cfg] of Object.entries(custom.kinds)) {
      if (!isPlainObject(cfg) || typeof cfg.slot !== 'string') continue;
      const slot = normalizeSlotKey(cfg.slot);
      if (!slot) continue;
      resolved.kinds[name] = {
        slot,
        ...(typeof cfg.label === 'string' && cfg.label.trim() ? { label: cfg.label.trim() } : {}),
        ...(typeof cfg.glyph === 'string' && cfg.glyph.trim() ? { glyph: cfg.glyph.trim().slice(0, 1) } : {}),
        ...(typeof cfg.quoteLabel === 'string' && cfg.quoteLabel.trim() ? { quoteLabel: cfg.quoteLabel.trim() } : {}),
      };
    }
  }
  return resolved;
}

export function resolveSlotForKind(kind: string, schema?: ResolvedWorldSchema): WorldSlotKey {
  const k = (kind || '').trim();
  if (k && schema?.kinds?.[k]?.slot) return schema.kinds[k].slot;
  if (k && STATIC_KIND_SLOT[k]) return STATIC_KIND_SLOT[k];
  return categoryToSlot(kindToCategory(k));
}

export function resolveCategoryForKind(
  reg: TujianRegistry | undefined,
  kind: string,
): typeof TUJIAN_CATEGORIES[number] {
  const k = (kind || '').trim();
  const mapped = k ? reg?.schema?.kinds?.[k]?.slot : undefined;
  if (mapped) return slotToCategory(mapped);
  return kindToCategory(k);
}

function normalizeTierList(raw: unknown): WorldTierDef[] {
  if (!Array.isArray(raw)) return [];
  const out: WorldTierDef[] = [];
  for (const item of raw) {
    if (typeof item === 'string') {
      const name = item.trim();
      if (name) out.push({ name });
    } else if (isPlainObject(item) && typeof item.name === 'string' && item.name.trim()) {
      const def: WorldTierDef = { name: item.name.trim() };
      if (typeof item.color === 'string' && item.color.trim()) def.color = item.color.trim();
      if (Array.isArray(item.subs)) {
        const subs = item.subs.map(s => String(s).trim()).filter(Boolean);
        if (subs.length) def.subs = subs;
      }
      out.push(def);
    }
  }
  return out;
}

export function applyWorldSchemaPatch(
  reg: TujianRegistry,
  rawPatch: unknown,
): { changed: string[]; version: number } {
  if (!isPlainObject(rawPatch)) throw new Error('世界词表须为对象，未保存');
  const hasSlots = isPlainObject(rawPatch.slots) && Object.keys(rawPatch.slots).length > 0;
  const hasKinds = isPlainObject(rawPatch.kinds) && Object.keys(rawPatch.kinds).length > 0;
  const hasNote = typeof rawPatch.note === 'string' && rawPatch.note.trim().length > 0;
  if (!hasSlots && !hasKinds && !hasNote) {
    throw new Error('世界词表至少需要提供 slots、kinds 或 note 之一，未保存');
  }

  const schema: WorldSchema = isPlainObject(reg.schema)
    ? {
        version: typeof reg.schema.version === 'number' && Number.isFinite(reg.schema.version) ? reg.schema.version : 0,
        ...(typeof reg.schema.note === 'string' ? { note: reg.schema.note } : {}),
        slots: isPlainObject(reg.schema.slots) ? { ...reg.schema.slots } : {},
        kinds: isPlainObject(reg.schema.kinds) ? { ...reg.schema.kinds } : {},
      }
    : { version: 0, slots: {}, kinds: {} };

  const changed: string[] = [];

  if (hasSlots) {
    for (const [rawKey, rawVal] of Object.entries(rawPatch.slots as Record<string, unknown>)) {
      const key = normalizeSlotKey(rawKey);
      if (!key) throw new Error(`未知槽位「${rawKey}」，可用：${WORLD_SLOT_KEYS.join('/')}`);
      if (!isPlainObject(rawVal)) throw new Error(`槽位「${rawKey}」须为对象，未保存`);
      const next: Partial<WorldSlotSchema> = { ...(schema.slots[key] ?? {}) };
      const parts: string[] = [];

      if (typeof rawVal.label === 'string' && rawVal.label.trim()) {
        next.label = rawVal.label.trim();
        parts.push(next.label);
      }
      if (typeof rawVal.glyph === 'string' && rawVal.glyph.trim()) {
        next.glyph = rawVal.glyph.trim().slice(0, 1);
        parts.push(`字章「${next.glyph}」`);
      }
      if ('rankLabel' in rawVal) {
        if (rawVal.rankLabel === null || (typeof rawVal.rankLabel === 'string' && !rawVal.rankLabel.trim())) {
          next.rankLabel = null;
          parts.push('停用阶位轴');
        } else if (typeof rawVal.rankLabel === 'string') {
          next.rankLabel = rawVal.rankLabel.trim();
          parts.push(`阶位轴「${next.rankLabel}」`);
        }
      }
      if (Array.isArray(rawVal.tiers)) {
        const tiers = normalizeTierList(rawVal.tiers);
        next.tiers = tiers;
        if (tiers.length) {
          const category = slotToCategory(key);
          tiers.forEach((tier, idx) => {
            const color = tier.color || TIER_PALETTE[idx % TIER_PALETTE.length];
            upsertLadder(reg, category, {
              name: tier.name,
              rank: idx + 1,
              color,
              ...(tier.subs?.length ? { tiers: tier.subs } : {}),
            });
          });
          parts.push(`层级：${tiers.map(t => t.name).join('/')}`);
        }
      }
      if (parts.length) {
        schema.slots[key] = next;
        changed.push(`${key}→${parts.join('，')}`);
      }
    }
  }

  if (hasKinds) {
    const kinds = schema.kinds ?? (schema.kinds = {});
    for (const [rawName, rawVal] of Object.entries(rawPatch.kinds as Record<string, unknown>)) {
      const name = rawName.trim();
      if (!name) continue;
      let slot: WorldSlotKey | null = null;
      let label: string | undefined;
      let glyph: string | undefined;
      let quoteLabel: string | undefined;

      if (typeof rawVal === 'string') {
        slot = normalizeSlotKey(rawVal);
      } else if (isPlainObject(rawVal) && typeof rawVal.slot === 'string') {
        slot = normalizeSlotKey(rawVal.slot);
        if (typeof rawVal.label === 'string' && rawVal.label.trim()) label = rawVal.label.trim();
        if (typeof rawVal.glyph === 'string' && rawVal.glyph.trim()) glyph = rawVal.glyph.trim().slice(0, 1);
        if (typeof rawVal.quoteLabel === 'string' && rawVal.quoteLabel.trim()) quoteLabel = rawVal.quoteLabel.trim();
      }
      if (!slot) throw new Error(`自定义类别「${name}」缺少有效槽位（${WORLD_SLOT_KEYS.join('/')}），未保存`);
      kinds[name] = {
        slot,
        ...(label ? { label } : {}),
        ...(glyph ? { glyph } : {}),
        ...(quoteLabel ? { quoteLabel } : {}),
      };
      changed.push(`类别「${name}」→${slot}`);
    }
  }

  if (hasNote) {
    schema.note = (rawPatch.note as string).trim();
    changed.push('说明已更新');
  }

  if (!changed.length) throw new Error('世界词表无有效变更，未保存');
  schema.version = (schema.version || 0) + 1;
  reg.schema = schema;
  return { changed, version: schema.version };
}

/** Parse inline `[词表]` directive: supports either JSON object or pipe shorthand:
 *  `group=收容部 | object=异常物(危险度:安全/警戒/高危) | person=人物(无)` */
export function parseInlineSchemaLine(text: string): Record<string, unknown> | null {
  const s = (text || '').trim();
  if (!s) return null;
  if (s.startsWith('{')) {
    try {
      const parsed = JSON.parse(s);
      return isPlainObject(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }
  const slots: Record<string, Partial<WorldSlotSchema>> = {};
  for (const seg of s.split(/[|｜]/)) {
    const part = seg.trim();
    if (!part) continue;
    const eq = part.search(/[=＝:：]/);
    if (eq <= 0) continue;
    const rawKey = part.slice(0, eq).trim();
    const key = normalizeSlotKey(rawKey);
    if (!key) continue;
    const rhs = part.slice(eq + 1).trim();
    const m = rhs.match(/^([^（(]*?)(?:[（(]([^）)]*)[）)])?$/);
    if (!m) continue;
    const label = m[1].trim();
    const meta = (m[2] || '').trim();
    const entry: Partial<WorldSlotSchema> = {};
    if (label) entry.label = label;
    if (meta) {
      if (/^(?:无|停用|关闭|none|null)$/i.test(meta)) {
        entry.rankLabel = null;
      } else {
        const colon = meta.search(/[:：]/);
        if (colon > 0) {
          const rankLabel = meta.slice(0, colon).trim();
          const tiers = meta.slice(colon + 1).split(/[/／、,，]/).map(t => t.trim()).filter(Boolean);
          if (rankLabel) entry.rankLabel = rankLabel;
          if (tiers.length) entry.tiers = tiers.map(name => ({ name }));
        } else {
          entry.rankLabel = meta;
        }
      }
    }
    if (Object.keys(entry).length) slots[key] = entry;
  }
  return Object.keys(slots).length ? { slots } : null;
}

export function formatWorldSchemaLines(state: Pick<GameState, 'genre' | 'tujian'>): string[] {
  const schema = resolveWorldSchema(state);
  const slotSummary = WORLD_SLOT_KEYS.map(key => {
    const cfg = schema.slots[key];
    const rank = cfg.rankLabel
      ? `(${cfg.rankLabel}${cfg.tiers?.length ? ':' + cfg.tiers.map(t => t.name).join('/') : ''})`
      : '(无阶位)';
    return `${key}=${cfg.label}${rank}`;
  }).join(' | ');
  const lines = [slotSummary];
  const customKinds = Object.entries(schema.kinds);
  if (customKinds.length) {
    lines.push('自定义类别：' + customKinds.map(([k, v]) => `${k}→${v.slot}`).join('、'));
  }
  if (schema.note) lines.push(`词表说明：${schema.note}`);
  lines.push('以上分类称谓与阶位轴均可随剧情演化；需要调整时直接调用 world_define_schema。');
  return lines;
}
