// 输入框偏好设置：Enter 行为
import { store } from './storage';

import { ENTER_PREF_KEY, initialEnterPreference, type EnterBehavior } from '../shell/useImeComposer'
export type { EnterBehavior }

/** 两个输入框共用：用户的选择优先；触屏键盘默认换行，以免选词时误发。 */
export function readEnterPreference(): EnterBehavior {
  return initialEnterPreference(store.get)
}

/** 保存 Enter 行为偏好 */
export function saveEnterPreference(behavior: EnterBehavior): boolean {
  try { return store.set(ENTER_PREF_KEY, behavior) }
  catch { return false }
}
