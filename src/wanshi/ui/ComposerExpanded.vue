<script setup lang="ts">
import { computed, ref, watch, nextTick, onMounted } from 'vue';
import { X } from './icons';
import { createOverlayFocus, trapTabKey } from './focusTrap';

const props = defineProps<{
  open: boolean;
  value: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'update:value', value: string): void;
}>();

const textarea = ref<HTMLTextAreaElement | null>(null);
const panel = ref<HTMLElement | null>(null);
const overlayFocus = createOverlayFocus(() => panel.value);
// 展开和底栏编辑的是同一份草稿。沿用宿主的按槽保存、输入法和离页刷新，不在关闭时回写旧副本。
const draft = computed({
  get: () => props.value,
  set: (value: string) => emit('update:value', value),
});

watch(() => props.open, (open) => {
  if (open) nextTick(() => overlayFocus.activate(textarea.value));
}, { immediate: true });

function close() {
  emit('close');
  // 菜单项在打开弹层时已卸载，焦点回到同一界面的「更多工具」。
  overlayFocus.deactivate(panel.value?.closest('[data-wanshi]')?.querySelector<HTMLElement>('.pr-plus'));
}

function onKeyDown(e: KeyboardEvent) {
  // Esc 关闭
  if (e.key === 'Escape') {
    e.preventDefault();
    close();
  } else trapTabKey(e, panel.value);
  // 展开层内 Enter 换行不发送（用户在这里就是想多行编辑）
  // 不阻止默认行为，让 Enter 正常换行
}

onMounted(() => {
  if (props.open) {
    nextTick(() => {
      textarea.value?.focus();
    });
  }
});
</script>

<template>
  <Transition name="expanded-editor">
    <div v-if="props.open" class="expanded-editor-backdrop" @click.self="close">
      <div ref="panel" class="expanded-editor-panel" role="dialog" aria-modal="true" aria-label="编辑" @keydown="onKeyDown">
        <div class="expanded-editor-header">
          <span class="expanded-editor-title">编辑</span>
          <button type="button" class="expanded-editor-close" aria-label="关闭" @click="close">
            <X aria-hidden="true" />
          </button>
        </div>
        <textarea
          ref="textarea"
          v-model="draft"
          class="expanded-editor-textarea"
          placeholder="在这里编辑长文本…"
          ></textarea>
        <div class="expanded-editor-footer">
          <span class="expanded-editor-hint">Esc 关闭 · Enter 换行</span>
          <button type="button" class="expanded-editor-done" @click="close">完成</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
@layer components {

.expanded-editor-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.5);
  padding: var(--sp-3);
}

@media (max-width: 1023px) {
  .expanded-editor-backdrop {
    padding: 0;
  }
}

.expanded-editor-panel {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 800px;
  height: 80vh;
  background: var(--paper);
  border-radius: var(--r-3);
  box-shadow: var(--sh-4);
  overflow: hidden;
}

@media (max-width: 1023px) {
  .expanded-editor-panel {
    max-width: 100%;
    height: 100dvh;
    padding-bottom: env(safe-area-inset-bottom);
    border-radius: 0;
  }
}

.expanded-editor-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--sp-3) var(--sp-4);
  border-bottom: 1px solid var(--grey-2);
}

.expanded-editor-title {
  font-size: var(--fs-16);
  font-weight: 500;
  color: var(--ink);
}

.expanded-editor-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  padding: 0;
  background: transparent;
  border: 0;
  border-radius: var(--r-2);
  color: var(--grey-7);
  cursor: pointer;
  transition: background-color 0.15s ease;
}

.expanded-editor-close:hover {
  background: var(--grey-1);
  color: var(--ink);
}

.expanded-editor-close svg {
  width: 20px;
  height: 20px;
}

.expanded-editor-textarea {
  flex: 1;
  padding: var(--sp-4);
  font-family: inherit;
  font-size: var(--t-reading);
  line-height: 1.6;
  color: var(--ink);
  background: transparent;
  border: 0;
  resize: none;
  outline: none;
}

.expanded-editor-textarea::placeholder {
  color: var(--grey-5);
}

.expanded-editor-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--sp-3) var(--sp-4);
  border-top: 1px solid var(--grey-2);
}

.expanded-editor-hint {
  font-size: var(--t-sub);
  color: var(--grey-6);
}

.expanded-editor-done {
  padding: var(--sp-2) var(--sp-4);
  font-size: var(--fs-14);
  font-weight: 500;
  color: var(--surface);
  background: var(--accent);
  border: 0;
  border-radius: var(--r-2);
  cursor: pointer;
  transition: opacity 0.15s ease;
}

.expanded-editor-done:hover {
  opacity: 0.9;
}

.expanded-editor-done:active {
  opacity: 0.8;
}

/* 过渡动画 */
.expanded-editor-enter-active,
.expanded-editor-leave-active {
  transition: opacity 0.2s ease;
}

.expanded-editor-enter-active .expanded-editor-panel,
.expanded-editor-leave-active .expanded-editor-panel {
  transition: transform 0.24s var(--ease-out), opacity 0.2s ease;
}

.expanded-editor-enter-from,
.expanded-editor-leave-to {
  opacity: 0;
}

.expanded-editor-enter-from .expanded-editor-panel,
.expanded-editor-leave-to .expanded-editor-panel {
  transform: scale(0.98);
  opacity: 0;
}
@media (max-width: 640px) {
  .expanded-editor-enter-from .expanded-editor-panel,
  .expanded-editor-leave-to .expanded-editor-panel { transform: translateY(24px); }
}

.expanded-editor-enter-to,
.expanded-editor-leave-from {
  opacity: 1;
}

.expanded-editor-enter-to .expanded-editor-panel,
.expanded-editor-leave-from .expanded-editor-panel {
  transform: scale(1);
  opacity: 1;
}

}
</style>
