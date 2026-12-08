// 历史事实冲突检测与解决（MEMORY-04）：事件（发生过什么）→ 事实投影（现在怎样）
// 分组：按「维度 × 主题实体」把 active 事件组成时间线（物品归属/生死/关系/任务/承诺/伏笔/世界）。
// 权威评分（事实优先级，不是简单「最新即正确」）：
//   auto(结构化自动结算) 2 分 > ai(叙述) 1 分；importance=3 已确认 +2；closed 已收束 +1；interrupted 生成中断 -2。
// 三类处理策略：
//   A 自动解决：同组存在明确时间链且最新事件权威不低 → 当前有效状态 = 最新事件，更早的转为历史事实；
//   B 保留多条：全部事件同幕（多角度描述同一时刻）→ 各自保留，仅投影权威最高者为当前状态；
//   C 待确认：更早的已确认事实权威高于最新叙述 → 不得自动覆盖，保留冲突并标记待确认（由 AI 用 ev_revise（action=作废/修订）处理）。
// 跨系统对账（结构化状态权威高于事件叙述）：
//   任务：quest 事件说「完成/失败」但任务账本 state=进行 → 以账本为准（重新开启场景）；
//   生死：death 事件之后出现同实体且含复活/归来语义的后续事件 → 死亡转为历史（自动解决，依据写明）；
//   伏笔：active 伏笔之后出现含揭晓语义的后续事件 → 提示可收束（不自动关闭）。
// 作废事件不参与投影；修订链（revisedBy/revises）语义由 MEMORY-02 承担，投影天然排除 void。
// 注入预算：FACT_INJECT_MAX_CHARS，超限从最旧主题开始丢弃（当前状态优先于历史细节）。
import type { GameEvent, GameState } from '../types';
import { ensureTujian, peekTujian } from './tujian';
import { ledgerBalanceConflicts, ledgerCurrencyNames, stoneCurrencyFor } from './ledger';
import { setMemoryDiagnostic } from './memoryDiagnostic';
import type { FactDiagnosticReport, DigestDiagnosticReport } from './memoryDiagnostic';

let lastFactReport: FactDiagnosticReport | null = null;
/** 事实投影旁路报告（纯记录，不改投影语义）；get 供统一诊断快照复用 */
export function getLastFactDiagnostic(): FactDiagnosticReport | null { return lastFactReport; }
let lastDigestReport: DigestDiagnosticReport | null = null;
/** 人物摘要旁路报告（纯记录，不改摘要语义） */
export function getLastDigestDiagnostic(): DigestDiagnosticReport | null { return lastDigestReport; }
import { buildFocusEntities, EV_KIND_LABELS, expandEntityTerm, renderEventLine as renderEventFact, EVENT_INJECT_MAX_CHARS, EVENT_INJECT_MAX_IMPORTANT, EVENT_INJECT_RECENT, EVENT_INJECT_RELATED } from './eventLog';
import { readHookSummary } from './hookWorklist';

const storyFact = (event: GameEvent) => readHookSummary(event.summary).fact;

function renderEventLine(e: GameEvent): string {
  return e.id + ' ' + renderEventFact(e);
}


/** 事实投影区注入预算（字符） */
export const FACT_INJECT_MAX_CHARS = 3000;

/** 承担状态语义的事件类型 → 维度名 */
const STATE_KINDS: Record<string, string> = {
  item_transfer: '物品归属',
  death: '生死',
  relationship: '关系',
  quest: '任务',
  promise: '承诺',
  foreshadow: '伏笔',
  world: '世界',
  relief: '救助',   // MEMORY-06：恩情是持久关系事实，入投影防长期遗忘
  betrayal: '背叛', // 背叛/欺骗同理
};

const REVIVAL_RE = /(复[活生]|归来|重返|还魂|死而复生|再度现身)/;
const REVEAL_RE = /(揭晓|真相大白|揭开|水落石出|谜底)/;
const QUEST_NAME_RE = /任务「(.+?)」/;

/** 事件权威评分（越高越可信；同分取更新幕序） */
export function authorityOf(e: GameEvent): number {
  let a = e.source === 'auto' ? 2 : 1; // 结构化自动结算 > AI 叙述
  if (e.importance === 3) a += 2; // 已确认长期事实
  if (e.status === 'closed') a += 1; // 经收束确认
  if (e.interrupted) a -= 2; // 生成中断：正文未持久化，叙述降级
  return a;
}

export interface FactProjection {
  dimension: string;
  subject: string;
  /** 当前有效状态事件；跨系统对账判「以账本为准」时可为空（note 说明） */
  current?: GameEvent;
  currentNote?: string;
  /** 已被后续更新/收束的历史事实（按幕序） */
  history: GameEvent[];
  /** 待确认（C 类：权威不足的新叙述，不自动覆盖） */
  pending: GameEvent[];
  /** 提示（如伏笔可能已揭晓，建议 AI 用 ev_close 收束） */
  hints: string[];
}

/** 按维度×主题分组投影全部 active 状态事件（不含 void；单事件组也投影为「单一事实」） */
export function projectFacts(st: GameState): FactProjection[] {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  const reg = peekTujian(st);
  const groups = new Map<string, { dimension: string; subject: string; events: GameEvent[] }>();
  for (const e of events) {
    const dim = STATE_KINDS[e.kind];
    if (!dim || (e.status || 'active') === 'void') continue;
    let subjects: string[] = e.entities || [];
    if (!subjects.length && e.kind === 'quest') {
      const m = QUEST_NAME_RE.exec(e.summary);
      if (m) subjects = [m[1]!];
    }
    if (!subjects.length) continue;
    // 关系事件带双实体时按「实体组合」分组（人物关系状态的主体是这一对关系，而非单个实体）
    if (e.kind === 'relationship' && subjects.length >= 2) {
      const key = dim + '|' + subjects.slice().sort().join('+');
      const g = groups.get(key) || { dimension: dim, subject: subjects.slice().sort().join('+'), events: [] };
      g.events.push(e);
      groups.set(key, g);
      continue;
    }
    for (const s of subjects) {
      const key = dim + '|' + s;
      const g = groups.get(key) || { dimension: dim, subject: s, events: [] };
      g.events.push(e);
      groups.set(key, g);
    }
  }

  const projections: FactProjection[] = [];
  for (const g of groups.values()) {
    const sorted = g.events.slice().sort((a, b) => a.turn - b.turn || a.at - b.at);
    const p: FactProjection = { dimension: g.dimension, subject: g.subject, history: [], pending: [], hints: [] };
    if (sorted.length === 1) {
      p.current = sorted[0];
    } else {
      const latest = sorted[sorted.length - 1];
      const sameTurn = sorted.every(e => e.turn === latest.turn);
      const leader = sorted.reduce((best, e) =>
        (authorityOf(e) > authorityOf(best) || (authorityOf(e) === authorityOf(best) && e.turn >= best.turn)) ? e : best, sorted[0]);
      if (sameTurn) {
        // B：同幕多角度——各自保留为历史多面记录，仅权威最高者为当前状态
        p.current = leader;
        p.currentNote = '同幕多条记录，按权威取当前状态';
        p.history = sorted.filter(e => e !== leader);
      } else if (leader === latest) {
        // A：明确时间链 → 最新且权威不低者为当前状态
        p.current = latest;
        p.history = sorted.slice(0, -1);
      } else {
        // C：最新叙述为低置信（AI 叙述且重要性 1，或生成中断）而权威不足时——
        // 不得自动覆盖更早的已确认事实，保留冲突待确认；
        // 正常重要性的后续事件（物品转移链、关系演变等状态转换）视为合法演进，走 A 链式投影。
        const latestLowConfidence = latest.source === 'ai' && (latest.importance === 1 || latest.interrupted === true);
        if (latestLowConfidence) {
          p.current = leader;
          p.currentNote = '已确认事实，未被更高权威更新';
          p.history = sorted.filter(e => e !== leader && e !== latest);
          p.pending = [latest];
        } else {
          p.current = latest;
          p.history = sorted.filter(e => e !== latest);
        }
      }
    }
    projections.push(p);
  }

  applyLedgerAuthority(st, projections);
  applyRevival(st, projections);
  applyRevealHints(st, projections);
  return projections;
}

/** 任务账本 > quest 事件：账本 state=进行 而最新投影说完成/失败 → 以账本为准（任务重新开启场景） */
function applyLedgerAuthority(st: GameState, projections: FactProjection[]): void {
  const reg = peekTujian(st);
  const currencies = new Set(ledgerCurrencyNames(st));
  const cashConflicts = ledgerBalanceConflicts(st);
  for (const p of projections) {
    const currency = p.subject === '灵石' ? (stoneCurrencyFor(st) ?? p.subject) : p.subject;
    if (p.dimension === '物品归属' && currencies.has(currency)) {
      p.currentNote = ['流转叙述不作余额，现金以结构账为准', ...(cashConflicts.get(currency) ?? [])].join('；');
    }
    if (p.dimension !== '任务' || !p.current) continue;
    const task = reg.tasks ? reg.tasks[p.subject] : undefined;
    if (task && task.state === '进行' && /完成|失败/.test(p.current.summary)) {
      p.history.push(p.current);
      p.current = undefined;
      p.currentNote = '任务账本显示进行中（重新开启），以账本为准；完成/失败事件转为历史';
    }
  }
}

/** 生死：death 之后同实体出现复活/归来语义的后续事件 → 死亡转为历史（A 类自动解决，依据写明） */
function applyRevival(st: GameState, projections: FactProjection[]): void {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  for (const p of projections) {
    if (p.dimension !== '生死' || !p.current || p.current.kind !== 'death') continue;
    const revival = events.find(e =>
      (e.status || 'active') === 'active' && e.kind !== 'death'
      && e.turn > p.current!.turn && (e.entities || []).indexOf(p.subject) >= 0
      && REVIVAL_RE.test(storyFact(e)));
    if (revival) {
      p.history.push(p.current);
      p.current = revival;
      p.currentNote = '第' + revival.turn + '幕事件提及复活/归来（' + revival.id + '），死亡事实转为历史';
    }
  }
}

/** 伏笔：active 伏笔之后出现含揭晓语义的后续事件 → 提示可收束（不自动关闭，收束权在 AI 的 ev_close） */
function applyRevealHints(st: GameState, projections: FactProjection[]): void {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  for (const p of projections) {
    if (p.dimension !== '伏笔' || !p.current || p.current.status === 'closed') continue;
    const reveal = events.find(e =>
      (e.status || 'active') === 'active' && e.turn > p.current!.turn && (e.entities || []).indexOf(p.subject) >= 0
      && REVEAL_RE.test(storyFact(e)));
    if (reveal) p.hints.push('伏笔「' + p.subject + '」可能已揭晓（第' + reveal.turn + '幕事件提及），如已揭晓可用 ev_close 收束');
  }
}

function clip(s: string, n = 60): string {
  return s.length > n ? s.slice(0, n) + '…' : s;
}

/** 渲染单条事实投影（当前状态一行 + 历史合并行 + 待确认行）；返回 {lines, pendingLines} */
function renderProjection(p: FactProjection): { line: string; pending?: string } {
  const head = '[' + p.dimension + '] ' + p.subject + '：';
  let line = head;
  if (p.current) {
    line += '当前=第' + p.current.turn + '幕 ' + clip(storyFact(p.current)) + ' [' + p.current.id + ']'
      + (p.current.status === 'closed' ? '〔已了结〕' : '')
      + (p.current.importance === 3 ? '〔长期〕' : '');
  } else if (p.currentNote) {
    line += '当前=' + p.currentNote;
  } else {
    line += '（无有效状态）';
  }
  if (p.currentNote && p.current) line += '（' + p.currentNote + '）';
  if (p.history.length) {
    line += '｜历史：' + p.history.map(e => '第' + e.turn + '幕 ' + clip(storyFact(e), 24)).join('；');
  }
  const pending = p.pending.length
    ? head.slice(0, -1) + '：待确认——第' + p.pending[0]!.turn + '幕「' + clip(storyFact(p.pending[0]!)) + '」[' + p.pending[0]!.id
      + ']（叙述权威不足，未覆盖已确认事实；核实后有误用 ev_revise（action=作废）、属实用 ev_revise（action=修订）/ev_close 处理）'
    : undefined;
  return { line, pending };
}

/** 事实投影上下文区（注入 buildMemoryContext）：区分当前有效状态 / 历史事实 / 已结束事实 / 待确认冲突 / 提示。
    MEMORY-06：承诺/任务维度加相关性闸门（主题命中当前语境 或 最近 12 幕内活跃才注入，避免每轮塞满未完成事项）；
    异常检测结果（MEMORY-06）以「异常」区呈现——检测只提示，不修改任何游戏状态。
    无可投影内容返回 ''（旧档/无状态类事件时对上下文零改动）。预算超限从最旧主题开始丢弃。 */
export function buildFactContext(st: GameState): string {
  const projectionsRaw = projectFacts(st);
  if (!projectionsRaw.length) {
    lastFactReport = { topics: 0, injected: 0, budgetDropped: 0, pendingConflicts: 0, hints: 0, anomalies: 0, chars: 0 };
    return '';
  }
  const terms = [...extractDialogueTerms(st), ...buildFocusEntities(st, peekTujian(st))];
  const curTurn = st.messages.length;
  // 相关性闸门（仅承诺/任务维度）：主题在当前语境中，或最近 12 幕内仍活跃，否则本轮不注入
  const projections = projectionsRaw.filter(p => {
    if (p.dimension !== '承诺' && p.dimension !== '任务') return true;
    if (terms.indexOf(p.subject) >= 0) return true;
    const lastTurn = (p.current || p.history[p.history.length - 1] || p.pending[0])?.turn ?? 0;
    return curTurn - lastTurn <= 12;
  });
  if (!projections.length) {
    lastFactReport = { topics: projectionsRaw.length, injected: 0, budgetDropped: projectionsRaw.length, pendingConflicts: 0, hints: 0, anomalies: 0, chars: 0 };
    return '';
  }
  const header = '# 事实投影（当前有效状态与历史事实的区分；〔待确认〕＝冲突未判定，勿当作事实使用）';
  const currentLines: string[] = [];
  const pendingLines: string[] = [];
  const hintLines: string[] = [];
  // 新→旧排序（主题首事件幕序），预算裁剪时丢最旧主题
  const ordered = projections.slice().sort((a, b) => {
    const ta = (a.current || a.history[0] || a.pending[0])?.turn ?? 0;
    const tb = (b.current || b.history[0] || b.pending[0])?.turn ?? 0;
    return tb - ta;
  });
  const kept: FactProjection[] = [];
  let size = header.length;
  for (const p of ordered) {
    const r = renderProjection(p);
    const cost = r.line.length + 1 + (r.pending ? r.pending.length + 1 : 0);
    if (size + cost > FACT_INJECT_MAX_CHARS) continue;
    size += cost;
    kept.push(p);
    currentLines.push(r.line);
    if (r.pending) pendingLines.push(r.pending);
    for (const h of p.hints) hintLines.push(h);
  }
  if (!kept.length) {
    lastFactReport = { topics: projections.length, injected: 0, budgetDropped: projections.length, pendingConflicts: 0, hints: 0, anomalies: 0, chars: 0 };
    return '';
  }
  let out = header + '\n当前状态与历史：\n' + currentLines.join('\n');
  if (pendingLines.length) out += '\n待确认冲突（勿当作事实）：\n' + pendingLines.join('\n');
  if (hintLines.length) out += '\n提示：\n' + hintLines.join('\n');
  const anomalies = detectAnomalies(st);
  if (anomalies.length) {
    out += '\n异常（检测结果仅提示，不改状态；高可信请优先核实纠错）：\n' + anomalies.slice(0, 6).map(a => '- [' + a.subject + '] ' + a.detail + '（' + (a.confidence === 'high' ? '高可信' : '低可信') + '；' + a.suggestion + '）').join('\n');
  }
  lastFactReport = {
    topics: projections.length, injected: kept.length, budgetDropped: projections.length - kept.length,
    pendingConflicts: pendingLines.length, hints: hintLines.length, anomalies: anomalies.length, chars: out.length,
  };
  return out;
}

/** 待确认冲突清单（ev_conflict 工具数据）：供 AI 核实后用 ev_revise/ev_close 处理 */
export interface ConflictReport {
  pending: Array<{ dimension: string; subject: string; event: GameEvent; against?: GameEvent }>;
  hints: string[];
  autoResolved: number;
}

export function detectConflicts(st: GameState): ConflictReport {
  const projections = projectFacts(st);
  const pending: ConflictReport['pending'] = [];
  let autoResolved = 0;
  for (const p of projections) {
    for (const e of p.pending) pending.push({ dimension: p.dimension, subject: p.subject, event: e, against: p.current });
    if (p.history.length) autoResolved++;
  }
  const hints = projections.flatMap(p => p.hints);
  return { pending, hints, autoResolved };
}

export function renderPendingConflict({ dimension, subject, event, against }: ConflictReport['pending'][number]): string {
  return `- [${dimension}] ${subject}：待确认事件 第${event.turn}幕「${event.summary}」[${event.id}]`
    + (against ? `，与已确认事实 第${against.turn}幕「${against.summary}」[${against.id}] 冲突` : '')
    + '——核实后有误用 ev_revise（action=作废）作废、属实用 ev_revise（action=修订）修订';
}

/* —— 动态剧情记忆召回与上下文预算（MEMORY-05）——
   分阶段：①提取召回语境（当前人物/物品/任务 + 最近对话中出现的实体）②单遍多因子评分
   ③分层选取（待确认冲突 → 长期重要 → 场景相关 → 未解决伏笔 → 近期连续性）④去重
   ⑤按档位优先级装配预算（冲突/长期优先，场景相关次之，近期兜底）⑥调试报告。
   诚实边界：本地召回为词汇级匹配（注册正名/别名/任务名/关系人物/随身物品/简述子串），不具备语义理解；
   对话识别不到实体时靠幕序临近与长期重要性兜底。召回原因只进调试报告（getLastRecallReport /
   setRecallDebug 开 console.debug），不注入玩家可见文本。 */

// 注入上限（MAX_CHARS / MAX_IMPORTANT / RECENT / RELATED）与 eventLog.ts 共用同一份常量，单点定义；RELATED 取 12，与 RECENT 一致。
export const EVENT_INJECT_CONFLICT_CAP = 10;
export const EVENT_INJECT_FORESHADOW_CAP = 6;

export interface RecallEntry {
  id: string;
  reason: string;
  /** 结构化元数据（MEMORY-3.0-01 诊断）：reason 已有中文说明，这些字段便于 JSON 分析 */
  kind?: string;
  importance?: number;
  tier?: string;
}
export interface RecallReport {
  /** 本轮召回了哪些事件、为何被选中 */
  recalled: RecallEntry[];
  /** 因预算限制未注入的事件及原因 */
  budgetDropped: RecallEntry[];
  /** void 作废过滤条数 */
  voidFiltered: number;
  /** 档位容量过滤条数（非 void、非预算原因） */
  tierFiltered: number;
  /** 最终注入字符数 */
  chars: number;
  /** 本轮召回语境实体（对话提取 + 当前人物/物品/任务） */
  terms: string[];
  /** 事实投影中的待确认冲突数 */
  pendingConflicts: number;
  hints: string[];
  /** 参与本轮检索的事件数（可注入候选，void 已剔除）与事件总数（MEMORY-3.0-01） */
  usableEvents: number;
  totalEvents: number;
}

let lastRecallReport: RecallReport | null = null;
let recallDebug = false;
/** 开/关召回调试输出（console.debug，不进玩家可见剧情文本）；
    同时联动统一记忆诊断快照（MEMORY-3.0-01），沿用单一开关不重复造轮子 */
export function setRecallDebug(on: boolean): void {
  recallDebug = on;
  setMemoryDiagnostic(on);
}
/** 最近一次召回报告（调试与测试用） */
export function getLastRecallReport(): RecallReport | null { return lastRecallReport; }

/** 最近对话中出现的实体名（词汇级识别）：候选=注册正名/别名/任务名/关系人物/随身物品；
    扫描最近 3 条消息（玩家消息取 JSON 的「玩家输入」字段，主持消息取原文）。识别不到 → 空表。 */
function extractDialogueTerms(st: GameState): string[] {
  const reg = peekTujian(st);
  const candidates: string[] = [];
  const push = (v: unknown) => { const s = String(v ?? '').trim(); if (s && candidates.indexOf(s) < 0) candidates.push(s); };
  for (const name of Object.keys(reg.entries)) push(name);
  for (const e of Object.values(reg.entries)) for (const a of e.aliases || []) push(a);
  for (const t of Object.keys(reg.tasks || {})) push(t);
  for (const p of st.dash?.people || []) push(p.name);
  for (const it of st.dash?.items || []) push(it.name);
  if (!candidates.length) return [];
  const texts: string[] = [];
  for (const m of st.messages.slice(-3)) {
    if (m.role === 'user') {
      try { const j = JSON.parse(m.content); if (j && typeof j['玩家输入'] === 'string' && j['玩家输入']) texts.push(j['玩家输入'] as string); else if (m.content) texts.push(m.content); } catch { if (m.content) texts.push(m.content); }
    } else if (m.content) texts.push(m.content);
  }
  if (!texts.length) return [];
  const joined = texts.join('\n');
  const out: string[] = [];
  for (const c of candidates) { if (joined.indexOf(c) >= 0 && out.indexOf(c) < 0 && out.length < 8) out.push(c); }
  return out;
}

/** 构建事件上下文区（MEMORY-05 重构：动态召回 + 分区预算）。
    选取档位（按优先级）：①待确认冲突（事实投影，冲突说明必须保留）②长期重要 imp3（不可轻易挤出）
    ③场景相关（对话/当前实体命中）④未解决伏笔 ⑤近期连续性。同事件只占一次预算；
    单行超长自动截断（renderEventLine 80 字），预算不足整行丢弃不粗暴截断。
    无可注入内容返回 ''。 */
export function buildEventContext(st: GameState, render = renderEventLine): string {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  const reg = peekTujian(st);
  const usable = events.filter(e => (e.status || 'active') !== 'void');
  const voidFiltered = events.length - usable.length;

  // ① 召回语境：当前人物/物品/任务 + 对话提取实体
  const focus = buildFocusEntities(st, reg);
  const dialogue = extractDialogueTerms(st);
  const terms: string[] = [];
  for (const t of [...dialogue, ...focus]) if (terms.indexOf(t) < 0) terms.push(t);

  // ② 事实投影：待确认冲突必须保留说明
  const projections = projectFacts(st);
  const pendingIds = new Set<string>(projections.flatMap(p => p.pending.map(e => e.id)));
  const hints = projections.flatMap(p => p.hints);

  // ③ 单遍多因子评分（事件名/别名展开每次查询构建一次；事件实体 × 展开名 线性比对）
  const termNames: Array<{ term: string; names: string[]; fromDialogue: boolean }> = terms.map(t => ({
    term: t, names: expandEntityTerm(reg, t), fromDialogue: dialogue.indexOf(t) >= 0,
  }));
  const curTurn = st.messages.length;
  const scored = usable.map(e => {
    let s = 0;
    const reasons: string[] = [];
    let sceneHit = false;
    if (pendingIds.has(e.id)) { s += 25; reasons.push('待确认冲突（事实投影）'); }
    if (termNames.length) {
      let best = 0;
      let basis = '';
      for (const tn of termNames) {
        for (const x of e.entities || []) {
          if (x === tn.term || tn.names.indexOf(x) >= 0) {
            const b = (tn.fromDialogue ? '对话提及「' : '关联当前剧情「') + x + '」';
            if (best < 30) { best = 30; basis = b; }
            if (tn.fromDialogue) sceneHit = true;
          } else if (x.indexOf(tn.term) >= 0 || tn.term.indexOf(x) >= 0) {
            const b = '包含关联「' + x + '」（低置信）';
            if (best < 10) { best = 10; basis = b; }
          }
        }
        if (storyFact(e).includes(tn.term) && best < 15) { best = 15; basis = '简述提及「' + tn.term + '」'; sceneHit = true; }
      }
      if (best) { s += best; reasons.push(basis); }
    }
    if (e.importance === 3) { s += 9; reasons.push('长期重要'); }
    if (e.kind === 'foreshadow' && (e.status || 'active') === 'active') { s += 10; reasons.push('未解决伏笔'); }
    s += Math.max(0, Math.min(20, 20 - (curTurn - e.turn)));
    s += (e.importance || 2) * 3;
    if ((e.status || 'active') === 'active') s += 5;
    return { e, s, reasons, sceneHit, pending: pendingIds.has(e.id) };
  });

  // ④ 分层选取（按优先级；同一事件只占一次预算）
  const byScoreDesc = scored.slice().sort((a, b) => b.s - a.s || b.e.turn - a.e.turn || (a.e.id < b.e.id ? -1 : 1));
  const seen = new Set<string>();
  const chosen: Array<{ e: GameEvent; tier: string; reason: string }> = [];
  const addTier = (tier: string, cap: number, pred: (x: (typeof byScoreDesc)[number]) => boolean, base: string) => {
    let n = 0;
    for (const it of byScoreDesc) {
      if (n >= cap) break;
      if (seen.has(it.e.id) || !pred(it)) continue;
      seen.add(it.e.id);
      chosen.push({ e: it.e, tier, reason: [base, ...it.reasons].join('；') });
      n++;
    }
  };
  addTier('conflict', EVENT_INJECT_CONFLICT_CAP, it => it.pending, '待确认冲突');
  addTier('long', EVENT_INJECT_MAX_IMPORTANT, it => it.e.importance === 3, '长期重要');
  addTier('related', EVENT_INJECT_RELATED, it => it.sceneHit, '场景相关');
  addTier('foreshadow', EVENT_INJECT_FORESHADOW_CAP, it => it.e.kind === 'foreshadow' && (it.e.status || 'active') === 'active', '未解决伏笔');
  addTier('recent', EVENT_INJECT_RECENT, it => it.e.importance !== 3, '近期连续性'); // imp3 归 long 档管：超出 60 条上限的整体丢弃（防极端档位体积），不从 recent 溜入

  // ⑤ 分档位优先级装配预算：整行取舍，不粗暴截断
  const header = '# 剧情事件（已发生的事实，按幕序；〔长期〕＝长期有效事件）';
  let size = header.length;
  const kept: Array<{ e: GameEvent; tier: string; reason: string }> = [];
  const dropped: RecallEntry[] = [];
  for (const tier of ['conflict', 'long', 'related', 'foreshadow', 'recent']) {
    for (const c of chosen.filter(x => x.tier === tier)) {
      const line = render(c.e);
      const cost = line.length + 1;
      if (size + cost <= EVENT_INJECT_MAX_CHARS) { size += cost; kept.push(c); }
      else dropped.push({ id: c.e.id, kind: c.e.kind, importance: c.e.importance, tier, reason: '预算不足（' + tier + ' 档，需 ' + cost + ' 字，剩余 ' + (EVENT_INJECT_MAX_CHARS - size) + ' 字）' });
    }
  }
  kept.sort((a, b) => a.e.turn - b.e.turn || a.e.at - b.e.at);

  // ⑥ 调试报告（不注入玩家可见文本）
  const tierFiltered = usable.length - kept.length - dropped.length;
  lastRecallReport = {
    recalled: kept.map(c => ({ id: c.e.id, kind: c.e.kind, importance: c.e.importance, tier: c.tier, reason: c.reason })),
    budgetDropped: dropped,
    voidFiltered,
    tierFiltered,
    chars: size,
    terms,
    pendingConflicts: pendingIds.size,
    hints,
    usableEvents: usable.length,
    totalEvents: events.length,
  };
  if (recallDebug) console.debug('[记忆召回]', lastRecallReport);
  if (!kept.length) return '';
  return header + '\n' + kept.map(c => render(c.e)).join('\n');
}

/* —— 长期剧情一致性保障（MEMORY-06）：异常检测 + 人物记忆关联 ——
   异常检测只读不改状态：检测结果按可信度分级（high=进入纠错流程提示 / low=仅提示），
   呈现于事实投影「异常」区与 ev_conflict 工具，不直接修改存档、不强行改写剧情。
   人物记忆关联：按 NPC 聚合既往事件（救助/背叛/承诺/关系/物品往来等）成叙述性摘要，
   在该人物出现在当前语境时注入——不做好感度数值化，不建独立记忆代理。 */

export type AnomalyCode =
  | 'item_holder_conflict'   // 同一物品同时被多人持有（同幕方向矛盾）
  | 'item_dash_mismatch'     // 流转记录与行囊矛盾（最近流转说已交出/失去，行囊仍持有）
  | 'item_missing_in_dash'   // 流转记录显示玩家获得，行囊未见（低可信提示）
  | 'dead_reappear'          // 已死亡人物无合理解释地重新出现（低可信提示）
  | 'task_regress'           // 已完成任务重新开启（账本为准，请确认剧情依据）
  | 'promise_renege'         // 已履行/收束的承诺再次出现未履行记录
  | 'foreshadow_retrigger';  // 已揭晓/收束的伏笔再次以有效状态出现

export interface Anomaly {
  code: AnomalyCode;
  subject: string;
  detail: string;
  confidence: 'high' | 'low';
  suggestion: string;
}

/** 流转方向判定（词汇级）：朝向玩家（归还/赎回/获得…）与离开玩家（赠予/托付/丢失/销毁…）；
    无法判定返回 unknown（不作异常推断，诚实边界）。 */
export function transferDirection(summary: string): 'to_player' | 'away_player' | 'unknown' {
  if (/(归还|赎回|拿回|收回|获得|得到|捡到|夺回|赠我|送我|交给我|回到玩家)/.test(summary)) return 'to_player';
  if (/(赠予|赠送|送给|交给|交由|托付|借出|借给|丢失|遗失|销毁|熔毁|卖掉|当掉|转交|离手|失去)/.test(summary)) return 'away_player';
  return 'unknown';
}

function activeEvents(st: GameState): GameEvent[] {
  const events = st.eventLog && Array.isArray(st.eventLog.events) ? st.eventLog.events : [];
  return events.filter(e => (e.status || 'active') !== 'void');
}

/** 异常检测（MEMORY-06）：识别长期事实异常；纯读取，不修改任何游戏状态。 */
export function detectAnomalies(st: GameState): Anomaly[] {
  const out: Anomaly[] = [];
  const evs = activeEvents(st);
  const reg = ensureTujian(st);
  const dashItemNames = (st.dash?.items || []).map(i => i.name);

  // 物品流转：按物品分组检查方向一致性
  const byItem = new Map<string, GameEvent[]>();
  for (const e of evs) {
    if (e.kind !== 'item_transfer') continue;
    for (const s of e.entities || []) {
      const list = byItem.get(s) || [];
      list.push(e);
      byItem.set(s, list);
    }
  }
  for (const [item, list] of byItem) {
    const sorted = list.slice().sort((a, b) => a.turn - b.turn || a.at - b.at);
    const last = sorted[sorted.length - 1];
    const dir = transferDirection(last.summary);
    const playerHolds = dashItemNames.indexOf(item) >= 0;
    if (dir === 'away_player' && playerHolds) {
      out.push({ code: 'item_dash_mismatch', subject: item, confidence: 'high',
        detail: '第' + last.turn + '幕流转记录「' + clip(last.summary) + '」显示已离开玩家，但行囊仍列有该物品',
        suggestion: '确认最新归属：行囊遗漏移除则修订 [背包]/状态账，流转记录有误则用 ev_revise（action=修订）修订' });
    } else if (dir === 'to_player' && !playerHolds) {
      out.push({ code: 'item_missing_in_dash', subject: item, confidence: 'low',
        detail: '第' + last.turn + '幕流转记录「' + clip(last.summary) + '」显示玩家获得，但行囊未见该物品',
        suggestion: '可能尚未入囊：如已持有请补记 [背包] 或状态账' });
    }
    const lastTurn = sorted[sorted.length - 1].turn;
    const sameTurn = sorted.filter(e => e.turn === lastTurn && e.id !== last.id);
    if (sameTurn.length && sameTurn.some(e => transferDirection(e.summary) !== 'unknown' && transferDirection(e.summary) !== dir)) {
      out.push({ code: 'item_holder_conflict', subject: item, confidence: 'high',
        detail: '第' + lastTurn + '幕存在方向矛盾的多条流转记录',
        suggestion: '核实真实归属：对错误记录用 ev_revise（action=作废）作废，或用 ev_revise（action=修订）修订' });
    }
  }

  // 生死：死亡之后无复活语义却仍参与互动（低可信提示；复活语义已由事实投影自动处理）
  const projections = projectFacts(st);
  for (const p of projections) {
    if (p.dimension !== '生死' || !p.current || p.current.kind !== 'death') continue;
    const later = evs.filter(e => e.turn > p.current!.turn && (e.entities || []).indexOf(p.subject) >= 0
      && (e.kind === 'relationship' || e.kind === 'promise' || e.kind === 'item_transfer'));
    if (later.length) {
      out.push({ code: 'dead_reappear', subject: p.subject, confidence: 'low',
        detail: '第' + p.current.turn + '幕死亡后，第' + later[0]!.turn + '幕起仍有' + later.length + '条互动记录',
        suggestion: '若为回忆/遗物/遗志等可忽略；若人物确实未死请用 ev_revise（action=修订）修订死亡事件' });
    }
  }

  // 任务倒退：账本进行中且历史含完成/失败（重新开启合法，但提示确认剧情依据）
  for (const p of projections) {
    if (p.dimension !== '任务') continue;
    const task = reg.tasks ? reg.tasks[p.subject] : undefined;
    if (task && task.state === '进行' && p.history.some(e => /完成|失败/.test(e.summary))) {
      out.push({ code: 'task_regress', subject: p.subject, confidence: 'low',
        detail: '任务曾在第' + (p.history.find(e => /完成|失败/.test(e.summary))?.turn ?? 0) + '幕完成/失败，账本现显示进行中',
        suggestion: '如为剧情内重新接下请忽略；如为状态误改请修订任务账' });
    }
  }

  // 承诺反复：已收束（closed）的承诺之后又出现同主题的有效承诺记录
  for (const p of projections) {
    if (p.dimension !== '承诺') continue;
    const closedList = p.history.concat(p.current ? [p.current] : []).filter(e => e.status === 'closed');
    if (!closedList.length) continue;
    const activeAgain = activeEvents(st).filter(e => e.kind === 'promise' && (e.entities || []).indexOf(p.subject) >= 0 && e.turn > (closedList[closedList.length - 1]?.turn ?? 0));
    if (activeAgain.length) {
      out.push({ code: 'promise_renege', subject: p.subject, confidence: 'low',
        detail: '已收束的承诺之后，第' + activeAgain[0]!.turn + '幕起又出现有效承诺记录',
        suggestion: '若为新的承诺请更换事件简述区分前后；若为误报请用 ev_revise（action=作废）作废' });
    }
  }

  // 伏笔复发：已收束的伏笔再次以有效伏笔事件出现（防已揭晓伏笔重复触发）
  for (const p of projections) {
    if (p.dimension !== '伏笔') continue;
    const closedList = p.history.concat(p.current ? [p.current] : []).filter(e => e.status === 'closed');
    if (!closedList.length) continue;
    const retrigger = activeEvents(st).filter(e => e.kind === 'foreshadow' && (e.entities || []).indexOf(p.subject) >= 0 && e.turn > (closedList[closedList.length - 1]?.turn ?? 0));
    if (retrigger.length) {
      out.push({ code: 'foreshadow_retrigger', subject: p.subject, confidence: 'high',
        detail: '已揭晓/收束的伏笔在第' + retrigger[0]!.turn + '幕再次以有效状态出现',
        suggestion: '若是新伏笔请注册新事件并更换主题实体；若是重复触发请用 ev_revise（action=作废）作废' });
    }
  }

  return out;
}

/** 人物记忆摘要（MEMORY-06 人物记忆关联）：当前语境相关人物（对话提及/在册关系人物，至多 2 位）
    的既往事件聚合（按幕序，≤6 条，含已了结标注）——叙述性呈现，不做好感度数值化。
    无相关人物或无事件返回 ''（对上下文零改动）。 */
export function buildCharacterDigest(st: GameState): string {
  const reg = peekTujian(st);
  const dialogue = extractDialogueTerms(st);
  const focus = buildFocusEntities(st, reg);
  const relevant: string[] = [];
  for (const t of [...dialogue, ...focus]) {
    const isCharacter = (st.dash?.people || []).some(p => p.name === t)
      || (() => { const e = reg.entries[t]; return !!e && e.kind === '人物'; })();
    if (isCharacter && relevant.indexOf(t) < 0) relevant.push(t);
  }
  if (!relevant.length) return '';
  const evs = activeEvents(st);
  const lines: string[] = [];
  for (const name of relevant.slice(0, 2)) {
    const evList = evs.filter(e => (e.entities || []).indexOf(name) >= 0).slice(-6);
    if (!evList.length) continue;
    lines.push('- ' + name + '：' + evList.map(e =>
      '[' + (EV_KIND_LABELS[e.kind] || e.kind) + '] ' + clip(storyFact(e), 40) + '（第' + e.turn + '幕' + (e.status === 'closed' ? '·已了结' : '') + '）').join('；'));
  }
  if (!lines.length) {
    lastDigestReport = { injected: false, chars: 0, people: [], events: 0 };
    return '';
  }
  const out = '# 人物记忆（当前相关人物的既往互动；叙述其言行时应知晓，勿无故遗忘或重置关系）\n' + lines.join('\n');
  lastDigestReport = { injected: true, chars: out.length, people: relevant.slice(0, 2), events: evs.filter(e => relevant.slice(0, 2).some(name => (e.entities || []).indexOf(name) >= 0)).length };
  return out;
}
