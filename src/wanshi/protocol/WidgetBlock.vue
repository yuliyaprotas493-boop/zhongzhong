<script lang="ts">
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

</script>
<script setup lang="ts">
// 自由流式交互组件渲染舞台（v8 · 外框克制 × 舞台解放 × window.ZZ 现实引擎）
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import WidgetReceipt from './WidgetReceipt.vue'
import { ChevronUp, Expand, FileText, Minimize2 } from '../ui/icons'
import { isolateModalSiblings } from '../ui/modalLifecycle'
import { claimReveal } from '../viewport/surfaceBridge'
import type { GameState, WidgetBlock } from '../types';
import { documentHeading, inspectDocument } from '../core/objectRecords';
import { initWidgetWasm, prepareWidgetHtml } from './widgetWasm';
import widgetTabs from './widgetTabs.js?raw';
import widgetFeedback from './widgetFeedback.js?raw';
import widgetPlay from './widgetPlay.js?raw';
import widgetFields from './widgetFields.js?raw';
import widgetSurface from './widgetSurface.js?raw';
import widgetSurfaceStyles from './widgetSurface.css?raw';

const props = defineProps<{ block: WidgetBlock; state?: GameState; historical?: boolean; reveal?:boolean; canSubmit?: boolean }>();
const emit = defineEmits<{ (e:'collapse'):void; (e:'quote', text:string):void; (e: 'send', text: string): void; (e: 'error', message: string): void }>();

const expanded = ref(false);
const stage = ref<HTMLElement | null>(null);
const pendingAction = ref('');
const confirmation = ref<HTMLElement | null>(null);
const widgetError = ref(false);
let sizeObserver: ResizeObserver | undefined;
function measureFrame() {
  const frame = iframeEl.value;
  if (frame?.clientWidth && iframeReady.value) {
    frame.contentWindow?.postMessage({ type: 'zz-widget-size', id: channelId, width:frame.clientWidth, height:frame.clientHeight, stageHeight:frame.parentElement?.clientHeight }, '*');
  }
}
function confirmAction() {
  const text = pendingAction.value;
  if (!text || !props.canSubmit || props.historical || submittedText.value || isStreaming.value) return;
  // Only a committed reply archives a widget. On failure it stays available.
  pendingAction.value = '';
  expanded.value = false;
  emit('send', text);
}

// Leave the control and the proposed text visible together. Scroll only on
// the initiating gesture, through the same revocable lease as a disclosure.
function revealConfirmation(frame:HTMLIFrameElement, bottom:number) {
  if (expanded.value || !Number.isFinite(bottom) || bottom <= 0 || bottom > frame.clientHeight + 1) return;
  const feed = frame.closest<HTMLElement>('.feed');
  const move = claimReveal(frame);
  if (!feed || !move) return;
  const action = pendingAction.value;
  void nextTick(() => {
    const bar = confirmation.value;
    if (!bar || action !== pendingAction.value || expanded.value || frame !== iframeEl.value) return;
    const clip = feed.getBoundingClientRect();
    const buttonBottom = frame.getBoundingClientRect().top + bottom;
    if (buttonBottom < clip.top || buttonBottom > clip.bottom + 44) return;
    const overlap = buttonBottom - bar.getBoundingClientRect().top + 12;
    if (overlap > 0) move(Math.ceil(overlap));
  });
}

// Native focus scrolls to the edge of the feed without accounting for
// the sticky title. Reveal just the caption + field, not the whole card.
function revealField(frame:HTMLIFrameElement, top:number, bottom:number) {
  if (expanded.value || document.activeElement!==frame || !Number.isFinite(top) ||
      !Number.isFinite(bottom) || top<0 || bottom<=top || bottom>frame.clientHeight+1) return;
  const feed = frame.closest('.feed');
  const bar = frame.closest('.zz-widget')?.querySelector('.zz-widget-float');
  if (!feed || !bar) return;
  const clip = feed.getBoundingClientRect();
  const y = frame.getBoundingClientRect().top;
  const inset = clip.top + (getComputedStyle(bar).position==='sticky' ? bar.getBoundingClientRect().height : 0) + 6;
  if (y+bottom<clip.top || y+top>clip.bottom || bottom-top>clip.bottom-inset-12) return;
  const delta = Math.min(0, y+top-inset) || Math.max(0, y+bottom+12-clip.bottom);
  if (Math.abs(delta)>1) claimReveal(frame)?.(Math.round(delta));
}

const collapsed = ref(false);
const iframeEl = ref<HTMLIFrameElement | null>(null);
const frameHeight = ref(96);
const fullFrameHeight = ref(96);
const inlineHeight = ref(0);
const hasStage = ref(false);
const surface = ref<''|'light'|'dark'|'framed'>('');
const expandLabel = computed(() => hasStage.value
  ? (expanded.value ? '退出全屏' : '全屏')
  : (expanded.value ? '收起浮层' : '展开查看'));
const toggleButton=ref<HTMLButtonElement|null>(null);
let expandedHistory=false;
function exitViaBack(){
  if (expanded.value && history.state?.zzSpecimen!==channelId) {
    expandedHistory=false;
    expanded.value=false;
  }
}
function popSpecimen(){
  window.removeEventListener('popstate',exitViaBack);
  if (expandedHistory && history.state?.zzSpecimen===channelId) history.back();
  expandedHistory=false;
}
watch(expanded, (active,_,onCleanup)=>{
  if (active) {
    inlineHeight.value=stage.value?.getBoundingClientRect().height??0;
    fullFrameHeight.value=frameHeight.value;
    if (stage.value) onCleanup(isolateModalSiblings(stage.value));
    try {
      history.pushState({zzSpecimen:channelId},'');
      expandedHistory=true;
      window.addEventListener('popstate',exitViaBack);
    } catch { /* History can be unavailable in an embedded WebView. */ }
  } else popSpecimen();
},{flush:'sync'});
const iframeReady = ref(false);
const archiveLabel = props.state?.chat ? '已归档' : '历史场景 · 仅回看';
const submittedText = ref<string | null>(props.historical ? archiveLabel : null);
if (props.historical && !props.reveal) collapsed.value = true;
watch(() => props.historical, past => {
  if (!past || submittedText.value) return;
  pendingAction.value = '';
  expanded.value = false;
  submittedText.value = archiveLabel;
  collapsed.value = !props.reveal;
  iframeEl.value?.contentWindow?.postMessage({type:'zz-widget-lock',id:channelId},'*');
});
const channelId = `zzw-${props.block.id}`;

let lastHash = -1;
let rafId: number | null = null;
let scriptsActivated = false;
let inViewport = true;
let themeObserver: MutationObserver | null = null;
let visObserver: IntersectionObserver | null = null;

const isStreaming = computed(() => !!props.block.streaming);
const isHidden = computed(() => !!submittedText.value && collapsed.value && !expanded.value);

// Only the ordinal crosses the sandbox. Derive the citation from the host's
// saved, static document, never from a script, iframe text or current state.
const openPages = ref<number[]>([]);
const showOriginal = ref(false);
const focused = computed(()=>isStreaming.value ? undefined : inspectDocument(props.block.code,props.block.title));
const hasOriginal = computed(()=>!!focused.value && focused.value.code!==props.block.code);
const fitted = computed(()=>!!surface.value && !!props.state?.chat && !expanded.value && !hasStage.value &&
  !isStreaming.value && !hasOriginal.value && !props.historical && !submittedText.value && !widgetError.value &&
  !pendingAction.value && !selectedLine.value);
const shownTitle = computed(()=>focused.value?.title || props.block.title);
// The original can contain pages (such as the cover sheet) absent in the
// reading edition. Never silently cite a different, previously opened page.
const originalLines = computed(()=>hasOriginal.value ? inspectDocument(props.block.code,props.block.title,true).lines : []);
const selectedLine = computed(() => {
  if (isStreaming.value || !openPages.value.length) return;
  const lines = showOriginal.value ? originalLines.value : focused.value?.lines ?? [];
  for (const ordinal of openPages.value) {
    const line = lines.find(item => item.ordinal === ordinal);
    if (line) return line;
  }
});
watch([isHidden, () => props.block.code], () => { showOriginal.value = false; if (openPages.value.length) openPages.value = []; });
// A press may reveal one row when the iframe supplies its actual height.
// No timers chase the frame and no insert can seize a later scrolling gesture.
let pendingReveal: (() => void) | undefined
function revealPage(ordinal:number, top:number, bottom:number) {
  pendingReveal = undefined
  if (!Number.isFinite(top) || !Number.isFinite(bottom) || top < 0 || bottom <= top || bottom > 1600) return
  const frame = iframeEl.value
  // Showing a row is a layout action, not permission to read it as evidence.
  // A styled or scripted <details> can be opened but is never indexed for quotes.
  if (!frame || !openPages.value.includes(ordinal)) return
  const full = expanded.value
  const move = !full ? claimReveal(frame) : undefined
  const surface = full ? frame.closest<HTMLElement>('.zz-sheet-content') : frame.closest<HTMLElement>('.feed')
  if (!surface || (!full && !move)) return
  const start = surface.scrollTop
  const reveal = () => {
    if (pendingReveal !== reveal) return
    if (frame !== iframeEl.value || full !== expanded.value || document.hidden ||
        !openPages.value.includes(ordinal) || !surface.clientHeight || Math.abs(surface.scrollTop-start)>1) {
      pendingReveal = undefined
      return
    }
    const r = frame.getBoundingClientRect()
    if (r.height < bottom-2) return
    pendingReveal = undefined
    const clip = surface.getBoundingClientRect()
    const delta = Math.min(r.top+bottom-clip.bottom+14, r.top+top-clip.top-(full ? 8 : 50))
    if (delta <= 1 || r.top >= clip.bottom || r.bottom <= clip.top) return
    if (move) move(Math.ceil(delta))
    else if (full) surface.scrollBy({top:Math.ceil(delta),behavior:'instant'})
  }
  pendingReveal = reveal
  reveal()
}
watch([frameHeight,fullFrameHeight],() => pendingReveal?.(),{flush:'post'})
watch([isHidden,expanded,() => props.block.code],() => { pendingReveal = undefined })

function quotePage() {
  const line = selectedLine.value;
  if (!line) return;
  expanded.value = false;
  emit('quote', (line.title ? '《'+documentHeading(line.title).slice(0,40)+'》' : '') + line.text);
}

function buildStateSnapshot(): Record<string, unknown> {
  const st = props.state;
  if (!st || st.chat || props.historical) return {};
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
  // A light app on a dark phone is still light. A mismatched iframe scheme
  // makes Chromium paint an opaque black canvas behind our light-theme ink.
  const scheme = cs.colorScheme.split(' ').filter(s => s==='light' || s==='dark');
  const dark = scheme.length === 1 ? scheme[0] === 'dark'
    : root.classList.contains('dark') || root.dataset.theme==='night' ||
      root.dataset.skin==='night' || root.getAttribute('data-color-scheme')==='dark' ||
      !!window.matchMedia?.('(prefers-color-scheme: dark)').matches;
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
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' blob:; img-src data: blob:; media-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">
<style>
:root {
  color-scheme: light;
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
  --zz-move: cubic-bezier(.4,0,.2,1);
  --zz-settle: cubic-bezier(0,0,.2,1);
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
html,body,#zz-root { min-width:0; width:100%; max-width:100%; overflow-wrap:anywhere }
/* Only the document can scroll vertically at the iframe height cap. Nested
   scrollbars during measurement change the width of every grid twice. */
html { max-width: min(100%, var(--host-width,100%))!important; scrollbar-width:none }
*, html, body { scrollbar-width: none !important; -ms-overflow-style: none !important }
*::-webkit-scrollbar, ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important }
#zz-root details { border-block-end:1px solid var(--line) }
/* Base control display rules must not resurrect a hidden action. */
#zz-root [hidden]:not([hidden="until-found" i]) {display:none}
#zz-root details[hidden] { display:none!important }
#zz-root summary { display:flex; align-items:center; justify-content:space-between; gap:1em; min-height:48px; padding:10px 2px; list-style:none; cursor:pointer; color:var(--ink); font-weight:550 }
#zz-root summary::-webkit-details-marker { display:none }
:where(#zz-root details > summary)::after {
  content:'';flex:none;width:8px;height:8px;margin-inline:5px;opacity:.64;
  border-right:1.5px solid currentColor;border-bottom:1.5px solid currentColor;
  transform:rotate(-45deg);transition:none
}
:where(#zz-root details[open] > summary)::after {transform:rotate(45deg)}
#zz-root details>p { margin:0 0 14px; font-size:15px; line-height:1.75; color:var(--ink-2) }
#zz-root details>p:has(+p) { margin-bottom:4px; font-variant-numeric:tabular-nums; color:var(--ink) }
#zz-root details:last-child { border-block-end:0 }
#zz-root button[data-zz-send] { padding:10px 16px; background:var(--ink); color:var(--surface); border-radius:22px; margin:8px 0 }
/* An archived card can still be explored, but never offer an inert send. */
body.zz-locked #zz-root :is([data-zz-send],[data-zz-submit],button[type="submit"],input[type="submit"],button#send,button[onclick*="zzSend"]) { display:none!important }
#zz-root .zz-specimen{border-radius:12px;overflow:hidden}
body.zz-expanded #zz-root .zz-specimen{min-height:clamp(220px,calc(var(--stage-height,600px) * .68),570px)}
#zz-root .zz-views{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));margin:5px 0 14px;align-items:center;gap:0;border-bottom:1px solid var(--line);padding-bottom:5px}
#zz-root .zz-views button{display:flex;align-items:center;justify-content:center;width:100%;min-width:0;min-height:44px;padding:0;font:500 13px/1.2 var(--font-ui);box-shadow:none;background:none;color:var(--ink);border:0;border-radius:12px;cursor:pointer}
#zz-root .zz-views button:nth-child(4),#zz-root .zz-views button:nth-child(5){font-size:19px}
#zz-root .zz-views button:is(:active,[data-on]){background:var(--surface-2)}
@media(max-width:276px){#zz-root .zz-views{grid-template-columns:repeat(3,minmax(0,1fr))}}
#zz-root { overflow-x:auto; overscroll-behavior-inline:contain }
#zz-root > :where(div,section,article,main), .zz-card, .zz-grid, .zz-row { min-width:0; max-width:100% }
.zz-grid > *, .zz-row > *, .zz-layers > * { min-width:0; max-width:100% }
/* One local stacking context per object. The tallest child sizes the iframe;
   an overlay never covers a neighbouring control or another message. */
.zz-layers { display:grid; grid-template-columns:minmax(0,1fr); isolation:isolate; position:relative }
.zz-layers > * { grid-area:1/1 }
.zz-layers > :where(img,svg,canvas) { width:100%; height:auto; align-self:center }
:where(.zz-row,.zz-grid) :where(button,select,input,textarea) { max-width:100% }
@media(max-width:480px){
  #zz-root button:not(.zz-icon){min-height:44px;white-space:normal}
  #zz-root > :is(div,section,main,article):not(.zz-stage){min-width:0!important;max-width:100%!important}
}
html, body {
  margin: 0; padding: 2px; font: 400 14px/1.55 var(--font-ui);
  background: transparent; color: var(--ink); overflow-x: clip;
  font-variant-numeric: tabular-nums; -webkit-font-smoothing: antialiased;
  -webkit-tap-highlight-color: transparent;
}
/* 零权重基础件：低端模型托底高质感，同时绝不劫持自定义样式 */
:where(h1,h2,h3,h4) { margin: 0 0 8px; font-weight: 600; letter-spacing: 0.01em; line-height: 1.4; color: inherit; }
:where(h1,h2) { font-size: 16px; }
:where(h3,h4) { font-size: 14px; }
:where(p) { margin: 0 0 8px; color: inherit; }
:where(label) { display: inline-flex; align-items: center; gap: 7px; font-size: 13px; font-weight: 500; color: inherit; cursor: pointer; }
:where(input[type="text"],input[type="number"],input[type="search"],textarea,select) {
  width: 100%; min-height: 38px; padding: 8px 12px; border-radius: var(--r-sm); border: 1px solid var(--line-strong);
  background: var(--surface); color: var(--ink);
  font: 400 14px/1.4 var(--font-ui); outline: none; transition: box-shadow 140ms var(--ease);
}
:where(input::placeholder,textarea::placeholder) { color: var(--faint); }
:where(input[type="text"],input[type="number"],textarea,select):focus-visible { box-shadow: inset 0 0 0 1px var(--ink), 0 0 0 3px var(--focus); }
:where(input[type="radio"],input[type="checkbox"]) { accent-color: var(--ink); width: 16px; height: 16px; margin: 0; cursor: pointer; }
:where(input[type="range"]) {
  width:100%;height:44px;margin:0;vertical-align:middle;color:inherit;
  accent-color:var(--zz-on,currentColor);cursor:pointer
}
/* Let the track, not a two-character caption, give up space on narrow screens. */
:where(label:has(> input[type="range"])) {display:flex;min-width:0}
:where(label > input[type="range"]) {width:auto;min-width:44px;flex:1 1 0}
:where(output) {font-variant-numeric:tabular-nums}
[data-zz-mono] {
  font-family:ui-monospace,SFMono-Regular,Consolas,"Liberation Mono",var(--font-ui),monospace!important;
  font-variant-numeric:tabular-nums
}
#zz-root [data-zz-mono] label {font-size:max(13px,.92rem)}
#zz-root [data-zz-mono] input[type=number] {
  font-family:inherit;padding-inline:3px;min-width:0;appearance:textfield
}
[data-zz-mono] input[type=number]::-webkit-inner-spin-button {appearance:none;margin:0}
#zz-root [data-zz-sheet=dark] :is(input,button,select):focus-visible {
  outline:2px solid currentColor;outline-offset:1px;box-shadow:none
}
[data-zz-sheet] label:has(input[type=checkbox]:focus-visible) {outline:2px solid currentColor;outline-offset:-2px}
/* Short native checklists fold by available width. Keep the author's
   checked fill and the entire label as the touch target. */
#zz-root [data-zz-checks] {
  grid-template-columns:repeat(auto-fit,minmax(min(100%,8.6rem),1fr));
  gap:5px 9px!important
}
#zz-root [data-zz-checks] > label {
  min-height:47px;padding:7px 6px!important;gap:8px!important;line-height:1.45;font-size:14px;
  border:0!important;border-radius:10px;touch-action:manipulation;
  word-break:keep-all;overflow-wrap:anywhere;text-wrap:balance
}
#zz-root [data-zz-checks] + button:last-child:not([data-zz-send]) {box-shadow:none;min-height:44px}
#zz-root [data-zz-checks] + button:last-child:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
#zz-root [data-zz-checks] > label:has(:focus-visible) {outline:2px solid var(--accent);outline-offset:-2px}
@media (forced-colors:none) {
  [data-zz-checks] input[type=checkbox] {
    appearance:none;display:grid;place-items:center;flex:none;width:19px;height:19px;
    border:1.5px solid color-mix(in srgb,currentColor 38%,transparent);color:inherit;
    border-radius:6px;background:transparent;outline:none
  }
  [data-zz-checks] input[type=checkbox]:checked {background:var(--zz-on,#23674f);border-color:transparent}
  [data-zz-checks] input[type=checkbox]::before {
    content:'';width:6px;height:11px;border:solid white;border-width:0 2px 2px 0;
    transform:translateY(-1px) rotate(45deg) scale(0)
  }
  [data-zz-checks] input[type=checkbox]:checked::before {transform:translateY(-1px) rotate(45deg) scale(1)}
  [data-zz-checks] input[type=checkbox]:disabled {opacity:.5}
  [data-zz-readout] {font-size:14px}
  [data-zz-readout] output {font-weight:650}
  input[type=range][data-zz-range] {
    appearance:none;--rail-ink:var(--zz-on,currentColor);touch-action:pan-y pinch-zoom;
    background:linear-gradient(to right,var(--rail-ink) var(--zz-fill),color-mix(in srgb,currentColor 12%,transparent) var(--zz-fill)) center/100% 4px no-repeat;
    border:0;padding:0;cursor:pointer
  }
  [data-zz-range]::-webkit-slider-thumb {
    appearance:none;width:20px;height:20px;border:2px solid var(--rail-ink);border-radius:50%;
    background:var(--surface);box-shadow:0 1px 3px #0002
  }
  [data-zz-range]::-moz-range-thumb {
    width:16px;height:16px;border:2px solid var(--rail-ink);border-radius:50%;background:var(--surface)
  }
  [data-zz-range]:active::-webkit-slider-thumb {box-shadow:0 0 0 6px color-mix(in srgb,var(--rail-ink) 10%,transparent)}
}
@media (prefers-reduced-motion:no-preference) {
  [data-zz-checks] > label, [data-zz-checks] input[type=checkbox] {transition:background-color 160ms var(--ease),border-color 160ms var(--ease)}
  [data-zz-checks] input[type=checkbox]::before {transition:transform 170ms cubic-bezier(.25,1.5,.5,1)}
  [data-zz-range]::-webkit-slider-thumb {transition:box-shadow 120ms var(--ease),transform 120ms var(--ease)}
  [data-zz-range]:active::-webkit-slider-thumb {transform:scale(1.12)}
}
/* A neutral utility already has the host's outer card and title. Avoid
   nesting another white frame, but don't repaint custom surfaces. */
@media(max-width:480px){
  [data-zz-fields] {container-type:inline-size}
  html:not([data-dark="1"]) [data-zz-fields] {
    padding:3px 3px 6px!important;border:0!important;background:transparent!important
  }
  [data-zz-fields] > [data-zz-repeat] {display:none!important}
  [data-zz-fields] > [data-zz-repeat] + * {margin-top:0!important}
  [data-zz-fields] > [data-zz-columns] {
    grid-template-columns:repeat(2,minmax(0,1fr))!important;gap:12px
  }
  [data-zz-columns] > * {min-width:0}
  [data-zz-columns] input[type=time] {padding-inline:8px}
  [data-zz-fields] :is(input:not([type=checkbox],[type=radio],[type=range]),select) {
    min-width:0;max-width:100%;min-height:44px;font-size:16px
  }
  [data-zz-fields] :is(input:not([type=checkbox],[type=radio],[type=range]),select):focus-visible {
    outline:2px solid var(--accent);outline-offset:1px;box-shadow:none
  }
  [data-zz-fields] label:has(> input[type=checkbox]) {min-height:44px;cursor:pointer}
  [data-zz-fields] label > input[type=checkbox]:not(.zz-switch) {width:19px;height:19px}
  [data-zz-result] {text-wrap:balance;line-break:strict;word-break:keep-all;font-variant-numeric:tabular-nums}
  [data-zz-fields] :is(input,select,button) {touch-action:manipulation}
  [data-zz-fields] > :has(+ [data-zz-secondary]) {margin-bottom:0}
  [data-zz-fields] > [data-zz-secondary] {margin-block:3px 5px;gap:14px;justify-content:flex-start;flex-wrap:wrap}
  [data-zz-fields] > [data-zz-secondary] > button.secondary {
    min-width:44px;padding:0 4px;font-size:13px;box-shadow:none;
    background-color:transparent;transition:color 140ms var(--ease),background-color 140ms var(--ease),transform 150ms var(--zz-settle)
  }
  [data-zz-fields] > [data-zz-secondary] > button.secondary:enabled:active {background-color:color-mix(in srgb,currentColor 8%,transparent)}
  [data-zz-fields] button:focus-visible {outline:2px solid var(--accent);outline-offset:1px}
  [data-zz-task] {position:relative}
  [data-zz-sheet] [data-zz-task] {padding-block:4px}
  [data-zz-task] > span {min-width:0;overflow-wrap:anywhere;cursor:pointer;font-size:15px}
  [data-zz-task] > button {position:relative;flex:none;min-width:44px;box-shadow:none}
  [data-zz-task] > button:focus-visible {outline:2px solid currentColor;outline-offset:-3px}
  [data-zz-task] > input[type=checkbox] {
    appearance:none;position:static;flex:none;width:20px;height:20px;border:1.5px solid #a5aba8;
    border-radius:6px;background:white;display:grid;place-items:center
  }
  [data-zz-task] > input[type=checkbox]:checked {background:var(--zz-on,#25664f);border-color:transparent}
  [data-zz-task] > input[type=checkbox]:checked::before {
    content:'';width:6px;height:11px;border:solid white;border-width:0 2px 2px 0;
    transform:translateY(-1px) rotate(45deg)
  }
  /* Extend the native checkbox hit area across the label, never the action. */
  [data-zz-task] > input[type=checkbox]::after {content:'';position:absolute;inset:0 60px 0 0}
}
@container (max-width:300px) {
  [data-zz-fields] > [data-zz-columns="time"] {grid-template-columns:minmax(0,1fr)!important}
}
@container (max-width:266px) {
  [data-zz-fields] > [data-zz-columns="short"]:has(> select) {grid-template-columns:minmax(0,1fr)!important}
}
@media(forced-colors:active) {
  [data-zz-task] > input[type=checkbox] {appearance:auto}
}
@media(prefers-reduced-motion:reduce) {
  [data-zz-task] {animation-duration:.001ms!important;animation-delay:0s!important}
}
/* Only an opt-in switch gets a track. The checkbox remains the actual
   keyboard, focus and touch target, including the quiet space around it. */
:where(input.zz-switch[type="checkbox"]) {
  appearance:none;display:inline-grid;place-items:center;vertical-align:middle;
  color:inherit;background:none;border:none;width:44px;height:44px;flex:none;padding:0
}
:where(input.zz-switch[type="checkbox"])::before,
:where(input.zz-switch[type="checkbox"])::after {
  content:'';grid-area:1/1;border-radius:20px;pointer-events:none
}
:where(input.zz-switch[type="checkbox"])::before {
  width:42px;height:24px;background:color-mix(in srgb,currentColor 34%,transparent);
  transition:background-color 150ms var(--zz-move)
}
:where(input.zz-switch[type="checkbox"]:checked)::before {background:var(--zz-on,var(--accent))}
:where(input.zz-switch[type="checkbox"])::after {
  width:18px;height:18px;background:white;box-shadow:0 1px 3px #0003;
  transform:translateX(-9px);transition:none
}
:where(input.zz-switch[type="checkbox"]:checked)::after {transform:translateX(9px)}
:where(input.zz-switch[type="checkbox"]:disabled) {opacity:.5;cursor:default}
@media(forced-colors:active) {
  :where(input.zz-switch[type="checkbox"]) {appearance:auto;width:22px;height:22px}
  :where(input.zz-switch[type="checkbox"])::before,:where(input.zz-switch[type="checkbox"])::after {content:none}
}
:where(button) {
  cursor: pointer; min-height: 34px; padding: 7px 14px; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 0; border-radius: var(--r-sm); background: transparent; color: inherit;
  box-shadow: inset 0 0 0 1px color-mix(in srgb,currentColor 15%,transparent), var(--shadow-xs);
  font: 500 13.5px/1.25 var(--font-ui); letter-spacing: 0.01em;
  transition: background-color 150ms var(--ease), box-shadow 150ms var(--ease), transform 150ms var(--zz-settle), opacity 150ms;
}
@media(hover:hover) {
  :where(button:hover) { background: var(--hover); }
}
:where(button:enabled:active) {background: var(--pressed)}
@media(prefers-reduced-motion:no-preference) {
  :where(button:enabled:active:not([data-zz-motion="off"],[data-zz-motion="off"] *,[data-zz-faces] > button,[data-zz-target])) {transform:scale(.98)}
  :where(details > summary:not([data-zz-motion="off"],[data-zz-motion="off"] *))::after,
  :where(input.zz-switch[type="checkbox"]:not([data-zz-motion="off"],[data-zz-motion="off"] *))::after {
    transition:transform 200ms var(--zz-move)
  }
}
:where(button:focus-visible) { outline: none; box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--focus); }
:where(button:disabled) { opacity: 0.4; pointer-events: none; }
:where(button.primary,button.zz-btn-primary,button[type="submit"]) { background: var(--ink); color: var(--surface); box-shadow: none; }
:where(button.primary:hover,button.zz-btn-primary:hover,button[type="submit"]:hover) { background: color-mix(in srgb, var(--ink) 88%, var(--bg)); }
#zz-root [data-zz-presets] > button {
  position:relative;border-color:transparent!important;box-shadow:none;
  min-width:48px;min-height:44px;touch-action:manipulation
}
html:not([data-dark="1"]) #zz-root [data-zz-presets] > button {background:transparent!important}
#zz-root [data-zz-presets] > button[aria-current] {font-weight:650}
#zz-root [data-zz-presets] > button::after {
  content:'';position:absolute;bottom:2px;left:calc(50% - 2.5px);
  width:5px;height:5px;border-radius:50%;background:currentColor;transform:scale(0)
}
#zz-root [data-zz-presets] > button[aria-current]::after {transform:scale(1)}
#zz-root [data-zz-presets] ~ button {min-width:5.5em;min-height:44px;box-shadow:none}
#zz-root [data-zz-presets] > button:focus-visible {outline:2px solid currentColor;outline-offset:-2px}
#zz-root [data-zz-stale] {visibility:hidden}
@media(prefers-reduced-motion:no-preference) {
  [data-zz-presets] > button::after {transition:transform 150ms var(--zz-settle)}
}
:where(table) { width: 100%; border-collapse: collapse; font-size: 13px; }
:where(th,td) { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); }
:where(th) { font-weight: 500; color: var(--muted); font-size: 12px; }
:where(hr) { border: 0; border-top: 1px solid var(--line); margin: 12px 0; }
:where(canvas,svg) { display: block; max-width: 100%; }

/* 外框克制组件 */
:where(.zz-card:not(button)) { background: var(--surface); border-radius: var(--r-md); box-shadow: var(--shadow-sm); padding: 14px 16px; transition: box-shadow 180ms var(--ease), transform 180ms var(--ease); }
:where([data-zz-target]) {min-width:44px;left:50%;top:50%;box-shadow:none;touch-action:manipulation}
:where([data-zz-hold]) {touch-action:none;user-select:none;-webkit-touch-callout:none}
:where([data-zz-faces] > button) {position:relative;padding:0;gap:0;min-width:0}
:where([data-zz-faces] > button)::after {position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}
.zz-grid { display:grid; gap:10px; grid-template-columns:repeat(auto-fit,minmax(min(100%,var(--zz-column, 9.25rem)),1fr)); }
.zz-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.zz-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.zz-segment { display:inline-flex; flex-wrap:wrap; min-width:0; max-width:100%; padding:2px; gap: 2px; border-radius: var(--r-sm); background: var(--surface-2); }
/* Give short declared labels room before the sandbox measures touch targets. */
.zz-segment:has(> button[aria-pressed]) {display:flex}
/* A single ink rule, not a row of competing primary buttons. The original
   paper and foreground belong to the widget, including its night palette. */
#zz-root [data-zz-switch] {
  display:flex!important;flex-flow:row nowrap;position:relative;gap:0!important;padding:0;background:none;border-radius:0;
  margin-block:8px 14px!important;box-shadow:inset 0 -1px color-mix(in srgb,currentColor 15%,transparent)
}
#zz-root [data-zz-switch] > button {
  flex:1 1 0!important;min-height:46px;min-width:0;padding:0 3px 2px!important;
  background:none!important;box-shadow:none!important;border:0!important;border-radius:0!important;
  font:500 15px/1.35 var(--font-ui);letter-spacing:.05em;
  color:inherit!important;opacity:.76;transition:opacity 150ms var(--zz-settle);touch-action:manipulation
}
#zz-root [data-zz-switch] > button:is(:active,:focus-visible,[data-zz-current]) {opacity:1}
@media(hover:hover) {
  #zz-root [data-zz-switch] > button:hover {opacity:1}
}
#zz-root [data-zz-switch] > button[data-zz-current] {font-weight:650}
#zz-root [data-zz-switch] > button:focus-visible {outline:2px solid currentColor;outline-offset:-3px}
#zz-root [data-zz-switch]::after {
  content:'';pointer-events:none;position:absolute;bottom:0;left:50%;
  margin-left:-11px;width:22px;height:2px;border-radius:2px;background:currentColor;
  transform:translateX(var(--zz-cursor,0px));transition:none
}
@media(prefers-reduced-motion:no-preference) {
  #zz-root [data-zz-switch][data-zz-slide]::after {transition:transform 200ms var(--zz-move)}
}
#zz-root [data-zz-choice] {
  gap:4px!important;flex-wrap:nowrap!important;background:color-mix(in srgb,currentColor 5%,transparent);
  border-radius:14px;padding:3px;margin-bottom:6px!important
}
#zz-root [data-zz-choice] > button {
  flex:1 1 0;min-width:0;padding-inline:2px!important;min-height:44px;font-size:14px;
  border:0!important;box-shadow:none;touch-action:manipulation;transition:transform 140ms var(--zz-settle)
}
html:not([data-dark="1"]) #zz-root [data-zz-choice] > button:not([data-zz-current]) {background-color:transparent!important}
#zz-root [data-zz-choice] > button:focus-visible {outline:2px solid var(--accent);outline-offset:-2px}
#zz-root [data-zz-choice] + :is(div,p,section):not(:has(*)) {
  border:0!important;padding:9px 4px 5px!important;font-size:15px;text-wrap:pretty
}
.zz-muted { color: var(--muted); font-size: 12.5px; }
.zz-serif { font-family: var(--font-serif); }
.zz-mono { font-family: var(--font-mono); font-size: 12px; color: var(--muted); }
.zz-metric { font-size: 24px; font-weight: 600; letter-spacing: -0.015em; font-variant-numeric: tabular-nums; line-height: 1.2; color: var(--ink); }
.zz-badge { height: 21px; padding: 0 8px; border-radius: var(--r-xs); display: inline-flex; align-items: center; gap: 4px; font: 500 11.5px/1 var(--font-ui); background: var(--surface-2); color: var(--muted); }

/* 舞台与材质：与极简素纸/夜读壳同源的哑光平面 */
.zz-stage { position: relative; width: 100%; border-radius: var(--r-md); overflow: hidden; isolation: isolate; }
.zz-stage::before { content: ""; position: absolute; inset: 0; pointer-events: none; z-index: 2; border-radius: inherit; }
.zz-stage-warm {
  background: #F6F5F2;
  color: #171717;
  box-shadow: inset 0 0 0 1px rgba(23,23,23,0.09);
}
html[data-dark="1"] .zz-stage-warm {
  background: #201E1B;
  color: #F0ECE4;
  box-shadow: inset 0 0 0 1px rgba(240,236,228,0.12);
}
.zz-stage-dark {
  background: #171717;
  color: #F4F3F0;
  box-shadow: inset 0 0 0 1px rgba(255,255,255,0.10);
}
.zz-stage-glass {
  background: var(--surface, #FFFFFF);
  box-shadow: inset 0 0 0 1px var(--line, rgba(23,23,23,0.10));
}
html[data-dark="1"] .zz-stage-glass {
  background: #252320;
  box-shadow: inset 0 0 0 1px rgba(240,236,228,0.12);
}
.zz-grain::after { display: none; }

.zz-mat-brass { background: #EFECE6; color: #171717; box-shadow: inset 0 0 0 1px rgba(23,23,23,0.12); }
.zz-mat-jade { background: #EBF0ED; color: #171717; box-shadow: inset 0 0 0 1px rgba(23,23,23,0.10); }
.zz-mat-lacquer { background: #18181B; color: #F4F3F0; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.10); }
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
${widgetSurfaceStyles}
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
  ${widgetTabs}
  ${widgetFeedback}
  ${widgetPlay}
  ${widgetFields}
  ${widgetSurface}
  var discoverTabs = watchWidgetTabs(root);
  var feedback = widgetFeedback(root);
  var locked = false, visible = true, isExpanded = false, cleanups = [], threePromise = null, audioCtx = null;
  var threeCodeWaiters = [];
  var localThreeCode = null;

  window.zzState = {};
  // A proposal belongs to one selection. Changing it invalidates the old
  // confirmation before the model's click handler can offer a new one.
  var offered = false, activation = null;
  function beginEdit(e) {
    if (!e.isTrusted || locked || !(e.target instanceof Element)) return;
    // A click can reveal a header action without resizing the sheet.
    if (placement && e.type==='click') reportHeight();
    var control = e.target.closest('button,a,summary,input,textarea,select,[role="button"],[role="tab"],[role="option"],[data-zz-send],[onclick],[contenteditable]');
    if (!control) return;
    if ((e.type==='click' && control.matches('button,[role="button"],[role="tab"],input[type="checkbox"],input[type="radio"]')) ||
        (e.type==='input' && !e.isComposing && control.matches('select,textarea,input[type="time"],input[type="number"],input[type="date"],input[type="text"],input:not([type])'))) feedback.beforeChange(control);
    if (offered) {
      offered = false;
      parent.postMessage({type:'zz-widget-edit', id:ID}, '*');
    }
    var press = activation = {bottom:control.getBoundingClientRect().bottom};
    setTimeout(function(){ if (activation===press) activation=null; },0);
  }
  root.addEventListener('click',beginEdit,true);
  root.addEventListener('input',beginEdit,true);
  root.addEventListener('focusin',function(e) {
    var field = e.target;
    if (!e.isTrusted || !visible || isExpanded || !navigator.userActivation?.isActive ||
        !field.matches('input:not([type=checkbox],[type=radio],[type=range]),select,textarea')) return;
    var rect = field.getBoundingClientRect(), label = field.labels?.[0]?.getBoundingClientRect();
    var top = label && label.top < rect.top && rect.top-label.top <= 40 ? label.top : rect.top;
    parent.postMessage({type:'zz-widget-focus',id:ID,top:top,bottom:rect.bottom},'*');
  });
  window.zzSend = function(text){
    if (locked || text == null) return;
    var s = String(text).trim(); if (!s) return;
    offered = true;
    parent.postMessage({ type: 'zz-widget-send', id: ID, text: s, bottom:activation && activation.bottom }, '*');
  };
  var pressedPage=null;
  root.addEventListener('click',function(e) {
    var heading=e.isTrusted && e.target.closest('summary');
    pressedPage=heading ? heading.closest('details') : null;
  },true);
  root.addEventListener('toggle', function(e) {
    if (!(e.target instanceof HTMLDetailsElement)) return;
    var ordinal = Array.prototype.indexOf.call(root.querySelectorAll('details'), e.target);
    var pressed=pressedPage===e.target;
    if (pressed) pressedPage=null;
    if (pressed && e.target.open) feedback.open(e.target);
    var rect=e.target.getBoundingClientRect();
    if (ordinal >= 0) parent.postMessage({ type:'zz-widget-item', id:ID, ordinal:ordinal, open:e.target.open,
      pressed:pressed, top:rect.top, bottom:rect.bottom }, '*');
  }, true);
  root.addEventListener('click', function(e) {
    var b = e.target.closest('[data-zz-send]');
    if (e.isTrusted && b && !locked) window.zzSend(b.getAttribute('data-zz-send'));
  });
  document.addEventListener('keydown', function(e) {
    if (e.key === 'Escape' && isExpanded) parent.postMessage({ type:'zz-widget-close', id:ID }, '*');
  });
  function addCleanup(fn){ if (typeof fn === 'function') cleanups.push(fn); }
  function runCleanups(){ feedback.stop(); while (cleanups.length) { try { cleanups.pop()(); } catch (e) {} } }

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
      throw new Error('本地 3D 引擎暂时无法载入');
    })();
    return threePromise;
  }
  // Keep the large 3D modeling kit out of ordinary paper documents.
  var sceneKitPromise = null, installScene = null;
  function getSceneKit(){
    if (sceneKitPromise) return sceneKitPromise;
    sceneKitPromise = new Promise(function(resolve, reject){
      var timer = setTimeout(function(){ reject(new Error('立体物件加载超时')); }, 12000);
      installScene = function(code){
        clearTimeout(timer);
        if (!code) { reject(new Error('暂时无法显示立体物件')); return; }
        var script = document.createElement('script');
        script.textContent = code;
        document.head.appendChild(script);
        script.remove();
        try {
          var make = window.zzSceneFactory;
          delete window.zzSceneFactory;
          resolve(make(loadThree, addCleanup, showErr, function(){return visible;}, function(){return isExpanded;}));
        } catch (e) { reject(e); }
      };
      parent.postMessage({type:'zz-widget-need-scene', id:ID}, '*');
    });
    return sceneKitPromise;
  }
  function createScene3d(target, setup, opts){
    var el = typeof target === 'string' ? document.querySelector(target) : target;
    if (el && !el.style.height && !el.style.minHeight) el.style.height = ((opts && opts.height) || 300)+'px';
    var canceled = false;
    addCleanup(function(){ canceled = true; });
    var pending = getSceneKit().then(function(create){
      if(canceled || !el || !el.isConnected) return null;
      return create(el, setup, opts);
    }).catch(function(e){ showErr(e); return null; });
    pending.dispose = function(){ canceled = true; pending.then(function(api){ if(api && api.dispose) api.dispose(); }); };
    return pending;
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

  var _hRaf = 0, placement = null;
  function measureHeight(){
    // Width-dependent option wrapping must settle before we report height.
    var surface = placement ? placement() : '';
    var h = Math.ceil(root.getBoundingClientRect().height) + 6;
    // Inspect the actual composition, not an icon or a word in the model's source.
    var stage = !!root.querySelector('canvas,video,.zz-stage,.zz-specimen,:scope > svg,.zz-layers > svg');
    if (h > 6) parent.postMessage({ type: 'zz-widget-height', id: ID, height: Math.min(Math.max(h, 48), 1600),
      stage: stage, surface: surface }, '*');
  }
  function reportHeight(){
    if (_hRaf) return;
    _hRaf = requestAnimationFrame(function(){
      _hRaf = 0;
      measureHeight();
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
      while (cur.childNodes.length > next.childNodes.length) cur.removeChild(cur.lastChild);
      var max = next.childNodes.length;
      for (var k = 0; k < max; k++) {
        var c = cur.childNodes[k], nx = next.childNodes[k];
        if (!c) cur.appendChild(nx.cloneNode(true));
        else morphNode(c, nx);
      }
    }
  }

  function runScriptsSequentially(list,title){
    var idx = 0;
    function next(){
      if (idx >= list.length) {
        alignHiddenFaces(root,feedback,addCleanup);
        prepareWidgetFields(root,title,feedback,addCleanup);
        placement = ${props.state?.chat ? 'authoredSurface(root,addCleanup,title)' : 'null'};
        watchPresetClocks(root,feedback,addCleanup);
        discoverTabs();
        // Offscreen cross-origin frames can have rAF suspended. Reserve
        // their final space before the reader scrolls the next tool into view.
        measureHeight();
        return;
      }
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
    var d = ev.data; if (ev.source !== parent || !d || d.id !== ID) return;
    if (d.type === 'zz-widget-size' && d.width > 0) {
      var reflow = document.documentElement.style.getPropertyValue('--host-width') !== d.width + 'px';
      document.documentElement.style.setProperty('--host-width', d.width + 'px');
      if (d.height) document.documentElement.style.setProperty('--host-height', d.height + 'px');
      if (d.stageHeight) document.documentElement.style.setProperty('--stage-height',d.stageHeight + 'px');
      // The host preloads nearby frames. Even a "visible" sheet may have
      // its next animation frame suspended when the outer frame goes away.
      if (reflow && (!visible || placement) && root.childElementCount) measureHeight();
      return;
    }
    if (d.type === 'zz-widget-state' && d.state) {
      window.zzState = d.state; window.dispatchEvent(new CustomEvent('zz:state', { detail: d.state }));
    } else if (d.type === 'zz-widget-theme' && d.theme) {
      document.documentElement.setAttribute('data-dark', d.theme.dark ? '1' : '0');
      window.dispatchEvent(new CustomEvent('zz:theme', { detail:{ dark: !!d.theme.dark } }));
      var vars = d.theme.vars || {}; for (var k in vars) document.documentElement.style.setProperty(k, vars[k]);
    } else if (d.type === 'zz-widget-visible') {
      visible = !!d.visible;
      if (!visible) feedback.stop();
      if (typeof d.expanded === 'boolean') {
        isExpanded = d.expanded;
        document.body.classList.toggle('zz-expanded', isExpanded);
        // A details row may have changed height on the other surface even
        // when both layouts share the same width and no resize is fired.
        reportHeight();
      }
    } else if (d.type === 'zz-widget-scene' && installScene) {
      installScene(d.code);
      installScene = null;
    } else if (d.type === 'zz-widget-three-code') {
      localThreeCode = d.code || null;
      while (threeCodeWaiters.length) { try { threeCodeWaiters.pop()(localThreeCode); } catch (e) {} }
    } else if (d.type === 'zz-widget-lock') {
      locked = true; document.body.classList.add('zz-locked');
    } else if (d.type === 'zz-widget-patch') {
      placement = null;
      if (d.runScripts) runCleanups();
      var tpl = document.createElement('template'); tpl.innerHTML = d.html || '';
      var nextRoot = document.createElement('div'); nextRoot.id = 'zz-root'; nextRoot.appendChild(tpl.content);
      if (d.keepOpen) {
        var pages=nextRoot.querySelectorAll('details'), before=root.querySelectorAll('details');
        for (var j=0; j<pages.length && j<before.length; j++) pages[j].open=!pages[j].hidden && before[j].open;
      }
      morphNode(root, nextRoot);
      if (d.runScripts) {
        // A press-to-start widget has a real layout before its scripts run.
        // Reserve it now, without starting the timer or waiting for a paint.
        var started = false;
        startWidget(root,Array.from(root.querySelectorAll('script')),function(list){
          started = true;
          runScriptsSequentially(list,d.title);
        },addCleanup);
        if (!started) measureHeight();
      }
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

function pushToIframe(forceRunScripts = false, keepOpen = false) {
  const win = iframeEl.value?.contentWindow;
  if (!win || !iframeReady.value) return;
  const streaming = isStreaming.value;
  const source = showOriginal.value ? props.block.code : focused.value?.code ?? props.block.code;
  const { html, hash } = prepareWidgetHtml(source || '', streaming);
  const runScripts = !streaming && (!scriptsActivated || forceRunScripts);
  if (!forceRunScripts && !runScripts && hash === lastHash) return;
  lastHash = hash;
  if (runScripts) scriptsActivated = true;
  win.postMessage({ type: 'zz-widget-patch', id: channelId, html, runScripts, keepOpen, title:props.block.title }, '*');
}

function schedulePush() {
  if (rafId != null) return;
  rafId = window.requestAnimationFrame(() => {
    rafId = null;
    pushToIframe();
  });
}

watch(showOriginal, () => { if (hasOriginal.value) pushToIframe(false,true); });
watch(() => props.block.code, () => schedulePush());
watch(() => props.block.streaming, (s) => { if (!s) pushToIframe(true); });
watch(isHidden, () => syncVisibility());
watch(expanded, () => syncVisibility());

function onKeyDown(ev: KeyboardEvent) {
  if (ev.key === 'Escape' && expanded.value) expanded.value = false;
}

function onMessage(ev: MessageEvent) {
  const data = ev.data;
  if (!data || typeof data !== 'object' || data.id !== channelId || !iframeEl.value || ev.source !== iframeEl.value.contentWindow) return;
  if (data.type === 'zz-widget-ready') {
    iframeReady.value = true;
    measureFrame();
    syncHostContext();
    pushToIframe(!isStreaming.value);
  } else if (data.type === 'zz-widget-item' && Number.isInteger(data.ordinal) && data.ordinal>=0 && data.ordinal<256 && !isStreaming.value) {
    pendingReveal = undefined;
    const opened=openPages.value.filter(n=>n!==data.ordinal);
    if (data.open===true) opened.unshift(data.ordinal);
    openPages.value=opened;
    if (data.open===true && data.pressed===true) revealPage(data.ordinal,data.top,data.bottom);
  } else if (data.type === 'zz-widget-close') {
    expanded.value = false;
  } else if (data.type === 'zz-widget-height' && Number.isFinite(data.height)) {
    const size=Math.min(Math.max(Math.ceil(data.height)+4,48),1600);
    hasStage.value = data.stage === true;
    if (!expanded.value) surface.value = data.surface==='dark' || data.surface==='light' || data.surface==='framed' ? data.surface : '';
    if (expanded.value) fullFrameHeight.value=size;
    else frameHeight.value=size;
  } else if (data.type === 'zz-widget-need-scene' || data.type === 'zz-widget-need-three') {
    if (!scriptsActivated) return;
    const frame=iframeEl.value;
    const scene=data.type==='zz-widget-need-scene';
    const loading=scene ? import('./widgetScene.js?raw').then(m=>m.default).catch(()=>null) : fetchLocalThreeCode();
    loading.then(code => {
      if (frame !== iframeEl.value || ev.source!==frame.contentWindow) return;
      frame.contentWindow?.postMessage({ type:scene?'zz-widget-scene':'zz-widget-three-code',id:channelId,code }, '*');
    });
  } else if (data.type === 'zz-widget-error' && typeof data.message === 'string') {
    widgetError.value = true;
    emit('error', data.message);
  } else if (data.type === 'zz-widget-edit') {
    pendingAction.value = '';
  } else if (data.type === 'zz-widget-focus' && !isStreaming.value) {
    revealField(iframeEl.value,data.top,data.bottom);
  } else if (data.type === 'zz-widget-send' && typeof data.text === 'string') {
    const text = data.text.trim();
    // Generated code proposes an action. Only the host's visible submit control can commit it.
    if (text && text.length <= 2000 && !props.historical && !submittedText.value && !isStreaming.value) {
      pendingAction.value = text;
      revealConfirmation(iframeEl.value, data.bottom);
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
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-skin', 'data-theme', 'data-color-scheme'] });
  }

});

watch(iframeEl, frame => {
  visObserver?.disconnect();
  sizeObserver?.disconnect();
  if (!frame) {
    iframeReady.value = false;
    scriptsActivated = false;
    lastHash = -1;
    return;
  }
  if (typeof ResizeObserver !== 'undefined') {
    sizeObserver = new ResizeObserver(() => {
      measureFrame();
      // The committed height may still be animating when Vue finishes its patch.
      pendingReveal?.();
    });
    sizeObserver.observe(frame);
  }
  if (typeof IntersectionObserver !== 'undefined') {
    visObserver = new IntersectionObserver(entries => {
      inViewport = entries.some(e => e.isIntersecting);
      syncVisibility();
    }, { rootMargin: '120px' });
    visObserver.observe(frame);
  }
}, { flush: 'post' });

// Popovers enter the top layer without moving or reloading a sandboxed document.
watch(expanded, active => {
  const root = stage.value;
  measureFrame();
  if (!root?.showPopover) {
    if (!active) inlineHeight.value=0;
    return;
  }
  if (active && root.isConnected) {
    root.popover = 'manual';
    root.showPopover();
    toggleButton.value?.focus({preventScroll:true});
    measureFrame();
  } else {
    if (root.matches(':popover-open')) root.hidePopover();
    root.removeAttribute('popover');
    // Keep the wrapper at its original height until the popover is back
    // in flow. Dropping it a render earlier clamps scrollTop by one object.
    inlineHeight.value=0;
    toggleButton.value?.focus({preventScroll:true});
  }
}, { flush:'post' });

onBeforeUnmount(() => {
  popSpecimen();
  window.removeEventListener('message', onMessage);
  window.removeEventListener('keydown', onKeyDown);
  sizeObserver?.disconnect();
  themeObserver?.disconnect();
  visObserver?.disconnect();
  if (rafId != null) window.cancelAnimationFrame(rafId);
});
</script>

<template>
  <!-- 已提交且折叠：克制的单行回执 -->
  <WidgetReceipt v-if="isHidden" :title="block.title || (historical ? '交互物件' : submittedText || '交互物件')" @open="collapsed=false" />
  <div v-if="!isHidden" class="zz-widget-space" :style="inlineHeight>0 ? {height:inlineHeight+'px'} : undefined">
  <div ref="stage" :class="{ 'zz-widget-layer': expanded }" @click.self="expanded = false">
  <section :role="expanded?'dialog':undefined" :aria-modal="expanded || undefined"
    :aria-label="block.title||'交互物件'" class="zz-widget"
    :class="{ 'is-streaming': isStreaming, 'is-done': !!submittedText, 'is-expanded': expanded, 'is-stage': hasStage }"
    :data-surface="fitted ? surface : undefined">
    <div class="zz-widget-float">
      <FileText class="zz-widget-glyph" aria-hidden="true"/>
      <strong :title="block.title">{{ shownTitle || (state?.chat ? '组件' : '现场') }}</strong>
      <span v-if="isStreaming" class="zz-widget-dot" title="生成中" />
      <span v-else-if="historical && state?.chat" class="zz-replay" title="原始卡片预览，不会再次发送">原卡预览</span>
      <button v-if="selectedLine" type="button" class="zz-widget-mini zz-widget-quote" :aria-label="'引用：'+selectedLine.summary" @click="quotePage">引用<span> · {{selectedLine.summary}}</span><i aria-hidden="true">↗</i></button>
      <button v-if="hasOriginal" type="button" class="zz-widget-mini" :aria-pressed="showOriginal" @click="showOriginal = !showOriginal">{{ showOriginal ? '简读' : '原件' }}</button>
      <button v-if="submittedText && !expanded" type="button" class="zz-widget-mini zz-widget-control"
        aria-label="收起" title="收起" @click="collapsed = true; emit('collapse')"><ChevronUp aria-hidden="true"/></button>
      <button ref="toggleButton" type="button" class="zz-widget-mini zz-widget-control"
        :aria-label="expandLabel" :title="expandLabel" :aria-expanded="expanded" @click="expanded = !expanded">
        <Minimize2 v-if="expanded" aria-hidden="true"/><Expand v-else aria-hidden="true"/>
      </button>
    </div>

    <div class="zz-sheet-content">
    <iframe
      ref="iframeEl"
      class="zz-widget-frame"
      :class="{ 'has-pages': openPages.length > 0 }"
      :style="{ height:(expanded?fullFrameHeight:frameHeight)+'px' }"
      sandbox="allow-scripts" referrerpolicy="no-referrer"
      :srcdoc="shellSrcDoc"
      :title="block.title || '交互组件'"
    />
    </div>
    <span v-if="widgetError" role="status" class="zz-widget-note">{{state?.chat ? '组件部分内容未能显示。' : '这个物件有部分内容未能显示。仍可以直接说出行动。'}}</span>
    <div v-if="pendingAction" ref="confirmation" class="zz-proposed">
      <p>{{ pendingAction }}</p>
      <button type="button" @click="pendingAction = ''">取消</button>
      <button type="button" :disabled="!canSubmit" @click="confirmAction">{{ state?.chat ? (canSubmit ? '发送消息' : '等待回复完成') : (canSubmit ? '发送行动' : '等待本幕完成') }}</button>
    </div>
  </section>
  </div>
  </div>
</template>

<style scoped>


.zz-replay {color:var(--chat-quiet,var(--muted));font:12px/1.4 var(--sans);white-space:nowrap;flex:none;padding-inline:4px}
.zz-widget-space {display:flow-root;min-width:0;margin:18px auto}
.zz-widget {
  color:var(--ink); background:var(--chat-lift,var(--surface)); border:1px solid var(--chat-frame,var(--line));
  width:100%; max-width:100%; min-width:0; margin:0; border-radius:14px;
  padding:0; box-sizing:border-box; overflow:hidden; box-shadow:var(--zz-elev-tray);
}
.zz-widget:not(.is-expanded) {overflow:clip}
.zz-widget:not(.is-expanded) .zz-widget-float {
  position:sticky;top:0;z-index:1;background:var(--chat-you,var(--surface-2));
  border-bottom:1px solid var(--chat-rim,var(--line));min-height:40px;padding:0 8px 0 14px;
}
.zz-widget-frame.has-pages {transition:none}
/* A popover's native backdrop lets input pass through. The top layer itself
   covers the viewport; its sheet is the only scrollable area. Never move the
   iframe between DOM parents or it will reload and lose local interactions. */
.zz-widget-layer {
  position:fixed; inset:0; z-index:9999; margin:0; border:0; padding:0;
  width:100%; height:100%; max-width:none; max-height:none;
  overflow:hidden; overscroll-behavior:contain;
  background:rgba(0,0,0,.32);backdrop-filter:none;-webkit-backdrop-filter:none;
}
.zz-widget.is-expanded {
  display:flex; flex-direction:column; position:absolute; inset:0;
  margin:auto; padding:12px 16px; width:min(94vw,720px); height:fit-content; max-height:92dvh;
  border-radius:16px; overscroll-behavior:contain; background:var(--chat-lift,var(--surface));
  box-shadow:var(--chat-float,0 12px 50px #18151025);
}
.zz-sheet-content {min-width:0;padding:8px 12px 10px}
.zz-widget.is-expanded .zz-sheet-content {flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
.zz-widget.is-expanded iframe {transition:none}
/* Documents and controls grow with the open rows. A visual stage still needs
   a definite viewport for its canvas and camera, independent of the rows. */
.zz-widget.is-expanded.is-stage {width:min(94vw,880px);height:92dvh}
.zz-widget.is-expanded.is-stage iframe {min-height:100%}
@media(max-width:620px) {
  .zz-widget.is-expanded:not(.is-stage) {
    inset:auto 0 0; margin:0; width:100%; max-height:calc(100dvh - max(18px,var(--safe-top,0px)));
    padding:10px 18px max(16px,var(--safe-bottom,0px));border:0;border-radius:24px 24px 0 0;
  }
}
@media(prefers-reduced-motion:no-preference) {
  .zz-widget:not(.is-expanded) {animation:zz-unfold 220ms cubic-bezier(.22,1,.36,1)}
  @keyframes zz-unfold {from{opacity:0;transform:translateY(-6px)}}
  .zz-widget.is-expanded:not(.is-stage) {animation:zz-reveal .2s cubic-bezier(.22,1,.36,1)}
  @keyframes zz-reveal {from{opacity:0;transform:translateY(12px)}}
  .zz-proposed p {animation:zz-offer .15s cubic-bezier(0,0,.2,1)}
  @keyframes zz-offer {from{opacity:.5;transform:translateY(4px)}}
}
.zz-widget-float {display:flex;gap:6px;align-items:center;min-height:44px;flex:none}
.zz-widget-float strong {flex:1; font:550 13px/1.5 var(--sans);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.zz-widget-note {color:var(--muted);font:13px/1.6 var(--sans)}
.zz-proposed {display:flex;flex-wrap:wrap;align-items:center;justify-content:flex-end;gap:8px;border-top:1px solid var(--line);padding-top:12px}
.zz-widget:not(.is-expanded) .zz-proposed {position:sticky;bottom:0;background:var(--canvas,var(--surface));z-index:2;padding-bottom:6px}
.zz-proposed p {flex-basis:100%;margin:0;max-height:28dvh;overflow:auto;font:15px/1.7 var(--sans);overflow-wrap:anywhere}
.zz-proposed button {min-height:38px;padding:0 16px;border:1px solid var(--chat-frame,var(--line));background:var(--chat-lift,var(--surface));box-shadow:var(--zz-elev-card);border-radius:10px;color:var(--chat-ink,var(--ink));font:500 13.5px var(--sans);cursor:pointer;transition:transform 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease)}
.zz-proposed button:last-child {background:var(--chat-send,var(--ink));color:var(--chat-on-send,var(--canvas));border-color:transparent;box-shadow:var(--zz-elev-keycap)}
.zz-widget-dot { width: 6px; height: 6px; border-radius: 999px; background: var(--accent, #9A4B27); animation: zz-widget-pulse 1.1s ease-in-out infinite; }
@keyframes zz-widget-pulse { 0%, 100% { opacity: 0.25; transform: scale(0.85); } 50% { opacity: 0.95; transform: scale(1.1); } }
.zz-widget-mini {
  border: 1px solid var(--chat-frame, var(--line)); background: var(--chat-lift, var(--surface));
  box-shadow: var(--zz-elev-card); backdrop-filter: none;
  color: var(--chat-quiet, var(--muted)); height: 30px; min-height: 30px; padding: 0 9px;
  border-radius: 9px; font-size: 12.5px; font-weight: 500; cursor: pointer;
  transition: transform 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease), border-color 150ms var(--zz-ease), color 150ms var(--zz-ease);
}
.zz-widget-glyph {flex:none;width:17px;height:17px;stroke-width:1.75;margin-right:2px;color:var(--chat-leaf,var(--ink))}
.zz-widget-mini.zz-widget-control {
  width:30px;height:30px;padding:0;border-radius:9px;min-height:30px;display:grid;
  flex:none;place-items:center;color:var(--chat-quiet,var(--muted));
  background:var(--chat-lift,var(--surface));border:1px solid var(--chat-frame,var(--line));box-shadow:var(--zz-elev-card);
  transition:transform 150ms var(--zz-ease),box-shadow 150ms var(--zz-ease),border-color 150ms var(--zz-ease),color 150ms var(--zz-ease)
}
.zz-widget-control svg {width:15px;height:15px;stroke-width:1.75}
.zz-widget-mini.zz-widget-control:hover {background:var(--chat-lift,var(--surface));border-color:var(--zz-line-strong,rgba(0,0,0,.18));box-shadow:var(--zz-elev-card-hover);color:var(--chat-ink,var(--ink));transform:translateY(-0.5px)}
.zz-widget-mini.zz-widget-control:active {box-shadow:var(--zz-elev-recessed);transform:translateY(1px)}
.zz-widget-mini.zz-widget-quote {display:flex;align-items:center;gap:3px;color:var(--accent);min-height:44px;white-space:nowrap}
.zz-widget-mini.zz-widget-quote i{font-style:normal}
.zz-widget-mini.zz-widget-quote span {overflow:hidden;text-overflow:ellipsis;max-width:6em}
@media(max-width:520px){
  .zz-widget-mini.zz-widget-quote span{display:none}
  .zz-widget-mini { min-width:40px; padding-inline:4px; white-space:nowrap }
  .zz-widget-float {gap:2px}
}
@media(max-width:360px){
  .zz-widget-mini.zz-widget-quote i{display:none}
  .zz-widget-mini.zz-widget-quote{justify-content:center}
  .zz-widget-mini{min-width:36px;padding-inline:3px}
  .zz-widget-float{gap:1px}
}
.zz-widget-mini:hover { color: var(--ink, #1C1A17); background: var(--surface-2, rgba(28, 26, 23, 0.06)); }
.zz-widget-frame { display: block; min-width:0; max-width:100%; width: 100%; border: 0; background: transparent; transition: height 140ms ease, opacity 140ms ease; }
/* Keep following touch targets still during remeasurement. Leave feedback
   inside the widget and the desktop transition intact. */
@media (pointer:coarse), (hover:none) {
  .zz-widget-frame {transition-property:opacity}
}
@media(prefers-reduced-motion:reduce) {
  .zz-widget-frame {transition:none}
  .zz-widget-dot {animation:none}
}
</style>
