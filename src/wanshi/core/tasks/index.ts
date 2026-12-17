/** C8 入口：统一任务 ID + 取消机制 + 存档作用域（第 18 模块最小实现）。 */
export { issueTaskId, isTaskId, parseTaskId } from './id';
export { TaskRegistry, TASKS_STORE_ID, DEFAULT_BRANCH_ID } from './registry';
export { TaskError } from './types';
export type {
  TaskId, TaskKind, TaskScope, TaskStatus, CancelReason, TaskRecord,
  CancelResult, WriteCheck, EngineCancellationPort,
} from './types';
export { KNOWN_TASK_KINDS, KNOWN_CANCEL_REASONS } from './types';
