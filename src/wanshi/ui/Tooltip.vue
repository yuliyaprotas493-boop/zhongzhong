<!--
  Tooltip 气泡提示 · 展卷浮字 · 品级 × 类别（Vue 3 单文件组件，零依赖）
  版本：品级两层·凡人境界默认表；定位保留 v62 修法（滚动容器夹取 + --sx 位移）

  一、内容：字符串 / 物品对象 / #content 插槽，随时可换（开着换会重新定位、重新浮字）
    <Tooltip :content="{
      name: '青冥剑', grade: '元婴·中', kind: '剑',
      desc: '剑身薄如蝉翼，出鞘时有{青光|筑基}一线。',
      tags: ['金', '锐'],
      stats: [
        ['锋锐', { value: 82, max: 100 }],   // 细线刻度
        ['炼化', { level: 4, max: 9 }],      // 点阵层数
        ['重量', '三斤七两'],                 // 普通文字，可带上色标记
      ],
      quote: '一剑霜寒十四州',                // 铭文 / 口诀 / 阵诀
      note: '需以本命精血温养',
    }">青冥剑</Tooltip>

  二、品级是两层：大阶 × 阶内小等
    默认按《凡人修仙传》：凡俗 / 炼气(一~十三层) / 筑基 结丹 元婴 化神 炼虚 合体 大乘 渡劫 真仙 金仙 太乙 大罗(初中后期·大圆满) / 道祖
    grade: '结丹' | '结丹·后' | '结丹后期' | '炼气·7' | { tier: '元婴', sub: 4 }（数字从 1 数）
    颜色只表示大阶。同阶不同等靠形：字章框 细线→实线→双线→实心反白；meta 前刻痕 空心/实心；
    meta 里小等（上品）用正文墨色点出；最高等名字挂 fx-peak
    排序：import { gradeRank } from './Tooltip.vue'，gradeRank('结丹·圆满') < gradeRank('元婴·初')
    颜色：灰→绿→青→蓝→靛→紫，再 金→琥珀→橙→赤→红，顶阶最红；通用「品」制见 CLASSIC_GRADES

  三、上色标记：{文字|品级} 或 {文字|#色值}，品级同样可写 {文字|玄·上}，desc / stats 值 / quote / note 都能用

  四、两张表，都可全局 provide 替换或新增，也可单个用 :grades / :kinds 覆盖
    品级 TIP_GRADES（新写法，顺序即高低，颜色可不给）：
      { tiers: ['炼气', '筑基', { key: '金丹', color: '#dcbc7e' }, '元婴'],
        subs: ['初期', '中期', '后期', '圆满'], tierSuffix: '', subSuffix: '' }
      某阶单独的小等：{ key: '炼气', subs: ['一','二',…,'九'], subSuffix: '重' }
    旧写法照样认：{ 玄: { label: '玄品', color: '#8db0d4', fx: 'glow' } }（按键覆盖，新键追加到最高）
    类别 TIP_KINDS ：{ 阵法: { glyph: '阵', label: '阵法', quoteLabel: '阵诀' } }
      glyph 名字前的小篆字章；label 品级·类别说明，与标签同排靠右（介绍下方、属性表上方），不占抬头；quoteLabel 铭文那行的称呼
    import { TIP_GRADES, TIP_KINDS } from './Tooltip.vue'
    app.provide(TIP_KINDS, { 傀儡: { glyph: '傀', label: '傀儡', quoteLabel: '咒' } })

  五、其他
    grade：触发词也按品级上色（物品默认取 content.grade）
    side：'auto' | 'top' | 'bottom'
    变量：--tip-accent --tip-bg --tip-ink --tip-radius --tip-stagger --tip-width --tip-serif
    ref 方法：show() hide() toggle()
-->
<script lang="ts">
// @ts-nocheck
export const TIP_GRADES = Symbol('tip-grades')
export const TIP_KINDS = Symbol('tip-kinds')

/* ---------- 品级：大阶（有序，数量不限）× 阶内小等 ----------
  顺序即高低。阶可以只写名字，颜色按位置自动算（OKLCH：低阶偏灰，越高越亮越艳，色相 青→蓝→紫→赤→金）；
  也可写成对象显式给 { key, label, color, fx, subs, subSuffix }。
  subs 是全局小等表，某一阶可用自己的 subs 覆盖（如炼气用一到九重）。 */
const CN = ['一','二','三','四','五','六','七','八','九','十','十一','十二','十三']
const STAGE = [{ key: '初', label: '初期' }, { key: '中', label: '中期' }, { key: '后', label: '后期' },
  { key: '圆满', label: '大圆满', fx: 'peak' }]

/* 默认按《凡人修仙传》境界：凡俗 → 人界 炼气~化神 → 灵界 炼虚~渡劫 → 仙界 真仙~道祖
   炼气分十三层，其余各境 初期 / 中期 / 后期 / 大圆满；道祖为顶，不再分 */
export const DEFAULT_GRADES = {
  tiers: [
    { key: '凡', label: '凡俗', subs: [] },
    { key: '炼气', subs: CN.map((c, i) => ({ key: c, label: c + '层', fx: i === 12 ? 'peak' : '' })) },
    '筑基', '结丹', '元婴', '化神',
    '炼虚', '合体', '大乘', '渡劫',
    '真仙', '金仙', '太乙', '大罗',
    { key: '道祖', subs: [], fx: 'glow' },
  ],
  subs: STAGE,
  tierSuffix: '', subSuffix: '',
  // 旧写法兼容：上一版 凡灵玄地天仙 落到对应境界
  aliases: { 灵: '筑基', 玄: '结丹', 地: '元婴', 天: '化神', 仙: '真仙', 金丹: '结丹', 假丹: '结丹' },
}

/* 另备一套通用「品」制，想用就 provide(TIP_GRADES, CLASSIC_GRADES) */
export const CLASSIC_GRADES = {
  tiers: ['凡', { key: '黄', color: 'oklch(0.72 0.05 92)' }, '玄', '地', '天', '圣', '仙', { key: '神', fx: 'glow' }],
  subs: ['下', '中', '上', { key: '极', fx: 'peak' }],
  tierSuffix: '阶', subSuffix: '品',
  aliases: { 灵: '黄' },
}

const SEP = /[·・.\-/\s]+/
const r3 = (x) => Math.round(x * 1000) / 1000

/* 色带（OKLCH 的 L C H），从低到高：灰 → 绿 → 青 → 蓝 → 靛 → 紫 ‖ 金 → 琥珀 → 橙 → 赤 → 红
   每档色相拉开 20~30°，配合明度起伏，相邻两阶一眼能分开；紫与金之间直接跳，不经过粉红。
   默认凡人境界刚好 15 阶，一阶落一档；阶数不同时按位置插值。 */
const RAMP = [
  [0.70, 0.004, 90],   // 凡俗
  [0.76, 0.10, 148],   // 炼气
  [0.77, 0.10, 180],   // 筑基
  [0.75, 0.11, 214],   // 结丹
  [0.68, 0.13, 248],   // 元婴
  [0.64, 0.15, 272],   // 化神
  [0.67, 0.15, 295],   // 炼虚
  [0.70, 0.14, 315],   // 合体
  [0.74, 0.12, 335],   // 大乘
  [0.88, 0.13, 100],   // 渡劫
  [0.82, 0.15, 82],    // 真仙
  [0.77, 0.16, 65],    // 金仙
  [0.72, 0.17, 48],    // 太乙
  [0.66, 0.19, 34],    // 大罗
  [0.60, 0.21, 25],    // 道祖
]
/** 第 i 阶（共 n 阶）的自动底色 */
export function autoTierColor(i, n) {
  const x = n > 1 ? (i / (n - 1)) * (RAMP.length - 1) : 0
  const k = Math.min(Math.floor(x), RAMP.length - 2), f = x - k
  const [a, b] = [RAMP[k], RAMP[k + 1]]
  let L, C, H
  if (Math.abs(b[2] - a[2]) > 180) [L, C, H] = f < 0.5 ? a : b       // 跨紫→金那一刀，不插值
  else [L, C, H] = a.map((v, j) => v + (b[j] - v) * f)
  return `oklch(${r3(L)} ${r3(C)} ${Math.round(H)})`
}

/** 把任意写法的品级表规整成 { tiers[], byKey, aliases, total }。
    patch 可以是新格式（含 tiers / subs，整体替换对应字段），也可以是上一版的 { 玄: { label, color, fx } }：
    已有的阶按键覆盖，没有的阶追加到最高处。 */
export function normalizeGrades(...layers) {
  let cfg = { ...DEFAULT_GRADES, tiers: [...DEFAULT_GRADES.tiers], aliases: { ...DEFAULT_GRADES.aliases } }
  for (const L of layers) {
    if (!L) continue
    if (Array.isArray(L.tiers) || Array.isArray(L.subs) || 'tierSuffix' in L || 'subSuffix' in L) {
      // 换整套阶表时别名也跟着换，免得旧别名指向不存在的阶
      cfg = { ...cfg, ...L, aliases: { ...(L.tiers ? {} : cfg.aliases), ...(L.aliases || {}) } }
      if (L.tiers) cfg.tiers = [...L.tiers]
    } else {
      const tiers = cfg.tiers.map((t) => (typeof t === 'string' ? { key: t } : { ...t }))
      for (const [key, v] of Object.entries(L)) {
        const old = tiers.find((t) => t.key === key)
        old ? Object.assign(old, v) : tiers.push({ key, ...v })
      }
      cfg.tiers = tiers
    }
  }
  const n = cfg.tiers.length, byKey = new Map()
  let offset = 0
  const tiers = cfg.tiers.map((raw, i) => {
    const t = typeof raw === 'string' ? { key: raw } : raw
    const suf = t.subSuffix ?? cfg.subSuffix ?? ''
    const subs = (t.subs || cfg.subs || []).map((x) => {
      const o = typeof x === 'string' ? { key: x } : x
      return { key: o.key, label: o.label ?? o.key + suf, fx: o.fx || '' }
    })
    const tier = { key: t.key, index: i, label: t.label ?? t.key + (cfg.tierSuffix ?? ''),
      color: t.color || autoTierColor(i, n), fx: t.fx || '', subs, offset }
    offset += Math.max(subs.length, 1)
    byKey.set(t.key, tier)
    return tier
  })
  return { tiers, byKey, aliases: cfg.aliases || {}, total: offset }
}

function findSub(tier, s) {
  if (s == null || s === '') return -1
  if (typeof s === 'string' && /^\d+$/.test(s)) s = Number(s)
  if (typeof s === 'number') return s >= 1 && s <= tier.subs.length ? s - 1 : -1   // 数字：第几等，从 1 数
  return tier.subs.findIndex((x) => x.key === s || x.label === s)
}

/** 解析品级：'玄' | '玄·上' | '玄上' | '玄阶上品' | { tier: '玄', sub: 3 或 '上' }
    返回 { key, tier, sub(0 起，-1 为未指定), subCount, label, color, fx, rank }；认不出返回 null */
export function resolveGrade(g, table = normalizeGrades()) {
  if (g == null || g === '') return null
  const T = table.byKey ? table : normalizeGrades(table)
  const tierOf = (k) => T.byKey.get(T.aliases[k] ?? k)
  let tier = null, sub = -1
  if (typeof g === 'object') {
    tier = tierOf(g.tier); if (tier) sub = findSub(tier, g.sub)
  } else {
    const s = String(g).trim(), parts = s.split(SEP)
    if (parts.length > 1) { tier = tierOf(parts[0]); if (tier) sub = findSub(tier, parts.slice(1).join('')) }
    else if ((tier = tierOf(s))) sub = -1
    else {
      for (const k of [...T.byKey.keys(), ...Object.keys(T.aliases)].sort((a, b) => b.length - a.length)) {
        if (!s.startsWith(k)) continue
        const t = tierOf(k); if (!t) continue   // 别名指向的阶可能已被自定义表替换掉
        let rest = s.slice(k.length)
        if (t.label.startsWith(k) && rest.startsWith(t.label.slice(k.length))) rest = rest.slice(t.label.length - k.length)
        const j = findSub(t, rest)
        if (j >= 0) { tier = t; sub = j; break }
      }
    }
  }
  if (!tier) return null
  const m = tier.subs.length, sx = sub >= 0 ? tier.subs[sub] : null
  return {
    key: tier.key, tier, sub, subCount: m,
    label: tier.label + (sx ? sx.label : ''), tierLabel: tier.label, subLabel: sx ? sx.label : '',
    color: tier.color,                         // 颜色只表示大阶；小等不靠颜色区分
    stage: sub < 0 || m < 2 ? -1 : sub === m - 1 ? 3 : Math.floor((sub / (m - 1)) * 3),  // 字章形制 0~3
    fx: [tier.fx, sx?.fx].filter(Boolean).map((f) => 'fx-' + f).join(' '),
    rank: tier.offset + Math.max(sub, 0),     // 跨阶可比：玄·极 < 地·下
  }
}

/** 排序用：越大越高；认不出返回 -1。例：items.sort((a, b) => gradeRank(b.grade) - gradeRank(a.grade)) */
export function gradeRank(g, table) {
  return resolveGrade(g, table)?.rank ?? -1
}

export const DEFAULT_KINDS = {
  丹药: { glyph: '丹', label: '丹药', quoteLabel: '丹方' },
  法宝: { glyph: '宝', label: '法宝', quoteLabel: '铭文' },
  剑:   { glyph: '剑', label: '飞剑', quoteLabel: '剑铭' },
  阵法: { glyph: '阵', label: '阵法', quoteLabel: '阵诀' },
  功法: { glyph: '法', label: '功法', quoteLabel: '口诀' },
  符箓: { glyph: '符', label: '符箓', quoteLabel: '符咒' },
  灵兽: { glyph: '兽', label: '灵兽', quoteLabel: '志异' },
  材料: { glyph: '材', label: '天材地宝', quoteLabel: '记载' },
  货币: { glyph: '币', label: '货币' },
}
</script>

<script setup lang="ts">
// @ts-nocheck
import { ref, computed, watch, inject, h, nextTick, onBeforeUnmount, useSlots, useId } from 'vue'

const props = defineProps({
  content: { type: [String, Object, Array], default: '' },
  grade: { type: [String, Object], default: '' },
  grades: { type: Object, default: null },
  kinds: { type: Object, default: null },
  side: { type: String, default: 'auto' },
})
const slots = useSlots()

const open = ref(false)
const tipId=useId()
const prepared=ref(false)
let generation=0
let pinned=false
const flip = ref(false)
const root = ref(null)
const pop = ref(null)
const unfurl = ref({})
const replay = ref(0)

/* ---------- 两张表 ---------- */
const gInj = inject(TIP_GRADES, null)
const kInj = inject(TIP_KINDS, null)
const gradeMap = computed(() => normalizeGrades(gInj, props.grades))
const kindMap = computed(() => ({ ...DEFAULT_KINDS, ...(kInj || {}), ...(props.kinds || {}) }))
const gradeOf = (g) => g ? resolveGrade(g, gradeMap.value) : null
const kindOf = (k) => (k ? kindMap.value[k] || { label: k } : null)

/* ---------- 内容统一成物品结构 ---------- */
const item = computed(() => {
  const c = props.content
  if (typeof c === 'string' || Array.isArray(c)) return { desc: c }
  return c || {}
})
const itemGrade = computed(() => gradeOf(item.value.grade))
const trigGrade = computed(() => gradeOf(props.grade || item.value.grade))

/* 人物预览：图鉴人物卡搬进气泡 —— 字牌作像，只用墨色，不上品级色（显色太多伤美观） */
const person = computed(() => {
  const it = item.value
  if (it.kind !== '人物' || !it.name) return null
  const g = itemGrade.value
  return { glyph: String(it.name).trim().charAt(0) || '人', color: '', stage: g?.stage ?? -1 }
})

/* {文字|品级} / {文字|#色} → 片段 */
const MARK = /\{([^{}|]+)\|([^{}]+)\}/g
function segs(src) {
  if (src == null || src === '') return []
  if (Array.isArray(src)) return src.map((s) => (typeof s === 'string' ? { t: s } : s))
  const out = []; let last = 0; const s = String(src)
  for (const m of s.matchAll(MARK)) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) })
    out.push(gradeOf(m[2]) ? { t: m[1], grade: m[2] } : { t: m[1], color: m[2] })
    last = m.index + m[0].length
  }
  if (last < s.length) out.push({ t: s.slice(last) })
  return out
}
const plainOf = (x) => segs(x).map((p) => p.t).join('')

/* 拆字：标点不落行首、开引号不落行尾、英文数字整词；序号整卡连续 */
const OPEN = '“‘《（〈「『【([{'
const CLOSE = '，。、；：？！”’》）〉」』】…—·,.;:?!)]}%'
function tokenize(list, ctr) {
  const out = []
  for (const sg of list) {
    const g = gradeOf(sg.grade)
    const color = sg.color || g?.color
    const cls = g?.fx || ''
    for (const c of sg.t) {
      const prev = out[out.length - 1]
      if (/\s/.test(c)) { out.push({ t: c, sp: true }); continue }
      if (prev && !prev.sp && prev.color === color && (CLOSE.includes(c) || OPEN.includes(prev.t.at(-1))
        || (/\w/.test(c) && /\w$/.test(prev.t)))) { prev.t += c; continue }
      out.push({ t: c, color, cls })
    }
  }
  for (const k of out) if (!k.sp) k.i = ctr.n++
  return out
}

/* 属性值三种：文字 / { level, max } 点阵 / { value, max } 细线刻度 */
function statVal(v, ctr) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if ('level' in v) return { type: 'level', level: v.level, max: v.max || 9, i: ctr.n++ }
    if ('value' in v) return { type: 'meter', value: v.value, max: v.max || 100,
      text: tokenize([{ t: v.label ?? String(v.value) }], ctr), i: ctr.n }
  }
  return { type: 'text', toks: tokenize(segs(v), ctr) }
}

/* 占位值不显示：没记下来的字段（未记录/未知/不详/暂无/待补/略/同上）不进气泡，免得一屏全是空行 */
const PLACEHOLDER = /^(未记录|未知|不详|暂无|待补|略|同上)/
function isPlaceholder(v) {
  if (v == null) return true
  if (typeof v === 'object') return false
  const s = String(v).trim()
  return s === '' || PLACEHOLDER.test(s)
}

const view = computed(() => {
  const it = item.value, ctr = { n: 0 }, g = itemGrade.value, k = kindOf(it.kind)
  // meta：大阶、类别偏暗，小等用正文墨色点出来
  const metaSegs = [g && { t: g.tierLabel }, g?.subLabel && { t: g.subLabel, color: 'var(--_ink)' },
    k && { t: (g ? ' · ' : '') + k.label }].filter(Boolean)
  const stats = (Array.isArray(it.stats) ? it.stats : Object.entries(it.stats || {}))
    .filter(([, v]) => !isPlaceholder(typeof v === 'object' ? v.label ?? v.value : v))
  return {
    glyph: k?.glyph ? { t: k.glyph, i: ctr.n++, stage: g?.stage ?? -1 } : null,
    subs: g && g.sub >= 0 && g.subCount > 1 ? { n: g.subCount, on: g.sub + 1, i: ctr.n } : null,
    name: it.name ? tokenize([{ t: it.name }], ctr) : null,
    meta: metaSegs.length ? tokenize(metaSegs, ctr) : null,
    desc: tokenize(segs(it.desc), ctr),
    tags: (it.tags || []).map((t) => ({ t, i: ctr.n++ })),
    stats: stats.map(([key, v]) => ({ key: tokenize([{ t: key }], ctr), val: statVal(v, ctr) })),
    quote: it.quote ? { label: k?.quoteLabel || '', toks: tokenize(segs(it.quote), ctr) } : null,
    note: it.note ? tokenize(segs(it.note), ctr) : null,
  }
})

const plain = computed(() => {
  const it = item.value
  const stats = (Array.isArray(it.stats) ? it.stats : Object.entries(it.stats || {}))
    .filter(([, v]) => !isPlaceholder(typeof v === 'object' ? v.label ?? v.value : v))
  const sv = (v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? ('level' in v ? `${v.level}/${v.max || 9}` : `${v.label ?? v.value}/${v.max || 100}`) : plainOf(v))
  return [it.name, itemGrade.value?.label, kindOf(it.kind)?.label, plainOf(it.desc), (it.tags || []).join('、'),
    ...stats.map(([k, v]) => k + ' ' + sv(v)), plainOf(it.quote), plainOf(it.note)].filter(Boolean).join('，')
})

/* 一串字：空格原样，其余逐字浮起 */
const Toks = (p) => p.list.map((k) => (k.sp ? k.t
  : h('span', { class: ['tip-rise', k.cls], style: { '--i': k.i, color: k.color } }, k.t)))

/* ---------- 定位与开合（v62 修法：滚动容器夹取 + --sx 位移） ---------- */
function place() {
  const r = root.value.getBoundingClientRect()
  const hgt = pop.value.offsetHeight + 14
  flip.value = props.side === 'bottom' || (props.side === 'auto' && r.top < hgt)
  /* 纵向夹取：滚动容器上缘比视口更近时按容器算，上头放不下就翻到下面（往下顶可滚动看见，往上顶必被裁） */
  if (!flip.value && props.side === 'auto') {
    for (let e = root.value.parentElement; e && e !== document.body; e = e.parentElement) {
      const s = getComputedStyle(e)
      if (s.overflowY !== 'visible') {
        if (r.top - (e.getBoundingClientRect().top + 8) < hgt) flip.value = true
        break
      }
    }
  }
  const w = pop.value.offsetWidth, m = 8, vw = document.documentElement.clientWidth
  let lo = m, hi = vw - m
  for (let e = root.value.parentElement; e && e !== document.body; e = e.parentElement) {
    const s = getComputedStyle(e)
    if (s.overflowX !== 'visible') { const cr = e.getBoundingClientRect(); lo = Math.max(lo, cr.left + m); hi = Math.min(hi, cr.right - m); break }
  }
  if (hi - lo < w) { const c = (lo + hi) / 2; lo = c - w / 2; hi = c + w / 2 }
  pop.value.style.setProperty('--sx', '0px')
  const base = pop.value.getBoundingClientRect().left
  const anchor = r.left + r.width / 2
  const cx = Math.min(Math.max(anchor, lo + w / 2), hi - w / 2)
  pop.value.style.setProperty('--sx', (cx - w / 2 - base) + 'px')
  const ax = anchor - cx + w / 2, half = Math.min(r.width, w) / 2
  unfurl.value = { '--cl': Math.max(0, ax - half) + 'px', '--cr': Math.max(0, w - ax - half) + 'px' }
}
async function show() {
  if (open.value) return
  const token=++generation
  // A long chapter can contain hundreds of references to the same person.
  // Build the actual card only on first interaction, never while scanning prose.
  if (!prepared.value) { prepared.value=true; await nextTick() }
  if (token!==generation || !pop.value || !root.value) return
  place()
  await nextTick()
  if (token!==generation || !pop.value) return
  void pop.value.offsetWidth
  open.value = true
}
function hide() { generation++; pinned=false; open.value = false }
function onTriggerClick(e) {
  // Hover may have previewed the card before click. Pin it on that first
  // click; a second click, Escape or tapping outside dismisses it.
  if (e.pointerType==='mouse' && !pinned) { pinned=true; void show(); return }
  toggle()
}
function toggle() { open.value ? hide() : show() }

watch(() => props.content, async () => {
  if (!open.value) return
  replay.value++
  await nextTick(); if (open.value && pop.value && root.value) place()
}, { deep: true })

const mouse = (fn) => (e) => { if (e.pointerType === 'mouse') fn() }
const onEnter = mouse(show)
const onLeave = mouse(()=>{ if (!pinned) hide() })
function onDoc(e) { if (open.value && !root.value.contains(e.target)) hide() }
function onKey(e) { if (e.key === 'Escape') hide() }
function onTrigKey(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }

watch(open,(visible,_,cleanup)=>{
  if (!visible) return
  document.addEventListener('pointerdown', onDoc)
  document.addEventListener('keydown', onKey)
  cleanup(()=>{
    document.removeEventListener('pointerdown', onDoc)
    document.removeEventListener('keydown', onKey)
  })
})
onBeforeUnmount(()=>{ generation++ })

defineExpose({ show, hide, toggle })
</script>

<template>
  <span ref="root" class="tip" :class="{ 'is-open': open }"
    :style="trigGrade ? { '--_trig': trigGrade.color } : null"
    @pointerenter="onEnter" @pointerleave="onLeave" @focusout="hide">
    <span class="tip-trigger" role="button" tabindex="0" :aria-expanded="open" :aria-describedby="open ? tipId : undefined"
      @click.stop="onTriggerClick" @keydown="onTrigKey"><slot /></span>
    <span v-if="prepared" :id="tipId" ref="pop" class="tip-pop" :class="flip ? 'is-bottom' : 'is-top'"
      :style="{ ...unfurl, '--_g': itemGrade?.color }" role="tooltip"
      :aria-label="slots.content ? null : plain" :aria-hidden="!open">
      <span class="tip-face" :key="replay" :aria-hidden="slots.content ? null : 'true'">
        <slot name="content" :open="open" :grades="gradeMap" :kinds="kindMap">

          <span v-if="person" class="tip-person" :style="person.color ? { '--_pc': person.color } : null" aria-hidden="true">
            <span class="tip-avatar" :data-stage="person.stage">{{ person.glyph }}</span>
          </span>

          <span v-if="view.name || view.glyph" class="tip-head">
            <span class="tip-title">
              <span v-if="view.glyph" class="tip-glyph tip-rise" :data-stage="view.glyph.stage" :style="{ '--i': view.glyph.i }">{{ view.glyph.t }}</span>
              <span v-if="view.name" class="tip-name"><Toks :list="view.name" /></span>
            </span>
          </span>

          <span v-if="view.desc.length" class="tip-desc"><Toks :list="view.desc" /></span>

          <span v-if="view.tags.length || view.meta" class="tip-tags">
            <span v-for="tg in view.tags" :key="tg.t" class="tip-tag tip-rise" :style="{ '--i': tg.i }">{{ tg.t }}</span>
            <span v-if="view.meta" class="tip-meta">
              <span v-if="view.subs" class="tip-subs" :class="{ dense: view.subs.n > 5 }" :style="{ '--i': view.subs.i }">
                <span v-for="d in view.subs.n" :key="d" :class="{ on: d <= view.subs.on }" :style="{ '--d': d }" />
              </span>
              <span><Toks :list="view.meta" /></span>
            </span>
          </span>

          <span v-if="view.stats.length" class="tip-stats">
            <template v-for="(s, r) in view.stats" :key="r">
              <span class="tip-k"><Toks :list="s.key" /></span>
              <span v-if="s.val.type === 'text'" class="tip-v"><Toks :list="s.val.toks" /></span>
              <span v-else-if="s.val.type === 'level'" class="tip-v tip-level" :style="{ '--i': s.val.i }"
                :aria-label="`${s.val.level}/${s.val.max}`">
                <span v-for="d in s.val.max" :key="d" class="tip-dot" :class="{ on: d <= s.val.level }"
                  :style="{ '--d': d }" />
              </span>
              <span v-else class="tip-v tip-meter">
                <span class="tip-track" :style="{ '--p': s.val.value / s.val.max, '--i': s.val.i }" />
                <span class="tip-num"><Toks :list="s.val.text" /></span>
              </span>
            </template>
          </span>

          <span v-if="view.quote" class="tip-quote">
            <span v-if="view.quote.label" class="tip-qlabel">{{ view.quote.label }}</span>
            <span class="tip-qtext"><Toks :list="view.quote.toks" /></span>
          </span>

          <span v-if="view.note" class="tip-note"><Toks :list="view.note" /></span>
        </slot>
      </span>
    </span>
  </span>
</template>

<style scoped>
@layer components {

.tip {
  /* 外部覆盖 --tip-*，内部只用 --_* */
  --_accent: var(--tip-accent, var(--accent, #c9a86a));
  --_bg: var(--tip-bg, var(--surface, #131f19));
  --_ink: var(--tip-ink, var(--ink, #f2ead8));
  --_radius: var(--tip-radius, 10px);
  --_stagger: var(--tip-stagger, 16ms);
  --_width: var(--tip-width, 252px);
  --_serif: var(--tip-serif, "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", serif);
  --_dim: color-mix(in srgb, var(--_ink) 50%, transparent);
  --_faint: color-mix(in srgb, var(--_ink) 12%, transparent);
  position: relative; display: inline;
}

/* 触发词 */
.tip-trigger {
  color: var(--_trig, var(--_accent)); cursor: help; -webkit-tap-highlight-color: transparent;
  text-decoration: underline dotted color-mix(in srgb, currentColor 55%, transparent);
  text-underline-offset: 4px; text-decoration-thickness: 1px;
  transition: text-decoration-color .3s;
}
.is-open .tip-trigger { text-decoration-color: currentColor; text-decoration-style: solid; }
.tip-trigger:focus-visible { outline: 1px solid currentColor; outline-offset: 3px; border-radius: 3px; }

/* 定位与投影（v62 修法：left:0 + --sx 位移，不用 left:50%） */
.tip-pop {
  --_gc: var(--_g, var(--_ink));
  position: absolute; left: 0; z-index: 50;
  box-sizing: border-box; width: max-content; max-width: min(var(--_width), calc(100vw - 16px));
  transform: translateX(var(--sx, 0px));
  filter: drop-shadow(0 10px 22px rgb(0 0 0 / .45));
  opacity: 0; translate: 0 var(--dy); visibility: hidden; pointer-events: none;
  transition: opacity .18s var(--ease-out), translate .18s var(--ease-out), visibility 0s .18s;
}
.tip-pop.is-top { bottom: calc(100% + 8px); --dy: 3px; }
.tip-pop.is-bottom { top: calc(100% + 8px); --dy: -3px; }
.is-open .tip-pop {
  opacity: 1; translate: 0; visibility: visible; pointer-events: auto;
  transition: opacity .12s var(--ease-out), translate .18s var(--ease-out), visibility 0s;
}

/* 气泡面：磨砂浮层，从词宽的一道线展开 */
.tip-face {
  display: block; padding: 10px 13px 10px; border-radius: var(--_radius);
  background: var(--_bg);
  -webkit-backdrop-filter: blur(20px) saturate(1.6); backdrop-filter: blur(20px) saturate(1.6);
  box-shadow: inset 0 0 0 .5px var(--_faint);
  color: var(--_ink); font-size: var(--t-sub); line-height: 1.65; letter-spacing: .01em;
  white-space: normal; text-align: left; text-wrap: pretty;
  transition: clip-path 180ms var(--ease-out);
  text-indent: 0; /* 正文段首缩进不许继承进气泡，逐字跨度会被顶出 2em 空位 */
}
.is-top .tip-face { clip-path: inset(calc(100% - 1px) var(--cr, 40%) 0 var(--cl, 40%) round 1px); }
.is-bottom .tip-face { clip-path: inset(0 var(--cr, 40%) calc(100% - 1px) var(--cl, 40%) round 1px); }
.is-open .tip-face {
  clip-path: inset(0 0 0 0 round var(--_radius));
  transition: clip-path 220ms var(--ease-out);
}

/* 人物预览像：图鉴人物卡的字牌，品级色勾边；最高等实心反白 */
.tip-person { display: flex; justify-content: center; margin: 2px 0 8px; }
.tip-avatar {
  width: 46px; height: 46px; display: grid; place-items: center;
  font: 500 25px/1 var(--_serif); letter-spacing: 0;
  color: var(--_pc, var(--_ink));
  border-radius: 10px;
  background: color-mix(in srgb, var(--_pc, var(--_ink)) 9%, transparent);
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_pc, var(--_ink)) 50%, transparent);
}
.tip-avatar[data-stage="2"] {
  box-shadow: inset 0 0 0 1px var(--_pc, var(--_ink)), inset 0 0 0 3.5px color-mix(in srgb, var(--_pc, var(--_ink)) 45%, transparent);
  background: none;
}
.tip-avatar[data-stage="3"] { background: var(--_pc, var(--_ink)); color: var(--_bg); font-weight: 700; box-shadow: none; }

/* 抬头：字章 + 名字（宋体），只留名字，默认左对齐；品级·类别挪到中间区与标签同排 */
.tip-head { display: flex; align-items: center; margin-bottom: 4px; }
.tip-title { display: flex; align-items: center; gap: 7px; min-width: 0; }
.tip-glyph {
  flex: none; width: 17px; height: 17px; display: grid; place-items: center;
  font: 500 11px/1 var(--_serif); color: var(--_gc);
  border-radius: 4px; box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_gc) 55%, transparent);
  background: color-mix(in srgb, var(--_gc) 8%, transparent);
}
.tip-name { font: 600 15px/1.3 var(--_serif); letter-spacing: .06em; white-space: nowrap; }
.tip-meta { display: flex; align-items: center; margin-left: auto; font-size: var(--t-mini); color: var(--_dim); letter-spacing: .08em; white-space: nowrap; }

/* 阶内第几等：不靠颜色，靠形
   字章形制：0 细线淡框 → 1 实线框 → 2 双线框 → 3 实心反白（最高等）
   刻痕：空心是未到，实心是已到，用正文墨色 */
.tip-glyph[data-stage="0"] { box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_gc) 35%, transparent); background: none; }
.tip-glyph[data-stage="1"] { box-shadow: inset 0 0 0 1px var(--_gc); background: none; }
.tip-glyph[data-stage="2"] {
  box-shadow: inset 0 0 0 1px var(--_gc), inset 0 0 0 2.5px transparent, inset 0 0 0 3px color-mix(in srgb, var(--_gc) 60%, transparent);
  background: none;
}
.tip-glyph[data-stage="3"] { box-shadow: none; background: var(--_gc); color: var(--_bg); font-weight: 700; }

.tip-subs { display: flex; align-items: center; gap: 2.5px; margin-right: 7px; }
.tip-subs > span {
  width: 2px; height: 9px; border-radius: 1px;
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_ink) 38%, transparent);
}
.tip-subs.dense { gap: 1.5px; }
.tip-subs.dense > span { width: 1px; height: 8px; }
.tip-subs > span.on { background: color-mix(in srgb, var(--_ink) 85%, transparent); box-shadow: none; }
.is-open .tip-subs > span {
  animation: tipTick 220ms var(--ease-out) both;
  animation-delay: calc(30ms + min(var(--i) * var(--_stagger), 150ms) + var(--d) * 20ms);
}
@keyframes tipTick { from { opacity: 0; transform: scaleY(.9); } }

.tip-desc { display: block; }

/* 属性词：细描边小字；品级·类别靠右同排，放不下换行不重叠 */
.tip-tags { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 6px; }
.tip-tag {
  padding: 0 6px; font-size: var(--t-mini); line-height: 17px; color: var(--_dim); letter-spacing: .08em;
  border-radius: 4px; box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_ink) 22%, transparent);
}

/* 属性表 */
.tip-stats {
  display: grid; grid-template-columns: auto 1fr; align-items: center; gap: 2px 16px;
  margin-top: 8px; padding-top: 7px; font-size: var(--t-cap);
  border-top: .5px solid var(--_faint);
}
.tip-k { color: var(--_dim); letter-spacing: .06em; }
.tip-v { justify-self: end; text-align: right; font-variant-numeric: tabular-nums; }

/* 层数点阵：依次点亮 */
.tip-level { display: flex; gap: 4px; }
.tip-dot {
  width: 5px; height: 5px; border-radius: 50%;
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_ink) 35%, transparent);
}
.tip-dot.on { background: var(--_gc); box-shadow: none; }
.is-open .tip-dot {
  animation: tipPop 220ms var(--ease-out) both;
  animation-delay: calc(30ms + min(var(--i) * var(--_stagger), 150ms) + var(--d) * 20ms);
}

/* 刻度：一根细线从左生长 */
.tip-meter { display: flex; align-items: center; gap: 8px; }
.tip-track {
  position: relative; width: 64px; height: 2px; border-radius: 1px; overflow: hidden;
  background: var(--_faint);
}
.tip-track::after {
  content: ""; position: absolute; inset: 0; border-radius: inherit; background: var(--_gc);
  transform-origin: left; transform: scaleX(var(--p));
}
.is-open .tip-track::after {
  animation: tipGrow 220ms var(--ease-out) both;
  animation-delay: calc(60ms + min(var(--i) * var(--_stagger), 150ms));
}

/* 铭文 / 口诀：宋体，前缀小字 */
.tip-quote { display: flex; align-items: baseline; gap: 8px; margin-top: 8px; }
.tip-qlabel { flex: none; font-size: var(--t-mini); color: var(--_dim); letter-spacing: .08em; }
.tip-qtext { font: 13px/1.6 var(--_serif); color: color-mix(in srgb, var(--_ink) 82%, transparent); letter-spacing: .08em; }

.tip-note { display: block; margin-top: 6px; font-size: var(--t-mini); color: var(--_dim); }

/* 品级特效挂钩：fx-名字，外部可用 :deep(.fx-xxx) 追加 */
.tip-face :deep(.fx-glow) { text-shadow: 0 0 10px color-mix(in srgb, currentColor 45%, transparent); }
/* 阶内最高等：极淡一层光，比 glow 收得更紧 */
.tip-face :deep(.fx-peak) { text-shadow: 0 0 6px color-mix(in srgb, currentColor 28%, transparent); }

/* 逐字浮起：只动 transform 和 opacity；自定义插槽里加 tip-rise 也生效 */
.tip-face :deep(.tip-rise) { display: inline-block; }
.tip-face .tip-glyph { display: grid; }
.is-open .tip-face :deep(.tip-rise) {
  animation: tipRise 220ms var(--ease-out) both;
  animation-delay: calc(30ms + min(var(--i, 0) * var(--_stagger), 150ms));
}
@keyframes tipRise {
  from { opacity: 0; transform: translateY(.55em); }
  35% { opacity: 1; }
  to { opacity: 1; transform: none; }
}
@keyframes tipPop { from { opacity: 0; transform: scale(.95); } to { opacity: 1; transform: none; } }
@keyframes tipGrow { from { opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  .tip-pop { transition: opacity .12s var(--ease-out), translate .18s var(--ease-out), visibility 0s; }
  .tip-face, .is-open .tip-face { clip-path: none; transition: none; }
  .is-open .tip-face :deep(.tip-rise), .is-open .tip-dot, .is-open .tip-track::after, .is-open .tip-subs > span { animation: none; }
}

}
</style>
