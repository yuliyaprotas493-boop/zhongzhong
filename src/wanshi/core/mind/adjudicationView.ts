// MIND 裁决子页纯视图模型隔离预演（REPORT-074，纯函数零模型
// 调用、不改入参）。合流时 UI 只剩渲染：本模块把裁决队列翻成
// 子页行与计数条数字，单条动作入口内部调 decideAdjudication。
// 容器定案出处：REPORT-013 adjudicationUi.js——唯一容器=设置
// 抽屉「待裁决」子页，叙事页非模态计数条入口，无批量批准，
// 过期无动作，零待裁决零占位；触控目标 44px（FIS 主要操作
// 点击目标口径）。本轮不硬改 App/SettingsPage 大文件。
// 合流接线锚点（隔离副本实核行号）：
// - 设置子页：ui/SettingsPage.vue Page 类型:49 加 'adjudication'、
//   startPage props:36 加同名直达、roots 根列表:175 附近加行
//   （行值=badgeCount，visible=false 时整行不渲染零占位）、
//   stack 导航:50/title:555/push:581 沿用现机制；子页只读
//   buildAdjudicationView(state, turn).rows 渲染，按钮点击调
//   applyAdjudicationViewAction 后以返回 state 走宿主保存路径。
// - 叙事计数条：App.vue SettingsPage import:38 旁 import 本
//   模块，计数条只读 visible/badgeCount（visible=false 不渲染、
//   非模态不挡正文），点击以 startPage='adjudication' 开抽屉
//   子页；expiredPending>0 时宿主先调 sweepAdjudication 落痕
//   再重算视图（本视图不写状态、不自动 sweep）。
// - decide 调用点只此一处：applyAdjudicationViewAction 内部
//   decideAdjudication（adjudicateWire），UI 不直调 decide、
//   不自拼队列状态。
// 与实验室/既有口径差异（登记，不静默）：
// 1. badgeCount 只数可裁决 pending（未过期），已过期未 sweep
//    的 pending 不占计数条、只进 expiredPending 供宿主触发
//    sweep——否则计数条指向无动作空子页；其 line 不进视图，
//    防过期内容继续展示（过期无动作的展示面）。
// 2. 任一条目坏形状（缺字段/grade 非 B·C/status 未知）整视图
//    fail-closed 空视图：migrate 已逐条隔离坏条目，视图再见
//    坏形状即绕过迁移，宁可零占位也不展示不可信行。
// 3. remainingTurns=expiresTurn-turn，到期轮为 0 且仍可裁决
//    （与 decide/sweep 的 turn>expiresTurn 才过期口径一致）。
// 回放幂等：同一单条动作重放沿用 decide 的 already-* 语义
// 0 增量；批量/未知动作显式拒绝且状态同引用不变。
import {
  decideAdjudication,
  type AdjudicateResult,
} from './adjudicateWire';
import type {
  MindAdjudicationItem,
  MindBundleData,
  SceneSnapshot,
} from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

/** 主要操作触控目标下限（px），子页按钮照此渲染。 */
export const ADJUDICATION_MIN_TOUCH_PX = 44;

export type AdjudicationViewActionKind = 'approve' | 'reject';

export interface AdjudicationViewRow {
  id: string;
  grade: 'B' | 'C';
  line: string;
  why: string;
  enqueuedTurn: number;
  expiresTurn: number;
  remainingTurns: number;
  actions: readonly AdjudicationViewActionKind[];
  minTouchPx: number;
}

export interface AdjudicationView {
  /** 有可裁决条目才 true；false 时子页行与计数条都不渲染。 */
  visible: boolean;
  /** 叙事页计数条数字：可裁决 pending 数（差异 1）。 */
  badgeCount: number;
  rows: AdjudicationViewRow[];
  /** 已过期未 sweep 的 pending 数，供宿主触发 sweep；不展示内容。 */
  expiredPending: number;
}

const emptyView = (): AdjudicationView => ({
  visible: false, badgeCount: 0, rows: [], expiredPending: 0,
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** turn 口径（REPORT-101）：非负整数，坏 turn 整视图 fail-closed。 */
const isTurn = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;

const STATUSES = ['pending', 'approved', 'rejected', 'expired'];

/** 条目形状校验：与 types.ts MindAdjudicationItem 对齐，任一
 * 字段坏即整视图 fail-closed（差异 2）。 */
const isValidItem = (v: unknown): boolean =>
  isRecord(v) &&
  typeof v.id === 'string' && v.id.length > 0 &&
  (v.grade === 'B' || v.grade === 'C') &&
  typeof v.line === 'string' &&
  typeof v.why === 'string' &&
  isTurn(v.enqueuedTurn) &&
  isTurn(v.expiresTurn) &&
  (v.expiresTurn as number) >= (v.enqueuedTurn as number) &&
  typeof v.status === 'string' && STATUSES.includes(v.status);

/** 裁决子页视图：只含 pending 且未过期条目，确定性排序
 * expiresTurn 升序→enqueuedTurn→id。坏形状空视图不抛错。 */
export function buildAdjudicationView(
  state: S, turn: number,
): AdjudicationView {
  if (!isRecord(state) || !isTurn(turn)) return emptyView();
  const mind = (state as Record<string, unknown>).mind;
  if (mind === undefined) return emptyView();
  if (!isRecord(mind)) return emptyView();
  const adjudication = mind.adjudication;
  if (adjudication === undefined) return emptyView();
  if (!isRecord(adjudication) || !Array.isArray(adjudication.items))
    return emptyView();
  if (!adjudication.items.every(isValidItem)) return emptyView();
  // 重复 id 是坏形状（migrate 逐条隔离）：同 id 两条会让单条
  // 动作重放第二次仍改状态，破坏幂等，整视图 fail-closed。
  const ids = (adjudication.items as MindAdjudicationItem[])
    .map((i) => i.id);
  if (new Set(ids).size !== ids.length) return emptyView();

  const rows: AdjudicationViewRow[] = [];
  let expiredPending = 0;
  for (const item of adjudication.items as MindAdjudicationItem[]) {
    if (item.status !== 'pending') continue; // 终态不进视图
    // 未来入队行（分支回滚到入队前轮次）不提前展示、不计数。
    if (item.enqueuedTurn > turn) continue;
    if (turn > item.expiresTurn) {
      expiredPending += 1; // 过期无动作：只计数，line 不进视图
      continue;
    }
    rows.push({
      id: item.id,
      grade: item.grade,
      line: item.line,
      why: item.why,
      enqueuedTurn: item.enqueuedTurn,
      expiresTurn: item.expiresTurn,
      remainingTurns: item.expiresTurn - turn,
      actions: ['approve', 'reject'],
      minTouchPx: ADJUDICATION_MIN_TOUCH_PX,
    });
  }
  rows.sort((a, b) =>
    a.expiresTurn - b.expiresTurn ||
    a.enqueuedTurn - b.enqueuedTurn ||
    (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return {
    visible: rows.length > 0,
    badgeCount: rows.length,
    rows,
    expiredPending,
  };
}

export interface AdjudicationViewActionInput {
  id: string;
  action: AdjudicationViewActionKind;
  turn: number;
  present?: readonly string[];
  knownAgents?: readonly string[];
  protagonist?: string;
}

/** 单条裁决入口：只认 approve/reject，批量等其他动作显式
 * 拒绝（unsupported-action）且状态同引用不变；未知 id/已
 * 终态/已过期沿用 decideAdjudication 语义（过期触发 sweep
 * 留痕），重放幂等 already-* 0 增量。 */
export function applyAdjudicationViewAction<T extends S>(
  state: T, input: AdjudicationViewActionInput,
): AdjudicateResult<T> {
  const refused = (reason: string): AdjudicateResult<T> => ({
    state, ok: false, reason,
    addedFacts: 0, addedBeliefs: 0, ids: [], refusedIds: [],
  });
  if (!isRecord(input) ||
      typeof input.id !== 'string' || input.id.length === 0 ||
      !isTurn(input.turn))
    return refused('invalid-action-input');
  if (input.action !== 'approve' && input.action !== 'reject')
    return refused('unsupported-action');
  return decideAdjudication(state, input.id, input.action, input.turn, {
    present: input.present,
    knownAgents: input.knownAgents,
    protagonist: input.protagonist,
  });
}
