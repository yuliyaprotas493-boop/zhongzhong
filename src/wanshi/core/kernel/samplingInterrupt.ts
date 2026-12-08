// v1.3.95 第 14 项：采样中断只停工具、保住已采内容（Codex
// session/sampling_interrupt.rs 的移植）。
// 玩家点停止时，只取消工具、已采条目保留：两根取消 token——停工具一根、
// 停整轮一根。点停止默认只停工具，已写出的正文保住，本轮照常收尾保存；
// 再点一次才是整轮硬停。按 Codex 的机制搬：
// - SamplingInterrupt 归当前轮所有，随轮的终结事件发布而消亡；
// - register 只认同一轮（sub_id 对得上才登记），工具已取消时登记直接失败；
// - unregister 返回“有没有待处理的停止”：有就留着（不清除登记），没有才清除；
// - request：已登记时只取消工具 token（已请求过就直接返回，不重复动作）；
//   没登记时走整轮硬停（调用方提供的 abort 回调）；
// - Drop 时 finished token 跟着取消（这里是显式 dispose()）。
// 映射到我们的形状：Codex 的 CancellationToken 对应 AbortController；
// “已采条目保留”就是引擎已攒下的正文（raw）照常进收尾保存，不丢弃重来；
// “或落摘要”对应工具停后模型仍可在下一圈写正文——中断只拦工具，不拦采样。

/** 采样中断的启用门（Codex SamplingInterrupt::enabled 的游戏版）：
 * 只有本轮会调工具时才登记中断——纯正文轮没有工具可停，停止直接走整轮硬停，
 * 免得“点了停止却什么都没停住”。 */
export function samplingInterruptEnabled(hasTools: boolean): boolean {
  return hasTools;
}

/**
 * 一轮的采样中断：两根取消 token。
 * tools：只停工具（本批剩余调用不再执行，已执行的不受影响）；
 * finished：停整轮（随中断对象消亡而取消，兜底用）。
 */
export class SamplingInterrupt {
  private readonly toolsController = new AbortController();
  private readonly finishedController = new AbortController();
  private registered = false;

  /** 停工具的信号：工具执行循环在每次调用前查它。 */
  get toolsSignal(): AbortSignal {
    return this.toolsController.signal;
  }

  /** 停整轮的信号：整轮硬停时用。 */
  get finishedSignal(): AbortSignal {
    return this.finishedController.signal;
  }

  /** 是否已为本轮登记（第一次观察到工具调用项时登记）。 */
  get isRegistered(): boolean {
    return this.registered;
  }

  /** 是否已请求停工具。 */
  get isToolsStopRequested(): boolean {
    return this.toolsController.signal.aborted;
  }

  /** 是否已请求停整轮。 */
  get isFinishedStopRequested(): boolean {
    return this.finishedController.signal.aborted;
  }

  /**
   * 为本轮登记中断（Codex register：只认同一轮；工具已取消时登记失败）。
   * @returns 登记成功时 true；已登记过或工具已停时 false。
   */
  register(): boolean {
    if (this.registered) return false;
    if (this.toolsController.signal.aborted) return false;
    this.registered = true;
    return true;
  }

  /**
   * 释放一次未被中断的尝试（Codex unregister）：
   * 有待处理的工具停止时返回 true（登记留着，等着被认领）；
   * 没有时清除登记，返回 false。
   */
  unregister(): boolean {
    if (!this.registered) return false;
    if (this.isToolsStopRequested) return true;
    this.registered = false;
    return false;
  }

  /**
   * 请求中断（Codex request）：
   * 已登记时只取消工具 token——已请求过就直接返回 true，不重复动作；
   * 没登记时返回 false，调用方走整轮硬停。
   */
  requestToolsStop(): boolean {
    if (!this.registered) return false;
    if (this.toolsController.signal.aborted) return true;
    this.toolsController.abort();
    return true;
  }

  /** 整轮硬停：两根 token 一起取消。 */
  requestFullStop(): void {
    this.toolsController.abort();
    this.finishedController.abort();
  }

  /** 随轮消亡：finished token 跟着取消（Codex Drop 的游戏版）。 */
  dispose(): void {
    this.finishedController.abort();
  }
}
