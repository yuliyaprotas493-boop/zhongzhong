// MIND openItems 双写退役宿主接线（REPORT-182）：070 对账/
// 退役门/阶段机/落档机制齐，但生产零调用——双写期永远不
// 对账，退役门永远凑不齐连续轮数。本层是 App 唯一调用面：
// updateOpenItems 后同轮 record+assess（openItems 本轮新账
// 已入列、承诺账本本轮已结算，两边同轮快照）。
// REPORT-183 停双写停双注入：readonly 后 openItems 承诺
// 停写停注入、钩子保留（钩子不在承诺账）；不删字段。
// 承诺投影不在场（weak/被裁）且账本有 open 承诺时不藏账。
// 默认关同引用零变化；无 mind 不建空包（账本不存在时对账
// 无意义，宁缺不造）；坏 turn/坏形状同引用拒绝不抛。
// 回放幂等：同轮同账 record 零增量、assess 无变化同引用。
import {
  assessRetirement,
  recordRetireRound,
  type OpenItemLike,
} from './retireWire';
import type {
  MindBundleData,
  MindPromiseEntry,
  MindRetireRound,
  SceneSnapshot,
} from './types';
import { MIND_PROMISE_CAP } from './types';

type S = {
  mind?: MindBundleData;
  scene?: SceneSnapshot;
  openItems?: readonly OpenItemLike[];
};

export interface RetireHostResult<T extends S> {
  state: T;
  changed: boolean;
  /** REPORT-184 本轮清掉的归档承诺副本数。 */
  pruned?: number;
  /** REPORT-277 本轮钩子镜像满帽未入账数（>0 才带）。 */
  hookMirrorOmitted?: number;
  round?: MindRetireRound;
  action?: 'none' | 'stop-dual-write' | 'resume-dual-write'
    | 'drop-field-eligible' | 'stale-history';
  reason?: string;
}

const normHookText = (text: string): string =>
  text.replace(/\s+/gu, ' ').trim().replace(/[，。；、\s]+/gu, '');

/** REPORT-185 钩子内部账本镜像：openItems 钩子行同步进
 * 承诺账 kind=hook（184 登记钩子无账本承接，字段删不掉）。
 * 不给模型上新结算行——钩子仍由模型在 [摘要] 自己立、
 * 自己兑现，程序只在内部记一份账本副本，为 drop 后清
 * 副本铺路。已有同文 hook 账不重复立（状态同步：openItems
 * 已 done 而账仍 open 时账转 dissolved）；多候选同文不猜、
 * 不镜像（对账 ambiguous 如实报）；超帽不镜像不淘汰，
 * REPORT-277 满帽未镜像计数进对账 round 明说原因
 * （onlyOpen 只知未对上、不知是满帽），不走模型回响
 * ——钩子仍在 openItems 公开可见，非模型结算行。 */
function mirrorHooks<T extends S>(state: T):
  { state: T; omitted: number } {
  const items = Array.isArray(state.openItems) ? state.openItems : [];
  const hooks = items.filter(i => i && i.kind === 'hook'
    && typeof i.text === 'string' && i.text.trim()
    && Number.isInteger(i.createdRound)
    && (i.deadlineRound === null || Number.isInteger(i.deadlineRound))
    && (i.status === 'open' || i.status === 'done' || i.status === 'void'));
  if (!hooks.length || !state.mind) return { state, omitted: 0 };
  const existing = Array.isArray(state.mind.promises)
    ? state.mind.promises : [];
  const claimed = new Set<string>();
  let omitted = 0;
  let list: MindPromiseEntry[] | null = null;
  let seqFloor = 0;
  const ensure = () => (list ??= existing.map(p => ({ ...p })));
  for (const item of hooks) {
    const allCands = (list ?? existing).filter(p => p.kind === 'hook'
      && !claimed.has(p.id)
      && normHookText(p.text) === normHookText(item.text));
    // 状态相容优先：同文钩子了结后重立新号，旧终态行被裁后
    // 只剩旧 dissolved 镜像——open 条目对不相容候选建新镜像，
    // 不再永不镜像对账恒脏；相容候选多于一条仍不猜。
    const compatible = allCands.filter(p => !(item.status === 'open'
      && p.status !== 'open'));
    const cands = compatible.length ? compatible : allCands;
    if (cands.length > 1) continue;
    if (cands.length === 1 && compatible.length === 1) {
      claimed.add(cands[0].id);
      if (item.status !== 'open' && cands[0].status === 'open') {
        const l = ensure();
        const t = l.find(p => p.id === cands[0].id)!;
        t.status = 'dissolved';
      }
      continue;
    }
    if ((list ?? existing).length >= MIND_PROMISE_CAP) {
      omitted++;
      continue;
    }
    const l = ensure();
    // REPORT-187 编号统一：镜像号=清单号 hook#<openItem.id>，
    // 模型两处看同一个号；旧 seq 号还数全部承诺后缀（oath#9
    // 把钩子带到 hook#10），与清单号完全对不上，#N已兑现
    // 会误结。目标号被异文旧账占用时退回 hook 域新 seq，
    // 不撞号不覆盖（旧账保留原号，同文匹配优先于编号）。
    let seq = item.id;
    if (l.some(p => p.id === `hook#${seq}`)) {
      seq = l.reduce((max, p) => {
        const m = p.kind === 'hook' ? p.id.match(/^hook#(\d+)$/) : null;
        return m ? Math.max(max, Number(m[1])) : max;
      }, Math.max(...hooks.map(h => h.id))) + 1;
    }
    const entry: MindPromiseEntry = {
      id: `hook#${seq}`, kind: 'hook', text: item.text,
      debtor: null, creditor: null, stakes: 5, interest: 0,
      buriedTurn: item.createdRound, dueTurn: item.deadlineRound,
      status: item.status === 'open' ? 'open' : 'dissolved',
      paid: 0, amount: 5, tier: 'normal', evidence: [],
    };
    l.push(entry);
    claimed.add(entry.id);
    seqFloor = Math.max(seqFloor, seq + 1);
  }
  if (!list) return { state, omitted };
  // 镜像号推进 seq 计数器：镜像被淘汰后 bury 不复用该 seq。
  const promisesNextSeq = Math.max(
    Number.isSafeInteger(state.mind.promisesNextSeq)
      ? state.mind.promisesNextSeq as number : 1, seqFloor);
  return { state: { ...state,
    mind: { ...state.mind, promises: list,
      ...(promisesNextSeq > 1 ? { promisesNextSeq } : {}) } }, omitted };
}

/** 双出口交叉同步：摘要 #N已兑现/已放弃 只结 openItems、[诺结] 只结
 * 承诺账，两边零同步会让对账恒 statusDiff、退役门凑不齐。此处按
 * kind 家族+归一文本唯一匹配互相同步终态：openItems done/void →
 * 账本 dissolved（不冒充 paid，不污染证据率）；账本 paid → openItems
 * done，dissolved → void。多候选同文不猜，留对账 ambiguous 如实报。 */
function syncPromiseOutcomes<T extends S>(state: T, turn?: number): T {
  const items = Array.isArray(state.openItems) ? state.openItems : [];
  const promises = Array.isArray(state.mind?.promises) ? state.mind.promises : [];
  if (!items.length || !promises.length || !state.mind) return state;
  let nextItems: OpenItemLike[] | null = null;
  let nextPromises: MindPromiseEntry[] | null = null;
  const claimedP = new Set<string>();
  const claimedI = new Set<number>();
  for (const item of items) {
    if (item.kind !== 'promise') continue;
    const allCands = promises.filter(p => p.kind !== 'hook'
      && !claimedP.has(p.id)
      && normHookText(p.text) === normHookText(item.text));
    // 状态相容优先（同文重立/终态裁剪后不认错账）；breached
    // 与任何 openItems 状态不相容，不自动升 paid（无证据），
    // 靠投影+合同引模型走 [诺结] 迟到补兑。
    const compatible = allCands.filter(p => p.status !== 'breached');
    const cands = compatible.length ? compatible : allCands;
    if (cands.length !== 1 || compatible.length !== 1) continue;
    const entry = cands[0];
    // 同文多条 openItems 时第二条不再认同一账（claimed 挡住）。
    const itemCands = items.filter(i => i.kind === 'promise'
      && !claimedI.has(i.id)
      && normHookText(i.text) === normHookText(item.text));
    if (itemCands.length !== 1) continue;
    claimedP.add(entry.id);
    claimedI.add(item.id);
    if (item.status !== 'open' && entry.status === 'open') {
      nextPromises ??= promises.map(p => ({ ...p }));
      nextPromises.find(p => p.id === entry.id)!.status = 'dissolved';
    } else if (item.status === 'open'
      && (entry.status === 'paid' || entry.status === 'dissolved')) {
      nextItems ??= items.map(i => ({ ...i }));
      const target = nextItems.find(i => i.id === item.id)!;
      target.status = entry.status === 'paid' ? 'done' : 'void';
      if (turn !== undefined && target.closedRound === undefined)
        target.closedRound = turn;
    }
  }
  if (!nextItems && !nextPromises) return state;
  return {
    ...state,
    ...(nextItems ? { openItems: nextItems } : {}),
    ...(nextPromises ? { mind: { ...state.mind, promises: nextPromises } } : {}),
  };
}

export function settleRetireTurn<T extends S>(
  state: T,
  turn: number,
  opts?: { enabled?: boolean; hookResolves?: readonly number[] } | null,
): RetireHostResult<T> {
  if (opts?.enabled !== true)
    return { state, changed: false, reason: 'host-wire-disabled' };
  if (!state || typeof state !== 'object' || !state.mind)
    return { state, changed: false, reason: 'no-mind' };
  // REPORT-186 钩子兑现直达账本：drop 清副本后模型按承诺块
  // [hook#N] 在 [摘要] 写「#N已兑现」，openItems 已无此行，
  // updateOpenItems 查不到、镜像无从同步——账本钩子永不了结。
  // 此处按 hook#N 直接了结 open 钩子；行还在时镜像同步同义，
  // 重放零增量，坏号不误结。
  let resolved = state;
  const resolves = Array.isArray(opts.hookResolves)
    ? opts.hookResolves.filter(n => Number.isInteger(n) && n > 0)
    : [];
  if (resolves.length && Array.isArray(state.mind.promises)) {
    const ids = new Set(resolves.map(n => `hook#${n}`));
    if (state.mind.promises.some(p => ids.has(p.id)
      && p.kind === 'hook' && p.status === 'open')) {
      resolved = {
        ...state,
        mind: {
          ...state.mind,
          promises: state.mind.promises.map(p => ids.has(p.id)
            && p.kind === 'hook' && p.status === 'open'
            ? { ...p, status: 'dissolved' as const } : p),
        },
      };
    }
  }
  const { state: mirrored, omitted: hookMirrorOmitted }
    = mirrorHooks(syncPromiseOutcomes(resolved, turn));
  const recorded = recordRetireRound(mirrored, {
    turn,
    openItems: mirrored.openItems ?? [],
    hookMirrorOmitted,
  });
  if (!recorded.ok)
    return { state, changed: false, round: recorded.round,
      ...(hookMirrorOmitted > 0 ? { hookMirrorOmitted } : {}),
      reason: recorded.reason };
  const assessed = assessRetirement(recorded.state, { turn });
  let next = assessed.state;
  // REPORT-184/185：drop-eligible 后清归档副本——只清本轮
  // 对账干净匹配账本的行（承诺与已镜像钩子，账本是权威
  // 副本），未对上/状态期限不符/多候选的行不删。字段本身
  // 不删；清后下轮变 onlyLedger 不算脏。钩子清后走承诺
  // 投影块公开可见（promiseWire hook 不设在场门），不藏账。
  let pruned = 0;
  if (recorded.round
    && recorded.state.mind?.openItemsRetire?.phase === 'drop-eligible'
    && Array.isArray(next.openItems) && next.openItems.length) {
    const dirty = new Set([
      ...recorded.round.onlyOpen, ...recorded.round.statusDiff,
      ...recorded.round.fieldDiff, ...recorded.round.ambiguous,
    ]);
    const kept = next.openItems.filter(item => dirty.has(item.id));
    pruned = next.openItems.length - kept.length;
    if (pruned > 0) next = { ...next, openItems: kept };
  }
  return {
    state: next,
    changed: next !== state,
    pruned,
    ...(hookMirrorOmitted > 0 ? { hookMirrorOmitted } : {}),
    round: recorded.round,
    action: assessed.action,
  };
}

/** REPORT-183：退役过门后 openItems 承诺是否停写停注入。
 * 只认落档阶段+开关；promiseBlockPresent=本轮承诺投影块
 * 真在场。投影不在场且账本仍有 open 承诺时返回 false
 * （宁双注入不藏账）；账本无 open 时停注入无损失。 */
export function shouldRetireOpenItemPromises(
  state: S | null | undefined,
  enabled: boolean,
  promiseBlockPresent: boolean,
): boolean {
  if (enabled !== true || !state || typeof state !== 'object') return false;
  const phase = state.mind?.openItemsRetire?.phase;
  if (phase !== 'readonly-archive' && phase !== 'drop-eligible') return false;
  if (promiseBlockPresent) return true;
  const promises = state.mind?.promises;
  if (!Array.isArray(promises)) return false;
  // breached 也是未清账：只剩违约账时停注入会让它彻底不可见。
  return !promises.some(p => p && typeof p === 'object'
    && (p.status === 'open' || p.status === 'breached'));
}
