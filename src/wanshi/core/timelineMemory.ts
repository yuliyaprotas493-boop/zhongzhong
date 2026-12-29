// REPORT-253：跨界继承事实帽 24，超帽丢最旧此前静默。
// 合并单源：去重后超帽计数累加落档（trimmedMemory），
// 只报数不报被裁内容；恰帽/去重不产生新字段。
// 坏计数（非安全正整数）按 0 不猜数，与 trimmedEvents 同口径。
import { storyMemories } from './storyDetails';

export const TIMELINE_MEMORY_CAP = 24;

export function validTrimmedMemory(value: unknown): number {
  return Number.isSafeInteger(value) && (value as number) > 0 ? (value as number) : 0;
}

export function mergeTimelineMemory(
  previous: readonly string[],
  added: readonly string[],
  previousTrimmed?: unknown,
): { memory: string[]; trimmedMemory?: number } {
  const unique = storyMemories([...previous, ...added]);
  const droppedNow = Math.max(0, unique.length - TIMELINE_MEMORY_CAP);
  const trimmed = validTrimmedMemory(previousTrimmed) + droppedNow;
  return {
    memory: droppedNow ? unique.slice(-TIMELINE_MEMORY_CAP) : unique,
    ...(trimmed > 0 ? { trimmedMemory: trimmed } : {}),
  };
}
