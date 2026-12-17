import type { LifeStatus } from './lifecycle';

/**
 * Off-screen strategy table (pure functions only, no save UI):
 * Active / Scheduled / Event-driven / Lazy. Due items only trigger
 * re-evaluation; they never predetermine what a character decides.
 * When time is unreliable, suspend time-derived work and show unknown/pending.
 */
export type OffscreenMode = 'active' | 'scheduled' | 'event-driven' | 'lazy';
export type TimeTrust = 'authoritative' | 'unreliable' | 'unknown';
export type OffscreenTrigger = 'scene' | 'scheduled-due' | 'related-event' | 'relevance' | 'none';
export type OffscreenSkipReason = 'already-processed' | 'not-known' | 'unreliable-time' | 'dead';

export interface OffscreenItem {
  readonly key: string;
  readonly eventId: string;
  readonly knownToPerson: boolean;
}

export interface OffscreenContext {
  readonly inScene: boolean;
  readonly lifeStatus: LifeStatus;
  readonly dueItems: readonly OffscreenItem[];
  readonly relatedEvents: readonly OffscreenItem[];
  readonly timeTrust: TimeTrust;
  readonly lastConfirmedTime: string | null;
  readonly processed: readonly string[];
}

export interface OffscreenUpdate {
  readonly key: string;
  readonly eventId: string;
  readonly kind: 'reevaluate-scheduled' | 'reevaluate-event' | 'lazy-catchup';
  readonly decidesCharacterAction: false;
}

export interface OffscreenSkip {
  readonly key: string;
  readonly reason: OffscreenSkipReason;
}

export interface OffscreenPlan {
  readonly mode: OffscreenMode;
  readonly trigger: OffscreenTrigger;
  readonly updates: readonly OffscreenUpdate[];
  readonly skipped: readonly OffscreenSkip[];
  readonly timePolicy: 'authoritative' | 'conservative-suspend';
  readonly display: 'known' | 'unknown' | 'pending-verification';
  readonly processedAfter: readonly string[];
  readonly note: string;
}

export function planOffscreen(context: OffscreenContext): OffscreenPlan {
  const processed = new Set(context.processed);
  const skipped: OffscreenSkip[] = [];
  const timePolicy = context.timeTrust === 'authoritative' ? 'authoritative' as const : 'conservative-suspend' as const;
  const display = context.timeTrust === 'authoritative' ? 'known' as const : context.timeTrust === 'unreliable' ? 'pending-verification' as const : 'unknown' as const;

  if (context.lifeStatus === 'dead') {
    for (const item of [...context.dueItems, ...context.relatedEvents]) skipped.push({ key: item.key, reason: 'dead' });
    return {
      mode: 'lazy', trigger: 'none', updates: [], skipped, timePolicy, display,
      processedAfter: [...processed],
      note: '人物已死亡，不参与普通离屏推进；其事件与他人记忆另由事件层发展',
    };
  }

  if (context.inScene) {
    return {
      mode: 'active', trigger: 'scene', updates: [], skipped: [], timePolicy, display,
      processedAfter: [...processed],
      note: '在场人物按当下可知信息参与场景，只提交确认发生的行为',
    };
  }

  for (const item of context.dueItems) if (processed.has(item.key)) skipped.push({ key: item.key, reason: 'already-processed' });
  const due = context.dueItems.filter(item => !processed.has(item.key));
  if (due.length) {
    if (context.timeTrust !== 'authoritative') {
      for (const item of due) skipped.push({ key: item.key, reason: 'unreliable-time' });
      return {
        mode: 'scheduled', trigger: 'scheduled-due', updates: [], skipped, timePolicy, display,
        processedAfter: [...processed],
        note: '到期事项因时间不可靠保守挂起，只显示待核，不做年龄或经过推算',
      };
    }
    const updates: OffscreenUpdate[] = due.map(item => ({ key: item.key, eventId: item.eventId, kind: 'reevaluate-scheduled', decidesCharacterAction: false }));
    return {
      mode: 'scheduled', trigger: 'scheduled-due', updates, skipped, timePolicy, display,
      processedAfter: [...processed, ...updates.map(update => update.key)],
      note: '到期只触发重评估，不预定人物决定或强制剧情',
    };
  }

  for (const item of context.relatedEvents) {
    if (!item.knownToPerson) skipped.push({ key: item.key, reason: 'not-known' });
    else if (processed.has(item.key)) skipped.push({ key: item.key, reason: 'already-processed' });
  }
  const eligible = context.relatedEvents.filter(item => item.knownToPerson && !processed.has(item.key));
  if (eligible.length) {
    const updates: OffscreenUpdate[] = eligible.map(item => ({ key: item.key, eventId: item.eventId, kind: 'reevaluate-event', decidesCharacterAction: false }));
    return {
      mode: 'event-driven', trigger: 'related-event', updates, skipped, timePolicy, display,
      processedAfter: [...processed, ...updates.map(update => update.key)],
      note: '相关事件只按人物实际知情更新，不让世界事件自动变成所有人的记忆',
    };
  }

  if (context.timeTrust !== 'authoritative' || !context.lastConfirmedTime) {
    skipped.push({ key: 'lazy-catchup', reason: 'unreliable-time' });
    return {
      mode: 'lazy', trigger: 'relevance', updates: [], skipped, timePolicy, display,
      processedAfter: [...processed],
      note: '时间不可靠或上次确认时间缺失，保守挂起精确补全，只显示未知或待核',
    };
  }
  const update: OffscreenUpdate = { key: `lazy:${context.lastConfirmedTime}`, eventId: '', kind: 'lazy-catchup', decidesCharacterAction: false };
  return {
    mode: 'lazy', trigger: 'relevance', updates: [update], skipped, timePolicy, display,
    processedAfter: [...processed, update.key],
    note: '再次相关时从上次确认时间与已知条件补充；候选须先校验时间、死亡、认知与既有事实',
  };
}
