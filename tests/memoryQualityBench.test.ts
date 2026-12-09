// MEMORY-3.0-02 记忆质量评估统一运行入口：
//   1) 作为测试：npx esbuild tests/memoryQualityBench.test.ts --bundle ... && node <临时文件>
//   2) 输出逐场景结果与总体报告（Markdown），便于保存为基线文档。
// 本入口不改变任何记忆算法，只调用现有构建/检索接口做确定性测量。

import { writeFileSync } from 'node:fs';
import { BENCH_CASES } from './bench/benchData';
import { evaluateCase, summarize, renderReport, type CaseMetrics } from './bench/benchMetrics';

const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};

let pass = 0, failCount = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { failCount++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra).slice(0, 300) : '')); }
}

function main() {
  console.log('=== MEMORY-3.0-02 记忆质量评估 ===');
  const results: CaseMetrics[] = [];
  for (const c of BENCH_CASES) {
    const m = evaluateCase(c);
    results.push(m);
    console.log(`\n[${m.id}] ${m.category} — ${m.description}`);
    console.log(`  召回 ${m.recalledCount} 条 | 预期 ${m.expectedCount} 条 | 命中 ${m.hitIds.length} 条`);
    console.log(`  Recall@${m.k}=${(m.recallAtK * 100).toFixed(1)}% Precision@${m.k}=${(m.precisionAtK * 100).toFixed(1)}% 漏召=${(m.missRate * 100).toFixed(1)}% 错召=${(m.wrongRecallRate * 100).toFixed(1)}%`);
    console.log(`  冲突识别=${(m.conflictDetectionRate * 100).toFixed(1)}% 事实准确=${(m.factAccuracy * 100).toFixed(1)}% 预算=${(m.budgetUtilization * 100).toFixed(1)}% 稳定=${m.stable ? '是' : '否'}`);
    for (const n of m.notes) console.log('  · ' + n);
    check(`${m.id} ${m.category} 确定性门槛`, m.passed, m.notes);
  }
  const s = summarize(results);
  console.log('\n=== 总体（宏平均） ===');
  console.log(`  场景 ${s.cases} / 通过 ${s.passed} | Recall@K ${(s.recallAtK * 100).toFixed(1)}% | Precision@K ${(s.precisionAtK * 100).toFixed(1)}% | 漏召 ${(s.missRate * 100).toFixed(1)}% | 错召 ${(s.wrongRecallRate * 100).toFixed(1)}% | 冲突识别 ${(s.conflictDetectionRate * 100).toFixed(1)}% | 事实准确 ${(s.factAccuracy * 100).toFixed(1)}% | 预算利用 ${(s.budgetUtilization * 100).toFixed(1)}% | 稳定 ${(s.stabilityRate * 100).toFixed(1)}%`);

  // 统一运行入口输出 Markdown 报告（落盘到测试产物目录；不修改项目文档，基线报告单独提交）
  const report = renderReport(results);
  const outPath = process.env['BENCH_OUT'] || '';
  if (outPath) { writeFileSync(outPath, report, 'utf8'); console.log('\n报告已写入：' + outPath); }
  check('全部场景通过确定性门槛', failCount === 0);

  console.log(`\n结果：通过 ${pass}，失败 ${failCount}`);
  if (failCount > 0) throw new Error(failCount + ' 项断言失败');
}
main();
