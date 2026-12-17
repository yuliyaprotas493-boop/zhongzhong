<script setup lang="ts">
import { defineAsyncComponent, onErrorCaptured, ref } from 'vue'
import type { ListeningState } from './listeningTypes'

defineProps<{ state: ListeningState }>()
defineEmits<{ toggle: []; previous: []; next: []; close: []; rate: [rate: number]; voice: [voiceId: string] }>();
const Scene = defineAsyncComponent(() => new Promise<typeof import('./ListeningScene.vue')>((resolve, reject) => {
  const timeout = setTimeout(() => reject(new Error('Listening scene took too long to open')), 3000)
  void import('./ListeningScene.vue').then(value => { clearTimeout(timeout); resolve(value) },
    error => { clearTimeout(timeout); reject(error) })
}))
const failed = ref(false)
onErrorCaptured(() => { failed.value = true; return false })
</script>
<template>
  <Suspense v-if="!failed">
    <Scene :state="state" @toggle="$emit('toggle')" @previous="$emit('previous')" @next="$emit('next')" @close="$emit('close')" @rate="$emit('rate', $event)" @voice="$emit('voice', $event)" />
    <template #fallback>
      <section class="rd-listen-fallback" aria-label="听书画面加载中">
        <p role="status">正在打开听书画面。</p>
        <button type="button" @click="$emit('close')">回到正文</button>
      </section>
    </template>
  </Suspense>
  <section v-else class="rd-listen-fallback" aria-label="无画面朗读">
    <h2>听书画面暂不可用</h2>
    <p>第 {{ state.paragraph }} / {{ state.total }} 段</p>
    <p>{{ state.error || '仍可使用朗读，或直接返回正文。' }}</p>
    <button type="button" :disabled="!state.canPrevious" @click="$emit('previous')">上一段</button>
    <button type="button" @click="$emit('toggle')">{{ state.phase === 'playing' ? '暂停' : state.phase === 'paused' ? '继续' : state.phase === 'loading' ? '取消朗读' : '播放' }}</button>
    <button type="button" :disabled="!state.canNext" @click="$emit('next')">下一段</button>
    <button type="button" @click="$emit('close')">回到正文</button>
  </section>
</template>
<style scoped>
.rd-listen-fallback{box-sizing:border-box;min-height:100%;padding:max(32px,env(safe-area-inset-top)) clamp(24px,8vw,110px)}
.rd-listen-fallback button{margin:.4em .8em .4em 0;padding:.65em;border:1px solid currentColor;color:inherit;background:none;border-radius:.35em}
.rd-listen-fallback button:disabled{opacity:.4}
</style>
