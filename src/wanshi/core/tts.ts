import { ref } from 'vue';
import { getExternalProviders, type ExternalProviderId } from './externalProviders';
import { TTS_KEY, TTS_VOICE_KEY } from '../text/storageKeys';

export type TtsVoice = 'stella' | 'tide';
/** TTS 输出的裸 PCM 参数：24kHz、单声道、16-bit 小端（照 chat-demo）。 */
export const TTS_SAMPLE_RATE = 24000;
/** 首帧前多缓冲一点，减少网络抖动造成的断续（照 chat-demo）。 */
const START_DELAY = 0.1;

function read(key: string): string { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
export const ttsKey = ref(read(TTS_KEY));
export const ttsVoice = ref<TtsVoice>(read(TTS_VOICE_KEY) === 'tide' ? 'tide' : 'stella');
// TTS 默认关、不绑厂商：默认引擎 'none'（externalProviders），用户在设置里选了才开。
// 适配层只认能力不认厂商：browser=浏览器内置 speechSynthesis（免费、无密钥），
// deepseek=一家可选的云端引擎，own=自研占位未接入。换一家只加一个适配分支。
export function browserTtsAvailable(): boolean {
  return typeof speechSynthesis !== 'undefined' && typeof SpeechSynthesisUtterance !== 'undefined';
}
export function ttsProviderReady(provider: ExternalProviderId): boolean {
  if (provider === 'browser') return browserTtsAvailable();
  if (provider === 'deepseek') return !!ttsKey.value.trim();
  return false;
}
export const ttsReady = ref(ttsProviderReady(getExternalProviders().tts));
export const speakingId = ref('');
export type TtsPhase = 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'error';
export type TtsEngine = 'browser' | 'deepseek';
export interface TtsPlaybackState {
  id: string; provider: TtsEngine | null; phase: TtsPhase;
  /** UTF-16 offset into the original paragraph, from a real utterance event only. */
  charIndex: number | null; error: string | null;
}
export interface TtsPlaybackOptions {
  rate?: number; voiceUri?: string | null;
  /** The Reader's Chinese listening option never silently picks an unrelated language. */
  requireChineseVoice?: boolean;
}
export const ttsPlayback = ref<TtsPlaybackState>({ id: '', provider: null, phase: 'idle', charIndex: null, error: null });
function setPlayback(patch: Partial<TtsPlaybackState>) {
  ttsPlayback.value = { ...ttsPlayback.value, ...patch };
}
export function listBrowserTtsVoices(localOnly = false): SpeechSynthesisVoice[] {
  if (!browserTtsAvailable()) return [];
  try { return speechSynthesis.getVoices().filter(voice => !localOnly || voice.localService); }
  catch { return []; }
}
/* P2-5：报错不再用阻塞式 window.alert，改走 App 的提示通道（notify/toast）。
   App 启动时调 setTtsNotifier 接线；未接线时只记 console（不弹窗、不静默丢错）。
   action 'settings' = 缺密钥，去设置页“外部能力 → 朗读”填 key（App 把它翻成 toast 上的“去设置”按钮）。 */
export type TtsNotifyAction = 'settings';
let ttsNotifier: ((text: string, action?: TtsNotifyAction) => void) | null = null;
export function setTtsNotifier(fn: ((text: string, action?: TtsNotifyAction) => void) | null) { ttsNotifier = fn; }
function ttsNotify(text: string, action?: TtsNotifyAction) {
  if (ttsNotifier) { ttsNotifier(text, action); return; }
  console.warn('[tts] ' + text);
}
let controller: AbortController | undefined;
let context: AudioContext | undefined;
let sources: AudioBufferSourceNode[] = [];
let generation = 0;
let browserStarted = false;
let cancelClockObservation: (() => void) | undefined;
export function refreshTtsReady() {
  ttsReady.value = ttsProviderReady(getExternalProviders().tts);
  if (!ttsReady.value) stopTts();
}
export function setTtsKey(value: string) {
  ttsKey.value = value;
  try { localStorage.setItem(TTS_KEY, value); } catch { /* 本次会话仍可使用 */ }
  refreshTtsReady();
}
export function setTtsVoice(value: TtsVoice) {
  ttsVoice.value = value;
  try { localStorage.setItem(TTS_VOICE_KEY, value); } catch { /* 本次会话仍可使用 */ }
}
export function stopTts() {
  generation++;
  browserStarted = false;
  cancelClockObservation?.(); cancelClockObservation = undefined;
  if (browserTtsAvailable()) { try { speechSynthesis.cancel(); } catch { /* 已停 */ } }
  controller?.abort(); controller = undefined;
  for (const node of sources) { try { node.stop(); } catch { /* 已停止 */ } }
  sources = [];
  if (context) void context.close().catch(() => {});
  context = undefined;
  speakingId.value = '';
  ttsPlayback.value = { id: '', provider: null, phase: 'idle', charIndex: null, error: null };
}
function finishTts(error?: string, action?: TtsNotifyAction) {
  const old = ttsPlayback.value;
  stopTts();
  ttsPlayback.value = { ...old, phase: error ? 'error' : 'ended', error: error ?? null };
  if (error) ttsNotify(error, action);
}

/** Uses the active adapter, never starts a second utterance or request. */
export async function setTtsPaused(id: string, pause: boolean): Promise<boolean> {
  const state = ttsPlayback.value;
  if (!id || state.id !== id || speakingId.value !== id
    || (pause ? state.phase !== 'playing' : state.phase !== 'paused')) return false;
  const current = generation;
  try {
    if (state.provider === 'browser') {
      if (pause) speechSynthesis.pause(); else speechSynthesis.resume();
      if (generation !== current) return false;
      if (speechSynthesis.paused === pause) setPlayback({ phase: pause ? 'paused' : browserStarted ? 'playing' : 'loading' });
      return true; // some browsers acknowledge asynchronously through onpause/onresume
    }
    if (state.provider === 'deepseek' && context) {
      const audio = context;
      if (pause) await audio.suspend(); else await audio.resume();
      if (generation !== current || audio.state !== (pause ? 'suspended' : 'running')) return false;
      setPlayback({ phase: pause ? 'paused' : 'playing' });
      return true;
    }
  } catch {
    // Keep the prior state; the UI may retry on the next explicit gesture.
  }
  return false;
}
/** 16-bit 小端 PCM 转成 Float32；奇数字节留到下一段（照 chat-demo）。 */
export function pcmToFloat32(bytes: Uint8Array): { samples: Float32Array<ArrayBuffer>; rest: Uint8Array<ArrayBuffer> } {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const samples = new Float32Array(copy.length >> 1);
  const view = new DataView(copy.buffer, copy.byteOffset, samples.length * 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true) / 0x8000;
  return { samples, rest: copy.slice(samples.length * 2) };
}
export function ttsRequestBody(text: string, voice: TtsVoice): string | null {
  let count = 0;
  for (const char of text) count += /\p{Script=Han}/u.test(char) ? 2 : 1;
  const body = JSON.stringify({ text, voice_id: voice, format: 'pcm', filter_markdown: true });
  return count <= 10000 && new TextEncoder().encode(body).length <= 65536 ? body : null;
}
/** 浏览器内置朗读：免费、无密钥、不绑厂商。长文按句切段排队，失败降级为只看文字。 */
function speakBrowser(id: string, text: string, opts: TtsPlaybackOptions) {
  if (!browserTtsAvailable()) { finishTts('此浏览器不支持系统朗读，仍可查看画面或原文。'); return; }
  const chunks = [...text.matchAll(/[^。！？!?；;\n]{1,180}[。！？!?；;]?/gu)].map(match => {
    const leading = match[0].length - match[0].trimStart().length;
    return { text: match[0].trim(), from: match.index! + leading };
  }).filter(chunk => chunk.text);
  if (!chunks.length) { finishTts('本段没有可朗读的正文。'); return; }
  const available = opts.requireChineseVoice || opts.voiceUri ? listBrowserTtsVoices() : [];
  const validVoice = (voice: SpeechSynthesisVoice) => !opts.requireChineseVoice || /^zh(?:[-_]|$)/i.test(voice.lang);
  const voice = available.find(item => item.voiceURI === opts.voiceUri && validVoice(item))
    ?? available.find(item => /^zh(?:[-_]|$)/i.test(item.lang));
  if (opts.requireChineseVoice && !voice) {
    finishTts('未找到设备上的中文语音。若系统刚启动，可稍后重试；否则请在设备设置中开启中文朗读。');
    return;
  }
  const current = generation;
  speakingId.value = id;
  let utteranceEpoch = 0;
  function enqueue(index: number) {
    if (generation !== current) return;
    if (index >= chunks.length) { finishTts(); return; }
    const chunk = chunks[index];
    const epoch = ++utteranceEpoch;
    const valid = () => generation === current && epoch === utteranceEpoch;
    const utterance = new SpeechSynthesisUtterance(chunk.text);
    utterance.lang = voice?.lang ?? 'zh-CN';
    if (voice) utterance.voice = voice;
    if (Number.isFinite(opts.rate)) utterance.rate = Math.min(2, Math.max(0.5, opts.rate!));
    utterance.onstart = () => {
      if (!valid()) return;
      browserStarted = true;
      // A newly started sentence invalidates the previous text boundary.
      if (!speechSynthesis.paused) setPlayback({ phase: 'playing', charIndex: null });
      else setPlayback({ charIndex: null });
    };
    utterance.onboundary = event => {
      if (!valid() || !Number.isInteger(event.charIndex) || event.charIndex < 0 || event.charIndex >= chunk.text.length) return;
      setPlayback({ charIndex: chunk.from + event.charIndex });
    };
    utterance.onpause = () => { if (valid()) setPlayback({ phase: 'paused' }); };
    utterance.onresume = () => { if (valid()) setPlayback({ phase: 'playing' }); };
    utterance.onend = () => { if (valid()) enqueue(index + 1); };
    utterance.onerror = event => {
      if (!valid()) return; // intentional cancellation increments generation first
      const interrupted = event.error === 'canceled' || event.error === 'interrupted';
      finishTts(interrupted ? '系统中断了朗读。可以从本段重听。' : '系统朗读失败。可检查设备语音，或返回正文。');
    };
    try { speechSynthesis.speak(utterance); }
    catch { if (valid()) finishTts('此浏览器无法启动朗读。'); }
  }
  enqueue(0);
}

export function speakTts(id: string, text: string, opts: TtsPlaybackOptions = {}, startOnly = false) {
  if (!startOnly && speakingId.value === id) { stopTts(); return; }
  stopTts();
  const provider = getExternalProviders().tts;
  setPlayback({ id, provider: provider === 'browser' || provider === 'deepseek' ? provider : null, phase: 'loading' });
  if (provider === 'none') { finishTts('朗读未开启：请先在设置 → 外部能力 → 朗读中选择引擎。', 'settings'); return; }
  if (provider === 'own') { finishTts('自研朗读引擎未接入，已降级为只看文字。'); return; }
  if (!text.trim()) { finishTts('本段没有可朗读的正文。'); return; }
  if (provider === 'browser') { speakBrowser(id, text, opts); return; }
  if (!ttsKey.value.trim()) { const pending = ttsPlayback.value; ttsPlayback.value = { ...pending, phase: 'error', error: '朗读未配置。' }; ttsNotify('请先在设置 → 外部能力 → 朗读中填写 DeepSeek API Key。', 'settings'); return; }
  const body = ttsRequestBody(text, ttsVoice.value);
  if (!body) { finishTts('这段正文太长，超过朗读单次上限。'); return; }
  try {
    // 在点击手势中同步创建并恢复音频上下文。
    const audio = new AudioContext({ sampleRate: TTS_SAMPLE_RATE });
    context = audio;

    const abort = new AbortController();
    controller = abort;
    const current = generation;
    speakingId.value = id;
    void audio.resume().catch(() => {
      if (generation === current) finishTts('浏览器没有允许播放音频，请再次点击播放。');
    });
    void (async () => {
      let nextTime = 0;
      let scheduledCount = 0;
      let pendingNodes = 0;
      let streamDone = false;
      function watchFirstAudio(start: number) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const inspect = () => {
          if (generation !== current) return;
          if (audio.state === 'running' && audio.currentTime >= start) {
            cancelClockObservation = undefined;
            if (ttsPlayback.value.phase === 'loading') setPlayback({ phase: 'playing' });
            return;
          }
          timer = setTimeout(inspect, 40);
        };
        cancelClockObservation = () => clearTimeout(timer);
        inspect();
      }
      function onStreamEnd() {
        if (generation !== current) return;
        if (!scheduledCount) finishTts('朗读服务未返回可播放音频。');
        else if (!pendingNodes) finishTts();
      }
      let lastSource: AudioBufferSourceNode | null = null;
      let rest = new Uint8Array(0);
      try {
        const response = await fetch('https://api.deepseek.com/v1/tools/tts', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${ttsKey.value.trim()}` }, body, signal: abort.signal,
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        if (!response.body) throw new Error('朗读返回为空');
        const reader = response.body.getReader();
        abort.signal.addEventListener('abort', () => void reader.cancel().catch(() => {}));
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          const bytes = new Uint8Array(rest.length + value.length);
          bytes.set(rest);
          bytes.set(value, rest.length);
          const { samples, rest: nextRest } = pcmToFloat32(bytes);
          rest = nextRest;
          if (samples.length === 0) continue;
          if (generation !== current) return;
          const buffer = audio.createBuffer(1, samples.length, TTS_SAMPLE_RATE);
          buffer.copyToChannel(samples, 0);
          const node = audio.createBufferSource();
          node.buffer = buffer;
          node.connect(audio.destination);
          // 网络慢于播放时从当前时间续上，不补播过去的时间（照 chat-demo）。
          nextTime = Math.max(nextTime, audio.currentTime + (lastSource ? 0 : START_DELAY));
          pendingNodes++;
          node.onended = () => {
            const index = sources.indexOf(node);
            if (index >= 0) sources.splice(index, 1);
            node.disconnect();
            if (generation !== current) return;
            pendingNodes--;
            if (streamDone) onStreamEnd();
          };
          node.start(nextTime);
          if (!scheduledCount++) watchFirstAudio(nextTime);
          nextTime += buffer.duration;
          sources.push(node);
          lastSource = node;
        }
        streamDone = true;
        onStreamEnd();
      } catch (error) {
        if (generation === current) finishTts(`朗读失败：${error instanceof Error ? error.message : '请稍后重试'}`);
      }
    })();
  } catch { finishTts('当前浏览器无法播放朗读音频。'); }
}
