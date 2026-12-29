// 根据公开 09421553 的 zz.skin.v1 + 雾色还原。入口与设置共用，不引入 Vue 或存档模块。
const KEY = 'zz.skin.v1'
export const mistTones = [
  { id: 'dawn',    name: '晨雾', stops: ['#5d6f6a', '#7b8e87', '#97a8a0', '#aeb3aa', '#b9b8b0'], glow: '#f2f4ee' },
  { id: 'sky',     name: '天青', stops: ['#58799f', '#6f92c1', '#83a4cf', '#98aec4', '#a8b2bb'], glow: '#ecf3fc' },
  { id: 'dusk',    name: '暮紫', stops: ['#6a6480', '#857d9c', '#a197b2', '#b6aebc', '#bfb7b8'], glow: '#f4f0f6' },
  { id: 'apricot', name: '杏暮', stops: ['#7d6a5c', '#9a8473', '#b5a08d', '#c3b5a6', '#c6bdb3'], glow: '#f7f1ea' },
  { id: 'pine',    name: '松烟', stops: ['#4d5653', '#646f6b', '#7f8985', '#99a09b', '#a8aca6'], glow: '#e9ece8' },
] as const
type Skin = 'original' | 'mist' | 'night'
type Tone = typeof mistTones[number]['id'] | 'custom'
type Appearance = { skin: Skin; tone: Tone; custom: string }
const defaults: Appearance = { skin: 'original', tone: 'dawn', custom: '#7b8e87' }
export const validMistColor = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)

export function readAppearance(): Appearance {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null')
    if (saved?.skin === 'mist' || saved?.skin === 'original' || saved?.skin === 'night') {
      return {
        skin: saved.skin,
        tone: saved.tone === 'custom' || mistTones.some(t => t.id === saved.tone) ? saved.tone : defaults.tone,
        custom: validMistColor(saved.custom) ? saved.custom : defaults.custom,
      }
    }
  } catch { /* 无存储权限或数据损坏，不影响启动。 */ }
  return { ...defaults }
}

// 保留所选颜色的色相；限制饱和度，亮度来自雾面阶梯，而不是直接使用原色。
export function customMist(hex: string) {
  const n = parseInt((validMistColor(hex) ? hex : defaults.custom).slice(1), 16)
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255
  const hi = Math.max(r, g, b), lo = Math.min(r, g, b)
  const delta = hi - lo
  const hue = !delta ? 0 : 60 * (hi === r ? (g - b) / delta + (g < b ? 6 : 0)
    : hi === g ? (b - r) / delta + 2 : (r - g) / delta + 4)
  const sat = !delta ? 0 : Math.min(34, delta / (hi + lo > 1 ? 2 - hi - lo : hi + lo) * 100)
  const hsl = (offset: number, saturation: number, lightness: number) =>
    `hsl(${Math.round((hue + offset + 360) % 360)} ${saturation.toFixed(0)}% ${lightness}%)`
  return {
    name: '自定义',
    stops: [hsl(0, sat * .8, 40), hsl(0, sat * .75, 51), hsl(0, sat * .6, 62), hsl(12, sat * .35, 70), hsl(20, sat * .2, 73)],
    glow: hsl(0, Math.min(sat, 30), 95),
  }
}

export function mistPalette(prefs: Appearance) {
  return prefs.tone === 'custom' ? customMist(prefs.custom)
    : mistTones.find(tone => tone.id === prefs.tone) ?? mistTones[0]
}

let originalBar: string | null | undefined
let skinSwitchTimer: ReturnType<typeof setTimeout> | undefined
let skinSwitchSeq = 0
export function applyAppearance(prefs: Appearance) {
  const root = document.documentElement
  // 切皮肤时几何（底栏/输入栏边距）与毛玻璃同时变，.38s 过渡会在安卓上
  // 留下错位的旧胶囊残影。切换瞬间禁过渡、两帧后恢复，强制整层重绘。
  const switching = (root.dataset.skin ?? 'original') !== prefs.skin
  if (switching) {
    // 快速连切时旧定时器不能提前摘掉新一轮的禁过渡（残影会回来）。
    const seq = ++skinSwitchSeq
    if (skinSwitchTimer) clearTimeout(skinSwitchTimer)
    root.classList.add('skin-switching')
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (seq !== skinSwitchSeq) return
      skinSwitchTimer = setTimeout(() => { if (seq === skinSwitchSeq) root.classList.remove('skin-switching') }, 800)
    }))
  }
  const bar = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (bar && originalBar === undefined) originalBar = bar.getAttribute('content')
  if (prefs.skin === 'night') root.dataset.theme = 'night'
  else if (root.dataset.theme === 'night') delete root.dataset.theme
  if (prefs.skin === 'mist') {
    const palette = mistPalette(prefs)
    root.dataset.skin = 'mist'
    palette.stops.forEach((color, i) => root.style.setProperty('--mist-' + (i + 1), color))
    root.style.setProperty('--mist-glow', palette.glow)
    if (bar) bar.content = palette.stops[0]
  } else {
    if (prefs.skin === 'night') root.dataset.skin = 'night'
    else delete root.dataset.skin
    for (let i = 1; i <= 5; i++) root.style.removeProperty('--mist-' + i)
    root.style.removeProperty('--mist-glow')
    if (bar && prefs.skin === 'night') bar.content = '#1E1D1A'
    else if (bar && originalBar != null) bar.content = originalBar
    else bar?.removeAttribute('content')
  }
}

// 雾面 CSS（52KB）只在选了雾面时加载，默认皮肤首屏不陪跑。
// 样式全部 [data-skin=mist] 门控，加载后切回原皮肤不会串色。
let mistLoad: Promise<unknown> | undefined
let appearanceSeq = 0
export function loadMistSkin() {
  mistLoad ??= import('./mist.css').catch(error => { mistLoad = undefined; throw error })
  return mistLoad
}
export async function ensureAppearance(prefs: Appearance) {
  const seq = ++appearanceSeq
  if (prefs.skin === 'mist') {
    try { await loadMistSkin() } catch {
      // 雾面 CSS 没到就不能切 data-skin=mist（底栏样式被摘又无雾面补上，几何错位）；
      // 保持原皮肤，并把已存偏好改回 original，设置标签与实际一致。
      if (seq !== appearanceSeq) return
      const fallback = { ...prefs, skin: 'original' as const }
      try { localStorage.setItem(KEY, JSON.stringify(fallback)) } catch { /* 本页仍按原皮肤 */ }
      applyAppearance(fallback)
      return
    }
  }
  if (seq === appearanceSeq) applyAppearance(prefs)
}
export function saveAppearance(prefs: Appearance) {
  try { localStorage.setItem(KEY, JSON.stringify(prefs)) } catch { /* 当前页仍生效。 */ }
  // 先备好雾面样式再切 data-skin，避免几何先变、玻璃后到造成错位残影。
  void ensureAppearance(prefs).catch(() => applyAppearance({ ...prefs, skin: 'original' }))
}
