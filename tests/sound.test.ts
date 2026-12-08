import { expect, mock, test } from 'bun:test';
import { SOUND_KEY } from '../src/wanshi/text/storageKeys';

test('playSound initializes audio and plays the first sound after resume without unlockSound', async () => {
  const resume = Promise.withResolvers<void>();
  const start = mock(() => {});
  const audioParam = {
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
  };
  const requestResume = mock(async function (this: MockAudioContext) {
    await resume.promise;
    this.state = 'running';
  });
  class MockAudioContext {
    state = 'suspended';
    currentTime = 1;
    destination = {};
    resume = requestResume;
    createGain() {
      return { gain: { ...audioParam }, connect() {}, disconnect() {} };
    }
    createOscillator() {
      return { frequency: audioParam, connect() {}, start, stop() {} };
    }
  }
  const globals = {
    localStorage: { getItem: (key: string) => key === SOUND_KEY ? '1' : null },
    AudioContext: MockAudioContext,
    document: { hidden: false, addEventListener() {} },
  };
  const originals = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: globals.localStorage });
    const { playSound, soundEnabled } = await import('../src/wanshi/core/sound');
    for (const key of ['AudioContext', 'document'] as const) {
      Object.defineProperty(globalThis, key, { configurable: true, value: globals[key] });
    }

    expect(soundEnabled.value).toBe(true);
    playSound('select');
    expect(requestResume).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();

    resume.resolve();
    await Bun.sleep(0);

    expect(start).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledWith(1);
  } finally {
    for (const [key, original] of originals) {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    }
  }
});
