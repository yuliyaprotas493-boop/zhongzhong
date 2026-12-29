<script setup lang="ts">
// 图鉴主体 · 收纳版：分组手风琴默认收起；「人物」双栏目（名录 / 按等级陈列）；
// 陈列页境界架照外面的路子收放，AI 立了哪几档就自动出几架；点卡放大左右换人；点条目推入详情页
import { vHorizontalPan } from '../shell/horizontalPan'
import AdaptiveList from './AdaptiveList.vue';
import { computed, ref, watch, type Component } from 'vue';
import {
  Activity, BookOpen, ClipboardList, Coins, Flag, Gem, Layers, MapPin, MountainSnow,
  ChevronLeft, ChevronRight, FileText, Orbit, Package, PawPrint, Pill, ScrollText, Search, Sword, User, X,
} from './icons';
import type { GameState, WidgetBlock } from '../types';
import { isFormLabel } from '../core/storyDetails';
import { completedWidgets } from '../protocol/widgetFence';
import { narrativeLines } from '../core/loopRecall';
import { readCharacter } from '../core/character';
import { passageMatcher } from '../core/storyIndex'
import {
  heroEntry, onlyHeroName, identityLine, profileFacts, personalPassages, matchesPublicEntry,
  visibleGrade, displayCategory, displayKind, personRole, slotRankLabel,
} from '../core/entryPresentation'
import { resolveCategoryForKind } from '../core/worldSchema'
import { storyCast, encounterText, encounters } from '../core/nameLinks'
import type { SceneSource } from '../core/sceneSearch'
import { documentGroups, objectRecords } from '../core/objectRecords'
import EncounterTrail from './edition/EncounterTrail.vue'
import SceneShelf, { type Mention } from './edition/SceneShelf.vue';
import type { SidebarCategory } from '../genui/art-policy/sidebar';
import { EV_KIND_LABELS, expandEntityTerm } from '../core/eventLog';
import {
  TUJIAN_CATEGORIES, findGrade, knownCharacterCoreRows, type TujianRelation,
  type TujianRegistry, type TujianEntry, type TujianGrade,
} from '../core/tujian';

import { chapterRangeLabel, readChapters } from '../core/chapters';

const props = defineProps<{ state: GameState; focusCategory?: { category: SidebarCategory|'全部'; name?:string; revision: number } }>();
const chapterTurns = computed(() => readChapters(props.state).turns);
const personRankTitle = computed(() => slotRankLabel('人物', props.state));

const query = ref('');
const showGrade = (entry?: TujianEntry | null) => !!entry && visibleGrade(entry, props.state);
const q = computed(() => query.value.trim());
const finder = ref<HTMLInputElement>();
function clearSearch() {
  query.value = ''
  finder.value?.focus({preventScroll:true})
}
const protagonist = computed(() => readCharacter(props.state))
const isHero = (item:TujianEntry) => heroEntry(item,props.state)
const isNameOnly = (item:TujianEntry) => onlyHeroName(item,props.state)
function cardDescription(item:TujianEntry) {
  if (isNameOnly(item)) return identityLine(props.state)
  if (resolveCategoryForKind(reg.value, item.kind) === '人物') {
    const current=props.state.dash?.people.find(p=>p.name===item.name)
    if (current && automaticBio(item,current.role)) return current.note || current.role
  }
  return briefOf(item)
}

defineEmits<{locate:[source:SceneSource];quote:[index:number,line:string]}>();
const reg = computed<TujianRegistry>(() => props.state.tujian || { ladders: {}, entries: {} });

const kindIcons = new Map<string, Component>([
  ['宗门', MountainSnow], ['人物', User], ['物品', Package], ['货币', Coins], ['其他', FileText],
  ['丹药', Pill], ['法宝', Gem], ['剑', Sword], ['阵法', Orbit], ['功法', BookOpen],
  ['符箓', ScrollText], ['灵兽', PawPrint], ['材料', Layers], ['地点', MapPin], ['势力', Flag],
  ['状态', Activity], ['任务', ClipboardList],
]);

function iconOf(kind: string): Component {
  return kindIcons.get(kind) ?? FileText;
}

const matchEntry = computed(()=>passageMatcher(q.value))
function hitEntry(e: TujianEntry): boolean {
  return !q.value || matchesPublicEntry(e,props.state,matchEntry.value)
}

// 归档区：退场下架的卡默认不进主货架；搜索或打开「归档」开关时可翻到（数据不删）
const showArchived = ref(false);

function onShelf(e: TujianEntry): boolean {
  return hitEntry(e) && (showArchived.value || q.value !== '' || !e.archived);
}

interface TierRow { grade: TujianGrade; entries: TujianEntry[] }
interface Shelf { cat: string; rows: TierRow[]; count: number; hasLadder: boolean }

const shelves = computed<Shelf[]>(() => {
  return TUJIAN_CATEGORIES.map(cat => {
    const ladder = reg.value.ladders[cat] || [];
    const entries = Object.values(reg.value.entries).filter(e => resolveCategoryForKind(reg.value, e.kind) === cat && onShelf(e));
    // 档位从高到低；条目按品级归组，未立档的兜底进「未立档」
    const rows: TierRow[] = ladder.map(g => ({
      grade: g,
      entries: entries.filter(e => e.grade === g.name || e.grade.startsWith(g.name + '·')),
    }));
    const orphan = entries.filter(e => !rows.some(r => r.entries.includes(e)));
    if (orphan.length) rows.push({ grade: { name: '未立档', rank: 0, color: '#a9a59b' }, entries: orphan });
    return { cat, rows, count: entries.length, hasLadder: ladder.length > 0 };
  }).filter(s => s.rows.some(r => r.entries.length) || (!q.value && s.hasLadder));
});

// An appearance isn't a canonical registration. Offer a searchable quotation
// concordance, not fabricated NPC biographies or guessed relationship scores.
const shelf = computed(() => {
  const entities = new Set<string>();
  const st = props.state;
  for (const event of st.eventLog?.events || []) if (event.status !== 'void') {
    for (const subject of event.entities ?? []) {
      if (subject.length >= 2 && subject.length <= 18 && !isFormLabel(subject) && !reg.value.entries[subject]) entities.add(subject);
    }
  }
  const named=storyCast(st,true)
  const registered=new Set(Object.keys(reg.value.entries))
  for (const e of Object.values(reg.value.entries)) for (const a of e.aliases??[]) registered.add(a)
  const sources=Array.from(new Set([...named.keys(), ...entities]))
    .filter(name=>name!==protagonist.value.姓名 && !registered.has(name)).slice(0,100)
  const widgets: {block:WidgetBlock; index:number}[] = [];
  const index = new Map<string,Mention>();
  for (let i=st.messages.length-1; i>=0; i--) {
    const m = st.messages[i];
    if (m.role !== 'assistant' || m.turnKind === 'meta' || m.planning || m.silent) continue;
    for (const item of completedWidgets(m.content)) {
      widgets.push({ index:i, block:{ ...item, type:'widget', id:-1-widgets.length } });
    }
    const lines = narrativeLines(m);
    for (const name of sources) {
      const text = encounterText(lines,[name]);
      if (!text) continue;
      const person=named.get(name)
      const record: Mention = index.get(name) || {name,role:person?.role,note:person?.note,person:!!person,passages:[]};
      record.passages.push({text,index:i});
      index.set(name,record);
    }
  }
  return {widgets, mentions:[...index.values()]};
});
const isEmpty = computed(() => !Object.keys(reg.value.entries).length && !shelf.value.widgets.length && !shelf.value.mentions.length);
const archivedCount = computed(() => Object.values(reg.value.entries).filter(e => e.archived).length);

/* ---------- 分类筛选 · 卡片网格 ---------- */
const activeCat = ref<string>('全部');
const catOrder = TUJIAN_CATEGORIES as readonly string[];

// One filtered collection drives categories, counts, search and pagination.
const matches = computed(() => Object.values(reg.value.entries).filter(onShelf))
// Named appearances link to prose, never create or mutate a registry entry.
// Include them in the same filter and count that drives the visible results.
const sceneCategory = (entry: Mention) => entry.person ? '人物' : '见闻'
const searchShelf = computed(() => {
  if (showArchived.value) return {widgets:[],mentions:[]}
  if (!q.value) return {widgets:documentGroups(shelf.value.widgets),mentions:shelf.value.mentions}
  const match=matchEntry.value
  return {
    widgets:documentGroups(shelf.value.widgets.filter(w=>match(w.block.title) ||
      objectRecords(props.state.messages[w.index]).some(row=>row.title===w.block.title && match(row.text)))),
    mentions:shelf.value.mentions.filter(m=>match(m.name) || (m.role && match(m.role)) || (m.note && match(m.note))),
  }
})
const counts = computed(() => {
  const result = new Map<string,number>()
  const add = (cat:string, n = 1) => result.set(cat, (result.get(cat) || 0) + n)
  for (const entry of matches.value) add(resolveCategoryForKind(reg.value, entry.kind))
  for (const mention of searchShelf.value.mentions) add(sceneCategory(mention))
  add('夹页', searchShelf.value.widgets.length)
  return result
})
function catCount(cat:string) {
  return cat === '全部' ? matches.value.length + searchShelf.value.mentions.length + searchShelf.value.widgets.length : counts.value.get(cat) ?? 0
}
const chips = computed(() => ['全部', ...[...catOrder,'见闻','夹页'].filter(cat => catCount(cat) > 0)])
const collator = new Intl.Collator('zh',{numeric:true})
const accepts = (cat:string) => activeCat.value==='全部' || activeCat.value===cat
const picked = computed(() => {
  const list = matches.value.filter(e => accepts(resolveCategoryForKind(reg.value, e.kind)))
  return list.sort((a,b) =>
    Number(isHero(b))-Number(isHero(a)) ||
    catOrder.indexOf(resolveCategoryForKind(reg.value, a.kind)) - catOrder.indexOf(resolveCategoryForKind(reg.value, b.kind)) ||
    gradeOf(b).rank - gradeOf(a).rank || collator.compare(a.name,b.name))
})
const visibleShelf = computed(() => ({
  groupLabels: activeCat.value==='全部' || picked.value.length>0,
  widgets: accepts('夹页') ? searchShelf.value.widgets : [],
  mentions: searchShelf.value.mentions.filter(m=>accepts(sceneCategory(m))),
}))
const sceneCount = computed(() => visibleShelf.value.widgets.length + visibleShelf.value.mentions.length);
const pageSize = 24
const visibleCount = ref(pageSize)
const scrollArea = ref<HTMLElement>()
watch([q, showArchived, activeCat], () => {
  visibleCount.value = pageSize
  if (scrollArea.value) scrollArea.value.scrollTop = 0
})
watch(chips, available => {
  if (!available.includes(activeCat.value)) activeCat.value = '全部'
})
function sealChar(e: TujianEntry): string {
  return (e.name || '录').trim().slice(0, 1);
}

function openDetail(e: TujianEntry) { clearTimeout(detailTimer); detail.value = e; detailOpen.value = true; }
const detailOpen = ref(false);
let detailTimer: ReturnType<typeof setTimeout> | undefined;
function closeDetail() {
  // Restore search and filters synchronously with the list's hit targets.
  // Waiting for the outgoing sheet to unmount used to move the next card
  // under a finger already pressing the list (118px on a 390px viewport).
  detailOpen.value = false;
  clearTimeout(detailTimer);
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) detail.value = null
  else detailTimer = setTimeout(() => { detail.value = null; }, 310);
}
const galleryMounted = ref(false);
const galleryOpen = ref(false);
let galleryTimer: ReturnType<typeof setTimeout> | undefined;
function openGallery() { clearTimeout(galleryTimer); galleryMounted.value = true; galleryOpen.value = true; }
function closeGallery() {
  galleryOpen.value = false; zoomIdx.value = -1;
  clearTimeout(galleryTimer);
  galleryTimer = setTimeout(() => { galleryMounted.value = false; }, 310);
}
// 推入面板边缘右滑返回跟手（详情/陈列共用）：1:1 位移，松手按位移/速度关闭或弹回。
let panelDrag: { id: number; x0: number; y0: number; x: number; t: number; vx: number; locked: boolean; el: HTMLElement; close: () => void } | undefined;
function panelPointerDown(e: PointerEvent, close: () => void) {
  const el = e.currentTarget as HTMLElement;
  if (e.clientX - el.getBoundingClientRect().left > 28) return;
  panelDrag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: e.clientX, t: e.timeStamp, vx: 0, locked: false, el, close };
}
function panelPointerMove(e: PointerEvent) {
  const d = panelDrag;
  if (!d || e.pointerId !== d.id) return;
  const dx = e.clientX - d.x0, dy = e.clientY - d.y0;
  if (!d.locked) {
    if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { panelDrag = undefined; return; }
    if (dx < 8) return;
    d.locked = true;
    d.el.setPointerCapture?.(e.pointerId);
    d.el.style.transition = 'none';
  }
  const dt = Math.max(1, e.timeStamp - d.t);
  d.vx = 0.7 * d.vx + 0.3 * ((e.clientX - d.x) / dt);
  d.x = e.clientX; d.t = e.timeStamp;
  d.el.style.transform = `translateX(${Math.max(0, dx - 8)}px)`;
}
function panelPointerEnd(e: PointerEvent) {
  const d = panelDrag;
  panelDrag = undefined;
  if (!d || e.pointerId !== d.id || !d.locked) return;
  const dx = e.clientX - d.x0;
  d.el.style.transition = '';
  d.el.style.transform = '';
  if (e.type !== 'pointercancel' && (dx > 80 || (dx > 24 && d.vx > 0.5))) d.close();
}
const hasPeople = computed(() => matches.value.some(e=>resolveCategoryForKind(reg.value, e.kind)==='人物'));


const openMap = ref<Record<string, boolean>>({});
function toggleGroup(key: string) { openMap.value[key] = !openMap.value[key]; }
function groupOpen(shelf: Shelf): boolean {
  if (q.value) return shelf.rows.length > 0;
  return !!openMap.value[shelf.cat];
}

/* ---------- 人物双栏目 ---------- */
const showGallery = galleryMounted;
const personShelf = computed(() => shelves.value.find(s => s.cat === '人物'));
const galOpenMap = ref<Record<string, boolean>>({});
function galOpen(row: TierRow): boolean {
  if (q.value) return row.entries.length > 0;
  return !!galOpenMap.value[row.grade.name];
}
function toggleGal(row: TierRow) { galOpenMap.value[row.grade.name] = !galOpenMap.value[row.grade.name]; }

/* ---------- 放大切换：像切英雄一样左右换人 ---------- */
const persons = computed<TujianEntry[]>(() => (personShelf.value?.rows || []).flatMap(r => r.entries));
const zoomIdx = ref(-1);
const zoomEntry = computed(() => (zoomIdx.value >= 0 ? persons.value[zoomIdx.value] : null));
function stepZoom(d: number) {
  const n = persons.value.length;
  if (!n) return;
  zoomIdx.value = (zoomIdx.value + d + n) % n;
}

/* ---------- 详情页（推入） ---------- */
const detail = ref<TujianEntry | null>(null);
// A contact auto-registered from [关系] used to print the same role three
// times, and paint the first note as a permanent biography after it changed.
function automaticBio(item:TujianEntry,role:string) {
  const initial=item.stats?.find(([k])=>k==='身份')?.[1]
  return [initial,role].some(r=>typeof r==='string' && r && (item.desc===r || item.desc?.startsWith(r+'；')))
}
const visibleStats = computed(() => (detail.value?.stats || []).filter(([k, v]) => {
  if (detail.value && isHero(detail.value) && (k==='性别' && v===protagonist.value.性别 || k==='年龄及外貌年龄' && String(v)===String(protagonist.value.年龄))) return false
  if (k==='身份' && personDetail.value?.relations.some(p=>p.role===v)) return false
  const val = v && typeof v === 'object' ? (v as {value?:unknown;level?:unknown}).value ?? (v as {level?:unknown}).level : v;
  return val != null && !/^(?:未记录|待记录|暂无|未填写)?$/.test(String(val).trim());
}));
const knownCore = computed(() => detail.value ? knownCharacterCoreRows(reg.value.entries[detail.value.name] ?? detail.value) : []);


const personDetail = computed(() => {
  const entry = detail.value;
  if (!entry || resolveCategoryForKind(reg.value, entry.kind) !== '人物') return null;
  const names = new Set([...expandEntityTerm(reg.value, entry.name), ...(entry.aliases || [])]);
  const matches = (name: string) => names.has(name);
  const events = (props.state.eventLog?.events || []).filter(event =>
    event.status !== 'void' && event.entities?.some(matches));
  const relatedNames = new Set(events.flatMap(event => event.entities || []).filter(name => !matches(name)));
  const linksToPerson = (relations?: TujianRelation[]) => (relations || []).filter(link => matches(link.target));
  const statuses = Object.values(reg.value.status || {}).flatMap(status => {
    const links = linksToPerson(status.relations);
    return links.length ? [{ ...status, links }] : [];
  });
  const tasks = Object.values(reg.value.tasks || {}).flatMap(task => {
    const links = linksToPerson(task.relations);
    return links.length ? [{ ...task, links }] : [];
  });
  const relatedEntries = Object.values(reg.value.entries).filter(other =>
    !other.archived && !matches(other.name)
    && [other.name, ...(other.aliases || [])].some(name => relatedNames.has(name)));
  return {
    names:[...names], passages: encounters(props.state,[...names]),
    grade: findGrade(reg.value, '人物', entry.grade),
    relations: (props.state.dash?.people || []).filter(person => matches(person.name)),
    events: events.reverse(), statuses, tasks, relatedEntries,
  };
});
const profile=computed(()=>detail.value && isHero(detail.value) ? {
  facts:profileFacts(props.state), passages:personalPassages(props.state)
} : null)
const otherPassages=computed(()=>{
  const all=personDetail.value?.passages ?? []
  const memories=profile.value?.passages ?? []
  return memories.length ? all.filter(p=>!memories.some(m=>m.index===p.index && m.text===p.text)) : all
})
const contact=computed(()=>personDetail.value?.relations[0])
const description=computed(()=>{
  const item=detail.value
  if (!item || isNameOnly(item) || (contact.value && automaticBio(item,contact.value.role))) return ''
  return item.desc
})
function briefOf(e: TujianEntry): string {
  const i = e.desc.indexOf('。');
  return i > 0 ? e.desc.slice(0, i + 1) : e.desc;
}
function gradeOf(e: TujianEntry): TujianGrade {
  const cat = resolveCategoryForKind(reg.value, e.kind);
  const ladder = reg.value.ladders[cat] || [];
  return ladder.find(g => e.grade === g.name || e.grade.startsWith(g.name + '·'))
    || { name: e.grade, rank: 0, color: '#a9a59b' };
}
function unitOf(cat: string): string {
  return cat === '人物' ? '位' : cat === '物品' ? '件' : '条';
}

watch(() => props.state, () => {
  galleryMounted.value = false; galleryOpen.value = false; detail.value = null; detailOpen.value = false; zoomIdx.value = -1;
});
// A person may be known from the conversation without having a formal
// registry entry. Open their passages, not another search for the same name.
const requestedName = ref('')
const requestedContact = computed(() => requestedName.value
  ? shelf.value.mentions.find(person => person.name === requestedName.value)
  : undefined)
// Explicit sidebar navigation: reuse the existing filter and clear stale search/gallery state.
watch(() => props.focusCategory, target => {
  if (!target || (target.category!=='全部' && !catOrder.includes(target.category))) return;
  requestedName.value = ''
  query.value = ''; showArchived.value = false; activeCat.value = target.category;
  galleryMounted.value = false; galleryOpen.value = false; detail.value = null; detailOpen.value = false; zoomIdx.value = -1;
  if (target.name && reg.value.entries[target.name]) openDetail(reg.value.entries[target.name])
  else if (target.name) {
    requestedName.value = target.name
    if (!requestedContact.value) query.value = target.name
  }
}, { immediate: true });
</script>

<template>
  <article v-if="requestedContact" :key="requestedContact.name" class="linked-contact">
    <header>
      <h2>{{requestedContact.name}}</h2>
      <span v-if="requestedContact.role">{{requestedContact.role}}</span>
      <button type="button" @click="requestedName=''">全部图鉴<ChevronRight/></button>
    </header>
    <p v-if="requestedContact.note">{{requestedContact.note}}</p>
    <EncounterTrail compact :state="state" :names="[requestedContact.name]" :passages="requestedContact.passages"
      @locate="$emit('locate',$event)" @quote="(index,text)=>$emit('quote',index,text)"/>
  </article>
  <div v-else class="tj-board">
    <header v-if="!detailOpen && !showGallery && (archivedCount || (hasPeople && personRankTitle))" class="tj-head">
      <div class="tj-head-main">
        <h2 class="tj-title">相识与发现</h2>
      </div>
      <div v-if="!isEmpty" class="tj-head-actions">
        <button v-if="archivedCount" type="button" class="tj-ghost" :class="{ on: showArchived }" :aria-pressed="showArchived" @click="showArchived = !showArchived">
          归档 {{ archivedCount }}
        </button>
        <button v-if="hasPeople && personRankTitle" type="button" class="tj-ghost" @click="openGallery()">
          <Layers aria-hidden="true" />按{{ personRankTitle }}陈列
        </button>
      </div>
    </header>
    <template v-if="!isEmpty">
      <nav v-if="!detailOpen && !showGallery && (chips.length > 2 || activeCat !== '全部')" v-horizontal-pan class="tj-chips" aria-label="图鉴分类">
        <button v-for="cat in chips" :key="cat" type="button" class="tj-chip" :class="{ on: activeCat === cat }" :aria-pressed="activeCat === cat" @click="activeCat = cat">
          <span class="tj-chip-name">{{ displayCategory(cat, state) }}</span>
          <span class="tj-chip-num">{{ catCount(cat) }}</span>
        </button>
      </nav>

      <div class="tj-body" @keydown.esc="detail ? closeDetail() : closeGallery()">
        <div ref="scrollArea" class="tj-scroll" :inert="detailOpen || showGallery">
          <div v-if="picked.length" class="tj-grid" :class="{dense: picked.length > 8}">
            <article v-for="e in picked.slice(0,visibleCount)" :key="e.name" class="tj-card pb-tj-card" :class="{ archived: e.archived, 'pb-no-art': true,wide:e.name.length>7 || briefOf(e).length>42 }" role="button" tabindex="0" @click="openDetail(e)" @keydown.enter="openDetail(e)" @keydown.space.prevent="openDetail(e)">
              <div class="tj-copy">
                <div class="tj-name-row">
                  <span class="tj-seal" aria-hidden="true"><i>{{ sealChar(e) }}</i></span>
                  <h3 class="tj-name">{{ e.name }}</h3>
                </div>
                <p class="tj-meta"><span>{{ isHero(e) ? '主角' : (personRole(e, state) || displayCategory(resolveCategoryForKind(reg, e.kind), state)) }}</span><template v-if="showGrade(e)"><span class="tj-dot">·</span><span>{{ e.grade }}</span></template></p>
                <p v-if="cardDescription(e)" class="tj-desc">{{ cardDescription(e) }}</p>
                <div class="tj-foot">
                  <span class="tj-more">查看详情</span>
                  <ChevronRight class="tj-arrow" aria-hidden="true" />
                </div>
              </div>
            </article>
          </div>
          <div v-else-if="!sceneCount" class="tj-none">
            <p class="tj-none-title">暂无匹配记录</p>
            <p class="tj-none-hint">{{ q ? '试试其他名称或别名。' : '有新内容时会自动显示。' }}</p>
          </div>

          <SceneShelf @locate="$emit('locate',$event)" v-if="sceneCount" v-bind="visibleShelf" :state="state" @quote="(i,line) => $emit('quote',i,line)"/>
          <button v-if="picked.length > visibleCount" class="catalog-more" type="button" @click="visibleCount += pageSize">查看更多（剩余 {{ picked.length - visibleCount }}）</button>
        </div>

        <!-- 人物 · 按等级陈列（推入） -->
        <div v-if="galleryMounted" class="tj-gallery" :class="{ open: galleryOpen }" @pointerdown="panelPointerDown($event, closeGallery)" @pointermove="panelPointerMove" @pointerup="panelPointerEnd" @pointercancel="panelPointerEnd">
          <div class="tj-panel-head">
            <button type="button" class="backbtn" aria-label="返回名录" @click="closeGallery"><ChevronLeft aria-hidden="true"/></button>
            <div class="tj-panel-title">人物 · 按{{ personRankTitle || '阶位' }}</div>
            <div class="tj-panel-spacer"></div>
          </div>
          <div class="tj-gal-scroll">
            <section v-for="row in (personShelf?.rows || [])" :key="row.grade.name" class="tj-group" :class="{ closed: !galOpen(row) }">
              <button type="button" class="ghead" @click="toggleGal(row)">
                <span class="gl">
                  <span class="gname">{{ row.grade.name === '凡品' ? '凡俗' : row.grade.name }}</span>
                  <span class="gcount">{{ row.entries.length }} 位</span>
                </span>
                <span class="chev">▾</span>
              </button>
              <div class="gbody"><div class="ginner">
                <div class="card-grid">
                  <div v-for="e in row.entries" :key="e.name" class="pcard" @click="zoomIdx = persons.indexOf(e)">
                    <div class="pc-art" aria-hidden="true">
                      <component :is="iconOf(e.kind)" class="pc-placeholder" />
                    </div>
                    <div class="pc-caption">
                      <span class="pc-nm">{{ e.name }}</span>
                      <span v-if="showGrade(e)" class="grade" :style="{ '--gc': row.grade.color }">{{ e.grade }}</span>
                    </div>
                  </div>
                </div>
              </div></div>
            </section>
            <p v-if="!(personShelf?.rows || []).length" class="tujian-none">这一架还没注册条目，等主持提到再上</p>
          </div>

          <!-- 放大切换层 -->
          <div class="zoomlayer" :class="{ open: !!zoomEntry }" @click.self="zoomIdx = -1">
            <button type="button" class="zclose" aria-label="收回" @click="zoomIdx = -1">✕</button>
            <button type="button" class="zbtn prev" aria-label="上一位" @click="stepZoom(-1)">‹</button>
            <div v-if="zoomEntry" class="zoom-card" :key="zoomEntry.name">
              <div class="pc-art" aria-hidden="true">
                <component :is="iconOf(zoomEntry.kind)" class="pc-placeholder" />
              </div>
              <div class="pc-caption">
                <span class="pc-nm">{{ zoomEntry.name }}</span>
                <span v-if="showGrade(zoomEntry)" class="grade-lg" :style="{ '--gc': gradeOf(zoomEntry).color }">{{ zoomEntry.grade }}</span>
                <span class="brief">{{ briefOf(zoomEntry) }}</span>
              </div>
            </div>
            <button type="button" class="zbtn next" aria-label="下一位" @click="stepZoom(1)">›</button>
            <div class="zhint">左右切换 · ✕ 收回</div>
          </div>
        </div>

        <!-- 详情页（推入） -->
        <div v-if="detail" :key="detail.name" :inert="!detailOpen" class="tj-detail" :class="{ open: detailOpen }" @pointerdown="panelPointerDown($event, closeDetail)" @pointermove="panelPointerMove" @pointerup="panelPointerEnd" @pointercancel="panelPointerEnd">
          <template v-if="detail">
            <div class="tj-panel-head">
              <button type="button" class="backbtn" aria-label="返回图鉴" @click="closeDetail"><ChevronLeft aria-hidden="true"/></button>
              <div class="tj-panel-title">{{ detail.name }}</div>
              <div class="tj-panel-spacer"></div>
            </div>
            <div class="tj-detail-scroll">
              <p v-if="showGrade(detail) && !personDetail" class="entry-grade">{{ detail.grade }}</p>
              <p v-if="description" class="entry-description">{{ description }}</p>
              <div class="dcat">{{ isHero(detail) ? ['主角',identityLine(state)].filter(Boolean).join(' · ') : contact?.role || displayKind(detail.kind, state) }}<template v-if="detail.aliases?.length"> · 别名 {{ detail.aliases.join(' · ') }}</template></div>
              <div v-if="profile?.facts.length" class="profile-facts">
                <p v-for="fact in profile.facts" :key="fact.label"><small>{{fact.label}}</small>{{fact.text}}</p>
              </div>
              <div v-if="visibleStats.length" class="dstats">
                <div v-for="[k, v] in visibleStats" :key="k" class="dstat-row">
                  <span class="dk">{{ k }}</span>
                  <span class="dv">{{ typeof v === 'object' ? (v as any).value ?? (v as any).level : v }}</span>
                </div>
              </div>
              <p v-if="detail.quote" class="dquote">{{ detail.quote }}</p>
              <p v-if="detail.note" class="dnote">{{ detail.note }}</p>
              <div v-if="personDetail" class="tj-person-record">
                <section v-if="showGrade(detail) || detail.tags?.length">
                  <h3>{{ showGrade(detail) ? (detail.tags?.length ? `${personRankTitle || '阶位'}与标签` : (personRankTitle || '阶位')) : '标签' }}</h3>
                  <p v-if="showGrade(detail)">{{ detail.grade }}</p>
                  <p v-if="showGrade(detail) && personDetail.grade?.desc" class="record-meta">{{ personDetail.grade.desc }}</p>
                  <p v-if="detail.tags?.length" class="record-meta">{{ detail.tags.join(' · ') }}</p>
                </section>
                <section v-if="knownCore.length">
                  <h3>性情与动机</h3>
                  <p v-for="[label, value] in knownCore" :key="label + value">{{ label }}：{{ value }}</p>
                </section>
                <section v-if="personDetail.relations.some(p=>p.note||p.val!==undefined)||personDetail.relations.length>1">
                  <h3>{{ state.mechanism==='time-loop' ? '这一轮' : '最近的往来' }}</h3>
                  <ul>
                    <li v-for="person in personDetail.relations" :key="person.name">
                      <p v-if="personDetail.relations.length>1 || person.val!==undefined">{{ personDetail.relations.length>1 ? person.role || person.name : '关系' }} <span v-if="person.val!==undefined" class="record-meta">{{ person.val }} / 100</span></p>
                      <p v-if="person.note" class="recent-impression">{{ person.note }}</p>
                    </li>
                  </ul>
                </section>
                <section v-if="profile?.passages.length" class="person-encounters">
                  <h3>提过的往事</h3>
                  <EncounterTrail compact :state="state" :passages="profile.passages" @locate="source=>{closeDetail(); $emit('locate',source)}" @quote="(i,line)=>{closeDetail(); $emit('quote',i,line)}"/>
                </section>
                <section v-if="otherPassages.length" class="person-encounters">
                  <h3>{{profile?.passages.length?'其他原文':'故事原文'}} · {{otherPassages.length}} 处</h3>
                  <EncounterTrail :key="detail.name" :names="personDetail.names" :state="state" :passages="otherPassages"
                    @locate="source=>{closeDetail(); $emit('locate',source)}"
                    @quote="(i,line)=>{closeDetail(); $emit('quote',i,line)}"/>
                </section>
                <section v-if="personDetail.events.length">
                  <h3>剧情事件 · {{ personDetail.events.length }}</h3>
                  <AdaptiveList :rows="personDetail.events" name="事件" :text="r => r.summary" :identity="r => String(r.id)" v-slot="{row:event}">
                    <div class="catalog-event">
                      <p class="record-meta">{{ chapterRangeLabel(event.interrupted ? undefined : chapterTurns.get(event.turn)) }} · {{ EV_KIND_LABELS[event.kind] || event.kind }}</p>
                      <p>{{ event.summary }}</p>
                    </div>
                  </AdaptiveList>
                </section>
                <section v-if="personDetail.statuses.length">
                  <h3>关联状态</h3>
                  <ul>
                    <li v-for="status in personDetail.statuses" :key="status.name">
                      <p><component :is="iconOf('状态')" class="record-kind" :size="14" :stroke-width="1.7" aria-hidden="true" />{{ status.name }} <span class="record-meta">{{ status.value }}</span></p>
                      <p v-if="status.desc" class="record-meta">{{ status.desc }}</p>
                      <template v-for="(link, index) in status.links" :key="index">
                        <p v-if="link.note" class="record-meta">{{ link.note }}</p>
                      </template>
                    </li>
                  </ul>
                </section>
                <section v-if="personDetail.tasks.length">
                  <h3>关联任务</h3>
                  <ul>
                    <li v-for="task in personDetail.tasks" :key="task.name">
                      <p><component :is="iconOf('任务')" class="record-kind" :size="14" :stroke-width="1.7" aria-hidden="true" />{{ task.name }} <span class="record-meta">{{ task.state }}</span></p>
                      <p v-if="task.desc" class="record-meta">{{ task.desc }}</p>
                      <template v-for="(link, index) in task.links" :key="index">
                        <p v-if="link.note" class="record-meta">{{ link.note }}</p>
                      </template>
                    </li>
                  </ul>
                </section>
                <section v-if="personDetail.relatedEntries.length">
                  <h3>同场条目</h3>
                  <ul>
                    <li v-for="entry in personDetail.relatedEntries" :key="entry.name">
                      <p><component :is="iconOf(entry.kind)" class="record-kind" :size="14" :stroke-width="1.7" aria-hidden="true" />{{ entry.name }} <span class="record-meta">{{ displayKind(entry.kind, state) }}<template v-if="showGrade(entry)"> · {{ entry.grade }}</template></span></p>
                      <p class="record-meta">{{ briefOf(entry) }}</p>
                    </li>
                  </ul>
                </section>
              </div>
            </div>
          </template>
        </div>
      </div>
      <div v-if="!detailOpen && !showGallery" class="tujian-search ed-finder">
        <label class="more-search tj-search">
          <Search class="more-search-icon" aria-hidden="true" />
          <input ref="finder" v-model="query" type="search" placeholder="搜索名字、身份或物件" aria-label="搜索图鉴" />
        </label>
        <span v-if="q || chips.length<=2" class="tj-search-hint" role="status">{{ picked.length + sceneCount }} 项</span>
        <button v-if="query" type="button" class="tj-reset" aria-label="清空图鉴搜索" @click="clearSearch"><X aria-hidden="true"/></button>
      </div>

    </template>
    <div v-else class="tj-empty">
      <p class="empty-title">暂无条目</p>
      <p class="empty-hint">首次登场的人物、物件与地点会收录到这里。</p>
    </div>
  </div>
</template>

<style scoped>
.linked-contact {
  min-height:0;overflow:auto;overscroll-behavior:contain;box-sizing:border-box;
  width:min(100%,680px);margin-inline:auto;padding:14px var(--chat-gutter) 32px;color:var(--chat-ink)
}
.linked-contact header {display:flex;align-items:center;gap:12px;margin-bottom:14px}
.linked-contact h2 {margin:0;overflow-wrap:anywhere;font:600 26px/1.45 var(--sans)}
.linked-contact header span {color:var(--chat-quiet);font:14px/1.45 var(--sans)}
.linked-contact p {font:15px/1.75 var(--sans)}
.linked-contact header button {
  display:flex;align-items:center;flex:none;gap:4px;min-height:44px;padding:0 3px 0 10px;margin-left:auto;
  background:none;border:0;font:14px/1.45 var(--sans);color:var(--chat-leaf);cursor:pointer
}
.linked-contact header svg {width:15px;height:15px}
@layer components {

.tj-board { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.tj-body { position: relative; flex: 1; min-height: 0; }
.tj-scroll { position: absolute; inset: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 0 0 var(--sp-6); }

/* 分组手风琴 */
.tj-group { margin: 0 var(--sp-1); }
.ghead {
  width: 100%; display: flex; align-items: center; justify-content: space-between;
  padding: 13px 4px; border: none; background: transparent; cursor: pointer; transition: transform var(--dur-press) var(--ease-out);
  border-bottom: 1px solid rgba(var(--line-rgb), .7); font: inherit; text-align: left;
}
.ghead .gl { display: flex; align-items: baseline; gap: 8px; }
.ghead .gname { font-size: var(--t-sub); letter-spacing: .08em; color: var(--ink); font-weight: 600; }
.ghead .gcount { font-size: var(--t-mini); color: var(--muted); letter-spacing: .08em; }
.ghead .chev { font-size: var(--t-mini); color: var(--muted); transition: transform var(--dur-menu) var(--ease-out); }
.tj-group.closed .chev { transform: rotate(-90deg); }
.gbody { display: grid; grid-template-rows: 0fr; transition: grid-template-rows 240ms var(--ease-out); }
.tj-group:not(.closed) .gbody { grid-template-rows: 1fr; }
.gbody > .ginner { overflow: hidden; min-height: 0; }

/* 条目紧凑行 */
.item {
  display: flex; align-items: center; gap: 12px; padding: 10px 4px;
  border-bottom: 1px solid rgba(var(--line-rgb), .45); cursor: pointer; border-radius: 8px;
}
.item:active { background: rgba(var(--ink-rgb), .04); }
.item:last-child { border-bottom: none; }
.tile {
  width: 34px; height: 34px; border-radius: 8px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  color: var(--ink); background: rgba(var(--ink-rgb), .06);
}
.it { flex: 1; min-width: 0; }
.it .n { display: block; font-size: 14px; color: var(--ink); letter-spacing: .08em; line-height: 1.4; }
.it .m {
  display: block; font-size: var(--t-mini); color: var(--muted); letter-spacing: .08em; line-height: 1.5;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.grade {
  font-size: var(--t-mini); letter-spacing: .08em; border-radius: 3px; padding: 1px 6px; flex-shrink: 0; white-space: nowrap;
  color: var(--gc, var(--muted)); border: 1px solid var(--gc, var(--muted));
  background: color-mix(in srgb, var(--gc, var(--muted)) 8%, transparent);
}
.item .go { font-size: var(--t-mini); color: var(--muted); }

/* 人物两个小栏目 */
.seg { display: flex; gap: 2px; padding: 3px; margin: 10px 0 4px; background: var(--chat-hover, rgba(22,21,19,.06)); border-radius: 10px; box-shadow: var(--zz-elev-recessed); }
.segbtn {
  flex: 1; border: 0; border-radius: 8px; background: transparent;
  padding: 6px 0; font: 500 13px/1.5 var(--sans); letter-spacing: .04em; color: var(--chat-quiet, var(--muted)); cursor: pointer;
  transition: background 150ms var(--zz-ease), color 150ms var(--zz-ease), box-shadow 150ms var(--zz-ease), transform 150ms var(--zz-ease);
}
.segbtn.on { color: var(--chat-ink, var(--ink)); background: var(--chat-lift, var(--surface)); box-shadow: var(--zz-elev-card); font-weight: 560; }

/* 人物大卡网格（底纹卡） */
.card-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 12px 0 6px; }
.pcard {
  cursor: pointer; transition: transform var(--dur-press) var(--ease-out); -webkit-tap-highlight-color: transparent;
}
.pcard:active { transform: translateY(0.5px); box-shadow: var(--zz-elev-recessed); }
/* 按压：统一缩到 0.97（.pcard 已有 :active，见上） */
.tj-ghost:active, .tj-chip:active, .segbtn:active, .zbtn:active, .zclose:active, .backbtn:active { transform: translateY(1px); }
.tj-card:active, .ghead:active { transform: translateY(0.5px); box-shadow: var(--zz-elev-recessed); }
.zclose svg { transition: transform 180ms cubic-bezier(.22,1,.36,1); }
.zclose:hover svg { transform: rotate(90deg); }
.backbtn svg { transition: transform 180ms cubic-bezier(.22,1,.36,1); }
.backbtn:hover svg { transform: translateX(-2px); }
.pcard, .zoom-card, .face.front {
  min-width: 0; display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start;
  gap: 0; padding: 0; text-align: center; overflow: hidden;
  border: 1px solid var(--chat-frame, rgba(var(--line-rgb), .9)); border-radius: 12px; background: var(--chat-lift, var(--surface));
  box-shadow: var(--zz-elev-card, var(--sh-1));
}

.pc-art {
  position: relative; display: grid; place-items: center; flex: none; aspect-ratio: 1;
  overflow: hidden; background: linear-gradient(to bottom, var(--paper) 70%, var(--surface));
}
.pc-placeholder { width: 24%; max-width: 44px; height: auto; stroke-width: 1.5; }
.pc-placeholder, .pc-kind, .record-kind { color: var(--muted); }
.pc-img {
  position: absolute; inset: 0; display: block; width: 100%; height: 100%;
  object-fit: cover; object-position: center top; pointer-events: none;
}
.pc-art.has-image::after {
  content: ""; position: absolute; inset: 0; pointer-events: none;
  background:
    linear-gradient(to top, var(--surface), transparent 12%),
    linear-gradient(to top, rgba(var(--ink-rgb), .13), transparent 18%);
}
.pc-caption {
  display: flex; flex: none; flex-direction: column; align-items: center; gap: 4px;
  height: 88px; padding: 8px 10px 10px; overflow: auto; overflow-wrap: anywhere;
}
.pc-caption > * { flex: none; max-width: 100%; }
.pc-nm { font-size: 14px; color: var(--ink); font-weight: 600; }
.pc-caption .grade, .pc-caption .grade-lg {
  color: var(--red); border-color: var(--line); background: transparent; max-width: 100%; white-space: normal;
}

/* 放大切换层 */
.zoomlayer {
  position: absolute; inset: 0; z-index: 6; background: rgba(var(--paper-rgb), .97);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
  opacity: 0; visibility: hidden; pointer-events: none;
  transition: opacity 200ms var(--ease-out), visibility 0s linear 200ms;
}
.zoomlayer.open { opacity: 1; visibility: visible; pointer-events: auto; transition: opacity 200ms var(--ease-out), visibility 0s; }
.zoom-card {
  position: relative; width: 220px; max-width: calc(100% - 100px); max-height: calc(100% - 52px);
  overflow-y: auto; scrollbar-width: none;
  box-shadow: var(--sh-4); transform: translateX(26px) scale(.95); opacity: 0; transition: transform var(--dur-menu) var(--ease-out), opacity var(--dur-menu) var(--ease-out);
}
.zoomlayer.open .zoom-card { transform: none; opacity: 1; }
.zoom-card .pc-nm { font-size: var(--t-reading); }
.zoom-card .pc-caption { height: 132px; }
.grade-lg {
  font-size: var(--t-mini); letter-spacing: .08em; border-radius: 3px; padding: 1px 8px;
  color: var(--gc, var(--muted)); border: 1px solid var(--gc, var(--muted));
  background: color-mix(in srgb, var(--gc, var(--muted)) 8%, transparent);
}
.brief { font-size: var(--t-mini); line-height: 1.75; color: var(--text-2); }
.zbtn {
  position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%;
  border: 1px solid rgba(var(--line-rgb), .9); background: rgba(var(--paper-rgb), .92);
  font-size: var(--t-head); color: var(--ink); cursor: pointer; z-index: 2; transition: transform var(--dur-press) var(--ease-out);
}
.zbtn.prev { left: 12px; }
.zbtn.next { right: 12px; }
.zclose {
  position: absolute; top: 12px; right: 12px; width: 44px; height: 44px; border-radius: 50%;
  border: 1px solid rgba(var(--line-rgb), .9); background: transparent; font-size: var(--t-sub); color: var(--muted); cursor: pointer; transition: transform var(--dur-press) var(--ease-out);
}
.zhint { font-size: var(--t-mini); letter-spacing: .08em; color: var(--muted); }

/* 推入面板（陈列页 / 详情页）共用 */
.tj-gallery, .tj-detail {
  position: absolute; inset: 0; z-index: 4; background: var(--paper);
  display: flex; flex-direction: column;
  transform: translateX(100%); transition: transform 300ms var(--ease-out), visibility 0s linear 300ms; visibility: hidden;
}
.tj-gallery.open, .tj-detail.open { transform: translateX(0); visibility: visible; transition: transform 300ms var(--ease-out), visibility 0s; }
@starting-style { .tj-gallery.open, .tj-detail.open { transform: translateX(100%); } }
.tj-gallery, .tj-detail { touch-action: pan-y; }
.tj-detail:not(.open) {pointer-events:none}
.tj-panel-head {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--grey-1);
}
.tj-panel-title { font-size: var(--fs-14); letter-spacing: .08em; color: var(--grey-9); }
.tj-panel-spacer { width: 44px; }
.backbtn {
  width: 44px; height: 44px; border-radius: 50%; display: flex; align-items: center; justify-content: center;
  border: 1px solid rgba(var(--line-rgb), .9); background: transparent; color: var(--ink); font-size: 14px; cursor: pointer; transition: transform var(--dur-press) var(--ease-out);
}
.tj-gal-scroll { flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: var(--sp-1) var(--sp-3) var(--sp-6); }
.tj-detail-scroll { max-width: 620px; margin-inline: auto; width: 100%; flex: 1; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: var(--sp-1) var(--sp-3) var(--sp-6); }
.tj-detail .tj-panel-head, .tj-gallery .tj-panel-head { padding: var(--sp-3) var(--sp-4); }

/* 详情页翻面卡：正面「图 + 名 + 品级 + 简介」，背面「卷末记述」 */
.flip {
  width: min(300px, 100%); margin: 20px auto 0; perspective: 1200px; cursor: pointer;
  -webkit-tap-highlight-color: transparent;
}
.flip-inner {
  position: relative; width: 100%; min-height: 372px;
  transform-style: preserve-3d; transition: transform 300ms var(--ease-out);
}
.flip.on .flip-inner { transform: rotateY(180deg); }
.face {
  position: absolute; inset: 0; backface-visibility: hidden; -webkit-backface-visibility: hidden;
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent); border-radius: 10px;
  background: var(--surface); box-shadow: var(--sh-3);
}
.face.front { position: relative; }
.face.back {
  transform: rotateY(180deg); align-items: stretch; justify-content: flex-start;
  gap: 10px; padding: 18px 18px 30px;
}
.face .pc-art { aspect-ratio: 4 / 3; }
.face-kicker {
  position: absolute; top: 12px; left: 12px; z-index: 2;
  padding: 2px 9px; border-radius: 3px;
  font: 11px/1.6 var(--sans, ui-sans-serif); letter-spacing: .08em;
  color: var(--accent); background: color-mix(in srgb, var(--surface) 82%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 26%, transparent);
}
.back-kicker {
  position: static; align-self: flex-start; margin-bottom: 2px;
}
.face-body {
  display: flex; flex: 1; flex-direction: column; align-items: flex-start; gap: 8px;
  padding: 14px 16px 16px;
}
.face-name-row { display: flex; align-items: center; gap: 9px; width: 100%; min-width: 0; }
.face-seal {
  display: grid; place-items: center; flex: none; width: 26px; height: 26px;
  border: 1px solid color-mix(in srgb, var(--accent) 60%, transparent); border-radius: 2px;
  font: 400 13px/1 var(--serif, "Noto Serif SC", serif); color: var(--accent);
}
.face-name {
  min-width: 0; font: 400 18px/1.4 var(--serif, "Noto Serif SC", serif); letter-spacing: .08em;
  color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.face-name-row .grade-lg { margin-left: auto; flex: none; }
.face-brief {
  margin: 0; font: 12px/1.8 var(--sans, ui-sans-serif); letter-spacing: .02em;
  color: color-mix(in srgb, var(--muted) 94%, transparent); text-align: justify;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}
.face-hint {
  margin-top: auto; align-self: center;
  font: 11px/1 var(--sans, ui-sans-serif); letter-spacing: .08em;
  color: color-mix(in srgb, var(--muted) 76%, transparent);
}
.face .desc {
  flex: 1; min-height: 0; overflow-y: auto; overflow-wrap: anywhere;
  margin: 0; font: 13px/1.95 var(--serif, "Noto Serif SC", serif); letter-spacing: .04em;
  color: var(--ink); text-align: justify; text-indent: 2em;
}
.tip-hint { display: none; }
.dcat { margin-top: 14px; font-size: var(--t-mini); letter-spacing: .08em; color: var(--muted); text-align: center; }
.dstats { margin-top: 14px; border-top: .5px solid rgba(var(--line-rgb), .8); padding-top: 8px; }
.dstat-row { display: flex; justify-content: space-between; gap: var(--sp-3); font-size: var(--fs-14); line-height: 2; }
.dstat-row .dk { color: var(--grey-7); letter-spacing: .06em; }
.dstat-row .dv { color: var(--grey-9); font-variant-numeric: tabular-nums; text-align: right; }
.dquote { margin: 12px 0 0; font: 13px/1.7 "Noto Serif SC", serif; color: var(--text-2); letter-spacing: .08em; text-align: center; }
.dnote { margin: 8px 0 0; font-size: var(--t-mini); color: var(--muted); text-align: center; }
.profile-facts p {color:var(--ink);font:15px/1.8 var(--ed-prose);margin:8px 0;overflow-wrap:anywhere}
.profile-facts small {font:13px var(--sans);color:var(--ed-dim);margin-right:12px}
.tj-person-record { margin: var(--sp-4) auto 0; max-width: 36rem; color: var(--grey-9); overflow-wrap: anywhere; }
.tj-person-record section { border-top: 1px solid var(--grey-1); padding: var(--sp-3) var(--sp-1); }
.tj-person-record h3 { margin: 0 0 var(--sp-1); font-size: var(--fs-14); font-weight: 600; }
.tj-person-record ul { display: grid; gap: var(--sp-2); list-style: none; margin: 0; padding: 0; }
.tj-person-record p { margin: 0; font-size: var(--fs-14); line-height: 1.65; }
.record-kind { display: inline-block; margin-inline-end: 6px; vertical-align: -2px; }
.tj-person-record .recent-impression {font:15px/1.8 var(--ed-prose);color:var(--ink)}
.tj-person-record .record-meta { color: var(--grey-7); font-size: var(--fs-12); }

.tujian-none { margin: var(--sp-2) var(--sp-1); font-size: var(--fs-12); color: var(--grey-7); }
.tujian-search { flex: none; margin: 0 0 var(--sp-2); display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-1); }
.tj-search { flex: 1; margin: 0; }
.tj-archbtn { flex: none; }

/* ===== 图鉴 · 收录页（卡片网格） ===== */
.tj-head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-4); padding: calc(var(--sp-4) + var(--safe-top)) var(--sp-1) 0; }
.tj-title { margin: 0; font: 400 var(--fs-20)/1.3 var(--serif, "Noto Serif SC", serif); letter-spacing: .08em; color: var(--grey-9); }
.tj-head-actions { display: flex; align-items: center; gap: var(--sp-2); }
.tj-ghost { display: inline-flex; align-items: center; gap: var(--sp-1); height: 44px; padding: 0 var(--sp-3); border-radius: 4px; border: 1px solid color-mix(in srgb, var(--line) 80%, transparent); background: transparent; font: var(--fs-12)/1 var(--sans, ui-sans-serif); letter-spacing: .08em; color: var(--grey-7); cursor: pointer; transition: color .16s ease, border-color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out); }
.tj-ghost svg { width: 14px; height: 14px; stroke-width: 1.6; }
.tj-ghost:hover { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 42%, transparent); }
.tj-ghost.on { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 48%, transparent); background: color-mix(in srgb, var(--accent) 6%, transparent); }

.tujian-search { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-1) 0; }
.tj-search { flex: 1; min-width: 0; }
.tj-search-hint { flex: none; font: var(--fs-12)/1 var(--sans, ui-sans-serif); letter-spacing: .08em; color: color-mix(in srgb, var(--muted) 62%, transparent); }

.tj-chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); padding: var(--sp-3) var(--sp-1) 0; }
.tj-chip { display: inline-flex; align-items: center; gap: var(--sp-1); height: 44px; padding: 0 var(--sp-3); border: 1px solid transparent; border-radius: 4px; background: transparent; font: var(--fs-14)/1 var(--sans, ui-sans-serif); letter-spacing: .08em; color: var(--grey-7); cursor: pointer; transition: color .16s ease, background-color .16s ease, border-color .16s ease, transform var(--dur-press) var(--ease-out); }
.tj-chip-num { font: var(--fs-12)/1 var(--num, ui-monospace); letter-spacing: .04em; color: color-mix(in srgb, var(--muted) 70%, transparent); }
.tj-chip:hover { color: var(--grey-9); background: color-mix(in srgb, var(--ink) 4%, transparent); }
.tj-chip.on { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 34%, transparent); background: color-mix(in srgb, var(--accent) 6%, transparent); }
.tj-chip.on .tj-chip-num { color: color-mix(in srgb, var(--accent) 78%, transparent); }

.tj-body { margin-top: var(--sp-1); }
.tj-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-3); padding: var(--sp-3) var(--sp-1) 0; }
.tj-card {
  display: flex; flex-direction: column; min-width: 0; overflow: hidden; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--line) 72%, transparent); border-radius: 8px;
  background: var(--surface); transition: transform 220ms var(--ease-out), box-shadow 220ms var(--ease-out), border-color 220ms var(--ease-out), background-color 220ms var(--ease-out);
}
@media (hover:hover) and (pointer:fine){ .tj-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 30%, transparent); box-shadow: var(--sh-4); } }
.tj-card.archived { opacity: .62; }
.tj-art { position: relative; display: grid; place-items: center; aspect-ratio: 16 / 9; overflow: hidden; background: linear-gradient(160deg, var(--paper) 0%, color-mix(in srgb, var(--paper) 62%, var(--surface)) 100%); }
.tj-glyph { font: 400 var(--fs-24)/1 var(--serif, "Noto Serif SC", serif); letter-spacing: 0; color: var(--grey-2); user-select: none; transform: translateY(-2px); }
.tj-art.has-image .tj-glyph, .tj-art.has-image .tj-index { display: none; }
.tj-art.has-image .tj-plate { border-color: color-mix(in srgb, var(--surface) 40%, transparent); }
.tj-plate { position: absolute; inset: 10px; border: 1px solid color-mix(in srgb, var(--line) 54%, transparent); border-radius: 3px; pointer-events: none; }
.tj-index { position: absolute; top: 15px; left: 16px; font: var(--fs-12)/1 var(--num, ui-monospace); letter-spacing: .08em; color: color-mix(in srgb, var(--muted) 66%, transparent); }
.tj-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center; }
.tj-art.has-image .tj-icon { display: none; }
.tj-wash { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(120% 90% at 50% 0%, rgba(var(--paper-rgb), .34) 0%, rgba(var(--paper-rgb), .06) 46%, transparent 74%); }
.tj-art.has-image .tj-wash { background: linear-gradient(to top, color-mix(in srgb, var(--surface) 82%, transparent) 0%, transparent 34%), radial-gradient(120% 90% at 50% 10%, rgba(var(--paper-rgb), .18), transparent 60%); }
.tj-copy { display: flex; flex: 1; flex-direction: column; gap: var(--sp-1); padding: var(--sp-3) var(--sp-4) var(--sp-3); }
.tj-name-row { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
.tj-seal { display: grid; place-items: center; flex: none; width: 26px; height: 26px; border: 1px solid color-mix(in srgb, var(--accent) 62%, transparent); border-radius: 2px; }
.tj-seal i { display: grid; place-items: center; width: 20px; height: 20px; border: 1px solid color-mix(in srgb, var(--accent) 34%, transparent); border-radius: 1px; font: normal var(--fs-12)/1 var(--serif, "Noto Serif SC", serif); color: var(--accent); }
.tj-name { margin: 0; min-width: 0; font: 400 var(--fs-16)/1.4 var(--serif, "Noto Serif SC", serif); letter-spacing: .06em; color: var(--grey-9); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tj-meta { margin: 0; display: flex; align-items: baseline; gap: var(--sp-1); font-size: var(--fs-12); letter-spacing: .08em; color: color-mix(in srgb, var(--muted) 90%, transparent); }
.tj-meta .tj-dot { opacity: .6; }
.tj-desc {
  margin: 0; font-size: var(--fs-12); line-height: 1.75; letter-spacing: .04em; color: color-mix(in srgb, var(--muted) 92%, transparent);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.tj-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-top: auto; padding-top: var(--sp-2); border-top: 1px solid color-mix(in srgb, var(--line) 62%, transparent); }
.tj-more { font-size: var(--fs-12); letter-spacing: .08em; color: color-mix(in srgb, var(--ink) 82%, transparent); }
.tj-arrow { width: 14px; height: 14px; stroke-width: 1.6; color: color-mix(in srgb, var(--muted) 80%, transparent); transition: transform 220ms var(--ease-out), color 220ms var(--ease-out); }
@media (hover:hover) and (pointer:fine){ .tj-card:hover .tj-arrow { transform: translateX(3px); color: var(--accent); } }
.tj-none { padding: var(--sp-8) 0 var(--sp-2); text-align: center; }
.tj-none-title { margin: 0; font: 400 var(--fs-14)/1.5 var(--serif, "Noto Serif SC", serif); letter-spacing: .08em; color: color-mix(in srgb, var(--ink) 82%, transparent); }
.tj-none-hint { margin: var(--sp-1) 0 0; font-size: var(--fs-12); letter-spacing: .08em; color: color-mix(in srgb, var(--muted) 82%, transparent); }
.tj-footnote { margin: var(--sp-6) 0 0; padding: var(--sp-3) var(--sp-1) 0; border-top: 1px solid color-mix(in srgb, var(--line) 52%, transparent); text-align: center; font: var(--fs-12)/1.6 var(--sans, ui-sans-serif); letter-spacing: .08em; color: color-mix(in srgb, var(--muted) 72%, transparent); }

@media (min-width: 1024px) {
  .tj-head { padding-top: calc(var(--sp-6) + var(--safe-top)); }
  .tj-title { font-size: var(--fs-24); }
  /* 桌面宽列：搜索不拉满整列，提示紧邻；人物陈列同步多列 */
  .tujian-search { max-width: 640px; }
  .card-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--sp-4); }
  .tj-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-6); padding-top: var(--sp-4); }
  .tj-copy { padding: var(--sp-4) var(--sp-4) var(--sp-3); gap: var(--sp-2); }
  .tj-name { font-size: var(--fs-16); }
}
@media (min-width: 1536px) {
  .tj-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .card-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
}
@media (max-width: 380px) {
  .tj-grid { grid-template-columns: minmax(0, 1fr); }
  .tj-search-hint { display: none; }
}

@media (max-width: 1023px) {
  .tj-search-hint { display: none; }
  /* 分类标签：横向单行滚动，不折行 */
  .tj-chips {
    flex-wrap: nowrap;
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: none;
    -webkit-overflow-scrolling: touch;
    padding-inline: var(--sp-1);
    margin-inline: -var(--sp-1);
    scroll-padding-inline: 2px;
  }
  .tj-chips::-webkit-scrollbar { display: none; }
  .tj-chip { flex: none; }
  .tj-glyph { font-size: var(--fs-24); }
  .tj-copy { padding: var(--sp-3) var(--sp-3) var(--sp-2); gap: var(--sp-1); }
  .tj-name { font-size: var(--fs-14); }
  .tj-name-row { gap: var(--sp-2); }
  .tj-seal { width: 24px; height: 24px; }
  .tj-seal i { width: 18px; height: 18px; font-size: var(--fs-12); }
  .tj-meta { font-size: var(--fs-12); }
  .tj-desc { font-size: var(--fs-12); line-height: 1.7; }
  .tj-foot { padding-top: var(--sp-2); }
  .tj-footnote { margin-top: var(--sp-4); }
}
@media (prefers-reduced-motion: reduce) {
  .zoom-card { animation: none; }
  .flip-inner, .tj-gallery, .tj-detail, .gbody, .ghead .chev, .tj-card, .tj-ghost, .tj-chip, .ghead, .segbtn, .zbtn, .zclose, .backbtn, .pcard { transition: none; }
  .tj-ghost:active, .tj-chip:active, .tj-card:active, .ghead:active, .segbtn:active, .zbtn:active, .zclose:active, .backbtn:active, .pcard:active { transform: none; }
}

}
</style>
