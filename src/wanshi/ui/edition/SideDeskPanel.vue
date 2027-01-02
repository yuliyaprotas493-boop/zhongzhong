<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { GameState } from '../../types'
import { activeSlot } from '../../core/storage'
import { deskKey } from '../../core/storySeed'
import { deskState, type Desk } from '../../core/seedStore'
import { discuss, setPreference } from '../../core/seedDiscussion'
import { providers } from '../../core/seedServices'
import { X } from '../icons'
import StoryComposer from './StoryComposer.vue'

const props = defineProps<{
  state: GameState
  open: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const desk = ref<Desk>({ history: [], adopted: [] })
const question = ref('')
const asking = ref(false)
const askError = ref('')
let abortCtrl: AbortController | undefined

const slotId = computed(() => activeSlot()?.id ?? '')
const branchId = computed(() => activeSlot()?.branchId ?? '')
const currentKey = computed(() => deskKey(slotId.value, branchId.value, props.state))
const helperReady = computed(() => Boolean(providers()))

async function loadDesk() {
  if (!slotId.value) {
    desk.value = { history: [], adopted: [] }
    return
  }
  desk.value = await deskState(currentKey.value).catch(() => ({ history: [], adopted: [] }))
}

function stopAsk() {
  abortCtrl?.abort()
  asking.value = false
}

async function send() {
  const q = question.value.trim()
  if (!q || asking.value) return
  if (!helperReady.value) {
    askError.value = '请先在设置中启用「种子辅助」接口'
    return
  }
  askError.value = ''
  asking.value = true
  abortCtrl?.abort()
  abortCtrl = new AbortController()
  try {
    desk.value = await discuss(currentKey.value, props.state, q, abortCtrl.signal)
    question.value = ''
  } catch (err) {
    if (!abortCtrl.signal.aborted) {
      askError.value = (err as Error)?.message === 'helper' ? '请输入有效内容' : '请求未完成，请稍后重试'
    }
  } finally {
    asking.value = false
  }
}

async function adopt(id: string, text: string) {
  desk.value = await setPreference(currentKey.value, id, text)
}

async function withdraw(id: string) {
  desk.value = await setPreference(currentKey.value, id, '')
}

watch(
  () => [props.open, slotId.value, branchId.value, props.state.timeline?.iteration] as const,
  ([isOpen]) => {
    if (isOpen) void loadDesk()
  },
  { immediate: true },
)

watch(
  () => [slotId.value, branchId.value].join('/'),
  () => {
    stopAsk()
    askError.value = ''
    void loadDesk()
  },
)

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && props.open) emit('close')
}

if (typeof window !== 'undefined') window.addEventListener('keydown', onKeydown)

onBeforeUnmount(() => {
  if (typeof window !== 'undefined') window.removeEventListener('keydown', onKeydown)
  stopAsk()
})
</script>

<template>
  <!-- Sits at z-index 2 BELOW the shared topbar & center SeedAperture so chrome stays rock-steady during switch. -->
  <Transition name="side-swap">
    <section v-if="open" class="side-chat-view" aria-label="场外讨论">
      <div class="side-chat-feed">
        <div class="side-chat-inner">
          <div v-if="desk.adopted.length" class="side-adopted-bar">
            <div v-for="p in desk.adopted" :key="p.id" class="side-adopted-pill">
              <span>{{ p.text }}</span>
              <button type="button" aria-label="撤回偏好" @click="withdraw(p.id)"><X /></button>
            </div>
          </div>

          <div v-if="!desk.history.length" class="side-chat-empty">
            <p v-if="helperReady">场外聊聊剧情、人物或偏好，随时切回故事。</p>
            <p v-else>尚未启用「种子辅助」接口。</p>
          </div>

          <template v-for="row in desk.history" :key="row.id">
            <div class="side-msg-user">{{ row.question }}</div>
            <div class="side-msg-assistant">
              <p>{{ row.answer }}</p>
              <button
                v-if="!desk.adopted.some((x) => x.id === row.id)"
                type="button"
                class="side-adopt-link"
                @click="adopt(row.id, row.question)"
              >采纳为偏好</button>
            </div>
          </template>
        </div>
      </div>

      <div class="action-strip">
        <div class="action-body">
          <p v-if="askError" class="side-chat-err">{{ askError }}</p>
          <StoryComposer
            v-model="question"
            :phase="asking ? 'running' : 'idle'"
            :opening="false"
            :creating="false"
            :chat="true"
            :continue-action="false"
            :has-history="false"
            :limit="1200"
            @submit="send"
            @stop="stopAsk"
            @clear="question = ''"
          />
        </div>
      </div>
    </section>
  </Transition>
</template>

<style scoped>
.side-chat-view {
  position: absolute;
  inset: 0;
  z-index: 8;
  display: grid;
  grid-template-rows: minmax(0, 1fr) auto;
  padding-top: 60px;
  box-sizing: border-box;
  background: var(--chat-paper, #FFFFFF);
  color: var(--chat-ink, #1C1B19);
  font-family: var(--sans);
}

.side-chat-top {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  min-height: 56px;
  padding: 6px 12px;
  box-sizing: border-box;
}
@media (min-width: 960px) {
  .side-chat-top {
    min-height: 46px;
    padding: 4px 16px;
  }
}
.side-top-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  margin: 0;
  box-sizing: border-box;
  border-radius: 999px;
  border: 1px solid var(--chat-frame, rgba(0, 0, 0, .09));
  background: var(--chat-lift, #FFFFFF);
  box-shadow: var(--zz-elev-card);
  color: var(--chat-quiet, #66666B);
  cursor: pointer;
  flex: none;
}
.side-top-close:hover {
  color: var(--chat-ink, #1C1B19);
  background: var(--chat-hover, rgba(0, 0, 0, .04));
}
.side-top-close svg {
  width: 18px;
  height: 18px;
  stroke-width: 1.65;
  display: block;
}

.side-chat-feed {
  min-height: 0;
  overflow: auto;
  scrollbar-width: thin;
}
.side-chat-inner {
  width: min(100%, var(--chat-width, 756px));
  margin-inline: auto;
  padding: 24px var(--chat-gutter, clamp(18px, 4.9vw, 30px)) 32px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.side-adopted-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}
.side-adopted-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 6px 12px;
  border-radius: 999px;
  background: var(--chat-you, #F3F3F3);
  color: var(--chat-ink, #1C1B19);
  font-size: 13px;
  line-height: 1.3;
}
.side-adopted-pill button {
  width: 18px;
  height: 18px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--chat-quiet, #66666B);
  display: grid;
  place-items: center;
  cursor: pointer;
  padding: 0;
}
.side-adopted-pill button svg { width: 12px; height: 12px; }

.side-chat-empty {
  margin: 18vh auto 0;
  text-align: center;
  color: var(--chat-quiet, #66666B);
  font-size: 14.5px;
  line-height: 1.7;
}

.side-msg-user {
  align-self: flex-end;
  max-width: min(83%, 550px);
  padding: 10px 17px;
  border-radius: 21px;
  background: var(--chat-you, #F3F3F3);
  color: var(--chat-ink, #1C1B19);
  font: 400 var(--reading-size, 16px)/1.7 var(--sans);
  word-break: break-word;
}
.side-msg-assistant {
  align-self: flex-start;
  max-width: 100%;
  color: var(--chat-ink, #1C1B19);
  font: 400 var(--reading-size, 16px)/1.8 var(--sans);
  white-space: pre-wrap;
  word-break: break-word;
}
.side-msg-assistant p { margin: 0; }
.side-adopt-link {
  margin-top: 8px;
  height: 26px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--chat-frame, rgba(0, 0, 0, .10));
  background: transparent;
  color: var(--chat-quiet, #66666B);
  font: 500 12px/1 var(--sans);
  cursor: pointer;
}
.side-adopt-link:hover {
  border-color: var(--chat-leaf, #B4532A);
  color: var(--chat-leaf, #B4532A);
}

.side-chat-err {
  margin: 0 0 8px 16px;
  font-size: 12.5px;
  color: #b4432a;
}

/* Pure in-place crossfade: paper stays rock-steady, content swaps cleanly with zero "overlay sheet" feel. */
.side-swap-enter-active {
  transition: opacity 140ms cubic-bezier(.4, 0, .2, 1);
}
.side-swap-leave-active {
  transition: opacity 110ms cubic-bezier(.4, 0, .2, 1);
}
.side-swap-enter-from,
.side-swap-leave-to {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .side-swap-enter-active,
  .side-swap-leave-active { transition: none; }
}
</style>
