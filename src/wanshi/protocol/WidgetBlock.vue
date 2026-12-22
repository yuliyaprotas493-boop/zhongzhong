<script setup lang="ts">
// 自由流式交互组件渲染舞台（v8 · 外框克制 × 舞台解放 × window.ZZ 现实引擎）
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type { GameState, WidgetBlock } from '../types';
import { initWidgetWasm, prepareWidgetHtml } from './widgetWasm';

// 模块级缓存本地 Three.js 源码，父页面同源拉取一次，跨 postMessage 注入 iframe 彻底规避 srcdoc origin=null 的 CORS 限制
let localThreeCodePromise: Promise<string | null> | null = null;
function fetchLocalThreeCode(): Promise<string | null> {
  if (localThreeCodePromise) return localThreeCodePromise;
  if (typeof window === 'undefined') return Promise.resolve(null);
  const url = new URL('./vendor/three.module.min.js', window.location.href).href;
  localThreeCodePromise = fetch(url)
    .then(r => (r.ok ? r.text() : null))
    .catch(() => null);
  return localThreeCodePromise;
}

const props = defineProps<{ block: WidgetBlock; state?: GameState }>();
const emit = defineEmits<{ (e: 'send', text: string): void; (e: 'error', message: string): void }>();

const expanded = ref(false);
const collapsed = ref(false);
const iframeEl = ref<HTMLIFrameElement | null>(null);
const frameHeight = ref(96);
const iframeReady = ref(false);
const submittedText = ref<string | null>(null);
const channelId = `zzw-${props.block.id}`;

let lastHash = -1;
let rafId: number | null = null;
let scriptsActivated = false;
let inViewport = true;
let themeObserver: MutationObserver | null = null;
let visObserver: IntersectionObserver | null = null;

const isStreaming = computed(() => !!props.block.streaming);
const isHidden = computed(() => !!submittedText.value && collapsed.value && !expanded.value);

function buildStateSnapshot(): Record<string, unknown> {
  const st = props.state;
  if (!st) return {};
  try {
    return JSON.parse(JSON.stringify({
      genre: st.genre,
      phase: st.phase,
      stats: st.stats ?? {},
      character: st.character ?? {},
      cultivation: st.cultivation ?? null,
      items: Array.isArray(st.dash?.items) ? st.dash.items.slice(0, 30) : [],
      people: Array.isArray(st.dash?.people) ? st.dash.people.slice(0, 20) : [],
    }));
  } catch {
    return {};
  }
}

const SYNCED_TOKENS = [
  '--bg', '--surface', '--surface-2', '--line', '--line-strong',
  '--ink', '--ink-2', '--muted', '--faint', '--accent', '--accent-soft',
  '--danger', '--success',
] as const;

function readHostTheme(): { vars: Record<string, string>; dark: boolean } {
  const vars: Record<string, string> = {};
  if (typeof window === 'undefined') return { vars, dark: false };
  const root = document.documentElement;
  const cs = window.getComputedStyle(root);
  for (const key of SYNCED_TOKENS) {
    const val = cs.getPropertyValue(key).trim();
    if (val) vars[key] = val;
  }
  const attr = (root.dataset.theme || root.getAttribute('data-color-scheme') || '').toLowerCase();
  const dark = root.classList.contains('dark')
    || /dark|night|ink/.test(attr)
    || (cs.colorScheme || '').includes('dark')
    || (!attr && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  return { vars, dark };
}

function syncVisibility() {
  iframeEl.value?.contentWindow?.postMessage(
    { type: 'zz-widget-visible', id: channelId, visible: inViewport && !isHidden.value, expanded: expanded.value },
    '*',
  );
}

const shellSrcDoc = computed(() => {
  const safeId = JSON.stringify(channelId);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>
:root {
  color-scheme: light dark;
  --bg: #F7F5F0; --surface: #FFFEFB; --surface-2: #F0EDE6;
  --hover: rgba(28,26,23,0.045); --pressed: rgba(28,26,23,0.08);
  --line: rgba(28,26,23,0.09); --line-strong: rgba(28,26,23,0.15);
  --ink: #1C1A17; --ink-2: #3D3934; --muted: #716B64; --faint: #A8A39B;
  --accent: #9A4B27; --accent-soft: #F5E9E0; --danger: #B93A2E; --success: #3C7A4E;
  --focus: rgba(28,26,23,0.18);
  --r-xs: 6px; --r-sm: 10px; --r-md: 12px; --r-lg: 16px; --r-full: 999px;
  --shadow-xs: 0 1px 2px rgba(28,26,23,0.04);
  --shadow-sm: 0 0 0 1px var(--line), 0 1px 2px rgba(28,26,23,0.04);
  --shadow-md: 0 0 0 1px var(--line), 0 2px 8px rgba(28,26,23,0.05), 0 10px 26px rgba(28,26,23,0.07);
  --font-ui: "PingFang SC","HarmonyOS Sans SC","MiSans","Noto Sans CJK SC","Microsoft YaHei",system-ui,sans-serif;
  --font-serif: "Songti SC","Noto Serif CJK SC","STSong",Georgia,serif;
  --font-mono: "SF Mono","JetBrains Mono",ui-monospace,Menlo,monospace;
  --ease: cubic-bezier(0.22,1,0.36,1);
}
html[data-dark="1"] {
  color-scheme: dark;
  --bg: #161513; --surface: #1E1D1A; --surface-2: #282622;
  --hover: rgba(255,250,240,0.05); --pressed: rgba(255,250,240,0.09);
  --line: rgba(255,250,240,0.09); --line-strong: rgba(255,250,240,0.15);
  --ink: #EDE9E2; --ink-2: #CFC9BF; --muted: #9B958C; --faint: #6E6961;
  --accent: #E0956A; --accent-soft: rgba(224,149,106,0.14); --danger: #F0796B; --success: #62B47A;
  --focus: rgba(255,250,240,0.22);
  --shadow-xs: 0 1px 2px rgba(0,0,0,0.32); --shadow-sm: 0 0 0 1px var(--line);
  --shadow-md: 0 0 0 1px var(--line-strong), 0 10px 28px rgba(0,0,0,0.44);
}
*, *::before, *::after { box-sizing: border-box; }
html, body {
  margin: 0; padding: 2px; font: 400 14px/1.55 var(--font-ui);
  background: transparent; color: var(--ink); overflow-x: clip;
  font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}
/* 零权重基础件：低端模型托底高质感，同时绝不劫持自定义样式 */
:where(h1,h2,h3,h4) { margin: 0 0 8px; font-weight: 600; letter-spacing: 0.01em; line-height: 1.4; color: var(--ink); }
:where(h1,h2) { font-size: 16px; }
:where(h3,h4) { font-size: 14px; }
:where(p) { margin: 0 0 8px; color: var(--ink-2); }
:where(label) { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; color: var(--ink); cursor: pointer; }
:where(input[type="text"],input[type="number"],input[type="search"],textarea,select) {
  width: 100%; min-height: 38px; padding: 8px 12px; border-radius: var(--r-sm); border: 0;
  box-shadow: inset 0 0 0 1px var(--line-strong); background: var(--surface); color: var(--ink);
  font: 400 14px/1.4 var(--font-ui); outline: none; transition: box-shadow 140ms var(--ease);
}
:where(input::placeholder,textarea::placeholder) { color: var(--faint); }
:where(input[type="text"],input[type="number"],textarea,select):focus-visible { box-shadow: inset 0 0 0 1px var(--ink), 0 0 0 3px var(--focus); }
:where(input[type="radio"],input[type="checkbox"]) { accent-color: var(--ink); width: 16px; height: 16px; margin: 0; cursor: pointer; }
:where(input[type="range"]) { width: 100%; height: 4px; accent-color: var(--ink); cursor: pointer; }
:where(button) {
  cursor: pointer; min-height: 34px; padding: 7px 14px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 0; border-radius: var(--r-sm); background: var(--surface); color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--line-strong), var(--shadow-xs);
  font: 500 13.5px/1.25 var(--font-ui); letter-spacing: 0.01em;
  transition: background-color 150ms var(--ease), box-shadow 150ms var(--ease), transform 140ms var(--ease), opacity 140ms;
}
:where(button:hover) { background: var(--hover); }
:where(button:active) { transform: scale(0.97); background: var(--pressed); }
:where(button:focus-visible) { outline: none; box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--focus); }
:where(button:disabled) { opacity: 0.4; pointer-events: none; }
:where(button.primary,button.zz-btn-primary,button[type="submit"]) { background: var(--ink); color: var(--surface); box-shadow: none; }
:where(button.primary:hover,button.zz-btn-primary:hover,button[type="submit"]:hover) { background: color-mix(in srgb, var(--ink) 88%, var(--bg)); }
:where(table) { width: 100%; border-collapse: collapse; font-size: 13px; }
:where(th,td) { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
:where(th) { font-weight: 500; color: var(--muted); font-size: 12px; }
:where(hr) { border: 0; border-top: 1px solid var(--line); margin: 12px 0; }
:where(canvas,svg) { display: block; max-width: 100%; }

/* 外框克制组件 */
.zz-card { background: var(--surface); border-radius: var(--r-md); box-shadow: var(--shadow-sm); padding: 14px 16px; transition: box-shadow 180ms var(--ease), transform 180ms var(--ease); }
.zz-grid { display: grid; gap: 10px; grid-template-columns: repeat(auto-fit, minmax(148px, 1fr)); }
.zz-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.zz-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.zz-segment { display: inline-flex; padding: 2px; gap: 2px; border-radius: var(--r-sm); background: var(--surface-2); }
.zz-muted { color: var(--muted); font-size: 12.5px; }
.zz-serif { font-family: var(--font-serif); }
.zz-mono { font-family: var(--font-mono); font-size: 12px; color: var(--muted); }
.zz-metric { font-size: 24px; font-weight: 600; letter-spacing: -0.015em; font-variant-numeric: tabular-nums; line-height: 1.2; color: var(--ink); }
.zz-badge { height: 21px; padding: 0 8px; border-radius: var(--r-xs); display: inline-flex; align-items: center; gap: 4px; font: 500 11.5px/1 var(--font-ui); background: var(--surface-2); color: var(--muted); }

/* 舞台解放套件：零 JS 也能出真实材质 */
.zz-stage { position: relative; width: 100%; border-radius: var(--r-md); overflow: hidden; isolation: isolate; }
.zz-stage::before { content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 2; box-shadow: inset 0 0 42px rgba(20,16,12,0.12); border-radius: inherit; }
.zz-stage-warm {
  background: radial-gradient(120% 90% at 18% 8%, rgba(255,252,244,0.72), transparent 60%),
              radial-gradient(90% 80% at 88% 92%, rgba(168,146,118,0.14), transparent 62%),
              linear-gradient(180deg, #F8F4EA 0%, #EFE9DC 100%);
  color: #211D18;
  box-shadow: inset 0 0 0 1px rgba(46,36,24,0.10), inset 0 1px 0 rgba(255,255,255,0.65);
}
html[data-dark="1"] .zz-stage-warm {
  background: radial-gradient(120% 90% at 20% 10%, rgba(214,184,140,0.08), transparent 58%),
              linear-gradient(180deg, #24211C 0%, #1B1915 100%);
  color: #EAE4D9;
  box-shadow: inset 0 0 0 1px rgba(255,244,224,0.09);
}
.zz-stage-dark {
  background: radial-gradient(110% 80% at 50% 0%, #1E242B 0%, #101317 58%, #090B0E 100%);
  color: #ECE7DF;
  box-shadow: inset 0 0 0 1px rgba(255,255,255,0.08), 0 8px 24px rgba(0,0,0,0.22);
}
.zz-stage-glass {
  background: linear-gradient(135deg, rgba(255,255,255,0.52), rgba(240,236,228,0.28));
  backdrop-filter: blur(14px) saturate(1.15); -webkit-backdrop-filter: blur(14px) saturate(1.15);
  box-shadow: inset 0 1px 0 rgba(255,255,255,0.7), inset 0 0 0 1px rgba(28,26,23,0.08);
}
html[data-dark="1"] .zz-stage-glass {
  background: linear-gradient(135deg, rgba(42,40,36,0.68), rgba(24,23,20,0.48));
  box-shadow: inset 0 1px 0 rgba(255,250,240,0.12), inset 0 0 0 1px rgba(255,250,240,0.08);
}
.zz-grain::after { content: ""; position: absolute; inset: 0; pointer-events: none; opacity: 0.22; mix-blend-mode: multiply; filter: url(#zz-f-grain); }
html[data-dark="1"] .zz-grain::after { opacity: 0.14; mix-blend-mode: soft-light; }

.zz-mat-brass { background: linear-gradient(145deg,#D8BE86 0%,#B49253 48%,#8C6C34 100%); color: #1F170B; box-shadow: inset 0 1px 0 rgba(255,247,220,0.65), inset 0 -1px 2px rgba(58,40,12,0.4), 0 2px 6px rgba(38,28,12,0.22); }
.zz-mat-jade { background: radial-gradient(120% 100% at 25% 15%,#9BC0AD 0%,#5B8974 52%,#345A4A 100%); color: #F3F8F5; box-shadow: inset 0 1px 1px rgba(225,250,236,0.45), inset 0 -2px 6px rgba(14,34,26,0.38), 0 3px 10px rgba(26,54,42,0.24); }
.zz-mat-lacquer { background: linear-gradient(160deg,#3A1F1D 0%,#221110 55%,#160A09 100%); color: #EFE5D8; box-shadow: inset 0 1px 0 rgba(255,210,190,0.16), 0 4px 14px rgba(15,6,5,0.35); }
.zz-mat-seal { display: inline-flex; align-items: center; justify-content: center; padding: 4px 8px; border-radius: 4px; font-family: var(--font-serif); font-weight: 700; letter-spacing: 0.12em; color: #9E2A22; border: 1.5px solid rgba(158,42,34,0.78); background: rgba(158,42,34,0.05); filter: url(#zz-f-ink); }
:where(.zz-hud) {
  position: absolute; left: 10px; right: 10px; bottom: 10px; z-index: 4;
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding: 7px 10px; border-radius: 10px; background: rgba(18,19,22,0.56); color: #F2EEE6;
  backdrop-filter: blur(10px); -webkit-backdrop-filter: blur(10px);
  border: 1px solid rgba(255,255,255,0.11); font-size: 12px;
  pointer-events: none;
}
:where(.zz-hud[style*="top"]) { bottom: auto; right: auto; }
:where(.zz-hud button, .zz-hud input, .zz-hud select, .zz-hud a) { pointer-events: auto; }
:where(.zz-hud button) { min-height: 26px; padding: 4px 10px; border-radius: 7px; background: rgba(255,255,255,0.16); color: #F6F2EA; box-shadow: none; font-size: 12px; }
:where(.zz-hud button:hover) { background: rgba(255,255,255,0.26); color: #FFFFFF; }
:where(.zz-hud button.active, .zz-hud button[aria-pressed="true"]) { background: #F6F2EA; color: #1C1A17; }
.zz-interactive { touch-action: none; user-select: none; -webkit-user-select: none; cursor: grab; }
.zz-interactive:active { cursor: grabbing; }
body.zz-locked button[type="submit"], body.zz-locked button.primary, body.zz-locked button.zz-btn-primary, body.zz-locked [data-zz-submit] { opacity: 0.42; pointer-events: none; }
.zz-err { margin-top: 8px; padding: 8px 10px; border-radius: 8px; background: rgba(185,58,46,0.09); color: var(--danger); font: 12px var(--font-mono); }
</style>
</head>
<body>
<svg id="zz-defs" aria-hidden="true" style="position:fixed;width:0;height:0;pointer-events:none;overflow:hidden">
  <defs>
    <filter id="zz-f-grain" x="0%" y="0%" width="100%" height="100%">
      <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves="3" stitchTiles="stitch"/>
      <feColorMatrix type="saturate" values="0"/>
    </filter>
    <filter id="zz-f-paper" x="-2%" y="-2%" width="104%" height="104%">
      <feTurbulence type="fractalNoise" baseFrequency="0.045" numOctaves="4" result="n"/>
      <feDiffuseLighting in="n" lighting-color="#fff8ec" surfaceScale="1.35" result="l"><feDistantLight azimuth="48" elevation="58"/></feDiffuseLighting>
      <feBlend in="SourceGraphic" in2="l" mode="multiply"/>
    </filter>
    <filter id="zz-f-ink" x="-5%" y="-5%" width="110%" height="110%">
      <feTurbulence type="fractalNoise" baseFrequency="0.12" numOctaves="2" result="n"/>
      <feDisplacementMap in="SourceGraphic" in2="n" scale="1.35" xChannelSelector="R" yChannelSelector="G"/>
    </filter>
    <filter id="zz-f-relief" x="-10%" y="-10%" width="120%" height="120%">
      <feGaussianBlur in="SourceAlpha" stdDeviation="1.4" result="b"/>
      <feSpecularLighting in="b" surfaceScale="2.2" specularConstant="0.55" specularExponent="18" lighting-color="#fff6e6" result="s"><fePointLight x="-80" y="-120" z="180"/></feSpecularLighting>
      <feComposite in="s" in2="SourceAlpha" operator="in" result="s2"/>
      <feMerge><feMergeNode in="SourceGraphic"/><feMergeNode in="s2"/></feMerge>
    </filter>
  </defs>
</svg>
<div id="zz-root"></div>
<script>
(function(){
  var ID = ${safeId};
  var root = document.getElementById('zz-root');
  var locked = false, visible = true, isExpanded = false, cleanups = [], threePromise = null, audioCtx = null;
  var threeCodeWaiters = [];
  var localThreeCode = null;

  window.zzState = {};
  window.zzSend = function(text){
    if (locked || text == null) return;
    var s = String(text).trim(); if (!s) return;
    locked = true; document.body.classList.add('zz-locked');
    parent.postMessage({ type: 'zz-widget-send', id: ID, text: s }, '*');
  };
  function addCleanup(fn){ if (typeof fn === 'function') cleanups.push(fn); }
  function runCleanups(){ while (cleanups.length) { try { cleanups.pop()(); } catch (e) {} } }

  /* 声触微引擎 */
  function getAudio(){
    try {
      var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch (e) { return null; }
  }
  function tone(c, type, f0, f1, dur, vol, delay){
    var t = c.currentTime + (delay || 0), o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 && f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0007, t + dur);
    o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + dur + 0.01);
  }
  var audio = {
    ctx: getAudio,
    haptic: function(ms){ try { navigator.vibrate && navigator.vibrate(ms || 10); } catch (e) {} },
    tick: function(p){ var c = getAudio(); c && tone(c, 'triangle', 1400 * (p || 1), 320, 0.02, 0.11); },
    click: function(){ var c = getAudio(); c && tone(c, 'sine', 310, 92, 0.036, 0.14); },
    water: function(){ var c = getAudio(); c && tone(c, 'sine', 420, 1060, 0.09, 0.11); },
    stone: function(){
      var c = getAudio(); if (!c) return;
      tone(c, 'sine', 170, 122, 0.055, 0.16); tone(c, 'sine', 920, 660, 0.035, 0.09); tone(c, 'sine', 1740, 1250, 0.022, 0.05);
    },
    chime: function(f){
      var c = getAudio(); if (!c) return; f = f || 528;
      [[1,0.11,1.35],[2.756,0.045,0.75],[5.404,0.018,0.35]].forEach(function(p){ tone(c, 'sine', f * p[0], f * p[0], p[2], p[1]); });
    },
    paper: function(){
      var c = getAudio(); if (!c) return;
      var len = Math.floor(c.sampleRate * 0.11), buf = c.createBuffer(1, len, c.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      var t = c.currentTime, src = c.createBufferSource(), f = c.createBiquadFilter(), g = c.createGain();
      src.buffer = buf; f.type = 'bandpass'; f.Q.value = 1.4;
      f.frequency.setValueAtTime(1100, t); f.frequency.exponentialRampToValueAtTime(2600, t + 0.09);
      g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(0.11, t + 0.015); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.105);
      src.connect(f); f.connect(g); g.connect(c.destination); src.start(t);
    },
    pluck: function(f){
      var c = getAudio(); if (!c) return; f = f || 220;
      var t = c.currentTime, o = c.createOscillator(), lp = c.createBiquadFilter(), g = c.createGain();
      o.type = 'triangle'; o.frequency.setValueAtTime(f, t);
      lp.type = 'lowpass'; lp.frequency.setValueAtTime(f * 7, t); lp.frequency.exponentialRampToValueAtTime(f * 1.4, t + 0.55);
      g.gain.setValueAtTime(0.16, t); g.gain.exponentialRampToValueAtTime(0.0008, t + 0.65);
      o.connect(lp); lp.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.68);
    }
  };

  /* 2D 自动 DPR / 触控 / 离屏休眠画布 */
  function createCanvas(target, drawFn, opts){
    var el = typeof target === 'string' ? document.querySelector(target) : target; if (!el) return null;
    var canvas = el.tagName === 'CANVAS' ? el : document.createElement('canvas');
    if (el.tagName !== 'CANVAS') { canvas.style.cssText = 'width:100%;height:100%'; el.appendChild(canvas); }
    opts = opts || {};
    if (opts.interactive !== false) canvas.classList.add('zz-interactive');
    var ctx = canvas.getContext('2d'), w = 300, h = 200, raf = 0, alive = true, last = performance.now(), start = last;
    var ptr = { x: 0, y: 0, dx: 0, dy: 0, nx: 0.5, ny: 0.5, down: false, active: false };
    function resize(){
      var r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = Math.max(1, r.width || 300); h = Math.max(1, r.height || opts.height || 220);
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function setPtr(e, down){
      var r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
      ptr.dx = ptr.active ? x - ptr.x : 0; ptr.dy = ptr.active ? y - ptr.y : 0;
      ptr.x = x; ptr.y = y; ptr.nx = x / w; ptr.ny = y / h; ptr.active = true;
      if (typeof down === 'boolean') ptr.down = down;
    }
    canvas.addEventListener('pointerdown', function(e){ canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId); setPtr(e, true); });
    canvas.addEventListener('pointermove', function(e){ setPtr(e); });
    canvas.addEventListener('pointerup', function(e){ setPtr(e, false); });
    canvas.addEventListener('pointercancel', function(){ ptr.down = false; ptr.active = false; });
    var ro = window.ResizeObserver ? new ResizeObserver(resize) : null;
    ro && ro.observe(canvas); resize();
    function loop(now){
      if (!alive) return;
      raf = requestAnimationFrame(loop);
      if (!visible) { last = now; return; }
      var dt = Math.min((now - last) / 1000, 0.05); last = now;
      try { drawFn(ctx, w, h, (now - start) / 1000, ptr, dt); } catch (e) { showErr(e); alive = false; }
      ptr.dx = ptr.dy = 0;
    }
    raf = requestAnimationFrame(loop);
    addCleanup(function(){ alive = false; cancelAnimationFrame(raf); ro && ro.disconnect(); });
    return { canvas: canvas, ctx: ctx, ptr: ptr, resize: resize };
  }

  /* 程序化 PBR 纹理 + Three.js 按需加载 + PMREM 环境光 */
  function mkTex(THREE, draw, rep){
    var c = document.createElement('canvas'); c.width = c.height = 256;
    draw(c.getContext('2d'), 256);
    var t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; if (rep) t.repeat.set(rep, rep);
    t.anisotropy = 4; if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
    addCleanup(function(){ t.dispose(); }); return t;
  }
  function bindTextures(THREE){
    var cache = {};
    function cached(key, size, draw, rep){
      var k = key + ':' + (rep || 1);
      if (cache[k]) return cache[k];
      var c = document.createElement('canvas'); c.width = c.height = size || 256;
      draw(c.getContext('2d'), c.width);
      var t = new THREE.CanvasTexture(c);
      t.wrapS = t.wrapT = THREE.RepeatWrapping; if (rep) t.repeat.set(rep, rep);
      t.anisotropy = 4; if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
      addCleanup(function(){ t.dispose(); });
      cache[k] = t;
      return t;
    }
    function woodDraw(base, dark, light){
      return function(g, s){
        g.fillStyle = base; g.fillRect(0, 0, s, s);
        for (var y = 0; y < s; y++) {
          var wave = Math.sin(y * 0.09) * 10 + Math.sin(y * 0.27) * 4;
          var band = Math.sin((y + wave) * 0.22);
          g.fillStyle = band > 0 ? light : dark;
          g.globalAlpha = Math.abs(band) * 0.22 + 0.04;
          g.fillRect(0, y, s, 1);
        }
        g.globalAlpha = 0.14;
        for (var i = 0; i < 650; i++) {
          g.fillStyle = i % 2 ? dark : light;
          g.fillRect(Math.random() * s, Math.random() * s, 14 + Math.random() * 48, 1);
        }
        g.globalAlpha = 1;
      };
    }
    return {
      paper:   function(r){ return cached('paper', 256, function(g,s){ g.fillStyle='#efe7d6'; g.fillRect(0,0,s,s); for(var i=0;i<2600;i++){var v=215+Math.random()*35|0; g.fillStyle='rgba('+v+','+(v-8)+','+(v-20)+',0.32)'; g.fillRect(Math.random()*s,Math.random()*s,2,1);} }, r||2); },
      stone:   function(r){ return cached('stone', 256, function(g,s){ g.fillStyle='#848078'; g.fillRect(0,0,s,s); for(var i=0;i<2800;i++){var v=85+Math.random()*95|0; g.fillStyle='rgba('+v+','+v+','+(v-5)+',0.26)'; g.fillRect(Math.random()*s,Math.random()*s,3,3);} }, r||2); },
      concrete:function(r){ return cached('concrete', 256, function(g,s){ g.fillStyle='#b8b4ac'; g.fillRect(0,0,s,s); for(var i=0;i<3200;i++){var v=145+Math.random()*65|0; g.fillStyle='rgba('+v+','+v+','+(v-3)+',0.22)'; g.fillRect(Math.random()*s,Math.random()*s,2,2);} }, r||2); },
      wood:    function(r){ return cached('wood', 256, woodDraw('#7b573b', '#4d331f', '#a27955'), r||2); },
      oak:     function(r){ return cached('oak', 256, woodDraw('#c6a47e', '#9b7752', '#dec3a0'), r||2); },
      walnut:  function(r){ return cached('walnut', 256, woodDraw('#5c3d28', '#362013', '#7d573d'), r||2); },
      marble:  function(r){ return cached('marble', 256, function(g,s){
        g.fillStyle='#f3f0ea'; g.fillRect(0,0,s,s);
        for (var v = 0; v < 14; v++) {
          g.beginPath(); var y0 = Math.random() * s; g.moveTo(0, y0);
          for (var x = 0; x <= s; x += 16) g.lineTo(x, y0 + Math.sin(x * 0.03 + v * 1.7) * 26 + (Math.random() - 0.5) * 10);
          g.strokeStyle = v % 3 === 0 ? 'rgba(130,124,116,0.22)' : 'rgba(175,168,158,0.16)';
          g.lineWidth = v % 3 === 0 ? 2.2 : 1; g.stroke();
        }
      }, r||2); },
      leather: function(r){ return cached('leather', 256, function(g,s){
        g.fillStyle='#342c26'; g.fillRect(0,0,s,s);
        for (var i = 0; i < 2400; i++) {
          var x = Math.random()*s, y = Math.random()*s, v = 36 + Math.random()*36|0;
          g.fillStyle='rgba('+v+','+(v-4)+','+(v-8)+',0.45)'; g.beginPath(); g.arc(x,y,1.4,0,Math.PI*2); g.fill();
        }
      }, r||3); },
      fabric:  function(r){ return cached('fabric', 256, function(g,s){
        g.fillStyle='#d8d2c6'; g.fillRect(0,0,s,s);
        for (var y = 0; y < s; y += 4) { g.fillStyle='rgba(80,74,66,0.08)'; g.fillRect(0,y,s,1); }
        for (var x = 0; x < s; x += 4) { g.fillStyle='rgba(80,74,66,0.07)'; g.fillRect(x,0,1,s); }
      }, r||4); },
      metal:   function(r){ return cached('metal', 256, function(g,s){ g.fillStyle='#c4c1ba'; g.fillRect(0,0,s,s); for(var y=0;y<s;y++){var v=165+Math.random()*55|0; g.fillStyle='rgba('+v+','+v+','+v+',0.32)'; g.fillRect(0,y,s,1);} }, r||1); },
      brushedMetal: function(r){ return cached('bmetal', 256, function(g,s){ g.fillStyle='#cfd0d2'; g.fillRect(0,0,s,s); for(var y=0;y<s;y++){var v=175+Math.random()*50|0; g.fillStyle='rgba('+v+','+v+','+(v+2)+',0.38)'; g.fillRect(0,y,s,1);} }, r||2); },
      water:   function(r){ return cached('water', 256, function(g,s){ g.fillStyle='#1d3c47'; g.fillRect(0,0,s,s); for(var i=0;i<220;i++){var x=Math.random()*s,y=Math.random()*s,gr=g.createRadialGradient(x,y,1,x,y,16); gr.addColorStop(0,'rgba(180,225,235,0.16)'); gr.addColorStop(1,'rgba(20,50,60,0)'); g.fillStyle=gr; g.fillRect(x-16,y-16,32,32);} }, r||3); },
      canvas:  function(w, h, drawFn){
        var c = document.createElement('canvas'); c.width = w || 512; c.height = h || 512;
        var g = c.getContext('2d');
        if (typeof drawFn === 'function') drawFn(g, c.width, c.height);
        var t = new THREE.CanvasTexture(c);
        t.anisotropy = 8; if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace;
        t.redraw = function(fn){ (fn || drawFn)(g, c.width, c.height); t.needsUpdate = true; };
        addCleanup(function(){ t.dispose(); });
        return t;
      },
      screen: function(kind){
        var k = kind || 'code';
        return cached('screen:' + k, 512, function(g, s){
          if (k === 'phone') {
            var gr = g.createLinearGradient(0, 0, 0, s);
            gr.addColorStop(0, '#182436'); gr.addColorStop(0.55, '#3b2c38'); gr.addColorStop(1, '#c97b54');
            g.fillStyle = gr; g.fillRect(0, 0, s, s);
            g.fillStyle = 'rgba(255,255,255,0.92)'; g.textAlign = 'center';
            g.font = '600 92px system-ui,sans-serif'; g.fillText('14:32', s/2, 165);
            g.font = '400 24px system-ui,sans-serif'; g.fillStyle = 'rgba(255,255,255,0.75)'; g.fillText('星期五 · 晴 22°C', s/2, 208);
            g.fillStyle = 'rgba(255,255,255,0.16)'; g.fillRect(48, 280, s-96, 84);
            g.fillStyle = 'rgba(255,255,255,0.9)'; g.textAlign = 'left'; g.font = '500 22px system-ui,sans-serif'; g.fillText('新消息 · 准备出发', 72, 330);
          } else if (k === 'dashboard') {
            g.fillStyle = '#14171c'; g.fillRect(0, 0, s, s);
            g.fillStyle = '#1e232b'; g.fillRect(24, 24, s-48, 120); g.fillRect(24, 164, s-48, 324);
            g.fillStyle = '#e8e2d8'; g.font = '600 42px system-ui,sans-serif'; g.fillText('98.4%', 48, 96);
            g.fillStyle = '#e0956a'; g.font = '400 20px system-ui,sans-serif'; g.fillText('SYSTEM NOMINAL · LIVE', 48, 128);
            g.strokeStyle = '#e0956a'; g.lineWidth = 4; g.beginPath();
            for (var x = 44; x < s - 44; x += 18) {
              var y = 340 - Math.sin(x * 0.03) * 58 - Math.cos(x * 0.07) * 28;
              if (x === 44) g.moveTo(x, y); else g.lineTo(x, y);
            }
            g.stroke();
          } else if (k === 'map') {
            g.fillStyle = '#ece5d5'; g.fillRect(0, 0, s, s);
            g.strokeStyle = 'rgba(110,92,70,0.28)'; g.lineWidth = 2;
            for (var r = 40; r < 240; r += 34) { g.beginPath(); g.ellipse(s*0.48, s*0.52, r*1.2, r*0.78, 0.3, 0, Math.PI*2); g.stroke(); }
            g.strokeStyle = '#9a4b27'; g.lineWidth = 4; g.setLineDash([10, 8]);
            g.beginPath(); g.moveTo(90, 410); g.quadraticCurveTo(240, 290, 390, 120); g.stroke(); g.setLineDash([]);
            g.fillStyle = '#9a4b27'; g.beginPath(); g.arc(390, 120, 11, 0, Math.PI*2); g.fill();
          } else {
            g.fillStyle = '#191b1f'; g.fillRect(0, 0, s, s);
            g.fillStyle = '#23262c'; g.fillRect(0, 0, s, 38);
            ['#ff5f56','#ffbd2e','#27c93f'].forEach(function(col, idx){ g.fillStyle = col; g.beginPath(); g.arc(24 + idx * 22, 19, 6, 0, Math.PI*2); g.fill(); });
            var lines = [
              ['#c678dd', 'const ', '#e5c07b', 'world ', '#abb2bf', '= createStage();'],
              ['#61afef', 'sculpt', '#abb2bf', '.placeOn(laptop, desk);'],
              ['#98c379', '// ACES Filmic · Soft Shadows'],
              ['#c678dd', 'return ', '#e06c75', 'render', '#abb2bf', '(scene, camera);']
            ];
            g.font = '500 22px ui-monospace,monospace';
            for (var row = 0; row < 10; row++) {
              var py = 82 + row * 40, segs = lines[row % lines.length], px = 36 + (row % 3) * 14;
              for (var j = 0; j < segs.length; j += 2) {
                g.fillStyle = segs[j]; g.fillText(segs[j+1], px, py); px += g.measureText(segs[j+1]).width;
              }
            }
          }
        }, 1);
      }
    };
  }
  function loadThree(){
    if (window.THREE) return Promise.resolve(window.THREE);
    if (threePromise) return threePromise;
    threePromise = (async function(){
      // 1. 优先向父页面请求本地离线 Three.js 源码并在 iframe 内建 Blob URL（零 CORS、秒开、断网可用）
      try {
        var code = localThreeCode;
        if (!code) {
          code = await new Promise(function(resolve){
            var done = false;
            var t = setTimeout(function(){ if (!done) { done = true; resolve(null); } }, 2500);
            threeCodeWaiters.push(function(c){ if (!done) { done = true; clearTimeout(t); resolve(c); } });
            parent.postMessage({ type: 'zz-widget-need-three', id: ID }, '*');
          });
        }
        if (code) {
          var blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
          try {
            var mLocal = await import(blobUrl);
            URL.revokeObjectURL(blobUrl);
            if (mLocal && mLocal.WebGLRenderer) { window.THREE = mLocal; return mLocal; }
          } catch (e) { URL.revokeObjectURL(blobUrl); }
        }
      } catch (e) {}
      // 2. 兜底 CDN
      var urls = (window.__ZZ_THREE_URL__ ? [window.__ZZ_THREE_URL__] : []).concat([
        'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js',
        'https://unpkg.com/three@0.170.0/build/three.module.min.js',
        'https://esm.sh/three@0.170.0'
      ]);
      for (var i = 0; i < urls.length; i++) {
        try { var m = await import(urls[i]); if (m && m.WebGLRenderer) { window.THREE = m; return m; } } catch (e) {}
      }
      throw new Error('3D 引擎加载失败（网络受限）');
    })();
    return threePromise;
  }
  function bakeEnv(THREE, renderer, preset){
    var pals = {
      studio: ['#d9d2c5','#f5f1e8','#8b8378','#fffaf2','#dce6f4'],
      sunset: ['#2c3654','#f0945d','#342721','#ffd69e','#9e74c4'],
      night:  ['#0d1628','#1e2e4a','#0d111a','#b8d4ff','#f2b685'],
      mist:   ['#cbd6da','#e7eceb','#838c89','#ffffff','#cbe0d8'],
      space:  ['#040711','#0c1528','#03050a','#fff4dc','#7eb4ff']
    };
    var p = pals[preset] || pals.studio, envScene = new THREE.Scene();
    var skyGeo = new THREE.SphereGeometry(24, 28, 18);
    var skyMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { cTop:{value:new THREE.Color(p[0])}, cMid:{value:new THREE.Color(p[1])}, cBot:{value:new THREE.Color(p[2])} },
      vertexShader: 'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'uniform vec3 cTop,cMid,cBot;varying vec3 vP;void main(){float h=normalize(vP).y;vec3 c=h>0.0?mix(cMid,cTop,pow(h,0.7)):mix(cMid,cBot,pow(-h,0.65));gl_FragColor=vec4(c,1.0);}'
    });
    envScene.add(new THREE.Mesh(skyGeo, skyMat));
    // RoomEnvironment 级多柔光箱 + 暗反差条：让金属/玻璃/釉面呈现真实摄影棚反射层次
    var disposables = [skyGeo, skyMat];
    function addPanel(w, h, pos, col, mult){
      var g = new THREE.PlaneGeometry(w, h);
      var m = new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(mult), side: THREE.DoubleSide });
      var mesh = new THREE.Mesh(g, m);
      mesh.position.set(pos[0], pos[1], pos[2]); mesh.lookAt(0, 0, 0);
      envScene.add(mesh); disposables.push(g, m);
    }
    addPanel(14, 14, [0, 14, 0], p[3], preset === 'night' || preset === 'space' ? 1.6 : 2.8);
    addPanel(10, 8, [10, 7, 8], p[3], 3.2);
    addPanel(10, 7, [-11, 5, -4], p[4], 1.8);
    addPanel(12, 5, [0, 4, -12], p[3], 2.2);
    addPanel(9, 6, [-6, 2, 10], '#1a1816', 0.35);
    addPanel(9, 6, [8, 2, -8], '#1c1a17', 0.4);
    var pmrem = new THREE.PMREMGenerator(renderer), rt = pmrem.fromScene(envScene, 0.035);
    pmrem.dispose();
    disposables.forEach(function(d){ d.dispose(); });
    return rt;
  }

  /* 一行构建现实级 3D PBR/Shader 舞台 */
  function createScene3d(target, setupFn, opts){
    var el = typeof target === 'string' ? document.querySelector(target) : target;
    if (!el) return Promise.resolve(null);
    opts = opts || {}; el.classList.add('zz-interactive');
    if (!el.style.minHeight && !el.style.height) el.style.height = (opts.height || 300) + 'px';
    if (el.__zzDispose) { try { el.__zzDispose(); } catch (e) {} }
    var prom = loadThree().then(function(THREE){
      var isCanvas = el.tagName === 'CANVAS';
      var w = Math.max(1, el.clientWidth || (el.parentElement && el.parentElement.clientWidth) || 320);
      var h = Math.max(1, el.clientHeight || opts.height || 300);
      var lastW = w, lastH = h;
      var renderer = new THREE.WebGLRenderer({
        canvas: isCanvas ? el : undefined,
        antialias: true, alpha: opts.alpha !== false, powerPreference: 'high-performance', logarithmicDepthBuffer: true
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = opts.exposure || 1.15;
      if (THREE.SRGBColorSpace) renderer.outputColorSpace = THREE.SRGBColorSpace;
      if (opts.shadows !== false) { renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; }
      if (!isCanvas) {
        renderer.domElement.style.cssText = 'width:100%;height:100%';
        el.appendChild(renderer.domElement);
      } else {
        el.style.width = el.style.width || '100%';
        el.style.height = el.style.height || (h + 'px');
      }

      var scene = new THREE.Scene();
      if (opts.bg && opts.bg !== 'transparent') scene.background = new THREE.Color(opts.bg);
      var envPreset = opts.env || 'studio';
      var envRT = bakeEnv(THREE, renderer, envPreset);
      scene.environment = envRT.texture;
      if (opts.envBg === true) scene.background = envRT.texture;

      var camera = new THREE.PerspectiveCamera(opts.fov || 42, w / h, 0.05, 1200);
      var tTheta = opts.theta != null ? opts.theta : 0.65, tPhi = opts.phi != null ? opts.phi : 1.12, tRadius = opts.radius != null ? opts.radius : 4.2;
      var autoRotVal = opts.autoRotate === true ? 0.18 : (typeof opts.autoRotate === 'number' ? opts.autoRotate : (opts.autoRotate === false ? 0 : 0.18));
      var followTarget = null, followOffset = null;
      var orbit = {
        enabled: true,
        theta: tTheta, phi: tPhi, radius: tRadius, target: new THREE.Vector3(0,0,0),
        autoRotate: autoRotVal,
        minDist: opts.minDist || 1.4, maxDist: opts.maxDist || 18, maxPolarAngle: Math.PI - 0.14,
        set: function(th, ph, r){
          if (th != null) { this.theta = tTheta = th; }
          if (ph != null) { this.phi = tPhi = ph; }
          if (r != null) { this.radius = tRadius = r; }
        },
        update: function(){ syncOrbitFromCamera(); },
        follow: function(obj, offset){
          followTarget = obj || null;
          if (obj) {
            followOffset = offset ? (offset.isVector3 ? offset.clone() : new THREE.Vector3(offset[0]||0, offset[1]||4, offset[2]||12)) : null;
            if (followOffset) {
              var d = followOffset.length();
              if (d > 0.5) { tRadius = orbit.radius = d; orbit.maxDist = Math.max(orbit.maxDist, d * 4); }
            }
          } else {
            followOffset = null;
          }
        }
      };
      // 兼容模型习惯的 OrbitControls 属性别名
      Object.defineProperties(orbit, {
        minDistance: { get: function(){ return orbit.minDist; }, set: function(v){ if (typeof v === 'number') orbit.minDist = v; } },
        maxDistance: { get: function(){ return orbit.maxDist; }, set: function(v){ if (typeof v === 'number') orbit.maxDist = v; } },
        autoRotateSpeed: { get: function(){ return orbit.autoRotate; }, set: function(v){ if (typeof v === 'number') orbit.autoRotate = v; } }
      });
      var pts = new Map(), pinch = 0, dragging = false, dom = renderer.domElement;
      function applyCam(){
        var sp = Math.sin(orbit.phi);
        camera.position.set(orbit.target.x + orbit.radius * sp * Math.sin(orbit.theta), orbit.target.y + orbit.radius * Math.cos(orbit.phi), orbit.target.z + orbit.radius * sp * Math.cos(orbit.theta));
        camera.lookAt(orbit.target);
      }
      function syncOrbitFromCamera(){
        var dx = camera.position.x - orbit.target.x;
        var dy = camera.position.y - orbit.target.y;
        var dz = camera.position.z - orbit.target.z;
        var dist = Math.hypot(dx, dy, dz);
        if (dist > 0.01) {
          tRadius = orbit.radius = dist;
          tPhi = orbit.phi = Math.max(0.14, Math.min(orbit.maxPolarAngle, Math.acos(Math.max(-1, Math.min(1, dy / dist)))));
          tTheta = orbit.theta = Math.atan2(dx, dz);
          if (dist > orbit.maxDist) orbit.maxDist = dist * 2.2;
          if (dist * 4 > camera.far) { camera.far = dist * 8; camera.updateProjectionMatrix(); }
        }
      }
      function fitSceneToCamera(){
        if (!THREE.Box3) return;
        try {
          var box = new THREE.Box3();
          scene.children.forEach(function(ch){
            if (ch && !ch.isLight && !ch.userData.__zzAutoFloor) box.expandByObject(ch);
          });
          if (box.isEmpty()) return;
          var size = new THREE.Vector3(), center = new THREE.Vector3();
          box.getSize(size); box.getCenter(center);
          var maxDim = Math.max(size.x, size.y, size.z);
          if (!isFinite(maxDim) || maxDim <= 0.01) return;
          if (orbit.target.lengthSq() < 0.0001) orbit.target.copy(center);
          var fovRad = (camera.fov * Math.PI) / 180;
          var sphereR = size.length() * 0.5;
          var fitDist = Math.max(2.6, Math.min((sphereR * 1.35) / Math.sin(fovRad / 2), 260));
          tRadius = orbit.radius = fitDist;
          if (tPhi > 1.15) tPhi = orbit.phi = 1.05;
          orbit.minDist = Math.min(orbit.minDist, Math.max(0.6, fitDist * 0.15));
          orbit.maxDist = Math.max(orbit.maxDist, fitDist * 3.0);
          if (fitDist * 4 > camera.far) { camera.far = fitDist * 10; camera.updateProjectionMatrix(); }
        } catch (e) {}
      }
      var fallbackKeyLight = null;
      function ensureFallbackLights(){
        var hasLight = false;
        scene.traverse(function(o){ if (o && o.isLight) hasLight = true; });
        if (hasLight) return;
        var hemi = new THREE.HemisphereLight(
          envPreset === 'night' ? 0x8fb4e8 : envPreset === 'sunset' ? 0xffcaa0 : 0xfff8ee,
          envPreset === 'night' ? 0x1e2430 : 0x5c5246,
          envPreset === 'night' ? 0.9 : 1.05
        );
        scene.add(hemi);
        var key = new THREE.DirectionalLight(
          envPreset === 'sunset' ? 0xffc692 : envPreset === 'night' ? 0xc2d8ff : 0xfff7ec,
          envPreset === 'night' ? 1.5 : 2.3
        );
        key.position.set(8, 13, 7);
        if (opts.shadows !== false) {
          key.castShadow = true;
          key.shadow.mapSize.set(2048, 2048);
          key.shadow.camera.left = -10; key.shadow.camera.right = 10;
          key.shadow.camera.top = 10; key.shadow.camera.bottom = -10;
          key.shadow.camera.near = 0.2; key.shadow.camera.far = 50;
          key.shadow.bias = -0.0003; key.shadow.normalBias = 0.018;
          key.shadow.radius = 3;
        }
        fallbackKeyLight = key;
        scene.add(key);
        var rim = new THREE.DirectionalLight(envPreset === 'night' ? 0x88b2e8 : 0xeaf0fa, 1.15);
        rim.position.set(-8, 7, -10);
        scene.add(rim);
      }
      applyCam();
      var initCamX = camera.position.x, initCamY = camera.position.y, initCamZ = camera.position.z;
      dom.addEventListener('pointerdown', function(e){
        dom.setPointerCapture && dom.setPointerCapture(e.pointerId);
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); dragging = true;
        if (pts.size === 2) { var a = Array.from(pts.values()); pinch = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y); }
      });
      dom.addEventListener('pointermove', function(e){
        var prev = pts.get(e.pointerId); if (!prev) return;
        var dx = e.clientX - prev.x, dy = e.clientY - prev.y;
        pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.size === 1) { tTheta -= dx * 0.0085; tPhi = Math.max(0.14, Math.min(orbit.maxPolarAngle, tPhi - dy * 0.0075)); }
        else if (pts.size === 2) {
          var a = Array.from(pts.values()), d = Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y);
          if (pinch > 0) tRadius = Math.max(orbit.minDist, Math.min(orbit.maxDist, tRadius * (pinch / Math.max(10, d))));
          pinch = d;
        }
      });
      function up(e){ pts.delete(e.pointerId); if (!pts.size) dragging = false; }
      dom.addEventListener('pointerup', up); dom.addEventListener('pointercancel', up);
      dom.addEventListener('dblclick', fitSceneToCamera);
      dom.addEventListener('webglcontextlost', function(e){ e.preventDefault(); showErr('WebGL 上下文暂时丢失，请刷新重试'); });
      if (opts.wheelZoom !== false) dom.addEventListener('wheel', function(e){
        // 常规状态下把滚轮留给页面滚动，绝不卡死用户滑屏；全屏或按住 Ctrl 时才缩放 3D
        if (!isExpanded && !e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        tRadius = Math.max(orbit.minDist, Math.min(orbit.maxDist, tRadius * (1 + e.deltaY * 0.001)));
      }, { passive: false });

      var ro = window.ResizeObserver ? new ResizeObserver(function(){
        var nw = el.clientWidth, nh = el.clientHeight;
        if (nw < 2 || nh < 2) return;
        if (Math.abs(nw - lastW) <= 1 && Math.abs(nh - lastH) <= 1) return;
        lastW = nw; lastH = nh;
        camera.aspect = nw / nh; camera.updateProjectionMatrix();
        renderer.setSize(nw, nh, false);
        renderer.render(scene, camera);
      }) : null;
      ro && ro.observe(el);

      var frameCbs = [], alive = true, raf = 0, last = performance.now(), start = last;
      var tmpFollow = new THREE.Vector3();
      function toHex(c, fb){
        try {
          if (c == null) return fb || '#ffbb66';
          if (typeof c === 'number') return '#' + ('000000' + (c >>> 0).toString(16)).slice(-6);
          return '#' + new THREE.Color(c).getHexString();
        } catch (e) { return fb || '#ffbb66'; }
      }
      var fx = {
        glow: function(arg0, arg1, arg2){
          var attachTo = (arg0 && arg0.isObject3D) ? arg0 : null;
          var color = attachTo ? arg1 : arg0;
          var sizeOrScale = attachTo ? arg2 : arg1;
          var hex = toHex(color, '#ffbb66');
          var s = attachTo ? 128 : Math.max(16, Math.min(512, Number(sizeOrScale) || 128));
          var c = document.createElement('canvas'); c.width = c.height = s;
          var g = c.getContext('2d'), gr = g.createRadialGradient(s/2, s/2, 0, s/2, s/2, s/2);
          gr.addColorStop(0, '#ffffff');
          gr.addColorStop(0.22, hex);
          gr.addColorStop(0.55, hex + '55');
          gr.addColorStop(1, 'rgba(0,0,0,0)');
          g.fillStyle = gr; g.fillRect(0, 0, s, s);
          var t = new THREE.CanvasTexture(c); addCleanup(function(){ t.dispose(); });
          if (attachTo) {
            var sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.85 }));
            var sc = Number(sizeOrScale) || 8;
            sp.scale.set(sc, sc, 1);
            attachTo.add(sp);
            return sp;
          }
          return t;
        },
        stars: function(scOrCount, countOrRad, maybeRad){
          var targetSc = scene, n = 2200, r = 240;
          if (scOrCount && scOrCount.isObject3D) { targetSc = scOrCount; n = countOrRad || 2200; r = maybeRad || 240; }
          else if (typeof scOrCount === 'number') { n = scOrCount; r = countOrRad || 240; }
          var pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
          var tints = [[1,0.96,0.9],[0.82,0.9,1],[1,0.85,0.72],[0.9,0.94,1]];
          for (var i = 0; i < n; i++) {
            var u = Math.random(), v = Math.random(), th = u * Math.PI * 2, ph = Math.acos(2 * v - 1);
            var d = r * (0.55 + Math.random() * 0.65);
            pos[i*3] = d * Math.sin(ph) * Math.cos(th);
            pos[i*3+1] = d * Math.cos(ph);
            pos[i*3+2] = d * Math.sin(ph) * Math.sin(th);
            var tc = tints[i % tints.length], b = 0.65 + Math.random() * 0.35;
            col[i*3] = tc[0] * b; col[i*3+1] = tc[1] * b; col[i*3+2] = tc[2] * b;
          }
          var geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
          var mat = new THREE.PointsMaterial({ size: 1.5, vertexColors: true, transparent: true, opacity: 0.94, depthWrite: false, blending: THREE.AdditiveBlending });
          var ptsObj = new THREE.Points(geo, mat);
          targetSc.add(ptsObj);
          return ptsObj;
        },
        planet: function(arg0, arg1){
          var targetSc = null, pOpts = arg0 || {};
          if (arg0 && arg0.isObject3D) { targetSc = arg0; pOpts = arg1 || {}; }
          var rad = pOpts.radius || 4, c1 = toHex(pOpts.color1, '#2e6da4'), c2 = toHex(pOpts.color2, '#4a8f5c');
          var c = document.createElement('canvas'); c.width = 512; c.height = 256;
          var g = c.getContext('2d'); g.fillStyle = c1; g.fillRect(0, 0, 512, 256);
          for (var i = 0; i < 180; i++) {
            var x = Math.random() * 512, y = Math.random() * 256, rx = 12 + Math.random() * 48, ry = 8 + Math.random() * 26;
            g.fillStyle = c2; g.globalAlpha = 0.30 + Math.random() * 0.45;
            g.beginPath(); g.ellipse(x, y, rx, ry, Math.random() * 3, 0, Math.PI * 2); g.fill();
          }
          if (pOpts.clouds) {
            for (var k = 0; k < 90; k++) {
              g.fillStyle = '#ffffff'; g.globalAlpha = 0.14 + Math.random() * 0.22;
              g.beginPath(); g.ellipse(Math.random()*512, Math.random()*256, 18+Math.random()*54, 5+Math.random()*12, 0.1, 0, Math.PI*2); g.fill();
            }
          }
          g.globalAlpha = 1;
          var texP = new THREE.CanvasTexture(c);
          if (THREE.SRGBColorSpace) texP.colorSpace = THREE.SRGBColorSpace;
          addCleanup(function(){ texP.dispose(); });
          var grp = new THREE.Group();
          var mat = pOpts.emissive
            ? new THREE.MeshBasicMaterial({ map: texP, color: new THREE.Color(toHex(pOpts.emissive, '#ffaa44')) })
            : new THREE.MeshPhysicalMaterial({ map: texP, roughness: pOpts.roughness != null ? pOpts.roughness : 0.7, metalness: 0.05, clearcoat: pOpts.clouds ? 0.15 : 0 });
          var body = new THREE.Mesh(new THREE.SphereGeometry(rad, 48, 32), mat);
          grp.add(body);
          if (pOpts.atmosphere) {
            var halo = new THREE.Sprite(new THREE.SpriteMaterial({
              map: fx.glow(pOpts.atmosphere, 128), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: pOpts.emissive ? 0.95 : 0.58
            }));
            halo.scale.set(rad * (pOpts.emissive ? 3.8 : 2.55), rad * (pOpts.emissive ? 3.8 : 2.55), 1);
            grp.add(halo);
          }
          if (targetSc) targetSc.add(grp);
          return grp;
        },
        particles: function(arg0, arg1){
          var targetSc = scene, pOpts = arg1 || {};
          if (arg0 && arg0.isObject3D) { targetSc = arg0; pOpts = arg1 || {}; }
          else if (arg0 && typeof arg0 === 'object') { pOpts = arg0; }
          var max = pOpts.max || 500, grav = pOpts.gravity || 0, drag = pOpts.drag != null ? pOpts.drag : 0.98;
          var pos = new Float32Array(max * 3), col = new Float32Array(max * 3);
          var vel = new Float32Array(max * 3), life = new Float32Array(max), maxLife = new Float32Array(max);
          for (var i = 0; i < max; i++) { pos[i*3+1] = -99999; life[i] = 0; }
          var geo = new THREE.BufferGeometry();
          geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
          geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
          var mat = new THREE.PointsMaterial({
            size: pOpts.size || 1.3, map: fx.glow(pOpts.color || '#ff9944', 64),
            vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
          });
          var mesh = new THREE.Points(geo, mat); mesh.frustumCulled = false;
          targetSc.add(mesh);
          var cursor = 0, tmpCol = new THREE.Color();
          function vec3(v){
            if (!v) return [0, 0, 0];
            if (Array.isArray(v)) return [v[0] || 0, v[1] || 0, v[2] || 0];
            return [v.x || 0, v.y || 0, v.z || 0];
          }
          function emit(p, v, lf, hex){
            var idx = cursor; cursor = (cursor + 1) % max;
            var pv = vec3(p), vv = vec3(v);
            pos[idx*3] = pv[0]; pos[idx*3+1] = pv[1]; pos[idx*3+2] = pv[2];
            vel[idx*3] = vv[0]; vel[idx*3+1] = vv[1]; vel[idx*3+2] = vv[2];
            life[idx] = maxLife[idx] = lf || 1.2;
            tmpCol.set(toHex(hex || pOpts.color, '#ffaa44'));
            col[idx*3] = tmpCol.r; col[idx*3+1] = tmpCol.g; col[idx*3+2] = tmpCol.b;
          }
          function burst(origin, count, speed, hexList){
            var n = count || 100, sp = speed || 14, cols = hexList || ['#ffffff', '#ffcc55', '#ff6622', '#cc2200'];
            var ov = vec3(origin);
            for (var k = 0; k < n; k++) {
              var th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1), s = sp * (0.25 + Math.random() * 0.95);
              emit(ov, [Math.sin(ph)*Math.cos(th)*s, Math.cos(ph)*s, Math.sin(ph)*Math.sin(th)*s], 0.7 + Math.random() * 1.4, cols[k % cols.length]);
            }
          }
          function update(dt){
            var d = Math.pow(drag, dt * 60);
            for (var i = 0; i < max; i++) {
              if (life[i] <= 0) continue;
              life[i] -= dt;
              if (life[i] <= 0) { pos[i*3+1] = -99999; continue; }
              vel[i*3] *= d; vel[i*3+1] = vel[i*3+1] * d + grav * dt; vel[i*3+2] *= d;
              pos[i*3] += vel[i*3] * dt; pos[i*3+1] += vel[i*3+1] * dt; pos[i*3+2] += vel[i*3+2] * dt;
              var fade = Math.max(0, life[i] / (maxLife[i] || 1));
              col[i*3] *= (0.97 + 0.03 * fade); col[i*3+1] *= (0.95 + 0.05 * fade); col[i*3+2] *= (0.93 + 0.07 * fade);
            }
            geo.attributes.position.needsUpdate = true;
            geo.attributes.color.needsUpdate = true;
          }
          return { mesh: mesh, system: mesh, points: mesh, emit: emit, burst: burst, update: update };
        }
      };

      /* 通用万物雕塑刀 sculpt + 通用 PBR 材质工厂 mat（不硬编码具体物体，赋予模型造万物的底层能力） */
      var autoTimeUniforms = [];
      function hash2(x, z, seed){
        var n = Math.sin(x * 127.1 + z * 311.7 + (seed || 1) * 74.7) * 43758.5453;
        return n - Math.floor(n);
      }
      function vnoise(x, z, seed){
        var ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
        var ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
        var a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
        return a + (b - a) * ux + (c - a) * uz + (a - b - c + d) * ux * uz;
      }
      function fbm(x, z, seed){
        return vnoise(x, z, seed) * 0.5 + vnoise(x * 2.03, z * 2.03, seed + 7) * 0.25 + vnoise(x * 4.07, z * 4.07, seed + 19) * 0.125 + vnoise(x * 8.1, z * 8.1, seed + 31) * 0.0625;
      }
      var texKit = bindTextures(THREE);
      var matKit = function(kind, color, extra){
        extra = extra || {};
        var hasCol = color != null && color !== '';
        var hex = hasCol ? toHex(color, '#d8d2c6') : '#ffffff';
        var presets = {
          clay:         { color: hasCol ? hex : '#e9e2d6', metalness: 0.0,  roughness: 0.86, sheen: 0.25, sheenRoughness: 0.9 },
          brass:        { color: hasCol ? hex : '#c8a86b', metalness: 0.88, roughness: 0.26, clearcoat: 0.25, bumpMap: texKit.brushedMetal(2), bumpScale: 0.01 },
          metal:        { color: hasCol ? hex : '#c8c6c0', metalness: 0.86, roughness: 0.24, clearcoat: 0.25, bumpMap: texKit.metal(2), bumpScale: 0.018 },
          brushedMetal: { color: hasCol ? hex : '#d4d6d9', metalness: 0.92, roughness: 0.34, roughnessMap: texKit.brushedMetal(2), clearcoat: 0.22, map: texKit.brushedMetal(2), bumpMap: texKit.brushedMetal(2), bumpScale: 0.012 },
          stone:        { color: hasCol ? hex : '#ffffff', metalness: 0.05, roughness: 0.90, roughnessMap: texKit.stone(2), map: texKit.stone(2), bumpMap: texKit.stone(2), bumpScale: 0.06 },
          concrete:     { color: hasCol ? hex : '#ffffff', metalness: 0.02, roughness: 0.92, roughnessMap: texKit.concrete(2), map: texKit.concrete(2), bumpMap: texKit.concrete(2), bumpScale: 0.04 },
          wood:         { color: hasCol ? hex : '#ffffff', metalness: 0.04, roughness: 0.62, roughnessMap: texKit.wood(2), clearcoat: 0.16, map: texKit.wood(2), bumpMap: texKit.wood(2), bumpScale: 0.025 },
          oak:          { color: hasCol ? hex : '#ffffff', metalness: 0.03, roughness: 0.58, roughnessMap: texKit.oak(2), clearcoat: 0.18, map: texKit.oak(2), bumpMap: texKit.oak(2), bumpScale: 0.022 },
          walnut:       { color: hasCol ? hex : '#ffffff', metalness: 0.04, roughness: 0.52, roughnessMap: texKit.walnut(2), clearcoat: 0.28, clearcoatRoughness: 0.22, map: texKit.walnut(2), bumpMap: texKit.walnut(2), bumpScale: 0.024 },
          marble:       { color: hasCol ? hex : '#ffffff', metalness: 0.02, roughness: 0.22, roughnessMap: texKit.marble(2), clearcoat: 0.78, clearcoatRoughness: 0.10, map: texKit.marble(2) },
          leather:      { color: hasCol ? hex : '#ffffff', metalness: 0.02, roughness: 0.74, roughnessMap: texKit.leather(3), sheen: 0.42, map: texKit.leather(3), bumpMap: texKit.leather(3), bumpScale: 0.018 },
          fabric:       { color: hasCol ? hex : '#ffffff', metalness: 0.0,  roughness: 0.90, sheen: 0.55, map: texKit.fabric(4), bumpMap: texKit.fabric(4), bumpScale: 0.025 },
          cloth:        { color: hasCol ? hex : '#d8d2c6', metalness: 0.0,  roughness: 0.88, sheen: 0.55, sheenRoughness: 0.75 },
          skin:         { color: hasCol ? hex : '#dfb597', metalness: 0.0,  roughness: 0.58, clearcoat: 0.08 },
          glass:        { color: hasCol ? hex : '#eef4f6', metalness: 0.05, roughness: 0.06, transmission: 0.86, ior: 1.48, thickness: 0.8, transparent: true },
          ceramic:      { color: hasCol ? hex : '#f4efe6', metalness: 0.05, roughness: 0.20, clearcoat: 0.78, clearcoatRoughness: 0.10 },
          foliage:      { color: hasCol ? hex : '#4a6b48', metalness: 0.0,  roughness: 0.80, side: THREE.DoubleSide },
          emissive:     { color: hex, emissive: new THREE.Color(hex), emissiveIntensity: extra.intensity != null ? extra.intensity : 2.2, roughness: 0.3 }
        };
        var base = Object.assign({ color: hex }, presets[kind] || { roughness: 0.65, metalness: 0.1 }, extra);
        return new THREE.MeshPhysicalMaterial(base);
      };
      var sculpt = {
        // 0. 倒角圆角体：工业设计精工必备（电脑机身/桌面/手机/平板/键帽/建筑构件），边缘自然吃高光
        roundBox: function(w, h, d, radius, material){
          var W = w || 1, H = h || 1, D = d || 1, r = Math.min(radius != null ? radius : Math.min(W, H, D) * 0.12, W * 0.45, D * 0.45, H * 0.45);
          var bev = Math.min(r * 0.55, H * 0.35), innerH = Math.max(0.001, H - bev * 2);
          var hw = Math.max(0.001, W / 2 - bev), hd = Math.max(0.001, D / 2 - bev), cr = Math.min(r, hw, hd);
          var sh = new THREE.Shape();
          sh.moveTo(-hw + cr, -hd);
          sh.lineTo(hw - cr, -hd); sh.quadraticCurveTo(hw, -hd, hw, -hd + cr);
          sh.lineTo(hw, hd - cr); sh.quadraticCurveTo(hw, hd, hw - cr, hd);
          sh.lineTo(-hw + cr, hd); sh.quadraticCurveTo(-hw, hd, -hw, hd - cr);
          sh.lineTo(-hw, -hd + cr); sh.quadraticCurveTo(-hw, -hd, -hw + cr, -hd);
          var geo = new THREE.ExtrudeGeometry(sh, { depth: innerH, bevelEnabled: bev > 0.0005, bevelThickness: bev, bevelSize: bev, bevelSegments: 3, curveSegments: 8 });
          geo.rotateX(-Math.PI / 2); geo.center();
          var m = new THREE.Mesh(geo, material || matKit('metal', '#d8d4cc'));
          m.castShadow = m.receiveShadow = true; return m;
        },
        // 0b. 任意 2D 轮廓倒角拉伸（支架/机翼/书立/门拱/标识/刀剑）
        extrude: function(points2d, depth, bevel, material){
          var sh = new THREE.Shape();
          points2d.forEach(function(p, i){ if (i === 0) sh.moveTo(p[0], p[1]); else sh.lineTo(p[0], p[1]); });
          sh.closePath();
          var b = bevel != null ? bevel : Math.min((depth || 0.2) * 0.12, 0.05);
          var geo = new THREE.ExtrudeGeometry(sh, { depth: depth || 0.2, bevelEnabled: b > 0, bevelThickness: b, bevelSize: b, bevelSegments: 2 });
          geo.center();
          var m = new THREE.Mesh(geo, material || matKit('metal', '#ccc8c0'));
          m.castShadow = m.receiveShadow = true; return m;
        },
        // 1. 旋转体：2D 轮廓点 [[r,y], ...] 绕轴生成任意对称器物（火箭/瓶器/穹顶/灯笼/飞碟/柱体）
        lathe: function(profile, material, segs){
          var pts = profile.map(function(p){ return new THREE.Vector2(p[0], p[1]); });
          var geo = new THREE.LatheGeometry(pts, segs || 28);
          var m = new THREE.Mesh(geo, material || matKit('ceramic', '#dcd6cc'));
          m.castShadow = m.receiveShadow = true; return m;
        },
        // 2. 样条管体：3D 路径点 [[x,y,z], ...] 扫掠出有机弯管（枝干/四肢/龙蛇/轨道/山路/触手）
        tube: function(points, radius, material, segs){
          var vecs = points.map(function(p){ return p.isVector3 ? p : new THREE.Vector3(p[0], p[1], p[2]); });
          var curve = new THREE.CatmullRomCurve3(vecs);
          var geo = new THREE.TubeGeometry(curve, segs || 36, radius || 0.2, 14, false);
          var m = new THREE.Mesh(geo, material || matKit('wood', '#6b4e38'));
          m.castShadow = m.receiveShadow = true; return m;
        },
        // 3. 有机噪点雕塑：同时兼容 BufferGeometry 与 Mesh，把任意几何体自然起伏化
        organic: function(target, amp, freq, seed){
          if (!target) return target;
          var geo = target.isMesh ? target.geometry : target;
          if (!geo || !geo.attributes || !geo.attributes.position) return target;
          var pos = geo.attributes.position, a = amp != null ? amp : 0.25, f = freq || 1.4, sd = seed || 7;
          for (var i = 0; i < pos.count; i++) {
            var x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
            var n = 1 + (fbm(x * f, z * f + y * f * 0.7, sd) - 0.45) * a;
            pos.setXYZ(i, x * n, y * n, z * n);
          }
          geo.computeVertexNormals();
          return target;
        },
        // 4. 高度场地形：自定义 heightFn(x, z) 生成任意地貌（悬崖/山谷/火山/沙丘/海岸）
        heightmap: function(hOpts){
          hOpts = hOpts || {};
          var sz = hOpts.size || 80, seg = hOpts.segments || 72, amp = hOpts.height != null ? hOpts.height : 10, sd = hOpts.seed || 3;
          var cLow = new THREE.Color(toHex(hOpts.colorLow, '#4b5a42')), cMid = new THREE.Color(toHex(hOpts.colorMid, '#6b655c')), cHigh = new THREE.Color(toHex(hOpts.colorHigh, '#a69f93'));
          var geo = new THREE.PlaneGeometry(sz, sz, seg, seg); geo.rotateX(-Math.PI / 2);
          var pos = geo.attributes.position, cols = new Float32Array(pos.count * 3), tc = new THREE.Color();
          for (var i = 0; i < pos.count; i++) {
            var x = pos.getX(i), z = pos.getZ(i);
            var h = typeof hOpts.heightFn === 'function' ? hOpts.heightFn(x, z, fbm) : (fbm(x * 0.055, z * 0.055, sd) - 0.38) * amp;
            pos.setY(i, h);
            var k = Math.max(0, Math.min(1, (h + amp * 0.45) / (amp * 1.25 || 1)));
            tc.copy(k < 0.5 ? cLow.clone().lerp(cMid, k * 2) : cMid.clone().lerp(cHigh, (k - 0.5) * 2));
            cols[i*3] = tc.r; cols[i*3+1] = tc.g; cols[i*3+2] = tc.b;
          }
          geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
          geo.computeVertexNormals();
          var m = new THREE.Mesh(geo, new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.04, flatShading: !!hOpts.flat }));
          m.receiveShadow = m.castShadow = true; return m;
        },
        // 5. 动态流体水面：GLSL 波浪 + 菲涅尔天光反射（海面/湖泊/岩浆/星河水体）
        water: function(wOpts){
          wOpts = wOpts || {};
          var sz = wOpts.size || 240, uTime = { value: 0 }; autoTimeUniforms.push(uTime);
          var mat = new THREE.ShaderMaterial({
            transparent: true,
            uniforms: {
              uTime: uTime,
              uDeep: { value: new THREE.Color(toHex(wOpts.deepColor, '#0d2638')) },
              uShallow: { value: new THREE.Color(toHex(wOpts.color, '#256078')) },
              uSun: { value: new THREE.Color(toHex(wOpts.sunColor, '#ffcf96')) }
            },
            vertexShader: 'uniform float uTime;varying vec3 vW;varying float vH;void main(){vec3 p=position;float w=sin(p.x*0.18+uTime*1.3)*0.22+cos(p.y*0.24-uTime*1.1)*0.18+sin((p.x+p.y)*0.11+uTime*0.8)*0.14;p.z+=w;vH=w;vec4 wp=modelMatrix*vec4(p,1.0);vW=wp.xyz;gl_Position=projectionMatrix*viewMatrix*wp;}',
            fragmentShader: 'uniform vec3 uDeep,uShallow,uSun;uniform float uTime;varying vec3 vW;varying float vH;void main(){vec3 V=normalize(cameraPosition-vW);vec3 N=normalize(vec3(sin(vW.x*0.4+uTime)*0.08,1.0,cos(vW.z*0.35-uTime*1.2)*0.08));float fres=pow(1.0-max(dot(N,V),0.0),3.2);vec3 L=normalize(vec3(0.4,0.55,-0.7));float spec=pow(max(dot(reflect(-L,N),V),0.0),64.0);vec3 col=mix(uDeep,uShallow,clamp(vH*1.5+0.45,0.0,1.0));col=mix(col,uSun*0.85,fres*0.48)+uSun*spec*1.2;gl_FragColor=vec4(col,0.92);}'
          });
          var mesh = new THREE.Mesh(new THREE.PlaneGeometry(sz, sz, 72, 72), mat);
          mesh.rotation.x = -Math.PI / 2; mesh.position.y = wOpts.y != null ? wOpts.y : -2;
          return mesh;
        },
        // 6. GPU 群体散布 InstancedMesh：1 行铺开百千个元素（森林/楼群/草海/陨石带/花瓣/人群）
        scatter: function(geo, material, count, placeFn){
          var n = count || 100, im = new THREE.InstancedMesh(geo, material, n);
          var dummy = new THREE.Object3D();
          for (var i = 0; i < n; i++) {
            dummy.position.set(0, 0, 0); dummy.rotation.set(0, 0, 0); dummy.scale.set(1, 1, 1);
            if (typeof placeFn === 'function') placeFn(dummy, i, n);
            dummy.updateMatrix(); im.setMatrixAt(i, dummy.matrix);
          }
          im.instanceMatrix.needsUpdate = true; im.castShadow = im.receiveShadow = true;
          return im;
        },
        // 7. 物理贴合器：把 child 严丝合缝放到 surface（Mesh 或 Y 高度）正上方，x/z 相对 surface 中心偏移，彻底消灭浮空与错位！
        placeOn: function(child, surface, x, z, sink){
          if (!child) return child;
          var topY = 0, cx = 0, cz = 0;
          if (typeof surface === 'number') {
            topY = surface;
          } else if (surface && surface.isObject3D) {
            surface.updateMatrixWorld(true);
            var sBox = new THREE.Box3().setFromObject(surface);
            if (!sBox.isEmpty()) {
              topY = sBox.max.y;
              cx = (sBox.min.x + sBox.max.x) * 0.5;
              cz = (sBox.min.z + sBox.max.z) * 0.5;
            }
          }
          if (typeof x === 'number') child.position.x = cx + x;
          else if (surface && surface.isObject3D) child.position.x = cx;
          if (typeof z === 'number') child.position.z = cz + z;
          else if (surface && surface.isObject3D) child.position.z = cz;
          child.updateMatrixWorld(true);
          var cBox = new THREE.Box3().setFromObject(child);
          if (!cBox.isEmpty()) {
            child.position.y += (topY - cBox.min.y) - (sink || 0);
            child.updateMatrixWorld(true);
          }
          return child;
        },
        // 8. 铰链枢轴：把盖板 lid 严密装在 base 后缘接缝处，pivot.setOpen(deg) 丝滑开合永不分离！
        hinge: function(lid, base, angleDeg){
          var pivot = new THREE.Group();
          if (base && base.isObject3D) {
            base.updateMatrixWorld(true);
            var bBox = new THREE.Box3().setFromObject(base);
            if (!bBox.isEmpty()) {
              pivot.position.set((bBox.min.x + bBox.max.x) * 0.5, bBox.max.y, bBox.min.z);
            }
          }
          if (lid && lid.isObject3D) {
            lid.updateMatrixWorld(true);
            var lBox = new THREE.Box3().setFromObject(lid);
            if (!lBox.isEmpty()) {
              lid.position.set(0, (lBox.max.y - lBox.min.y) * 0.5, 0);
            }
            pivot.add(lid);
          }
          pivot.setOpen = function(deg){
            var d = typeof deg === 'number' ? deg : 108;
            pivot.rotation.x = -(Math.max(0, Math.min(180, d)) - 90) * Math.PI / 180;
          };
          pivot.setOpen(angleDeg != null ? angleDeg : 108);
          return pivot;
        },
        fbm: fbm
      };
      var api = {
        THREE: THREE, scene: scene, camera: camera, renderer: renderer, orbit: orbit,
        tex: texKit, fx: fx, mat: matKit, sculpt: sculpt,
        fit: fitSceneToCamera,
        setEnv: function(preset, asBg){
          envPreset = preset || envPreset;
          var next = bakeEnv(THREE, renderer, envPreset);
          envRT.dispose(); envRT = next; scene.environment = envRT.texture;
          if (asBg !== false && scene.background !== null) scene.background = envRT.texture;
          else if (asBg === true) scene.background = envRT.texture;
        },
        onFrame: function(fn){ if (typeof fn === 'function') frameCbs.push(fn); }
      };
      // 防止模型漏解构 fx/sculpt/mat/tex/setEnv/fit/onFrame 导致中途 ReferenceError
      window.fx = fx; window.sculpt = sculpt; window.mat = matKit; window.tex = texKit;
      window.setEnv = api.setEnv; window.fit = api.fit; window.onFrame = api.onFrame;
      try {
        if (typeof setupFn === 'function') setupFn(api);
      } catch (e) {
        showErr(e);
      }
      // 永不黑屏 + 自动全局投/接影 + 永不悬空兜底
      scene.traverse(function(o){
        if (o && o.isMesh && !o.userData.__zzAutoFloor) {
          var m = o.material;
          var isEmissiveOnly = m && m.isMeshBasicMaterial;
          if (!isEmissiveOnly) {
            if (o.castShadow === false) o.castShadow = true;
            if (o.receiveShadow === false) o.receiveShadow = true;
          }
        }
      });
      if (!scene.background && opts.bg !== 'transparent' && opts.envBg !== false) {
        scene.background = envRT.texture;
      }
      ensureFallbackLights();
      if (opts.floor !== false && envPreset !== 'space' && THREE.Box3) {
        try {
          var fbox = new THREE.Box3().setFromObject(scene);
          if (!fbox.isEmpty()) {
            var fsize = new THREE.Vector3(), fcenter = new THREE.Vector3();
            fbox.getSize(fsize); fbox.getCenter(fcenter);
            var hasWideFloor = false;
            scene.traverse(function(o){
              if (o && o.isMesh && o.geometry) {
                o.geometry.computeBoundingBox();
                var b = o.geometry.boundingBox;
                if (b) {
                  var sx = (b.max.x - b.min.x) * o.scale.x, sz = (b.max.z - b.min.z) * o.scale.z;
                  if (sx > Math.max(24, fsize.x * 1.6) && sz > Math.max(24, fsize.z * 1.6)) hasWideFloor = true;
                }
              }
            });
            if (!hasWideFloor) {
              var floorRad = Math.max(40, Math.max(fsize.x, fsize.z) * 5.5);
              var floorGeo = new THREE.CircleGeometry(floorRad, 64);
              floorGeo.rotateX(-Math.PI / 2);
              var floorCol = envPreset === 'night' ? '#161b24' : envPreset === 'sunset' ? '#362d27' : '#ebe5da';
              var floorMat = new THREE.MeshPhysicalMaterial({ color: floorCol, roughness: 0.86, metalness: 0.02 });
              var floorMesh = new THREE.Mesh(floorGeo, floorMat);
              floorMesh.position.set(fcenter.x, fbox.min.y - 0.006, fcenter.z);
              floorMesh.receiveShadow = true;
              floorMesh.userData.__zzAutoFloor = true;
              scene.add(floorMesh);
              if (!scene.fog) {
                scene.fog = new THREE.FogExp2(floorCol, Math.min(0.035, 0.85 / floorRad));
              }
            }
            // 将主阴影相机的视锥体紧贴实际物体包围盒，让 2048x2048 柔影像素 100% 集中到主角与桌面上！
            if (fallbackKeyLight && fallbackKeyLight.castShadow) {
              var maxD = Math.max(1.2, Math.max(fsize.x, fsize.y, fsize.z));
              var pad = maxD * 0.95;
              fallbackKeyLight.position.set(fcenter.x + maxD * 1.6, fcenter.y + maxD * 2.4, fcenter.z + maxD * 1.4);
              fallbackKeyLight.target.position.copy(fcenter);
              scene.add(fallbackKeyLight.target);
              fallbackKeyLight.shadow.camera.left = -pad; fallbackKeyLight.shadow.camera.right = pad;
              fallbackKeyLight.shadow.camera.top = pad; fallbackKeyLight.shadow.camera.bottom = -pad;
              fallbackKeyLight.shadow.camera.near = Math.max(0.1, maxD * 0.1);
              fallbackKeyLight.shadow.camera.far = maxD * 8;
              fallbackKeyLight.shadow.camera.updateProjectionMatrix();
            }
          }
        } catch (e) {}
      }
      if (Math.hypot(camera.position.x - initCamX, camera.position.y - initCamY, camera.position.z - initCamZ) > 0.05) {
        syncOrbitFromCamera();
      } else if (followTarget) {
        followTarget.getWorldPosition(tmpFollow);
        orbit.target.copy(tmpFollow);
        if (!followOffset && opts.radius == null) { tRadius = orbit.radius = 14; orbit.maxDist = Math.max(orbit.maxDist, 120); }
      } else if (opts.radius == null) {
        fitSceneToCamera();
      }
      if (orbit.autoRotate === true) orbit.autoRotate = 0.18;
      if (orbit.autoRotate === false) orbit.autoRotate = 0;

      function tick(now){
        if (!alive) return;
        raf = requestAnimationFrame(tick);
        if (!visible) { last = now; return; }
        var dt = Math.min((now - last) / 1000, 0.05), t = (now - start) / 1000; last = now;
        for (var u = 0; u < autoTimeUniforms.length; u++) autoTimeUniforms[u].value = t;
        var damp = 1 - Math.exp(-10 * dt);
        if (followTarget && orbit.enabled) {
          followTarget.getWorldPosition(tmpFollow);
          orbit.target.lerp(tmpFollow, Math.min(1, dt * 6));
        }
        if (orbit.enabled) {
          if (orbit.autoRotate && !dragging) tTheta += orbit.autoRotate * dt;
          orbit.theta += (tTheta - orbit.theta) * damp; orbit.phi += (tPhi - orbit.phi) * damp; orbit.radius += (tRadius - orbit.radius) * damp;
          applyCam();
        }
        var preX = camera.position.x, preY = camera.position.y, preZ = camera.position.z;
        for (var i = 0; i < frameCbs.length; i++) { try { frameCbs[i](t, dt); } catch (e) { showErr(e); alive = false; return; } }
        // 如果模型在 onFrame 里直接接管了 camera.position（如电影跟拍运镜），自动让位不拉回
        if (orbit.enabled && !dragging && Math.hypot(camera.position.x - preX, camera.position.y - preY, camera.position.z - preZ) > 0.02) {
          syncOrbitFromCamera();
        }
        renderer.render(scene, camera);
      }
      var disposed = false;
      function disposeScene(){
        if (disposed) return;
        disposed = true;
        alive = false; cancelAnimationFrame(raf); ro && ro.disconnect(); envRT.dispose();
        scene.traverse(function(o){
          if (o.geometry) o.geometry.dispose();
          if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(function(m){ m.dispose(); });
        });
        renderer.dispose();
        if (!isCanvas && renderer.domElement && renderer.domElement.parentNode) renderer.domElement.parentNode.removeChild(renderer.domElement);
      }
      api.dispose = disposeScene;
      el.__zzDispose = disposeScene;
      raf = requestAnimationFrame(tick);
      addCleanup(disposeScene);
      return api;
    }).catch(function(e){ showErr(e); return null; });
    var retP = prom;
    retP.dispose = function(){ prom.then(function(a){ a && a.dispose && a.dispose(); }); };
    return retP;
  }

  function createSpring(init, opts){
    opts = opts || {}; var k = opts.k || 180, d = opts.d || 18, s = { value: init || 0, target: init || 0, v: 0 };
    s.step = function(dt){ s.v += ((s.target - s.value) * k - s.v * d) * dt; s.value += s.v * dt; return s.value; };
    return s;
  }

  window.ZZ = {
    audio: audio, canvas: createCanvas, scene3d: createScene3d, loadThree: loadThree, spring: createSpring,
    lerp: function(a, b, t){ return a + (b - a) * t; },
    clamp: function(x, a, b){ return Math.max(a, Math.min(b, x)); },
    onCleanup: addCleanup, _cleanup: runCleanups
  };

  function showErr(e){
    var msg = (e && e.message) ? e.message : String(e);
    var box = root.querySelector('.zz-err');
    if (!box) { box = document.createElement('div'); box.className = 'zz-err'; root.appendChild(box); }
    box.textContent = '组件运行提示：' + msg;
    parent.postMessage({ type: 'zz-widget-error', id: ID, message: msg }, '*');
    reportHeight();
  }
  window.addEventListener('error', function(e){ if (e && e.message) showErr(e.message); });
  window.addEventListener('unhandledrejection', function(e){ if (e && e.reason) showErr(e.reason); });

  var _hRaf = 0;
  function reportHeight(){
    if (_hRaf) return;
    _hRaf = requestAnimationFrame(function(){
      _hRaf = 0;
      var h = Math.ceil(root.getBoundingClientRect().height) + 6;
      if (h > 6) parent.postMessage({ type: 'zz-widget-height', id: ID, height: Math.min(Math.max(h, 48), 1600) }, '*');
    });
  }
  window.ResizeObserver && new ResizeObserver(reportHeight).observe(root);

  function morphNode(cur, next){
    if (!cur) return;
    if (cur.nodeType !== next.nodeType || cur.nodeName !== next.nodeName) { cur.parentNode && cur.parentNode.replaceChild(next.cloneNode(true), cur); return; }
    if (cur.nodeType === 3 || cur.nodeType === 8) { if (cur.nodeValue !== next.nodeValue) cur.nodeValue = next.nodeValue; return; }
    if (cur.nodeType === 1) {
      for (var i = cur.attributes.length - 1; i >= 0; i--) { var n = cur.attributes[i].name; if (!next.hasAttribute(n)) cur.removeAttribute(n); }
      for (var j = 0; j < next.attributes.length; j++) { var a = next.attributes[j]; if (cur.getAttribute(a.name) !== a.value) cur.setAttribute(a.name, a.value); }
      var max = Math.max(cur.childNodes.length, next.childNodes.length);
      for (var k = 0; k < max; k++) {
        var c = cur.childNodes[k], nx = next.childNodes[k];
        if (!nx) cur.removeChild(cur.lastChild);
        else if (!c) cur.appendChild(nx.cloneNode(true));
        else morphNode(c, nx);
      }
    }
  }

  function runScriptsSequentially(list){
    var idx = 0;
    function next(){
      if (idx >= list.length) { requestAnimationFrame(reportHeight); return; }
      var oldS = list[idx++], newS = document.createElement('script');
      for (var j = 0; j < oldS.attributes.length; j++) { var a = oldS.attributes[j]; newS.setAttribute(a.name, a.value); }
      if (oldS.src) {
        newS.async = false; newS.onload = next;
        newS.onerror = function(){ showErr('脚本加载失败: ' + oldS.src); next(); };
        oldS.parentNode && oldS.parentNode.replaceChild(newS, oldS);
      } else {
        newS.textContent = oldS.textContent || '';
        oldS.parentNode && oldS.parentNode.replaceChild(newS, oldS);
        next();
      }
    }
    next();
  }

  window.addEventListener('message', function(ev){
    var d = ev.data; if (!d || d.id !== ID) return;
    if (d.type === 'zz-widget-state' && d.state) {
      window.zzState = d.state; window.dispatchEvent(new CustomEvent('zz:state', { detail: d.state }));
    } else if (d.type === 'zz-widget-theme' && d.theme) {
      document.documentElement.setAttribute('data-dark', d.theme.dark ? '1' : '0');
      var vars = d.theme.vars || {}; for (var k in vars) document.documentElement.style.setProperty(k, vars[k]);
    } else if (d.type === 'zz-widget-visible') {
      visible = !!d.visible;
      if (typeof d.expanded === 'boolean') isExpanded = d.expanded;
    } else if (d.type === 'zz-widget-three-code') {
      localThreeCode = d.code || null;
      while (threeCodeWaiters.length) { try { threeCodeWaiters.pop()(localThreeCode); } catch (e) {} }
    } else if (d.type === 'zz-widget-lock') {
      locked = true; document.body.classList.add('zz-locked');
    } else if (d.type === 'zz-widget-patch') {
      if (d.runScripts) runCleanups();
      var tpl = document.createElement('template'); tpl.innerHTML = d.html || '';
      var nextRoot = document.createElement('div'); nextRoot.id = 'zz-root'; nextRoot.appendChild(tpl.content);
      morphNode(root, nextRoot);
      if (d.runScripts) runScriptsSequentially(Array.prototype.slice.call(root.querySelectorAll('script')));
      requestAnimationFrame(reportHeight);
    }
  });
  window.addEventListener('pagehide', runCleanups);
  parent.postMessage({ type: 'zz-widget-ready', id: ID }, '*');
})();
<\/script>
</body>
</html>`;
});

function syncHostContext() {
  const win = iframeEl.value?.contentWindow;
  if (!win || !iframeReady.value) return;
  win.postMessage({ type: 'zz-widget-state', id: channelId, state: buildStateSnapshot() }, '*');
  win.postMessage({ type: 'zz-widget-theme', id: channelId, theme: readHostTheme() }, '*');
  if (submittedText.value) win.postMessage({ type: 'zz-widget-lock', id: channelId }, '*');
  syncVisibility();
}

function pushToIframe(forceRunScripts = false) {
  const win = iframeEl.value?.contentWindow;
  if (!win || !iframeReady.value) return;
  const streaming = isStreaming.value;
  const { html, hash } = prepareWidgetHtml(props.block.code || '', streaming);
  const runScripts = !streaming && (!scriptsActivated || forceRunScripts);
  if (!forceRunScripts && !runScripts && hash === lastHash) return;
  lastHash = hash;
  if (runScripts) scriptsActivated = true;
  win.postMessage({ type: 'zz-widget-patch', id: channelId, html, runScripts }, '*');
}

function schedulePush() {
  if (rafId != null) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = null;
    pushToIframe();
  });
}

watch(() => props.block.code, () => schedulePush());
watch(() => props.block.streaming, (s) => { if (!s) pushToIframe(true); });
watch(isHidden, () => syncVisibility());
watch(expanded, () => syncVisibility());

function onKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && expanded.value) expanded.value = false;
}

function onMessage(ev: MessageEvent) {
  const data = ev.data;
  if (!data || typeof data !== 'object' || data.id !== channelId) return;
  if (data.type === 'zz-widget-ready') {
    iframeReady.value = true;
    syncHostContext();
    pushToIframe(!isStreaming.value);
  } else if (data.type === 'zz-widget-height' && typeof data.height === 'number') {
    frameHeight.value = Math.min(Math.max(Math.ceil(data.height) + 4, 48), 1600);
  } else if (data.type === 'zz-widget-need-three') {
    fetchLocalThreeCode().then((code) => {
      iframeEl.value?.contentWindow?.postMessage({ type: 'zz-widget-three-code', id: channelId, code }, '*');
    });
  } else if (data.type === 'zz-widget-error' && typeof data.message === 'string') {
    emit('error', data.message);
  } else if (data.type === 'zz-widget-send' && typeof data.text === 'string') {
    const text = data.text.trim();
    if (text && !submittedText.value) {
      submittedText.value = text;
      expanded.value = false;
      collapsed.value = true;
      iframeEl.value?.contentWindow?.postMessage({ type: 'zz-widget-lock', id: channelId }, '*');
      emit('send', text);
    }
  }
}

onMounted(() => {
  initWidgetWasm().then(() => { if (iframeReady.value) pushToIframe(); });
  window.addEventListener('message', onMessage);
  window.addEventListener('keydown', onKeyDown);

  if (typeof MutationObserver !== 'undefined') {
    themeObserver = new MutationObserver(() => {
      if (iframeReady.value) {
        iframeEl.value?.contentWindow?.postMessage({ type: 'zz-widget-theme', id: channelId, theme: readHostTheme() }, '*');
      }
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-theme', 'data-color-scheme'] });
  }

  if (typeof IntersectionObserver !== 'undefined' && iframeEl.value) {
    visObserver = new IntersectionObserver((entries) => {
      inViewport = entries.some(e => e.isIntersecting);
      syncVisibility();
    }, { rootMargin: '120px' });
    visObserver.observe(iframeEl.value);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('message', onMessage);
  window.removeEventListener('keydown', onKeyDown);
  themeObserver?.disconnect();
  visObserver?.disconnect();
  if (rafId != null) window.cancelAnimationFrame(rafId);
});
</script>

<template>
  <!-- 已提交且折叠：克制的单行回执 -->
  <div v-if="isHidden" class="zz-widget-pill">
    <span class="zz-pill-check" aria-hidden="true">✓</span>
    <span class="zz-pill-text">{{ submittedText }}</span>
    <button type="button" class="zz-pill-toggle" @click="collapsed = false">回看</button>
  </div>

  <!-- 使用 v-show 保留舞台与 3D 状态，收起自动冻结 GPU，回看秒开 -->
  <section v-show="!isHidden" class="zz-widget" :class="{ 'is-streaming': isStreaming, 'is-done': !!submittedText, 'is-expanded': expanded }">
    <div class="zz-widget-float">
      <span v-if="isStreaming" class="zz-widget-dot" title="生成中" />
      <button v-if="submittedText && !expanded" type="button" class="zz-widget-mini" @click="collapsed = true">收起</button>
      <button type="button" class="zz-widget-mini" @click="expanded = !expanded">{{ expanded ? '退出全屏' : '全屏' }}</button>
    </div>

    <iframe
      ref="iframeEl"
      class="zz-widget-frame"
      :style="{ height: expanded ? 'calc(100vh - 56px)' : frameHeight + 'px' }"
      sandbox="allow-scripts allow-forms"
      :srcdoc="shellSrcDoc"
      :title="block.title || '交互组件'"
    />
  </section>
</template>

<style scoped>
.zz-widget-pill {
  display: inline-flex; align-items: center; gap: 6px; max-width: 100%;
  margin: 10px 0; padding: 5px 12px; border-radius: 999px;
  background: var(--surface-2, #F0EDE6); color: var(--muted, #716B64);
  font-size: 12.5px; line-height: 1.4;
}
.zz-pill-check { font-weight: 600; color: var(--ink, #1C1A17); }
.zz-pill-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink, #1C1A17); }
.zz-pill-toggle { border: 0; background: transparent; color: var(--muted, #716B64); font-size: 12px; padding: 0 2px; margin-left: 4px; cursor: pointer; flex-shrink: 0; }
.zz-pill-toggle:hover { color: var(--ink, #1C1A17); }

.zz-widget {
  position: relative; margin: 16px 0; padding: 14px; border-radius: 14px;
  background: var(--surface, #FFFEFB);
  box-shadow: 0 0 0 1px var(--line, rgba(28, 26, 23, 0.08)), 0 1px 2px rgba(28, 26, 23, 0.04);
  color: var(--ink, #1C1A17);
}
@media (prefers-color-scheme: dark) {
  .zz-widget { background: var(--surface, #1E1D1A); box-shadow: 0 0 0 1px var(--line, rgba(255, 250, 240, 0.08)); color: var(--ink, #EDE9E2); }
}
.zz-widget.is-expanded {
  position: fixed; inset: 14px; z-index: 9999; margin: 0; padding: 18px 20px; border-radius: 20px;
  box-shadow: 0 0 0 1px var(--line, rgba(28, 26, 23, 0.08)), 0 12px 32px rgba(0, 0, 0, 0.14), 0 32px 64px rgba(0, 0, 0, 0.18);
}
.zz-widget-float { position: absolute; top: 10px; right: 12px; z-index: 5; display: flex; align-items: center; gap: 4px; opacity: 0; transition: opacity 140ms ease; }
.zz-widget:hover .zz-widget-float, .zz-widget.is-streaming .zz-widget-float, .zz-widget.is-expanded .zz-widget-float { opacity: 1; }
@media (hover: none) { .zz-widget-float { opacity: 0.85; } }
.zz-widget-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--accent, #9A4B27); animation: zz-widget-pulse 1.1s ease-in-out infinite; }
@keyframes zz-widget-pulse { 0%, 100% { opacity: 0.25; transform: scale(0.85); } 50% { opacity: 0.95; transform: scale(1.1); } }
.zz-widget-mini {
  border: 0; background: color-mix(in srgb, var(--surface, #FFFEFB) 78%, transparent); backdrop-filter: blur(8px);
  color: var(--muted, #716B64); padding: 3px 8px; border-radius: 8px; font-size: 12px; cursor: pointer;
}
.zz-widget-mini:hover { color: var(--ink, #1C1A17); background: var(--surface-2, rgba(28, 26, 23, 0.06)); }
.zz-widget-frame { display: block; width: 100%; border: 0; background: transparent; transition: height 140ms ease, opacity 140ms ease; }
</style>
