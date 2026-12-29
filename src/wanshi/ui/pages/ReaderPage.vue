<script setup lang="ts">
import { documentGroups } from '../../core/objectRecords';
import { sceneNumbers } from '../../core/storyIndex';
import ArchiveObject from '../edition/ArchiveObject.vue';
import type { GameState } from '../../types';
import '../theme/pages/reading.css';
import '../theme/pages/story-type.css';
import ChapterMark from '../edition/ChapterMark.vue';
import {speechRanges,voiceParts} from '../edition/storyType';
import '../theme/pages/reading-touch.css';
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue';
import { Bookmark, BookOpen, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, ListChecks, Minus, Plus, Type, X } from '../icons';
import type { SceneSource } from '../../core/sceneSearch';
import { QUOTE_LIMIT } from '../../core/messageRef';
import { readingSelection } from '../readerSelection';
import { safeParse, store } from '../../core/storage';
import { READER_KEY } from '../../text/storageKeys';
import { readReaderPreferences, readerBrightness, readerEdition, readerFonts, readerSpacings, saveReaderPreferences, type ReaderPreferences } from '../reader';
import { chapterInserts, chapterRangeLabel, type ReaderChapter } from '../../core/chapters';
import type { Milestone } from '../../core/milestones';
import { ttsReady, speakingId } from '../../core/tts';
import { useReaderListening } from '../listen/useReaderListening';
import { playSound } from '../../core/sound';
import { publicEntryTip } from '../../core/entryPresentation';
import Tooltip from '../Tooltip.vue';

const props = defineProps<{ state:GameState; active: boolean; chapters: ReaderChapter[]; turns: Map<number,{first:number;last:number}>; messages:GameState['messages']; milestones: Milestone[]; slotId: string }>();
// The ordinary release and the legacy single-file path remain untouched by
// any rain geometry. Only an explicitly chosen web build enables entry.
const listeningEnabled = import.meta.env.VITE_AS01_LISTEN === '1' && !import.meta.env.VITE_AS01_SINGLE;
const ListeningMount = listeningEnabled ? defineAsyncComponent(() => import('../listen/ListeningMount.vue')) : undefined;
const emit = defineEmits<{ quote:[index:number,line:string]; locate:[source:SceneSource]; resume:[]; 'immersive-change': [immersive: boolean] }>();
const preferences = ref(readReaderPreferences());
const immersive = ref(false);
const panel = ref<'index' | 'tools' | null>(null);
const panelButton = ref<HTMLButtonElement>();
const contents = ref<HTMLElement>();
const contentsId = useId();
function togglePanel(kind: 'index' | 'tools', event: MouseEvent) {
  milestonesOpen.value = false;
  optionsOpen.value = false;
  panelButton.value = event.currentTarget as HTMLButtonElement;
  panel.value = panel.value === kind ? null : kind;
  if (panel.value === 'index') nextTick(()=>{
    const active=contents.value?.querySelector<HTMLButtonElement>('[aria-current=true]');
    active?.scrollIntoView({block:'nearest',inline:'nearest'});
    if (event.detail===0) active?.focus({preventScroll:true});
  });
}

const optionsOpen = ref(false);
const optionsButton = ref<HTMLButtonElement>();
const milestonesOpen = ref(false);
const milestonesButton = ref<HTMLButtonElement>();

function closeReaderPanelsOutside(event: PointerEvent) {
  if (panel.value && event.target instanceof Element && !event.target.closest('.rd-switch, .rd-tools, .rd-index')) panel.value = null;
  if (!milestonesOpen.value) return;
  const target = event.target as Node | null;
  if (!target) return;
  const pop = document.querySelector('.rd-pop');
  if (pop?.contains(target)) return;
  if (milestonesButton.value?.contains(target)) return;
  if (target instanceof Element && target.closest('[aria-label="大事记"]')) return;
  milestonesOpen.value = false;
}

const ttsId = useId();
watch(() => props.active, active => { if (!active) panel.value = null; });
const milestonesId = useId();
const scroll = ref<HTMLElement>();
const chapterText = ref<HTMLElement>();
const chapterNumber = ref(0);
// 进度是本章真实可滚距离，不另存一个与段落书签竞争的位置。
const seek = ref<HTMLInputElement>();
const seekLabel = ref<HTMLElement>();
const canSeek = ref(false);
function syncProgress() {
  const el = scroll.value, range = seek.value;
  if (!el || !range || !seekLabel.value) return;
  const end = el.scrollHeight - el.clientHeight;
  const ratio = end <= 0 ? 0 : Math.min(1, Math.max(0, el.scrollTop / end));
  const label = Math.round(ratio * 100) + '%';
  range.value = String(Math.round(ratio * 1000));
  range.setAttribute('aria-valuetext', label);
  range.style.setProperty('--rd-covered', ratio * 100 + '%');
  if (seekLabel.value.textContent !== label) seekLabel.value.textContent = label;
}
function seekChapter(event: Event) {
  const el = scroll.value;
  if (el) el.scrollTop = (el.scrollHeight - el.clientHeight) * (event.target as HTMLInputElement).valueAsNumber / 1000;
}
watch([scroll, seek, chapterNumber, () => props.active, () => preferences.value.oneHand], (_, __, clean) => {
  const el = scroll.value;
  if (!el || !seek.value || !props.active) return;
  const measure = () => {
    // 普通模式扣除进度条自身的避让空间，防止短章因控件被撑出滚动。
    const extra = preferences.value.oneHand ? 0 : parseFloat(getComputedStyle(el).scrollPaddingBottom) || 0;
    const next = el.scrollHeight - el.clientHeight > extra + 1;
    if (canSeek.value !== next) {
      canSeek.value = next;
      void nextTick(syncProgress);
    } else syncProgress();
  };
  measure();
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  observer?.observe(el);
  if (el.firstElementChild) observer?.observe(el.firstElementChild, { box: 'border-box' });
  if (!observer) window.addEventListener('resize', measure);
  clean(() => { observer?.disconnect(); window.removeEventListener('resize', measure); });
}, { flush: 'post' });
/* 翻章动效：换回时书卷内容整块换掉，补一次淡入上浮，避免硬切 */
const leafTurn = ref(false);
let leafTimer: number | undefined;
watch(chapterNumber, () => {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  if (leafTimer) window.clearTimeout(leafTimer);
  leafTurn.value = false;
  leafTimer = window.setTimeout(() => {
    leafTurn.value = true;
    leafTimer = window.setTimeout(() => { leafTurn.value = false; }, 200);
  }, 16);
});
import { readerLine } from '../richText';
const chapter = computed(() => props.chapters[chapterNumber.value]);
const selected = shallowRef<{
  index:number; text:string; slot:string; message:GameState['messages'][number]
}>();
const selectionAnchor = shallowRef({ above:false, mouse:false, x:0, y:0 });
let selectingWithMouse = false;
function placeSelection() {
  if (!selected.value || !scroll.value) return;
  const selection = window.getSelection();
  if (!selection?.rangeCount) return;
  const bounds = scroll.value.getBoundingClientRect();
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  const above = rect.top + rect.height / 2 > bounds.top + bounds.height / 2;
  // 混合输入设备可能一直报告 coarse。以这次手势为准，鼠标优先放上方，避开浏览器的翻译按钮。
  const roomAbove = rect.top - bounds.top - (parseFloat(getComputedStyle(scroll.value).scrollPaddingTop) || 0);
  selectionAnchor.value = {
    above, mouse:selectingWithMouse, x:rect.left + rect.width / 2 - bounds.left,
    y:(roomAbove >= 70 ? rect.top - 66 : rect.bottom + 12) - bounds.top,
  };
}
function trackSelection() {
  const selection = window.getSelection();
  const root = chapterText.value;
  const range = selection?.rangeCount === 1 ? selection.getRangeAt(0) : undefined;
  const part = root && range && readingSelection(root, range);
  const message = part && props.messages[part.index];
  if (!part || !message || !range || !scroll.value) { selected.value = undefined; return; }
  selected.value = { ...part, slot:props.slotId, message };
  placeSelection();
}
function dismissSelection() {
  if (!selected.value) return;
  selected.value = undefined;
  const selection = window.getSelection();
  if (selection?.rangeCount && chapterText.value?.contains(selection.getRangeAt(0).commonAncestorContainer)) {
    selection.removeAllRanges();
  }
}
watch([() => props.active, () => props.slotId, chapter], ([active], _, cleanup) => {
  if (!active) return;
  document.addEventListener('selectionchange', trackSelection);
  cleanup(() => {
    document.removeEventListener('selectionchange', trackSelection);
    dismissSelection();
  });
}, { immediate:true });
function useSelection(action:'locate'|'quote') {
  const part = selected.value;
  dismissSelection();
  if (!part || !props.active || part.slot !== props.slotId || props.messages[part.index] !== part.message) return;
  if (action === 'quote') emit('quote', part.index, part.text);
  else emit('locate', { index:part.index, text:part.text, label:'阅读' });
}
// 正文首行若是与章题相同的标题行，不再重复显示（章题已在上方）
const sceneOrder = computed(()=>sceneNumbers(props.state));
const inserts = computed(() => props.active && chapter.value
  && !props.state?.chat ? documentGroups(chapterInserts(props.messages,props.turns,chapter.value.number)) : []);
const readerLines = computed(() => {
  const page = chapter.value;
  return page?.paragraphs.map((text,i) => {
    const source = page.dialogue?.[i]
    if (source && source.kind!=='answer') {
      // Questions are literal, not Markdown syntax.
      return { ...readerLine(''), text, parts:[{text,bold:false,spoken:false}], source, speech:false }
    }
    const line=readerLine(text,page.emphasis?.[i])
    const ranges=!props.state.chat && line.kind==='body' ? speechRanges(line.text) : []
    return { ...line, source, speech:ranges.length>0,
      parts:voiceParts(line.parts,ranges,p=>p.text,(p,text)=>({...p,text})) }
  }).filter((line,i) => !(i===0 && line.kind==='heading' && page.title && line.text.trim()===page.title.trim()))
})
const listening = useReaderListening({
  active: () => props.active, enabled: () => listeningEnabled, slot: () => props.slotId,
  chapter, lines: readerLines, ownerId: ttsId,
  returnTo(index) {
    const scroller = scroll.value;
    const paragraph = chapterText.value?.children[index];
    if (!scroller || !paragraph) return;
    const y = paragraph.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    const safeTop = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop) || 0;
    scroller.scrollTo({ top: scroller.scrollTop + y - safeTop - 12, behavior: 'instant' });
  },
});
const { dialog: listeningDialog, sceneOpen, state: listeningState, showEntry: showListeningEntry } = listening;
const edition = computed(() => props.chapters[0] ? readerEdition(props.chapters[0]) : '');
const bookmarkKey = computed(() => props.slotId ? `${READER_KEY.readerPosition}.${props.slotId}` : '');
/* 手动书签：与自动续读位置分开存，只有用户点了书签才会写入 */
const markKey = computed(() => props.slotId ? `${READER_KEY.readerPosition}.mark.${props.slotId}` : '');
const mark = ref<Bookmark | null>(null);


interface ReaderPosition { paragraph: number; fraction: number }
interface Bookmark extends ReaderPosition { edition: string; chapter: number }
let restoring = false;
let restoreVersion = 0;
let pending: ReturnType<typeof setTimeout> | undefined;
let pendingBookmark: { key: string; mark: Bookmark } | undefined;
let readingPointer: { id: number; x: number; y: number } | undefined;

function flushBookmark() {
  clearTimeout(pending);
  if (!pendingBookmark) return;
  store.set(pendingBookmark.key, JSON.stringify(pendingBookmark.mark));
  pendingBookmark = undefined;
}

function viewport() {
  const element = scroll.value;
  const children = chapterText.value?.children;
  if (!element?.clientHeight || !children?.length) return;
  return { element, children, top: element.getBoundingClientRect().top };
}

function currentPosition(): ReaderPosition {
  const view = viewport();
  if (!view) return { paragraph: 0, fraction: 0 };
  const { top, children } = view;
  let lower = 0;
  let upper = children.length - 1;
  while (lower < upper) {
    const middle = Math.floor((lower + upper) / 2);
    if (children[middle].getBoundingClientRect().bottom <= top) lower = middle + 1;
    else upper = middle;
  }
  const rect = children[lower].getBoundingClientRect();
  return { paragraph: lower, fraction: Math.max(0, Math.min(1, (top - rect.top) / rect.height)) };
}

function queueBookmark() {
  const view = viewport();
  if (restoring || !props.active || !view || !chapter.value) return;
  if (!bookmarkKey.value) return;
  pendingBookmark = {
    key: bookmarkKey.value,
    mark: { edition: edition.value, chapter: chapter.value.number, ...currentPosition() },
  };
  clearTimeout(pending);
  pending = setTimeout(flushBookmark, 180);
}

async function restore(position?: ReaderPosition) {
  const version = ++restoreVersion;
  restoring = true;
  await nextTick();
  if (version !== restoreVersion) return;
  const view = viewport();
  if (view) {
    view.element.scrollTop = 0;
    const target = position && view.children[Math.min(view.children.length-1,position.paragraph)];
    if (target && position && (position.paragraph > 0 || position.fraction > 0)) {
      const rect = target.getBoundingClientRect();
      view.element.scrollTop = rect.top - view.top + rect.height * position.fraction;
    }
  }
  restoring = false;
  queueBookmark();
}

watch([() => props.active, bookmarkKey, edition], ([active, key, currentEdition]) => {
  flushBookmark();
  if (!active || !currentEdition) {
    setImmersive(false);
    optionsOpen.value = false;
    return;
  }
  const mark = key ? safeParse<Bookmark>(store.get(key)) : null;
  const index = mark?.edition === currentEdition ? props.chapters.findIndex(item => item.number === mark.chapter) : -1;
  chapterNumber.value = Math.max(0, index);
  void restore(index >= 0 && mark && Number.isInteger(mark.paragraph) && mark.paragraph >= 0
    && Number.isFinite(mark.fraction) && mark.fraction >= 0 && mark.fraction <= 1 ? mark : undefined);
}, { immediate: true, flush: 'post' });

watch([() => props.active, bookmarkKey, edition], () => { milestonesOpen.value = false; readMark(); }, { immediate: true });

function goToChapter(index: number, audible = true) {
  panel.value = null;
  if (!props.chapters[index] || index === chapterNumber.value) return;
  const previous = chapter.value?.number;
  chapterNumber.value = index;
  void restore();
  if (audible && props.active && previous !== undefined && chapter.value?.number !== previous) playSound('page');
}

function toggleMilestones() {
  panel.value = null;
  optionsOpen.value = false;
  milestonesOpen.value = !milestonesOpen.value;
}

function goToMilestoneChapter(number: number) {
  milestonesOpen.value = false;
  const index = props.chapters.findIndex(item => item.number === number);
  if (index === chapterNumber.value) void restore();
  else goToChapter(index);
  scroll.value?.focus({ preventScroll: true });
}

function updatePreferences(patch: Partial<ReaderPreferences>) {
  const layoutChanged = patch.font !== undefined || patch.spacing !== undefined || patch.oneHand !== undefined;
  const position = layoutChanged && scroll.value?.scrollTop ? currentPosition() : undefined;
  preferences.value = { ...preferences.value, ...patch };
  saveReaderPreferences(preferences.value);
  if (layoutChanged) void restore(position);
}

function stepFont(direction: number) {
  const current = readerFonts.indexOf(preferences.value.font);
  const base = current < 0 ? 0 : current;
  const next = readerFonts[Math.max(0, Math.min(readerFonts.length - 1, base + direction))];
  if (next !== preferences.value.font) updatePreferences({ font: next });
}

function jumpToBookmark() {
  milestonesOpen.value = false;
  optionsOpen.value = false;
  const key = bookmarkKey.value;
  const mark = key ? safeParse<Bookmark>(store.get(key)) : null;
  const usable = mark?.edition === edition.value && Number.isInteger(mark.paragraph) && mark.paragraph >= 0
    && Number.isFinite(mark.fraction) && mark.fraction >= 0 && mark.fraction <= 1;
  const position = usable ? { paragraph: mark.paragraph, fraction: mark.fraction } : undefined;
  const index = usable ? props.chapters.findIndex(item => item.number === mark.chapter) : -1;
  if (index >= 0 && index !== chapterNumber.value) chapterNumber.value = index;
  void restore(position);
  scroll.value?.focus({ preventScroll: true });
}

function readMark() {
  const saved = markKey.value ? safeParse<Bookmark>(store.get(markKey.value)) : null;
  mark.value = saved && saved.edition === edition.value && Number.isInteger(saved.chapter) ? saved : null;
}

function atMark() {
  const saved = mark.value;
  if (!saved || !chapter.value) return false;
  return saved.chapter === chapter.value.number && saved.paragraph === currentPosition().paragraph;
}

function toggleMark() {
  if (!markKey.value || !chapter.value) return;
  const here = { edition: edition.value, chapter: chapter.value.number, ...currentPosition() };
  if (atMark()) {
    store.del(markKey.value);
    mark.value = null;
    return;
  }
  store.set(markKey.value, JSON.stringify(here));
  mark.value = here;
}

function goToMark() {
  panel.value = null;
  const saved = mark.value;
  if (!saved) return;
  const index = props.chapters.findIndex(item => item.number === saved.chapter);
  if (index >= 0 && index !== chapterNumber.value) chapterNumber.value = index;
  void restore({ paragraph: saved.paragraph, fraction: saved.fraction });
  scroll.value?.focus({ preventScroll: true });
}

function setImmersive(next: boolean) {
  panel.value = null;
  if (immersive.value === next) return;
  const el = scroll.value;
  const pinned = el && el.scrollTop > 0 && el.scrollHeight - el.clientHeight - el.scrollTop < 2;
  immersive.value = next;
  optionsOpen.value = false;
  if (pinned) void nextTick(() => {
    if (scroll.value === el && props.active) el.scrollTop = el.scrollHeight;
  });
  emit('immersive-change', next);
}

function isReaderControl(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('button, select, input, textarea, a, [contenteditable="true"]');
}

function onReadingPointerDown(event: PointerEvent) {
  if (isReaderControl(event.target)) return;
  if (optionsOpen.value) { optionsOpen.value = false; readingPointer = undefined; return; }
  selectingWithMouse = event.pointerType === 'mouse';
  readingPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
}

function onReadingPointerUp(event: PointerEvent) {
  const start = readingPointer;
  readingPointer = undefined;
  if (!start || start.id !== event.pointerId || isReaderControl(event.target)) return;
  if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
  if (window.getSelection()?.type === 'Range') return;
  setImmersive(!immersive.value);
}

function onEscape() {
  if (selected.value) { dismissSelection(); return; }
  if (panel.value) {
    panel.value = null;
    panelButton.value?.focus();
    return;
  }
  if (milestonesOpen.value) {
    milestonesOpen.value = false;
    milestonesButton.value?.focus();
  } else if (optionsOpen.value) {
    optionsOpen.value = false;
    optionsButton.value?.focus();
  } else if (immersive.value) {
    setImmersive(false);
  }
}

function scrollPage(direction: number) {
  const element = scroll.value;
  if (!element) return;
  const end=element.scrollHeight-element.clientHeight-element.scrollTop;
  if (direction>0 && end<=2 && chapterNumber.value<props.chapters.length-1) {
    goToChapter(chapterNumber.value+1);
    return;
  }
  if (direction<0 && element.scrollTop<=1 && chapterNumber.value>0) {
    goToChapter(chapterNumber.value-1);
    nextTick(()=>{ if (scroll.value===element) element.scrollTop=element.scrollHeight; });
    return;
  }
  const styles = getComputedStyle(element);
  const visibleHeight = element.clientHeight - (parseFloat(styles.scrollPaddingTop) || 0) - (parseFloat(styles.scrollPaddingBottom) || 0);
  element.scrollBy({ top: direction * Math.max(44, visibleHeight - 48) });
}

document.addEventListener('pointerdown', closeReaderPanelsOutside, true);

onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', closeReaderPanelsOutside, true);
  if (leafTimer) window.clearTimeout(leafTimer);
  restoreVersion++;
  flushBookmark();
  setImmersive(false);
});
</script>

<template>
  <div class="page-pane reader-page" aria-label="正文" :class="{
    'reader-immersive': immersive, 'reader-one-hand': preferences.oneHand,
    'rd-has-progress': canSeek && !immersive,
    'reader-dimmed': preferences.brightness < readerBrightness.max,
  }" :style="{ '--reader-brightness': `${preferences.brightness}%` }" @keydown.esc="onEscape">
    <!-- 桌面页首：页题 + 题注 + 书签／大事记 -->
    <header class="rd-head">
      <div class="rd-head-main">
        <button type="button" class="rd-ghost rd-return-chat" aria-label="返回主对话" @click="emit('resume')"><ChevronLeft/>{{state.chat?'对话':'故事'}}</button>
      </div>
      <div v-if="chapters.length" class="rd-head-actions">
        <button v-if="chapters.length>1" type="button" class="rd-ghost rd-switch" :aria-expanded="panel === 'index'" @click="togglePanel('index', $event)"><BookOpen aria-hidden="true"/>目录</button>
        <button type="button" class="rd-ghost rd-switch" :aria-expanded="panel === 'tools'" @click="togglePanel('tools', $event)"><Type aria-hidden="true"/>排版</button>
        <button type="button" class="rd-ghost" :class="{ on: atMark() }" :aria-pressed="atMark()" :title="atMark() ? '取消此处的书签' : '在当前位置留下书签'" @click="toggleMark">
          <Bookmark aria-hidden="true" />{{ atMark() ? '已标记' : '书签' }}
        </button>
        <button v-if="milestones.length && !state.chat" ref="milestonesButton" type="button" class="rd-ghost" :aria-expanded="milestonesOpen" :aria-controls="milestonesOpen ? milestonesId : undefined" @click="toggleMilestones">
          <ListChecks aria-hidden="true" />大事记
        </button>
      </div>
    </header>

    <div class="rd-body">
      <!-- 左：章节目录 -->
      <button v-if="panel === 'index'" class="ed-index-shade rd-switch" aria-label="收起目录" type="button" @click="panel=null"/>
      <nav v-if="chapters.length" ref="contents" :id="contentsId" class="rd-index" :class="{ expanded: panel === 'index' }" aria-label="章节目录">
        <div class="rd-index-head">
          <h3 class="rd-index-title">目录</h3>
          <i class="rd-rule" aria-hidden="true"></i>
          <span class="ed-count">{{chapters.length}} 章</span>
        </div>
        <button v-if="mark && !atMark()" type="button" class="rd-tool-link" @click="panel=null;goToMark()">
            <BookOpen aria-hidden="true" />回书签 · 第 {{ mark.chapter }} 章
        </button>
        <ol class="rd-chapters">
          <li v-for="(item, index) in chapters" :key="item.number">
            <button type="button" class="rd-chapter" :class="{ on: index === chapterNumber }" :aria-current="index === chapterNumber ? 'true' : undefined" @click="goToChapter(index)">
              <span v-if="item.title" class="rd-chapter-no">{{ String(item.number).padStart(2, '0') }}</span>
              <span class="rd-chapter-name">{{ item.title || `第 ${String(item.number).padStart(2, '0')} 章` }}</span>
            </button>
          </li>
        </ol>
      </nav>

      <!-- 中：书卷正文 -->
      <div class="rd-leaf">
        <div v-if="chapter" ref="scroll" class="reader-scroll" tabindex="0" aria-label="本章正文" @scroll.passive="queueBookmark(); placeSelection(); syncProgress()"
          @pointerdown="onReadingPointerDown" @pointerup="onReadingPointerUp" @pointercancel="readingPointer = undefined"
          @keydown.enter.self.prevent="setImmersive(!immersive)"
          @keydown.left.self.prevent="goToChapter(chapterNumber - 1)" @keydown.right.self.prevent="goToChapter(chapterNumber + 1)">
          <article class="reader-text" :class="{ 'leaf-turning': leafTurn }" :style="{ fontSize: `${preferences.font}px`, lineHeight: preferences.spacing }">
            <header v-if="chapter.title || !state.chat" class="rd-leaf-head" :class="{'story-leaf-head':!state.chat}">
              <h2 class="reader-heading">
                <ChapterMark v-if="!state.chat" :folio="'第 ' + chapter.number + ' 章'" :title="chapter.title"/>
                <template v-else>{{chapter.title}}</template>
              </h2>
            </header>
            <div ref="chapterText">
              <template v-for="(paragraph,index) in readerLines" :key="index">
                <p :class="['rich-'+paragraph.kind,{'read-question':paragraph.source?.kind==='question','is-speech':paragraph.speech}]" :data-marker="paragraph.marker" :role="paragraph.kind==='heading'?'heading':undefined" :aria-level="paragraph.kind==='heading'?3:undefined">
                  <span :data-reading-text="paragraph.source?.index"><template v-for="(part,k) in paragraph.parts" :key="k"><strong v-if="part.bold" :class="{'spoken-words':part.spoken}">{{ part.text }}</strong><span v-else-if="part.spoken" class="spoken-words">{{part.text}}</span><template v-else>{{ part.text }}</template></template></span>
                  <button v-if="ttsReady" type="button" class="tts-button" @click.stop="listening.listenFromReader(index, $event)">{{ speakingId === ttsId + ':' + chapter.number + ':' + index ? '停止' : '朗读' }}</button>
                  <button v-if="listeningEnabled && showListeningEntry && index === listeningState.paragraph - 1" class="tts-button rd-listen-entry" type="button" @click.stop="listening.open($event)">沉浸听书</button>
                </p>
              </template>
            </div>
            <aside v-if="inserts.length" class="ed-appendix" aria-label="本章夹页">
              <h3>夹页</h3>
              <div v-for="group in inserts" :key="group.copies[0].index + ':' + group.copies[0].block.id">
                <ArchiveObject :group="group" :scenes="sceneOrder" leaf @quote="(i,line) => emit('quote',i,line)"/>
              </div>
            </aside>
          </article>
          <button v-if="!preferences.oneHand && chapterNumber < chapters.length - 1" type="button" class="reader-control reader-next" :inert="immersive" @click="goToChapter(chapterNumber + 1)">
            下一章 <ChevronRight aria-hidden="true" />
          </button>
          <button v-if="chapterNumber === chapters.length - 1 && !immersive" type="button" class="ed-back-to-story" @click="emit('resume')">
            {{state.chat?'返回对话':'回到故事'}}<ChevronRight aria-hidden="true"/>
          </button>
        </div>
        <div v-else class="reader-empty">
          <p class="empty-title">暂无正文</p>
        </div>
        <div v-if="selected && !panel && !optionsOpen && !milestonesOpen" class="rd-selection"
          :class="{ above:selectionAnchor.above, 'by-mouse':selectionAnchor.mouse }" :style="{ '--pick-x':selectionAnchor.x+'px', '--pick-y':selectionAnchor.y+'px' }"
          role="group" aria-label="所选原文" @pointerdown.prevent @mousedown.prevent>
          <button type="button" @click="useSelection('locate')">查看对话</button>
          <button v-if="state.chat || !state.ended" type="button" class="rd-quote" @click="useSelection('quote')">{{ selected.text.length > QUOTE_LIMIT ? '引用开头' : '引用' }}</button>
          <button type="button" aria-label="取消选取" @click="dismissSelection"><X aria-hidden="true"/></button>
        </div>
      </div>

      <!-- 右：阅读工具 -->
      <aside v-if="chapter" class="rd-tools" :class="{ expanded: panel === 'tools' }" aria-label="阅读工具">
        <div class="rd-index-head">
          <h3 class="rd-index-title"><BookOpen aria-hidden="true" class="rd-tools-icon" />阅读工具</h3>
          <i class="rd-rule" aria-hidden="true"></i>
        </div>

        <div class="rd-tool-group">
          <p class="rd-tool-label">字号<span class="rd-tool-value">{{ preferences.font }}</span></p>
          <div class="rd-font-row" role="group" aria-label="字号">
            <button type="button" class="rd-step" aria-label="减小字号" :title="preferences.font <= readerFonts[0] ? '已是最小字号' : '减小字号'" :disabled="preferences.font <= readerFonts[0]" @click="stepFont(-1)"><Minus aria-hidden="true" /></button>
            <span class="rd-font-sample" aria-hidden="true">文</span>
            <button type="button" class="rd-step" aria-label="增大字号" :title="preferences.font >= readerFonts[readerFonts.length - 1] ? '已是最大字号' : '增大字号'" :disabled="preferences.font >= readerFonts[readerFonts.length - 1]" @click="stepFont(1)"><Plus aria-hidden="true" /></button>
          </div>
        </div>

        <div class="rd-tool-group">
          <p class="rd-tool-label">行距</p>
          <div class="rd-spacings" role="group" aria-label="行距">
            <button v-for="(height, index) in readerSpacings" :key="height" type="button" class="rd-spacing" :class="{ on: preferences.spacing === height }" :aria-pressed="preferences.spacing === height" @click="updatePreferences({ spacing: height })">
              <span class="rd-spacing-sample" :style="{ lineHeight: height }"><i></i><i></i></span>
              <span class="rd-spacing-name">{{ ['紧凑', '标准', '宽松'][index] }}</span>
            </button>
          </div>
        </div>

        <div class="rd-tool-group">
          <p class="rd-tool-label">亮度<span class="rd-tool-value">{{ preferences.brightness }}%</span></p>
          <input class="rd-range" type="range" :min="readerBrightness.min" :max="readerBrightness.max" :value="preferences.brightness"
            :aria-valuetext="`${preferences.brightness}%`" aria-label="亮度" @input="updatePreferences({ brightness: ($event.target as HTMLInputElement).valueAsNumber })" />
        </div>

      </aside>
    </div>

    <!-- 移动端：顶部工具条与阅读设置 -->
    <div class="reader-chrome" :class="{ 'reader-chrome-hidden': immersive }" :aria-hidden="immersive" :inert="immersive">
      <header class="reader-toolbar">
        <button type="button" class="reader-control rd-return-chat" aria-label="返回主对话" @click="emit('resume')"><ChevronLeft/>{{state.chat?'对话':'故事'}}</button>
        <span class="ed-toolbar-space"></span>
        <template v-if="chapter && chapters.length>1">
        <button type="button" class="reader-control" aria-label="上一章" title="上一章" :disabled="chapterNumber === 0" @click="goToChapter(chapterNumber - 1)">
          <ChevronLeft aria-hidden="true" />
        </button>
        <button type="button" class="reader-select rd-switch" aria-label="章节目录" :aria-controls="contentsId"
          :aria-expanded="panel === 'index'" @click="togglePanel('index', $event)">
          第 {{ chapter.number }} 章<ChevronDown aria-hidden="true"/>
        </button>
        <button type="button" class="reader-control" aria-label="下一章" title="下一章" :disabled="chapterNumber === chapters.length - 1" @click="goToChapter(chapterNumber + 1)">
          <ChevronRight aria-hidden="true" />
        </button>
        </template>
        <span class="ed-toolbar-space"></span>
        <button v-if="chapter" type="button" class="reader-control" :class="{ 'reader-marked': atMark() }" :aria-pressed="atMark()" aria-label="书签" title="书签" @click="toggleMark">
          <Bookmark aria-hidden="true" />
        </button>
        <button v-if="milestones.length && !state.chat" type="button" class="reader-control" aria-label="大事记" title="大事记" :aria-expanded="milestonesOpen" :aria-controls="milestonesOpen ? milestonesId : undefined" @click="toggleMilestones">
          <ListChecks aria-hidden="true" />
        </button>
        <button v-if="chapter" ref="optionsButton" type="button" class="reader-control reader-type" aria-label="阅读设置" title="阅读设置" :aria-expanded="optionsOpen" @click="milestonesOpen = false; optionsOpen = !optionsOpen">
          <Type aria-hidden="true" />
        </button>
      </header>
      <div v-if="optionsOpen" class="reader-options" role="group" aria-label="阅读设置">
        <div class="rd-adjust" role="group" aria-label="字号">
          <span>字号</span>
          <button type="button" aria-label="减小字号" :disabled="preferences.font <= readerFonts[0]" @click="stepFont(-1)"><Minus/></button>
          <output aria-live="polite">{{ preferences.font }}</output>
          <button type="button" aria-label="增大字号" :disabled="preferences.font >= readerFonts[readerFonts.length-1]" @click="stepFont(1)"><Plus/></button>
        </div>
        <div class="rd-adjust" role="group" aria-label="行距">
          <span>行距</span>
          <button v-for="(height,i) in readerSpacings" type="button" :key="height" :aria-pressed="preferences.spacing===height"
            @click="updatePreferences({spacing:height})">{{ ['紧凑','标准','宽松'][i] }}</button>
        </div>
        <label class="rd-adjust rd-light">
          <span>亮度</span>
          <input type="range" aria-label="亮度" :min="readerBrightness.min" :max="readerBrightness.max" :value="preferences.brightness"
            :aria-valuetext="String(preferences.brightness)+'%'" @input="updatePreferences({ brightness: ($event.target as HTMLInputElement).valueAsNumber })" />
          <output>{{ preferences.brightness }}%</output>
        </label>
        <button class="rd-adjust rd-hand" type="button" role="switch" aria-label="单手模式" :aria-checked="preferences.oneHand" @click="updatePreferences({oneHand:!preferences.oneHand})">
          <span>单手模式</span><small>工具移至下方</small><i/>
        </button>
      </div>
    </div>

    <!-- 大事记浮层（桌面／移动共用，不受沉浸态影响） -->
    <div v-if="milestonesOpen" class="rd-pop">
      <section :id="milestonesId" class="reader-options reader-milestones" aria-label="大事记">
        <h2>已记下的关键事</h2>
        <ol v-if="milestones.length">
          <li v-for="event in milestones" :key="event.id">
            <small>{{ event.label }}<template v-if="event.corrected"> · 勘误</template></small>
            <p><template v-for="(part, index) in event.summary" :key="index"><Tooltip v-if="part.entry" :content="publicEntryTip(part.entry,state)">{{ part.t }}</Tooltip><template v-else>{{ part.t }}</template></template></p>
            <button v-if="event.chapters" type="button" class="reader-milestone-jump" @click="goToMilestoneChapter(event.chapters.first)">
              {{ chapterRangeLabel(event.chapters) }} <ChevronRight aria-hidden="true" />
            </button>
          </li>
        </ol>
        <p v-else>暂无已记下的关键事</p>
      </section>
    </div>

    <div v-if="chapter && !immersive" v-show="preferences.oneHand || canSeek" class="reader-paging" role="group" :aria-label="preferences.oneHand ? '单手翻页' : '本章位置'">
      <button v-if="preferences.oneHand" type="button" class="reader-control" aria-label="向上翻页" @click="scrollPage(-1)"><ChevronUp aria-hidden="true"/>上一页</button>
      <label v-show="canSeek" class="rd-progress">
        <span v-if="!preferences.oneHand">本章</span>
        <input ref="seek" type="range" min="0" max="1000" step="1" aria-label="本章阅读进度" @input="seekChapter" />
        <span ref="seekLabel" aria-hidden="true"></span>
      </label>
      <button v-if="preferences.oneHand" type="button" class="reader-control" aria-label="向下翻页" @click="scrollPage(1)">下一页<ChevronDown aria-hidden="true"/></button>
    </div>
    <Teleport v-if="listeningEnabled && ttsReady" to="body">
      <dialog ref="listeningDialog" class="rd-listen-dialog" aria-label="沉浸式听书" @cancel.prevent="listening.close()" @close="listening.afterClose()">
        <component v-if="sceneOpen && ListeningMount" :is="ListeningMount" :state="listeningState"
          @toggle="listening.toggle" @previous="listening.step(-1)" @next="listening.step(1)" @close="listening.close()"
          @rate="listening.setRate" @voice="listening.setVoice" />
      </dialog>
    </Teleport>
  </div>
</template>

<style scoped>
.edition .reader-page .reader-text p.read-question {
  margin:1.65em 0 .62em;border-inline-start:2px solid var(--chat-focus);padding:2px 0 2px .94em;
  color:color-mix(in srgb,var(--reader-ink) 74%,var(--reader-paper));font:500 .86em/1.7 var(--sans);
  white-space:pre-wrap;text-align:start;letter-spacing:normal
}
.edition .reader-page .reader-text p.read-question:first-child {margin-top:0}
.edition .reader-page .reader-text p.read-question+p {margin-top:.55em}
.rd-listen-dialog{position:fixed;inset:0;width:100vw;height:100vh;width:100dvw;height:100dvh;max-width:none;max-height:none;margin:0;border:0;padding:0;overflow:hidden;box-sizing:border-box;background:#151f23;color:#eef1e9;overscroll-behavior:contain}
.rd-listen-dialog::backdrop{background:#151f23}
.rd-listen-entry{margin-left:.35em}

@layer components {

.reader-page {
  --reader-paper-color: #ffffff;
  --reader-surface-color: #fff;
  --reader-ink-color: #19191b;
  --reader-muted-color: #676970;
  --reader-line-color: #e8e1d3;
  --reader-accent-color: #19191b;
  --reader-paper: color-mix(in srgb, var(--reader-paper-color) var(--reader-brightness), black);
  --reader-surface: color-mix(in srgb, var(--reader-surface-color) var(--reader-brightness), black);
  --reader-ink: color-mix(in srgb, var(--reader-ink-color) var(--reader-brightness), black);
  --reader-muted: color-mix(in srgb, var(--reader-muted-color) var(--reader-brightness), black);
  --reader-line: color-mix(in srgb, var(--reader-line-color) var(--reader-brightness), black);
  --reader-accent: color-mix(in srgb, var(--reader-accent-color) var(--reader-brightness), black);
  --reader-control-size: 44px;
  --reader-edge-top: calc(14px + var(--safe-top));
  --reader-top-clearance: calc(var(--reader-edge-top) + var(--reader-control-size) + 6px);
  --reader-paging-height: 0px;
  --reader-bottom-clearance: calc(var(--nav-clearance) + var(--reader-paging-height));
  position: relative; isolation: isolate; gap: 0; overflow: hidden; padding: 0;
  /* 纸面由主题层铺在 ::before 上（见 paper-ink.css），此处留空以免盖住山水 */
  background: transparent; color: var(--reader-ink); color-scheme: light;
  accent-color: var(--reader-accent);
}
.reader-one-hand {
  --reader-top-clearance: var(--reader-edge-top);
  --reader-paging-height: calc(var(--reader-control-size) + 6px);
  --reader-bottom-clearance: calc(var(--nav-clearance) + var(--reader-paging-height) + var(--reader-control-size) + 6px);
}
.reader-chrome {
  position: absolute; z-index: 2; inset: 0 0 auto; padding: var(--reader-edge-top) 0 6px;
  display: flex; flex-direction: column; background: var(--reader-paper);
  opacity: 1; transform: translateY(0); visibility: visible; pointer-events: auto;
  transition: opacity .24s ease, transform .3s var(--wease), visibility 0s linear 0s;
}
.reader-chrome-hidden { opacity: 0; transform: translateY(-12px); visibility: hidden; pointer-events: none; transition-delay: 0s, 0s, .3s; }
.reader-one-hand .reader-chrome {
  inset-block: auto calc(var(--nav-clearance) + var(--reader-paging-height));
  padding: 6px 0 0; flex-direction: column-reverse;
}
.reader-one-hand .reader-chrome-hidden { transform: translateY(12px); }
.reader-toolbar, .reader-options {
  width: min(100% - 32px, 42rem); margin-inline: auto; display: flex; align-items: center; gap: 8px;
  color: var(--reader-muted); font: 13px ui-sans-serif, system-ui, sans-serif;
}
.reader-control, .reader-select {
  position: relative; min-height: var(--reader-control-size); border: 1px solid var(--reader-line);
  border-radius: var(--folio-control-radius, 8px); background: var(--reader-surface);
  color: var(--reader-ink); font: inherit; cursor: pointer;
  transition: border-color .18s ease, color .18s ease, background-color .18s ease, transform var(--dur-press) var(--ease-out);
}
@media (hover: hover) and (pointer: fine) {
  .reader-control:not(:disabled):hover, .reader-select:not(:disabled):hover {
    border-color: color-mix(in srgb, var(--reader-accent) 45%, transparent);
    color: var(--reader-accent);
  }
}
@media (prefers-reduced-motion: reduce) {
  .reader-control, .reader-select { transition: none; }
  .reader-control:active:not(:disabled), .rd-ghost:active, .rd-chapter:active, .rd-step:active:not(:disabled), .rd-spacing:active, .rd-tool-link:active, .reader-milestone-jump:active { transform: none; }
}
.reader-control { display: inline-flex; align-items: center; justify-content: center; gap: 5px; min-width: var(--reader-control-size); }
.reader-control:disabled { color: var(--reader-muted); opacity: .55; cursor: default; }
.reader-control svg { width: 19px; height: 19px; stroke-width: 1.7; }
/* 按压：统一缩到 0.97 */
.reader-control:active:not(:disabled), .rd-ghost:active, .rd-step:active:not(:disabled), .rd-spacing:active, .rd-tool-link:active, .reader-milestone-jump:active { transform: translateY(1px); }
.rd-chapter:active { background: var(--chat-pressed, var(--reader-line)); }
.rd-chapter { transition: background 150ms var(--zz-ease), transform 180ms cubic-bezier(.22,1,.36,1); }
@media (hover: hover) { .rd-chapter:hover { transform: translateX(2px); } }
.reader-type { margin-inline-start: auto; }
.reader-select { flex: 1 1 auto; min-width: 0; padding-inline: 10px; text-overflow: ellipsis; }
.reader-one-hand .reader-toolbar > .reader-select { flex: 1 1 0; }
.reader-one-hand .reader-type { margin-inline-start: 0; }
.reader-options {
  display: grid; gap: 8px; margin-block: 8px; padding: 10px 12px; border: 1px solid var(--reader-line);
  border-radius: 8px; background: var(--reader-surface); max-height: 42dvh; overflow-y: auto;
  overscroll-behavior: contain;
}
.reader-option-row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.reader-milestones { overflow-wrap: anywhere; }
.reader-milestones h2, .reader-milestones p, .reader-milestones ol { margin: 0; }
.reader-milestones h2, .reader-milestones li p { color: var(--reader-ink); font-size: 14px; }
.reader-milestones ol { list-style: none; padding: 0; }
.reader-milestones li { border-top: 1px solid var(--reader-line); padding-block: 8px; }
.reader-milestone-jump {
  display: inline-flex; align-items: center; gap: 2px; min-height: 36px; padding: 0;
  background: none; border: 0; cursor: pointer; color: var(--reader-accent); font: inherit; text-decoration: underline;
  transition: transform var(--dur-press) var(--ease-out);
}
.reader-milestone-jump svg { width: 14px; height: 14px; }
.reader-option-row label, .reader-hand-toggle { display: inline-flex; align-items: center; gap: 4px; }
.reader-hand-toggle { min-height: 44px; margin-inline-start: auto; }
.reader-option-row [aria-pressed="true"] { border-color: var(--reader-accent); font-weight: 600; }
.reader-brightness { min-height: 44px; flex-wrap: nowrap; }
.reader-brightness input { flex: 1; min-width: 0; }
.reader-brightness span { min-width: 4ch; text-align: end; font-variant-numeric: tabular-nums; }
.reader-paging {
  position:absolute;inset:auto 0 var(--nav-clearance);height:var(--reader-paging-height);
  background:var(--reader-paper);display:flex;justify-content:center;align-items:center;z-index:2;
}
.reader-paging .reader-control {flex:1;min-width:0;max-width:210px;gap:8px;background:none;color:var(--reader-ink);border:0;font:14px var(--sans)}
.reader-paging .reader-control svg {width:18px;height:18px}
.reader-scroll {
  flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; overflow-anchor: none;
  touch-action: pan-y;
  scrollbar-color: var(--reader-line) transparent;
  padding: var(--reader-top-clearance) 0 calc(20px + var(--reader-bottom-clearance));
  scroll-padding: var(--reader-top-clearance) 0 var(--reader-bottom-clearance);
}
.reader-scroll:focus-visible { outline: 2px solid var(--reader-accent); outline-offset: -2px; }
.reader-text {
  width: min(100%, 42rem); margin-inline: auto; padding: 1.6em clamp(20px, 5vw, 48px); border-radius: var(--folio-radius, 8px);
  /* 书卷只落字：底色由正文页背景层承担，此处不再铺纸 */
  background: transparent; color: var(--reader-ink); font-family: var(--serif-reading,'Noto Serif SC','Songti SC','Noto Serif CJK SC',SimSun,serif); overflow-wrap: break-word; line-break: strict; text-autospace: normal;
}
@keyframes leaf-turn-in {
  from { opacity: 0; transform: translateY(8px) scale(.95); }
  to { opacity: 1; transform: none; }
}
.reader-text.leaf-turning { animation: leaf-turn-in 220ms var(--ease-out) both; }
@media (prefers-reduced-motion: reduce) {
  .reader-text.leaf-turning { animation: none; }
}
.reader-heading { margin: 0 0 1em; font-size: 1.15em; text-align: center; }
.reader-text p { margin: 0; text-indent: 0; }
.reader-text p + p { margin-top: .65em; }
.reader-next { display: flex; width: calc(100% - 40px); max-width: 42rem; margin: 16px auto 0; padding-inline: 14px; font: 14px ui-sans-serif, system-ui, sans-serif; }
.reader-immersive .reader-scroll { scrollbar-color: transparent transparent; }
.reader-immersive .reader-text { background: transparent; }
.reader-immersive .reader-next { visibility: hidden; }
.reader-empty { margin: auto; color: var(--reader-muted); padding-bottom: var(--nav-clearance); }

/* ── 桌面卷册：目录 / 正文 / 工具 三栏 ───────────────────────── */
.rd-head, .rd-index, .rd-tools { display: none; }
.rd-body { flex: 1; min-height: 0; display: flex; }
.rd-leaf { flex: 1; min-height: 0; display: flex; flex-direction: column; }
.rd-index-head { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; }
.rd-index-title {
  margin: 0; display: inline-flex; align-items: center; gap: 6px;
  font: 500 13px/1 var(--serif, 'Songti SC', SimSun, serif);
  letter-spacing: .08em; color: var(--reader-ink);
}
.rd-tools-icon { width: 15px; height: 15px; stroke-width: 1.5; color: var(--reader-muted); }
.rd-rule { flex: 1; height: 1px; background: color-mix(in srgb, var(--reader-accent) 34%, transparent); }
.rd-head {
  padding: calc(18px + var(--safe-top)) 32px 14px; justify-content: space-between; align-items: flex-end; gap: 16px;
  border-bottom: 1px solid color-mix(in srgb, var(--reader-line) 40%, transparent);
}
.rd-head-main { min-width: 0; }
.edition .reader-page .reader-toolbar .rd-return-chat {
  display:inline-flex;align-items:center;justify-content:start;flex:none;gap:3px;width:auto;
  padding:0 8px 0 4px;font:500 14px/1 var(--sans);white-space:nowrap;border-radius:16px
}
@media(max-width:435px) {
  .edition .reader-toolbar :is([aria-label="上一章"],[aria-label="下一章"]){display:none}
}
.rd-head-main .rd-return-chat {padding:0 6px 0 0;gap:2px;white-space:nowrap;color:var(--reader-ink);font-size:14px}
.rd-sub { margin: 6px 0 0; font: 12px/1.5 var(--sans, ui-sans-serif); letter-spacing: .08em; color: var(--reader-muted); }
.rd-head-actions { display: flex; gap: 4px; flex: none; }
.rd-ghost {
  display: inline-flex; align-items: center; gap: 6px; min-height: 38px; padding: 0 10px;
  border: 1px solid transparent; border-radius: 6px; background: none; cursor: pointer;
  font: 12px/1 var(--sans, ui-sans-serif); letter-spacing: .08em; color: var(--reader-muted);
  transition: color .16s ease, border-color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out);
}
.rd-ghost svg { width: 15px; height: 15px; stroke-width: 1.6; }
.rd-ghost:hover { color: var(--reader-ink); border-color: color-mix(in srgb, var(--reader-line) 80%, transparent); background: color-mix(in srgb, var(--reader-ink) 3%, transparent); }
.rd-head .rd-ghost { border-color: color-mix(in srgb, var(--reader-line) 60%, transparent); }
.rd-ghost.on { color: var(--reader-accent); border-color: color-mix(in srgb, var(--reader-accent) 45%, transparent); background: color-mix(in srgb, var(--reader-accent) 6%, transparent); }
.rd-index, .rd-tools {
  min-width: 0; min-height: 0; flex-direction: column;
  overflow-x: hidden; overflow-y: auto; overscroll-behavior: contain;
  padding-block: 22px 18px; padding-inline-end: 4px;
  scrollbar-width: thin; scrollbar-color: color-mix(in srgb, var(--reader-muted) 34%, transparent) transparent;
}
.rd-index::-webkit-scrollbar, .rd-tools::-webkit-scrollbar { width: 6px; height: 0; }
.rd-index::-webkit-scrollbar-thumb, .rd-tools::-webkit-scrollbar-thumb {
  border-radius: 3px; background: color-mix(in srgb, var(--reader-muted) 26%, transparent);
}
.rd-index::-webkit-scrollbar-thumb:hover, .rd-tools::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--reader-muted) 42%, transparent);
}
.rd-index::-webkit-scrollbar-track, .rd-tools::-webkit-scrollbar-track { background: transparent; }
.rd-chapters { list-style: none; margin: 0; padding: 0; display: grid; gap: 2px; }
.rd-chapter {
  position: relative; width: 100%; display: flex; align-items: baseline; gap: 10px;
  padding: 10px 12px 10px 14px; border: 0; border-radius: 4px; background: none; cursor: pointer;
  text-align: start; color: color-mix(in srgb, var(--reader-muted) 92%, transparent);
  font: 14px/1.5 var(--sans, ui-sans-serif); letter-spacing: .04em;
  transition: color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out);
}
.rd-chapter::before {
  content: ''; position: absolute; inset-block: 8px; inset-inline-start: 0; width: 2px; border-radius: 1px;
  background: transparent; transition: background-color .16s ease;
}
.rd-chapter-no { font: 500 11px/1 var(--num, ui-monospace); letter-spacing: .06em; color: color-mix(in srgb, var(--reader-muted) 70%, transparent); font-variant-numeric: tabular-nums; }
.rd-chapter-name { font-family: var(--serif, 'Songti SC', SimSun, serif); font-size: var(--t-body); }
.rd-chapter:hover { color: var(--reader-ink); background: color-mix(in srgb, var(--reader-ink) 3%, transparent); }
.rd-chapter.on { color: var(--reader-accent); background: color-mix(in srgb, var(--reader-accent) 7%, transparent); }
.rd-chapter.on::before { background: var(--reader-accent); }
.rd-chapter.on .rd-chapter-no { color: var(--reader-accent); }
.rd-index-note { margin: 16px 0 0; padding-inline: 14px; font: 11px/1.6 var(--sans, ui-sans-serif); letter-spacing: .06em; color: color-mix(in srgb, var(--reader-muted) 78%, transparent); }

.rd-tool-group { min-width: 0; padding-block: 14px; border-bottom: 1px solid color-mix(in srgb, var(--reader-line) 36%, transparent); }
.rd-tool-label { margin: 0 0 10px; display: flex; align-items: baseline; justify-content: space-between; gap: 8px; font: 12px/1 var(--sans, ui-sans-serif); letter-spacing: .08em; color: var(--reader-muted); }
.rd-tool-value { font: 500 12px/1 var(--num, ui-monospace); letter-spacing: 0; color: var(--reader-ink); font-variant-numeric: tabular-nums; }
.rd-font-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.rd-step {
  width: 34px; height: 34px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid color-mix(in srgb, var(--reader-line) 85%, transparent); border-radius: 6px;
  background: color-mix(in srgb, var(--reader-surface) 70%, transparent); color: var(--reader-ink); cursor: pointer;
  transition: border-color .16s ease, color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out);
}
.rd-step svg { width: 15px; height: 15px; stroke-width: 1.7; }
.rd-step:hover:not(:disabled) { border-color: var(--reader-accent); color: var(--reader-accent); }
.rd-step:disabled { opacity: .35; cursor: default; }
.rd-font-sample {
  flex: 1; min-height: 34px; display: inline-flex; align-items: center; justify-content: center;
  border: 1px solid color-mix(in srgb, var(--reader-line) 45%, transparent); border-radius: 6px;
  background: color-mix(in srgb, var(--reader-surface) 45%, transparent);
  font: 16px/1 var(--serif, 'Songti SC', SimSun, serif); color: var(--reader-muted); letter-spacing: .08em;
}
.rd-spacings { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.rd-spacing {
  display: grid; gap: 6px; justify-items: center; padding: 8px 4px 6px; border-radius: 6px; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--reader-line) 65%, transparent); background: none;
  transition: border-color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out);
}
.rd-spacing-sample { display: grid; gap: 2px; width: 18px; }
.rd-spacing-sample i { display: block; height: 1.5px; background: color-mix(in srgb, var(--reader-muted) 60%, transparent); }
.rd-spacing-name { font: 11px/1 var(--sans, ui-sans-serif); letter-spacing: .06em; color: var(--reader-muted); }
.rd-spacing:hover { border-color: color-mix(in srgb, var(--reader-accent) 50%, transparent); }
.rd-spacing.on { border-color: var(--reader-accent); background: color-mix(in srgb, var(--reader-accent) 6%, transparent); }
.rd-spacing.on .rd-spacing-sample i { background: var(--reader-accent); }
.rd-spacing.on .rd-spacing-name { color: var(--reader-accent); }
.rd-range { width: 100%; height: 22px; appearance: none; background: none; cursor: pointer; }
.rd-range::-webkit-slider-runnable-track { height: 2px; border-radius: 1px; background: color-mix(in srgb, var(--reader-line) 90%, transparent); }
.rd-range::-webkit-slider-thumb {
  appearance: none; width: 13px; height: 13px; margin-top: -5.5px; border-radius: 50%;
  background: var(--reader-accent); border: 2px solid var(--reader-paper);
}
.rd-range::-moz-range-track { height: 2px; background: color-mix(in srgb, var(--reader-line) 90%, transparent); }
.rd-range::-moz-range-thumb { width: 11px; height: 11px; border-radius: 50%; background: var(--reader-accent); border: 2px solid var(--reader-paper); }
.rd-tool-links { display: grid; gap: 2px; padding-block: 14px; }
.rd-tool-link {
  display: flex; align-items: center; gap: 8px; min-height: 36px; padding: 0 6px;
  border: 0; border-radius: 4px; background: none; cursor: pointer;
  font: 12px/1 var(--sans, ui-sans-serif); letter-spacing: .08em; color: var(--reader-muted);
  transition: color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out);
}
.rd-tool-link svg { width: 15px; height: 15px; stroke-width: 1.6; }
.rd-tool-link:hover { color: var(--reader-accent); background: color-mix(in srgb, var(--reader-ink) 3%, transparent); }
.rd-tool-link.on { color: var(--reader-accent); }
.reader-marked { color: var(--reader-accent); border-color: color-mix(in srgb, var(--reader-accent) 45%, transparent); }
.rd-tools-hint { margin: 0; padding-inline: 6px; font: 11px/1.7 var(--sans, ui-sans-serif); letter-spacing: .05em; color: color-mix(in srgb, var(--reader-muted) 72%, transparent); }
.rd-pop { position: absolute; z-index: 6; top: calc(var(--reader-edge-top) + var(--reader-control-size) + 10px); inset-inline: 16px; }
.rd-pop::before { content: ""; position: absolute; inset: -1px; border: 1px solid color-mix(in srgb, var(--reader-line) 70%, transparent); border-radius: 6px; pointer-events: none; }
.rd-pop .reader-options {
  width: 100%; margin: 0; max-height: 60dvh;
  box-shadow: var(--sh-4);
}
.rd-leaf-head { margin-bottom: 1.1em; }

@media (min-width: 1280px) {
  .reader-page { --reader-edge-top: 0px; --reader-top-clearance: 0px; }
  .rd-head { display:flex; align-items:center; width:min(100%,46rem); margin-inline:auto; padding:12px 0; }
  .rd-head .rd-ghost { min-height:44px; border:0; font-size:14px; }
  .rd-switch[aria-expanded=true] { color:var(--reader-accent); }
  .rd-body {
    position:relative; display:flex; padding-bottom:calc(var(--reader-paging-height) + 10px);
  }
  .rd-index.expanded, .rd-tools.expanded {
    position:absolute; z-index:5; inset-block-start:6px; inset-inline-end:max(12px, calc(50% - 43rem));
    display:flex; width:clamp(212px, calc(50% - 25rem), 300px); max-height:calc(100% - 32px); padding:18px;
    background:var(--reader-paper); border:1px solid var(--line); border-radius:8px; box-shadow:var(--sh-2);
  }
  .rd-body .rd-step { width:44px; }
  .rd-body .rd-range { height:44px; }
  .rd-body :is(.rd-step,.rd-spacing,.rd-chapter,.rd-tool-link) { min-height:44px; }
  .reader-chrome { display: none; }
  .reader-text {
    width: min(100%, 46rem); padding: 2.2em 0 2.4em;
    background: transparent;
    border:0;
  }
  .reader-heading { text-align: start; font-size: 1.6em; line-height: 1.35; letter-spacing: .06em; margin: 0; }
  .reader-text p { text-align: justify; }
  .reader-text p + p { margin-top: .62em; }
  .reader-text > div > p:first-child { text-indent: 0; }
  .reader-text > div > p:first-child::first-letter {
    float: left; font-size: 2.5em; line-height: .88; padding: .04em .1em 0 0;
    color: var(--reader-accent); font-weight: 500;
  }
  .reader-scroll { padding: 18px 0 28px; }
  .reader-next { margin-top: 20px; width: 100%; }
  .reader-immersive .rd-head, .reader-immersive .rd-index, .reader-immersive .rd-tools { display: none; }
  .reader-immersive .reader-text { border-color: transparent; background: transparent; }
  .rd-pop { inset-inline: auto 32px; width: min(288px, 26vw); top: calc(76px + var(--safe-top)); }
}

}
</style>
