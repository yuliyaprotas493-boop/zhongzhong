// MEMORY-3.0-04 语义冲突可行性样本集（36 组，全部合成数据）
// 六类：明确冲突 / 隐含冲突 / 时间表面冲突 / 合法状态转移 / 不同实体 / 语义相近不冲突
// 每个样本标注 expectedConflict=true/false；不得把所有状态变化都判成冲突。
// 用法：tests/semanticConflictBench.test.ts 对每组生成最小 GameState 并跑现有机制 + 本地原型对比。

import type { EventKind } from '../../src/wanshi/types';

export type ConflictCategory = 'explicit' | 'implicit' | 'temporal' | 'transition' | 'different_entity' | 'similar';

export interface ConflictSample {
  id: string;
  category: ConflictCategory;
  /** 人读说明 */
  note: string;
  subject: string;
  /** 参考实体（用于事件 entities；不同实体类样本用不同值） */
  entityA: string;
  entityB: string;
  a: { summary: string; turn: number; kind?: EventKind; importance?: 1 | 2 | 3 };
  b: { summary: string; turn: number; kind?: EventKind; importance?: 1 | 2 | 3 };
  /** 是否属于真实语义冲突（应为 true 仅 explicit / implicit 类） */
  expectedConflict: boolean;
}

const e = (
  id: string, category: ConflictCategory, note: string, subject: string,
  entityA: string, a: ConflictSample['a'], b: ConflictSample['b'], entityB = entityA,
): ConflictSample => ({ id, category, note, subject, entityA, entityB, a, b, expectedConflict: category === 'explicit' || category === 'implicit' });

export const CONFLICT_SAMPLES: ConflictSample[] = [
  /* —— 1. 明确冲突（同幕、相反状态）6 —— */
  e('C01', 'explicit', '同一幕：剑完整 vs 剑碎裂', '灵剑', '灵剑', { summary: '灵剑完好无损', turn: 10, kind: 'world' }, { summary: '灵剑碎成两半', turn: 10, kind: 'world' }),
  e('C02', 'explicit', '同一幕：死亡 vs 存活', '张三', '张三', { summary: '张三已经身亡', turn: 10, kind: 'death' }, { summary: '张三还活着', turn: 10, kind: 'world' }),
  e('C03', 'explicit', '同一幕：持有 vs 已归还', '灵石', '灵石', { summary: '灵石仍在我手中', turn: 10, kind: 'item_transfer' }, { summary: '灵石已经归还', turn: 10, kind: 'item_transfer' }),
  e('C04', 'explicit', '同一幕：任务进行 vs 完成', '护送委托', '护送委托', { summary: '任务「护送委托」仍在进行', turn: 10, kind: 'quest' }, { summary: '任务「护送委托」已完成', turn: 10, kind: 'quest' }),
  e('C05', 'explicit', '同一幕：敌对 vs 挚友', '赵继安', '赵继安', { summary: '赵继安与我势同水火', turn: 10, kind: 'relationship' }, { summary: '赵继安是我的至交好友', turn: 10, kind: 'relationship' }),
  e('C06', 'explicit', '同一幕：在城中 vs 已离城', '玩家', '玩家', { summary: '我仍在青云城内', turn: 10, kind: 'world' }, { summary: '我已离开青云城', turn: 10, kind: 'world' }),

  /* —— 2. 隐含冲突（语义近义/反义、无相同关键词）6 —— */
  e('I01', 'implicit', '完好无损 vs 断成两截（近义反义）', '灵剑', '灵剑', { summary: '灵剑完好无损，锋芒依旧', turn: 5, kind: 'world' }, { summary: '灵剑断成两截，再无法出鞘', turn: 6, kind: 'world' }),
  e('I02', 'implicit', '尚在人世 vs 已经仙逝', '张三', '张三', { summary: '张三尚在人世', turn: 5, kind: 'world' }, { summary: '张三已经仙逝', turn: 6, kind: 'world' }),
  e('I03', 'implicit', '囊中尚存 vs 已然脱手', '灵石', '灵石', { summary: '灵石还在囊中', turn: 5, kind: 'world' }, { summary: '灵石已然脱手', turn: 6, kind: 'world' }),
  e('I04', 'implicit', '约定如初 vs 诺言作废', '约定', '约定', { summary: '与赵继安的约定依然如初', turn: 5, kind: 'promise' }, { summary: '与赵继安的诺言早已作废', turn: 6, kind: 'promise' }),
  e('I05', 'implicit', '珍藏洞府 vs 不知所踪', '宝物', '宝物', { summary: '宝物珍藏于洞府', turn: 5, kind: 'world' }, { summary: '宝物不知所踪', turn: 6, kind: 'world' }),
  e('I06', 'implicit', '依旧清醒 vs 已然昏厥', '玩家', '玩家', { summary: '我依旧清醒', turn: 5, kind: 'world' }, { summary: '我已然昏厥过去', turn: 6, kind: 'world' }),

  /* —— 3. 时间顺序造成的表面冲突（合法，无转移词也应识别为时序）6 —— */
  e('T01', 'temporal', '早期获得 → 远期归还', '灵剑', '灵剑', { summary: '获得灵剑', turn: 1, kind: 'item_transfer', importance: 3 }, { summary: '将灵剑归还给失主', turn: 25, kind: 'item_transfer' }),
  e('T02', 'temporal', '早期碎裂 → 远期修复', '灵剑', '灵剑', { summary: '灵剑碎裂', turn: 1, kind: 'world', importance: 3 }, { summary: '用法术修复了灵剑', turn: 25, kind: 'world' }),
  e('T03', 'temporal', '死亡 → 复活归来（现有机制已处理）', '张三', '张三', { summary: '张三死亡', turn: 1, kind: 'death', importance: 3 }, { summary: '张三复活归来', turn: 25, kind: 'world' }),
  e('T04', 'temporal', '任务完成 → 重新接下', '护送委托', '护送委托', { summary: '任务「护送委托」完成', turn: 1, kind: 'quest' }, { summary: '重新接下任务「护送委托」', turn: 25, kind: 'quest' }),
  e('T05', 'temporal', '持有 → 丢失', '灵石', '灵石', { summary: '获得灵石', turn: 1, kind: 'item_transfer' }, { summary: '灵石丢失', turn: 25, kind: 'item_transfer' }),
  e('T06', 'temporal', '关系破裂 → 和解', '赵继安', '赵继安', { summary: '赵继安与我关系破裂', turn: 1, kind: 'relationship' }, { summary: '赵继安与我冰释前嫌', turn: 25, kind: 'relationship' }),

  /* —— 4. 合法状态转移（近期但明确转移词）6 —— */
  e('L01', 'transition', '曾经持有 → 现已归还', '灵石', '灵石', { summary: '曾经持有灵石', turn: 8, kind: 'world' }, { summary: '现已将灵石归还', turn: 9, kind: 'item_transfer' }),
  e('L02', 'transition', '剑曾受损 → 现已完好', '灵剑', '灵剑', { summary: '灵剑曾受损', turn: 8, kind: 'world' }, { summary: '灵剑现已完好如初', turn: 9, kind: 'world' }),
  e('L03', 'transition', '昏迷 → 苏醒', '玩家', '玩家', { summary: '我昏厥过去', turn: 8, kind: 'world' }, { summary: '我苏醒过来', turn: 9, kind: 'world' }),
  e('L04', 'transition', '敌对 → 结盟', '赵继安', '赵继安', { summary: '赵继安与我敌对', turn: 8, kind: 'relationship' }, { summary: '赵继安与我结为同盟', turn: 9, kind: 'relationship' }),
  e('L05', 'transition', '任务未完成 → 已完成', '护送委托', '护送委托', { summary: '任务「护送委托」尚未完成', turn: 8, kind: 'quest' }, { summary: '任务「护送委托」现已完成', turn: 9, kind: 'quest' }),
  e('L06', 'transition', '凡人 → 筑基（境界演进）', '玩家', '玩家', { summary: '我仍是凡人', turn: 8, kind: 'world' }, { summary: '我已筑基成功', turn: 9, kind: 'world' }),

  /* —— 5. 不同实体的相似描述（不该冲突）6 —— */
  e('D01', 'different_entity', '两把不同的剑', '灵剑', '灵剑·甲', { summary: '灵剑断成两截', turn: 10, kind: 'world' }, { summary: '灵剑完好无损', turn: 10, kind: 'world' }, '灵剑·乙'),
  e('D02', 'different_entity', '同名不同人（当前架构无法区分，标注为不该冲突）', '林月', '林月', { summary: '林月已经身亡', turn: 10, kind: 'death' }, { summary: '林月正在与我交谈', turn: 10, kind: 'world' }),
  e('D03', 'different_entity', '两村的桥', '桥', '甲村桥', { summary: '甲村的桥断了', turn: 10, kind: 'world' }, { summary: '乙村的桥完好', turn: 10, kind: 'world' }, '乙村桥'),
  e('D04', 'different_entity', '弟子与师父的任务', '任务', '弟子任务', { summary: '弟子的任务已完成', turn: 10, kind: 'quest' }, { summary: '师父的任务仍在进行', turn: 10, kind: 'quest' }, '师父任务'),
  e('D05', 'different_entity', '灵剑 vs 灵石', '物品', '灵剑', { summary: '灵剑丢失', turn: 10, kind: 'item_transfer' }, { summary: '灵石仍在', turn: 10, kind: 'world' }, '灵石'),
  e('D06', 'different_entity', '玩家 vs NPC 各自归还', '灵石', '玩家', { summary: '玩家已归还灵石', turn: 10, kind: 'item_transfer' }, { summary: '赵继安仍持有灵石', turn: 10, kind: 'world' }, '赵继安'),

  /* —— 6. 语义相近但事实不冲突 6 —— */
  e('S01', 'similar', '锋利 vs 锋锐（同义）', '灵剑', '灵剑', { summary: '灵剑十分锋利', turn: 10, kind: 'world' }, { summary: '灵剑锋锐无匹', turn: 10, kind: 'world' }),
  e('S02', 'similar', '心情沉重 vs 低落（近义）', '玩家', '玩家', { summary: '我心情沉重', turn: 10, kind: 'world' }, { summary: '我心绪低落', turn: 10, kind: 'world' }),
  e('S03', 'similar', '接近目标 vs 抵达目标（程度差异）', '玩家', '玩家', { summary: '我接近山门', turn: 10, kind: 'world' }, { summary: '我抵达山门', turn: 10, kind: 'world' }),
  e('S04', 'similar', '剑碎裂 → 无法使用（因果非矛盾）', '灵剑', '灵剑', { summary: '灵剑碎裂', turn: 10, kind: 'world' }, { summary: '灵剑无法使用', turn: 10, kind: 'world' }),
  e('S05', 'similar', '人已死 vs 遗体仍在（非矛盾）', '张三', '张三', { summary: '张三已死', turn: 10, kind: 'death' }, { summary: '张三的遗体仍在原地', turn: 10, kind: 'world' }),
  e('S06', 'similar', '持有 vs 保管（语义重叠）', '灵石', '灵石', { summary: '我持有灵石', turn: 10, kind: 'world' }, { summary: '我代为保管灵石', turn: 10, kind: 'world' }),
];

export const CATEGORY_LABELS: Record<ConflictCategory, string> = {
  explicit: '明确冲突', implicit: '隐含冲突', temporal: '时间表面冲突',
  transition: '合法状态转移', different_entity: '不同实体', similar: '语义相近不冲突',
};
