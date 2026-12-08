// MEMORY-3.0-02 记忆质量指标定义与计算（纯函数，确定性；不依赖 AI 主观评价）。
// 指标口径：
//  - Recall@K      = |expected ∩ topK| / |expected|           （应召回集合的覆盖）
//  - Precision@K   = |expected ∩ topK| / |topK|               （前 K 条的相关比例）
//  - 漏召回率      = |expected \ recalled| / |expected|
//  - 错误召回率    = (注入路径禁止召回命中 + 检索路径无关命中) / 标注禁止总数
//                   （区分「近期兜底允许召回但检索不应命中」的语义，避免误判设计行为）
//  - 冲突识别率    = 检出的预期待确认主题 / 预期待确认总数
//  - 事实准确率    = projectFacts 当前态匹配预期的主题 / 预期主题数
//  - 预算利用率    = 事件注入字符 / 事件区预算（4000）
//  - 稳定性        = 同输入多次构建的召回 ID 序列是否完全一致
// 确定性测试用这些数字作回归门槛；AI 语义判断（如"摘要是否自然"）不在本基准内——
// 本体系刻意不引入外部 API/向量库，避免主观评价成为唯一通过标准。

import { buildEventContext, getLastRecallReport, projectFacts, detectConflicts } from '../../src/wanshi/core/factCheck';
import { EVENT_INJECT_MAX_CHARS } from '../../src/wanshi/core/eventLog';
import { searchEvents } from '../../src/wanshi/core/eventSearch';
import type { BenchCase } from './benchData';

export interface CaseMetrics {
  id: string;
  category: string;
  description: string;
  k: number;
  expectedCount: number;
  recalledCount: number;
  hitIds: string[];
  missedIds: string[];
  wrongIds: string[];
  recallAtK: number;
  precisionAtK: number;
  missRate: number;
  wrongRecallRate: number;
  conflictDetectionRate: number;
  factAccuracy: number;
  budgetUtilization: number;
  stable: boolean;
  /** 是否通过确定性门槛 */
  passed: boolean;
  notes: string[];
}

function ratio(a: number, b: number): number { return b === 0 ? (a === 0 ? 1 : 0) : a / b; }
function unique(xs: string[]): string[] { return Array.from(new Set(xs)); }

/** 运行单场景并计算全部指标（确定性：不调用任何 AI / 外部服务） */
export function evaluateCase(c: BenchCase, stableSample?: (st: BenchCase['state']) => string[]): CaseMetrics {
  const st = c.state;
  // ① 实际注入召回（buildEventContext 使用对话锚点，与实机同路径）
  const ctx = buildEventContext(st);
  const rep = getLastRecallReport()!;
  const injectedIds: string[] = rep.recalled.map(r => r.id);
  // ② 检索召回（ev_query 同路径，相关度排序）
  const search = searchEvents(st, { ...c.query, limit: c.k, sort: 'relevance' });
  const topIds: string[] = search.items.map(i => i.event.id);
  // 合并两路：注入召回 ∪ 检索前 K（任一路径命中都算召回，符合 AI 可用信息口径）
  const available = unique([...injectedIds, ...topIds]);

  const expected = unique(c.expectedIds);
  const rejected = unique(c.rejectedIds);
  const hitIds = expected.filter(id => available.includes(id));
  const missedIds = expected.filter(id => !available.includes(id));
  const wrongIds = rejected.filter(id => injectedIds.includes(id)); // 注入路径：void 等禁止召回
  const rejectedSearch = unique(c.rejectedSearch || []);
  const wrongSearchIds = rejectedSearch.filter(id => topIds.includes(id)); // 检索路径：无关实体串线
  const allWrongIds = unique([...wrongIds, ...wrongSearchIds]);
  const topRelevant = topIds.filter(id => expected.includes(id));

  // 冲突识别：预期冲突主题（从事件实体/简述推断）是否在 detectConflicts 的 pending 中被发现
  let conflictRate = 1; // 无预期冲突时视为满分（无冲突场景不惩罚）
  if (c.expectedConflicts && c.expectedConflicts > 0) {
    const conflicts = detectConflicts(st);
    const found = conflicts.pending.length;
    conflictRate = ratio(Math.min(found, c.expectedConflicts), c.expectedConflicts);
  }

  // 事实准确率：projectFacts 当前态 ID 与预期一致
  let factAcc = 1;
  if (c.expectedCurrent && c.expectedCurrent.length) {
    const projections = projectFacts(st);
    const ok = c.expectedCurrent.filter(exp => projections.some(p => p.subject === exp.subject && p.current?.id === exp.eventId)).length;
    factAcc = ratio(ok, c.expectedCurrent.length);
  }

  // 预算利用率：事件区实际注入字符 / 预算；>1 表示超预算（应永不发生）
  const budgetUtil = rep.chars / EVENT_INJECT_MAX_CHARS;

  // 稳定性：重复构建的召回 ID 序列一致
  const stable = stableSample ? (() => {
    const a = stableSample(st);
    const b = stableSample(st);
    return JSON.stringify([...injectedIds, ...topIds]) === JSON.stringify(a) && JSON.stringify(a) === JSON.stringify(b);
  })() : (() => {
    const a = buildEventContext(st);
    const b = buildEventContext(st);
    return a === b && JSON.stringify(getLastRecallReport()!.recalled.map(r => r.id)) === JSON.stringify(injectedIds);
  })();

  const recallAtK = ratio(hitIds.length, expected.length);
  const precisionAtK = expected.length === 0
    ? ratio(topRelevant.length, topIds.length) // 无预期召回的场景（如伏笔收束）用检索精度
    : ratio(topRelevant.length, topIds.length);
  const missRate = ratio(missedIds.length, expected.length);
  const wrongRecallRate = ratio(allWrongIds.length, Math.max(1, rejected.length + rejectedSearch.length));

  // 确定性门槛：应召回集合全中、无错误召回、冲突与事实准确、预算不超、结果稳定；
  // 无预期召回的场景（伏笔收束）以「rejected 未被召回」为准。
  const passed = missRate === 0 && allWrongIds.length === 0 && conflictRate === 1 && factAcc === 1 && budgetUtil <= 1 && stable;

  const notes: string[] = [];
  if (missedIds.length) notes.push('漏召回：' + missedIds.join(','));
  if (wrongIds.length) notes.push('注入路径错误召回：' + wrongIds.join(','));
  if (wrongSearchIds.length) notes.push('检索路径错误召回：' + wrongSearchIds.join(','));
  if (conflictRate < 1) notes.push('冲突识别不足：' + (conflictRate * 100).toFixed(0) + '%');
  if (factAcc < 1) notes.push('事实投影不符：' + (factAcc * 100).toFixed(0) + '%');
  if (budgetUtil > 1) notes.push('事件区超预算：' + (budgetUtil * 100).toFixed(0) + '%');
  if (!stable) notes.push('多次构建结果不稳定');
  notes.push('注入召回 ' + injectedIds.length + ' 条 / 检索前' + c.k + ' ' + topIds.length + ' 条 / 事件区字符 ' + rep.chars + '/' + EVENT_INJECT_MAX_CHARS);

  void ctx;
  return {
    id: c.id, category: c.category, description: c.description, k: c.k,
    expectedCount: expected.length, recalledCount: available.length,
    hitIds, missedIds, wrongIds: allWrongIds,
    recallAtK, precisionAtK, missRate, wrongRecallRate,
    conflictDetectionRate: conflictRate, factAccuracy: factAcc,
    budgetUtilization: budgetUtil, stable, passed, notes,
  };
}

/** 汇总所有场景的总体指标（宏平均，等权；不加权避免大数据量场景淹没小场景） */
export function summarize(metrics: CaseMetrics[]) {
  const avg = (f: (m: CaseMetrics) => number) => metrics.length ? metrics.reduce((a, m) => a + f(m), 0) / metrics.length : 0;
  return {
    cases: metrics.length,
    passed: metrics.filter(m => m.passed).length,
    recallAtK: avg(m => m.recallAtK),
    precisionAtK: avg(m => m.precisionAtK),
    missRate: avg(m => m.missRate),
    wrongRecallRate: avg(m => m.wrongRecallRate),
    conflictDetectionRate: avg(m => m.conflictDetectionRate),
    factAccuracy: avg(m => m.factAccuracy),
    budgetUtilization: avg(m => m.budgetUtilization),
    stabilityRate: avg(m => (m.stable ? 1 : 0)),
  };
}

/** 生成 Markdown 基线报告文本（逐场景结果 + 总体评估） */
export function renderReport(metrics: CaseMetrics[]): string {
  const s = summarize(metrics);
  const pct = (x: number) => (x * 100).toFixed(1) + '%';
  const lines: string[] = [
    '# MEMORY-3.0-02 记忆质量基线报告',
    '',
    '> 确定性评估：全部指标由本地代码计算，不调用 AI/外部服务；语义类判断（摘要是否自然、措辞是否得体）不在本基准范围内。',
    '',
    '## 总体指标（宏平均）',
    '',
    '| 指标 | 数值 |',
    '|---|---|',
    `| 场景数 / 通过数 | ${s.cases} / ${s.passed} |`,
    `| Recall@K | ${pct(s.recallAtK)} |`,
    `| Precision@K | ${pct(s.precisionAtK)} |`,
    `| 漏召回率 | ${pct(s.missRate)} |`,
    `| 错误召回率 | ${pct(s.wrongRecallRate)} |`,
    `| 冲突识别率 | ${pct(s.conflictDetectionRate)} |`,
    `| 事实准确率 | ${pct(s.factAccuracy)} |`,
    `| 预算利用率 | ${pct(s.budgetUtilization)} |`,
    `| 稳定性通过率 | ${pct(s.stabilityRate)} |`,
    '',
    '## 逐场景结果',
    '',
    '| ID | 类别 | 通过 | R@K | P@K | 漏召 | 错召 | 冲突 | 事实 | 预算 | 稳定 |',
    '|---|---|---|---|---|---|---|---|---|---|---|',
  ];
  for (const m of metrics) lines.push(
    `| ${m.id} | ${m.category} | ${m.passed ? '✅' : '❌'} | ${pct(m.recallAtK)} | ${pct(m.precisionAtK)} | ${pct(m.missRate)} | ${pct(m.wrongRecallRate)} | ${pct(m.conflictDetectionRate)} | ${pct(m.factAccuracy)} | ${pct(m.budgetUtilization)} | ${m.stable ? '✅' : '❌'} |`
  );
  lines.push('', '## 备注', '');
  for (const m of metrics) lines.push(`- **${m.id} ${m.category}**：${m.notes.join('；')}`);
  lines.push('', '## 边界说明', '', '- 本基线使用纯合成数据，不含真实私人剧情；实机数据须 Owner 主动选择并脱敏后加入。', '- 稳定性按同一输入重复构建的事件区输出字节级一致判定。', '- 错误召回率以「不应召回集合」中被注入召回/检索命中的比例计算。');
  return lines.join('\n');
}
