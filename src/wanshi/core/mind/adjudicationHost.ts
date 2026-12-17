// MIND 裁决宿主编排隔离预演（REPORT-075，纯函数零模型调用、
// 不改入参）：把 adjudicationView（074 视图）+ adjudicateWire
// 的 sweep/decide + hostWire（073）默认关口径串成宿主可直接
// 调用的编排层，定死 074 登记的缺口——expiredPending>0 时的
// sweep 触发点、三处调用形态、动作后状态与视图如何一起返回、
// 开关关时零变化。合流时宿主只剩在锚点调用 + changed 时走
// 既有保存路径，本批不改 App/SettingsPage/engine 大文件。
//
// 三处调用形态（本层定案，登记待合流复核）：
// 1. 计数条 readAdjudicationBadge：只读最小面。渲染路径绝不
//    写状态、不 sweep——同引用返回、changed 恒 false、不带
//    rows/line；badgeCount 只数可裁决 pending（074 差异 1），
//    expiredPending 只作信号报数，清理归下面两处触发点。
// 2. 子页打开 openAdjudicationPage / 轮末结算
//    settleAdjudicationTurnEnd：先 sweep 过期（拒绝留痕、永不
//    自动批准）再重算视图，返回视图 expiredPending 恒 0；
//    两入口同语义不同 trigger，防宿主把计数条误用成写路径。
//    轮末顺序：先 settleMindHostTurn（073 入账/入队）再本入口
//    同 turn sweep，一并持久化；新入队条目 TTL 在未来，顺序
//    不影响过期判定。changed=true 时宿主必须持久化新状态，
//    否则过期留痕下轮重演（重演本身幂等、无副作用放大）。
// 3. 单条动作 applyAdjudicationHostAction：不预 sweep（保
//    decide 的 expired-before-decision 语义，目标已过期时
//    decide 自带全场 sweep）；动作真变更状态（ok 或过期
//    sweep）后补 sweep 其余过期条目，再返回新状态 + 重算
//    视图 + badge + sweptIds，视图 expiredPending 恒 0。
//    批量/未知动作、坏入参、未知 id、already-* 重放：显式
//    拒绝/幂等且同引用，不顺带 sweep（同引用优先于清理，
//    过期条目留给子页打开/轮末触发点），视图照常重算、
//    过期只计数不泄漏 line。
//
// 默认关口径与 hostWire 同源：复用 resolveMindHostWireEnabled，
// 显式 enabled===true 才开，缺省/坏值一律关；关时四入口同
// 引用返回、零新增键、视图零占位、sweep/decide 不执行，与
// 未接线基线逐字一致（tests/mindAdjudicationHost075.test.ts
// 钉住）。开关持久化与设置 UI 归合流裁决（073 同口径）。
// 坏形状 fail-closed：state/turn/条目形状坏一律空视图/零
// badge、同引用、不抛错、不 sweep（sweep 前先验形状，防坏
// items 形状打进 adjudicateWire）；旧档无 mind 零迁移不新增
// 键。过期 line 不进任何返回面（视图/计数/原因/sweptIds
// 只带 id），state 本体留痕除外。
//
// 回放幂等声明（项目铁律）：open/turnEnd 重放同引用零增量
// （sweep 无过期即同引用）；动作重放 already-* 零增量；
// badge 只读无写入。宿主重试/回放重跑本层不重复入账、
// 不复活终态。
//
// 合流锚点清单（隔离副本实核行号，2026-12-12；合流时复核）：
// - 计数条：App.vue SettingsPage import:38 旁 import 本模块，
//   计数条只读 readAdjudicationBadge(state, turn, opts) 的
//   visible/badgeCount（visible=false 不渲染、非模态不挡
//   正文）；点击以 startPage='adjudication' 开抽屉子页
//   （settingsPage ref:1039 类型须加 'adjudication'，
//   SettingsPage 挂载点:3010 传 start-page）。
// - 子页：ui/SettingsPage.vue Page 类型:49 加 'adjudication'、
//   startPage props:36 加同名直达、roots 根列表:174 附近加行
//   （行值=badgeCount，visible=false 整行不渲染零占位）、
//   stack:50/title:555/push:581 沿用现机制；子页打开时调
//   openAdjudicationPage，changed 时以返回 state 走宿主保存
//   路径，rows 渲染、按钮调 applyAdjudicationHostAction 后
//   同样以返回 state 保存并以返回 view/badge 刷新，不自拼
//   队列状态、不直调 decide/sweep。
// - 轮末结算：core/engine.ts turn 取值 st.messages.length
//   (:1823)，新路 submitSettledTurn(:1836) 提交批次、旧路
//   settleTurn(:1859) 原地写；本入口纯函数返回新状态，
//   新路对 working 调用后把 mind 并入提交批次，旧路合并回
//   st；创角轮/isMeta 轮不结算与 logicalId 守卫照旧（073
//   锚点 2 同口径），turn 与引擎一致才有过期判定意义。
import { sweepAdjudication } from './adjudicateWire';
import {
  applyAdjudicationViewAction,
  buildAdjudicationView,
  type AdjudicationView,
  type AdjudicationViewActionInput,
} from './adjudicationView';
import {
  resolveMindHostWireEnabled,
  type MindHostWireOptions,
} from './hostWire';
import type { MindBundleData, SceneSnapshot } from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

const emptyView = (): AdjudicationView => ({
  visible: false, badgeCount: 0, rows: [], expiredPending: 0,
});

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** turn 口径与 adjudicationView 同源（REPORT-101）：非负整数。 */
const isTurn = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0;

const STATUSES = ['pending', 'approved', 'rejected', 'expired'];

/** sweep 前形状门：与 adjudicationView 的条目校验同口径
 * （074 差异 2 整视图 fail-closed）。无 mind/无 adjudication
 * 是合法空队列；其余坏形状整入口 fail-closed 不 sweep。 */
function shapeOk(state: unknown): boolean {
  if (!isRecord(state)) return false;
  const mind = state.mind;
  if (mind === undefined) return true;
  if (!isRecord(mind)) return false;
  const adjudication = mind.adjudication;
  if (adjudication === undefined) return true;
  if (!isRecord(adjudication) || !Array.isArray(adjudication.items))
    return false;
  if (!adjudication.items.every((v) =>
    isRecord(v) &&
    typeof v.id === 'string' && v.id.length > 0 &&
    (v.grade === 'B' || v.grade === 'C') &&
    typeof v.line === 'string' &&
    typeof v.why === 'string' &&
    isTurn(v.enqueuedTurn) &&
    isTurn(v.expiresTurn) &&
    (v.expiresTurn as number) >= (v.enqueuedTurn as number) &&
    typeof v.status === 'string' && STATUSES.includes(v.status)))
    return false;
  // 重复 id 坏形状整入口 fail-closed（与视图同口径，保重放幂等）。
  const ids = adjudication.items.map(
    (v) => (v as Record<string, unknown>).id);
  return new Set(ids).size === ids.length;
}

// ---- 计数条（只读最小面）----
export interface AdjudicationBadgeResult<T extends S> {
  /** 恒同引用：计数条不写状态，宿主无需保存。 */
  state: T;
  enabled: boolean;
  visible: boolean;
  badgeCount: number;
  /** 已过期未 sweep 数（信号）；清理归子页打开/轮末。 */
  expiredPending: number;
  changed: false;
  reason?: string;
}

/** 叙事页计数条读取：只读、不 sweep、不带 rows/line。
 * 关时零占位（visible=false、badge=0）。 */
export function readAdjudicationBadge<T extends S>(
  state: T, turn: number, opts?: MindHostWireOptions | null,
): AdjudicationBadgeResult<T> {
  if (!resolveMindHostWireEnabled(opts))
    return {
      state, enabled: false, visible: false, badgeCount: 0,
      expiredPending: 0, changed: false, reason: 'host-wire-disabled',
    };
  if (!shapeOk(state) || !isTurn(turn))
    return {
      state, enabled: true, visible: false, badgeCount: 0,
      expiredPending: 0, changed: false, reason: 'invalid-state-shape',
    };
  const view = buildAdjudicationView(state, turn);
  return {
    state, enabled: true, visible: view.visible,
    badgeCount: view.badgeCount, expiredPending: view.expiredPending,
    changed: false,
  };
}

// ---- 子页打开 / 轮末结算（先 sweep 再算视图）----
export type AdjudicationHostTrigger = 'page-open' | 'turn-end';

export interface AdjudicationHostViewResult<T extends S> {
  state: T;
  enabled: boolean;
  trigger: AdjudicationHostTrigger;
  view: AdjudicationView;
  badgeCount: number;
  /** 本次 sweep 过期的条目 id（只带 id，不带 line）。 */
  sweptIds: string[];
  /** state 是否已换新引用；true 时宿主必须持久化。 */
  changed: boolean;
  reason?: string;
}

function sweepThenView<T extends S>(
  state: T, turn: number,
  opts: MindHostWireOptions | null | undefined,
  trigger: AdjudicationHostTrigger,
): AdjudicationHostViewResult<T> {
  if (!resolveMindHostWireEnabled(opts))
    return {
      state, enabled: false, trigger, view: emptyView(),
      badgeCount: 0, sweptIds: [], changed: false,
      reason: 'host-wire-disabled',
    };
  if (!shapeOk(state) || !isTurn(turn))
    return {
      state, enabled: true, trigger, view: emptyView(),
      badgeCount: 0, sweptIds: [], changed: false,
      reason: 'invalid-state-shape',
    };
  const swept = sweepAdjudication(state, turn);
  const view = buildAdjudicationView(swept.state, turn);
  return {
    state: swept.state, enabled: true, trigger, view,
    badgeCount: view.badgeCount, sweptIds: swept.ids,
    changed: swept.state !== state,
  };
}

/** 设置抽屉「待裁决」子页打开：先 sweep 过期再算视图。 */
export function openAdjudicationPage<T extends S>(
  state: T, turn: number, opts?: MindHostWireOptions | null,
): AdjudicationHostViewResult<T> {
  return sweepThenView(state, turn, opts, 'page-open');
}

/** 轮末结算：settleMindHostTurn 之后同 turn 调用，先 sweep
 * 过期再算视图，changed 时与本轮状态一并持久化。 */
export function settleAdjudicationTurnEnd<T extends S>(
  state: T, turn: number, opts?: MindHostWireOptions | null,
): AdjudicationHostViewResult<T> {
  return sweepThenView(state, turn, opts, 'turn-end');
}

// ---- 单条动作（状态+视图+badge 一起返回）----
export interface AdjudicationHostActionResult<T extends S> {
  state: T;
  enabled: boolean;
  ok: boolean;
  reason?: string;
  addedFacts: number;
  addedBeliefs: number;
  /** 本次 sweep 过期的条目 id（含 decide 过期路径自带 sweep）。 */
  sweptIds: string[];
  view: AdjudicationView;
  badgeCount: number;
  changed: boolean;
}

/** 子页单条 approve/reject 入口：内部走
 * applyAdjudicationViewAction（decide），真变更后补 sweep
 * 其余过期条目，返回新状态 + 重算视图 + badge。批量/未知
 * 动作、坏入参、未知 id、重放 already-* 同引用拒绝/幂等，
 * 不顺带 sweep。关时零执行零占位。 */
export function applyAdjudicationHostAction<T extends S>(
  state: T, input: AdjudicationViewActionInput,
  opts?: MindHostWireOptions | null,
): AdjudicationHostActionResult<T> {
  if (!resolveMindHostWireEnabled(opts))
    return {
      state, enabled: false, ok: false, reason: 'host-wire-disabled',
      addedFacts: 0, addedBeliefs: 0, sweptIds: [],
      view: emptyView(), badgeCount: 0, changed: false,
    };
  if (!shapeOk(state))
    return {
      state, enabled: true, ok: false, reason: 'invalid-state-shape',
      addedFacts: 0, addedBeliefs: 0, sweptIds: [],
      view: emptyView(), badgeCount: 0, changed: false,
    };
  const decided = applyAdjudicationViewAction(state, input);
  // 真变更（入账/留痕/过期 sweep）后补 sweep 其余过期；
  // 同引用拒绝/重放不顺带清理，保同引用与幂等口径。
  let next = decided.state;
  let sweptIds = [...decided.ids];
  if (next !== state) {
    const swept = sweepAdjudication(next, input.turn);
    next = swept.state;
    sweptIds = [...new Set([...sweptIds, ...swept.ids])];
  }
  const view = buildAdjudicationView(next, input?.turn);
  return {
    state: next, enabled: true, ok: decided.ok,
    ...(decided.reason ? { reason: decided.reason } : {}),
    addedFacts: decided.addedFacts, addedBeliefs: decided.addedBeliefs,
    sweptIds, view, badgeCount: view.badgeCount,
    changed: next !== state,
  };
}
