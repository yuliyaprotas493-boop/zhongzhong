// MIND 冷热分层计划派生（REPORT-127，126 登记的长程前置）：
// coldHotWire.splitColdHot 的 salience/archivable 此前须宿主注入，
// 无人派生=接 settle 时无名单可用。本层纯函数从账本自身派生：
// 显著度=conf×年龄衰减（半衰期参数），可冷存=够老且显著度
// 跌破保护线；体积哨兵决定要不要计划分层。只出计划不出段，
// 不改状态、不落盘——冷段进 IDB 的接线仍归宿主裁决，计划
// 触发后宿主调 splitColdHot(state, plan.splitOptions) 并负责
// 段持久化，段未落盘前禁止丢弃（防静默丢记忆）。
// 参数（哨兵 256KB/半衰 200 轮/最小年龄 100 轮）为工程初始
// 值，未经真千轮长档校准，登记待审判。
import type { SplitColdHotOptions } from './coldHotWire';
import {
  MIND_MAX_HOT_BELIEFS,
  MIND_SALIENCE_PROTECT,
  type MindBundleData,
  type SceneSnapshot,
} from './types';

type S = { mind?: MindBundleData; scene?: SceneSnapshot };

export interface ColdPlanOptions {
  /** 体积哨兵线（mind JSON 字符数）：达到即计划分层。 */
  triggerBytes?: number;
  /** 显著度半衰期（轮）。 */
  halfLifeTurns?: number;
  /** 可冷存最小年龄（轮）：太新的条目永不进名单。 */
  minAgeTurns?: number;
}

export interface ColdPlan {
  needed: boolean;
  reason: string;
  bytes: number;
  salience: Record<string, number>;
  archivable: string[];
  splitOptions: SplitColdHotOptions;
}

export const MIND_COLD_TRIGGER_BYTES = 256 * 1024;
export const MIND_COLD_HALF_LIFE_TURNS = 200;
export const MIND_COLD_MIN_AGE_TURNS = 100;

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

export function planColdSplit(
  state: S,
  opts: ColdPlanOptions = {},
): ColdPlan {
  const empty = (reason: string, bytes = 0): ColdPlan => ({
    needed: false, reason, bytes,
    salience: {}, archivable: [], splitOptions: {},
  });
  const trigger = opts.triggerBytes ?? MIND_COLD_TRIGGER_BYTES;
  const halfLife = opts.halfLifeTurns ?? MIND_COLD_HALF_LIFE_TURNS;
  const minAge = opts.minAgeTurns ?? MIND_COLD_MIN_AGE_TURNS;
  if (!Number.isFinite(trigger) || trigger <= 0
    || !Number.isFinite(halfLife) || halfLife <= 0
    || !Number.isFinite(minAge) || minAge < 0)
    return empty('bad-options');
  if (!isObj(state) || !isObj(state.mind)
    || !isObj(state.mind.ledger)
    || !Array.isArray(state.mind.ledger.beliefs)
    || !Array.isArray(state.mind.ledger.facts)
    || !Number.isInteger(state.mind.turn) || state.mind.turn < 0)
    return empty('bad-state');
  const mind = state.mind;
  if (mind.coldManifest) return empty('already-split');
  const bytes = JSON.stringify(mind).length;
  const beliefs = mind.ledger.beliefs;
  if (bytes < trigger && beliefs.length <= MIND_MAX_HOT_BELIEFS)
    return empty('below-trigger', bytes);

  const salience: Record<string, number> = {};
  const archivable: string[] = [];
  const decay = (turn: number | undefined): number => {
    const age = Math.max(0, mind.turn - (turn ?? mind.turn));
    return Math.pow(0.5, age / halfLife);
  };
  for (const b of beliefs) {
    if (!isObj(b) || typeof b.text !== 'string'
      || !Number.isFinite(b.conf)) continue;
    const key = b.id ?? b.text;
    const sal = Math.min(1, Math.max(0, b.conf * decay(b.turn)));
    salience[key] = sal;
    const age = mind.turn - (b.turn ?? mind.turn);
    if (age >= minAge && sal < MIND_SALIENCE_PROTECT)
      archivable.push(key);
  }
  for (const f of mind.ledger.facts) {
    if (!isObj(f) || typeof f.text !== 'string') continue;
    salience[f.id ?? f.text] = decay(f.turn);
  }
  return {
    needed: true,
    reason: bytes >= trigger ? 'volume-trigger' : 'hot-cap-trigger',
    bytes,
    salience,
    archivable,
    splitOptions: { salience, archivable },
  };
}
