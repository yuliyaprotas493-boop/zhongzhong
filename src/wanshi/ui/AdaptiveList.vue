<script setup lang="ts" generic="T">
import {computed, ref, watch} from 'vue'
import {Search, ChevronDown, ChevronUp} from './icons'
const props = defineProps<{
  rows: readonly T[]
  name: string
  text: (row:T) => string
  identity: (row:T) => string
}>()
const query = ref('')
const normalize = (value:string) => value.normalize('NFKC').toLowerCase().trim()
const needle = computed(() => normalize(query.value))
const filtered = computed(() => needle.value
  ? props.rows.filter(row => normalize(props.text(row)).includes(needle.value))
  : props.rows)
// A short collection stays open. With long descriptions give the next section space too.
const first = computed(() => props.rows.length <= 6 ? 6 :
  props.rows.slice(0,4).some(r => props.text(r).length > 65) ? 3 : 5)
const extra = ref(0)
const limit = computed(() => first.value + extra.value)
const section = ref<HTMLElement>()
watch(needle, () => { extra.value = 0 })
function collapse() {
  extra.value = 0
  section.value?.scrollIntoView({block:'nearest'})
}
</script>
<template>
  <div ref="section" class="adaptive-list">
    <label v-if="rows.length > 8 || query" class="list-filter">
      <Search :size="17"/><input v-model="query" type="search" :aria-label="'搜索'+name" :placeholder="'搜索'+name">
      <span aria-live="polite">{{ filtered.length }} / {{ rows.length }}</span>
    </label>
    <slot v-for="row in filtered.slice(0,limit)" :key="identity(row)" :row="row" />
    <p v-if="!filtered.length" role="status">没有匹配的记录</p>
    <div v-if="filtered.length > first" class="list-actions">
      <button v-if="filtered.length > limit" type="button" @click="extra += 12">
        查看更多（剩余 {{ filtered.length-limit }}）<ChevronDown :size="16"/>
      </button>
      <button v-if="extra" type="button" @click="collapse">收起<ChevronUp :size="16"/></button>
    </div>
  </div>
</template>
<style scoped>
@layer components {

.adaptive-list{min-width:0;scroll-margin:64px 0 96px}
/* 增量展开之外再跳过离屏行布局绘制；带控件/浮层的行不跳，避免裁剪。 */
.adaptive-list>:not(.list-filter,.list-actions):not(:has(button,input,select,textarea,[aria-haspopup],[role="tooltip"])){content-visibility:auto;contain-intrinsic-size:auto var(--list-row-intrinsic)}
.list-filter,.list-actions,.list-actions button{display:flex;align-items:center;gap:8px}
.list-filter{background:#f6f3ec;color:#716657;border-radius:14px;padding:0 12px;margin:6px 0;font-size:var(--t-cap)}
.list-filter input{flex:1;min-width:0;height:44px;font-size:var(--t-reading);border:0;background:none;color:#17181a}
.list-actions{justify-content:space-between;flex-wrap:wrap}
.list-actions button{font-size:var(--t-sub);line-height:var(--t-sub-lh);min-height:44px;background:none;border:0;padding:0 4px;cursor:pointer;color:#464d59}
p{font-size:var(--t-sub);line-height:var(--t-sub-lh);text-align:center;color:#716657}

}
</style>
