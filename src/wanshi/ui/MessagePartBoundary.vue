<script setup lang="ts">
import {ref,onErrorCaptured,provide} from 'vue'
const props=defineProps<{archive?:boolean}>()
// Read-only presentation flag, never a source of state or submission authority.
provide('wanshi:archive', () => props.archive === true)
const failed=ref(false),attempt=ref(0)
onErrorCaptured((_err,_instance,info)=>{
  // Never replay event callbacks or component actions.
  // 生产构建 info 是 https://vuejs.org/error-reference/#runtime-1 这类 URL，dev 是文案；两种都认。
  if(!['render function','1','async component loader','13'].includes(info) && !/#runtime-(1|13)$/.test(info))return
  failed.value=true
  return false
})
</script>
<template>
  <button v-if="failed" class="u-btn" type="button" @click="attempt++;failed=false">重新加载此组件</button>
  <slot v-else :key="attempt"/>
</template>
