<script setup lang="ts">
// 图鉴主体 · 收纳版：分组手风琴默认收起；「人物」双栏目（名录 / 按等级陈列）；
// 陈列页境界架照外面的路子收放，AI 立了哪几档就自动出几架；点卡放大左右换人；点条目推入详情页
import { computed, ref, watch, type Component } from 'vue';
import {
  Activity, BookOpen, ClipboardList, Coins, Flag, Gem, Layers, MapPin, MountainSnow,
  ChevronRight, Orbit, Package, PawPrint, Pill, ScrollText, Search, Shapes, Sword, User,
} from 'lucide-vue-next';
import type { GameState } from '../types';
import { EV_KIND_LABELS, expandEntityTerm } from '../core/eventLog';
import {
  TUJIAN_CATEGORIES, findGrade, kindToCategory, knownCharacterCoreRows, matchesTujianEntry, type TujianRelation,
  type TujianRegistry, type TujianEntry, type TujianGrade,
} from '../core/tujian';

import { chapterRangeLabel, readChapters } from '../core/chapters';

const props = defineProps<{ state: GameState }>();
const chapterTurns = computed(() => readChapters(props.state).turns);

const query = ref('');
const q = computed(() => query.value.trim());

const reg = computed<TujianRegistry>(() => props.state.tujian || { ladders: {}, entries: {} });

const kindIcons = new Map<string, Component>([
  ['宗门', MountainSnow], ['人物', User], ['物品', Package], ['货币', Coins], ['其他', Shapes],
  ['丹药', Pill], ['法宝', Gem], ['剑', Sword], ['阵法', Orbit], ['功法', BookOpen],
  ['符箓', ScrollText], ['灵兽', PawPrint], ['材料', Layers], ['地点', MapPin], ['势力', Flag],
  ['状态', Activity], ['任务', ClipboardList],
]);

function iconOf(kind: string): Component {
  return kindIcons.get(kind) ?? Shapes;
}

function hitEntry(e: TujianEntry): boolean {
  return matchesTujianEntry(e, q.value);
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
    const entries = Object.values(reg.value.entries).filter(e => kindToCategory(e.kind) === cat && onShelf(e));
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

const isEmpty = computed(() => !Object.keys(reg.value.ladders).length && !Object.keys(reg.value.entries).length);
const totalCount = computed(() => Object.values(reg.value.entries).filter(e => !e.archived).length);
const archivedCount = computed(() => Object.values(reg.value.entries).filter(e => e.archived).length);

/* ---------- 分类筛选 · 卡片网格 ---------- */
const activeCat = ref<string>('全部');
const catOrder = TUJIAN_CATEGORIES as readonly string[];

const picked = computed<TujianEntry[]>(() => {
  const list = Object.values(reg.value.entries).filter(onShelf);
  const scoped = activeCat.value === '全部' ? list : list.filter(e => kindToCategory(e.kind) === activeCat.value);
  return scoped.sort((a, b) => {
    const ca = catOrder.indexOf(kindToCategory(a.kind));
    const cb = catOrder.indexOf(kindToCategory(b.kind));
    if (ca !== cb) return ca - cb;
    const ra = gradeOf(a).rank, rb = gradeOf(b).rank;
    if (ra !== rb) return rb - ra;
    return a.name.localeCompare(b.name, 'zh');
  });
});

function catCount(cat: string): number {
  const list = Object.values(reg.value.entries).filter(onShelf);
  return cat === '全部' ? list.length : list.filter(e => kindToCategory(e.kind) === cat).length;
}
const chips = computed<string[]>(() => ['全部', ...catOrder.filter(cat => catCount(cat) > 0)]);
const recordedAll = computed(() => Object.values(reg.value.entries).filter(e => !e.archived).length);

function sealChar(e: TujianEntry): string {
  return (e.name || '录').trim().slice(0, 1);
}

function recordedIn(e: TujianEntry): number {
  const cat = kindToCategory(e.kind);
  return Object.values(reg.value.entries).filter(x => !x.archived && kindToCategory(x.kind) === cat).length;
}
function openDetail(e: TujianEntry) { detail.value = e; flipped.value = false; }
const hasPeople = computed(() => catCount('人物') > 0);


const openMap = ref<Record<string, boolean>>({});
function toggleGroup(key: string) { openMap.value[key] = !openMap.value[key]; }
function groupOpen(shelf: Shelf): boolean {
  if (q.value) return shelf.rows.length > 0;
  return !!openMap.value[shelf.cat];
}

/* ---------- 人物双栏目 ---------- */
const showGallery = ref(false);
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
const knownCore = computed(() => detail.value ? knownCharacterCoreRows(reg.value.entries[detail.value.name] ?? detail.value) : []);
const flipped = ref(false);
const brief = computed(() => briefOf(detail.value as TujianEntry));
const personDetail = computed(() => {
  const entry = detail.value;
  if (!entry || kindToCategory(entry.kind) !== '人物') return null;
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
    grade: findGrade(reg.value, '人物', entry.grade),
    relations: (props.state.dash?.people || []).filter(person => matches(person.name)),
    events: events.reverse(), statuses, tasks, relatedEntries,
  };
});
function briefOf(e: TujianEntry): string {
  const i = e.desc.indexOf('。');
  return i > 0 ? e.desc.slice(0, i + 1) : e.desc;
}
function gradeOf(e: TujianEntry): TujianGrade {
  const cat = kindToCategory(e.kind);
  const ladder = reg.value.ladders[cat] || [];
  return ladder.find(g => e.grade === g.name || e.grade.startsWith(g.name + '·'))
    || { name: e.grade, rank: 0, color: '#a9a59b' };
}
function unitOf(cat: string): string {
  return cat === '人物' ? '位' : cat === '物品' ? '件' : '条';
}

watch(() => props.state, () => {
  showGallery.value = false; detail.value = null; zoomIdx.value = -1; flipped.value = false;
});
</script>

<template>
  <div class="tj-board">
    <header class="tj-head">
      <div class="tj-head-main">
        <h2 class="tj-title">图鉴</h2>
        <p class="tj-sub">万象有名，所见皆可录</p>
      </div>
      <div v-if="!isEmpty" class="tj-head-actions">
        <button v-if="archivedCount" type="button" class="tj-ghost" :class="{ on: showArchived }" :aria-pressed="showArchived" @click="showArchived = !showArchived">
          归档 {{ archivedCount }}
        </button>
        <button v-if="hasPeople" type="button" class="tj-ghost" @click="showGallery = true">
          <Layers aria-hidden="true" />按等级陈列
        </button>
      </div>
    </header>
    <template v-if="!isEmpty">
      <div class="tujian-search">
        <label class="more-search tj-search">
          <Search class="more-search-icon" aria-hidden="true" />
          <input v-model="query" type="search" placeholder="寻一处山川，或一个人名" aria-label="搜索图鉴" />
        </label>
        <span class="tj-search-hint" aria-hidden="true">搜名、别名、释义</span>
      </div>

      <nav class="tj-chips" aria-label="图鉴分类">
        <button v-for="cat in chips" :key="cat" type="button" class="tj-chip" :class="{ on: activeCat === cat }" :aria-pressed="activeCat === cat" @click="activeCat = cat">
          <span class="tj-chip-name">{{ cat }}</span>
          <span class="tj-chip-num">{{ catCount(cat) }}</span>
        </button>
      </nav>

      <div class="tj-body">
        <div class="tj-scroll">
          <div v-if="picked.length" class="tj-grid">
            <article v-for="(e, i) in picked" :key="e.name" class="tj-card" :class="{ archived: e.archived }" @click="openDetail(e)">
              <div class="tj-art" :class="{ 'has-image': !!e.image }">
                <img v-if="e.image" class="tj-img" :src="e.image" alt="" loading="lazy" decoding="async">
                <span v-else class="tj-glyph" aria-hidden="true">{{ sealChar(e) }}</span>
                <span class="tj-plate" aria-hidden="true"></span>
                <span class="tj-wash" aria-hidden="true"></span>
                <span class="tj-index" aria-hidden="true">{{ String(i + 1).padStart(2, '0') }}</span>
              </div>
              <div class="tj-copy">
                <div class="tj-name-row">
                  <span class="tj-seal" aria-hidden="true"><i>{{ sealChar(e) }}</i></span>
                  <h3 class="tj-name">{{ e.name }}</h3>
                </div>
                <p class="tj-meta"><span>{{ kindToCategory(e.kind) }}</span><span class="tj-dot">·</span><span>已录 {{ recordedIn(e) }}</span></p>
                <p class="tj-desc">{{ briefOf(e) }}</p>
                <div class="tj-foot">
                  <span class="tj-more">展卷详阅</span>
                  <ChevronRight class="tj-arrow" aria-hidden="true" />
                </div>
              </div>
            </article>
          </div>
          <div v-else class="tj-none">
            <p class="tj-none-title">这一架还空着</p>
            <p class="tj-none-hint">{{ q ? '换个名字再寻一回。' : '等主持提到，自会入录。' }}</p>
          </div>

          <p class="tj-footnote">已录 {{ recordedAll }} 项 · 仍在生长</p>
        </div>

        <!-- 人物 · 按等级陈列（推入） -->
        <div class="tj-gallery" :class="{ open: showGallery }">
          <div class="tj-panel-head">
            <button type="button" class="backbtn" aria-label="返回名录" @click="showGallery = false">‹</button>
            <div class="tj-panel-title">人物 · 按等级</div>
            <div class="tj-panel-spacer"></div>
          </div>
          <div class="tj-gal-scroll">
            <section v-for="row in (personShelf?.rows || [])" :key="row.grade.name" class="tj-group" :class="{ closed: !galOpen(row) }">
              <button type="button" class="ghead" @click="toggleGal(row)">
                <span class="gl">
                  <span class="gname">{{ row.grade.name }}</span>
                  <span class="gcount">{{ row.entries.length }} 位</span>
                </span>
                <span class="chev">▾</span>
              </button>
              <div class="gbody"><div class="ginner">
                <div class="card-grid">
                  <div v-for="e in row.entries" :key="e.name" class="pcard" @click="zoomIdx = persons.indexOf(e)">
                    <div class="pc-art" :class="{ 'has-image': !!e.image }" aria-hidden="true">
                      <img v-if="e.image" class="pc-img" :src="e.image" alt="" loading="lazy" decoding="async">
                      <component v-else :is="iconOf(e.kind)" class="pc-placeholder" />
                    </div>
                    <div class="pc-caption">
                      <component v-if="e.image" :is="iconOf(e.kind)" class="pc-kind" :size="15" :stroke-width="1.7" aria-hidden="true" />
                      <span class="pc-nm">{{ e.name }}</span>
                      <span class="grade" :style="{ '--gc': row.grade.color }">{{ e.grade }}</span>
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
              <div class="pc-art" :class="{ 'has-image': !!zoomEntry.image }" aria-hidden="true">
                <img v-if="zoomEntry.image" class="pc-img" :src="zoomEntry.image" alt="">
                <component v-else :is="iconOf(zoomEntry.kind)" class="pc-placeholder" />
              </div>
              <div class="pc-caption">
                <component v-if="zoomEntry.image" :is="iconOf(zoomEntry.kind)" class="pc-kind" :size="15" :stroke-width="1.7" aria-hidden="true" />
                <span class="pc-nm">{{ zoomEntry.name }}</span>
                <span class="grade-lg" :style="{ '--gc': gradeOf(zoomEntry).color }">{{ zoomEntry.grade }}</span>
                <span class="brief">{{ briefOf(zoomEntry) }}</span>
              </div>
            </div>
            <button type="button" class="zbtn next" aria-label="下一位" @click="stepZoom(1)">›</button>
            <div class="zhint">左右切换 · ✕ 收回</div>
          </div>
        </div>

        <!-- 详情页（推入） -->
        <div class="tj-detail" :class="{ open: !!detail }">
          <template v-if="detail">
            <div class="tj-panel-head">
              <button type="button" class="backbtn" aria-label="返回图鉴" @click="detail = null">‹</button>
              <div class="tj-panel-title">{{ detail.name }}</div>
              <div class="tj-panel-spacer"></div>
            </div>
            <div class="tj-detail-scroll">
              <div class="flip" :class="{ on: flipped }" role="button" tabindex="0" aria-label="条目卡"
                @click="flipped = !flipped" @keydown.enter="flipped = !flipped">
                <div class="flip-inner">
                  <div class="face front">
                    <div class="pc-art" :class="{ 'has-image': !!detail.image }" aria-hidden="true">
                      <img v-if="detail.image" class="pc-img" :src="detail.image" alt="">
                      <component v-else :is="iconOf(detail.kind)" class="pc-placeholder" />
                      <span class="face-kicker">{{ detail.kind }}</span>
                    </div>
                    <div class="face-body">
                      <div class="face-name-row">
                        <span class="face-seal" aria-hidden="true">{{ detail.name.slice(0, 1) }}</span>
                        <span class="face-name">{{ detail.name }}</span>
                        <span class="grade-lg" :style="{ '--gc': gradeOf(detail).color }">{{ detail.grade }}</span>
                      </div>
                      <p class="face-brief">{{ brief }}</p>
                      <span class="face-hint">轻按展卷</span>
                    </div>
                  </div>
                  <div class="face back">
                    <div class="face-kicker back-kicker">卷末 · 记述</div>
                    <p class="desc">{{ detail.desc }}</p>
                    <span class="face-hint">再按合卷</span>
                  </div>
                </div>
              </div>
              <div class="dcat">{{ detail.kind }}<template v-if="detail.aliases?.length"> · 别名 {{ detail.aliases.join(' · ') }}</template></div>
              <div v-if="detail.stats?.length" class="dstats">
                <div v-for="[k, v] in detail.stats" :key="k" class="dstat-row">
                  <span class="dk">{{ k }}</span>
                  <span class="dv">{{ typeof v === 'object' ? (v as any).value ?? (v as any).level : v }}</span>
                </div>
              </div>
              <p v-if="detail.quote" class="dquote">{{ detail.quote }}</p>
              <p v-if="detail.note" class="dnote">{{ detail.note }}</p>
              <div v-if="personDetail" class="tj-person-record">
                <section>
                  <h3>品阶</h3>
                  <p>{{ detail.grade }}</p>
                  <p v-if="personDetail.grade?.desc" class="record-meta">{{ personDetail.grade.desc }}</p>
                  <p v-if="detail.tags?.length" class="record-meta">{{ detail.tags.join(' · ') }}</p>
                </section>
                <section v-if="knownCore.length">
                  <h3>内核</h3>
                  <p v-for="[label, value] in knownCore" :key="label + value">{{ label }}：{{ value }}</p>
                </section>
                <section v-if="personDetail.relations.length">
                  <h3>关系</h3>
                  <ul>
                    <li v-for="person in personDetail.relations" :key="person.name">
                      <p>{{ person.role || person.name }} <span class="record-meta">{{ person.val }} / 100</span></p>
                      <p v-if="person.note" class="record-meta">{{ person.note }}</p>
                    </li>
                  </ul>
                </section>
                <section v-if="personDetail.events.length">
                  <h3>剧情事件</h3>
                  <ul>
                    <li v-for="event in personDetail.events" :key="event.id">
                      <p class="record-meta">{{ chapterRangeLabel(event.interrupted ? undefined : chapterTurns.get(event.turn)) }} · {{ EV_KIND_LABELS[event.kind] || event.kind }}</p>
                      <p>{{ event.summary }}</p>
                    </li>
                  </ul>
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
                      <p><component :is="iconOf(entry.kind)" class="record-kind" :size="14" :stroke-width="1.7" aria-hidden="true" />{{ entry.name }} <span class="record-meta">{{ entry.kind }} · {{ entry.grade }}</span></p>
                      <p class="record-meta">{{ briefOf(entry) }}</p>
                    </li>
                  </ul>
                </section>
              </div>
            </div>
          </template>
        </div>
      </div>
    </template>
    <div v-else class="tj-empty">
      <span class="empty-seal" aria-hidden="true">录</span>
      <p class="empty-title">图鉴尚空</p>
      <p class="empty-hint">遇见的人物、地方与旧物，都会在此留下一笔。</p>
      <p class="empty-hint">续写入卷后，来处自会显影。</p>
    </div>
  </div>
</template>

<style scoped>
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
.ghead .gname { font-size: 13px; letter-spacing: .25em; color: var(--ink); font-weight: 600; }
.ghead .gcount { font-size: 10px; color: var(--muted); letter-spacing: .15em; }
.ghead .chev { font-size: 11px; color: var(--muted); transition: transform var(--dur-menu) var(--ease-out); }
.tj-group.closed .chev { transform: rotate(-90deg); }
.gbody { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--dur-modal) var(--ease-out); }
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
.it .n { display: block; font-size: 14px; color: var(--ink); letter-spacing: .1em; line-height: 1.4; }
.it .m {
  display: block; font-size: 10.5px; color: var(--muted); letter-spacing: .1em; line-height: 1.5;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.grade {
  font-size: 9.5px; letter-spacing: .12em; border-radius: 3px; padding: 1px 6px; flex-shrink: 0; white-space: nowrap;
  color: var(--gc, var(--muted)); border: 1px solid var(--gc, var(--muted));
  background: color-mix(in srgb, var(--gc, var(--muted)) 8%, transparent);
}
.item .go { font-size: 11px; color: var(--muted); }

/* 人物两个小栏目 */
.seg { display: flex; gap: 8px; padding: 10px 0 4px; }
.segbtn {
  flex: 1; border: 1px solid rgba(var(--line-rgb), .9); border-radius: 16px; background: transparent;
  padding: 6px 0; font: 12px/1.6 inherit; letter-spacing: .18em; color: var(--muted); cursor: pointer; transition: transform var(--dur-press) var(--ease-out);
}
.segbtn.on { color: var(--red-text); border-color: rgba(var(--red-rgb), .55); background: rgba(var(--red-rgb), .07); }

/* 人物大卡网格（底纹卡） */
.card-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; padding: 12px 0 6px; }
.pcard {
  cursor: pointer; transition: transform var(--dur-press) var(--ease-out); -webkit-tap-highlight-color: transparent;
}
.pcard:active { transform: scale(.97); }
/* 按压：统一缩到 0.97（.pcard 已有 :active，见上） */
.tj-ghost:active, .tj-chip:active, .tj-card:active, .ghead:active, .segbtn:active, .zbtn:active, .zclose:active, .backbtn:active { transform: scale(.97); }
.pcard, .zoom-card, .face.front {
  min-width: 0; display: flex; flex-direction: column; align-items: stretch; justify-content: flex-start;
  gap: 0; padding: 0; text-align: center; overflow: hidden;
  border: 1px solid rgba(var(--line-rgb), .9); border-radius: 8px; background: var(--surface);
  box-shadow: 0 1px 3px rgba(var(--ink-rgb), .08);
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
  display: none; flex-direction: column; align-items: center; justify-content: center; gap: 12px;
}
.zoomlayer.open { display: flex; }
.zoom-card {
  position: relative; width: 220px; max-width: calc(100% - 100px); max-height: calc(100% - 52px);
  overflow-y: auto; scrollbar-width: none;
  box-shadow: 0 10px 26px rgba(var(--ink-rgb), .18); animation: zslideL var(--dur-menu) var(--ease-out);
}
@keyframes zslideL { from { transform: translateX(26px) scale(.95); opacity: 0; } to { transform: none; opacity: 1; } }
.zoom-card .pc-nm { font-size: 16px; }
.zoom-card .pc-caption { height: 132px; }
.grade-lg {
  font-size: 10.5px; letter-spacing: .15em; border-radius: 3px; padding: 1px 8px;
  color: var(--gc, var(--muted)); border: 1px solid var(--gc, var(--muted));
  background: color-mix(in srgb, var(--gc, var(--muted)) 8%, transparent);
}
.brief { font-size: 11px; line-height: 1.75; color: var(--text-2); }
.zbtn {
  position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%;
  border: 1px solid rgba(var(--line-rgb), .9); background: rgba(var(--paper-rgb), .92);
  font-size: 17px; color: var(--ink); cursor: pointer; z-index: 2; transition: transform var(--dur-press) var(--ease-out);
}
.zbtn.prev { left: 12px; }
.zbtn.next { right: 12px; }
.zclose {
  position: absolute; top: 12px; right: 12px; width: 44px; height: 44px; border-radius: 50%;
  border: 1px solid rgba(var(--line-rgb), .9); background: transparent; font-size: 13px; color: var(--muted); cursor: pointer; transition: transform var(--dur-press) var(--ease-out);
}
.zhint { font-size: 10px; letter-spacing: .18em; color: var(--muted); }

/* 推入面板（陈列页 / 详情页）共用 */
.tj-gallery, .tj-detail {
  position: absolute; inset: 0; z-index: 4; background: var(--paper);
  display: flex; flex-direction: column;
  transform: translateX(100%); transition: transform var(--dur-modal) var(--ease-out); visibility: hidden;
}
.tj-gallery.open, .tj-detail.open { transform: translateX(0); visibility: visible; }
.tj-panel-head {
  flex: none; display: flex; align-items: center; justify-content: space-between;
  padding: var(--sp-2) var(--sp-3); border-bottom: 1px solid var(--grey-1);
}
.tj-panel-title { font-size: var(--fs-14); letter-spacing: .2em; color: var(--grey-9); }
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
  transform-style: preserve-3d; transition: transform var(--dur-modal) var(--ease-out);
}
.flip.on .flip-inner { transform: rotateY(180deg); }
.face {
  position: absolute; inset: 0; backface-visibility: hidden; -webkit-backface-visibility: hidden;
  display: flex; flex-direction: column; overflow: hidden;
  border: 1px solid color-mix(in srgb, var(--line) 82%, transparent); border-radius: 10px;
  background: var(--surface); box-shadow: 0 12px 30px -22px rgba(var(--ink-rgb), .5);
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
  font: 10px/1.6 var(--sans, ui-sans-serif); letter-spacing: .2em;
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
  font: 10px/1 var(--sans, ui-sans-serif); letter-spacing: .24em;
  color: color-mix(in srgb, var(--muted) 76%, transparent);
}
.face .desc {
  flex: 1; min-height: 0; overflow-y: auto; overflow-wrap: anywhere;
  margin: 0; font: 12.5px/1.95 var(--serif, "Noto Serif SC", serif); letter-spacing: .04em;
  color: var(--ink); text-align: justify; text-indent: 2em;
}
.tip-hint { display: none; }
.dcat { margin-top: 14px; font-size: 10.5px; letter-spacing: .2em; color: var(--muted); text-align: center; }
.dstats { margin-top: 14px; border-top: .5px solid rgba(var(--line-rgb), .8); padding-top: 8px; }
.dstat-row { display: flex; justify-content: space-between; gap: var(--sp-3); font-size: var(--fs-14); line-height: 2; }
.dstat-row .dk { color: var(--grey-7); letter-spacing: .06em; }
.dstat-row .dv { color: var(--grey-9); font-variant-numeric: tabular-nums; text-align: right; }
.dquote { margin: 12px 0 0; font: 13px/1.7 "Noto Serif SC", serif; color: var(--text-2); letter-spacing: .1em; text-align: center; }
.dnote { margin: 8px 0 0; font-size: 11px; color: var(--muted); text-align: center; }
.tj-person-record { margin: var(--sp-4) auto 0; max-width: 36rem; color: var(--grey-9); overflow-wrap: anywhere; }
.tj-person-record section { border-top: 1px solid var(--grey-1); padding: var(--sp-3) var(--sp-1); }
.tj-person-record h3 { margin: 0 0 var(--sp-1); font-size: var(--fs-14); font-weight: 600; }
.tj-person-record ul { display: grid; gap: var(--sp-2); list-style: none; margin: 0; padding: 0; }
.tj-person-record p { margin: 0; font-size: var(--fs-14); line-height: 1.65; }
.record-kind { display: inline-block; margin-inline-end: 6px; vertical-align: -2px; }
.tj-person-record .record-meta { color: var(--grey-7); font-size: var(--fs-12); }

.tujian-none { margin: var(--sp-2) var(--sp-1); font-size: var(--fs-12); color: var(--grey-7); }
.tujian-search { flex: none; margin: 0 0 var(--sp-2); display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-1); }
.tj-search { flex: 1; margin: 0; }
.tj-archbtn { flex: none; }

/* ===== 图鉴 · 收录页（卡片网格） ===== */
.tj-head { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--sp-4); padding: calc(var(--sp-4) + var(--safe-top)) var(--sp-1) 0; }
.tj-title { margin: 0; font: 400 var(--fs-20)/1.3 var(--serif, "Noto Serif SC", serif); letter-spacing: .16em; color: var(--grey-9); }
.tj-sub { margin: var(--sp-1) 0 0; font-size: var(--fs-12); letter-spacing: .14em; color: color-mix(in srgb, var(--muted) 88%, transparent); }
.tj-head-actions { display: flex; align-items: center; gap: var(--sp-2); }
.tj-ghost { display: inline-flex; align-items: center; gap: var(--sp-1); height: 44px; padding: 0 var(--sp-3); border-radius: 4px; border: 1px solid color-mix(in srgb, var(--line) 80%, transparent); background: transparent; font: var(--fs-12)/1 var(--sans, ui-sans-serif); letter-spacing: .1em; color: var(--grey-7); cursor: pointer; transition: color .16s ease, border-color .16s ease, background-color .16s ease, transform var(--dur-press) var(--ease-out); }
.tj-ghost svg { width: 14px; height: 14px; stroke-width: 1.6; }
.tj-ghost:hover { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 42%, transparent); }
.tj-ghost.on { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 48%, transparent); background: color-mix(in srgb, var(--accent) 6%, transparent); }

.tujian-search { display: flex; align-items: center; gap: var(--sp-3); padding: var(--sp-3) var(--sp-1) 0; }
.tj-search { flex: 1; min-width: 0; }
.tj-search-hint { flex: none; font: var(--fs-12)/1 var(--sans, ui-sans-serif); letter-spacing: .12em; color: color-mix(in srgb, var(--muted) 62%, transparent); }

.tj-chips { display: flex; flex-wrap: wrap; gap: var(--sp-2); padding: var(--sp-3) var(--sp-1) 0; }
.tj-chip { display: inline-flex; align-items: center; gap: var(--sp-1); height: 44px; padding: 0 var(--sp-3); border: 1px solid transparent; border-radius: 4px; background: transparent; font: var(--fs-14)/1 var(--sans, ui-sans-serif); letter-spacing: .1em; color: var(--grey-7); cursor: pointer; transition: color .16s ease, background-color .16s ease, border-color .16s ease, transform var(--dur-press) var(--ease-out); }
.tj-chip-num { font: var(--fs-12)/1 var(--num, ui-monospace); letter-spacing: .04em; color: color-mix(in srgb, var(--muted) 70%, transparent); }
.tj-chip:hover { color: var(--grey-9); background: color-mix(in srgb, var(--ink) 4%, transparent); }
.tj-chip.on { color: var(--accent); border-color: color-mix(in srgb, var(--accent) 34%, transparent); background: color-mix(in srgb, var(--accent) 6%, transparent); }
.tj-chip.on .tj-chip-num { color: color-mix(in srgb, var(--accent) 78%, transparent); }

.tj-body { margin-top: var(--sp-1); }
.tj-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--sp-3); padding: var(--sp-3) var(--sp-1) 0; }
.tj-card {
  display: flex; flex-direction: column; min-width: 0; overflow: hidden; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--line) 72%, transparent); border-radius: 8px;
  background: var(--surface); transition: transform var(--dur-pop) var(--ease-out), box-shadow var(--dur-pop) var(--ease-out), border-color var(--dur-pop) var(--ease-out), background-color var(--dur-pop) var(--ease-out);
}
.tj-card:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--accent) 30%, transparent); box-shadow: var(--sh-4); }
.tj-card.archived { opacity: .62; }
.tj-art { position: relative; display: grid; place-items: center; aspect-ratio: 16 / 9; overflow: hidden; background: linear-gradient(160deg, var(--paper) 0%, color-mix(in srgb, var(--paper) 62%, var(--surface)) 100%); }
.tj-glyph { font: 400 var(--fs-24)/1 var(--serif, "Noto Serif SC", serif); letter-spacing: 0; color: var(--grey-2); user-select: none; transform: translateY(-2px); }
.tj-art.has-image .tj-glyph, .tj-art.has-image .tj-index { display: none; }
.tj-art.has-image .tj-plate { border-color: color-mix(in srgb, var(--surface) 40%, transparent); }
.tj-plate { position: absolute; inset: 10px; border: 1px solid color-mix(in srgb, var(--line) 54%, transparent); border-radius: 3px; pointer-events: none; }
.tj-index { position: absolute; top: 15px; left: 16px; font: var(--fs-12)/1 var(--num, ui-monospace); letter-spacing: .1em; color: color-mix(in srgb, var(--muted) 66%, transparent); }
.tj-img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: center; }
.tj-art.has-image .tj-icon { display: none; }
.tj-wash { position: absolute; inset: 0; pointer-events: none; background: radial-gradient(120% 90% at 50% 0%, rgba(var(--paper-rgb), .34) 0%, rgba(var(--paper-rgb), .06) 46%, transparent 74%); }
.tj-art.has-image .tj-wash { background: linear-gradient(to top, color-mix(in srgb, var(--surface) 82%, transparent) 0%, transparent 34%), radial-gradient(120% 90% at 50% 10%, rgba(var(--paper-rgb), .18), transparent 60%); }
.tj-copy { display: flex; flex: 1; flex-direction: column; gap: var(--sp-1); padding: var(--sp-3) var(--sp-4) var(--sp-3); }
.tj-name-row { display: flex; align-items: center; gap: var(--sp-2); min-width: 0; }
.tj-seal { display: grid; place-items: center; flex: none; width: 26px; height: 26px; border: 1px solid color-mix(in srgb, var(--accent) 62%, transparent); border-radius: 2px; }
.tj-seal i { display: grid; place-items: center; width: 20px; height: 20px; border: 1px solid color-mix(in srgb, var(--accent) 34%, transparent); border-radius: 1px; font: normal var(--fs-12)/1 var(--serif, "Noto Serif SC", serif); color: var(--accent); }
.tj-name { margin: 0; min-width: 0; font: 400 var(--fs-16)/1.4 var(--serif, "Noto Serif SC", serif); letter-spacing: .06em; color: var(--grey-9); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tj-meta { margin: 0; display: flex; align-items: baseline; gap: var(--sp-1); font-size: var(--fs-12); letter-spacing: .1em; color: color-mix(in srgb, var(--muted) 90%, transparent); }
.tj-meta .tj-dot { opacity: .6; }
.tj-desc {
  margin: 0; font-size: var(--fs-12); line-height: 1.75; letter-spacing: .04em; color: color-mix(in srgb, var(--muted) 92%, transparent);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
}
.tj-foot { display: flex; align-items: center; justify-content: space-between; gap: var(--sp-2); margin-top: auto; padding-top: var(--sp-2); border-top: 1px solid color-mix(in srgb, var(--line) 62%, transparent); }
.tj-more { font-size: var(--fs-12); letter-spacing: .14em; color: color-mix(in srgb, var(--ink) 82%, transparent); }
.tj-arrow { width: 14px; height: 14px; stroke-width: 1.6; color: color-mix(in srgb, var(--muted) 80%, transparent); transition: transform var(--dur-pop) var(--ease-out), color var(--dur-pop) var(--ease-out); }
.tj-card:hover .tj-arrow { transform: translateX(3px); color: var(--accent); }
.tj-none { padding: var(--sp-8) 0 var(--sp-2); text-align: center; }
.tj-none-title { margin: 0; font: 400 var(--fs-14)/1.5 var(--serif, "Noto Serif SC", serif); letter-spacing: .18em; color: color-mix(in srgb, var(--ink) 82%, transparent); }
.tj-none-hint { margin: var(--sp-1) 0 0; font-size: var(--fs-12); letter-spacing: .1em; color: color-mix(in srgb, var(--muted) 82%, transparent); }
.tj-footnote { margin: var(--sp-6) 0 0; padding: var(--sp-3) var(--sp-1) 0; border-top: 1px solid color-mix(in srgb, var(--line) 52%, transparent); text-align: center; font: var(--fs-12)/1.6 var(--sans, ui-sans-serif); letter-spacing: .16em; color: color-mix(in srgb, var(--muted) 72%, transparent); }

@media (min-width: 900px) {
  .tj-head { padding-top: calc(var(--sp-6) + var(--safe-top)); }
  .tj-title { font-size: var(--fs-24); }
  .tj-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--sp-6); padding-top: var(--sp-4); }
  .tj-copy { padding: var(--sp-4) var(--sp-4) var(--sp-3); gap: var(--sp-2); }
  .tj-name { font-size: var(--fs-16); }
}
@media (max-width: 380px) {
  .tj-grid { grid-template-columns: minmax(0, 1fr); }
  .tj-search-hint { display: none; }
}

@media (max-width: 899px) {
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
</style>
