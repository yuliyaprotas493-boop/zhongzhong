import { expect, test, mock } from 'bun:test';
import { setExternalProvider } from '../src/wanshi/core/externalProviders';
import { pcmToFloat32, setTtsKey, setTtsNotifier, setTtsVoice, speakTts, speakingId, stopTts, ttsRequestBody } from '../src/wanshi/core/tts';

const memory = new Map<string, string>();
const storage = { getItem: (key: string) => memory.get(key) ?? null, setItem: (key: string, value: string) => { memory.set(key, value); } };

test('朗读限额按汉字和请求体字节数拦截', () => {
  expect(ttsRequestBody('字'.repeat(5000), 'stella')).not.toBeNull();
  expect(ttsRequestBody('字'.repeat(5001), 'stella')).toBeNull();
  expect(ttsRequestBody('\u0000'.repeat(10000), 'stella')).not.toBeNull();
  expect(ttsRequestBody('😀'.repeat(10000), 'tide')).not.toBeNull();
  expect(ttsRequestBody('\u0000'.repeat(10001), 'tide')).toBeNull();
});

test('PCM 请求体用 pcm 格式', () => {
  expect(JSON.parse(ttsRequestBody('正文', 'tide') as string)).toEqual({ text: '正文', voice_id: 'tide', format: 'pcm', filter_markdown: true });
});

test('PCM 转 Float32 按小端换算、奇数字节留到下一段', () => {
  // 0x4000 -> 0.5，0xC000 -> -0.5；末尾 1 个奇数字节留作 rest。
  const { samples, rest } = pcmToFloat32(new Uint8Array([0x00, 0x40, 0x00, 0xc0, 0x7f]));
  expect(Array.from(samples)).toEqual([0.5, -0.5]);
  expect(Array.from(rest)).toEqual([0x7f]);
  expect(pcmToFloat32(new Uint8Array([])).samples.length).toBe(0);
});

test('模拟请求、切换音色、停止、缺密钥和超长均受控', () => {
  const original = { localStorage: globalThis.localStorage, fetch: globalThis.fetch, AudioContext: globalThis.AudioContext, window: globalThis.window };
  const request = mock(() => new Promise<Response>(() => {}));
  // P2-5：报错改走 toast 通知器，不再 window.alert；缺密钥那条带“去设置”动作。
  const notified: { text: string; action?: string }[] = [];
  setTtsNotifier((text, action) => { notified.push({ text, action }); });
  class AudioMock { destination = {}; resume() { return Promise.resolve(); } close() { return Promise.resolve(); } }
  Object.assign(globalThis, { localStorage: storage, fetch: request, AudioContext: AudioMock });
  try {
    memory.clear(); setExternalProvider('tts', 'deepseek'); setTtsKey('');
    speakTts('a', '正文'); expect(request).toHaveBeenCalledTimes(0); expect(notified).toEqual([{ text: '请先在设置 → 外部能力 → 朗读中填写 DeepSeek API Key。', action: 'settings' }]);
    setTtsKey('test-value'); setTtsVoice('tide');
    speakTts('a', '正文'); expect(request).toHaveBeenCalledTimes(1);
    const [url, options] = request.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.deepseek.com/v1/tools/tts');
    expect(JSON.parse(options.body as string)).toEqual({ text: '正文', voice_id: 'tide', format: 'pcm', filter_markdown: true });
    expect(speakingId.value).toBe('a'); speakTts('a', '正文'); expect(speakingId.value).toBe('');
    expect((options.signal as AbortSignal).aborted).toBe(true);
    speakTts('b', '字'.repeat(5001)); expect(request).toHaveBeenCalledTimes(1); expect(notified.length).toBe(2); expect(notified[1]).toEqual({ text: '这段正文太长，超过朗读单次上限。', action: undefined });
  } finally { stopTts(); setTtsNotifier(null); Object.assign(globalThis, original); }
});

test('PCM 流式边收边播：首帧 0.1s 起播、后续按顺序续上', async () => {
  const original = { localStorage: globalThis.localStorage, fetch: globalThis.fetch, AudioContext: globalThis.AudioContext, window: globalThis.window };
  const notified: string[] = [];
  setTtsNotifier((text) => { notified.push(text); });
  // 两段 PCM：第一段 4 字节（2 采样），第二段 3 字节（1 采样 + 1 奇数字节，奇数字节留到下一段、不单独成段）。
  const chunks = [new Uint8Array([0x00, 0x40, 0x00, 0x40]), new Uint8Array([0x00, 0x40, 0x7f])];
  let calls = 0;
  const reader = { read: () => Promise.resolve(calls < chunks.length ? { done: false, value: chunks[calls++] } : { done: true, value: undefined }), cancel: () => Promise.resolve() };
  const request = mock(() => Promise.resolve({ ok: true, body: { getReader: () => reader } } as unknown as Response));
  const starts: number[] = [];
  const buffers: { length: number; rate: number }[] = [];
  class BufferMock { duration: number; constructor(length: number, rate: number) { this.duration = length / rate; buffers.push({ length, rate }); } copyToChannel() {} }
  class SourceMock { buffer: unknown = null; onended: (() => void) | null = null; connect() {} start(when: number) { starts.push(when); } stop() {} }
  class AudioMock {
    destination = {}; currentTime = 0;
    resume() { return Promise.resolve(); }
    close() { return Promise.resolve(); }
    createBuffer(channels: number, length: number, rate: number) { return new BufferMock(length, rate) as unknown as AudioBuffer; }
    createBufferSource() { return new SourceMock() as unknown as AudioBufferSourceNode; }
  }
  Object.assign(globalThis, { localStorage: storage, fetch: request, AudioContext: AudioMock });
  try {
    memory.clear(); setExternalProvider('tts', 'deepseek'); setTtsKey('test-value'); setTtsVoice('stella');
    speakTts('a', '正文');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(request).toHaveBeenCalledTimes(1);
    // 两段各成一个 AudioBuffer，都是单声道 24kHz；第一段 0.1s 起播，第二段紧跟其后。
    expect(buffers).toEqual([{ length: 2, rate: 24000 }, { length: 1, rate: 24000 }]);
    expect(starts.length).toBe(2);
    expect(starts[0]).toBeCloseTo(0.1, 5);
    expect(starts[1]).toBeGreaterThan(starts[0]);
    expect(speakingId.value).toBe('a');
    expect(notified).toEqual([]);
    speakTts('a', '正文'); expect(speakingId.value).toBe('');
  } finally { stopTts(); setTtsNotifier(null); Object.assign(globalThis, original); }
});
