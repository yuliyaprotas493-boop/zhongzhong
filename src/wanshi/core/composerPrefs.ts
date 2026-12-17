// 输入框偏好设置：Enter 行为
import { store } from './storage';

const ENTER_PREF_KEY = 'wanshi.composer.enter-pref.v1';

export type EnterBehavior = 'send' | 'newline';

/** 读取 Enter 行为偏好（默认 'send'） */
export function readEnterPreference(): EnterBehavior {
  try {
    const value = store.get(ENTER_PREF_KEY);
    return value === 'newline' ? 'newline' : 'send';
  } catch {
    return 'send';
  }
}

/** 保存 Enter 行为偏好 */
export function saveEnterPreference(behavior: EnterBehavior): void {
  try {
    store.set(ENTER_PREF_KEY, behavior);
  } catch {
    // 静默失败
  }
}
