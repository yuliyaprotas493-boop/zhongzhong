<script setup lang="ts">
// 五维雷达图（A05）：从 BlockRenderer 终局雷达提取共用；标签改用 STAT_META 中文名
// （原实现标签直接显示英文 key，属移植遗留缺陷，抽取时一并修复）。零依赖纯 SVG。
import { computed } from 'vue';
import { BASE_STATS, STAT_META } from '../text/statsMeta';

const props = defineProps<{ stats?: Record<string, number> }>();

const svg = computed(() => {
  const st = props.stats || (BASE_STATS as Record<string, number>);
  const keys = Object.keys(BASE_STATS);
  const labels = STAT_META as unknown as Record<string, [string, string]>;
  const cx = 110, cy = 106, R = 76;
  const pt = (i: number, r: number) => {
    const a = (-90 + i * 72) * Math.PI / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  const ring = (r: number) => keys.map((_, i) => pt(i, r).map(n => n.toFixed(1)).join(',')).join(' ');
  let s = '';
  for (const f of [0.25, 0.5, 0.75, 1]) s += `<polygon points="${ring(R * f)}" fill="none" style="stroke:rgba(var(--accent-rgb),.28)" stroke-width="1"/>`;
  keys.forEach((_, i) => { const [x, y] = pt(i, R); s += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" style="stroke:rgba(var(--accent-rgb),.28)" stroke-width="1"/>`; });
  const pts = keys.map((k, i) => pt(i, R * Math.max(0, Math.min(100, st[k] ?? 0)) / 100).map(n => n.toFixed(1)).join(',')).join(' ');
  s += `<polygon points="${pts}" style="fill:rgba(var(--accent-rgb),.14);stroke:rgba(var(--accent-rgb),.72)" stroke-width="1.6"/>`;
  keys.forEach((k, i) => {
    const [x, y] = pt(i, R + 15);
    const label = labels[k]?.[0] || k;
    s += `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-size="10" style="fill:var(--text-3)" font-family="ui-sans-serif,system-ui,sans-serif">${label}</text>`;
  });
  return s;
});
</script>

<template>
  <svg viewBox="0 0 220 212" role="img" aria-label="五维雷达图" v-html="svg"></svg>
</template>
