// 前端壳 · 输入法组字与快捷键控制器（彻底防中文 IME 误发送）
import type { Ref } from 'vue';

// The small first-paint home shell cannot import storage or the component registry.
export type EnterBehavior = 'send' | 'newline'
export const ENTER_PREF_KEY = 'wanshi.composer.enter-pref.v1'
export function initialEnterPreference(read: (key:string)=>string|null = key => localStorage.getItem(key)): EnterBehavior {
  try {
    const value = read(ENTER_PREF_KEY)
    if (value === 'newline' || value === 'send') return value
  } catch { /* device default */ }
  return typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches ? 'newline' : 'send'
}

/** 组件状态、事件原生 isComposing、keyCode 229 三路任一命中即组字中。 */
export function isImeComposing(composingState: boolean, event?: { isComposing?: boolean; keyCode?: number } | null): boolean {
  return composingState || event?.isComposing === true || event?.keyCode === 229
}

export interface ImeComposerDeps {
  isComposing: Ref<boolean>;
  isImeComposing: (composing: boolean, e: KeyboardEvent) => boolean;
  enterPref: Ref<EnterBehavior>;
  isWriting: () => boolean;
  closeWriting: () => void;
  onSend: () => void;
}

export function useImeComposer(deps: ImeComposerDeps) {
  function onCompositionStart() {
    deps.isComposing.value = true;
  }

  function onCompositionEnd() {
    deps.isComposing.value = false;
  }

  function handleImeKeyDown(e: KeyboardEvent): boolean {
    if (deps.isImeComposing(deps.isComposing.value, e)) return true;
    if (deps.isWriting() && e.key === 'Escape') {
      e.preventDefault();
      deps.closeWriting();
      return true;
    }
    if (e.key === 'Enter' && e.repeat) {
      e.preventDefault();
      return true;
    }
    if (e.key === 'Enter') {
      if (deps.enterPref.value === 'send') {
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          deps.onSend();
          return true;
        }
      } else {
        if (e.ctrlKey && !e.shiftKey && !e.metaKey && !e.altKey) {
          e.preventDefault();
          deps.onSend();
          return true;
        }
      }
    }
    return false;
  }

  return { onCompositionStart, onCompositionEnd, handleImeKeyDown };
}
