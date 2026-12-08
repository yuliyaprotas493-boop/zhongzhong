<script setup lang="ts">
// 【卡二 · 修行页 P03】道号卡 + 五维 + 钱物账 + 行囊 + 人物。
// 数据源全部来自真实 GameState，缺省显示空态，不造数据。组件内不重复实现解析：
// 道号卡 = readCharacter + cultivation；五维 = stats/lastDeltas/decisions 原文；
// 钱物账 = ledger 结构化条目 + core/ledger 计算余额（不持久化），旧账原文取
// decisions（与 entries.raw 对照后展示，不把自由文本当余额）（A04—A06）。
import { computed, ref, watch, onMounted, onBeforeUnmount } from 'vue';
import { UserRound } from 'lucide-vue-next';
import type { GameState, LedgerEntry } from '../../types';
import { STAT_META, STAT_DESC, BASE_STATS } from '../../text/statsMeta';
import { readCharacter } from '../../core/character';
import { defaultCurrencyFor, ledgerCurrencyNames, readLedgerAccount } from '../../core/ledger';
import { parseGrade } from '../../core/tujian';
import { resolveGrade } from '../Tooltip.vue';
import StatRadar from '../StatRadar.vue';

import { chapterRangeLabel, readChapters } from '../../core/chapters';

import { isXianxia } from '../../text/genres';

const props = defineProps<{ state: GameState; portrait: string }>();
const xianxia = computed(() => isXianxia(props.state.genre));
const chapterTurns = computed(() => readChapters(props.state).turns);
const failedPortrait = ref('');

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
// 最近结算原文（decisions 原样展示，不做二次解析）
const lastStateText = computed(() => {
  const ds = props.state.decisions || [];
  for (let i = ds.length - 1; i >= 0; i--) if (ds[i].type === 'state') return ds[i].text;
  return '';
});
const descFor = ref<string | null>(null);
function toggleDesc(key: string) { descFor.value = descFor.value === key ? null : key; }

/* —— 钱物账（A06）：收绿 / 支朱 / 欠灰（还/校归中性灰） —— */
const KIND_META: Record<string, { label: string; cls: string }> = {
  income: { label: '收', cls: 'income' },
  expense: { label: '支', cls: 'expense' },
  debt: { label: '欠', cls: 'debt' },
  credit: { label: '赊', cls: 'debt' },
  repay: { label: '还', cls: 'debt' },
  adjust: { label: '校', cls: 'debt' },
};
function kindLabel(kind: string): string { return KIND_META[kind]?.label || '账'; }
function kindCls(kind: string): string { return KIND_META[kind]?.cls || 'debt'; }

const entries = computed(() => props.state.ledger?.entries || []);
// 本局主币：AI 声明的首个货币，未声明时为题材首币种（不写死下品灵石）
const defaultCurrency = computed(() => defaultCurrencyFor(props.state));
// 余额/欠账 = 计算派生（core/ledger，按币种分组），不持久化、不设第二数据源
const balances = computed(() => {
  const allowed = new Set(ledgerCurrencyNames(props.state));
  const fallback = defaultCurrency.value;
  const currencies = new Set([...(fallback ? [fallback] : []), ...entries.value.map(entry => entry.currency || fallback)]);
  return [...currencies].map(currency => {
    const account = readLedgerAccount(entries.value, currency, fallback);
    return { currency, balance: allowed.has(currency) ? account.balance : undefined, debt: account.debt };
  });
});
// 明细金额 = 对现金余额的影响方向（与 ledgerBalance 公式一致：收/欠为进，支/还为出，校带符号）
function signedAmount(e: LedgerEntry): string {
  if (e.kind === 'credit') return '欠 ' + e.amount;
  if (e.kind === 'expense' || e.kind === 'repay') return '-' + Math.abs(e.amount);
  if (e.kind === 'adjust') return (e.amount >= 0 ? '+' : '') + e.amount;
  return '+' + Math.abs(e.amount);
}
const recentEntries = computed(() =>
  [...entries.value].sort((a, b) => (b.turn - a.turn) || (b.at - a.at)).slice(0, 8));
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
  const grade = it.grade || props.state.tujian?.entries?.[it.name]?.grade || '';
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
  const gifts = ch.value.天赋;
  if (Array.isArray(gifts) && gifts.length) rows.push({ label: '天赋', text: gifts.join(' · ') });
  if (ch.value.性别) rows.push({ label: '性别', text: ch.value.性别 });
  return rows;
});
const lookText = computed(() => String(ch.value.容貌 || ''));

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

/* —— 卷首印文：道号首字，未留名则「未」 —— */
const sealChar = computed(() => (daoName.value || realName.value || '未').slice(0, 1));

/* —— 修行近况：只取已有事实（结算原文 / 大事记 / 突破 / 当前修行），无则空态 —— */
const recentNotes = computed(() => {
  const rows: { label: string; text: string }[] = [];
  if (lastStateText.value) rows.push({ label: '最近结算', text: lastStateText.value });
  const chr = Object.entries(props.state.chronicle || {})
    .filter(([book, value]) => (props.state.genre !== 'locked-mystery' || book !== '案底') && typeof value === 'string' && value.trim())
    .map(([, value]) => value).slice(-2).reverse();
  for (const t of chr) rows.push({ label: '记事', text: t });
  if (btText.value) rows.push({ label: '突破', text: btText.value });
  if (statusText.value) rows.push({ label: '修行', text: statusText.value });
  return rows.slice(0, 5);
});

/* —— 「行囊」跳到右栏行囊（移动端尤其有用） —— */
const bagRef = ref<HTMLElement | null>(null);
function scrollToBag() {
  bagRef.value?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
</script>

<template>
  <div class="page-pane xiuxian-pane">
    <!-- 顶部：页题 + 题注 + 次行动 -->
    <header class="xx-head">
      <div class="xx-head-main">
        <h2 class="xx-title">{{ xianxia ? '修行' : '人物' }}</h2>
        <p class="xx-sub">此身所见，皆有来处</p>
      </div>
      <div class="xx-actions">
        <button type="button" class="xx-btn" @click="scrollToBag">行囊</button>
      </div>
    </header>

    <div class="xx-body">
      <!-- 左主栏：道号卷首 → 五维 → 近况 -->
      <div class="xx-main">
        <section class="panel xx-card xx-persona">
          <div class="xx-persona-top">
            <div class="xx-seal" aria-hidden="true">{{ sealChar }}</div>
            <div class="xx-persona-id">
              <div class="xx-dao" :class="{ empty: !daoName && !realName }">{{ daoName || realName || '尚未留名' }}</div>
              <div v-if="showRealName" class="xx-real">{{ showRealName }}</div>
              <div v-if="!daoName && !realName" class="xx-hint">名籍由主持在剧情中录入后在此点亮</div>
              <div v-if="xianxia" class="xx-realm" :class="{ unknown: !realm }" :style="realm ? { '--gc': realm.color } : {}">
                <template v-if="realm">
                  <i class="xx-realm-dot" aria-hidden="true"></i>
                  <span>{{ realm.tier }}<template v-if="realm.tierText"> · {{ realm.tierText }}</template></span>
                </template>
                <template v-else><span>境界未记录</span></template>
              </div>
            </div>
            <div v-if="realName || daoName" class="xx-portrait" aria-hidden="true">
              <img v-if="portrait && portrait !== failedPortrait" :src="portrait" alt="" decoding="async" @error="failedPortrait = portrait">
              <UserRound v-else :size="20" :stroke-width="1.4" />
            </div>
          </div>

          <div v-if="traits.length" class="xx-tags">
            <span v-for="t in traits" :key="t.label" class="xx-tag"><b>{{ t.label }}</b>{{ t.text }}</span>
          </div>
          <p v-if="lookText" class="xx-look">{{ lookText }}</p>

          <div class="xx-meta">
            <div class="xx-meta-item" :class="{ empty: !ageText }">
              <span class="xx-meta-label">年岁</span>
              <span class="xx-meta-val">{{ ageText || '未记录' }}</span>
            </div>
            <div v-if="xianxia" class="xx-meta-item" :class="{ empty: !spanText }">
              <span class="xx-meta-label">寿元</span>
              <span class="xx-meta-val">{{ spanText || '未记录' }}</span>
            </div>
            <div v-if="xianxia" class="xx-meta-item" :class="{ empty: !statusText }">
              <span class="xx-meta-label">修行</span>
              <span class="xx-meta-val">{{ statusText || '未记录' }}</span>
            </div>
            <div v-if="xianxia" class="xx-meta-item" :class="{ empty: !btText }">
              <span class="xx-meta-label">突破</span>
              <span class="xx-meta-val">{{ btText || '未记录' }}</span>
            </div>
          </div>
        </section>

        <section class="panel xx-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">五维</h3>
            <p class="xx-sec-note">以数为尺，以境为度</p>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>
          <div class="xx-stats">
            <div class="xx-radar"><StatRadar :stats="statValues" /></div>
            <div class="xx-bars">
              <template v-for="s in stats" :key="s.key">
                <button type="button" class="xx-bar" :class="{ open: descFor === s.key }" @click="toggleDesc(s.key)">
                  <span class="xx-bar-label">{{ s.label }}</span>
                  <span class="xx-bar-track"><i :style="{ width: s.value + '%', background: s.color }"></i></span>
                  <span class="xx-bar-val">{{ disp[s.key] ?? s.value }}</span>
                  <span v-if="deltas && deltas[s.key]" class="xx-bar-delta" :class="deltas[s.key] > 0 ? 'plus' : 'minus'">{{ deltas[s.key] > 0 ? '+' : '' }}{{ deltas[s.key] }}</span>
                </button>
                <p v-if="descFor === s.key" class="xx-bar-desc">{{ STAT_DESC[s.key] || '暂无说明。' }}</p>
              </template>
            </div>
          </div>
          <p v-if="lastStateText" class="xx-stats-foot">最近结算 · {{ lastStateText }}</p>
        </section>

        <section class="panel xx-card">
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
          <p v-else class="xx-empty">尚无近况。</p>
        </section>
      </div>

      <!-- 右栏：钱物账 → 行囊 → 人物 -->
      <div class="xx-side">
        <section class="panel xx-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">钱物账</h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>

          <div class="xx-balances">
            <div v-for="b in balances" :key="b.currency" class="xx-balance">
              <i class="xx-bal-dot" :class="b.balance === undefined ? 'unknown' : (b.balance < 0 || b.debt ? 'debt' : 'ok')" aria-hidden="true"></i>
              <span class="xx-bal-cur">{{ b.currency || '未注明币种' }}</span>
              <span class="xx-bal-val" :class="{ minus: b.balance !== undefined && b.balance < 0 }">{{ b.balance ?? '未知' }}</span>
              <span v-if="b.debt" class="xx-bal-debt">欠 {{ b.debt }}</span>
            </div>
          </div>

          <template v-if="entries.length">
            <p class="xx-note-line">结余由账目计算得出，不另行记账。</p>
            <div class="xx-ledger">
              <div v-for="e in recentEntries.slice(0, 6)" :key="e.id" class="xx-entry">
                <span class="xx-tag-kind" :class="kindCls(e.kind)">{{ kindLabel(e.kind) }}</span>
                <span class="xx-entry-desc">{{ e.desc }}</span>
                <span class="xx-entry-amt" :class="kindCls(e.kind)">{{ signedAmount(e) }}<small v-if="e.currency && e.currency !== defaultCurrency"> {{ e.currency }}</small></span>
                <span class="xx-entry-turn">{{ e.turn >= 1 ? chapterRangeLabel(chapterTurns.get(e.turn)) : chapterRangeLabel(undefined) }}</span>
              </div>
            </div>
          </template>

          <div v-if="legacyTexts.length" class="xx-legacy">
            <h4 class="xx-legacy-title">旧账原文<template v-if="!entries.length">（未入结构账，不计入结余）</template></h4>
            <p v-for="(t, i) in legacyTexts.slice(0, 6)" :key="i">{{ t }}</p>
          </div>

          <p v-if="!anyLedger" class="xx-empty">暂无账目。钱款往来会随剧情在此入账。</p>
        </section>

        <section ref="bagRef" class="panel xx-card xx-bag-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">行囊<span class="xx-count">{{ items.length }} 件</span></h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>
          <div v-if="bagItems.length" class="xx-bag">
            <div v-for="it in bagItems" :key="it.key" class="xx-bag-item">
              <span class="xx-bag-seal" aria-hidden="true">{{ it.name.slice(0, 1) }}</span>
              <div class="xx-bag-body">
                <div class="xx-bag-line">
                  <span class="xx-bag-name">{{ it.name }}</span>
                  <span v-if="it.qty !== 1" class="xx-bag-qty">×{{ it.qty }}</span>
                </div>
                <div class="xx-bag-grade" :class="{ empty: !it.grade }" :style="it.gradeKnown ? { '--gc': it.gradeColor } : {}">{{ it.grade || '未定品' }}</div>
                <p v-if="it.desc" class="xx-bag-desc">{{ it.desc }}</p>
              </div>
            </div>
          </div>
          <p v-else class="xx-empty">空空如也。随剧情获得物品后会在此点亮。</p>
        </section>

        <section class="panel xx-card">
          <div class="xx-sec-head">
            <h3 class="xx-sec-title">人物<span class="xx-count">{{ people.length }} 位</span></h3>
            <i class="xx-sec-rule" aria-hidden="true"></i>
          </div>
          <div v-if="peopleRows.length" class="xx-people">
            <div v-for="p in peopleRows" :key="p.key" class="xx-person">
              <span class="xx-person-seal" aria-hidden="true">{{ p.name.slice(0, 1) }}</span>
              <div class="xx-person-body">
                <div class="xx-person-line">
                  <span class="xx-person-name">{{ p.name }}</span>
                  <span v-if="p.role" class="xx-person-role">{{ p.role }}</span>
                </div>
                <p v-if="p.note" class="xx-person-note">{{ p.note }}</p>
              </div>
            </div>
          </div>
          <p v-else class="xx-empty">尚无往来。剧情中结识的人物会在此留名。</p>
        </section>
      </div>
    </div>
  </div>
</template>
