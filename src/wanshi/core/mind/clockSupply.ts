// MIND 权威世界时钟宿主供给缓存（REPORT-162）：161 把
// worldClock 透传链补到投影对账桥，但 App 从未供给，
// 生产时间块仍走自有 tick（159 登记的第二块表）。
// send() 是同步轮次快照、调用方依赖返回值，发送路径
// 不能 await IDB；故宿主在读档/切档/开关翻开/轮末
// 历史落盘后异步刷新本缓存，send 同步取快照供给。
//
// 口径（160 fail-closed）：未刷新/读失败/坏形状/分支
// 不符一律 snapshot=null，App 显式供给 null——投影只
// 缺时间块，绝不回退自有 tick 称到期。缓存按
// slotId+branchId 作用域隔离，别的槽/分支的时钟不
// 串供；同作用域旧刷新晚到不覆盖新结果（代际守卫）。
// 本层不读 IDB：reader 由宿主注入（storage 的
// readWorldClockForSlot），不编造时钟来源。
//
// REPORT-163 对抗探针补五面：clear 后代际号不得复用
// （清空前旧刷新晚到覆盖清空后新结果）；快照/reader
// 对象与缓存不共享引用（宿主串改不进缓存）；作用域键
// 精确编码不拼接碰撞、空白不归一；刷新在飞期间旧
// 时钟先失效（清空/导入同槽后 send 不拿上一局的表
// 冒充，只缺时间块）；anchor 坏形状整表拒绝。
import type { WorldClockState } from '../history/clock';

export interface MindClockScope {
  slotId: string;
  branchId: string;
}

export type MindClockReader = () => Promise<WorldClockState | null>;

export interface MindClockCache {
  /** 异步刷新某作用域时钟；失败/坏值落 null 不抛。
   * 刷新开始即失效旧读数，在飞期间快照恒 null。 */
  refresh(scope: MindClockScope, reader: MindClockReader): Promise<void>;
  /** 同步快照：无记录/已失效恒 null（显式供给面）。
   * 返回副本，改它不串改缓存。 */
  snapshot(scope: MindClockScope): WorldClockState | null;
  clear(): void;
}

// 精确编码：拼接分隔符会被含分隔符的 id 碰撞串供，
// trim 归一会把不同槽认成同槽（163）。id 原样为键，
// 空白 id 视为无作用域。
const scopeKey = (scope: MindClockScope | null | undefined): string => {
  const slotId = typeof scope?.slotId === 'string' ? scope.slotId : '';
  const branchId = typeof scope?.branchId === 'string'
    ? scope.branchId : '';
  return slotId.trim() && branchId.trim()
    ? JSON.stringify([slotId, branchId]) : '';
};

const validAnchor = (a: unknown): boolean => {
  if (!a || typeof a !== 'object' || Array.isArray(a)) return false;
  const o = a as Record<string, unknown>;
  return o.known === true
    ? typeof o.value === 'string'
    : o.known === false && typeof o.reason === 'string';
};

const validClockFor = (
  clock: unknown, branchId: string,
): clock is WorldClockState => {
  if (!clock || typeof clock !== 'object' || Array.isArray(clock))
    return false;
  const c = clock as Record<string, unknown>;
  return c.branchId === branchId
    && Number.isSafeInteger(c.revision) && (c.revision as number) >= 0
    && (c.elapsedTicks === null
      || (Number.isSafeInteger(c.elapsedTicks)
        && (c.elapsedTicks as number) >= 0))
    && validAnchor(c.anchor);
};

// 入缓存与出快照都复制：reader 返回对象/快照被宿主
// 改动不得串改缓存里的表（163）。
const cloneClock = (c: WorldClockState): WorldClockState => ({
  branchId: c.branchId,
  revision: c.revision,
  elapsedTicks: c.elapsedTicks,
  anchor: c.anchor.known
    ? { known: true, value: c.anchor.value }
    : { known: false, reason: c.anchor.reason },
});

export function createMindClockCache(): MindClockCache {
  const entries = new Map<string, WorldClockState | null>();
  const generations = new Map<string, number>();
  // 全局单调代际：clear 不重置计数，清空前在飞的旧
  // 刷新代际永远小于清空后的新刷新（163）。
  let nextGen = 0;
  return {
    async refresh(scope, reader) {
      const key = scopeKey(scope);
      if (!key || typeof reader !== 'function') return;
      const gen = ++nextGen;
      generations.set(key, gen);
      // 刷新在飞先失效旧读数：同槽清空/导入后 send
      // 不拿上一局的表冒充当前，宁可只缺时间块。
      entries.set(key, null);
      let clock: WorldClockState | null = null;
      try {
        const read = await reader();
        clock = validClockFor(read, scope.branchId)
          ? cloneClock(read) : null;
      } catch {
        clock = null;
      }
      // 同作用域已有更新的刷新在飞/完成：旧结果丢弃，
      // 不把时钟拨回旧读数。
      if (generations.get(key) !== gen) return;
      entries.set(key, clock);
    },
    snapshot(scope) {
      const key = scopeKey(scope);
      const hit = key ? entries.get(key) ?? null : null;
      return hit ? cloneClock(hit) : null;
    },
    clear() {
      entries.clear();
      // generations 保留：旧刷新回来时代际对不上当前
      // 记录（或已被新刷新覆盖），一律丢弃。
      generations.clear();
    },
  };
}
