/**
 * 跟随状态机纯逻辑：following/reading/navigating 状态转换
 *
 * 职责：根据滚动行为、距离、用户意图决定状态转换，不直接操作 DOM
 */

export type ScrollMode =
  | 'following'    // 跟随最新内容，自动滚到底
  | 'reading'      // 用户阅读中，锁定位置
  | 'navigating';  // 用户主动跳转（动画中）

export interface StateMachineContext {
  /** 当前模式 */
  mode: ScrollMode;
  /** 上次记录的 scrollTop */
  lastScrollTop: number;
  /** 距底部阈值（像素） */
  followThreshold: number;
}

export interface ScrollMetrics {
  /** 当前 scrollTop */
  scrollTop: number;
  /** 距底部距离（scrollHeight - clientHeight - scrollTop） */
  distanceFromBottom: number;
  /** 可滚动总距离（scrollHeight - clientHeight）；意图判定用，缺省未知。 */
  scrollableDistance?: number;
}

export interface StateTransition {
  /** 转换后的模式 */
  mode: ScrollMode;
  /** 是否显示回最新按钮 */
  showJumpButton: boolean;
  /** 是否需要捕获锚点（reading 模式进入时） */
  shouldCaptureAnchor: boolean;
  /** 是否需要清除锚点（following 模式进入时） */
  shouldClearAnchor: boolean;
}

/**
 * 计算用户滚动后的状态转换
 *
 * @param ctx 当前状态机上下文
 * @param metrics 当前滚动指标
 * @returns 转换结果
 */
export function transitionOnUserScroll(
  ctx: StateMachineContext,
  metrics: ScrollMetrics
): StateTransition {
  const { mode, lastScrollTop, followThreshold } = ctx;
  const { scrollTop, distanceFromBottom } = metrics;
  const delta = scrollTop - lastScrollTop;

  let nextMode = mode;
  let shouldCaptureAnchor = false;
  let shouldClearAnchor = false;

  // 状态转换规则
  if (delta < 0 && distanceFromBottom > 1) {
    // 上滑且不在底部 → reading
    if (mode !== 'reading') {
      nextMode = 'reading';
      shouldCaptureAnchor = true;
    }
  } else if (delta > 0 && distanceFromBottom < followThreshold) {
    // 下滑接近底部 → following
    if (mode !== 'following') {
      nextMode = 'following';
      shouldClearAnchor = true;
    }
  }

  // 回最新按钮显隐规则（桌面 P0 修订）：只要不在底部附近就出现，不分方向。
  // 旧的方向式规则（下滑藏起）会让玩家下滚途中失去回最新入口。
  const showJumpButton = distanceFromBottom > followThreshold;

  return {
    mode: nextMode,
    showJumpButton,
    shouldCaptureAnchor,
    shouldClearAnchor,
  };
}

/**
 * 计算点击回最新按钮后的状态转换
 *
 * @param ctx 当前状态机上下文
 * @returns 转换结果
 */
export function transitionOnJumpToBottom(
  ctx: StateMachineContext
): StateTransition {
  return {
    mode: 'navigating',
    showJumpButton: false,
    shouldCaptureAnchor: false,
    shouldClearAnchor: false,
  };
}

/**
 * 计算动画结束后的状态转换
 *
 * @param ctx 当前状态机上下文
 * @returns 转换结果
 */
export function transitionOnAnimationEnd(
  ctx: StateMachineContext
): StateTransition {
  return {
    mode: 'following',
    showJumpButton: false,
    shouldCaptureAnchor: false,
    shouldClearAnchor: true,
  };
}

/**
 * 计算内容高度变化后的状态转换
 *
 * @param ctx 当前状态机上下文
 * @param metrics 当前滚动指标
 * @returns 是否需要自动跳底（following 模式）
 */
export function shouldAutoJumpOnResize(
  ctx: StateMachineContext,
  metrics: ScrollMetrics
): boolean {
  // Following 模式才自动吸底
  return ctx.mode === 'following';
}

/**
 * 计算用户手势打断后的状态转换
 *
 * @param ctx 当前状态机上下文
 * @param metrics 当前滚动指标
 * @returns 转换结果
 */
export function transitionOnUserInterrupt(
  ctx: StateMachineContext,
  metrics: ScrollMetrics,
  direction = 0
): StateTransition {
  // 用户手势打断：navigating → reading，并捕获当前位置
  if (ctx.mode === 'navigating') {
    return {
      mode: 'reading',
      showJumpButton: metrics.distanceFromBottom > ctx.followThreshold,
      shouldCaptureAnchor: true,
      shouldClearAnchor: false,
    };
  }

  // 明确的上滚意图（滚轮上滚 / PageUp / Home / 方向键上）：意图一到就翻 reading，
  // 不等 scroll 事件——平滑滚动的 scroll 事件可能被自写判定吞掉，模式不翻就会被
  // 吸底逻辑拉回底部（桌面 P0：长篇上得去下不来）。锚点由调用方清掉后按新位置重捕获。
  if (direction < 0) {
    const scrollable = metrics.scrollableDistance ?? metrics.distanceFromBottom;
    return {
      mode: 'reading',
      showJumpButton: metrics.distanceFromBottom > ctx.followThreshold || scrollable > ctx.followThreshold,
      shouldCaptureAnchor: false,
      shouldClearAnchor: true,
    };
  }

  // 其他状态不变，但刷新按钮状态：不在底部附近就给回最新入口。
  return {
    mode: ctx.mode,
    showJumpButton: metrics.distanceFromBottom > ctx.followThreshold,
    shouldCaptureAnchor: false,
    shouldClearAnchor: false,
  };
}
