<script setup lang="ts">
// 【B05】应用内确认弹层：替代原生 confirm（内嵌 WebView 存在被拦截先例 App.vue:402-407，且应用内弹层样式可控、后果可明示、可自动化测试）。
// 复用全局 .overlay 遮罩与 CSS 变量；Esc / 点击遮罩 = 取消；danger 态确认键红色。
import { onBeforeUnmount, watch } from 'vue';

const props = defineProps<{ open: boolean; title: string; body: string; confirmText?: string; danger?: boolean }>();
const emit = defineEmits<{ (e: 'confirm'): void; (e: 'cancel'): void }>();

function onKey(e: KeyboardEvent) { if (e.key === 'Escape') emit('cancel'); }
watch(() => props.open, open => {
  if (open) document.addEventListener('keydown', onKey);
  else document.removeEventListener('keydown', onKey);
});
onBeforeUnmount(() => document.removeEventListener('keydown', onKey));
</script>

<template>
  <div class="overlay" :class="{ open: props.open }" @click.self="emit('cancel')">
    <div class="confirm-dialog" role="alertdialog" aria-modal="true" :aria-label="props.title">
      <h3 class="confirm-title">{{ props.title }}</h3>
      <p class="confirm-body">{{ props.body }}</p>
      <div class="confirm-actions">
        <button type="button" class="confirm-btn" @click="emit('cancel')">取消</button>
        <button
          type="button" class="confirm-btn" :class="props.danger ? 'confirm-danger' : 'confirm-ok'"
          @click="emit('confirm')"
        >{{ props.confirmText || '确认' }}</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.confirm-dialog {
  position: absolute; left: 50%; top: 50%;
  transform: translate(-50%, -50%) scale(.95);
  transform-origin: center;
  opacity: 0;
  width: min(86vw, 340px);
  border: 1px solid var(--grey-2); border-radius: 12px;
  background: var(--surface);
  padding: var(--sp-4) var(--sp-4);
  box-shadow: var(--sh-4);
  transition: opacity var(--dur-modal) var(--ease-out), transform var(--dur-modal) var(--ease-out);
}
.overlay.open .confirm-dialog { transform: translate(-50%, -50%) scale(1); opacity: 1; }
@media (prefers-reduced-motion: reduce) {
  .confirm-dialog { transition: none; }
  .confirm-btn { transition: none; }
  .confirm-btn:active { transform: none; }
}
.confirm-title { margin: 0 0 var(--sp-2); font-size: var(--fs-14); color: var(--grey-9); letter-spacing: .05em; }
.confirm-body { margin: 0 0 var(--sp-3); font: var(--fs-14)/1.8 ui-sans-serif, system-ui, sans-serif; color: var(--grey-7); }
.confirm-actions { display: flex; gap: var(--sp-2); }
.confirm-btn {
  flex: 1; min-height: 44px; border-radius: 9px;
  border: 1px solid var(--grey-2); background: transparent;
  font: var(--fs-14) ui-sans-serif, system-ui, sans-serif;
  color: var(--grey-7); cursor: pointer;
  transition: transform var(--dur-press) var(--ease-out), color var(--dur-press) var(--ease-out);
}
.confirm-btn:active { transform: scale(.97); color: var(--grey-9); }
.confirm-danger { color: var(--red); border-color: rgba(var(--red-rgb), .45); background: rgba(var(--red-rgb), .08); }
.confirm-ok { color: var(--accent); border-color: rgba(var(--accent-rgb), .5); }
</style>
