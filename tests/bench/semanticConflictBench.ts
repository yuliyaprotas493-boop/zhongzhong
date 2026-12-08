// MEMORY-3.0-04 语义冲突样本集的统计工具（纯数据，不依赖任何原型）。
// 用途：任何未来的冲突检测方案都可用本样本集 + 留出集评估——
// 本模块只提供样本划分与指标计算，不内置判定器（判定器必须由被评估方案提供）。
import { CONFLICT_SAMPLES, type ConflictSample } from './semanticConflictData';

/** 留出样本：全新措辞，未参与任何规则词库调优（检验泛化，防止过拟合自欺） */
export interface HoldoutSample { id: string; a: string; b: string; ta: number; tb: number; expectedConflict: boolean }
export const SEMANTIC_HOLDOUT: HoldoutSample[] = [
  { id: 'H01', a: '宝剑依然锋锐', b: '宝剑已断为两截', ta: 10, tb: 10, expectedConflict: true },
  { id: 'H02', a: '他还活着', b: '他已经不在人世', ta: 10, tb: 10, expectedConflict: true },
  { id: 'H03', a: '我手里还有那块玉', b: '玉已经交给旁人了', ta: 10, tb: 10, expectedConflict: true },
  { id: 'H04', a: '师徒二人极为亲近', b: '师徒二人已然反目', ta: 5, tb: 6, expectedConflict: true },
  { id: 'H05', a: '洞门仍旧敞开', b: '洞门已被封死', ta: 10, tb: 10, expectedConflict: true },
  { id: 'H06', a: '她神志清明', b: '她陷入昏迷', ta: 10, tb: 10, expectedConflict: true },
  { id: 'H07', a: '此物曾被我持有', b: '此物后来转赠他人', ta: 1, tb: 20, expectedConflict: false },
  { id: 'H08', a: '那里本来有座塔', b: '后来塔塌了', ta: 1, tb: 20, expectedConflict: false },
  { id: 'H09', a: '灵石失而复得', b: '灵石重新回到手中', ta: 1, tb: 20, expectedConflict: false },
  { id: 'H10', a: '剑锋锐无比', b: '剑寒光凛冽', ta: 10, tb: 10, expectedConflict: false },
  { id: 'H11', a: '他神情疲惫', b: '他神色倦怠', ta: 10, tb: 10, expectedConflict: false },
  { id: 'H12', a: '我抵达山门', b: '我进入山门', ta: 10, tb: 10, expectedConflict: false },
];

export interface Confusion { tp: number; fp: number; tn: number; fn: number; accuracy: number; precision: number; recall: number; fpr: number }
export function score(predicted: boolean[], expected: boolean[]): Confusion {
  let tp = 0, fp = 0, tn = 0, fn = 0;
  for (let i = 0; i < expected.length; i++) {
    if (predicted[i] && expected[i]) tp++;
    else if (predicted[i] && !expected[i]) fp++;
    else if (!predicted[i] && expected[i]) fn++;
    else tn++;
  }
  const n = Math.max(1, expected.length);
  return {
    tp, fp, tn, fn,
    accuracy: (tp + tn) / n,
    precision: tp + fp ? tp / (tp + fp) : 0,
    recall: tp + fn ? tp / (tp + fn) : 0,
    fpr: fp + tn ? fp / (fp + tn) : 0,
  };
}

/** 样本集统计（供报告使用） */
export function sampleStats() {
  const byCategory: Record<string, { total: number; conflicts: number }> = {};
  for (const s of CONFLICT_SAMPLES) {
    const k = s.category;
    const g = byCategory[k] || (byCategory[k] = { total: 0, conflicts: 0 });
    g.total++;
    if (s.expectedConflict) g.conflicts++;
  }
  return { total: CONFLICT_SAMPLES.length, conflicts: CONFLICT_SAMPLES.filter(s => s.expectedConflict).length, byCategory, holdout: SEMANTIC_HOLDOUT.length };
}

export type { ConflictSample };
