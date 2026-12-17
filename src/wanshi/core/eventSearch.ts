// 剧情事件检索引擎（MEMORY-03）：多维检索 + 分层实体匹配 + 多因子相关度排序
// 检索维度：实体（人物/物品/地点/任务/货币/其他，含注册别名与称谓）、实体关系组合（entity_mode=all）、
//           事件类型（可多选）、幕序范围、重要性、状态、关键词。
// 实体匹配分层（保留来源与置信依据）：①精确（同名/注册别名/别名反查）②包含（低置信，单向标注）。
//           同名消歧：查询词命中多个注册条目时在匹配原因中明示歧义，不静默取舍。
// 排序（MEMORY-03）：多因子相关度 = 实体命中(精确30/包含10) + 关键词20 + 当前剧情相关15
//           + 幕序临近(≤20) + importance×3(仅作权重因子，不作唯一依据) + 有效态5；
//           sort:turn 提供幕序正序的传统口径。长期重要事件被 limit 挤出时以脚注提示（区分长期事实与当前相关）。
// 性能边界：每次查询对事件数组单遍扫描（MAX_EVENTS=500 上限内为线性成本）；别名倒排表每次查询构建一次
//           （O(注册条目数)，避免逐词全表扫描）。不做跨查询缓存——事件对象会被生命周期/幂等合并原地修改，
//           缓存失效复杂度高于收益（500 条上限下单次扫描成本可忽略）。不引入外部服务与向量库。
import { buildFocusEntities, EV_KIND_LABELS, eventEntitiesText, trimmedEventCount } from './eventLog';
import { readHookSummary } from './hookWorklist';
import { ensureTujian, kindToCategory } from './tujian';
import type { EventKind, GameEvent, GameState } from '../types';
import { truncExcerpt } from './mind/omittedNote';

export type EntityMode = 'any' | 'all';
export type SortMode = 'relevance' | 'turn';
export type StatusFilter = 'active' | 'closed' | 'void' | 'all';
export type EntityDimension = '人物' | '物品' | '地点' | '任务' | '货币' | '其他';

export interface SearchQuery {
  event_id?: string;
  /** 实体名（图鉴正名/别名/关系表人名/任务名；别名自动展开） */
  entities?: string[];
  /** 实体维度过滤：只保留命中实体属于该类别的条目（未注册实体仅在不指定类别时参与匹配） */
  entity_type?: EntityDimension;
  /** any=任一命中（缺省）；all=全部查询词共同出现（人物关系检索） */
  entity_mode?: EntityMode;
  /** 事件类型（可多选；与单数 kind 兼容合并） */
  kinds?: EventKind[];
  /** 事件类型（单数，兼容旧参数） */
  kind?: EventKind;
  /** 简述关键词（子串） */
  keyword?: string;
  /** 幕序范围（含端点） */
  turn_from?: number;
  turn_to?: number;
  /** 重要性下限 */
  min_importance?: 1 | 2 | 3;
  /** 事件状态：缺省=有效+已了结（排除作废）；void=只看作废；all=全部 */
  status?: StatusFilter;
  /** 返回条数上限（缺省 20，上限 50） */
  limit?: number;
  /** 排序：relevance=相关度（缺省）；turn=幕序正序 */
  sort?: SortMode;
}

/** 单条实体命中：保留来源（类别归类依据）与置信（exact） */
export interface EntityHitInfo {
  term: string;
  name: string;
  exact: boolean;
  category?: EntityDimension;
  basis: string;
}

export interface SearchItem {
  event: GameEvent;
  score: number;
  /** 匹配原因（各命中维度说明，AI/人类可读） */
  reasons: string[];
}

export interface SearchResult {
  total: number;
  items: SearchItem[];
  truncated: boolean;
  /** 被 limit 挤出的长期重要（importance=3）事件条数 */
  longHidden: number;
  /** REPORT-251：超容量裁剪累计丢弃条数（不在册、不可检索，只明说） */
  trimmed: number;
}

/* ---------- 别名倒排索引（每次查询构建一次） ---------- */

interface AliasIndex {
  nameToEntry: Map<string, { kind: string; aliases: string[] }>;
  aliasToNames: Map<string, string[]>;
  taskNames: Set<string>;
  peopleNames: Set<string>;
}

function buildAliasIndex(st: GameState): AliasIndex {
  const reg = ensureTujian(st);
  const nameToEntry = new Map<string, { kind: string; aliases: string[] }>();
  const aliasToNames = new Map<string, string[]>();
  for (const [name, e] of Object.entries(reg.entries)) {
    const aliases = e.archived ? [] : e.aliases || [];
    nameToEntry.set(name, { kind: e.kind, aliases });
    for (const a of aliases) {
      if (!a) continue;
      const list = aliasToNames.get(a) || [];
      if (list.indexOf(name) < 0) list.push(name);
      aliasToNames.set(a, list);
    }
  }
  const taskNames = new Set<string>(Object.keys(reg.tasks || {}));
  const peopleNames = new Set<string>((st.dash?.people || []).map(p => p.name).filter(Boolean));
  return { nameToEntry, aliasToNames, taskNames, peopleNames };
}

/** 实体类别归类：注册条目按 kind（地点/任务特殊识别）；任务条目→任务；关系表人名→人物；未注册无类别 */
function classifyEntity(idx: AliasIndex, name: string): { category?: EntityDimension; basis: string } {
  const own = idx.nameToEntry.get(name);
  if (own) {
    const shelf = kindToCategory(own.kind);
    const category: EntityDimension = own.kind === '任务' ? '任务' : shelf === '宗门' ? '其他' : shelf;
    return { category, basis: '注册条目·' + own.kind };
  }
  if (idx.taskNames.has(name)) return { category: '任务', basis: '任务条目' };
  if (idx.peopleNames.has(name)) return { category: '人物', basis: '关系人物' };
  return { basis: '未注册' };
}

/** 查询词的精确名集合：词本身 + 该正名的注册别名 + 以该词为别名的正名（双向别名打通） */
function exactNamesFor(idx: AliasIndex, term: string): Set<string> {
  const s = new Set<string>([term]);
  const own = idx.nameToEntry.get(term);
  if (own) for (const alias of own.aliases) {
    if (idx.aliasToNames.get(alias)?.length === 1 && !idx.nameToEntry.has(alias)) s.add(alias);
  }
  const rev = idx.aliasToNames.get(term);
  if (rev) for (const n of rev) s.add(n);
  return s;
}

/** 事件实体 × 查询词 的分层匹配（精确优先；包含为低置信单向标注） */
function matchTerm(idx: AliasIndex, e: GameEvent, t: string): EntityHitInfo[] {
  const out: EntityHitInfo[] = [];
  const exactNames = exactNamesFor(idx, t);
  const namedPerson = classifyEntity(idx, t).category === '人物';
  for (const x of e.entities || []) {
    const cat = classifyEntity(idx, x);
    const suffix = cat.basis !== '未注册' ? '（' + cat.basis + '）' : '';
    let hit: EntityHitInfo | null = null;
    if (exactNames.has(x)) {
      const viaAlias = x !== t;
      hit = {
        term: t, name: x, exact: true, category: cat.category,
        basis: (viaAlias ? `别名命中：查询词「${t}」↔ 实体「${x}」` : `实体精确「${x}」`) + suffix,
      };
    } else if (namedPerson && cat.category === '人物') {
      continue;
    } else if (t && x.indexOf(t) >= 0) {
      hit = { term: t, name: x, exact: false, category: cat.category, basis: `包含命中：实体「${x}」包含查询词「${t}」（低置信）` + suffix };
    } else if (x && t.indexOf(x) >= 0) {
      hit = { term: t, name: x, exact: false, category: cat.category, basis: `包含命中：查询词「${t}」包含实体「${x}」（低置信）` + suffix };
    }
    if (hit) out.push(hit);
  }
  return out;
}

/* ---------- 主检索（单遍扫描 + 多因子评分） ---------- */

export function searchEvents(st: GameState, q: SearchQuery): SearchResult {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  const idx = buildAliasIndex(st);
  const terms = (q.entities || []).map(t => String(t).trim()).filter(Boolean);
  const kindSet = new Set<string>([
    ...(Array.isArray(q.kinds) ? q.kinds.filter(k => typeof k === 'string') : []),
    ...(typeof q.kind === 'string' ? [q.kind] : []),
  ]);
  const kw = typeof q.keyword === 'string' ? q.keyword.trim() : '';
  const mode: EntityMode = q.entity_mode === 'all' ? 'all' : 'any';
  const status = q.status;
  const curTurn = st.messages.length;
  const focus = buildFocusEntities(st, st.tujian && typeof st.tujian === 'object' ? st.tujian : undefined);

  const matched: SearchItem[] = [];
  for (const e of events) {
    if (q.event_id && e.id !== q.event_id) continue;
    const eStatus = e.status || 'active';
    if (status === 'void' && eStatus !== 'void') continue;
    if (status === 'active' && eStatus !== 'active') continue;
    if (status === 'closed' && eStatus !== 'closed') continue;
    if (!status && eStatus === 'void') continue; // 普通召回不含作废事件（沿用既有口径）
    if (kindSet.size && !kindSet.has(e.kind)) continue;
    if (q.turn_from !== undefined && isFinite(q.turn_from) && e.turn < (q.turn_from as number)) continue;
    if (q.turn_to !== undefined && isFinite(q.turn_to) && e.turn > (q.turn_to as number)) continue;
    if (q.min_importance === 1 || q.min_importance === 2 || q.min_importance === 3) {
      if ((e.importance || 2) < q.min_importance) continue;
    }

    const reasons: string[] = [];
    let score = 0;
    if (terms.length) {
      const allHits: EntityHitInfo[] = [];
      for (const t of terms) {
        const hits = matchTerm(idx, e, t);
        allHits.push(...(q.entity_type ? hits.filter(h => h.category === q.entity_type) : hits));
      }
      const entityOk = mode === 'any' ? allHits.length > 0 : terms.every(t => allHits.some(h => h.term === t));
      if (!entityOk) continue;
      for (const h of allHits) {
        score += h.exact ? 30 : 10;
        reasons.push(h.basis);
      }
      for (const t of terms) {
        const names = idx.aliasToNames.get(t);
        if (names && names.length > 1) reasons.push(`注意：查询词「${t}」是多个条目的别名（${names.join('、')}），已按全部候选匹配`);
      }
    }
    if (kw) {
      if (e.summary.indexOf(kw) < 0) continue;
      score += 20;
      reasons.push(`关键词「${kw}」`);
    }
    if (focus.length && e.entities?.length) {
      const hit = e.entities.some(x => focus.some(f => x === f || x.indexOf(f) >= 0 || f.indexOf(x) >= 0));
      if (hit) { score += 15; reasons.push('关联当前剧情（在册人物/随身物品/进行中任务）'); }
    }
    score += Math.max(0, Math.min(20, 20 - (curTurn - e.turn))); // 幕序临近
    score += (e.importance || 2) * 3; // 重要性仅作权重因子
    if (eStatus === 'active') score += 5;
    if (e.importance === 3) reasons.push('长期重要');
    matched.push({ event: e, score, reasons });
  }

  const sortMode: SortMode = q.sort === 'turn' ? 'turn' : 'relevance';
  const limit = typeof q.limit === 'number' && isFinite(q.limit) ? Math.max(1, Math.min(50, Math.floor(q.limit))) : 20;
  let items: SearchItem[];
  let hidden: SearchItem[];
  if (sortMode === 'relevance') {
    // 相关度：全量评分排序后取前 limit；tie 按幕序新→旧，再按 id 稳定
    matched.sort((a, b) => b.score - a.score || b.event.turn - a.event.turn || (a.event.id < b.event.id ? -1 : 1));
    items = matched.slice(0, limit);
    hidden = matched.slice(limit);
  } else {
    // 幕序正序：按幕序取最近 limit 条窗口（沿用「返回最近 N 条」契约），窗口内按幕序正序呈现；
    // 显式按 turn 排序选取窗口，不依赖插入序（乱序登记/回放场景下依然正确）
    const byTurnDesc = matched.slice().sort((a, b) => b.event.turn - a.event.turn || b.event.at - a.event.at);
    items = byTurnDesc.slice(0, limit).reverse();
    const picked = new Set(items.map(i => i.event.id));
    hidden = matched.filter(i => !picked.has(i.event.id));
  }
  const longHidden = hidden.filter(i => i.event.importance === 3).length;
  return { total: matched.length, items, truncated: matched.length > items.length, longHidden, trimmed: trimmedEventCount(st) };
}

/** 检索结果行（结构化，含全部关键字段与匹配原因；与注入行 renderEventLine 分离——注入有 4000 字预算，检索按需返回） */
export function renderSearchLine(it: SearchItem, limit = 80): string {
  const e = it.event;
  const { fact, update } = readHookSummary(e.summary);
  const label = EV_KIND_LABELS[e.kind] || e.kind;
  const statusText = e.status === 'void' ? '已作废' : e.status === 'closed' ? '已了结' : '有效';
  const base = e.id + ' 消息下标 ' + e.turn + ' [' + label + '] '
    + truncExcerpt(fact, limit) // REPORT-222：报未列字数
    + eventEntitiesText(e)
    + (e.importance === 3 ? '〔长期〕' : '')
    + (e.status === 'closed' ? '〔已了结〕' : '')
    + (e.revises ? '（修订自 ' + e.revises + '）' : '')
    + (update ? `〔${update.action}${update.ref ? ' ' + update.ref : ''}〕` : '')
    + (e.interrupted ? '〔生成中断，须核对〕' : '')
    + '｜状态:' + statusText
    + '｜来源:' + e.source
    + (e.voidReason ? '（作废原因：' + e.voidReason + '）' : '')
    + (e.revisedBy ? '（已由 ' + e.revisedBy + ' 替代）' : '')
    + '｜匹配:' + (it.reasons.length ? it.reasons.join('；') : '状态/范围过滤');
  return e.status === 'void' ? '〔已作废〕' + base : base;
}
