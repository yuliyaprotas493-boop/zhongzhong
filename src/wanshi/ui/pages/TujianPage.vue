<script setup lang="ts">
// The conversation shell supplies the single title and back action.
import type { GameState } from '../../types';
import type { SceneSource } from '../../core/sceneSearch'
import TujianBoard from '../TujianBoard.vue';
import '../theme/pages/tujian.css';
import '../theme/pages/more.css';
import '../theme/pb-r14.css';
import type { SidebarCategory } from '../../genui/art-policy/sidebar';

defineEmits<{ select: [view: 'now'|'notes'|'catalog']; settings: []; locate:[source:SceneSource]; quote:[index:number,line:string] }>();
defineProps<{ state: GameState; focusCategory?: { category: SidebarCategory|'全部'; name?:string; revision: number } }>();
</script>

<template>
  <div class="page-pane ed-world ed-catalog">
    <TujianBoard @locate="$emit('locate',$event)" @quote="(i,line)=>$emit('quote',i,line)" :state="state" :focus-category="focusCategory" />
  </div>
</template>
