/** 任务台账（C8，第 18 模块）：注册 / 启动 / 取消 / 写门 / 作用域核对。
 *
 * 一个 registry 绑定一个属主作用域（当前载入的槽的信封：storeId/slotId/branchId）。
 * 跨槽的任务在 register() 时就被拒绝——TaskError(SCOPE_MISMATCH)，不创建
 * 记录、不分配控制器、不留半截状态。多槽宿主每槽一个 registry；registry
 * 之间不共享任务 ID（任务 ID 全局唯一，但只在它注册的那个 registry 里可查）。
 *
 * 取消是真的停：每个任务有自己的 AbortController；cancel() 先 abort 控制器
 * （在途的 fetch/流监听到 signal 立即停），再把状态记为 cancelled、记原因
 * 与时间、通知监听者。只改状态位、不 abort 控制器的做法在本文件里不存在。
 *
 * 写门：checkWrite()/guardWrite() 只放行 status 为 running 的已注册任务。
 * 已取消、未启动、已结束、未注册的任务写一律拒绝，guardWrite 不执行写回调。
 * 门的执行点在 registry 里；engine 何时调门是下一波接线（engine.ts 本波只读）。
 */
import { issueTaskId, isTaskId } from './id';
import {
  TaskError,
  type CancelReason, type CancelResult, type EngineCancellationPort, type TaskId,
  type TaskKind, type TaskRecord, type TaskScope, type TaskStatus, type WriteCheck,
} from './types';

/** 库常量：唯一 storeId（与 core/saveIdb.ts 的 STORE_ID 同值，本波不 import
 * saveIdb——tasks 层不碰存储，只认这个常量；两处值若漂移，测试会先抓到）。 */
export const TASKS_STORE_ID = 'wanshi';
/** 旧槽分支默认值（与 C1 槽信封一致：旧槽迁移时 branchId 填 'main'）。 */
export const DEFAULT_BRANCH_ID = 'main';

interface MutableTaskRecord {
  id: TaskId;
  kind: TaskKind;
  scope: TaskScope;
  status: TaskStatus;
  cancelReason: CancelReason | null;
  createdAtMs: number;
  startedAtMs: number | null;
  endedAtMs: number | null;
  cancelledAtMs: number | null;
  error: string | null;
  controller: AbortController;
  listeners: Set<(result: CancelResult) => void>;
  lastCancelResult: CancelResult | null;
}

function freezeRecord(rec: MutableTaskRecord): TaskRecord {
  return Object.freeze({
    id: rec.id,
    kind: rec.kind,
    scope: { ...rec.scope },
    status: rec.status,
    cancelReason: rec.cancelReason,
    createdAtMs: rec.createdAtMs,
    startedAtMs: rec.startedAtMs,
    endedAtMs: rec.endedAtMs,
    cancelledAtMs: rec.cancelledAtMs,
    error: rec.error,
  });
}

function sameScope(a: TaskScope, b: TaskScope): boolean {
  return a.storeId === b.storeId && a.slotId === b.slotId && a.branchId === b.branchId;
}

export class TaskRegistry implements EngineCancellationPort {
  private readonly ownerScope: TaskScope;
  private readonly tasks = new Map<TaskId, MutableTaskRecord>();

  /** ownerScope：当前载入槽的信封。slotId 为空 = 没有载入的槽，建 registry
   * 即抛错（没有属主的台账不接受任何任务）；branchId 为空按 'main' 归一化。 */
  constructor(ownerScope: TaskScope) {
    if (ownerScope.storeId !== TASKS_STORE_ID) {
      throw new TaskError('SCOPE_MISMATCH', `TaskRegistry owner storeId must be '${TASKS_STORE_ID}', got '${ownerScope.storeId}'`);
    }
    if (typeof ownerScope.slotId !== 'string' || !ownerScope.slotId.trim()) {
      throw new TaskError('SCOPE_MISMATCH', 'TaskRegistry needs an owner slotId; a registry without a loaded slot accepts no tasks');
    }
    this.ownerScope = {
      storeId: ownerScope.storeId,
      slotId: ownerScope.slotId,
      branchId: ownerScope.branchId ?? DEFAULT_BRANCH_ID,
    };
  }

  get scope(): TaskScope {
    return { ...this.ownerScope };
  }

  /** 注册一个任务：scope 须与属主完全一致，否则 TaskError(SCOPE_MISMATCH)，
   * 任务不存在、不进台账。kind 须为非空字符串。返回冻结的台账记录。 */
  register(scope: TaskScope, kind: TaskKind): TaskRecord {
    if (typeof kind !== 'string' || !kind.trim()) {
      throw new TaskError('INVALID_TASK', 'task kind must be a non-empty string');
    }
    const resolved: TaskScope = {
      storeId: scope.storeId,
      slotId: scope.slotId,
      branchId: scope.branchId ?? DEFAULT_BRANCH_ID,
    };
    if (!sameScope(resolved, this.ownerScope)) {
      throw new TaskError(
        'SCOPE_MISMATCH',
        `refused cross-slot task registration: task scope ${resolved.storeId}/${resolved.slotId}/${resolved.branchId} `
        + `does not match registry owner ${this.ownerScope.storeId}/${this.ownerScope.slotId}/${this.ownerScope.branchId}`,
      );
    }
    let id = issueTaskId();
    while (this.tasks.has(id)) id = issueTaskId(); // 防御性重发：UUID 碰撞时不覆盖旧任务
    const rec: MutableTaskRecord = {
      id,
      kind,
      scope: resolved,
      status: 'pending',
      cancelReason: null,
      createdAtMs: Date.now(),
      startedAtMs: null,
      endedAtMs: null,
      cancelledAtMs: null,
      error: null,
      controller: new AbortController(),
      listeners: new Set(),
      lastCancelResult: null,
    };
    this.tasks.set(id, rec);
    return freezeRecord(rec);
  }

  /** 按 ID 查台账：返回冻结快照；查无返回 undefined（不抛错，供“对应关系可查”）。 */
  lookup(taskId: TaskId): TaskRecord | undefined {
    const rec = this.tasks.get(taskId);
    return rec ? freezeRecord(rec) : undefined;
  }

  /** 本 registry 里的全部任务（冻结快照数组）。 */
  list(): TaskRecord[] {
    return [...this.tasks.values()].map(freezeRecord);
  }

  /** 仍在跑的任务（pending + running）：取消/接线时先看这张表。 */
  activeTasks(): TaskRecord[] {
    return this.list().filter(t => t.status === 'pending' || t.status === 'running');
  }

  /** 启动：仅 pending 可启动；已启动/已结束的再次 start 返回当前记录，不改状态、不抛错。 */
  start(taskId: TaskId): TaskRecord {
    const rec = this.require(taskId);
    if (rec.status === 'pending') {
      rec.status = 'running';
      rec.startedAtMs = Date.now();
    }
    return freezeRecord(rec);
  }

  /** 正常结束：仅 running 可结束；其他状态返回当前记录，不改状态。 */
  complete(taskId: TaskId): TaskRecord {
    const rec = this.require(taskId);
    if (rec.status === 'running') {
      rec.status = 'done';
      rec.endedAtMs = Date.now();
    }
    return freezeRecord(rec);
  }

  /** 失败结束：仅 running 可标失败；其他状态返回当前记录，不改状态。 */
  fail(taskId: TaskId, error: string): TaskRecord {
    const rec = this.require(taskId);
    if (rec.status === 'running') {
      rec.status = 'failed';
      rec.endedAtMs = Date.now();
      rec.error = error;
    }
    return freezeRecord(rec);
  }

  /**
   * 取消：先 abort 该任务自己的 AbortController（真的停），再记 cancelled。
   * 幂等：重复取消返回第一次的 CancelResult（同一 reason、同一 cancelledAtMs），
   * 不报错、不重复 abort、不重复通知。已 done/failed 的取消返回 already-finished，
   * 状态不动。未注册的 ID 抛 TaskError(TASK_NOT_FOUND)。
   */
  cancel(taskId: TaskId, reason: CancelReason): CancelResult {
    const rec = this.require(taskId);
    if (rec.status === 'cancelled' && rec.lastCancelResult) {
      return rec.lastCancelResult;
    }
    if (rec.status === 'done' || rec.status === 'failed') {
      return {
        cancelled: false, id: taskId, status: rec.status,
        reason: rec.cancelReason, cancelledAtMs: rec.cancelledAtMs, note: 'already-finished',
      };
    }
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new TaskError('INVALID_TASK', 'cancel reason must be a non-empty string');
    }
    // 真的停：先 abort 控制器，在途工作监听到 signal 立即停；再记状态。
    rec.controller.abort(reason);
    const now = Date.now();
    rec.status = 'cancelled';
    rec.cancelReason = reason;
    rec.cancelledAtMs = now;
    rec.endedAtMs = now;
    const result: CancelResult = {
      cancelled: true, id: taskId, status: 'cancelled',
      reason, cancelledAtMs: now, note: 'cancelled-now',
    };
    rec.lastCancelResult = result;
    for (const listener of [...rec.listeners]) {
      try { listener(result); } catch { /* 监听者抛错不影响取消本身 */ }
    }
    return result;
  }

  /** 该任务的取消信号：在途异步工作（fetch/流）监听它；cancel() 会触发它。 */
  signalFor(taskId: TaskId): AbortSignal {
    return this.require(taskId).controller.signal;
  }

  /** 取消监听：取消到达时通知一次；已取消的任务上监听立即触发一次（带原结果）。 */
  onCancel(taskId: TaskId, listener: (result: CancelResult) => void): () => void {
    const rec = this.require(taskId);
    if (rec.status === 'cancelled' && rec.lastCancelResult) {
      listener(rec.lastCancelResult);
      return () => undefined;
    }
    rec.listeners.add(listener);
    return () => { rec.listeners.delete(listener); };
  }

  /**
   * 写门：只放行 status 为 running 的已注册任务。未注册 → TASK_NOT_FOUND；
   * 已取消 → TASK_CANCELLED；pending/done/failed → TASK_NOT_RUNNING。
   * 引擎接线点：提交权威状态前先调它（本波只提供门，不改 engine）。
   */
  checkWrite(taskId: TaskId): WriteCheck {
    const rec = this.tasks.get(taskId);
    if (!rec) return { ok: false, id: taskId, code: 'TASK_NOT_FOUND', details: `task ${taskId} is not registered in this registry` };
    if (rec.status === 'cancelled') {
      return { ok: false, id: taskId, code: 'TASK_CANCELLED', details: `task ${taskId} was cancelled (${rec.cancelReason ?? 'no reason'}); it must not write authoritative state` };
    }
    if (rec.status !== 'running') {
      return { ok: false, id: taskId, code: 'TASK_NOT_RUNNING', details: `task ${taskId} is ${rec.status}; only a running task may write` };
    }
    return { ok: true, id: taskId };
  }

  /** 写门执行版：门通过才执行 write() 并返回其结果；门不通过不执行 write()，
   * 返回拒绝。写回调的返回值原样返回，抛错原样抛出（门不管写本身的对错）。 */
  guardWrite<T>(taskId: TaskId, write: () => T): WriteCheck | { ok: true; id: TaskId; value: T } {
    const check = this.checkWrite(taskId);
    if (!check.ok) return check;
    return { ok: true, id: taskId, value: write() };
  }

  /** 作用域核对：任务的注册 scope 与目标 scope 是否完全一致（写前二次核对用；
   * 注册时已拦过一次，这里是给调用方在写目标槽之前再确认一次）。 */
  matchesScope(taskId: TaskId, scope: TaskScope): boolean {
    const rec = this.require(taskId);
    const resolved: TaskScope = {
      storeId: scope.storeId,
      slotId: scope.slotId,
      branchId: scope.branchId ?? DEFAULT_BRANCH_ID,
    };
    return sameScope(rec.scope, resolved);
  }

  /** 任务 ID 与槽身份的对应关系：id → scope；未注册返回 undefined。 */
  scopeOf(taskId: TaskId): TaskScope | undefined {
    const rec = this.tasks.get(taskId);
    return rec ? { ...rec.scope } : undefined;
  }

  private require(taskId: TaskId): MutableTaskRecord {
    if (!isTaskId(taskId)) {
      throw new TaskError('INVALID_TASK', `not a task id: ${String(taskId)}`);
    }
    const rec = this.tasks.get(taskId);
    if (!rec) throw new TaskError('TASK_NOT_FOUND', `task ${taskId} is not registered in this registry`);
    return rec;
  }
}
