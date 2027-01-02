<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { GameState } from '../../types'
import { activeSlot } from '../../core/storage'
import { deskKey } from '../../core/storySeed'
import { deskState, editDesk, type Desk } from '../../core/seedStore'
import { discuss, setPreference } from '../../core/seedDiscussion'
import { providers } from '../../core/seedServices'
import { ArrowDownToLine, X } from '../icons'
import StoryComposer from './StoryComposer.vue'

const props = defineProps<{
  state: GameState
  open: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const desk = ref<Desk>({ history: [], adopted: [] })
const question = ref('')
const pendingQuestion = ref('')
const quotedText = ref('')
const copiedId = ref('')
const selectedId = ref('')
const showScrollDown = ref(false)

function toggleSelect(id: string) {
  selectedId.value = selectedId.value === id ? '' : id
}
const asking = ref(false)
const askError = ref('')
const feedEl = ref<HTMLElement | null>(null)
const composerWrapEl = ref<HTMLElement | null>(null)
let abortCtrl: AbortController | undefined

const starters = ['分析下这局局势', '帮我画一张这一幕', '换个更狠的写法']

function splitBubbles(text: string): string[] {
  return text.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean)
}

function bubblePosClass(index: number, total: number) {
  if (total <= 1) return ''
  if (index === 0) return 'is-group-first'
  if (index === total - 1) return 'is-group-last'
  return 'is-group-mid'
}

function onFeedScroll() {
  const el = feedEl.value
  if (!el) return
  showScrollDown.value = el.scrollHeight - el.scrollTop - el.clientHeight > 88
}

function scrollFeedToEnd(smooth = false) {
  requestAnimationFrame(() => {
    const el = feedEl.value
    if (!el) return
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' })
    showScrollDown.value = false
  })
}

function focusComposer() {
  requestAnimationFrame(() => {
    composerWrapEl.value?.querySelector('textarea')?.focus({ preventScroll: true })
  })
}

async function copyText(id: string, text: string) {
  try {
    await navigator.clipboard.writeText(text)
    copiedId.value = id
    setTimeout(() => { if (copiedId.value === id) copiedId.value = '' }, 1400)
  } catch {}
}

function quoteBubble(text: string) {
  quotedText.value = text.trim().slice(0, 180)
  focusComposer()
}

async function redoTurn(row: { id: string; question: string }) {
  if (asking.value) return
  desk.value = await editDesk(currentKey.value, (d) => {
    d.history = d.history.filter((x) => x.id !== row.id)
    d.adopted = d.adopted.filter((x) => x.id !== row.id)
  })
  await sendText(row.question)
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

async function sendText(raw: string) {
  const q = raw.trim()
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
  const full = quotedText.value ? `> ${quotedText.value}\n\n${q}` : q
  quotedText.value = ''
  askError.value = ''
  pendingQuestion.value = full
  question.value = ''
  asking.value = true
  scrollFeedToEnd(true)
  focusComposer()
  abortCtrl?.abort()
  abortCtrl = new AbortController()
  try {
    desk.value = await discuss(currentKey.value, props.state, full, abortCtrl.signal)
    pendingQuestion.value = ''
    scrollFeedToEnd(true)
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

function send() {
  return sendText(question.value)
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
      <div ref="feedEl" class="side-chat-feed" @scroll.passive="onFeedScroll" @click.self="selectedId = ''">
        <div class="side-chat-inner" @click.self="selectedId = ''">
          <div v-if="desk.adopted.length" class="side-adopted-bar">
            <div v-for="p in desk.adopted" :key="p.id" class="side-adopted-pill">
              <span>{{ p.text }}</span>
              <button type="button" aria-label="撤回偏好" @click="withdraw(p.id)"><X /></button>
            </div>
          </div>

          <div v-if="!desk.history.length && !pendingQuestion" class="side-chat-empty">
            <p v-if="helperReady">场外聊聊剧情、人物或偏好，随时切回故事。</p>
            <p v-else>尚未启用「种子辅助」接口。</p>
            <div v-if="helperReady" class="side-starters">
              <button
                v-for="s in starters"
                :key="s"
                type="button"
                class="side-starter-pill"
                @click="sendText(s)"
              >{{ s }}</button>
            </div>
          </div>

          <template v-for="row in desk.history" :key="row.id">
            <div class="side-user-wrap">
              <div class="side-msg-user" @click.stop="toggleSelect('u-' + row.id)">{{ row.question }}</div>
              <div v-if="selectedId === 'u-' + row.id" class="side-bubble-ops is-visible" @click.stop>
                <button type="button" @click="copyText('u-' + row.id, row.question)">{{ copiedId === 'u-' + row.id ? '已复制' : '复制' }}</button>
              </div>
            </div>
            <div class="side-msg-assistant-group" @click.stop="toggleSelect('a-' + row.id)">
              <template v-for="segs in [splitBubbles(row.answer)]" :key="'segs-' + row.id">
                <div
                  v-for="(seg, si) in segs"
                  :key="si"
                  class="side-msg-assistant"
                  :class="bubblePosClass(si, segs.length)"
                  :style="{ animationDelay: `${Math.min(si, 4) * 65}ms` }"
                >{{ seg }}</div>
              </template>
              <div v-if="selectedId === 'a-' + row.id" class="side-assistant-foot" @click.stop>
                <button
                  type="button"
                  class="side-adopt-link"
                  :class="{ 'is-adopted': desk.adopted.some((x) => x.id === row.id) }"
                  :aria-pressed="desk.adopted.some((x) => x.id === row.id)"
                  @click="desk.adopted.some((x) => x.id === row.id) ? withdraw(row.id) : adopt(row.id, row.question)"
                >{{ desk.adopted.some((x) => x.id === row.id) ? '已采纳 · 撤回' : '采纳为偏好' }}</button>
                <div class="side-bubble-ops is-visible">
                  <button type="button" @click="copyText('a-' + row.id, row.answer)">{{ copiedId === 'a-' + row.id ? '已复制' : '复制' }}</button>
                  <button type="button" @click="quoteBubble(row.answer); selectedId = ''">引用</button>
                  <button type="button" :disabled="asking" @click="redoTurn(row); selectedId = ''">重说</button>
                </div>
              </div>
            </div>
          </template>

          <template v-if="pendingQuestion">
            <div class="side-user-wrap">
              <div class="side-msg-user">{{ pendingQuestion }}</div>
            </div>
            <div class="side-msg-assistant-group">
              <div class="side-msg-assistant is-pending" role="status" aria-label="对方正在输入">
                <span class="side-typing-dots"><i></i><i></i><i></i></span>
              </div>
            </div>
          </template>
        </div>
      </div>

      <button
        v-if="showScrollDown"
        type="button"
        class="side-scroll-down"
        aria-label="回到底部"
        @click="scrollFeedToEnd(true)"
      ><ArrowDownToLine aria-hidden="true" /></button>

      <div ref="composerWrapEl" class="action-strip">
        <div class="action-body">
          <div v-if="quotedText" class="side-quote-bar">
            <span class="side-quote-text">{{ quotedText }}</span>
            <button type="button" aria-label="取消引用" @click="quotedText = ''"><X /></button>
          </div>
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
.side-starters {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
}
.side-starter-pill {
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid var(--chat-frame, rgba(0, 0, 0, .1));
  background: var(--chat-lift, #FFFFFF);
  color: var(--chat-ink, #1C1B19);
  font: 400 13px/1 var(--sans);
  cursor: pointer;
  transition: border-color 150ms ease, background 150ms ease, transform 120ms ease;
}
.side-starter-pill:hover { border-color: var(--chat-ink, #1C1B19); }
.side-starter-pill:active { transform: scale(0.95); }

.side-user-wrap {
  align-self: flex-end;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 4px;
  max-width: min(83%, 550px);
}
.side-msg-user {
  align-self: flex-end;
  max-width: 100%;
  padding: 10px 16px;
  border-radius: 18px 18px 4px 18px;
  background: var(--chat-ink, #1C1B19);
  color: var(--chat-paper, #FFFFFF);
  font: 400 15px/1.62 var(--sans);
  text-indent: 0;
  text-align: start;
  word-break: break-word;
  transform-origin: bottom right;
  animation: sideBubbleIn 220ms cubic-bezier(.22, 1, .36, 1) both;
}
.side-msg-assistant-group {
  align-self: flex-start;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 5px;
  max-width: min(88%, 620px);
}
.side-msg-assistant {
  align-self: flex-start;
  max-width: 100%;
  padding: 10px 16px;
  border-radius: 18px 18px 18px 4px;
  background: var(--chat-you, #F3F3F3);
  color: var(--chat-ink, #1C1B19);
  font: 400 15px/1.62 var(--sans);
  text-indent: 0;
  text-align: start;
  white-space: pre-wrap;
  word-break: break-word;
  transform-origin: bottom left;
  animation: sideBubbleIn 220ms cubic-bezier(.22, 1, .36, 1) both;
}
.side-msg-assistant.is-group-first { border-radius: 18px 18px 18px 6px; }
.side-msg-assistant.is-group-mid { border-radius: 6px 18px 18px 6px; }
.side-msg-assistant.is-group-last { border-radius: 6px 18px 18px 4px; }
@keyframes sideBubbleIn {
  from { opacity: 0; transform: translateY(10px) scale(0.97); }
  to { opacity: 1; transform: translateY(0) scale(1); }
}
.side-msg-assistant p { margin: 0; }
.side-msg-assistant.is-pending { padding: 13px 16px; }
.side-typing-dots {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}
.side-typing-dots i {
  display: block;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--chat-quiet, #66666B);
  animation: sideDotBounce 1.1s ease-in-out infinite;
}
.side-typing-dots i:nth-child(2) { animation-delay: 0.16s; }
.side-typing-dots i:nth-child(3) { animation-delay: 0.32s; }
@keyframes sideDotBounce {
  0%, 80%, 100% { opacity: 0.32; transform: translateY(0); }
  40% { opacity: 1; transform: translateY(-3.5px); }
}
.side-assistant-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 2px;
}
.side-bubble-ops {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 160ms ease;
}
.side-bubble-ops.is-visible {
  opacity: 1;
}
.side-bubble-ops button {
  height: 24px;
  padding: 0 8px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--chat-quiet, #66666B);
  font: 400 12px/1 var(--sans);
  cursor: pointer;
}
.side-bubble-ops button:hover:not(:disabled) {
  background: var(--chat-hover, rgba(0, 0, 0, .05));
  color: var(--chat-ink, #1C1B19);
}
.side-bubble-ops button:disabled { opacity: 0.4; cursor: default; }
.side-adopt-link {
  height: 26px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid var(--chat-frame, rgba(0, 0, 0, .10));
  background: transparent;
  color: var(--chat-quiet, #66666B);
  font: 500 12px/1 var(--sans);
  cursor: pointer;
}
.side-scroll-down {
  position: absolute;
  right: max(18px, calc((100% - var(--chat-width, 756px)) / 2 + 18px));
  bottom: 92px;
  z-index: 4;
  width: 36px;
  height: 36px;
  border-radius: 999px;
  border: 1px solid var(--chat-frame, rgba(0, 0, 0, .1));
  background: var(--chat-lift, #FFFFFF);
  color: var(--chat-ink, #1C1B19);
  box-shadow: 0 4px 12px rgba(0, 0, 0, .08);
  display: grid;
  place-items: center;
  cursor: pointer;
  transition: transform 140ms ease;
}
.side-scroll-down:active { transform: scale(0.92); }
.side-scroll-down svg { width: 16px; height: 16px; }
.side-quote-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 6px 6px;
  padding: 6px 10px;
  border-radius: 12px;
  background: var(--chat-you, #F3F3F3);
  font-size: 12.5px;
  color: var(--chat-quiet, #66666B);
}
.side-quote-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.side-quote-bar button {
  flex: none;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: inherit;
  display: grid;
  place-items: center;
  cursor: pointer;
  padding: 0;
}
.side-quote-bar button svg { width: 12px; height: 12px; }
.side-chat-view :deep(.chat-send:active) {
  transform: scale(0.92);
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
  .side-msg-user,
  .side-msg-assistant,
  .side-typing-dots i { animation: none; }
}
</style>
