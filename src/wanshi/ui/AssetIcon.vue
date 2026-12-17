<script setup lang="ts">
import { computed,ref,watch,onMounted,onBeforeUnmount } from 'vue';
import { iconMarkup,playAsset,stopAsset,type AssetIconName } from './assets/useanimations/icons';
const props=defineProps<{name:AssetIconName}>();
const el=ref<HTMLElement|null>(null);
const markup=computed(()=>iconMarkup(props.name));
let host:HTMLElement|null=null;
let media:MediaQueryList|null=null;
const play=()=>playAsset(el.value);
const stop=()=>stopAsset(el.value);
const onVisibility=()=>{if(document.hidden)stop();};
onMounted(()=>{host=el.value?.closest('button')??null;host?.addEventListener('click',play);media=window.matchMedia('(prefers-reduced-motion: reduce)');media.addEventListener?.('change',stop);document.addEventListener('visibilitychange',onVisibility);});
onBeforeUnmount(()=>{host?.removeEventListener('click',play);media?.removeEventListener?.('change',stop);document.removeEventListener('visibilitychange',onVisibility);stop();});
watch(()=>props.name,stop);
</script>
<template><span ref="el" class="ua-asset-wrap" aria-hidden="true" v-html="markup" /></template>
