import { ref } from 'vue';
import { getExternalProviders } from './externalProviders';
import { TTS_KEY, TTS_VOICE_KEY } from '../text/storageKeys';

export type TtsVoice = 'stella' | 'tide';
/** TTS 输出的裸 PCM 参数：24kHz、单声道、16-bit 小端（照 chat-demo）。 */
export const TTS_SAMPLE_RATE = 24000;
/** 首帧前多缓冲一点，减少网络抖动造成的断续（照 chat-demo）。 */
const START_DELAY = 0.1;

function read(key: string): string { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
export const ttsKey = ref(read(TTS_KEY));
export const ttsVoice = ref<TtsVoice>(read(TTS_VOICE_KEY) === 'tide' ? 'tide' : 'stella');
export const ttsReady = ref(getExternalProviders().tts === 'deepseek' && !!ttsKey.value.trim());
export const speakingId = ref('');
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
export function refreshTtsReady() {
  ttsReady.value = getExternalProviders().tts === 'deepseek' && !!ttsKey.value.trim();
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
  controller?.abort(); controller = undefined;
  for (const node of sources) { try { node.stop(); } catch { /* 已停止 */ } }
  sources = [];
  if (context) void context.close().catch(() => {});
  context = undefined;
  speakingId.value = '';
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
export function speakTts(id: string, text: string) {
  if (speakingId.value === id) { stopTts(); return; }
  stopTts();
  if (!ttsKey.value.trim() || getExternalProviders().tts !== 'deepseek') { ttsNotify('请先在设置 → 外部能力 → 朗读中填写 DeepSeek API Key。', 'settings'); return; }
  const body = ttsRequestBody(text, ttsVoice.value);
  if (!body) { ttsNotify('这段正文太长，超过朗读单次上限。'); return; }
  if (!text.trim()) return;
  try {
    // 在点击手势中同步创建并恢复音频上下文。
    const audio = new AudioContext({ sampleRate: TTS_SAMPLE_RATE });
    context = audio;
    void audio.resume().catch(() => {});
    const abort = new AbortController();
    controller = abort;
    const current = generation;
    speakingId.value = id;
    void (async () => {
      let nextTime = 0;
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
          node.start(nextTime);
          nextTime += buffer.duration;
          sources.push(node);
          lastSource = node;
        }
        if (lastSource) {
          lastSource.onended = () => { if (generation === current) stopTts(); };
        } else if (generation === current) {
          stopTts();
        }
      } catch (error) {
        if (generation === current) { stopTts(); ttsNotify(`朗读失败：${error instanceof Error ? error.message : '请稍后重试'}`); }
      }
    })();
  } catch { stopTts(); ttsNotify('当前浏览器无法播放朗读音频。'); }
}
