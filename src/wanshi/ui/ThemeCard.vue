<script setup lang="ts">
// 主题预览卡：一张卡即一页纸的缩影。卡壳统一半透纸面，只有卡内的预览样本随主题取色。
import type { Theme } from './theme/theme';

defineProps<{
  value: Theme;
  title: string;
  desc: string;
  paper: string;
  ink: string;
  accent: string;
  active: boolean;
}>();
defineEmits<{ pick: [value: Theme] }>();
</script>

<template>
  <label
    class="theme-card"
    :class="{ on: active }"
    :style="{ '--swatch-paper': paper, '--swatch-ink': ink, '--swatch-accent': accent }"
  >
    <input
      class="theme-radio"
      type="radio"
      name="themePick"
      :aria-label="title"
      :checked="active"
      @change="$emit('pick', value)"
    />
    <span class="theme-preview" aria-hidden="true">
      <span class="theme-preview-title">山门初启</span>
      <span class="theme-preview-rule"></span>
      <span class="theme-preview-line"></span>
      <span class="theme-preview-line short"></span>
      <span class="theme-preview-btn">开始新的人生</span>
    </span>
    <span class="theme-name">{{ title }}</span>
    <span class="theme-desc">{{ desc }}</span>
    <span v-if="active" class="theme-mark" aria-hidden="true">选</span>
  </label>
</template>

<style scoped>
.theme-card {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 12px;
  border: 1px solid rgba(var(--ink-rgb), .12);
  border-radius: 10px;
  background: rgba(var(--surface-rgb), .62);
  cursor: pointer;
  transition: border-color var(--dur-pop) var(--ease-out), transform var(--dur-press) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out), background-color var(--dur-pop) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .theme-card:hover {
    transform: translateY(-1px);
    border-color: rgba(var(--accent-rgb), .32);
    background: rgba(var(--surface-rgb), .78);
  }
}
.theme-card.on {
  border-color: rgba(var(--accent-rgb), .75);
  box-shadow: inset 0 0 0 1px rgba(var(--accent-rgb), .3);
  background: rgba(var(--surface-rgb), .78);
}
.theme-card:active { transform: translateY(1px); }
.theme-card:focus-within { outline: 2px solid rgba(var(--accent-rgb), .5); outline-offset: 2px; }
.theme-radio { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
.theme-preview {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 12px 14px;
  margin-bottom: 8px;
  border-radius: 6px;
  background: var(--swatch-paper);
}
.theme-preview-title {
  font: 14px/1.4 var(--serif);
  letter-spacing: .1em;
  color: var(--swatch-ink);
}
.theme-preview-rule { width: 32px; height: 2px; background: var(--swatch-accent); }
.theme-preview-line {
  height: 4px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--swatch-ink) 18%, transparent);
}
.theme-preview-line.short { width: 72%; }
.theme-preview-btn {
  margin-top: 6px;
  padding: 6px 0;
  text-align: center;
  border-radius: 5px;
  background: var(--swatch-accent);
  color: var(--swatch-paper);
  font: 9px/1.4 var(--sans);
  letter-spacing: .08em;
}
.theme-name {
  font: 15px/1.6 var(--serif);
  letter-spacing: .1em;
  color: var(--ink);
}
.theme-card.on .theme-name { color: var(--accent); }
.theme-desc { font: 10.5px/1.6 var(--sans); color: var(--faint); }
.theme-mark {
  position: absolute;
  top: 10px;
  right: 10px;
  width: 26px;
  height: 26px;
  display: grid;
  place-items: center;
  border: 1px solid rgba(var(--accent-rgb), .7);
  border-radius: 2px;
  background: rgba(var(--accent-rgb), .06);
  color: var(--accent);
  font: 14px/1 var(--serif);
}
@media (max-width: 899px) {
  .theme-card { padding: 10px; }
}
@media (prefers-reduced-motion: reduce) {
  .theme-card { transition: none; }
  .theme-card:hover, .theme-card:active { transform: none; }
}
</style>