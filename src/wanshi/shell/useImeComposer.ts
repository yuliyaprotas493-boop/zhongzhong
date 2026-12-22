// 前端壳 · 输入法组字与快捷键控制器（彻底防中文 IME 误发送）
import type { Ref } from 'vue';

export interface ImeComposerDeps {
  isComposing: Ref<boolean>;
  isImeComposing: (composing: boolean, e: KeyboardEvent) => boolean;
  enterPref: Ref<'send' | 'newline'>;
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
