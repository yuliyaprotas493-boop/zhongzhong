// 统一记忆诊断快照（MEMORY-3.0-01）：可观测性旁路——默认关闭，不改召回算法/排序/AI 行为，
// 不注入剧情正文，不收集 prompt 全文/事件简述/API Key/用户隐私。
// 数据来源复用既有 RecallReport（factCheck.ts）、Fact/Digest 旁路报告与 PromptBudgetReport（prompt.ts）。

import type { RecallReport } from './factCheck';
import type { PromptBudgetReport } from './prompt';

/** 事实投影旁路报告（构建时纯旁路记录，不改变投影内容与预算） */
export interface FactDiagnosticReport {
  /** 参与事实投影的主题数 / 注入的主题数 */
  topics: number;
  injected: number;
  /** 预算排除的主题数 */
  budgetDropped: number;
  /** 待确认冲突数 / 提示数 / 异常数 */
  pendingConflicts: number;
  hints: number;
  anomalies: number;
  /** 事实投影区实际注入字符数 */
  chars: number;
}

/** 人物摘要旁路报告 */
export interface DigestDiagnosticReport {
  /** 是否实际注入 */
  injected: boolean;
  /** 实际注入字符数 */
  chars: number;
  /** 参与摘要的人物名（图鉴/关系表注册名，游戏内实体，非用户隐私） */
  people: string[];
  /** 实际注入的既往事件条数 */
  events: number;
}

export interface MemoryDiagnosticSnapshot {
  /** 当前回合标识（engine.send 的 reqId），一次请求一份快照 */
  reqId: string;
  /** 快照生成时间（ISO） */
  at: string;
  /** 本轮识别出的实体（召回语境：对话提取 + 当前人物/物品/任务） */
  terms: string[];
  /** 参与检索的事件数量与结果统计 */
  events: {
    total: number;
    usable: number;
    recalled: number;
    voidFiltered: number;
    tierFiltered: number;
    budgetDropped: number;
  };
  /** 最终召回事件（ID / 类型 / 重要性 / 召回层级 / 召回理由；不含事件简述） */
  recalled: Array<{ id: string; kind?: string; importance?: number; tier?: string; reason: string }>;
  /** 未召回事件的主要过滤原因（预算整行丢弃；void/档位过滤以计数呈现） */
  dropped: Array<{ id: string; kind?: string; importance?: number; tier?: string; reason: string }>;
  /** 事实投影当前状态与冲突状态 */
  facts: FactDiagnosticReport;
  /** 人物摘要实际注入情况 */
  digest: DigestDiagnosticReport;
  /** 各分区预算 / 实际使用 / 剩余（字符；budget=null 为固定底座） */
  sections: Array<{ name: string; budget: number | null; chars: number; remaining: number | null; over: boolean }>;
  /** 被预算排除的内容及原因（规则 / 世界 / 卷宗 / 事件；世界设定仅记录名称，不导出正文） */
  excluded: {
    rules: Array<{ name: string; reason: string }>;
    worlds: Array<{ name: string; reason: string }>;
    chronicle: Array<{ name: string; reason: string }>;
    clippedWorlds: string[];
    events: Array<{ id: string; reason: string }>;
  };
  /** 诊断数据与实际注入内容的一致性校验标记（只存布尔与长度，不存文本） */
  injection: {
    totalChars: number;
    markers: Record<string, boolean>;
  };
  /** 本轮是否因 abort / 超时 / 异常未完成（不污染下一轮：begin 时重置） */
  aborted: boolean;
}

/** 记录所需的上游报告（由 engine 侧拉取后传入，保持模块依赖单向） */
export interface DiagnosticInput {
  promptText: string;
  recall: RecallReport | null;
  fact: FactDiagnosticReport | null;
  digest: DigestDiagnosticReport | null;
  budget: PromptBudgetReport | null;
}

let enabled = false;
let currentReqId = '';
let lastSnapshot: MemoryDiagnosticSnapshot | null = null;

/** 默认关闭。setRecallDebug(true) 会联动开启，单一开关沿用既有习惯 */
export function setMemoryDiagnostic(on: boolean): void {
  enabled = !!on;
  if (!enabled) lastSnapshot = null; // 关闭后不保留快照，避免误用陈旧数据
}
export function isMemoryDiagnosticEnabled(): boolean { return enabled; }

/** 每轮请求开始时登记请求标识并清空上一轮快照——多轮不串线、Abort 不污染下一轮 */
export function beginMemoryDiagnostic(reqId: string): void {
  currentReqId = reqId || '';
  lastSnapshot = null;
}

/** 标记当前轮未完成（abort / 超时 / 异常）；仅命中当前 reqId 才标记，不改写已结束轮 */
export function markMemoryDiagnosticAborted(reqId: string): void {
  if (currentReqId && currentReqId === reqId && lastSnapshot) lastSnapshot.aborted = true;
}

/** 组装快照：只读上游报告，深拷贝为不可变副本；关闭时零开销返回 */
export function recordMemoryDiagnostic(input: DiagnosticInput): void {
  if (!enabled) return;
  const r = input.recall;
  const b = input.budget;
  const f = input.fact;
  const d = input.digest;
  const p = input.promptText;
  const markers: Record<string, boolean> = {
    // 167：核心合同已收敛为单一真源（§01 开篇），旧标记“妄想目标”不再出现；
    // 诊断改认新合同 §01 标题；最小合同（重试/首轮极简）不含 §01，core 为假属正常。
    core: p.includes('## §01 优先级与授权'),
    rules: p.includes('# 已载入规则'),
    world: p.includes('# 世界设定'),
    chronicle: p.includes('# 剧情卷宗'),
    events: p.includes('# 剧情事件'),
    facts: p.includes('# 事实投影'),
    digest: p.includes('# 人物记忆'),
  };
  // 只保留结构化的纯数据（ID/计数/原因文本），不保留 prompt 正文、事件 summary、API Key 或世界设定原文
  lastSnapshot = {
    reqId: currentReqId,
    at: new Date().toISOString(),
    terms: r ? [...r.terms] : [],
    events: {
      total: r?.totalEvents ?? 0,
      usable: r?.usableEvents ?? 0,
      recalled: r?.recalled.length ?? 0,
      voidFiltered: r?.voidFiltered ?? 0,
      tierFiltered: r?.tierFiltered ?? 0,
      budgetDropped: r?.budgetDropped.length ?? 0,
    },
    recalled: (r?.recalled ?? []).map(e => ({ id: e.id, ...(e.kind ? { kind: e.kind } : {}), ...(e.importance !== undefined ? { importance: e.importance } : {}), ...(e.tier ? { tier: e.tier } : {}), reason: e.reason })),
    dropped: (r?.budgetDropped ?? []).map(e => ({ id: e.id, ...(e.kind ? { kind: e.kind } : {}), ...(e.importance !== undefined ? { importance: e.importance } : {}), ...(e.tier ? { tier: e.tier } : {}), reason: e.reason })),
    facts: f ? { ...f } : { topics: 0, injected: 0, budgetDropped: 0, pendingConflicts: 0, hints: 0, anomalies: 0, chars: 0 },
    digest: d ? { injected: d.injected, chars: d.chars, people: [...d.people], events: d.events } : { injected: false, chars: 0, people: [], events: 0 },
    sections: (b?.sections ?? []).map(s => ({
      name: s.name,
      budget: s.budget,
      chars: s.chars,
      remaining: s.budget === null ? null : Math.max(0, s.budget - s.chars),
      over: !!s.over,
    })),
    excluded: {
      rules: (b?.excludedRules ?? []).map(x => ({ name: x.name, reason: x.reason })),
      worlds: (b?.excludedWorlds ?? []).map(x => ({ name: x.name, reason: x.reason })),
      chronicle: (b?.excludedChronicle ?? []).map(x => ({ name: x.name, reason: x.reason })),
      clippedWorlds: [...(b?.clippedWorlds ?? [])],
      events: (r?.budgetDropped ?? []).map(e => ({ id: e.id, reason: e.reason })),
    },
    injection: { totalChars: p.length, markers },
    aborted: false,
  };
}

/** 最近一次快照（未开启诊断或无请求时返回 null；返回引用不可修改内部数组语义，调用方只读） */
export function getLastMemoryDiagnostic(): MemoryDiagnosticSnapshot | null {
  return enabled ? lastSnapshot : null;
}

/** 导出为 JSON 字符串（可直接落盘 / JSON.parse 重解析）；无快照时返回空字符串 */
export function exportMemoryDiagnostic(): string {
  const s = getLastMemoryDiagnostic();
  return s ? JSON.stringify(s, null, 2) : '';
}
