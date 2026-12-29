<script setup lang="ts">
import { computed } from 'vue'
// Only the memory control uses this diagram; the line follows its threshold.
const props=defineProps<{phase:number}>()
const trace=computed(()=>{
  const lines=[]
  for(let i=0;i<23;i++){
    const k=i/22
    let path=''
    for(let j=0;j<=55;j++){
      const u=j/55, a=u*Math.PI*2
      const x=5+u*100
      const y=26+k*28+Math.sin(1.4*a-k*1.4+props.phase)*(5+11*Math.sin(Math.PI*u))+Math.cos(a*.6)*8
      path+=(j?'L':'M')+x.toFixed(1)+' '+y.toFixed(1)
    }
    lines.push(path)
  }
  return lines.join('')
})
</script>
<template>
  <svg aria-hidden="true" viewBox="0 0 110 72" class="thread"><path :d="trace" fill="none" stroke="currentColor" stroke-width=".57"/></svg>
</template>
<style scoped>
.thread{pointer-events:none;opacity:.72;color:var(--pref-river);position:absolute;top:-9px;right:0;width:28%;height:65px;mask-image:linear-gradient(112deg,#0003,#000)}
@media(prefers-reduced-motion:no-preference){.thread path{animation:unwind .72s cubic-bezier(.18,.64,.33,1) backwards}}
@keyframes unwind{0%{stroke-dasharray:0 350;stroke-dashoffset:0}100%{stroke-dasharray:350 350;stroke-dashoffset:0}}
</style>