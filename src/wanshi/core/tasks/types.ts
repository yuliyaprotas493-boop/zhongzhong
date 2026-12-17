/** 第 18 模块最小设计（C8）：统一任务 ID + 取消 + 存档作用域的类型。
 *
 * 现状（2026-12-11 实测）：
 * - engine.ts 只有一轮一个的 AbortController（私有 controller，stop() 整个 abort），
 *   没有任务身份、没有台账、没有“取消后不许写”的门；inbox id 是引擎内单调
 *   'inbox-N'，不是稳定 ID；取消是“希望它停”，没有可查的结果。
 * - C3 的 core/ids 是 `w1:<kind>:<uuid>`（IdentityKind 在 types.ts 里冻住：
 *   person/item/event/message/save/branch/entry/fence，没有 'task'）。
 *   本波禁碰 types.ts，所以任务 ID 不进 IdentityKind，另立品牌类型 TaskId，
 *   格式与 C3 同族（同一 `w1:` 版本前缀 + kind 前缀 + UUID），不另造一套
 *   互不认的 ID；等 types.ts 解冻那天再把 'task' 并进 IdentityKind。
 * - 存档作用域复用 C1 的槽信封三层：storeId（恒 'wanshi'）/ slotId / branchId
 *  （旧槽 'main'，fork 产生 w1:branch:<uuid>），即 types.ts 的 IdentityScope。
 *
 * 决定（最小设计，写死在本文件头，报告第 1 节有全文）：
 * 1. TaskRegistry 绑定一个属主作用域（当前载入的槽）；register 时 scope 与属主
 *    不符（跨槽/跨分支/跨库）直接拒绝，任务连注册都进不去——不在事后补拦。
 * 2. 取消 = 真的停：registry 持有每个任务自己的 AbortController，cancel() 先
 *    abort 控制器（在途 fetch/流的 signal 立即触发），再记状态；重复取消返回
 *    原结果（同一 reason、同一 cancelledAtMs），不报错；已结束的任务取消返回
 *    already-finished，不改状态。
 * 3. 取消后写权威状态必须被拒：checkWrite()/guardWrite() 是门，状态须为 running
 *    才许写；已取消/未注册/未启动的任务写一律拒绝且不执行写回调。门本身在本波
 *    落成并测过；engine.ts 本波只读不改，engine 接线（stop() 调 registry.cancel、
 *    runTurn 拿 registry 的 signal、提交前过 checkWrite）是下一波的接线点。
 * 4. 任务 kind 是标签不是关卡：kind 词汇表第 18 模块没有设计定案，本波只收
 *    非空字符串 + 登记已知值，不编一个假的封闭枚举冒充已定。
 */
import type { IdentityScope } from '../../types';

/** 任务 ID：与 C3 稳定 ID 同族，`w1:task:<uuid>`。'task' 不是 types.ts 的
 * IdentityKind（冻住，禁碰），所以是独立品牌类型，不冒充 StableId。 */
export type TaskId = `w1:task:${string}`;

/** 任务种类：标签。已知值见 KNOWN_TASK_KINDS；词汇表未定，不封闭。 */
export type TaskKind = string;
export const KNOWN_TASK_KINDS = ['turn', 'summary', 'tool', 'migration', 'import', 'diagnostic'] as const;

/** 任务绑定的存档作用域：复用 C1 槽信封三层（IdentityScope）。 */
export type TaskScope = IdentityScope;

/** 任务生命周期：pending（已注册未启动）→ running → done/failed；
 * 任何可取消态 → cancelled（终态）。 */
export type TaskStatus = 'pending' | 'running' | 'cancelled' | 'done' | 'failed';

/** 取消原因：约定值见 KNOWN_CANCEL_REASONS；允许其他非空字符串（引擎的
 * 停止原因如 timeout-120、budget-no-progress 不在本波枚举里，不硬卡）。 */
export type CancelReason = (typeof KNOWN_CANCEL_REASONS)[number] | (string & {});
export const KNOWN_CANCEL_REASONS = [
  'user-stop',
  'timeout',
  'superseded',
  'slot-switched',
  'suspend',
  'error',
] as const;

/** 注册时留下的台账记录（只读快照由 lookup() 返回；registry 内部持有可变份）。 */
export interface TaskRecord {
  readonly id: TaskId;
  readonly kind: TaskKind;
  readonly scope: TaskScope;
  readonly status: TaskStatus;
  /** 取消原因：仅 cancelled 时有值。 */
  readonly cancelReason: CancelReason | null;
  readonly createdAtMs: number;
  readonly startedAtMs: number | null;
  readonly endedAtMs: number | null;
  readonly cancelledAtMs: number | null;
  readonly error: string | null;
}

/** cancel() 的返回：幂等——重复取消返回与第一次完全相同的对象内容。 */
export interface CancelResult {
  /** 本次调用是否真的执行了取消（false = 已取消过 / 已结束，状态未动）。 */
  readonly cancelled: boolean;
  readonly id: TaskId;
  readonly status: TaskStatus;
  readonly reason: CancelReason | null;
  readonly cancelledAtMs: number | null;
  /** false 时说明为什么没取消：'already-cancelled' | 'already-finished'。 */
  readonly note: 'cancelled-now' | 'already-cancelled' | 'already-finished';
}

/** 写门检查结果：ok 才许写权威状态；不 ok 时写回调不执行。 */
export type WriteCheck =
  | { ok: true; id: TaskId }
  | { ok: false; id: TaskId; code: 'TASK_NOT_FOUND' | 'TASK_CANCELLED' | 'TASK_NOT_RUNNING'; details: string };

/**
 * 面向 engine 的取消传播契约（接口定义，不改 engine.ts，只留接线点）。
 * 下一波接线：engine.stop() → port.cancel(当前 turn 任务, 'user-stop')；
 * runTurn 拿 port.signalFor(taskId) 当本轮 signal；提交权威状态前过
 * registry.checkWrite(taskId)。本波只定义接口，Registry 实现它。
 */
export interface EngineCancellationPort {
  signalFor(taskId: TaskId): AbortSignal;
  cancel(taskId: TaskId, reason: CancelReason): CancelResult;
  /** 取消到达时通知一次；返回退订函数。已取消的任务上监听立即触发一次。 */
  onCancel(taskId: TaskId, listener: (result: CancelResult) => void): () => void;
}

/** 注册/操作失败：code 供调用方分支，message 供人读。 */
export class TaskError extends Error {
  constructor(
    public readonly code: 'SCOPE_MISMATCH' | 'TASK_NOT_FOUND' | 'INVALID_TASK',
    message: string,
  ) {
    super(message);
    this.name = 'TaskError';
  }
}
