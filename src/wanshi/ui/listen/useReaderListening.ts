import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type Ref } from 'vue'
import type { ReaderChapter } from '../../core/chapters'
import { browserTtsAvailable, listBrowserTtsVoices, setTtsPaused, speakingId, speakTts, stopTts, ttsPlayback, ttsReady } from '../../core/tts'
import type { ListeningState } from './listeningTypes'

type GetParagraph = (index: number) => string
export function useReaderListening(options: {
  active: () => boolean; enabled: () => boolean; slot: () => string;
  chapter: Ref<ReaderChapter | undefined>; lines: Ref<readonly {text: string}[]>;
  ownerId: string; returnTo: (index: number) => void;
}) {
  const { active, enabled, slot, chapter, lines, ownerId, returnTo } = options
  const dialog = ref<HTMLDialogElement>()
  const sceneOpen = ref(false)
  const currentIndex = ref(-1)
  const continuous = ref(false)
  const rate = ref(1)
  const voiceId = ref<string|null>(null)
  const voiceList = ref<SpeechSynthesisVoice[]>([])
  let openOrigin: HTMLElement | null = null
  let lastFocus: HTMLElement | null = null
  let dead = false
  let abort = false
  const textAt: GetParagraph = i => lines.value[i]?.text ?? ''
  const idAt = (index: number) => ownerId + ':' + chapter.value?.number + ':' + index
  const isReadable = (i: number) => /[\p{Letter}\p{Number}]/u.test(textAt(i))
  const adjacent = (direction: number) => {
    for (let i = currentIndex.value + direction; i >= 0 && i < lines.value.length; i += direction) {
      if (isReadable(i)) return i
    }
    return -1
  }
  const phase = computed(() => currentIndex.value >= 0 && ttsPlayback.value.id === idAt(currentIndex.value) ? ttsPlayback.value.phase : 'idle')
  const canPause = computed(() => phase.value === 'playing' || phase.value === 'paused')
  const showEntry = computed(() => currentIndex.value >= 0 && isReadable(currentIndex.value))
  const state = computed<ListeningState>(() => {
    const same = ttsPlayback.value.id === idAt(currentIndex.value)
    const provider = same ? ttsPlayback.value.provider : null
    const browserOptions = provider === 'browser'
    return {
      phase: phase.value, paragraph: currentIndex.value + 1, total: lines.value.length,
      chapterTitle: chapter.value?.title || '第 ' + (chapter.value?.number ?? 1) + ' 回',
      text: textAt(currentIndex.value), spokenIndex: same ? ttsPlayback.value.charIndex : null,
      provider, error: same ? ttsPlayback.value.error : null,
      canPause: canPause.value, rate: browserOptions ? rate.value : null,
      voiceId: browserOptions ? voiceId.value ?? voiceList.value[0]?.voiceURI ?? null : null,
      voices: browserOptions ? voiceList.value.map(voice => ({ id: voice.voiceURI, label: voice.name, lang: voice.lang })) : [],
      canPrevious: adjacent(-1) >= 0, canNext: adjacent(1) >= 0,
    }
  })
  function syncVoices() {
    try { voiceList.value = listBrowserTtsVoices().filter(voice => /^zh(?:[-_]|$)/i.test(voice.lang)) }
    catch { voiceList.value = [] }
  }
  function play(i: number) {
    if (!active() || !isReadable(i) || dead) return
    currentIndex.value = i
    speakTts(idAt(i), textAt(i), { rate: rate.value, voiceUri: voiceId.value, requireChineseVoice: true }, true)
  }
  function listenFromReader(i: number, event?: Event) {
    if (!enabled()) { speakTts(idAt(i), textAt(i)); return; }
    if (speakingId.value === idAt(i)) {
      continuous.value = false
      stopTts()
      return
    }
    openOrigin = event?.currentTarget instanceof HTMLElement ? event.currentTarget : null
    continuous.value = false // ordinary paragraph read still stops at the end
    syncVoices()
    play(i)
  }
  function toggle() {
    if (phase.value === 'playing' || phase.value === 'paused') {
      void setTtsPaused(idAt(currentIndex.value), phase.value === 'playing')
      return
    }
    if (phase.value === 'loading') {
      stopTts()
      return
    }
    syncVoices()
    play(currentIndex.value)
  }
  function step(direction: number) {
    const i = adjacent(direction)
    if (i >= 0) play(i)
  }
  function setRate(nextRate: number) {
    if (!Number.isFinite(nextRate) || nextRate < 0.5 || nextRate > 2 || state.value.provider !== 'browser') return
    rate.value = nextRate
    // speechSynthesis reads rate at speak(), so the existing utterance keeps its real position.
    // Applies starting with the next paragraph/replay; never auto-restart mid-sentence.
  }
  function setVoice(nextVoice: string) {
    if (state.value.provider !== 'browser' || !voiceList.value.some(voice => voice.voiceURI === nextVoice)) return
    voiceId.value = nextVoice
  }
  function open(event: Event) {
    if (!enabled() || !showEntry.value || !active() || !dialog.value || dialog.value.open) return
    lastFocus = event.currentTarget instanceof HTMLElement ? event.currentTarget : openOrigin
    try { dialog.value.showModal() } catch { return }
    sceneOpen.value = true
    continuous.value = true
  }
  async function afterClose(keepPosition = true) {
    if (!sceneOpen.value) return
    sceneOpen.value = false
    await nextTick()
    if (!active() || !keepPosition || dead) return
    if (currentIndex.value >= 0) returnTo(currentIndex.value)
    const target = lastFocus?.isConnected ? lastFocus : openOrigin
    target?.focus({ preventScroll: true })
  }
  function close(keepPosition = true) {
    if (dialog.value?.open) dialog.value.close()
    // Update immediately so visual resources are released before the dialog close event.
    void afterClose(keepPosition)
  }
  function halt() {
    continuous.value = false
    close(false)
    if (ttsPlayback.value.id.startsWith(ownerId + ':') || speakingId.value.startsWith(ownerId + ':')) stopTts()
    currentIndex.value = -1
    openOrigin = lastFocus = null
  }
  watch([active, slot, () => chapter.value?.number], ([now, key, number], [was, oldKey, oldNumber]) => {
    if (!now || (enabled() && was && (key !== oldKey || number !== oldNumber))) halt()
  }, { flush: 'sync' })
  watch(ttsPlayback, value => {
    if (!continuous.value || !active() || abort || value.phase !== 'ended'
      || value.id !== idAt(currentIndex.value)) return
    const next = adjacent(1)
    if (next < 0) return
    abort = true
    try { play(next) } finally { abort = false }
  }, { flush: 'post' })
  onMounted(() => {
    if (!enabled() || !browserTtsAvailable()) return
    syncVoices()
    window.speechSynthesis?.addEventListener?.('voiceschanged', syncVoices)
  })
  onBeforeUnmount(() => {
    dead = true
    halt()
    window.speechSynthesis?.removeEventListener?.('voiceschanged', syncVoices)
  })
  return { dialog, sceneOpen, state, showEntry, canEnter: computed(() => enabled() && ttsReady.value),
    listenFromReader, toggle, step, setRate, setVoice, open, afterClose, close }
}
