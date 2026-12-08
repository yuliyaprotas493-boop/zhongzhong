// Agent 内核借鉴落地批 D（v1.3.60）：输入收件箱。
// 按 DeepSeek Harness 的 agent-loop/inbox.ts 形状移植（MIT，见
// work/dsh-harness-kernel-notes.md 的 B11）：两列（next-turn / next-step）+
// agent/inbox/spliced durable 事件 + claim 语义（取全部 next-step + 至多一个
// next-turn）+ 重复 message id 抛错 + clear 先清 next-step 再清 next-turn。
// 只拿形状，不拿 Cordis 运行时：没有插件挂载点，没有 Node；splice/claimed 事件
// 经批 C 的 sessionLog 追加（见 Engine.recordInboxEvent），收件箱本身是引擎上
// 的内存状态。followup / steer / inject 四分入口在 Engine 上（DSH 的 agent
// 方法），这里只留收件箱本体。
// 注意：splice 事件里只记 { id, text }（模型可见的那份输入，可 JSON 序列化）；
// 完整的输入（GameState 引用、TurnOptions 里的 symbol）只留在内存里，不进日志——
// 所以这里的 fold 只能重建待处理输入的摘要（id + text），不是完整输入的恢复源。

import type { GameState } from '../../types';
import type { TurnOptions } from '../engine';

/** 收件箱里的待处理列。next-turn：等着开一轮的玩家输入；next-step：等着下一次 pre-step 用的上下文。 */
export type InboxTarget = 'next-turn' | 'next-step';

/** 收件箱里的一项输入（一轮的完整输入：状态 + 文本 + 轮次选项）。 */
export interface InboxInput {
  /** 唯一标识（去重用，两列之间也不许重复）。 */
  id: string;
  /** 本轮用的游戏状态（与界面持有的同一份对象）。 */
  state: GameState;
  /** 玩家输入文本（steer/inject 时是注入的上下文文本）。 */
  text: string;
  /** 轮次选项（图片、静默、选择授权、slotId、logicalId 等）。 */
  opts: TurnOptions;
}

/** 收件箱事件的日志摘要（只记模型可见的那份输入，可 JSON 序列化）。 */
export interface InboxInputSummary {
  id: string;
  text: string;
}

/** 一条 splice 事件的数据（DSH agent/inbox/spliced 的游戏版）。 */
export interface InboxSplice {
  target: InboxTarget;
  start: number;
  removedCount?: number;
  inserted: InboxInputSummary[];
  outcome?: 'canceled';
}

/** 收件箱发出的事件（经 Engine 追加进 sessionLog）。 */
export type InboxEvent =
  | { type: 'agent/inbox/spliced'; data: InboxSplice }
  | { type: 'agent/inbox/claimed'; data: { message: InboxInputSummary; turn: number } };

/** 把一项输入压缩成日志摘要（只留 id 与文本）。 */
function summarize(input: InboxInput): InboxInputSummary {
  return { id: input.id, text: input.text };
}

/** splice 后返回新数组（不用 toSpliced：本工程的 TS lib 没到 ES2023）。 */
function spliced<T>(arr: readonly T[], start: number, deleteCount: number, inserted: readonly T[]): T[] {
  return [...arr.slice(0, start), ...inserted, ...arr.slice(start + deleteCount)];
}

/** 校验一条 splice 是否落在当前列的合法范围内（DSH inboxProjectionDefinition 的 fold 校验）。 */
function assertSpliceInRange(
  target: InboxTarget,
  start: number,
  removedCount: number,
  length: number,
  seq?: number,
): void {
  const where = seq === undefined ? '' : ` at session seq ${seq}`;
  if (!Number.isSafeInteger(start) || start < 0 || start > length
    || !Number.isSafeInteger(removedCount) || removedCount < 0
    || start + removedCount > length) {
    throw new Error(`invalid inbox splice${where}`);
  }
}

/**
 * 从一批已存 splice 事件重建收件箱的待处理摘要（DSH inboxProjectionDefinition 的 fold）：
 * 逐条按顺序应用，start/removedCount 越界或重复 message id 时抛错，不静默丢弃。
 * 注意：重建的是摘要（id + text），不是完整输入——完整输入的 GameState 引用与
 * TurnOptions 里的 symbol 不进日志，无法从日志恢复。
 */
export function foldInboxSummaries(
  events: readonly { type: string; data: InboxSplice }[],
): { 'next-turn': InboxInputSummary[]; 'next-step': InboxInputSummary[] } {
  const state: { 'next-turn': InboxInputSummary[]; 'next-step': InboxInputSummary[] } = {
    'next-turn': [],
    'next-step': [],
  };
  for (const [index, event] of events.entries()) {
    if (event.type !== 'agent/inbox/spliced') continue;
    const splice = event.data;
    const column = state[splice.target];
    const removedCount = splice.removedCount ?? 0;
    assertSpliceInRange(splice.target, splice.start, removedCount, column.length, index);
    const next = spliced(column, splice.start, removedCount, splice.inserted);
    const ids = new Set<string>();
    for (const message of splice.target === 'next-turn'
      ? [...next, ...state['next-step']]
      : [...state['next-turn'], ...next]) {
      if (ids.has(message.id)) throw new Error(`message "${message.id}" is already pending`);
      ids.add(message.id);
    }
    if (splice.target === 'next-turn') state['next-turn'] = next;
    else state['next-step'] = next;
  }
  return state;
}

/**
 * 驱动所有的 durable 收件箱（照 DSH 的 ReactLoopInbox 抄）：
 * 两列 + splice 事件 + claim 语义。状态在内存里，splice/claimed 事件经注入的
 * onEvent 回调交出去（Engine 接到 sessionLog）。
 */
export class GameInbox {
  private nextTurn: InboxInput[] = [];
  private nextStep: InboxInput[] = [];

  /** @param onEvent splice/claimed 事件的接收方（不传则只改内存状态，不发事件）。 */
  constructor(private onEvent?: (event: InboxEvent) => void) {}

  /** 等着开一轮的玩家输入。 */
  get nextTurnItems(): readonly InboxInput[] {
    return this.nextTurn;
  }

  /** 等着下一次 pre-step 用的上下文。 */
  get nextStepItems(): readonly InboxInput[] {
    return this.nextStep;
  }

  /** 任一列里有没有待处理输入。 */
  get hasPending(): boolean {
    return this.nextTurn.length > 0 || this.nextStep.length > 0;
  }

  /** 持久地取消全部待处理输入，先清 next-step 再清 next-turn。 */
  clear(): void {
    this.splice('next-step', 0, this.nextStep.length, []);
    this.splice('next-turn', 0, this.nextTurn.length, []);
  }

  /**
   * 取出本步要用的完整一批输入。
   * @param target 是否同时消耗一个排队的轮次。
   * @param turn 认领这批输入的轮次号（进 claimed 事件）。
   * @returns 全部 next-step 输入， followed by 至多一个 next-turn 输入（在末尾）。
   */
  claim(target: InboxTarget, turn: number): InboxInput[] {
    const claimed = this.mutate('next-step', 0, this.nextStep.length, [], false);
    if (target === 'next-turn') claimed.push(...this.mutate('next-turn', 0, 1, [], false));
    for (const message of claimed) {
      this.onEvent?.({ type: 'agent/inbox/claimed', data: { message: summarize(message), turn } });
    }
    return claimed;
  }

  /** 往一列尾部追加一项输入。 */
  append(target: InboxTarget, message: InboxInput): void {
    this.splice(target, this.list(target).length, 0, [message]);
  }

  /** 往一列头部插入一项输入。 */
  prepend(target: InboxTarget, message: InboxInput): void {
    this.splice(target, 0, 0, [message]);
  }

  /**
   * 原地替换一项待处理输入。
   * @returns 该输入是否还排着队。
   */
  replace(messageId: string, newMessage: InboxInput): boolean {
    const location = this.locate(messageId);
    if (location === undefined) return false;
    this.splice(location.target, location.index, 1, [newMessage]);
    return true;
  }

  /**
   * 移除一项待处理输入。
   * @returns 该输入是否还排着队。
   */
  remove(messageId: string): boolean {
    const location = this.locate(messageId);
    if (location === undefined) return false;
    this.splice(location.target, location.index, 1, []);
    return true;
  }

  /**
   * 应用标准 splice 语义并持久地记录规范化后的结果。
   * @returns 本次 splice 移除的输入。
   */
  splice(
    target: InboxTarget,
    start: number,
    deleteCount: number,
    inserted: InboxInput[],
  ): InboxInput[] {
    return this.mutate(target, start, deleteCount, inserted, true);
  }

  /** 在两列里定位一项待处理输入。 */
  private locate(messageId: string): { target: InboxTarget; index: number } | undefined {
    for (const target of ['next-turn', 'next-step'] as const) {
      const index = this.list(target).findIndex(message => message.id === messageId);
      if (index >= 0) return { target, index };
    }
    return undefined;
  }

  private list(target: InboxTarget): InboxInput[] {
    return target === 'next-turn' ? this.nextTurn : this.nextStep;
  }

  /** 提交一次规范化后的变更并发布它的事件（照 DSH 的 mutate 抄）。 */
  private mutate(
    target: InboxTarget,
    start: number,
    deleteCount: number,
    inserted: InboxInput[],
    discardRemoved: boolean,
  ): InboxInput[] {
    const column = this.list(target);
    const truncatedStart = Math.trunc(start);
    const offset = Number.isNaN(truncatedStart) ? 0 : truncatedStart;
    const actualStart = offset < 0
      ? Math.max(column.length + offset, 0)
      : Math.min(offset, column.length);
    const truncatedDeleteCount = Math.trunc(deleteCount);
    const actualDeleteCount = Math.min(
      Math.max(Number.isNaN(truncatedDeleteCount) ? 0 : truncatedDeleteCount, 0),
      column.length - actualStart,
    );
    if (actualDeleteCount === 0 && inserted.length === 0) return [];
    const candidate = spliced(column, actualStart, actualDeleteCount, inserted);
    const ids = new Set<string>();
    for (const message of target === 'next-turn'
      ? [...candidate, ...this.list('next-step')]
      : [...this.list('next-turn'), ...candidate]) {
      if (ids.has(message.id)) throw new Error(`message "${message.id}" is already pending`);
      ids.add(message.id);
    }
    const outcome = discardRemoved && actualDeleteCount > 0 ? 'canceled' as const : undefined;
    const splice: InboxSplice = {
      target,
      start: actualStart,
      ...(actualDeleteCount === 0 ? {} : { removedCount: actualDeleteCount }),
      inserted: inserted.map(summarize),
      ...(outcome === undefined ? {} : { outcome }),
    };
    const removed = column.slice(actualStart, actualStart + actualDeleteCount);
    if (target === 'next-turn') this.nextTurn = candidate;
    else this.nextStep = candidate;
    this.onEvent?.({ type: 'agent/inbox/spliced', data: splice });
    return removed;
  }
}
