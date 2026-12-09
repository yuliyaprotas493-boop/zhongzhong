// MEMORY-3.0-04 样本集与评估工具自检（Node 直跑，零测试框架依赖）
// 注意：本测试不复现「原型结论」——结论见 docs/MEMORY-3.0-04-语义冲突检测可行性报告.md。
// 它保证数据集结构合法、指标计算正确，供未来任何新方案复用同一基准。

import { CONFLICT_SAMPLES, CATEGORY_LABELS } from './bench/semanticConflictData';
import { SEMANTIC_HOLDOUT, score, sampleStats } from './bench/semanticConflictBench';
import { newGameState } from '../src/wanshi/types';
import { detectConflicts, detectAnomalies } from '../src/wanshi/core/factCheck';

const mem = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => mem.get(k) ?? null,
  setItem: (k: string, v: string) => { mem.set(k, String(v)); },
  removeItem: (k: string) => { mem.delete(k); },
};
let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  PASS ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra !== undefined ? ' — ' + JSON.stringify(extra) : '')); }
}

function main() {
  console.log('=== MEMORY-3.0-04 样本集自检 ===');
  const stt = sampleStats();
  check('1 样本数 ≥30', stt.total >= 30, stt.total);
  check('2 六类样本齐全', Object.keys(stt.byCategory).length === 6, stt.byCategory);
  check('3 真冲突 / 非冲突样本均存在', stt.conflicts > 0 && stt.conflicts < stt.total, stt.conflicts);
  check('4 留出样本未混入训练集 id', SEMANTIC_HOLDOUT.every(h => !CONFLICT_SAMPLES.some(s => s.id === h.id)));
  check('5 所有样本都有主体与双方事件', CONFLICT_SAMPLES.every(s => !!s.subject && !!s.a.summary && !!s.b.summary && s.a.turn >= 0 && s.b.turn >= 0));

  // 指标计算正确性（手工构造已知混淆矩阵）
  const perfect = score([true, true, false, false], [true, true, false, false]);
  check('6 完美预测指标=100%', perfect.accuracy === 1 && perfect.precision === 1 && perfect.recall === 1 && perfect.fpr === 0, perfect);
  const allTrue = score([true, true, true, true], [true, true, false, false]);
  check('7 全报冲突时误报率=100%', allTrue.fpr === 1 && allTrue.precision === 0.5, allTrue);
  const miss = score([false, false], [true, false]);
  check('8 全漏报时召回率=0%', miss.recall === 0 && miss.fn === 1, miss);

  // 现有机制对样本可安全运行（只读，不改状态）——不要求它检出语义冲突，只验证不崩溃/不误改
  let safe = true;
  for (const s of CONFLICT_SAMPLES) {
    const st = newGameState();
    st.messages = Array.from({ length: Math.max(s.a.turn, s.b.turn) + 1 }, (_, i) => ({ role: 'assistant' as const, content: '幕' + i }));
    st.eventLog = {
      events: [
        { id: s.id + 'A', turn: s.a.turn, at: 1, kind: s.a.kind || 'world', summary: s.a.summary, entities: [s.entityA], importance: s.a.importance || 2, source: 'ai' },
        { id: s.id + 'B', turn: s.b.turn, at: 2, kind: s.b.kind || 'world', summary: s.b.summary, entities: [s.entityB], importance: s.b.importance || 2, source: 'ai' },
      ],
    };
    const before = JSON.stringify({ events: st.eventLog, messages: st.messages, decisions: st.decisions });
    detectConflicts(st); detectAnomalies(st);
    // 工具路径允许 ensureTujian 补空表（容器初始化，非事实改写）；核心数据必须不动
    if (JSON.stringify({ events: st.eventLog, messages: st.messages, decisions: st.decisions }) !== before) { safe = false; break; }
  }
  check('9 现有机制对全部 36 样本不篡改事件/消息/决策', safe);
  console.log('  样本分类：' + Object.entries(stt.byCategory).map(([k, v]) => (CATEGORY_LABELS[k as keyof typeof CATEGORY_LABELS] || k) + ' ' + v.total).join(' / '));
  console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
  if (fail > 0) throw new Error(fail + ' 项断言失败');
}
main();
