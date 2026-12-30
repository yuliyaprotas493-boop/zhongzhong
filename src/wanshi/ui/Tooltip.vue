<!--
  Tooltip 气泡提示 · 展卷浮卡 · 信息 / 图片秒切（Vue 3 单文件组件，零依赖）
  特点：
  1. Teleport to body 固定视口定位，彻底根除层叠穿层与滚动裁剪；
  2. 单面克制卡片 + 语义墨色分级 + 素纸/夜读高对比度自适应；
  3. 带图条目支持单击卡片在「资料 ↔ 图片」间即时切换，双击触发词直达图片；
  4. 展卷浮字动效、整数定位零模糊、全程可打断、信息/图片秒切。
-->
<script lang="ts">
// @ts-nocheck
export const TIP_GRADES = Symbol('tip-grades')
export const TIP_KINDS = Symbol('tip-kinds')

let activeTooltipHide: (() => void) | null = null

/* ---------- 品级：大阶（有序，数量不限）× 阶内小等 ---------- */
const CN = ['一','二','三','四','五','六','七','八','九','十','十一','十二','十三']
const STAGE = [{ key: '初', label: '初期' }, { key: '中', label: '中期' }, { key: '后', label: '后期' },
  { key: '圆满', label: '大圆满', fx: 'peak' }]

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
  aliases: { 灵: '筑基', 玄: '结丹', 地: '元婴', 天: '化神', 仙: '真仙', 金丹: '结丹', 假丹: '结丹' },
}

export const CLASSIC_GRADES = {
  tiers: ['凡', { key: '黄', color: 'oklch(0.72 0.05 92)' }, '玄', '地', '天', '圣', '仙', { key: '神', fx: 'glow' }],
  subs: ['下', '中', '上', { key: '极', fx: 'peak' }],
  tierSuffix: '阶', subSuffix: '品',
  aliases: { 灵: '黄' },
}

const SEP = /[·・.\-/\s]+/
const r3 = (x) => Math.round(x * 1000) / 1000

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

export function autoTierColor(i, n) {
  const x = n > 1 ? (i / (n - 1)) * (RAMP.length - 1) : 0
  const k = Math.min(Math.floor(x), RAMP.length - 2), f = x - k
  const [a, b] = [RAMP[k], RAMP[k + 1]]
  let L, C, H
  if (Math.abs(b[2] - a[2]) > 180) [L, C, H] = f < 0.5 ? a : b
  else [L, C, H] = a.map((v, j) => v + (b[j] - v) * f)
  return `oklch(${r3(L)} ${r3(C)} ${Math.round(H)})`
}

export function normalizeGrades(...layers) {
  let cfg = { ...DEFAULT_GRADES, tiers: [...DEFAULT_GRADES.tiers], aliases: { ...DEFAULT_GRADES.aliases } }
  for (const L of layers) {
    if (!L) continue
    if (Array.isArray(L.tiers) || Array.isArray(L.subs) || 'tierSuffix' in L || 'subSuffix' in L) {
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
  if (typeof s === 'number') return s >= 1 && s <= tier.subs.length ? s - 1 : -1
  return tier.subs.findIndex((x) => x.key === s || x.label === s)
}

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
        const t = tierOf(k); if (!t) continue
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
    color: tier.color,
    stage: sub < 0 || m < 2 ? -1 : sub === m - 1 ? 3 : Math.floor((sub / (m - 1)) * 3),
    fx: [tier.fx, sx?.fx].filter(Boolean).map((f) => 'fx-' + f).join(' '),
    rank: tier.offset + Math.max(sub, 0),
  }
}

export function gradeRank(g, table) {
  return resolveGrade(g, table)?.rank ?? -1
}

export const DEFAULT_KINDS = {
  人物: { glyph: '人', label: '人物' },
  地点: { glyph: '地', label: '地点' },
  宗门: { glyph: '宗', label: '宗门' },
  组织: { glyph: '组', label: '组织' },
  势力: { glyph: '势', label: '势力' },
  物品: { glyph: '物', label: '物品' },
  器物: { glyph: '器', label: '器物' },
  文献: { glyph: '文', label: '文献' },
  载具: { glyph: '载', label: '载具' },
  道具: { glyph: '具', label: '道具' },
  技能: { glyph: '技', label: '技能' },
  秘术: { glyph: '术', label: '秘术' },
  建筑: { glyph: '筑', label: '建筑' },
  区域: { glyph: '域', label: '区域' },
  线索: { glyph: '线', label: '线索' },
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

const FALLBACK_ITEM_GRADE_RE = /^凡(?:品|俗)?(?:[·・.\s]*(?:下|中|上|极)品?)?$/u
const NON_ITEM_GRADE_KINDS = new Set(['人物', '地点', '宗门', '组织', '势力', '货币', '建筑', '区域'])
function isSuppressedGrade(gradeRaw, kind) {
  const s = gradeRaw == null ? '' : String(gradeRaw).trim()
  if (!s) return true
  if (typeof kind === 'string' && NON_ITEM_GRADE_KINDS.has(kind.trim()) && FALLBACK_ITEM_GRADE_RE.test(s)) return true
  return false
}

function resolveTone(kind) {
  if (!kind) return 'misc'
  const k = String(kind).trim()
  if (k === '人物') return 'person'
  if (['法宝', '剑', '丹药', '符箓', '灵兽', '材料', '物品', '装备', '器物', '道具'].includes(k)) return 'artifact'
  if (['功法', '阵法', '秘术', '技能', '术法', '心法'].includes(k)) return 'art'
  if (['地点', '宗门', '势力', '组织', '区域', '门派'].includes(k)) return 'place'
  return 'misc'
}

function meaningfulGradeColor(g) {
  if (!g || !g.color) return ''
  if (g.key === '凡' || g.key === '凡品') return ''
  if (String(g.color).trim().toLowerCase() === '#a9a59b') return ''
  return g.color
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
const mode = ref<'info' | 'image'>('info')
const tipId = useId()
const prepared = ref(false)
let generation = 0
let pinned = false
let leaveTimer = null
let rafId = 0
let lastTriggerClickAt = 0
const DOUBLE_CLICK_MS = 320

const flip = ref(false)
const root = ref(null)
const pop = ref(null)
const popPos = ref({})
const unfurl = ref({})
const replay = ref(0)

/* ---------- 两张表 ---------- */
const gInj = inject(TIP_GRADES, null)
const kInj = inject(TIP_KINDS, null)
const gradeMap = computed(() => normalizeGrades(gInj, props.grades))
const kindMap = computed(() => ({ ...DEFAULT_KINDS, ...(kInj || {}), ...(props.kinds || {}) }))
const gradeOf = (g) => (g ? resolveGrade(g, gradeMap.value) : null)
const kindOf = (k) => (k ? kindMap.value[k] || { label: k } : null)

/* ---------- 内容统一成物品结构 ---------- */
const item = computed(() => {
  const c = props.content
  if (typeof c === 'string' || Array.isArray(c)) return { desc: c }
  return c || {}
})
const itemImage = computed(() => (typeof item.value.image === 'string' ? item.value.image.trim() : ''))
const hasImage = computed(() => itemImage.value.length > 0)
watch(hasImage, (ok) => { if (!ok && mode.value === 'image') mode.value = 'info' })

const effectiveGradeRaw = computed(() => (isSuppressedGrade(item.value.grade, item.value.kind) ? '' : item.value.grade))
const itemGrade = computed(() => gradeOf(effectiveGradeRaw.value))
const trigGrade = computed(() => gradeOf(props.grade || effectiveGradeRaw.value))
const VALID_TONES = new Set(['person', 'artifact', 'art', 'place', 'misc'])
const entityTone = computed(() => {
  const explicit = item.value.tone
  if (typeof explicit === 'string' && VALID_TONES.has(explicit)) return explicit
  return resolveTone(item.value.kind)
})
const trigColor = computed(() => meaningfulGradeColor(trigGrade.value))
const cardGradeColor = computed(() => meaningfulGradeColor(itemGrade.value))

const person = computed(() => {
  const it = item.value
  if ((it.kind !== '人物' && entityTone.value !== 'person') || !it.name) return null
  const g = itemGrade.value
  return { glyph: String(it.name).trim().charAt(0) || '人', stage: g?.stage ?? -1 }
})

/* {文字|品级} / {文字|#色} → 片段 */
const MARK = /\{([^{}|]+)\|([^{}]+)\}/g
function segs(src) {
  if (src == null || src === '') return []
  if (Array.isArray(src)) return src.map((s) => (typeof s === 'string' ? { t: s } : s))
  const out = []; let last = 0; const s = String(src)
  for (const m of s.matchAll(MARK)) {
    if (m.index > last) out.push({ t: s.slice(last, m.index) })
    const g = gradeOf(m[2])
    out.push(g ? { t: m[1], grade: m[2] } : { t: m[1], color: m[2] })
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

const Toks = (p) => p.list.map((k) => {
  if (k.sp) return k.t
  const hasTok = !!k.color && !k.color.startsWith('var(')
  return h('span', {
    class: ['tip-rise', k.cls, hasTok ? 'has-tok-color' : ''],
    style: hasTok
      ? { '--i': k.i, '--_tok': k.color }
      : { '--i': k.i, color: k.color },
  }, k.t)
})

function statVal(v, ctr) {
  if (v && typeof v === 'object' && !Array.isArray(v)) {
    if ('level' in v) return { type: 'level', level: v.level, max: v.max || 9, i: ctr.n++ }
    if ('value' in v) return { type: 'meter', value: v.value, max: v.max || 100,
      text: tokenize([{ t: v.label ?? String(v.value) }], ctr), i: ctr.n }
  }
  return { type: 'text', toks: tokenize(segs(v), ctr) }
}

const PLACEHOLDER = /^(未记录|未知|不详|暂无|待补|略|同上)/
function isPlaceholder(v) {
  if (v == null) return true
  if (typeof v === 'object') return false
  const s = String(v).trim()
  return s === '' || PLACEHOLDER.test(s)
}

const view = computed(() => {
  const it = item.value, ctr = { n: 0 }, g = itemGrade.value, k = kindOf(it.kind)
  const rawG = effectiveGradeRaw.value ? String(effectiveGradeRaw.value).trim() : ''
  const subtitle = typeof it.subtitle === 'string' ? it.subtitle.trim() : ''
  const metaSegs = []
  if (g) {
    metaSegs.push({ t: g.tierLabel })
    if (g.subLabel) metaSegs.push({ t: g.subLabel, color: 'var(--_ink)' })
  } else if (rawG) {
    metaSegs.push({ t: rawG })
  }
  if (subtitle && subtitle !== k?.label) metaSegs.push({ t: (metaSegs.length ? ' · ' : '') + subtitle })
  if (k?.label && k.label !== subtitle) metaSegs.push({ t: (metaSegs.length ? ' · ' : '') + k.label })
  const stats = (Array.isArray(it.stats) ? it.stats : Object.entries(it.stats || {}))
    .filter(([, v]) => !isPlaceholder(typeof v === 'object' ? v.label ?? v.value : v))
  const glyphChar = (typeof it.glyph === 'string' && it.glyph.trim() ? it.glyph.trim().slice(0, 1) : '') || k?.glyph
  const qLabel = (typeof it.quoteLabel === 'string' && it.quoteLabel.trim()) || k?.quoteLabel || ''
  return {
    glyph: glyphChar ? { t: glyphChar, i: ctr.n++, stage: g?.stage ?? -1 } : null,
    subs: g && g.sub >= 0 && g.subCount > 1 ? { n: g.subCount, on: g.sub + 1, i: ctr.n } : null,
    name: it.name ? String(it.name) : '',
    nameToks: it.name ? tokenize([{ t: String(it.name) }], ctr) : null,
    meta: metaSegs.map((s) => s.t).join(''),
    metaToks: metaSegs.length ? tokenize(metaSegs, ctr) : null,
    desc: tokenize(segs(it.desc), ctr),
    tags: (it.tags || []).filter(Boolean).map((t) => ({ t, i: ctr.n++ })),
    stats: stats.map(([key, v]) => ({ key: tokenize([{ t: String(key) }], ctr), val: statVal(v, ctr) })),
    quote: it.quote ? { label: qLabel, toks: tokenize(segs(it.quote), ctr) } : null,
    note: it.note ? tokenize(segs(it.note), ctr) : null,
  }
})

const plain = computed(() => {
  const it = item.value
  const stats = (Array.isArray(it.stats) ? it.stats : Object.entries(it.stats || {}))
    .filter(([, v]) => !isPlaceholder(typeof v === 'object' ? v.label ?? v.value : v))
  const sv = (v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? ('level' in v ? `${v.level}/${v.max || 9}` : `${v.label ?? v.value}/${v.max || 100}`) : plainOf(v))
  return [view.value.name, view.value.meta, plainOf(it.desc), view.value.tags.map((t) => t.t).join('、'),
    ...stats.map(([k, v]) => k + ' ' + sv(v)), plainOf(it.quote), plainOf(it.note)].filter(Boolean).join('，')
})

/* ---------- Viewport-fixed 定位与可打断状态机 ---------- */
function clearLeave() {
  if (leaveTimer) { clearTimeout(leaveTimer); leaveTimer = null }
}

function place() {
  if (!root.value || !pop.value) return
  const r = root.value.getBoundingClientRect()
  const w = pop.value.offsetWidth
  const h = pop.value.offsetHeight
  const vw = document.documentElement.clientWidth
  const vh = document.documentElement.clientHeight
  const m = 12
  const gap = 8

  flip.value = props.side === 'bottom' || (props.side === 'auto' && r.top < h + gap + m && (vh - r.bottom) > r.top)

  const anchor = r.left + r.width / 2
  const x = Math.min(Math.max(anchor - w / 2, m), Math.max(m, vw - w - m))
  const y = flip.value ? Math.min(vh - h - m, r.bottom + gap) : Math.max(m, r.top - h - gap)
  const ax = anchor - x
  const half = Math.min(r.width, w) / 2

  popPos.value = {
    '--tx': Math.round(x) + 'px',
    '--ty': Math.round(y) + 'px',
  }
  unfurl.value = {
    '--cl': Math.max(0, ax - half) + 'px',
    '--cr': Math.max(0, w - ax - half) + 'px',
  }
}

async function show(targetMode: 'info' | 'image' = 'info') {
  clearLeave()
  if (activeTooltipHide && activeTooltipHide !== hide) activeTooltipHide()
  activeTooltipHide = hide
  const nextMode: 'info' | 'image' = targetMode === 'image' && hasImage.value ? 'image' : 'info'
  if (open.value) {
    if (mode.value !== nextMode) setMode(nextMode)
    return
  }
  mode.value = nextMode
  const token = ++generation
  if (!prepared.value) {
    prepared.value = true
    await nextTick()
  }
  if (token !== generation || !pop.value || !root.value) return
  place()
  await nextTick()
  if (token !== generation || !pop.value || !root.value) return
  void pop.value.offsetWidth
  open.value = true
}

function hide() {
  clearLeave()
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
  generation++
  pinned = false
  open.value = false
  if (activeTooltipHide === hide) activeTooltipHide = null
}

function setMode(next: 'info' | 'image') {
  if (next === 'image' && !hasImage.value) return
  pinned = true
  mode.value = next
  nextTick(() => { if (open.value) place() })
}

function onTriggerClick() {
  const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
  const isDouble = now - lastTriggerClickAt <= DOUBLE_CLICK_MS
  lastTriggerClickAt = now

  if (!open.value || !pinned) {
    pinned = true
    void show('info')
    return
  }
  if (isDouble && hasImage.value && mode.value === 'info') {
    setMode('image')
    return
  }
  lastTriggerClickAt = 0
  hide()
}

function onCardClick() {
  if (!hasImage.value) return
  const sel = typeof window !== 'undefined' ? window.getSelection?.()?.toString().trim() : ''
  if (sel) return
  setMode(mode.value === 'info' ? 'image' : 'info')
}

function onImageLoad() {
  if (open.value && mode.value === 'image') place()
}

function toggle() { open.value ? hide() : void show('info') }

function scheduleLeave() {
  clearLeave()
  if (pinned) return
  leaveTimer = setTimeout(() => {
    leaveTimer = null
    if (!pinned) hide()
  }, 75)
}

const mouse = (fn) => (e) => { if (e.pointerType === 'mouse') fn() }
const onEnter = mouse(() => void show('info'))
const onLeave = mouse(scheduleLeave)
const onPopEnter = mouse(clearLeave)
const onPopLeave = mouse(scheduleLeave)

function onDoc(e) {
  if (!open.value) return
  const t = e.target
  if (root.value?.contains(t) || pop.value?.contains(t)) return
  hide()
}
function onKey(e) { if (e.key === 'Escape') hide() }
function onTrigKey(e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle() } }

function onScrollOrResize() {
  if (!open.value || rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    if (!open.value || !root.value) return
    const r = root.value.getBoundingClientRect()
    const vh = document.documentElement.clientHeight
    if (r.bottom < 0 || r.top > vh) { hide(); return }
    place()
  })
}

watch(
  () => [plain.value, itemImage.value, effectiveGradeRaw.value, item.value.kind],
  () => {
    if (!open.value) return
    replay.value++
    nextTick(() => { if (open.value && pop.value && root.value) place() })
  },
)

watch(open, (visible, _, cleanup) => {
  if (!visible) return
  document.addEventListener('pointerdown', onDoc)
  document.addEventListener('keydown', onKey)
  window.addEventListener('scroll', onScrollOrResize, { passive: true, capture: true })
  window.addEventListener('resize', onScrollOrResize, { passive: true })
  cleanup(() => {
    document.removeEventListener('pointerdown', onDoc)
    document.removeEventListener('keydown', onKey)
    window.removeEventListener('scroll', onScrollOrResize, { capture: true })
    window.removeEventListener('resize', onScrollOrResize)
    if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
  })
})

onBeforeUnmount(() => {
  clearLeave()
  generation++
  if (rafId) { cancelAnimationFrame(rafId); rafId = 0 }
  if (activeTooltipHide === hide) activeTooltipHide = null
})

defineExpose({ show, hide, toggle })
</script>

<template>
  <span ref="root" class="tip" :class="{ 'is-open': open }" :data-tone="entityTone"
    :style="trigColor ? { '--_raw-trig': trigColor } : null"
    @pointerenter="onEnter" @pointerleave="onLeave">
    <span class="tip-trigger" role="button" tabindex="0" :aria-expanded="open" :aria-describedby="open ? tipId : undefined"
      @click.stop="onTriggerClick" @keydown="onTrigKey"><slot /></span>
    <Teleport to="body">
      <div v-if="prepared" :id="tipId" ref="pop" class="tip-pop"
        :class="[flip ? 'is-bottom' : 'is-top', { 'is-open': open, 'is-image': mode === 'image' && hasImage }]"
        :data-tone="entityTone"
        :style="{ ...popPos, ...unfurl, ...(cardGradeColor ? { '--_raw-g': cardGradeColor } : {}) }"
        role="tooltip"
        :aria-label="slots.content ? null : plain"
        :aria-hidden="!open"
        @pointerenter="onPopEnter"
        @pointerleave="onPopLeave">
        <div class="tip-face" :key="replay" :class="{ 'is-flippable': hasImage }" :aria-hidden="slots.content ? null : 'true'" @click.stop="onCardClick">
          <div v-if="slots.content" class="tip-body">
            <slot name="content" :open="open" :grades="gradeMap" :kinds="kindMap" />
          </div>

          <div v-else-if="mode === 'image' && hasImage" class="tip-photo-stage">
            <img :src="itemImage" :alt="view.name" class="tip-photo" @load="onImageLoad" />
            <div class="tip-photo-caption">
              <span v-if="view.name" class="tip-photo-name">{{ view.name }}</span>
              <span v-if="view.meta" class="tip-photo-meta">{{ view.meta }}</span>
            </div>
          </div>

          <div v-else class="tip-info">
            <div v-if="person || hasImage" class="tip-person" aria-hidden="true">
              <img v-if="hasImage" :src="itemImage" alt="" class="tip-thumb" />
              <span v-else class="tip-avatar" :data-stage="person.stage">{{ person.glyph }}</span>
            </div>

            <div v-if="view.nameToks || (!person && view.glyph)" class="tip-head">
              <span v-if="!person && view.glyph" class="tip-glyph tip-rise" :data-stage="view.glyph.stage" :style="{ '--i': view.glyph.i }" aria-hidden="true">{{ view.glyph.t }}</span>
              <span v-if="view.nameToks" class="tip-name"><Toks :list="view.nameToks" /></span>
            </div>

            <p v-if="view.desc.length" class="tip-desc"><Toks :list="view.desc" /></p>

            <div v-if="view.tags.length || view.metaToks || view.subs" class="tip-tags">
              <span v-for="tg in view.tags" :key="tg.t" class="tip-tag tip-rise" :style="{ '--i': tg.i }">{{ tg.t }}</span>
              <span v-if="view.metaToks || view.subs" class="tip-meta">
                <span v-if="view.subs" class="tip-subs" :class="{ dense: view.subs.n > 5 }" :style="{ '--i': view.subs.i }">
                  <span v-for="d in view.subs.n" :key="d" :class="{ on: d <= view.subs.on }" :style="{ '--d': d }" />
                </span>
                <span v-if="view.metaToks"><Toks :list="view.metaToks" /></span>
              </span>
            </div>

            <div v-if="view.stats.length" class="tip-stats">
              <template v-for="(s, r) in view.stats" :key="r">
                <span class="tip-k"><Toks :list="s.key" /></span>
                <span v-if="s.val.type === 'text'" class="tip-v"><Toks :list="s.val.toks" /></span>
                <span v-else-if="s.val.type === 'level'" class="tip-v tip-level" :style="{ '--i': s.val.i }" :aria-label="`${s.val.level}/${s.val.max}`">
                  <span v-for="d in s.val.max" :key="d" class="tip-dot" :class="{ on: d <= s.val.level }" :style="{ '--d': d }" />
                </span>
                <span v-else class="tip-v tip-meter">
                  <span class="tip-track" :style="{ '--p': s.val.value / s.val.max, '--i': s.val.i }" />
                  <span class="tip-num"><Toks :list="s.val.text" /></span>
                </span>
              </template>
            </div>

            <div v-if="view.quote" class="tip-quote">
              <span v-if="view.quote.label" class="tip-qlabel">{{ view.quote.label }}</span>
              <span class="tip-qtext"><Toks :list="view.quote.toks" /></span>
            </div>

            <p v-if="view.note" class="tip-note"><Toks :list="view.note" /></p>
          </div>
        </div>
      </div>
    </Teleport>
  </span>
</template>

<style scoped>
@layer components {

/* ---------- 语义墨色映射（触发词与浮卡共用） ---------- */
.tip[data-tone="person"], .tip-pop[data-tone="person"] { --_tone: var(--zz-ent-person, #A94824); }
.tip[data-tone="artifact"], .tip-pop[data-tone="artifact"] { --_tone: var(--zz-ent-artifact, #1F6E5D); }
.tip[data-tone="art"], .tip-pop[data-tone="art"] { --_tone: var(--zz-ent-art, #3B5482); }
.tip[data-tone="place"], .tip-pop[data-tone="place"] { --_tone: var(--zz-ent-place, #7D5726); }
.tip[data-tone="misc"], .tip-pop[data-tone="misc"] { --_tone: var(--zz-ent-misc, #784866); }

.tip {
  --_trig-ink: color-mix(in srgb, var(--_raw-trig, var(--_tone)) 78%, #141210);
  position: relative;
  display: inline;
}
:global(:root[data-theme=night]) .tip,
:global(:root[data-skin=night]) .tip {
  --_trig-ink: color-mix(in srgb, var(--_raw-trig, var(--_tone)) 88%, #FFFFFF);
}

/* ---------- 触发词 ---------- */
.tip-trigger {
  color: var(--_trig-ink);
  cursor: pointer;
  border-radius: 4px;
  padding: 0 2px;
  margin: 0 -2px;
  -webkit-tap-highlight-color: transparent;
  text-decoration: underline dotted color-mix(in srgb, currentColor 48%, transparent);
  text-underline-offset: 4px;
  text-decoration-thickness: 1px;
  transition: background-color 120ms ease, text-decoration-color 120ms ease;
}
@media (hover: hover) {
  .tip-trigger:hover {
    background: color-mix(in srgb, currentColor 10%, transparent);
    text-decoration-style: solid;
    text-decoration-color: color-mix(in srgb, currentColor 82%, transparent);
  }
}
.tip.is-open .tip-trigger {
  background: color-mix(in srgb, currentColor 10%, transparent);
  text-decoration-style: solid;
  text-decoration-color: color-mix(in srgb, currentColor 82%, transparent);
}
.tip-trigger:focus-visible {
  outline: 1.5px solid color-mix(in srgb, currentColor 75%, transparent);
  outline-offset: 2px;
  border-radius: 4px;
}

/* ---------- 浮卡容器：纯整数 left/top 定位，绝不模糊文字 ---------- */
.tip-pop {
  --_bg: var(--zz-pop-bg, #FFFFFF);
  --_border: var(--zz-pop-border, rgba(23, 23, 23, .13));
  --_shadow: var(--zz-pop-shadow, 0 4px 14px rgba(23, 23, 23, .08), 0 20px 44px -10px rgba(23, 23, 23, .18));
  --_ink: var(--zz-ink, #171717);
  --_radius: var(--tip-radius, 12px);
  --_stagger: var(--tip-stagger, 16ms);
  --_serif: var(--tip-serif, "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STSong", serif);
  --_dim: color-mix(in srgb, var(--_ink) 54%, transparent);
  --_faint: color-mix(in srgb, var(--_ink) 10%, transparent);
  --_gc: color-mix(in srgb, var(--_raw-g, var(--_tone)) 78%, #141210);

  position: fixed;
  left: var(--tx, 0px);
  top: var(--ty, 0px);
  z-index: 260;
  box-sizing: border-box;
  width: max-content;
  max-width: min(260px, calc(100vw - 24px));
  font-family: var(--sans, system-ui, -apple-system, sans-serif);
  opacity: 0;
  translate: 0 var(--dy, 0px);
  visibility: hidden;
  pointer-events: none;
  transition: opacity 90ms ease-out, translate 90ms ease-out, visibility 0s 90ms;
}
:global(:root[data-theme=night]) .tip-pop,
:global(:root[data-skin=night]) .tip-pop {
  --_gc: color-mix(in srgb, var(--_raw-g, var(--_tone)) 88%, #FFFFFF);
}
.tip-pop.is-top { --dy: 3px; }
.tip-pop.is-bottom { --dy: -3px; }
.tip-pop.is-open {
  opacity: 1;
  translate: none;
  visibility: visible;
  pointer-events: auto;
  transition: opacity 120ms ease-out, translate 120ms ease-out, visibility 0s;
}
.tip-pop.is-image {
  width: min(260px, calc(100vw - 24px));
}

/* ---------- 单面卡片：展卷 clip-path 展开、整数定位零模糊、无多余按钮 ---------- */
.tip-face {
  position: relative;
  display: block;
  border-radius: var(--_radius);
  background: var(--_bg);
  border: 1px solid var(--_border);
  box-shadow: var(--_shadow);
  color: var(--_ink);
  font-size: 13px;
  line-height: 1.68;
  letter-spacing: .01em;
  white-space: normal;
  text-align: left;
  text-wrap: pretty;
  text-indent: 0;
  overflow: hidden;
  transition: clip-path 180ms var(--ease-out, cubic-bezier(0, 0, .2, 1));
}
.tip-pop.is-top .tip-face { clip-path: inset(calc(100% - 1px) var(--cr, 40%) 0 var(--cl, 40%) round 1px); }
.tip-pop.is-bottom .tip-face { clip-path: inset(0 var(--cr, 40%) calc(100% - 1px) var(--cl, 40%) round 1px); }
.tip-pop.is-open .tip-face {
  clip-path: inset(0 0 0 0 round var(--_radius));
  transition: clip-path 220ms var(--ease-out, cubic-bezier(0, 0, .2, 1));
}
:global(:root:is([data-material=real], [data-material=natural])) .tip-face {
  background: var(--zz-glass-bg-strong, var(--_bg));
  -webkit-backdrop-filter: var(--zz-glass-blur);
  backdrop-filter: var(--zz-glass-blur);
  border-color: var(--zz-glass-border, var(--_border));
  box-shadow: var(--zz-glass-shadow, var(--_shadow));
}

.tip-face.is-flippable { cursor: pointer; }

/* ---------- 资料态：复刻原本干净克制的书笺排版 ---------- */
.tip-info {
  padding: 12px 14px;
}
.tip-person {
  display: flex;
  justify-content: center;
  margin: 2px 0 8px;
}
.tip-thumb {
  width: 48px;
  height: 48px;
  border-radius: 10px;
  object-fit: cover;
  box-shadow: inset 0 0 0 .5px rgba(0, 0, 0, .12);
}
.tip-avatar {
  width: 44px;
  height: 44px;
  display: grid;
  place-items: center;
  font: 500 24px/1 var(--_serif);
  color: var(--_gc);
  border-radius: 10px;
  background: color-mix(in srgb, var(--_gc) 8%, transparent);
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_gc) 42%, transparent);
}
.tip-avatar[data-stage="2"] {
  box-shadow: inset 0 0 0 1px var(--_gc), inset 0 0 0 3px color-mix(in srgb, var(--_gc) 40%, transparent);
  background: none;
}
.tip-avatar[data-stage="3"] { background: var(--_gc); color: var(--_bg); font-weight: 700; box-shadow: none; }

.tip-head {
  display: flex;
  align-items: center;
  gap: 7px;
  margin-bottom: 5px;
}
.tip-glyph {
  flex: none;
  width: 17px;
  height: 17px;
  display: grid;
  place-items: center;
  font: 500 11px/1 var(--_serif);
  color: var(--_gc);
  border-radius: 4px;
  background: color-mix(in srgb, var(--_gc) 8%, transparent);
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_gc) 48%, transparent);
}
.tip-glyph[data-stage="0"] { box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_gc) 35%, transparent); background: none; }
.tip-glyph[data-stage="1"] { box-shadow: inset 0 0 0 1px var(--_gc); background: none; }
.tip-glyph[data-stage="2"] {
  box-shadow: inset 0 0 0 1px var(--_gc), inset 0 0 0 2.5px transparent, inset 0 0 0 3px color-mix(in srgb, var(--_gc) 55%, transparent);
  background: none;
}
.tip-glyph[data-stage="3"] { background: var(--_gc); color: var(--_bg); font-weight: 700; box-shadow: none; }

.tip-name {
  font: 600 15px/1.3 var(--_serif);
  letter-spacing: .05em;
  color: var(--_ink);
  overflow-wrap: anywhere;
}

.tip-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.68;
  color: color-mix(in srgb, var(--_ink) 88%, transparent);
}

.tip-tags {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 5px;
  margin-top: 7px;
}
.tip-tag {
  padding: 0 6px;
  font-size: 11px;
  line-height: 17px;
  color: var(--_dim);
  letter-spacing: .06em;
  border-radius: 4px;
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_ink) 22%, transparent);
}
.tip-meta {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-left: auto;
  font-size: 11px;
  color: var(--_dim);
  letter-spacing: .06em;
  white-space: nowrap;
}
.tip-subs { display: flex; align-items: center; gap: 2px; }
.tip-subs > span {
  width: 2px;
  height: 8px;
  border-radius: 1px;
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_ink) 35%, transparent);
}
.tip-subs.dense { gap: 1.5px; }
.tip-subs.dense > span { width: 1.5px; height: 7px; }
.tip-subs > span.on { background: color-mix(in srgb, var(--_ink) 82%, transparent); box-shadow: none; }

.tip-body { padding: 12px 14px; }

.tip-stats {
  display: grid;
  grid-template-columns: auto 1fr;
  align-items: center;
  gap: 3px 16px;
  margin-top: 8px;
  padding-top: 7px;
  font-size: 12px;
  border-top: .5px solid var(--_faint);
}
.tip-k { color: var(--_dim); letter-spacing: .05em; }
.tip-v { justify-self: end; text-align: right; font-variant-numeric: tabular-nums; color: var(--_ink); }

.tip-level { display: flex; gap: 4px; }
.tip-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  box-shadow: inset 0 0 0 .5px color-mix(in srgb, var(--_ink) 35%, transparent);
}
.tip-dot.on { background: var(--_gc); box-shadow: none; }

.tip-meter { display: flex; align-items: center; gap: 8px; }
.tip-track {
  position: relative;
  width: 64px;
  height: 2px;
  border-radius: 1px;
  overflow: hidden;
  background: var(--_faint);
}
.tip-track::after {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: var(--_gc);
  transform-origin: left;
  transform: scaleX(var(--p));
}

.tip-quote {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-top: 8px;
}
.tip-qlabel { flex: none; font-size: 11px; color: var(--_dim); letter-spacing: .06em; }
.tip-qtext { font: 13px/1.6 var(--_serif); color: color-mix(in srgb, var(--_ink) 84%, transparent); letter-spacing: .06em; }

.tip-note {
  margin: 6px 0 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--_dim);
}

/* ---------- 图片态：纯净满幅画框，无按钮 ---------- */
.tip-photo-stage {
  position: relative;
  width: 100%;
  background: #161412;
  overflow: hidden;
}
.tip-photo {
  display: block;
  width: 100%;
  aspect-ratio: 1 / 1;
  max-height: min(280px, 54vh);
  object-fit: cover;
}
.tip-photo-caption {
  position: absolute;
  inset: auto 0 0 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 26px 13px 11px;
  background: linear-gradient(to top, rgba(16, 14, 12, .74) 0%, rgba(16, 14, 12, .22) 58%, transparent 100%);
  color: #FFFFFF;
  pointer-events: none;
}
.tip-photo-name {
  font: 600 15px/1.3 var(--_serif);
  letter-spacing: .05em;
}
.tip-photo-meta {
  font-size: 11px;
  line-height: 1.3;
  color: rgba(255, 255, 255, .82);
  letter-spacing: .05em;
}

/* ---------- 富文本行内色彩适配 ---------- */
.tip-face :deep(.has-tok-color) {
  color: color-mix(in srgb, var(--_tok) 78%, #141210);
}
:global(:root[data-theme=night]) .tip-face :deep(.has-tok-color),
:global(:root[data-skin=night]) .tip-face :deep(.has-tok-color) {
  color: color-mix(in srgb, var(--_tok) 88%, #FFFFFF);
}

/* ---------- 展卷浮字与品级动效 ---------- */
.tip-pop.is-open .tip-subs > span {
  animation: tipTick 220ms var(--ease-out, cubic-bezier(0, 0, .2, 1)) both;
  animation-delay: calc(30ms + min(var(--i, 0) * var(--_stagger), 150ms) + var(--d, 0) * 20ms);
}
.tip-pop.is-open .tip-dot {
  animation: tipPop 220ms var(--ease-out, cubic-bezier(0, 0, .2, 1)) both;
  animation-delay: calc(30ms + min(var(--i, 0) * var(--_stagger), 150ms) + var(--d, 0) * 20ms);
}
.tip-pop.is-open .tip-track::after {
  animation: tipGrow 220ms var(--ease-out, cubic-bezier(0, 0, .2, 1)) both;
  animation-delay: calc(60ms + min(var(--i, 0) * var(--_stagger), 150ms));
}
.tip-face :deep(.fx-glow) { text-shadow: 0 0 10px color-mix(in srgb, currentColor 45%, transparent); }
.tip-face :deep(.fx-peak) { text-shadow: 0 0 6px color-mix(in srgb, currentColor 28%, transparent); }
.tip-face :deep(.tip-rise) { display: inline-block; }
.tip-face .tip-glyph { display: grid; }
.tip-pop.is-open .tip-face :deep(.tip-rise) {
  animation: tipRise 220ms var(--ease-out, cubic-bezier(0, 0, .2, 1)) both;
  animation-delay: calc(30ms + min(var(--i, 0) * var(--_stagger), 150ms));
}
@keyframes tipRise {
  from { opacity: 0; transform: translateY(.55em); }
  35% { opacity: 1; }
  to { opacity: 1; transform: none; }
}
@keyframes tipTick { from { opacity: 0; transform: scaleY(.9); } }
@keyframes tipPop { from { opacity: 0; transform: scale(.95); } to { opacity: 1; transform: none; } }
@keyframes tipGrow { from { opacity: 0; } }

@media (prefers-reduced-motion: reduce) {
  .tip-pop { transition: opacity 80ms ease, visibility 0s; translate: none; }
  .tip-face, .tip-pop.is-open .tip-face { clip-path: none; transition: none; }
  .tip-pop.is-open .tip-face :deep(.tip-rise),
  .tip-pop.is-open .tip-dot,
  .tip-pop.is-open .tip-track::after,
  .tip-pop.is-open .tip-subs > span { animation: none; }
}

}
</style>
