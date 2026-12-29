<script setup lang="ts">
// 【B05】应用内确认弹层：替代原生 confirm（内嵌 WebView 存在被拦截先例 App.vue:402-407，且应用内弹层样式可控、后果可明示、可自动化测试）。
// 复用全局 .overlay 遮罩与 CSS 变量；Esc / 点击遮罩 = 取消；danger 态确认键红色。
import { nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { createOverlayFocus, trapTabKey } from './focusTrap';
import type { SuspendedProsePreview } from '../core/kernel/turnSuspension';

const props = defineProps<{ open: boolean; title: string; body: string; confirmText?: string; danger?: boolean; prosePreview?: SuspendedProsePreview; recoveredInput?: string; confirmDisabled?: boolean }>();
const emit = defineEmits<{ (e: 'confirm'): void; (e: 'cancel'): void }>();

const rootEl = ref<HTMLElement | null>(null);
const cancelEl = ref<HTMLButtonElement | null>(null);
const overlayFocus = createOverlayFocus(() => rootEl.value);
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('cancel');
  else trapTabKey(e, rootEl.value);
}
watch(() => props.open, open => {
  if (open) {
    document.addEventListener('keydown', onKey, true);
    // 焦点进弹层（先落取消，危险确认不误触），原焦点记下待关时还回。
    void nextTick(() => overlayFocus.activate(cancelEl.value));
  } else {
    document.removeEventListener('keydown', onKey, true);
    overlayFocus.deactivate();
  }
}, { immediate: true });
onBeforeUnmount(() => document.removeEventListener('keydown', onKey, true));
</script>

<template>
  <div ref="rootEl" class="overlay" :class="{ open: props.open }" @click.self="emit('cancel')">
    <div class="confirm-dialog" :class="{ 'has-recovery-content': props.prosePreview || props.recoveredInput }" role="alertdialog" aria-modal="true" :aria-label="props.title">
      <h3 class="confirm-title">{{ props.title }}</h3>
      <div class="confirm-copy">
        <p class="confirm-body">{{ props.body }}</p>
        <aside v-if="props.prosePreview" class="interrupted-reading" aria-label="中断前的未定稿正文">
          <small>中断前的正文 · 未定稿</small>
          <p tabindex="0">{{ props.prosePreview.text }}</p>
          <small v-if="props.prosePreview.clipped">这里只保留了正文前段。</small>
        </aside>
        <details v-if="props.recoveredInput" class="interrupted-input">
          <summary tabindex="0">查看原指令</summary>
          <textarea :value="props.recoveredInput" readonly aria-label="原指令" />
        </details>
      </div>
      <div class="confirm-actions">
        <button ref="cancelEl" type="button" class="confirm-btn" @click="emit('cancel')">取消</button>
        <button
          type="button" class="confirm-btn" :class="props.danger ? 'confirm-danger' : 'confirm-ok'"
          :disabled="props.confirmDisabled" @click="emit('confirm')"
        >{{ props.confirmText || '确认' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
@layer components {

.confirm-dialog {
  position: absolute; left: 50%; top: 50%;
  transform: translate(-50%, -50%) scale(.95);
  transform-origin: center;
  opacity: 0;
  width: min(86vw, 340px);
  border: 1px solid var(--chat-frame, var(--grey-2)); border-radius: 16px;
  background: var(--chat-lift, var(--surface));
  padding: var(--sp-4) var(--sp-4);
  box-shadow: var(--zz-elev-canvas, var(--sh-4));
  transition: opacity 200ms var(--ease-out), transform var(--dur-pop) var(--spring-pop);
}
.overlay.open .confirm-dialog { transform: translate(-50%, -50%) scale(1); opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  .confirm-dialog { transition: none; }
  .confirm-btn { transition: none; }
  .confirm-btn:active { transform: none; }
}
.confirm-copy { display: contents; }
.confirm-dialog.has-recovery-content {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-block-size: calc(100vh - 24px);
  max-block-size: calc(100dvh - 24px);
}
.has-recovery-content > .confirm-copy {
  display: block;
  min-block-size: 0;
  overflow-y: auto;
  overscroll-behavior-y: contain;
}
.has-recovery-content > :is(.confirm-title, .confirm-actions) { flex: none; }
.confirm-title { margin: 0 0 var(--sp-2); font-size: var(--fs-14); color: var(--grey-9); letter-spacing: .05em; }
.confirm-body { margin: 0 0 var(--sp-3); font: var(--fs-14)/1.8 ui-sans-serif, system-ui, sans-serif; color: var(--grey-7); }
.interrupted-reading { margin: 0 0 var(--sp-3); padding-inline: .55rem; border-inline-start: 1px solid var(--grey-2); }
.interrupted-reading small { color: var(--grey-7); }
.interrupted-reading p { margin: .28em 0; max-block-size: min(8em, 24dvh); overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.interrupted-input { margin: 0 0 var(--sp-3); color: var(--grey-7); font-size: var(--fs-13); }
.interrupted-input textarea { box-sizing: border-box; width: 100%; min-height: 4em; max-height: 8em;
  padding: .4em; margin-top: .3em; color: var(--grey-9); background: transparent; border: 1px solid var(--grey-2); border-radius: 6px; resize: vertical; }
.confirm-actions { display: flex; gap: var(--sp-2); }
.confirm-btn {
  flex: 1; min-height: 44px; border-radius: 10px;
  border: 1px solid var(--chat-frame, var(--grey-2)); background: var(--chat-lift, var(--surface));
  box-shadow: var(--zz-elev-card);
  font: var(--fs-14) ui-sans-serif, system-ui, sans-serif;
  color: var(--chat-ink, var(--grey-7)); cursor: pointer;
  transition: transform 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease), color 150ms var(--zz-ease), border-color 150ms var(--zz-ease);
}
@media (hover: hover) {
  .confirm-btn:not(:disabled):hover { transform: translateY(-1px); box-shadow: var(--zz-elev-card-hover); border-color: var(--zz-line-strong, var(--grey-4)); }
}
.confirm-btn:not(:disabled):active { transform: translateY(1px); box-shadow: var(--zz-elev-recessed); color: var(--chat-ink, var(--grey-9)); }
.confirm-danger { color: var(--red); border-color: rgba(var(--red-rgb), .45); background: rgba(var(--red-rgb), .08); }
.confirm-ok { color: var(--chat-on-send, #fff); background: var(--chat-send, var(--ink)); border-color: transparent; box-shadow: var(--zz-elev-keycap); }
.confirm-ok:not(:disabled):active { box-shadow: var(--zz-elev-keycap-pressed); transform: translateY(1px); }
.confirm-btn:disabled { opacity: .52; cursor: default; }

}
</style>
