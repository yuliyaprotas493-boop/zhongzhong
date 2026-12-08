import { readonly, ref } from 'vue';
import { SOUND_KEY } from '../text/storageKeys';

type Sound = 'select' | 'page' | 'breakthrough' | 'ending' | 'failure';

function readEnabled() {
  try { return localStorage.getItem(SOUND_KEY) === '1'; } catch { return false; }
}

const enabled = ref(readEnabled());
export const soundEnabled = readonly(enabled);
let context: AudioContext | undefined;
let output: GainNode | undefined;
let resuming: Promise<void> | undefined;
let voice: GainNode | undefined;
let visibilityBound = false;

function silence() {
  voice?.disconnect();
  voice = undefined;
}

function bindVisibility() {
  if (visibilityBound) return;
  document.addEventListener('visibilitychange', () => { if (document.hidden) silence(); });
  visibilityBound = true;
}

function getAudio() {
  if (context) return context;
  const audio = new AudioContext();
  const gain = audio.createGain();
  gain.gain.value = 0.32;
  gain.connect(audio.destination);
  bindVisibility();
  output = gain;
  context = audio;
  return audio;
}

function resumeAudio(audio: AudioContext) {
  return resuming ??= audio.resume().finally(() => { resuming = undefined; });
}

export function unlockSound(event: Event) {
  if (!event.isTrusted || !enabled.value || document.hidden) return;
  try {
    const audio = getAudio();
    if (audio.state !== 'running') void resumeAudio(audio).catch(() => {});
  } catch {}
}

export function toggleSound(event: Event) {
  enabled.value = !enabled.value;
  if (enabled.value) unlockSound(event);
  else silence();
  try { localStorage.setItem(SOUND_KEY, enabled.value ? '1' : '0'); } catch {}
}

export function playSound(sound: Sound) {
  if (!enabled.value || document.hidden) return;
  try {
    const audio = getAudio();
    if (audio.state === 'running') playVoice(audio, sound);
    else void resumeAudio(audio).then(() => playVoice(audio, sound)).catch(() => {});
  } catch {}
}

function playVoice(audio: AudioContext, sound: Sound) {
  if (!enabled.value || audio.state !== 'running' || !output || document.hidden) return;
  try {
    silence();
    const channel = audio.createGain();
    voice = channel;
    channel.connect(output);
    const start = audio.currentTime;
    function envelope(source: AudioScheduledSourceNode, peak: number, attack: number, duration: number, delay = 0, via?: AudioNode) {
      const time = start + delay;
      const gain = audio!.createGain();
      gain.gain.setValueAtTime(0, time);
      gain.gain.linearRampToValueAtTime(peak, time + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
      source.connect(via ?? gain);
      via?.connect(gain);
      gain.connect(channel);
      source.start(time);
      source.stop(time + duration);
    }
    function tone(frequency: number, peak: number, attack: number, duration: number, end = frequency) {
      const oscillator = audio!.createOscillator();
      oscillator.frequency.setValueAtTime(frequency, start);
      oscillator.frequency.exponentialRampToValueAtTime(end, start + duration);
      envelope(oscillator, peak, attack, duration);
    }
    function paper(duration: number, peak: number, from: number, to: number, delay = 0) {
      const buffer = audio!.createBuffer(1, Math.ceil(audio!.sampleRate * duration), audio!.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let index = 0; index < samples.length; index++) samples[index] = Math.random() * 2 - 1;
      const source = audio!.createBufferSource();
      source.buffer = buffer;
      const filter = audio!.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(from, start + delay);
      filter.frequency.exponentialRampToValueAtTime(to, start + delay + duration);
      envelope(source, peak, 0.012, duration, delay, filter);
    }
    switch (sound) {
      case 'select':
        tone(1180, 0.16, 0.002, 0.048, 840);
        break;
      case 'page':
        paper(0.13, 0.36, 2800, 700);
        paper(0.075, 0.16, 3600, 1500, 0.045);
        break;
      case 'breakthrough':
        tone(784, 0.24, 0.022, 0.42);
        tone(1770, 0.055, 0.016, 0.25);
        break;
      case 'ending':
        tone(294, 0.29, 0.026, 0.85);
        tone(590, 0.095, 0.016, 0.64);
        tone(794, 0.036, 0.012, 0.42);
        break;
      case 'failure':
        tone(218, 0.19, 0.013, 0.17, 146);
        break;
    }
  } catch { silence(); }
}
