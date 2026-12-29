// 状态关系图原型（实验层，2026-12-12 绽令评估；不接生产默认、不进提示词、
// 不动界面外壳）。问题：世界状态现在分块文本喂模型（事实锚点/图鉴/账本/
// 清单/四账本各一块，同一实体名在各块重复出现、关系靠模型自己拼）；
// 题材文字被随意改过后，也没有一条路把改过的文字直接变成结构。
// 本模块整链三件，题材无关（节点 kind 与边 rel 全是自由文本，引擎不认
// 任何题材词）：
//  1. buildStateGraph：结构化状态 -> 实体关系图（只读已存事实，隐藏层
//     core.hidden 与 mind 信念/秘密不入图，防泄漏口径与 factAnchor 一致）；
//  2. 文本 -> 图：buildGraphExtractionPrompt 给模型抽取契约，
//     validateGraphExtraction 程序校验（证据必须是原文子串、实体须在原文
//     或已有图里接地，编造的整条拒绝并报原因），applyGraphDelta 增量合并
//     （同名合并、边去重、删除级联、重放零增量）；
//  3. changedParagraphs：题材文字被改时只圈出变了的段落重抽，不整本重抽。
// renderStateGraph 用节点字典（@号）渲染：实体名只出现一次，边全用号，
// 这是相对分块文本的节省来源；名字越长、复现越多，省得越多。
import type { GameState } from '../../types';
import { characterCoreRows, peekTujian } from '../tujian';
import { defaultCurrencyFor, ledgerCurrencyNames, readLedgerAccount } from '../ledger';
import { omittedNote } from '../mind/omittedNote';

export interface GraphNode {
  label: string;
  kind: string;
  attrs: Record<string, string | number>;
  aliases?: string[];
}
export interface GraphEdge {
  from: string; // 节点 label（渲染时换 @号）
  rel: string;
  to: string;
  attrs?: Record<string, string | number>;
}
export interface StateGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

const norm = (s: string) => s.trim().replace(/\s+/g, ' ');
const keyOf = (label: string) => norm(label).toLowerCase();

class GraphBuilder {
  nodes = new Map<string, GraphNode>();
  edges: GraphEdge[] = [];
  private edgeKeys = new Set<string>();

  node(label: string, kind: string, attrs: Record<string, string | number> = {}): string {
    const name = norm(label);
    if (!name) return '';
    const k = keyOf(name);
    const hit = this.nodes.get(k)
      ?? [...this.nodes.values()].find(n => n.aliases?.some(a => keyOf(a) === k));
    if (hit) {
      if (hit.kind === '实体' && kind !== '实体') hit.kind = kind;
      Object.assign(hit.attrs, attrs);
      return hit.label;
    }
    this.nodes.set(k, { label: name, kind: kind || '实体', attrs: { ...attrs } });
    return name;
  }

  edge(from: string, rel: string, to: string, attrs?: Record<string, string | number>) {
    if (!from || !to || !norm(rel)) return;
    const k = `${keyOf(from)}|${norm(rel)}|${keyOf(to)}`;
    if (this.edgeKeys.has(k)) {
      const old = this.edges.find(e => `${keyOf(e.from)}|${e.rel}|${keyOf(e.to)}` === k);
      if (old && attrs) old.attrs = { ...old.attrs, ...attrs };
      return;
    }
    this.edgeKeys.add(k);
    this.edges.push({ from, rel: norm(rel), to, ...(attrs && Object.keys(attrs).length ? { attrs } : {}) });
  }

  build(): StateGraph {
    return { nodes: [...this.nodes.values()], edges: this.edges };
  }
}

function strAttrs(record: Record<string, unknown>, skip: string[] = []): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(record ?? {})) {
    if (skip.includes(k)) continue;
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
    else if (typeof v === 'number' && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** 结构化状态 -> 关系图。只读已存事实；隐藏层与秘密不入图。 */
export function buildStateGraph(st: GameState): StateGraph {
  const g = new GraphBuilder();
  const heroName = typeof st.character?.['姓名'] === 'string' && st.character['姓名'].trim()
    ? String(st.character['姓名']).trim() : '主角';
  const hero = g.node(heroName, '人物', {
    ...strAttrs(st.character ?? {}, ['姓名']),
    ...Object.fromEntries(Object.entries(st.stats ?? {}).filter(([, v]) => Number.isFinite(v))),
    ...(st.identityDraw ? { 抽定身份: st.identityDraw } : {}),
    ...(st.cultivation?.realm ? { 境界: st.cultivation.realm + (st.cultivation.realmTier ?? '') } : {}),
  });

  for (const p of st.dash?.people ?? []) {
    if (keyOf(p.name) === keyOf(hero)) continue; // 主角本人不建自环边
    const person = g.node(p.name, '人物', p.note ? { 备注: p.note } : {});
    g.edge(hero, p.role || '关系未记', person, typeof p.val === "number" && Number.isFinite(p.val) ? { 好感: p.val } : undefined);
  }
  for (const item of st.dash?.items ?? []) {
    const node = g.node(item.name, '物品', {
      ...(item.desc ? { 说明: item.desc.slice(0, 40) } : {}),
      ...(item.grade ? { 品级: item.grade } : {}),
      ...(item.source ? { 来源: item.source } : {}),
      ...(item.price ? { 单价: `${item.price}${item.priceCurrency ?? ''}` } : {}),
    });
    g.edge(hero, '持有', node, { 量: item.qty });
  }
  for (const entry of Object.values(peekTujian(st).entries)) {
    if (entry.archived) continue;
    const known = characterCoreRows(entry.core?.known); // 只取 known，hidden 不入图
    const node = g.node(entry.name, entry.kind || '实体', {
      ...(entry.grade ? { 品级: entry.grade } : {}),
      ...(entry.desc ? { 说明: entry.desc.slice(0, 60) } : {}),
      ...Object.fromEntries(known.slice(0, 4)),
    });
    const stored = g.nodes.get(keyOf(node));
    if (stored && entry.aliases?.length) stored.aliases = [...new Set([...(stored.aliases ?? []), ...entry.aliases])];
    // 节点在图里即已登记，不再逐条建「已登记」边（量跑实测纯噪声）。
  }
  for (const currency of ledgerCurrencyNames(st)) {
    const account = readLedgerAccount(st.ledger?.entries ?? [], currency, defaultCurrencyFor(st));
    if (account.balance === undefined && !account.debt) continue;
    const node = g.node(currency, '货币');
    g.edge(hero, '账户', node, { 余额: account.balance ?? '未知', 欠账: account.debt });
  }
  for (const p of (st.pledges ?? []).filter(x => x.qty - (x.releasedQty ?? 0) > 0)) {
    g.edge(g.node(p.item, '物品'), '押给', g.node(p.party, '人物'),
      { 量: p.qty - (p.releasedQty ?? 0), ...(p.amount ? { 担保: `${p.amount}${p.currency}` } : {}) });
  }
  for (const item of (st.openItems ?? []).filter(x => x.status === 'open')) {
    const node = g.node(item.text.slice(0, 60), item.kind === 'hook' ? '悬钩' : '承诺');
    g.edge(hero, '未了', node, item.deadlineRound != null ? { 期限轮: item.deadlineRound } : undefined);
  }
  // MIND 四账本只取公开面：承诺/欲望/资产（信念与秘密不入图，防泄漏）。
  for (const p of st.mind?.promises ?? []) {
    if (p.status !== 'open' && p.status !== 'breached') continue;
    const node = g.node(p.text.slice(0, 60), '承诺', { 类: p.kind, 状态: p.status, ...(p.dueTurn != null ? { 期限轮: p.dueTurn } : {}) });
    if (p.debtor) g.edge(g.node(p.debtor, '人物'), '欠诺', node);
    if (p.creditor) g.edge(node, '对', g.node(p.creditor, '人物'));
  }
  for (const d of st.mind?.desires ?? []) {
    if (d.satiated) continue;
    const holder = g.node(d.holder, '人物');
    const target = g.node(d.target || d.kind, '欲望目标');
    g.edge(holder, `欲:${d.kind}`, target, { 急迫: d.urgency });
  }
  for (const a of st.mind?.assets ?? []) {
    const node = g.node(a.label ? `${a.text}·${a.label}` : a.text, '资产',
      { ...(a.grade ? { 品级: a.grade } : {}), 状态: a.status });
    g.edge(g.node(a.owner, '人物'), '持有资产', node, { 量: a.quantity });
  }
  return g.build();
}

const attrText = (attrs?: Record<string, string | number>) => {
  const parts = Object.entries(attrs ?? {}).map(([k, v]) => `${k}:${v}`);
  return parts.length ? `{${parts.join(',')}}` : '';
};

/** 节点字典渲染：实体名只出现一次，边全用 @号。超帽尾行明说未列数。 */
export function renderStateGraph(graph: StateGraph, maxChars = Number.POSITIVE_INFINITY): string {
  const ids = new Map(graph.nodes.map((n, i) => [keyOf(n.label), i]));
  const aliasIds = new Map<string, number>();
  graph.nodes.forEach((n, i) => n.aliases?.forEach(a => aliasIds.set(keyOf(a), i)));
  const idOf = (label: string) => ids.get(keyOf(label)) ?? aliasIds.get(keyOf(label));
  const lines = [
    '# 状态图（@号=节点，边=关系；只列已存事实，未列勿当不存在）',
    ...graph.nodes.map((n, i) =>
      `@${i} ${n.label}[${n.kind}]${n.aliases?.length ? `(又名:${n.aliases.join('/')})` : ''}${attrText(n.attrs)}`),
    // 同起点同关系合并一行：@0-[持有]->@13{量:1} @14{量:6}，省重复前缀。
    ...(() => {
      const groups = new Map<string, string[]>();
      for (const e of graph.edges) {
        const a = idOf(e.from); const b = idOf(e.to);
        if (a === undefined || b === undefined) continue;
        const k = `@${a}-[${e.rel}]->`;
        groups.set(k, [...(groups.get(k) ?? []), `@${b}${attrText(e.attrs)}`]);
      }
      return [...groups.entries()].map(([prefix, targets]) => prefix + targets.join(' '));
    })(),
  ];
  if (lines.join('\n').length <= maxChars) return lines.join('\n');
  const kept: string[] = [lines[0]];
  let used = lines[0].length;
  for (const line of lines.slice(1)) {
    const reserve = omittedNote(lines.length).length + 1;
    if (used + 1 + line.length + reserve > maxChars) break;
    kept.push(line); used += 1 + line.length;
  }
  const omitted = lines.length - kept.length;
  if (omitted > 0) kept.push(omittedNote(omitted));
  return kept.join('\n');
}

/**
 * 图切片喂模型：只取焦点实体 hops 跳邻域（本轮相关的人/物/事），
 * 其余节点边不进提示词，未列数尾行明说。分块文本只能按顺序截帽，
 * 切片按关系相关性取——这是图相对分块的真节省处。
 */
export function sliceStateGraph(
  graph: StateGraph, focusLabels: string[], hops = 2,
): { graph: StateGraph; omittedNodes: number; omittedEdges: number } {
  const adjacency = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adjacency.has(keyOf(a))) adjacency.set(keyOf(a), new Set());
    adjacency.get(keyOf(a))!.add(keyOf(b));
  };
  for (const e of graph.edges) { link(e.from, e.to); link(e.to, e.from); }
  const aliasToLabel = new Map<string, string>();
  for (const n of graph.nodes) {
    aliasToLabel.set(keyOf(n.label), n.label);
    n.aliases?.forEach(a => aliasToLabel.set(keyOf(a), n.label));
  }
  const focus = new Set(focusLabels.map(l => keyOf(aliasToLabel.get(keyOf(l)) ?? l)));
  let frontier = new Set(focus);
  const kept = new Set(frontier);
  for (let hop = 0; hop < hops; hop++) {
    const next = new Set<string>();
    for (const k of frontier) {
      // 枢纽节点（主角星形中心，度>12）只进切片不扩张，否则 2 跳=全图；
      // 枢纽本身是焦点时照常扩张。
      if (!focus.has(k) && (adjacency.get(k)?.size ?? 0) > 12) continue;
      for (const nb of adjacency.get(k) ?? []) {
        if (!kept.has(nb)) { kept.add(nb); next.add(nb); }
      }
    }
    frontier = next;
  }
  const nodes = graph.nodes.filter(n => kept.has(keyOf(n.label)));
  const edges = graph.edges.filter(e => kept.has(keyOf(e.from)) && kept.has(keyOf(e.to)));
  return {
    graph: { nodes, edges },
    omittedNodes: graph.nodes.length - nodes.length,
    omittedEdges: graph.edges.length - edges.length,
  };
}

/* —— 文本 -> 图：模型抽取契约 + 程序校验 + 增量合并 —— */

export interface GraphDelta {
  nodes: GraphNode[];
  edges: GraphEdge[];
  removals: { from: string; rel: string; to: string }[];
}
export interface GraphValidation {
  ok: boolean;
  delta: GraphDelta;
  rejected: { item: string; reason: string }[];
  omitted: number;
}

export function buildGraphExtractionPrompt(text: string, existingLabels: string[] = []): string {
  return [
    '把下面这段文字转成实体关系图。题材不限，关系词用原文自己的说法，不套任何固定分类。',
    '只抽原文明确写出的实体与关系，不推测、不补全、不把比喻当事实。',
    '只输出一个 JSON 对象，不要解释：',
    '{"nodes":[{"label":"实体名","kind":"类别(原文说法)","attrs":{"键":"值"},"evidence":"原文逐字片段"}],',
    '"edges":[{"from":"实体名","rel":"关系(原文说法)","to":"实体名","attrs":{},"evidence":"原文逐字片段"}],',
    '"removals":[{"from":"实体名","rel":"关系","to":"实体名","evidence":"原文逐字片段"}]}',
    'evidence 必须是原文里逐字存在的片段；实体名必须出现在原文或已有实体里。',
    '原文说某关系已解除/作废/不再成立的，放 removals，不要放 edges。',
    ...(existingLabels.length ? [`已有实体（同名直接沿用，不要另造近义名）：${existingLabels.join('、')}`] : []),
    '原文：',
    text,
  ].join('\n');
}

function parseLooseJson(raw: string): unknown {
  const cleaned = raw.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { return JSON.parse(cleaned.slice(start, end + 1)); } catch { return null; }
}

const MAX_NODES = 60;
const MAX_EDGES = 120;

/**
 * 程序校验模型抽取：证据须为原文子串、实体须接地（原文出现或已有图里有）、
 * 字段有界、去重、超帽计数明说。编造的整条拒绝并报原因，绝不静默收下。
 */
export function validateGraphExtraction(
  raw: string, sourceText: string, existingLabels: string[] = [],
): GraphValidation {
  const rejected: { item: string; reason: string }[] = [];
  const delta: GraphDelta = { nodes: [], edges: [], removals: [] };
  const parsed = parseLooseJson(raw) as Record<string, unknown> | null;
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, delta, rejected: [{ item: '整份输出', reason: '不是可解析的 JSON 对象' }], omitted: 0 };
  }
  const source = norm(sourceText);
  const existing = new Set(existingLabels.map(keyOf));
  const grounded = (label: string) => source.includes(norm(label)) || existing.has(keyOf(label));
  const evidenceOk = (ev: unknown) => typeof ev === 'string' && ev.trim().length >= 2 && source.includes(norm(ev));
  const cleanAttrs = (v: unknown): Record<string, string | number> => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
    const out: Record<string, string | number> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>).slice(0, 8)) {
      if (typeof val === 'string' && val.trim() && val.length <= 80) out[norm(k).slice(0, 20)] = val.trim();
      else if (typeof val === 'number' && Number.isFinite(val)) out[norm(k).slice(0, 20)] = val;
    }
    return out;
  };
  let omitted = 0;
  const seenNodes = new Set<string>();
  for (const item of Array.isArray(parsed.nodes) ? parsed.nodes : []) {
    const n = item as Record<string, unknown>;
    const label = typeof n?.label === 'string' ? norm(n.label) : '';
    if (!label || label.length > 40) { rejected.push({ item: label || '(无名节点)', reason: '实体名为空或超 40 字' }); continue; }
    if (seenNodes.has(keyOf(label))) continue;
    if (!evidenceOk(n.evidence)) { rejected.push({ item: label, reason: '证据不是原文逐字片段' }); continue; }
    if (!grounded(label)) { rejected.push({ item: label, reason: '实体名不在原文也不在已有图里' }); continue; }
    if (delta.nodes.length >= MAX_NODES) { omitted++; continue; }
    seenNodes.add(keyOf(label));
    delta.nodes.push({
      label,
      kind: typeof n.kind === 'string' && norm(n.kind) ? norm(n.kind).slice(0, 20) : '实体',
      attrs: cleanAttrs(n.attrs),
    });
  }
  const known = new Set([...existing, ...delta.nodes.map(n => keyOf(n.label))]);
  const seenEdges = new Set<string>();
  const takeEdge = (item: unknown, bucket: GraphEdge[] | GraphDelta['removals']) => {
    const e = item as Record<string, unknown>;
    const from = typeof e?.from === 'string' ? norm(e.from) : '';
    const to = typeof e?.to === 'string' ? norm(e.to) : '';
    const rel = typeof e?.rel === 'string' ? norm(e.rel) : '';
    const name = `${from}-[${rel}]->${to}`;
    if (!from || !to || !rel || rel.length > 20) { rejected.push({ item: name, reason: '边字段为空或关系超 20 字' }); return; }
    if (!evidenceOk(e.evidence)) { rejected.push({ item: name, reason: '证据不是原文逐字片段' }); return; }
    if (!known.has(keyOf(from)) && !grounded(from)) { rejected.push({ item: name, reason: `起点「${from}」未接地` }); return; }
    if (!known.has(keyOf(to)) && !grounded(to)) { rejected.push({ item: name, reason: `终点「${to}」未接地` }); return; }
    const k = `${bucket === delta.removals ? 'r' : 'e'}|${keyOf(from)}|${rel}|${keyOf(to)}`;
    if (seenEdges.has(k)) return;
    if (bucket.length >= MAX_EDGES) { omitted++; return; }
    seenEdges.add(k);
    // 端点接地但不在节点表里：自动补节点，不让边悬空。
    for (const end of [from, to]) {
      if (!known.has(keyOf(end)) && delta.nodes.length < MAX_NODES) {
        known.add(keyOf(end));
        delta.nodes.push({ label: end, kind: '实体', attrs: {} });
      }
    }
    bucket.push(bucket === delta.removals
      ? { from, rel, to }
      : { from, rel, to, ...(Object.keys(cleanAttrs(e.attrs)).length ? { attrs: cleanAttrs(e.attrs) } : {}) });
  };
  for (const item of Array.isArray(parsed.edges) ? parsed.edges : []) takeEdge(item, delta.edges);
  for (const item of Array.isArray(parsed.removals) ? parsed.removals : []) takeEdge(item, delta.removals);
  return { ok: true, delta, rejected, omitted };
}

/** 增量合并：同名合并、边去重更新、删除级联；同一 delta 重放零增量。 */
export function applyGraphDelta(
  graph: StateGraph, delta: GraphDelta,
): { graph: StateGraph; added: number; updated: number; removed: number } {
  const g = new GraphBuilder();
  for (const n of graph.nodes) {
    g.node(n.label, n.kind, n.attrs);
    const stored = g.nodes.get(keyOf(n.label));
    if (stored && n.aliases?.length) stored.aliases = [...n.aliases];
  }
  for (const e of graph.edges) g.edge(e.from, e.rel, e.to, e.attrs);
  let added = 0; let updated = 0; let removed = 0;
  for (const n of delta.nodes) {
    const before = g.nodes.get(keyOf(n.label));
    const beforeJson = before ? JSON.stringify(before) : '';
    g.node(n.label, n.kind, n.attrs);
    if (!before) added++;
    else if (JSON.stringify(g.nodes.get(keyOf(n.label))) !== beforeJson) updated++;
  }
  const edgeCountBefore = g.edges.length;
  for (const e of delta.edges) g.edge(e.from, e.rel, e.to, e.attrs);
  added += g.edges.length - edgeCountBefore;
  const out = g.build();
  for (const r of delta.removals) {
    const idx = out.edges.findIndex(e =>
      keyOf(e.from) === keyOf(r.from) && e.rel === r.rel && keyOf(e.to) === keyOf(r.to));
    if (idx >= 0) { out.edges.splice(idx, 1); removed++; }
  }
  return { graph: out, added, updated, removed };
}

/**
 * 题材文字被随意改过后，只圈变了的段落重抽：按段落文本集合差分，
 * 新增/改写的段落进 changed，被删掉的段落进 removed（其关系靠
 * removals 或整图重抽裁决，不静默保留）。
 */
export function changedParagraphs(
  oldText: string, newText: string,
): { changed: string[]; removed: string[]; unchanged: number } {
  const split = (t: string) => t.split(/\n\s*\n|\n/).map(s => s.trim()).filter(Boolean);
  const oldParas = split(oldText);
  const newParas = split(newText);
  const oldSet = new Set(oldParas);
  const newSet = new Set(newParas);
  return {
    changed: newParas.filter(p => !oldSet.has(p)),
    removed: oldParas.filter(p => !newSet.has(p)),
    unchanged: newParas.filter(p => oldSet.has(p)).length,
  };
}
