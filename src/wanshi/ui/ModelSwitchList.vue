<script setup lang="ts">
import { computed } from 'vue';
import { Check } from 'lucide-vue-next';
import type { ApiModel, ApiProfile } from '../core/storage';
const props = defineProps<{ profile: ApiProfile; entries?: { profile: ApiProfile; model: ApiModel }[] }>();
const emit = defineEmits<{ select: [model: string]; 'open-settings': [] }>();
const models = computed(() => props.entries ? props.entries.map(entry => entry.model) : props.profile.models.filter(model => model.enabled));
</script>
<template>
  <div class="model-switch-list">
    <button v-for="model in models" :key="model.id" type="button" :class="{ selected: model.id === profile.model }" :aria-current="model.id === profile.model ? 'true' : undefined" @click="emit('select', model.id)">
      <span class="model-entry-name">{{ model.displayName || model.id }}<small v-if="model.contextWindow">上下文 {{ model.contextWindow }}</small></span><Check v-if="model.id === profile.model" :size="18" aria-hidden="true" />
    </button>
    <button v-if="!models.length" type="button" @click="emit('open-settings')">去设置里添加模型</button>
  </div>
</template>
