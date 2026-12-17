/** 统一任务 ID（C8）：发放与解析纯函数。
 *
 * 格式 `w1:task:<uuid>`：复用 C3 core/ids 的思路——`w1:` 版本前缀 + kind 前缀
 * + crypto.randomUUID()；不用引擎内单调计数（'inbox-N' 只在单个 engine 实例
 * 内唯一，跨实例/跨槽会撞），不用时间戳（同毫秒可撞）。发放是纯函数，
 * 不依赖 registry、不碰存储，同一进程内永不重复（UUID 碰撞概率可忽略，
 * registry 仍做防御性重发）。
 */
import type { TaskId } from './types';
import { secureUuid } from '../random/secure';

const TASK_ID_PATTERN = /^w1:task:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isTaskId(value: unknown): value is TaskId {
  return typeof value === 'string' && TASK_ID_PATTERN.test(value);
}

/** 发一个任务 ID。安全随机不可用时抛错，不退回 Math.random() 拼凑；非安全上下文用 getRandomValues 拼 UUID。 */
export function issueTaskId(): TaskId {
  const id = `w1:task:${secureUuid()}`;
  if (!isTaskId(id)) throw new Error('Invalid UUID from secure generator');
  return id;
}

/** 解析任务 ID：合法返回 { version, kind, uuid }，不合法返回 null（不抛错）。 */
export function parseTaskId(value: unknown): { version: 'w1'; kind: 'task'; uuid: string } | null {
  if (!isTaskId(value)) return null;
  return { version: 'w1', kind: 'task', uuid: value.slice('w1:task:'.length) };
}
