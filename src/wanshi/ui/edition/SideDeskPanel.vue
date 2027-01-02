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
const pendingQuestion = ref('')
const asking = ref(false)
const askError = ref('')
const feedEl = ref<HTMLElement | null>(null)
let abortCtrl: AbortController | undefined

function scrollFeedToEnd() {
  requestAnimationFrame(() => {
    if (feedEl.value) feedEl.value.scrollTop = feedEl.value.scrollHeight
  })
}

const slotId = computed(() => activeSlot()?.id ?? '')
const branchId = computed(() => activeSlot()?.branchId ?? '')
const currentKey = computed(() => deskKey(slotId.value, branchId.value, props.state))
const helperReady = ref(Boolean(providers()))

async function loadDesk() {
  helperReady.value = Boolean(providers())
  if (!slotId.value) {
    desk.value = { history: [], adopted: [] }
    return
  }
  desk.value = await deskState(currentKey.value).catch(() => ({ history: [], adopted: [] }))
}

function stopAsk() {
  abortCtrl?.abort()
  if (pendingQuestion.value && !question.value.trim()) question.value = pendingQuestion.value
  pendingQuestion.value = ''
  asking.value = false
}

function onComposerKey(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    void send()
  }
}

async function send() {
  const q = question.value.trim()
  if (!q || asking.value) return
  if (!slotId.value) {
    askError.value = '请先开始或载入一个存档后再使用侧边聊天'
    return
  }
  helperReady.value = Boolean(providers())
  if (!helperReady.value) {
    askError.value = '请先在设置 → 接口 中配置主模型或「侧边辅助模型」'
    return
  }
  askError.value = ''
  pendingQuestion.value = q
  question.value = ''
  asking.value = true
  scrollFeedToEnd()
  abortCtrl?.abort()
  abortCtrl = new AbortController()
  try {
    desk.value = await discuss(currentKey.value, props.state, q, abortCtrl.signal)
    pendingQuestion.value = ''
    scrollFeedToEnd()
  } catch (err) {
    if (!abortCtrl.signal.aborted) {
      question.value = q
      pendingQuestion.value = ''
      const msg = (err as Error)?.message || ''
      askError.value = msg === 'helper' ? '请输入有效内容' : msg && msg !== 'expired' ? `请求失败：${msg}` : '请求未完成，请稍后重试'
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
      <div ref="feedEl" class="side-chat-feed">
        <div class="side-chat-inner">
          <div v-if="desk.adopted.length" class="side-adopted-bar">
            <div v-for="p in desk.adopted" :key="p.id" class="side-adopted-pill">
              <span>{{ p.text }}</span>
              <button type="button" aria-label="撤回偏好" @click="withdraw(p.id)"><X /></button>
            </div>
          </div>

          <div v-if="!desk.history.length && !pendingQuestion" class="side-chat-empty">
            <p v-if="helperReady">场外聊聊剧情、人物或偏好，随时切回故事。</p>
            <p v-else>尚未启用「种子辅助」接口。</p>
          </div>

          <template v-for="row in desk.history" :key="row.id">
            <div class="side-msg-user">{{ row.question }}</div>
            <div class="side-msg-assistant">
              <p>{{ row.answer }}</p>
              <button
                type="button"
                class="side-adopt-link"
                :class="{ 'is-adopted': desk.adopted.some((x) => x.id === row.id) }"
                :aria-pressed="desk.adopted.some((x) => x.id === row.id)"
                @click="desk.adopted.some((x) => x.id === row.id) ? withdraw(row.id) : adopt(row.id, row.question)"
              >{{ desk.adopted.some((x) => x.id === row.id) ? '已采纳 · 撤回' : '采纳为偏好' }}</button>
            </div>
          </template>

          <template v-if="pendingQuestion">
            <div class="side-msg-user">{{ pendingQuestion }}</div>
            <div class="side-msg-assistant is-pending" role="status">
              <span class="side-thinking">思考中…</span>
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
            @key="onComposerKey"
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
  z-index: 6;
  display: flex;
  flex-direction: column;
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
  flex: 1 1 0;
  min-height: 0;
  overflow: auto;
  scrollbar-width: none;
  display: flex;
  flex-direction: column;
}
.side-chat-feed::-webkit-scrollbar { display: none; }
.side-chat-inner {
  width: min(100%, var(--chat-width, 756px));
  margin: 0 auto;
  padding: 24px var(--chat-gutter, clamp(18px, 4.9vw, 30px)) 32px;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 18px;
}

.side-chat-view .action-strip {
  flex: none;
  display: flex;
  justify-content: center;
  width: 100%;
  box-sizing: border-box;
  padding: 5px var(--chat-gutter, clamp(18px, 4.9vw, 30px)) max(20px, var(--chat-safe, 20px));
}
.side-chat-view .action-body {
  width: min(100%, var(--chat-width, 756px));
  margin: 0 auto;
  box-sizing: border-box;
}
.side-chat-view :deep(.chat-compose) {
  width: 100% !important;
  max-width: 100% !important;
  margin: 0 auto !important;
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
.side-msg-assistant.is-pending { color: var(--chat-quiet, #66666B); }
.side-thinking { font-size: 14px; animation: sidePulse 1.2s ease-in-out infinite; }
@keyframes sidePulse { 0%,100%{opacity:.45} 50%{opacity:1} }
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
.side-adopt-link.is-adopted {
  border-color: var(--chat-ink, #1C1B19);
  background: var(--chat-ink, #1C1B19);
  color: var(--chat-paper, #FFFFFF);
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
