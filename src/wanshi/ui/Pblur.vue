<script setup lang="ts">
const props = withDefaults(defineProps<{ height?: number; maxBlur?: number; layers?: number; top?: number }>(),
  { height: 140, maxBlur: 16, layers: 6, top: 0 });
const step = 100 / props.layers;
const layer = (i: number) => {
  const end = 100 - i * step, solid = Math.max(0, end - step * 2);
  return { backdropFilter: `blur(${props.maxBlur / 2 ** (props.layers - 1 - i)}px)`,
           WebkitBackdropFilter: `blur(${props.maxBlur / 2 ** (props.layers - 1 - i)}px)`,
           maskImage: `linear-gradient(#000 ${solid}%, transparent ${end}%)`,
           WebkitMaskImage: `linear-gradient(#000 ${solid}%, transparent ${end}%)` };
};
</script>

<template>
  <div class="pblur" :style="{ height: height + 'px', top: top + 'px' }" aria-hidden="true">
    <div v-for="i in layers" :key="i" class="layer" :style="layer(i - 1)" />
    <div class="fade" />
  </div>
</template>

<style scoped>
.pblur { position:absolute; inset:0 0 auto; z-index:1; pointer-events:none; --bg: var(--paper) }
.layer, .fade { position:absolute; inset:0 }
.fade { background: linear-gradient(var(--bg), transparent) }
</style>
