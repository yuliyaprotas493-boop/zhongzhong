/**
 * 滚动来源判定（D1）：区分「我们自己写的 scrollTop」与「外部滚动」。
 *
 * 外部滚动包括键盘（PageDown/方向键/空格）、滚动条拖拽、程序跳位
 * （scrollTop 赋值 / scrollTo）、触摸与滚轮。旧逻辑只认 touch/wheel 手势窗，
 * 其余滚动在程序窗（120ms）内被当成自写、不重捕获锚点，随后 updateViewport
 * 按旧锚点补偿，把视图拉回原位；平滑滚动动画还会被补偿写直接取消。
 *
 * 判定不靠时间窗猜：每次自写 scrollTop 都登记落点（expectedTop），
 * scroll 事件的实际位置与落点差超过容差，就必然不是我们写的那一下，
 * 一律按外部滚动处理（重捕获锚点、补偿让位到停稳后）。
 */

/** 自写落点容差（px）：亚像素取整 / 浏览器钳制的小偏差仍算自写。 */
export const SELF_SCROLL_TOLERANCE = 2;

export type FeedScrollOrigin = 'self' | 'external';

export function classifyFeedScroll(input: {
  scrollTop: number;
  /** 最近一次自写 scrollTop 的落点；从未自写过为 null。 */
  expectedTop: number | null;
  /** updateViewport 正在应用计划（自写进行中）。 */
  applying: boolean;
}): FeedScrollOrigin {
  // 桌面 P0 修订：applying 不再无条件判 self。updateViewport 几乎每帧都在跑，
  // 无条件 self 会把用户滚动（键盘/滚轮）整段吞掉：模式不翻 reading、回最新
  // 按钮不出现，随后吸底把视图拉回底部。只认落点：偏离落点超容差就是外部滚动，
  // 哪怕正赶上 applying。自写落点都经 markSelfScroll 登记，不靠 applying 猜。
  if (input.expectedTop !== null
    && Math.abs(input.scrollTop - input.expectedTop) <= SELF_SCROLL_TOLERANCE) return 'self';
  if (input.expectedTop === null && input.applying) return 'self';
  return 'external';
}

/**
 * 位置是否已漂移出自写落点（严格容差）。
 * 平滑滚动起步慢，首帧偏差可能 ≤ SELF_SCROLL_TOLERANCE 被事件判定吞掉；
 * 但只要位置动过，锚点补偿写 scrollTop 就会取消浏览器滚动动画，
 * 所以恢复/补偿前用这条更严的守卫：漂移即让位、按新位置重捕获。
 */
export function hasScrollDrift(scrollTop: number, expectedTop: number | null, tolerance = 0.5): boolean {
  return expectedTop !== null && Math.abs(scrollTop - expectedTop) > tolerance;
}

const SCROLL_KEYS = new Set([
  'PageDown', 'PageUp', 'Home', 'End',
  'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight',
  ' ', 'Spacebar',
]);

export function isScrollKey(key: string): boolean {
  return SCROLL_KEYS.has(key);
}

interface KeyTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
}

/**
 * 这一下按键会不会滚动叙事 feed。
 * 输入框/可编辑区里的按键是编辑，不是滚动；带 Ctrl/Meta/Alt 的是浏览器快捷键；
 * 空格落在按钮/链接上是激活控件，不是翻页。
 */
export function shouldTreatKeyAsFeedScroll(input: {
  key: string;
  target: KeyTargetLike | null;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): boolean {
  if (!isScrollKey(input.key)) return false;
  if (input.ctrlKey || input.metaKey || input.altKey) return false;
  const tag = input.target?.tagName?.toUpperCase();
  if (input.target?.isContentEditable) return false;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return false;
  if ((input.key === ' ' || input.key === 'Spacebar') && (tag === 'BUTTON' || tag === 'A')) return false;
  return true;
}

/**
 * 指针是不是落在 feed 的纵向滚动条槽里（clientWidth 不含滚动条，
 * offsetWidth 含；落点横坐标在两者之间即滚动条拖拽）。
 */
export function isScrollbarPointer(input: {
  xFromFeedLeft: number;
  clientWidth: number;
  offsetWidth: number;
}): boolean {
  return input.offsetWidth > input.clientWidth
    && input.xFromFeedLeft > input.clientWidth
    && input.xFromFeedLeft <= input.offsetWidth;
}
