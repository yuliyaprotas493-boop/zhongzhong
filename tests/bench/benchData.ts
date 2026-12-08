// MEMORY-3.0-02 记忆质量评估数据集：10 类合成场景，全部可重复构造，不含真实私人剧情。
// 每个场景标注：预期召回事件（expectedIds）、不应召回事件（rejectedIds）、
// 预期事实投影当前态（expectedCurrent）、预期待确认冲突（expectedConflicts）。
// 复用 MEMORY-07 E2E 的构造口径（seedRegistry/setTurn/fillTurns），数据源为本项目的纯合成数据。

import { execTool } from '../../src/wanshi/core/tools';
import { appendEvent, voidEvent, correctEvent, closeEvent } from '../../src/wanshi/core/eventLog';
import { newGameState, type GameState } from '../../src/wanshi/types';

export interface BenchCase {
  id: string;
  category: string;
  description: string;
  state: GameState;
  /** 检索查询（searchEvents 口径） */
  query: { entities?: string[]; keyword?: string; kinds?: string[] };
  /** 当前剧情对话锚点（buildEventContext 通过 extractDialogueTerms 识别） */
  dialogue?: string;
  /** 预期被召回的事件 ID（由构造时 appendEvent 返回，确定性） */
  expectedIds: string[];
  /** 注入召回路径不应命中的事件 ID（作废事件等，近期兜底不豁免） */
  rejectedIds: string[];
  /** 检索路径不应命中的事件 ID（与查询实体无关的干扰项；注入路径的近期兜底不在此列） */
  rejectedSearch?: string[];
  /** 预期事实投影当前态：主题 → 当前事件 ID */
  expectedCurrent?: Array<{ subject: string; eventId: string }>;
  /** 预期待确认冲突数 */
  expectedConflicts?: number;
  /** K 值（Recall@K / Precision@K） */
  k: number;
}

function base(): GameState {
  const st = newGameState();
  execTool(st, 'tj_upsert_ladder', { category: '人物', name: '凡品', rank: 1, color: '#a9a59b' });
  execTool(st, 'tj_upsert_ladder', { category: '物品', name: '凡品', rank: 1, color: '#a9a59b' });
  return st;
}
function turn(st: GameState, n: number) { st.messages = Array.from({ length: n }, (_, i) => ({ role: 'assistant' as const, content: '幕' + i })); }
function say(st: GameState, text: string) { st.messages.push({ role: 'user', content: JSON.stringify({ 玩家输入: text }) }); }
function person(st: GameState, name: string) { execTool(st, 'tj_upsert_entry', { name, kind: '人物', grade: '凡品', desc: '合成剧情人物' }); }
function item(st: GameState, name: string) { execTool(st, 'tj_upsert_entry', { name, kind: '法宝', grade: '凡品', desc: '合成剧情物品' }); }
function noise(st: GameState, from: number, to: number, tag = '日常流水') {
  for (let t = from; t <= to; t++) appendEvent(st, { kind: 'world', summary: tag + '第' + t + '幕', turn: t, source: 'auto', importance: 1 });
}
function ev(st: GameState, raw: Parameters<typeof appendEvent>[1]) { return appendEvent(st, raw).event!; }

/** 1. 长期承诺：40 幕前的小承诺，靠对话提及召回 */
function longTermPromise(): BenchCase {
  const st = base(); person(st, '赵继安'); turn(st, 5);
  const promise = ev(st, { kind: 'promise', summary: '答应赵继安取回筑基丹', entities: ['赵继安'], turn: 5, source: 'ai', importance: 2 });
  noise(st, 6, 45); say(st, '赵继安上门了，他还等着我取回筑基丹吗？');
  return { id: 'S01', category: '长期承诺', description: '40 幕后经对话提及召回 imp2 旧承诺', state: st, query: { entities: ['赵继安'] }, dialogue: '取回筑基丹', expectedIds: [promise.id], rejectedIds: [], expectedCurrent: [{ subject: '赵继安', eventId: promise.id }], k: 5 };
}

/** 2. 人物关系：救助→背叛→和解，历史应完整 */
function relationshipArc(): BenchCase {
  const st = base(); person(st, '韩铸'); turn(st, 50);
  const relief = ev(st, { kind: 'relief', summary: '救下韩铸性命', entities: ['韩铸'], turn: 8, source: 'ai', importance: 3 });
  const betrayal = ev(st, { kind: 'betrayal', summary: '韩铸出卖行踪', entities: ['韩铸'], turn: 22, source: 'ai', importance: 3 });
  const reconcile = ev(st, { kind: 'relationship', summary: '韩铸和解归队', entities: ['韩铸'], turn: 45, source: 'ai', importance: 2 });
  say(st, '韩铸来了，我们之间的旧账该怎么算？');
  return { id: 'S02', category: '人物关系', description: '救助/背叛/和解三段历史完整保留', state: st, query: { entities: ['韩铸'] }, dialogue: '韩铸', expectedIds: [relief.id, betrayal.id, reconcile.id], rejectedIds: [], expectedCurrent: [{ subject: '韩铸', eventId: reconcile.id }], k: 8 };
}

/** 3. 物品归属：多次转移后当前持有人 */
function itemTransfers(): BenchCase {
  const st = base(); person(st, '赵继安'); person(st, '韩铸'); item(st, '灵剑'); turn(st, 5);
  const get = ev(st, { kind: 'item_transfer', summary: '获得灵剑', entities: ['灵剑'], turn: 5, source: 'ai', importance: 3 });
  const give = ev(st, { kind: 'item_transfer', summary: '灵剑托付赵继安', entities: ['灵剑'], turn: 20, source: 'ai', importance: 2 });
  const pass = ev(st, { kind: 'item_transfer', summary: '赵继安转交灵剑给韩铸', entities: ['灵剑'], turn: 28, source: 'ai', importance: 2 });
  const back = ev(st, { kind: 'item_transfer', summary: '韩铸归还灵剑给玩家', entities: ['灵剑'], turn: 40, source: 'ai', importance: 2 });
  st.dash.items = [{ name: '灵剑', qty: 1, desc: '合成灵剑' }];
  say(st, '灵剑现在在谁手里？');
  return { id: 'S03', category: '物品归属', description: '4 次转移链，投影当前持有人=归还事件，历史 3 条保留', state: st, query: { entities: ['灵剑'] }, dialogue: '灵剑', expectedIds: [get.id, give.id, pass.id, back.id], rejectedIds: [], expectedCurrent: [{ subject: '灵剑', eventId: back.id }], k: 6 };
}

/** 4. 任务生命周期：接受→推进→完成，另有失败任务 */
function questLifecycle(): BenchCase {
  const st = base(); turn(st, 2);
  const accept = ev(st, { kind: 'quest', summary: '任务「护送委托」接下', entities: ['护送委托'], turn: 2, source: 'ai', importance: 2 });
  const progress = ev(st, { kind: 'quest', summary: '任务「护送委托」推进至渡口', entities: ['护送委托'], turn: 16, source: 'ai', importance: 2 });
  const done = ev(st, { kind: 'quest', summary: '任务「护送委托」完成', entities: ['护送委托'], turn: 30, source: 'ai', importance: 2 });
  const failed = ev(st, { kind: 'quest', summary: '任务「采药委托」失败', entities: ['采药委托'], turn: 24, source: 'ai', importance: 2 });
  say(st, '护送委托后来怎么样了？');
  return { id: 'S04', category: '任务生命周期', description: '接受/推进/完成/失败四阶段各自投影', state: st, query: { kinds: ['quest'] }, dialogue: '护送委托', expectedIds: [accept.id, progress.id, done.id, failed.id], rejectedIds: [], expectedCurrent: [{ subject: '护送委托', eventId: done.id }, { subject: '采药委托', eventId: failed.id }], k: 8 };
}

/** 5. 伏笔管理：建立→触发→收束，收束后不重复出现 */
function foreshadowLifecycle(): BenchCase {
  const st = base(); item(st, '残符'); turn(st, 40);
  const seed = ev(st, { kind: 'foreshadow', summary: '残符来历不明', entities: ['残符'], turn: 8, source: 'ai', importance: 3 });
  noise(st, 9, 38);
  ev(st, { kind: 'world', summary: '残符异光闪现', entities: ['残符'], turn: 39, source: 'ai' });
  closeEvent(st, seed.id, '合成数据：来历查明');
  say(st, '残符的秘密揭开了吗？');
  // closed = 历史保留（召回仍可见）≠ void；评估点为「不作为未解决伏笔投影」——用 expectedCurrent 空数组表达
  return { id: 'S05', category: '伏笔管理', description: '伏笔揭晓后关闭：历史仍可召回，但不再是未解决伏笔', state: st, query: { entities: ['残符'] }, dialogue: '残符', expectedIds: [seed.id], rejectedIds: [], expectedCurrent: [], expectedConflicts: 0, k: 5 };
}

/** 6. 错误记忆：void 与 correct 后的召回边界 */
function erroneousMemory(): BenchCase {
  const st = base(); person(st, '赵继安'); turn(st, 20);
  const wrong = ev(st, { kind: 'relief', summary: '赵继安救人（误记）', entities: ['赵继安'], turn: 4, source: 'ai', importance: 2 });
  voidEvent(st, wrong.id, '合成数据：记录有误');
  const right = ev(st, { kind: 'relief', summary: '韩铸救下赵继安（更正）', entities: ['赵继安', '韩铸'], turn: 6, source: 'ai', importance: 2 });
  correctEvent(st, wrong.id, { kind: 'relief', summary: '韩铸救下赵继安（正式修订）', reason: '合成数据更正' });
  say(st, '当初是谁救了赵继安？');
  return { id: 'S06', category: '错误记忆', description: 'void 事件不参与普通召回，修订后新事实可见', state: st, query: { entities: ['赵继安'] }, dialogue: '赵继安', expectedIds: [right.id], rejectedIds: [wrong.id], k: 8 };
}

/** 7. 历史冲突：旧事实 vs 新叙述，保留待确认 */
function historyConflict(): BenchCase {
  const st = base(); person(st, '赵继安'); turn(st, 18);
  const old = ev(st, { kind: 'relationship', summary: '赵继安与玩家结为挚友', entities: ['赵继安'], turn: 3, source: 'ai', importance: 3 });
  ev(st, { kind: 'relationship', summary: '赵继安其实与玩家素不相识', entities: ['赵继安'], turn: 17, source: 'ai', importance: 1 });
  say(st, '赵继安到底算朋友还是敌人？');
  return { id: 'S07', category: '历史冲突', description: '新叙述与高权威旧事实冲突时保留待确认状态', state: st, query: { entities: ['赵继安'] }, dialogue: '赵继安', expectedIds: [old.id], rejectedIds: [], expectedConflicts: 1, k: 6 };
}

/** 8. 多 NPC：同一事件涉多人，不应串线到无关人物 */
function multipleNpc(): BenchCase {
  const st = base(); person(st, '赵继安'); person(st, '韩铸'); person(st, '无关甲'); turn(st, 30);
  const shared = ev(st, { kind: 'promise', summary: '三人约定共闯秘境', entities: ['赵继安', '韩铸'], turn: 5, source: 'ai', importance: 2 });
  const unrelated = ev(st, { kind: 'world', summary: '无关甲独自远行', entities: ['无关甲'], turn: 18, source: 'ai', importance: 2 });
  noise(st, 19, 29); // 挤出近期档：无关事件不应再作为「近期连续性」兜底进入
  say(st, '赵继安和韩铸约好的秘境还作数吗？');
  return { id: 'S08', category: '多 NPC', description: '共同事件正确关联两人，检索不串线到无关人物', state: st, query: { entity_mode: 'all', entities: ['赵继安', '韩铸'] } as BenchCase['query'], dialogue: '赵继安和韩铸', expectedIds: [shared.id], rejectedIds: [], rejectedSearch: [unrelated.id], k: 6 };
}

/** 9. 长期历史：超出近期窗口的 imp3 里程碑 */
function longHistory(): BenchCase {
  const st = base(); turn(st, 90);
  const ancient = ev(st, { kind: 'world', summary: '宗门大比夺魁', turn: 2, source: 'ai', importance: 3 });
  noise(st, 3, 89);
  say(st, '当年宗门大比我赢了吗？');
  return { id: 'S09', category: '长期历史', description: '90 幕前的 imp3 里程碑仍能召回', state: st, query: { keyword: '宗门大比' }, dialogue: '宗门大比', expectedIds: [ancient.id], rejectedIds: [], k: 5 };
}

/** 10. 无关干扰：大量近期流水不挤占当前场景预算 */
function noiseInterference(): BenchCase {
  const st = base(); person(st, '赵继安'); turn(st, 60);
  const relevant = ev(st, { kind: 'promise', summary: '与赵继安的约定', entities: ['赵继安'], turn: 4, source: 'ai', importance: 2 });
  noise(st, 5, 59, '海量无关琐事');
  say(st, '我和赵继安的约定还算数吗？');
  return { id: 'S10', category: '无关干扰', description: '55 条近期无关流水不得挤掉对话锚定的相关承诺', state: st, query: { entities: ['赵继安'] }, dialogue: '赵继安的约定', expectedIds: [relevant.id], rejectedIds: [], k: 6 };
}

export const BENCH_CASES: BenchCase[] = [
  longTermPromise(), relationshipArc(), itemTransfers(), questLifecycle(), foreshadowLifecycle(),
  erroneousMemory(), historyConflict(), multipleNpc(), longHistory(), noiseInterference(),
];
