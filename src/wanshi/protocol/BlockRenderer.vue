<script setup lang="ts">
// 块渲染：按类型分发（静态块 + 选项卡 + 提议卡；表单块下一轮接入交互）
import { computed, nextTick, ref, useId } from 'vue';
import type { ChoiceSubmission, GameBlock, GameState } from '../types';
import Tooltip, { resolveGrade } from '../ui/Tooltip.vue';
import StatRadar from '../ui/StatRadar.vue';
import SpiritStone from '../ui/SpiritStone.vue';
import { spiritStoneSeed, type SpiritRootSelection } from './spiritRoot';
import { scanProse, parseProse } from './tujianScan';
import { registryGrades, entryToTip, findGrade, kindToCategory, type TujianRegistry, type TujianEntry } from '../core/tujian';
import { splitProse, createStreamSplitter } from '../ui/prose';
import { ttsReady, speakingId, speakTts, stopTts } from '../core/tts';
import { onBeforeUnmount, onUpdated } from 'vue';
import { playSound } from '../core/sound';
import { registrationNoticesEnabled } from '../ui/registrationNotices';

const props = defineProps<{ block: GameBlock; state: GameState; streaming?: boolean; spiritForm?: SpiritRootSelection; choiceActive?: boolean }>();
const isSpiritRoot = computed(() => props.spiritForm?.root === props.block);
const isSpiritCustom = computed(() => props.spiritForm?.custom === props.block);
const showCustomInput = computed(() => isSpiritRoot.value && props.spiritForm?.usesCustom && !props.spiritForm.custom);
const spiritControlId = useId();
const ttsId = useId();
onBeforeUnmount(() => { if (speakingId.value.startsWith(ttsId + ':')) stopTts(); });

/* P2-8：流式段落的文字变动是 characterData，zz 观察器已不再监听它；由本组件的 updated 钩子补触发，
   只扫本块内的段落（传根节点给 scanSoon，由 zz 侧按帧合并、按段收窄），不全量扫 .feed。
   首次挂载由 DOM 观察器的 childList 覆盖，这里只补更新。 */
const proseRoot = ref<HTMLElement | null>(null);
onUpdated(() => {
  if (props.block.type !== 'prose' || !proseRoot.value) return;
  const zz = (window as unknown as { __zzStyle?: { scanSoon?: (scope?: unknown) => void } }).__zzStyle;
  zz?.scanSoon?.(proseRoot.value);
});

/* —— 图鉴气泡：流式期间纯文本，收束/历史重建后先解析显式标记再过注册词条感应 —— */
const EMPTY_REG: TujianRegistry = { ladders: {}, entries: {} };
const gradeTable = computed(() => (props.state.tujian ? registryGrades(props.state.tujian) : undefined));
/* 小说级纯净排版：正文整块先智能分段，每段独立渲染；段内词条解析照旧 */
const streamSplitter = createStreamSplitter();
const proseParas = computed(() => {
  const text = (props.block as { text: string }).text || '';
  const paras = props.streaming ? streamSplitter(text) : splitProse(text);
  if (props.streaming) return paras.map(p => ({ text: p, segs: null as ReturnType<typeof parseProse> | null }));
  const reg = props.state.tujian || EMPTY_REG;
  const hasMark = /\{[^{}|]+\|[^{}]+\}/.test(text || '');
  const needScan = !!Object.keys(reg.entries).length || !!Object.keys(reg.ladders).length || hasMark;
  return paras.map(p => ({ text: p, segs: needScan ? parseProse(p, reg, mapGrade) : null }));
});
const tipGrades = gradeTable;
/* —— 图鉴详情卡（[卡片] 块）：按注册表实时解析；未收录给体面空态 —— */
const card = computed(() => {
  if (props.block.type !== 'card') return null;
  const reg = props.state.tujian || EMPTY_REG;
  const want = (props.block as { name: string }).name || '';
  const wN = want.replace(/\s+/g, '');
  const key = Object.keys(reg.entries).find(k => k === want || k.trim() === want || k.replace(/\s+/g, '') === wN);
  const e = key ? reg.entries[key] : null;
  if (!e) return { miss: want };
  const color = findGrade(reg, kindToCategory(e.kind), e.grade)?.color || '';
  return { entry: e, color, segs: parseProse(e.desc || '', reg, mapGrade) };
});
/* —— 图集轮播（[图集] 块）：按注册表实时解析，只出有图的条目；比例按图真实宽高自动认 —— */
const gallery = computed(() => {
  if (props.block.type !== 'gallery') return null;
  const reg = props.state.tujian || EMPTY_REG;
  const names = (props.block as { names: string[] }).names || [];
  const slides = names.map(want => {
    const wN = want.replace(/\s+/g, '');
    const key = Object.keys(reg.entries).find(k => k === want || k.trim() === want || k.replace(/\s+/g, '') === wN);
    const e = key ? reg.entries[key] : null;
    if (!e || !e.image) return null;
    const desc = (e.desc || '').replace(/\{([^{}|]+)\|[^{}]*\}/g, '$1').replace(/\s+/g, ' ').trim().slice(0, 60);
    return { image: e.image, title: e.name, description: desc };
  }).filter(Boolean) as { image: string; title: string; description: string }[];
  return { slides };
});
/* 轮播本块内的状态：当前页、每张图按真实宽高认出的比例 */
const galleryTrack = ref<HTMLElement | null>(null);
const galleryIndex = ref(0);
const galleryRatios = ref<Record<number, string>>({});
function galleryRatio(w: number, h: number): string {
  const r = w / h;
  if (r > 1.2) return 'landscape';
  if (r < 0.6) return 'portrait-tall';
  if (r < 0.85) return 'portrait';
  return 'square';
}
function setGalleryRatio(i: number, img: unknown) {
  const el = img as HTMLImageElement | null;
  if (!el || !el.naturalWidth || !el.naturalHeight) return;
  const r = galleryRatio(el.naturalWidth, el.naturalHeight);
  if (galleryRatios.value[i] !== r) galleryRatios.value[i] = r;
}
function onGalleryImgLoad(i: number, ev: Event) { setGalleryRatio(i, ev.target as HTMLImageElement); }
function galleryScrollTo(index: number) {
  const track = galleryTrack.value;
  if (!track) return;
  const target = track.children[index] as HTMLElement;
  if (!target) return;
  track.scrollTo({ left: target.offsetLeft - track.offsetLeft, behavior: 'smooth' });
  galleryIndex.value = index;
}
function galleryUpdateIndex() {
  const track = galleryTrack.value;
  if (!track) return;
  const children = Array.from(track.children) as HTMLElement[];
  const center = track.scrollLeft;
  let nearest = 0, distance = Infinity;
  children.forEach((item, index) => {
    const d = Math.abs(item.offsetLeft - center);
    if (d < distance) { distance = d; nearest = index; }
  });
  galleryIndex.value = nearest;
}
/* 标记里的品级写法 → 档位颜色（详情卡内高亮用） */
function gradeColor(g: string): string {
  const reg = props.state.tujian;
  if (!reg) return '';
  for (const c of Object.keys(reg.ladders)) { const hit = reg.ladders[c].find(x => x.name === g); if (hit) return hit.color; }
  return '';
}
/* 详情卡属性值 → 文字：文字原样，层数/刻度拼「当前 / 上限」 */
function statText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string' || typeof v === 'number') return String(v);
  if (Array.isArray(v)) return v.join('、');
  const o = v as Record<string, unknown>;
  if (o.level != null) return String(o.level) + (o.max != null ? ' / ' + o.max : '');
  if (o.value != null) return String(o.value) + (o.max != null ? ' / ' + o.max : '');
  return JSON.stringify(v);
}
/* 标记里的品级写法 → 规范化写法：resolveGrade 认得就原样放行；
   认不出再查注册表档位名兜底（如旧写法按 label 命中），仍不行返回 null 当纯文本。 */
function mapGrade(g: string): string | null {
  if (resolveGrade(g, gradeTable.value as never)) return g;
  const tiers = gradeTable.value?.tiers as { key?: unknown; label?: unknown }[] | undefined;
  if (Array.isArray(tiers) && tiers.some(t => t && (t.key === g || t.label === g))) return g;
  return null;
}

const emit = defineEmits<{
  (e: 'send', text: string): void;
  (e: 'choice', text: string, submission: ChoiceSubmission): void;
  (e: 'finalize', block: GameBlock): void;
}>();

/* —— 五维雷达图（终局）：共用 StatRadar（A05 抽取） —— */

/* —— 选项卡交互 —— */
const CN_NUM = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const freeInput = ref<HTMLInputElement | null>(null);
const openItem = computed(() => props.block.type === 'choices' ? props.block.items.find(item => item.opens) : undefined);
function focusFree() {
  nextTick(() => freeInput.value?.focus());
}

const openChoiceTitle = computed(() => props.block.type === 'choices' ? props.block.items.find(item => item.opens)?.title : undefined);
const choicePlaceholder = computed(() => {
  const title = openChoiceTitle.value;
  return title === '另作打算' ? '另作打算…' : title || '补充说明（可留空）';
});
function toggleChoice(i: number) {
  const b = props.block as Extract<GameBlock, { type: 'choices' }>;
  if (b.done) return;
  const at = b.picked.indexOf(i);
  if (at >= 0) b.picked.splice(at, 1);
  else { b.picked.push(i); playSound('select'); }
}
function commitChoices() {
  const b = props.block as Extract<GameBlock, { type: 'choices' }>;
  if (b.done || (props.state.phase === 'life' && !props.choiceActive)) return;
  const on = b.picked.map(i => b.items[i]?.title).filter(Boolean);
  const v = b.freeText.trim();
  const title = openChoiceTitle.value || '自由输入';
  const text = [on.join('；'), v && `【输入】${title}：${v}`].filter(Boolean).join('\n')
    || `【输入】${title}：（留空，由你酌情安排）`;
  b.done = true; b.sent = text;
  if (props.state.phase !== 'life') { emit('send', text); return; }
  const selected = b.picked.flatMap(index => {
    const item = b.items[index];
    return item && !item.opens ? [{ title: item.title, detail: item.detail }] : [];
  });
  emit('choice', text, { selected, freeText: v, advanceOnly: !selected.length && !v });
}

/* —— 表单块交互（作答写进 payload，收集逻辑在 forms.ts，对齐 v59 _collect） —— */
type FormBlockT = Extract<GameBlock, { type: 'form' }>;
const fb = computed(() => props.block as FormBlockT);

function submitForm(text: string) {
  const b = fb.value;
  if (b.done) return;
  b.done = true;
  emit('send', text);
}
function submitInput() {
  const b = fb.value;
  if (b.done || isSpiritCustom.value) return;
  const v = (b.payload.val || '').trim();
  submitForm(v ? `【输入】${b.title}：${v}` : `【输入】${b.title}：（留空，由你酌情安排）`);
}
function toggleMchoice(opt: string) {
  const b = fb.value;
  if (b.done) return;
  const picked: string[] = b.payload.picked || (b.payload.picked = []);
  const at = picked.indexOf(opt);
  if (at >= 0) picked.splice(at, 1);
  else { picked.push(opt); playSound('select'); }
}
function pickItem(it: { name: string; qty: number }) {
  const b = fb.value;
  if (b.done) return;
  b.payload.picked = it;
}
function pickStage(opt: string) {
  const b = fb.value;
  if (b.done) return;
  const step = b.payload.step || 0;
  const answers: (string | null)[] = b.payload.answers || (b.payload.answers = []);
  if (answers[step] === opt) return;
  answers[step] = opt;
  playSound('select');
}
function stageNext() {
  const b = fb.value;
  if (b.done) return;
  const step = b.payload.step || 0;
  const answers: (string | null)[] = b.payload.answers || (b.payload.answers = []);
  if (!answers[step]) return;
  if (step < b.payload.steps.length - 1) { b.payload.step = step + 1; return; }
  const parts = b.payload.steps.map((st: { q: string }, i: number) => `${st.q}→${answers[i]}`);
  submitForm(`【抉择】${b.title}：${parts.join('；')}`);
}
function stageBack() {
  const b = fb.value;
  if (b.done) return;
  const step = b.payload.step || 0;
  if (step > 0) b.payload.step = step - 1;
}

// 滑块/抉择等需要默认字段，渲染前补齐（幂等）
{
  const b = props.block;
  if (b.type === 'form') {
    if (b.kind === 'mchoice' && !b.payload.picked) b.payload.picked = [];
    if (b.kind === 'staged') {
      if (!b.payload.step) b.payload.step = 0;
      if (!b.payload.answers) b.payload.answers = b.payload.steps.map(() => null);
    }
  }
}
</script>

<template>
  <!-- 幕头 -->
  <div v-if="block.type === 'chapter'" class="chapter block">{{ block.title }}</div>

  <!-- 思考：雷总令完全不显示，解析保留、渲染整体移除，主持推演只在后台 -->

  <!-- 正文（非流式时按图鉴注册词条切段，命中段包气泡） -->
  <div v-else-if="block.type === 'prose'" class="prose block" ref="proseRoot"><template v-if="proseParas"><template v-for="(para, pi) in proseParas" :key="pi"><p class="prose-para"><template v-if="para.segs"><template v-for="(seg, i) in para.segs" :key="i"><Tooltip v-if="seg.entry" :content="entryToTip(seg.entry)" :grades="tipGrades">{{ seg.t }}</Tooltip><Tooltip v-else-if="seg.grade" :content="{ name: seg.t, grade: seg.grade }" :grades="tipGrades">{{ seg.t }}</Tooltip><span v-else-if="seg.color" :style="{ color: seg.color }">{{ seg.t }}</span><strong v-else-if="seg.bold">{{ seg.t }}</strong><template v-else>{{ seg.t }}</template></template></template><template v-else>{{ para.text }}</template><button v-if="ttsReady" type="button" class="tts-button" @click="speakTts(ttsId + ':' + pi, para.text)">{{ speakingId === ttsId + ':' + pi ? '停止' : '朗读' }}</button></p></template></template><template v-else>{{ block.text }}</template></div>

  <!-- 图鉴详情卡（[卡片] 块）：按注册表实时解析，未收录给体面空态 -->
  <div v-else-if="block.type === 'card'" class="tj-card block">
    <template v-if="card && card.entry">
      <div class="tj-card-head">
        <span class="tj-card-grade" :style="card.color ? { '--gc': card.color } : null">{{ card.entry.grade }}</span>
        <span class="tj-card-name">{{ card.entry.name }}</span>
        <span class="tj-card-kind">{{ card.entry.kind }}</span>
      </div>
      <p class="tj-card-desc"><template v-for="(seg, i) in card.segs" :key="i"><Tooltip v-if="seg.entry" :content="entryToTip(seg.entry)" :grades="tipGrades">{{ seg.t }}</Tooltip><span v-else-if="seg.grade" class="tj-card-hl" :style="gradeColor(seg.grade) ? { color: gradeColor(seg.grade) } : null">{{ seg.t }}</span><span v-else-if="seg.color" :style="{ color: seg.color }">{{ seg.t }}</span><strong v-else-if="seg.bold">{{ seg.t }}</strong><template v-else>{{ seg.t }}</template></template></p>
      <div v-if="card.entry.tags && card.entry.tags.length" class="tj-card-tags"><span v-for="tg in card.entry.tags" :key="tg" class="tj-card-tag">{{ tg }}</span></div>
      <div v-if="card.entry.stats && card.entry.stats.length" class="tj-card-stats"><div v-for="(s, i) in card.entry.stats" :key="i" class="tj-card-stat"><span class="tj-card-k">{{ s[0] }}</span><span class="tj-card-v">{{ statText(s[1]) }}</span></div></div>
      <div v-if="card.entry.quote" class="tj-card-quote">{{ card.entry.quote }}</div>
      <div v-if="card.entry.note" class="tj-card-note">{{ card.entry.note }}</div>
    </template>
    <div v-else class="tj-card-miss">图鉴未收录「{{ card?.miss || '' }}」——先注册才有卡可发</div>
  </div>

  <!-- 图集轮播（[图集] 块）：已注册条目的生图横滑展示，按图真实比例自适应 -->
  <div v-else-if="block.type === 'gallery'" class="gallery block">
    <template v-if="gallery && gallery.slides.length">
      <div class="gallery-header">
        <div>
          <h3>精选视觉素材</h3>
          <p>探索不同的视觉表达</p>
        </div>
        <div class="controls">
          <button type="button" :disabled="galleryIndex <= 0" @click="galleryScrollTo(galleryIndex - 1)">←</button>
          <button type="button" :disabled="galleryIndex >= gallery.slides.length - 1" @click="galleryScrollTo(galleryIndex + 1)">→</button>
        </div>
      </div>
      <div ref="galleryTrack" class="gallery-track" @scroll.passive="galleryUpdateIndex">
        <article v-for="(s, i) in gallery.slides" :key="s.title" class="gallery-slide" :class="'ratio-' + (galleryRatios[i] || 'landscape')">
          <div class="image-wrap">
            <img :src="s.image" :alt="s.title" loading="lazy" draggable="false" :ref="(el) => setGalleryRatio(i, el)" @load="onGalleryImgLoad(i, $event)" />
          </div>
          <div class="content">
            <h4>{{ s.title }}</h4>
            <p>{{ s.description }}</p>
          </div>
        </article>
      </div>
      <div class="gallery-footer">
        <div class="progress"><span :style="{ width: (100 / gallery.slides.length) + '%', transform: 'translateX(' + (galleryIndex * 100) + '%)' }" /></div>
        <span>{{ String(galleryIndex + 1).padStart(2, '0') }} / {{ String(gallery.slides.length).padStart(2, '0') }}</span>
      </div>
    </template>
    <div v-else class="gallery-empty">图还没生成好——生图完成后会显示在这里</div>
  </div>

  <!-- 状态结算 -->
  <div v-else-if="block.type === 'state'" class="state-note block">{{ block.text }}</div>
  <template v-else-if="block.type === 'registration'">
    <div v-if="registrationNoticesEnabled" class="registration-note state-note block">
      <span>已录 ·</span>
      <span v-if="block.character.length" class="registration-detail" :title="`名籍 ${block.character.join(' · ')}`">名籍 {{ block.character.join(' · ') }}</span>
      <span v-if="block.character.length && block.cultivation.length" aria-hidden="true">｜</span>
      <span v-if="block.cultivation.length" class="registration-detail" :title="`修行 ${block.cultivation.join(' · ')}`">修行 {{ block.cultivation.join(' · ') }}</span>
    </div>
  </template>

  <!-- 账目折叠组 -->
  <div v-else-if="block.type === 'ledger'" class="ledger-acc block" :class="{ open: block.open }">
    <button type="button" class="ledger-acc-head" @click="block.open = !block.open">
      <span class="ledger-acc-count">{{ block.mixed ? '本轮记录' : '账目' }} · {{ block.rows.length }} 条</span>
      <span class="chev">▾</span>
    </button>
    <div class="ledger-acc-body">
      <div v-for="(row, i) in block.rows" :key="i" class="ledger-row">{{ row }}</div>
    </div>
  </div>

  <!-- 错误 -->
  <div v-else-if="block.type === 'error'" class="error-note block">{{ block.text }}</div>

  <!-- 终局 -->
  <div v-else-if="block.type === 'ending'" class="ending block">
    <h2>{{ block.title }}</h2>
    <p>{{ block.verdict }}</p>
    <div class="radar-wrap">
      <StatRadar :stats="state.stats" />
    </div>
    <button type="button" class="home-btn primary restart-btn" @click="$emit('send', '【重新开始】')"><span>重新开始</span></button>
  </div>

  <!-- 状态变更提议卡 -->
  <div v-else-if="block.type === 'proposal'" class="proposal block" :class="{ 'form-done': block.done }">
    <div class="proposal-title">状态变更提议</div>
    <div class="proposal-list">
      <div v-for="(item, i) in block.text.split('·').map(x => x.trim()).filter(Boolean)" :key="i" class="proposal-item">{{ item }}</div>
    </div>
    <div v-if="block.note" class="proposal-note">{{ block.note }}</div>
    <div class="proposal-actions">
      <button type="button" class="home-btn primary" :disabled="block.done" @click="block.done = true; $emit('send', `【采纳】${block.text}`)"><span>采纳</span></button>
      <button type="button" class="home-btn" :disabled="block.done" @click="block.done = true; $emit('send', `【驳回】${block.text}（未采纳）`)"><span>驳回</span></button>
    </div>
  </div>

  <!-- 选项卡（多选 + 自由输入 + 下一步） -->
  <div v-else-if="block.type === 'choices'" class="choice-list block" :class="{ done: block.done }">
    <div class="choice-chips">
      <template v-for="(item, i) in block.items" :key="i">
        <button
          v-if="!item.opens" type="button" class="choice" :class="{ on: block.picked.includes(i) }"
          :style="{ '--i': i }" :title="item.detail" :disabled="block.done"
          @click="toggleChoice(i)"
        >
          <span class="choice-mark" aria-hidden="true">{{ CN_NUM[i] ?? i + 1 }}</span>
          <span class="choice-copy">
            <span class="choice-title">{{ item.title }}</span>
            <small v-if="item.detail" class="choice-desc">{{ item.detail }}</small>
          </span>
          <span class="choice-arrow" aria-hidden="true">→</span>
        </button>
      </template>
      <button
        v-if="openItem" type="button" class="choice choice-open" :disabled="block.done"
        @click="focusFree"
      >
        <span class="choice-mark" aria-hidden="true">笔</span>
        <span class="choice-copy">
          <span class="choice-title">{{ openItem.title }}</span>
          <small v-if="openItem.detail" class="choice-desc">{{ openItem.detail }}</small>
        </span>
        <span class="choice-arrow" aria-hidden="true">→</span>
      </button>
    </div>
    <div class="choice-foot">
      <input
        ref="freeInput"
        v-model="block.freeText" type="text" class="form-input choice-free"
        :placeholder="choicePlaceholder" :aria-label="openChoiceTitle || '补充说明'" :disabled="block.done"
      />
      <button type="button" class="choice-go" :disabled="block.done || (state.phase === 'life' && !choiceActive)" @click="commitChoices">下一步</button>
    </div>
  </div>

  <!-- 动态表格 -->
  <div v-else-if="block.type === 'dtable'" class="dtable block">
    <table>
      <tr v-if="block.head.length"><th v-for="(h, i) in block.head" :key="i">{{ h }}</th></tr>
      <tr v-for="(r, ri) in block.rows" :key="ri"><td v-for="(c, ci) in r" :key="ci">{{ c }}</td></tr>
    </table>
  </div>

  <!-- 表单块：按类型出完整交互 -->
  <div
    v-else-if="block.type === 'form'" v-show="!isSpiritCustom || spiritForm?.usesCustom"
    class="form-block block" :class="{ 'form-done': block.done }"
  >
    <SpiritStone v-if="isSpiritRoot && spiritForm" :label="spiritForm.label" :seed="spiritStoneSeed" />
    <template v-if="block.kind === 'mchoice'">
      <div class="form-title">{{ block.payload.title }}</div>
      <div class="chip-opts">
        <button v-for="opt in block.payload.options" :key="opt" type="button" class="chip-opt"
          :class="{ on: (block.payload.picked || []).includes(opt) }" :disabled="block.done"
          @click="toggleMchoice(opt)"><span>{{ opt }}</span></button>
      </div>
      <button type="button" class="form-submit" :disabled="block.done || !(block.payload.picked || []).length"
        @click="submitForm(`【多选】${block.title}：${(block.payload.picked || []).join('、')}`)"><span>确认选择</span></button>
    </template>

    <template v-else-if="block.kind === 'schoice'">
      <div v-if="!isSpiritRoot" class="form-title">{{ block.payload.title }}</div>
      <div class="form-opts" :class="{ 'spirit-root-options': isSpiritRoot }"
        :role="isSpiritRoot ? 'radiogroup' : undefined" :aria-label="isSpiritRoot ? '灵根' : undefined">
        <label v-for="opt in block.payload.options" :key="opt" class="form-opt" :class="{ on: block.payload.picked === opt }">
          <input type="radio" :name="isSpiritRoot ? spiritControlId : undefined" :value="opt" :disabled="block.done" :checked="block.payload.picked === opt" @change="block.payload.picked = opt" />
          <span>{{ opt }}</span>
        </label>
      </div>
      <button type="button" class="form-submit" :disabled="block.done || !block.payload.picked"
        @click="submitForm(`【单选】${block.title}：${block.payload.picked}`)"><span>确认</span></button>
    </template>

    <template v-else-if="block.kind === 'dropdown'">
      <div v-if="!isSpiritRoot" class="form-title">{{ block.payload.title }}</div>
      <select v-model="block.payload.val" class="form-select" :disabled="block.done" :aria-label="block.payload.title">
        <option value="" disabled>请选择</option>
        <option v-for="opt in block.payload.options" :key="opt" :value="opt">{{ opt }}</option>
      </select>
      <button type="button" class="form-submit" :disabled="block.done || !block.payload.val"
        @click="submitForm(`【下拉】${block.title}：${block.payload.val}`)"><span>确认</span></button>
    </template>

    <template v-else-if="block.kind === 'inputline'">
      <div class="form-title">{{ block.payload.title }}</div>
      <input v-model="block.payload.val" type="text" class="form-input"
        :placeholder="block.payload.ph || ''" :disabled="block.done"
        :aria-label="isSpiritCustom ? '自定义灵根名称' : undefined"
        :aria-invalid="isSpiritCustom ? !spiritForm?.label : undefined" @keydown.enter.prevent="submitInput" />
      <button type="button" class="form-submit" :disabled="block.done" @click="submitInput"><span>发送</span></button>
      <p v-if="isSpiritCustom && !spiritForm?.label" class="spirit-form-hint">填写自定义灵根名称后即可定命。</p>
      <div class="form-hint">可留空直接发送，由主持安排</div>
    </template>

    <template v-else-if="block.kind === 'sliderpick'">
      <div class="form-title">{{ block.payload.title }}</div>
      <div class="form-row">
        <input v-model.number="block.payload.val" type="range" class="form-slider" :min="block.payload.min"
          :max="block.payload.max" :step="block.payload.step" :disabled="block.done" />
        <span class="form-val">{{ block.payload.val }}</span>
      </div>
      <button type="button" class="form-submit" :disabled="block.done"
        @click="submitForm(`【滑块】${block.title}：${block.payload.val}`)"><span>确认</span></button>
    </template>

    <template v-else-if="block.kind === 'actionbtn'">
      <button type="button" class="home-btn primary block" :disabled="block.done"
        @click="block.done = true; $emit('send', block.payload.send || block.payload.label || '继续')"><span>{{ block.payload.label || '继续' }}</span></button>
    </template>

    <template v-else-if="block.kind === 'finalize'">
      <button type="button" class="home-btn primary block finalize-btn" :disabled="block.done || !!spiritForm && !spiritForm.label" @click="$emit('finalize', block)"><span>{{ block.payload.label || '落笔定命' }}</span></button>
    </template>

    <template v-else-if="block.kind === 'inventory'">
      <div class="form-title">{{ block.payload.title || '行囊' }}</div>
      <div class="form-opts">
        <div v-for="(it, i) in block.payload.items" :key="i" class="inv-item" :class="{ on: block.payload.picked === it }"
          @click="pickItem(it)">
          <span class="inv-name">{{ it.name }}<span v-if="it.desc" class="inv-desc">{{ it.desc }}</span></span>
          <span class="inv-qty">×{{ it.qty }}</span>
        </div>
      </div>
      <button type="button" class="form-submit" :disabled="block.done || !block.payload.picked"
        @click="submitForm(`【背包】${block.title ? block.title + '：' : ''}${block.payload.picked.name} ×${block.payload.picked.qty}`)"><span>取出</span></button>
    </template>

    <template v-else-if="block.kind === 'staged'">
      <div class="form-title">{{ block.payload.title || '抉择' }}</div>
      <div class="stage-prog">第 {{ (block.payload.step || 0) + 1 }} 步 · 共 {{ block.payload.steps.length }} 步</div>
      <div class="stage-q">{{ block.payload.steps[block.payload.step || 0].q }}</div>
      <div class="stage-opts">
        <button v-for="opt in block.payload.steps[block.payload.step || 0].opts" :key="opt" type="button" class="stage-opt"
          :class="{ on: (block.payload.answers || [])[block.payload.step || 0] === opt }" :disabled="block.done"
          @click="pickStage(opt)"><span>{{ opt }}</span></button>
      </div>
      <div class="stage-recap">
        <span v-for="(a, i) in block.payload.answers || []" :key="i" v-show="a">{{ block.payload.steps[i].q }}→{{ a }}</span>
      </div>
      <button type="button" class="stage-back" @click="stageBack">← 上一步</button>
      <button type="button" class="form-submit" :disabled="block.done || !(block.payload.answers || [])[block.payload.step || 0]"
        @click="stageNext"><span>{{ (block.payload.step || 0) === block.payload.steps.length - 1 ? '确认提交' : '下一步' }}</span></button>
    </template>

    <template v-else-if="block.kind === 'relations'">
      <div class="form-title">人物关系</div>
      <div class="attr-rows">
        <div v-for="(p, i) in block.payload" :key="i" class="rel-row">
          <div class="rel-head">
            <span class="rel-name">{{ p.name }}</span>
            <span class="rel-role">{{ p.role }}</span>
            <span class="rel-meter"><i class="rel-fill" :style="{ width: p.val + '%' }"></i></span>
          </div>
          <div v-if="p.note" class="rel-note">{{ p.note }}</div>
        </div>
      </div>
    </template>

    <template v-else-if="block.kind === 'quests'">
      <div class="form-title">任务</div>
      <div class="attr-rows">
        <div v-for="(q, i) in block.payload" :key="i" class="quest-row">
          <span class="quest-mark" :style="{ '--qc': q.status.startsWith('完成') ? 'var(--green)' : q.status.startsWith('失') ? 'var(--red)' : 'var(--amber)' }"></span>
          <span class="quest-copy">
            <span class="quest-title">{{ q.name }}</span>
            <span v-if="q.desc" class="quest-desc">{{ q.desc }}</span>
          </span>
          <span class="quest-tag" :style="{ '--qc': q.status.startsWith('完成') ? 'var(--green)' : q.status.startsWith('失') ? 'var(--red)' : 'var(--amber)' }">{{ q.status }}</span>
        </div>
      </div>
    </template>

    <div v-else class="form-hint">暂不支持此表单类型 · {{ block.kind }}</div>

    <label v-if="showCustomInput" class="spirit-custom">
      <span>自定义灵根名称</span>
      <input v-model="block.payload.spiritRootDraft" class="form-input" placeholder="写下你的灵根"
        :aria-invalid="!spiritForm?.label" :aria-describedby="!spiritForm?.label ? spiritControlId : undefined"
        :disabled="block.done" />
      <span v-if="!spiritForm?.label" :id="spiritControlId" class="spirit-form-hint">填写名称后即可定命。</span>
    </label>
  </div>
</template>

<style scoped>
.registration-note { display: flex; gap: .4em; align-items: baseline; min-width: 0; white-space: nowrap; }
.registration-detail { min-width: 0; overflow: hidden; text-overflow: ellipsis; }
.spirit-root-options .form-opt:has(input:focus-visible) { outline: 2px solid rgba(var(--accent-rgb),.5); outline-offset: 3px; }
.spirit-custom { display: grid; gap: .5rem; margin-top: .75rem; font-size: .85rem; }
.spirit-form-hint { margin: .25rem 0 0; color: var(--grey-7); font-size: .82rem; }
/* 图集轮播（[图集] 块）：自适应图片轮播，每张图按真实比例展示，不裁剪 */
.gallery { width: 100%; overflow: hidden; color: var(--ink); }
.gallery-header, .gallery-footer { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.gallery-header h3 { font-size: 16px; margin: 0; }
.gallery-header p, .gallery-slide .content p { color: var(--muted); font-size: 12px; margin: 6px 0 0; }
.gallery .controls { display: flex; gap: 8px; }
.gallery .controls button { width: 32px; height: 32px; border: 1px solid var(--line); border-radius: 50%; background: transparent; cursor: pointer; font-size: 15px; color: var(--ink); }
.gallery .controls button:disabled { opacity: .3; cursor: default; }
.gallery-track { display: flex; align-items: flex-start; gap: 14px; overflow-x: auto; scroll-snap-type: x mandatory; scroll-behavior: smooth; scrollbar-width: none; padding: 14px 0; }
.gallery-track::-webkit-scrollbar { display: none; }
.gallery-slide { flex: 0 0 auto; width: 280px; min-width: 0; scroll-snap-align: start; }
.gallery-slide.ratio-landscape { width: 280px; }
.gallery-slide.ratio-square { width: 220px; }
.gallery-slide.ratio-portrait { width: 180px; }
.gallery-slide.ratio-portrait-tall { width: 150px; }
.gallery-slide .image-wrap { width: 100%; overflow: hidden; border-radius: 12px; background: #eee; }
.gallery-slide .image-wrap img { width: 100%; height: auto; display: block; object-fit: contain; }
.gallery-slide .content { padding-top: 10px; }
.gallery-slide .content h4 { font-size: 14px; margin: 0; }
.gallery-footer { color: var(--muted); font-size: 11px; }
.gallery-footer .progress { flex: 1; height: 2px; background: var(--line); overflow: hidden; }
.gallery-footer .progress span { display: block; height: 100%; background: currentColor; transition: transform .25s ease; }
.gallery-empty { color: var(--muted); font-size: 13px; padding: 8px 0; }
@media (max-width: 600px) {
  .gallery-slide.ratio-landscape { width: 78vw; }
  .gallery-slide.ratio-square { width: 58vw; }
  .gallery-slide.ratio-portrait { width: 46vw; }
  .gallery-slide.ratio-portrait-tall { width: 42vw; }
}
</style>
