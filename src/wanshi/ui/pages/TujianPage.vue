<script setup lang="ts">
// 图鉴标签页：与「更多 → 图鉴」抽屉同源（TujianBoard），头部照图鉴总览页预览的路数
import type { GameState } from '../../types';
import TujianBoard from '../TujianBoard.vue';
import '../theme/pages/tujian.css';
import '../theme/pages/more.css';
import '../theme/pb-r14.css';
import type { SidebarCategory } from '../../genui/art-policy/sidebar';

defineProps<{ state: GameState; focusCategory?: { category: SidebarCategory; revision: number } }>();
</script>

<template>
  <div class="page-pane tj-page">
    <TujianBoard :state="state" :focus-category="focusCategory" />
  </div>
</template>
