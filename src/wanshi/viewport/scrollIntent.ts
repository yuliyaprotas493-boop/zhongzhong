const SCROLL_KEYS = new Set([
  'PageDown', 'PageUp', 'Home', 'End',
  'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight',
  ' ', 'Spacebar',
]);

function isScrollKey(key: string): boolean {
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
