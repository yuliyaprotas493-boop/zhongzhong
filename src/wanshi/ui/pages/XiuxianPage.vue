<script setup lang="ts">
// 【卡二 · 修行页 P03】道号卡 + 五维 + 钱物账 + 行囊 + 人物。
// 数据源全部来自真实 GameState，缺省显示空态，不造数据。组件内不重复实现解析：
// 道号卡 = readCharacter + cultivation；五维 = stats/lastDeltas/decisions 原文；
// 钱物账 = ledger 结构化条目 + core/ledger 计算余额（不持久化），旧账原文取
// decisions（与 entries.raw 对照后展示，不把自由文本当余额）（A04—A06）。
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import '../theme/pages/xiuxian.css';
import { accountView, kindLabel, signedAmount } from '../ledgerView';
import type { GameState } from '../../types';
import { STAT_META, STAT_DESC, BASE_STATS } from '../../text/statsMeta';
import { readCharacter } from '../../core/character';
import { playerChronicleNotes } from '../../core/playerNotes';
import { defaultCurrencyFor, ledgerCurrencyNames, readLedgerAccount } from '../../core/ledger';
import { parseGrade } from '../../core/tujian';
import { resolveGrade } from '../Tooltip.vue';
import { visibleGrade } from '../../core/entryPresentation';
import AdaptiveList from '../AdaptiveList.vue';

import { chapterRangeLabel, readChapters } from '../../core/chapters';

import { storyMemories } from '../../core/storyDetails';
import WorldTrail from '../edition/WorldTrail.vue';
import type { SceneSource } from '../../core/sceneSearch'
import type { Passage } from '../../core/storyMarks'
import type { StoryMark } from '../../types'
import WorldJournal from '../edition/WorldJournal.vue';
import { ArrowRight, ChevronDown } from '../icons';
import { MECHANISMS } from '../../text/mechanisms';
import { getGenreMeta, isXianxia } from '../../text/genreMeta';

const props = defineProps<{ state: GameState; view: 'now'|'notes'; slotId: string; markVersion: number }>();
const emit = defineEmits<{ select: [view: 'now'|'catalog'|'notes']; settings: []; mark:[index:number,passage:Passage,kind:StoryMark['kind']]; locate:[source:SceneSource]; quote: [index: number, text: string] }>();
const timeline = computed(() => props.state.timeline);
const memoryCount = computed(()=>storyMemories(timeline.value?.memory,props.state.character?.姓名).length);
const stage = computed(() => [getGenreMeta(props.state.genre).label,
  props.state.mechanism && MECHANISMS[props.state.mechanism]?.label].filter(Boolean).join(' · '));
const identity = computed(() => [showRealName.value, ch.value.性别, ageText.value && ageText.value.replace(/岁$/, '') + ' 岁',
  ch.value.身份 || ch.value.职业 || ch.value.办案分工 || props.state.identityDraw].filter(v => typeof v === 'string' && v.trim()).join('　'));

const xianxia = computed(() => isXianxia(props.state.genre));
const chapterTurns = computed(() => readChapters(props.state,'reading').turns);


// 数值归一：缺失/非数值回落五维基准，并钳制 0—100（雷达与数值行共用同一份）
const statValues = computed(() => {
  const base = BASE_STATS as Record<string, number>;
  const out: Record<string, number> = {};
  for (const k of Object.keys(base)) {
    const v = props.state.stats?.[k];
    out[k] = typeof v === 'number' && isFinite(v) ? Math.max(0, Math.min(100, v)) : (base[k] ?? 0);
  }
  return out;
});
// 五维色统一取自 STAT_META（唯一真源），此处不再另存一份色表
const stats = computed(() => Object.entries(STAT_META).map(([key, [label, color]]) => ({
  key, label, color, value: statValues.value[key],
})));

/* —— 数字滚动（组件库 #22 CountUp：数值变化时从旧值缓动滚到新值，进场从零滚起） —— */
const disp = ref<Record<string, number>>({});
let countRaf = 0;
function animateCounts() {
  cancelAnimationFrame(countRaf);
  const targets: Record<string, number> = {};
  for (const s of stats.value) targets[s.key] = s.value;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    disp.value = { ...targets }; return;
  }
  const from: Record<string, number> = {};
  for (const k in targets) from[k] = disp.value[k] ?? 0;
  const t0 = performance.now(), DUR = 700;
  const tick = (ts: number) => {
    const p = Math.min((ts - t0) / DUR, 1);
    const e = 1 - Math.pow(1 - p, 3);
    const next: Record<string, number> = {};
    for (const k in targets) next[k] = Math.round(from[k] + (targets[k] - from[k]) * e);
    disp.value = next;
    if (p < 1) countRaf = requestAnimationFrame(tick);
  };
  countRaf = requestAnimationFrame(tick);
}
onMounted(animateCounts);
watch(() => JSON.stringify(props.state.stats), animateCounts);
onBeforeUnmount(() => cancelAnimationFrame(countRaf));

const items = computed(() => props.state.dash?.items || []);
const people = computed(() => props.state.dash?.people || []);

/* —— 五维面板：近期变化与说明（A05） —— */
// 近期变化 = 最近一次 [状] 结算的增量（parser 已结构化）；无数据不显示，不造趋势
const deltas = computed(() => {
  const d = props.state.lastDeltas;
  return d && Object.keys(d).length ? d : null;
});
// 数值变化已在「我的状态」里，近况只读有具体内容的变化，不回退到过时的结算。
const lastStateText = computed(() => {
  const ds = props.state.decisions || [];
  for (let i = ds.length - 1; i >= 0; i--) if (ds[i].type === 'state') {
    const text = ds[i].text.trim();
    const delta = text.split(/[·，,；;]/).map(s=>s.trim()).filter(t => t && !/[:：]\s*[+-]?0(?:\.0+)?\s*$/.test(t));
    return delta.filter(t=>!/^.{1,10}[:：]\s*[+-]?\d+(?:\.\d+)?%?$/.test(t)).join(' · ');
  }
  return '';
});
const descFor = ref<string | null>(null);
function toggleDesc(key: string) { descFor.value = descFor.value === key ? null : key; }

const entries = computed(() => props.state.ledger?.entries || []);
// 本局主币：AI 声明的首个货币，未声明时为题材首币种（不写死下品灵石）
const defaultCurrency = computed(() => defaultCurrencyFor(props.state));
// 余额/欠账 = 计算派生（core/ledger，按币种分组），不持久化、不设第二数据源
// Track the last visible transaction per currency so a new entry cannot move an older page.
const ledgerEnds = ref(new Map<string,string>());
const balances = computed(() => {
  const allowed = new Set(ledgerCurrencyNames(props.state));
  const fallback = defaultCurrency.value;
  const currencies = new Set([...(fallback ? [fallback] : []), ...entries.value.map(entry => entry.currency || fallback)]);
  return [...currencies].map(currency => {
    const account = readLedgerAccount(entries.value, currency, fallback);
    const history = entries.value.filter(e => (e.currency || fallback) === currency);
    const anchor = ledgerEnds.value.get(currency);
    const end = anchor ? history.findIndex(row => row.id === anchor) + 1 : 0;
    const view = accountView(history, allowed.has(currency), fallback, end ? history.length - end : 0);
    return { ...view, older: history[view.start - 1]?.id, newer: history[view.end + 11]?.id, currency, balance: allowed.has(currency) ? account.balance : undefined, debt: account.debt };
  });
});
// 旧账原文：decisions 中不属于结构化条目留痕的自由文本（与 entries.raw 对照，纯字符串比对，
// 不解析金额、不计入余额）；回放重建会重复 push（R1），展示层按文本去重降噪
const legacyTexts = computed(() => {
  const rawSet = new Set(entries.value.map(e => e.raw));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const d of props.state.decisions || []) {
    if (d.type !== 'ledger' || rawSet.has(d.text) || seen.has(d.text)) continue;
    seen.add(d.text);
    out.push(d.text);
  }
  return out;
});
const anyLedger = computed(() => entries.value.length > 0 || legacyTexts.value.length > 0);

/* —— 行囊（A07）——
   品级来源链：item.grade（[背包] 协议显式）→ 图鉴 entries[name].grade（只读联动，不落库）→ 无则「未定品」占位；
   品级色双通道：图鉴品阶梯子（品制如凡品·上品）优先 → resolveGrade 境界色带兜底 → 都认不出素灰；
   来源/描述缺省不显示、不伪造；数量 NaN 兜 1（沿用解析层口径），0/负数如实显示并标虚线异常态。 */
function gradeColorOf(grade: string): string {
  const ladders = props.state.tujian?.ladders;
  if (ladders) {
    const big = parseGrade(grade).big;
    for (const cat of Object.keys(ladders)) {
      const g = (ladders[cat] || []).find(x => x.name === big);
      if (g?.color) return g.color;
    }
  }
  const r = resolveGrade(grade) as { color: string } | null;
  return r?.color || '';
}
const bagItems = computed(() => (props.state.dash?.items || []).map((it, i) => {
  const qty = typeof it.qty === 'number' && isFinite(it.qty) ? it.qty : 1;
  const rawGrade = it.grade || props.state.tujian?.entries?.[it.name]?.grade || '';
  const grade = visibleGrade({ kind: '物品', grade: rawGrade }, props.state) ? rawGrade : '';
  const color = grade ? gradeColorOf(grade) : '';
  return {
    key: (it.name || '无名') + '#' + i,
    name: it.name || '（无名之物）',
    qty,
    grade,
    gradeKnown: !!color,
    gradeColor: color,
    source: it.source || '',
    desc: it.desc || '',
  };
}));

/* —— 人物（A08 整合）：与行囊同卡片语言；好感 0—100 钳制，异常回落 0 —— */
const peopleRows = computed(() => (props.state.dash?.people || []).map((p, i) => {
  const val = typeof p.val === 'number' && isFinite(p.val) ? Math.max(0, Math.min(100, p.val)) : 0;
  return {
    key: (p.name || '无名') + '#' + i,
    name: p.name || '（无名氏）',
    role: p.role || '',
    val,
    note: p.note || '',
  };
}));

/* —— 道号卡 —— */
const ch = computed(() => readCharacter(props.state));
const spiritRoot = computed(() => typeof ch.value.灵根 === 'string' ? ch.value.灵根.trim() : '');
const cul = computed(() => props.state.cultivation);

const daoName = computed(() => ch.value.道号 || '');
const realName = computed(() => ch.value.姓名 || '');
// 有道号时姓名作小字陪衬；无道号时姓名顶主位；两者皆无 → 空态
const showRealName = computed(() => (daoName.value ? realName.value : ''));

const realm = computed(() => {
  const c = cul.value;
  if (!c || !c.realm) return null;
  const r = resolveGrade(c.realm + (c.realmTier ? '·' + c.realmTier : '')) as { color: string } | null;
  return { tier: c.realm, tierText: c.realmTier || '', color: r?.color || '', known: !!r };
});

const traits = computed(() => {
  const rows: { label: string; text: string }[] = [];
  if (ch.value.出身) rows.push({ label: '出身', text: ch.value.出身 });
  if (xianxia.value && ch.value.灵根) rows.push({ label: '灵根', text: ch.value.灵根 });
  const gifts: unknown = ch.value.天赋;
  const giftText = Array.isArray(gifts) ? gifts.filter(Boolean).join(' · ') : typeof gifts === 'string' ? gifts.trim() : '';
  if (giftText) rows.push({ label: '天赋', text: giftText });

  return rows;
});
const lookText = computed(() => String(ch.value.容貌 || ch.value.容貌特征 || ''));

// 年岁：显示优先 cultivation.ageYears（系统化数值），缺省回落创角原文文本（A01 设计）
const ageText = computed(() => {
  const n = cul.value?.ageYears;
  if (typeof n === 'number') return String(n);
  return String(ch.value.年龄 || '');
});
const spanText = computed(() => {
  const l = cul.value?.lifespan;
  if (!l) return '';
  if (typeof l.span === 'number') return l.note ? l.span + '（' + l.note + '）' : String(l.span);
  return l.note || '';
});
const statusText = computed(() => cul.value?.status || '');
const btText = computed(() => {
  const b = cul.value?.breakthrough;
  if (!b) return '';
  return b.target + (b.note ? '（' + b.note + '）' : '');
});

const facts = computed(() => [
  { label: '寿元', text: xianxia.value && spanText.value },
  { label: '修行', text: xianxia.value && statusText.value },
  { label: '突破', text: xianxia.value && btText.value },
].filter(row => row.text));

/* —— 卷首印文：道号首字，未留名则「未」 —— */


/* —— 修行近况：只取已有事实（结算原文 / 大事记 / 突破 / 当前修行），无则空态 —— */
const recentNotes = computed(() => {
  const rows: { label: string; text: string }[] = [];
  if (lastStateText.value) rows.push({ label: '变化', text: lastStateText.value });
  const chr = playerChronicleNotes(props.state.chronicle, props.state.genre, 2);
  for (const t of chr) rows.push({ label: '记事', text: t });
  if (btText.value) rows.push({ label: '突破', text: btText.value });
  if (statusText.value) rows.push({ label: '修行', text: statusText.value });
  return rows.slice(0, 5);
});

/* —— 「行囊」跳到右栏行囊（移动端尤其有用） —— */
// Preserve both independent scrollports and the journal query across inner tab switches.
const journalSeen = ref(false)
watch(() => props.view, view => { if (view === 'notes') journalSeen.value = true }, { immediate:true })
const bagRef = ref<HTMLElement | null>(null);
function scrollToBag() {
  bagRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
</script>

<template>
  <div class="page-pane ed-world">
    <div v-if="journalSeen" v-show="view === 'notes'" key="notes" class="ed-world-scroll">
      <WorldJournal @mark="(index,p,kind)=>emit('mark',index,p,kind)" @locate="source=>emit('locate',source)" :state="state" :turns="chapterTurns" :slot-id="slotId" :mark-version="markVersion" @quote="(index,text) => emit('quote',index,text)" />
    </div>
    <div v-show="view === 'now'" key="now" class="ed-world-scroll">
    <div class="ed-present">
      <header class="ed-portrait">
        <div class="ed-portrait-id">
          <span>{{ stage }}</span>
          <h2>{{ daoName || realName || '尚未留名' }}</h2>
          <p v-if="identity">{{ identity }}</p>
          <p v-if="xianxia && realm">{{ realm.tier }} {{ realm.tierText }}</p>
          <button v-if="items.length" class="ed-bag" type="button" @click="scrollToBag">行囊 · {{ items.length }} <ArrowRight/></button>
        </div>
        <button v-if="timeline" type="button" class="ed-timeline" @click="emit('select','notes')">
          <span>第 {{ timeline.iteration }} {{ state.mechanism === 'time-loop' ? '轮' : '界' }}</span>
          <span>{{ memoryCount ? memoryCount + ' 条记忆' : '回忆' }}<ArrowRight/></span>
        </button>
      </header>
      <WorldTrail :state="state" :turns="chapterTurns" @quote="(index,text) => emit('quote',index,text)" @journal="emit('select','notes')" />
      <div class="xx-body">
      <div class="xx-main">
        <section v-if="traits.length || facts.length || lookText" class="ed-person">
          <div v-for="t in traits" :key="t.label" class="ed-detail"><b>{{ t.label }}</b><span>{{ t.text }}</span></div>
          <p v-if="lookText" class="xx-look">{{ lookText }}</p>

          <div v-if="facts.length" class="xx-meta">
            <div v-for="fact in facts" :key="fact.label" class="xx-meta-item">
              <span class="xx-meta-label">{{ fact.label }}</span>
              <span class="xx-meta-val">{{ fact.text }}</span>
            </div>
          </div>
        </section>

        <details class="ed-health">
          <summary>我的状态<ChevronDown /></summary>
          <div class="xx-stats">
            <div class="xx-bars">
              <template v-for="s in stats" :key="s.key">
                <button type="button" class="xx-bar" :class="{ open: descFor === s.key }" @click="toggleDesc(s.key)">
                  <span class="xx-bar-label">{{ s.label }}</span>
                  <span class="xx-bar-track"><i :style="{ transform: `scaleX(${Math.min(100, Math.max(0, s.value)) / 100})`, background: 'var(--accent)' }"></i></span>
                  <span class="xx-bar-val">{{ disp[s.key] ?? s.value }}</span>
                  <span v-if="deltas && deltas[s.key]" class="xx-bar-delta" :class="deltas[s.key] > 0 ? 'plus' : 'minus'">{{ deltas[s.key] > 0 ? '+' : '' }}{{ deltas[s.key] }}</span>
                </button>
                <p v-if="descFor === s.key" class="xx-bar-desc">{{ STAT_DESC[s.key] || '暂无说明。' }}</p>
              </template>
            </div>
          </div>
        </details>

        <section v-if="recentNotes.length" class="panel xx-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">{{ xianxia ? '修行近况' : '近况' }}</h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>
          <ol v-if="recentNotes.length" class="xx-timeline">
            <li v-for="(n, i) in recentNotes" :key="i" class="xx-note">
              <i class="xx-note-dot" aria-hidden="true"></i>
              <div class="xx-note-body">
                <span class="xx-note-label">{{ n.label }}</span>
                <p class="xx-note-text">{{ n.text }}</p>
              </div>
            </li>
          </ol>
        </section>
      </div>

      <!-- 右栏：钱物账 → 行囊 → 人物 -->
      <div v-if="anyLedger || items.length || people.length" class="xx-side">
        <section v-if="anyLedger" class="panel xx-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">钱物账</h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>

          <div v-if="entries.length" class="xx-balances">
            <section v-for="b in balances" :key="b.currency" class="account-view">
              <div class="xx-balance">
                <span class="xx-bal-cur">{{ b.currency || '未注明币种' }}</span>
                <span class="xx-bal-val">{{ b.balance ?? '未知' }}</span>
                <span v-if="b.debt" class="xx-bal-debt">欠 {{ b.debt }}</span>
              </div>
              <figure v-if="b.line" class="account-trend">
                <figcaption>结余走势 · 第 {{ b.start + 1 }}–{{ b.end }} 笔</figcaption>
                <svg viewBox="0 0 300 62" aria-hidden="true">
                  <path d="M6 8H294 M6 31H294 M6 54H294" stroke="currentColor" opacity=".12"/>
                  <polyline :points="b.line" fill="none" stroke="currentColor" stroke-width="1.6"/>
                  <circle v-for="(p,i) in b.points" :key="i" :cx="p.x" :cy="p.y" r="3" stroke="currentColor" :fill="i === b.points.length - 1 ? 'currentColor' : 'var(--surface)'"/>
                </svg>
              </figure>
              <div v-if="b.rows.length" class="account-scroll">
                <table :aria-label="(b.currency || '未注明币种') + '明细'">
                  <thead><tr><th>类别</th><th>事由</th><th>金额</th><th>结余</th></tr></thead>
                  <tbody><tr v-for="{entry:e, balance} in b.rows" :key="e.id">
                    <td>{{ kindLabel(e.kind) }}</td>
                    <td>{{ e.desc }}<small v-if="chapterTurns.has(e.turn)"> · {{ chapterRangeLabel(chapterTurns.get(e.turn)) }}</small></td>
                    <td>{{ signedAmount(e) }}</td><td>{{ balance ?? '未知' }}</td>
                  </tr></tbody>
                </table>
              </div>
              <div v-if="b.total > 12" class="ledger-pages">
                <button type="button" :disabled="!b.older" @click="b.older && ledgerEnds.set(b.currency,b.older)">更早</button>
                <span aria-live="polite">{{ b.start+1 }}–{{ b.end }} / {{ b.total }}</span>
                <button type="button" :disabled="b.end === b.total" @click="b.newer && b.end+12 < b.total ? ledgerEnds.set(b.currency,b.newer) : ledgerEnds.delete(b.currency)">较新</button>
              </div>
            </section>
          </div>

          <div v-if="legacyTexts.length" class="xx-legacy">
            <h4 class="xx-legacy-title">旧账原文<template v-if="!entries.length">（未入结构账，不计入结余）</template></h4>
            <AdaptiveList :rows="legacyTexts" name="旧账" :text="r => r" :identity="r => r" v-slot="{row}"><p>{{ row }}</p></AdaptiveList>
          </div>

        </section>

        <section v-if="items.length" ref="bagRef" class="panel xx-card xx-bag-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">行囊<span class="xx-count">{{ items.length }} 件</span></h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>
          <AdaptiveList :rows="bagItems" name="物品" :text="r => [r.name,r.grade,r.desc,r.source].join(' ')" :identity="r => r.key" v-slot="{row: it}">
            <div class="xx-bag-item">
              
              <div class="xx-bag-body">
                <div class="xx-bag-line">
                  <span class="xx-bag-name">{{ it.name }}</span>
                  <span v-if="it.qty !== 1" class="xx-bag-qty">×{{ it.qty }}</span>
                </div>
                <div v-if="it.grade" class="xx-bag-grade" :style="it.gradeKnown ? { '--gc': it.gradeColor } : {}">{{ it.grade }}</div>
                <p v-if="it.desc" class="xx-bag-desc">{{ it.desc }}</p>
              </div>
            </div>
          </AdaptiveList>
        </section>

        <section v-if="people.length" class="panel xx-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">人物<span class="xx-count">{{ people.length }} 位</span></h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>
          <AdaptiveList :rows="peopleRows" name="人物" :text="r => [r.name,r.role,r.note].join(' ')" :identity="r => r.key" v-slot="{row: p}">
            <div class="xx-person">
              
              <div class="xx-person-body">
                <div class="xx-person-line">
                  <span class="xx-person-name">{{ p.name }}</span>
                  <span v-if="p.role" class="xx-person-role">{{ p.role }}</span>
                </div>
                <p v-if="p.note" class="xx-person-note">{{ p.note }}</p>
              </div>
            </div>
          </AdaptiveList>
        </section>
      </div>
    </div>
    </div>
    </div>
  </div>
</template>

